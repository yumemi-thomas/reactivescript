//! What an import binds: an `.rx` module's signature, a declared JS module's rows (MO-1, MO-8, MO-10).

use super::*;

/// What a component's declaration says of its props, by the component's region: a JS component's, an imported one's from
/// its signature, and of this module's own what `forwarded_props` and its types say.
#[derive(Default)]
pub(super) struct Contracts {
    of: HashMap<RId, Contract>,
    none: Contract,
}
#[derive(Default)]
pub(super) struct Contract {
    /// MO-11k: declared JS components' render props (fields typed as a function giving a View)
    pub(super) renders: IndexMap<String, RenderProp>,
    /// MO-11o: the props that render what their value carries
    pub(super) carries: HashSet<String>,
    /// MO-10f (2026-11-22): the fields of its props that its type says hold or fail where they are read (`query.data`,
    /// holds, classes): the interface a JS result with held fields may be given whole through
    pub(super) held: Vec<(String, bool, Vec<String>)>,
    /// MO-10g: the callback props (fields typed as any other function)
    pub(super) callbacks: HashSet<String>,
    /// MO-10g: the props typed as a function without `handler`: pure, whatever their name
    pub(super) pure: HashSet<String>,
    /// MO-11t: the controlled props (`controls(open by onOpenChange default defaultOpen)`)
    pub(super) controls: Vec<crate::declare::Controlled>,
}
impl Contracts {
    pub(super) fn edit(&mut self, comp: RId) -> &mut Contract {
        self.of.entry(comp).or_default()
    }
}
/// A component nothing is declared of has an empty contract.
impl std::ops::Index<RId> for Contracts {
    type Output = Contract;
    fn index(&self, comp: RId) -> &Contract {
        self.of.get(&comp).unwrap_or(&self.none)
    }
}

