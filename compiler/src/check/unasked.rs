//! Advice (2026-12-22) about an action that says nothing when it is wrong: a `try` that waits for nothing (AC-7), and a
//! guess whose answer nothing asks for again (AC-3, AC-4).

use super::clicked::Starts;
use super::*;

/// What a call or a field is read from: `props` in `props.on.done(x)`.
fn root(e: &Expr) -> &Expr {
    match &e.k {
        ExprKind::Member { o, .. } | ExprKind::Index { o, .. } => root(o),
        _ => e,
    }
}
fn calls(e: &Expr) -> bool {
    match &e.k {
        ExprKind::Call { .. } => true,
        ExprKind::Fn { .. } => false,
        _ => children(Node::E(e), false).into_iter().any(|n| matches!(n, Node::E(x) if calls(x))),
    }
}

/// What a run does in the order it is written: starts work nobody waits for, waits (for work of that name, or `""`), or asks a
/// question again. at: the blocks it stands in, outermost first.
enum What { Drop, Wait, Ask }
struct Step { what: What, name: String, line: i64, at: Vec<*const Stmt> }

impl<'a> Checker<'a> {
    /// What a call is named, if what it does takes time and changes something.
    fn work(&self, e: &Expr, env: EId, drop: bool) -> Option<String> {
        let ExprKind::Call { f, .. } = &e.k else { return None };
        let t = if let ExprKind::Id(n) = &f.k { self.lookup(env, n).map(|t| &self.syms[t]) } else { None };
        let does = match t.map(|t| (t.kind, t)) {
            Some((SymKind::Import, t)) => t.io && t.returns_promise && !(drop && t.rejects_declared),
            Some((SymKind::Server, t)) => t.io,
            _ => (matches!(f.k, ExprKind::Id(_)) || field_path(f).is_some()) && self.value_of(f, env).awaits,
        };
        does.then(|| show(f))
    }
    fn steps(&self, ss: &[Stmt], env: EId, up: &[*const Stmt], out: &mut Vec<Step>) {
        let at: Vec<*const Stmt> = up.iter().copied().chain([ss.as_ptr()]).collect();
        for s in ss {
            let mut step = |what, name| out.push(Step { what, name, line: s.line as i64, at: at.clone() });
            let e = match &s.k {
                StmtKind::Expr(e) | StmtKind::Let { e, .. } | StmtKind::Write { e, .. } | StmtKind::Optimistic { e, .. } | StmtKind::Return(Some(e)) => Some(e),
                _ => None,
            };
            if let StmtKind::Refresh(name) = &s.k { step(What::Ask, name.clone()); }
            else if crate::infer::stmt_await(s) {
                let e = match e { Some(Expr { k: ExprKind::Catch { e, .. }, .. }) => Some(&**e), e => e };
                let name = if let Some(Expr { k: ExprKind::Await { e, .. }, .. }) = e { self.work(e, env, false) } else { None };
                step(What::Wait, name.unwrap_or_default());
            } else if let Some(name) = e.filter(|_| matches!(s.k, StmtKind::Expr(_) | StmtKind::Let { .. })).and_then(|e| self.work(e, env, true)) { step(What::Drop, name); }
            match &s.k {
                StmtKind::Sif { t, f, .. } => for b in [t, f] { self.steps(b, env, &at, out); },
                StmtKind::For { body, .. } => self.steps(body, env, &at, out),
                StmtKind::Try { body, handler, fin, .. } => for b in [Some(body), handler.as_ref(), fin.as_ref()].into_iter().flatten() { self.steps(b, env, &at, out); },
                _ => {}
            }
        }
    }
    /// AC-4 (2026-12-23), advice: a run asks a question again before the work it follows is done: `save(x); refresh list`, where
    /// nobody waits for `save`, and `refresh list; await save(x)`. What comes back is the old answer. Silent where the run asks
    /// again later.
    pub(super) fn refresh_too_early(&mut self) {
        let mut said = vec![];
        for r in self.runs.bodies() {
            let mut steps = vec![];
            self.steps(r.stmts, r.env, &[], &mut steps);
            for (i, q) in steps.iter().enumerate() {
                if !matches!(q.what, What::Ask) || steps[i + 1..].iter().any(|x| matches!(x.what, What::Ask) && (x.name == q.name || self.lookup(r.env, &x.name).is_some_and(|s| matches!(self.syms[s].kind, SymKind::Import | SymKind::Fn | SymKind::Server)))) { continue; }   // AC-4a: a function asks for all that calls it
                let from = steps[..i].iter().rposition(|x| matches!(x.what, What::Wait)).map_or(0, |i| i + 1);
                let started = steps[from..i].iter().find(|x| matches!(x.what, What::Drop) && q.at.contains(x.at.last().unwrap()));
                let first = steps[..i].iter().all(|x| matches!(x.what, What::Ask));
                let next = steps[i + 1..].iter().find(|x| !matches!(x.what, What::Ask)).filter(|x| first && matches!(x.what, What::Wait) && !x.name.is_empty() && x.at.contains(q.at.last().unwrap()));
                let asks = format!("`refresh {}` asks again before", q.name);
                if let Some(Step { name, .. }) = started {
                    said.push((q.line, format!("{asks} `{name}(…)` is done: nothing here waits for it, so the answer that comes back is the old one. Write `await {name}(…)` before the `refresh`")));
                } else if let Some(Step { name, .. }) = next {
                    said.push((q.line, format!("{asks} `{name}(…)` has changed anything, and nothing asks after it: the page keeps the old answer. Write the `refresh` after the `await`")));
                }
            }
        }
        for (line, msg) in said { self.report.advise(Span::NONE, line, "REFRESH_TOO_EARLY", "AC-4", msg); }
    }
    /// A `try` that waits for nothing and drops the promise of a JS call: what follows runs before the work is done, and its
    /// `catch` never sees a refusal. Silent where another statement calls something: the `catch` may be for that. A call
    /// declared `rejects(…)` is `REJECTION_DROPPED`.
    pub(super) fn catch_without_await(&mut self, body: &[Stmt], env: EId) {
        if first_await(body).is_some() { return; }
        let mut first: Option<(String, i64)> = None;
        for s in body {
            match &s.k {
                StmtKind::Expr(Expr { k: ExprKind::Call { f, .. }, .. }) if s.to.is_none() && matches!(f.k, ExprKind::Id(_)) => {
                    let ExprKind::Id(n) = &f.k else { return };
                    let Some(t) = self.lookup(env, n).map(|t| &self.syms[t]) else { return };
                    if t.kind != SymKind::Import || !t.io || !t.returns_promise || t.rejects_declared { return; }
                    first.get_or_insert((t.name.clone(), s.line as i64));
                }
                StmtKind::Expr(e) | StmtKind::Write { e, .. } | StmtKind::Optimistic { e, .. } | StmtKind::Let { e, .. } if !calls(e) => {}
                _ => return,
            }
        }
        let Some((f, line)) = first else { return };
        self.report.advise(Span::NONE, line, "CATCH_WITHOUT_AWAIT", "AC-7", format!("`{f}(…)` answers a promise, and nothing in this `try` waits for it: what follows runs before the work is done, and a refusal never reaches the `catch`. Write `await {f}(…)`, or move the call out of the `try` if nothing depends on it."));
    }

