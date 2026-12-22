//! What is kept past the run that made it (MO-10k, SC-2d).

use super::called::{args_at, Leaf};
use super::*;
/// What of an argument is kept (a path in it), and where each.
type KeptPaths = BTreeMap<Vec<String>, BTreeSet<String>>;

// One ordered capture list. Its consumers find the first leaking name or
// union facts by binding, (keeper, bounded path) or (component, field).
// Repeating a completed ordinary tail adds no first occurrence. Its lexical
// environment is fixed, but its caller's arguments must be visited each time.
#[derive(Default)]
struct CaptureWalk {
    seen: HashSet<SId>, // the functions and callback parameters being read
    eqs: FxHashSet<(SId, bool)>, // the equations read: what one holds, and what calling it answers
    done: FxHashSet<(SId, bool)>,
    asked: Vec<*const Expr>, // the closures written in place whose answer is being read
    sources: HashSet<(SId, Vec<String>)>, // the sources read, each at its path
    cuts: usize,
}
/// O-3, O-4: what outlives the call or the component it was given to: where each parameter and prop is stored, and what a
/// callee calls it with.
#[derive(Default)]
pub(super) struct Kept<'a> {
    /// O-3: per component, the props it stores where they outlive it — "d:<depth>" (a source), "p:<key>" (a provision above)
    retains: HashMap<RId, IndexMap<String, IndexSet<String>>>,
    /// O-4a: where each parameter's value is stored ("d:depth" or "p:key"), by what keeps it
    keeps: HashMap<Keeper, BTreeMap<At, BTreeSet<String>>>,
    /// O-4a: what stands for a name of the component's own, in a scope
    instance_marks: HashMap<(EId, SId), SId>,
    /// O-4b: a relay's calls through its parameters: `(r, p, what)`, it calls parameter `r` with `what` at position `p`
    /// (2026-12-18: `r` at a field path, `At`)
    relays: HashMap<Keeper, BTreeSet<(At, usize, Src)>>,
    /// IO-2 (2026-12-21): the sources each parameter is stored in (`handed.rs`)
    stores: HashMap<Keeper, BTreeSet<(At, Vec<String>)>>,
    call_sites: Vec<CallSite<'a>>,
    call_seen: HashSet<*const Expr>,
    reported: HashSet<(i64, String, String)>,
    /// O-4a: a component's function props it calls with a closure over its own names, by argument position
    lends: HashMap<RId, BTreeMap<String, BTreeSet<usize>>>,
    /// O-4a: a component's function props it hands a parameter of its own fn or action
    lend_params: HashMap<(RId, String, usize), BTreeSet<(Keeper, At)>>,
}
impl<'a> Kept<'a> {
    pub(super) fn has_relays(&self, k: Keeper) -> bool { self.relays.contains_key(&k) }
    /// A call, noted once, whose arguments its callee may keep.
    pub(super) fn call(&mut self, e: &Expr, site: CallSite<'a>) {
        if self.call_seen.insert(e) { self.call_sites.push(site); }
    }
    /// IO-2: the parameter at `at` of `k` is stored at `to`; whether that is new.
    pub(super) fn stores(&mut self, k: Keeper, at: At, to: Vec<String>) -> bool { self.stores.entry(k).or_default().insert((at, to)) }
    pub(super) fn stores_in(&self, k: Keeper) -> impl Iterator<Item = &(At, Vec<String>)> { self.stores.get(&k).into_iter().flatten() }
    pub(super) fn stores_nothing(&self) -> bool { self.stores.is_empty() }
    /// The calls noted, and one of them.
    pub(super) fn sites(&self) -> usize { self.call_sites.len() }
    pub(super) fn site(&self, i: usize) -> (&'a Expr, &'a [Expr], EId, i64) { let c = &self.call_sites[i]; (c.f, c.args, c.env, c.line) }
    pub(super) fn site_call(&self, i: usize) -> &'a Expr { self.call_sites[i].e }
    /// The props of a component it stores, and where.
    pub(super) fn retained(&self, comp: RId) -> Option<&IndexMap<String, IndexSet<String>>> {
        self.retains.get(&comp)
    }
    /// The props of a component it calls with a closure over its own names, by argument position.
    pub(super) fn lent(&self, comp: RId) -> IndexMap<String, Vec<usize>> {
        self.lends.get(&comp).map(|m| m.iter().map(|(f, is)| (f.clone(), is.iter().copied().collect())).collect()).unwrap_or_default()
    }
}

