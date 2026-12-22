//! A call: what may be called where, and the contexts it needs from its caller (E-9, MO-12).

use super::*;

/// What the calls that call a prop or a context give it (2026-12-21): their arguments, where one holds a function.
type Passed = Option<Rc<Vec<Value>>>;
/// A prop or a context called while something is computed: where, its path, the line of the call and what it is given.
type Need = (RId, Vec<String>, i64, Passed);

/// What each call in the text is: what it makes, where its answer goes, and the contexts and the component inputs it needs.
#[derive(Default)]
pub(super) struct Calls<'a> {
    uses: Vec<UseRec>,
    fn_regions: HashMap<RId, SId>,
    fn_sites: Vec<(RId, ContextTarget<'a>, i64, Option<(&'a [Expr], EId)>)>,
    bindings: HashSet<*const Expr>,
    returned: HashSet<*const Expr>,
    /// E-9: nonempty bodies whose equations belong to just one evaluation.
    calculations: HashSet<*const Expr>,
    setups: HashMap<*const Expr, Setup>,
    inputs: HashMap<RId, Vec<Vec<String>>>,
    needed: Vec<Need>,
    /// IO-2: the sources (and the path in each) called while something is computed, each function there one given from elsewhere
    sources: BTreeSet<Vec<String>>,
    /// The inputs already followed to where they are given, and how many of `needed` were.
    followed: (HashSet<(RId, Vec<String>, *const Vec<Value>)>, usize),
    native: HashMap<*const Expr, SId>,
    awaited: HashSet<*const Expr>,
    /// R-io-5: the calls a closure answers: whoever calls it gets their promise
    handed_on: HashSet<*const Expr>,
    server: HashMap<*const Expr, SId>,
    /// R-io-5b: the `xs.map(…)` whose promises `Promise.all` waits for
    waited_for: HashSet<*const Expr>,
    /// (2026-12-21) the calls written in a list given to a function that waits for its promises, in a form not read as such
    /// (a choice in the list, a callback with a block body), and that function's name: what a message says of them
    unread_asks: HashMap<*const Expr, String>,
    stmt_awaits: HashSet<*const Expr>,
    host_group_args: HashSet<*const [Expr]>,
    /// EF-7b/7c (2026-12-14): the arguments `callback_positions` finds at a position whose answer the host discards —
    /// the lowerings give an expression closure a block body and hand any other function its void twin
    voids: Voids,
}
impl<'a> Calls<'a> {
    /// A read of a context (or `HOLD`), resolved through the tree.
    pub(super) fn needs(&mut self, u: UseRec) {
        self.uses.push(u);
    }
    pub(super) fn needed(&self) -> &[UseRec] {
        &self.uses
    }
    pub(super) fn fn_of(&self, region: RId) -> Option<SId> { self.fn_regions.get(&region).copied() }
    pub(super) fn of_fn(&mut self, region: RId, s: SId) {
        self.fn_regions.insert(region, s);
    }
    pub(super) fn site(&mut self, region: RId, f: SId, line: i64, args: &'a [Expr], env: EId) {
        self.fn_sites.push((region, ContextTarget::Named(f), line, Some((args, env))));
    }
    pub(super) fn classify(&mut self, calculations: HashSet<*const Expr>) { self.calculations = calculations; }
    pub(super) fn calculation_count(&self) -> usize { self.calculations.len() }
    pub(super) fn require_owner(&mut self, tail: &Expr) { self.calculations.remove(&(tail as *const Expr)); }
    pub(super) fn is_calculation(&self, tail: &Expr) -> bool { self.calculations.contains(&(tail as *const Expr)) }
    pub(super) fn waits_for(&mut self, map: &Expr) { self.waited_for.insert(map); }
    /// Each call of a list given to `by` that is not read as one of the promises it waits for.
    pub(super) fn asks_unread(&mut self, list: &Expr, by: &Expr) {
        let mut work: Vec<&Expr> = match &list.k {
            ExprKind::Call { f, .. } if matches!(&f.k, ExprKind::Member { p, .. } if p == "map") => { self.unread_asks.insert(list, show(by)); return; }
            ExprKind::Arr(items) => items.iter().collect(),
            _ => return,
        };
        while let Some(x) = work.pop() {
            match &x.k {
                ExprKind::Call { f, .. } => { self.unread_asks.insert(&**f, show(by)); }
                ExprKind::If { t, f, .. } => work.extend([&**t, &**f]),
                _ => {}
            }
        }
    }
    pub(super) fn unread_ask(&self, e: &Expr) -> Option<&String> { self.unread_asks.get(&std::ptr::from_ref(e)) }
    pub(super) fn is_waited_for(&self, map: &Expr) -> bool { self.waited_for.contains(&std::ptr::from_ref(map)) }
    pub(super) fn is_setup(&self, e: &Expr) -> bool { self.setups.contains_key(&(e as *const Expr)) }
    pub(super) fn binds(&mut self, e: &Expr) {
        self.bindings.insert(e);
    }
    pub(super) fn returns(&mut self, e: &Expr) {
        self.returned.insert(e);
    }
    pub(super) fn is_returned(&self, e: &Expr) -> bool {
        self.returned.contains(&(e as *const Expr))
    }
    pub(super) fn hands_on(&mut self, e: &Expr) {
        match &e.k {
            ExprKind::Call { .. } => { self.handed_on.insert(e); }
            ExprKind::If { t, f, .. } => { self.hands_on(t); self.hands_on(f); }
            _ => {}
        }
    }
    pub(super) fn awaits(&mut self, e: &Expr) {
        self.awaited.insert(e);
    }
    pub(super) fn is_awaited(&self, e: &Expr) -> bool {
        self.awaited.contains(&(e as *const Expr))
    }
    pub(super) fn awaits_statement(&mut self, e: &Expr) {
        self.stmt_awaits.insert(e);
    }
    pub(super) fn is_statement(&self, e: &Expr) -> bool {
        self.stmt_awaits.contains(&(e as *const Expr))
    }
    pub(super) fn serves(&mut self, e: *const Expr, s: SId) {
        self.server.insert(e, s);
    }
    pub(super) fn server(&self, e: &Expr) -> Option<SId> {
        self.server.get(&(e as *const Expr)).copied()
    }
    /// `e` calls the helper `s` as the whole result of an arrow.
    pub(super) fn native(&mut self, e: &Expr, s: SId) {
        self.native.insert(e, s);
    }
    pub(super) fn native_of(&self, e: &Expr) -> Option<SId> {
        self.native.get(&(e as *const Expr)).copied()
    }
    /// EF-7b: this position discards the answer: a closure's, or another function value's.
    pub(super) fn discards(&mut self, e: &Expr) {
        if matches!(e.k, ExprKind::Fn { .. }) { self.voids.closures.insert(e); } else { self.voids.args.insert(e); }
    }
    /// Whether these arguments are met for the first time.
    pub(super) fn first_given(&mut self, args: &[Expr]) -> bool {
        self.host_group_args.insert(args)
    }
    /// The paths at which a source is called while something is computed (`*`: one of many sources, whichever).
    pub(super) fn sources_called(&self, key: &str) -> Vec<Vec<String>> {
        self.sources.iter().filter_map(|p| if p[0] == key { Some(p.clone()) } else if p[0] == crate::value::ANY_WRITE { Some(vec![key.to_string(), At::ALL.into()]) } else { None }).collect()
    }
    pub(super) fn sources_met(&self) -> usize { self.sources.len() }
    /// The paths of a component's props that it calls.
    pub(super) fn inputs(&self, comp: RId) -> Vec<Vec<String>> {
        self.inputs.get(&comp).cloned().unwrap_or_default()
    }
    /// What the lowerings need: the setups, and the positions that discard.
    pub(super) fn acquire(&mut self, e: &Expr, apply: bool) {
        self.voids.cleanup.insert(e, apply);
    }
    pub(super) fn finish(self) -> (HashSet<*const Expr>, HashMap<*const Expr, Setup>, Voids) {
        (self.calculations, self.setups, self.voids)
    }
}

