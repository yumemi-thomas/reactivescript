//! The callbacks a declared call takes, by position: tracked, a handler, keyed work (MO-10b, MO-10l).

use super::*;

impl<'a> Checker<'a> {
    /// MO-10l: what a value reads that can change, by leaf, with how it is written: a source, a prop's field
    /// (`p:region:field`, `*` for all of them), a context, or a name the checker cannot see into (a parameter, a row, a JS
    /// result). An equation, a local, a closure and a local fn are seen through to what they read.
    fn read_leaves(&self, n: Node, env: EId, bound: &HashSet<String>, seen: &mut HashSet<SId>, out: &mut BTreeMap<String, String>) {
        let Node::E(e) = n else {
            // a statement body: a `let` binds a name for what follows, which is the closure's own
            let mut inner = bound.clone();
            if let Node::S(Stmt { k: StmtKind::Let { name, .. }, .. }) = n { inner.insert(name.clone()); }
            for c in children(n, false) { self.read_leaves(c, env, &inner, seen, out); }
            return;
        };
        match &e.k {
            ExprKind::Member { o, p, .. } if matches!(&o.k, ExprKind::Id(n) if !bound.contains(n) && self.lookup(env, n).is_some_and(|s| matches!(self.syms[s].kind, SymKind::Props | SymKind::Source))) => {
                let ExprKind::Id(n) = &o.k else { unreachable!() };
                let s = self.lookup(env, n).unwrap();
                let base = if self.syms[s].kind == SymKind::Props { format!("p:{}", self.syms[s].region) } else { format!("s:{s}") };
                out.insert(format!("{base}:{p}"), format!("{n}.{p}"));
            }
            ExprKind::Id(n) | ExprKind::Pre { name: n, .. } => {
                if bound.contains(n) { return; }
                let Some(s) = self.lookup(env, n) else { return };
                let sy = &self.syms[s];
                match sy.kind {
                    SymKind::Props => { out.insert(format!("p:{}:*", sy.region), n.clone()); }
                    SymKind::Source => { out.insert(format!("s:{s}:*"), n.clone()); }
                    SymKind::Eq | SymKind::Value => {
                        let through = sy.expr.or(sy.val).filter(|_| sy.param_ix.is_none() && sy.row_of.is_none());
                        match through {
                            Some((x, xenv)) => if seen.insert(s) { self.read_leaves(Node::E(x), xenv, &HashSet::new(), seen, out); },
                            None if sy.kind == SymKind::Eq || self.regions[sy.region].depth > 0 => { out.insert(format!("v:{s}"), n.clone()); }
                            None => {}
                        }
                    }
                    SymKind::Fn => {
                        if let Some((tail, tenv)) = sy.fn_tail {
                            if seen.insert(s) {
                                let params = sy.params.iter().flatten().filter_map(|p| self.lookup(tenv, &p.name)).collect::<Vec<_>>();
                                self.read_leaves(Node::E(tail), tenv, &HashSet::new(), seen, out);
                                for param in params { out.remove(&format!("v:{param}")); }
                            }
                        }
                    }
                    _ => {}
                }
            }
            ExprKind::Use(n) => {
                let key = self.lookup(env, n).and_then(|s| self.syms[s].ctx.as_ref().map(|c| c.key.clone())).unwrap_or_else(|| n.clone());
                out.insert(format!("c:{key}"), format!("use {n}"));
            }
            ExprKind::Fn { params, .. } => {
                let mut inner = bound.clone();
                inner.extend(params.iter().cloned());
                for c in children(n, false) { self.read_leaves(c, env, &inner, seen, out); }
            }
            _ => for c in children(n, false) { self.read_leaves(c, env, bound, seen, out); },
        }
    }
    /// MO-10l: work a declaration says is cached under a key reads nothing the key does not: else what was cached for one
    /// value of that input is answered for another (KEY_MISSES_INPUT).
    fn keyed_inputs(&mut self, args: &'a [Expr], s: SId, env: EId) {
        if self.syms[s].keyed.is_empty() { return; }
        let keys = self.syms.marked_args(env, args, &self.syms[s].keys);
        let keyed = self.syms.marked_args(env, args, &self.syms[s].keyed);
        let mut held = BTreeMap::new();
        for (_, k, scope) in &keys { self.read_leaves(Node::E(k), *scope, &HashSet::new(), &mut HashSet::new(), &mut held); }
        let name = self.syms[s].name.clone();
        let key_names: Vec<String> = keys.iter().map(|(n, _, _)| n.clone()).collect();
        let what = if key_names.is_empty() { "no argument marked `key`".to_string() } else { key_names.join(" or ") };
        for (field, work, scope) in keyed {
            let mut reads = BTreeMap::new();
            self.read_leaves(Node::E(work), scope, &HashSet::new(), &mut HashSet::new(), &mut reads);
            // by how each is written, in order: the leaves' own identities are the checker's
            let missing: BTreeSet<String> = reads.into_iter().filter(|(leaf, _)| {
                let all = (leaf.starts_with("p:") || leaf.starts_with("s:")) && leaf.rsplit_once(':').is_some_and(|(r, _)| held.contains_key(&format!("{r}:*")));
                !held.contains_key(leaf) && !all
            }).map(|(_, shown)| shown).collect();
            for shown in missing {
                {
                    self.err(
                        "KEY_MISSES_INPUT",
                        "MO-10l",
                        format!("{name}(…): {field} reads {shown}, which {what} does not: what is cached for one {shown} would be answered for another — read it in the key too"),
                    );
                }
            }
        }
    }
    /// R-f-6 / MO-10g (2026-12-14): the callback positions a call hands the host, as the callee's summary says them
    /// (`voids`, `handlers` on its `result`, from `js_call_contract`): a declared fn, a method of a declared JS result —
    /// through an alias of its type or of the callback's, an `.rx` hook's answer, a signature. A rejecting action given
    /// where the host discards the answer escapes (`REJECTION_DROPPED`); a closure written where it calls later is a
    /// handler's. The whole argument, or a field of a record literal given there. The ref's `callbackPositions`.
    pub(super) fn callback_positions(&mut self, f: &Expr, args: &'a [Expr], env: EId, ctx: Ctx) {
        let callee = self.value_of(f, env);
        let method = method_callee(f).filter(|(_, p)| crate::reads::ITER_METHODS.contains(&p.as_str()) && callee.result.as_ref().is_none_or(|r| r.handlers.is_empty() && r.voids.is_empty()));
        // EF-5a: a closure a list's method or a declared `() => void` is given runs during this call
        if method.is_some() { for a in args { self.releases.runs_now(a); } }
        if let (Some((_, p)), Some(a)) = (method, args.first()) { if p == "forEach" { self.releases.answer_dropped(a, env, ctx.apply && !ctx.later, self.line); } }
        let action = callee.effect == Some(Effect::Action);
        let Some(r) = callee.result.as_deref() else { return };
        // Astra P1 (2026-12-14): an index signature's field "*" (`{ [k: string]: Later }`, `Record<string, Cb>`, an array's
        // element) is every key the type does not name — each field of a record literal, each item of a list. Read as the
        // key "*", it matched none, and the closures and actions given there went unread.
        // 2026-12-14: a nested position (`{ opts: { cb: Listener } }`, `opts.a[*]`, a tuple's slot) is read through the
        // record and list literals given there, a step at a time; it was read at the first step only, and a rejecting
        // action or a promise-answering closure nested deeper reached the void host unread. A name (a shared record) is
        // read where it is given whole, never wrapped at its definition.
        let named: HashSet<(usize, String)> = r.handlers.iter().chain(&r.voids).filter(|(_, p)| p.last().is_some_and(|k| k != "*")).map(|(i, p)| (*i, p.join("\0"))).collect();
        // A name given on the way (`{ inner }`, `nested(o)`) or a record spread (`{ ...base }`) is followed to the equation
        // it names, for the drop only (`via`): its definition is shared, so it is neither wrapped nor made a handler's there.
        type Hit<'e> = (&'e Expr, EId, bool, Vec<String>);
        #[allow(clippy::too_many_arguments)]
        fn walk<'e>(e: &'e Expr, env: EId, via: bool, path: &[String], seen: &mut Vec<String>, i: usize, named: &HashSet<(usize, String)>, resolve: &dyn Fn(EId, &str) -> Option<(&'e Expr, EId)>, depth: usize, out: &mut Vec<Hit<'e>>) {
            let Some((key, rest)) = path.split_first() else { out.push((e, env, via, seen.clone())); return };
            if depth > 16 { return; }
            let step = |v: &'e Expr, env: EId, via: bool, k: &str, rest: &[String], seen: &mut Vec<String>, out: &mut Vec<Hit<'e>>| {
                seen.push(k.to_string()); walk(v, env, via, rest, seen, i, named, resolve, depth + 1, out); seen.pop();
            };
            match &e.k {
                ExprKind::Id(n) => if let Some((d, denv)) = resolve(env, n) { walk(d, denv, true, path, seen, i, named, resolve, depth + 1, out); },
                ExprKind::Rec(fs) if key == "*" => for fl in fs {
                    match fl {
                        Field::Kv { key: k, v, .. } => { seen.push(k.clone()); let skip = named.contains(&(i, seen.join("\0"))); seen.pop(); if !skip { step(v, env, via, k, rest, seen, out); } }
                        Field::Spread(x) => walk(x, env, via, path, seen, i, named, resolve, depth + 1, out),
                    }
                },
                ExprKind::Rec(fs) => for fl in fs.iter().rev() {
                    match fl {
                        Field::Kv { key: k, v, .. } if k == key => { step(v, env, via, key, rest, seen, out); break; }
                        Field::Spread(x) => { let n = out.len(); walk(x, env, via, path, seen, i, named, resolve, depth + 1, out); if out.len() > n { break; } }
                        _ => {}
                    }
                },
                // review P1 (2026-12-14): each element is recorded at its concrete index, so a tuple callee's `answered` at "0" meets it
                ExprKind::Arr(items) if key == "*" => for (n, v) in items.iter().enumerate().filter(|(_, v)| !matches!(v.k, ExprKind::Spread(_))) {
                    let at = if items[..n].iter().any(|v| matches!(v.k, ExprKind::Spread(_))) { key.to_string() } else { n.to_string() };
                    step(v, env, via, &at, rest, seen, out);
                },
                ExprKind::Arr(items) => if let Ok(n) = key.parse::<usize>() {
                    if !items[..items.len().min(n + 1)].iter().any(|v| matches!(v.k, ExprKind::Spread(_))) {
                        if let Some(v) = items.get(n) { step(v, env, via, key, rest, seen, out); }
                    }
                },
                _ => {}
            }
        }
        let resolve = |env: EId, n: &str| -> Option<(&'a Expr, EId)> { self.lookup(env, n).and_then(|s| self.syms[s].expr) };
        let at = |i: usize, path: &[String]| -> Vec<Hit<'a>> {
            if args[..args.len().min(i + 1)].iter().any(|a| matches!(a.k, ExprKind::Spread(_))) { return vec![]; }
            let Some(a) = args.get(i) else { return vec![] };
            let mut out = vec![];
            walk(a, env, false, path, &mut vec![], i, &named, &resolve, 0, &mut out);
            out
        };
        let handler_hits: Vec<Vec<Hit<'a>>> = r.handlers.iter().map(|(i, p)| at(*i, p)).collect();
        let void_hits: Vec<Vec<Hit<'a>>> = r.voids.iter().map(|(i, p)| at(*i, p)).collect();
        // review P1 (2026-12-14): a position is a handler's only when no callee it may be calls it in its computation (a
        // run there: the other member of a union, the other branch of a choice), and the answer is erased only when no
        // callee reads it (`answered`); a possible drop is still a drop for rejection checking.
        // the same position: "*" is every key the type does not name, never a named one (`{ loader: Cb; [k: string]: Listener }`)
        // 2026-12-14: compared at the field each closure is given at (`c`), not at the position's spelling — a callee's
        // "*" covers `loader` when another callee it may be (a choice's other branch, a union's other member) names and
        // reads `loader`; compared by spelling, `(c ? setter : reader)({ loader: () => n })` erased reader's answer and made
        // the closure a handler's. A "*" on the reading side covers every key (it may be another callee's), so within one
        // object a named void beside a reading "*" keeps its answer — the safe side.
        let meets = |p: &[String], c: &[String]| p.len() == c.len() && p.iter().zip(c).all(|(a, b)| a == "*" || a == b);
        let ran = |i: usize, c: &[String]| r.runs.iter().any(|(t, _, _)| t.args.iter().any(|(d, a, p)| *d == 0 && *a == Argument::One(i) && meets(&p.iter().filter(|k| !k.starts_with("\0repeat:")).cloned().collect::<Vec<_>>(), c)));
        let read = |i: usize, c: &[String]| r.answered.iter().any(|(j, p)| *j == i && meets(p, c));
        for ((i, _), hits) in r.handlers.iter().zip(&handler_hits) {
            for (v, _, via, c) in hits { if !via && !ran(*i, c) && matches!(v.k, ExprKind::Fn { .. }) { self.closures.is_given(*v); } }
        }
        for ((i, _), hits) in r.voids.iter().zip(&void_hits) {
            for &(v, venv, via, ref c) in hits {
                let erase = !read(*i, c);
                let now = c.is_empty() && !action && ran(*i, c) && !self.closures.is_callback(v);
                if now { self.releases.runs_now(v); }
                if erase && !via { self.releases.answer_dropped(v, venv, now && ctx.apply && !ctx.later, self.line); }
                self.drops.host(v, venv, self.line);
                if !erase || via { continue; }
                // EF-7b/7c: what the lowerings do there — a statement closure answers nothing already; a literal is no function
                match &v.k {
                    ExprKind::Fn { stmts: Some(_), .. } | ExprKind::Lit(_) | ExprKind::Spread(_) => {}
                    _ => self.calls.discards(v),
                }
            }
        }
    }
    /// MO-10g: closures passed where a declared JS fn takes a callback — their bodies are imperative scope, as a handler's.
    pub(super) fn mark_callbacks(&mut self, args: &'a [Expr], s: SId, env: EId) {
        self.keyed_inputs(args, s, env);
        if let Some(g) = self.syms[s].generated.clone() {
            // MO-8l: a closure a generated draft's fn is given — directly or in a record or list — may be a handler's
            // (called later) or called while it computes: undecided. A statement-bodied one is accepted as a handler's,
            // with advice, and its body checked as one (a write there while rendering is Solid's dev-time report)
            fn closures<'e>(e: &'e Expr, out: &mut Vec<&'e Expr>) {
                match &e.k {
                    ExprKind::Fn { .. } => out.push(e),
                    ExprKind::Rec(fs) => for f in fs { if let Field::Kv { v, .. } = f { closures(v, out); } },
                    ExprKind::Arr(xs) => for x in xs { closures(x, out); },
                    _ => {}
                }
            }
            let mut found = vec![];
            for a in args { closures(a, &mut found); }
            let name = self.syms[s].name.clone();
            for c in found {
                if !matches!(c.k, ExprKind::Fn { stmts: Some(_), .. }) { continue; }
                if self.opts.drafts_advice.is_none() {
                    // refused where reactive scope would refuse it (the closure's own check), the draft named
                    self.closures.undecided_by(c, g.clone(), format!("{name}(…)"));
                } else if self.closures.is_given(c) {
                    self.report.draft_advice(c.span, self.line, "REACTIVE_WRITE_IN_OWNED_SCOPE", "W-2", format!("a statement-bodied closure given to {name}(…) in reactive scope (SC-3: a closure created here is a pure function)"), &g, DRAFT_HANDLER_Q);
                }
            }
        }
        let cbs = self.syms[s].cbs.clone();
        // AC-1h: the callbacks a JS function is given in one call — at a `handler` position, or a record field declared a
        // callback — which it may call in one change (D-7)
        if !cbs.is_empty() && (self.syms[s].kind == SymKind::Import || self.syms[s].foreign.is_some()) && self.calls.first_given(args) {
            let mut members = vec![];
            for (i, a) in args.iter().enumerate() {
                let Some(Some((whole, fields))) = cbs.get(i) else { continue };
                if *whole { members.push((a as *const Expr, env)); }
                else if let ExprKind::Rec(fs) = &a.k {
                    for f in fs {
                        if let Field::Kv { key, v, .. } = f { if fields.contains(key) { members.push((v as *const Expr, env)); } }
                    }
                }
            }
            self.runs.one_host(members);
        }
        for (i, a) in args.iter().enumerate() {
            let Some(Some((whole, fields))) = cbs.get(i) else { continue };
            if *whole {
                if matches!(a.k, ExprKind::Fn { .. }) {
                    self.closures.is_given(a);
                }
            } else if let ExprKind::Rec(fs) = &a.k {
                for f in fs {
                    if let Field::Kv { key, v, .. } = f {
                        if fields.contains(key) && matches!(v.k, ExprKind::Fn { .. }) {
                            self.closures.is_given(v);
                        }
                    }
                }
            }
        }
    }
}
impl<'a> Names<'a> {
    /// MO-10l: the arguments of a call a declaration marks (`key`, `keyed`): each whole argument, or a field of a record one.
    fn marked_args(&self, env: EId, args: &'a [Expr], marks: &[Option<(bool, Vec<String>)>]) -> Vec<(String, &'a Expr, EId)> {
        let mut out = vec![];
        for (i, a) in args.iter().enumerate() {
            let Some(Some((whole, fields))) = marks.get(i) else { continue };
            if *whole {
                out.push((format!("argument {}", i + 1), a, env));
                continue;
            }
            let (mut record, mut scope) = (a, env);
            let mut seen = HashSet::new();
            while let ExprKind::Id(name) = &record.k {
                let Some(id) = self.lookup(scope, name) else { break };
                let sy = &self[id];
                if !seen.insert(id) || !matches!(sy.kind, SymKind::Eq | SymKind::Value) { break; }
                let Some(next) = sy.expr.or(sy.val) else { break };
                (record, scope) = next;
            }
            if let ExprKind::Rec(fs) = &record.k {
                for f in fs {
                    if let Field::Kv { key, v, .. } = f {
                        if fields.contains(key) { out.push((key.clone(), v, scope)); }
                    }
                }
            }
        }
        out
    }
}
