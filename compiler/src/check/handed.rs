//! IO-2 (2026-12-21): a function handed to an action that stores it in a source, called where that source's function is
//! called while something is computed. Inside one module what a source holds says so (`held.rs`). What another module hands
//! over does not reach it there: an action says where it stores each part of its arguments (`stores`), reading a source that
//! may hold a function given from elsewhere says which one it is (`Value::sources`), and the two meet where both are known —
//! at the call that hands the function over, or, in the signature of a module that itself calls its source while computing,
//! as what the action calls then (`CALLED`).

use super::*;
use crate::value::{Value, CALLED};

/// Where a part of an argument is stored: the source's identity, then the path in it. A last `()`: what stands there may
/// call any of the part; a last `**`: it is somewhere below.
pub(super) type Store = Vec<String>;
/// A function handed over: the argument and the part of it stored, where, and the text and line of the call.
pub(super) struct Handed<'a> { e: &'a Expr, env: EId, part: Vec<String>, to: Store, by: &'a Expr, line: i64 }

/// How an expression written where a value is stored stands for a parameter: whole, inside a closure, or some other way.
#[derive(Clone, Copy, PartialEq)]
enum Stands { Whole, Called, Below }

/// `path` met by a read of `at`: each step the same or any key (`*`), and nothing left over but below an open end.
fn meets(path: &[String], open: bool, at: &[String]) -> bool {
    let (at, any) = At::split_all(at);
    let n = path.len().min(at.len());
    path.iter().zip(at).all(|(a, b)| a == b || a == "*" || b == "*")
        && (path.len() == at.len() || if path.len() > at.len() { any } else { open || matches!(at[n..].first().map(String::as_str), Some("call" | "apply" | "bind")) })
}
fn end(to: &Store) -> (&[String], Option<&str>) {
    match to.split_last() { Some((k, p)) if !p.is_empty() && (k == At::ANSWER || k == At::ALL) => (p, Some(k)), _ => (to, None) }
}
/// What is stored at `to` is stored as `stands` says there, at `rest` of the part.
fn placed(to: &Store, rest: &[String], stands: Stands) -> Store {
    if to[0] == CALLED || end(to).1.is_some() { return to.clone(); }
    let mut out: Store = to.iter().chain(rest).cloned().collect();
    match stands { Stands::Whole => {}, Stands::Called => out.push(At::ANSWER.into()), Stands::Below => out.push(At::ALL.into()) }
    out
}
/// What a source is named in a message: `cb`, `items.render`.
fn name_of(to: &[String]) -> String {
    let key = to[0].rsplit(['#', '.']).next().unwrap_or(&to[0]);
    std::iter::once(key).chain(to[1..].iter().map(String::as_str).filter(|k| !matches!(*k, "*" | "**" | "()"))).collect::<Vec<_>>().join(".")
}
/// The effect of calling each part of a value, by its path.
fn effects(v: &Value, at: &mut Vec<String>, out: &mut Vec<(Vec<String>, Effect)>) {
    let own = Value { fields: List::default(), ..v.clone() };
    if let Some(e) = own.invoke(vec![], Mode::Sync).1.effect { out.push((at.clone(), e)); }
    if at.len() >= At::DEEPEST { return; }
    for (k, f) in v.members() { at.push(k.to_string()); effects(f, at, out); at.pop(); }
}

