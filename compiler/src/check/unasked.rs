//! Advice (2026-12-22) about an action that says nothing when it is wrong: a `try` that waits for nothing (AC-7), and a
//! guess whose answer nothing asks for again (AC-3, AC-4).

use super::clicked::Starts;
use super::*;
use crate::places::{Place, RUN};
use crate::signature::PropRun;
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
/// AC-4b: the declared questions something asks, and those it puts out of date.
#[derive(Default)]
struct Asked { asks: BTreeSet<String>, updates: BTreeSet<String> }
impl Asked {
    fn add(&mut self, from: &Asked) {
        self.asks.extend(from.asks.iter().cloned());
        self.updates.extend(from.updates.iter().cloned());
    }
}
/// What each function asks and changes, found once. open: what the runs of each component do with what it is given.
/// runs: the questions each run asks again, `None` where it may ask any.
#[derive(Default)]
pub(super) struct Questions { of: RefCell<HashMap<SId, Rc<Asked>>>, open: HashMap<RId, Vec<PropRun>>, runs: Vec<Option<Vec<Place>>> }
/// What put a question out of date. to: the application's tag and the prop it is given as; here: a closure of this module that is
/// given does it.
#[derive(Clone)]
struct Old { by: String, line: i64, env: Option<EId>, to: Option<(String, String)>, here: bool }
/// AC-4b: what a run does with declared questions and with the props of its component. acts: the runs of the
/// actions it calls or hands on.
#[derive(Clone, Default)]
struct Does { calls: BTreeSet<String>, asks: BTreeSet<String>, acts: IndexSet<usize>, updates: IndexMap<String, Old>, used: bool }
/// What an action not read here may write: anything it was given where it was made, and what only its module names.
#[derive(Default)]
struct Far { any: bool, given: HashSet<SId> }
/// Each question of the module, with the declared ones it asks, read once.
type Answer<'a> = (SId, &'a Expr, EId, BTreeSet<String>);
#[derive(Default)]
struct Answers<'a>(std::cell::OnceCell<Vec<Answer<'a>>>);
impl<'a> Answers<'a> {
    fn get(&self, c: &Checker<'a>) -> &[Answer<'a>] {
        self.0.get_or_init(|| (0..c.syms.len()).map(|i| (i, &c.syms[i])).filter(|(_, s)| s.kind == SymKind::Eq && s.eq_decl.is_some() || s.kind == SymKind::Source && s.question).filter_map(|(i, s)| s.expr.map(|(e, env)| (i, e, env, c.asked_in(Sub::E(e), env).asks))).collect())
    }
}
/// What is given to a component, read. given: the closures it calls: what asks after them may be its own.
struct Giving<'c, 'a> { c: &'c Checker<'a>, answers: Answers<'a>, known: RefCell<HashMap<usize, Rc<Does>>>, given: RefCell<HashSet<usize>>, of_fn: HashMap<*const Expr, usize> }
impl<'a> Giving<'_, 'a> {
    fn own(&self, r: usize) -> Rc<Does> {
        if let Some(d) = self.known.borrow().get(&r) { return d.clone(); }
        let b = &self.c.runs.bodies()[r];
        let mut d = self.c.does_of(b.expression.map_or(Sub::S(b.stmts), Sub::E), b.env, b.bound, b.line, &self.answers);
        let called = match (b.me, b.arrow) { (Some(s), _) => &self.c.syms[s].sig_invokes[..], (_, Some(f)) => self.c.runs.invoked_at(f), _ => &[] };
        if called.iter().any(super::given::calls_given) { d.asks.insert("*".into()); }
        let d = Rc::new(d);
        self.known.borrow_mut().insert(r, d.clone());
        d
    }
    /// What the actions a run calls ask is asked by it too; what they put out of date is said of their own runs.
    fn followed(&self, mut d: Does) -> Does {
        let mut met = std::mem::take(&mut d.acts);
        let mut i = 0;
        while let Some(&a) = met.get_index(i) {
            let x = self.own(a);
            if !x.calls.is_empty() || met.len() > 64 { d.asks.insert("*".into()); break; }
            d.asks.extend(x.asks.iter().cloned());
            met.extend(x.acts.iter().copied());
            i += 1;
        }
        d
    }
    fn does(&self, r: usize) -> Does { self.followed((*self.own(r)).clone()) }
    /// What calling `e` does, as the prop `to` of an application, or as a handler.
    fn give(&self, mut e: &'a Expr, env: EId, line: i64, to: Option<(&str, &str)>, out: &mut Does) {
        while let ExprKind::Peek(x) = &e.k { e = x; }
        let c = self.c;
        let s = if let ExprKind::Id(n) = &e.k { c.lookup(env, n) } else { None };
        if let Some(p) = c.prop_of(e, env) { out.calls.insert(p.to_string()); return; }
        match (&e.k, s) {
            (ExprKind::Lit(Lit::Null | Lit::Undefined), _) => {}
            (ExprKind::Fn { stmts, body, params, .. }, _) => {
                let r = self.of_fn.get(&std::ptr::from_ref(e)).copied();
                self.given.borrow_mut().extend(r);
                let d = r.map_or_else(|| {
                    let (sub, at) = match stmts { Some(ss) => (Sub::S(ss), e), None => (Sub::E(body), &**body) };
                    self.followed(c.does_of(sub, c.walk.own_env(at, env), params, line, &self.answers))
                }, |r| self.does(r));
                out.asks.extend(d.asks);
                out.calls.extend(d.calls);
                for (k, o) in d.updates { out.updates.entry(k).or_insert(Old { here: true, ..o }); }
                out.used |= d.used;
            }
            (_, Some(s)) if loader(c.syms[s].kind) => for k in &c.asked(s).updates {
                out.updates.entry(k.clone()).or_insert_with(|| Old { by: c.syms[s].name.clone(), line, env: Some(env), to: to.map(|(t, p)| (t.to_string(), p.to_string())), here: false });
            },
            _ => {   // an action: what it puts out of date is said of its own run
                let (mut d, mut far) = (Does::default(), Far::default());
                c.outside(e, env, &mut d, &mut far);
                c.moved_ask(&mut d, &self.answers, &HashSet::new(), &far);
                out.asks.extend(self.followed(d).asks);
            }
        }
    }
}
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
    /// `save` of `props.save`.
    fn prop_of<'e>(&self, e: &'e Expr, env: EId) -> Option<&'e str> {
        let ExprKind::Member { o, p, .. } = &e.k else { return None };
        let ExprKind::Id(n) = &o.k else { return None };
        self.lookup(env, n).filter(|&s| self.syms[s].kind == SymKind::Props).map(|_| p.as_str())
    }
    /// AC-4b: what a run calls of the props of its component, what it puts out of date and what it asks again.
    fn does_of(&self, body: Sub<'a>, env: EId, bound: &[String], line: i64, answers: &Answers<'a>) -> Does {
        let mut out = Does::default();
        let kind = |e: &Expr| if let ExprKind::Id(n) = &e.k { self.lookup(env, n) } else { None };
        let answered = |mut e: &Expr| {
            while let ExprKind::Catch { e: x, .. } | ExprKind::Await { e: x, .. } = &e.k { e = x; }
            let ExprKind::Call { f, .. } = &e.k else { return false };
            match kind(f) { Some(s) => loader(self.syms[s].kind) && !self.asked(s).updates.is_empty(), None => self.prop_of(f, env).is_some() }
        };
        let mut old: IndexMap<String, String> = IndexMap::new();
        let (mut asked, mut wrote, mut far): (Vec<SId>, HashSet<SId>, Far) = Default::default();
        let (mut first, mut at, mut other) = (i64::MAX, line, false);
        body.visit(&mut |n: Node<'a>| {
            match n {
                Node::S(s) => {
                    at = s.line as i64;
                    match &s.k {
                        StmtKind::Refresh(n) => match self.lookup(env, n) { Some(t) => asked.push(t), None => other = true },
                        StmtKind::Write { target, e, .. } | StmtKind::Optimistic { target, e, .. } => {
                            if target.is_ctx() { other = true; } else if matches!(s.k, StmtKind::Write { .. }) { wrote.extend(self.lookup(env, &target.name)); }
                            out.used |= answered(e);
                        }
                        StmtKind::Let { e, .. } | StmtKind::Return(Some(e)) => out.used |= answered(e),
                        _ => {}
                    }
                }
                Node::E(e @ Expr { k: ExprKind::Id(_), .. }) => { if kind(e).is_some_and(|s| self.syms[s].kind == SymKind::Action) { self.outside(e, env, &mut out, &mut far); } }
                Node::E(Expr { k: ExprKind::Call { f, .. }, .. }) => {
                    let x = root(f);
                    let id = kind(x);
                    let s = id.map(|s| &self.syms[s]);
                    if let Some(p) = self.prop_of(f, env) { out.calls.insert(p.to_string()); }
                    else if let ExprKind::Id(n) = &f.k {
                        match s { Some(s) => if !loader(s.kind) && s.kind != SymKind::Action { self.outside(f, env, &mut out, &mut far); }, None => other |= bound.contains(n) }
                        let rows = id.filter(|&s| loader(self.syms[s].kind)).map(|s| self.asked(s));
                        for f in rows.iter().flat_map(|a| &a.updates) { first = first.min(at); old.entry(f.clone()).or_insert_with(|| s.unwrap().name.clone()); }
                    } else if matches!(x.k, ExprKind::Use(_)) || s.is_some_and(|s| matches!(s.kind, SymKind::Props | SymKind::Import)) || s.is_some() && self.value_of(f, env).effect == Some(Effect::Action) { self.outside(f, env, &mut out, &mut far); }
                }
                _ => {}
            }
            true
        });
        if other { out.asks.insert("*".into()); }
        out.updates = old.into_iter().map(|(row, by)| (row, Old { by, line: first, env: Some(env), to: None, here: false })).collect();
        for t in asked {
            let s = &self.syms[t];
            if loader(s.kind) { out.asks.extend(self.asked(t).asks.iter().cloned()); }
            else if let Some((e, env)) = s.expr { out.asks.extend(self.asked_in(Sub::E(e), env).asks); }
            else { out.asks.insert("*".into()); }
        }
        self.moved_ask(&mut out, answers, &wrote, &far);
        out
    }
    /// What calling `e` asks again, an action of this module, of another, of a hook or of a record.
    fn outside(&self, e: &Expr, env: EId, out: &mut Does, far: &mut Far) {
        let s = if let ExprKind::Id(n) = &root(e).k { self.lookup(env, n) } else { None };
        let reach = self.reach();
        let Some(again) = reach.state(e, env).again else { out.asks.insert("*".into()); return };
        for p in again { if p[0] == RUN { out.acts.extend(p[1].parse::<usize>().ok()); } else { out.asks.extend(p.into_iter().next()); } }
        let action = |s: SId| self.syms[s].kind == SymKind::Action;
        if s.is_some_and(|s| action(s) && reach.known.of.contains_key(&s)) { return; }   // its writes are read in its run
        far.any = true;
        if let Some((e, env)) = s.filter(|&s| !action(s)).and_then(|s| self.syms[s].expr) {
            let mut names = IndexSet::new();
            free_names(e, &HashSet::new(), &mut names);
            far.given.extend(names.iter().filter_map(|n| self.lookup(env, n)));
        }
    }
    /// What a write asks again: the questions that read it, where each answer here of the same question does.
    fn moved_ask(&self, out: &mut Does, answers: &Answers<'a>, wrote: &HashSet<SId>, far: &Far) {
        if wrote.is_empty() && !far.any || out.asks.contains("*") { return; }
        let (mut still, mut now): (HashSet<&str>, BTreeSet<&str>) = Default::default();
        for (q, e, env, asks) in answers.get(self) {
            let mut reads = IndexSet::new();
            free_names(e, &HashSet::new(), &mut reads);
            let moved = wrote.contains(q) || reads.iter().filter_map(|n| self.lookup(*env, n)).any(|s| {
                let t = &self.syms[s];
                !loader(t.kind) && (wrote.contains(&s) || !wrote.is_empty() && t.kind == SymKind::Eq || far.any && (t.kind != SymKind::Source || t.export_key.is_some() || far.given.contains(&s)))
            });
            for k in asks { if moved { now.insert(k); } else { still.insert(k); } }
        }
        out.asks.extend(now.into_iter().filter(|k| *k != "*" && !still.contains(k)).map(String::from));
    }
    /// AC-4b (2026-12-23), advice: a run calls a command whose row says `updates(f)`, and nothing in it asks again what called
    /// `f`: by `refresh`, by a write of the answer or of what the question reads, or by a call that may. What a component's run
    /// calls of its props is known where the component is applied: a command given to it, and a callback that may ask. What is
    /// still open is said in its signature (`runs`).
    pub(super) fn stale_after_update(&mut self) {
        let (said, open, runs) = self.stale_runs();
        for (line, msg) in said { self.report.advise(Span::NONE, line, "STALE_AFTER_UPDATE", "AC-4b", msg); }
        self.questions.open = open;
        self.questions.runs = runs;
    }
    pub(super) fn asked_again(&self) -> &[Option<Vec<Place>>] { &self.questions.runs }
    pub(super) fn open_runs(&self, g: RId) -> Vec<PropRun> {
        let mut out: Vec<(String, PropRun)> = vec![];
        for r in self.questions.open.get(&g).into_iter().flatten() {
            let json = serde_json::to_string(r).unwrap();
            if !out.iter().any(|(j, _)| *j == json) { out.push((json, r.clone())); }
        }
        out.sort_by(|a, b| a.0.cmp(&b.0));
        out.into_iter().map(|(_, r)| r).collect()
    }
    fn stale_runs(&self) -> (IndexSet<(i64, String)>, HashMap<RId, Vec<PropRun>>, Vec<Option<Vec<Place>>>) {
        let g = Giving { c: self, answers: Answers::default(), known: Default::default(), given: Default::default(), of_fn: self.runs.bodies().iter().enumerate().filter_map(|(i, r)| Some((r.arrow?, i))).collect() };
        let live = |row: &str| g.answers.get(self).iter().any(|(.., asks)| asks.contains(row));
        let component = |env: EId| self.regions[self.reg(env)].component;
        struct Item { d: Does, comp: Option<RId>, own: Option<usize>, up: Option<(String, Vec<String>, i64)> }
        let mut work: Vec<Item> = self.runs.bodies().iter().enumerate().map(|(i, r)| Item { d: g.does(i), comp: component(r.env), own: Some(i), up: None }).collect();
        let runs = work.iter().map(|Item { d, .. }| (d.calls.is_empty() && !d.asks.contains("*")).then(|| d.asks.iter().map(|k| vec![k.clone()]).collect())).collect();
        {
            let mut handled = |e: &'a Expr, env: EId, line: i64| {
                if matches!(e.k, ExprKind::Fn { .. }) { return; }
                let mut d = Does::default();
                g.give(e, env, line, None, &mut d);
                work.push(Item { d, comp: component(env), own: None, up: None });
            };
            for h in self.walk.handlers() { handled(h.h, h.env, h.line); }
            for a in self.walk.apps() {
                if !self.regions[a.comp].js && !self.regions[a.comp].sig.as_ref().is_some_and(|s| s.made) { continue; }
                for (field, e, env) in &a.passed { if field != "ref" && is_handler(field) { handled(e, *env, a.line); } }
            }
        }
        let comps: IndexSet<RId> = self.walk.apps().iter().map(|a| a.comp).collect();
        for comp in comps {
            for r in self.regions[comp].sig.iter().flat_map(|s| &s.runs) {
                let updates = r.updates.iter().map(|(k, by)| (k.clone(), Old { by: by.clone(), line: 0, env: None, to: None, here: false })).collect();
                work.push(Item { d: Does { calls: r.calls.iter().cloned().collect(), asks: r.asks.iter().cloned().collect(), acts: IndexSet::new(), updates, used: r.used }, comp: Some(comp), own: None, up: None });
            }
        }
        let (mut done, mut open, mut out) = (HashSet::new(), vec![], vec![]);
        let mut i = 0;
        while i < work.len() {
            let Item { d, comp, own, up } = &work[i];
            let (d, comp, own) = (d.clone(), *comp, *own);
            i += 1;
            if d.calls.is_empty() { out.push(i - 1); continue; }
            let Some(comp) = comp else { continue };
            let changes: Vec<_> = d.updates.iter().map(|(k, o)| (k.clone(), o.by.clone(), o.line)).collect();
            if !done.insert((comp, own, up.as_ref().map(|u| (u.0.clone(), u.2)), d.calls.clone(), d.asks.clone(), d.used, changes)) { continue; }
            open.push(i - 1);
            for a in self.walk.apps().iter().filter(|a| a.comp == comp) {
                let mut x = Does { calls: BTreeSet::new(), ..d.clone() };
                for p in &d.calls {
                    match a.passed.iter().rev().find(|(field, ..)| field == "*" || field == p) {
                        // `<Save {...props} />` gives it the prop of that name
                        Some((field, e, env)) if field == "*" => if matches!(&e.k, ExprKind::Id(n) if self.lookup(*env, n).is_some_and(|s| self.syms[s].kind == SymKind::Props)) { x.calls.insert(p.clone()); } else { x.asks.insert("*".into()); },
                        Some((_, e, env)) => g.give(e, *env, a.line, Some((&a.tag, p)), &mut x),
                        None => {}
                    }
                }
                work.push(Item { d: x, comp: self.regions[a.site].component, own, up: Some((a.tag.clone(), d.calls.iter().cloned().collect(), a.line)) });
            }
        }
        let given = g.given.borrow();
        let over = |own: Option<usize>| own.is_some_and(|r| given.contains(&r));
        let mut kept: HashMap<RId, Vec<PropRun>> = HashMap::new();
        for Item { d, comp, own, .. } in open.into_iter().map(|i| &work[i]) {
            let comp = comp.unwrap();
            if self.regions[comp].sig.is_some() || over(*own) { continue; }
            let all = d.asks.contains("*");
            let mut updates: Vec<(String, String)> = if all { vec![] } else { d.updates.iter().map(|(k, o)| (k.clone(), o.by.clone())).collect() };
            updates.sort();
            let used = !all && d.used && !updates.iter().any(|(k, _)| live(k));
            kept.entry(comp).or_default().push(PropRun { calls: d.calls.iter().cloned().collect(), updates, asks: if all { vec!["*".into()] } else { d.asks.iter().cloned().collect() }, used });
        }
        let mut said = IndexSet::new();
        for Item { d, own, up, .. } in out.into_iter().map(|i| &work[i]) {
            if d.asks.contains("*") || over(*own) { continue; }
            let mut old: Vec<(&Old, Vec<String>)> = vec![];
            for (row, o) in &d.updates {
                if d.asks.contains(row) || !live(row) && d.used { continue; }
                let n = self.asker(row, o.env.unwrap_or(self.syms.root())).unwrap_or_else(|| row[row.rfind('#').unwrap() + 1..].to_string());
                let i = old.iter().position(|(x, _)| x.by == o.by && x.line == o.line && x.to == o.to).unwrap_or_else(|| { old.push((o, vec![])); old.len() - 1 });
                if !old[i].1.contains(&n) { old[i].1.push(n); }
            }
            for (o, fs) in old {
                let by = &o.by;
                let names = fs.iter().map(|f| format!("`{f}`")).collect::<Vec<_>>().join(" and ");
                let asks = fs.iter().map(|f| format!("refresh {f}")).collect::<Vec<_>>().join("; ");
                let changes = format!("may change what {names} answer{}, as `updates` says", if fs.len() > 1 { "" } else { "s" });
                let stay = "the answers on the page stay as they were";
                said.insert(match (&o.to, up) {
                    (Some((tag, prop)), _) => (o.line, format!("`<{tag}>` calls `{by}`, given as `{prop}`: it {changes}, and nothing asks again: {stay}. Give `{prop}` a function that calls `{by}(…)`, waits for it, and then says `{asks}`")),
                    (None, Some((tag, props, line))) if !o.here => (*line, format!("`<{tag}>` calls `{by}(…)`, which {changes}, and neither it nor what it is given here asks again: {stay}. Write `{asks}` in what {} is given", props.iter().map(|p| format!("`{p}`")).collect::<Vec<_>>().join(" or "))),
                    _ => (o.line, format!("`{by}(…)` {changes}, and nothing here asks again: {stay}. Write `{asks}` once `{by}(…)` is done")),
                });
            }
        }
        (said, kept, runs)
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
