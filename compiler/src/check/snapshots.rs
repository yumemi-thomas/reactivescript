//! A reactive value read once, where an instance or a constant is made (E-10).

use super::*;

pub(super) enum Snapshot<'a> {
    Initial(&'a str, Span),
    Call(SId),
    Factory(&'a Expr),
}

#[derive(Default)]
pub(super) struct Snapshots<'a> {
    pending: Vec<(&'a Expr, EId, i64, Snapshot<'a>)>,
    /// E-10: None while deciding a constant. A cycle proves nothing.
    constants: HashMap<SId, Option<bool>>,
}

impl<'a> Checker<'a> {
    /// E-4, E-10: a calculation of fixed values is fixed. A lifted helper
    /// is checked with its parameters bound. Its caller checks the actuals.
    /// An import carries that proof, including through a re-export.
    pub(super) fn constant(&mut self, id: SId) -> bool {
        let s = &self.syms[id];
        match s.kind {
            SymKind::Import => return !s.io,
            SymKind::Comp | SymKind::ErrClass => return true,
            SymKind::Fn | SymKind::Eq if s.export_fixed => return true,
            SymKind::Fn if !s.instantiating && s.foreign.is_none() => {}
            SymKind::Eq if !s.via_field => {}
            _ => return false,
        }
        if let Some(m) = self.snapshots.constants.get(&id) { return *m == Some(true); }
        let helper = match (s.fn_decl, s.decl_env) {
            (Some(Decl::Fn { decls, params, tail, .. }), Some(env)) => Some((decls, params, tail, env)),
            _ => None,
        };
        let Some((e, env)) = helper.map(|(_, _, t, env)| (t, env)).or(s.carried_expr) else { return false };
        if !self.deeper(e) { return false; }
        self.snapshots.constants.insert(id, None);
        let mut ok = !Sub::E(e).any(|n| matches!(n, Node::E(Expr { k: ExprKind::Await { .. } | ExprKind::Latest(_) | ExprKind::Use(_) | ExprKind::Pre { .. }, .. })));
        if ok {
            let mut reads = IndexSet::new();
            if let Some((decls, params, ..)) = helper {
                free_names_decls(decls, e, &params.iter().map(|p| p.name.clone()).collect(), &mut reads);
            } else {
                // A primitive's field tracks. A closure reads when it is called.
                let mut rooted = IndexSet::new();
                rooted_reads(e, &mut rooted);
                ok = !rooted.iter().any(|n| self.lookup(env, n).is_some_and(|t| self.syms[t].foreign.is_some()))
                    && self.instance_read(e, env, false).is_none()
                    && self.syms.called_reads(e, env).into_iter().all(|(_, t)| self.constant(t));
                reads_outside_peek(Node::E(e), &mut reads);
            }
            ok &= reads.iter().all(|n| self.lookup(env, n).is_none_or(|t| self.constant(t)));
        }
        self.depth.leave();
        self.snapshots.constants.insert(id, Some(ok));
        ok
    }
    /// E-10, E-5a (ruled 2026-11-22): the first read, in `e`, through a value that may be the instance a primitive made
    /// (MO-10k, by mention) — as written. An instance never changes, so naming it, passing it whole and calling a method
    /// its declaration names (`methods(…)`) on its own name read nothing that does; a field of it tracks (MO-10b), and
    /// what any other method answers the declaration does not say. So a field read, an index or a method call on
    /// anything that may be the instance — an alias's record, an array holding it, what a call given it returns, a
    /// parameter of a closure handed it — is a read of what may change, and so is handing it to a function of `.rx`
    /// that the checker cannot see into. A JS fn takes it whole (the exemption). A closure reads when it is called: one
    /// written among a call's arguments, or called by the name it is bound to, is read here. `peeks`: look inside `peek`.
    pub(super) fn instance_read(&mut self, e: &'a Expr, env: EId, peeks: bool) -> Option<String> {
        self.inst_read(Node::E(e), env, peeks, &HashSet::new(), &mut HashSet::new())
    }
    fn may_be_instance(&mut self, e: &Expr, env: EId, tp: &HashSet<String>) -> bool {
        // what a declared method of the instance answers is a value made once from what it is given (E-10), not the
        // instance: `clock.format().length` reads through nothing that changes
        if let ExprKind::Call { f, args, .. } = &e.k {
            if let Some((o, m)) = method_callee(f) {
                if let ExprKind::Id(on) = &o.k {
                    if !tp.contains(on) && self.lookup(env, on).is_some_and(|t| self.syms.taint_root(t, Taint::Instance) && self.syms[t].methods.iter().any(|x| *x == m)) {
                        return args.iter().any(|a| self.may_be_instance(a, env, tp));
                    }
                }
            }
        }
        let names = self.syms.flow_names(e, env);
        names.iter().any(|n| tp.contains(n) || self.lookup(env, n).is_some_and(|t| self.tainted(t, Taint::Instance).is_some()))
    }
    fn inst_read(&mut self, n: Node<'a>, env: EId, peeks: bool, tp: &HashSet<String>, seen: &mut HashSet<*const Expr>) -> Option<String> {
        let Node::E(e) = n else {
            return children(n, false).into_iter().find_map(|c| self.inst_read(c, env, peeks, tp, seen));
        };
        match &e.k {
            ExprKind::Peek(_) if !peeks => return None,
            ExprKind::Fn { .. } | ExprKind::ServerFn { .. } => return None,
            // a slot of a literal written here is that slot (`[clock, 5][1]`): no read through the instance
            ExprKind::Member { o, .. } | ExprKind::Index { o, .. } if literal_part(e).is_none() => {
                if self.may_be_instance(o, env, tp) {
                    return Some(show(e));
                }
            }
            ExprKind::Call { f, args, .. } => {
                // a method the instance's declaration names, called on its own name, reads nothing
                let own = method_callee(f).and_then(|(o, m)| match &o.k {
                    ExprKind::Id(on) if !tp.contains(on) => self.lookup(env, on).filter(|&t| self.syms.taint_root(t, Taint::Instance) && self.syms[t].methods.iter().any(|x| *x == m)),
                    _ => None,
                });
                let recv: Option<&'a Expr> = match &f.k {
                    ExprKind::Member { o, .. } | ExprKind::Index { o, .. } => Some(o),
                    _ => None,
                };
                if own.is_none() {
                    if let Some(r) = self.inst_read(Node::E(f), env, peeks, tp, seen) {
                        return Some(if method_callee(f).is_some() { format!("{r}(…)") } else { r });
                    }
                }
                // what the call is given
                let given: Vec<bool> = args.iter().map(|a| self.may_be_instance(a, env, tp)).collect();
                let recv_given = recv.is_some_and(|o| self.may_be_instance(o, env, tp));
                // a JS fn takes an instance whole (E-10); its closures are callbacks, called later
                let is_js = |c: &Self, n: &str| c.lookup(env, n).is_some_and(|t| c.syms[t].kind == SymKind::Import || (c.syms[t].kind == SymKind::Fn && c.syms[t].foreign.is_some()) || c.syms[t].kind == SymKind::ErrClass);
                let js = match &f.k {
                    ExprKind::Id(n) => is_js(self, n),
                    // a method of a JS import is JS too
                    ExprKind::Member { .. } | ExprKind::Index { .. } => {
                        let mut root: &Expr = f;
                        while let ExprKind::Member { o, .. } | ExprKind::Index { o, .. } = &root.k {
                            root = o;
                        }
                        matches!(&root.k, ExprKind::Id(n) if is_js(self, n))
                    }
                    _ => false,
                };
                let builtin = matches!(&f.k, ExprKind::Id(n) if self.lookup(env, n).is_none());
                if !js {
                    // a closure written among the arguments is called with the others, or with what it is called on
                    for (i, a) in args.iter().enumerate() {
                        if let ExprKind::Fn { params, .. } = &a.k {
                            let handed = recv_given || given.iter().enumerate().any(|(j, g)| j != i && *g);
                            let mut tp2 = tp.clone();
                            for p in params {
                                if handed {
                                    tp2.insert(p.clone());
                                } else {
                                    tp2.remove(p);
                                }
                            }
                            if let Some(r) = children(Node::E(a), false).into_iter().find_map(|c| self.inst_read(c, env, peeks, &tp2, seen)) {
                                return Some(r);
                            }
                        }
                    }
                    // a closure the checker can see is called: its body is read, its parameters what it is given
                    let called = self.syms.called_closures(e, env);
                    for &(c, cenv) in &called {
                        if seen.insert(c as *const Expr) {
                            let mut tp2 = HashSet::new();
                            if let ExprKind::Fn { params, .. } = &c.k {
                                for (i, p) in params.iter().enumerate() {
                                    if given.get(i).copied().unwrap_or(false) {
                                        tp2.insert(p.clone());
                                    }
                                }
                            }
                            if let Some(r) = children(Node::E(c), false).into_iter().find_map(|k| self.inst_read(k, cenv, peeks, &tp2, seen)) {
                                return Some(r);
                            }
                        }
                    }
                    if called.is_empty() && !builtin && own.is_none() {
                        // a function of `.rx` the checker cannot see into (an .rx fn, a prop, a parameter, a closure held
                        // in a record: a method of anything that is not the instance or JS), given it
                        if let Some(i) = given.iter().position(|g| *g) {
                            return Some(format!("{}(…), which is given {} and may read through it", show(f), show(&args[i])));
                        }
                    }
                }
                return args.iter().find_map(|a| self.inst_read(Node::E(a), env, peeks, tp, seen));
            }
            _ => {}
        }
        children(n, false).into_iter().find_map(|c| self.inst_read(c, env, peeks, tp, seen))
    }
    pub(super) fn snapshot(&mut self, e: &'a Expr, env: EId, how: Snapshot<'a>) {
        self.snapshots.pending.push((e, env, self.line, how));
    }
    /// A helper can read a source outside its arguments, including a private
    /// source in another module. Use the same selected reads as an effect.
    fn read_through(&self, e: &Expr, env: EId) -> Option<String> {
        if matches!(e.k, ExprKind::Peek(_) | ExprKind::Lit(_) | ExprKind::Fn { .. }) { return None; }
        let mut scope = Inference { snapshot: true, ..Inference::default() };
        let mut read = false;
        self.infer_value(e, env, &mut scope, &[]).data_reads(&mut |_| read = true);
        read.then(|| format!("a changing value through `{}`", show(e)))
    }
    pub(super) fn check_snapshots(&mut self) {
        for (init, env, line, how) in std::mem::take(&mut self.snapshots.pending) {
            self.line = line;
            match how {
                Snapshot::Initial(name, span) => {
                    let mut reads = IndexSet::new();
                    reads_outside_peek(Node::E(init), &mut reads);
                    let mut hit = reads.iter().find(|n| self.lookup(env, n).is_some_and(|s| self.syms[s].kind.reactive() && !self.constant(s))).cloned();
                    // a closure the seed calls reads what its body reads: `fmt.total()` of a constant record of closures reads `count`
                    if hit.is_none() {
                        hit = self.syms.called_reads(init, env).into_iter().find(|(_, t)| self.syms[*t].kind.reactive() && !self.constant(*t)).map(|(n, _)| n);
                    }
                    if let Some(h) = hit.or_else(|| self.read_through(init, env)) {
                        self.err_site(init.span, "SNAPSHOT_INITIALIZER", "E-4", format!("source {name} := … reads {h} only once. To keep {name} live, drop `source` and use `=`. For an independent draft, wrap the initial value in `peek(…)` (DV-6)"));
                        if self.sites.is_some() {
                            let live = self.lookup(env, name).and_then(|s| self.initial_only(s)).map(|_| span);
                            self.sites.as_mut().unwrap().seeds.push((line, name, init.span, live));
                        }
                    }
                }
                Snapshot::Call(f) => self.value_args(init, env, self.syms[f].name.clone(), self.syms[f].params.clone().unwrap_or_default(), self.syms[f].generated.clone()),
                Snapshot::Factory(f) => self.value_args(init, env, show(f), vec![SigParam { name: "args".into(), rest: true, r#ref: false, optional: false, ty: None }], None),
            }
        }
    }
    fn value_args(&mut self, call: &'a Expr, env: EId, fname: String, params: Vec<SigParam>, draft: Option<String>) {
        let ExprKind::Call { args, .. } = &call.k else { return };
        for (i, a) in args.iter().enumerate() {
            let Some(p) = parameter(&params, i) else { continue };
            if p.r#ref {
                continue;
            }
            let mut reads = IndexSet::new();
            reads_outside_peek(Node::E(a), &mut reads);
            let mut rooted = IndexSet::new();
            rooted_reads(a, &mut rooted);
            // E-10: an instance a primitive made (its value result) is made once and never changes, when it is passed
            // whole; a field read through it, or a name bound to one, tracks (RFC 14, MO-10b)
            // a method called on it keeps it stable only when the primitive's declaration names it, `methods(addChildren)`:
            // what an undeclared method gives back the declaration does not say, and may track (RFC 14, bounded 2026-11-21)
            let mut methods = vec![];
            method_calls(a, &mut methods);
            let declared_method = |s: SId, m: &str| self.syms[s].methods.iter().any(|x| x == m);
            let instance = |s: SId| matches!(self.syms[s].foreign, Some(crate::ty::Shape::Part(crate::ty::Part::Value)) | Some(crate::ty::Shape::Comp) | Some(crate::ty::Shape::Fields(_)));
            let undeclared = |s: SId, n: &String| methods.iter().find(|(r, m)| r == n && !declared_method(s, m)).map(|(_, m)| m.clone());
            let constant = |s: SId, n: &String| instance(s) && !self.syms[s].via_field && !rooted.contains(n) && undeclared(s, n).is_none();
            let cands: Vec<(String, SId, Option<String>)> = reads
                .iter()
                .filter_map(|n| self.lookup(env, n).filter(|&s| self.syms[s].kind.reactive() && !constant(s, n)).map(|s| (n.clone(), s, (instance(s) && !self.syms[s].via_field && !rooted.contains(n)).then(|| undeclared(s, n)).flatten())))
                .collect();
            // and an equation that reads nothing that changes
            // Every ground is weighed (fixed 2026-12-14 after review: the first read used to decide, so `makeBox(id + n)`
            // with `id` a draft's call was advice while `makeBox(n + id)` was refused). A read that changes whatever a
            // draft decides is proven and refused; only when every ground rests on a draft is the refusal the draft's.
            let mut hit = None;
            let mut draft_hit: Option<(String, String)> = None;
            for (n, s, m) in cands {
                if !self.constant(s) {
                    let what = match m {
                        Some(m) => format!("{n}.{m}(…), a method its declaration does not name (declare it, `methods({m})` on the fn that made {n}, for its value to count as made once)"),
                        None => n,
                    };
                    // MO-8l: an equation bound to a generated draft's call (`history = pageHistory()`) changes only as far
                    // as the draft says nothing: whether the fn makes an instance once (`instantiates`) is undecided
                    match self.syms.drafted_value(s) {
                        Some(g) => { draft_hit.get_or_insert((g, what)); }
                        None => { hit = Some(what); break; }
                    }
                }
            }
            // E-10: a field read through a `for` row (`counter(r.x)`): the row is a constant (RG-2b), but its fields are
            // written by path or reconciled by key while it lives (ST-4a), so the argument is a snapshot of something that
            // changes. The row passed whole reads no field; `peek r.x` says the snapshot is meant
            if hit.is_none() {
                hit = rooted.iter().find(|n| self.lookup(env, n).is_some_and(|s| self.syms[s].row_of.is_some())).map(|n| format!("a field of the row {}", n));
            }
            // E-10 (ruled 2026-11-22): a closure the argument calls reads what its body reads
            if hit.is_none() {
                for (n, s) in self.syms.called_reads(a, env) {
                    if self.syms[s].kind.reactive() && !self.constant(s) {
                        hit = Some(format!("{n}, in a closure it calls"));
                        break;
                    }
                }
            }
            // and a read through anything that may be an instance is a read of what may change
            if hit.is_none() {
                hit = self.instance_read(a, env, false).map(|r| format!("{r}, through a value that may be the instance a primitive made: a field of it tracks, and what a method its declaration does not name answers may change (name the instance and call a method declared in `methods(…)`, or read it where it is used)"));
            }
            if hit.is_none() { hit = self.read_through(a, env); }
            // the ground that rests on a draft's equation counts only when nothing proven does
            let mut eq_draft = None;
            if hit.is_none() {
                if let Some((g, what)) = draft_hit {
                    hit = Some(what);
                    eq_draft = Some(g);
                }
            }
            if let Some(h) = hit {
                let live = if p.rest { "Pass changing inputs as separate `ref` parameters.".into() } else { format!("To track it, declare `ref {}`.", p.name) };
                let msg = format!("{fname}(…) takes {} once, but this argument reads {h}. {live} Use `peek(…)` for an intentional snapshot", p.name);
                // MO-8l: a draft's parameter is a value where the types show no accessor: whether the fn reads it again
                // (`ref`), and which methods leave an instance the same (`methods(…)`), is undecided
                if let Some(g) = draft.clone().or(eq_draft) {
                    self.report.draft_advice(a.span, self.line, "SNAPSHOT_ARGUMENT", "E-10", msg, &g, "does it read the parameter again later? declare it `ref`; a method that leaves an instance the same goes in `methods(…)`");
                    continue;
                }
                self.err_site(a.span, "SNAPSHOT_ARGUMENT", "E-10", msg);
            }
        }
    }
}
impl<'a> Names<'a> {
    /// E-10, E-5a (ruled 2026-11-22; a closure held in a value, 2026-11-22): the closures a call may call, where the
    /// checker can see them. One written at the call, or the one its callee's name is bound to, is that closure. A callee
    /// read out of a value — `box.read()`, `fs[0]()`, `mk()()` — is the closure in that slot when the value is a literal
    /// the checker can read the slot of (`static_part`: a record's field, an array's index, through the equations and
    /// locals that name it); otherwise it may be any closure the value holds, by mention (`held_closures`). Calling one
    /// reads what its body reads.
    pub(super) fn called_closures(&self, call: &'a Expr, env: EId) -> Vec<(&'a Expr, EId)> {
        let ExprKind::Call { f, .. } = &call.k else { return vec![] };
        match &f.k {
            ExprKind::Fn { .. } => vec![(&**f, env)],
            ExprKind::Id(n) => {
                let Some(s) = self.lookup(env, n) else { return vec![] };
                let Some((v, venv)) = self[s].val else { return vec![] };
                if matches!(v.k, ExprKind::Fn { .. }) {
                    return vec![(v, venv)];
                }
                self.closures_of(v, venv)
            }
            _ => self.closures_of(f, env),
        }
    }
    /// The closures a callee read out of a value may be. A method of a JS value — an import, the instance a declared
    /// primitive made — is JS's: what it calls is its declaration's to say (CN-3b), and what it answers is the instance
    /// rule's (E-10: a method its declaration does not name may change).
    fn closures_of(&self, f: &'a Expr, env: EId) -> Vec<(&'a Expr, EId)> {
        let js = path_root(f).and_then(|n| self.lookup(env, n)).is_some_and(|t| matches!(self[t].kind, SymKind::Import | SymKind::ErrClass) || self[t].foreign.is_some());
        if js {
            return vec![];
        }
        let (x, xenv) = self.static_part(f, env, 0);
        if matches!(x.k, ExprKind::Fn { .. }) {
            return vec![(x, xenv)];
        }
        let mut out = vec![];
        self.held_closures(f, env, &mut HashSet::new(), &mut out);
        out
    }
    /// The expression a path denotes, where what is written says so: a name bound by an equation or a local is its
    /// value (neither is ever written), a field of a record literal is that field, an index of an array literal that
    /// item. Anything else is itself.
    pub(super) fn static_part(&self, e: &'a Expr, env: EId, depth: usize) -> (&'a Expr, EId) {
        if depth > 32 {
            return (e, env);
        }
        match &e.k {
            ExprKind::Id(n) => match self.lookup(env, n).filter(|&s| matches!(self[s].kind, SymKind::Eq | SymKind::Value)).and_then(|s| self[s].val) {
                Some((v, venv)) => self.static_part(v, venv, depth + 1),
                None => (e, env),
            },
            ExprKind::Member { o, p, .. } => {
                let (ro, renv) = self.static_part(o, env, depth + 1);
                match &ro.k {
                    ExprKind::Rec(fields) => match rec_field(fields, p) {
                        Some(v) => self.static_part(v, renv, depth + 1),
                        None => (e, env),
                    },
                    _ => (e, env),
                }
            }
            ExprKind::Index { o, i, .. } => {
                let (ro, renv) = self.static_part(o, env, depth + 1);
                let hit: Option<&'a Expr> = match (&ro.k, lit_key(i)) {
                    (ExprKind::Rec(fields), Some(k)) => rec_field(fields, &k),
                    (ExprKind::Arr(items), Some(k)) if matches!(i.k, ExprKind::Lit(Lit::Num(_))) => k.parse::<usize>().ok().filter(|n| !items.iter().take(n + 1).any(|x| matches!(x.k, ExprKind::Spread(_)))).and_then(|n| items.get(n)),
                    _ => None,
                };
                match hit {
                    Some(v) => self.static_part(v, renv, depth + 1),
                    None => (e, env),
                }
            }
            _ => (e, env),
        }
    }
    /// Every closure a value may hold, by mention: the closures written in its expression (and in the closures those
    /// return), and those of the values its names are bound to.
    fn held_closures(&self, e: &'a Expr, env: EId, seen: &mut HashSet<SId>, out: &mut Vec<(&'a Expr, EId)>) {
        fn walk<'a>(c: &Names<'a>, n: Node<'a>, env: EId, seen: &mut HashSet<SId>, out: &mut Vec<(&'a Expr, EId)>) {
            if let Node::E(x) = n {
                match &x.k {
                    ExprKind::Fn { .. } => {
                        if !out.iter().any(|(f, _)| std::ptr::eq(*f, x)) {
                            out.push((x, env));
                        }
                    }
                    ExprKind::Id(name) => {
                        if let Some(s) = c.lookup(env, name) {
                            if seen.insert(s) {
                                if let Some((v, venv)) = c[s].val {
                                    walk(c, Node::E(v), venv, seen, out);
                                }
                            }
                        }
                    }
                    _ => {}
                }
            }
            for k in children(n, false) {
                walk(c, k, env, seen, out);
            }
        }
        walk(self, Node::E(e), env, seen, out);
    }
    /// The names read by the closures an expression calls (outside `peek`), each with the symbol it names there.
    pub(super) fn called_reads(&self, e: &'a Expr, env: EId) -> Vec<(String, SId)> {
        fn walk<'a>(c: &Names<'a>, n: Node<'a>, env: EId, seen: &mut HashSet<*const Expr>, out: &mut Vec<(String, SId)>) {
            if let Node::E(x) = n {
                match &x.k {
                    ExprKind::Peek(_) | ExprKind::Fn { .. } | ExprKind::ServerFn { .. } => return,
                    ExprKind::Call { .. } => {
                        for (f, fenv) in c.called_closures(x, env) {
                            if seen.insert(f as *const Expr) {
                                for name in names_of(f) {
                                    if let Some(t) = c.lookup(fenv, strip_pre(&name)) {
                                        out.push((strip_pre(&name).to_string(), t));
                                    }
                                }
                                for k in children(Node::E(f), false) {
                                    walk(c, k, fenv, seen, out);
                                }
                            }
                        }
                    }
                    _ => {}
                }
            }
            for k in children(n, false) {
                walk(c, k, env, seen, out);
            }
        }
        let mut out = vec![];
        walk(self, Node::E(e), env, &mut HashSet::new(), &mut out);
        out
    }
}
