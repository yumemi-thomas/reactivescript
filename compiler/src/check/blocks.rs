//! A block of declarations, then its view (02 §1, 03): each declaration, the order they are made in, and what a module exports.

use super::*;

// E-9: a block that only computes with its local equations. Publishing
// its own accessor, live record or closure still constructs an instance.
// A resolved call can still require an owner (checked_calculations).
pub(super) fn calculation(d: &Decl) -> Option<*const Expr> {
    let Decl::Fn { decls, params, tail, row: false, .. } = d else { return None };
    if decls.is_empty() || params.iter().any(|p| p.r#ref)
        || matches!(&tail.k, ExprKind::Id(n) if decls.iter().any(|d| d.name() == Some(n)))
        || matches!(tail.k, ExprKind::Fn { .. })
        || !decls.iter().all(|d| matches!(d, Decl::Eq { key: None, per_row: None, deferred: false, .. })) { return None; }
    let setup = |node| matches!(node, Node::E(Expr { k: ExprKind::Use(_) | ExprKind::Pre { .. } |
        ExprKind::Await { .. } | ExprKind::Pending(_) | ExprKind::Latest(_) | ExprKind::Peek(_) |
        ExprKind::Draft { .. } | ExprKind::ServerFn { .. }, .. }));
    (!Sub::D(decls).any(setup) && !Sub::E(tail).any(setup)).then_some(tail as *const Expr)
}

fn bound_callee(d: &Decl) -> Option<&str> {
    let Decl::Eq { e: Expr { k: ExprKind::Call { f, .. }, .. }, .. } = d else { return None };
    if let ExprKind::Id(n) = &f.k { Some(n) } else { None }
}

impl<'a> Checker<'a> {
    /// MO-11p: a component whose view applies an outlet (`<Outlet />`, or a component that does) is an outlet itself:
    /// what nests under the component that applies it renders where it is applied. Without this, a wrapper of the
    /// router's `<Outlet />` (an app's own, or a package's native re-export) placed the routes nested under its caller
    /// nowhere, and their failures, contexts and first loads went unchecked.
    fn outlet_components(&mut self, decls: &'a [Decl], env: EId) {
        let comps: Vec<(SId, Vec<&str>)> = decls
            .iter()
            .filter_map(|d| match d {
                Decl::Component { name, view, .. } => {
                    let out = elements(view).into_iter().map(|(tag, _)| tag).collect();
                    self.lookup(env, name).map(|s| (s, out))
                }
                _ => None,
            })
            .collect();
        let mut changed = true;
        while changed {
            changed = false;
            for (s, ts) in &comps {
                if self.syms[*s].outlet {
                    continue;
                }
                if ts.iter().any(|t| self.lookup(env, t).is_some_and(|x| self.syms[x].kind == SymKind::Comp && self.syms[x].outlet)) {
                    self.syms.edit(*s).outlet = true;
                    if let Some(r) = self.syms[*s].comp_region {
                        self.views.is_outlet(r);
                    }
                    changed = true;
                }
            }
        }
    }
    /// Propagate the need for an owner backwards through bound calls,
    /// including forward references and chains of helpers.
    pub(super) fn checked_calculations(&mut self) -> HashSet<*const Expr> {
        let mut candidates = HashMap::new();
        let mut callers: HashMap<SId, Vec<SId>> = HashMap::new();
        for id in 0..self.syms.len() {
            let s = &self.syms[id];
            let Some(Decl::Fn { decls, tail, .. }) = s.fn_decl else { continue };
            if !self.calls.is_calculation(tail) { continue; }
            let Some((_, env)) = s.fn_tail else { continue };
            let setup = |node| match node {
                Node::E(e @ Expr { k: ExprKind::Call { .. }, .. }) => self.calls.is_setup(e) || self.runs.is_later(e),
                _ => false,
            };
            if Sub::D(decls).any(setup) || Sub::E(tail).any(setup) { continue; }
            // A returned closure must keep its equations live, even inside
            // another value. Published records may also have independent
            // subscriptions or checked failures on individual fields.
            if self.value_of(tail, env).has_owned() { continue; }
            if tail.factory_fields().is_some() {
                if !self.constant(id) { continue; }
                let failed = self.sym_fails(id);
                if !failed.cls.is_empty() || !failed.props.is_empty() { continue; }
            }
            candidates.insert(id, tail as *const Expr);
            for n in decls.iter().filter_map(bound_callee) {
                if let Some(t) = self.lookup(env, n) {
                    let f = &self.syms[t];
                    if f.instantiating || f.fn_tail.is_some_and(|(v, _)| self.calls.is_calculation(v)) {
                        callers.entry(t).or_default().push(id);
                    }
                }
            }
        }
        let mut work: Vec<_> = callers.keys().filter(|t| !candidates.contains_key(*t)).copied().collect();
        while let Some(t) = work.pop() {
            for &id in callers.get(&t).into_iter().flatten() {
                if candidates.remove(&id).is_some() { work.push(id); }
            }
        }
        candidates.into_values().collect()
    }
    pub(super) fn block(&mut self, decls: &'a [Decl], view: &'a [Markup], env: EId, ctx: Ctx) {
        let region = self.reg(env);
        self.import_names_once(decls);
        if self.regions[region].parent.is_none() { self.bind_promise_all(env); }
        // 1. names (E-7: one declaration per name in a block)
        for d in decls {
            self.line = d.line() as i64;
            if let Decl::Import { names, .. } = d {
                if matches!(d, Decl::Import { type_only: true, .. } | Decl::Import { reexport: true, .. }) {
                    if self.regions[region].parent.is_some() {
                        self.err("NOT_EXPORTED", "MO-6", "type imports and re-exports belong at the top level of a module".into());
                    }
                    continue;
                }
                if matches!(d, Decl::Import { resolved: Some(_), .. }) {
                    self.import_rx(d, env);
                } else if matches!(d, Decl::Import { declared: Some(_), .. }) {
                    self.import_declared(d, env);
                }
                if matches!(d, Decl::Import { resolved: Some(_), .. } | Decl::Import { declared: Some(_), .. }) {
                    for n in names {
                        if let Some(s) = self.syms.here(env, &n.alias) {
                            self.syms.import(s);
                        }
                    }
                    continue;
                }
            }
            match d {
                Decl::Import { names, pure, fails, side, line, from, .. } => {
                    for n in names {
                        let mut s = Sym::new(SymKind::Import, &n.alias, region, *line as i64);
                        s.undeclared = Some(from.clone());
                        if !pure && side.is_none() && fails.is_none() { s.read_binding = Some(&n.name); }
                        if from == "./prelude" && matches!(n.name.as_str(), "map" | "filter") { s.lists.push(ListUse::Return); }
                        s.io = !pure;
                        s.rejects = Some(fails.clone().unwrap_or_else(|| vec!["Error".into()]).into_iter().collect());
                        s.side = *side;
                        let s = self.bind(env, &n.alias, s);
                        self.syms.import(s);
                    }
                    continue;
                }
                Decl::TypeDecl { name, text, .. } => {
                    // AC-1g: a local alias of a plain value
                    let rhs = text.splitn(2, '=').nth(1).map(|r| r.trim());
                    if text.trim_start().starts_with("type") && rhs.map_or(false, scalar_type) {
                        self.scalar_aliases.insert(name.clone());
                    }
                    // EF-1b: a local type's text
                    if let Some(t) = alias_text(text) {
                        self.syms.declare_type(name, t);
                    }
                    continue;
                }
                Decl::Effect { .. } | Decl::Provide { .. } => continue,
                Decl::Context { name, ty, source, dflt, line, exported, .. } => {
                    if self.syms.here(env, name).is_some_and(|p| !self.syms.is_import(p)) {
                        self.err("DUPLICATE_DECLARATION", "E-7", format!("{} is declared twice in one block", name));
                    }
                    let contract = if ty.as_ref().is_some_and(|t| ROW_WORDS.is_match(t)) || *exported { Some(contract_of(ty.as_deref())) } else { None };
                    if *source {
                        self.err("SOURCE_CONTEXT", "O-4", format!("context {}: source … is withdrawn (RG-7c, 2026-10-31): what is provided is read beneath it — provide the writes you allow, as actions (`context {}: {{ current: T; set: (v: T) => void }}`)", name, name));
                    }
                    let suffix = if self.regions[region].parent.is_some() {
                        let n = self.regions.number();
                        format!("@{}", n)
                    } else {
                        String::new()
                    };
                    let key = format!("{}#{}{}", self.opts.file.as_deref().unwrap_or("main.rx"), name, suffix);
                    let mut s = Sym::new(SymKind::Context, name, region, *line as i64);
                    s.ctx = Some(CtxInfo { key: key.clone(), source: *source, dflt: dflt.is_some(), contract });
                    self.bind(env, name, s);
                    if let Some(e) = dflt {
                        self.walk.provides(Provision { of: None, dflt: true, line: self.line, key, e, env });
                    }
                    continue;
                }
                _ => {}
            }
            let name = d.name().unwrap();
            if let Some(prev) = self.syms.here(env, name) {
                // an imported name is reported once, by `import_names_once` (MO-1f)
                if self.syms[prev].kind != SymKind::Import && !self.syms.is_import(prev) {
                    self.err("DUPLICATE_DECLARATION", "E-7", format!("{} is declared twice in one block", name));
                }
            }
            if let Some(shadowed) = self.syms.outer(env).and_then(|p| self.lookup(p, name)) {
                if self.syms.is_import(shadowed) {
                    self.err("SHADOWED_IMPORT", "MO-1d", format!("{} shadows the imported {}: rename one (`import {{ {} as … }}`)", name, name, name));
                }
            }
            let kind = match d {
                Decl::Fn { .. } => SymKind::Fn,
                Decl::Component { .. } => SymKind::Comp,
                Decl::Action { .. } => SymKind::Action,
                Decl::Server { .. } => SymKind::Server,
                Decl::Source { .. } => SymKind::Source,
                Decl::Error { .. } => SymKind::ErrClass,
                _ => SymKind::Eq,
            };
            let mut sym = Sym::new(kind, name, region, d.line() as i64);
            if kind == SymKind::ErrClass {
                let nested = if self.regions[region].parent.is_some() { format!("@{}", self.regions[region].id) } else { String::new() };
                sym.error_key = Some(format!("{}#{name}{nested}", self.opts.file.as_deref().unwrap_or("main.rx")));
            }
            let mut server_expr = None;
            match d {
                Decl::Server { params, .. } => sym.params = Some(params.iter().map(|n| SigParam { name: n.clone(), rest: false, optional: false, r#ref: false, ty: None }).collect()),
                Decl::Source { question, key, .. } => {
                    sym.question = *question;
                    sym.row_key = key.clone(); // ST-4d: what its rows are keyed by
                }
                Decl::Action { params, optional_from, .. } => {
                    sym.io = true; // R-io-2: an action is io
                    sym.act_decl = Some(d);
                    sym.arity = Some((optional_from.unwrap_or(params.len()), params.len())); // AC-1f: its parameters
                }
                Decl::Fn { params, decls: fdecls, tail, row, .. } => {
                    sym.params = Some(params.clone());
                    // G3: `key`/`keyed` on a native parameter restrict its callers only (MO-10l), so they hold from the start
                    // MO-10m: a word where the signature is not read would be stripped for TypeScript and grant or
                    // restrict nothing; it is refused, so no one reads a contract that does not hold
                    for (i, p) in params.iter().enumerate() {
                        for words in p.ty.as_deref().map(crate::ty::stray).unwrap_or_default() {
                            self.err("CONTRACT_WORD_UNREAD", "MO-10m", format!("`{}` on fn {}'s parameter {} (`{}`) sits where no contract is read: words go right after the parameter's `:` or a field's `:` of its record (also a record member of an intersection), not in a nested record, a function type's parameter, a type argument or a union member — move it to the parameter or top-level field it describes, name the nested callback in a record field of its own, or drop the word", words, name, i + 1, p.name));
                        }
                    }
                    let (keys, keyed) = rx_key_marks(params);
                    if !keyed.is_empty() && keys.is_empty() {
                        self.err("KEYED_WITHOUT_KEY", "MO-10l", format!("`keyed` on fn {}: work cached under a key needs a parameter or field marked `key`", name));
                    }
                    sym.keys = keys;
                    sym.keyed = keyed;
                    // A direct binding of an already known factory settles
                    // this edge of checked_calculations now. Avoid checking
                    // the module twice. Forward references stay in the solve.
                    if self.calls.is_calculation(tail) && fdecls.iter().filter_map(bound_callee).any(|n|
                        self.syms.here(env, n).is_some_and(|t| self.syms[t].instantiating)
                            && !params.iter().any(|p| p.name == n)
                            && !fdecls.iter().any(|d| d.name() == Some(n))) {
                        self.calls.require_owner(tail);
                    }
                    sym.instantiating = *row || instantiates(params, fdecls, tail) && !self.calls.is_calculation(tail);
                    if sym.instantiating && tail.factory_fields().is_some() {
                        sym.value = Some(Box::new(Value { owned: true, ..Value::default() }));
                    }
                    sym.fn_decl = Some(d);
                    sym.decl_env = Some(env);
                }
                Decl::Component { name, props_type, .. } => {
                    sym.comp = Some(d);
                    let r = self.region(Some(region), "component", true, Some(name.clone()));
                    sym.comp_region = Some(r);
                    if let Some(ty) = props_type {
                        let slots: IndexMap<_, _> = type_views(ty, decls, &self.opts).slots.into_iter().collect();
                        if !slots.is_empty() { self.contracts.edit(r).renders = slots; }
                    }
                    // E-5a
                    let file = self.opts.file.clone().unwrap_or_else(|| "main.rx".into());
                    let nested = if self.regions[region].parent.is_some() { format!("@{}", self.regions[r].id) } else { String::new() };
                    self.regions.edit(r).key = Some(format!("{}#{}{}", file, name, nested));
                }
                Decl::Eq { e, key, deferred, .. } => {
                    sym.row_key = key.clone();
                    sym.eq_decl = Some(*deferred);
                    sym.local_eq = !d.exported() && matches!(d, Decl::Eq { per_row: None, .. });
                    sym.row_list = matches!(d, Decl::Eq { per_row: Some(_), .. });
                    sym.maps_records = key.is_none() && maps_into_records(e);
                    if let ExprKind::Id(n) = &e.k {
                        if let Some(t) = self.lookup(env, n) {
                            if self.syms[t].io {
                                sym.io = true;
                            }
                        }
                    }
                    self.foreign_part(&mut sym, e, env);
                    // MO-11o: a carrying call's arguments; every equation's expression, looked through later
                    if let ExprKind::Call { f, args, .. } = &e.k {
                        if let ExprKind::Id(n) = &f.k {
                            if let Some(t) = self.lookup(env, n).filter(|&t| self.syms[t].carrier) {
                                sym.carried = Some((args.as_slice(), env));
                                sym.carried_under = self.syms[t].under.clone();
                            }
                        }
                    }
                    sym.carried_expr = Some((e, env));
                    sym.val = Some((e, env));
                    if sym.foreign == Some(FShape::Comp) {
                        if let ExprKind::Call { f, args, .. } = &e.k {
                            // MO-11f: the bound name is a component; MO-12c: what it provides to what it renders
                            let gives: IndexSet<String> = match &f.k {
                                ExprKind::Id(n) => self.lookup(env, n).map(|t| self.syms[t].gives.iter().cloned().collect()).unwrap_or_default(),
                                _ => IndexSet::new(),
                            };
                            sym.nests = match &f.k {
                                ExprKind::Id(n) => self.lookup(env, n).and_then(|t| self.syms[t].nests.clone()),
                                _ => None,
                            };
                            let r = self.region(None, "imported", true, Some(sym.name.clone()));
                            let mut props = IndexMap::new();
                            props.insert("*".to_string(), PropSig { sync_result: false, view: None, f: Catch::Set(IndexSet::new()), p: Catch::Set(gives), rendered: true, action: None, component: false, renders: false, takes: vec![] });
                            self.regions.edit(r).sig = Some(CompSig { runs: vec![], drafts: vec![], changes: vec![], gives: vec![], borrows: vec![], provided_actions: vec![], provided_io: vec![], provided_awaits: vec![], forwards: vec![], calls: vec![], nowait: vec![], pends: vec![], drops: vec![], made: false, outlet: false, own: vec![], requires: vec![], readers: IndexMap::new(), props, shape: Some(crate::content::Shape { children_at: vec![vec![]], ..Default::default() }), stored: IndexMap::new(), lends: IndexMap::new() });
                            sym.kind = SymKind::Comp;
                            sym.comp_region = Some(r);
                            sym.factory = Some((args.as_slice(), env));
                        }
                    } else if sym.foreign.is_some() {
                        if let ExprKind::Call { f, args, .. } = &e.k {
                            // MO-11l: its component values are applied where it is bound
                            if let ExprKind::Id(n) = &f.k {
                                if let Some(t) = self.lookup(env, n).filter(|t| self.syms[*t].renders) {
                                    sym.factory = Some((args.as_slice(), env));
                                    sym.renders = true;
                                    sym.renders_root = self.syms[t].renders_root;
                                    sym.local_renders = !self.syms[t].renders_root;
                                    sym.carries = self.syms[t].carries.clone();
                                }
                            }
                        }
                    }
                    if let Some(sf) = unwrap_server(e) {
                        sym.kind = SymKind::Server;
                        if let ExprKind::ServerFn { params, .. } = &sf.k {
                            sym.params = Some(params.iter().map(|n| SigParam { name: n.clone(), rest: false, optional: false, r#ref: false, ty: None }).collect());
                        }
                        server_expr = Some(sf as *const Expr);
                    }
                }
                _ => {}
            }
            let comp_region = if sym.factory.is_some() { None } else { sym.comp_region };
            let s = self.bind(env, name, sym);
            // RG-2d: each row is a region, as a view's `for` row (RG-2a); its element a constant (RG-2b)
            if let Decl::Eq { per_row: Some(pr), line, .. } = d {
                let r = self.region(Some(self.reg(env)), "for", false, None);
                let inner = self.syms.env(Some(env), r);
                let mut item = Sym::new(SymKind::Value, &pr.elem, r, *line as i64);
                item.row_of = Some((&pr.xs, env));
                let it = self.syms.new_sym(item);
                self.syms.put(inner, pr.elem.clone(), it);
                self.row_envs.insert(d as *const Decl, inner);
            }
            if let Decl::Eq { e: Expr { k: ExprKind::Fn { .. }, .. }, .. } = d {
                if let Decl::Eq { e, .. } = d {
                    self.closures.bound_to(e, s);
                }
            }
            if let Some(r) = comp_region {
                self.syms.names_component(r, s);
            }
            if let Some(p) = server_expr {
                self.calls.serves(p, s);
            }
        }
        // Resolve written error names only after aliases and forward declarations are in scope.
        for d in decls {
            match d {
                Decl::Context { name, .. } => {
                    let Some(s) = self.lookup(env, name) else { continue };
                    if let Some((_, fails)) = self.syms[s].ctx.as_ref().and_then(|c| c.contract.as_ref()) {
                        let resolved = fails.iter().map(|n| self.syms.error_key(n, env)).collect();
                        self.syms.edit(s).ctx.as_mut().unwrap().contract.as_mut().unwrap().1 = resolved;
                    }
                }
                Decl::Action { name, rejects: Some(ns), .. } => {
                    if let Some(s) = self.lookup(env, name) {
                        self.syms.edit(s).rejects = Some(ns.iter().map(|n| self.syms.error_key(n, env)).collect());
                    }
                }
                Decl::Import { names, fails: Some(ns), declared: None, resolved: None, .. } => {
                    let fails: IndexSet<_> = ns.iter().map(|n| self.syms.error_key(n, env)).collect();
                    for n in names {
                        if let Some(s) = self.lookup(env, &n.alias) { self.syms.edit(s).rejects = Some(fails.clone()); }
                    }
                }
                _ => {}
            }
        }
        // EF-5a: only a transparent wrapper around one io setup can be launched
        // manually. No extra state, refs or computations.
        for d in decls {
            let Decl::Fn { name, params, decls, tail, ret, row: false, .. } = d else { continue };
            if ret.as_deref().is_some_and(|t| !ty_disposer(t)) || params.iter().any(|p| p.r#ref) { continue; }
            let [Decl::Eq { name: bound, e, deferred: false, key: None, .. }] = decls.as_slice() else { continue };
            let ExprKind::Call { f, args, .. } = &e.k else { continue };
            let ExprKind::Id(host) = &f.k else { continue };
            if host == bound || params.iter().any(|p| p.name == *host) || !matches!(&tail.k, ExprKind::Id(n) if n == bound)
                || !args.iter().all(|a| matches!(&a.k, ExprKind::Lit(_)) || matches!(&a.k, ExprKind::Id(n) if params.iter().any(|p| p.name == *n)))
                || !self.lookup(env, host).is_some_and(|h| self.syms[h].manual_host) { continue; }
            let s = self.syms.here(env, name).unwrap();
            let host = self.lookup(env, host).unwrap();
            let contract = self.syms[host].value.as_deref();
            let cleanup = contract.is_some_and(|v| v.cleanup);
            self.syms.edit(s).value = Some(Box::new(Value { disposer: true, cleanup, ..Value::default() }));
        }
        self.syms.server_io(decls, env);
        self.forwarded_props(decls, env);
        self.outlet_components(decls, env);
        // MO-10k: what a fn or an action of this module may give back, by mention (every name of the block is bound now)
        for d in decls {
            let mut names = IndexSet::new();
            let name = match d {
                Decl::Fn { name, params, decls: fdecls, tail, .. } => {
                    flows_fn(params, fdecls, tail, &Look { builtin: &|n| self.lookup(env, n).is_none(), prim: &|x| self.syms.decl_prim(x, env) }, &mut names);
                    name
                }
                Decl::Action { name, params, body, .. } => {
                    flows_returns(body, &mut params.iter().cloned().collect(), &mut HashMap::new(), &Look { builtin: &|n| self.lookup(env, n).is_none(), prim: &|x| self.syms.decl_prim(x, env) }, false, &mut names);
                    name
                }
                _ => continue,
            };
            let s = self.syms.here(env, name.as_str()).unwrap();
            self.syms.edit(s).ret_flows = Some((names, env));
        }
        for d in decls {
            if let Decl::Source { name, init, question: false, .. } = d {
                let s = self.syms.here(env, name.as_str()).unwrap();
                self.syms.edit(s).fails_t = Some(FailsT::Expr { e: init, env, cache: None, kept: None, busy: false, also: None });
                // G7: what it holds before any write — a field an updater moves (`g := c => ({ ...c, click: c.other })`)
                self.syms.edit(s).writes.push((init, env, vec![]));
            }
        }
        for d in decls {
            let (name, e) = match d {
                Decl::Eq { name, e, .. } => (name, e),
                Decl::Source { name, init, question: true, .. } => (name, init),
                _ => continue,
            };
            // RG-2d: a row list's call is the row's (its element bound); the list waits and fails as its rows do, and as
            // the list it maps
            let (at, also) = match d {
                Decl::Eq { per_row: Some(pr), .. } => (self.row_envs[&(d as *const Decl)], Some((&pr.xs, env))),
                _ => (env, None),
            };
            let s = self.syms.here(env, name.as_str()).unwrap();
            let sym = &mut self.syms.edit(s);
            sym.rows = Some(RowsT::Expr { e, env: at, cache: None, busy: false, also });
            sym.expr = Some((e, at));
            sym.fails_t = Some(FailsT::Expr { e, env: at, cache: None, kept: None, busy: false, also });
        }
        if self.sites.is_some() {
            for d in decls {
                if let Decl::Import { names, reexport: false, type_only: false, .. } = d {
                    for n in names { self.note_site(&n.alias, n.alias_span, env); }
                } else if let Some(name) = d.name() {
                    self.note_site(name, d.span(), env);
                }
            }
        }
        // 2. C-1 over this block's equations (the static graph, CN-3a)
        self.cycles(decls, env);
        // 3. each declaration
        for d in decls {
            self.line = d.line() as i64;
            self.decl(d, env, ctx);
        }
        // 4. the view
        let view_root = self.regions[region].is_component_root || self.regions[region].parent.is_none();
        self.markup(view, env, view_root);
    }
    /// MO-3: this module's signature — every export as an importer sees it.
    pub fn signature(&mut self, p: &'a Program) -> ModSig {
        if !self.sharing.frozen() { self.sharing.freeze(true); }
        let sig = self.signature_of(p);
        self.sharing.freeze(false);
        sig
    }
    fn signature_of(&mut self, p: &'a Program) -> ModSig {
        let mut origins = IndexMap::new();
        let mut exports = IndexMap::new();
        let mut reached = HashMap::new();   // SF-3: what each fn reaches of the page
        let mut states = IndexMap::new();
        let mut types = IndexMap::new();
        let env = self.syms.root();
        let arr = |x: IndexSet<String>| -> Vec<String> { x.into_iter().collect() };
        for d in &p.decls {
            if let Decl::Import { reexport: true, type_only, names, resolved, declared, from, .. } = d {
                self.line = d.line() as i64;
                let sig = resolved.as_ref().and_then(|p| self.opts.sigs.get(p));
                for n in names {
                    let duplicate = if *type_only {
                        types.contains_key(&n.alias)
                    } else {
                        exports.get(&n.alias).is_some_and(|x| !matches!(x, ExportSig::Type { .. }))
                    };
                    if duplicate {
                        self.err("DUPLICATE_DECLARATION", "E-7", format!("{} is exported twice", n.alias));
                        continue;
                    }
                    if *type_only {
                        let views = TypeViews { data: self.exported_shape(&n.alias), ..reexport_views(&self.opts, resolved.as_deref(), declared.as_deref(), &n.name) };
                        types.insert(n.alias.clone(), views.clone());
                        exports.entry(n.alias.clone()).or_insert(ExportSig::Type { views });
                        continue;
                    }
                    let (Some(sig), Some(path)) = (sig, resolved) else { continue };
                    let x = sig.exports.get(&n.name);
                    if x.is_none() || matches!(x, Some(ExportSig::Type { .. })) {
                        self.err_at(n.name_span, "NOT_EXPORTED", "MO-6", format!("{from} does not export value {}{}", n.name, if x.is_some() { " (use export type)" } else { "" }));
                        continue;
                    }
                    origins.insert(n.alias.clone(), sig.origins.get(&n.name).cloned().unwrap_or_else(|| (format!("{path}#{}", n.name), 0)));
                    if let Some(views) = sig.types.get(&n.name) {
                        if types.insert(n.alias.clone(), views.clone()).is_some() {
                            self.err("DUPLICATE_DECLARATION", "E-7", format!("{} is exported twice", n.alias));
                        }
                    }
                    exports.insert(n.alias.clone(), x.unwrap().clone());
                    if let Some(st) = resolved.as_ref().and_then(|r| self.opts.sigs.get(r)).and_then(|m| m.states.get(&n.name)) { states.insert(n.alias.clone(), st.clone()); }
                }
                continue;
            }
            if !d.exported() { continue; }
            let Some(name) = d.name() else { continue };
            let duplicate = if matches!(d, Decl::TypeDecl { .. }) { types.contains_key(name) }
                else { exports.get(name).is_some_and(|x| !matches!(x, ExportSig::Type { .. })) };
            if duplicate {
                self.line = d.line() as i64;
                self.err("DUPLICATE_DECLARATION", "E-7", format!("{name} is exported twice"));
                continue;
            }
            if let Decl::TypeDecl { .. } = d {
                let views = TypeViews { data: self.exported_shape(name), ..type_views(name, &p.decls, &self.opts) };
                types.insert(name.to_string(), views.clone());
                exports.entry(name.to_string()).or_insert(ExportSig::Type { views });
                continue;
            }
            origins.insert(name.to_string(), (format!("{}#{name}", self.opts.file.as_deref().unwrap_or_default()), d.line()));
            let Some(s) = self.syms.here(env, name) else { continue };
            let x = match self.syms[s].kind {
                SymKind::Source => {
                    // what is written there is read with names of its own, given values below: no shared results
                    self.sharing.freeze(false);
                    let rows = self.exported_rows(s);
                    let fails = if self.syms[s].fails_t.is_some() { self.sym_fails(s).cls } else { IndexSet::new() };
                    // R-f-6 (2026-12-14): an importer calls what any write may leave there (`h.click := c => save`),
                    // so each write's value joins the summary at the path it writes; a function written is an updater:
                    // what it answers is stored. A key the checker cannot read is any key (`*`): every field.
                    let mut value = self.syms[s].value.clone().unwrap_or_default();
                    let init = if let Decl::Source { init, .. } = d { Some(init) } else { None };
                    let mut transfers = Vec::new();
                    for (w, we, wp) in self.syms[s].writes.clone() {
                        // Initial functions are stored as values. Only later writes apply them as updaters.
                        if wp.is_empty() && init.is_some_and(|i| std::ptr::eq(i, w)) {
                            value.join(self.value(w, we).public());
                            continue;
                        }
                        let before = if wp.is_empty() { init.unwrap_or(&OPAQUE) } else { &OPAQUE };
                        let (scope, results) = self.syms.written_results(w, we, before);
                        let path: Vec<String> = wp.into_iter().map(|k| k.unwrap_or_else(|| "*".into())).collect();
                        for (r, locals) in results {
                            let mut at = scope;
                            let mut parameter = None;
                            for (n, expr) in locals {
                                let region = self.reg(at);
                                let mut local = Sym::new(SymKind::Value, n, region, d.line() as i64);
                                local.val = Some((expr, if std::ptr::eq(expr, before) { env } else { at }));
                                at = self.syms.env(Some(at), region);
                                let id = self.syms.new_sym(local);
                                if path.is_empty() && std::ptr::eq(expr, before) { parameter = Some(id); }
                                self.syms.put(at, n.to_string(), id);
                            }
                            if let Some(id) = parameter { transfers.push((id, r, at)); }
                            join_written(&mut value, &path, self.value(r, at).public());
                        }
                    }
                    // Only grow rejection sets on known fields. An earlier event can
                    // change a field that another updater copies to a different slot.
                    loop {
                        let mut changed = false;
                        for &(id, r, scope) in &transfers {
                            self.syms.edit(id).val = None;
                            self.syms.edit(id).value = Some(value.clone());
                            changed |= moved_failures(&mut value, &self.value_of(r, scope));
                        }
                        if !changed { break; }
                    }
                    // C-3, O-4b (2026-12-18, follow-ups 2): and what it may hold, as far as calling it goes (`held_value`): a
                    // value given from elsewhere that its writes name (`f := () => h`, `h` an exported action's parameter) is
                    // opaque there
                    let held = self.held_value(s, &mut Inference { busy: [s].into_iter().collect(), ..Inference::default() });
                    if !held.empty() { value.join_with(held.public(), true); }
                    value.snapshot(false);
                    if let Some((x, scope)) = self.syms[s].expr { value.read_from(&self.value_of(x, scope)); }
                    self.sharing.freeze(true);
                    // what is local about it goes (a place its value is, `Value::localized` from a helper's answer), as ref/ does
                    ExportSig::Source { records: self.records(s), value: Box::new(value.public()), question: self.syms[s].question, rows: arr(rows), fails: arr(fails) }
                }
                SymKind::Eq => {
                    let rows = self.exported_rows(s);
                    let fails = if self.syms[s].fails_t.is_some() { self.sym_fails(s).cls } else { IndexSet::new() };
                    let value = self.syms[s].val.map(|(v, scope)| self.value(v, scope)).unwrap_or_default();
                    // E-5a (2026-12-14): an equation that reads nothing that changes (`export QueryClient = Client`, a JS
                    // module's class) never changes: its importers' peek of it keeps nothing
                    let fixed = self.syms[s].val.is_some_and(|(v, scope)| { let c = self.ch_expr(v, scope, ChMode::Out); !c.yes && c.deps.is_empty() });
                    ExportSig::Eq { records: self.records(s), rows: arr(rows), fails: arr(fails), io: self.syms[s].io || value.effect.is_some(), fixed, page: if fixed && !self.syms.constant_eq(s) { vec![name.to_string()] } else { vec![] }, value: Box::new(value.public()) }
                }
                SymKind::Fn => {
                    let mut rows = if self.syms[s].rows.is_some() { self.sym_rows(s) } else { IndexSet::new() };
                    if self.seeded_result(s) { rows.insert("seeded".into()); }
                    if self.constant(s) { rows.insert("fixed".into()); }
                    let fails = if self.syms[s].fails_t.is_some() { self.sym_fails(s).cls } else { IndexSet::new() };
                    let rejects = match self.syms[s].fn_tail {
                        Some((t, te)) => self.rejects(t, te, &mut HashSet::new()),
                        None => self.syms[s].rejects.clone().unwrap_or_default(),
                    };
                    let mut value = self.syms[s].value.as_deref().cloned().unwrap_or_default();
                    if let Some((v, scope)) = self.syms[s].fn_tail {
                        let summary = self.sharing.summary(s, &self.depth).filter(|_| !self.sharing.replaying()).unwrap_or_else(|| self.summary(v, scope, &mut Inference { busy: [s].into_iter().collect(), ..Inference::default() }, &[], Some(d)));
                        value.join(summary);
                    }
                    // Returning another setup's cleanup does not make the enclosing
                    // state or effects safe to instantiate without an owner.
                    if self.syms[s].instantiating && !self.syms[s].value.as_ref().is_some_and(|v| v.disposer) {
                        value.disposer = false;
                    }
                    let tparams = match d { Decl::Fn { tparams, .. } => tparams.clone(), _ => None };
                    let data = if value.empty() { vec![] } else { self.data_positions(s) };
                    // (2026-12-21) declared to answer data, a fixed type of its own: its importers read calls on the answer as built-ins
                    let answers_data = self.declared_data(s);
                    let (asks, updates) = self.exported_asked(s);
                    ExportSig::Fn { page: vec![], asks, updates, records: self.records(s), tparams, lists: self.exported_lists(s), needs: self.syms[s].needs.clone(), borrows: self.borrows(Consumer::Helper(s)), value: Box::new(value.shared(&|w, m| self.syms.origin_text(w, m).is_some()).public()), params: self.syms[s].params.clone().unwrap_or_default(), instantiating: self.syms[s].instantiating, rows: arr(rows), fails: arr(fails), rejects: arr(rejects), keeps: self.exported_keeps(s), relays: self.exported_relays(s), invokes: self.syms[s].sig_invokes.clone(), mutates: self.exported_mutates(s), accepts: self.drops.exported_accepts(d), answers: self.exported_answers(d), data, answers_data }
                }
                SymKind::Action => { let v = {
                    // C-3, O-4b (2026-12-18, follow-ups 2): and what it answers, as far as calling that goes
                    let mut v = self.released(d);
                    if let Some(a) = self.action_answer(s, &mut Inference::default()) { v.join(a); }
                    v.shared(&|w, m| self.syms.origin_text(w, m).is_some()).public()
                }; ExportSig::Action { lists: self.exported_lists(s), mutates: self.exported_mutates(s), data: if v.empty() { vec![] } else { self.data_positions(s) }, value: Box::new(v), writes: self.syms[s].sig_writes.clone(), stores: self.closed_stores(&self.stores_of(Keeper::S(s))), params: match d {
                    Decl::Action { params, optional_from, .. } => Some(params.iter().enumerate().map(|(i, n)| {
                        if optional_from.is_some_and(|first| i >= first) { format!("{n}?") } else { n.clone() }
                    }).collect()),
                    _ => None,
                }, keeps: self.exported_keeps(s), relays: self.exported_relays(s), invokes: self.syms[s].sig_invokes.clone(), awaits: self.syms[s].awaits, joins: self.syms[s].joins.clone(), strays: self.syms[s].strays, nowait: { let mut n = self.syms[s].nowait.clone(); n.sort(); n }, rejects: self.syms[s].rejects.iter().flatten().cloned().collect(), accepts: self.drops.exported_accepts(d), answers: self.exported_answers(d) } },
                SymKind::Server => {
                    let rejects = if self.syms[s].server_rejects.is_some() { self.sym_server_rejects(s) } else { IndexSet::new() };
                    let (asks, updates) = self.exported_asked(s);
                    ExportSig::Server { asks, updates, io: self.syms[s].io, params: self.syms[s].params.clone().unwrap_or_default().into_iter().map(|p| p.name).collect(), rejects: arr(rejects) }
                }
                SymKind::ErrClass => ExportSig::ErrClass { params: if let Decl::Error { params, .. } = d { params.clone() } else { vec![] } },
                SymKind::Comp => {
                    // MO-11j: a made component's summary is its wrapper's
                    let r = self.syms[s].exported_as.and_then(|w| self.syms[w].comp_region).or(self.syms[s].comp_region).unwrap();
                    let mut sig = self.comp_sig(r);
                    sig.made = self.syms[s].exported_as.is_some(); // a JS component
                    ExportSig::Comp { sig }
                }
                SymKind::Context => {
                    let c = self.syms[s].ctx.clone().unwrap();
                    let (rows, fails) = c.contract.clone().unwrap_or_default();
                    let ty = if let Decl::Context { ty, .. } = d { ty.as_ref().map(|t| ROW_WORDS.replace(t, "").to_string()) } else { None };
                    let value = match d {
                        Decl::Context { dflt: Some(v), .. } => self.value(v, env),
                        _ => Value::default(),
                    };
                    ExportSig::Context { value: Box::new(value.public()), key: c.key, source: c.source, dflt: c.dflt, rows: arr(rows), fails: arr(fails), ty }
                }
                _ => continue,
            };
            // (2026-12-15, soundness round) a signature's values are bounded there, not where the module reads them
            let mut x = x;
            if let ExportSig::Source { value, .. } | ExportSig::Eq { value, .. } | ExportSig::Fn { value, .. } | ExportSig::Context { value, .. } | ExportSig::Action { value, .. } = &mut x {
                **value = std::mem::take(&mut **value).exported();
                value.close_stores(&|xs| self.closed_stores(xs).into());
            }
            // C-3, O-4b (2026-12-18, follow-ups 3): the parameters declared as data say how to read what the value answers;
            // decided on the value as printed, so a value with nothing public carries no `data` row
            if let ExportSig::Fn { value, data, .. } | ExportSig::Action { value, data, .. } = &mut x {
                if value.empty() { data.clear(); }
            }
            if let ExportSig::Source { value, .. } | ExportSig::Eq { value, .. } | ExportSig::Fn { value, .. } | ExportSig::Context { value, .. } | ExportSig::Action { value, .. } = &mut x {
                value.any |= self.lookup(env, name).is_some_and(|s| self.name_untyped(s, 0));
            }
            if let (ExportSig::Eq { .. } | ExportSig::Fn { .. } | ExportSig::Action { .. } | ExportSig::Context { .. }, Some(s)) = (&x, self.lookup(env, name)) {
                let state = self.exported_state(s);
                // SF-3: a constant of the module is not in its state, and is its page's all the same
                if let ExportSig::Fn { page, instantiating: false, .. } = &mut x {
                    if state.as_ref().is_none_or(|s| s.sees.is_empty()) { page.extend(self.syms.reach(s, &mut reached).map(|(_, what)| what)); }
                }
                if let Some(state) = state { states.insert(name.to_string(), state); }
            }
            exports.insert(name.to_string(), x);
        }
        ModSig { file: self.opts.file.clone().unwrap_or_default(), exports, types, origins, states, links: vec![], cut: false }
    }

    pub(super) fn cycles(&mut self, decls: &'a [Decl], env: EId) {
        let mut eqs: IndexMap<&str, (&'a Expr, Option<&'a Expr>, i64)> = IndexMap::new();
        for d in decls {
            match d {
                // RG-2d: a row list reads its list too
                Decl::Eq { name, e, line, per_row, .. } => {
                    eqs.insert(name, (e, per_row.as_ref().map(|p| &p.xs), *line as i64));
                }
                Decl::Source { name, init, line, question: true, .. } => {
                    eqs.insert(name, (init, None, *line as i64));
                }
                _ => {}
            }
        }
        let mut color: HashMap<String, u8> = HashMap::new();
        let mut reported: HashSet<String> = HashSet::new();
        let names: Vec<&str> = eqs.keys().copied().collect();
        for n in names {
            self.visit_cycle(n, &[], &eqs, env, &mut color, &mut reported);
        }
    }
    fn visit_cycle(&mut self, n: &str, stack: &[String], eqs: &IndexMap<&str, (&'a Expr, Option<&'a Expr>, i64)>, env: EId, color: &mut HashMap<String, u8>, reported: &mut HashSet<String>) {
        if color.get(n) == Some(&2) {
            return;
        }
        if color.get(n) == Some(&1) {
            let at = stack.iter().position(|s| s == n).map(|i| i as i64).unwrap_or(-1);
            let from = if at < 0 { stack.len().saturating_sub(1) } else { at as usize };
            let mut cyc: Vec<String> = stack[from..].to_vec();
            cyc.push(n.to_string());
            let mut sorted = cyc.clone();
            sorted.sort();
            let key = sorted.join(",");
            if reported.insert(key) {
                self.line = eqs[n].2;
                self.err("CYCLE", "C-1", format!("instantaneous cycle: {} (break it with `pre`, C-2)", cyc.join(" → ")));
            }
            return;
        }
        color.insert(n.to_string(), 1);
        let mut names = names_of(eqs[n].0);
        if let Some(xs) = eqs[n].1 {
            names.extend(names_of(xs));
        }
        let region = self.reg(env);
        for m0 in names {
            if m0 == format!("pre:{}", n) {
                continue;
            }
            let m = strip_pre(&m0);
            if eqs.contains_key(m) && self.syms.here(env, m).is_some_and(|s| self.syms[s].region == region) {
                let mut st = stack.to_vec();
                st.push(n.to_string());
                self.visit_cycle(m, &st, eqs, env, color, reported);
            }
        }
        color.insert(n.to_string(), 2);
    }

    pub(super) fn decl(&mut self, d: &'a Decl, env: EId, ctx: Ctx) {
        let reactive = Ctx { in_fn: ctx.in_fn, carried: ctx.carried, ..Ctx::reactive() };
        // ST-4d (2026-11-22): the rows of a keyed list written out with two alike keys
        if let Decl::Source { name, init: e, key: Some(k), .. } | Decl::Eq { name, e, key: Some(k), .. } = d {
            if let Some(v) = duplicate_key(e, k) {
                self.err("DUPLICATE_KEY", "ST-4d", format!("{name} is keyed by {k}, and two of the rows written here have {k}: {v} — a key names one row: rows with one key share one identity, so one's state shows for both, or one is dropped. Give each row its own {k}"));
            }
        }
        match d {
            Decl::Import { fails, .. } => {
                if let Some(f) = fails {
                    for n in f {
                        self.err_class(n, env);
                    }
                }
            }
            Decl::TypeDecl { .. } => {}
            Decl::Error { params, msg, line, .. } => {
                if let Some(m) = msg {
                    let region = self.reg(env);
                    let inner = self.syms.env(Some(env), region);
                    for p in params {
                        self.syms.set_value(inner, p, *line as i64);
                    }
                    self.expr(m, inner, Ctx { in_fn: true, ..Ctx::reactive() }, None);
                }
            }
            Decl::Source { name, init, question, ty, .. } => {
                self.runs.owns_state(self.reg(env));
                self.confined.seed(self.syms.here(env, name.as_str()).unwrap(), init, env);
                if let Some(t) = ty { self.runs.declare(self.syms.here(env, name.as_str()).unwrap(), t.clone()); }
                self.sink(init, env, format!("written to {name}"));
                if d.exported() {
                    self.confined.leaves(Sink { target: None, e: None, names: vec![name.clone()], env, line: self.line, why: "exported, for importers to render elsewhere".into() });
                }
                if *question {
                    self.comp("question", env, Some(name.clone()), None, |c| c.expr(init, env, reactive, None));
                    self.row_check(name, ty.as_deref(), env);
                    return;
                }
                self.transient.seed(self.syms.here(env, name.as_str()).unwrap(), init);
                self.snapshot(init, env, Snapshot::Initial(name, d.span()));
                let c2 = Ctx { in_fn: ctx.in_fn, carried: ctx.carried, ..Ctx::reactive() };
                self.comp("seed", env, Some(name.clone()), None, |c| {
                    c.model.snap += 1;
                    c.expr(init, env, c2, None);
                });
            }
            Decl::Eq { name, e, deferred, key, ty, per_row, .. } => {
                let outer = env;
                // RG-2d: the list is read where x is computed; each row's call is checked in its row
                let env = match per_row {
                    Some(pr) => {
                        let xs = &pr.xs;
                        self.comp("memo", outer, Some(name.clone()), None, |c| c.expr(xs, outer, reactive, None));
                        self.keep(xs, outer);
                        let src = if let ExprKind::Id(n) = &xs.k { self.lookup(outer, n) } else { None };
                        if src.is_some_and(|s| self.syms[s].maps_records) || maps_into_records(xs) {
                            self.err("UNSTABLE_LIST_IDENTITY", "ST-4b", format!("{name} = for … in …: the rows are rebuilt as fresh records on every change — declare a key (`x key id = …`)"));
                        }
                        self.row_envs[&(d as *const Decl)]
                    }
                    None => env,
                };
                // A direct equation alias is checked at each use of the name.
                if let ExprKind::Member { o, .. } = &e.k {
                    if !d.exported() && self.prop_field(e, env).is_some() {
                        self.confined.prefix(e);
                        self.confined.prefix(o);
                    }
                }
                if let Some(made) = self.syms.here(outer, name.as_str()) {
                    // MO-11o: its component values are values, applied where a prop renders them
                    if let Some((args, cenv)) = self.syms[made].carried {
                        let by = match &e.k {
                            ExprKind::Call { f, .. } => match &f.k {
                                ExprKind::Id(n) => n.clone(),
                                _ => String::new(),
                            },
                            _ => String::new(),
                        };
                        let mut names = vec![];
                        let before = self.views.carried();
                        self.carried_values(args, cenv, true, &mut names);
                        self.views.carried_by(before, &by);
                    }
                    if self.syms[made].factory.is_some() {
                        self.factory_values(made);
                        // the call runs once, here: its failures and holds are a reader's
                        self.walk.reads(ReaderRec { region: self.reg(env), e, env, line: self.line });
                        if self.syms[made].renders {
                            // MO-11l: applied where it is bound; MO-11n: under a root of its own, nothing above the binding reaches them
                            let trees = self.factory_tree(made);
                            let at = if self.syms[made].renders_root {
                                let r = self.region(None, "root", false, None);
                                for k in self.syms[made].carries.clone() {
                                    self.regions.edit(r).provides.insert(k);
                                }
                                self.syms.env(Some(env), r)
                            } else {
                                env
                            };
                            for t in trees {
                                self.apply_tree(&t, Some(d.line()), at);
                            }
                        } else if d.exported() {
                            self.export_made(made, name, d.line() as i64);
                        }
                    }
                }
                // MO-11l: an export is a way out — its importers would render it under their own boundaries
                if d.exported() {
                    self.confined.leaves(Sink { target: None, e: None, names: vec![name.clone()], env, line: self.line, why: "exported, for importers to render elsewhere".into() });
                    // MO-10f: a signature carries an equation's rows, not its fields': an importer's `x.data` would be unseen
                    if let Some(h) = self.syms.here(outer, name.as_str()).and_then(|t| self.syms[t].held.first().cloned()) {
                        self.err("RESULT_AS_VALUE", "MO-10f", format!("{name} is a JS result whose fields hold or fail where each is read ({name}.{}), and a module's signature says nothing of a value's fields: export the field, `export {} = {name}.{}`, which carries its rows", h.0, h.0.rsplit('.').next().unwrap_or(""), h.0));
                    }
                }
                // MO-10f, MO-10i: an equation may give a result another name (`q = orig`, `r = q.result`)
                if matches!(e.k, ExprKind::Id(_) | ExprKind::Member { .. } | ExprKind::Index { .. }) {
                    self.confined.whole_here(e);
                }
                // MO-10i (2026-11-22): a closure bound here and given only to what hands it a draft is that callback
                if let Some(ps) = self.updater_positions(name, e, env) {
                    if let Some(made) = self.syms.here(outer, name.as_str()) {
                        self.syms.edit(made).updater = Some(ps);
                    }
                    if d.exported() {
                        self.err("DRAFT_ESCAPES", "MO-10i", format!("{name} is a draft callback: it is used only where it is given to the function that hands it a draft, in this module — an importer would call it with something that is no draft; export an action that calls the setter"));
                    }
                }
                if !*deferred && key.is_none() && matches!(e.k, ExprKind::Call { .. }) {
                    self.calls.binds(e);
                }
                // RG-4e: a name for a component, or for one of several
                if self.syms.here(outer, name).is_some_and(|s| self.names_component(s)) { self.component_here(e); }
                let kind = if *deferred {
                    "deferred"
                } else if key.is_some() {
                    "keyed"
                } else {
                    "memo"
                };
                if let ExprKind::Call { f, args, .. } = &e.k {
                    if let ExprKind::Id(fname) = &f.k {
                        if let Some(fs) = self.lookup(env, fname) {
                            if self.syms[fs].kind == SymKind::Fn && self.syms[fs].instantiating {
                                if let Some(pr) = per_row {
                                    self.runs.row_factory(&pr.xs, outer, self.line, fs);
                                } else {
                                    self.runs.owns_state(self.reg(env));
                                }
                                if self.sites.is_some() { self.note_site(fname, f.span, env); }
                                if self.syms[fs].foreign.is_none() || self.syms[fs].value.as_ref().is_some_and(|v| v.runs.iter().any(|r| !r.2.inert())) {
                                    self.later.push(Later::Callee { e, env, ctx: reactive, line: self.line });
                                }
                                self.call_marks(f, args, env);
                                self.mark_callbacks(args, fs, env);
                                self.callback_positions(f, args, env, Ctx::reactive()); // EF-7c (2026-12-14): a setup call's void callbacks too
                                if self.syms.unplaced_fn(fs) {
                                    self.unplaced(args, env, self.syms[fs].generated.clone()); // MO-11s
                                }
                                self.snapshot(e, env, Snapshot::Call(fs));
                                // MO-12b: a hook reads its context where it is called
                                let region = self.reg(env);
                                self.calls.site(region, fs, self.line, args, env);
                                let params = self.syms[fs].params.clone().unwrap_or_default();
                                for (i, a) in args.iter().enumerate() {
                                    if params.get(i).is_some_and(|p| p.r#ref) {
                                        self.keep(a, env); // E-5a: a ref argument is kept
                                    }
                                }
                                self.comp(kind, env, Some(name.clone()), None, |c| {
                                    c.model.call(Some(fs), "fn");
                                    for (i, a) in args.iter().enumerate() {
                                        let value = parameter(&params, i).is_some_and(|p| !p.r#ref);
                                        if value {
                                            c.model.snap += 1;
                                        }
                                        c.expr(a, env, reactive, None);
                                        if value {
                                            c.model.snap -= 1;
                                        }
                                    }
                                });
                                self.row_check(name, ty.as_deref(), env);
                                return;
                            }
                        }
                    }
                }
                self.comp(kind, env, Some(name.clone()), None, |c| c.expr(e, env, reactive, None));
                self.keep(e, env);
                self.row_check(name, ty.as_deref(), env);
            }
            Decl::Provide { name, e, .. } => {
                self.sink(e, env, format!("provided as {name}, for the components below to render"));
                self.comp("provide", env, Some(name.clone()), None, |c| c.expr(e, env, reactive, None));
                self.keep(e, env);
                let Some(c) = self.ctx_of(name, env) else { return };
                let info = self.syms[c].ctx.clone().unwrap();
                let region = self.reg(env);
                self.regions.edit(region).provides.insert(info.key.clone());
                self.walk.provides(Provision { of: Some(c), dflt: false, line: self.line, key: info.key.clone(), e, env });
                if let Some(contract) = info.contract {
                    let line = self.line;
                    self.later.push(Later::Provide { name: name.clone(), e, env, line, contract });
                }
            }
            Decl::Context { name, dflt, .. } => {
                if let Some(dflt) = dflt {
                    self.comp("default", env, Some(name.clone()), None, |c| c.expr(dflt, env, reactive, None));
                    self.keep(dflt, env);
                }
            }
            Decl::Effect { inputs, body, line, .. } => {
                self.runs.owns_state(self.reg(env));
                for i in inputs {
                    self.walk.effect_in(ReaderRec { region: self.reg(env), e: i, env, line: *line as i64 });
                }
                self.comp("effect", env, None, None, |c| {
                    for i in inputs {
                        c.expr(i, env, reactive, None);
                    }
                    c.comp("apply", env, None, None, |c| {
                        let region = c.reg(env);
                        let inner = c.syms.env(Some(env), region);
                        // MO-10k: `$n` is the value of the n-th input
                        for (n, i) in inputs.iter().enumerate() {
                            let mut v = Sym::new(SymKind::Value, &format!("${n}"), region, c.line);
                            v.srcs.push((i, env));
                            let v = c.syms.new_sym(v);
                            c.syms.put(inner, format!("${n}"), v);
                        }
                        c.stmts(body, inner, Ctx { apply: true, ..Ctx::imperative() });
                        // EF-5b: a cleanup written `() => { stop }` answers a record, and the effect discards it
                        let line0 = c.line;
                        for (i, st) in body.iter().enumerate() {
                            let f = match &st.k {
                                StmtKind::Return(Some(f)) => f,
                                StmtKind::Expr(f) if i + 1 == body.len() => f,
                                _ => continue,
                            };
                            c.line = st.line as i64;
                            c.named_record(f, inner, "the effect's cleanup");
                        }
                        c.line = line0;
                    });
                    c.run_checks(body, false, &[], false, env);
                });
                // EF-3a (2026-12-13): an apply block runs to its end in one go; it does not suspend
                if let Some(w) = first_await(body) {
                    let line0 = self.line;
                    self.line = w.line as i64;
                    self.err("AWAIT_IN_EFFECT", "EF-3a", "an effect's apply block does not suspend: an `await` among its statements is not waited for, and the answers of two runs could land in either order — ask in an equation, `v = await f(x)` (asked again when x changes, a stale answer dropped), or launch an action from the block, `effect (x) { load($0) }` with `action load(x) { let v = await f(x); … }`, where a later run's answer wins".into());
                    self.line = line0;
                }
                let own = self.own_source_writes(inputs, body, env);
                self.note_apply(&own, inputs, env);
                self.relay_writes(inputs, body, env, &own);
            }
            Decl::Action { name, params, ptypes, body, line, rejects, .. } => {
                let region = self.reg(env);
                let inner = self.syms.env(Some(env), region);
                let me = self.lookup(env, name);
                for (j, p) in params.iter().enumerate() {
                    self.syms.set_value(inner, p, *line as i64);
                    let ps = self.syms.here(inner, p.as_str()).unwrap();
                    self.syms.edit(ps).param_of = me; // MO-10k
                    self.syms.edit(ps).param_ix = Some(j); // O-4a
                    if let Some(Some(t)) = ptypes.get(j) { self.runs.declare(ps, t.clone()); }
                }
                if d.exported() {
                    self.confined.leaves(Sink { target: None, e: None, names: vec![name.clone()], env, line: self.line, why: "what an exported action returns, for importers to render elsewhere".into() });
                }
                if let Some(id) = me { self.frames.enter(Frame::Fn(id)); }
                self.comp("action", env, Some(name.clone()), None, |c| c.stmts(body, inner, Ctx { in_action: true, ..Ctx::imperative() }));
                if me.is_some() { self.frames.leave(); }
                let rejects = rejects.as_ref().map(|r| if r.iter().any(|c| c == "Error") { Catch::All } else { self.syms.catches(&Some(r.clone()), env) });
                self.walk.acts(ActionRec { name: name.clone(), body, env: inner, line: *line as i64, rejects });
                // O-3 (2026-12-12): a local action is a closure over what its body names
                if let Some(me) = me.filter(|_| self.regions[region].depth > 0) {
                    let mut names = IndexSet::new();
                    free_names_stmts(body, &params.iter().cloned().collect(), &mut names);
                    let caps = self.syms.named_captures(&names, env);
                    self.syms.edit(me).captures = caps;
                }
                let ptypes: Vec<Option<String>> = ptypes.iter().map(|t| t.as_ref().map(|t| if self.scalar_aliases.contains(t.trim()) { "string".to_string() } else { t.clone() })).collect();
                self.run_checks_with(body, true, params, false, ptypes, Some(inner), inner, me, None);
            }
            Decl::Server { name, params, body, line, .. } => {
                let region = self.reg(env);
                let inner = self.syms.env(Some(env), region);
                for p in params {
                    self.syms.set_value(inner, p, *line as i64);
                }
                self.comp("server", env, Some(name.clone()), None, |c| c.stmts(body, inner, Ctx { server: true, ..Ctx::imperative() }));
                let s = self.lookup(env, name).unwrap();
                self.syms.edit(s).server_rejects = Some(ServerRejects::Body { body, env: inner, cache: None });
            }
            Decl::Fn { name, params, decls, tail, line, .. } => {
                let region = self.reg(env);
                let r = if !decls.is_empty() || reads_context(tail) { self.region(Some(region), "fn", false, Some(name.clone())) } else { region };
                let inner = self.syms.env(Some(env), r);
                let me = self.lookup(env, name);
                if r != region {
                    if let Some(s) = me { self.calls.of_fn(r, s); }
                }
                for (j, p) in params.iter().enumerate() {
                    if p.r#ref {
                        let mut s = Sym::new(SymKind::Eq, &p.name, r, *line as i64);
                        s.param = true;
                        s.param_of = me; // MO-10k
                        s.param_ix = Some(j);
                        self.bind(inner, &p.name, s);
                    } else {
                        let mut s = Sym::new(SymKind::Value, &p.name, r, *line as i64);
                        s.param = true;
                        s.param_of = me;
                        s.param_ix = Some(j);
                        let s = self.syms.new_sym(s);
                        self.syms.put(inner, p.name.clone(), s);
                    }
                }
                if d.exported() {
                    self.confined.leaves(Sink { target: None, e: None, names: vec![name.clone()], env, line: self.line, why: "what an exported fn gives, for importers to render elsewhere".into() });
                }
                self.calls.returned_arrows(tail);
                let frame = self.lookup(env, name).map(Frame::Fn);
                if let Some(f) = frame { self.frames.enter(f); }
                // an instantiating fn's equations are its caller's: they compute, whoever calls it
                let ctx = Ctx { in_fn: true, carried: !me.is_some_and(|s| self.syms[s].instantiating), ..Ctx::reactive() };
                self.comp("fn", env, Some(name.clone()), None, |c| {
                    c.block(decls, &[], inner, ctx);
                    c.expr(tail, inner, ctx, None);
                });
                if frame.is_some() { self.frames.leave(); }
                let s = self.lookup(env, name).unwrap();
                // G4: `handler` claims the fn calls that callback only outside any computation, which lets a caller's closure
                // write. The claim holds only where the body's own summary runs no such callback in its computation; else
                // it is refused and callers stay checked as without it.
                let marks = crate::ty::marked(&params.iter().map(|p| p.ty.clone()).collect::<Vec<_>>(), "handler");
                if !marks.is_empty() {
                    let value = self.summary(tail, inner, &mut Inference { busy: [s].into_iter().collect(), ..Inference::default() }, &[], Some(d));
                    let (proven, refused) = proven_handlers(marks, &value);
                    for (at, host) in refused {
                        if host {
                            self.err("HANDLER_NOT_PROVEN", "MO-10m", format!("fn {} declares `handler` on {}, but its body hands it to a JavaScript position typed `any`, `unknown`, a type parameter or another type that shows no callback: the host may call it inside a computation, where a caller's writes would run in tracked scope — hand it from an action, give that position a callback type in the host's `.d.rx` (with `handler` where the host calls it later), or drop the word", name, at));
                        } else {
                            self.err("HANDLER_NOT_PROVEN", "MO-10g", format!("fn {} declares `handler` on {}, but its body calls it inside a computation: a caller's writes there would run in tracked scope — call it from an action, or drop the word", name, at));
                        }
                    }
                    self.syms.edit(s).cbs = proven;
                }
                let sym = &mut self.syms.edit(s);
                sym.fn_tail = Some((tail, inner));
                sym.fails_t = Some(FailsT::Expr { e: tail, env: inner, cache: None, kept: None, busy: false, also: None });
                sym.rows = Some(RowsT::Expr { e: tail, env: inner, cache: None, busy: false, also: None });
                // O-3 (2026-12-12): a local fn is a closure over what it names from outside: in its result, and (one that
                // declares state, 2026-12-13) in its own declarations
                if self.regions[region].depth > 0 {
                    let mut names = IndexSet::new();
                    free_names_decls(decls, tail, &params.iter().map(|p| p.name.clone()).collect(), &mut names);
                    let caps = self.syms.named_captures(&names, env);
                    self.syms.edit(s).captures = caps;
                }
            }
            Decl::Component { name, props, decls, view, line, no_props, props_type, .. } => {
                let s = self.lookup(env, name).unwrap();
                let r = self.syms[s].comp_region.unwrap();
                let inner = self.syms.env(Some(env), r);
                let mut ps = Sym::new(SymKind::Props, props, r, *line as i64);
                // MO-10f (2026-11-22): a prop whose type is a record with field rows (`query: { data: pending fails(Error)
                // T }`) is read as a JS result with those fields is: a field at a time, each held field's read checked
                let held = &self.contracts[r].held;
                if !held.is_empty() {
                    ps.held = held.clone();
                    ps.ret_ty = props_type.as_deref().map(|t| field_rows(t).0);
                }
                if *no_props {
                    ps.no_props = Some(name.clone());
                }
                self.bind(inner, props, ps);
                self.syms.edit(s).comp_env = Some(inner);
                self.block(decls, view, inner, Ctx::reactive());
                self.later.push(Later::Content { ms: view, env: inner, anc: vec![] });
            }
        }
    }
    /// R-f-1: a name in a catch, a boundary or an import's `fails` must be an error class.
    pub(super) fn err_class(&mut self, n: &str, env: EId) {
        if n == "Error" || n == "Panic" {
            return;
        }
        let ok = self.lookup(env, n).is_some_and(|s| matches!(self.syms[s].kind, SymKind::ErrClass | SymKind::Import));
        if !ok {
            self.err("NOT_AN_ERROR_CLASS", "R-f-1", format!("{} is not an error class (declare it: `error {}(…)`)", n, n));
        }
    }
}
impl<'a> Names<'a> {
    /// 12 SF-1: a server fn is io when its body calls io — JS declared io, `log`, or another server fn that is.
    fn server_io(&mut self, decls: &'a [Decl], env: EId) {
        let mut servers: Vec<(&str, &[String], &[Stmt])> = vec![];
        for d in decls {
            match d {
                Decl::Server { name, params, body, .. } => servers.push((name, params, body)),
                Decl::Eq { name, e, .. } => {
                    if let Some(Expr { k: ExprKind::ServerFn { params, body, .. }, .. }) = unwrap_server(e) {
                        servers.push((name, params, body));
                    }
                }
                _ => {}
            }
        }
        let mut changed = true;
        while changed {
            changed = false;
            for (name, params, body) in &servers {
                let s = self.here(env, name).unwrap();
                if self[s].io {
                    continue;
                }
                let mut calls = vec![];
                for st in body.iter() {
                    calls_in(Node::S(st), &mut calls);
                }
                let hit = calls.into_iter().find(|n| {
                    !params.contains(n)
                        && if n == "log" {
                            self.lookup(env, n).is_none()
                        } else {
                            self.lookup(env, n).is_some_and(|t| self[t].io)
                        }
                });
                if let Some(h) = hit {
                    self.edit(s).io = true;
                    self.edit(s).io_via = Some(format!("{}(…)", h));
                    changed = true;
                }
            }
        }
    }
}
