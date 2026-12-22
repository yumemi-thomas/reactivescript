//! Where a function that can reject, a change in place and an adapter may stand (spec/14-analysis.md §9.2).

use super::*;

mod answers;

type ListSlot = ((bool, usize), usize);
enum Hold { No, Yes, Parameter(ListSlot) }

/// R-f-6, G7: where a promise or a failure may be dropped. The walk notes the places; each is judged once every name's
/// value is known.
#[derive(Default)]
pub(super) struct Drops<'a> {
    /// spec/14-analysis.md §9.2: where every expression stands
    stands: Uses<'a>,
    /// W-1b: the parameters from which a list may still be reachable after a call.
    holds: HashSet<ListSlot>,
    /// R-f-6a: the parameters a function may not be given a function that rejects for, and why
    unhandled: HashMap<Binder, IndexMap<String, String>>,
    /// … and those it calls, here or where it hands them on
    called_params: HashMap<Binder, IndexSet<String>>,
    /// R-f-6a: the functions a search has entered, innermost last, each with what it was given
    entered: std::cell::RefCell<Vec<((bool, usize), Entered<'a>, *const Expr)>>,
    /// R-f-6a: what the last search that found an action went through, its own mention last to first
    crossed: std::cell::RefCell<Vec<*const Expr>>,
    /// R-f-6a: a list's method whose callback loses what an item can reject with: the call, its line, the function, and the way
    /// to it
    turned: Vec<(&'a Expr, i64, String, Vec<*const Expr>)>,
    /// how deep that search is, with how many functions it may still enter
    fuel: std::cell::Cell<(u32, u32)>,
    /// G7: a statement that calls (None) and a write that applies (Some(target)) what it is given, checked once every
    /// source's writes are known (`reach_step` follows them)
    calls: Vec<(&'a Expr, EId, i64, Option<String>)>,
    /// G7: an argument, array item … whose call answers a promise nothing handles, judged once every write is known
    args: Vec<(&'a Expr, EId, i64)>,
    /// G7: a local bound to a call's promise that the rest of the block drops (its name, why), judged once every write is known
    lets: Vec<(&'a Expr, EId, i64, String, &'static str)>,
    /// G7: the callbacks given to JS, judged once every name's value is known
    host: Vec<(&'a Expr, EId, i64)>,
    /// G7: an element's handlers and spreads (the attribute, or the fields given after the spread), judged once every
    /// name's value is known (2026-12-16)
    views: Vec<(&'a Expr, EId, i64, &'a str, Result<&'a str, HashSet<String>>)>,
    /// G7: the props of a component that it calls where what the call answers is dropped (field → line), checked at each application
    props: HashMap<RId, IndexMap<String, i64>>,
    /// A type answers the same question at the same path for the
    /// entire module. Many uses and several rounds ask about it.
    plain: RefCell<HashMap<String, HashMap<Vec<String>, bool>>>,
    /// G7: while set, the component's own props `rejecting_answer` reaches in a calling position
    collect: std::cell::RefCell<Option<Vec<(Binder, String, i64)>>>,
    /// G7: each name a `reach_at` search has followed, at each path (a search ends where it has been)
    seen: std::cell::RefCell<Option<FxHashMap<SId, HashSet<String>>>>,
    /// the same of a body's own locals: the calls it has entered, the locals up to that one, and the path
    lets_seen: std::cell::RefCell<FxHashMap<Vec<*const Expr>, HashSet<String>>>,
    /// G7: calls whose promise their position handles or hands on — awaited, returned, a statement (checked there), a bound local
    handled: HashSet<*const Expr>,
    /// what the use pass has inferred (`settled`)
    settled: RefCell<Inference>,
}
impl<'a> Drops<'a> {
    pub(super) fn type_at(&self, e: &Expr, fallback: impl FnOnce() -> Option<String>) -> Option<String> {
        self.stands.types.opened(self.stands.typed.get(&(e as *const Expr)).cloned().or_else(fallback))
    }
    pub(super) fn new(stands: Uses<'a>) -> Self {
        Drops { stands, ..Drops::default() }
    }
    /// A statement that calls (`None`), or a write that applies (`Some`) what it is given.
    pub(super) fn call(&mut self, e: &'a Expr, env: EId, line: i64, target: Option<String>) {
        self.calls.push((e, env, line, target));
    }
    /// A call in imperative scope, unless its position takes its promise.
    pub(super) fn arg(&mut self, call: &Expr, f: &'a Expr, env: EId, line: i64) {
        if !self.handled.contains(&(call as *const Expr)) { self.args.push((f, env, line)); }
    }
    pub(super) fn local(&mut self, e: &'a Expr, env: EId, line: i64, name: String, why: &'static str) {
        self.lets.push((e, env, line, name, why));
    }
    pub(super) fn host(&mut self, e: &'a Expr, env: EId, line: i64) {
        self.host.push((e, env, line));
    }
    /// An element's handler (`Ok`), or a spread with the fields given after it.
    pub(super) fn view(&mut self, e: &'a Expr, env: EId, line: i64, tag: &'a str, attr: Result<&'a str, HashSet<String>>) {
        self.views.push((e, env, line, tag, attr));
    }
    /// The position of `e` takes the promise its calls answer.
    pub(super) fn promise_handled(&mut self, e: &Expr) {
        match &e.k {
            ExprKind::Call { .. } => { self.handled.insert(e as *const Expr); }
            ExprKind::If { t, f, .. } => { self.promise_handled(t); self.promise_handled(f); }
            // a promise is truthy and never nullish: `p && x` answers x and drops p; `p || x` and `p ?? x` answer p
            ExprKind::Bin { op, r, .. } if op == "&&" => self.promise_handled(r),
            ExprKind::Bin { op, l, r } if matches!(op.as_str(), "||" | "??") => { self.promise_handled(l); self.promise_handled(r); }
            _ => {}
        }
    }
    /// Component `comp` drops what its prop's call answers; whether that is news.
    pub(super) fn add_drop(&mut self, comp: RId, field: String, line: i64) -> bool {
        let m = self.props.entry(comp).or_default();
        if m.contains_key(&field) { return false; }
        m.insert(field, line);
        true
    }
    /// The props of a component whose answer it drops.
    pub(super) fn props(&self, comp: RId) -> Vec<String> {
        self.props.get(&comp).map(|m| m.keys().cloned().collect()).unwrap_or_default()
    }
}

impl<'a> Checker<'a> {
    /// `value`, once the module is bound: the questions of one pass share what they infer. A summary a recursion cut short is
    /// its asker's alone, so it ends the sharing. The reference's `settled`.
    pub(super) fn settled(&self, e: &Expr, env: EId) -> Value {
        let mut shared = self.drops.settled.borrow_mut();
        let v = self.infer_value(e, env, &mut shared, &[]);
        if shared.cycles > 0 { *shared = Inference::default(); }
        v
    }
    /// R-f-6a: why what a function given there answers may be left unhandled; `None` when the position is known to handle
    /// it: a parameter whose every use awaits or answers its call, or a JS parameter declared as a function that answers.
    /// The reference's `handoff`.
    fn handoff(&self, call: &'a Expr, i: usize, path: &[String]) -> Option<String> {
        let &(_, env, _) = self.walk.node(call)?;
        let ExprKind::Call { f, args, .. } = &call.k else { return None };
        if args.iter().take(i + 1).any(|a| matches!(a.k, ExprKind::Spread(_))) { return Some(format!("a spread before it leaves open which parameter of {}(…) takes it", show(f))); }
        let why = self.taken(f, env, i, path)?;
        Some(match self.calls.unread_ask(call) {
            Some(by) => format!("{by}(…) is seen to wait for the promises of this list only where the callback is one call, `x => ask(x)`"),
            None => why,
        })
    }
    /// `handoff`, of the function itself.
    pub(super) fn taken(&self, f: &'a Expr, env: EId, i: usize, path: &[String]) -> Option<String> {
        let name = show(f);
        if let Some(frame) = self.syms.frame_at(f, env) {
            if path.iter().any(|k| k == "()") { return Some(format!("{name}(…) is given what answers it, where nothing says what becomes of it")); }
            let (b, at) = self.drops.parameter(frame, i, path);
            return self.drops.unhandled.get(&b)?.iter().find(|(d, _)| seg_meets(&steps(d), &at)).map(|(_, why)| format!("{name}(…) {why}"));
        }
        if self.syms.native(f, env) {
            let ExprKind::Id(n) = &f.k else { return None };
            let s = &self.syms[self.lookup(env, n)?];
            if s.sig_accepts.iter().any(|(j, p)| *j == i && p.len() == path.len() && p.iter().zip(path).all(|(p, k)| p == "*" || p == k)) { return None; }
            return Some(format!("{name}(…) is not known to await it (its signature has no `accepts` there)"));
        }
        let callee = self.settled(f, env);
        let r = callee.result.as_deref();
        let cut = path.iter().position(|k| k == "()");
        let at = &path[..cut.unwrap_or(path.len())];
        fn covers<'k>(p: impl ExactSizeIterator<Item = &'k String>, q: &[String]) -> bool { p.len() <= q.len() && p.zip(q).all(|(k, q)| k == "*" || k == q) }
        let here = |xs: &[(usize, Vec<String>)]| xs.iter().any(|(j, p)| *j == i && p.len() == at.len() && covers(p.iter(), at));
        if let Some(r) = r {
            if r.loose.iter().any(|(j, p)| *j == i && covers(p.iter(), path)) { return Some(format!("{name}(…) declares that parameter with a type that does not say what becomes of a function's answer (`any`, `unknown`, `Function`, a bare type parameter)")); }
            if cut.is_none() && here(&r.voids) && !here(&r.answered) { return Some(format!("{name}(…) declares that it ignores what the function answers")); }
            if here(&r.answered) || here(&r.handlers) || here(&r.voids) || r.runs.iter().any(|(t, _, mode)| t.args.iter().any(|(d, j, p)| {
                let q: Vec<&String> = p.iter().filter(|k| !k.starts_with("\0repeat:")).collect();
                *d == 0 && matches!(j, Argument::One(j) if *j == i) && covers(q.iter().copied(), at) && (q.len() == at.len() || *mode == Mode::Opaque)
            })) { return None; }
        }
        Some(match &f.k {
            ExprKind::Member { p, .. } if uses::list_method(p) && r.is_none() => format!("a list's {p}(…) does not wait for what its callback answers"),
            _ => format!("{name}(…) declares no function there"),
        })
    }
    /// The paths of `f`'s parameter i under which a function is called and what it answers is handled.
    pub(super) fn handles(&self, f: &'a Expr, env: EId, i: usize) -> Vec<Vec<String>> {
        if self.syms.native(f, env) {
            let ExprKind::Id(n) = &f.k else { return vec![] };
            return self.lookup(env, n).map(|s| self.syms[s].sig_accepts.iter().filter(|(j, _)| *j == i).map(|(_, p)| p.clone()).collect()).unwrap_or_default();
        }
        let callee = self.settled(f, env);
        let Some(r) = callee.result.as_deref() else { return vec![] };
        let mut out: IndexSet<Vec<String>> = r.answered.iter().chain(&r.handlers).filter(|(j, _)| *j == i).map(|(_, p)| p.clone()).collect();
        for (t, ..) in r.runs.period() { for (d, j, p) in &t.args { if *d == 0 && matches!(j, Argument::One(j) if *j == i) { out.insert(p.iter().filter(|k| !k.starts_with("\0repeat:")).cloned().collect()); } } }
        out.into_iter().filter(|p| !p.iter().any(|k| k == "()") && self.taken(f, env, i, p).is_none()).collect()
    }
    /// R-f-6a: the paths under what stands at `path` of `f`'s argument i that `f` may call, or keep, and leave unhandled.
    fn loses(&self, f: &'a Expr, env: EId, i: usize, path: &[String]) -> Vec<Lost> {
        if path.iter().any(|k| k == "()") { return self.taken(f, env, i, path).map(|why| (vec![ALL.into()], why, None)).into_iter().collect(); }
        let name = show(f);
        if let Some(frame) = self.syms.frame_at(f, env) {
            let (b, at) = self.drops.parameter(frame, i, path);
            return self.drops.unhandled.get(&b).into_iter().flatten().filter_map(|(d, why)| Some((seg_under(&steps(d), &at)?, format!("hands it to {name}(…), which {why}"), None))).collect();
        }
        if matches!(&f.k, ExprKind::Id(n) if self.lookup(env, n).is_none() && crate::reads::builtin(n)) && !matches!(&f.k, ExprKind::Id(n) if matches!(n.as_str(), "map" | "filter" | "every")) { return vec![]; }
        let handled: Vec<Vec<String>> = self.handles(f, env, i).iter().filter_map(|p| seg_under(p, path)).collect();
        seg_rest(&handled).into_iter().map(|p| (p, format!("hands it to {name}(…), which is not known to await it"), None)).collect()
    }
    /// R-f-6a: the paths of a prop's or a parameter's value that a use of it may leave unhandled. What is bound to a name, or
    /// answered by a function with one, is judged where the name stands. The reference's `lost`.
    pub(super) fn lost(&self, e: &'a Expr, u: &Use<'a>) -> Vec<Lost> {
        let all = |why: &str| vec![(vec![ALL.to_string()], why.to_string(), None)];
        match u {
            Use::Given { call, i, path } => {
                let (Some(&(_, env, _)), ExprKind::Call { f, args, .. }) = (self.walk.node(*call), &call.k) else { return vec![] };
                if args.iter().take(i + 1).any(|a| matches!(a.k, ExprKind::Spread(_))) { return all("hands it on after a spread"); }
                self.loses(f, env, *i, path)
            }
            Use::Object(Some(p @ ("call" | "apply" | "bind"))) => vec![(vec![], format!("calls it through `.{p}`"), None)],
            Use::Callee(call) if matches!(e.k, ExprKind::Fn { .. }) || self.drops.stands.framed.contains(&(*call as *const Expr)) => match &self.drops.stands.at[&(*call as *const Expr)].1 {
                Use::Await | Use::Answer { .. } => vec![],
                // judged by the local's own uses (`let_drops`)
                Use::Value { at, bound: true } if at.starts_with("the local") => vec![],
                _ => vec![(vec![], LOST.into(), None)],
            },
            Use::Spread { to: Some(to), but } => self.lost(e, to).into_iter().filter_map(|(p, why, of)| {
                let (seg, rest) = p.split_first()?;
                let but: Vec<String> = but.iter().map(|b| b.to_string()).collect();
                let mut q = vec![seg_without(if seg == ALL { "*" } else { seg }, &but)?];
                q.extend(if seg == ALL { p.iter().cloned().collect::<Vec<_>>() } else { rest.to_vec() });
                Some((q, why, of))
            }).collect(),
            Use::Spread { .. } => all("hands on what it holds"),
            Use::Items(of) => self.lost(e, of).into_iter().filter_map(|(p, why, of)| {
                let (seg, rest) = p.split_first()?;
                Some((if seg == ALL { p.clone() } else { [&["*".to_string()], rest].concat() }, why, of))
            }).collect(),
            Use::Field { key, of } => self.lost(e, of).into_iter().filter_map(|(p, why, of)| Some((seg_under(&p, std::slice::from_ref(key)).filter(|_| !p.is_empty())?, why, of))).collect(),
            Use::Answer { into: Some(to), .. } => self.lost(e, to),
            Use::Answer { frame, into: None } => match frame {
                uses::Frame::Decl(Decl::Fn { .. }) => vec![],
                uses::Frame::Decl(Decl::Effect { .. }) => vec![(vec![], "answers it from an effect, which calls it when it ends".into(), None)],
                uses::Frame::Decl(_) => all("answers it from an action"),
                uses::Frame::Expr(f) => match self.drops.stands.at.get(&(*f as *const Expr)).map(|x| &x.1) {
                    Some(Use::Value { bound: true, .. } | Use::Callee(_)) => vec![],
                    _ => vec![(vec![ALL.into()], "answers it from another function".into(), Some(frame.key()))],
                },
            },
            Use::Write => all("keeps it"),
            Use::Value { bound: true, .. } => vec![],
            Use::Value { at, .. } if at == "the view" => vec![],
            Use::Value { .. } => all("keeps it"),
            _ => vec![],
        }
    }
    /// R-f-6a: every use of a prop and of a parameter, to a fixed point: which functions given there are called, or kept,
    /// where nothing handles what they answer (`prop_drops`, `unhandled`), then which are called and handled (`accepts`).
    fn resolve_params(&mut self) {
        let mut sites: Vec<(&'a Expr, Use<'a>, EId, i64)> = vec![];
        for (e, u) in self.drops.stands.at.values() {
            if !matches!(e.k, ExprKind::Id(_) | ExprKind::Member { .. } | ExprKind::Index { .. } | ExprKind::Call { .. } | ExprKind::Fn { .. } | ExprKind::Omit { .. }) || matches!(u, Use::Attr | Use::Test | Use::Await | Use::Statement) { continue; }
            let Some(&(_, env, line)) = self.walk.node(*e) else { continue };
            self.line = line;
            // only what a prop or a parameter gives
            if !self.drops.searched(|| self.reach_at(e, env, &[ALL.into()], &mut FxHashSet::default(), &[])).1.is_empty() { sites.push((e, u.clone(), env, line)); }
        }
        // a list's items, given to a function in turn
        let turns: Vec<(&'a Expr, uses::Turns<'a>, EId, i64)> = self.drops.stands.at.values().filter_map(|(e, _)| {
            let ExprKind::Call { f, args, .. } = &e.k else { return None };
            let &(_, env, line) = self.walk.node(*e)?;
            let (_, t) = uses::turns(f, args).filter(|_| !matches!(&f.k, ExprKind::Id(n) if self.lookup(env, n).is_some()))?;
            Some((*e, t, env, line))
        }).collect();
        let mut turned = vec![];
        loop {
            let mut grew = false;
            for (e, u, env, line) in &sites {
                self.line = *line;
                for (path, why, but) in self.lost(e, u) {
                    let (_, got) = self.drops.searched(|| self.reach_at(e, *env, &path, &mut FxHashSet::default(), &[]));
                    let got = got.into_iter().filter(|(b, ..)| !matches!(b, Binder::Param(f, _) if Some(*f) == but)).collect();
                    grew |= self.drops.add_drops(got, &why);
                }
            }
            turned.clear();
            for (e, t, env, line) in &turns {
                self.line = *line;
                let held = |c: &Self, i: usize| c.loses(t.f, *env, i, &[]);
                let mut lost: Vec<(Vec<String>, String)> = t.items.iter().flat_map(|&i| held(self, i)).map(|(p, why, _)| ([&["*".to_string()], &p[..]].concat(), why)).collect();
                if self.syms.frame_at(t.f, *env).is_some() { if let Some(i) = t.whole { lost.extend(held(self, i).into_iter().map(|(p, why, _)| (p, why))); } }
                for (path, why) in lost {
                    let (name, got) = self.drops.searched(|| self.reach_at(t.list, self.walk.own_env(t.list, *env), &path, &mut FxHashSet::default(), &[]));
                    if let Some(name) = name { turned.push((*e, *line, name, self.drops.crossed.take())); }
                    grew |= self.drops.add_drops(got, &why);
                }
            }
            if !grew { break; }
        }
        self.drops.turned = turned;
        // the parameters that are called, here or where they are handed on: the only ones a signature says `accepts` of
        loop {
            let mut grew = false;
            for (e, u, env, line) in &sites {
                self.line = *line;
                let called: Vec<Vec<String>> = match u {
                    Use::Callee(_) => vec![vec![]],
                    Use::Given { call, i, path } => {
                        let (Some(&(_, at, _)), ExprKind::Call { f, .. }) = (self.walk.node(*call), &call.k) else { continue };
                        match self.syms.frame_at(f, at) {
                            Some(frame) => { let (b, at) = self.drops.parameter(frame, *i, path); self.drops.called_params.get(&b).into_iter().flatten().filter_map(|p| seg_under(&steps(p), &at)).collect() }
                            None => self.handles(f, at, *i).iter().filter_map(|p| seg_under(p, path)).collect(),
                        }
                    }
                    _ => continue,
                };
                for path in called {
                    let (_, got) = self.drops.searched(|| self.reach_at(e, *env, &path, &mut FxHashSet::default(), &[]));
                    for (b, p, _) in got { if matches!(b, Binder::Param(..)) { grew |= self.drops.called_params.entry(b).or_default().insert(p); } }
                }
            }
            if !grew { break; }
        }
    }
    /// R-f-6a: those of them whose answer is the function's own: the caller handles it, as any promise it is given.
    pub(super) fn exported_answers(&self, d: &'a Decl) -> Vec<(usize, Vec<String>)> {
        let accepts = self.drops.exported_accepts(d);
        if accepts.is_empty() { return vec![]; }
        let frame = uses::Frame::Decl(d).key();
        let mut tails: Vec<(&'a Expr, Lets<'a>)> = vec![];
        match d { Decl::Fn { tail, .. } => tails.push((tail, vec![])), Decl::Action { body, .. } => returned_scoped(body, &[], &mut tails), _ => {} }
        let mut out = vec![];
        for (x, lets) in tails {
            for (b, p, _) in self.drops.searched(|| self.rejecting_answer(x, self.walk.own_env(x, 0), false, &mut FxHashSet::default(), &mut lets.clone())).1 {
                let Binder::Param(f, i) = b else { continue };
                let at = (i, steps(&p));
                if f == frame && accepts.contains(&at) && !out.contains(&at) { out.push(at); }
            }
        }
        out.sort();
        out
    }
    /// R-io-5a: whether `o.p` (call, apply, bind) is Function.prototype's, not a field `o` has under that name.
    fn adapter_of(&self, o: &'a Expr, p: &str, env: EId, depth: usize) -> bool {
        if matches!(o.k, ExprKind::Fn { .. }) { return true; }
        let v = self.settled(o, env);
        if v.members().any(|(k, _)| k == p) { return false; }
        if v.effect.is_some() || v.result.is_some() || !v.adapters.is_empty() || !v.mutates.is_empty() || v.rejecting { return true; }
        if let Some((_, p)) = uses::method(o) { return uses::list_method(p); }
        let ExprKind::Id(n) = &o.k else { return false };
        let Some(s) = self.lookup(env, n).map(|s| &self.syms[s]) else { return false };
        if matches!(s.kind, SymKind::Fn | SymKind::Action | SymKind::Server) || s.declared_fn { return true; }
        s.val.or(s.expr).is_some_and(|(e, env)| depth < 16 && self.adapter_of(e, p, env, depth + 1))
    }
    /// by: where a call that nothing handles has been told of already.
    fn resolve_uses(&mut self, mut by: HashSet<*const Expr>) {
        self.fresh_lists();
        self.list_holds();
        let mut adapters: HashSet<*const Expr> = HashSet::new();
        let mut rejections: HashMap<SId, Vec<Vec<String>>> = HashMap::new();
        let mut held: HashSet<*const Expr> = HashSet::new();   // what an adapter already refused is read from
        for i in 0..self.drops.stands.at.len() {
            let e = self.drops.stands.at[i].0;
            let Some(&(_, env, line)) = self.walk.node(e) else { continue };
            self.line = line;
            // R-io-5a: `f.call(…)`, `f.apply(…)`, `f.bind(…)`
            if let Some((o, p)) = uses::method(e) {
                if matches!(p, "call" | "apply" | "bind") && (adapters.contains(&(o as *const Expr)) || self.adapter_of(o, p, env, 0)) {
                    let key = e as *const Expr;
                    adapters.insert(key);
                    held.insert(o as *const Expr);
                    let method = uses::method(o).map(|(inner, p)| { adapters.insert(o as *const Expr); held.insert(inner as *const Expr); p });
                    if !held.contains(&key) {
                        let how = match p { "bind" => "write a closure where it is handed on, `x => f(a, x)`", "apply" => "call it, `f(...args)`", _ => "call it, `f(x)`" };
                        let list = method.filter(|m| uses::list_method(m)).map(|m| format!(", and a list's method on the list itself, `[...xs].{m}(…)`")).unwrap_or_default();
                        self.err_site(e.span, "FUNCTION_ADAPTER", "R-io-5a", format!("`{}` calls a function with another receiver or with arguments gathered elsewhere: what it changes and what becomes of its answer are not followed through `{p}` — {how}{list}", show(e)));
                    }
                }
            }
            // W-1b: a change in place of what may not be this function's own list
            if let ExprKind::Call { f, .. } = &e.k {
                if let Some((o, p)) = uses::method(f) {
                    if uses::changes(p) && !self.drops.stands.other.contains(&(e as *const Expr)) && !self.report.told(self.line, &["MUTATION_IN_PLACE"]) { self.own_list(e, f, o, p, env); }
                }
                // the same, its name read from a local or an equation
                else if let ExprKind::Index { o, i, .. } = &f.k {
                    if let Some(p) = self.syms.key_of(i, env, &[]).filter(|p| uses::changes(p) && !self.report.told(self.line, &["MUTATION_IN_PLACE"])) {
                        if self.settled(o, env).members().all(|(k, _)| k != p) && !self.record_receiver(o, env, &[]) {
                            let (o, i) = (show(o), show(i));
                            self.err_site(e.span, "LIST_NOT_OWN", "W-1b", format!("{o}[{i}](…) calls `{p}`, which changes a list in place, under a name read from `{i}`: whether the list is this function's own is read from the method's name — write `{o}.{p}(…)`"));
                        }
                    }
                }
            }
        }
        // R-f-6a: a function that can reject, where it is not called: given to a call first, which tells of the name it is bound to
        let fix = "call it where its promise is awaited, or pass a function that catches the failure (`action go() { try { await … } catch (e) { … } }`)";
        for handed in [true, false] { for i in 0..self.drops.stands.at.len() {
            let (e, ref u) = self.drops.stands.at[i];
            let Some(&(_, env, line)) = self.walk.node(e) else { continue };
            self.line = line;
            if !matches!(e.k, ExprKind::Id(_) | ExprKind::Member { .. } | ExprKind::Index { .. } | ExprKind::Call { .. } | ExprKind::Fn { .. })
                || !matches!(u, Use::Given { .. } | Use::Value { .. } | Use::Answer { .. } | Use::Field { .. } | Use::Spread { .. } | Use::Items(_)) { continue; }
            // the same for every mention of a name
            let name = match &e.k { ExprKind::Id(n) => self.lookup(env, n), _ => None };
            let paths = name.and_then(|s| rejections.get(&s).cloned()).unwrap_or_else(|| {
                let mut paths = vec![vec![]];
                held_rejections(&self.settled(e, env), &[], &mut paths);
                if let Some(s) = name { rejections.insert(s, paths.clone()); }
                paths
            });
            for path in paths {
                // (2026-12-21) R-io-5b: `await Promise.all(xs.map(ask))`: each promise is waited for, and that `await` is what fails
                if path.is_empty() && matches!(u, Use::Given { call, i: 0, path } if path.is_empty() && self.calls.is_waited_for(call)) { continue; }
                let Some((given, why)) = self.standing(u, &path).filter(|(given, _)| *given == handed) else { continue };
                if !given && by.contains(&(e as *const Expr)) { break; }
                let name = if !path.is_empty() { Some(format!("{}.{}", show(e), path.join("."))) } else { self.dropped_action(e, env, true).0 };
                let Some(name) = name else { continue };
                if self.report.told(self.line, &["REJECTION_DROPPED", "ASYNC_CALLBACK", "REJECTING_FUNCTION_VALUE"]) { break; }
                if given { if path.is_empty() { by.extend(self.drops.crossed.take()); } self.err_site(e.span, "REJECTION_DROPPED", "R-f-6a", format!("{name} can reject (`rejects(…)`), and {why}: nothing is known to handle the failure — {fix}")); }
                else { by.insert(e); self.err_site(e.span, "REJECTING_FUNCTION_VALUE", "R-f-6a", format!("{name} can reject (`rejects(…)`), and {why}: a function that can reject is called, handed straight to what awaits it, or named by a field of a record — {fix}")); }
                break;
            }
        } }
        // and one a list's method gives its callback, where nothing on the way to it has been told of
        for (e, line, name, crossed) in std::mem::take(&mut self.drops.turned) {
            self.line = line;
            if self.calls.is_waited_for(e) { continue; }
            if crossed.iter().any(|x| by.contains(x)) || self.report.told(self.line, &["REJECTION_DROPPED", "ASYNC_CALLBACK", "REJECTING_FUNCTION_VALUE"]) { continue; }
            let ExprKind::Call { f, .. } = &e.k else { continue };
            self.err_site(e.span, "REJECTION_DROPPED", "R-f-6a", format!("{name} can reject (`rejects(…)`), and {}(…) gives it to a callback that does not handle it: nothing is known to handle the failure — {fix}", show(f)));
        }
    }
    /// R-f-6a: why a function that can reject may not stand there, under `path` of what does, and whether a call is given
    /// it. The reference's `standing`.
    fn standing(&self, u: &Use<'a>, path: &[String]) -> Option<(bool, String)> {
        match u {
            Use::Given { call, i, path: at } => self.handoff(call, *i, &[at.as_slice(), path].concat()).map(|why| (true, why)),
            Use::Answer { into: Some(to), .. } => self.standing(to, path),
            Use::Answer { .. } => path.is_empty().then(|| (false, "here a function answers it".into())),
            Use::Field { key, .. } if key == "*" && path.is_empty() => Some((false, LISTED.into())),
            Use::Field { key, of } => self.standing(of, &[std::slice::from_ref(key), path].concat()),
            Use::Spread { but, .. } if path.first().is_some_and(|k| but.contains(&k.as_str())) => None,
            Use::Spread { to: Some(to), .. } => self.standing(to, path),
            Use::Spread { .. } | Use::Items(_) => Some((false, LISTED.into())),
            Use::Value { at, bound } => (!*bound || path.is_empty()).then(|| (false, format!("here {at} holds it"))),
            _ => None,
        }
    }
    /// A call may still hold its argument, let go of it, or depend on how
    /// a local callee uses that parameter. A pending action can still read
    /// the list until the caller has awaited it.
    fn list_target(&self, call: &'a Expr, i: usize) -> Hold {
        let (Some(&(_, env, _)), ExprKind::Call { f, args, .. }) = (self.walk.node(call), &call.k) else { return Hold::Yes };
        if args.iter().take(i + 1).any(|a| matches!(a.k, ExprKind::Spread(_))) { return Hold::Yes; }
        if let ExprKind::Id(n) = &f.k {
            let Some(s) = self.lookup(env, n).map(|s| &self.syms[s]) else {
                return if builtin(n) { Hold::No } else { Hold::Yes };
            };
            if s.kind == SymKind::Server || s.undeclared.as_deref() == Some("./prelude") { return Hold::No; }
            if s.instantiating { return Hold::Yes; }
            if s.awaits && !self.calls.is_awaited(call) { return Hold::Yes; }
            if s.lists.contains(&ListUse::Param(i)) { return Hold::No; }
        }
        let Some(frame) = self.syms.frame_at(f, env) else { return Hold::Yes };
        if matches!(frame, uses::Frame::Expr(_)) && !self.calls.is_awaited(call) && self.settled(f, env).awaits { return Hold::Yes; }
        if self.drops.stands.rests.get(&frame.key()).is_some_and(|r| i >= *r) { return Hold::Yes; }
        Hold::Parameter((frame.key(), i))
    }
    /// Follow each handoff once. A cycle keeps a list only if some path
    /// through it does. Local calls and exported proofs use the same set.
    fn list_holds(&mut self) {
        let mut callers: HashMap<ListSlot, Vec<ListSlot>> = HashMap::new();
        let mut work = vec![];
        for (slot, uses) in std::mem::take(&mut self.drops.stands.holds) {
            for u in uses {
                match u.to.map_or(Hold::Yes, |(call, i)| self.list_target(call, i)) {
                    Hold::Yes => { work.push(slot); break; }
                    Hold::Parameter(p) => callers.entry(p).or_default().push(slot),
                    Hold::No => {}
                }
            }
        }
        while let Some(p) = work.pop() {
            if self.drops.holds.insert(p) { work.extend(callers.remove(&p).into_iter().flatten()); }
        }
    }
    fn keeps_list(&self, call: &'a Expr, i: usize) -> bool {
        match self.list_target(call, i) {
            Hold::Yes => true, Hold::No => false, Hold::Parameter(p) => self.drops.holds.contains(&p),
        }
    }
    pub(super) fn exported_lists(&self, s: SId) -> Vec<ListUse> {
        let s = &self.syms[s];
        if s.instantiating || self.is_cut() { return vec![]; }
        let mut out = s.lists.clone();
        let Some(d) = s.fn_decl.or(s.act_decl) else { return out };
        let n = match d {
            Decl::Fn { params, .. } => params.iter().take_while(|p| !p.rest).count(),
            Decl::Action { params, .. } => params.len(),
            _ => 0,
        };
        let k = uses::Frame::Decl(d).key();
        out.extend((0..n).filter(|&i| !self.drops.holds.contains(&(k, i))).map(ListUse::Param));
        out
    }
    /// Prove every way a fn answers makes a new list. A named call depends
    /// on its own proof, computed here or read from the imported rows.
    fn fresh_lists(&mut self) {
        let mut pending: Vec<_> = (0..self.syms.len()).filter_map(|id| {
            let (e, env) = self.syms[id].fn_tail.filter(|_| !self.syms[id].instantiating)?;
            let mut needs = vec![];
            uses::fresh(e, &mut needs).then_some((id, env, needs))
        }).collect();
        loop {
            let left = pending.len();
            pending.retain(|(id, env, needs)| {
                if !needs.iter().all(|m| self.list_call(m, *env, true)) { return true; }
                self.syms.edit(*id).lists.push(ListUse::Return);
                false
            });
            if pending.len() == left { break; }
        }
    }
    /// A list's own method, or a named fn that makes the list it answers.
    /// A declared method can be anything. A receiver typed `any` may be a
    /// list when it changes, but is no proof that it copies or runs a callback now.
    fn list_call(&self, m: &'a Expr, env: EId, sure: bool) -> bool {
        let env = self.walk.own_env(m, env);
        if let ExprKind::Id(n) = &m.k {
            return self.lookup(env, n).map_or_else(|| matches!(n.as_str(), "map" | "filter"), |s| self.syms[s].lists.contains(&ListUse::Return));
        }
        let Some((o, p)) = uses::method(m) else { return false };
        if self.syms.told_ty(m, env, 0).is_some() { return false; }
        if sure {
            if self.record_receiver(o, env, &[]) { return false; }
            let uses = &self.drops.stands;
            let t = self.drops.type_at(o, || self.syms.told_ty(o, env, 0));
            if t.is_some_and(|t| ty_members(&t, true).iter().any(|m| m == "any" || m == "unknown" || ty_step(m, &TStep::Field(p.into())).is_some() || uses.types.imported(m) && !self.data_type(Some(m)))) { return false; }
        }
        !self.settled(o, env).members().any(|(k, v)| k == p && (v.effect.is_some() || v.result.is_some()))
    }
    /// W-1b: `xs.push(x)` changes a list this function made and alone holds, a library's draft, or is a method a
    /// declaration names. The reference's `ownList`.
    fn own_list(&mut self, e: &'a Expr, f: &'a Expr, o: &'a Expr, p: &str, env: EId) {
        let key = e as *const Expr;
        let other = self.drops.stands.own.get(&key).map(|needs| needs.iter().find(|m| !self.list_call(m, env, true)).map(|m| if matches!(m.k, ExprKind::Id(_)) {
            format!("`{}(…)` is not known to make a new list on every call", show(m))
        } else { format!("`{}` may be no list's own method: what it is read from is declared as something else, which may answer a list it keeps, or run its callback later", show(m)) }));
        let lent = || self.drops.stands.lent.get(&key).and_then(|xs| xs.iter().find(|x| x.to.is_none_or(|(call, i)| self.keeps_list(call, i)))).map(|x| x.why.clone());
        let lent = match &other { Some(None) => match lent() { None => return, why => why }, _ => None };
        if self.syms.draft_chain(o, env) || !self.list_call(f, env, false) { return; }
        if self.syms.decl_ty(f, env, 0).is_some() { return; }   // a declared type names the method as its own
        if self.record_receiver(o, env, &[]) { return; }
        let o = show(o);
        let why = self.drops.stands.shared.get(&key).cloned().or(lent).or(other.flatten()).unwrap_or_else(|| format!("`{o}` is not a list this function made"));
        let copy = match p {
            "sort" => format!("`[...{o}].sort(…)` answers a sorted copy"),
            "reverse" => format!("`[...{o}].reverse()` answers a reversed copy"),
            "splice" => format!("`{o}.toSpliced(…)` answers a changed copy"),
            "shift" => format!("`{o}.slice(1)` answers the rest"),
            "pop" => format!("`{o}.slice(0, -1)` answers the rest"),
            _ => format!("make the new list, `[...{o}, x]`"),
        };
        self.err_site(e.span, "LIST_NOT_OWN", "W-1b", format!("{}(…) changes a list in place, and {why}: whoever else holds it sees the change, and no reader of a source is told — {copy}, or copy it first (`let own = [...{o}]`); a JavaScript module that owns the list declares the method that changes it, and a value that is no list is given its type (`let a: Animation = …`)", if matches!(f.k, ExprKind::Index { .. }) { format!("{o}.{p}") } else { show(f) }));
    }
    /// G7: each application of a component that drops a prop's answer is given no rejecting action there — through a wrapper
    /// that passes its own prop on, to a fixed point, and through an imported component's `drops(…)` (MO-3).
    pub(super) fn resolve_drops(&mut self) {
        // what each call that nothing handles leads to; judged below, once every parameter's uses are known
        let mut errs: Vec<(i64, String, Vec<*const Expr>, bool)> = vec![];
        // where what they lead to stands, on the way: told of there, not again where it is bound (`alias = save`)
        let mut by: HashSet<*const Expr> = HashSet::new();
        let mut note = |c: &mut Self, line: i64, (name, got): Found, of: Option<(&'a Expr, EId, bool)>, msg: &dyn Fn(&str) -> String| {
            c.drops.add_drops(got, LOST);
            let Some(name) = name else { return };
            let crossed = c.drops.crossed.take();
            // whether the summary of what is dropped says it too: an item picked from a list may be another
            // (`[save, quiet].at(-1)`)
            let sure = of.is_none_or(|(e, env, call)| if call { c.rejecting_value(e, env, true) } else { c.value(e, c.walk.own_env(e, env)).rejected });
            errs.push((line, msg(&name), crossed, sure));
        };
        for (e, env, line, tag, at) in std::mem::take(&mut self.drops.views) {
            self.line = line;
            let found = match &at { Ok(_) => self.dropped_action(e, env, true), Err(later) => self.dropped_spread(e, env, "on*", later) };
            note(self, line, found, at.is_ok().then_some((e, env, true)), &|name| match at {
                Ok(attr) => format!("<{tag}> {attr} drops the promise of action {name}, which rejects (`rejects(…)`): nothing handles the failure — call it from an action that awaits it in `try {{ … }} catch (e) {{ … }}`, or hand the failure on with `rejects(…)` there"),
                Err(_) => format!("<{tag}> {{...…}} gives a handler the promise of action {name}, which rejects (`rejects(…)`), and the element drops it: nothing handles the failure — call it from an action that awaits it in `try {{ … }} catch (e) {{ … }}`, or hand the failure on with `rejects(…)` there"),
            });
        }
        for (e, env, line) in std::mem::take(&mut self.drops.host) {
            self.line = line;
            let found = self.dropped_action(e, env, true);
            note(self, line, found, Some((e, env, true)), &|name| format!("action {name} can reject, but the host callback returns void and discards its promise — pass an action that catches the failure"));
        }
        for (f, env, line) in std::mem::take(&mut self.drops.args) {
            self.line = line;
            let found = self.dropped_action(f, env, true);
            let by = self.calls.unread_ask(f).cloned();
            note(self, line, found, Some((f, env, true)), &|name| if let Some(by) = &by { format!("{name}(…) answers a promise that rejects (`rejects(…)`), and {by}(…) is seen to wait for it only where every item of the list is a call: choose what the call is given (`ask(on ? a : b)`), or write each list in a branch of its own") }
                else { format!("{name}(…) answers a promise that rejects (`rejects(…)`), and nothing handles it where it is passed: `await` it in an action, in `try {{ … }} catch (e) {{ … }}` or one that declares `rejects(…)` too") });
        }
        for (e, env, line, name, why) in std::mem::take(&mut self.drops.lets) {
            self.line = line;
            let found = self.dropped_action(e, env, false); // a prop's answer bound and dropped: `drops`
            note(self, line, found, Some((e, env, false)), &|a| format!("{a}(…) answers a promise that rejects (`rejects(…)`), and `{name}` {why}: nothing handles the failure — `await` it in an action, in `try {{ … }} catch (e) {{ … }}` or one that declares `rejects(…)` too"));
        }
        for (e, env, line, write) in std::mem::take(&mut self.drops.calls) {
            self.line = line;
            let found = self.dropped_action(e, env, write.is_some());
            note(self, line, found, Some((e, env, write.is_some())), &|name| match &write {
                None => format!("{name}(…) answers a promise that rejects (`rejects(…)`), and this statement drops it: nothing handles the failure — `await` it in an action, in `try {{ … }} catch (e) {{ … }}` or one that declares `rejects(…)` too"),
                Some(t) if matches!(e.k, ExprKind::Fn { .. }) => format!("{name}(…) answers a promise that rejects (`rejects(…)`), and the function written to {t} is an updater that answers it: the write stores the promise, and nothing handles the failure — `await` it in an action and write what it answers"),
                Some(t) => format!("action {name} can reject, and a function written to {t} is an updater: the write calls it with the value before and drops its promise — write an action that catches the failure, or a value"),
            });
        }
        self.resolve_params();
        for (line, msg, crossed, sure) in errs {
            self.line = line;
            // the list that holds it is told of, below
            if !sure && crossed.iter().any(|x| self.drops.stands.at.get(x).is_some_and(|(_, u)| self.standing(u, &[]).is_some_and(|(_, why)| why == LISTED))) { continue; }
            self.err("REJECTION_DROPPED", "R-f-6", msg);
            by.extend(crossed);
        }
        // each argument given a prop the component drops, with the rest of the dropped path (`h.click` given `h={…}`: `click`);
        // for a spread `{...x}`, the whole path, its first step without the fields given after it — a later field overrides it.
        // (the prop as a message shows it, the argument, its env, the path, a spread?, the argument's index)
        type Hit<'a> = (String, &'a Expr, EId, Vec<String>, bool, usize);
        let plain = |t: &str| t.split('!').next().unwrap_or("").to_string();
        let shown = |ks: Vec<String>| ks.into_iter().filter(|k| k != ALL).collect::<Vec<_>>().join(".");
        let hits = |c: &Self, i: usize| -> Vec<Hit<'a>> {
            let a = &c.walk.apps()[i];
            let mut ds: Vec<String> = c.drops.props.get(&a.comp).map(|m| m.keys().cloned().collect()).unwrap_or_default();
            if let Some(sig) = &c.regions[a.comp].sig { ds.extend(sig.drops.iter().cloned()); }
            let mut out = Vec::new();
            for (j, (field, e, env)) in a.passed.iter().enumerate() {
                for d in &ds {
                    let steps: Vec<String> = d.split('.').map(String::from).collect();
                    let (seg, rest) = steps.split_first().unwrap();
                    if seg == ALL {
                        let path = if field != "*" { vec![ALL.to_string()] } else {
                            let later: Vec<String> = a.passed[j + 1..].iter().filter(|x| x.0 != "*").map(|x| x.0.clone()).collect();
                            vec![seg_without("*", &later).unwrap(), ALL.into()]
                        };
                        out.push((field.clone(), *e, *env, path, field == "*", j));
                    } else if field == "*" {
                        let later: Vec<String> = a.passed[j + 1..].iter().filter(|x| x.0 != "*").map(|x| x.0.clone()).collect();
                        if let Some(s2) = seg_without(seg, &later) {
                            let mut path = vec![s2];
                            path.extend(rest.iter().cloned());
                            out.push((shown(steps.iter().map(|t| plain(t)).collect()), *e, *env, path, true, j));
                        }
                    } else if seg_matches(seg, field) {
                        out.push((shown(std::iter::once(field.clone()).chain(rest.iter().map(|t| plain(t))).collect()), *e, *env, rest.to_vec(), false, j));
                    }
                }
            }
            out
        };
        let answer = |c: &Self, e: &'a Expr, env: EId, path: &[String]| {
            c.drops.searched(|| c.reach_at(e, env, path, &mut FxHashSet::default(), &[]))
        };
        let mut more = true;
        while more {
            more = false;
            for i in 0..self.walk.apps().len() {
                let line = self.walk.apps()[i].line;
                for (_, e, env, path, _, _) in hits(self, i) {
                    self.line = line;
                    let (_, got) = answer(self, e, env, &path);
                    for (b, f, _) in got { if let Binder::Prop(c) = b { if self.drops.add_drop(c, f, line) { more = true; } } }
                }
            }
        }
        for i in 0..self.walk.apps().len() {
            let (line, tag) = (self.walk.apps()[i].line, self.walk.apps()[i].tag.clone());
            let mut told: HashSet<usize> = HashSet::new(); // one error for each argument
            for (field, e, env, path, spread, j) in hits(self, i) {
                if told.contains(&j) { continue; }
                self.line = line;
                let (Some(name), _) = answer(self, e, env, &path) else { continue };
                told.insert(j);
                by.extend(self.drops.crossed.take());
                let given = if spread { format!("{{...…}} gives {field}") } else { field.clone() };
                self.err("REJECTION_DROPPED", "R-f-6", format!("<{tag}> {given} is given action {name}, which rejects (`rejects(…)`), and {tag} calls that prop, or keeps it, where nothing awaits what it answers (a handler, a statement): nothing handles the failure — pass an action that catches it (`action go() {{ try {{ await {name}(…) }} catch (e) {{ … }} }}`)"));
            }
        }
        self.resolve_uses(by);
    }
}
impl<'a> Drops<'a> {
    /// A function's parameter, with the path into it: a rest one gathers the arguments from its place on.
    pub(super) fn parameter(&self, frame: uses::Frame, i: usize, path: &[String]) -> (Binder, Vec<String>) {
        match self.stands.rests.get(&frame.key()) {
            Some(&r) if i >= r => (Binder::Param(frame.key(), r), [&[(i - r).to_string()], path].concat()),
            _ => (Binder::Param(frame.key(), i), path.to_vec()),
        }
    }
    /// R-f-6a: the parameters an exported fn or action calls, or hands on to what does, and handles what they answer: each
    /// with the path to the function in it.
    pub(super) fn exported_accepts(&self, d: &'a Decl) -> Vec<(usize, Vec<String>)> {
        let frame = uses::Frame::Decl(d).key();
        let mut out: Vec<(usize, Vec<String>)> = vec![];
        for (b, paths) in &self.called_params {
            let &Binder::Param(f, i) = b else { continue };
            if f != frame || self.stands.rests.get(&frame) == Some(&i) { continue; }
            for p in paths {
                let at = steps(p);
                // a step neither can read may be the other's
                let meets = |d: &String| { let d = steps(d); seg_meets(&d, &at) || seg_meets(&at, &d) };
                if !self.unhandled.get(b).is_some_and(|m| m.keys().any(meets)) { out.push((i, at)); }
            }
        }
        out.sort();
        out
    }
}
impl<'a> Names<'a> {
    pub(super) fn frame_at(&self, f: &'a Expr, env: EId) -> Option<uses::Frame<'a>> {
        if matches!(f.k, ExprKind::Fn { .. }) { return Some(uses::Frame::Expr(f)); }
        let ExprKind::Id(n) = &f.k else { return None };
        let s = &self[self.lookup(env, n)?];
        if let Some(d) = s.fn_decl.or(s.act_decl) { return Some(uses::Frame::Decl(d)); }
        s.val.or(s.expr).filter(|(e, _)| matches!(e.k, ExprKind::Fn { .. })).map(|(e, _)| uses::Frame::Expr(e))
    }
    /// Whether `f` is a function of an `.rx` module's, whose parameters are judged where it is written.
    pub(super) fn native(&self, f: &'a Expr, env: EId) -> bool {
        let s = match &f.k { ExprKind::Id(n) => self.lookup(env, n).map(|s| &self[s]), _ => None };
        s.is_some_and(|s| s.kind != SymKind::Import && (s.kind == SymKind::Server || s.from_module.is_some() || s.kind == SymKind::Action || (s.kind == SymKind::Fn && s.foreign.is_none())))
    }
    /// `decl_ty`, through a call of an imported function too.
    fn told_ty(&self, e: &Expr, env: EId, depth: usize) -> Option<String> {
        if depth > 32 { return None; }
        if let Some(t) = self.decl_ty(e, env, 0) { return Some(t); }
        match &e.k {
            ExprKind::Id(n) => {
                let sy = &self[self.lookup(env, n)?];
                if !matches!(sy.kind, SymKind::Eq | SymKind::Value) { return None; }
                let (v, venv) = sy.val?;
                self.told_ty(v, venv, depth + 1)
            }
            ExprKind::Member { o, p, .. } => ty_step(&self.told_ty(o, env, depth + 1)?, &TStep::Field(p.clone())),
            ExprKind::Index { o, .. } => ty_step(&self.told_ty(o, env, depth + 1)?, &TStep::Elem),
            ExprKind::Call { f, .. } => match &f.k {
                ExprKind::Id(n) => { let s = &self[self.lookup(env, n)?]; s.answer_ty.clone() }
                _ => ty_step(&self.told_ty(f, env, depth + 1)?, &TStep::Call),
            },
            _ => None,
        }
    }
}
