//! What a fn, an action or a callback changes in place (W-9), to a fixpoint over the module.

use super::*;

type FrameKey = (usize, usize);

/// What a call changes, expressed in the caller's values both for
/// checking it there and for forwarding it through another helper.
pub(super) struct Mutation<'a> {
    pub arg: usize,
    pub receiver: Option<&'a Expr>,
    pub value: Value,
    pub callback: bool,
    pub item: bool,
    method: Option<String>,
}

fn method_receiver<'a>(f: &'a Expr, args: &'a [Expr]) -> Option<(&'a Expr, String)> {
    let (o, p) = method_callee(f)?;
    if matches!(p.as_str(), "call" | "apply" | "bind") {
        if let (Some(receiver), Some((_, name))) = (args.first(), method_callee(o)) { return Some((receiver, name)); }
    }
    Some((o, p))
}

fn receiver_path(path: &[String]) -> (&[String], Option<&str>) {
    match path.split_last() {
        Some((m, p)) if array_mutator(m) || m == "*" || At::key_arg(m).is_some() => (p, Some(m)),
        _ => (path, None),
    }
}

/// W-1a: the functions the walk is in, the calls in each, and what each changes of its parameters.
#[derive(Default)]
pub(super) struct Frames<'a> {
    /// W-1a (2026-12-15): the functions the walk is in, outermost first (a fn's, a closure's), and the calls in each
    /// one's body; what each changes of its parameters is read from them on demand (`frame_mutates`)
    open: Vec<Frame<'a>>,
    /// (2026-12-18) in the order the walk met them, as the reference's `frameSites`: the fixpoint below visits them in that
    /// order, so where a reading first passes the depth limit (CP-9b), and the line it is refused at, is the same in both
    /// checkers and from run to run (a hash order made it vary: a 200-fn chain was refused at line 174, or 133)
    sites: IndexMap<FrameKey, Vec<FrameSite<'a>>, rustc_hash::FxBuildHasher>,
    seen: FxHashSet<*const Expr>,
    changes: RefCell<FxHashMap<FrameKey, Vec<At>>>,
    busy: RefCell<FxHashSet<FrameKey>>,
    #[cfg(test)]
    transfers: Cell<usize>,
    // Per top-level inference, like partial. An empty graph records
    // a failed proof so we don't retry it at every read in the query.
    graph: RefCell<Option<MutationGraph>>,
    probing: RefCell<Option<Probe>>,
    partial: RefCell<FxHashMap<(FrameKey, Vec<FrameKey>), (Vec<At>, usize)>>,
    hit: Cell<bool>,
    recursive_depth: Cell<usize>,
    outgoing: Cell<usize>,
    tail: Cell<usize>,
}
impl<'a> Frames<'a> {
    pub(super) fn enter(&mut self, f: Frame<'a>) {
        self.open.push(f);
    }
    pub(super) fn leave(&mut self) {
        self.open.pop();
    }
    /// Recursive transfers depend on the open frames and the sites seen so far.
    /// Only reuse them within one read of an unchanged syntax tree.
    pub(super) fn next_query(&self) {
        self.partial.borrow_mut().clear();
        self.graph.take();
    }
    // A source equation can depend on the very mutation rows being
    // probed. Leave it (and any refusal) to the ordinary traversal.
    pub(super) fn defer_source(&self) -> bool {
        if let Some(probe) = self.probing.borrow_mut().as_mut() {
            probe.invalid = true;
            return true;
        }
        false
    }
    /// Whether the walk is in a function, and at this call for the first time.
    pub(super) fn first_visit(&mut self, call: &Expr) -> bool {
        !self.open.is_empty() && self.seen.insert(call)
    }
    pub(super) fn calls(&self, f: Frame) -> &[FrameSite<'a>] {
        self.sites.get(&f.key()).map_or(&[], Vec::as_slice)
    }
}

