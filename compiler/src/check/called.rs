//! C-3, O-4b: what a function calls before its call ends, and so what an effect's apply block runs. One walk (2026-12-19;
//! it replaced `invokes` beside `passes` and `hands`, and the launch that followed each): a body's calls are followed to
//! the parameters, closures, actions and values that each callee and each argument may be.
//!
//! One rule decides where nothing is known: **a function given to a callee that is not known here (a parameter, a part of
//! one, what calling one answers) is run there and then**, with what calling it answers, by the body that gives it.

use super::*;

/// What running a body calls: parameters (its own and those of the callables around it), sources written by the functions
/// it calls (`ANY_WRITE`: any), and the callables of this module it calls.
#[derive(Clone, Default)]
struct Reached {
    params: BTreeSet<(Keeper, At)>,
    writes: BTreeSet<String>,
    calls: IndexSet<Keeper>,
}
/// One thing an expression may be at a field path: a parameter (at its own path), or an expression followed no further, with
/// the rest of the path (its value is selected there).
pub(super) struct Leaf<'a> {
    pub(super) e: &'a Expr,
    pub(super) env: EId,
    pub(super) rest: Vec<String>,
    pub(super) param: Option<(Keeper, At)>,
}
/// An expression in its scope, at a field path.
type Part<'a> = (&'a Expr, EId, Vec<String>);
/// A callable's body, or an effect's apply block.
struct Body<'a> {
    owner: Option<Keeper>,
    run: Option<usize>,
    roots: Vec<(Sub<'a>, EId)>,
}
/// A run's transitive writes and the runs to visit for local diagnostics.
type Settled = (BTreeSet<String>, Vec<usize>);

/// The list methods that answer one of the list's items, and those that answer a list of them.
const ITEM_OF: &[&str] = &["find", "findLast", "at", "pop", "shift", "reduce", "reduceRight"];
const ITEMS_OF: &[&str] = &["filter", "slice", "concat", "reverse", "toReversed", "sort", "toSorted", "splice", "toSpliced", "with", "values", "flat"];

/// Whether a list method's answer holds the list's items as they are.
pub(super) fn holds_items(m: &str) -> bool { ITEM_OF.contains(&m) || ITEMS_OF.contains(&m) || matches!(m, "entries" | "valueOf") }

fn step(k: &str, path: &[String]) -> Vec<String> {
    std::iter::once(k.to_string()).chain(path.iter().cloned()).collect()
}
/// The arguments a call gives at a position (`At::picks`), each with the path its callee goes on with; one after a spread
/// may be at any position from it, and a spread's items too.
pub(super) fn args_at<'a>(args: &[&'a Expr], at: &At) -> Vec<(&'a Expr, Vec<String>)> {
    let (from, on, path) = at.picks();
    let spread = args.iter().position(|a| matches!(a.k, ExprKind::Spread(_))).unwrap_or(args.len());
    args.iter().enumerate().filter_map(|(i, &a)| match &a.k {
        ExprKind::Spread(x) => (on || from >= i).then(|| (&**x, step("*", path))),
        _ if i > spread => (on || from >= spread).then(|| (a, path.to_vec())),
        _ => at.takes(i).then(|| (a, path.to_vec())),
    }).collect()
}