    /// An action guesses a server's answer, waits, and nothing asks for the answer again: the guess leaves with the action,
    /// and the page goes back to the old answer though the server took the change. Only where all that can ask again is here
    /// to be read: the action is started by clicks alone, calls JavaScript and nothing that could refresh, and moves nothing
    /// the question reads.
    pub(super) fn guess_without_refresh(&mut self, starts: &Starts) {
        let kind = |c: &Self, env: EId, e: &Expr| match &e.k { ExprKind::Id(n) => c.lookup(env, n).map(|s| c.syms[s].kind), _ => None };
        // a handler that does more than start one action may ask again after it
        let mut more: HashSet<SId> = HashSet::new();
        for h in self.walk.handlers() {
            if !matches!(h.h.k, ExprKind::Fn { .. }) { continue; }
            let (mut started, mut asks): (HashSet<SId>, bool) = Default::default();
            Sub::E(h.h).visit(&mut |n| {
                match n {
                    Node::S(Stmt { k: StmtKind::Refresh(_), .. }) => asks = true,
                    Node::E(Expr { k: ExprKind::Id(n), .. }) => started.extend(self.lookup(h.env, n).filter(|&s| self.syms[s].kind == SymKind::Action)),
                    Node::E(Expr { k: ExprKind::Call { f, .. }, .. }) => {
                        let r = root(f);
                        let k = kind(self, h.env, r);
                        asks |= if matches!(f.k, ExprKind::Member { .. }) { k == Some(SymKind::Props) || matches!(r.k, ExprKind::Use(_)) } else { k != Some(SymKind::Action) };
                    }
                    _ => {}
                }
                true
            });
            if asks || started.len() > 1 { more.extend(started); }
        }
        let mut said = vec![];
        for a in self.walk.actions() {
            if first_await(a.body).is_none() || self.click_regions(starts, &a.name, a.body, a.env, a.line).is_empty() { continue; }
            if self.lookup(a.env, &a.name).is_some_and(|s| self.syms[s].kind == SymKind::Action && self.syms[s].line == a.line && more.contains(&s)) { continue; }
            let mut asks = false;
            let mut wrote: HashSet<&str> = HashSet::new();
            let mut guesses: IndexMap<&str, i64> = IndexMap::new();
            Sub::S(a.body).visit(&mut |n| {
                match n {
                    Node::S(Stmt { k: StmtKind::Refresh(_), .. }) => asks = true,
                    Node::S(Stmt { k: StmtKind::Write { target, .. } | StmtKind::Optimistic { target, .. }, .. }) if target.is_ctx() => asks = true,
                    Node::S(Stmt { k: StmtKind::Write { target, .. }, .. }) => { wrote.insert(&target.name); }
                    Node::S(Stmt { k: StmtKind::Optimistic { target, .. }, line, .. }) => { guesses.entry(&target.name).or_insert(*line as i64); }
                    Node::E(e @ Expr { k: ExprKind::Id(_), .. }) => asks |= kind(self, a.env, e) == Some(SymKind::Action),
                    Node::E(Expr { k: ExprKind::Call { f, .. }, .. }) => {
                        let r = root(f);
                        let k = kind(self, a.env, r);
                        asks |= if let ExprKind::Id(n) = &f.k { !matches!(k, Some(SymKind::Import | SymKind::Fn | SymKind::Server)) && n != "onFlush" && n != "onSettled" } else { k == Some(SymKind::Props) || matches!(r.k, ExprKind::Use(_)) };
                    }
                    _ => {}
                }
                true
            });
            if asks { continue; }
            for (name, line) in guesses {
                let Some(id) = self.lookup(a.env, name) else { continue };
                let t = &self.syms[id];
                if !(t.kind == SymKind::Eq || t.kind == SymKind::Source && t.question) || wrote.contains(name) || !wrote.is_empty() && self.clicked.refreshed(id) { continue; }
                let Some((e, env)) = t.expr else { continue };
                let e = if let ExprKind::Catch { e, .. } = &e.k { &**e } else { e };
                let ExprKind::Await { e: q, stream: false, .. } = &e.k else { continue };   // a stream answers again by itself
                if !self.syms.pure_question(q, env) { continue; }
                let mut reads = IndexSet::new();
                free_names(q, &HashSet::new(), &mut reads);
                if reads.iter().any(|n| wrote.contains(n.as_str()) || !wrote.is_empty() && self.lookup(env, n).is_some_and(|s| self.syms[s].kind == SymKind::Eq)) { continue; }
                said.push((line, format!("The guess for `{name}` leaves when this action ends, and nothing asks for `{name}` again: the page goes back to the old answer, even if the server took the change. Write `refresh {name}` after the `try`, so it runs accepted or refused.")));
            }
        }
        for (line, msg) in said { self.report.advise(Span::NONE, line, "GUESS_WITHOUT_REFRESH", "AC-3", msg); }
    }
}
