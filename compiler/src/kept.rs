//! SC-2d (2026-12-16): which values an imperative run holds past the moment it took them (`ref/src/kept.ts`). A store's
//! value is read through a proxy that follows the store, so a local or a parameter read after an `await`, or by a closure
//! that runs later, would show what another click has written since; SC-2 makes it the value as it was. The emitted code
//! copies those values, and only those, where they are taken (`__rt.keep`, ref/compile/keep.ts). A callback `map` or
//! `forEach` runs is read as the code around it: what it names is kept if its own `await`, a closure or an inline action in
//! it reads it.

use crate::ast::{Expr, ExprKind, PathSeg, Stmt, StmtKind};
use crate::visit::{free_names, Sub};
use crate::infer::stmt_await;
use crate::locals::first;
use crate::uses::RUNS;
use indexmap::{IndexMap, IndexSet};
use std::collections::{HashMap, HashSet};

/// The prelude's functions that run a closure they are given before they answer (`filter(xs, f)`), where no declaration
/// takes the name.
const PRELUDE_RUNS: &[&str] = &["every", "filter", "indexOf", "map"];
/// `params`: the run's parameters to keep as it starts; `sites`: each `let` whose value is kept, each `for` whose list is;
/// `fns`: the parameters an expression-bodied closure keeps as it is called (a statement-bodied one is a run of its own).
#[derive(Default)]
pub struct Kept {
    pub params: HashSet<String>,
    pub sites: HashSet<*const Stmt>,
    pub fns: HashMap<*const Expr, HashSet<String>>,
    /// SC-2e: each expression run after an `await` of its run, with the names the run binds around it.
    pub late: Vec<(*const Expr, HashSet<String>)>,
    /// SC-2e (2026-12-17): each closure the run hands to a call that may run it later, with the names the run binds where
    /// it makes it: `true` for a value the run took (a parameter, a `let` of data, a loop's element), `false` for a
    /// function or a constant.
    pub handed: Vec<(*const Expr, HashMap<String, bool>)>,
    /// 07 §5a: each assignment of a local, with the `let` it assigns: what one holds past the moment, the other gave it.
    given: Vec<(*const Stmt, *const Stmt)>,
    /// CP-9b: how many blocks were walked. A loop in a loop is walked twice on each of the outer one's turns, so past
    /// `infer::WALKS` the walk stops and the body is refused.
    walks: usize,
    pub deep: bool,
}
/// An expression that makes a primitive or a closure: there is nothing to copy.
pub fn flat(e: &Expr) -> bool {
    match &e.k {
        ExprKind::Lit(_) | ExprKind::Tpl(_) | ExprKind::Fn { .. } | ExprKind::Pending(_) | ExprKind::Un { .. } => true,
        ExprKind::Bin { op, l, r } => !matches!(op.as_str(), "??" | "||" | "&&") || flat(l) && flat(r),
        ExprKind::If { t, f, .. } => flat(t) && flat(f),
        _ => false,
    }
}

