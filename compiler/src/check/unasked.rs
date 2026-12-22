//! Advice (2026-12-22) about an action that says nothing when it is wrong: a `try` that waits for nothing (AC-7), and a
//! guess whose answer nothing asks for again (AC-3, AC-4).

use super::clicked::Starts;
use super::*;
use std::cell::RefCell;
use std::collections::BTreeSet;
use std::rc::Rc;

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
#[derive(Clone, Copy, PartialEq, PartialOrd, Eq, Ord)]
enum Calls { No, Maybe, Yes }
/// AC-4b: the declared questions something asks, and those it puts out of date.
#[derive(Default)]
struct Asked { asks: BTreeSet<String>, updates: BTreeSet<String> }
impl Asked {
    fn add(&mut self, from: &Asked) {
        self.asks.extend(from.asks.iter().cloned());
        self.updates.extend(from.updates.iter().cloned());
    }
}
/// What each function asks and changes, found once.
#[derive(Default)]
pub(super) struct Questions { of: RefCell<HashMap<SId, Rc<Asked>>> }
/// SF-5e: what server functions name, and what the page does.
#[derive(Default)]
pub(super) struct Sides { server: HashSet<SId>, page: HashSet<SId> }
impl Sides {
    pub(super) fn named(&mut self, s: SId, server: bool) { if server { self.server.insert(s); } else { self.page.insert(s); } }
}
fn loader(k: SymKind) -> bool { matches!(k, SymKind::Import | SymKind::Fn | SymKind::Server) }
struct Step { what: What, name: String, line: i64, at: Vec<*const Stmt> }

