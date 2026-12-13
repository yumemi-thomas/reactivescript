//! 06 AC-1c, AC-1d (2026-12-02, re-check 12's C2-2 and the cold start's U5): what the run walker (`infer`) asks of a
//! key and of a run's statements — a computed key told apart from another, the names a run binds again, a call in an
//! expression. `ref/src/infer.ts` has the same, beside its walker.

use crate::ast::{any_node, Expr, ExprKind, Lit, Node, Stmt, StmtKind};
use std::collections::HashSet;

pub(crate) fn lit_key(e: &Expr) -> String {
    match &e.k {
        ExprKind::Lit(Lit::Str(s)) => s.clone(),
        _ => "*".into(),
    }
}
/// AC-1d (2026-12-02, C2-2): a computed key the run can tell apart from another — an integer, or a parameter nothing in the
/// run declares again or writes, plus an integer (`col`, `i + 1`) or plus a parameter typed without 0 (`by: -1 | 1`):
/// `\u{1}#n`, `\u{1}p+k`, `\u{1}p+nz`. Any other key is `*`.
pub(crate) fn index_key(e: &Expr, fixed: &HashSet<String>, nonzero: &HashSet<String>) -> String {
    let int = |e: &Expr| match &e.k { ExprKind::Lit(Lit::Num(n)) if n.fract() == 0.0 && n.abs() < 1e15 => Some(*n as i64), _ => None };
    match &e.k {
        ExprKind::Lit(Lit::Num(_)) => int(e).map_or("*".into(), |n| format!("\u{1}#{n}")),
        ExprKind::Id(p) if fixed.contains(p) => format!("\u{1}{p}+0"),
        ExprKind::Bin { op, l, r } if (op == "+" || op == "-") && matches!(&l.k, ExprKind::Id(p) if fixed.contains(p)) => {
            let ExprKind::Id(p) = &l.k else { unreachable!() };
            match (int(r), &r.k) {
                (Some(k), _) => format!("\u{1}{p}+{}", if op == "-" { -k } else { k }),
                (None, ExprKind::Id(q)) if fixed.contains(q) && nonzero.contains(q) => format!("\u{1}{p}+nz"),
                _ => "*".into(),
            }
        }
        _ => lit_key(e),
    }
}
/// Two keys that may be the same place: equal, either computed and not told apart (`index_key`), or a computed key and a
/// name (`xs[0]` is `xs["0"]`).
pub(crate) fn same_place(x: &str, y: &str) -> bool {
    let (a, b) = match (x.strip_prefix('\u{1}'), y.strip_prefix('\u{1}')) {
        _ if x == y || x == "*" || y == "*" => return true,
        (Some(a), Some(b)) => (a, b),
        (None, None) => return false,
        _ => return true,
    };
    match (a.strip_prefix('#'), b.strip_prefix('#'), a.rsplit_once('+'), b.rsplit_once('+')) {
        (Some(_), Some(_), ..) => false,
        (None, None, Some((p, i)), Some((q, j))) if p == q => (i == "nz") == (j == "nz") && i == "nz" || (i == "nz") != (j == "nz") && i != "0" && j != "0",
        _ => true,
    }
}
/// The names a run declares (a `let`, a loop's, a closure's or a `catch`'s) or writes, anywhere in it.
pub(crate) fn rebound(ss: &[Stmt]) -> HashSet<String> {
    let out = std::cell::RefCell::new(HashSet::new());
    for s in ss {
        any_node(Node::S(s), &|n| {
            let mut o = out.borrow_mut();
            match n {
                Node::S(Stmt { k: StmtKind::Let { name, .. } | StmtKind::For { name, .. }, .. }) => { o.insert(name.clone()); }
                Node::S(Stmt { k: StmtKind::Write { target, .. } | StmtKind::Optimistic { target, .. }, .. }) => { o.insert(target.name.clone()); }
                Node::S(Stmt { k: StmtKind::Try { catch_name: Some(c), .. }, .. }) => { o.insert(c.clone()); }
                Node::E(Expr { k: ExprKind::Fn { params, .. }, .. }) => o.extend(params.iter().cloned()),
                Node::E(Expr { k: ExprKind::Catch { name: Some(c), .. }, .. }) => { o.insert(c.clone()); }
                _ => {}
            }
            false
        });
    }
    out.into_inner()
}

/// AC-1d: a union of integer literals none of which is 0 (`-1 | 1`).
pub(crate) fn nonzero_type(t: &str) -> bool {
    t.split('|').all(|m| m.trim().parse::<i64>().is_ok_and(|n| n != 0))
}
pub(crate) fn has_call(e: &Expr) -> bool {
    any_node(Node::E(e), &|n| matches!(n, Node::E(Expr { k: ExprKind::Call { .. }, .. })))
}
/// AC-1g: a parameter type that names a plain value (an id, a title, a position), not a row: `number`, `string`,
/// `boolean`, literals, `null` (`scalarType` in `ref/src/infer.ts`).
pub fn scalar_type(t: &str) -> bool {
    t.split('|').all(|m| {
        let m = m.trim();
        let quoted = m.len() >= 2 && ((m.starts_with('"') && m.ends_with('"') && !m[1..m.len() - 1].contains('"')) || (m.starts_with('\'') && m.ends_with('\'') && !m[1..m.len() - 1].contains('\'')));
        let num = {
            let d = m.strip_prefix('-').unwrap_or(m);
            let mut parts = d.splitn(2, '.');
            let a = parts.next().unwrap_or("");
            let b = parts.next();
            !a.is_empty() && a.chars().all(|c| c.is_ascii_digit()) && b.map_or(true, |b| !b.is_empty() && b.chars().all(|c| c.is_ascii_digit()))
        };
        matches!(m, "number" | "string" | "boolean" | "null" | "undefined") || quoted || num
    })
}
