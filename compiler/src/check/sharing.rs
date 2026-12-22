//! (2026-12-18) What inferences share: a closure's text, read once, and — while nothing they read can change — each
//! top-level value and each named function's summary (`Frozen`).

use super::*;

/// What a closure's value reads of its own text: its free names (`owned`) and its `x.currentTarget` reads (`transient`).
pub(super) type ClosureText = Rc<(IndexSet<String>, Vec<(*const Expr, String)>)>;

/// What inferences share while nothing they read can change: each top-level value by its expression and scope, and each
/// named function or action's summary that no recursive reference cut. Exact: a top-level inference starts from nothing, and a
/// summary is the same wherever it is asked for. The reference's `Frozen`.
#[derive(Default)]
struct Frozen {
    values: FxHashMap<Key, (Rc<Value>, usize)>,
    rows: FxHashMap<(*const Expr, EId), (CallRows, usize)>,
    summaries: FxHashMap<SId, (Value, usize)>,
    // Completed source components only, never provisional facts.
    held: FxHashMap<SId, (Value, usize)>,
    given: FxHashMap<SId, (Vec<Value>, usize)>,
}

#[derive(Clone, Copy, Eq, PartialEq, Hash)]
pub(super) enum Key {
    Name(SId),
    Expression(*const Expr, EId),
}
impl Checker<'_> {
    pub(super) fn key_of(&self, e: &Expr, env: EId) -> Key {
        if self.sharing.replaying() { return Key::Expression(e, env); }
        if let ExprKind::Id(n) = &e.k {
            if let Some(id) = self.lookup(env, n) { return Key::Name(id); }
        }
        Key::Expression(e, env)
    }
}

#[derive(Default)]
pub(super) struct Sharing {
    per_pass: bool,
    // Deferred jobs can alternate between frozen and unfrozen scopes.
    // A solved component survives those boundaries only when the new
    // query has at least as much stack left as the original one.
    later: Option<RefCell<FxHashMap<SId, (Value, usize)>>>,
    seen: Option<RefCell<FxHashSet<Keeper>>>,
    /// Each inference of a closure walked its whole text for both, so a nest of n closures was n walks of n levels at each
    /// of n levels (`apply(() => apply(() => …))`, 200 deep took 17 s). Text only: what the names stand for is looked up
    /// at each inference. The reference's `closureText`.
    closure_text: std::cell::RefCell<FxHashMap<usize, ClosureText>>,
    /// on while a pass only reads what inference reads (`resolve_drops`, the signature, a run of callee checks). The
    /// search for a dropped rejection asks for the value of each level of a nest, and of each function of a chain, each a
    /// fresh inference of everything below it: 80 fns that each call the next took 12 s, 200 nested closures 17 s.
    frozen: std::cell::RefCell<Option<Frozen>>,
}
impl Sharing {
    /// Reproduce the reference's per-pass caches on a fresh check near CP-9b.
    pub(super) fn replay() -> Self { Self { per_pass: true, ..Self::default() } }
    pub(super) fn replaying(&self) -> bool { self.per_pass }