impl<'a> Checker<'a> {
    // Resolve reactive calls through props and contexts after all applications are known.
    pub(super) fn check_callee(&mut self, e: &'a Expr, env: EId, ctx: Ctx) {
        let ExprKind::Call { f, args, .. } = &e.k else { unreachable!() };
        let callee = self.value_of(f, env);
        // W-1a: a callee can be an alias, a method, a callback, or an
        // imported function value. Name each affected argument only once.
        let mut reported = HashSet::new();
        for change in self.changes(f, args, env, &callee, None, |a| self.value(a, env)) {
            let i = change.arg;
            if reported.contains(&i) { continue; }
            let a = &args[i];
            let inline = change.callback && change.receiver.is_some() && matches!(a.k, ExprKind::Fn { .. });
            let place = change.receiver.filter(|_| !inline).and_then(|receiver| {
                let row = if change.item { self.syms.row_place(receiver, env, &mut HashSet::new()) } else { None };
                row.or_else(|| self.syms.reactive_place(receiver, env, &mut HashSet::new()))
            });
            let what = place.or_else(|| change.value.origins.iter()
                .filter(|(_, module)| if inline { *module && !ctx.imperative } else { !*module || !ctx.imperative })
                .find_map(|(id, module)| self.syms.origin_text(*id, *module)));
            if change.callback {
                if let Some(what) = what {
                    self.err_site(a.span, "MUTATION_IN_PLACE", "W-1a", format!("{}(…) hands {what} to a callback that changes its parameter in place: pass a callback that answers a changed copy, or a copy of the list", show(f)));
                    reported.insert(i);
                }
                continue;
            }
            if self.syms.draft_chain(a, env) {
                let direct = matches!(&f.k, ExprKind::Id(n) if self.lookup(env, n).is_some_and(|t| self.syms[t].draft_args.contains(&i)));
                if !direct {
                    self.err_site(e.span, "DRAFT_ESCAPES", "MO-10i", format!("{}(…) receives a copy of this draft through an indirect call. Call the declared helper directly to change the draft", show(f)));
                }
                continue;
            }
            let draft = matches!(&f.k, ExprKind::Id(n) if self.lookup(env, n).is_some_and(|t| self.syms[t].draft_args.contains(&i)));
            if let Some(what) = what {
                reported.insert(i);
                let msg = if draft { format!("{}(…) changes {what} in place (argument {} is a draft). Pass a fresh copy, or change a store inside its setter", show(f), i + 1) }
                    else { format!("{}(…) changes {what} in place (its body changes argument {}: a parameter is its caller's value). Pass a fresh copy, or answer a changed copy from it", show(f), i + 1) };
                self.err_site(a.span, "MUTATION_IN_PLACE", "W-1a", msg);
            }
        }
        let mode = if self.calls.awaited.contains(&(e as *const Expr)) { Mode::Await } else { Mode::Sync };
        let (answer, effects) = self.invocation(e, env, mode.clone());
        if answer.setup.is_some() {
            if let ExprKind::Id(n) = &f.k {
                if let Some(id) = self.lookup(env, n).filter(|&id| self.syms[id].kind == SymKind::Fn && !self.syms[id].instantiating) {
                    self.snapshot(e, env, Snapshot::Call(id));
                }
            }
        }
        if let Some(setup) = callee.setup {
            if setup == Setup::Mixed {
                self.err_site(e.span, "INSTANTIATION_NOT_BOUND", "E-9", format!("{}(…) selects incompatible factory results. Bind each factory in its own branch", show(f)));
            } else if ctx.imperative || !self.calls.bindings.contains(&(e as *const Expr)) || callee.instantiates {
                self.err_site(e.span, "INSTANTIATION_NOT_BOUND", "E-9", format!("{}(…) is a setup factory: bind its call directly in an equation (RG-6)", show(f)));
            } else {
                self.calls.setups.insert(e as *const Expr, setup);
                if setup == Setup::Native {
                    self.calls.fn_sites.push((self.reg(env), ContextTarget::Factory(f, env), self.line, None));
                }
                self.snapshot(e, env, Snapshot::Factory(f));
            }
        }
        if effects.instantiates && !callee.instantiates && callee.setup.is_none() {
            self.err_site(e.span, "INSTANTIATION_NOT_BOUND", "E-9", "a callback declares state: bind the original function directly (RG-6)".to_string());
        }
        // R-g (2026-12-14): a callee that answers a promise itself and calls a callback (`startTransition(fn): Promise<boolean>`)
        // is blamed only when a callback is what answers one: its own promise is the call's, not a callback's
        // (2026-12-15) the same through Function.prototype: `save.call(null, x)`, `save.bind(null)(x)` answer save's own promise
        fn strip_own(v: &mut Value) {
            if let Some(r) = v.result.as_mut() { r.promise.clear(); }
            for (t, _, _) in &mut v.adapters { strip_own(t); }
        }
        fn has_own(v: &Value) -> bool { v.result.as_ref().is_some_and(|r| !r.promise.is_empty()) || v.adapters.iter().any(|(t, _, _)| has_own(t)) }
        fn has_runs(v: &Value) -> bool { v.result.as_ref().is_some_and(|r| r.runs.iter().any(|r| !r.2.inert())) || v.adapters.iter().any(|(t, _, _)| has_runs(t)) }
        let own_promise = || {
            if args.iter().any(|a| matches!(a.k, ExprKind::Spread(_))) { return false; }
            let mut stripped = (*callee).clone();
            strip_own(&mut stripped);
            stripped.invoke(args.iter().map(|a| self.value(a, env)).collect(), mode.clone()).1.promise.is_empty()
        };
        // (2026-12-22) what a closure answers is its caller's: where the call answers the promise its callback does, that is who waits
        let handed = || self.calls.handed_on.contains(&(e as *const Expr)) && self.invocation(e, env, Mode::Await).1.promise.is_empty();
        if !effects.promise.is_empty() && !self.calls.waited_for.contains(&(e as *const Expr)) && !handed() && !(has_own(&callee) && (!has_runs(&callee) || own_promise())) {
            self.err_site(e.span, "ASYNC_CALLBACK", "R-io-5", format!("this callback returns a promise, and {0}(…) does not wait for it. If {0} answers what its callback answers, `await {0}(…)`. A list method (`map`, `filter`, …) does not: for a fixed few ask each on its own, `a = await f(x)`, `b = await f(y)` (in an action, `let a = f(x)`, `let b = f(y)`, then `await a`, `await b`); for a list, `await Promise.all(xs.map(x => f(x)))`. Or pass a synchronous callback", show(f)));
        }
        if !matches!(&f.k, ExprKind::Id(n) if self.lookup(env, n).is_some_and(|s| self.syms[s].kind == SymKind::Fn)) && callee.instantiates {
            self.err_site(e.span, "INSTANTIATION_NOT_BOUND", "E-9", format!("{}(…) declares state: bind the original function directly (RG-6)", show(f)));
        }
        let undecided = effects.undecided.clone();
        let effect = if ctx.imperative || ctx.carried { None } else { self.record_effect(effects, self.reg(env)) };
        // (2026-12-21) a prop or a context called with a function: whoever gives the prop may call it (`render={f => f()}`)
        if !ctx.imperative && !ctx.carried && !callee.inputs.is_empty() && !args.iter().any(|a| matches!(a.k, ExprKind::Spread(_))) {
            let given: Vec<Value> = args.iter().map(|a| super::held::opaque_args(self.value(a, env).without_reads(), 0)).collect();
            if given.iter().any(|v| v.callables() == crate::value::Callables::Own) { self.give_inputs(&callee.inputs, &Some(given.into())); }
        }
        let indirect = effect.is_some() && !(effect == Some(Effect::Io) && matches!(&f.k, ExprKind::Id(n) if self.lookup(env, n).is_some_and(|s| (self.syms[s].io || self.syms[s].call_io) && self.syms[s].kind != SymKind::Eq)));
        let named = match &f.k { ExprKind::Id(n) => self.lookup(env, n).and_then(|t| self.syms[t].generated.clone()), _ => None };
        let question = if named.is_some() { DRAFT_HANDLER_Q } else { DRAFT_IO_Q };
        let draft = named.or_else(|| undecided.as_deref().map(Into::into));
        if indirect && callee.effect.is_none() {
            let kind = if effect == Some(Effect::Action) { "an action" } else { "an io function" };
            let code = if ctx.in_fn { "IO_IN_FN" } else if effect == Some(Effect::Action) { "ACTION_CALLED_IN_OWNED_SCOPE" } else { "IO_IN_REACTIVE" };
            // a fn or a closure whose own body calls a command (IO-2): the command is not the caller's to change
            let own = callee.result.as_ref().is_some_and(|r| r.runs.iter().any(|r| r.0.effect.is_some()));
            let msg = if own { format!("{}(…) calls {kind} and is called in reactive scope (R-io-3): what it does would be done again each time this is computed. Call it in a handler or an action", show(f)) }
                else { format!("{}(…) invokes {kind} through a callback. Pass a pure callback or move this call into a handler or action.", show(f)) };
            match draft {
                // MO-8l: a draft's callback parameter is called while it computes only because nothing said `handler`;
                // (2026-12-22) and what a callback calls is io only because the draft of its own module does not say `pure`
                Some(g) => { self.report.draft_advice(e.span, self.line, code, if ctx.in_fn { "R-io-2" } else { "IO-2" }, msg, &g, question); }
                None => self.err_site(e.span, code, if ctx.in_fn { "R-io-2" } else { "IO-2" }, msg),
            }
        } else if indirect && draft.is_some() {
            // MO-8l: a draft's fn (or what it is given, through a parameter nothing marked `handler`): undecided
            let (code, rule, msg) = if ctx.in_fn { ("IO_IN_FN", "R-io-2", setup_computes(&show(f))) } else { (if effect == Some(Effect::Action) && callee.effect != Some(Effect::Io) { "ACTION_CALLED_IN_OWNED_SCOPE" } else { "IO_IN_REACTIVE" }, "IO-2", format!("{}(…) is io and is called in reactive scope (R-io-3)", show(f))) };
            self.report.draft_advice(e.span, self.line, code, rule, msg, &draft.unwrap(), DRAFT_IO_Q);
        } else if indirect {
            if ctx.in_fn {
                self.err_site(e.span, "IO_IN_FN", "R-io-2", setup_computes(&show(f)));
            } else {
                // a declared command given an action is the command's call (`setCart(restock)` while rendering)
                let action = effect == Some(Effect::Action) && callee.effect != Some(Effect::Io);
                self.err_site(e.span, if action { "ACTION_CALLED_IN_OWNED_SCOPE" } else { "IO_IN_REACTIVE" }, "IO-2", format!("{}(…) is io and is called in reactive scope (R-io-3){}", show(f), if let ExprKind::Id(n) = &f.k { self.lookup(env, n).map_or("", |s| self.syms[s].origin.as_str()) } else { "" }));
            }
        } else if !ctx.imperative && !ctx.carried && self.syms.void_method(f, env) {
            if ctx.in_fn {
                self.err_site(e.span, "IO_IN_FN", "R-io-2", setup_computes(&show(f)));
            } else {
                self.err_site(e.span, "IO_IN_REACTIVE", "IO-2", format!("{}(…) is io and is called in reactive scope (R-io-3): its declaration says it answers nothing (`() => void`), so it is called for what it does — from a handler or an action", show(f)));
            }
        }
    }

