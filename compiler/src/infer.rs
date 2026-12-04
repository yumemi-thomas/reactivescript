//! 06 AC-1b…AC-1e (`ref/src/infer.ts`): what the compiler reads off an imperative body. Which arrows are actions without
//! the keyword (AC-1b), and the checks every imperative run gets: a plain write an inferred action holds across an
//! `await` (HELD_WRITE, AC-1c), a read of a source the same change already wrote (STALE_OWN_READ, AC-1d), and a write
//! after an `await` computed from the same source as read before it (STALE_WRITE_BACK, AC-1e). Solid sees none of them:
//! a TypeScript body's promises and reads are not visible to it, which is why it asks for `action(function* …)` and lets
//! a stale read or a lost update through.
use crate::ast::{IdSet, NodeId, Span};

use crate::ast::{Expr, ExprKind, Field, PathSeg, Stmt, StmtKind, TplPart};
pub use crate::keys::scalar_type;
use crate::keys::{has_call, index_key, lit_key, nonzero_type, rebound, same_place};
use indexmap::{IndexMap, IndexSet};
use std::collections::{HashMap, HashSet};

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Trigger {
    Optimistic,
    Affects,
    WriteAwait,
}
pub fn trigger_text(t: Trigger) -> &'static str {
    match t {
        Trigger::WriteAwait => "it writes and awaits",
        Trigger::Optimistic => "it has `guess`",
        Trigger::Affects => "it has `affects`",
    }
}

/// AC-1: a run suspends only at a statement-level `await` (`await e`, `let v = await e`, either with a `catch`).
pub fn stmt_await(s: &Stmt) -> bool {
    let e = match &s.k {
        StmtKind::Let { e, .. } | StmtKind::Expr(e) => e,
        _ => return false,
    };
    match &e.k {
        ExprKind::Await { .. } => true,
        ExprKind::Catch { e, .. } => matches!(e.k, ExprKind::Await { .. }),
        _ => false,
    }
}

type Closures<'a> = IndexMap<String, &'a Expr>;
fn fn_parts(e: &Expr) -> (&[String], &[Stmt]) {
    match &e.k {
        ExprKind::Fn { params, stmts: Some(ss), .. } => (params, ss),
        _ => unreachable!(),
    }
}
/// The local closures a body's own statements call by name: `let f = () => { … }`, statement-bodied, not an action of its own.
fn closure_of(s: &Stmt) -> Option<&Expr> {
    match &s.k {
        StmtKind::Let { e, .. } => match &e.k {
            ExprKind::Fn { stmts: Some(ss), .. } if inferred_action(ss).is_none() => Some(e),
            _ => None,
        },
        _ => None,
    }
}
fn called_closure<'a>(e: &Expr, cl: &Closures<'a>) -> Option<&'a Expr> {
    match &e.k {
        ExprKind::Call { f, .. } => match &f.k {
            ExprKind::Id(n) => cl.get(n).copied(),
            _ => None,
        },
        _ => None,
    }
}

/// AC-1b: why an arrow's body is an action — it guesses, declares `affects`, or both writes a source and awaits — or None for
/// a plain run. Its own statements only: not the bodies of closures in it (each is inferred on its own), not an inline
/// `action { … }` (its own run), but through the local closures it calls (a call runs the closure's writes in this run).
pub fn inferred_action(stmts: &[Stmt]) -> Option<Trigger> {
    struct S<'a> {
        guess: Option<Trigger>,
        write: bool,
        wait: bool,
        seen: IdSet,
        _p: std::marker::PhantomData<&'a ()>,
    }
    fn go<'a>(ss: &'a [Stmt], cl: &Closures<'a>, st: &mut S<'a>, lets0: &HashSet<String>) {
        let mut local = cl.clone();
        let mut lets = lets0.clone();
        for s in ss {
            if let StmtKind::Let { name, .. } = &s.k {
                lets.insert(name.clone());
            }
            if let Some(c) = closure_of(s) {
                if let StmtKind::Let { name, .. } = &s.k {
                    local.insert(name.clone(), c);
                }
            } else if let StmtKind::Let { name, .. } = &s.k {
                local.shift_remove(name);
            }
            let called = match &s.k {
                StmtKind::Expr(e) | StmtKind::Let { e, .. } => called_closure(e, &local),
                _ => None,
            };
            if let Some(c) = called {
                if st.seen.insert(c.id()) {
                    go(fn_parts(c).1, &local, st, &HashSet::new());
                }
            }
            match &s.k {
                StmtKind::Optimistic { .. } => {
                    if st.guess.is_none() {
                        st.guess = Some(Trigger::Optimistic);
                    }
                }
                StmtKind::Affects(_) => {
                    if st.guess.is_none() {
                        st.guess = Some(Trigger::Affects);
                    }
                }
                // W-1c: a local written again is no state
                StmtKind::Write { target, .. } => {
                    if !local_write(target, &lets) {
                        st.write = true;
                    }
                }
                StmtKind::Let { .. } | StmtKind::Expr(_) => {
                    if stmt_await(s) {
                        st.wait = true;
                    }
                }
                StmtKind::Sif { t, f, .. } => {
                    go(t, &local, st, &lets);
                    go(f, &local, st, &lets);
                }
                StmtKind::For { body, .. } => go(body, &local, st, &lets),
                StmtKind::Try { body, handler, fin, .. } => {
                    go(body, &local, st, &lets);
                    if let Some(h) = handler {
                        go(h, &local, st, &lets);
                    }
                    if let Some(f) = fin {
                        go(f, &local, st, &lets);
                    }
                }
                _ => {}
            }
        }
    }
    let mut st = S { guess: None, write: false, wait: false, seen: Default::default(), _p: std::marker::PhantomData };
    go(stmts, &IndexMap::new(), &mut st, &HashSet::new());
    st.guess.or(if st.write && st.wait { Some(Trigger::WriteAwait) } else { None })
}