impl<'a> Checker<'a> {
    /// O-4b: an exported fn's or action's relays (`[r, p, a]`) — its own, or an import's it re-exports. A relay of a
    /// module-level name hands on nothing that ends sooner than the module, so only its parameters are recorded.
    pub(super) fn exported_relays(&self, s: SId) -> Vec<Relay> {
        if !self.syms[s].sig_relays.is_empty() {
            return self.syms[s].sig_relays.clone();
        }
        self.value_relays(Keeper::S(s))
    }
    pub(super) fn value_relays(&self, k: Keeper) -> Vec<Relay> {
        let mut out: Vec<Relay> = self.kept.relays.get(&k).into_iter().flatten().filter_map(|(r, p, src)| match src {
            Src::Param(a) => Some(Relay { r: r.clone(), p: *p, a: a.clone() }),
            _ => None,
        }).collect();
        out.sort();
        out.dedup();
        out
    }
    /// O-4a: an exported fn's or action's kept argument positions — its own, or an import's it re-exports.
    pub(super) fn exported_keeps(&self, s: SId) -> Vec<At> {
        if !self.syms[s].sig_keeps.is_empty() {
            return self.syms[s].sig_keeps.clone();
        }
        self.kept.keeps.get(&Keeper::S(s)).map(|m| m.iter().filter(|(_, ts)| !ts.is_empty()).map(|(i, _)| i.clone()).collect()).unwrap_or_default()
    }
    /// The reactive names captured by closures that a value stores (O-3). A functional write's own function is applied, not
    /// stored, and so is a closure handed to a prelude function (`map(xs, x => …)`). Through a name: a `let`'s captures, an
    /// equation's expression; through a call: what the fn's result captures — for an instantiation (RG-6), a name of the
    /// instance stands for the instance, which lives as long as the region of the call. A prop is marked (`prop_of`): what it
    /// captures is the caller's.
    pub(super) fn stored(&mut self, e: &'a Expr, env: EId, result: bool) -> Vec<SId> {
        let mut out = vec![];
        self.stored_walk(Node::E(e), env, &mut CaptureWalk::default(), result, &mut out);
        out
    }
    /// (2026-12-19) `stored` of what `e` holds at a field path (`o.k`, what calling it answers): where a callee keeps only that.
    fn stored_at(&mut self, e: &'a Expr, env: EId, path: &[String]) -> Vec<SId> {
        let mut out = vec![];
        self.stored_part(e, env, path, &mut CaptureWalk::default(), &mut out);
        out
    }
    fn stored_part(&mut self, e: &'a Expr, env: EId, path: &[String], walk: &mut CaptureWalk, out: &mut Vec<SId>) {
        if path.is_empty() || At::split_all(path).1 { return self.stored_walk(Node::E(e), env, walk, false, out); }
        for l in self.leaves(e, env, path) {
            // the part of a source it names, further on the same path (`b[0][1]`, where `b := [a]`)
            let source = field_root(l.e).or(if let ExprKind::Id(n) = &l.e.k { Some(n) } else { None }).and_then(|n| self.lookup(l.env, n));
            match (l.param, source.filter(|&s| !l.rest.is_empty() && self.syms[s].kind == SymKind::Source)) {
                (Some((k, at)), _) => out.push(self.syms.keep_at(k, at, "", 0, 0)),
                (_, Some(s)) if !l.rest.iter().any(|k| k == At::ANSWER) => self.source_part(l.e, s, l.env, &l.rest, walk, out),
                _ => self.stored_walk(Node::E(l.e), l.env, walk, l.rest.iter().any(|k| k == At::ANSWER), out),
            }
        }
    }
    /// (2026-12-21) What a list method gives a parameter of the callback written for it, stored at a field path: an item of
    /// the list, the list, or a reduction's first value (`[run].map(f => f)` answers `run`).
    fn stored_item(&mut self, s: SId, path: &[String], walk: &mut CaptureWalk, out: &mut Vec<SId>) {
        let sy = &self.syms[s];
        let (Some(f), Some(ix)) = (sy.of_fn.filter(|f| walk.asked.contains(f)), sy.param_ix) else { return };
        // SAFETY: an expression of the program this checker borrows
        let f = unsafe { &*f };
        let (o, env, item) = match (self.closures.reduced_of(f), self.closures.list_of(f)) {
            (Some((_, Some(first), env)), _) if ix == 0 => (first, env, false),
            (Some((o, _, env)), _) if matches!(ix, 0 | 1 | 3) => (o, env, ix < 3),
            (None, Some((o, env))) if matches!(ix, 0 | 2) => (o, env, ix == 0),
            _ => return,
        };
        if !walk.seen.insert(s) { walk.cuts += 1; return; }
        let path: Vec<String> = item.then(|| "*".to_string()).into_iter().chain(path.iter().cloned()).collect();
        self.stored_part(o, env, &path, walk, out);
        walk.seen.remove(&s);
    }
    /// What a source read by `e`, and then at `more`, holds of the names a value stores.
    fn source_part(&mut self, e: &'a Expr, s: SId, env: EId, more: &[String], walk: &mut CaptureWalk, out: &mut Vec<SId>) {
        self.stored_source(e, s, env, more, walk, out);
        if self.syms[s].value.as_ref().is_some_and(|v| v.owned) { out.push(s); }
        out.extend(self.syms[s].captures.iter().copied());
    }
    /// (2026-12-21) What a read of a source of this module, at a field path, may hold of what was written to it there
    /// (`kept := () => chosen`, then `props.onDone(kept)`): each value written, or what an updater answers.
    fn stored_source(&mut self, e: &'a Expr, s: SId, env: EId, more: &[String], walk: &mut CaptureWalk, out: &mut Vec<SId>) {
        let path: Vec<String> = field_path(e).map_or(vec![], |(_, p)| p).into_iter().map(|k| k.unwrap_or_else(|| "*".into())).chain(more.iter().cloned()).collect();
        if self.scalar_read(e, env) || !walk.sources.insert((s, path.clone())) { return; }
        for (x, xenv, at, updater) in self.written_to(s) {
            let n = at.len().min(path.len());
            if !at.iter().zip(&path).all(|(a, b)| a == b || a == "*" || b == "*") { continue; }
            let rest: Vec<String> = updater.then(|| At::ANSWER.to_string()).into_iter().chain(path[n..].iter().cloned()).collect();
            // a function written whole is applied, a value is stored
            if updater && !matches!(x.k, ExprKind::Fn { .. }) { self.stored_part(x, xenv, &path[n..], walk, out); }
            if rest == [At::ANSWER] { self.stored_walk(Node::E(x), xenv, walk, true, out); } else { self.stored_part(x, xenv, &rest, walk, out); }
        }
    }
    /// (2026-12-21) What calling a closure written here answers, stored: its expression; for statements, what each `return`
    /// gives and every name they mention but call, which a `let` may hold. Statements that write a closure of their own are
    /// taken as storing it.
    fn stored_answer(&mut self, f: &'a Expr, env: EId, walk: &mut CaptureWalk, out: &mut Vec<SId>) -> bool {
        let ExprKind::Fn { body, stmts, .. } = &f.k else { return false };
        let Some(ss) = stmts else {
            walk.asked.push(f);
            self.stored_walk(Node::E(body), self.walk.own_env(body, env), walk, false, out);
            walk.asked.pop();
            return true;
        };
        if contains_fn(f) { return false; }
        let mut answers = vec![];
        super::held::returned_exprs(ss, &mut answers);
        let (mut called, mut names) = (HashSet::new(), vec![]);
        Sub::S(ss).visit(&mut |n| {
            if let Node::E(e) = n {
                match &e.k {
                    ExprKind::Call { f, .. } if matches!(f.k, ExprKind::Id(_)) => { called.insert(&**f as *const Expr); }
                    ExprKind::Id(_) if !called.contains(&(e as *const Expr)) => names.push(e),
                    _ => {}
                }
            }
            true
        });
        walk.asked.push(f);
        for e in answers.into_iter().chain(names) { self.stored_walk(Node::E(e), self.walk.own_env(e, env), walk, false, out); }
        walk.asked.pop();
        true
    }
    /// What a call of the fn `s` of this module answers, where it makes no state of its own.
    fn answered(&self, s: SId) -> Option<(&'a Expr, EId)> {
        let sy = &self.syms[s];
        sy.fn_tail.filter(|_| sy.kind == SymKind::Fn && !sy.instantiating)
    }
    /// What the arguments a callee takes at `at` store.
    fn stored_args(&mut self, args: &[&'a Expr], at: &At, env: EId) -> Vec<SId> {
        args_at(args, at).into_iter().flat_map(|(x, path)| self.stored_at(x, env, &path)).collect()
    }
    // Relay inference revisits a call until no new captures appear. A
    // factory in the same scope must contribute the same lifetime each time.
    fn instance_mark(&mut self, env: EId, factory: SId) -> SId {
        if let Some(&id) = self.kept.instance_marks.get(&(env, factory)) { return id; }
        // RG-2d: a row list's row
        let name = match self.syms[factory].name.strip_suffix("·row") {
            Some(list) if matches!(self.syms[factory].fn_decl, Some(Decl::Fn { row: true, .. })) => format!("a row of {list}"),
            _ => format!("an instance of {}", self.syms[factory].name),
        };
        let id = self.syms.new_sym(Sym::new(SymKind::Eq, &name, self.reg(env), self.line));
        self.kept.instance_marks.insert((env, factory), id);
        id
    }
    fn stored_walk(&mut self, x: Node<'a>, env: EId, walk: &mut CaptureWalk, res: bool, out: &mut Vec<SId>) {
        // O-3: a selected field of an imported instance carries only that field's lifetime.
        if let Node::E(e) = x {
            if !res && matches!(e.k, ExprKind::Member { .. } | ExprKind::Index { .. }) {
                if let Some(root) = field_root(e).and_then(|n| self.lookup(env, n)) {
                    if let Some((Expr { k: ExprKind::Call { f, .. }, .. }, scope)) = self.syms[root].val {
                        if let ExprKind::Id(n) = &f.k {
                            if self.lookup(scope, n).is_some_and(|i| self.syms[i].instantiating && self.syms[i].value.as_ref().is_some_and(|v| v.has_owned())) {
                                // A repeated selection in the same lexical tail
                                // sees the same binding. No keeper is published
                                // until this capture list has been collected.
                                if self.value_of(e, env).has_owned() { out.push(root); }
                                return;
                            }
                        }
                    }
                }
            }
        }
        // (2026-12-21) a source of this module holds what was written to it; a part of one, what was written there
        if let Node::E(e @ Expr { k: ExprKind::Id(_) | ExprKind::Member { .. } | ExprKind::Index { .. }, .. }) = x {
            let root = if let ExprKind::Id(n) = &e.k { Some(n.as_str()) } else { field_root(e) };
            if let Some(s) = root.and_then(|n| self.lookup(env, n)).filter(|&s| !res && self.syms[s].kind == SymKind::Source) {
                return self.source_part(e, s, env, &[], walk, out);
            }
        }
        match x {
            Node::E(f @ Expr { k: ExprKind::Fn { .. }, .. }) => {
                // (2026-12-21) called, not stored: what its answer holds (`rows.map(r => remover(r.id))`, `rows.map(r => run)`)
                if res && self.stored_answer(f, env, walk, out) { return; }
                for n in names_of(f) {
                    if let Some(s) = self.lookup(env, strip_pre(&n)) {
                        if self.syms[s].kind.reactive() {
                            out.push(s);
                        }
                        out.extend(self.syms[s].captures.iter().copied());
                        if let Some(m) = self.syms.keep_mark(s, vec![]) {
                            out.push(m);
                        }
                    }
                }
            }
            // a parameter, or a part of one: at its field path (2026-12-19), and what calling it answers where that is stored
            Node::E(x @ Expr { k: ExprKind::Member { .. } | ExprKind::Index { .. }, .. }) if field_root(x).and_then(|n| self.lookup(env, n)).is_some_and(|s| self.syms.parameter_origin(s).is_some()) => {
                let (n, path) = field_path(x).expect("checked above");
                let mut path: Vec<String> = path.into_iter().map(|k| k.unwrap_or_else(|| "*".into())).collect();
                if res { path.push(At::ANSWER.into()); }
                let s = self.lookup(env, n).expect("checked above");
                out.extend(self.syms.keep_mark(s, path.clone()));
                out.extend(self.syms[s].captures.iter().copied());
                self.stored_item(s, &path, walk, out);
            }
            Node::E(Expr { k: ExprKind::Id(n), .. }) => {
                let Some(s) = self.lookup(env, n) else { return };
                let at = if res { vec![At::ANSWER.into()] } else { vec![] };
                self.stored_item(s, &at, walk, out);
                out.extend(self.syms.keep_mark(s, at));
                // (2026-12-21) calling a fn of this module answers what its tail holds, not every name it reads
                if let Some((tail, fenv)) = self.answered(s).filter(|_| res) {
                    if walk.done.contains(&(s, false)) { return; }
                    if !walk.seen.insert(s) { walk.cuts += 1; return; }
                    let mark = walk.cuts;
                    self.stored_walk(Node::E(tail), fenv, walk, false, out);
                    walk.seen.remove(&s);
                    if mark == walk.cuts { walk.done.insert((s, false)); }
                    return;
                }
                let caps = match (&self.syms[s].ret_captures, res) {
                    (Some(r), true) => r.clone(),
                    _ => self.syms[s].captures.clone(),
                };
                out.extend(caps);
                if self.syms[s].kind == SymKind::Props {
                    let m = self.syms.prop_mark(s, self.syms[s].name.clone(), "*");
                    out.push(m);
                }
                if self.syms[s].kind == SymKind::Eq && !walk.eqs.contains(&(s, res)) {
                    if let Some((xe, xenv)) = self.syms[s].expr {
                        // Equations stay seen. Their first expansion can
                        // only add captures already in this list on a hit.
                        walk.eqs.insert((s, res));
                        self.stored_walk(Node::E(xe), xenv, walk, res, out);
                    }
                }
            }
            Node::E(Expr { k: ExprKind::Member { o, p, .. }, .. }) if matches!(&o.k, ExprKind::Id(n) if self.lookup(env, n).is_some_and(|s| self.syms[s].kind == SymKind::Props)) => {
                let ExprKind::Id(n) = &o.k else { unreachable!() };
                let s = self.lookup(env, n).unwrap();
                let m = self.syms.prop_mark(s, format!("{}.{}", self.syms[s].name, p), p);
                out.push(m);
            }
            // a choice is one of its arms: what it asks is not kept
            Node::E(Expr { k: ExprKind::If { t, f, .. }, .. }) => for x in [t, f] { self.stored_walk(Node::E(x), env, walk, res, out); },
            // a number, a string or a boolean holds nothing (`total + read()`)
            Node::E(Expr { k: ExprKind::Un { .. } | ExprKind::Tpl(_), .. }) => {}
            Node::E(Expr { k: ExprKind::Bin { op, .. }, .. }) if !matches!(op.as_str(), "&&" | "||" | "??") => {}
            // (2026-12-21) a call that TypeScript checks to answer data stores no closure
            Node::E(e @ Expr { k: ExprKind::Call { .. }, .. }) if self.answers_data(e, env) => {}
            Node::E(Expr { k: ExprKind::Call { f, args, .. }, .. }) => {
                let fs = match &f.k {
                    ExprKind::Id(name) => self.lookup(env, name),
                    _ => None,
                };
                if let ExprKind::Id(name) = &f.k {
                    if fs.is_none() && builtin(name) {
                        // a prelude function applies the closures it is given
                        for a in args {
                            let r = res || matches!(a.k, ExprKind::Fn { .. });
                            self.stored_walk(Node::E(a), env, walk, r, out);
                        }
                        return;
                    }
                }
                if let Some(fs) = fs {
                    if !res && self.syms[fs].instantiating && self.syms[fs].value.as_ref().is_some_and(|v| v.has_owned()) {
                        out.push(self.instance_mark(env, fs));
                    }
                    let factory = self.syms[fs].instantiating;
                    if factory || walk.seen.contains(&fs) { walk.cuts += 1; }
                    if self.syms[fs].kind == SymKind::Fn && !walk.seen.contains(&fs) {
                        if let Some((tail, fenv)) = self.syms[fs].fn_tail {
                            // A direct return transfers the actual value to this use. It
                            // does not make the helper a keeper at its other calls.
                            if let ExprKind::Id(name) = &tail.k {
                                if let Some((Keeper::S(owner), i)) = self.lookup(fenv, name).and_then(|s| self.syms.parameter_origin(s)) {
                                    if owner == fs && i < args.len() && self.syms[fs].params.as_ref().and_then(|ps| ps.get(i)).is_some_and(|p| !p.rest && !p.r#ref)
                                        && !args[..=i].iter().any(|a| matches!(a.k, ExprKind::Spread(_))) {
                                        self.stored_walk(Node::E(&args[i]), env, walk, res, out);
                                        return;
                                    }
                                }
                            }
                            if factory || !walk.done.contains(&(fs, res)) {
                                // No reuse across a change of instance lifetime. A
                                // recursive cut can hide a visit in another
                                // result mode, so don't publish its ancestry.
                                if factory { walk.done.clear(); }
                                let mark = walk.cuts;
                                let start = out.len();
                                walk.seen.insert(fs);
                                #[cfg(test)]
                                super::tests::TAILS.set(super::tests::TAILS.get() + 1);
                                self.stored_walk(Node::E(tail), fenv, walk, res, out);
                                walk.seen.remove(&fs);
                                if factory {
                                    walk.done.clear();
                                    let r = self.reg(fenv);
                                    for c in &mut out[start..] {
                                        let mut q = Some(self.syms[*c].region);
                                        while let Some(qi) = q {
                                            if qi == r { break; }
                                            q = self.regions[qi].parent;
                                        }
                                        if q.is_some() && self.syms.unmarked(*c) {
                                            *c = self.instance_mark(env, fs);
                                        }
                                    }
                                } else if mark == walk.cuts {
                                    walk.done.insert((fs, res));
                                }
                            }
                        }
                    }
                }
                // For a callback used exclusively as a callee, only its
                // result is stored. Bare uses and captures block the proof.
                let helper = fs.filter(|&id| self.syms[id].kind == SymKind::Fn && !self.syms[id].instantiating);
                let ops = helper.map(|id| self.borrows(Consumer::Helper(id))).unwrap_or_default();
                // a list written here, or one declared as data (2026-12-21, `data_expr`): the method is the built-in, which
                // calls its callback now and keeps nothing of it. Only a mapping's or a reduction's answer holds what the
                // callback answers: `rows.find(r => r.id == chosen)` holds a row, and nothing of `chosen`.
                let method = method_callee(f);
                // the items themselves, whatever holds them: `[run].toSorted(…)`, `boxes.find(…)`
                if let Some((o, _)) = method.as_ref().filter(|(_, k)| super::called::holds_items(k)) { self.stored_walk(Node::E(o), env, walk, res, out); }
                let collection = method.filter(|(o, k)| DRAFT_CALLBACKS.contains(&k.as_str()) && (uses::made_list(o) || (self.data_expr(o, env, 0) || self.list_expr(o, env)) && {
                    // a function a value of `any` holds under that name is not the built-in
                    let v = self.value_of(f, env);
                    v.effect.is_none() && v.result.is_none() && v.adapters.is_empty()
                }));
                let answers = collection.as_ref().is_some_and(|(_, k)| matches!(k.as_str(), "map" | "flatMap" | "reduce" | "reduceRight"));
                // a function named there may answer the item it is given (`[run].map(same)`)
                if let Some((o, _)) = collection.as_ref().filter(|_| answers && !res && !matches!(args.first(), Some(Expr { k: ExprKind::Fn { .. }, .. }))) { self.stored_walk(Node::E(o), env, walk, false, out); }
                let collection = collection.is_some();
                // a fn of this module: its tail, read above
                if fs.is_none_or(|s| self.answered(s).is_none()) { self.stored_walk(Node::E(f), env, walk, true, out); }
                for (i, a) in args.iter().enumerate() {
                    if collection && i == 0 && !answers { continue; }
                    let immediate = (collection && i == 0) || helper.and_then(|id| parameter(self.syms[id].params.as_ref()?, i)).is_some_and(|param| {
                        let mut uses = ops.iter().filter(|p| p[0] == param.name).peekable();
                        uses.peek().is_some() && uses.all(|p| p[1] == "()")
                    });
                    self.stored_walk(Node::E(a), env, walk, immediate, out);
                }
            }
            _ => {
                for c in children(x, false) {
                    self.stored_walk(c, env, walk, res, out);
                }
            }
        }
    }
    pub(super) fn escape(&mut self, target: &Target, e: &'a Expr, tsym: Option<SId>, env: EId) {
        if !target.path.is_empty() && tsym.is_some_and(|t| {
            let s = &self.syms[t];
            s.kind == SymKind::Source && s.imported.is_none() && s.value.as_ref().is_some_and(|v| v.owned)
        }) {
            self.err("WRITE_TO_NON_SOURCE", "RG-6d", format!("{} holds a read-only instance: call its action to change a field", target.name));
        }
        let value = match &e.k {
            ExprKind::Fn { body, stmts: None, .. } => &**body,
            _ => e,
        };
        let mut captured = self.stored(value, env, false);
        let mut prov: Option<String> = None;
        let t_depth = match tsym {
            Some(t) => self.regions[self.syms[t].region].depth,
            None => {
                let key = self.lookup(env, &target.name).and_then(|s| self.syms[s].ctx.as_ref().map(|c| c.key.clone())).unwrap_or_else(|| target.name.clone());
                let mut r = Some(self.reg(env));
                let mut found = None;
                while let Some(ri) = r {
                    if self.regions[ri].provides.contains(&key) {
                        found = Some(ri);
                        break;
                    }
                    if self.regions[ri].is_component_root {
                        break;
                    }
                    r = self.regions[ri].parent;
                }
                if found.is_none() {
                    prov = Some(key);
                }
                match found {
                    Some(f) => self.regions[f].depth,
                    None => match self.regions[self.reg(env)].component {
                        Some(c) => self.regions[c].depth - 1,
                        None => 0,
                    },
                }
            }
        };
        // Source snapshots carry the captures of their selected local
        // callables. Neither the source's own region nor a sibling's
        // captures determine the lifetime of a selected value.
        if self.regions[self.reg(env)].depth > t_depth {
            fn visit(v: &Value, locals: &mut IndexSet<Keeper>) {
                locals.extend(v.local.iter().copied());
                for (_, child) in &v.fields { visit(child, locals); }
            }
            let mut locals = IndexSet::new();
            visit(&self.value_of(value, self.walk.own_env(value, env)), &mut locals);
            for k in locals {
                match k {
                    Keeper::S(id) => captured.extend(self.syms[id].captures.iter().copied()),
                    Keeper::L(id) => if let Some(&(f, scope, _)) = self.walk.node(id as *const Expr) {
                        captured.extend(self.stored(f, scope, false));
                    }
                }
            }
        }
        if let Some(&leak) = captured.iter().find(|&&c| self.syms.unmarked(c) && self.regions[self.syms[c].region].depth > t_depth) {
            let ln = self.syms[leak].name.clone();
            self.err(
                "REGION_ESCAPE",
                "O-3",
                format!("a closure capturing {} (declared in a region that ends sooner) is stored into {}{}, which outlives it", ln, if target.is_ctx() { "use " } else { "" }, target.name),
            );
        }
        for c in captured {
            if let Some((comp, field)) = self.syms[c].prop_of.clone() {
                if t_depth < self.regions[comp].depth {
                    let t = match &prov {
                        Some(k) => format!("p:{}", k),
                        None => format!("d:{}", t_depth),
                    };
                    self.kept.retain(comp, &field, t); // checked where the component is applied
                }
            }
            if let Some((k, ix)) = self.syms[c].keep_of.clone() {
                // O-4a: checked where the fn, action or closure is called
                let t = match &prov {
                    Some(k) => format!("p:{}", k),
                    None => format!("d:{}", t_depth),
                };
                self.publish_keep(k, ix, t);
            }
        }
    }
    // Direct stores publish immediately. During retained() all writes
    // instead commit together at the end of each monotone round.
    pub(super) fn publish_keep(&mut self, k: Keeper, at: At, target: String) {
        if self.kept.keep(k, at, target) { self.sharing.changed(); }
    }
    /// O-3 at an application: a closure passed for a prop the component stores must not capture a name that ends before where
    /// it is stored. A provision's place is found from the site; a prop passed on (`x={props.y}`) is stored by this component too.
    pub(super) fn retained(&mut self) {
        let targets = |this: &Self, c: RId, field: &str| -> Vec<String> {
            if let Some(sig) = &this.regions[c].sig {
                // a spread ("*") goes wherever any field goes
                let mut v: Vec<String> = if field == "*" { sig.stored.values().flatten().cloned().collect() } else { sig.stored.get(field).cloned().unwrap_or_default() };
                if field != "*" {
                    v.extend(sig.stored.get("*").cloned().unwrap_or_default());
                }
                return v.into_iter().map(|t| if t == "module" { "d:0".to_string() } else { format!("p:{}", t) }).collect();
            }
            let Some(m) = this.kept.retains.get(&c) else { return vec![] };
            let mut v: Vec<String> = if field == "*" { m.values().flatten().cloned().collect() } else { m.get(field).map(|x| x.iter().cloned().collect()).unwrap_or_default() };
            if field != "*" {
                v.extend(m.get("*").map(|x| x.iter().cloned().collect::<Vec<_>>()).unwrap_or_default());
            }
            v
        };
        let mut changed = true;
        while changed {
            changed = false;
            // (2026-12-18, follow-ups 3) a round's inferences share their results (`Sharing`): a fact the round adds may
            // leave one stale until the next round, and a round that adds one is followed by another, afresh; the last
            // round adds none, so what it read was the final state (every fact here only grows, and its errors with it)
            self.sharing.boundary(true);
            for ai in 0..self.walk.apps().len() {
                let (acomp, asite, aline, atag) = (self.walk.apps()[ai].comp, self.walk.apps()[ai].site, self.walk.apps()[ai].line, self.walk.apps()[ai].tag.clone());
                for xi in 0..self.walk.apps()[ai].passed.len() {
                    let (field, xe, xenv) = self.walk.apps()[ai].passed[xi].clone();
                    let ts = targets(self, acomp, &field);
                    if ts.is_empty() {
                        continue;
                    }
                    let cap = self.stored(xe, xenv, false);
                    for t in ts {
                        let limit = match t.strip_prefix("d:") {
                            Some(d) => d.parse::<i64>().unwrap_or(0),
                            None => self.regions.prov_anchor(asite, &t[2..]),
                        };
                        if let Some(&leak) = cap.iter().find(|&&c| self.syms.unmarked(c) && self.regions[self.syms[c].region].depth > limit) {
                            self.line = aline;
                            let ln = self.syms[leak].name.clone();
                            self.err(
                                "REGION_ESCAPE",
                                "O-3",
                                format!(
                                    "<{} {}>: the closure passed captures {} (declared in a region that ends sooner), and {} stores {} (itself, or through a component it passes it to) where it outlives it",
                                    atag, arg_show(&field), ln, atag, if field == "*" { "a field of it" } else { field.as_str() }
                                ),
                            );
                        }
                        for &c in &cap {
                            if let Some((comp, f)) = self.syms[c].prop_of.clone() {
                                if limit < self.regions[comp].depth && self.kept.retain(comp, &f, t.clone()) {
                                    changed = true;
                                }
                            }
                            if let Some((k, ix)) = self.syms[c].keep_of.clone() {
                                changed |= self.kept.keep(k, ix, t.clone());
                            }
                        }
                    }
                }
            }
            if self.kept_calls() {
                changed = true;
            }
            if self.lent_props() {
                changed = true;
            }
            self.sharing.boundary(false);
            if changed { self.sharing.changed(); }
        }
    }
    /// O-4a: who is called — what keeps its parameters, or the positions an import's signature says it keeps, or a prop.
    pub(super) fn callee(&self, f: &Expr, env: EId) -> Callee {
        let c = self.syms.callee_named(f, env, 0);
        if !matches!(c, Callee::None) || matches!(f.k, ExprKind::Fn { .. }) {
            return c;
        }
        self.made(self.value(f, env), self.made_depth(f, env))
    }
    /// O-4a: a function value made where `depth` says (`made_depth`), as a callee.
    fn made(&self, v: Value, mut depth: i64) -> Callee {
        if v.opaque { return Callee::Opaque; }
        if v.keeps.is_empty() && v.escapes.is_empty() {
            return Callee::None;
        }
        // A selection of local actions keeps the lifetime of its maker.
        // An import or a mixed origin may still keep at module depth.
        if !v.local.is_empty() {
            let local = v.local.iter().map(|k| match k {
                Keeper::S(id) => self.regions[self.syms[*id].region].depth,
                Keeper::L(_) => 0,
            }).min().unwrap_or(0);
            depth = depth.max(local);
        }
        Callee::Made(v.keeps, v.escapes, depth)
    }
    /// O-4a: how long what made a function value lives, as a depth at the call: an instance bound here (`reg =
    /// make()` with `make` instantiating) lives as long as that binding's region; a prop's, outside the component;
    /// anything else, as far as the checker can tell, as long as the module.
    fn made_depth(&self, f: &Expr, env: EId) -> i64 {
        let Some(root) = field_root(f) else { return 0 };
        let Some(s) = self.lookup(env, root) else { return 0 };
        let sy = &self.syms[s];
        if sy.kind == SymKind::Props {
            return self.regions[sy.region].depth - 1;
        }
        if sy.param_ix.is_some() || sy.param {
            return 0;
        }
        let bound = sy.val.or(sy.expr);
        if let Some((Expr { k: ExprKind::Call { f: made, .. }, .. }, scope)) = bound {
            if self.value_of(made, scope).instantiates {
                return self.regions[sy.region].depth;
            }
        }
        0
    }
    /// O-4a: where a callee keeps the argument at position `i` ("d:depth" or "p:key"), and what of it (a field path,
    /// 2026-12-19); a spread stands for every later one.
    fn kept_paths(&self, callee: &Callee, i: usize, spread: bool) -> KeptPaths {
        let mut out = KeptPaths::new();
        let mut add = |at: &At, ts: &mut dyn Iterator<Item = String>| {
            let (from, on, path) = at.picks();
            if i == from || on && i > from || spread && (on || from > i) { out.entry(path.to_vec()).or_default().extend(ts); }
        };
        match callee {
            Callee::Keeper(k) => for (at, ts) in self.kept.keeps.get(k).into_iter().flatten() { add(at, &mut ts.iter().cloned()); },
            Callee::Opaque => add(&At(0, vec![At::REST.into()]), &mut std::iter::once("d:0".to_string())),
            Callee::Fixed(ps) => for at in ps { add(at, &mut std::iter::once("d:0".to_string())); },
            Callee::Made(keeps, escapes, depth) => {
                for at in keeps { add(at, &mut std::iter::once(format!("d:{depth}"))); }
                for at in escapes { add(at, &mut std::iter::once("d:0".to_string())); }
            }
            _ => {}
        }
        out
    }
    /// O-4b (2026-12-17): where what is called, one thing a relay's receiver may be (`leaves`), keeps its argument at
    /// position `p`: it, or past what is written here, each part of its value at the rest of the path, with its own
    /// lifetime (`Value::each_held`), by what of the argument is kept (`kept_paths`).
    fn receiver_kept(&self, l: &Leaf<'a>, p: usize) -> KeptPaths {
        let path = At::split_all(&l.rest).0;
        let (v, depth) = (self.value_of(l.e, l.env).select_path(path).into_owned(), self.made_depth(l.e, l.env));
        let mut kept = self.kept_paths(&if path.is_empty() { self.callee(l.e, l.env) } else { self.made(Value { fields: List::default(), ..v.clone() }, depth) }, p, false);
        v.each_held(&mut |part| for (at, ts) in self.kept_paths(&self.made(part, depth), p, false) { kept.entry(at).or_default().extend(ts); });
        kept
    }
    /// O-4b: a relay found at a call: its receiver, one thing at a time, is called at position `p` with what `actual` holds.
    /// A parameter makes its owner a relay, a prop is lent it, and what keeps it there is answered, to be checked.
    fn relay_to(&mut self, l: &Leaf<'a>, p: usize, actual: &[SId], changed: &mut bool) -> KeptPaths {
        if let Some((owner, r)) = &l.param {
            for &c in actual {
                let src = self.syms.src_of(c, Some(*owner));
                *changed |= self.kept.relays.entry(*owner).or_default().insert((r.clone(), p, src));
            }
            return KeptPaths::new();
        }
        if let Callee::Prop(comp, field) = &self.callee(l.e, l.env) { *changed |= self.lend(*comp, field, p, actual) | self.lend(*comp, &format!("{field}()"), p, actual); }
        self.receiver_kept(l, p)
    }
    /// O-4b: what a callee relays: a fn, action or closure of this module (what its body hands its parameters), or an
    /// import's signature (`relays(...)`).
    fn relay_facts(&self, f: &Expr, env: EId) -> Vec<(At, usize, Src)> {
        let (f, env) = self.syms.relay_alias(f, env);
        if let ExprKind::Id(n) = &f.k {
            if let Some(s) = self.lookup(env, n) {
                if !self.syms[s].sig_relays.is_empty() {
                    return self.syms[s].sig_relays.iter().map(|x| (x.r.clone(), x.p, Src::Param(x.a.clone()))).collect();
                }
            }
        }
        match self.syms.callee_named(f, env, 0) {
            Callee::Keeper(k) => self.kept.relays.get(&k).map(|m| m.iter().cloned().collect()).unwrap_or_default(),
            _ => {
                let v = self.value(f, env);
                let mut facts: BTreeSet<_> = v.relays.into_iter().map(|x| (x.r, x.p, Src::Param(x.a.clone()))).collect();
                for k in v.local {
                    if let Some(m) = self.kept.relays.get(&k) { facts.extend(m.iter().cloned()); }
                }
                facts.into_iter().collect()
            }
        }
    }
    fn spread_args(args: &'a [Expr]) -> Vec<&'a Expr> {
        let mut result = vec![];
        for a in args {
            if let ExprKind::Spread(xs) = &a.k {
                if let ExprKind::Arr(items) = &xs.k { result.extend(Self::spread_args(items)); continue; }
            }
            result.push(a);
        }
        result
    }
    /// O-4a at a call: a closure passed to a parameter its callee keeps must not capture a name that ends before where it
    /// is kept. A parameter or prop passed on is kept by the caller too.
    fn kept_calls(&mut self) -> bool {
        let mut changed = false;
        // A call through a parameter records a relay fact on the parameter's owner: what it hands its receiver, by
        // position. The receiver and the forwarded arguments are bound together where the owner is called.
        for ci in 0..self.kept.call_sites.len() {
            let (f, args, env) = (self.kept.call_sites[ci].f, self.kept.call_sites[ci].args, self.kept.call_sites[ci].env);
            let args = Self::spread_args(args);
            for (owner, r) in self.parameter_parts(f, env) {
                let mut unknown = false;
                for (j, a) in args.iter().enumerate() {
                    unknown |= matches!(a.k, ExprKind::Spread(_));
                    for c in self.stored(a, env, false) {
                        if let Some((k, ix)) = self.syms[c].keep_of.clone().filter(|_| unknown) { changed |= self.kept.keep(k, ix, "d:0".into()); }
                        let src = self.syms.src_of(c, Some(owner));
                        changed |= self.kept.relays.entry(owner).or_default().insert((r.clone(), j, src));
                    }
                }
            }
        }
        for ci in 0..self.kept.call_sites.len() {
            let (f, args, env, line) = (self.kept.call_sites[ci].f, self.kept.call_sites[ci].args, self.kept.call_sites[ci].env, self.kept.call_sites[ci].line);
            let args = Self::spread_args(args);
            let callee = self.callee(f, env);
            if let Callee::Prop(comp, field) = &callee {
                for (i, a) in args.iter().enumerate() {
                    if matches!(a.k, ExprKind::Spread(_)) { continue; }
                    let (cap, answers) = (self.stored(a, env, false), self.stored(a, env, true));
                    if self.lend(*comp, field, i, &cap) | self.lend(*comp, &format!("{field}()"), i, &answers) { changed = true; }
                }
                continue;
            }
            let mut facts = self.relay_facts(f, env);
            // A parameter can itself be a relay. Compose its receiver
            // and argument slots until no new edge is found. Widen to
            // retention on budget exhaustion, never to an empty summary.
            // A receiver can be called with many arguments. Resolve its path
            // once per call site, preserving the order and budget of the edges.
            let mut receivers = HashMap::new();
            let resolve = |this: &Self, r: &At| args_at(&args, r).into_iter()
                .map(|(receiver, path)| (receiver, this.leaves(receiver, env, &path))).collect::<Vec<_>>();
            let mut budget = 1024;
            let mut widened = false;
            'close: loop {
                let n = facts.len();
                for i in 0..n {
                    let (r, slot, Src::Param(to)) = facts[i].clone() else { continue };
                    // the receiver is what the argument holds at the path called: each thing's relays
                    for (_, leaves) in receivers.entry(r.clone()).or_insert_with(|| resolve(self, &r)).iter() {
                        for l in leaves {
                            if l.param.is_some() { continue; }
                            let inner = if l.rest.is_empty() { self.relay_facts(l.e, l.env) }
                                else { self.value_of(l.e, l.env).select_path(At::split_all(&l.rest).0).relays.iter().map(|x| (x.r.clone(), x.p, Src::Param(x.a.clone()))).collect() };
                            for (input, position, source) in inner {
                                if !input.takes(slot) { continue; }
                                for j in 0..n {
                                    if budget == 0 { widened = true; break 'close; }
                                    budget -= 1;
                                    let actual = match &source {
                                        Src::Param(a) => match &facts[j] {
                                            (r2, p, Src::Param(x)) if *r2 == r && a.takes(*p) => Src::Param(x.part(a.picks().2)),
                                            (r2, p, x) if *r2 == r && a.takes(*p) => x.clone(),
                                            _ => continue,
                                        },
                                        other => other.clone(),
                                    };
                                    let edge = (to.part(input.picks().2), position, actual);
                                    if !facts.contains(&edge) { facts.push(edge); }
                                }
                            }
                        }
                    }
                }
                if facts.len() == n { break; }
            }
            // O-4b (2026-12-17): a list method calls its callback with each item (and the list) now. A callback that keeps
            // an argument keeps the items; one that calls its item with something hands that to each item.
            let mut listed: Vec<(BTreeSet<String>, Vec<SId>, Option<String>)> = vec![];
            if let Some((o, _)) = method_callee(f).filter(|(_, k)| DRAFT_CALLBACKS.contains(&k.as_str())) {
                if let Some(cb) = args.first().filter(|a| !matches!(a.k, ExprKind::Spread(_))) {
                    let target = self.callee(cb, env);
                    for (path, ts) in (0..4).flat_map(|i| self.kept_paths(&target, i, false)).collect::<Vec<_>>() {
                        // of an item, or of the list
                        let item: Vec<String> = std::iter::once("*".to_string()).chain(path.iter().cloned()).collect();
                        let mut cap = self.stored_at(o, env, &path);
                        if !path.is_empty() { cap.extend(self.stored_at(o, env, &item)); }
                        listed.push((ts, cap, None));
                    }
                    for (_, p, src) in self.relay_facts(cb, env) {
                        let actual: Vec<SId> = match src {
                            Src::Param(_) => self.stored(o, env, false),
                            other => vec![self.syms.src_sym(&other)],
                        };
                        for l in self.leaves(o, env, &["*".to_string()]) {
                            for ts in self.relay_to(&l, p, &actual, &mut changed).into_values() { listed.push((ts, actual.clone(), Some(show(l.e)))); }
                        }
                    }
                }
            }
            if matches!(callee, Callee::None) && facts.is_empty() && listed.is_empty() {
                continue;
            }
            let site = self.reg(env);
            let mut checks = vec![];
            let spread = args.iter().position(|a| matches!(a.k, ExprKind::Spread(_))).unwrap_or(args.len());
            for (i, a) in args.iter().enumerate() {
                let mut kept = self.kept_paths(&callee, i.min(spread), i >= spread);
                if widened || spread < args.len() && facts.iter().any(|(r, _, src)| matches!(src, Src::Param(p) if (r.0 >= spread || p.0 >= spread) && (p.takes(i) || (p.0 >= spread && i >= spread)))) {
                    kept.entry(vec![]).or_default().insert("d:0".into());
                }
                for (path, ts) in kept { checks.push((ts, self.stored_at(a, env, &path), None)); }
            }
            // O-4b through a relay: the receiver passed at `r` is called with what the relay hands it at `p`.
            let mut given = HashMap::new();
            for (r, p, src) in &facts {
                let actual = match src {
                    Src::Param(a) => given.entry(a).or_insert_with(|| self.stored_args(&args, a, env)),
                    other => &vec![self.syms.src_sym(other)],
                };
                for (receiver, leaves) in receivers.entry(r.clone()).or_insert_with(|| resolve(self, r)).iter() {
                    for l in leaves {
                        for (path, ts) in self.relay_to(l, *p, actual, &mut changed) {
                            let cap = match src { Src::Param(a) if !path.is_empty() => self.stored_args(&args, &a.part(&path), env), _ => actual.clone() };
                            checks.push((ts, cap, Some(show(receiver))));
                        }
                    }
                }
            }
            checks.extend(listed);
            for (ts, cap, receiver) in checks {
                for t in ts {
                    let limit = self.regions.limit(site, &t);
                    if let Some(&leak) = cap.iter().find(|&&c| self.syms.unmarked(c) && self.regions[self.syms[c].region].depth > limit) {
                        let key = (line, self.syms[leak].name.clone(), show(f));
                        if self.kept.reported.insert(key) {
                            self.line = line;
                            let (ln, callee_name) = (self.syms[leak].name.clone(), show(f));
                            let rule = if receiver.is_some() { "O-4b" } else { "O-4a" };
                            let typed = if matches!(callee, Callee::Opaque) { self.unread_type(f, env).map(|t| format!(" — a value of type `{t}` may hold a function, for all the checker can read of that type: {}", super::runs::READABLE)) } else { None };
                            let msg = match &receiver {
                                None => format!("{callee_name}(…): the closure passed captures {ln} (declared in a region that ends sooner), and {callee_name} keeps that argument (stores it, or passes it to what does) where it outlives it{}", typed.unwrap_or_default()),
                                Some(r) => format!("{callee_name}(…): {callee_name} calls {r} with a closure that captures {ln} (declared in a region that ends sooner), and {r} keeps that argument (stores it, or passes it to what does) where it outlives it"),
                            };
                            self.err("REGION_ESCAPE", rule, msg);
                        }
                    }
                    for &c in &cap {
                        if let Some((comp, f)) = self.syms[c].prop_of.clone() {
                            if limit < self.regions[comp].depth && self.kept.retain(comp, &f, t.clone()) {
                                changed = true;
                            }
                        }
                        if let Some((k, ix)) = self.syms[c].keep_of.clone() {
                            changed |= self.kept.keep(k, ix, t.clone());
                        }
                    }
                }
            }
        }
        changed
    }
    /// O-4a: a component that calls its prop `field` with `cap` at position `p` lends it there when `cap` names
    /// something of its own; a kept parameter in `cap` is lent on to that parameter's owner. Under `onUse()` (2026-12-19),
    /// what calling the closure answers: a function passed that keeps only that (`total := read()`) keeps no closure of it.
    fn lend(&mut self, comp: RId, field: &str, p: usize, cap: &[SId]) -> bool {
        let mut changed = false;
        let local = cap.iter().any(|&c| self.syms.unmarked(c) && {
            let mut r = Some(self.syms[c].region);
            while let Some(ri) = r { if ri == comp { break; } r = self.regions[ri].parent; }
            r.is_some()
        });
        if local && self.kept.lends.entry(comp).or_default().entry(field.to_string()).or_default().insert(p) {
            changed = true;
        }
        for &c in cap {
            if let Some(k) = self.syms[c].keep_of.clone() {
                if self.kept.lend_params.entry((comp, field.to_string(), p)).or_default().insert(k) {
                    changed = true;
                }
            }
        }
        changed
    }
    /// O-4a at an application: a component that calls a function prop with a closure over its own names lends that
    /// closure; the function passed must not keep it where it outlives the component's place.
    fn lent_props(&mut self) -> bool {
        let mut changed = false;
        for ai in 0..self.walk.apps().len() {
            let (acomp, asite, aline, atag) = (self.walk.apps()[ai].comp, self.walk.apps()[ai].site, self.walk.apps()[ai].line, self.walk.apps()[ai].tag.clone());
            let mut lent: BTreeMap<String, BTreeSet<usize>> = self.kept.lends.get(&acomp).cloned().unwrap_or_default();
            if let Some(sig) = &self.regions[acomp].sig {
                for (f, ps) in &sig.lends {
                    lent.entry(f.clone()).or_default().extend(ps.iter().copied());
                }
            }
            let params: Vec<((String, usize), BTreeSet<(Keeper, At)>)> = self.kept.lend_params.iter().filter(|((c, _, _), _)| *c == acomp).map(|((_, f, i), ks)| ((f.clone(), *i), ks.clone())).collect();
            if lent.is_empty() && params.is_empty() {
                continue;
            }
            let site_depth = self.regions[asite].depth;
            let comp_depth = self.regions[acomp].depth;
            for xi in 0..self.walk.apps()[ai].passed.len() {
                let (field, xe, xenv) = self.walk.apps()[ai].passed[xi].clone();
                for (key, answers) in [(field.clone(), false), (format!("{field}()"), true)] {
                    let mut positions: BTreeSet<usize> = lent.get(&key).cloned().unwrap_or_default();
                    positions.extend(params.iter().filter(|((f, _), _)| *f == key).map(|((_, i), _)| *i));
                    for i in positions {
                        let callee = self.callee(xe, xenv);
                        let lends = lent.get(&key).is_some_and(|ps| ps.contains(&i));
                        if let Callee::Prop(outer, y) = &callee {
                            // handed on: the outer component lends it to what it is given for `y`
                            let y = if answers { format!("{y}()") } else { y.clone() };
                            changed |= lends && self.kept.lends.entry(*outer).or_default().entry(y).or_default().insert(i);
                            continue;
                        }
                        let of_answer = |path: &[String]| !At::split_all(path).1 && path.iter().any(|k| k == At::ANSWER);
                        let ts: BTreeSet<String> = self.kept_paths(&callee, i, false).into_iter().filter(|(path, _)| of_answer(path) == answers).flat_map(|x| x.1).collect();
                        if !ts.iter().any(|t| self.regions.limit(asite, t) < site_depth) { continue; }
                        if lends && self.kept.reported.insert((aline, field.clone(), atag.clone())) {
                            self.line = aline;
                            self.err(
                                "REGION_ESCAPE",
                                "O-4a",
                                format!("<{atag} {field}={{…}}>: {atag} calls {field} with a closure over its own names, and the function passed keeps that argument (stores it, or passes it to what does) where it outlives {atag}"),
                            );
                        }
                        for (_, ks) in params.iter().filter(|((f, j), _)| *f == key && *j == i) {
                            for (k, ix) in ks { changed |= self.kept.keep(*k, ix.clone(), format!("d:{}", comp_depth - 1)); }
                        }
                    }
                }
            }
        }
        changed
    }
}
impl<'a> Kept<'a> {
    /// O-4a: the parameter at `at` of `k` is kept where `t` says; whether that is new.
    fn keep(&mut self, k: Keeper, at: At, t: String) -> bool {
        self.keeps.entry(k).or_default().entry(at).or_default().insert(t)
    }
    pub(super) fn retain(&mut self, comp: RId, field: &str, t: String) -> bool {
        self.retains.entry(comp).or_default().entry(field.to_string()).or_default().insert(t)
    }
    /// O-4a: a function value's kept positions: within what made it (a target no shallower than `depth`, where its
    /// parameters are bound), or beyond it. An import's signature positions are its module's: within its maker.
    pub(super) fn kept_value(&self, k: Keeper, depth: i64, fixed: &[At]) -> (Vec<At>, Vec<At>) {
        let (mut keeps, mut escapes) = (fixed.to_vec(), vec![]);
        for (i, ts) in self.keeps.get(&k).into_iter().flatten() {
            if ts.iter().any(|t| t.strip_prefix("d:").map_or(true, |d| d.parse::<i64>().unwrap_or(0) < depth)) {
                escapes.push(i.clone());
            } else if !ts.is_empty() && !keeps.contains(i) {
                keeps.push(i.clone());
            }
        }
        (keeps, escapes)
    }
}
impl<'a> Names<'a> {
    /// O-4a: a stored parameter stands for whatever its callers pass; the mark records where it is kept.
    pub(super) fn parameter_origin(&self, s: SId) -> Option<(Keeper, usize)> {
        let ix = self[s].param_ix?;
        let keeper = match (self[s].param_of, self[s].of_fn) {
            (Some(f), _) => Keeper::S(f),
            (None, Some(e)) => Keeper::L(e as usize),
            _ => return None,
        };
        Some((keeper, ix))
    }
    /// A parameter's, at a field path.
    fn keep_mark(&mut self, s: SId, path: Vec<String>) -> Option<SId> {
        let (keeper, ix) = self.parameter_origin(s)?;
        let at = if self.rest_param(keeper, ix) { At::of_rest(ix, &path) } else { At(ix, path) };
        let (region, line) = (self[s].region, self[s].line);
        let name = self[s].name.clone();
        Some(self.keep_at(keeper, at, &name, region, line))
    }
    fn keep_at(&mut self, keeper: Keeper, at: At, name: &str, region: RId, line: i64) -> SId {
        #[cfg(test)]
        super::tests::MARKS.set(super::tests::MARKS.get() + 1);
        let mut m = Sym::new(SymKind::Value, name, region, line);
        m.keep_of = Some((keeper, at.bounded()));
        self.new_sym(m)
    }
    /// O-3: a name that ends with its region — not a prop's or a parameter's stand-in, whose lifetime is the caller's.
    fn unmarked(&self, c: SId) -> bool {
        self[c].prop_of.is_none() && self[c].keep_of.is_none()
    }
    fn prop_mark(&mut self, s: SId, name: String, field: &str) -> SId {
        let (region, line) = (self[s].region, self[s].line);
        let mut m = Sym::new(SymKind::Props, &name, region, line);
        m.prop_of = Some((region, field.to_string()));
        self.new_sym(m)
    }
    /// `res`: the value is called, and only what the call returns is stored — a closure stores nothing then unless its body
    /// makes one.
    /// O-3: what a named closure (a local action, a local fn) holds: the reactive names it mentions and what they hold.
    pub(super) fn named_captures(&self, names: &IndexSet<String>, env: EId) -> Vec<SId> {
        let mut out = vec![];
        for n in names {
            if let Some(s) = self.lookup(env, strip_pre(n)) {
                if self[s].kind.reactive() {
                    out.push(s);
                }
                out.extend(self[s].captures.iter().copied());
            }
        }
        out
    }
    fn callee_named(&self, f: &Expr, env: EId, hops: usize) -> Callee {
        match &f.k {
            ExprKind::Fn { .. } => Callee::Keeper(Keeper::L(f as *const Expr as usize)),
            ExprKind::Id(n) => {
                let Some(s) = self.lookup(env, n) else { return Callee::None };
                let sy = &self[s];
                if !sy.sig_keeps.is_empty() {
                    return Callee::Fixed(sy.sig_keeps.clone());
                }
                if matches!(sy.kind, SymKind::Fn | SymKind::Action) && sy.imported.is_none() && sy.from_module.is_none() {
                    return Callee::Keeper(Keeper::S(s));
                }
                if let Some((v @ Expr { k: ExprKind::Fn { .. }, .. }, _)) = sy.val {
                    return Callee::Keeper(Keeper::L(v as *const Expr as usize));
                }
                // a name bound to a prop's field (`component C({ onSave })`, `f = props.onSave`): that prop
                // 2026-12-18: a chain of names is as long as the names there are (it was 8 steps: `a9 = a8`, …, `a1 =
                // props.onSave` was no prop); only a cycle reaches the bound
                if sy.kind == SymKind::Eq && hops <= self.len() {
                    if let Some((x @ Expr { k: ExprKind::Member { .. } | ExprKind::Id(_), .. }, scope)) = sy.expr {
                        return match self.callee_named(x, scope, hops + 1) {
                            c @ Callee::Prop(..) => c,
                            _ => Callee::None,
                        };
                    }
                }
                Callee::None
            }
            ExprKind::Member { o, p, .. } => match &o.k {
                ExprKind::Id(n) => match self.lookup(env, n) {
                    Some(s) if self[s].kind == SymKind::Props => Callee::Prop(self[s].region, p.clone()),
                    _ => Callee::None,
                },
                _ => Callee::None,
            },
            _ => Callee::None,
        }
    }
    /// O-4b: a stored name as a relay records it — relative to `owner`, whose parameters it may stand for.
    fn src_of(&self, c: SId, owner: Option<Keeper>) -> Src {
        let sy = &self[c];
        if let Some((k, at)) = &sy.keep_of {
            return if Some(*k) == owner { Src::Param(at.clone()) } else { Src::Keep(*k, at.clone()) };
        }
        if let Some((r, f)) = &sy.prop_of {
            return Src::Prop(*r, f.clone());
        }
        Src::Name(c)
    }
    /// O-4b: the name a recorded relay source stands for, where a call is checked (a mark for a parameter or a prop).
    fn src_sym(&mut self, src: &Src) -> SId {
        match src {
            Src::Name(c) => *c,
            Src::Param(_) => unreachable!("a relay's own parameter is bound at its call"),
            Src::Keep(k, i) => {
                self.keep_at(*k, i.clone(), "", 0, 0)
            }
            Src::Prop(r, f) => {
                let mut m = Sym::new(SymKind::Props, f, *r, 0);
                m.prop_of = Some((*r, f.clone()));
                self.new_sym(m)
            }
        }
    }
    // Follow immutable aliases in their defining scope. Stop at a
    // non-name (including a computed choice) or a cycle.
    fn relay_alias<'b>(&'b self, mut f: &'b Expr, mut env: EId) -> (&'b Expr, EId) {
        let mut seen = HashSet::new();
        while let ExprKind::Id(n) = &f.k {
            let Some(id) = self.lookup(env, n) else { break };
            let s = &self[id];
            if !matches!(s.kind, SymKind::Eq | SymKind::Value) || s.param_ix.is_some() { break; }
            let Some((next, scope)) = s.expr.or(s.val) else { break };
            if !matches!(next.k, ExprKind::Id(_)) || !seen.insert(id) { break; }
            (f, env) = (next, scope);
        }
        (f, env)
    }
    /// Whether the parameter `i` of `k` is its rest parameter.
    pub(super) fn rest_param(&self, k: Keeper, i: usize) -> bool {
        match k {
            Keeper::S(s) => self[s].params.as_ref().and_then(|ps| ps.get(i)).is_some_and(|p| p.rest),
            // SAFETY: a closure of the checked program, which outlives the checker
            Keeper::L(f) => matches!(unsafe { &(*(f as *const Expr)).k }, ExprKind::Fn { params, rest: true, .. } if i + 1 == params.len()),
        }
    }
    /// C-3 (2026-12-18): a function that a call answers, written here or named (through aliases, each name once): the
    /// callee the calls start from, and each call's arguments with their scope, the first call first (`curry(bump)()` is
    /// `curry` with `[[bump], []]`; `let d = defer(bump); d()`'s `d` is `defer` with `[[bump]]`). None when `f` is not one.
    #[allow(clippy::type_complexity)]
    pub(super) fn call_chain(&self, mut f: &'a Expr, mut env: EId) -> Option<(&'a Expr, EId, Vec<(&'a [Expr], EId)>)> {
        let mut seen = HashSet::new();
        let mut chain = vec![];
        loop {
            match &f.k {
                ExprKind::Call { f: g, args, .. } => { chain.push((args.as_slice(), env)); f = g; }
                ExprKind::Id(n) => {
                    let Some(id) = self.lookup(env, n) else { break };
                    let s = &self[id];
                    if s.param_ix.is_some() || !matches!(s.kind, SymKind::Eq | SymKind::Value) || !seen.insert(id) { break; }
                    let Some((next, scope)) = s.val.or(s.expr) else { break };
                    if !matches!(next.k, ExprKind::Call { .. } | ExprKind::Id(_)) { break; }
                    (f, env) = (next, scope);
                }
                _ => break,
            }
        }
        if chain.is_empty() { return None; }
        chain.reverse();
        Some((f, env, chain))
    }
    /// A closure written here, or the one a name is bound to (through aliases).
    pub(super) fn closure_of(&self, mut f: &'a Expr, mut env: EId) -> Option<(&'a Expr, EId)> {
        // 2026-12-18: each name once (it was 16 steps)
        let mut seen = HashSet::new();
        loop {
            match &f.k {
                ExprKind::Fn { .. } => return Some((f, env)),
                ExprKind::Id(n) => {
                    let id = self.lookup(env, n)?;
                    let s = &self[id];
                    if s.param_ix.is_some() || !seen.insert(id) { return None; }
                    (f, env) = match s.val {
                        Some(v) => v,
                        None if matches!(s.kind, SymKind::Eq | SymKind::Value) => s.expr?,
                        None => return None,
                    };
                }
                _ => return None,
            }
        }
    }
}
impl Regions {
    fn limit(&self, site: RId, t: &str) -> i64 {
        match t.strip_prefix("d:") {
            Some(d) => d.parse::<i64>().unwrap_or(0),
            None => self.prov_anchor(site, &t[2..]),
        }
    }
    /// The depth, in the site's lexical tree, of the region a provision written from beneath `site` lives as long as.
    fn prov_anchor(&self, site: RId, key: &str) -> i64 {
        let mut r = Some(site);
        while let Some(ri) = r {
            let reg = &self[ri];
            if reg.provides.contains(key) {
                return reg.depth;
            }
            if let Some((comp, ksite)) = reg.kids {
                // RG-4c: children see the component's provisions, then the site's
                if self[comp].provides.contains(key) {
                    return self[ksite].depth;
                }
                r = Some(ksite);
                continue;
            }
            if reg.is_component_root {
                return reg.depth - 1; // above the component: it outlives every name in it
            }
            r = reg.parent;
        }
        0
    }
}