    pub(super) fn call_effect(&mut self, f: &'a Expr, env: EId, pick: &[String], given: &Passed) -> Option<Effect> {
        let target = self.value_of(f, env).project(pick);
        if given.is_some() { self.give_inputs(&target.inputs, given); }
        if target.setup.is_some() {
            self.err("INSTANTIATION_NOT_BOUND", "E-9", "a component calls this input reactively. Bind the setup factory before passing the result".into());
        }
        // (what calling it does whatever it is given is found without)
        if given.is_some() && target.clone().invoke(vec![], Mode::Sync).1.effect.is_some() { return None; }
        let (_, v) = target.invoke(given.as_deref().cloned().unwrap_or_default(), Mode::Sync);
        self.record_effect(v, self.reg(env))
    }
    fn give_inputs(&mut self, inputs: &[(RId, Vec<String>)], given: &Passed) {
        for (site, path) in inputs {
            if path.len() > 1 || path.first().is_some_and(|k| !k.is_empty()) { self.calls.needed.push((*site, path.clone(), self.line, given.clone())); }
        }
    }

    fn record_effect(&mut self, v: Value, at: RId) -> Option<Effect> {
        for path in v.sources.iter().filter(|p| p[0] != crate::value::UNKNOWN).cloned() { self.calls.needed.push((at, path, self.line, None)); }
        for (site, path) in v.inputs {
            if path.len() > 1 || path.first().is_some_and(|k| !k.is_empty()) {
                self.calls.needed.push((site, path, self.line, None));
            }
        }
        v.effect
    }