/// AC-3 (2026-11-22): what an action's own statements say of its guesses. `holdless`: it guesses (the first one's
/// target and line) and can start nothing a guess would live over — no statement-level `await`, no `refresh` or
/// `affects`, no plain write (which a question may be asked again for), no inline action, and no call of anything but
/// the language's hooks (a call may launch what holds) — so the hold ends with the run and the guess is taken back in
/// the instant it is made. `late`: its first guess is written after a statement-level `await` (that await, as
/// written): until it answers, nothing shows. Own statements, as `inferred_action` reads them: through the local
/// closures the body calls by name, not into other closures.
pub struct GuessFacts {
    pub holdless: Option<(String, u32)>,
    pub late: Option<(String, u32, String)>,
    /// the guess statement both are about (its anchor, spec/99)
    pub at: crate::ast::Span,
}
/// `hook`: a name is one of the language's hooks in the run's scope; a name a `let` binds is not.
pub fn guess_facts(stmts: &[Stmt], hook: &dyn Fn(&str) -> bool, lines: &crate::ast::LineIndex) -> GuessFacts {
    struct S {
        first: Option<(String, u32)>,
        late: Option<(String, u32, String)>,
        at: crate::ast::Span,
        awaited: Option<String>,
        starts: bool,
        seen: IdSet,
    }
    /// a call written in an expression, outside the closures it makes, of anything but a hook of the language
    fn calls(n: crate::ast::Node, hook: &dyn Fn(&str) -> bool) -> bool {
        if let crate::ast::Node::E(e) = n {
            match &e.k {
                ExprKind::Fn { .. } | ExprKind::ServerFn { .. } => return false,
                ExprKind::Call { f, .. } if !matches!(&f.k, ExprKind::Id(n) if hook(n)) => return true,
                _ => {}
            }
        }
        crate::ast::children(n, true).into_iter().any(|c| calls(c, hook))
    }
    fn go<'a>(ss: &'a [Stmt], cl: &Closures<'a>, st: &mut S, hook: &dyn Fn(&str) -> bool, lines: &crate::ast::LineIndex, ls: &HashSet<String>) {
        let mut local = cl.clone();
        let lets: HashSet<&str> = ss.iter().filter_map(|s| match &s.k {
            StmtKind::Let { name, .. } | StmtKind::For { name, .. } => Some(name.as_str()),
            StmtKind::Try { catch_name, .. } => catch_name.as_deref(),
            _ => None,
        }).collect();
        let hook: &dyn Fn(&str) -> bool = &|n| !lets.contains(n) && hook(n);
        // W-1c: the lets a write may be of
        let mut own = ls.clone();
        own.extend(ss.iter().filter_map(|s| match &s.k {
            StmtKind::Let { name, .. } => Some(name.clone()),
            _ => None,
        }));
        for s in ss {
            if let Some(c) = closure_of(s) {
                if let StmtKind::Let { name, .. } = &s.k {
                    local.insert(name.clone(), c);
                }
                continue;
            } else if let StmtKind::Let { name, .. } = &s.k {
                local.shift_remove(name);
            }
            let called = match &s.k {
                StmtKind::Expr(e) | StmtKind::Let { e, .. } => called_closure(e, &local),
                _ => None,
            };
            if let Some(c) = called {
                if st.seen.insert(c.id()) {
                    go(fn_parts(c).1, &local, st, hook, lines, &HashSet::new());
                }
                continue;
            }
            match &s.k {
                StmtKind::Optimistic { target, .. } => {
                    if st.first.is_none() {
                        let line = lines.of(s.span) as u32;
                        st.first = Some((target.name.clone(), line));
                        st.at = s.span;
                        if let Some(q) = &st.awaited {
                            st.late = Some((target.name.clone(), line, q.clone()));
                        }
                    }
                }
                StmtKind::Write { target, .. } => {
                    // W-1c: a local written again starts nothing
                    if !local_write(target, &own) {
                        st.starts = true;
                    }
                }
                StmtKind::Affects(_) | StmtKind::Refresh(_) | StmtKind::Action(_) => st.starts = true,
                StmtKind::Let { e, .. } | StmtKind::Expr(e) if stmt_await(s) => {
                    st.starts = true;
                    if st.awaited.is_none() {
                        let q = match &e.k {
                            ExprKind::Catch { e, .. } => &**e,
                            _ => e,
                        };
                        st.awaited = Some(match &q.k {
                            ExprKind::Await { e, .. } => crate::check::show(e),
                            _ => crate::check::show(q),
                        });
                    }
                }
                StmtKind::Sif { c, t, f } => {
                    if calls(crate::ast::Node::E(c), hook) {
                        st.starts = true;
                    }
                    go(t, &local, st, hook, lines, &own);
                    go(f, &local, st, hook, lines, &own);
                }
                StmtKind::For { e, body, .. } => {
                    if calls(crate::ast::Node::E(e), hook) {
                        st.starts = true;
                    }
                    go(body, &local, st, hook, lines, &own);
                }
                StmtKind::Try { body, handler, fin, .. } => {
                    go(body, &local, st, hook, lines, &own);
                    if let Some(h) = handler {
                        go(h, &local, st, hook, lines, &own);
                    }
                    if let Some(f) = fin {
                        go(f, &local, st, hook, lines, &own);
                    }
                }
                _ => {}
            }
            if !matches!(&s.k, StmtKind::Sif { .. } | StmtKind::For { .. } | StmtKind::Try { .. } | StmtKind::Action(_)) && calls(crate::ast::Node::S(s), hook) {
                st.starts = true;
            }
        }
    }
    let mut st = S { first: None, late: None, at: crate::ast::Span::NONE, awaited: None, starts: false, seen: Default::default() };
    go(stmts, &IndexMap::new(), &mut st, hook, lines, &HashSet::new());
    GuessFacts { holdless: if st.starts { None } else { st.first.clone() }, late: st.late, at: st.at }
}

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub enum Code {
    HeldWrite,
    StaleOwnRead,
    StaleWriteBack,
    StaleCapture,
    StaleNextRead,
}
pub struct Finding {
    pub code: Code,
    pub name: String,
    /// AC-1g: the local or parameter the write takes
    pub via: Option<String>,
    /// AC-1h, AC-1d (2026-11-27): where the write or the read is — a called action, an equation read
    pub at: Option<String>,
    /// spec/99 *Where a diagnostic is* (2026-11-29): the node the finding is about — the read, the write, the call whose
    /// writes are this run's — where the diagnostic is said (`Span::NONE` for a node a pass made)
    pub span: Span,
    /// AC-1h (round C1, N13-4): a write after an `await` computed from its source read there; the value for the printed fix
    pub after: Option<Option<Expr>>,
}

/// AC-1g's inputs: a declared action's parameter types, and which names are sources with a question (answers).
#[derive(Default)]
pub struct RunOpts<'o> {
    pub ptypes: Vec<Option<String>>,
    pub answered: Option<&'o dyn Fn(&str) -> bool>,
    /// names of sources and equations in scope
    pub stateful: Option<&'o dyn Fn(&str) -> bool>,
    /// AC-1h: names of actions in scope whose change can outlast the call
    pub is_action: Option<&'o dyn Fn(&str) -> bool>,
    /// AC-1h (2026-11-27): an action of the scope that settles as it returns: the sources its run writes computed from
    /// their own value (its writes land in the caller's instant)
    pub stale_of: Option<&'o dyn Fn(&str) -> Option<Vec<String>>>,
    /// AC-1h, AC-1d (2026-11-27): an equation of the scope: the sources it is computed from, at their paths
    pub eq_deps: Option<&'o dyn Fn(&str) -> Option<Vec<(String, Vec<String>)>>>,
    /// ST-1, R10-1 (2026-12-05): a source the runtime holds whole — a path written into it is refused
    /// (WRITE_TO_NON_SOURCE), and is no write of it
    pub whole: Option<&'o dyn Fn(&str) -> bool>,
}