/// `old`: what was bound before the last `await`, by its number; a name's binding is the last one made. `dead`: no path
/// goes on from here (each `return`ed or threw), so nothing of this branch reaches the statements after it.
#[derive(Clone, Default)]
struct State {
    scope: IndexMap<String, usize>,
    old: IndexSet<usize>,
    waited: bool,
    dead: bool,
}
impl State {
    /// What another path that reaches the same point brings: its waits and what it made old.
    fn join(&mut self, o: &State) {
        self.waited |= o.waited;
        self.old.extend(o.old.iter().copied());
    }
    /// The state after the paths that go on (`dead` when none does).
    fn after(&mut self, paths: &[&State]) {
        let on: Vec<&&State> = paths.iter().filter(|p| !p.dead).collect();
        if on.is_empty() { self.dead = true; }
        for p in on { self.join(p); }
    }
}
/// What a name is bound by: the run's own parameter, a statement, or a parameter of a closure in the run (`true`: an
/// expression-bodied one).
#[derive(Clone, Copy)]
enum By {
    Param,
    Site(*const Stmt),
    Fn(*const Expr, bool),
}
struct Walk<'d> {
    bound: Vec<(String, By)>,
    out: Kept,
    declared: &'d dyn Fn(&str) -> bool,
    called: HashSet<*const Expr>,
}
impl Walk<'_> {
    fn keep(&mut self, b: usize) {
        match &self.bound[b] {
            (_, By::Site(s)) => { self.out.sites.insert(*s); }
            (n, By::Param) => { self.out.params.insert(n.clone()); }
            (n, By::Fn(f, true)) => { self.out.fns.entry(*f).or_default().insert(n.clone()); }
            (_, By::Fn(_, false)) => {}
        }
    }
    fn bind(&mut self, st: &mut State, name: &str, by: By) -> usize {
        self.bound.push((name.to_string(), by));
        st.scope.insert(name.to_string(), self.bound.len() - 1);
        self.bound.len() - 1
    }
    /// An expression evaluated at this point of the run.
    fn eval(&mut self, e: &Expr, st: &State) {
        if st.waited {
            // told once, however often a loop is walked
            let names: HashSet<String> = st.scope.keys().cloned().collect();
            if !self.out.late.iter().any(|(x, had)| std::ptr::eq(*x, e) && *had == names) { self.out.late.push((e, names)); }
        }
        self.read(e, st)
    }
    /// A closure's body: run where it stands, or (`later`) once everything bound here may have moved on.
    fn enter(&mut self, f: &Expr, st: &State, later: bool) {
        let ExprKind::Fn { params, body, stmts, .. } = &f.k else { return };
        let mut c = st.clone();
        if later { let now: Vec<usize> = c.scope.values().copied().collect(); c.old.extend(now); }
        for p in params { self.bind(&mut c, p, By::Fn(f, stmts.is_none())); }
        match stmts { Some(ss) => self.run(ss, &mut c), None => self.eval(body, &c) }
    }
    fn read(&mut self, e: &Expr, st: &State) {
        match &e.k {
            ExprKind::Id(n) => { if let Some(&b) = st.scope.get(n) { if st.old.contains(&b) { self.keep(b); } } }
            ExprKind::Fn { .. } => self.enter(e, st, true),
            ExprKind::ServerFn { .. } | ExprKind::Draft { .. } => {
                let mut ns = IndexSet::new();
                free_names(e, &HashSet::new(), &mut ns);
                for n in ns { if let Some(&b) = st.scope.get(&n) { self.keep(b); } }
            }
            ExprKind::Call { f, args, .. } => {
                // SC-2e: a closure of the run's, called after it waited
                if let (true, ExprKind::Id(n)) = (st.waited, &f.k) {
                    if let Some(By::Site(s)) = st.scope.get(n).map(|&b| self.bound[b].1) {
                        // SAFETY: a statement of the run being walked
                        if let StmtKind::Let { e: g @ Expr { k: ExprKind::Fn { .. }, .. }, .. } = &unsafe { &*s }.k {
                            if self.called.insert(g) { self.enter(g, st, false); }
                        }
                    }
                }
                let runs = match &f.k {
                    ExprKind::Member { o, p, .. } if RUNS.contains(&p.as_str()) => { self.read(o, st); true }
                    // called where it stands
                    ExprKind::Fn { .. } => { self.enter(f, st, false); false }
                    ExprKind::Id(n) if PRELUDE_RUNS.contains(&n.as_str()) && !st.scope.contains_key(n) && !(self.declared)(n) => true,
                    _ => { self.read(f, st); false }
                };
                for a in args {
                    if runs && matches!(a.k, ExprKind::Fn { .. }) { self.enter(a, st, false); continue; }
                    if matches!(a.k, ExprKind::Fn { .. }) {
                        let taken: HashMap<String, bool> = st.scope.iter().map(|(n, &b)| (n.clone(), match self.bound[b].1 {
                            // SAFETY: a statement of the run being walked
                            By::Site(s) => match &unsafe { &*s }.k { StmtKind::Let { e, .. } => !flat(e), _ => true },
                            _ => true,
                        })).collect();
                        if !self.out.handed.iter().any(|(x, had)| std::ptr::eq(*x, a) && *had == taken) { self.out.handed.push((a, taken)); }
                    }
                    self.read(a, st);
                }
            }
            _ => e.parts(&mut |p, _| if let Sub::E(x) | Sub::K(x) = p { self.read(x, st) }),
        }
    }
    fn run(&mut self, ss: &[Stmt], st: &mut State) {
        self.out.walks += 1;
        if self.out.walks > crate::infer::WALKS { self.out.deep = true; return; }
        for s in ss {
            // 2026-12-17: what follows a `return` or a `throw` is not reached from it
            if st.dead { break; }
            match &s.k {
                StmtKind::Let { e, .. } | StmtKind::Expr(e) => {
                    self.eval(first(e), st);
                    if let Some(By::Site(l)) = s.to.as_deref().and_then(|x| st.scope.get(x)).map(|&b| self.bound[b].1) { self.out.given.push((s, l)); }
                    if stmt_await(s) { st.waited = true; let now: Vec<usize> = st.scope.values().copied().collect(); st.old.extend(now); }
                    if let StmtKind::Let { name, .. } = &s.k { self.bind(st, name, By::Site(s)); }
                }
                StmtKind::Write { target, e } | StmtKind::Optimistic { target, e } => {
                    for p in &target.path { if let PathSeg::Expr(p) = p { self.eval(p, st); } }
                    // W-6: a function written to a source is applied at the write
                    if matches!(e.k, ExprKind::Fn { .. }) { self.enter(e, st, false); } else { self.eval(e, st); }
                }
                StmtKind::Throw(e) | StmtKind::Return(Some(e)) => { self.eval(e, st); st.dead = true; }
                StmtKind::Return(None) => st.dead = true,
                StmtKind::Refresh(_) | StmtKind::Affects(_) => {}
                // only a branch that goes on reaches what follows: `if (c) { await ask(); return }` leaves it unwaited
                StmtKind::Sif { c, t, f } => {
                    self.eval(c, st);
                    let (mut a, mut b) = (st.clone(), st.clone());
                    self.run(t, &mut a);
                    self.run(f, &mut b);
                    st.after(&[&a, &b]);
                }
                // each turn's variable is an element of the list as it was when the loop started: old once a turn has waited
                StmtKind::For { name, e, body } => {
                    self.eval(e, st);
                    let mut b = st.clone();
                    let v = self.bind(&mut b, name, By::Site(s));
                    self.run(body, &mut b);
                    // a body that always leaves the run has no second turn, and the loop goes on only when it had none
                    if !b.dead && b.old.iter().any(|x| !st.old.contains(x)) { b.old.insert(v); self.run(body, &mut b); }
                    if !b.dead { st.join(&b); }
                }
                // the handler and `finally` start wherever the body stopped, a branch that returned included; what follows
                // is reached from the body or the handler when it goes on, then through `finally`
                StmtKind::Try { body, catch_name, handler, fin, .. } => {
                    let mut b = st.clone();
                    self.run(body, &mut b);
                    let mut any = st.clone();
                    any.join(&b);
                    let mut on = vec![b];
                    if let Some(h) = handler {
                        let mut c = any.clone();
                        if let Some(n) = catch_name { c.scope.shift_remove(n); }
                        self.run(h, &mut c);
                        any.join(&c);
                        on.push(c);
                    }
                    let mut next = st.clone();
                    next.after(&on.iter().collect::<Vec<_>>());
                    if let Some(f) = fin {
                        self.run(f, &mut any);
                        if !next.dead { self.run(f, &mut next); }
                        next.dead |= any.dead;
                    }
                    st.waited = next.waited;
                    st.old = next.old;
                    st.dead = next.dead;
                }
                // an inline action starts now and runs past this run's next statement: its own `await`s age what it names
                StmtKind::Action(body) => self.run(body, &mut st.clone()),
            }
        }
    }
}
/// `declared`: whether a name is declared around the run (one of the prelude's may be). `waited`: whether the run's caller
/// had waited (SC-2e).
pub fn kept(stmts: &[Stmt], params: &[String], declared: &dyn Fn(&str) -> bool, waited: bool) -> Kept {
    let (mut w, mut st) = (Walk { bound: vec![], out: Kept::default(), declared, called: HashSet::new() }, State { waited, ..State::default() });
    for p in params { w.bind(&mut st, p, By::Param); }
    w.run(stmts, &mut st);
    let given = std::mem::take(&mut w.out.given);
    let more: Vec<_> = given.iter().filter(|(_, l)| w.out.sites.contains(l)).map(|g| g.0).collect();
    w.out.sites.extend(more);
    w.out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ast::Decl;

    /// The names kept by an action `a(<params>) { <body> }`, as `ref/units.ts` `only_values_read_later_are_kept` lists them.
    /// SC-2e: what runs after a wait, as `ref/units.ts` `late_reads_follow_the_first_wait` lists it.
    fn late(body: &str, waited: bool) -> String {
        let text = format!("export default component App() {{\n  action a(row) {{\n{body}\n  }}\n  <p />\n}}\n");
        let program = crate::parse::parse_program(&text).unwrap();
        let Some(Decl::Component { decls, .. }) = program.decls.first() else { unreachable!() };
        let Some(Decl::Action { params, body, .. }) = decls.iter().find(|d| matches!(d, Decl::Action { .. })) else { unreachable!() };
        let k = kept(body, params, &|_| false, waited);
        // SAFETY: expressions of `program`, alive here
        k.late.iter().map(|(e, _)| crate::show::show(unsafe { &**e })).collect::<Vec<_>>().join("; ")
    }
    #[test]
    fn late_reads_follow_the_first_wait() {
        let got: Vec<String> = [
            ("let n = row.name\nawait f(row)\nout := n", false),
            ("out := row.name", false),
            ("out := row.name", true),
            ("let say = () => row.x\nawait f()\nsay()", false),
            ("if (c) { await f() }\nout := row.name", false),
            ("try { await f() } catch (e) { out := e }", false),
            ("out := v => v + row.name\nawait f()", false),
        ].iter().map(|(b, w)| late(b, *w)).chain(LATE_PATHS.iter().map(|b| late(b, false))).collect();
        assert_eq!(got, LATE_WANT);
    }
    /// 2026-12-17: only a path that goes on reaches what follows (`ref/units.ts` `LATE_PATHS`)
    const LATE_PATHS: [&str; 8] = ["if (c) { try { await f() } catch (e) {} return }\nout := row.name", "if (c) { await f()\nthrow g(row.id) }\nout := row.name", "try { await f()\nreturn } catch (e) { out := row.name }\nout := row.id", "try { await f()\nreturn } finally { out := row.name }\nout := row.id", "if (c) { await f() } else { return }\nout := row.name", "for (const x of rows) { await f(x)\nreturn }\nout := row.name", "try { await f() } catch (e) { return }\nout := row.name", "try { return } catch (e) { await f() }\nout := row.name"];
    const LATE_WANT: [&str; 15] = ["n", "", "row.name", "say(…); row.x", "row.name", "e", "", "", "g(…)", "row.name; row.id", "row.name", "row.name", "", "row.name", "row.name"];
    fn names(body: &str) -> String {
        let text = format!("export default component App() {{\n  action a(row) {{\n{body}\n  }}\n  <p />\n}}\n");
        let program = crate::parse::parse_program(&text).unwrap();
        fn find<'a>(ds: &'a [Decl]) -> Option<(&'a [String], &'a [Stmt])> {
            ds.iter().find_map(|d| match d {
                Decl::Action { params, body, .. } => Some((params.as_slice(), body.as_slice())),
                Decl::Component { decls, .. } => find(decls),
                _ => None,
            })
        }
        let (params, body) = find(&program.decls).unwrap();
        let k = kept(body, params, &|n| n == "every", false);
        let mut out: Vec<String> = k.params.iter().cloned().collect();
        // SAFETY: statements of `program`, alive here
        out.extend(k.sites.iter().map(|s| match &unsafe { &**s }.k { StmtKind::Let { name, .. } | StmtKind::For { name, .. } => name.clone(), _ => unreachable!() }));
        out.extend(k.fns.values().flatten().cloned());
        out.sort();
        out.join(",")
    }
    #[test]
    fn only_values_read_later_are_kept() {
        for (body, want) in [
            ("let n = row.name\nawait f(row)\nout := n", "n"),
            ("await f(row)\nout := row.name", "row"),
            ("await f(row)\nlet r = row\nout := r.name", "row"),
            ("let r = rows[0]\nout := r.name\nawait f(r)", ""),
            ("let r = rows.map(x => x.id + row.id)\nawait f(r)", ""),
            ("onFlush(() => { out := row.name })", "row"),
            ("if (c) { await f() }\nout := row.name", "row"),
            ("for (const x of rows) { await f(x.id) }", "x"),
            ("for (const x of rows) { out := x.name }", ""),
            ("try { await f() } catch (row) { out := row.name }", ""),
            ("try { await f() } catch (e) { out := row.name }", "row"),
            ("out := v => v + row.name\nawait f()", ""),
            ("await f()\nout := v => v + row.name", "row"),
            ("let say = () => row.name\nsay()", "row"),
            ("action { await f(row.id) }\nout := row.name", ""),
            // a callback run now: its own `await`, a closure or an inline action in it
            ("ids.forEach(i => { await f(i)\nout := row.name })", "row"),
            ("ids.forEach(i => { await f(row.id)\nout := i })", ""),
            ("ids.forEach(i => { action { await f(i)\nout := row.name } })", "row"),
            ("let fs = ids.map(i => () => row.name)\nfs[0]()", "row"),
            ("let fs = ids.map(i => { return () => row.name })\nfs[0]()", "row"),
            ("let fs = rows.map(r => () => r.name)\nfs[0]()", "r"),
            ("let ns = ids.map(i => ids.filter(j => j != row.id).length)", ""),
            ("let ns = ids.map(row => () => i.name)", ""),
            ("out := v => v.map(x => () => row.name)", "row"),
            ("out := v => v.map(x => x + row.name)\nawait f()", ""),
            ("let n = (() => { return row.name })()", ""),
            ("let g = (() => () => row.name)()", "row"),
            ("Promise.all(ids.map(i => { let r = await f(i)\nout := row.name }))", "row"),
            // the prelude's, unless the module declares the name (here, `every`)
            ("await f()\nout := v => filter(v, x => x != row.id)", "row"),
            ("out := v => filter(v, x => x != row.id)\nawait f()", ""),
            ("out := v => every(v, x => x != row.id)\nawait f()", "row"),
            ("let filter = held\nout := v => filter(v, x => x != row.id)", "row"),
            ("ids.forEach(i => { let n = row.name\nlet m = rows[i]\nawait f(n)\nout := m.name })", "m"),
        ] {
            assert_eq!(names(body), want, "{body}");
        }
    }
}
