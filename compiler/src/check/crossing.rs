//! 06 AC-1d, AC-1h (2026-12-23): which places of the module's state (`places.rs`) an expression reads and a call writes, and what
//! a component does in one change with what it is given (`stateOf` … `readOf` in `ref/src/check.ts`).
use super::*;
use crate::places::{given, meets, place_name, places, published_crossings, Crosses, Crossing, Place, Side, State, CALLED, PROPS, RUN, USE};
use std::cell::RefCell;
use std::rc::Rc;

/// What the pass over the runs leaves for the module's signature.
#[derive(Default)]
pub(super) struct Known {
    runs: Vec<LostRun>,
    /// the run of an action, and of a closure
    pub(super) of: HashMap<SId, usize>,
    of_fn: HashMap<*const Expr, usize>,
    /// AC-1h: the places an action holds a write to, here or in the module of what it calls
    pub(super) held: Vec<Place>,
    /// of those, what a call from outside this module's own writes holds, and which
    pub(super) holders: Vec<Holder>,
    /// what each run writes from the value it replaces
    pub(super) own_counts: Vec<Vec<Place>>,
    /// the run of an inline action, by its body
    pub(super) bodies: HashMap<*const Stmt, usize>,
    /// what each component does in one change with what it is given
    crossings: HashMap<RId, Vec<Crossing>>,
    states: RefCell<HashMap<Of, Rc<State>>>,
    /// R-f-6: what every provision of a context in this module gives that cannot reject
    contexts: RefCell<HashMap<String, Option<State>>>,
    /// the prefix an instance gives the sources of its hook, and theirs there
    instances: RefCell<HashMap<String, String>>,
}
pub(super) struct Holder { pub(super) p: Place, pub(super) who: String, pub(super) line: i64 }
#[derive(Clone, Copy, PartialEq, Eq, Hash)]
enum Of { Name(SId), Run(usize) }
impl Known {
    pub(super) fn new(runs: &[LostRun]) -> Known {
        let mut k = Known::default();
        for (i, r) in runs.iter().enumerate() {
            if let Some(s) = r.3 { k.of.insert(s, i); }
            if let Some(f) = r.4 { k.of_fn.insert(f, i); }
        }
        k
    }
    pub(super) fn with(mut self, runs: Vec<LostRun>) -> Known { self.runs = runs; self }
    /// Held there, or in the hook an instance is of: every instance runs the same actions.
    fn is_held(&self, p: &Place) -> bool { self.forms(p).iter().any(|p| self.held.iter().any(|q| meets(p, q))) }
    /// A place, and the same one in the hook its source is of.
    pub(super) fn forms(&self, p: &Place) -> Vec<Place> {
        let mut out = vec![p.clone()];
        for _ in 0..8 {
            let mut p = out[out.len() - 1].clone();
            let cut = p[0].rfind('.').map_or(0, |i| i + 1);
            let Some(own) = self.instances.borrow().get(&p[0][..cut]).cloned() else { break };
            p[0] = own + &p[0][cut..];
            out.push(p);
        }
        out
    }
    /// AC-1h: the places a function puts its argument `ix` to, or without one those it writes as a function of the value there,
    /// where an action holds a write.
    fn puts(&self, s: &State, ix: Option<usize>) -> Vec<Place> {
        let all: Vec<&Place> = match ix { Some(ix) => s.puts.iter().filter(|(i, _)| *i == ix).map(|(_, p)| p).collect(), None => s.turns.iter().collect() };
        all.into_iter().filter(|p| s.held.iter().any(|q| meets(p, q)) || self.is_held(p)).cloned().collect()
    }
    /// As an export says it: what is held is decided here, where the module's actions are known, and what it counts while one of
    /// them holds it is refused here. asks: what each run asks again, `None` where it may ask any (AC-4b).
    fn published(&self, mut s: State, asks: &[Option<Vec<Place>>]) -> Option<State> {
        fn go(k: &Known, s: &mut State, asks: &[Option<Vec<Place>>]) {
            s.again = s.again.take().and_then(|a| {
                let all: Option<Vec<Vec<Place>>> = a.into_iter().map(|p| if p[0] == RUN { asks.get(p[1].parse::<usize>().ok()?)?.clone() } else { Some(vec![p]) }).collect();
                all.map(|a| places(a.into_iter().flatten()))
            });
            s.held = places(std::mem::take(&mut s.held).into_iter().chain(s.turns.iter().chain(s.puts.iter().map(|(_, p)| p)).filter(|p| k.is_held(p)).cloned()));
            s.counts.retain(|p| !k.is_held(p));
            for (_, f) in &mut s.fields { go(k, f, asks); }
            if let Some(r) = &mut s.result { go(k, r, asks); }
        }
        go(self, &mut s, asks);
        s.published()
    }
}
/// A crossing to settle: where it stands, or the application that gives it what it needs.
pub(super) struct Work { c: Crossing, site: RId, line: i64, tag: Option<String>, at: Option<Span> }
/// What to report: its line, its statement, the rule, the message.
pub(super) type Said = (i64, Option<Span>, Crosses, String);