/// AC-1i: the first word of a body that makes its change outlive the call — an `await`, `refresh`, `affects`, a guess — in
/// its own statements as AC-1b reads them: a branch, a `try`, a loop, and the local closures the body calls by name (a
/// call runs the closure's statements in this run), not other closures and not an inline `action { … }` (its own run,
/// launched as a call of a declared action is: what it holds is AC-1h's); with its statement's line.
pub fn held_word(ss: &[Stmt], lines: &crate::ast::LineIndex) -> Option<(&'static str, u32, Span)> {
    fn go<'a>(ss: &'a [Stmt], cl: &Closures<'a>, seen: &mut IdSet, lines: &crate::ast::LineIndex) -> Option<(&'static str, u32, Span)> {
        let mut local = cl.clone();
        for s in ss {
            if let Some(c) = closure_of(s) {
                if let StmtKind::Let { name, .. } = &s.k {
                    local.insert(name.clone(), c);
                }
                continue;
            } else if let StmtKind::Let { name, .. } = &s.k {
                local.shift_remove(name);
            }
            let called = match &s.k {
                StmtKind::Expr(e) | StmtKind::Let { e, .. } => called_closure(e, &local),
                _ => None,
            };
            if let Some(c) = called {
                if seen.insert(c.id()) {
                    if let Some((w, at, sp)) = go(fn_parts(c).1, &local, seen, lines) {
                        return Some(if s.span.is_none() { (w, at, sp) } else { (w, lines.of(s.span) as u32, s.span) });
                    }
                }
            }
            let w = if stmt_await(s) {
                Some("await")
            } else {
                match &s.k {
                    StmtKind::Refresh(_) => Some("refresh"),
                    StmtKind::Affects(_) => Some("affects"),
                    StmtKind::Optimistic { .. } => Some("guess"),
                    _ => None,
                }
            };
            if let Some(w) = w {
                return Some((w, lines.of(s.span) as u32, s.span));
            }
            let inner: Vec<&[Stmt]> = match &s.k {
                StmtKind::Sif { t, f, .. } => vec![t, f],
                StmtKind::For { body, .. } => vec![body],
                StmtKind::Try { body, handler, fin, .. } => vec![body, handler.as_deref().unwrap_or(&[]), fin.as_deref().unwrap_or(&[])],
                _ => vec![],
            };
            for b in inner {
                if let Some(r) = go(b, &local, seen, lines) {
                    return Some(r);
                }
            }
        }
        None
    }
    go(ss, &IndexMap::new(), &mut IdSet::default(), lines)
}
/// AC-1h, AC-1 (D-7): the action a run launches whose change outlasts the call — so the run's own writes join that change
/// and are held with it: a call by name of an action `outlasting` says outlasts (a declared one that waits, or one that
/// launches such an action itself), a local closure that is an action of its own and waits, or an inline `action { … }`
/// that waits. Own statements, as AC-1b reads them (through the local closures the body calls by name); a name a `let`,
/// a loop or a `catch` of the block binds is not the action's.
pub fn action_joins(ss: &[Stmt], outlasting: &dyn Fn(&str) -> bool) -> Option<String> {
    fn call_in(n: crate::ast::Node, out: &dyn Fn(&str) -> bool) -> Option<String> {
        if let crate::ast::Node::E(e) = n {
            match &e.k {
                ExprKind::Fn { .. } | ExprKind::ServerFn { .. } => return None,
                ExprKind::Call { f, .. } => {
                    if let ExprKind::Id(name) = &f.k {
                        if out(name) {
                            return Some(name.clone());
                        }
                    }
                }
                _ => {}
            }
        }
        crate::ast::children(n, true).into_iter().find_map(|c| call_in(c, out))
    }
    fn go<'a>(ss: &'a [Stmt], cl: &Closures<'a>, acts: &HashSet<String>, seen: &mut IdSet, outer: &dyn Fn(&str) -> bool) -> Option<String> {
        let mut local = cl.clone();
        let mut acts = acts.clone();
        let lets: HashSet<&str> = ss.iter().filter_map(|s| match &s.k {
            StmtKind::Let { name, .. } | StmtKind::For { name, .. } => Some(name.as_str()),
            StmtKind::Try { catch_name, .. } => catch_name.as_deref(),
            _ => None,
        }).collect();
        for s in ss {
            if let StmtKind::Let { name, e, .. } = &s.k {
                acts.remove(name);
                if let ExprKind::Fn { stmts: Some(b), .. } = &e.k {
                    if inferred_action(b).is_some() && (action_waits(b) || go(b, &local, &acts, seen, outer).is_some()) {
                        acts.insert(name.clone());
                    }
                }
            }
            if let Some(c) = closure_of(s) {
                if let StmtKind::Let { name, .. } = &s.k {
                    local.insert(name.clone(), c);
                }
                continue;
            } else if let StmtKind::Let { name, .. } = &s.k {
                local.shift_remove(name);
            }
            let called = match &s.k {
                StmtKind::Expr(e) | StmtKind::Let { e, .. } => called_closure(e, &local),
                _ => None,
            };
            if let Some(c) = called {
                if seen.insert(c.id()) {
                    if let Some(r) = go(fn_parts(c).1, &local, &acts, seen, outer) {
                        return Some(r);
                    }
                }
                continue;
            }
            let out = |n: &str| acts.contains(n) || (!lets.contains(n) && outer(n));
            match &s.k {
                StmtKind::Action(b) => {
                    if action_waits(b) || go(b, &local, &acts, seen, outer).is_some() {
                        return Some("action { … }".into());
                    }
                }
                StmtKind::Sif { c, t, f } => {
                    if let Some(r) = call_in(crate::ast::Node::E(c), &out).or_else(|| go(t, &local, &acts, seen, &out)).or_else(|| go(f, &local, &acts, seen, &out)) {
                        return Some(r);
                    }
                }
                StmtKind::For { e, body, .. } => {
                    if let Some(r) = call_in(crate::ast::Node::E(e), &out).or_else(|| go(body, &local, &acts, seen, &out)) {
                        return Some(r);
                    }
                }
                StmtKind::Try { body, handler, fin, .. } => {
                    for b in [Some(body), handler.as_ref(), fin.as_ref()].into_iter().flatten() {
                        if let Some(r) = go(b, &local, &acts, seen, &out) {
                            return Some(r);
                        }
                    }
                }
                _ => {
                    if let Some(r) = call_in(crate::ast::Node::S(s), &out) {
                        return Some(r);
                    }
                }
            }
        }
        None
    }
    go(ss, &IndexMap::new(), &HashSet::new(), &mut IdSet::default(), outlasting)
}
/// AC-1h: whether an action's change can outlast its call — its body (not a closure's) awaits, re-asks, or declares `affects`,
/// in a branch, a `try` or a loop's body (a loop's was missed until 2026-11-26).
pub fn action_waits(ss: &[Stmt]) -> bool {
    ss.iter().any(|s| {
        stmt_await(s)
            || matches!(s.k, StmtKind::Refresh(_) | StmtKind::Affects(_))
            || match &s.k {
                StmtKind::Sif { t, f, .. } => action_waits(t) || action_waits(f),
                StmtKind::For { body, .. } => action_waits(body),
                StmtKind::Try { body, handler, fin, .. } => action_waits(body) || handler.as_deref().is_some_and(action_waits) || fin.as_deref().is_some_and(action_waits),
                _ => false,
            }
    })
}