    fn context_caller(&self, mut r: RId, key: &str) -> Option<SId> {
        loop {
            let region = &self.regions[r];
            if region.is_component_root || region.provides.contains(key) { return None; }
            if let Some(&f) = self.calls.fn_regions.get(&r) { return Some(f); }
            r = region.parent?;
        }
    }

    pub(super) fn context_input(&self, site: RId, key: &str, depth: usize) -> Value {
        if self.context_caller(site, key).is_some() {
            Value { args: vec![(depth, Argument::Context { context: key.into() }, vec![])].into(), ..Value::default() }
        } else {
            Value { inputs: vec![(site, vec![key.into()])].into(), ..Value::default() }
        }
    }

    /// MO-12e: the contexts a call site reads: each need of its target, less a conditional one (`uses(ctx unless p)`,
    /// `uses(ctx unless opts.router)`) whose parameter, or field of a parameter, the call gives a value; one the caller
    /// passes its own parameter (or a field of it) to comes back with that path (the caller's need, under the same
    /// condition). Each key is bare.
    fn site_needs(&self, target: ContextTarget, args: Option<(&[Expr], EId)>) -> Vec<(String, Option<(SId, String)>)> {
        let params = match target { ContextTarget::Named(f) => self.syms[f].params.clone().unwrap_or_default(), ContextTarget::Factory(..) => vec![] };
        self.target_needs(target).into_iter().filter_map(|k| {
            let (key, unless) = crate::declare::need_parts(&k);
            let Some(p) = unless else { return Some((k.clone(), None)) };
            let (root, path) = match p.split_once('.') { Some((r, f)) => (r, f.split('.').map(str::to_string).collect::<Vec<_>>()), None => (p, vec![]) };
            let given = params.iter().position(|q| q.name == root && !q.rest).and_then(|i| {
                let (args, env) = args?;
                // after a spread, positions are unknown
                if args.iter().take(i + 1).any(|a| matches!(a.k, ExprKind::Spread(_))) { return Some(Given::Maybe); }
                let a = args.get(i)?;
                let mut aliases = HashMap::new();
                Some(if path.is_empty() { self.syms.given(a, env, &mut aliases) } else { self.syms.given_field(a, env, &path, &mut aliases).unwrap_or(Given::Maybe) })
            });
            match given {
                Some(Given::Value) => None,
                Some(Given::Param(owner, q)) => Some((key.to_string(), Some((owner, q)))),
                _ => Some((key.to_string(), None)),
            }
        }).collect()
    }