    pub(super) fn begin_round(&mut self) {
        if !self.per_pass { self.seen.get_or_insert_with(Default::default).get_mut().clear(); }
    }
    pub(super) fn consulted(&self, k: Keeper) {
        if let Some(seen) = &self.seen { seen.borrow_mut().insert(k); }
    }
    pub(super) fn earlier(&self, k: Keeper) -> bool {
        self.seen.as_ref().is_none_or(|s| s.borrow().contains(&k))
    }
    pub(super) fn finish_rounds(&mut self) { self.seen = None; }
    pub(super) fn keep_rows(&self, e: &Expr, env: EId, v: &Value, height: usize) {
        if self.per_pass { return; }
        if let Some(m) = self.frozen.borrow_mut().as_mut() {
            m.rows.insert((e, env), (CallRows::of(v), height));
        }
    }
    pub(super) fn closure_text(&self, key: usize) -> Option<ClosureText> {
        self.closure_text.borrow().get(&key).cloned()
    }
    pub(super) fn keep_closure_text(&self, key: usize, t: ClosureText) {
        self.closure_text.borrow_mut().insert(key, t);
    }
    // A logical pass boundary matters only when replaying the reference's
    // depth accounting. The ordinary check reuses results until inputs change.
    pub(super) fn boundary(&self, on: bool) {
        if self.per_pass { self.freeze(on); }
    }
    pub(super) fn changed(&self) {
        if self.frozen() { self.freeze(true); }
    }
    /// start sharing afresh (`true`), or stop (`false`)
    pub(super) fn freeze(&self, on: bool) {
        *self.frozen.borrow_mut() = on.then(Frozen::default);
    }
    pub(super) fn frozen(&self) -> bool {
        self.frozen.borrow().is_some()
    }
    pub(super) fn value(&self, key: Key, depth: &Depth) -> Option<Rc<Value>> {
        self.frozen.borrow().as_ref().and_then(|f| f.values.get(&key).map(|(v, h)| { depth.observe(*h); v.clone() }))
    }
    pub(super) fn keep_value(&self, key: Key, v: &Rc<Value>, height: usize) {
        if let Some(f) = self.frozen.borrow_mut().as_mut() { f.values.insert(key, (v.clone(), height)); }
    }
    pub(super) fn summary(&self, id: SId, depth: &Depth) -> Option<Value> {
        self.frozen.borrow().as_ref().and_then(|f| f.summaries.get(&id).map(|(v, h)| { depth.observe(*h); v.clone() }))
    }
    pub(super) fn keep_summary(&self, id: SId, v: &Value, height: usize) {
        if let Some(f) = self.frozen.borrow_mut().as_mut() { f.summaries.insert(id, (v.clone(), height)); }
    }
    pub(super) fn given(&self, id: SId, depth: &Depth) -> Option<Vec<Value>> {
        self.frozen.borrow().as_ref().and_then(|f| f.given.get(&id).map(|(v, h)| { depth.observe(*h); v.clone() }))
    }
    pub(super) fn keep_given(&self, id: SId, values: &[Value], height: usize) {
        if let Some(f) = self.frozen.borrow_mut().as_mut() { f.given.insert(id, (values.to_vec(), height)); }
    }
    pub(super) fn later(&mut self, on: bool) {
        self.later = (on && self.per_pass).then(Default::default);
    }
    pub(super) fn held(&self, id: SId, depth: &Depth) -> Option<Value> {
        if let Some(cache) = &self.later {
            if let Some((value, level)) = cache.borrow().get(&id) {
                if depth.level() <= *level { return Some(value.clone()); }
            }
        }
        self.frozen.borrow().as_ref().and_then(|f| f.held.get(&id).map(|(v, h)| { depth.observe(*h); v.clone() }))
    }
    pub(super) fn keep_held(&self, id: SId, v: &Value, height: usize, cyclic: bool, level: usize) {
        if let Some(cache) = self.later.as_ref().filter(|_| cyclic) {
            cache.borrow_mut().insert(id, (v.clone(), level));
            return;
        }
        if let Some(f) = self.frozen.borrow_mut().as_mut() { f.held.insert(id, (v.clone(), height)); }
    }
}


/// The three questions about a call in return position. These use the
/// same mode and scope even when asked by different passes.
#[derive(Clone)]
pub(super) struct CallRows {
    pub(super) pending: bool,
    pub(super) fails: List<String>,
    pub(super) rejects: List<String>,
}
impl CallRows {
    fn of(v: &Value) -> Self {
        Self { pending: v.pending, fails: v.fails.clone(), rejects: v.rejects.clone() }
    }
}
impl Checker<'_> {
    /// Read in a different scope with no access to ordinary results.
    pub(super) fn isolated<T>(&mut self, f: impl FnOnce(&mut Self) -> T) -> T {
        let saved = self.sharing.frozen.take();
        let answer = f(self);
        *self.sharing.frozen.get_mut() = saved;
        answer
    }

    pub(super) fn call_rows(&self, e: &Expr, env: EId) -> CallRows {
        let key = (e as *const Expr, env);
        if let Some((rows, height)) = self.sharing.frozen.borrow().as_ref().and_then(|m| m.rows.get(&key)) {
            self.depth.observe(*height);
            return rows.clone();
        }
        let mark = self.depth.begin();
        let (_, v) = self.invocation(e, env, Mode::Return);
        self.sharing.keep_rows(e, env, &v, self.depth.end(mark));
        CallRows::of(&v)
    }
}