impl<'a> Checker<'a> {
    /// SF-5e (2026-12-23), advice: a JS import only server functions use, which does not say so, is in the page's files.
    pub(super) fn server_imports(&mut self, p: &Program, root: EId) {
        for d in &p.decls {
            let Decl::Import { type_only: false, reexport: false, resolved: None, side: None, names, from, pure, line, span, .. } = d else { continue };
            if from == "./prelude" { continue; }
            let used: Vec<SId> = names.iter().filter_map(|n| self.lookup(root, &n.alias)).filter(|&s| self.syms[s].kind == SymKind::Import).collect();
            if !used.iter().any(|s| self.sides.server.contains(s)) || used.iter().any(|&s| self.sides.page.contains(&s) || self.syms[s].side.is_some()) { continue; }
            let names = names.iter().map(|n| if n.name == n.alias { n.name.clone() } else { format!("{} as {}", n.name, n.alias) }).collect::<Vec<_>>().join(", ");
            self.report.advise(*span, *line as i64, "SERVER_IMPORT", "SF-5e", format!("only server functions use what this imports from \"{from}\", and nothing says that it is the server's: the module, with any secret in it, is in the files every visitor gets. Write `import server {}{{ {names} }} from \"{from}\"`", if *pure { "pure " } else { "" }));
        }
    }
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
    /// AC-4b: the declared JS functions a run of `n` calls, through the functions of this module and what the signatures of
    /// others say: the questions (`*`: something not read here), and what those commands may put out of date.
    fn asked_in(&self, sub: Sub<'a>, env: EId) -> Asked {
        let (mut out, mut calls) = (Asked::default(), IndexSet::new());
        self.calls_in(sub, env, &mut out, &mut calls);
        for g in calls { out.add(&self.asked(g)); }
        out
    }
    /// What `sub` asks by itself, and the functions it calls.
    fn calls_in(&self, sub: Sub<'a>, env: EId, out: &mut Asked, calls: &mut IndexSet<SId>) {
        sub.visit(&mut |n| {
            if let Node::E(Expr { k: ExprKind::Call { f, .. }, .. }) = n {
                let r = root(f);
                let g = if let ExprKind::Id(n) = &r.k { self.lookup(env, n) } else { None };
                if !matches!(f.k, ExprKind::Id(_)) {
                    if matches!(r.k, ExprKind::Use(_)) || g.is_some_and(|g| matches!(self.syms[g].kind, SymKind::Props | SymKind::Import)) { out.asks.insert("*".into()); }
                } else if let Some(g) = g.filter(|&g| self.syms[g].kind != SymKind::ErrClass) { calls.insert(g); }
            }
            true
        });
    }
    /// The rows of a function and of all it calls, found once for each: functions that call one another have the same. No
    /// recursion from one to the next, since a chain of them may be longer than the stack (CP-9b).
    fn asked(&self, g: SId) -> Rc<Asked> {
        struct At { g: SId, own: Asked, calls: Vec<SId>, next: usize, low: usize }
        if let Some(known) = self.questions.of.borrow().get(&g) { return known.clone(); }
        // the functions met and not finished, in the order met, and those of them on the way to here
        let (mut open, mut path): (Vec<At>, Vec<usize>) = Default::default();
        let mut met: HashMap<SId, usize> = HashMap::new();
        let enter = |g: SId, open: &mut Vec<At>, path: &mut Vec<usize>, met: &mut HashMap<SId, usize>| {
            let s = &self.syms[g];
            let (mut own, mut calls) = (Asked::default(), IndexSet::new());
            own.asks.extend(s.row.iter().filter(|_| !s.io).chain(s.asks.iter().flatten()).cloned());
            own.updates.extend(s.updates.iter().cloned());
            if s.row.is_some() || s.asks.is_some() {}   // its row says it all
            else if let Some((tail, at)) = s.fn_tail { self.calls_in(Sub::E(tail), at, &mut own, &mut calls); }
            else if let Some(ServerRejects::Body { body, env, .. }) = &s.server_rejects { self.calls_in(Sub::S(body), *env, &mut own, &mut calls); }
            else { own.asks.insert("*".into()); }
            met.insert(g, open.len());
            path.push(open.len());
            open.push(At { g, own, calls: calls.into_iter().collect(), next: 0, low: open.len() });
        };
        enter(g, &mut open, &mut path, &mut met);
        while let Some(&i) = path.last() {
            if let Some(&c) = open[i].calls.get(open[i].next) {
                open[i].next += 1;
                let known = self.questions.of.borrow().get(&c).cloned();
                if let Some(known) = known { open[i].own.add(&known); }
                else if let Some(&on) = met.get(&c) { open[i].low = open[i].low.min(on); }
                else { enter(c, &mut open, &mut path, &mut met); }
                continue;
            }
            path.pop();
            let by = path.last().copied();
            if open[i].low < i { let by = by.unwrap(); open[by].low = open[by].low.min(open[i].low); continue; }
            let mut own = Asked::default();
            let group: Vec<SId> = open.drain(i..).map(|x| { own.add(&x.own); x.g }).collect();
            if let Some(by) = by { open[by].own.add(&own); }
            let own = Rc::new(own);
            self.questions.of.borrow_mut().extend(group.into_iter().map(|g| (g, own.clone())));
        }
        self.questions.of.borrow()[&g].clone()
    }
    pub(super) fn exported_asked(&self, g: SId) -> (Vec<String>, Vec<String>) {
        let own = self.asked(g);
        (if own.asks.iter().all(|k| k == "*") { vec![] } else { own.asks.iter().cloned().collect() }, own.updates.iter().cloned().collect())
    }
    fn calls_row(&self, e: &'a Expr, env: EId, row: &str) -> Calls {
        let out = self.asked_in(Sub::E(e), env);
        if out.asks.contains(row) { Calls::Yes } else if out.asks.contains("*") { Calls::Maybe } else { Calls::No }
    }
    /// What to refresh here for the declared function `row`: itself, or a function of the module's scope that asks it.
    fn asker(&self, row: &str, env: EId) -> Option<String> {
        let mut found = vec![];
        let mut at = Some(env);
        while let Some(e) = at {
            for (n, s) in self.syms.names(e) {
                let t = &self.syms[s];
                if !loader(t.kind) || t.instantiating || self.lookup(env, n) != Some(s) { continue; }
                if t.row.as_deref() == Some(row) { return Some(n.to_string()); }
                if t.row.is_none() && self.asked(s).asks.contains(row) { found.push(n.to_string()); }
            }
            at = self.syms.outer(e);
        }
        found.into_iter().min()
    }
    /// AC-4b (2026-12-23), advice: a run calls a command whose row says `updates(f)`, and nothing in it asks again what called
    /// `f`: by `refresh`, by a write of the answer or of what the question reads, or by a call that may.
    pub(super) fn stale_after_update(&mut self) {
        let mut said: IndexSet<(i64, String)> = IndexSet::new();
        for r in self.runs.bodies() {
            let kind = |e: &Expr| if let ExprKind::Id(n) = &e.k { self.lookup(r.env, n) } else { None };
            let command = |mut e: &Expr| {
                while let ExprKind::Catch { e: x, .. } | ExprKind::Await { e: x, .. } = &e.k { e = x; }
                matches!(&e.k, ExprKind::Call { f, .. } if kind(f).is_some_and(|s| loader(self.syms[s].kind) && !self.asked(s).updates.is_empty()))
            };
            let mut calls: IndexMap<String, &str> = IndexMap::new();
            let (mut asked, mut wrote): (Vec<SId>, HashSet<&str>) = Default::default();
            let (mut other, mut answered, mut line, mut at) = (false, false, i64::MAX, r.line);
            let mut each = |n: Node<'a>| {
                match n {
                    Node::S(s) => {
                        at = s.line as i64;
                        match &s.k {
                            StmtKind::Refresh(n) => match self.lookup(r.env, n) { Some(t) => asked.push(t), None => other = true },
                            StmtKind::Write { target, e, .. } | StmtKind::Optimistic { target, e, .. } => {
                                if target.is_ctx() { other = true; } else if matches!(s.k, StmtKind::Write { .. }) { wrote.insert(&target.name); }
                                answered |= command(e);
                            }
                            StmtKind::Let { e, .. } | StmtKind::Return(Some(e)) => answered |= command(e),
                            _ => {}
                        }
                    }
                    Node::E(e @ Expr { k: ExprKind::Id(_), .. }) => other |= kind(e).is_some_and(|s| self.syms[s].kind == SymKind::Action),
                    Node::E(Expr { k: ExprKind::Call { f, .. }, .. }) => {
                        let x = root(f);
                        let id = kind(x);
                        let s = id.map(|s| &self.syms[s]);
                        if let ExprKind::Id(n) = &f.k {
                            other |= match s { Some(s) => !matches!(s.kind, SymKind::Import | SymKind::Fn | SymKind::Server), None => r.bound.contains(n) };
                            let old = id.filter(|&s| loader(self.syms[s].kind)).map(|s| self.asked(s));
                            for f in old.iter().flat_map(|a| &a.updates) { line = line.min(at); calls.entry(f.clone()).or_insert(&s.unwrap().name); }
                        } else {
                            other |= matches!(x.k, ExprKind::Use(_)) || s.is_some_and(|s| matches!(s.kind, SymKind::Props | SymKind::Import)) || s.is_some() && self.value_of(f, r.env).effect == Some(Effect::Action);
                        }
                    }
                    _ => {}
                }
                true
            };
            match r.expression { Some(e) => Sub::E(e).visit(&mut each), None => Sub::S(r.stmts).visit(&mut each) };
            if other { continue; }
            let mut old: IndexMap<&str, Vec<String>> = IndexMap::new();
            for (f, by) in calls {
                let asks = |e: &'a Expr, env: EId| self.calls_row(e, env, &f);
                let calling = |t: &SId| {
                    let s = &self.syms[*t];
                    if loader(s.kind) { let a = self.asked(*t); return a.asks.contains(&f) || a.asks.contains("*"); }
                    s.expr.is_none_or(|(e, env)| asks(e, env) != Calls::No)
                };
                if asked.iter().any(calling) { continue; }
                let live: Vec<_> = self.syms.all().filter(|s| s.kind == SymKind::Eq && s.eq_decl.is_some() || s.kind == SymKind::Source && s.question).filter_map(|s| s.expr.map(|(e, env)| (&s.name, e, env))).filter(|(_, e, env)| asks(e, *env) == Calls::Yes).collect();
                let moved = |(name, e, env): &(&String, &Expr, EId)| {
                    let mut reads = IndexSet::new();
                    free_names(e, &HashSet::new(), &mut reads);
                    wrote.contains(name.as_str()) || reads.iter().any(|n| wrote.contains(n.as_str()) || !wrote.is_empty() && self.lookup(*env, n).is_some_and(|s| self.syms[s].kind == SymKind::Eq))
                };
                if if live.is_empty() { !answered } else { !live.iter().all(moved) } {
                    let n = self.asker(&f, r.env).unwrap_or_else(|| f[f.rfind('#').unwrap() + 1..].to_string());
                    let ns = old.entry(by).or_default();
                    if !ns.contains(&n) { ns.push(n); }
                }
            }
            for (by, fs) in old {
                let names = fs.iter().map(|f| format!("`{f}`")).collect::<Vec<_>>().join(" and ");
                let refresh = fs.iter().map(|f| format!("refresh {f}")).collect::<Vec<_>>().join("; ");
                said.insert((line, format!("`{by}(…)` may change what {names} answer{}, as `updates` says, and nothing here asks again: the answers on the page stay as they were. Write `{refresh}` once `{by}(…)` is done", if fs.len() > 1 { "" } else { "s" })));
            }
        }
        for (line, msg) in said { self.report.advise(Span::NONE, line, "STALE_AFTER_UPDATE", "AC-4b", msg); }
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