    fn target_needs(&self, target: ContextTarget) -> Vec<String> {
        match target {
            ContextTarget::Named(f) => self.syms[f].needs.clone(),
            ContextTarget::Factory(e, env) => self.value_of(e, env).needs.to_vec(),
        }
    }

    fn require_context(&mut self, f: SId, key: String) -> bool {
        let needs = &mut self.syms.edit(f).needs;
        if needs.contains(&key) { return false; }
        needs.push(key);
        self.sharing.changed();
        true
    }

    // A setup helper is owned where it is bound. Propagate requirements
    // through local call edges before checking the component application tree.
    pub(super) fn resolve_fn_contexts(&mut self) {
        for u in std::mem::take(&mut self.calls.uses) {
            if let Some(f) = self.context_caller(u.region, &u.name) {
                self.require_context(f, u.name);
            } else {
                self.calls.uses.push(u);
            }
        }
        let mut sites = std::mem::take(&mut self.calls.fn_sites);
        // A named reader, like an inline arrow, reads at the setup site
        // that invokes it. Follow only called parameters (including fields
        // and spreads), after reach_calls has settled their positions.
        // Keep the edge live while the reader itself gains requirements.
        for i in 0..sites.len() {
            let (region, ContextTarget::Named(f), line, Some((args, env))) = sites[i] else { continue };
            if self.syms[f].sig_invokes.is_empty() { continue; }
            let all: Vec<_> = args.iter().collect();
            for at in &self.syms[f].sig_invokes {
                for (x, path) in called::args_at(&all, at) {
                    for leaf in self.leaves(x, self.walk.own_env(x, env), &path) {
                        let ExprKind::Id(n) = &leaf.e.k else { continue };
                        if !At::split_all(&leaf.rest).0.is_empty() { continue; }
                        if let Some(id) = self.lookup(leaf.env, n).filter(|&s| self.syms[s].kind == SymKind::Fn) {
                            sites.push((region, ContextTarget::Named(id), line, None));
                        }
                    }
                }
            }
        }
        loop {
            let mut changed = false;
            for (r, f, _, args) in &sites {
                for (key, forward) in self.site_needs(*f, *args) {
                    if let Some(caller) = self.context_caller(*r, &key) {
                        // MO-12e: a need under the caller's own optional parameter stays conditional in its signature
                        let need = match forward { Some((owner, p)) if owner == caller => format!("{key}{}{p}", crate::declare::UNLESS), _ => key };
                        changed |= self.require_context(caller, need);
                    }
                }
            }
            if !changed { break; }
        }
        for (region, f, line, args) in sites {
            for name in self.site_needs(f, args).into_iter().map(|(k, _)| k) {
                if self.context_caller(region, &name).is_none() {
                    let label = match f {
                        ContextTarget::Named(id) => self.syms[id].name.clone(),
                        ContextTarget::Factory(e, _) => show(e),
                    };
                    self.calls.uses.push(UseRec { region, name, line, display: format!("{label}()") });
                }
            }
        }
    }
    pub(super) fn resolve_calls(&mut self) {
        for a in self.walk.apps() {
            if let Some(sig) = &self.regions[a.comp].sig {
                self.calls.needed.extend(sig.calls.iter().map(|path| (a.comp, path.clone(), a.line, None)));
            }
        }
        self.follow_inputs();
    }
    /// IO-2 (2026-12-21): the prop at `path` of a component is called while something is computed.
    pub(super) fn needs_input(&mut self, comp: RId, path: Vec<String>, line: i64) { self.calls.needed.push((comp, path, line, None)); }
    pub(super) fn follow_inputs(&mut self) {
        let (mut visited, mut i) = std::mem::take(&mut self.calls.followed);
        while i < self.calls.needed.len() {
            let (site, mut path, line, given) = self.calls.needed[i].clone();
            i += 1;
            // Recursive forwarding can select ever deeper subtrees. Widen to any action below this input.
            if path.len() > 32 || self.calls.inputs.get(&site).is_some_and(|ps| ps.len() >= 128) {
                path.truncate(if path.first().is_some_and(String::is_empty) { 2 } else { 1 });
                path.push("**".into());
            }
            if !visited.insert((site, path.clone(), given.as_ref().map_or(std::ptr::null(), Rc::as_ptr))) { continue; }
            let Some((key, pick)) = path.split_first() else { continue };
            if key.contains('#') || key == crate::value::ANY_WRITE {
                self.calls.sources.insert(path.clone());
                if key.contains("#@") { continue; } // a component's own source: nothing outside it is given there
            }
            if !key.is_empty() {
                if let Some(c) = self.regions.provider_of(site, key) {
                    let values: Vec<_> = self.walk.provisions().iter().filter(|p| p.key == *key && self.reg(p.env) == c).map(|p| (p.e, p.env)).collect();
                    let what = std::iter::once(key.split('#').last().unwrap()).chain(pick.iter().map(String::as_str)).collect::<Vec<_>>().join(".");
                    if self.regions[c].sig.as_ref().is_some_and(|s| s.provided_actions.iter().any(|p| matches_action_path(p, &path))) {
                        self.line = line;
                        self.err("ACTION_CALLED_IN_OWNED_SCOPE", "IO-2", format!("{what} is called in reactive scope but was given an action — call it inside a handler instead"));
                    }
                    if self.regions[c].sig.as_ref().is_some_and(|s| s.provided_io.iter().any(|p| matches_action_path(p, &path))) {
                        self.line = line;
                        self.err("IO_IN_REACTIVE", "IO-2", format!("{what} is called in reactive scope but was given an io function — call it inside a handler instead"));
                    }
                    for (v, env) in values {
                        self.check_input(v, env, pick, &given, line, what.clone());
                    }
                    continue;
                }
            }
            let comp = self.regions[site].component;
            if !key.is_empty() && !self.walk.apps().iter().any(|a| Some(a.comp) == comp) {
                let what = std::iter::once(key.split('#').last().unwrap()).chain(pick.iter().map(String::as_str)).collect::<Vec<_>>().join(".");
                let defaults: Vec<_> = self.walk.provisions().iter().filter(|p| p.dflt && p.key == *key).map(|p| (p.e, p.env)).collect();
                for (v, env) in defaults { self.check_input(v, env, pick, &given, line, what.clone()); }
                let effect = self.syms.bound(self.syms.root()).find_map(|s| {
                    let sym = &self.syms[s];
                    if sym.ctx.as_ref()?.key != *key { return None; }
                    sym.value.as_ref()?.project(pick).effect
                });
                if let Some(effect) = effect {
                    self.line = line;
                    let (code, kind) = if effect == Effect::Action { ("ACTION_CALLED_IN_OWNED_SCOPE", "an action") } else { ("IO_IN_REACTIVE", "an io function") };
                    self.err(code, "IO-2", format!("{what} is called in reactive scope but its default is {kind} — call it inside a handler instead"));
                }
            }
            let Some(comp) = comp else { continue };
            let paths = self.calls.inputs.entry(comp).or_default();
            if given.is_none() {
                if paths.contains(&path) { continue; }
                paths.push(path.clone());
            }
            for j in 0..self.walk.apps().len() {
                let a = &self.walk.apps()[j];
                if a.comp != comp { continue; }
                if !key.is_empty() {
                    self.calls.needed.push((a.site, path.clone(), a.line, given.clone()));
                } else {
                    let at = a.line;
                    let what = format!("<{}> props.{}", a.tag, pick.join("."));
                    let draft = self.regions[comp].draft.clone(); // MO-8l: a draft component's function prop is undecided
                    for (field, v, env) in a.passed.clone() {
                        if field == "*" || pick.first().is_some_and(|k| k == "*" || *k == field) {
                            let pick = if field == "*" { pick } else { &pick[1..] };
                            match &draft {
                                Some(g) if self.opts.drafts_advice.is_some() => {
                                    self.line = at;
                                    if let Some(effect) = self.call_effect(v, env, pick, &given) {
                                        let (code, kind) = if effect == Effect::Action { ("ACTION_CALLED_IN_OWNED_SCOPE", "an action") } else { ("IO_IN_REACTIVE", "an io function") };
                                        self.report.draft_advice(Span::NONE, self.line, code, "IO-2", format!("{what} is called in reactive scope but was given {kind} — call it inside a handler instead"), g, DRAFT_PROP_Q);
                                    }
                                }
                                // MO-8l: refused by default as the cautious reading refuses it, the draft named
                                Some(g) => {
                                    let was = self.report.rests_on(Some((g.clone(), DRAFT_PROP_Q)));
                                    self.check_input(v, env, pick, &given, at, what.clone());
                                    self.report.rests_on(was);
                                }
                                None => self.check_input(v, env, pick, &given, at, what.clone()),
                            }
                        }
                    }
                }
            }
        }
        self.calls.followed = (visited, i);
    }

