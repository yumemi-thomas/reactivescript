//! Values the checker confines: a draft, a borrowed or kept value, and what is made of it (MO-10k).

use super::*;

/// Values that may not travel (MO-10f, MO-10i, MO-10k, MO-11l): where each is written whole, and the places it may leave
/// through, decided after the walk.
#[derive(Default)]
pub(super) struct Confined<'a> {
    /// MO-10k: memo of `tainted` (absent while a name is being decided)
    memo: HashMap<(Taint, SId), Option<SId>>,
    busy: HashSet<(Taint, SId)>,
    cut: usize,
    /// Provisional negatives in just the current outer renders search.
    failed: FxHashMap<SId, Vec<SId>>,
    /// CP-9b: how many names `tainted` is deciding, one inside another
    depth: usize,
    /// MO-11l: the places a `renders` value may leave through, decided after the walk
    operations: HashMap<Consumer, IndexMap<String, Vec<PropUse>>>,
    prefixes: HashSet<*const Expr>,
    commands: HashSet<*const Expr>,
    seeds: Vec<(SId, &'a Expr, EId)>,
    sinks: Vec<Sink<'a>>,
    /// MO-10f, MO-10i: expressions written where a result with held fields, or one with draft parts, may stand whole:
    /// the object of a field read, an alias's value, an operand of a comparison, a condition
    whole_ok: HashSet<*const Expr>,
    /// MO-10i: names written as what a call calls
    callee_ids: HashSet<*const Expr>,
}
impl<'a> Confined<'a> {
    // Independent branches may have failed in this search. When they
    // don't all fit, bound just the reachable part. Settled names and
    // open ancestors cost no frame. The latter can change on every hit.
    fn fits(&self, s: SId) -> bool {
        if !self.failed.contains_key(&s) { return false; }
        if self.depth + self.failed.len() <= INFER_LIMIT { return true; }
        let mut seen = FxHashSet::default();
        let mut pending = vec![s];
        while let Some(id) = pending.pop() {
            if self.busy.contains(&(Taint::Renders, id)) || !seen.insert(id) { continue; }
            if self.depth + seen.len() > INFER_LIMIT { return false; }
            if let Some(edges) = self.failed.get(&id) {
                pending.extend(edges.iter().copied());
            }
        }
        true
    }
    /// The object of a field read: its own use is judged with the field's.
    pub(super) fn prefix(&mut self, e: &Expr) {
        self.prefixes.insert(e);
    }
    pub(super) fn command(&mut self, e: &Expr) {
        self.commands.insert(e);
    }
    /// A value with parts that hold, or drafts, may stand whole here.
    pub(super) fn whole_here(&mut self, e: &Expr) {
        self.whole_ok.insert(e);
    }
    pub(super) fn is_callee(&self, e: &Expr) -> bool {
        self.callee_ids.contains(&(e as *const Expr))
    }
    /// A source's first value, asked once the module is walked.
    pub(super) fn seed(&mut self, s: SId, init: &'a Expr, env: EId) {
        self.seeds.push((s, init, env));
    }
    pub(super) fn take_seeds(&mut self) -> Vec<(SId, &'a Expr, EId)> {
        std::mem::take(&mut self.seeds)
    }
    pub(super) fn leaves(&mut self, s: Sink<'a>) {
        self.sinks.push(s);
    }
    /// A prop of component `r` is given on as `attr` of `child`.
    pub(super) fn forwards(&mut self, r: RId, prop: String, child: RId, attr: String) {
        self.operations.entry(Consumer::Component(r)).or_default().entry(prop).or_default().push(PropUse::Forward(Consumer::Component(child), attr));
    }
}