impl<'a> Checker<'a> {
    /// What `x` may be at a field path: through choices, the names of `let`s and equations, `for … of`, records and lists
    /// written here, and what a call answers — an argument it was given (`through`), or what its callee's body answers. A
    /// record or list called whole is each thing it holds.
    pub(super) fn leaves(&self, x: &'a Expr, env: EId, path: &[String]) -> Vec<Leaf<'a>> {
        let mut out = vec![];
        let mut met: HashSet<(*const Expr, Vec<String>, Vec<Keeper>)> = HashSet::new();
        // the callables whose answers are read: a parameter of one is what its call gives (`through`), not a leaf
        let mut work: Vec<(&'a Expr, EId, Vec<String>, Vec<Keeper>)> = vec![(x, env, path.to_vec(), vec![])];
        while let Some((e, env, path, inside)) = work.pop() {
            let path = At(0, path).within(2 * At::DEEPEST).1;
            if !met.insert((e as *const Expr, path.clone(), inside.clone())) { continue; }
            let whole = path.first().is_none_or(|k| k == At::ALL);
            let answers = path.first().is_some_and(|k| k == At::ANSWER || k == At::ALL);
            // past the answer read first; everything below stays everything
            let after = |path: &[String]| if path[0] == At::ALL { path.to_vec() } else { path[1..].to_vec() };
            let within = |k: Keeper| { let mut i = inside.clone(); if !i.contains(&k) { i.push(k); } i };
            match &e.k {
                ExprKind::Spread(x) | ExprKind::Await { e: x, .. } => work.push((x, env, path, inside)),
                ExprKind::If { t, f, .. } => { work.push((t, env, path.clone(), inside.clone())); work.push((f, env, path, inside)); }
                ExprKind::Bin { op, l, r } if matches!(op.as_str(), "??" | "||" | "&&") => { work.push((l, env, path.clone(), inside.clone())); work.push((r, env, path, inside)); }
                ExprKind::Rec(_) | ExprKind::Arr(_) if path.first().is_some_and(|k| k == At::ANSWER) => {}
                ExprKind::Rec(fields) => for x in fields {
                    match x {
                        Field::Spread(v) => work.push((v, env, path.clone(), inside.clone())),
                        Field::Kv { v, .. } if whole => work.push((v, env, path.clone(), inside.clone())),
                        Field::Kv { key, v, computed } => if computed.is_some() || path[0] == "*" || *key == path[0] { work.push((v, env, path[1..].to_vec(), inside.clone())); },
                    }
                },
                // an item: at its index, or after a spread any of them; a name is the list's own method, not an item's
                ExprKind::Arr(items) => {
                    let at = if whole || path[0] == "*" { None } else { match path[0].parse::<usize>() { Ok(i) => Some(i), Err(_) => continue } };
                    let mut spread = false;
                    for (i, x) in items.iter().enumerate() {
                        let on = matches!(x.k, ExprKind::Spread(_));
                        spread |= on;
                        if spread || at.is_none_or(|at| at == i) { work.push((x, env, if whole || on { path.clone() } else { path[1..].to_vec() }, inside.clone())); }
                    }
                }
                ExprKind::Fn { .. } => {
                    if answers { for (r, renv) in self.answers_of(e, env) { work.push((r, renv, after(&path), within(Keeper::L(e as *const Expr as usize)))); } }
                    out.push(Leaf { e, env, rest: path, param: None });
                }
                ExprKind::Id(n) => {
                    let Some(id) = self.lookup(env, n) else { out.push(Leaf { e, env, rest: path, param: None }); continue };
                    let s = &self.syms[id];
                    if let Some((k, i)) = self.syms.parameter_origin(id) {
                        let at = if self.syms.rest_param(k, i) { At::of_rest(i, &path) } else { At(i, path.clone()) };
                        if !inside.contains(&k) { out.push(Leaf { e, env, rest: path, param: Some((k, at.bounded())) }); }
                        continue;
                    }
                    if let Some((xs, scope)) = s.iter_of { work.push((xs, scope, step("*", &path), inside)); continue; }
                    if matches!(s.kind, SymKind::Eq | SymKind::Value) {
                        if let Some((x, scope)) = s.val.or(s.expr) { work.push((x, scope, path, inside)); continue; }
                    }
                    if answers {
                        for (r, renv) in self.answers_of_named(id) { work.push((r, renv, after(&path), within(Keeper::S(id)))); }
                    }
                    out.push(Leaf { e, env, rest: path, param: None });
                }
                // a prop's field is the component's caller's
                ExprKind::Member { o, .. } if matches!(&o.k, ExprKind::Id(n) if self.lookup(env, n).is_some_and(|s| self.syms[s].kind == SymKind::Props)) => out.push(Leaf { e, env, rest: path, param: None }),
                ExprKind::Member { o, p, .. } => work.push((o, env, step(p, &path), inside)),
                ExprKind::Index { o, i, .. } => work.push((o, env, step(&lit_key(i).unwrap_or_else(|| "*".into()), &path), inside)),
                ExprKind::Call { f, .. } => {
                    for (x, xenv, at, runs) in self.through(e, env, &path) { if !runs { work.push((x, xenv, at, inside.clone())); } }
                    if let Some((o, m)) = method_callee(f) {
                        if ITEM_OF.contains(&m.as_str()) { work.push((o, env, step("*", &path), inside.clone())); }
                        if ITEMS_OF.contains(&m.as_str()) { work.push((o, env, path.clone(), inside.clone())); }
                    }
                    // The bound call already has its instance's own keys. Reopening
                    // its declaration would add the unspecialized factory as well.
                    if self.runs.binding(e).is_none() { work.push((f, env, step(At::ANSWER, &path), inside)); }
                    out.push(Leaf { e, env, rest: path, param: None });
                }
                _ => out.push(Leaf { e, env, rest: path, param: None }),
            }
        }
        out
    }
    /// C-3, O-4b: the parameters `x` is, or is a part of, or is what calling one answers: each at its path.
    pub(super) fn parameter_parts(&self, x: &'a Expr, env: EId) -> BTreeSet<(Keeper, At)> {
        self.leaves(x, env, &[]).into_iter().filter_map(|l| l.param).collect()
    }
    /// C-3: read the selected value, including its data fields. A closure's
    /// body contributes only through the result of calling it.
    pub(super) fn input_reads(&self, inputs: &[Expr], env: EId) -> BTreeSet<String> {
        let mut out = BTreeSet::new();
        for e in inputs { self.value_of(e, env).data_reads(&mut |key| { out.insert(key.clone()); }); }
        out
    }
    /// What a closure written here answers: its expression, or each `return`.
    pub(super) fn answers_of(&self, f: &'a Expr, env: EId) -> Vec<(&'a Expr, EId)> {
        let ExprKind::Fn { body, stmts, .. } = &f.k else { return vec![] };
        match stmts { Some(ss) => self.returned_at(ss), None => vec![(body, self.walk.own_env(body, env))] }
    }
    /// What a fn or an action of this module answers.
    pub(super) fn answers_of_named(&self, s: SId) -> Vec<(&'a Expr, EId)> {
        let sy = &self.syms[s];
        match (sy.act_decl, sy.fn_tail) {
            (Some(Decl::Action { body, .. }), _) => self.returned_at(body),
            (_, Some(tail)) if sy.kind == SymKind::Fn => vec![tail],
            _ => vec![],
        }
    }
    fn returned_at(&self, ss: &'a [Stmt]) -> Vec<(&'a Expr, EId)> {
        let mut out = vec![];
        super::held::returned_exprs(ss, &mut out);
        out.into_iter().filter_map(|e| self.walk.node(e).map(|n| (e, n.1))).collect()
    }
    /// The arguments of the call `y` (or of the calls before it: `curry(bump)()`) that its answer is, at a field path, and
    /// (`true`) those that calling it there runs. Its first callee's value says it: a place (`Value::args`) is a parameter,
    /// one level out for each call.
    fn through(&self, y: &'a Expr, env: EId, path: &[String]) -> Vec<(&'a Expr, EId, Vec<String>, bool)> {
        let Some((g, genv, chain)) = self.syms.call_chain(y, env) else { return vec![] };
        let value = self.value_of(g, genv);
        let mut v: &Value = &value;
        for _ in &chain { match &v.result { Some(r) => v = r, None => return vec![] } }
        let (path, deep) = At::split_all(path);
        let answers = path.iter().filter(|k| *k == At::ANSWER).count();
        let mut out = vec![];
        v.select_path(path).reached(deep, &mut |t, m| {
            let mut place = |(d, arg, p): &(usize, Argument, Vec<String>), then: &[String]| {
                let Some(&(args, aenv)) = d.checked_sub(answers + m.level).and_then(|d| chain.len().checked_sub(d + 1)).map(|i| &chain[i]) else { return };
                let mut at = p.clone();
                at.extend(then.iter().filter(|k| *k != crate::value::SNAPSHOT).cloned());
                if m.all { at.push(At::ALL.into()); }
                let at = match arg { Argument::One(i) => At(*i, at), Argument::Tail { rest } => At::of_rest(*rest, &at), Argument::Context { .. } => return };
                out.extend(args_at(&args.iter().collect::<Vec<_>>(), &at.bounded()).into_iter().map(|(x, p)| (x, self.walk.own_env(x, aenv), p, m.runs)));
            };
            for a in &t.args { place(a, &[]); }
            for (target, _, p, _) in &t.answers { for a in &target.args { place(a, &step(At::ANSWER, p)); } }
        });
        out
    }
    /// Each part is called: the parameters, callables and writes it reaches.
    fn call_parts(&self, mut work: Vec<Part<'a>>, out: &mut Reached) {
        let mut met: HashSet<(*const Expr, Vec<String>)> = HashSet::new();
        while let Some((x, env, path)) = work.pop() {
            if !met.insert((x as *const Expr, path.clone())) { continue; }
            for l in self.leaves(x, env, &path) {
                if let Some(p) = l.param { out.params.insert(p); continue; }
                let (path, deep) = At::split_all(&l.rest);
                let own = match &l.e.k {
                    ExprKind::Fn { .. } => Some(Keeper::L(l.e as *const Expr as usize)),
                    ExprKind::Id(n) => self.lookup(l.env, n).filter(|&s| matches!(self.syms[s].kind, SymKind::Action | SymKind::Fn)).map(Keeper::S),
                    _ => None,
                }.filter(|_| path.is_empty());
                out.calls.extend(own);
                // A precise selection can be a function or a container
                // from a different write. Calling the former doesn't call
                // the contents of the latter. Whole and unknown calls
                // still reach every possible child.
                let receiver = self.value_of(l.e, l.env);
                let mut target = receiver.select_path(path);
                if !path.is_empty() && !deep && !target.opaque && !path.iter().any(|k| k == "*") {
                    target.to_mut().fields.clear();
                }
                target.reached(deep, &mut |t, _| {
                    if t.opaque { out.writes.insert(super::held::ANY_WRITE.into()); }
                    out.writes.extend(t.writes.iter().cloned());
                    out.calls.extend(t.local.iter().copied());
                });
                if matches!(l.e.k, ExprKind::Call { .. }) {
                    work.extend(self.through(l.e, l.env, &l.rest).into_iter().filter(|p| p.3).map(|(x, env, p, _)| (x, env, p)));
                }
            }
        }
    }
    /// A call in a body: its callee, and the arguments that callee calls — all of them, where it is not known.
    fn call(&self, f: &'a Expr, args: &'a [Expr], at: EId, out: &mut Reached) {
        let own = |x: &'a Expr| self.walk.own_env(x, at);
        let invoked = |f: &'a Expr| if self.parameter_parts(f, own(f)).is_empty() { self.value_of(f, own(f)).invokes.clone() } else { vec![At::every()].into() };
        let all: Vec<&'a Expr> = args.iter().collect();
        let given = |ats: &[At]| ats.iter().flat_map(|at| args_at(&all, at)).map(|(x, p)| (x, own(x), p)).collect::<Vec<Part<'a>>>();
        let mut work = given(&invoked(f));
        work.push((f, own(f), vec![]));
        if matches!(&f.k, ExprKind::Id(n) if matches!(n.as_str(), "onFlush" | "onSettled") && self.lookup(own(f), n).is_none()) { work.extend(given(&[At::whole(0)])); }
        // a list method calls its callback with the list's items (and the list, and what the callback answered before)
        if let (Some((o, m)), Some(cb)) = (method_callee(f).filter(|(_, m)| DRAFT_CALLBACKS.contains(&m.as_str())), args.first()) {
            work.push((cb, own(cb), vec![]));
            let item_first = crate::reads::ITEM_FIRST.contains(&m.as_str());
            for at in invoked(cb) {
                let (from, on, path) = at.picks();
                for i in from..if on { 4 } else { from + 1 } {
                    let (item, list) = (step("*", path), path.to_vec());
                    match (i, item_first, m.starts_with("reduce")) {
                        (0, true, _) | (1, _, true) | (0 | 1, false, false) => work.push((o, own(o), item)),
                        (2, true, _) | (3, _, true) => work.push((o, own(o), list)),
                        // what it answered before may hold any item
                        (0, _, true) => {
                            work.push((o, own(o), step("*", &[At::ALL.into()])));
                            if let Some(x) = args.get(1) { work.push((x, own(x), list.clone())); }
                            work.push((cb, own(cb), step(At::ANSWER, &list)));
                        }
                        _ => {}
                    }
                }
            }
        }
        self.call_parts(work, out);
    }
    fn reached_by(&self, roots: &[(Sub<'a>, EId)]) -> Reached {
        let mut out = Reached::default();
        for &(body, at) in roots {
            body.visit(&mut |n| match n {
                Node::E(Expr { k: ExprKind::Fn { .. } | ExprKind::ServerFn { .. }, .. }) => false,
                Node::E(e @ Expr { k: ExprKind::Call { f, args, .. }, .. }) => { self.call(f, args, self.walk.own_env(e, at), &mut out); true }
                _ => true,
            });
        }
        out
    }
    /// For a message: the first call of a run's body that may call a function the checker cannot follow, and the type that
    /// says so, where one is written.
    pub(super) fn unfollowed(&self, run: usize, env: EId) -> Option<(String, Option<String>)> {
        let mut found = None;
        Sub::S(self.runs.stmts(run)).visit(&mut |n| {
            let Node::E(e @ Expr { k: ExprKind::Call { f, args, .. }, .. }) = n else { return found.is_none() };
            if found.is_some() { return false; }
            let (at, mut out) = (self.walk.own_env(e, env), Reached::default());
            self.call(f, args, at, &mut out);
            if out.writes.contains(super::held::ANY_WRITE) {
                found = Some((show(f), std::iter::once(&**f).chain(args).find_map(|x| self.unread_type(x, self.walk.own_env(x, at)))));
            }
            found.is_none()
        });
        found
    }
    /// What calling the returned cleanup writes.
    pub(super) fn reached_from(&self, e: &'a Expr, env: EId) -> BTreeSet<String> {
        let mut out = Reached::default();
        self.call_parts(vec![(e, self.walk.own_env(e, env), vec![])], &mut out);
        out.writes
    }
    /// Publish both facts together. An earlier read of a changed fact
    /// requires another round with a fresh cache. This includes reads
    /// that contributed to a shared summary. The final widening has no
    /// following round, so reach_calls clears its cache unconditionally.
    fn publish_calls(&mut self, owner: Option<Keeper>, old: &Reached, new: &Reached, widen: Option<usize>) -> bool {
        let changed = old.params != new.params || old.writes != new.writes;
        let Some(owner) = owner else { return changed && self.sharing.replaying() };
        let mut ats = vec![];
        if let Some(arity) = widen {
            ats = (0..arity).map(|i| At(i, vec![At::ALL.into()])).collect();
        } else {
            for (_, at) in new.params.iter().filter(|(k, _)| *k == owner) { At::join(&mut ats, at.clone()); }
        }
        let writes = new.writes.iter().cloned().collect();
        match owner {
            Keeper::S(s) => { let sym = self.syms.edit(s); sym.sig_invokes = ats; sym.sig_writes = writes; }
            Keeper::L(f) => self.runs.set_calls(f, ats, writes),
        }
        changed && self.sharing.earlier(owner)
    }

    /// C-3: publish calls and writes together. Each call reads the keys of
    /// its actual receiver, including a binding inside another factory.
    /// Visit callees first so chains normally settle in two passes.
    pub(super) fn reach_calls(&mut self, runs: &[LostRun]) -> Vec<Settled> {
        let mut bodies: Vec<Body<'a>> = vec![];
        let mut index: HashMap<Keeper, usize> = HashMap::new();
        // a callable met twice (none is expected) is the union of its bodies
        let mut add = |owner: Option<Keeper>, run: Option<usize>, mut roots: Vec<(Sub<'a>, EId)>| {
            if let Some(&i) = owner.and_then(|k| index.get(&k)) { bodies[i].roots.append(&mut roots); return; }
            if let Some(k) = owner { index.insert(k, bodies.len()); }
            bodies.push(Body { owner, run, roots });
        };
        for s in 0..self.syms.len() {
            let sy = &self.syms[s];
            if sy.kind != SymKind::Fn || sy.from_module.is_some() || sy.imported.is_some() { continue; }
            let (Some((tail, env)), Some(Decl::Fn { decls, .. })) = (sy.fn_tail, sy.fn_decl) else { continue };
            add(Some(Keeper::S(s)), None, vec![(Sub::D(decls.as_slice()), env), (Sub::E(tail), env)]);
        }
        for (i, (_, scope, _, me, arrow)) in runs.iter().enumerate() {
            let owner = me.map(Keeper::S).or(arrow.map(|f| Keeper::L(f as usize)));
            if owner.is_none() && !self.runs.applied(i) { continue; }
            add(owner, Some(i), vec![(Sub::S(self.runs.stmts(i)), *scope)]);
        }
        for &(e, env, _) in self.walk.nodes() {
            if let ExprKind::Fn { stmts: None, body, .. } = &e.k { add(Some(Keeper::L(e as *const Expr as usize)), None, vec![(Sub::E(body), env)]); }
        }
        let order = self.callees_first(&bodies, &index);
        let mut arity: HashMap<Keeper, usize> = HashMap::new();
        for s in 0..self.syms.len() {
            if let Some((k, ix)) = self.syms.parameter_origin(s) { let a = arity.entry(k).or_default(); *a = (*a).max(ix + 1); }
        }
        let bound = bodies.len() + (1 + arity.values().sum::<usize>()) * (At::DEEPEST + 2);
        let direct: Vec<BTreeSet<String>> = runs.iter().map(|(facts, scope, ..)| facts.writes.iter()
            .filter_map(|w| self.lookup(*scope, &w.name).and_then(|s| self.runs.source_key(s)).cloned()).collect()).collect();
        let mut reached = vec![Reached::default(); bodies.len()];
        for round in 0..=bound {
            let mut changed = false;
            self.sharing.begin_round();
            // a round's inferences share their results: the last round changes nothing
            self.sharing.freeze(true);
            for &i in &order {
                let mut r = self.reached_by(&bodies[i].roots);
                // the parameters of the callables around it that a callable it calls calls
                for k in &r.calls {
                    let Some(&j) = index.get(k) else { continue };
                    self.sharing.consulted(*k);
                    r.params.extend(reached[j].params.iter().filter(|(p, _)| p != k).cloned());
                }
                if let Some(j) = bodies[i].run { r.writes.extend(direct[j].iter().cloned()); }
                if round == bound { r.writes.insert(super::held::ANY_WRITE.into()); }
                let owner = bodies[i].owner;
                let widen = (round == bound).then(|| owner.and_then(|k| arity.get(&k).copied()).unwrap_or(0));
                changed |= self.publish_calls(owner, &reached[i], &r, widen);
                reached[i] = r;
            }
            self.sharing.boundary(false);
            if round == bound { self.sharing.changed(); }
            if !changed { break; }
        }
        self.sharing.finish_rounds();
        // W-6 uses the same selected callees as C-3. Calling a function
        // stored in a record differs from storing the record itself.
        for (e, env, line, place) in self.closures.take_setters() {
            let v = self.value_of(e, env);
            if v.effect.is_none() && v.local.is_empty() && v.writes.is_empty() && v.mutates.is_empty() && !matches!(e.k, ExprKind::Fn { .. }) { continue; }
            if !matches!(e.k, ExprKind::Fn { .. }) && v.mutates_at(&[], 8).iter().any(|a| a.takes(0)) {
                self.line = line;
                self.err_site(e.span, "MUTATION_IN_PLACE", "W-1a", format!("{} mutates its borrowed argument. Return a changed copy for `{place}` instead.", show(e)));
            }
            let mut todo: Vec<_> = v.local.iter().copied().collect();
            if matches!(e.k, ExprKind::Fn { .. }) { todo.push(Keeper::L(e as *const Expr as usize)); }
            let mut seen = HashSet::new();
            let mut action = todo.is_empty() && v.effect == Some(Effect::Action);
            let mut write = v.writes.iter().any(|w| w != super::held::ANY_WRITE);
            while let Some(k) = todo.pop() {
                if !seen.insert(k) { continue; }
                if matches!(k, Keeper::S(id) if self.syms[id].kind == SymKind::Action) { action = true; break; }
                let Some(&i) = index.get(&k) else { continue };
                if let Some(j) = bodies[i].run {
                    let facts = &runs[j].0;
                    write |= !facts.writes.is_empty() || !facts.guessed.is_empty() || facts.inline;
                    action |= facts.calls.iter().any(|c| {
                        // SAFETY: these are callee expressions in this module.
                        let f = unsafe { &*c.f };
                        self.value_of(f, self.walk.own_env(f, runs[j].1)).effect == Some(Effect::Action)
                    });
                }
                todo.extend(reached[i].calls.iter().copied());
            }
            if action || write {
                self.line = line;
                let (code, what) = if action { ("ACTION_IN_SETTER", "starts an action") } else { ("WRITE_IN_SETTER", "writes or guesses state") };
                self.err_site(e.span, code, "W-6", format!("The updater for `{place}` {what}. Return only the replacement. Move the other work into the surrounding handler or action."));
            }
        }
        let mut out = vec![Settled::default(); runs.len()];
        for (i, body) in bodies.iter().enumerate() {
            let Some(j) = body.run else { continue };
            out[j].0 = std::mem::take(&mut reached[i].writes);
            if self.runs.applies_empty() { continue; }
            let mut seen = HashSet::new();
            let mut stack = vec![i];
            while let Some(n) = stack.pop() {
                if !seen.insert(n) { continue; }
                for k in &reached[n].calls {
                    let Some(&b) = index.get(k) else { continue };
                    match bodies[b].run { Some(r) => out[j].1.push(r), None => stack.push(b) }
                }
            }
        }
        out
    }
    /// The bodies, each after those of the callables it names (through aliases), depth first.
    fn callees_first(&self, bodies: &[Body<'a>], index: &HashMap<Keeper, usize>) -> Vec<usize> {
        let deps: Vec<Vec<usize>> = bodies.iter().map(|b| {
            let mut out: IndexSet<usize> = IndexSet::new();
            for &(body, at) in &b.roots {
                body.visit(&mut |n| {
                    let Node::E(e) = n else { return true };
                    let env = self.walk.own_env(e, at);
                    let k = match &e.k {
                        ExprKind::Fn { .. } => Some(Keeper::L(e as *const Expr as usize)),
                        ExprKind::Id(name) => self.lookup(env, name).and_then(|s| if index.contains_key(&Keeper::S(s)) { Some(Keeper::S(s)) } else { self.syms.closure_of(e, env).map(|(g, _)| Keeper::L(g as *const Expr as usize)) }),
                        _ => None,
                    };
                    out.extend(k.and_then(|k| index.get(&k).copied()));
                    true
                });
            }
            out.into_iter().collect()
        }).collect();
        let mut order: Vec<usize> = Vec::with_capacity(bodies.len());
        let mut entered = vec![false; bodies.len()];
        for start in 0..bodies.len() {
            if std::mem::replace(&mut entered[start], true) { continue; }
            let mut stack = vec![(start, 0usize)];
            while let Some((v, i)) = stack.last_mut() {
                if let Some(&w) = deps[*v].get(*i) {
                    *i += 1;
                    if !std::mem::replace(&mut entered[w], true) { stack.push((w, 0)); }
                } else { order.push(*v); stack.pop(); }
            }
        }
        order
    }
}