    fn check_input(&mut self, v: &'a Expr, env: EId, pick: &[String], given: &Passed, line: i64, what: String) {
        self.line = line;
        if let Some(effect) = self.call_effect(v, env, pick, given) {
            let (code, kind) = if effect == Effect::Action { ("ACTION_CALLED_IN_OWNED_SCOPE", "an action") } else { ("IO_IN_REACTIVE", "an io function") };
            self.err(code, "IO-2", format!("{what} is called in reactive scope but was given {kind} — call it inside a handler instead"));
        }
    }
}
impl<'a> Names<'a> {
    /// MO-12e: a callable alias keeps the possible absence of its result.
    fn nullable_callee(&self, f: &Expr, env: EId, seen: &mut HashMap<SId, bool>) -> bool {
        match &f.k {
            ExprKind::Peek(x) => self.nullable_callee(x, env, seen),
            ExprKind::If { t, f, .. } => self.nullable_callee(t, env, seen) || self.nullable_callee(f, env, seen),
            ExprKind::Bin { op, l, r } if matches!(op.as_str(), "??" | "||" | "&&") =>
                self.nullable_callee(l, env, seen) || self.nullable_callee(r, env, seen),
            ExprKind::Id(n) => {
                let Some(s) = self.lookup(env, n) else { return false };
                let sy = &self[s];
                if sy.ret_nothing || sy.ret_ty.as_deref().is_some_and(|t| self.ty_nullable(t, false)) { return true; }
                let (SymKind::Eq, Some((x, at))) = (&sy.kind, sy.expr) else { return false };
                if let Some(&v) = seen.get(&s) { return v; }
                seen.insert(s, true);
                let nullable = self.nullable_callee(x, at, seen);
                seen.insert(s, nullable);
                nullable
            }
            _ => false,
        }
    }
    /// MO-12e: what an argument gives a parameter (`Given`). `aliases` memoizes equations by (binding, field path).
    pub(super) fn given(&self, a: &Expr, env: EId, aliases: &mut HashMap<(SId, String), Option<Given>>) -> Given {
        // a field the checker can follow: of the calling fn's parameter, of a record literal, of typed props
        if matches!(a.k, ExprKind::Member { .. } | ExprKind::Index { .. }) {
            let Some((o, p)) = method_callee(a) else { return Given::Maybe };
            if p.is_empty() || p.contains('.') { return Given::Maybe; }
            if let Some(g) = self.given_field(o, env, &[p], aliases) { return g; }
        }
        match &a.k {
            ExprKind::Lit(Lit::Undefined | Lit::Null) => Given::Maybe,
            ExprKind::Peek(x) => self.given(x, env, aliases),
            ExprKind::Member { opt: true, .. } | ExprKind::Index { opt: true, .. } | ExprKind::Call { opt: true, .. } | ExprKind::Spread(_) => Given::Maybe,
            ExprKind::Member { o, .. } | ExprKind::Index { o, .. } if self.given(o, env, aliases) == Given::Maybe => Given::Maybe,
            // a props field may be left out by the component's caller
            ExprKind::Member { o, .. } if matches!(&o.k, ExprKind::Id(n) if self.lookup(env, n).is_some_and(|s| self[s].kind == SymKind::Props)) => Given::Maybe,
            // a declared fn whose result may be nothing (`maybeClient(): Client | undefined`)
            ExprKind::Call { f, .. } if self.nullable_callee(f, env, &mut HashMap::new()) => Given::Maybe,
            ExprKind::If { t, f, .. } => match (self.given(t, env, aliases), self.given(f, env, aliases)) { (Given::Value, Given::Value) => Given::Value, _ => Given::Maybe },
            ExprKind::Bin { op, r, .. } if op == "??" || op == "||" => self.given(r, env, aliases),
            ExprKind::Bin { op, .. } if op == "&&" => Given::Maybe,
            ExprKind::Un { op, .. } if op == "void" => Given::Maybe,
            ExprKind::Id(n) => match self.lookup(env, n) {
                Some(s) if self[s].kind == SymKind::Eq && self[s].expr.is_some() => {
                    let (rhs, at) = self[s].expr.unwrap();
                    if let Some(Some(value)) = aliases.get(&(s, String::new())) { return value.clone(); }
                    // A cycle cannot prove a provider unnecessary.
                    aliases.insert((s, String::new()), Some(Given::Maybe));
                    let value = self.given(rhs, at, aliases);
                    aliases.insert((s, String::new()), Some(value.clone()));
                    value
                }
                Some(s) if self[s].param => match (self[s].param_of, self[s].param_ix) {
                    (Some(f), Some(i)) => match self[f].params.as_ref().and_then(|ps| ps.get(i)) {
                        Some(p) if p.optional => Given::Param(f, p.name.clone()),
                        // a required parameter whose type admits nothing
                        Some(p) if p.ty.as_deref().is_some_and(|t| self.ty_nullable(t, false)) => Given::Maybe,
                        Some(_) => Given::Value,
                        None => Given::Maybe,
                    },
                    // a closure's parameter: whatever its caller passes
                    _ => Given::Maybe,
                },
                // a declared value whose type may be nothing
                Some(s) if self[s].ret_ty.as_deref().is_some_and(|t| self.ty_nullable(t, false)) => Given::Maybe,
                _ => Given::Value,
            },
            _ => Given::Value,
        }
    }
    /// MO-12e: what `a`'s field at `path` gives, where the checker can follow it: a record literal's field (the last one
    /// written; a spread after it may override it, a computed key may be it), the calling fn's parameter's field
    /// (forwarded, `Param`), a props field the component's type requires and types as never nothing, an equation's
    /// right-hand side. `None`: the checker does not follow it (the caller decides).
    fn given_field(&self, a: &Expr, env: EId, path: &[String], aliases: &mut HashMap<(SId, String), Option<Given>>) -> Option<Given> {
        let Some((k, rest)) = path.split_first() else { return Some(self.given(a, env, aliases)) };
        match &a.k {
            ExprKind::Lit(Lit::Undefined | Lit::Null) => Some(Given::Maybe),
            ExprKind::Peek(x) => self.given_field(x, env, path, aliases),
            ExprKind::Member { .. } | ExprKind::Index { .. } => {
                let Some((o, p)) = method_callee(a) else { return Some(Given::Maybe) };
                if p.is_empty() || p.contains('.') { return Some(Given::Maybe); }
                self.given_field(o, env, &[&[p], path].concat(), aliases)
            }
            ExprKind::Rec(fields) => {
                // a field left out is nothing
                let mut g = Given::Maybe;
                for fl in fields {
                    match fl {
                        Field::Kv { computed: Some(_), .. } => g = Given::Maybe,
                        Field::Kv { key, v, .. } if key.trim_matches(|c| c == '"' || c == '\'') == k => {
                            g = if rest.is_empty() { self.given(v, env, aliases) } else { self.given_field(v, env, rest, aliases).unwrap_or(Given::Maybe) };
                        }
                        Field::Kv { .. } => {}
                        Field::Spread(x) => {
                            if self.given_field(x, env, path, aliases) != Some(Given::Value) { g = Given::Maybe; } else { g = Given::Value; }
                        }
                    }
                }
                Some(g)
            }
            ExprKind::Bin { op, .. } if op == "&&" => Some(Given::Maybe),
            ExprKind::Bin { op, l, r } if op == "??" || op == "||" => {
                let both = self.given_field(l, env, path, aliases) == Some(Given::Value)
                    && self.given_field(r, env, path, aliases) == Some(Given::Value);
                Some(if both { Given::Value } else { Given::Maybe })
            }
            ExprKind::If { t, f, .. } => match (self.given_field(t, env, path, aliases), self.given_field(f, env, path, aliases)) {
                (Some(Given::Value), Some(Given::Value)) => Some(Given::Value),
                (None, None) => None,
                _ => Some(Given::Maybe),
            },
            ExprKind::Id(n) => {
                let s = self.lookup(env, n)?;
                let sy = &self[s];
                if sy.kind == SymKind::Eq && sy.expr.is_some() {
                    let (rhs, at) = sy.expr.unwrap();
                    let memo = (s, path.join("."));
                    if let Some(value) = aliases.get(&memo) { return value.clone(); }
                    aliases.insert(memo.clone(), Some(Given::Maybe));
                    let value = self.given_field(rhs, at, path, aliases);
                    aliases.insert(memo, value.clone());
                    return value;
                }
                if sy.kind == SymKind::Props { return Some(self.props_given(s, path)); }
                if sy.param {
                    return Some(match (sy.param_of, sy.param_ix) {
                        (Some(f), Some(i)) => match self[f].params.as_ref().and_then(|ps| ps.get(i)) {
                            Some(p) if !p.rest => Given::Param(f, format!("{}.{}", p.name, path.join("."))),
                            _ => Given::Maybe,
                        },
                        _ => Given::Maybe,
                    });
                }
                None
            }
            _ => None,
        }
    }
    /// MO-12e: a props field at `path` is given when the component's props type requires every step of it and types it
    /// as never nothing (not `undefined`, `null`, `void`, `any` or `unknown`): the caller of an optional or loosely typed
    /// prop may leave it out.
    fn props_given(&self, props: SId, path: &[String]) -> Given {
        let comp = self.component(self[props].region).and_then(|cs| match self[cs].comp? { Decl::Component { props_type, .. } => props_type.clone(), _ => None });
        let mut t = comp;
        for k in path {
            let Some(tt) = self.named_ty(t) else { return Given::Maybe };
            match ty_field_opt(&tt, k) {
                Some((false, ft)) if !self.ty_nullable(&ft, true) => t = Some(ft),
                _ => return Given::Maybe,
            }
        }
        Given::Value
    }
    /// MO-12e: a type that admits nothing: a member `undefined`, `null` or `void` (and, `loose`, `any` or `unknown`),
    /// through this module's named types
    fn ty_nullable(&self, t: &str, loose: bool) -> bool {
        fn go(c: &Names<'_>, t: &str, loose: bool, depth: usize) -> bool {
            if depth > 8 { return true; }
            let t = c.named_ty(Some(t.to_string())).unwrap_or_else(|| t.to_string());
            split_top(ty_clean(&t), "|").iter().any(|m| {
                let m = ty_clean(m);
                matches!(m, "undefined" | "null" | "void") || (loose && matches!(m, "any" | "unknown"))
                    || (m != t.as_str() && is_js_ident(m) && c.declared_type(m).is_some() && go(c, m, loose, depth + 1))
            })
        }
        go(self, t, loose, 0)
    }
}
impl Regions {
    /// The region whose provision of `key` a reader at `site` sees, within its component: a provision, or a component
    /// applied around it that provides `key` to its children (by its signature, MO-3).
    pub(super) fn provider_of(&self, site: RId, key: &str) -> Option<RId> {
        let mut r = Some(site);
        while let Some(id) = r {
            let region = &self[id];
            if region.provides.contains(key) { return Some(id); }
            if let Some((c, _)) = region.kids {
                let child = &self[c];
                let gives = child.sig.as_ref().and_then(|s| s.props.get("children"));
                if child.provides.contains(key) || gives.is_some_and(|p| matches!(&p.p, Catch::Set(keys) if keys.contains(key))) {
                    return Some(c);
                }
            }
            if region.is_component_root { return None; }
            r = region.parent;
        }
        None
    }
}