impl<'a> Checker<'a> {
    /// MO-11t (2026-12-14): a JS component that `controls(open by onOpenChange default defaultOpen)`. Given `open` that
    /// can change, it no longer closes itself: what would close it (Escape, its close button) goes to `onOpenChange`, and
    /// with none given nothing does. Given `defaultOpen`, it reads it once as it mounts: a value that changes later is
    /// ignored. A constant is neither (an always-open dialog is meant), and a spread may give either, so it is not read.
    pub(super) fn controlled_check(&mut self) {
        for (line, span, tag, k, v, by, d, env) in self.views.take_controlled() {
            self.line = line;
            if let Some(e) = v {
                let c = self.ch_expr(e, env, ChMode::Out);
                if !by && (c.yes || !c.deps.is_empty()) {
                    self.err_site(span, "CONTROLLED_WITHOUT_CHANGE", "MO-11t", format!("<{tag} {}={{…}}>: {tag} no longer changes {} itself once it is given (`controls({} by {})`), and no {} is given: what would change it (a click, Escape) goes nowhere — give {}={{…}} that writes it back{}", k.value, k.value, k.value, k.by, k.by, k.by, k.default.as_deref().map(|d| format!(", or {d}={{…}} instead of {} for {tag} to change it itself", k.value)).unwrap_or_default()));
                }
            }
            if let (Some(e), Some(dn)) = (d, k.default.as_deref()) {
                let c = self.ch_expr(e, env, ChMode::Out);
                let msg = |why: &str| format!("<{tag} {dn}={{…}}> reads a value that changes{why}, but {tag} reads {dn} once, as it mounts (`controls({} by {} default {dn})`): a later value is ignored — give it as {}={{…}} with {}={{…}}, or, if the first value is meant, name it: `source first := peek(…)`", k.value, k.by, k.value, k.by);
                if c.yes {
                    self.err_site(span, "DEFAULT_PROP_CHANGES", "MO-11t", msg(""));
                } else if !c.deps.is_empty() {
                    // a wrapper's prop or a provision (fixed 2026-12-14 after review: `defaultChecked={props.on}` was
                    // passed over): as a kept peek of one (E-5a), refused unless the whole program shows it never changes
                    let what = show(e);
                    if !self.opts.whole {
                        self.err_site(span, "DEFAULT_PROP_CHANGES", "MO-11t", msg(&format!(" ({})", why_of(&what, &c))));
                    } else {
                        self.peeks.defer(Deferred { line, peek: String::new(), what: what.clone(), p: c, o: Ch::default(), default: Some(msg(&format!(" ({what} changes)"))) });
                    }
                }
            }
        }
    }
    /// None when every key is a non-mutator (including numeric callback
    /// indices). A plain parameter can still be resolved at its caller.
    fn changing_key(&self, e: &Expr, env: EId, depth: Option<usize>, go: &impl Fn(&Expr) -> Value, fuel: &mut usize) -> Option<String> {
        if *fuel == 0 { return Some("*".into()); }
        *fuel -= 1;
        if let Some(k) = lit_key(e) { return array_mutator(&k).then_some(k); }
        if let ExprKind::If { t, f, .. } = &e.k {
            let a = self.changing_key(t, env, depth, go, fuel);
            let b = self.changing_key(f, env, depth, go, fuel);
            return if a == b { a } else { Some("*".into()) };
        }
        if let ExprKind::Id(n) = &e.k {
            if let Some(id) = self.lookup(env, n) {
                let s = &self.syms[id];
                if let Some(t) = self.drops.type_at(e, || self.runs.declared_as(id).map(str::to_string)) {
                    if ty_members(&t, true).iter().all(|m| {
                        let p = m.as_bytes();
                        m == "number" || m.parse::<u64>().is_ok() || (p.len() >= 2 && matches!(p[0], b'"' | b'\'') && p.first() == p.last()
                            && !m.contains('\\') && !array_mutator(&m[1..m.len() - 1]))
                    }) { return None; }
                }
                if let Some((v, scope)) = s.val.or_else(|| self.initial_only(id)) {
                    return self.changing_key(v, scope, depth, go, fuel);
                }
                if depth.is_some() && (s.param_of.is_some() || s.of_fn.is_some()) {
                    if let [(d, Argument::One(i), path)] = go(e).args.as_slice() {
                        if Some(*d) == depth && path.is_empty() { return Some(format!("{}{i}", At::KEY)); }
                    }
                }
            }
        }
        Some("*".into())
    }
    fn changing_receiver<'x>(&self, f: &'x Expr, args: &'x [Expr], env: EId, depth: Option<usize>, go: &impl Fn(&Expr) -> Value) -> Option<(&'x Expr, String)> {
        if let Some((o, p)) = method_receiver(f, args) { return array_mutator(&p).then_some((o, p)); }
        let ExprKind::Index { o, i, .. } = &f.k else { return None };
        self.changing_key(i, env, depth, go, &mut 64).map(|m| (&**o, m))
    }
    // Only offer a write for a place we can spell and own. A local alias of
    // the borrowed value is not itself a write target.
    fn list_write_target(&self, e: &Expr, env: EId, fuel: usize) -> Option<String> {
        if fuel == 0 { return None; }
        match &e.k {
            ExprKind::Member { o, p, .. } => Some(format!("{}.{p}", self.list_write_target(o, env, fuel - 1)?)),
            ExprKind::Id(n) => {
                let id = self.lookup(env, n)?;
                let s = &self.syms[id];
                if s.kind == SymKind::Source && s.from_module.is_none() { return Some(n.clone()); }
                if let Some((Keeper::L(f), 0)) = self.syms.parameter_origin(id) { return self.closures.setter_target(f); }
                let (v, scope) = s.val.filter(|_| s.kind == SymKind::Value && s.row_of.is_none())?;
                self.list_write_target(v, scope, fuel - 1)
            }
            _ => None,
        }
    }
    fn list_rewrite(&self, o: &Expr, env: EId, p: &str, args: &[Expr]) -> Option<String> {
        let target = self.list_write_target(o, env, 32)?;
        if target.contains('…') || !args.iter().all(|e| matches!(e.k, ExprKind::Lit(_) | ExprKind::Id(_))) { return None; }
        let a = args.iter().map(show).collect::<Vec<_>>().join(", ");
        let mut v = String::from("current");
        while args.iter().any(|e| matches!(&e.k, ExprKind::Id(n) if n == &v)) { v.push('_'); }
        let copy = match p {
            "push" if !args.is_empty() => format!("[...{v}, {a}]"),
            "unshift" if !args.is_empty() => format!("[{a}, ...{v}]"),
            "pop" => format!("{v}.slice(0, -1)"),
            "shift" => format!("{v}.slice(1)"),
            "sort" => format!("[...{v}].sort({a})"),
            "reverse" => format!("[...{v}].reverse()"),
            "splice" => format!("{v}.toSpliced({a})"),
            _ => return None,
        };
        Some(format!("replace the update with `{target} := {v} => {copy}`"))
    }
    /// W-1a: `xs.push(x)` and the other in-place changes of a list, on reactive state or (while a computation runs) a JS
    /// module's value — wherever the receiver is that value: the place `reactive_place` names, or the value summary's
    /// `origins` (an item, a field, a helper's or a callback's answer of it; a copy is not it).
    pub(super) fn mutation_check(&mut self, e: &'a Expr, env: EId, imperative: bool) {
        let ExprKind::Call { f, args, .. } = &e.k else { return };
        // (2026-12-15) the receiver's shared places come from the value summary (`origins`): an item, a field, a
        // function's or a callback's answer of one is it (`[roles][0]`, `({ s: src }).s`, `pick(src)`), a copy is not
        let receiver = self.changing_receiver(f, args, env, None, &|x| self.value(x, env));
        let shared = receiver.as_ref().and_then(|(o, _)| self.value(o, env).origins.into_iter().filter(|(_, module)| !*module || !imperative).find_map(|(id, module)| self.syms.origin_text(id, module).map(|w| (w, module))));
        let js_const = shared.as_ref().is_some_and(|(_, module)| *module);
        if let Some((o, p)) = receiver.filter(|(o, _)| js_const || !self.record_receiver(o, env, &[])) {
            if !self.syms.draft_chain(o, env) {
                let what = self.syms.reactive_place(o, env, &mut HashSet::new()).or_else(|| shared.map(|(w, _)| w));
                if let Some(what) = what {
                    let fix = self.list_rewrite(o, env, &p, args).unwrap_or_else(|| match p.as_str() {
                        "sort" => format!("`[...{}].sort(…)` gives a sorted copy", show(o)),
                        "reverse" => format!("`[...{}].reverse()` gives a reversed copy", show(o)),
                        "splice" => format!("`{}.toSpliced(…)` gives a changed copy", show(o)),
                        _ => "return a changed copy from the updater or ask the source owner to write one".to_string(),
                    });
                    self.err("MUTATION_IN_PLACE", "W-1a", format!("{}(…) changes {what} in place: the value of a source, an equation or a prop is changed by a write (`:=`), which tells its readers — a change in place tells none, and changes what every other reader of it holds; {fix}", show(f)));
                }
            }
        }
    }
    /// W-1a (2026-12-15): which of a function's parameters its body may change in place — a fn's or a closure's: an
    /// Array's mutator called on one (a path, an alias, a helper's answer that is one), one handed where a callee's
    /// `mutates` says it is changed, a list of them handed to a built-in's callback that changes its parameter. A parameter
    /// is its caller's value: the call is checked where the caller's value is known (`check_callee`). A recursion answers
    /// what is known so far, and is not kept. The reference's `frameMutates`.
    pub(super) fn frame_mutates(&self, frame: Frame<'_>) -> Vec<At> {
        let key = frame.key();
        if let Some(done) = self.frames.changes.borrow().get(&key) { return done.clone(); }
        let frames = &self.frames;
        if let Some(probe) = frames.probing.borrow_mut().as_mut() {
            // A closure, action or function used as a value can carry its
            // row into the answer. Only direct calls may defer that row.
            probe.invalid = true;
            return vec![];
        }
        // The next pass starts from scratch. Finish any open search, but
        // don't start another provisional search once replay is certain.
        if self.recheck() && frames.busy.borrow().is_empty() { return vec![]; }
        if self.sharing.replaying() && !self.sharing.frozen() && self.depth.cut_at().is_none()
            && frames.busy.borrow().is_empty() && key.0 == 0 && self.depth.level() > 0 {
            if let Some(row) = self.graph_mutations(key.1) { return row; }
        }
        let mut busy = frames.busy.borrow_mut();
        let root = busy.is_empty();
        if !root { frames.outgoing.set(frames.outgoing.get().max(self.depth.level())); }
        if !busy.insert(key) {
            frames.hit.set(true);
            if !self.sharing.replaying() { self.sharing.freeze(false); }
            return vec![];
        }
        // On confirmation, equal open sets stop on the same recursive
        // edges. Only share inside this one query, and descend again
        // near the limit to keep its exact refusal and source location.
        let stamp = self.sharing.replaying().then(|| {
            let mut open: Vec<_> = busy.iter().copied().collect();
            open.sort_unstable();
            (key, open)
        });
        if let Some(id) = &stamp {
            if let Some((result, height)) = frames.partial.borrow().get(id) {
                if self.depth.level() + height <= INFER_LIMIT {
                    self.depth.observe(*height);
                    frames.hit.set(true);
                    busy.remove(&key);
                    return result.clone();
                }
            }
        }
        drop(busy);
        let parent = frames.outgoing.replace(self.depth.level());
        let outer = frames.hit.replace(false);
        let mark = self.depth.begin();
        let result = self.frame_transfer(key);
        let edge = frames.outgoing.replace(parent) - self.depth.level();
        if !frames.hit.get() {
            self.depth.end(mark);
            frames.busy.borrow_mut().remove(&key);
            frames.changes.borrow_mut().insert(key, result.clone());
        } else if self.sharing.replaying() {
            let height = self.depth.end(mark);
            frames.busy.borrow_mut().remove(&key);
            if let Some(id) = stamp {
                frames.partial.borrow_mut().insert(id, (result.clone(), height));
            }
        } else {
            // Recursive calls share the empty answer while this one
            // query is open. If any recursive transfer changes an
            // argument, confirm by visiting each path separately.
            if !result.is_empty() { self.depth.confirm(); }
            let own = self.depth.split(mark);
            let height = frames.recursive_depth.get() + edge;
            frames.tail.set(frames.tail.get().max(own - edge));
            if root {
                frames.busy.borrow_mut().clear();
                frames.recursive_depth.set(0);
                self.depth.observe(height + frames.tail.replace(0));
            } else {
                frames.recursive_depth.set(height);
            }
        }
        frames.hit.set(outer || frames.hit.get());
        result
    }
    /// Changes within an argument. Array methods are conditional on the
    /// actual receiver; a draft changes its whole argument unconditionally.
    /// A method path ends in its name, a nested draft ends in ALL (even
    /// for fields called `sort`). A shallow copy protects only its root.
    fn changed_place(out: &mut Vec<At>, v: &Value, depth: usize, method: Option<&str>) {
        for (d, i, path) in &v.args {
            if *d != depth || path.last().is_some_and(|p| p.starts_with(crate::value::COPY)) { continue; }
            let path: Vec<_> = path.iter().filter(|p| *p != crate::value::SAMPLE && !p.starts_with(crate::value::COPY)).cloned().collect();
            let mut at = match i {
                Argument::One(i) => At(*i, path),
                Argument::Tail { rest } if !path.is_empty() => At::of_rest(*rest, &path),
                _ => continue,
            };
            if let Some(m) = method { at.1.push(m.into()); }
            else if !at.1.is_empty() { at.1.push(At::ALL.into()); }
            out.push(at.bounded());
        }
    }
    /// Resolve both a recorded receiver and one supplied to a callback.
    /// Project the callback's path *before* looking for the caller's
    /// argument: `f({ tags: xs })` hands on xs only via `tags`.
    pub(super) fn changes(&self, f: &'a Expr, args: &'a [Expr], env: EId, callee: &Value, depth: Option<usize>, go: impl Fn(&Expr) -> Value) -> Vec<Mutation<'a>> {
        let given: Vec<Value> = if callee.adapters.is_empty() { vec![] } else { args.iter().map(&go).collect() };
        let mut out = vec![];
        let mut paths = callee.mutates_at(&given, 8);
        // One site, fixed lexical scope and argument owner. Paths form a
        // set and each argument reports only its first offending origin.
        // A repeat of the entire block adds nothing. In a speculative
        // cycle the open set can grow during a callback read, so retain
        // the ordered walk there. Confirmation restores it on every read.
        let empty = DeferredRuns::default();
        let runs = callee.result.as_ref().map_or(&empty, |v| &v.runs);
        let mut read = false;
        for (j, (target, supplied, mode)) in runs.iter().enumerate() {
            if j == runs.period().len() && (!read || self.sharing.replaying() || !self.frames.hit.get()) { break; }
            if mode.inert() { continue; }
            for (depth, index, path) in &target.args {
                let (0, Argument::One(i)) = (*depth, index) else { continue };
                if path.last().is_some_and(|p| array_mutator(p)) {
                    paths.push(At(*i, path.clone()));
                    continue;
                }
                let Some(cb) = args.get(*i) else { continue };
                read = true;
                let callback = go(cb).project(path);
                let actual = if callback.adapters.is_empty() { vec![] } else { supplied.clone().expand() };
                for at in callback.mutates_at(&actual, 8) {
                    let (part, method) = receiver_path(at.picks().2);
                    for (_, v) in supplied.iter().enumerate().filter(|(j, _)| at.takes(*j)) {
                        let v = v.project(part);
                        Self::changed_place(&mut paths, &v, 0, method.map(|m| if At::key_arg(m).is_some() { "*" } else { m }));
                        if !v.origins.is_empty() {
                            out.push(Mutation { arg: *i, receiver: None, value: Value { origins: v.origins, ..Value::default() }, callback: true, item: false, method: None });
                        }
                    }
                }
            }
        }
        paths.sort_unstable();
        paths.dedup();
        let mut change = |arg: usize, receiver: &'a Expr, path: &[String], callback: bool, item: bool| {
            let (p, method) = receiver_path(path);
            let method = if let Some(i) = method.and_then(At::key_arg) {
                if callback { Some("*".into()) }
                else {
                    let Some(name) = args.get(i).and_then(|k| self.changing_key(k, env, depth, &go, &mut 64)) else { return };
                    Some(name)
                }
            } else { method.map(str::to_string) };
            if p.last().is_some_and(|k| k.starts_with(crate::value::COPY)) { return; }
            if method.is_some() && self.record_receiver(receiver, env, p) { return; }
            out.push(Mutation { arg, receiver: Some(receiver), value: go(receiver).project(p), callback, item, method });
        };
        for at in paths {
            let (i, rest, p) = at.picks();
            for (j, a) in args.iter().enumerate().skip(i).take(if rest { usize::MAX } else { 1 }) {
                change(j, a, p, false, false);
            }
        }
        if let Some((name, t)) = uses::turns(f, args).filter(|_| !matches!(&f.k, ExprKind::Id(n) if self.lookup(env, n).is_some())) {
            let arg = usize::from(matches!(f.k, ExprKind::Id(_)));
            for at in go(t.f).mutates_at(&[], 8) {
                let p = at.picks().2;
                let seed = matches!(name, "reduce" | "reduceRight") && at.takes(0);
                if let Some(v) = t.seed.filter(|_| seed) { change(arg, v, p, true, false); }
                if t.whole.is_some_and(|i| at.takes(i)) { change(arg, t.list, p, true, false); }
                if t.items.iter().any(|&i| at.takes(i)) || seed && t.seed.is_none() {
                    change(arg, t.list, &[&["*".into()][..], p].concat(), true, true);
                }
            }
        }
        out
    }
    fn frame_value(&self, key: FrameKey, site: &FrameSite, e: &Expr) -> Value {
        let params = (key.0 == 0).then_some(key.1);
        self.infer_value(e, site.env, &mut Inference { params, ..Inference::default() }, &site.arrows)
    }
    fn frame_transfer(&self, key: FrameKey) -> Vec<At> {
        #[cfg(test)]
        self.frames.transfers.set(self.frames.transfers.get() + 1);
        let mut out = vec![];
        for site in self.frames.sites.get(&key).into_iter().flatten() {
            let ExprKind::Call { f, args, .. } = &site.e.k else { continue };
            let go = |x: &Expr| self.frame_value(key, site, x);
            let callee = go(f);
            if let Some((o, p)) = self.changing_receiver(f, args, site.env, Some(site.depth), &go) {
                if !self.record_receiver(o, site.env, &[]) { Self::changed_place(&mut out, &go(o), site.depth, Some(&p)); }
            }
            for m in self.changes(f, args, site.env, &callee, Some(site.depth), go) {
                Self::changed_place(&mut out, &m.value, site.depth, m.method.as_deref());
            }
        }
        out.sort_unstable();
        out.dedup();
        out
    }
    // CP-9b: a caller visited before a recursive group sees incomplete
    // bodies. Check a call closing each cycle with all bodies bound,
    // before the fixpoint seeds those frames with empty rows. Walk the
    // graph iteratively and never expand acyclic chains into the cycle.
    fn check_recursive_depth(&self) {
        #[derive(Clone, Copy, PartialEq)]
        enum Visit { New, Open, Checked, Done }
        let mut state = vec![Visit::New; self.syms.len()];
        for &(kind, start) in self.frames.sites.keys() {
            if kind != 0 || state[start] != Visit::New || self.syms[start].fn_tail.is_none() { continue; }
            let mut stack = vec![(start, 0)];
            state[start] = Visit::Open;
            while let Some((id, i)) = stack.last_mut() {
                let Some(site) = self.frames.calls(Frame::Fn(*id)).get(*i) else {
                    state[*id] = Visit::Done;
                    stack.pop();
                    continue;
                };
                *i += 1;
                let ExprKind::Call { f, .. } = &site.e.k else { continue };
                let ExprKind::Id(n) = &f.k else { continue };
                let Some(next) = self.lookup(site.env, n).filter(|&s| self.syms[s].fn_tail.is_some()) else { continue };
                if state[next] == Visit::New {
                    state[next] = Visit::Open;
                    stack.push((next, 0));
                } else if state[next] == Visit::Open {
                    // The same binding has the same depth on every back edge.
                    state[next] = Visit::Checked;
                    self.value_of(f, site.env);
                    if self.depth.cut_at().is_some() { return; }
                }
            }
        }
    }

    /// The same for every function at once, when the module's equations and functions are bound and before its bodies' deferred
    /// checks: what one changes does not depend on which is asked first.
    pub(super) fn frame_fixpoint(&mut self) {
        self.frames.changes.get_mut().clear();
        self.check_recursive_depth();
        if self.recheck() || self.depth.cut_at().is_some() { return; }
        // Finite lattice: a bit per frame and bounded argument path. All transfers
        // read the previous iteration, including mutually recursive calls.
        *self.frames.changes.get_mut() = self.frames.sites.keys().map(|&k| (k, vec![])).collect();
        loop {
            let mut grew = false;
            // All frames read the same facts until the next round. Share
            // summaries only during this read, never across a change.
            self.sharing.freeze(true);
            let next: Vec<_> = self.frames.sites.keys().map(|&k| (k, self.frame_transfer(k))).collect();
            for (k, positions) in next {
                let slots = self.frames.changes.get_mut().entry(k).or_default();
                for i in positions { if !slots.contains(&i) { slots.push(i); grew = true; } }
                slots.sort_unstable();
            }
            if !grew { break; }
        }
    }
    /// Changes propagate identically through local calls, aliases and signatures.
    pub(super) fn exported_mutates(&self, id: SId) -> Vec<At> {
        let s = &self.syms[id];
        if s.fn_tail.is_some() || s.act_decl.is_some() { return self.frame_mutates(Frame::Fn(id)); }
        let mut out = s.sig_mutates.clone();
        out.extend(s.draft_args.iter().copied().map(At::whole));
        out.sort_unstable();
        out.dedup();
        out
    }
}
impl<'a> Frames<'a> {
    /// Each function the walk is in, outermost first, is handed the call: its parameters are at `depth` once the closures
    /// between it and the call are entered.
    pub(super) fn frame_site(&mut self, e: &'a Expr, env: EId) {
        self.changes.borrow_mut().clear();
        for k in 0..self.open.len() {
            let frame = self.open[k];
            let own = matches!(frame, Frame::Arrow(_));   // a closure: its own parameters are the innermost of those it encloses
            let arrows: Vec<&'a Expr> = self.open[if own { k } else { k + 1 }..].iter().rev().filter_map(|f| match f { Frame::Arrow(e) => Some(*e), Frame::Fn(_) => None }).collect();
            let depth = if own { arrows.len() - 1 } else { arrows.len() };
            self.sites.entry(frame.key()).or_default().push(FrameSite { e, env, arrows, depth });
        }
    }
}

