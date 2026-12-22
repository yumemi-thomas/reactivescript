//! G7: whether a body is done with the promise a local holds on every path: awaited, answered or handed on.

use crate::ast::*;
use crate::visit::{children, Node};

/// G7: whether evaluating `e` surely awaits the promise the local `name` holds — not in a branch, a short-circuited side,
/// a `catch` alternative or a closure.
pub(crate) fn awaits_local(e: &Expr, name: &str) -> bool {
    match &e.k {
        ExprKind::Await { e: x, .. } => answers_local(x, name) || awaits_local(x, name),
        ExprKind::Fn { .. } => false,
        ExprKind::If { c, t, f } => awaits_local(c, name) || (awaits_local(t, name) && awaits_local(f, name)),
        ExprKind::Bin { op, l, r } => {
            if matches!(op.as_str(), "&&" | "||" | "??") { awaits_local(l, name) || (right_runs(op, l) && awaits_local(r, name)) } else { awaits_local(l, name) || awaits_local(r, name) }
        }
        ExprKind::Catch { e: x, .. } => awaits_local(x, name),
        _ => children(Node::E(e), false).into_iter().any(|c| matches!(c, Node::E(x) if awaits_local(x, name))),
    }
}
/// G7: whether `e` answers what the local `name` holds, handing it on (`let q = p`, `return p`, a statement — checked there).
pub(crate) fn answers_local(e: &Expr, name: &str) -> bool {
    match &e.k {
        ExprKind::Id(n) => n == name,
        ExprKind::If { t, f, .. } => answers_local(t, name) && answers_local(f, name),
        // A promise is truthy and non-null. Only || and ?? retain a promise on the left; a literal left side that surely
        // runs the right one (`true && p`, `false || p`, `null ?? p`) answers it
        ExprKind::Bin { op, l, r } if matches!(op.as_str(), "&&" | "||" | "??") => (op != "&&" && answers_local(l, name)) || (right_runs(op, l) && answers_local(r, name)),
        _ => false,
    }
}
/// G7: whether `l op r` surely evaluates r and answers it: a literal left side that `&&` passes (truthy), `||` passes
/// (falsy) or `??` passes (nullish). Any other left side may skip r.
pub(crate) fn right_runs(op: &str, l: &Expr) -> bool {
    let ExprKind::Lit(v) = &l.k else { return false };
    let truthy = match v {
        Lit::Undefined | Lit::Null => false,
        Lit::Bool(b) => *b,
        Lit::Num(n) => *n != 0.0 && !n.is_nan(),
        Lit::Str(t) => !t.is_empty(),
        Lit::Regex(_) => true,
    };
    match op {
        "&&" => truthy,
        "||" => !truthy,
        "??" => matches!(v, Lit::Undefined | Lit::Null),
        _ => false,
    }
}
/// How `promise_flow` goes: `held`, the body holds the promise (AC-1o); `caught`, a `try` around takes every failure;
/// `threw`, a wait there can fail before the promise is handled.
pub(crate) struct Flow { pub held: bool, pub caught: bool, pub threw: bool }
/// Whether a `catch`'s alternative can fail in its turn.
fn may_throw(e: &Expr) -> bool {
    match &e.k {
        ExprKind::Fn { .. } => false,
        ExprKind::Throw(_) | ExprKind::Call { .. } | ExprKind::Await { .. } => true,
        _ => children(Node::E(e), false).into_iter().any(|c| matches!(c, Node::E(x) if may_throw(x))),
    }
}
/// G7: the promise the local `name` holds, followed through `ss` (what follows its `let`): (unhandled where `ss` falls
/// through — `None`: it never does, some path leaves it unhandled — a `return`, a `throw` or a `let` that shadows it).
/// It is handled where it is surely awaited, returned or handed on (another local, a statement: each checked in turn).
pub(crate) fn promise_flow(ss: &[Stmt], name: &str, at: &mut Flow) -> (Option<bool>, bool) {
    let mut drop = false;
    let sure = |e: &Expr| awaits_local(e, name);
    let merge = |a: Option<bool>, b: Option<bool>| match (a, b) {
        (None, x) | (x, None) => x,
        (Some(a), Some(b)) => Some(a || b),
    };
    for s in ss {
        match &s.k {
            StmtKind::Let { e, .. } | StmtKind::Expr(e) => {
                if answers_local(e, name) || sure(e) { return (Some(false), drop); }
                if matches!(&s.k, StmtKind::Let { name: n, .. } if n == name) { return (None, true); }
                // While this run is suspended a promise the body does not hold may reject unobserved. One it holds is only
                // left where that wait fails and ends the body (AC-1o).
                let (operand, taken) = match &e.k { ExprKind::Catch { e: x, classes, alt, .. } => (&**x, classes.is_none() && !may_throw(alt)), _ => (e, false) };
                if matches!(operand.k, ExprKind::Await { .. }) && !(at.held && taken) {
                    if !at.held || !at.caught { return (None, true); }
                    at.threw = true;
                }
            }
            StmtKind::Write { target, e } | StmtKind::Optimistic { target, e } => {
                if sure(e) || target.path.iter().any(|p| matches!(p, PathSeg::Expr(x) if sure(x))) { return (Some(false), drop); }
            }
            StmtKind::Return(e) => return (None, drop || !e.as_ref().is_some_and(|e| answers_local(e, name) || sure(e))),
            StmtKind::Throw(e) => return (None, drop || !sure(e)),
            StmtKind::Sif { c, t, f } => {
                if sure(c) { return (Some(false), drop); }
                let ((ft, dt), (ff, df)) = (promise_flow(t, name, at), promise_flow(f, name, at));
                drop |= dt || df;
                match merge(ft, ff) {
                    None => return (None, drop),
                    Some(false) => return (Some(false), drop),
                    Some(true) => {}
                }
            }
            // the body may not run
            StmtKind::For { name: n, e, body } => {
                if sure(e) { return (Some(false), drop); }
                if n != name { drop |= promise_flow(body, name, at).1; }
            }
            StmtKind::Try { body, catch_name, catch_classes, handler, fin } => {
                let all = handler.is_some() && catch_classes.is_none() && catch_name.as_deref() != Some(name);
                let mut tried = Flow { held: at.held, caught: all, threw: false };
                let (b, db) = promise_flow(body, name, &mut tried);
                drop |= db;
                let mut fall = b;
                if let Some(h) = handler.as_ref().filter(|_| b != Some(false) || tried.threw) {
                    // entered with it unhandled
                    let (fh, dh) = if catch_name.as_deref() == Some(name) { (Some(true), false) } else { promise_flow(h, name, at) };
                    drop |= dh;
                    fall = merge(b, fh);
                }
                if let Some(fi) = fin.as_ref().filter(|_| fall == Some(true)) {
                    let (ffi, dfi) = promise_flow(fi, name, at);
                    drop |= dfi;
                    fall = ffi;
                }
                match fall {
                    None => return (None, drop),
                    Some(false) => return (Some(false), drop),
                    Some(true) => {}
                }
            }
            // a nested action is its own
            _ => {}
        }
    }
    (Some(true), drop)
}
/// G7: the expressions a body's `return` statements answer (not those of nested arrows), each with the `let` locals
/// visible where it stands, in order: those of the blocks around it, before it — a `let` in a sibling branch is not.
pub(crate) type Lets<'e> = Vec<(&'e str, &'e Expr)>;
pub(crate) fn returned_scoped<'e>(ss: &'e [Stmt], vis: &[(&'e str, &'e Expr)], out: &mut Vec<(&'e Expr, Lets<'e>)>) {
    let mut v = vis.to_vec();
    for s in ss {
        match &s.k {
            StmtKind::Let { name, e, .. } => v.push((name, e)),
            StmtKind::Return(Some(e)) => out.push((e, v.clone())),
            _ => s.blocks().into_iter().for_each(|b| returned_scoped(b, &v, out)),
        }
    }
}