/// keys from the source; "*" a computed key
type Path = Vec<String>;
/// a read of a source: its key, the path read, and how many `await`s the run had passed when it read (AC-1e)
/// a source read, the awaits passed when it was read, and the equation it was read through
type Dep = (String, Path, u32, Option<String>);
#[derive(Clone)]
struct State {
    written: IndexMap<String, Vec<Path>>,
    held: IndexMap<String, Span>,
    dead: bool,
    /// AC-1e: the source reads each local's value was computed from
    taint: IndexMap<String, Vec<Dep>>,
    /// AC-1e: the `await`s passed so far on this path (the most of any path into a merge)
    epoch: u32,
    /// AC-1c (2026-12-02): by source, the whole writes (their spans) that may be its last on this path
    last: IndexMap<String, Vec<(u32, u32)>>,
}
fn merge(ss: &[&State]) -> State {
    let live: Vec<&&State> = ss.iter().filter(|s| !s.dead).collect();
    if live.is_empty() {
        let mut s = ss[0].clone();
        s.dead = true;
        return s;
    }
    let mut out = State { written: IndexMap::new(), held: IndexMap::new(), dead: false, taint: IndexMap::new(), epoch: 0, last: IndexMap::new() };
    for s in live {
        out.epoch = out.epoch.max(s.epoch);
        for (k, v) in &s.last { let o = out.last.entry(k.clone()).or_default(); o.extend(v.iter().filter(|w| !o.contains(w)).copied().collect::<Vec<_>>()); }
        for (k, v) in &s.taint {
            out.taint.entry(k.clone()).or_default().extend(v.iter().cloned());
        }
        for (k, v) in &s.written {
            out.written.entry(k.clone()).or_default().extend(v.iter().cloned());
        }
        for (h, sp) in &s.held {
            out.held.entry(h.clone()).or_insert(*sp);
        }
    }
    out
}
fn alive(s: &State) -> State {
    let mut c = s.clone();
    c.dead = false;
    c
}
fn overlaps(a: &Path, b: &Path) -> bool {
    a.iter().zip(b.iter()).all(|(x, y)| same_place(x, y))
}
fn key(name: &str, ctx: bool) -> String {
    if ctx { format!("use {}", name) } else { name.to_string() }
}
struct Walker<'o> {
    out: Vec<Finding>,
    said: HashSet<(Code, String)>,
    action: bool,
    inferred: bool,
    answered: Option<&'o dyn Fn(&str) -> bool>,
    stateful: Option<&'o dyn Fn(&str) -> bool>,
    is_action: Option<&'o dyn Fn(&str) -> bool>,
    /// AC-1h: plain writes computed from their own source in this change, and the action a plain run's stretch calls
    next: Vec<String>,
    joins: Option<String>,
    local_actions: HashSet<String>,
    /// AC-1h: sources this change read plainly (a functional write beside one still leaves that read stale)
    seen: HashSet<String>,
    /// where a write of `next` is, when it is not this run's own statement
    next_at: HashMap<String, String>,
    /// the write of `next`, or the call that makes it
    next_span: HashMap<String, Span>,
    stale_of: Option<&'o dyn Fn(&str) -> Option<Vec<String>>>,
    eq_deps: Option<&'o dyn Fn(&str) -> Option<Vec<(String, Vec<String>)>>>,
    /// `own_next_writes`: every write computed from its own source, held or not, collected instead of reported
    collect: Option<Vec<String>>,
    whole: Option<&'o dyn Fn(&str) -> bool>,
    /// AC-1d: the parameters a key is told apart by, and those typed without 0 (`index_key`)
    fixed: HashSet<String>,
    nonzero: HashSet<String>,
    /// AC-1c (2026-12-02, cold start's U5): in a declared action, the whole writes that were their source's last when an
    /// `await` passed, those a path may end the action with (shown), and how many `try`s with a `catch` or `finally` hold
    unseen: bool,
    crossed: IndexMap<(u32, u32), (String, Span)>,
    visible: HashSet<(u32, u32)>,
    guard: u32,
}
impl<'o> Walker<'o> {
    fn shows(&mut self, st: &State) { self.visible.extend(st.last.values().flatten().copied()); }
    /// AC-1h: a declared action's body before an `await`, or a plain run's stretch that calls an action by name, is held;
    /// an inferred action's are HELD_WRITE already.
    fn flush_next(&mut self, held: bool) {
        let next = std::mem::take(&mut self.next);
        let at = std::mem::take(&mut self.next_at);
        let spans = std::mem::take(&mut self.next_span);
        let via = self.joins.take();
        self.seen.clear();
        if let Some(c) = &mut self.collect {
            for n in next.into_iter().filter(|n| !c.contains(n)).collect::<Vec<_>>() { c.push(n); }
        } else if held && !self.inferred {
            for n in next {
                let a = at.get(&n).cloned();
                let sp = spans.get(&n).copied().unwrap_or(Span::NONE);
                self.report_at(Code::StaleNextRead, n, sp, via.clone(), a);
            }
        }
    }
    fn push_next(&mut self, k: String, sp: Span, at: Option<String>) {
        if !self.next.contains(&k) {
            self.next_span.insert(k.clone(), sp);
            if let Some(a) = at { self.next_at.insert(k.clone(), a); }
            self.next.push(k);
        }
    }
    fn report(&mut self, code: Code, name: String, span: Span) {
        self.report_at(code, name, span, None, None);
    }
    fn report_at(&mut self, code: Code, name: String, span: Span, via: Option<String>, at: Option<String>) {
        if self.said.insert((code, name.clone())) {
            self.out.push(Finding { code, name, via, at, span, after: None });
        }
    }
    fn read<'a>(&mut self, e: &'a Expr, st: &mut State, sh: &IndexSet<String>, local: &Closures<'a>, depth: &[NodeId]) {
        let mut path: Path = vec![];
        let mut x = e;
        loop {
            match &x.k {
                ExprKind::Member { o, p, .. } => {
                    path.insert(0, p.clone());
                    x = o;
                }
                ExprKind::Index { o, i, .. } => {
                    path.insert(0, index_key(i, &self.fixed, &self.nonzero));
                    self.read(i, st, sh, local, depth);
                    x = o;
                }
                _ => break,
            }
        }
        let root = match &x.k {
            ExprKind::Id(n) if !sh.contains(n) => Some(key(n, false)),
            ExprKind::Use(n) => Some(key(n, true)),
            _ => None,
        };
        if let Some(k) = root {
            if let Some(w) = st.written.get(&k).and_then(|ws| ws.iter().find(|w| overlaps(w, &path))) {
                // C2-2: a key the run cannot tell apart from the one written is said so
                let computed = w.iter().chain(path.iter()).any(|p| p == "*" || p.starts_with('\u{1}'));
                self.report_at(Code::StaleOwnRead, k.clone(), e.span, computed.then(|| "key".into()), None);
            }
            self.seen.insert(k);
            // AC-1h: an equation reads its sources as committed (not AC-1d's: comparing with the value before a write through
            // an equation is common and right — kobalte's collapsible, radio)
            if let ExprKind::Id(n) = &x.k {
                for (dk, _) in self.eq_deps.and_then(|f| f(n)).unwrap_or_default() {
                    self.seen.insert(dk);
                }
            }
            return;
        }
        if x.id() != e.id() {
            self.read(x, st, sh, local, depth);
            return;
        }
        match &x.k {
            ExprKind::Fn { .. } | ExprKind::ServerFn { .. } | ExprKind::Draft { .. } | ExprKind::Pending(_) | ExprKind::Latest(_) | ExprKind::Lit(_) | ExprKind::Pre { .. } | ExprKind::Peek(_) | ExprKind::StyleMap { .. } => {}
            ExprKind::Call { f, args, .. } => {
                let c = called_closure(x, local);
                if c.is_none() && self.joins.is_none() {
                    if let ExprKind::Id(n) = &f.k {
                        if (!sh.contains(n) && self.is_action.is_some_and(|a| a(n))) || self.local_actions.contains(n) {
                            self.joins = Some(n.clone());
                        }
                    }
                }
                for a in args {
                    self.read(a, st, sh, local, depth);
                }
                // AC-1h (2026-11-27): an action that settles as it returns writes in this run
                if c.is_none() {
                    if let ExprKind::Id(n) = &f.k {
                        if !sh.contains(n) {
                            for k in self.stale_of.and_then(|g| g(n)).unwrap_or_default() {
                                self.push_next(k, x.span, Some(format!("in {n}, which this run calls")));
                            }
                        }
                    }
                }
                if let Some(c) = c {
                    if !depth.contains(&(c.id())) {
                        let (params, body) = fn_parts(c);
                        let mut inner = sh.clone();
                        for p in params {
                            inner.insert(p.clone());
                        }
                        let mut d = depth.to_vec();
                        d.push(c.id());
                        let after = self.walk(body, alive(st), &inner, local, &d);
                        st.written = after.written;
                        st.held = after.held;
                        st.epoch = after.epoch;
                    }
                    return;
                }
                self.read(f, st, sh, local, depth);
            }
            ExprKind::Id(_) | ExprKind::Use(_) | ExprKind::Member { .. } | ExprKind::Index { .. } => {}
            ExprKind::Bin { l, r, .. } => {
                self.read(l, st, sh, local, depth);
                self.read(r, st, sh, local, depth);
            }
            ExprKind::Un { e, .. } | ExprKind::Spread(e) | ExprKind::Omit { e, .. } | ExprKind::Throw(e) => self.read(e, st, sh, local, depth),
            ExprKind::Await { e, init, .. } => {
                self.read(e, st, sh, local, depth);
                if let Some(i) = init {
                    self.read(i, st, sh, local, depth);
                }
            }
            ExprKind::If { c, t, f } => {
                self.read(c, st, sh, local, depth);
                self.read(t, st, sh, local, depth);
                self.read(f, st, sh, local, depth);
            }
            ExprKind::Tpl(parts) => {
                for p in parts {
                    if let TplPart::Expr(e) = p {
                        self.read(e, st, sh, local, depth);
                    }
                }
            }
            ExprKind::Arr(items) => {
                for i in items {
                    self.read(i, st, sh, local, depth);
                }
            }
            ExprKind::Rec(fields) => {
                for f in fields {
                    match f {
                        Field::Kv { v, .. } => self.read(v, st, sh, local, depth),
                        Field::Spread(e) => self.read(e, st, sh, local, depth),
                    }
                }
            }
            ExprKind::Catch { e, alt, .. } => {
                self.read(e, st, sh, local, depth);
                self.read(alt, st, sh, local, depth);
            }
        }
    }
    /// AC-1e: the source reads a value is computed from now — read directly (at this epoch) or through a local's taint.
    /// A closure's body runs later; an awaited answer is the server's, not a snapshot of a source.
    fn deps(&self, e: &Expr, st: &State, sh: &IndexSet<String>, out: &mut Vec<Dep>) {
        let mut path: Path = vec![];
        let mut x = e;
        loop {
            match &x.k {
                ExprKind::Member { o, p, .. } => {
                    path.insert(0, p.clone());
                    x = o;
                }
                ExprKind::Index { o, i, .. } => {
                    path.insert(0, index_key(i, &self.fixed, &self.nonzero));
                    self.deps(i, st, sh, out);
                    x = o;
                }
                _ => break,
            }
        }
        match &x.k {
            ExprKind::Id(n) if sh.contains(n) => {
                if let Some(t) = st.taint.get(n) {
                    out.extend(t.iter().cloned());
                }
                return;
            }
            ExprKind::Id(n) => {
                out.push((key(n, false), path, st.epoch, None));
                for (dk, dp) in self.eq_deps.and_then(|f| f(n)).unwrap_or_default() {
                    out.push((dk, dp, st.epoch, Some(n.clone())));
                }
                return;
            }
            ExprKind::Use(n) => {
                out.push((key(n, true), path, st.epoch, None));
                return;
            }
            _ => {}
        }
        if x.id() != e.id() {
            self.deps(x, st, sh, out);
            return;
        }
        match &x.k {
            ExprKind::Fn { .. } | ExprKind::ServerFn { .. } | ExprKind::Draft { .. } | ExprKind::Pending(_) | ExprKind::Latest(_) | ExprKind::Lit(_) | ExprKind::Pre { .. } | ExprKind::Peek(_) | ExprKind::StyleMap { .. } | ExprKind::Await { .. } => {}
            ExprKind::Id(_) | ExprKind::Use(_) | ExprKind::Member { .. } | ExprKind::Index { .. } => {}
            ExprKind::Call { f, args, .. } => {
                self.deps(f, st, sh, out);
                for a in args {
                    self.deps(a, st, sh, out);
                }
            }
            ExprKind::Bin { l, r, .. } => {
                self.deps(l, st, sh, out);
                self.deps(r, st, sh, out);
            }
            ExprKind::Un { e, .. } | ExprKind::Spread(e) | ExprKind::Omit { e, .. } | ExprKind::Throw(e) => self.deps(e, st, sh, out),
            ExprKind::If { c, t, f } => {
                self.deps(c, st, sh, out);
                self.deps(t, st, sh, out);
                self.deps(f, st, sh, out);
            }
            ExprKind::Tpl(parts) => {
                for p in parts {
                    if let TplPart::Expr(e) = p {
                        self.deps(e, st, sh, out);
                    }
                }
            }
            ExprKind::Arr(items) => {
                for i in items {
                    self.deps(i, st, sh, out);
                }
            }
            ExprKind::Rec(fields) => {
                for f in fields {
                    match f {
                        Field::Kv { v, .. } => self.deps(v, st, sh, out),
                        Field::Spread(e) => self.deps(e, st, sh, out),
                    }
                }
            }
            ExprKind::Catch { e, alt, .. } => {
                self.deps(e, st, sh, out);
                self.deps(alt, st, sh, out);
            }
        }
    }
    fn walk<'a>(&mut self, ss: &'a [Stmt], mut st: State, shadow: &IndexSet<String>, cl: &Closures<'a>, depth: &[NodeId]) -> State {
        let mut sh = shadow.clone();
        let mut local = cl.clone();
        for s in ss {
            if st.dead {
                break;
            }
            match &s.k {
                StmtKind::Let { e, .. } | StmtKind::Expr(e) => {
                    self.read(e, &mut st, &sh, &local, depth);
                    let mut d = vec![];
                    if !stmt_await(s) {
                        self.deps(e, &st, &sh, &mut d);
                    }
                    if self.unseen && self.guard == 0 && (has_call(e) || stmt_await(s)) { self.shows(&st); }
                    if self.unseen && stmt_await(s) {
                        st.last.iter().flat_map(|(k, v)| v.iter().map(move |w| (k.clone(), *w))).for_each(|(k, w)| { self.crossed.entry(w).or_insert((k, Span { start: w.0, end: w.1 })); });
                    }
                    if stmt_await(s) {
                        st.epoch += 1;
                        if self.action {
                            for (h, sp) in std::mem::take(&mut st.held) {
                                self.report(Code::HeldWrite, h, sp);
                            }
                            self.flush_next(true);
                        } else {
                            st.written.clear();
                            let held = self.joins.is_some();
                            self.flush_next(held);
                        }
                    }
                    if let StmtKind::Let { name, .. } = &s.k {
                        sh.insert(name.clone());
                        st.taint.insert(name.clone(), d);
                        match &e.k {
                            ExprKind::Fn { stmts: Some(ss), .. } if inferred_action(ss).is_some() => {
                                self.local_actions.insert(name.clone());
                            }
                            _ => {
                                self.local_actions.remove(name);
                            }
                        }
                        match closure_of(s) {
                            Some(c) => {
                                local.insert(name.clone(), c);
                            }
                            None => {
                                local.shift_remove(name);
                            }
                        }
                    }
                }
                // W-1c: a local written again — what it may hold now
                StmtKind::Write { target, e } if !target.is_ctx() && target.path.is_empty() && sh.contains(&target.name) => {
                    self.read(e, &mut st, &sh, &local, depth);
                    let mut d = vec![];
                    self.deps(e, &st, &sh, &mut d);
                    st.taint.entry(target.name.clone()).or_default().extend(d);
                }
                // ST-1, R10-1: a path into what a source holds whole is refused, and is no write of it
                StmtKind::Write { target, e } | StmtKind::Optimistic { target, e } if !target.path.is_empty() && !target.is_ctx() && !sh.contains(&target.name) && self.whole.is_some_and(|w| w(&target.name)) => {
                    for p in &target.path {
                        if let PathSeg::Expr(p) = p {
                            self.read(p, &mut st, &sh, &local, depth);
                        }
                    }
                    if !matches!(e.k, ExprKind::Fn { .. }) {
                        self.read(e, &mut st, &sh, &local, depth);
                    }
                }
                StmtKind::Write { target, e } | StmtKind::Optimistic { target, e } => {
                    for p in &target.path {
                        if let PathSeg::Expr(p) = p {
                            self.read(p, &mut st, &sh, &local, depth);
                        }
                    }
                    if !matches!(e.k, ExprKind::Fn { .. }) {
                        self.read(e, &mut st, &sh, &local, depth);
                    }
                    let k = key(&target.name, target.is_ctx());
                    let path: Path = target.path.iter().map(|p| match p { PathSeg::Name(n) => n.clone(), PathSeg::Expr(e) => index_key(e, &self.fixed, &self.nonzero) }).collect();
                    let mut back = false;
                    if matches!(s.k, StmtKind::Write { .. }) && !matches!(e.k, ExprKind::Fn { .. }) {
                        let mut d = vec![];
                        self.deps(e, &st, &sh, &mut d);
                        if d.iter().any(|(dk, dp, ep, _)| *dk == k && *ep < st.epoch && overlaps(dp, &path)) {
                            self.report(Code::StaleWriteBack, k.clone(), s.span);
                            back = true;
                        } else if self.action && st.epoch > 0 && self.collect.is_none() && matches!(s.k, StmtKind::Write { .. }) && d.iter().any(|(dk, dp, ep, _)| *dk == k && *ep == st.epoch && overlaps(dp, &path)) {
                            // AC-1h (round C1, N13-4): read after an `await` and written back — runs out together read one value
                            let after = Some((target.path.is_empty() && !target.is_ctx()).then(|| e.clone()));
                            if self.said.insert((Code::StaleNextRead, k.clone())) { self.out.push(Finding { code: Code::StaleNextRead, name: k.clone(), via: None, at: None, span: s.span, after }); }
                        } else if let Some((_, _, _, thru)) = d.iter().find(|(dk, dp, ep, _)| *dk == k && (self.action || *ep == st.epoch) && overlaps(dp, &path)) {
                            let at = thru.as_ref().map(|t| format!("through {t}"));
                            self.push_next(k.clone(), s.span, at);
                        }
                    } else if matches!(s.k, StmtKind::Write { .. }) && self.seen.contains(&k) {
                        self.push_next(k.clone(), s.span, None); // AC-1h: a functional write beside a plain read of its source
                    }
                    // AC-1g: the answer takes the server's answer, plain arguments and its own value at the write (the closure's
                    // argument): a row parameter, a local read from any source (before the `await` or after it), or a source
                    // read here, closures included, is not the server's
                    if !back && matches!(s.k, StmtKind::Write { .. }) && st.epoch > 0 && !target.is_ctx() && self.answered.map_or(false, |a| a(&target.name)) {
                        let mut ns = IndexSet::new();
                        crate::check::free_names(e, &HashSet::new(), &mut ns);
                        let local = ns.iter().find(|n| sh.contains(*n) && st.taint.get(*n).map_or(false, |t| !t.is_empty()));
                        let hit = local.or_else(|| ns.iter().find(|n| !sh.contains(*n) && self.stateful.map_or(false, |f| f(n))));
                        if let Some(n) = hit {
                            self.report_at(Code::StaleCapture, k.clone(), s.span, Some(n.clone()), None);
                        }
                    }
                    if self.unseen && matches!(s.k, StmtKind::Write { .. }) && target.path.is_empty() {
                        if self.guard == 0 && has_call(e) { self.shows(&st); }
                        st.last.insert(k.clone(), vec![(s.span.start, s.span.end)]);
                    }
                    st.written.entry(k.clone()).or_default().push(path);
                    if matches!(s.k, StmtKind::Write { .. }) && self.inferred {
                        st.held.entry(k).or_insert(s.span);
                    }
                }
                StmtKind::Return(e) => {
                    if let Some(e) = e {
                        self.read(e, &mut st, &sh, &local, depth);
                    }
                    self.shows(&st);
                    st.dead = true;
                }
                StmtKind::Throw(e) => {
                    self.read(e, &mut st, &sh, &local, depth);
                    self.shows(&st);
                    st.dead = true;
                }
                StmtKind::Sif { c, t, f } => {
                    self.read(c, &mut st, &sh, &local, depth);
                    let a = self.walk(t, st.clone(), &sh, &local, depth);
                    let b = self.walk(f, st.clone(), &sh, &local, depth);
                    st = merge(&[&a, &b]);
                }
                // 07 §5: a loop's body may not run, run once, or run again over what its last turn wrote
                StmtKind::For { name, e, body } => {
                    self.read(e, &mut st, &sh, &local, depth);
                    let mut bs = sh.clone();
                    bs.insert(name.clone());
                    let once = self.walk(body, st.clone(), &bs, &local, depth);
                    let again = self.walk(body, alive(&once), &bs, &local, depth);
                    st = merge(&[&st, &once, &again]);
                }
                StmtKind::Try { body, catch_name, handler, fin, .. } => {
                    let before = st.clone();
                    let g = u32::from(handler.is_some() || fin.is_some());
                    self.guard += g;
                    let b = self.walk(body, st.clone(), &sh, &local, depth);
                    self.guard = self.guard - g + u32::from(fin.is_some());
                    let caught = handler.as_ref().map(|h| {
                        let mut hs = sh.clone();
                        if let Some(n) = catch_name {
                            hs.insert(n.clone());
                        }
                        self.walk(h, merge(&[&before, &alive(&b)]), &hs, &local, depth)
                    });
                    self.guard -= u32::from(fin.is_some());
                    let end = match &caught {
                        Some(c) => merge(&[&b, c]),
                        None => b,
                    };
                    st = match fin {
                        Some(f) => {
                            let mut r = self.walk(f, merge(&[&before, &alive(&end)]), &sh, &local, depth);
                            r.dead = r.dead || end.dead;
                            r
                        }
                        None => end,
                    };
                }
                // AC-1 (D-7): an inline action that waits is launched as a declared one is, and the run's writes join its change
                StmtKind::Action(b) => {
                    if self.joins.is_none() {
                        let out = |n: &str| self.is_action.is_some_and(|a| a(n));
                        if action_waits(b) || action_joins(b, &out).is_some() {
                            self.joins = Some("action { … }".into());
                        }
                    }
                }
                StmtKind::Refresh(_) | StmtKind::Affects(_) => {}
            }
        }
        st
    }
}