impl<'a> Checker<'a> {
    /// The parts of an expression whose value is stored, each with its path: through a record, a list, a choice, and what an
    /// updater answers.
    fn stored_parts(&self, e: &'a Expr, env: EId, updater: bool) -> Vec<(&'a Expr, EId, Vec<String>, Stands)> {
        let mut out = vec![];
        let mut work = vec![(e, env, vec![], updater)];
        while let Some((x, env, path, updater)) = work.pop() {
            let on = |k: &str| { let mut p: Vec<String> = path.clone(); p.push(k.into()); p };
            match &x.k {
                ExprKind::Fn { body, stmts: None, .. } if updater => work.push((body, self.walk.own_env(body, env), path, false)),
                ExprKind::Fn { .. } => out.push((x, env, path, if updater { Stands::Below } else { Stands::Called })),
                ExprKind::Id(_) | ExprKind::Member { .. } | ExprKind::Peek(_) => out.push((if let ExprKind::Peek(x) = &x.k { x } else { x }, env, path, Stands::Whole)),
                ExprKind::If { t, f, .. } => work.extend([(&**t, env, path.clone(), updater), (&**f, env, path, updater)]),
                ExprKind::Bin { op, l, r } if matches!(op.as_str(), "??" | "||" | "&&") => work.extend([(&**l, env, path.clone(), updater), (&**r, env, path, updater)]),
                ExprKind::Arr(xs) => for i in xs { work.push(match &i.k { ExprKind::Spread(y) => (&**y, env, path.clone(), false), _ => (i, env, on("*"), false) }); },
                ExprKind::Rec(fs) => for f in fs { work.push(match f { Field::Kv { key, v, computed, .. } => (v, env, on(if computed.is_some() { "*" } else { key }), false), Field::Spread(v) => (v, env, path.clone(), false) }); },
                ExprKind::Lit(_) | ExprKind::Tpl(_) => {}
                _ => out.push((x, env, path, Stands::Below)),
            }
        }
        out
    }
    /// Whose parameters an expression names, through the names bound to one.
    fn parameter_owners(&self, x: &'a Expr, env: EId) -> BTreeSet<Keeper> {
        let (mut work, mut seen, mut out) = (vec![(x, env)], HashSet::new(), BTreeSet::new());
        while let Some((x, env)) = work.pop() {
            for n in names_of(x) {
                let Some(s) = self.lookup(env, strip_pre(&n)).filter(|&s| seen.insert(s)) else { continue };
                let sy = &self.syms[s];
                if sy.param_ix.is_some() { out.extend(sy.param_of.map(Keeper::S).or(sy.of_fn.map(|f| Keeper::L(f as usize)))); continue; }
                work.extend(self.syms[s].val.or(self.syms[s].expr).filter(|_| matches!(self.syms[s].kind, SymKind::Eq | SymKind::Value)));
            }
        }
        out
    }
    /// The parameters an expression stands for: whose each is, and the part of it, where in the expression's value it stands,
    /// and how.
    fn stands_for(&mut self, x: &'a Expr, env: EId, stands: Stands) -> Vec<(Keeper, At, Vec<String>, Stands)> {
        let owners = self.parameter_owners(x, env);
        if owners.is_empty() { return vec![]; }
        if stands != Stands::Below {
            return self.stored(x, env, false).into_iter().filter_map(|c| self.syms[c].keep_of.clone())
                .map(|(k, at)| (k, if stands == Stands::Whole { at } else { at.part(&[At::ALL.into()]) }, vec![], stands)).collect();
        }
        // what a call answers holds what its value says it does (`once(f)`, `compose(f, g)`)
        let mut out = vec![];
        for k in owners {
            let mut busy = Inference { held: true, ..Inference::default() };
            let v = match k {
                Keeper::S(s) => { busy.params = Some(s); self.infer_value(x, env, &mut busy, &[]) }
                // SAFETY: an expression of the program this checker borrows
                Keeper::L(f) => self.infer_value(x, env, &mut busy, &[unsafe { &*(f as *const Expr) }]),
            };
            let mut found = vec![];
            v.holds_parameters(0, &mut vec![], &mut found);
            for (at, path, called) in found { out.push((k, at, path, if called { Stands::Called } else { Stands::Whole })); }
        }
        out
    }
    /// Each write of a source of this module: the parameters it stores, and where.
    fn store_writes(&mut self) {
        for (s, e, env, at, init) in self.held.written() {
            let mut to: Store = vec![self.declaration_key(s)];
            to.extend(at);
            for (x, xenv, path, stands) in self.stored_parts(e, env, !init) {
                for (k, at, on, stands) in self.stands_for(x, xenv, stands) {
                    // (an updater's own parameter is what the source held)
                    let path: Vec<String> = path.iter().cloned().chain(on).collect();
                    if k != Keeper::L(std::ptr::from_ref(e) as usize) { self.keep_store(k, at, placed(&to, &path, stands)); }
                }
            }
        }
    }
    fn keep_store(&mut self, k: Keeper, at: At, to: Store) -> bool {
        // a parameter declared as data gives no function where its type can hide none; a record or a list may be a wider
        // value, or an `any`: what calls in this module give is read where the source is (`may_hold`), what another module
        // gives is asked there
        if let Keeper::S(s) = k { if self.data_positions(s).contains(&at.0) && self.scalar_param(s, at.0) { return false; } }
        let new = self.kept.stores(k, at, to);
        if new { self.sharing.changed(); }
        new
    }
    /// Where a callable stores its arguments: an import's as its signature says, one of this module as its writes say.
    pub(super) fn stores_of(&self, k: Keeper) -> Vec<(At, Store)> {
        let mut out = if let Keeper::S(s) = k { self.syms[s].sig_stores.clone() } else { vec![] };
        out.extend(self.kept.stores_in(k).cloned());
        out
    }
    /// As a signature says it: what this module calls while computing is called then, whoever hands it over; what is stored
    /// in a component's own source is that component's.
    pub(super) fn closed_stores(&self, stores: &[(At, Store)]) -> Vec<(At, Store)> {
        let mut out: BTreeSet<(At, Store)> = BTreeSet::new();
        for (at, to) in stores {
            if to[0] == CALLED { out.insert((at.clone(), to.clone())); continue; }
            let (path, tail) = end(to);
            for read in &self.calls.sources_called(&to[0]) {
                let (read, any) = At::split_all(&read[1..]);
                let called = |p: &[String]| vec![CALLED.to_string(), name_of(&std::iter::once(to[0].clone()).chain(p.iter().cloned()).collect::<Vec<_>>())];
                if tail.is_some() { if meets(&path[1..], tail == Some(At::ALL), read) || any { out.insert((at.clone(), called(read))); } }
                else if read.len() >= path.len() - 1 && meets(&path[1..], true, &read[..path.len() - 1]) {
                    let mut part = read[path.len() - 1..].to_vec();
                    if any { part.push(At::ALL.into()); }
                    out.insert((at.part(&part), called(read)));
                } else if any && meets(&path[1..], true, read) { out.insert((at.part(&[At::ALL.into()]), called(read))); }
            }
            if !to[0].contains("#@") { out.insert((at.clone(), to.clone())); }
        }
        out.into_iter().collect()
    }

