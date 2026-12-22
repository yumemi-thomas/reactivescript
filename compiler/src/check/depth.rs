//! CP-9b (2026-12-18): how many inferences are open one inside another, where the first one past `INFER_LIMIT` was cut,
//! and whether a module this one imports was cut. A cut reading claims nothing: the module is refused, once.

use super::*;

#[derive(Default)]
pub(super) struct Depth {
    /// inferences, and readings of a name's rows, failures or changes, open one inside another
    open: std::cell::Cell<usize>,
    peak: Cell<usize>,
    confirm: Cell<bool>,
    /// the first expression an inference past the limit was refused at
    cut: std::cell::Cell<Option<*const Expr>>,
    calls: std::cell::Cell<bool>,
    held: Cell<bool>,
    /// whether the refusal is said (once)
    said: std::cell::Cell<bool>,
    /// an `.rx` module this one imports was refused at the limit (`ModSig::cut`)
    imported: std::cell::Cell<bool>,
}
impl Depth {
    /// One level deeper, unless that is past `INFER_LIMIT`: then the first such expression is kept and nothing further is
    /// read (once refused, what the checker would find is not claimed). The caller takes the level back (`leave`).
    pub(super) fn enter(&self, e: *const Expr) -> bool {
        if self.cut.get().is_some() { return false; }
        let d = self.open.get();
        if d >= INFER_LIMIT {
            self.cut(e);
            return false;
        }
        self.open.set(d + 1);
        self.peak.set(self.peak.get().max(d + 1));
        true
    }
    // The peak number of nested values needed to compute an answer.
    pub(super) fn begin(&self) -> usize { self.peak.replace(self.open.get()) }
    pub(super) fn end(&self, previous: usize) -> usize {
        let peak = self.peak.get();
        self.peak.set(peak.max(previous));
        peak - self.open.get()
    }
    // A failed attempt to bound a recursive group must leave the first
    // refusal to the normal traversal, in source order.
    pub(super) fn probe<T>(&self, f: impl FnOnce() -> Option<T>) -> Option<T> {
        // A speculative read must never clear an earlier, real cut.
        if self.cut_at().is_some() { return None; }
        let mark = self.begin();
        let result = f();
        self.split(mark);
        self.calls.set(false);
        if self.cut.take().is_some() { None } else { result }
    }
    pub(super) fn level(&self) -> usize { self.open.get() }
    pub(super) fn split(&self, previous: usize) -> usize {
        self.peak.replace(previous) - self.open.get()
    }
    pub(super) fn confirm(&self) { self.confirm.set(true); }
    // Track the work a fresh inference would have done, including cache hits.
    pub(super) fn observe(&self, height: usize) {
        self.peak.set((self.open.get() + height).max(self.peak.get()));
    }
    pub(super) fn reaches_limit(&self) -> bool {
        // An oversized source component is independent of the caller's
        // stack. Replaying it with different cache boundaries cannot help.
        self.confirm.get() || self.peak.get() > INFER_LIMIT || self.cut_at().is_some() && !self.held()
    }
    pub(super) fn leave(&self) {
        self.open.set(self.open.get() - 1);
    }
    /// where the reading was cut, if it was
    pub(super) fn cut_at(&self) -> Option<*const Expr> {
        self.cut.get()
    }
    /// cut the reading at `e`, unless it is cut already
    pub(super) fn cut(&self, e: *const Expr) {
        if self.cut.get().is_none() { self.cut.set(Some(e)); }
    }
    pub(super) fn cut_calls(&self, e: &Expr) {
        if self.cut.get().is_none() { self.calls.set(true); self.cut(e); }
    }
    pub(super) fn cut_held(&self, e: &Expr) {
        if self.cut.get().is_none() { self.held.set(true); self.cut(e); }
    }
    pub(super) fn held(&self) -> bool { self.held.get() }
    pub(super) fn calls(&self) -> bool { self.calls.get() }
    /// true the first time the refusal is to be said, false after
    pub(super) fn say(&self) -> bool {
        !self.said.replace(true)
    }
    pub(super) fn import_cut(&self) {
        self.imported.set(true);
    }
    /// this module's signature claims nothing: cut here, or through an import
    pub(super) fn claims_nothing(&self) -> bool {
        self.cut.get().is_some() || self.imported.get()
    }
}


#[test]
fn a_mutation_probe_cannot_consume_an_existing_cut() {
    let depth = Depth::default();
    let e = Expr::made(ExprKind::Id("v".into()));
    assert_eq!(depth.probe(|| { depth.cut_calls(&e); Some(1) }), None);
    assert!(depth.cut_at().is_none() && !depth.calls());
    depth.cut_held(&e);
    assert_eq!(depth.probe(|| Some(1)), None);
    assert!(depth.cut_at().is_some() && depth.held());
    assert!(!depth.reaches_limit());
}