// A direct invocation consumes the answer and effects of its callee.
// Its own mutation row is used separately, at the call site in changes().
// Thus reading a summary can reach a whole recursive group for depth,
// while its mutation transfer needs just the outgoing calls of one body.
#[derive(Default)]
struct Probe {
    direct: FxHashMap<*const Expr, SId>,
    edge: usize,
    invalid: bool,
}
#[derive(Default)]
struct MutationGraph {
    nodes: Transfers,
    height: usize,
    rows: ProvisionalRows,
}
type Transfers = IndexMap<SId, Transfer, rustc_hash::FxBuildHasher>;
type ProvisionalRows = FxHashMap<(SId, Vec<SId>), Vec<At>>;
#[derive(Default)]
struct Transfer {
    fixed: Vec<At>,
    edges: Vec<DirectCall>,
}
struct DirectCall {
    site: usize,
    target: SId,
    actual: FxHashMap<*const Expr, Value>,
}

impl Checker<'_> {
    pub(super) fn named_mutations(&self, e: &Expr, id: SId) -> Vec<At> {
        if let Some(probe) = self.frames.probing.borrow_mut().as_mut() {
            if probe.direct.get(&(e as *const Expr)) == Some(&id) {
                probe.edge = probe.edge.max(self.depth.level());
                return vec![];
            }
        }
        self.exported_mutates(id)
    }

    fn graph_mutations(&self, id: SId) -> Option<Vec<At>> {
        let mut cache = self.frames.graph.borrow_mut();
        if cache.is_none() {
            *cache = Some(self.prepare_graph(id).unwrap_or_default());
        }
        let graph = cache.as_mut()?;
        // No frozen results are read or published while building the
        // graph. A later read at a greater depth must still fit.
        if !graph.nodes.contains_key(&id) || self.depth.level() + graph.height > INFER_LIMIT { return None; }
        self.depth.observe(graph.height);
        Some(self.graph_row(&graph.nodes, &mut graph.rows, id, &mut vec![]))
    }

    // Require a closed group in which every frame reaches a cycle. Such
    // reads always hit an open frame and never publish a settled row.
    fn prepare_graph(&self, start: SId) -> Option<MutationGraph> {
        let mut graph = MutationGraph::default();
        let mut probe = Probe::default();
        let mut pending = vec![start];
        while let Some(id) = pending.pop() {
            if graph.nodes.contains_key(&id) { continue; }
            let mut node = Transfer::default();
            for (i, site) in self.frames.calls(Frame::Fn(id)).iter().enumerate() {
                let ExprKind::Call { f, .. } = &site.e.k else { continue };
                // [f][0] is a fixed projection. Keep evaluating the index
                // and list (including their depth), deferring only the row
                // of the one local name. No other element, spread, computed
                // key or mutating receiver can contribute to this call.
                let name_expr = match &f.k {
                    ExprKind::Index { o, i, .. } if matches!(i.k, ExprKind::Lit(Lit::Num(0.0))) => {
                        let ExprKind::Arr(items) = &o.k else { continue };
                        let [item] = items.as_slice() else { continue };
                        item
                    }
                    _ => f.as_ref(),
                };
                let ExprKind::Id(name) = &name_expr.k else { continue };
                let Some(next) = self.lookup(site.env, name) else { continue };
                let s = &self.syms[next];
                if s.kind != SymKind::Fn || s.fn_tail.is_none() || s.call_io
                    || self.frames.changes.borrow().contains_key(&(0, next)) { continue; }
                probe.direct.insert(name_expr, next);
                node.edges.push(DirectCall { site: i, target: next, actual: Default::default() });
                pending.push(next);
            }
            if node.edges.is_empty() { return None; }
            graph.nodes.insert(id, node);
            if graph.nodes.len() + self.depth.level() > INFER_LIMIT { return None; }
        }

        let base = self.depth.level();
        self.frames.probing.replace(Some(probe));
        let bound = self.depth.probe(|| {
            let mut sum = 0;
            let mut tail = 0;
            for (&id, node) in &mut graph.nodes {
                let mark = self.depth.begin();
                node.fixed = self.frame_transfer((0, id));
                for edge in &mut node.edges {
                    let site = &self.frames.calls(Frame::Fn(id))[edge.site];
                    let ExprKind::Call { args, .. } = &site.e.k else { unreachable!() };
                    // A propagated path may select any argument. Include
                    // even unused inputs in the depth and call-budget proof.
                    for arg in args {
                        edge.actual.insert(arg, self.frame_value((0, id), site, arg));
                    }
                }
                let own = self.depth.end(mark);
                let mut recording = self.frames.probing.borrow_mut();
                let p = recording.as_mut()?;
                // A key supplied by another parameter can trigger further
                // reads through aliases. Leave those to the ordered search.
                if p.invalid || p.edge <= base || self.depth.cut_at().is_some()
                    || node.fixed.iter().any(|at| at.1.last().is_some_and(|m| At::key_arg(m).is_some())) { return None; }
                // Each path enters a frame at most once. Charge its deepest
                // outgoing read and one terminal suffix, in any order.
                let edge = std::mem::take(&mut p.edge) - base;
                sum += edge;
                tail = tail.max(own - edge);
                if base + sum + tail > INFER_LIMIT { return None; }
            }
            Some(sum + tail)
        });
        self.frames.probing.take();
        graph.height = bound?;
        Some(graph)
    }

    // The remaining dependencies are precisely the mutation-bearing
    // edges. Keep the open set: returning to an ancestor contributes
    // nothing, even if another route has already found a nonempty row.
    fn graph_row(&self, nodes: &Transfers, rows: &mut ProvisionalRows, id: SId, open: &mut Vec<SId>) -> Vec<At> {
        let pos = match open.binary_search(&id) { Ok(_) => return vec![], Err(i) => i };
        let key = (id, open.clone());
        if let Some(row) = rows.get(&key) { return row.clone(); }
        open.insert(pos, id);
        let mut out = nodes[&id].fixed.clone();
        for edge in &nodes[&id].edges {
            let row = self.graph_row(nodes, rows, edge.target, open);
            if row.is_empty() { continue; }
            let site = &self.frames.calls(Frame::Fn(id))[edge.site];
            let ExprKind::Call { f, args, .. } = &site.e.k else { unreachable!() };
            let callee = Value { mutates: row.into(), ..Value::default() };
            // The fixed part already includes callback runs. A direct
            // callee with only these paths can select only its arguments.
            let go = |x: &Expr| edge.actual[&(x as *const Expr)].clone();
            for m in self.changes(f, args, site.env, &callee, Some(site.depth), go) {
                Self::changed_place(&mut out, &m.value, site.depth, m.method.as_deref());
            }
        }
        open.remove(pos);
        out.sort_unstable();
        out.dedup();
        rows.insert(key, out.clone());
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // Count actual transfers, not elapsed time. Re-read the complete bodies
    // without settled rows, exactly as for a closing edge on confirmation.
    #[test]
    fn recursive_transfers_follow_direct_calls_only() {
        crate::stack::on_big_stack(|| {
            for (n, projected) in [(3, false), (5, false), (9, false), (9, true)] {
                let mut src = String::from("type Q = { push: (x: number) => number }\n");
                for i in 0..n {
                    let call = format!("f{}(n - 1, xs)", (i + 1) % n);
                    let second = if projected { format!("[f{}][0](n - 1, xs)", (i + 1) % n) } else { call.clone() };
                    let base = if i == 0 { "xs.push(1)" } else { "0" };
                    src.push_str(&format!("fn f{i}(n: number, xs: Q): number => n <= 0 ? {base} : {call} + {second}\n"));
                }
                let p = crate::parse::parse_program(&src).unwrap();
                let sigs = IndexMap::new();
                let declarations = IndexMap::new();
                let mut c = Checker::new(Opts { sigs: &sigs, file: None, declarations: &declarations,
                    generated: None, drafts_advice: None, spa: false, whole: false });
                c.sharing = Sharing::replay();
                let r = c.region(None, "program", false, None);
                let root = c.syms.env(None, r);
                c.block(&p.decls, &p.view, root, Ctx::reactive());
                c.collect_held(&p, root);
                c.frames.changes.get_mut().clear();
                c.frames.transfers.set(0);
                let env = c.syms.root();
                let f = Expr::made(ExprKind::Id("f0".into()));
                let value = c.value_of(&f, env);
                assert!(!c.is_cut(), "ring of {n}");
                assert_eq!(&*value.mutates, &[At(1, vec!["push".into()])], "ring of {n}");
                assert_eq!(c.frames.transfers.get(), n);
                let graph = c.frames.graph.get_mut().as_ref().unwrap();
                assert_eq!(graph.nodes.len(), n);
                assert_eq!(graph.rows.len(), n * n);
                assert!(c.frames.changes.get_mut().is_empty());
                // From f1 the mutator lies behind n-1 double calls.
                // The logical budget sees all of them, storage sees one.
                let start = Expr::made(ExprKind::Id("f1".into()));
                let longest = c.value_of(&start, env);
                let runs = &longest.result.as_ref().unwrap().runs;
                assert_eq!(runs.len(), 1 << (n - 1));
                assert_eq!(runs.period().len(), 1);
                // No cached answer may bypass a cut on a later, deeper read.
                for _ in 0..INFER_LIMIT - 1 { assert!(c.deeper(&f)); }
                assert!(c.frames.graph.get_mut().is_none());
                c.value_of(&f, env);
                assert!(c.depth.cut_at().is_some());
            }
        });
    }

    #[test]
    fn repeated_callbacks_project_each_distinct_call_once() {
        let sigs = IndexMap::new();
        let declarations = IndexMap::new();
        let f = Expr::made(ExprKind::Id("forward".into()));
        let args = [Expr::made(ExprKind::Id("cb".into()))];
        let mut c = Checker::new(Opts { sigs: &sigs, file: None, declarations: &declarations,
            generated: None, drafts_advice: None, spa: false, whole: false });
        let region = c.region(None, "program", false, None);
        let env = c.syms.env(None, region);
        let target = Value { args: vec![(0, Argument::One(0), vec![])].into(), ..Value::default() };
        let mut runs: DeferredRuns = [7, 8].into_iter().map(|id| {
            let actual = Value { origins: vec![(id, false)].into(), ..Value::default() };
            (target.clone(), vec![actual].into(), Mode::Sync)
        }).collect();
        for _ in 0..10 { runs.append_all(runs.clone()); }
        let callee = Value { result: Some(Box::new(Value { runs, ..Value::default() })), ..Value::default() };
        let reads = Cell::new(0);
        let changes = c.changes(&f, &args, env, &callee, None, |_| {
            reads.set(reads.get() + 1);
            Value { mutates: vec![At::whole(0)].into(), ..Value::default() }
        });
        assert_eq!(reads.get(), 2);
        assert_eq!(changes.iter().map(|m| m.value.origins[0].0).collect::<Vec<_>>(), [7, 8]);
    }

    #[test]
    fn provisional_cycle_ends_sharing_until_the_fixpoint() {
        let p = crate::parse::parse_program("fn f(x) => g(x)\nfn g(x) => f(x)\n").unwrap();
        let sigs = IndexMap::new();
        let declarations = IndexMap::new();
        let mut c = Checker::new(Opts { sigs: &sigs, file: None, declarations: &declarations,
            generated: None, drafts_advice: None, spa: false, whole: false });
        c.run(&p);
        let env = c.syms.root();
        // Repeat a walk-time read with both bodies present but no settled
        // mutation rows. A provisional empty row cannot be published.
        c.frames.changes.get_mut().clear();
        c.sharing.freeze(true);
        let f = Expr::made(ExprKind::Id("f".into()));
        c.value_of(&f, env);
        assert!(!c.sharing.frozen());
        c.frame_fixpoint();
        assert!(c.sharing.frozen());
        let settled = c.value_of(&f, env);
        assert!(Rc::ptr_eq(&settled, &c.value_of(&f, env)));
    }
}