impl<'a> Checker<'a> {
    /// MO-10k: whether `e`'s value may be, or hold, a value of kind `k`: the first name it mentions that may, and the
    /// binding that value was made at.
    pub(super) fn gives(&mut self, e: &Expr, env: EId, k: Taint) -> Option<(String, SId)> {
        for n in self.syms.flow_names(e, env) {
            if let Some(s) = self.lookup(env, &n) {
                if let Some(root) = self.tainted(s, k) {
                    return Some((n, root));
                }
            }
        }
        None
    }
    /// MO-10k: a name may be, or hold, a value of kind `k` when it is bound to one (`taint_root`), or to an expression
    /// that mentions a name that may (`flows`): an equation's or a local's value, the list a row or a loop variable goes
    /// through, the arguments a parameter may be given, what an `.rx` fn or an action of this module returns. A name
    /// whose value comes from where the checker cannot look — a prop, a parameter of a function passed as a value, a
    /// source, an import — is not one: the checks keep such values from getting there (MO-11l's sinks). A least fixpoint:
    /// a name being decided adds nothing, and an answer found short of one is not kept.
    pub(super) fn tainted(&mut self, s: SId, k: Taint) -> Option<SId> {
        #[cfg(test)]
        super::tests::TAINT.set(super::tests::TAINT.get() + 1);
        if let Some(m) = self.confined.memo.get(&(k, s)) {
            return *m;
        }
        // Only renders has the complete call graph. Before the first witness,
        // a failed search followed every edge to a settled negative, another
        // failure or a still-open ancestor. Repeating it can only cut again.
        // At most one more frame per failed name could be open at once.
        // Otherwise descend normally to preserve the first CP-9b refusal.
        if k == Taint::Renders && self.confined.fits(s) {
            self.confined.cut += 1;
            return None;
        }
        if !self.confined.busy.insert((k, s)) {
            self.confined.cut += 1;
            return None;
        }
        let cut = self.confined.cut;
        // CP-9b (2026-12-18): a name decided through the names it is made of, one inside another (a chain of 10000 fns
        // overflowed the editor's stack here). Its own count, beside the inferences': a name's taint is decided apart
        // from what it is inferred to be.
        let at = self.syms[s].expr.or(self.syms[s].fn_tail).or(self.syms[s].val).map_or(&OPAQUE, |(e, _)| e);
        if self.depth.cut_at().is_some() || self.confined.depth >= INFER_LIMIT {
            self.depth.cut(at as *const Expr);
            self.confined.busy.remove(&(k, s));
            self.confined.cut += 1;
            return None;
        }
        self.confined.depth += 1;
        let mut edges = vec![];
        let r = self.tainted_of(s, k, &mut edges);
        self.confined.depth -= 1;
        self.confined.busy.remove(&(k, s));
        if r.is_some() || self.confined.cut == cut {
            self.confined.memo.insert((k, s), r);
        } else if k == Taint::Renders {
            self.confined.failed.insert(s, edges);
        }
        if self.confined.depth == 0 { self.confined.failed.clear(); }
        r
    }
    fn tainted_of(&mut self, s: SId, k: Taint, edges: &mut Vec<SId>) -> Option<SId> {
        if self.syms.taint_root(s, k) {
            return Some(s);
        }
        let mut from: Vec<(&'a Expr, EId)> = vec![];
        from.extend(self.syms[s].val);
        from.extend(self.syms[s].row_of);
        from.extend(self.syms[s].srcs.iter().copied());
        // a parameter of a named closure, fn or action: every argument its calls pass. Known once the module is walked,
        // which is when MO-11l asks; E-10 and E-5a ask while walking, and take a call given an instance as a read of it
        if k == Taint::Renders {
            let owner = self.syms[s].param_of.or_else(|| self.syms[s].of_fn.and_then(|p| self.closures.owner(p)));
            if let Some(f) = owner {
                from.extend(self.syms[f].call_args.iter().map(|&(a, env, _)| (a, env)));
            }
        }
        let mut visit = |c: &mut Self, n: &str, env| {
            let t = c.lookup(env, n)?;
            let result = c.tainted(t, k);
            if k == Taint::Renders && !c.confined.memo.contains_key(&(k, t)) { edges.push(t); }
            result
        };
        for (e, env) in from {
            for n in self.syms.flow_names(e, env) {
                if let Some(r) = visit(self, &n, env) { return Some(r); }
            }
        }
        if let Some((names, env)) = self.syms[s].ret_flows.clone() {
            for n in names {
                if let Some(r) = visit(self, &n, env) { return Some(r); }
            }
        }
        None
    }
    // MO-11l. Record maximal paths, keeping calls distinct from reading a method.
    // A bare prop or a computed key prevents a proof for that input.
    pub(super) fn record_operation(&mut self, e: &'a Expr, env: EId) {
        if self.confined.prefixes.contains(&(e as *const Expr)) { return; }
        let mut steps = vec![];
        let mut x = e;
        loop {
            match &x.k {
                ExprKind::Call { f, .. } => {
                    let command = std::ptr::eq(x, e) && self.confined.commands.contains(&(e as *const Expr));
                    steps.push(if command { "!" } else { "()" }.to_string());
                    x = f;
                }
                ExprKind::Member { o, p, .. } => { steps.push(format!(".{p}")); x = o; }
                ExprKind::Index { o, i, .. } => {
                    steps.push(lit_key(i).map_or_else(|| "*".into(), |k| format!(".{k}")));
                    x = o;
                }
                _ => break,
            }
            self.confined.prefixes.insert(x as *const Expr);
        }
        let name = match &x.k {
            ExprKind::Id(n) | ExprKind::Pre { name: n, .. } => n,
            _ => return,
        };
        let Some(s) = self.lookup(env, name).map(|id| &self.syms[id]) else { return };
        let (consumer, prop) = match s.kind {
            _ if s.param && s.param_of.is_some() => {
                if self.closures.inside().is_some() { steps.clear(); }
                (Consumer::Helper(s.param_of.unwrap()), name.clone())
            }
            SymKind::Props => (Consumer::Component(s.region), steps.pop().as_deref().and_then(|k| k.strip_prefix('.')).unwrap_or("*").to_string()),
            SymKind::Eq => match s.val.and_then(|(v, scope)| self.prop_field(v, scope)) {
                Some((r, key)) => (Consumer::Component(r), key),
                None => return,
            },
            _ => return,
        };
        if steps.iter().any(|k| k == "*") || matches!(x.k, ExprKind::Pre { .. }) { steps.clear(); }
        steps.reverse();
        self.confined.operations.entry(consumer).or_default().entry(prop).or_default().push(PropUse::Steps(steps));
    }

    // Resolve forwarding once per component/prop pair, including recursive applications.
    pub(super) fn borrows(&self, comp: Consumer) -> Vec<Vec<String>> {
        let imported = |c| match c {
            Consumer::Component(r) => self.regions[r].sig.as_ref().map(|sig| &sig.borrows),
            Consumer::Helper(s) => self.syms[s].borrows.as_ref(),
        };
        if let Some(paths) = imported(comp) { return paths.clone(); }
        let mut out = vec![];
        // CP-9b (2026-12-18, cost): a reading cut at the limit claims nothing (its importers are refused at the import), so
        // no forward chain is followed: each exported fn of a chain of n forwarding to the next followed the rest of it,
        // n²/2 steps — 6.4 s for a 10,000-fn chain already refused
        if self.depth.cut_at().is_some() { return out; }
        let Some(fields) = self.confined.operations.get(&comp) else { return out };
        'field: for field in fields.keys() {
            let mut queue = IndexSet::from([(comp, field.clone())]);
            let mut paths = IndexSet::new();
            let mut i = 0;
            while let Some((r, key)) = queue.get_index(i).cloned() {
                i += 1;
                if let Some(ops) = imported(r) {
                    let mut used = false;
                    for p in ops.iter().filter(|p| p[0] == key) {
                        if matches!(comp, Consumer::Component(_)) && p[1] == "()" { continue 'field; }
                        used = true;
                        paths.insert(p[1..].to_vec());
                    }
                    if !used { continue 'field; }
                    continue;
                }
                let Some(inputs) = self.confined.operations.get(&r) else { continue 'field };
                if inputs.contains_key("*") { continue 'field; }
                let Some(uses) = inputs.get(&key) else { continue 'field };
                for op in uses {
                    match op {
                        PropUse::Forward(child, name) => { queue.insert((*child, name.clone())); }
                        PropUse::Steps(p) if p.first().is_some_and(|k| k.starts_with('.') || (matches!(comp, Consumer::Helper(_)) && k == "()")) => { paths.insert(p.clone()); }
                        _ => continue 'field,
                    }
                }
            }
            for mut p in paths {
                p.insert(0, field.clone());
                out.push(p);
            }
        }
        out
    }

    // Replay the child's operations against the producer's declaration at this application.
    fn borrow_failure(&self, e: &Expr, env: EId, comp: RId, field: &str) -> Option<String> {
        let opaque = || "the child may keep or render part of the value".to_string();
        let Some(ty) = self.syms.decl_ty(e, env, 0) else { return Some(opaque()) };
        let mut used = false;
        for path in self.borrows(Consumer::Component(comp)).iter().filter(|p| p[0] == field) {
            used = true;
            let mut t = ty.clone();
            let name = || field.to_string() + &path[1..].iter().map(|k| if k == "!" { "()" } else { k.as_str() }).collect::<String>();
            for k in &path[1..] {
                let step = if let Some(key) = k.strip_prefix('.') { TStep::Field(key.into()) } else { TStep::Call };
                let Some(next) = ty_step(&t, &step) else {
                    return Some(format!("the library declaration does not describe {}", name()));
                };
                t = next;
            }
            if !ty_scalar(&t) { return Some(format!("{} may carry components", name())); }
            if ty_members(&t, false).iter().any(|m| m == "void") && !path.last().is_some_and(|k| k == "!") {
                return Some(format!("call {} as a statement inside a handler or action", name()));
            }
        }
        (!used).then(opaque)
    }
    /// MO-11l (ruled 2026-11-22): bare `renders` checks the components a call is given where its result is bound, so
    /// that result, and anything that may hold a part of it, stays in the region it is bound in. It leaves through a
    /// component's prop, a provision, an export, a source, a thrown value, or an argument of a call that may keep it:
    /// each is recorded here and decided once the module is walked (`renders_sinks`).
    pub(super) fn sink(&mut self, e: &'a Expr, env: EId, why: String) {
        self.confined.sinks.push(Sink { target: None, e: Some(e), names: vec![], env, line: self.line, why });
    }
    pub(super) fn renders_sinks(&mut self) {
        for sk in std::mem::take(&mut self.confined.sinks) {
            let hit = match sk.e {
                Some(e) => self.gives(e, sk.env, Taint::Renders),
                None => sk.names.iter().find_map(|n| self.lookup(sk.env, n).and_then(|t| self.tainted(t, Taint::Renders)).map(|r| (n.clone(), r))),
            };
            if let Some((n, root)) = hit {
                if let (Some(e), Some((comp, field))) = (sk.e, sk.target) {
                    let Some(reason) = self.borrow_failure(e, sk.env, comp, field) else { continue };
                    self.line = sk.line;
                    let name = &self.syms[root].name;
                    self.err("RENDERS_ESCAPES", "MO-11l", format!("{name} is {}, but {reason}. Pass a declared scalar or a handler instead, or render the components where {name} is bound", sk.why));
                    continue;
                }
                self.line = sk.line;
                let root = self.syms[root].name.clone();
                self.renders_escape_msg(&n, &root, &sk.why);
            }
        }
    }
    fn renders_escape_msg(&mut self, n: &str, root: &str, why: &str) {
        let what = if n == root { format!("{n} holds components `renders` checked where {n} is bound") } else { format!("{n} may hold a part of {root}, whose components `renders` checked where {root} is bound") };
        self.err("RENDERS_ESCAPES", "MO-11l", format!("{what}, and here it is {why}: render it in the view where {root} is bound — what leaves that view is a primitive made of it (`str(…)`, a template, arithmetic, a comparison, `len(…)`) — or declare the library `renders(later)` with a prop that `renders` it (MO-11o), or `renders(root, …)` if it mounts them under a root of its own (MO-11n)"));
    }
    /// MO-10i (ruled 2026-11-22): a library's draft is a place, not a value. Its name stands only in the callback it is
    /// the parameter of: a closure made inside may run after the library has taken the draft back, so it may not name
    /// it — except a draft path's updater, which is applied where it is written.
    pub(super) fn draft_here(&mut self, s: SId, name: &str) {
        if let Some(own) = self.syms[s].draft_fn {
            if self.closures.inside() != Some(own) {
                self.err("DRAFT_ESCAPES", "MO-10i", format!("{name} is a library's draft, its callback's only while that call runs: a closure made inside the callback may run after the library has taken it back — use {name} in the callback itself (a loop is `for (const x of xs) {{ … }}`), or read what the closure needs into a local first (a read of a draft is a copy)"));
            }
        }
    }
    /// MO-10f (closed 2026-11-22): the operations of a result with held fields are its declared fields. `e` reads a
    /// member of one, or of a record of held fields below it.
    pub(super) fn held_member(&mut self, e: &'a Expr, env: EId) {
        let Some((root, path)) = field_path(e) else { return };
        let Some(t) = self.lookup(env, root) else { return };
        if self.syms[t].held.is_empty() {
            return;
        }
        // MO-10f (closed 2026-11-22): what is read from a result with held fields, or from a record of them below it, is
        // a field its declaration names. Anything else — a method every object inherits (`valueOf`, `toJSON`), a field
        // the declaration does not have — is not an operation of the result: what it answers may be the result itself.
        // A key the checker cannot name reads some field, and is not called
        if !path.is_empty() {
            let obj = &path[..path.len() - 1];
            let below = |key: &str| {
                let segs: Vec<&str> = key.split('.').collect();
                segs.len() > obj.len() && segs.iter().zip(obj).all(|(a, b)| b.as_deref().is_none_or(|b| b == *a))
            };
            if obj.iter().all(|x| x.is_some()) && self.syms[t].held.iter().any(|h| below(&h.0)) {
                let mut ty = self.syms[t].ret_ty.clone();
                for seg in obj.iter().flatten() {
                    ty = ty.and_then(|x| ty_step(&x, &TStep::Field(seg.clone())));
                }
                let fields = ty.as_deref().and_then(ty_fields);
                let whole = match &e.k {
                    ExprKind::Member { o, .. } | ExprKind::Index { o, .. } => show(o),
                    _ => root.to_string(),
                };
                match (path.last().unwrap(), fields) {
                    (Some(k), Some(fs)) if !fs.iter().any(|f| &f.0 == k) => {
                        let names = fs.iter().map(|f| f.0.clone()).collect::<Vec<_>>().join(", ");
                        self.err("RESULT_AS_VALUE", "MO-10f", format!("{whole}.{k} is not a field {whole}'s declaration names ({names}): {whole} is a JS result whose fields hold or fail where each is read, so what is read from it is one of those fields — a method every object has (`valueOf`, `toJSON`, `toString`) may answer the result itself, and a field the declaration leaves out has no rows; declare the field in the `.d.rx`"));
                    }
                    (None, _) if self.confined.callee_ids.contains(&(e as *const Expr)) => {
                        self.err("RESULT_AS_VALUE", "MO-10f", format!("{} is called, and its key is not one the checker can name: {whole} is a JS result whose fields hold or fail where each is read, and a method every object has (`valueOf`) may answer the result itself — call a field its declaration names, `{whole}.refetch()`", show(e)));
                    }
                    _ => {}
                }
            }
        }
    }
    /// MO-10f, MO-10i (ruled 2026-11-22): a JS result whose fields hold or fail, or whose parts take drafts, is read a
    /// part at a time: its name, and a path to a record of such fields, stand only where a part is read from them (the
    /// object of `.` or `[…]`), where an equation gives them another name, or where they are compared or tested. So
    /// every read of a held field is a path the checker sees, and every draft callback is written at its setter's call.
    pub(super) fn whole_use(&mut self, e: &'a Expr, env: EId) {
        if self.confined.whole_ok.contains(&(e as *const Expr)) {
            return;
        }
        let (root, path): (&str, Vec<Option<String>>) = match &e.k {
            ExprKind::Id(n) => (n.as_str(), vec![]),
            _ => match field_path(e) {
                Some(x) => x,
                None => return,
            },
        };
        let Some(t) = self.lookup(env, root) else { return };
        if matches!(self.syms[t].kind, SymKind::Eq | SymKind::Source | SymKind::Value) {
            self.later.push(Later::FactoryRead { e, env, line: self.line });
        }
        let under = |key: &str| {
            let segs: Vec<&str> = key.split('.').collect();
            segs.len() > path.len() && segs.iter().zip(&path).all(|(a, b)| b.as_deref().is_none_or(|b| b == *a))
        };
        if let Some(h) = self.syms[t].held.iter().find(|h| under(&h.0)) {
            let field = h.0.split('.').nth(path.len()).unwrap_or("").to_string();
            let what = show(e);
            self.err("RESULT_AS_VALUE", "MO-10f", format!("{what} is a JS result whose fields hold or fail where each is read ({what}.{field}), so it is read a field at a time: it is not passed, stored, returned, spread or shown whole — read the field here (`{what}.{field}`) and pass that, which carries its rows; another name for it is an equation, `q = {what}`"));
        } else if path.is_empty() && self.syms[t].kind != SymKind::Fn && self.syms[t].kind != SymKind::Import && !self.syms[t].part_drafts.is_empty() {
            let part = self.syms[t].part_drafts[0].0.clone();
            let part = if part.parse::<usize>().is_ok() { format!("{root}[{part}]") } else { format!("{root}.{part}") };
            self.err("DRAFT_ESCAPES", "MO-10i", format!("{root} holds a function that hands its callback a library's draft ({part}): it is called where it is bound from, `{part}((d) => {{ … }})`, and not passed or stored whole — a function that travels would be given a callback the checker cannot see; share the change as an action"));
        }
    }
    /// What every call does for the values the checker confines (MO-10i, MO-10k, MO-11l), whether it is written in an
    /// expression or is the instantiation an equation binds.
    pub(super) fn call_marks(&mut self, f: &'a Expr, args: &'a [Expr], env: EId) {
        self.confined.callee_ids.insert(f as *const Expr);
        self.borrow_arguments(f, args, env);
        if self.syms.spread_start(f, args, env).is_err() {
            self.err("INVALID_ARGUMENT_SPREAD", "E-9", "spread arguments require a named function with a rest parameter. Pass each fixed argument explicitly before the spread".into());
        }
        // MO-10i: the callbacks this call hands a library's draft — by the callee's own name, or a part read off
        // a result (`st[1](…)`). Each is a closure written here, so its parameter is known to be the draft
        let drafts = match &f.k {
            ExprKind::Id(n) => self.lookup(env, n).map(|t| self.syms[t].drafts.clone()).unwrap_or_default(),
            _ => self.syms.part_drafts_of(f, env).unwrap_or_default(),
        };
        for (i, ps) in drafts {
            match args.get(i) {
                Some(a) if matches!(a.k, ExprKind::Fn { .. }) => {
                    self.closures.hands_drafts(a, ps, false);
                }
                // …or the name of a closure used for nothing else (`updater_positions`): its parameter is known as well
                Some(a) if matches!(&a.k, ExprKind::Id(n) if self.lookup(env, n).is_some_and(|t| self.syms[t].updater.as_ref() == Some(&ps))) => {
                    self.closures.taken_as_updater(a);
                }
                Some(_) => self.err("DRAFT_ESCAPES", "MO-10i", format!("{}(…) hands this callback a library's draft: write the callback here, as a closure (`(d) => {{ … }}`) — a function made elsewhere would be given the draft where the checker cannot see what it does with it", show(f))),
                None => {}
            }
        }
        // MO-10i (closed 2026-11-22): a method called on a draft, or on what such a method answers, is one of plain
        // data's, by name. One that calls a function it is given takes it as a closure written here: the closure is
        // called now, with places of the draft, so its parameters are the draft's as a loop's variable is
        if let ExprKind::Member { o, .. } | ExprKind::Index { o, .. } = &f.k {
            if self.syms.draft_chain(o, env) {
                let key = match &f.k {
                    ExprKind::Member { p, .. } => Some(p.clone()),
                    ExprKind::Index { i, .. } => lit_key(i),
                    _ => None,
                };
                match key.as_deref() {
                    Some(m) if DRAFT_CALLBACKS.contains(&m) => {
                        for (i, a) in args.iter().enumerate() {
                            if let ExprKind::Fn { params, .. } = &a.k {
                                self.closures.hands_drafts(a, (0..params.len()).collect(), true);
                            } else if i == 0 {
                                self.err("DRAFT_ESCAPES", "MO-10i", format!("{}(…) calls the function it is given with parts of a library's draft: write it here, as a closure (`(x) => …`), whose parameters are then places of the draft — a function made elsewhere would be handed them where the checker cannot see what it does with them", show(f)));
                            }
                        }
                    }
                    Some(m) if DRAFT_METHODS.contains(&m) => {}
                    _ => self.err("DRAFT_ESCAPES", "MO-10i", format!("{}(…) is called on a library's draft, and it is not a method of plain data the checker knows (an Array's, a Map's, a Set's, a string's): what it does with the draft, and with what it is given, cannot be seen — read the value first (`let v = {}`, a copy) and call it on that", show(f), show(o))),
                }
            }
        }
        // MO-10k: a closure written among a call's arguments may be handed any of the others, or what it is called
        // on; one called where it is written, its arguments
        {
            let recv: Option<&'a Expr> = match &f.k {
                ExprKind::Member { o, .. } | ExprKind::Index { o, .. } => Some(o),
                _ => None,
            };
            for (i, a) in args.iter().enumerate() {
                if matches!(a.k, ExprKind::Fn { .. }) {
                    let others: Vec<(&'a Expr, EId)> = recv.into_iter().chain(args.iter().enumerate().filter(|(j, _)| *j != i).map(|(_, x)| x)).map(|x| (x, env)).collect();
                    self.closures.given_beside(a, others);
                }
            }
            // (2026-12-18, follow-ups 3) a list method's callback is given an item first (`held_param`)
            if let (Some(o), Some(a @ Expr { k: ExprKind::Fn { .. }, .. })) = (recv, args.first()) {
                if method_callee(f).is_some_and(|(_, k)| crate::reads::ITEM_FIRST.contains(&k.as_str())) { self.closures.called_on(a, o, env); }
                // (2026-12-21) a reduction's callback, given the accumulator and an item (`data_expr`)
                if method_callee(f).is_some_and(|(_, k)| k == "reduce" || k == "reduceRight") && args.iter().all(|x| !matches!(x.k, ExprKind::Spread(_))) {
                    self.closures.reduces(a, o, args.get(1), env);
                }
            }
            if matches!(f.k, ExprKind::Fn { .. }) {
                self.closures.given_beside(f, args.iter().map(|x| (x, env)).collect());
            }
        }
        // Follow direct inputs through named .rx helpers, including a helper
        // declared below its caller. A closure capturing a parameter is opaque.
        if let ExprKind::Id(name) = &f.k {
            if let Some(helper) = self.lookup(env, name).filter(|&id| {
                let s = &self.syms[id];
                s.kind == SymKind::Fn && !s.instantiating && s.foreign.is_none()
            }) {
                for (i, a) in args.iter().enumerate() {
                    let Some(param) = self.syms[helper].params.as_ref().and_then(|ps| parameter(ps, i)) else { continue };
                    let source = match &a.k {
                        ExprKind::Id(n) => self.lookup(env, n).and_then(|id| {
                            let s = &self.syms[id];
                            if s.param && self.closures.inside().is_none() {
                                return s.param_of.map(|f| (Consumer::Helper(f), n.clone()));
                            }
                            if s.kind != SymKind::Eq { return None; }
                            s.val.and_then(|(v, scope)| self.prop_field(v, scope)).map(|(r, key)| (Consumer::Component(r), key))
                        }),
                        _ => self.prop_field(a, env).map(|(r, key)| (Consumer::Component(r), key)),
                    };
                    if let Some((consumer, key)) = source {
                        self.confined.operations.entry(consumer).or_default().entry(key).or_default()
                            .push(PropUse::Forward(Consumer::Helper(helper), param.name.clone()));
                        self.confined.prefixes.insert(a as *const Expr);
                        if let ExprKind::Member { o, .. } = &a.k { self.confined.prefixes.insert(&**o as *const Expr); }
                    }
                }
            }
        }
        // MO-11l: a call may keep what it is given, or hand it to whatever renders it elsewhere
        if self.syms.call_keeps(f, args, env) {
            for a in args {
                self.sink(a, env, format!("passed to {}(…)", show(f)));
            }
        }
    }
    /// MO-10i: such a part is called where it is read, or given a name by an equation; it is not a value that travels.
    pub(super) fn part_use(&mut self, e: &'a Expr, env: EId) {
        if self.syms.part_drafts_of(e, env).is_some() && !self.confined.callee_ids.contains(&(e as *const Expr)) && !self.confined.whole_ok.contains(&(e as *const Expr)) {
            let what = show(e);
            self.err("DRAFT_ESCAPES", "MO-10i", format!("{what} hands its callback a library's draft: it is called here, with the callback written in the call (`{what}((d) => {{ … }})`), and not passed or stored — a function that travels would be given a callback the checker cannot see; share the change as an action"));
        }
    }
    /// MO-10i (2026-11-22): a closure bound to `name` — an equation's or a local's — is a draft callback when the name
    /// is written, somewhere in the module, as the argument of a call that hands that position a draft (`setTodos(up)`):
    /// its body is then checked as that callback's, its parameters at those positions the draft's. Read from what is
    /// written (`arg_calls`), before the body is walked; the walk holds the name to it — `call_marks` takes the name at
    /// such a position, and any other use of it is refused where it is written.
    pub(super) fn updater_positions(&mut self, name: &str, e: &'a Expr, env: EId) -> Option<Vec<usize>> {
        let ExprKind::Fn { params, .. } = &e.k else { return None };
        if params.is_empty() {
            return None;
        }
        let mut found: Option<Vec<usize>> = None;
        for (callee, i) in self.closures.given_to(name) {
            let Some(ps) = self.lookup(env, &callee).and_then(|t| self.syms[t].drafts.iter().find(|(j, _)| *j == i).map(|(_, ps)| ps.clone())) else { continue };
            match &found {
                None => found = Some(ps),
                Some(f) if *f == ps => {}
                Some(_) => return None, // two kinds of callback: neither is assumed
            }
        }
        let ps = found?;
        self.closures.hands_drafts(e, ps.clone(), false);
        self.closures.is_given(e);
        Some(ps)
    }

    // Array callbacks receive the actual row and array. An explicit reduce
    // seed has its own origin and can be a fresh, mutable accumulator.
    fn borrow_arguments(&mut self, f: &Expr, args: &[Expr], env: EId) {
        if matches!(f.k, ExprKind::Fn { .. }) {
            let places = args.iter().map(|a| self.syms.reactive_place(a, env, &mut HashSet::new())).collect();
            self.closures.borrows(f, places);
        }
        let (xs, method, pos) = match &f.k {
            ExprKind::Id(n) if self.lookup(env, n).is_none() && matches!(n.as_str(), "map" | "filter" | "every") => {
                let Some(xs) = args.first() else { return };
                (xs, n.clone(), 1)
            }
            _ => {
                let Some((xs, method)) = method_callee(f) else { return };
                (xs, method, 0)
            }
        };
        let Some(cb) = args.get(pos) else { return };
        if !matches!(cb.k, ExprKind::Fn { .. }) || !DRAFT_CALLBACKS.contains(&method.as_str()) { return; }
        let list = self.syms.reactive_place(xs, env, &mut HashSet::new());
        let row = self.syms.row_place(xs, env, &mut HashSet::new());
        let places = match method.as_str() {
            "reduce" | "reduceRight" => {
                let seed = args.get(1).map_or_else(|| row.clone(), |a| self.syms.reactive_place(a, env, &mut HashSet::new()));
                vec![seed, row, None, list]
            }
            "sort" | "toSorted" => vec![row.clone(), row],
            _ => vec![row, None, list],
        };
        self.closures.borrows(cb, places);
    }
}
impl<'a> Calls<'a> {
    // A returned arrow may instantiate a native helper as its entire
    // result. Ordinary callbacks, including those given to map, keep E-9.
    pub(super) fn returned_arrows(&mut self, e: &Expr) {
        match &e.k {
            ExprKind::Fn { body, stmts: None, .. } if matches!(body.k, ExprKind::Call { opt: false, .. }) => {
                self.returns(body);
            }
            ExprKind::Rec(fields) => for field in fields {
                if let Field::Kv { v, .. } = field { self.returned_arrows(v); }
            },
            ExprKind::If { t, f, .. } => { self.returned_arrows(t); self.returned_arrows(f); }
            _ => {}
        }
    }
}
impl<'a> Names<'a> {
    /// MO-10k: the declared type of a path over a declared JS result — the bound name, a field of it, what a method
    /// of it answers, an element (a `for` row, an index) — where the declaration's text says it (`ty_step`).
    pub(super) fn decl_ty(&self, e: &Expr, env: EId, depth: usize) -> Option<String> {
        if depth > 32 {
            return None;
        }
        match &e.k {
            ExprKind::Id(n) => {
                let s = self.lookup(env, n)?;
                let sy = &self[s];
                if !matches!(sy.kind, SymKind::Eq | SymKind::Value) {
                    return None;
                }
                if let Some(t) = &sy.ret_ty {
                    return Some(t.clone());
                }
                if let Some((list, lenv)) = sy.row_of {
                    return ty_step(&self.decl_ty(list, lenv, depth + 1)?, &TStep::Elem);
                }
                let (v, venv) = sy.val?;
                match v.k {
                    ExprKind::Id(_) | ExprKind::Member { .. } | ExprKind::Index { .. } | ExprKind::Call { .. } => self.decl_ty(v, venv, depth + 1),
                    _ => None,
                }
            }
            ExprKind::Member { o, p, .. } => ty_step(&self.decl_ty(o, env, depth + 1)?, &TStep::Field(p.clone())),
            ExprKind::Index { o, i, .. } => {
                let t = self.decl_ty(o, env, depth + 1)?;
                match (&i.k, lit_key(i)) {
                    (ExprKind::Lit(Lit::Num(_)), _) | (_, None) => ty_step(&t, &TStep::Elem),
                    (_, Some(k)) => ty_step(&t, &TStep::Field(k)),
                }
            }
            ExprKind::Call { f, .. } if matches!(f.k, ExprKind::Member { .. } | ExprKind::Index { .. }) => ty_step(&self.decl_ty(f, env, depth + 1)?, &TStep::Call),
            _ => None,
        }
    }
    /// MO-10k: a value its declaration says is a primitive (a declared scalar field, what a declared method answers)
    /// holds no part of the value it was read from.
    pub(super) fn decl_prim(&self, e: &Expr, env: EId) -> bool {
        self.decl_ty(e, env, 0).is_some_and(|t| ty_scalar(&t))
    }
    /// The names `e`'s value may come from (`flows`), read in `env`.
    pub(super) fn flow_names(&self, e: &Expr, env: EId) -> IndexSet<String> {
        let mut out = IndexSet::new();
        flows(e, &HashSet::new(), &HashMap::new(), &Look { builtin: &|n| self.lookup(env, n).is_none(), prim: &|x| self.decl_prim(x, env) }, &mut out);
        out
    }
    pub(super) fn taint_root(&self, s: SId, k: Taint) -> bool {
        let sy = &self[s];
        match k {
            Taint::Renders => sy.local_renders || (sy.kind == SymKind::Eq && sy.value.as_ref().is_some_and(|v| v.has_renders())),
            Taint::Instance => sy.kind == SymKind::Eq && !sy.via_field && matches!(sy.foreign, Some(FShape::Part(Part::Value)) | Some(FShape::Fields(_))),
        }
    }
    /// MO-11l: whether a call may keep an argument, or hand it to what the checker cannot see. It does not when what is
    /// called is known to keep nothing: a builtin; a `pure` JS fn, or a method of a `pure` JS import (the declaration's
    /// word, CN-5); an `.rx` fn of another module that declares no state and cannot fail (a failure carries what it was
    /// thrown with to whichever boundary catches it); a method of the value itself. A fn, an action or a named closure
    /// of this module, and a closure written at the call, are seen into instead: their parameters are what they are
    /// given (recorded here), and their bodies are checked with that. Anything else may keep it, in either scope: an
    /// action or a server fn, an `io` JS fn, a method of another value, a function the checker cannot name (a prop, a
    /// parameter, a part of a record, what a call returns) — which is how a value would be handed up to whatever
    /// applied the component.
    fn call_keeps(&mut self, f: &'a Expr, args: &'a [Expr], env: EId) -> bool {
        match &f.k {
            ExprKind::Fn { .. } => false,
            ExprKind::Id(n) => {
                let Some(s) = self.lookup(env, n) else { return false };
                let sy = &self[s];
                let local_fn = sy.kind == SymKind::Fn && sy.fn_decl.is_some();
                let local_action = sy.kind == SymKind::Action && sy.ret_flows.is_some();
                let closure = matches!(sy.kind, SymKind::Eq | SymKind::Value) && sy.val.is_some_and(|(v, _)| matches!(v.k, ExprKind::Fn { .. }));
                if local_fn || local_action || closure {
                    self.edit(s).call_args.extend(args.iter().enumerate().map(|(ix, a)| (a, env, ix)));
                    return false;
                }
                match sy.kind {
                    SymKind::Import => sy.io,
                    SymKind::Fn => sy.foreign.is_none() && (sy.instantiating || sy.can_fail),
                    SymKind::ErrClass => false, // an error is a value until it is thrown, which is where it leaves
                    _ => true,
                }
            }
            ExprKind::Member { o, .. } | ExprKind::Index { o, .. } => {
                // a method of the value itself keeps nothing only where the checker knows which method is called: one
                // its declaration names (`methods(…)`), on the value's own name (closed 2026-11-22). A record or an
                // array that mentions the value is not the value: `({ send: props.onSend, t: table }).send(table)`
                let key = match &f.k {
                    ExprKind::Member { p, .. } => Some(p.clone()),
                    ExprKind::Index { i, .. } => lit_key(i),
                    _ => None,
                };
                if let (ExprKind::Id(on), Some(m)) = (&o.k, key) {
                    if self.lookup(env, on).is_some_and(|t| self[t].local_renders && self[t].methods.iter().any(|x| *x == m)) {
                        return false;
                    }
                }
                let mut root: &Expr = o;
                while let ExprKind::Member { o, .. } | ExprKind::Index { o, .. } = &root.k {
                    root = o;
                }
                !matches!(&root.k, ExprKind::Id(n) if self.lookup(env, n).is_some_and(|t| self[t].kind == SymKind::Import && !self[t].io))
            }
            _ => true,
        }
    }
    /// MO-10f: the held fields at or below what `e` names — a result with held fields, or a path to a record of them —
    /// by their paths from it. Empty when `e` is neither.
    pub(super) fn held_under(&self, e: &Expr, env: EId) -> Vec<(String, bool, Vec<String>)> {
        let (root, path): (&str, Vec<Option<String>>) = match &e.k {
            ExprKind::Id(n) => (n.as_str(), vec![]),
            _ => match field_path(e) {
                Some(x) => x,
                None => return vec![],
            },
        };
        if !path.iter().all(|p| p.is_some()) {
            return vec![];
        }
        let Some(t) = self.lookup(env, root) else { return vec![] };
        let pre: String = path.iter().flatten().map(|p| format!("{p}.")).collect();
        self[t].held.iter().filter_map(|h| h.0.strip_prefix(&pre).map(|r| (r.to_string(), h.1, h.2.clone()))).collect()
    }
    /// A spread can only expand after the last fixed argument.
    pub(super) fn spread_start(&self, f: &Expr, args: &[Expr], env: EId) -> Result<Option<usize>, ()> {
        let Some(first) = args.iter().position(|a| matches!(a.k, ExprKind::Spread(_))) else { return Ok(None); };
        if method_callee(f).is_some_and(|(o, p)| matches!(&o.k, ExprKind::Id(n) if n == "Math")
            && matches!(p.as_str(), "min" | "max") && self.lookup(env, "Math").is_none()) {
            return Ok(Some(0));
        }
        let ExprKind::Id(name) = &f.k else { return Err(()); };
        let target = &self[self.lookup(env, name).ok_or(())?];
        let params = target.params.as_deref().unwrap_or_default();
        if target.kind == SymKind::Fn && params.last().is_some_and(|p| p.rest) && first >= params.len() - 1 {
            Ok(Some(params.len() - 1))
        } else { Err(()) }
    }
    /// MO-10i: the draft callbacks of a function part read off a result, `st[1]` or `st.set`.
    fn part_drafts_of(&self, f: &Expr, env: EId) -> Option<Vec<(usize, Vec<usize>)>> {
        let (o, key) = match &f.k {
            ExprKind::Member { o, p, .. } => (o, Some(p.clone())),
            ExprKind::Index { o, i, .. } => (o, lit_key(i)),
            _ => return None,
        };
        let (ExprKind::Id(on), Some(key)) = (&o.k, key) else { return None };
        let t = self.lookup(env, on)?;
        self[t].part_drafts.iter().find(|(k, _)| *k == key).map(|(_, d)| d.clone())
    }
    /// (2026-12-15, item 3) The item at `i` (negative: from the end) of a list written out (`[a, b]`, no spread), a local bound
    /// to one, or a cut of one by numbers written out (`xs.slice(1)`): `Some(None)` when it has no such item. `None` when the
    /// list is not known item by item.
    fn exact_item<'e>(&self, xs: &'e Expr, env: EId, i: i64, depth: usize) -> Option<Option<(&'e Expr, EId)>> where 'a: 'e {
        if depth > 16 { return None; }
        match &xs.k {
            ExprKind::Arr(items) if !items.iter().any(|x| matches!(x.k, ExprKind::Spread(_))) => {
                let j = if i < 0 { items.len() as i64 + i } else { i };
                Some(usize::try_from(j).ok().and_then(|j| items.get(j)).map(|x| (x, env)))
            }
            ExprKind::Id(n) => {
                let id = self.lookup(env, n)?;
                let sy = &self[id];
                if sy.kind != SymKind::Value || sy.borrowed.is_some() || sy.row_of.is_some() || sy.js_draft { return None; }
                let (v, scope) = sy.val?;
                self.exact_item(v, scope, i, depth + 1)
            }
            ExprKind::Call { f, args, .. } => {
                let (o, name) = method_callee(f)?;
                if name != "slice" { return None; }
                let n = self.exact_items(o, env, depth + 1)?;
                let ints: Vec<Option<i64>> = args.iter().map(int_literal).collect();
                let range = slice_range(n, &ints)?;
                let j = if i < 0 { range.len() as i64 + i } else { i };
                match usize::try_from(j).ok().filter(|j| *j < range.len()) {
                    Some(j) => self.exact_item(o, env, (range.start + j) as i64, depth + 1),
                    None => Some(None),
                }
            }
            _ => None,
        }
    }
    pub(super) fn row_place(&self, xs: &Expr, env: EId, seen: &mut HashSet<SId>) -> Option<String> {
        // A shallow copy owns its container but borrows the original rows.
        match &xs.k {
            ExprKind::Id(n) => {
                let id = self.lookup(env, n)?;
                let sy = &self[id];
                if sy.kind == SymKind::Value && sy.borrowed.is_none() && sy.row_of.is_none() && !sy.js_draft {
                    if let Some((v, scope)) = sy.val {
                        if !seen.insert(id) { return None; }
                        return self.row_place(v, scope, seen);
                    }
                }
            }
            ExprKind::Peek(v) | ExprKind::Latest(v) => return self.row_place(v, env, seen),
            ExprKind::If { t, f, .. } => return self.row_place(t, env, seen).or_else(|| self.row_place(f, env, seen)),
            ExprKind::Bin { op, l, r } if matches!(op.as_str(), "??" | "&&" | "||") =>
                return self.row_place(l, env, seen).or_else(|| self.row_place(r, env, seen)),
            ExprKind::Arr(items) => return items.iter().find_map(|v| match &v.k {
                ExprKind::Spread(list) => self.row_place(list, env, seen),
                _ => self.reactive_place(v, env, seen),
            }),
            ExprKind::Call { f, args, .. } => {
                if matches!(&f.k, ExprKind::Id(n) if n == "filter" && self.lookup(env, n).is_none()) {
                    return self.row_place(args.first()?, env, seen);
                }
                if let Some((o, name)) = method_callee(f) {
                    let start = match name.as_str() {
                        "slice" | "filter" | "toSorted" | "toReversed" | "reverse" | "sort" | "flat" | "splice" => args.len(),
                        "concat" => 0, "with" => 1, "toSpliced" => 2,
                        _ => return None,
                    };
                    return self.row_place(o, env, seen).or_else(|| args.iter().skip(start).find_map(|arg| {
                        if name == "concat" { self.row_place(arg, env, seen) } else { self.reactive_place(arg, env, seen) }
                    }));
                }
            }
            _ => {}
        }
        self.reactive_place(xs, env, seen).map(|w| format!("a row of {}", w.trim_start_matches("a row of ")))
    }
    // A store and its setter are returned together. Selecting the store
    // leaves the setter's draft contract on the original tuple.
    fn store_of_drafts(&self, s: &Sym) -> bool {
        let has_setter = |v: &Sym| !matches!(v.kind, SymKind::Fn | SymKind::Import) && !v.part_drafts.is_empty();
        if has_setter(s) { return true; }
        if let Some((x, scope)) = s.expr {
            if let ExprKind::Member { o, .. } | ExprKind::Index { o, .. } = &x.k {
                if let ExprKind::Id(name) = &o.k {
                    return self.lookup(scope, name).is_some_and(|id| has_setter(&self[id]));
                }
            }
        }
        false
    }
    // Conditional aliases can share both branches. Visit each binding once.
    /// The place a name's symbol is (`reactive_place` of a name).
    pub(super) fn id_place(&self, t: SId, n: &str, seen: &mut HashSet<SId>) -> Option<String> {
        let sy = &self[t];
        if sy.js_draft || !seen.insert(t) { return None; }
        if self.store_of_drafts(sy) { return Some(format!("the store {n}")); }
        // W-1a (2026-12-14): what a JS function's reader answers (`people = useLoaderData(…)`, a `ref` result) is the
        // library's value, which every reader of it shares: borrowed, as an imported equation is
        if sy.kind == SymKind::Eq && sy.foreign == Some(FShape::Part(Part::Ref)) { return Some(format!("the value {n} reads from its library, which every reader of it shares,")); }
        if sy.foreign.is_some() || sy.ret_ty.is_some() { return None; }
        if sy.kind == SymKind::Eq && sy.from_module.is_some() { return Some(format!("the equation {n}")); }
        if let Some(place) = &sy.borrowed { return Some(place.clone()); }
        match sy.kind {
            SymKind::Source => Some(format!("the source {n}")),
            SymKind::Props => Some(format!("a prop of {n}")),
            SymKind::Eq | SymKind::Value => {
                if let Some((list, lenv)) = sy.row_of {
                    return self.row_place(list, lenv, seen);
                }
                let (v, venv) = sy.val?;
                match (&v.k, sy.kind) {
                    (ExprKind::Fn { .. }, _) => None,
                    // a local that names a path of reactive state is that state
                    (_, SymKind::Value) => self.reactive_place(v, venv, seen),
                    (_, SymKind::Eq) => Some(format!("the equation {n}")),
                    _ => None,
                }
            }
            _ => None,
        }
    }
    pub(super) fn reactive_place(&self, e: &Expr, env: EId, seen: &mut HashSet<SId>) -> Option<String> {
        match &e.k {
            ExprKind::Id(n) | ExprKind::Pre { name: n, .. } => {
                let t = self.lookup(env, n)?;
                self.id_place(t, n, seen)
            }
            ExprKind::Call { f, args, .. } => {
                let (o, name) = method_callee(f)?;
                // (2026-12-15, item 3) a list written out, an item by its place: that item alone (`[other, roles].at(-1)`)
                let at = match name.as_str() { "at" => args.first().and_then(int_literal), "shift" => Some(0), _ => None };
                if let Some(item) = at.and_then(|i| self.exact_item(o, env, i, 0)) {
                    return item.and_then(|(x, xe)| self.reactive_place(x, xe, seen));
                }
                if matches!(name.as_str(), "at" | "find" | "findLast" | "shift" | "pop") {
                    self.row_place(o, env, seen)
                } else { None }
            }
            ExprKind::Index { o, i, .. } => {
                // (`xs[-1]` is no item: a key "-1")
                if let Some(item) = int_literal(i).filter(|i| *i >= 0).and_then(|i| self.exact_item(o, env, i, 0)) {
                    return item.and_then(|(x, xe)| self.reactive_place(x, xe, seen));
                }
                self.row_place(o, env, seen)
            }
            ExprKind::Member { o, .. } | ExprKind::Peek(o) | ExprKind::Latest(o) => self.reactive_place(o, env, seen),
            ExprKind::If { t, f, .. } => self.reactive_place(t, env, seen).or_else(|| self.reactive_place(f, env, seen)),
            ExprKind::Bin { op, l, r } if matches!(op.as_str(), "??" | "&&" | "||") => {
                self.reactive_place(l, env, seen).or_else(|| self.reactive_place(r, env, seen))
            }
            ExprKind::Use(n) => Some(format!("the provision {n}")),
            _ => None,
        }
    }
}