pub(super) struct Reach<'r, 'a> { pub(super) c: &'r Checker<'a>, pub(super) runs: &'r [LostRun], pub(super) known: &'r Known }
impl<'a> Reach<'_, 'a> {
    pub(super) fn state(&self, e: *const Expr, env: EId) -> State {
        // SAFETY: an expression of the program this checker borrows
        let e = unsafe { &*e };
        self.of(e, self.c.walk.own_env(e, env), None, 0)
    }
    /// What reading `e` reads of the module's state and what calling it writes and reads there. at: the name an instance made
    /// here goes by.
    fn of(&self, e: &Expr, env: EId, at: Option<&str>, depth: usize) -> State {
        if depth > 32 { return State::default(); }
        let go = |x: &Expr, at: Option<&str>| self.of(x, env, at, depth + 1);
        let uses = |xs: &[&Expr]| State::used(places(xs.iter().flat_map(|x| go(x, None).reads())));
        match &e.k {
            ExprKind::Id(n) => self.c.lookup(env, n).map_or_else(State::default, |s| self.name(s, depth)),
            ExprKind::Use(n) => self.context(n, env),
            ExprKind::Peek(x) | ExprKind::Omit { e: x, .. } | ExprKind::Spread(x) => go(x, at),
            ExprKind::Member { o, p, .. } => go(o, None).step(p),
            ExprKind::Index { o, i, .. } => {
                let k = match &i.k { ExprKind::Lit(Lit::Str(s)) => s.clone(), ExprKind::Lit(Lit::Num(n)) => n.to_string(), _ => "*".into() };
                go(o, None).step(&k).using(&uses(&[i]))
            }
            ExprKind::Catch { e, alt, .. } => go(e, at).either(&go(alt, at)),
            ExprKind::If { c, t, f } => go(t, at).either(&go(f, at)).using(&uses(&[c])),
            ExprKind::Bin { op, l, r } if matches!(op.as_str(), "??" | "||" | "&&") => go(l, at).either(&go(r, at)),
            ExprKind::Bin { l, r, .. } => uses(&[l, r]),
            ExprKind::Un { e, .. } => uses(&[e]),
            ExprKind::Tpl(ps) => uses(&ps.iter().filter_map(|p| match p { TplPart::Expr(e) => Some(e), TplPart::Str(_) => None }).collect::<Vec<_>>()),
            ExprKind::Arr(items) if items.iter().any(|i| matches!(i.k, ExprKind::Spread(_))) => uses(&items.iter().collect::<Vec<_>>()),
            ExprKind::Arr(items) => State { fields: items.iter().enumerate().map(|(i, x)| (i.to_string(), go(x, at.map(|a| format!("{a}.{i}")).as_deref()).shallow())).collect(), ..State::default() },
            ExprKind::Rec(fields) => {
                let mut out = State::default();
                for f in fields {
                    match f {
                        Field::Spread(x) => out = out.spread(&go(x, at)),
                        Field::Kv { v, computed: Some(_), .. } => out = out.either(&uses(&[v])),
                        Field::Kv { key, v, .. } => {
                            out.fields.retain(|(k, _)| k != key);
                            out.fields.push((key.clone(), go(v, at.map(|a| format!("{a}.{key}")).as_deref()).shallow()));
                        }
                    }
                }
                out
            }
            ExprKind::Call { f, args, .. } => {
                let mut given = uses(&args.iter().collect::<Vec<_>>());
                if matches!(&f.k, ExprKind::Id(n) if self.c.lookup(env, n).is_none()) { return given; }
                given.made = true;
                let f = go(f, None);
                if let (Some(own), Some(at)) = (&f.own, at) { self.known.instances.borrow_mut().insert(format!("{at}."), own.clone()); }
                match &f.result { Some(r) => r.instance(f.own.as_deref(), at), None => State::used(f.reads()) }.using(&given)
            }
            ExprKind::Fn { params, body, stmts, .. } => {
                let run = self.known.of_fn.get(&std::ptr::from_ref(e)).map_or_else(State::default, |&i| self.run(i, depth));
                if let Some(ss) = stmts {
                    // a closure that waits for nothing and answers nothing has no promise to reject
                    let mut out = vec![];
                    crate::promise::returned_scoped(ss, &[], &mut out);
                    let safe = (!self.c.runs.holds_caller(e) && out.is_empty() && first_await(ss).is_none()).then(Vec::new);
                    return State { safe, ..run };
                }
                let inner = self.c.walk.own_env(body, env);
                let tails = crate::reads::tails(e).unwrap_or_default();
                let calls: Vec<State> = tails.iter().map(|(f, _)| self.of(f, inner, None, depth + 1)).collect();
                let mut out = calling(self.of(body, inner, None, depth + 1), &calls, &calls, &[], vec![], self.seen(body, inner, depth + 1));
                // `v => set(v)` puts its argument where `set` does
                for ((_, args), s) in tails.iter().zip(&calls) {
                    for (at, p) in &s.puts {
                        let mut names = IndexSet::new();
                        if let Some(a) = args.get(*at) { free_names(a, &HashSet::new(), &mut names); }
                        for (ix, _) in params.iter().enumerate().filter(|(_, n)| names.contains(*n)) {
                            let put = (ix, p.clone());
                            if !out.puts.contains(&put) { out.puts.push(put); }
                        }
                    }
                }
                let hands = tails.iter().zip(&calls).filter(|((f, _), s)| self.takes(*f, inner, s)).flat_map(|((_, args), _)| args.iter()).flat_map(|a| self.of(a, inner, None, depth + 1).reads());
                out.hands = places(std::mem::take(&mut out.hands).into_iter().chain(hands));
                let mut all = out.either(&run);
                all.safe = self.safe_answer(body, inner, depth + 1);
                all.again = run.again;
                all
            }
            _ => State::default(),
        }
    }
    fn context(&self, n: &str, env: EId) -> State {
        self.c.lookup(env, n).and_then(|s| self.c.syms[s].ctx.as_ref()).map_or_else(State::default, |c| {
            self.c.lookup(env, n).and_then(|s| self.c.syms[s].state.clone()).or_else(|| self.safe_in(&c.key)).unwrap_or_default().given_at(vec![format!("{USE}{}", c.key)])
        })
    }
    /// What evaluating `e` in a function reads then. A `let` was read where it was written, before: only the fields of a hook's
    /// instance or of what is given are read when they are named.
    fn seen(&self, e: &Expr, env: EId, depth: usize) -> Vec<Place> {
        if depth > 32 { return vec![]; }
        let all = |xs: &[&Expr]| -> Vec<Place> { xs.iter().flat_map(|x| self.seen(x, env, depth + 1)).collect() };
        match &e.k {
            ExprKind::Id(n) => self.c.lookup(env, n).and_then(|s| self.live(s, 0, depth)).unwrap_or_else(|| self.of(e, env, None, depth + 1)).reads(),
            ExprKind::Member { .. } | ExprKind::Index { .. } => {
                let (mut path, mut at, mut o) = (vec![], vec![], e);
                loop {
                    match &o.k {
                        ExprKind::Member { o: x, p, .. } => { path.insert(0, p.clone()); o = x; }
                        ExprKind::Index { o: x, i, .. } => {
                            path.insert(0, match &i.k { ExprKind::Lit(Lit::Str(s)) => s.clone(), ExprKind::Lit(Lit::Num(n)) => n.to_string(), _ => "*".into() });
                            at.push(&**i);
                            o = x;
                        }
                        _ => break,
                    }
                }
                let live = if let ExprKind::Id(n) = &o.k { self.c.lookup(env, n).and_then(|s| self.live(s, path.len(), depth)) } else { None };
                let mut out = live.map_or_else(|| self.of(e, env, None, depth + 1), |s| s.steps(&path)).reads();
                out.extend(all(&at));
                out
            }
            ExprKind::Call { f, args, .. } => {
                let mut out = if matches!(&f.k, ExprKind::Id(n) if self.c.lookup(env, n).is_none()) { vec![] } else { self.of(f, env, None, depth + 1).sees.into_iter().chain(all(&[f])).collect() };
                out.extend(all(&args.iter().collect::<Vec<_>>()));
                out
            }
            ExprKind::Peek(x) | ExprKind::Omit { e: x, .. } | ExprKind::Spread(x) | ExprKind::Un { e: x, .. } => all(&[x]),
            ExprKind::Catch { e, alt, .. } => all(&[e, alt]),
            ExprKind::If { c, t, f } => all(&[c, t, f]),
            ExprKind::Bin { l, r, .. } => all(&[l, r]),
            ExprKind::Tpl(ps) => all(&ps.iter().filter_map(|p| match p { TplPart::Expr(e) => Some(e), TplPart::Str(_) => None }).collect::<Vec<_>>()),
            ExprKind::Arr(items) => all(&items.iter().collect::<Vec<_>>()),
            ExprKind::Rec(fields) => all(&fields.iter().map(|f| match f { Field::Spread(x) => x, Field::Kv { v, .. } => v }).collect::<Vec<_>>()),
            _ => vec![],
        }
    }
    /// Of a `let`, what is read of it when it is named, `steps` fields down; `None` for any other name.
    fn live(&self, s: SId, steps: usize, depth: usize) -> Option<State> {
        let sym = &self.c.syms[s];
        let (e, _) = sym.val.filter(|_| sym.kind == SymKind::Value)?;
        if matches!(e.k, ExprKind::Rec(_) | ExprKind::Arr(_)) { return Some(State::default()); }
        let x = self.name(s, depth);
        Some(State { from: if steps > 0 { x.from.into_iter().filter(given).collect() } else { vec![] }, fields: x.fields, ..State::default() })
    }
    /// R-f-6 (2026-12-23): the places on which it depends whether the promise `e` answers rejects; none, it cannot; `None`, it
    /// may. What is no promise is the value itself (R-1).
    fn safe_answer(&self, e: &Expr, env: EId, depth: usize) -> Option<Vec<Place>> {
        let both = |a: &Expr, b: &Expr| Some(places(self.safe_answer(a, env, depth)?.into_iter().chain(self.safe_answer(b, env, depth)?)));
        match &e.k {
            ExprKind::Lit(_) | ExprKind::Tpl(_) | ExprKind::Un { .. } | ExprKind::Arr(_) | ExprKind::Rec(_) => Some(vec![]),
            ExprKind::Call { f, .. } => self.of(f, env, None, depth + 1).safe,
            ExprKind::If { t, f, .. } => both(t, f),
            ExprKind::Bin { op, r, .. } if op == "&&" => self.safe_answer(r, env, depth),
            ExprKind::Bin { op, l, r } if op == "||" || op == "??" => both(l, r),
            ExprKind::Bin { .. } => Some(vec![]),
            _ => None,
        }
    }
    /// R-f-6: whether a call of what `e` gives can reject: as `safe_answer`. Nothing given is nothing called.
    pub(super) fn safe_call(&self, e: &Expr, env: EId, path: &[String]) -> Option<Vec<Place>> {
        match &e.k {
            ExprKind::Lit(_) => Some(vec![]),
            ExprKind::If { t, f, .. } => Some(places(self.safe_call(t, env, path)?.into_iter().chain(self.safe_call(f, env, path)?))),
            _ => self.state(e, env).steps(path).safe,
        }
    }
    /// R-f-6: the functions that every provision of a context in the module that declares it gives and that cannot reject.
    /// Readers count on them wherever they are, and a provision in another module must keep to it (`keep_safe`).
    pub(super) fn safe_in(&self, key: &str) -> Option<State> {
        if let Some(had) = self.known.contexts.borrow().get(key) { return had.clone(); }
        self.known.contexts.borrow_mut().insert(key.to_string(), None);   // one provided from the one above
        let s = self.c.walk.provisions().iter().filter(|p| p.key == key).map(|p| self.of(p.e, p.env, None, 0).only_safe(2)).reduce(|a, b| a.either(&b)).and_then(|s| s.published());
        self.known.states.borrow_mut().clear();   // a name read meanwhile did not know it
        self.known.contexts.borrow_mut().insert(key.to_string(), s.clone());
        s
    }
    fn props(&self, r: RId) -> String { format!("{PROPS}{}", self.c.regions[r].id) }
    /// `declaration_key`, with a component's own sources named by it: an importer meets them through what it provides.
    pub(super) fn key(&self, id: SId) -> String {
        let (c, s) = (self.c, &self.c.syms[id]);
        if let Some(k) = &s.export_key { return k.clone(); }
        if let Some(f) = c.calls.fn_of(s.region).filter(|f| c.syms[*f].instantiating) { return format!("{}.{}", self.key(f), s.name); }
        if c.regions[s.region].is_component_root {
            if let Some(comp) = c.syms.component(s.region) { return format!("{}#{}.{}", c.opts.file.as_deref().unwrap_or_default(), c.syms[comp].name, s.name); }
        }
        c.declaration_key(id)
    }
    fn kept(&self, of: Of, run: Option<usize>, make: impl FnOnce() -> State) -> State {
        if let Some(had) = self.known.states.borrow().get(&of) { return (**had).clone(); }
        self.known.states.borrow_mut().insert(of, Rc::new(State { again: run.map(again), ..State::default() }));   // one that names or calls itself
        let out = make();
        self.known.states.borrow_mut().insert(of, Rc::new(out.clone()));
        out
    }
    fn name(&self, id: SId, depth: usize) -> State {
        let s = &self.c.syms[id];
        if s.kind == SymKind::Source { return State::at(vec![self.key(id)]); }
        if s.kind == SymKind::Props { let at = vec![self.props(s.region)]; return State { safe: Some(vec![at.clone()]), ..State::at(at) }; }
        // R-f-6: an action catches what it does not declare
        let sure = |x: State| if s.kind == SymKind::Action && s.rejects.as_ref().is_none_or(|r| r.is_empty()) { State { safe: Some(vec![]), ..x } } else { x };
        if s.state.is_some() || s.kind == SymKind::Action && !self.known.of.contains_key(&id) { return sure(s.state.clone().unwrap_or_default()); }
        if s.from_module.is_some() || s.imported.is_some() || s.row_of.is_some() || s.iter_of.is_some() || s.param_of.is_some() || s.of_fn.is_some() { return State::default(); }
        self.kept(Of::Name(id), self.known.of.get(&id).copied().filter(|_| s.kind == SymKind::Action), || match s.kind {
            SymKind::Eq | SymKind::Value => s.val.or(s.expr).map_or_else(State::default, |(e, env)| self.of(e, env, Some(&self.key(id)), depth + 1)),
            SymKind::Fn => s.fn_tail.map_or_else(State::default, |(e, env)| {
                let mut out = calling(self.of(e, env, None, depth + 1), &[], &[], &[], vec![], self.seen(e, env, depth + 1));
                if !s.instantiating { out.safe = self.safe_answer(e, env, depth + 1); }
                if s.instantiating && out.result.is_some() { out.own = Some(self.key(id) + "."); }
                out
            }),
            SymKind::Action => sure(self.known.of.get(&id).map_or_else(State::default, |&i| self.run(i, depth + 1))),
            _ => State::default(),
        })
    }
    fn run(&self, i: usize, depth: usize) -> State {
        self.kept(Of::Run(i), Some(i), || {
            let (f, env, ..) = &self.runs[i];
            let moves = f.writes.iter().filter(|w| w.epoch == 0).filter_map(|w| Some(self.source(&w.name, &w.path, *env)?)).collect();
            // SAFETY: calls of the program this checker borrows
            let each: Vec<State> = f.calls.iter().map(|c| { let e = unsafe { &*c.f }; self.of(e, self.c.walk.own_env(e, *env), None, depth + 1) }).collect();
            let now: Vec<State> = each.iter().zip(&f.calls).filter(|(_, c)| c.epoch == 0).map(|(s, _)| s.clone()).collect();
            let later: Vec<State> = each.iter().zip(&f.calls).filter(|(_, c)| c.epoch > 0).map(|(s, _)| s.clone()).collect();
            // SAFETY: as above
            let applies = |w: &RunWrite| { let e = unsafe { &*w.value }; matches!(e.k, ExprKind::Fn { .. }) || self.c.fn_valued(e, *env) };
            let turns: Vec<Place> = f.writes.iter().filter(|w| w.epoch == 0 && applies(w)).filter_map(|w| self.source(&w.name, &w.path, *env)).collect();
            let handed: Vec<&(String, Vec<String>, u32)> = f.kept.iter().flat_map(|(_, from)| from)
                .chain(f.calls.iter().zip(&each).filter(|(c, s)| c.awaited || self.takes(c.f, *env, s)).flat_map(|(c, _)| c.from.iter().flatten())).filter(|d| d.2 == 0).collect();
            let mut out = calling(State::default(), &now, &each, &later, moves, f.reads.iter().flat_map(|(n, path, _, called)| self.read(n, path, *called, *env, depth + 1)).collect());
            let late = f.writes.iter().filter(|w| w.epoch > 0).filter_map(|w| self.source(&w.name, &w.path, *env));
            // an action started inside it is a part of the caller's change, and lands as late as its own work
            let inside: Vec<State> = f.events.iter().filter_map(|e| self.known.bodies.get(&e.inline_body()?)).map(|&i| self.run(i, depth + 1)).collect();
            out.late = places(late.chain(std::mem::take(&mut out.late)).chain(inside.iter().flat_map(|s| s.moves.iter().chain(&s.late).cloned())));
            out.counts = places(self.known.own_counts.get(i).into_iter().flatten().cloned().chain(std::mem::take(&mut out.counts)).chain(inside.iter().flat_map(|s| s.counts.iter().cloned())));
            out.turns = places(turns.into_iter().chain(std::mem::take(&mut out.turns)));
            out.hands = places(self.value_of(handed.iter().map(|(n, p, _)| (n, p)), *env, depth + 1).0.into_iter().chain(std::mem::take(&mut out.hands)));
            // the places its parameters are written to as they are given, through what it hands them to
            let mut puts: Vec<(usize, Place)> = f.passes.iter().filter_map(|p| Some((p.ix, self.source(&p.name, &p.path, *env)?))).collect();
            for (s, c) in each.iter().zip(&f.calls) {
                for (at, p) in &s.puts { for &ix in c.params.get(*at).into_iter().flatten() { puts.push((ix, p.clone())); } }
            }
            for p in puts { if !out.puts.contains(&p) { out.puts.push(p); } }
            out.again = Some(again(i));
            out
        })
    }
    /// A path of a source, as a place.
    fn source(&self, n: &str, path: &[String], env: EId) -> Option<Place> {
        let t = self.c.lookup(env, n).filter(|t| self.c.syms[*t].kind == SymKind::Source)?;
        Some(std::iter::once(self.key(t)).chain(path.iter().cloned()).collect())
    }
    fn state_at(&self, n: &str, path: &[String], env: EId, depth: usize) -> State {
        match n.strip_prefix(USE) { Some(n) => self.context(n, env), None => self.c.lookup(env, n).map_or_else(State::default, |s| self.name(s, depth)) }.steps(path)
    }
    /// Whether what this call is given may be kept: an action of a record or a hook is one too, and one given from outside may be.
    fn takes(&self, f: *const Expr, env: EId, s: &State) -> bool { !s.moves.is_empty() || !s.puts.is_empty() || !s.asked().is_empty() || self.c.leaves_run(f, env) }
    /// What a value computed from these names reads, and what it calls from outside for it: `count() + 1`.
    fn value_of<'n>(&self, ds: impl Iterator<Item = (&'n String, &'n Vec<String>)>, env: EId, depth: usize) -> (Vec<Place>, Vec<Place>) {
        let all: Vec<State> = ds.map(|(n, p)| self.state_at(n.strip_prefix("()").unwrap_or(n), p, env, depth)).collect();
        (all.iter().flat_map(|s| s.reads().into_iter().chain(s.sees.iter().cloned())).collect(), all.iter().flat_map(State::asked).collect())
    }
    /// The places a read is of; of a name that is called, what it is read from: a list's own method reads the list.
    fn read(&self, n: &str, path: &[String], called: bool, env: EId, depth: usize) -> Vec<Place> {
        let s = self.c.lookup(env, n).and_then(|s| self.live(s, path.len(), depth)).map_or_else(|| self.state_at(n, path, env, depth), |s| s.steps(path));
        if called { s.step(CALLED) } else { s }.reads()
    }

    /// AC-1d (2026-12-23) through an equation, and where a module, a hook, a record or a context stands between what a run
    /// writes and what it reads after. told: what is said of a statement already.
    pub(super) fn reads_after_writes(&self, facts: &RunFacts, env: EId, told: &mut HashSet<(*const (), String)>, work: &mut Vec<Work>, out: &mut Vec<Said>) {
        let site = self.c.reg(env);
        let states: Vec<State> = facts.calls.iter().map(|c| self.state(c.f, env)).collect();
        // SAFETY: calls of the program this checker borrows
        let name = |i: usize| show(unsafe { &*facts.calls[i].f });
        type Before = IndexMap<String, IndexSet<Vec<String>>>;
        let own = |before: &Before| -> Vec<Place> { before.iter().flat_map(|(n, ps)| ps.iter().filter_map(|p| self.source(n, p, env))).collect() };
        let wrote = |prior: &[usize], before: Option<&Before>| -> Vec<(Place, Option<usize>)> {
            before.map(own).unwrap_or_default().into_iter().map(|p| (p, None)).chain(prior.iter().flat_map(|&i| states[i].moves.iter().map(move |p| (p.clone(), Some(i))))).collect()
        };
        let mut stale = |at: (*const (), u32, Span), ws: Vec<(Place, Option<usize>)>, read: &[Place], say: &dyn Fn(&Place, String, String) -> String| {
            for r in read {
                let Some((w, by)) = ws.iter().find(|(w, _)| meets(w, r)) else { continue };
                if !told.insert((at.0, r[0].clone())) { continue; }
                out.push((at.1 as i64, Some(at.2), Crosses::Stale, say(r, place_name(w), by.map_or(String::new(), |i| format!(" ({}(…))", name(i))))));
            }
        };
        let mut crossing = |span: Span, line: u32, prior: &[usize], before: &Before, then: &Side, what: &str| {
            if then.idle() { return; }
            let writes = Side::new(own(before), vec![]);
            for (first, by) in std::iter::once((writes, "a write".to_string())).chain(prior.iter().map(|&i| (Side::new(states[i].moves.clone(), states[i].asked()), name(i) + "(…)"))) {
                if first.idle() || !(first.open() || then.open()) { continue; }
                let c = Crossing { kind: Crosses::Stale, first, then: then.clone(), names: (by, what.into()), ix: None };
                if c.met().is_some() { continue; }   // one that meets here is said here
                work.push(Work { c, site, line: line as i64, tag: None, at: Some(span) });
            }
        };
        for x in &facts.after_calls {
            let direct = self.c.lookup(env, &x.name).is_some_and(|t| self.c.syms[t].kind == SymKind::Source);
            let read = self.read(&x.name, &x.path, x.called, env, 0);
            if read.is_empty() { continue; }
            let n = x.name.strip_prefix(USE).unwrap_or(&x.name);
            let joined = |path: &[String]| std::iter::once(n).chain(path.iter().map(String::as_str)).collect::<Vec<_>>().join(".");
            crossing(x.span, x.line, &x.prior, &x.before, &Side::new(read.clone(), vec![]), &joined(&x.path));
            let shown = joined(&x.path[..x.path.iter().position(|k| k == "*").unwrap_or(x.path.len())]);
            stale((x.site, x.line, x.span), wrote(&x.prior, (!direct).then_some(&x.before)), &read, &|r, n, by| if format!(".{shown}").ends_with(&format!(".{}", place_name(r))) {
                format!("{shown} is read after this change wrote it{by}: the read sees the value from before the change. Read it before the write (`let v = {shown}`), or use the value you wrote.")
            } else {
                format!("{shown} is computed from {n}, which this change wrote{by}: it keeps its old value until the change ends. Read it before the write (`let v = {shown}`), or compute it from the value you wrote.")
            });
        }
        for (i, c) in facts.calls.iter().enumerate() { crossing(c.span, c.line, &c.prior, &c.before, &Side::new(states[i].sees.clone(), states[i].asked()), &(name(i) + "(…)")); }
        for (i, c) in facts.calls.iter().enumerate() {
            stale((c.site, c.line, c.span), wrote(&c.prior, Some(&c.before)), &states[i].sees, &|_, n, by|
                format!("{}(…) reads {n} after this change wrote it{by}: it sees the value from before the change. Pass it the new value as an argument, make the two one action that computes both, or call it before the write.", name(i)));
        }
    }
    /// AC-1h (2026-12-23): `set(n + 1)`, where a module, a hook, a record, a context or a prop stands between.
    pub(super) fn values_given(&self, facts: &RunFacts, env: EId, work: &mut Vec<Work>) {
        for c in &facts.calls {
            if c.reads.iter().all(Vec::is_empty) { continue; }
            // what it reads by the source's own name is said below
            let here = self.c.syms.callee_action(c.f, env).is_some_and(|b| self.known.of.contains_key(&b));
            let f = self.state(c.f, env);
            let from: Vec<Place> = f.from.iter().filter(|p| given(p)).cloned().collect();
            if f.puts.is_empty() && from.is_empty() { continue; }
            for (ix, all) in c.reads.iter().enumerate() {
                let ds: Vec<&(String, Vec<String>)> = all.iter().filter(|(k, _)| !here || self.source(k, &[], env).is_none()).collect();
                let (reads, asks) = self.value_of(ds.iter().map(|(k, p)| (k, p)), env, 0);
                let Some((k, path)) = ds.first() else { continue };
                let named = std::iter::once(k).chain(path).map(String::as_str).collect::<Vec<_>>().join(".");
                let c1 = Crossing {
                    kind: Crosses::Lost, first: Side::new(self.known.puts(&f, Some(ix)), from.clone()), then: Side::new(reads, asks),
                    // SAFETY: a call of the program this checker borrows
                    names: (show(unsafe { &*c.f }) + "(…)", named), ix: Some(ix),
                };
                if !c1.idle() { work.push(Work { c: c1, site: self.c.reg(env), line: c.line as i64, tag: None, at: Some(c.span) }); }
            }
        }
    }
    /// `add(n); bump()`, where bump counts n right and what add was given is not: two items given one id. said: whether the rule for
    /// one module says it of this statement and source.
    pub(super) fn given_beside(&self, facts: &RunFacts, env: EId, said: &dyn Fn(*const (), &str) -> bool, work: &mut Vec<Work>) {
        let applies = |w: &RunWrite| { let e = unsafe { &*w.value }; matches!(e.k, ExprKind::Fn { .. }) || self.c.fn_valued(e, env) };
        let of = |i: usize| -> Option<(*const (), u32, Span, String)> {
            let e = &facts.events[i];
            // SAFETY: a call of the program this checker borrows
            if let Some(c) = e.c { let c = &facts.calls[c]; return Some((c.site, c.line, c.span, show(unsafe { &*c.f }) + "(…)")); }
            e.w.as_ref().map(|w| (w.stmt.cast(), w.line, w.span, format!("{} := …", w.name)))
        };
        for &(x, y) in &facts.together {
            for (i, j) in [(x, y), (y, x)] {
                let (Some((s, line, span, a)), Some((by, .., b))) = (of(i), of(j)) else { continue };
                if s == by { continue; }
                let (e, g) = (&facts.events[i], &facts.events[j]);
                let f = e.c.map(|c| self.state(facts.calls[c].f, env));
                let mut at = match (&f, &e.w) {
                    (Some(f), _) => self.known.puts(f, None),
                    (None, Some(w)) if applies(w) => self.source(&w.name, &w.path, env).filter(|p| self.known.is_held(p)).into_iter().collect(),
                    _ => vec![],
                };
                at.retain(|p| !said(s, &p[0]));
                let first = Side::new(at, f.map(|f| f.asked()).unwrap_or_default());
                if first.idle() { continue; }
                // one read before an earlier `await`, round a loop, was not read in this change
                let now = e.c.map(|c| facts.calls[c].epoch).or(e.w.as_ref().map(|w| w.epoch));
                let (mut reads, mut asks) = (vec![], vec![]);
                if let Some(c) = g.c.map(|c| &facts.calls[c]) {
                    let h = self.state(c.f, env);
                    if c.awaited || self.takes(c.f, env, &h) { (reads, asks) = self.value_of(c.from.iter().flatten().filter(|d| d.2 == c.epoch && Some(d.2) == now).map(|d| (&d.0, &d.1)), env, 0); }
                    asks.extend(h.asked());
                    reads.extend(h.hands);
                } else if let Some(w) = &g.w {
                    (reads, asks) = self.value_of(g.from.iter().filter(|d| d.2 == w.epoch && Some(d.2) == now).map(|d| (&d.0, &d.1)), env, 0);
                }
                let c = Crossing { kind: Crosses::Beside, first, then: Side::new(reads, asks), names: (a, b), ix: None };
                if !c.idle() { work.push(Work { c, site: self.c.reg(env), line: line as i64, tag: None, at: Some(span) }); }
            }
        }
    }
    /// What a component does in one change with what it is given, where it is given: at each of its applications, and through a
    /// context at the provision above the reader. What stays open goes on to the component around, and into its signature.
    /// `holds`: only what it holds, into `holders`; the rest without it.
    pub(super) fn cross(&self, mut work: Vec<Work>, out: &mut Vec<Said>, mut holders: Option<&mut Vec<Holder>>) -> HashMap<RId, Vec<Crossing>> {
        let holds = holders.is_some();
        let c = self.c;
        let (mut done, mut said, mut open) = (HashSet::new(), HashSet::new(), HashMap::<RId, Vec<Crossing>>::new());
        let mut comps: IndexMap<RId, i64> = IndexMap::new();
        for a in c.walk.apps() { comps.insert(a.comp, a.line); }
        for (comp, line) in comps {
            for x in c.regions[comp].sig.iter().flat_map(|s| &s.changes).filter(|x| (x.kind == Crosses::Holds) == holds) {
                let mut x = x.clone();
                x.map_keys(&|k| if k == "props" { *k = self.props(comp); });
                work.push(Work { c: x, site: comp, line, tag: None, at: None });
            }
        }
        let held = |s: &State, ix: Option<usize>| self.known.puts(s, ix);
        let mut i = 0;
        while i < work.len() {
            let Work { c: x, site, line, tag, at } = &work[i];
            let (site, line, tag, at) = (*site, *line, tag.clone(), *at);
            i += 1;
            let mut x = x.settle(&mut |p| if p[0].starts_with(USE) { self.provided(site, p) } else { None }, &held);
            if (if holds { x.first.idle() && x.then.idle() } else { x.idle() }) || !done.insert((site, line, x.clone())) { continue; }
            if let Some(holders) = &mut holders {
                for p in std::mem::take(&mut x.first.at).into_iter().chain(std::mem::take(&mut x.then.at)) {
                    if !given(&p) { holders.push(Holder { p, who: tag.as_ref().map_or(x.names.0.clone(), |t| format!("<{t}>: {}", x.names.0)), line }); }
                }
            } else if let Some(w) = x.met() {
                let (n, (a, b)) = (place_name(w), &x.names);
                if !said.insert((line, x.kind, n.clone(), a.clone())) { continue; }
                let who = tag.map_or("this".to_string(), |t| format!("<{t}>"));
                let calls = b.ends_with("(…)");
                out.push((line, at, x.kind, if x.kind == Crosses::Stale {
                    let (does, fix) = if calls { ("calls", format!("Pass {b} the new value as an argument, or give one action that does both.")) } else { ("reads", format!("Read {b} before the call, or compute it from the value given to {a}.")) };
                    format!("{who} calls {a} and then {does} {b} in one change. Here the first writes {n} and the second reads it, so it sees the value from before the change. {fix}")
                } else if x.kind == Crosses::Beside {
                    format!("{who} calls {a} and {b} in one change. Here the first writes {n} as a function of its value, and what the second stores or sends was computed from a plain read of {n}. An action holds {n} until its work ends (AC-1): while it is held, a second click reads the same {n} again, and two items get one id. Do both in one action, from `latest {n}` (R-12).")
                } else {
                    format!("{who} gives {a} a value computed from {b}, and here that is {n}, which an action holds until its work ends: while it is held, the read sees the committed value, and this write drops the held one (AC-1). Give an action that takes the change, not the new value: `() => {{ {n} := v => … }}`")
                }));
                continue;
            }
            let Some(comp) = c.regions[site].component else { continue };
            let outside = x.given();
            if outside.is_empty() { continue; }
            let mine = self.props(comp);
            // a prop of another component around the provision it came through: whatever its applications give there
            let other = outside.iter().find(|p| p[0].starts_with(PROPS) && p[0] != mine).map(|p| p[0].clone());
            for a in c.walk.apps() {
                if !other.as_ref().map_or(a.comp == comp, |o| self.props(a.comp) == *o) { continue; }
                let from = other.as_ref().unwrap_or(&mine);
                let y = x.settle(&mut |p| (p[0] == *from).then(|| self.passed(a, &p[1..])), &held);
                work.push(if other.is_some() { Work { c: y, site, line, tag: tag.clone(), at } } else { Work { c: y, site: a.site, line: a.line, tag: Some(a.tag.clone()), at: None } });
            }
            if other.is_none() && c.regions[comp].sig.is_none() { open.entry(comp).or_default().push(x); }
        }
        open
    }
    /// AC-1h: a call that `r` makes in a change that ends later: what it writes at once waits, or with `late` what it writes after
    /// its `await`.
    pub(super) fn holds(&self, r: &LostRun, c: &crate::infer::RunCall, late: bool, holders: &mut Vec<Holder>, work: &mut Vec<Work>) {
        if self.c.syms.callee_action(c.f, r.1).is_some_and(|b| self.known.of.contains_key(&b) && (late || self.c.syms[b].awaits)) { return; }   // it is read as a run of its own
        let (s, line) = (self.state(c.f, r.1), c.line as i64);
        // SAFETY: a call of the program this checker borrows
        let who = format!("{} {}(…)", r.3.map_or("a handler calls".to_string(), |a| format!("{}(…) calls", self.c.syms[a].name)), show(unsafe { &*c.f }));
        let asks = s.asked();
        for p in if late { s.late } else { s.moves } { holders.push(Holder { p, who: who.clone(), line }); }
        if asks.is_empty() { return; }
        let (first, then) = if late { (vec![], asks) } else { (asks, vec![]) };
        work.push(Work { c: Crossing { kind: Crosses::Holds, first: Side::new(vec![], first), then: Side::new(vec![], then), names: (who, String::new()), ix: None }, site: self.c.reg(r.1), line, tag: None, at: None });
    }
    /// AC-1h (2026-12-23): a source of another module that something here holds, and that a function of that module computes from
    /// its old value: said where it is called, or where it enters this module. `local`: the places this module's own statements
    /// compute so, which are said there.
    pub(super) fn counted_elsewhere(&self, local: &[Place], used: &(HashSet<String>, HashSet<String>), line0: i64, out: &mut Vec<Said>) {
        let mut told: HashSet<String> = HashSet::new();
        let mut find = |s: &State, name: &str, line: i64, at: Option<Span>| {
            let Some(p) = s.counts.iter().find(|p| !told.contains(&p[0]) && self.known.is_held(p) && !self.known.forms(p).iter().any(|q| local.iter().any(|l| meets(l, q)))) else { return };
            told.insert(p[0].clone());
            let n = place_name(p);
            let by = self.known.holders.iter().find(|h| meets(&h.p, p)).map_or_else(|| format!("an action here holds a write to {n}"), |h| format!("{} on line {}, inside a change that ends later, and that writes {n}", h.who, h.line));
            out.push((line, at, Crosses::Holds, format!("{name}(…) computes {n} from its old value, and {by}: the write waits until that change ends (AC-1), so the next run reads the same old value, and one change is lost. Where {n} is declared, write `{n} := v => …` and compute the next value from v (W-6), or read it as `latest {n}` (R-12)")));
        };
        for (f, env, ..) in self.runs {
            for c in &f.calls {
                if self.c.syms.callee_action(c.f, *env).is_some_and(|b| self.known.of.contains_key(&b)) { continue; }
                let s = self.state(c.f, *env);
                // SAFETY: a call of the program this checker borrows
                if !s.counts.is_empty() { find(&s, &show(unsafe { &*c.f }), c.line as i64, Some(c.span)); }
            }
        }
        // of a record, the parts this module names, or all of it where it is handed on whole
        fn walk(s: &State, name: &str, line: i64, whole: bool, depth: usize, fields: &HashSet<String>, find: &mut dyn FnMut(&State, &str, i64, Option<Span>)) {
            if whole || depth > 0 { find(s, name, line, None); }
            if depth < 4 { for (k, f) in s.fields.iter().filter(|(k, _)| whole || fields.contains(k)) { walk(f, &format!("{name}.{k}"), line, whole, depth + 1, fields, find); } }
        }
        let (whole, fields) = used;
        let syms = &self.c.syms;
        for s in (0..syms.len()).filter(|s| syms.is_import(*s) && syms[*s].ctx.is_none()) { if let Some(state) = &syms[s].state { walk(state, &syms[s].name, syms[s].line, whole.contains(&syms[s].name), 0, fields, &mut find); } }
        for s in (0..syms.len()).filter(|s| syms[*s].kind == SymKind::Eq && !syms.is_import(*s) && self.c.calls.fn_of(syms[*s].region).is_none()) { walk(&self.name(s, 0), &syms[s].name, syms[s].line, whole.contains(&syms[s].name), 0, fields, &mut find); }
        for a in self.c.walk.apps() { for (key, s) in self.c.regions[a.comp].sig.iter().flat_map(|s| &s.gives) { walk(s, &key_name(key), if a.line > 0 { a.line } else { line0 }, true, 0, fields, &mut find); } }
    }
    fn passed(&self, a: &AppRec<'a>, path: &[String]) -> State {
        let mut out = State::default();
        let Some((f, rest)) = path.split_first() else { return out };
        for (field, e, env) in a.passed.iter().rev() {
            if field != f && field != "*" { continue; }
            out = out.either(&self.of(e, *env, None, 0).steps(if field == "*" { path } else { rest }));
            if field == f { break; }
        }
        out
    }
    /// What a context's place is for a reader at `site`, or none where no provision stands above it in its component.
    fn provided(&self, site: RId, p: &Place) -> Option<State> {
        let (c, key) = (self.c, &p[0][USE.len()..]);
        let provider = c.regions.provider_of(site, key)?;
        let mut out = State::default();
        for p in c.walk.provisions().iter().filter(|p| p.key == key && !p.dflt && c.reg(p.env) == provider) { out = out.either(&self.of(p.e, p.env, None, 0)); }
        for (k, s) in c.regions[provider].sig.iter().flat_map(|s| &s.gives) {
            if k != key { continue; }
            let mut s = s.clone();
            s.map_keys(&|k| if k == "props" { *k = self.props(provider); });
            out = out.either(&s);
        }
        Some(out.steps(&p[1..]))
    }
}
/// Of a function that answers `result`: what it calls before its first `await`, what it calls at all, and what after it.
/// What a run asks again, by its number: known once all of them are read.
fn again(run: usize) -> Vec<Place> { vec![vec![RUN.into(), run.to_string()]] }
fn calling(result: State, now: &[State], all: &[State], later: &[State], moves: Vec<Place>, sees: Vec<Place>) -> State {
    State {
        moves: places(moves.into_iter().chain(now.iter().flat_map(|s| s.moves.iter().cloned()))),
        late: places(all.iter().flat_map(|s| s.late.iter().cloned()).chain(later.iter().flat_map(|s| s.moves.iter().cloned()))),
        counts: places(all.iter().flat_map(|s| s.counts.iter().cloned())),
        sees: places(sees.into_iter().chain(all.iter().flat_map(|s| s.sees.iter().cloned()))),
        asks: places(now.iter().flat_map(State::asked)),
        turns: places(now.iter().flat_map(|s| s.turns.iter().cloned())),
        hands: places(now.iter().flat_map(|s| s.hands.iter().cloned())),
        held: places(now.iter().flat_map(|s| s.held.iter().cloned())),
        result: (!result.nothing()).then(|| Box::new(result)),
        ..State::default()
    }
}
impl Known {
    pub(super) fn keep(&mut self, open: HashMap<RId, Vec<Crossing>>) { for (g, cs) in open { self.crossings.entry(g).or_default().extend(cs); } }
}
/// `props.save`: a prop, and no field of one.
fn one_prop(p: &Place) -> bool { p.len() == 2 && p[1] != "*" }
impl<'a> Checker<'a> {
    pub(super) fn reach(&self) -> Reach<'_, 'a> { Reach { c: self, runs: &self.runs.known().runs, known: self.runs.known() } }
    /// What an importer reads of an export (`state(…)`).
    pub(super) fn exported_state(&self, s: SId) -> Option<State> {
        let r = self.reach();
        if let Some(c) = &self.syms[s].ctx { return r.safe_in(&c.key); }
        let mut out = r.name(s, 0);
        if self.syms[s].kind != SymKind::Eq { out.safe = None; }   // what a call of its name rejects with, its own row says
        r.known.published(out, self.asked_again())
    }
    /// R-f-6 (2026-12-23): what a call of `f` rejects with where an action awaits it, by what its value says: the props it
    /// depends on, or `None` where it may.
    pub(super) fn safe_callee(&self, f: &Expr, env: EId) -> Option<Vec<Place>> { self.reach().state(f, env).safe.filter(|ps| ps.iter().all(one_prop)) }
    /// R-f-6 (2026-12-23): `await props.save(x)` in an action: at each application, what a call of the function given there
    /// rejects with. `asked`: the props an action awaits a call of.
    pub(super) fn given_calls(&mut self, mut asked: Vec<(RId, String)>) -> Vec<(usize, String, Fails)> {
        for a in self.walk.apps() {
            asked.extend(self.regions[a.comp].sig.iter().flat_map(|s| s.props.keys()).filter(|k| k.ends_with(CALLED)).map(|k| (a.comp, k.clone())));
        }
        let (mut out, mut met, mut i) = (vec![], HashSet::new(), 0);
        let apps: Vec<(RId, Vec<(String, &'a Expr, EId)>)> = if asked.is_empty() { vec![] } else { self.walk.apps().iter().map(|a| (a.comp, a.passed.clone())).collect() };
        while i < asked.len() {
            let (comp, field) = asked[i].clone();
            i += 1;
            if !met.insert((comp, field.clone())) { continue; }
            let name = field[..field.len() - CALLED.len()].to_string();
            for (ai, (_, passed)) in apps.iter().enumerate().filter(|(_, a)| a.0 == comp) {
                let (mut f, mut given) = (Fails::default(), false);
                for (field, e, env) in passed.iter().rev().filter(|(n, ..)| *n == name || n == "*") {
                    let v = self.value_of(e, *env);
                    let rejects = if *field == name { v.rejects.clone() } else { v.members().find(|(k, _)| *k == name).map(|(_, v)| v.rejects.clone()).unwrap_or_default() };
                    let path = if *field == name { vec![] } else { vec![name.clone()] };
                    given = true;
                    match self.reach().safe_call(e, *env, &path) {
                        _ if !rejects.is_empty() => f.cls.extend(rejects.iter().cloned()),
                        Some(ps) if ps.iter().all(one_prop) => for p in ps { let r = self.prop_ref(&p); asked.push((r.comp, r.field.clone())); f.props.push(r); },
                        _ => { f.cls.insert("Error".into()); }
                    }
                    if *field == name { break; }
                }
                if given { out.push((ai, field.clone(), f)); }
            }
        }
        out
    }
    /// A call of the prop at `p`, whose failure is that of what is given there.
    pub(super) fn prop_ref(&self, p: &Place) -> PropRef {
        let comp = self.syms.component_where(|r| format!("{PROPS}{}", self.regions[r].id) == p[0]).unwrap();
        PropRef { comp, field: format!("{}{CALLED}", p[1]), pre: vec![], excluded: vec![], clicked: false }
    }
    /// R-f-6 (2026-12-23): readers of an imported context count on what its own module gives there never to reject.
    pub(super) fn keep_safe(&mut self) {
        fn go(s: &State, path: &mut Vec<String>, out: &mut Vec<Vec<String>>) {
            for (k, f) in &s.fields { path.push(k.clone()); go(f, path, out); path.pop(); }
            if s.safe.is_some() { out.push(path.clone()); }
        }
        let mut said = vec![];
        for p in self.walk.provisions() {
            let Some((c, state)) = p.of.and_then(|c| Some((c, self.syms[c].state.as_ref()?))) else { continue };
            let mut paths = vec![];
            go(state, &mut vec![], &mut paths);
            for path in paths {
                let missing = matches!(&p.e.k, ExprKind::Rec(fs) if fs.iter().all(|f| matches!(f, Field::Kv { key, computed: None, .. } if Some(key) != path.first())));
                if missing || self.reach().safe_call(p.e, p.env, &path).is_some_and(|s| s.is_empty()) { continue; }
                let name = &self.syms[c].name;
                said.push((p.line, format!("what this provides as {name}.{} can fail when it is called, and readers of {name} do not catch it: where {name} is declared, what is provided there cannot fail (R-f-6). Give an action that catches what it awaits", path.join("."))));
            }
        }
        for (line, msg) in said { self.line = line; self.err("UNCAUGHT_ACTION_FAILURE", "R-f-6", msg); }
    }
    /// What a component's signature says of the changes it makes with what it is given, and of what it provides.
    pub(super) fn exported_crossings(&self, g: RId) -> (Vec<Crossing>, Vec<(String, State)>) {
        let (r, id) = (self.reach(), self.regions[g].id);
        let mine = r.props(g);
        let gives = self.walk.provisions().iter().filter(|p| !p.dflt && self.reg(p.env) == g).filter_map(|p| {
            let mut s = r.of(p.e, p.env, None, 0);
            s.map_keys(&|k| if *k == mine { *k = "props".into(); });
            Some((p.key.clone(), r.known.published(s, self.asked_again())?))
        }).collect();
        (r.known.crossings.get(&g).map(|cs| published_crossings(cs, id)).unwrap_or_default(), gives)
    }
}