/// AC-1c…AC-1e and AC-1g over one imperative run (`runFindings` in `ref/src/infer.ts`). `action`: the body is one change across
/// its awaits (AC-1); a plain run's change ends at each `await`. `inferred`: an action by AC-1b, the only kind HELD_WRITE
/// applies to. `bound`: the run's parameters. Each finding once per name, in source order.
pub fn run_findings(stmts: &[Stmt], action: bool, bound: &[String], inferred: bool, opts: &RunOpts) -> Vec<Finding> {
    run_walk(stmts, action, bound, inferred, opts, None).0
}
/// AC-1h (2026-11-27): the sources a run writes computed from their own value — what a caller's run takes on when it calls
/// an action that settles as it returns (its writes are the caller's); `ownNextWrites` in `ref/src/infer.ts`.
pub fn own_next_writes(stmts: &[Stmt], bound: &[String], opts: &RunOpts) -> Vec<String> {
    run_walk(stmts, false, bound, false, opts, Some(vec![])).1.unwrap_or_default()
}
fn run_walk(stmts: &[Stmt], action: bool, bound: &[String], inferred: bool, opts: &RunOpts, collect: Option<Vec<String>>) -> (Vec<Finding>, Option<Vec<String>>) {
    let mut w = Walker { out: vec![], said: HashSet::new(), action, inferred, answered: opts.answered, stateful: opts.stateful, is_action: opts.is_action, next: vec![], joins: None, local_actions: HashSet::new(), seen: Default::default(), next_at: HashMap::new(), next_span: HashMap::new(), stale_of: opts.stale_of, eq_deps: opts.eq_deps, collect, whole: opts.whole, fixed: HashSet::new(), nonzero: HashSet::new(), unseen: false, crossed: IndexMap::new(), visible: HashSet::new(), guard: 0 };
    w.unseen = action && !inferred && w.collect.is_none();
    let again = rebound(stmts);
    w.fixed = bound.iter().filter(|p| !again.contains(*p)).cloned().collect();
    w.nonzero = bound.iter().enumerate().filter(|(i, _)| opts.ptypes.get(*i).cloned().flatten().is_some_and(|t| nonzero_type(&t))).map(|(_, p)| p.clone()).collect();
    let sh: IndexSet<String> = bound.iter().cloned().collect();
    let mut taint: IndexMap<String, Vec<Dep>> = IndexMap::new();
    for (i, p) in bound.iter().enumerate() {
        if let Some(Some(t)) = opts.ptypes.get(i) {
            if !scalar_type(t) {
                taint.insert(p.clone(), vec![(format!("param {}", p), vec![], 0, None)]);
            }
        }
    }
    let end = w.walk(stmts, State { written: IndexMap::new(), held: IndexMap::new(), dead: false, taint, epoch: 0, last: IndexMap::new() }, &sh, &IndexMap::new(), &[]);
    if w.unseen && !end.dead { w.shows(&end); }
    let shown = std::mem::take(&mut w.visible);
    for (_, (k, sp)) in std::mem::take(&mut w.crossed).into_iter().filter(|(at, _)| !shown.contains(at)) {
        w.report_at(Code::HeldWrite, k, sp, Some("declared".into()), None);
    }
    // a declared action's writes after its last `await` land as it ends — unless it launches an action that waits there:
    // they join that change (AC-1h, D-7; 2026-11-27)
    let held = w.joins.is_some();
    w.flush_next(held);
    let held_writes: HashSet<String> = w.out.iter().filter(|f| f.code == Code::HeldWrite).map(|f| f.name.clone()).collect();
    w.out.retain(|f| f.code != Code::StaleNextRead || !held_writes.contains(&f.name));
    (w.out, w.collect)
}
/// AC-1h, AC-1d (2026-11-27): what an expression is computed from, read where it stands (an equation's: no locals) — the
/// names it reads, at their paths, as a run's `deps` reads them (`exprDeps` in `ref/src/infer.ts`).
pub fn expr_deps(e: &Expr, out: &mut Vec<(String, Vec<String>)>) {
    let mut path: Path = vec![];
    let mut x = e;
    loop {
        match &x.k {
            ExprKind::Member { o, p, .. } => {
                path.insert(0, p.clone());
                x = o;
            }
            ExprKind::Index { o, i, .. } => {
                path.insert(0, lit_key(i));
                expr_deps(i, out);
                x = o;
            }
            _ => break,
        }
    }
    match &x.k {
        ExprKind::Id(n) => {
            out.push((n.clone(), path));
            return;
        }
        ExprKind::Use(_) => return,
        _ => {}
    }
    if x.id() != e.id() {
        expr_deps(x, out);
        return;
    }
    match &x.k {
        ExprKind::Fn { .. } | ExprKind::ServerFn { .. } | ExprKind::Draft { .. } | ExprKind::Pending(_) | ExprKind::Latest(_) | ExprKind::Lit(_) | ExprKind::Pre { .. } | ExprKind::Peek(_) | ExprKind::StyleMap { .. } | ExprKind::Await { .. } => {}
        ExprKind::Id(_) | ExprKind::Use(_) | ExprKind::Member { .. } | ExprKind::Index { .. } => {}
        ExprKind::Call { f, args, .. } => {
            expr_deps(f, out);
            for a in args {
                expr_deps(a, out);
            }
        }
        ExprKind::Bin { l, r, .. } => {
            expr_deps(l, out);
            expr_deps(r, out);
        }
        ExprKind::Un { e, .. } | ExprKind::Spread(e) | ExprKind::Omit { e, .. } | ExprKind::Throw(e) => expr_deps(e, out),
        ExprKind::If { c, t, f } => {
            expr_deps(c, out);
            expr_deps(t, out);
            expr_deps(f, out);
        }
        ExprKind::Tpl(parts) => {
            for p in parts {
                if let TplPart::Expr(e) = p {
                    expr_deps(e, out);
                }
            }
        }
        ExprKind::Arr(items) => {
            for i in items {
                expr_deps(i, out);
            }
        }
        ExprKind::Rec(fields) => {
            for f in fields {
                match f {
                    Field::Kv { v, .. } => expr_deps(v, out),
                    Field::Spread(e) => expr_deps(e, out),
                }
            }
        }
        ExprKind::Catch { e, alt, .. } => {
            expr_deps(e, out);
            expr_deps(alt, out);
        }
    }
}