    fn callee_stores(&self, f: &'a Expr, env: EId) -> Vec<(At, Store)> { self.callee_stores_in(f, env, &mut HashSet::new()) }
    fn callee_stores_in(&self, f: &'a Expr, env: EId, seen: &mut HashSet<*const Expr>) -> Vec<(At, Store)> {
        if !seen.insert(f) { return vec![]; }
        if let ExprKind::Fn { .. } = f.k { return self.stores_of(Keeper::L(std::ptr::from_ref(f) as usize)); }
        if let ExprKind::Id(n) = &f.k {
            if let Some(s) = self.lookup(env, n).filter(|&s| matches!(self.syms[s].kind, SymKind::Action | SymKind::Fn)) { return self.stores_of(Keeper::S(s)); }
        }
        // a prop of a component of this module: what each application gives it
        if let Some((n, path)) = field_path(f) {
            if let Some(s) = self.lookup(env, n).filter(|&s| self.syms[s].kind == SymKind::Props) {
                let [Some(field)] = &path[..] else { return vec![] };
                let comp = self.syms[s].region;
                let given: Vec<_> = self.walk.apps().iter().filter(|a| a.comp == comp).flat_map(|a| a.passed.iter()).filter(|(k, ..)| k == field).map(|&(_, x, scope)| (x, scope)).collect();
                return given.into_iter().flat_map(|(x, scope)| self.callee_stores_in(x, scope, seen)).collect();
            }
        }
        let v = self.value(f, env);
        // (2026-12-21) a context's: what each provision of it in this module gives
        let mut out = v.stores.to_vec();
        for (_, path) in &v.inputs {
            if path[0].is_empty() { continue; }
            let given: Vec<_> = self.walk.provisions().iter().filter(|p| p.key == path[0]).map(|p| (p.e, p.env)).collect();
            for (x, scope) in given {
                if path.len() == 1 { out.extend(self.callee_stores_in(x, scope, seen)); } else { out.extend(self.value(x, scope).select_path(&path[1..]).stores.iter().cloned()); }
            }
        }
        out
    }
    /// Every function handed to what stores it, through each caller that passes on its own parameter or prop; then each that
    /// calls a command and is called while something is computed.
    pub(super) fn handed(&mut self) {
        self.store_writes();
        if self.kept.stores_nothing() && !(0..self.syms.len()).any(|s| !self.syms[s].sig_stores.is_empty() || self.syms[s].value.as_ref().is_some_and(|v| v.has_stores())) { return; }
        self.sharing.boundary(true);
        let mut handed: Vec<Handed<'a>> = vec![];
        let mut seen: HashSet<(usize, Vec<String>, Store)> = HashSet::new();
        loop {
            let mut changed = false;
            for ci in 0..self.kept.sites() {
                let (f, args, env, line) = self.kept.site(ci);
                let mut given: Vec<(&'a Expr, Vec<String>, Store)> = vec![];
                // a list method gives its callback each item
                if let Some((o, _)) = method_callee(f).filter(|(_, k)| DRAFT_CALLBACKS.contains(&k.as_str())) {
                    if let Some(cb) = args.first() {
                        for (at, to) in self.callee_stores(cb, env) {
                            let (from, _, part) = at.picks();
                            if from == 0 { given.push((o, std::iter::once("*".to_string()).chain(part.iter().cloned()).collect(), to)); }
                        }
                    }
                }
                let spread = args.iter().position(|a| matches!(a.k, ExprKind::Spread(_))).unwrap_or(args.len());
                for (at, to) in self.callee_stores(f, env) {
                    let (from, on, part) = at.picks();
                    for (i, a) in args.iter().enumerate() {
                        match &a.k {
                            ExprKind::Spread(xs) => given.push((xs, std::iter::once("*".to_string()).chain(part.iter().cloned()).collect(), to.clone())),
                            _ if i > spread || i == from || on && i > from => given.push((a, part.to_vec(), to.clone())),
                            _ => {}
                        }
                    }
                }
                for (e, part, to) in given {
                    if !seen.insert((std::ptr::from_ref(e) as usize, part.clone(), to.clone())) { continue; }
                    let (want, all) = At::split_all(&part);
                    for (x, xenv, path, stands) in self.stored_parts(e, env, false) {
                        if !path.iter().zip(want).all(|(a, b)| a == b || a == "*" || b == "*") { continue; }
                        for (k, at, on, stands) in self.stands_for(x, xenv, stands) {
                            let path: Vec<String> = path.iter().cloned().chain(on).collect();
                            let n = path.len().min(want.len());
                            if !path.iter().zip(want).all(|(a, b)| a == b || a == "*" || b == "*") || n < want.len() && stands == Stands::Called { continue; }
                            let below: Vec<String> = want[n..].iter().cloned().chain(all.then(|| At::ALL.to_string())).collect();
                            let at = if stands == Stands::Whole { at.part(&below) } else { at };
                            changed |= self.keep_store(k, at, placed(&to, &path[n..], stands));
                        }
                    }
                    handed.push(Handed { e, env, part, to, by: f, line });
                }
            }
            if !changed { break; }
        }
        self.sharing.boundary(false);
        self.handed_props(&handed);
        let (mut reported, mut called) = (HashSet::new(), HashSet::new());
        for h in handed {
            let (part, all) = At::split_all(&h.part);
            let v = self.value(h.e, h.env).select_path(part).into_owned();
            let mut found = vec![];
            effects(&v, &mut vec![], &mut found);
            if found.is_empty() { continue; }
            let (path, tail) = end(&h.to);
            let met = found.iter().find_map(|(q, effect)| {
                if h.to[0] == CALLED { return (all || q.is_empty()).then(|| (*effect, h.to[1].clone())); }
                let whole: Vec<String> = path[1..].iter().chain(q.iter().filter(|_| tail.is_none())).cloned().collect();
                self.calls.sources_called(&h.to[0]).into_iter().find(|read| meets(&whole, tail == Some(At::ALL), &read[1..]) && !self.known_held(&h.to[0], &read[1..]))
                    .map(|read| (*effect, name_of(&read)))
            });
            let Some((effect, name)) = met else { continue };
            called.insert(std::ptr::from_ref(h.by));
            if !reported.insert(std::ptr::from_ref(h.e)) { continue; }
            let (code, kind) = if effect == Effect::Action { ("ACTION_CALLED_IN_OWNED_SCOPE", "is an action") } else { ("IO_IN_REACTIVE", "calls a command") };
            self.line = h.line;
            self.err_site(h.e.span, code, "IO-2", format!("{}(…) stores this function, which {kind}, and it is called while something is computed ({name}): what it does would be done again each time. Give it a function that only computes, or call {name} in a handler or an action", show(h.by)));
        }
        // a function that gives another what it is to store: `give(put)`, `give(set) { set(x => fetchRate(x)) }`
        self.sharing.boundary(true);
        for ci in 0..self.kept.sites() {
            let (f, args, env, line) = self.kept.site(ci);
            if called.contains(&std::ptr::from_ref(f)) { continue; }
            let v = self.value_of(f, env);
            if v.adapters.is_empty() && !v.result.as_ref().is_some_and(|r| !r.runs.is_empty()) && !self.lists_functions(f, args, env) { continue; }
            let e = self.kept.site_call(ci);
            let stores = self.invocation(e, env, Mode::Sync).1.stores;
            let Some((effect, name)) = stores.iter().find_map(|(kind, to)| {
                let effect = if kind.0 == 1 { Effect::Action } else { Effect::Io };
                if to[0] == CALLED { return Some((effect, to[1].clone())); }
                let (path, tail) = end(to);
                self.calls.sources_called(&to[0]).into_iter().find(|read| meets(&path[1..], tail == Some(At::ALL), &read[1..]) && !self.known_held(&to[0], &read[1..])).map(|read| (effect, name_of(&read)))
            }) else { continue };
            let (code, kind) = if effect == Effect::Action { ("ACTION_CALLED_IN_OWNED_SCOPE", "an action") } else { ("IO_IN_REACTIVE", "a function that calls a command") };
            self.line = line;
            self.err_site(e.span, code, "IO-2", format!("{}(…) has {kind} stored, and it is called while something is computed ({name}): what it does would be done again each time. Store a function that only computes, or call {name} in a handler or an action", show(f)));
        }
        self.sharing.boundary(false);
    }
    /// A component's prop handed to what calls it while computing: the component calls it then, as if in its view.
    fn handed_props(&mut self, handed: &[Handed<'a>]) {
        loop {
            let before = self.calls.sources_met();
            for h in handed {
                let (want, _) = At::split_all(&h.part);
                for (x, xenv, path, stands) in self.stored_parts(h.e, h.env, false) {
                    let n = path.len().min(want.len());
                    if !path.iter().zip(want).all(|(a, b)| a == b || a == "*" || b == "*") { continue; }
                    let props: Vec<(RId, Vec<String>)> = match field_path(x).filter(|_| stands == Stands::Whole).and_then(|(n, p)| Some((self.lookup(xenv, n).filter(|&s| self.syms[s].kind == SymKind::Props)?, p))) {
                        Some((s, p)) => vec![(self.syms[s].region, p.into_iter().map(|k| k.unwrap_or_else(|| "*".into())).chain(want[n..].iter().cloned()).collect())],
                        None => self.stored(x, xenv, false).into_iter().filter_map(|c| self.syms[c].prop_of.clone()).map(|(r, f)| (r, vec![f, At::ALL.into()])).collect(),
                    };
                    if props.is_empty() { continue; }
                    for (at, to) in self.closed_stores(&[(At::whole(0), placed(&h.to, &path[n..], stands))]) {
                        if to[0] != CALLED { continue; }
                        for (comp, p) in &props {
                            let p = if p.last().is_some_and(|k| k == At::ALL) { p.clone() } else { p.iter().chain(&at.1).cloned().collect() };
                            self.needs_input(*comp, std::iter::once(String::new()).chain(p).collect(), h.line);
                        }
                    }
                }
            }
            self.follow_inputs();
            if self.calls.sources_met() == before { return; }
        }
    }
    /// Whether what a source of this module holds there is already known to call a command: the call itself is refused.
    fn known_held(&self, key: &str, path: &[String]) -> bool {
        let Some(s) = (0..self.syms.len()).find(|&s| self.syms[s].kind == SymKind::Source && self.syms[s].from_module.is_none() && self.syms[s].imported.is_none() && self.declaration_key(s) == key) else { return false };
        let (path, _) = At::split_all(path);
        self.held_value(s, &mut Inference::default()).select_path(path).into_owned().invoke(vec![], Mode::Sync).1.effect.is_some()
    }
}
