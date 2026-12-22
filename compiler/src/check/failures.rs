//! Which failures an expression, a statement and a call may give (R-f).

use super::*;

/// Who reads: what the page shows; a handler or an action, now, which runs no closure it only hands on, and of an action, what
/// a click on the page reads (R-f-6, `clicked.rs`); or an equation one of those reads.
#[derive(Clone, Copy, PartialEq)]
pub(super) enum When {
    Shown,
    Acting,
    Clicked,
    Kept,
}
impl<'a> Checker<'a> {
    pub(super) fn sym_fails(&mut self, s: SId) -> Fails {
        let (e, env, also) = match &mut self.syms.edit(s).fails_t {
            None => return Fails::default(),
            Some(FailsT::Fixed(x)) => return Fails { cls: x.clone(), props: vec![] },
            Some(FailsT::Expr { cache: Some(c), .. }) => return c.clone(),
            Some(FailsT::Expr { busy: true, .. }) => return Fails::default(),
            Some(FailsT::Expr { e, env, busy, also, .. }) => {
                *busy = true;
                (*e, *env, *also)
            }
        };
        // CP-9b: a name's failures read through the names it reads, one inside another
        if !self.deeper(e) { return Fails::default(); }
        let mut f = self.fails_of(e, env, When::Shown, &HashMap::new());
        if let Some((x, xenv)) = also {
            let g = self.fails_of(x, xenv, When::Shown, &HashMap::new());
            f.cls.extend(g.cls);
            f.props.extend(g.props);
        }
        self.depth.leave();
        if let Some(FailsT::Expr { e: e2, cache, busy, .. }) = &mut self.syms.edit(s).fails_t {
            if std::ptr::eq(*e2, e) {
                *busy = false;
                *cache = Some(f.clone());
            }
        }
        f
    }
    /// R-f-6 (2026-12-21): what a handler or an action can meet reading equation `s`: a seed the region shows, which `s` is
    /// computed from, has already answered (seeds.rs).
    fn kept_fails(&mut self, s: SId) -> Fails {
        let all = self.sym_fails(s);
        if all.props.is_empty() && all.cls.is_empty() { return all; }
        let (e, env) = match &mut self.syms.edit(s).fails_t {
            Some(FailsT::Expr { kept: Some(k), .. }) => return k.clone(),
            Some(FailsT::Expr { e, env, also: None, kept, .. }) => { *kept = Some(all.clone()); (*e, *env) }
            _ => return all,
        };
        if !self.deeper(e) { return all; }
        let f = self.fails_of(e, env, When::Kept, &HashMap::new());
        self.depth.leave();
        if let Some(FailsT::Expr { kept, .. }) = &mut self.syms.edit(s).fails_t { *kept = Some(f.clone()); }
        f
    }
    pub(super) fn sym_server_rejects(&mut self, s: SId) -> IndexSet<String> {
        let (body, env) = match &self.syms[s].server_rejects {
            None => return ["Error".to_string()].into_iter().collect(),
            Some(ServerRejects::Fixed(x)) => return x.clone(),
            Some(ServerRejects::Body { cache: Some(c), .. }) => return c.clone(),
            Some(ServerRejects::Body { body, env, .. }) => (*body, *env),
        };
        let mut out = self.stmts_fails(body, env, &HashMap::new(), When::Acting).cls;
        out.insert("Error".into());
        if let Some(ServerRejects::Body { cache, .. }) = &mut self.syms.edit(s).server_rejects {
            *cache = Some(out.clone());
        }
        out
    }
    /// R-f-2/3/4: the failures an expression's evaluation can produce. `at`: who reads.
    /// `bound`: catch bindings in scope and what they caught (for a rethrow).
    pub(super) fn fails_of(&mut self, e: &'a Expr, env: EId, at: When, bound: &HashMap<String, IndexSet<String>>) -> Fails {
        self.fails_node(Node::E(e), env, at, bound)
    }
    fn fails_node(&mut self, n: Node<'a>, env: EId, at: When, bound: &HashMap<String, IndexSet<String>>) -> Fails {
        let mut out = Fails::default();
        let e = match n {
            Node::E(e) => e,
            Node::S(Stmt { k: StmtKind::Throw(x), .. }) => {
                // a statement walked as an expression shares the expression's `throw` case
                let f = self.fails_of(x, env, at, bound);
                out.add(f);
                out.cls.insert(self.syms.class_of(x, env, bound));
                return out;
            }
            _ => {
                for c in children(n, false) {
                    let f = self.fails_node(c, env, at, bound);
                    out.add(f);
                }
                return out;
            }
        };
        match &e.k {
            ExprKind::Lit(_) | ExprKind::Pending(_) | ExprKind::Pre { .. } | ExprKind::ServerFn { .. } => out,
            // A direct object rest cannot read fields removed by the pattern.
            // Keep unknown spreads conservative, including a rest of a derived value.
            ExprKind::Omit { e, keys } if matches!(&e.k, ExprKind::Id(name) if !bound.contains_key(name)
                && self.lookup(env, name).is_some_and(|s| self.syms[s].kind == SymKind::Props)) => {
                let mut rest = self.fails_of(e, env, at, bound);
                for prop in &mut rest.props {
                    prop.excluded.clone_from(keys);
                }
                rest
            }
            ExprKind::Id(name) => {
                if bound.contains_key(name) {
                    return out;
                }
                let Some(s) = self.lookup(env, name) else { return out };
                // R-f-6 (2026-12-21): a seed the region shows (seeds.rs)
                if at != When::Shown && self.seeded(s) && self.seed_shown(s) { return out; }
                if at == When::Clicked && self.click_shows(e, env) { return out; }
                match self.syms[s].kind {
                    SymKind::Props => {
                        out.props.push(PropRef { excluded: vec![], comp: self.syms[s].region, field: "*".into(), pre: vec![], clicked: false });
                        out
                    }
                    SymKind::Eq | SymKind::Source if self.syms[s].fails_t.is_some() => {
                        let f = if at != When::Shown && self.syms[s].kind == SymKind::Eq { self.kept_fails(s) } else { self.sym_fails(s) };
                        out.add(if at == When::Clicked { f.clicked() } else { f });
                        out
                    }
                    _ => out,
                }
            }
            ExprKind::Member { o, p, .. } => {
                if let ExprKind::Id(on) = &o.k {
                    if !bound.contains_key(on) {
                        if let Some(s) = self.lookup(env, on) {
                            if self.syms[s].kind == SymKind::Props {
                                let clicked = at == When::Clicked;
                                if clicked && self.click_shows(e, env) { return out; }
                                out.props.push(PropRef { excluded: vec![], comp: self.syms[s].region, field: p.clone(), pre: vec![], clicked });
                                return out;
                            }
                        }
                    }
                }
                self.held_fails(e, env, bound, &mut out);
                let f = self.fails_of(o, env, at, bound);
                out.add(f);
                out
            }
            ExprKind::Index { o, i, .. } => {
                if let ExprKind::Id(on) = &o.k {
                    if !bound.contains_key(on) {
                        if let Some(s) = self.lookup(env, on) {
                            if self.syms[s].kind == SymKind::Props {
                                // `props["x"]` is `props.x`; `props[k]` may be any of them
                                out.props.push(PropRef { excluded: vec![], comp: self.syms[s].region, field: lit_key(i).unwrap_or_else(|| "*".into()), pre: vec![], clicked: false });
                                let f = self.fails_of(i, env, at, bound);
                                out.add(f);
                                return out;
                            }
                        }
                    }
                }
                self.held_fails(e, env, bound, &mut out);
                let f = self.fails_of(o, env, at, bound);
                out.add(f);
                let f = self.fails_of(i, env, at, bound);
                out.add(f);
                out
            }
            ExprKind::Use(name) => {
                let Some(c) = self.lookup(env, name).and_then(|s| self.syms[s].ctx.clone()) else { return out };
                if let Some((_, fails)) = &c.contract {
                    out.cls.extend(fails.iter().cloned());
                    return out;
                }
                // A provider may read its parent value. The outer query already visits every provider of this key.
                if !self.resolving_context_failures.insert(c.key.clone()) { return out; }
                let mut i = 0;
                while i < self.walk.provisions().len() {
                    let (pk, pe, penv) = (self.walk.provisions()[i].key.clone(), self.walk.provisions()[i].e, self.walk.provisions()[i].env);
                    if pk == c.key {
                        let f = self.fails_of(pe, penv, When::Shown, &HashMap::new());
                        out.add(f);
                    }
                    i += 1;
                }
                self.resolving_context_failures.remove(&c.key);
                out
            }
            ExprKind::Await { e: inner, init, .. } => {
                let f = self.fails_of(inner, env, at, bound);
                out.add(f);
                if let Some(i) = init {
                    let f = self.fails_of(i, env, at, bound);
                    out.add(f);
                }
                let mut props = (at != When::Shown).then(Vec::new);
                for c in self.rejects_in(inner, env, &mut HashSet::new(), &mut props) {
                    out.cls.insert(c);
                }
                for p in props.into_iter().flatten() { let r = self.prop_ref(&p); out.props.push(r); }
                out
            }
            ExprKind::Throw(x) => {
                let f = self.fails_of(x, env, at, bound);
                out.add(f);
                out.cls.insert(self.syms.class_of(x, env, bound));
                out
            }
            ExprKind::Catch { e: inner, name, classes, alt } => {
                let inn = self.fails_of(inner, env, at, bound);
                let c = self.syms.catches(classes, env);
                let got: IndexSet<String> = inn.cls.iter().filter(|x| c.caught(x)).cloned().collect();
                for x in &inn.cls {
                    if !c.caught(x) {
                        out.cls.insert(x.clone());
                    }
                }
                for pr in &inn.props {
                    let mut pre = pr.pre.clone();
                    pre.push(c.clone());
                    out.props.push(PropRef { excluded: pr.excluded.clone(), comp: pr.comp, field: pr.field.clone(), pre, clicked: pr.clicked });
                }
                let mut b2 = bound.clone();
                if let Some(n) = name {
                    b2.insert(n.clone(), if c == Catch::All { inn.cls.clone() } else { got });
                }
                let f = self.fails_of(alt, env, at, &b2);
                out.add(f);
                out
            }
            ExprKind::Fn { params, body, stmts, .. } => {
                if matches!(at, When::Acting | When::Clicked) || stmts.is_some() {
                    return out;
                }
                let mut b2 = bound.clone();
                for p in params {
                    b2.insert(p.clone(), IndexSet::new());
                }
                let region = self.reg(env);
                let inner = self.syms.env(Some(env), region);
                for p in params {
                    self.syms.set_value(inner, p, 0);
                }
                let f = self.fails_of(body, inner, at, &b2);
                out.add(f);
                out
            }
            ExprKind::Call { f, args, .. } => {
                match &f.k {
                    ExprKind::Id(fname) if !bound.contains_key(fname) => {
                        if let Some(s) = self.lookup(env, fname) {
                            let k = self.syms[s].kind;
                            if k == SymKind::Fn && self.syms[s].fails_t.is_some() {
                                let x = self.sym_fails(s);
                                out.add(if at == When::Clicked { x.clicked() } else { x });
                            } else if !matches!(k, SymKind::ErrClass | SymKind::Import | SymKind::Action | SymKind::Server) {
                                let x = self.fails_of(f, env, at, bound);
                                out.add(x);
                            }
                        }
                    }
                    _ => {
                        let x = self.fails_of(f, env, at, bound);
                        out.add(x);
                    }
                }
                out.cls.extend(self.call_rows(e, env).fails);
                for a in args {
                    let x = self.fails_of(a, env, at, bound);
                    out.add(x);
                }
                out
            }
            ExprKind::Draft { seed, body } => {
                let x = self.fails_of(seed, env, at, bound);
                out.add(x);
                for st in body {
                    if let StmtKind::Let { e, .. } | StmtKind::Expr(e) | StmtKind::Write { e, .. } = &st.k {
                        let x = self.fails_of(e, env, at, bound);
                        out.add(x);
                    }
                }
                out
            }
            _ => {
                for c in children(Node::E(e), false) {
                    let x = self.fails_node(c, env, at, bound);
                    out.add(x);
                }
                out
            }
        }
    }
    /// R-f-8: what an awaited value's promise may reject with.
    pub(super) fn rejects(&mut self, e: &'a Expr, env: EId, seen: &mut HashSet<SId>) -> IndexSet<String> { self.rejects_in(e, env, seen, &mut None) }
    /// `props`: in an action, takes the props whose call it waits for (R-f-6, 2026-12-23): what is given there answers for it.
    fn rejects_in(&mut self, e: &'a Expr, env: EId, seen: &mut HashSet<SId>, props: &mut Option<Vec<crate::places::Place>>) -> IndexSet<String> {
        fn root(x: &Expr) -> &Expr {
            match &x.k {
                ExprKind::Member { o, .. } | ExprKind::Index { o, .. } => root(o),
                _ => x,
            }
        }
        let error = || -> IndexSet<String> { ["Error".to_string()].into_iter().collect() };
        match &e.k {
            // G7: `&&` answers its right side (a promise is truthy), `||` and `??` either side
            ExprKind::Bin { op, r, .. } if op == "&&" => self.rejects_in(r, env, seen, props),
            ExprKind::Bin { op, l, r } if matches!(op.as_str(), "||" | "??") => {
                let mut a = self.rejects_in(l, env, seen, props);
                a.extend(self.rejects_in(r, env, seen, props));
                a
            }
            ExprKind::Lit(_) | ExprKind::Tpl(_) | ExprKind::Arr(_) | ExprKind::Rec(_) | ExprKind::Bin { .. } | ExprKind::Un { .. } => IndexSet::new(),
            ExprKind::If { t, f, .. } => {
                let mut a = self.rejects_in(t, env, seen, props);
                a.extend(self.rejects_in(f, env, seen, props));
                a
            }
            // R-1 (2026-12-21): the answer of a `fn` that waits is settled, so it rejects with what its own wait lets through
            ExprKind::Await { e, .. } => self.rejects_in(e, env, seen, props),
            ExprKind::Throw(x) => [self.syms.class_of(x, env, &HashMap::new())].into_iter().collect(),
            ExprKind::Catch { e, classes, alt, .. } => {
                let c = self.syms.catches(classes, env);
                let had = props.as_ref().map(Vec::len);
                let mut out: IndexSet<String> = self.rejects_in(e, env, seen, props).into_iter().filter(|x| !c.caught(x)).collect();
                if let (Catch::All, Some(ps), Some(n)) = (&c, props.as_mut(), had) { ps.truncate(n); }
                out.extend(self.rejects_in(alt, env, seen, props));
                out
            }
            // R-io-5b: what any of the asks may reject with
            ExprKind::Call { f, args, .. } if matches!(&f.k, ExprKind::Id(n) if n == PROMISE_ALL) => match args.first().and_then(asks_together) {
                Some(Asks::Each(items)) => items.iter().flat_map(|x| self.rejects_in(x, env, &mut seen.clone(), props)).collect(),
                Some(Asks::Map(_, Expr { k: ExprKind::Fn { body, .. }, .. })) => self.rejects_in(body, env, seen, props),
                _ => error(),
            },
            ExprKind::Call { f, args, .. } => {
                let r = root(f);
                if let ExprKind::Id(n) = &f.k {
                    // A callback's rejection classes are supplied at the application.
                    if self.lookup(env, n).and_then(|id| self.syms[id].param_of).is_some_and(|id| self.syms[id].kind == SymKind::Fn) {
                        return IndexSet::new();
                    }
                    if let Some(id) = self.lookup(env, n).filter(|&id| self.syms[id].server_rejects.is_some()) {
                        return self.sym_server_rejects(id);
                    }
                }
                let mut declared = self.call_rows(e, env).rejects;
                if declared.is_empty() { declared = self.value_of(f, env).rejects.clone(); }
                if !declared.is_empty() { return declared.into_iter().collect(); }
                if let ExprKind::Id(fname) = &f.k {
                    if fname == "until" && self.lookup(env, "until").is_none() {
                        return match args.first() {
                            Some(Expr { k: ExprKind::Fn { body, stmts: None, .. }, .. }) => self.fails_of(body, env, When::Shown, &HashMap::new()).cls,
                            _ => IndexSet::new(),
                        };
                    }
                }
                if let ExprKind::Id(rn) = &r.k {
                    if let Some(s) = self.lookup(env, rn) {
                        let k = self.syms[s].kind;
                        if k == SymKind::Import {
                            return self.syms[s].rejects.clone().unwrap_or_else(error);
                        }
                        if k == SymKind::Server {
                            return if self.syms[s].server_rejects.is_some() { self.sym_server_rejects(s) } else { error() };
                        }
                        if k == SymKind::Fn {
                            if let Some((t, te)) = self.syms[s].fn_tail {
                                if matches!(&f.k, ExprKind::Id(_)) && !seen.contains(&s) {
                                    seen.insert(s);
                                    // CP-9b: each function it calls in turn is a level deeper
                                    if !self.deeper(t) { return error(); }
                                    let out = self.rejects_in(t, te, seen, props);
                                    self.depth.leave();
                                    return out;
                                }
                            }
                            if let Some(rj) = &self.syms[s].rejects {
                                return rj.clone();
                            }
                        }
                        if k == SymKind::Action {
                            // G7: an action fails its caller's await only with what it declares (`rejects(…)`)
                            return self.syms[s].rejects.clone().unwrap_or_default();
                        }
                    }
                }
                // (2026-12-23) an action or a closure reached through a record, a hook, a context or a prop: what its value says
                match self.safe_callee(f, env) {
                    Some(ps) if ps.is_empty() || props.is_some() => { if let Some(all) = props { all.extend(ps); } IndexSet::new() }
                    _ => error(),
                }
            }
            ExprKind::Id(name) => {
                if let Some(s) = self.lookup(env, name) {
                    if let Some((x, xe)) = self.syms[s].expr {
                        if !seen.contains(&s) {
                            seen.insert(s);
                            return self.rejects_in(x, xe, seen, props);
                        }
                    }
                    // G7: a local holding a rejecting action's promise (`let p = save()`) rejects with what that action declares
                    if let Some((x, xe)) = self.syms[s].val {
                        if self.syms[s].kind == SymKind::Value && !seen.contains(&s) && (matches!(x.k, ExprKind::Call { .. }) || self.dropped_action(e, env, false).0.is_some()) {
                            seen.insert(s);
                            return self.rejects_in(x, xe, seen, props);
                        }
                    }
                }
                error()
            }
            _ => error(),
        }
    }
    /// R-f-6: the failures an action body lets out.
    pub(super) fn stmts_fails(&mut self, ss: &'a [Stmt], env0: EId, bound: &HashMap<String, IndexSet<String>>, mut at: When) -> Fails {
        let mut out = Fails::default();
        let region = self.reg(env0);
        let env = self.syms.env(Some(env0), region);
        for s in ss {
            // R-f-6: the click runs up to the first `await`, with what that one is given
            let waits = at == When::Clicked && first_await(std::slice::from_ref(s)).is_some();
            if waits && !clicked::gives_first(s) { at = When::Acting; }
            match &s.k {
                StmtKind::Let { name, e, .. } => {
                    // 07 §5a: what the local is given later fails where it is given, inside the `try` that stands there
                    let f = self.fails_of(crate::locals::first(e), env, at, bound);
                    out.add(f);
                    self.syms.set_value(env, name, 0);
                    let id = self.syms.here(env, name.as_str()).unwrap();
                    self.syms.edit(id).val = Some((e, env));
                }
                StmtKind::Expr(e) => {
                    let f = self.fails_of(e, env, at, bound);
                    out.add(f);
                }
                StmtKind::Return(e) => {
                    if let Some(e) = e {
                        let f = self.fails_of(e, env, at, bound);
                        out.add(f);
                    }
                }
                StmtKind::Write { target, e } | StmtKind::Optimistic { target, e } => {
                    for p in &target.path {
                        if let PathSeg::Expr(x) = p {
                            let f = self.fails_of(x, env, at, bound);
                            out.add(f);
                        }
                    }
                    let f = self.fails_of(e, env, at, bound);
                    out.add(f);
                }
                StmtKind::Throw(e) => {
                    let f = self.fails_of(e, env, at, bound);
                    out.add(f);
                    for c in self.syms.class_of(e, env, bound).split('|') {
                        out.cls.insert(c.to_string());
                    }
                }
                StmtKind::Sif { c, t, f } => {
                    let x = self.fails_of(c, env, at, bound);
                    out.add(x);
                    let x = self.stmts_fails(t, env, bound, at);
                    out.add(x);
                    let x = self.stmts_fails(f, env, bound, at);
                    out.add(x);
                }
                StmtKind::For { name, e, body } => {
                    let x = self.fails_of(e, env, at, bound);
                    out.add(x);
                    let lenv = self.syms.env(Some(env), region);
                    self.syms.set_value(lenv, name, 0);
                    let x = self.stmts_fails(body, lenv, bound, at);
                    out.add(x);
                }
                StmtKind::Try { body, catch_name, catch_classes, handler, fin } => {
                    let b = self.stmts_fails(body, env, bound, at);
                    if let Some(h) = handler {
                        let c = self.syms.catches(catch_classes, env);
                        for x in &b.cls {
                            if !c.caught(x) {
                                out.cls.insert(x.clone());
                            }
                        }
                        for pr in &b.props {
                            let mut pre = pr.pre.clone();
                            pre.push(c.clone());
                            out.props.push(PropRef { excluded: pr.excluded.clone(), comp: pr.comp, field: pr.field.clone(), pre, clicked: pr.clicked });
                        }
                        let mut b2 = bound.clone();
                        if let Some(n) = catch_name {
                            b2.insert(n.clone(), b.cls.iter().filter(|x| c.caught(x)).cloned().collect());
                        }
                        let henv = self.syms.env(Some(env), region);
                        if let Some(n) = catch_name {
                            self.syms.set_value(henv, n, 0);
                        }
                        let x = self.stmts_fails(h, henv, &b2, at);
                        out.add(x);
                    } else {
                        out.add(b);
                    }
                    if let Some(f) = fin {
                        let x = self.stmts_fails(f, env, bound, at);
                        out.add(x);
                    }
                }
                StmtKind::Action(_) | StmtKind::Refresh(_) | StmtKind::Affects(_) => {}
            }
            if waits { at = When::Acting; }
        }
        out
    }
}
impl<'a> Names<'a> {
    pub(super) fn error_key(&self, n: &str, env: EId) -> String {
        self.lookup(env, n).and_then(|s| self[s].error_key.clone()).unwrap_or_else(|| n.into())
    }
    pub(super) fn catches(&self, classes: &Option<Vec<String>>, env: EId) -> Catch {
        Catch::of(classes, |n| self.error_key(n, env))
    }
    /// R-f-3: the class a `throw` fails with — a declared class's construction, a rethrown catch binding, else Error.
    fn class_of(&self, e: &Expr, env: EId, bound: &HashMap<String, IndexSet<String>>) -> String {
        if let ExprKind::Call { f, .. } = &e.k {
            if let ExprKind::Id(n) = &f.k {
                if let Some(s) = self.lookup(env, n).filter(|&s| matches!(self[s].kind, SymKind::ErrClass | SymKind::Import)) {
                    return self[s].error_key.clone().unwrap_or_else(|| n.clone());
                }
            }
        }
        if let ExprKind::Id(n) = &e.k {
            if let Some(b) = bound.get(n) {
                return if b.len() == 1 {
                    b[0].clone()
                } else if !b.is_empty() {
                    b.iter().cloned().collect::<Vec<_>>().join("|")
                } else {
                    "Error".into()
                };
            }
        }
        "Error".into()
    }
}