impl<'a> Checker<'a> {
    /// MO-3/MO-4: bind an `.rx` import's names from its module's signature.
    /// R-io-5b: `Promise.all`, as `export pure fn all<T>(asks: Promise<T>[]): Promise<T[]>` declares it.
    pub(super) fn bind_promise_all(&mut self, env: EId) {
        let (aliases, answer) = (js_aliases(&[], Some("<T>")), "Promise<T[]>");
        let mut s = Sym::new(SymKind::Import, PROMISE_ALL, self.reg(env), 0);
        s.returns_promise = true;
        s.waits = vec![0];
        s.value = js_call_contract(&[Some("Promise<T>[]".into())], &[None], Some(answer), &aliases);
        s.records = records::host_records(Some(answer), s.value.as_deref(), &aliases, true);
        s.rejects = Some(IndexSet::from(["Error".into()]));
        s.declared_fn = true;
        s.answer_ty = Some(answer.into());
        self.bind(env, PROMISE_ALL, s);
    }
    pub(super) fn import_rx(&mut self, d: &'a Decl, env: EId) {
        let Decl::Import { names, from, pure, line, fails, side, resolved, .. } = d else { return };
        let region = self.reg(env);
        let line = *line as i64;
        let sigs = self.opts.sigs;
        let sig = sigs.get(resolved.as_ref().unwrap());
        if fails.is_some() {
            self.err("IMPORT_ROW_MISMATCH", "MO-4", format!("`fails` asserts rows at the JS boundary; {} is .rx and its rows are its signature's", from));
        }
        if let Some(side) = side {
            let instead = if *side == Side::Server { "; what only the server may have goes in a `server fn`'s body, or in a JavaScript module it imports with `import server`" } else { "" };
            let side = side.as_str();
            self.err("IMPORT_ROW_MISMATCH", "SF-5", format!("`{side}` says where a JavaScript module runs, and {from} is .rx: it runs on both sides and is in the files every visitor gets. Take `{side}` out{instead}"));
        }
        for ImportName { name, alias, name_span, .. } in names {
            let base = || Sym::new(SymKind::Import, alias, region, line);
            let Some(sig) = sig else {
                self.bind(env, alias, base());
                continue;
            };
            let Some(x) = sig.exports.get(name) else {
                self.err_at(*name_span, "NOT_EXPORTED", "MO-6", format!("{} does not export {}", from, if name == "default" { "a default".to_string() } else { name.clone() }));
                self.bind(env, alias, base());
                continue;
            };
            let direct = format!("{}#{}", resolved.as_ref().unwrap(), name);
            let (key, origin_line) = sig.origins.get(name).cloned().unwrap_or_else(|| (direct.clone(), 0));
            let set = |v: &Vec<String>| -> IndexSet<String> { v.iter().cloned().collect() };
            let sym = match x {
                ExportSig::Type { .. } => continue,
                ExportSig::Source { records, value, question, rows, fails } => {
                    let mut s = Sym::new(SymKind::Source, alias, region, line);
                    s.records = records.clone();
                    s.question = *question;
                    s.value = Some(value.clone());
                    s.imported = Some(from.clone());
                    s.from_module = Some(from.clone());
                    s.rows = Some(RowsT::Fixed(set(rows)));
                    s.fails_t = Some(FailsT::Fixed(set(fails)));
                    s
                }
                ExportSig::Eq { records, rows, fails, io, fixed, page, value } => {
                    let mut s = Sym::new(SymKind::Eq, alias, region, line);
                    s.io = *io;
                    s.records = records.clone();
                    s.export_fixed = *fixed;
                    s.page = page.clone();
                    s.value = Some(value.clone());
                    s.from_module = Some(from.clone());
                    s.rows = Some(RowsT::Fixed(set(rows)));
                    s.fails_t = Some(FailsT::Fixed(set(fails)));
                    s
                }
                ExportSig::Fn { page, asks, updates, records, params, lists, instantiating, needs, rows, fails, rejects, value, borrows, keeps, relays, invokes, mutates, accepts, answers, data, answers_data, .. } => {
                    let mut s = Sym::new(SymKind::Fn, alias, region, line);
                    s.asks = Some(if asks.is_empty() { vec!["*".into()] } else { asks.clone() }); // AC-4b
                    s.updates = updates.clone();
                    s.page = page.clone();
                    s.answers_data = *answers_data;
                    s.sig_data = Some(data.clone()); // C-3, O-4b (2026-12-18, follow-ups 3): as its signature says, even none
                    s.sig_keeps = keeps.clone(); // O-4a
                    s.sig_mutates = mutates.clone(); // W-1a
                    s.sig_accepts = accepts.clone(); // R-f-6a
                    s.sig_answers = answers.clone();
                    s.sig_relays = relays.clone();
                    s.sig_invokes = invokes.clone(); // C-3
                    s.needs = needs.clone();
                    s.value = Some(value.clone());
                    s.borrows = Some(borrows.clone());
                    s.call_read = Some(Box::new(Value { pending: rows.iter().any(|r| r == "pending"), fails: fails.clone().into(), ..Value::default() }));
                    s.params = Some(params.clone());
                    // G3/G4: a native signature's words, as its module wrote them; `handler` only where the signature's
                    // own summary runs no such callback in a computation (else the module refused it, or the row was edited)
                    let (keys, keyed) = rx_key_marks(params);
                    s.keys = keys;
                    s.keyed = keyed;
                    s.cbs = proven_handlers(crate::ty::marked(&params.iter().map(|p| p.ty.clone()).collect::<Vec<_>>(), "handler"), value).0;
                    s.records = records.clone();
                    s.instantiating = *instantiating;
                    s.lists = lists.clone();
                    let mut rows = set(rows);
                    s.export_fixed = rows.shift_remove("fixed");
                    s.rows = Some(RowsT::Fixed(rows));
                    s.fails_t = Some(FailsT::Fixed(set(fails)));
                    s.can_fail = !fails.is_empty(); // MO-11l
                    s.rejects = Some(set(rejects));
                    s
                }
                ExportSig::Action { params, value, keeps, relays, invokes, writes, stores, awaits, joins, strays, nowait, rejects, accepts, answers, data, lists, mutates } => {
                    let mut s = Sym::new(SymKind::Action, alias, region, line);
                    s.sig_mutates = mutates.clone();
                    s.lists = lists.clone();
                    s.sig_data = Some(data.clone()); // C-3, O-4b (2026-12-18, follow-ups 3): as its signature says, even none
                    s.sig_accepts = accepts.clone(); // R-f-6a
                    s.sig_answers = answers.clone();
                    if !rejects.is_empty() { s.rejects = Some(set(rejects)); } // G7
                    s.sig_keeps = keeps.clone(); // O-4a
                    s.sig_relays = relays.clone();
                    s.sig_invokes = invokes.clone(); // C-3
                    s.sig_writes = writes.clone();
                    s.sig_stores = stores.clone(); // IO-2
                    s.awaits = *awaits; // AC-1h
                    if !value.empty() { s.value = Some(value.clone()); }
                    s.joins = joins.clone();
                    s.strays = *strays;
                    s.nowait = nowait.clone();
                    s.arity = params.as_ref().map(|ps| (ps.iter().filter(|p| !p.ends_with('?')).count(), ps.len()));
                    s.io = true;
                    s
                }
                ExportSig::Server { io, params, rejects, asks, updates } => {
                    let mut s = Sym::new(SymKind::Server, alias, region, line);
                    s.asks = Some(if asks.is_empty() { vec!["*".into()] } else { asks.clone() }); // AC-4b
                    s.updates = updates.clone();
                    s.io = *io;
                    s.params = Some(params.iter().map(|n| SigParam { name: n.clone(), rest: false, optional: false, r#ref: false, ty: None }).collect());
                    s.rejects = Some(set(rejects));
                    s.server_rejects = Some(ServerRejects::Fixed(set(rejects)));
                    s
                }
                ExportSig::ErrClass { .. } => Sym::new(SymKind::ErrClass, alias, region, line),
                ExportSig::Comp { sig } => {
                    let r = self.region(None, "imported", true, Some(alias.clone()));
                    self.regions.edit(r).sig = Some(sig.clone());
                    let slots: IndexMap<_, _> = sig.props.iter().filter_map(|(name, p)| p.view.map(|slot| (name.clone(), slot))).collect();
                    self.contracts.edit(r).renders = slots;
                    self.regions.edit(r).key = Some(key.clone()); // E-5a
                    // MO-11o: the props it renders what they carry
                    self.contracts.edit(r).carries = sig.props.iter().filter(|(_, v)| v.renders).map(|(k, _)| k.clone()).collect();
                    // MO-10f: the fields of its props it reads as ones that hold or fail
                    self.contracts.edit(r).held = sig.props.iter().flat_map(|(k, v)| v.takes.iter().map(move |(p, h, c)| (format!("{k}.{p}"), *h, c.clone()))).collect();
                    let mut s = Sym::new(SymKind::Comp, alias, region, line);
                    s.comp_region = Some(r);
                    s.outlet = sig.outlet; // MO-11p
                    s
                }
                ExportSig::Context { key, source, dflt, rows, fails, value, .. } => {
                    let mut s = Sym::new(SymKind::Context, alias, region, line);
                    s.value = Some(value.clone());
                    s.ctx = Some(CtxInfo { key: key.clone(), source: *source, dflt: *dflt, contract: Some((set(rows), set(fails))) });
                    s
                }
            };
            let mut sym = sym;
            if key != direct {
                let location = key.rsplit_once('#').unwrap().0;
                let suffix = if origin_line > 0 { format!(":{origin_line}") } else { String::new() };
                sym.origin = format!(" (declared at {location}{suffix})");
            }
            if sym.kind == SymKind::ErrClass {
                sym.error_key = Some(if sig.origins.contains_key(name) { key.clone() } else { name.clone() });
            }
            if matches!(sym.kind, SymKind::Source | SymKind::Eq | SymKind::Fn) {
                sym.export_key = Some(key); // E-5a
            }
            sym.state = sig.states.get(name).cloned();
            if *pure && sym.io {
                self.err("IMPORT_ROW_MISMATCH", "MO-4", format!("{} is io in {}'s signature; `pure` cannot lower an .rx row", name, from));
            }
            self.bind(env, alias, sym);
        }
    }
    /// RG-7: the context a `provide`/`use` names — lexically, like any name.
    pub(super) fn ctx_of(&mut self, name: &str, env: EId) -> Option<SId> {
        let Some(s) = self.lookup(env, name) else {
            self.err("UNBOUND", "RG-7", format!("{} is not declared here: declare the context (`context {}: T`) or import it", name, name));
            return None;
        };
        let k = self.syms[s].kind;
        if k != SymKind::Context {
            let what = match k {
                SymKind::Source => "a source".to_string(),
                SymKind::Eq => "an equation".to_string(),
                k => format!("a {}", k.as_str()),
            };
            self.err("NOT_A_CONTEXT", "RG-7", format!("{} is {}, not a context: `provide` and `use` name a `context` declaration", name, what));
            return None;
        }
        Some(s)
    }
    /// MO-8: bind a JS import's names from its declaration file.
    pub(super) fn import_declared(&mut self, d: &'a Decl, env: EId) {
        let Decl::Import { names, from, pure, line, fails, side, declared, declared_key, .. } = d else { return };
        let region = self.reg(env);
        let line = *line as i64;
        let declared = declared.as_ref().unwrap();
        let module = declared_key.as_ref().unwrap_or(declared);
        let decls: &[JsDecl] = self.opts.declarations.get(declared).map(|v| v.as_slice()).unwrap_or(&[]);
        let file = declared.split('/').last().unwrap_or("").to_string();
        let marked = self.opts.generated.is_some_and(|g| g.contains(declared));
        let generated = crate::modules::is_draft(declared, marked).then(|| from.clone());
        // R-f-1, SV-5a: every row of a declared class names the same
        // constructor, even when the importer does not bind it or renames it.
        let error_key = |n: &String| {
            if decls.iter().any(|d| matches!(d, JsDecl::Error { name, .. } if name == n)) {
                format!("{module}#{n}")
            } else { n.clone() }
        };
        // MO-12a: a JS context's key is its declaration file's
        let js_keys = |c: &mut Self, ns: &[String]| -> Vec<String> {
            ns.iter()
                .map(|n0| {
                    let (n, unless) = crate::declare::need_parts(n0); // MO-12e
                    if !decls.iter().any(|y| matches!(y, JsDecl::Context { name, .. } if name == n)) {
                        c.err("NOT_EXPORTED", "MO-12", format!("{} names context {} in uses(…) or provides(…) but declares none: add `export context {}`", file, n, n));
                    }
                    format!("{}#{}{}", module, n, unless.map(|p| format!("{}{p}", crate::declare::UNLESS)).unwrap_or_default())
                })
                .collect()
        };
        if fails.is_some() {
            self.err("IMPORT_ROW_MISMATCH", "MO-8", format!("{}'s rows are declared in {}: `fails` on the import cannot restate them", from, file));
        }
        // MO-11a: a Solid component — its declaration is its summary (MO-11q: a member too, bound by its written name)
        let bind_comp = |c: &mut Self, x: &JsDecl, alias: &str| {
            let JsDecl::Comp { props: xprops, fails: xfails, content, uses: xuses, provides: xprovides, outlet: xoutlet, controls: xcontrols, .. } = x else { return };
                // MO-11a: a Solid component — its declaration is its summary; MO-11b: an undeclared prop is read too
                let gives = js_keys(c, xprovides); // MO-12c: provided to everything it renders
                let requires = js_keys(c, xuses); // MO-12b: what it uses itself
                let empty = || Catch::Set(IndexSet::new());
                let given = || Catch::Set(gives.iter().cloned().collect());
                let mut props = IndexMap::new();
                props.insert("*".to_string(), PropSig { sync_result: false, view: None, f: empty(), p: given(), rendered: true, action: None, component: false, renders: false, takes: vec![] });
                for p in xprops {
                    let f = match &p.catches {
                        Some(c) => Catch::of(c, error_key),
                        None => empty(),
                    };
                    props.insert(p.name.clone(), PropSig { sync_result: false, view: None, f, p: given(), rendered: true, action: None, component: p.component, renders: false, takes: vec![] });
                }
                let own = xfails.iter().map(|c| Own { cls: error_key(c), what: format!("{}'s root", alias), at: Some(file.clone()) }).collect();
                let r = c.region(None, "imported", true, Some(alias.to_string()));
                c.regions.edit(r).sig = Some(CompSig { runs: vec![], drafts: vec![], changes: vec![], gives: vec![], borrows: vec![], provided_actions: vec![], provided_io: vec![], provided_awaits: vec![], forwards: vec![], nowait: vec![], pends: vec![], drops: vec![], calls: xprops.iter().filter(|p| p.pure).map(|p| vec![String::new(), p.name.clone()]).collect(), made: false, outlet: false, own, requires, readers: IndexMap::new(), props, shape: content.clone(), stored: IndexMap::new(), lends: IndexMap::new() });
                let named = |of: &dyn Fn(&crate::declare::JsProp) -> bool| xprops.iter().filter(|p| of(p)).map(|p| p.name.clone()).collect();
                *c.contracts.edit(r) = Contract {
                    renders: xprops.iter().filter(|p| p.render).map(|p| (p.name.clone(), RenderProp { optional: p.optional, plain: false })).collect(),
                    callbacks: named(&|p| p.callback),
                    pure: named(&|p| p.pure),
                    carries: named(&|p| p.carried),
                    controls: xcontrols.clone(),
                    held: vec![],
                };
                c.regions.edit(r).js = true;
                c.regions.edit(r).draft = generated.clone();
                for p in xprops {
                    let Some(ty) = p.ty.as_deref() else { continue };
                    let loose = ty_loose(ty);   // R-f-6a: `any` says nothing of what the component does with the answer
                    if loose { c.drops.add_drop(r, format!("{}.{ALL}", p.name), line); }
                    else if crate::ty::void_callback(ty) { c.drops.add_drop(r, p.name.clone(), line); }
                }
                let mut s = Sym::new(SymKind::Comp, alias, region, line);
                s.comp_region = Some(r);
                s.outlet = *xoutlet;
                c.bind(env, alias, s);
        };
        for ImportName { name, alias, name_span, .. } in names {
            // MO-11q: `export component Dialog.Root(…)`: the import's members, each a component named as it is written
            let prefix = format!("{}.", name);
            let members: Vec<&JsDecl> = decls.iter().filter(|y| matches!(y, JsDecl::Comp { name: n, .. } if n.starts_with(&prefix))).collect();
            for m in &members {
                let full = format!("{}{}", alias, &m.name()[name.len()..]);
                bind_comp(self, m, &full);
            }
            if members.len() > 0 && !decls.iter().any(|y| y.name() == name) {
                // the object itself: a value
                let mut s = Sym::new(SymKind::Import, alias, region, line);
                s.io = false;
                s.rejects = Some(["Error".to_string()].into_iter().collect());
                self.bind(env, alias, s);
                continue;
            }
            let Some(x) = decls.iter().find(|y| y.name() == name) else {
                let hint = if generated.is_some() { if from.starts_with('.') { format!("; {file} is a generated draft of {from}'s types (MO-8l), made for what the app imported then: run `rx-declare {from} --out {file}` again to draft what it imports now, or declare it there (its `//@ generated` line goes only once each row is decided)") } else { format!("; {file} was drafted from {from}'s types (MO-8l): a build redrafts it for what the app imports, or declare {from} in rx-types/{from}.d.rx") } } else { String::new() };
                self.err_at(*name_span, "NOT_EXPORTED", "MO-8", format!("{} declares no export {} (declare it, or it is not {}'s){}", file, name, from, hint));
                let mut s = Sym::new(SymKind::Import, alias, region, line);
                s.io = true;
                self.bind(env, alias, s);
                continue;
            };
            match x {
                JsDecl::Type { .. } | JsDecl::From { .. } | JsDecl::Context { .. } => continue, // MO-12a: a JS context is named only by its declaration file's rows
                JsDecl::Value { ty, .. } => {
                    // MO-8g: a value, read as any import, never io; a call of it is a JS call, io (R-io-4: its row says
                    // nothing of what a call does)
                    let mut s = Sym::new(SymKind::Import, alias, region, line);
                    s.io = false;
                    s.call_io = true;
                    let aliases = js_aliases(decls, None);
                    let resolved = ty.as_deref().map(|ty| js_return_type(ty, &aliases));
                    s.value = if resolved.as_deref().is_none_or(|t| ty_clean(t) == "any") { Some(Box::new(crate::value::Value::any_js())) } else { ty.as_deref().and_then(|ty| js_result_effects(ty, &aliases)) };
                    s.records = records::host_records(resolved.as_deref(), s.value.as_deref(), &aliases, false);
                    // A value-or-getter host cannot invoke a primitive or the
                    // browser Window. Unknown names and callable unions stay io.
                    s.noncallable = ty.as_deref().is_some_and(|t| ty_members(t, false).iter().all(|m|
                        ty_scalar(m) || m == "Window" && !decls.iter().any(|d| d.name() == m)));
                    s.rejects = Some(["Error".to_string()].into_iter().collect());
                    self.bind(env, alias, s);
                    continue;
                }
                JsDecl::Error { .. } => {
                    let mut s = Sym::new(SymKind::ErrClass, alias, region, line);
                    s.error_key = Some(error_key(name));
                    self.bind(env, alias, s);
                    continue;
                }
                JsDecl::Comp { .. } => {
                    bind_comp(self, x, alias);
                    continue;
                }
                JsDecl::Fn { pure: xpure, side: xside, rejects, params: xparams, refs, shape, instantiates, uses: xuses, provides: xprovides, nests: xnests, held: xheld, cbs: xcbs, keys: xkeys, keyed: xkeyed, keeps: xkeeps, relays: xrelays, updates: xupdates, renders: xrenders, renders_root: xroot, carries: xcarries, carrier: xcarrier, under: xunder, drafts: xdrafts, part_drafts: xpart_drafts, forwards: xforwards, methods: xmethods, cleanup, ret: xret, draft_args: xdraft_args, ptypes, tparams, .. } => {
                    // Import-local only. Other imports still see the original row,
                    // including its IO default and every non-purity contract.
                    let draft_io = crate::modules::draft_io(declared, marked, x);
                    let io = !xpure && !(*pure && draft_io);
                    let aliases = js_aliases(decls, tparams.as_deref());
                    let resolved = xret.as_deref().map(|ty| js_return_type(ty, &aliases));
                    // a rest parameter takes every argument from there on: its items, the first eight
                    let rest = xparams.last().filter(|p| p.starts_with("...")).and_then(|_| ty_step(ptypes.last()?.as_deref()?, &TStep::Elem));
                    let spread: Vec<Option<String>>;
                    let ptypes = match rest { Some(t) => { spread = ptypes[..ptypes.len() - 1].iter().cloned().chain(vec![Some(t); 8]).collect(); &spread } None => ptypes };
                    let ret = resolved.as_deref();
                    if *pure && io {
                        self.err("IMPORT_ROW_MISMATCH", "MO-8", format!("{} is declared io in {} (`export fn`, not `export pure fn`); `pure` on the import cannot lower it", name, file));
                    }
                    // a function declared for both sides may be imported for one (SF-5a)
                    if let (Some(sd), Some(xsd)) = (side, xside) {
                        if xsd != sd {
                            self.err(
                                "IMPORT_ROW_MISMATCH",
                                "SF-5",
                                format!("{} is declared `{}` in {}; `{}` on the import cannot restate it", name, xsd.as_str(), file, sd.as_str()),
                            );
                        }
                    }
                    // a primitive's own answer is read as its row says: what it is given is asked where it is set up
                    let value = if *instantiates { js_setup_contract(ptypes, xcbs, xret.as_deref(), &aliases) } else { js_call_contract(ptypes, xcbs, xret.as_deref(), &aliases) };
                    let records = records::host_records(ret, value.as_deref(), &aliases, true);
                    if *instantiates {
                        // MO-10a: a primitive is an instantiation (RG-6)
                        let mut s = Sym::new(SymKind::Fn, alias, region, line);
                        s.params = Some(xparams.iter().enumerate().map(|(i, n)| SigParam { name: n.clone(), rest: false, optional: false, r#ref: refs.get(i).copied().unwrap_or(false), ty: None }).collect());
                        s.instantiating = true;
                        s.foreign = Some(shape.clone());
                        s.rows = Some(RowsT::Fixed(IndexSet::new()));
                        s.fails_t = Some(FailsT::Fixed(IndexSet::new()));
                        s.rejects = Some(IndexSet::new());
                        s.needs = js_keys(self, xuses);
                        s.gives = js_keys(self, xprovides);
                        s.nests = xnests.clone();
                        s.renders = *xrenders;
                        s.renders_root = *xroot;
                        s.carries = js_keys(self, xcarries);
                        s.carrier = *xcarrier;
                        s.under = xunder.clone();
                        s.drafts = xdrafts.clone();
                        s.part_drafts = xpart_drafts.clone();
                        s.forwards = *xforwards;
                        s.held = xheld.iter().map(|(p, held, fails)| (p.clone(), *held, fails.iter().map(error_key).collect())).collect();
                        s.cbs = xcbs.clone();
                        s.keys = xkeys.clone();
                        s.keyed = xkeyed.clone();
                        s.methods = xmethods.clone();
                        // R-g (2026-12-14): the declared answer through its aliases (`Router` is its record), so a method's
                        // declared type is read
                        s.ret_ty = resolved.clone();
                        s.ret_nothing = xret.as_deref().is_some_and(ty_admits_nothing);
                        s.value = value;
                        s.records = records;
                        s.manual_host = !xpure && xuses.is_empty() && !refs.contains(&true)
                            && ret.is_some_and(|t| matches!(ty_members(t, true).as_slice(), [one] if ty_disposer(one)));
                        if *cleanup {
                            let v = s.value.get_or_insert_with(Default::default);
                            v.cleanup = true;
                            v.disposer = true;
                        }
                        s.sig_keeps = xkeeps.iter().map(|&i| At::whole(i)).collect();
                        s.sig_relays = xrelays.iter().map(|&[r, p, a]| Relay { r: At::whole(r), p, a: At::whole(a) }).collect();
                        s.generated = generated.clone(); // MO-8l
                        if *shape == FShape::Part(Part::Setup) {
                            s.value.get_or_insert_with(Default::default).setup = Some(Setup::Host);
                        }
                        s.answer_ty = resolved;
                        self.bind(env, alias, s);
                        continue;
                    }
                    let mut s = Sym::new(SymKind::Import, alias, region, line);
                    s.io = io;
                    s.returns_promise = rejects.is_some() || ret.and_then(promise_payload).is_some();
                    s.waits = ptypes.iter().enumerate().filter(|(_, t)| t.as_deref().and_then(|t| ty_step(t, &TStep::Elem)).is_some_and(|t| promise_payload(&t).is_some())).map(|(i, _)| i).collect();
                    s.ret_nothing = xret.as_deref().is_some_and(ty_admits_nothing);
                    s.value = value;
                    s.records = records;
                    if *cleanup {
                        let v = s.value.get_or_insert_with(Default::default);
                        v.cleanup = true;
                        v.disposer = true;
                    }
                    if !xpure && ret.is_some_and(ty_disposer) {
                        s.value.get_or_insert_with(Default::default).disposer = true;
                    }
                    s.sig_keeps = xkeeps.iter().map(|&i| At::whole(i)).collect();
                    s.sig_relays = xrelays.iter().map(|&[r, p, a]| Relay { r: At::whole(r), p, a: At::whole(a) }).collect();
                    s.rejects = Some(rejects.as_ref().map_or_else(|| IndexSet::from(["Error".into()]), |ns| ns.iter().map(error_key).collect()));
                    s.rejects_declared = rejects.as_ref().is_some_and(|r| !r.is_empty());
                    s.declared_fn = true;
                    s.row = Some(format!("{declared}#{name}"));
                    s.updates = xupdates.iter().map(|n| format!("{declared}#{n}")).collect();
                    s.open_result = matches!(ret.map(str::trim), None | Some("any" | "unknown" | "object"));
                    s.side = xside.or(*side);
                    s.cbs = xcbs.clone();
                    s.keys = xkeys.clone();
                    s.keyed = xkeyed.clone();
                    s.drafts = xdrafts.clone();
                    s.draft_args = xdraft_args.clone();
                    s.part_drafts = xpart_drafts.clone();
                    s.forwards = *xforwards;
                    s.generated = generated.clone();
                    if io && draft_io && !ret.is_some_and(|t| matches!(promise_payload(t).unwrap_or(t).trim(), "void" | "never" | "undefined") || ty_disposer(t)) {
                        s.read_binding = Some(name);
                    }
                    s.answer_ty = resolved;
                    self.bind(env, alias, s);
                }
            }
        }
    }

    /// MO-10b: an equation bound from a primitive's result, or from a part of it (`[a, b] = f(…)`, `x.k`): a `ref` part is
    /// a reader (it may hold, MO-10d), a function part is io (R-io-3), anything else is a value.
    pub(super) fn foreign_part(&self, sym: &mut Sym<'a>, e: &Expr, env: EId) {
        // MO-10b, MO-10f: an alias of a result is the result — its shape, its fields' rows, its methods and draft parts
        if let ExprKind::Id(n) = &e.k {
            let Some(t) = self.lookup(env, n) else { return };
            let t = &self.syms[t];
            if t.foreign.is_none() && t.kind == SymKind::Props && !t.held.is_empty() {
                // MO-10f: another name for props whose fields hold or fail is those props
                sym.held = t.held.clone();
                sym.ret_ty = t.ret_ty.clone();
                return;
            }
            if t.foreign.is_none() || t.kind == SymKind::Comp {
                return;
            }
            sym.foreign = t.foreign.clone();
            if !t.held.is_empty() {
                sym.held = t.held.clone();
            }
            if !t.methods.is_empty() {
                sym.methods = t.methods.clone();
            }
            if !t.part_drafts.is_empty() {
                sym.part_drafts = t.part_drafts.clone();
            }
            sym.ret_ty = t.ret_ty.clone();
            sym.via_field |= t.via_field;
            sym.reader |= t.reader;
            if t.foreign == Some(FShape::Part(Part::Fn)) {
                sym.io = true;
            }
            return;
        }
        // MO-10i: a result's function parts that take drafts, and a part bound from them
        match &e.k {
            ExprKind::Call { f, .. } => {
                if let ExprKind::Id(n) = &f.k {
                    if let Some(t) = self.lookup(env, n) {
                        if !self.syms[t].part_drafts.is_empty() {
                            sym.part_drafts = self.syms[t].part_drafts.clone();
                        }
                    }
                }
            }
            ExprKind::Index { o, .. } | ExprKind::Member { o, .. } => {
                let key = match &e.k {
                    ExprKind::Member { p, .. } => Some(p.clone()),
                    ExprKind::Index { i, .. } => lit_key(i),
                    _ => None,
                };
                if let (Some(key), ExprKind::Id(on)) = (key, &o.k) {
                    if let Some(t) = self.lookup(env, on) {
                        if let Some((_, d)) = self.syms[t].part_drafts.iter().find(|(k, _)| *k == key) {
                            sym.drafts = d.clone();
                        }
                    }
                }
            }
            _ => {}
        }
        let shape: Option<FShape> = match &e.k {
            ExprKind::Call { f, .. } => match &f.k {
                ExprKind::Id(n) => self.lookup(env, n).and_then(|t| if self.syms[t].kind == SymKind::Fn { self.syms[t].foreign.clone() } else { None }),
                _ => None,
            },
            // `x["k"]` is `x.k`; `x[k]` may be any part, so it is the most changing of them (a reader, else io, else a value)
            ExprKind::Index { o, i, .. } => match &o.k {
                ExprKind::Id(on) => {
                    let key = lit_key(i);
                    let strongest = |ps: Vec<Part>| ps.iter().copied().find(|p| *p == Part::Ref).or_else(|| ps.iter().copied().find(|p| *p == Part::Fn)).or(ps.first().copied()).map(FShape::Part);
                    match (self.lookup(env, on).and_then(|t| self.syms[t].foreign.clone()), key) {
                        (Some(FShape::Items(items)), Some(k)) if matches!(&i.k, ExprKind::Lit(Lit::Num(_))) => k.parse::<usize>().ok().and_then(|n| items.get(n)).map(|p| FShape::Part(*p)),
                        (Some(FShape::Items(_)), Some(_)) => None,
                        (Some(FShape::Fields(fields)), Some(k)) => fields.iter().find(|f| f.0 == k).map(|f| FShape::Part(f.1)),
                        (Some(FShape::Items(items)), None) => strongest(items),
                        (Some(FShape::Fields(fields)), None) => strongest(fields.iter().map(|f| f.1).collect()),
                        _ => None,
                    }
                }
                _ => None,
            },
            ExprKind::Member { o, p, .. } => match &o.k {
                ExprKind::Id(on) => match self.lookup(env, on).and_then(|t| self.syms[t].foreign.clone()) {
                    Some(FShape::Fields(fields)) => fields.iter().find(|f| &f.0 == p).map(|f| FShape::Part(f.1)),
                    _ => None,
                },
                _ => None,
            },
            _ => None,
        };
        // MO-10f: a part of props whose fields hold or fail (`q = props.query`) keeps its fields' rows and its type
        if shape.is_none() {
            if let (ExprKind::Member { o, .. } | ExprKind::Index { o, .. }, Some((root, path))) = (&e.k, field_path(e)) {
                let _ = o;
                if let Some(t) = self.lookup(env, root).filter(|&t| self.syms[t].foreign.is_none() && !self.syms[t].held.is_empty()) {
                    if path.iter().all(|p| p.is_some()) {
                        let pre = format!("{}.", path.iter().flatten().cloned().collect::<Vec<_>>().join("."));
                        let sub: Vec<(String, bool, Vec<String>)> = self.syms[t].held.iter().filter_map(|h| h.0.strip_prefix(&pre).map(|r| (r.to_string(), h.1, h.2.clone()))).collect();
                        if !sub.is_empty() {
                            sym.held = sub;
                            let mut ty = self.syms[t].ret_ty.clone();
                            for seg in path.iter().flatten() {
                                ty = ty.and_then(|x| ty_step(&x, &TStep::Field(seg.clone())));
                            }
                            sym.ret_ty = ty;
                        }
                        if held_match(&self.syms[t].held, &path).is_some_and(|h| h.0) {
                            sym.reader = true;
                        }
                    }
                }
            }
        }
        let Some(shape) = shape else { return };
        if matches!(e.k, ExprKind::Member { .. }) || matches!(&e.k, ExprKind::Index { o, .. } if matches!(self.syms.lookup_foreign(o, env), Some(FShape::Fields(_)))) {
            sym.via_field = true;
        }
        // MO-10f: its fields' rows come with it; a part bound from a field that holds reads as a reader (MO-10d)
        if let ExprKind::Call { f, .. } = &e.k {
            if let ExprKind::Id(n) = &f.k {
                if let Some(t) = self.lookup(env, n) {
                    sym.methods = self.syms[t].methods.clone(); // E-10: its declared methods
                    sym.ret_ty = self.syms[t].ret_ty.clone(); // MO-10k: its declared type
                    if !self.syms[t].held.is_empty() {
                        sym.held = self.syms[t].held.clone();
                    }
                }
            }
        }
        if self.held_field(e, env).is_some_and(|h| h.0) {
            sym.reader = true;
        }
        // a record part keeps its fields' rows
        let part_key = match &e.k {
            ExprKind::Member { o, p, .. } => Some((o, Some(p.clone()))),
            ExprKind::Index { o, i, .. } => Some((o, lit_key(i))),
            _ => None,
        };
        if let Some((o, key)) = part_key {
            if let ExprKind::Id(on) = &o.k {
                if let Some(t) = self.lookup(env, on) {
                    // MO-10k: a named part's declared type
                    sym.ret_ty = key.as_ref().and_then(|k| self.syms[t].ret_ty.as_deref().and_then(|ty| ty_step(ty, &TStep::Field(k.clone()))));
                    // `x[k]`: the rows of whichever part it is — each suffix's, combined
                    let mut sub: Vec<(String, bool, Vec<String>)> = vec![];
                    for h in &self.syms[t].held {
                        let Some((first, rest)) = h.0.split_once('.') else { continue };
                        if key.as_deref().is_some_and(|k| k != first) {
                            continue;
                        }
                        match sub.iter_mut().find(|x| x.0 == rest) {
                            Some(x) => {
                                x.1 |= h.1;
                                for c in &h.2 {
                                    if !x.2.contains(c) {
                                        x.2.push(c.clone());
                                    }
                                }
                            }
                            None => sub.push((rest.to_string(), h.1, h.2.clone())),
                        }
                    }
                    if !sub.is_empty() {
                        sym.held = sub;
                    }
                }
            }
        }
        if shape == FShape::Part(Part::Fn) {
            sym.io = true;
        }
        if shape == FShape::Part(Part::Ref) {
            sym.reader = true;
        }
        sym.foreign = Some(shape);
    }
    /// MO-10f: the declared rows of a field read, `x.data` where `x` was bound from a JS fn's result.
    /// `q["data"]` is `q.data`; `q[k]` may be any field at that depth, so it carries every one's rows (MO-10f).
    pub(super) fn held_field(&self, e: &Expr, env: EId) -> Option<(bool, Vec<String>)> {
        if !matches!(e.k, ExprKind::Member { .. } | ExprKind::Index { .. }) { return None; }
        if let Some(t) = field_root(e).and_then(|on| self.lookup(env, on)) {
            let held = &self.syms[t].held;
            if !held.is_empty() {
                if let Some(h) = held_match(held, &field_path(e)?.1) { return Some(h); }
            }
        }
        let v = self.value_of(e, env);
        (v.pending || !v.fails.is_empty()).then(|| (v.pending, v.fails.to_vec()))
    }
    /// MO-10f: a field that fails, at any depth, read by `.` or `[…]`
    pub(super) fn held_fails(&self, e: &Expr, env: EId, bound: &HashMap<String, IndexSet<String>>, out: &mut Fails) {
        if !bound.is_empty() && field_root(e).is_some_and(|rn| bound.contains_key(rn)) {
            return;
        }
        if let Some(h) = self.held_field(e, env) {
            out.cls.extend(h.1);
        }
    }
}
impl<'a> Names<'a> {
    fn lookup_foreign(&self, o: &Expr, env: EId) -> Option<FShape> {
        let ExprKind::Id(on) = &o.k else { return None };
        self.lookup(env, on).and_then(|t| self[t].foreign.clone())
    }
}