/// W-1c (2026-11-29): a write of a `let` in `lets` (the block's own locals, and its blocks'), its whole value: a local written
/// again, no state. `ref/src/infer.ts` `localWrite`.
pub fn local_write(t: &crate::ast::Target, lets: &HashSet<String>) -> bool {
    !t.is_ctx() && t.path.is_empty() && lets.contains(&t.name)
}
/// 06 AC-1m (2026-12-02, round D1): whether an expression awaits, outside the closures written in it. ref's `awaitIn`.
fn await_in(e: &Expr) -> bool {
    match &e.k {
        ExprKind::Await { .. } => true,
        ExprKind::Fn { .. } | ExprKind::ServerFn { .. } => false,
        _ => crate::ast::children(crate::ast::Node::E(e), false).into_iter().any(node_awaits),
    }
}
fn node_awaits(n: crate::ast::Node) -> bool {
    match n {
        crate::ast::Node::E(e) => await_in(e),
        crate::ast::Node::S(s) => crate::ast::children(crate::ast::Node::S(s), false).into_iter().any(node_awaits),
        _ => false,
    }
}
/// AC-1m: whether a run's own statements await (not a closure written in it, nor an inline action). ref's `stmtsAwait`.
pub fn stmts_await(ss: &[Stmt]) -> bool {
    ss.iter().any(|s| match &s.k {
        StmtKind::Sif { c, t, f } => await_in(c) || stmts_await(t) || stmts_await(f),
        StmtKind::For { e, body, .. } => await_in(e) || stmts_await(body),
        StmtKind::Try { body, handler, fin, .. } => stmts_await(body) || handler.as_deref().is_some_and(stmts_await) || fin.as_deref().is_some_and(stmts_await),
        StmtKind::Action(_) => false,
        StmtKind::Write { target, e } | StmtKind::Optimistic { target, e } => await_in(e) || target.path.iter().any(|p| matches!(p, PathSeg::Expr(x) if await_in(x))),
        StmtKind::Let { e, .. } | StmtKind::Expr(e) | StmtKind::Throw(e) | StmtKind::Return(Some(e)) => await_in(e),
        _ => false,
    })
}
/// AC-1m: the calls and the writes of a run, each with whether an `await` of the run may have passed before it, in the
/// order they are written. ref's `awaitOrder`.
pub fn await_order(stmts: &[Stmt]) -> (Vec<(&Expr, bool)>, Vec<(&Stmt, bool)>) {
    fn expr<'a>(e: &'a Expr, after: bool, calls: &mut Vec<(&'a Expr, bool)>) {
        match &e.k {
            ExprKind::Fn { .. } | ExprKind::ServerFn { .. } => return,
            ExprKind::Call { args, .. } => calls.push((e, after || args.iter().any(await_in))),
            _ => {}
        }
        for c in crate::ast::children(crate::ast::Node::E(e), false) {
            node(c, after, calls);
        }
    }
    fn node<'a>(n: crate::ast::Node<'a>, after: bool, calls: &mut Vec<(&'a Expr, bool)>) {
        match n {
            crate::ast::Node::E(x) => expr(x, after, calls),
            crate::ast::Node::S(s) => {
                for c in crate::ast::children(crate::ast::Node::S(s), false) {
                    node(c, after, calls);
                }
            }
            _ => {}
        }
    }
    fn walk<'a>(ss: &'a [Stmt], mut seen: bool, calls: &mut Vec<(&'a Expr, bool)>, writes: &mut Vec<(&'a Stmt, bool)>) -> bool {
        for s in ss {
            match &s.k {
                StmtKind::Sif { c, t, f } => {
                    expr(c, seen, calls);
                    let c2 = seen || await_in(c);
                    let a = walk(t, c2, calls, writes);
                    let b = walk(f, c2, calls, writes);
                    seen = c2 || a || b;
                }
                StmtKind::For { e, body, .. } => {
                    expr(e, seen, calls);
                    let inner = seen || await_in(e) || stmts_await(body);
                    walk(body, inner, calls, writes);
                    seen = inner;
                }
                StmtKind::Try { body, handler, fin, .. } => {
                    let b = walk(body, seen, calls, writes);
                    let h = walk(handler.as_deref().unwrap_or(&[]), b, calls, writes);
                    seen = walk(fin.as_deref().unwrap_or(&[]), h, calls, writes);
                }
                StmtKind::Action(_) => {}
                StmtKind::Write { target, e } | StmtKind::Optimistic { target, e } => {
                    for p in &target.path {
                        if let PathSeg::Expr(x) = p {
                            expr(x, seen, calls);
                        }
                    }
                    expr(e, seen, calls);
                    writes.push((s, seen || await_in(e)));
                    seen = seen || stmts_await(std::slice::from_ref(s));
                }
                StmtKind::Let { e, .. } | StmtKind::Expr(e) | StmtKind::Throw(e) | StmtKind::Return(Some(e)) => {
                    expr(e, seen, calls);
                    seen = seen || await_in(e);
                }
                _ => {}
            }
        }
        seen
    }
    let (mut calls, mut writes) = (vec![], vec![]);
    walk(stmts, false, &mut calls, &mut writes);
    calls.sort_by_key(|(e, _)| if e.span.is_none() { 0 } else { e.span.start });
    writes.sort_by_key(|(s, _)| if s.span.is_none() { 0 } else { s.span.start });
    (calls, writes)
}