/// MO-11t: a prop of an application as its last write gives it.
pub(crate) enum PropGiven<'e> {
    Absent,
    Is(&'e Expr),
    /// a spread that may hold it, with what it is not known
    Unknown,
}
impl<'e> PropGiven<'e> {
    pub(crate) fn expr(&self) -> Option<&'e Expr> {
        match self { PropGiven::Is(e) => Some(e), _ => None }
    }
}
/// MO-11t (2026-12-15): `name` as an ordered list of writes gives it — the last write that may give it decides: an attribute
/// or a record field of that name (a nullish literal gives nothing: the component reads it as absent), a spread of a record
/// literal read the same way from its last field (`{...{ onChange: f, ...{ onChange: undefined } }}` gives nothing), a
/// computed key or any other spread may hold it (unknown). ref check.ts `givenProp` / `givenSpread`.
pub(crate) fn given_prop<'e>(attrs: &'e [Attr], name: &str) -> PropGiven<'e> {
    for a in attrs.iter().rev() {
        let g = if a.name == "..." { given_spread(&a.e, name) } else if a.name == name { Some(given_value(&a.e)) } else { None };
        if let Some(g) = g { return g; }
    }
    PropGiven::Absent
}
fn given_value(e: &Expr) -> PropGiven<'_> {
    if matches!(e.k, ExprKind::Lit(Lit::Undefined | Lit::Null)) { PropGiven::Absent } else { PropGiven::Is(e) }
}
/// what a spread gives `name`; None: it surely gives nothing of that name
fn given_spread<'e>(e: &'e Expr, name: &str) -> Option<PropGiven<'e>> {
    match &e.k {
        ExprKind::Lit(Lit::Undefined | Lit::Null) => None, // `{...undefined}` spreads nothing
        ExprKind::Rec(fields) => {
            for f in fields.iter().rev() {
                match f {
                    Field::Spread(y) => if let Some(g) = given_spread(y, name) { return Some(g); },
                    Field::Kv { computed: Some(_), .. } => return Some(PropGiven::Unknown),
                    Field::Kv { key, v, .. } if key == name => return Some(given_value(v)),
                    Field::Kv { .. } => {}
                }
            }
            None
        }
        _ => Some(PropGiven::Unknown),
    }
}

/// R-io-2 (2026-12-21): an equation of an instantiating fn that calls a command.
pub(super) fn setup_computes(f: &str) -> String {
    format!("{f}(…) is io, and this fn declares state: its equations compute, again whenever what they read changes. Call it in an action the fn answers, `action save(…) {{ await {f}(…) }}`")
}
