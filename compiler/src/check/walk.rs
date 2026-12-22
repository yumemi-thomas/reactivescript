//! What the walk over a module writes down and the rules decide later, once every name's value is known: where each
//! expression stands, and the readers, handlers, applications, actions and provisions. The walk adds; rules only read.
use super::*;

#[derive(Default)]
pub(super) struct Walk<'a> {
    /// every expression walked, with its scope and line
    nodes: IndexMap<*const Expr, (&'a Expr, EId, i64), rustc_hash::FxBuildHasher>,
    /// a closure's own scope
    arrow_envs: FxHashMap<*const Expr, EId>,
    readers: Vec<ReaderRec<'a>>,
    /// CN-3e: `loading on(…)` regions (the region made, its `on`) and effect inputs, by where they are
    load_ons: Vec<ReaderRec<'a>>,
    effect_ins: Vec<ReaderRec<'a>>,
    handlers: Vec<HandlerRec<'a>>,
    apps: Vec<AppRec<'a>>,
    actions: Vec<ActionRec<'a>>,
    provisions: Vec<Provision<'a>>,
}
impl<'a> Walk<'a> {
    pub(super) fn at(&mut self, e: &'a Expr, env: EId, line: i64) {
        self.nodes.entry(e).or_insert((e, env, line));
    }
    pub(super) fn arrow(&mut self, e: &Expr, env: EId) {
        self.arrow_envs.insert(e, env);
    }
    pub(super) fn reads(&mut self, r: ReaderRec<'a>) {
        self.readers.push(r);
    }
    pub(super) fn loads_on(&mut self, r: ReaderRec<'a>) {
        self.load_ons.push(r);
    }
    pub(super) fn effect_in(&mut self, r: ReaderRec<'a>) {
        self.effect_ins.push(r);
    }
    pub(super) fn handles(&mut self, h: HandlerRec<'a>) {
        self.handlers.push(h);
    }
    pub(super) fn applies(&mut self, a: AppRec<'a>) {
        self.apps.push(a);
    }
    pub(super) fn acts(&mut self, a: ActionRec<'a>) {
        self.actions.push(a);
    }
    pub(super) fn provides(&mut self, p: Provision<'a>) {
        self.provisions.push(p);
    }
    pub(super) fn node(&self, e: *const Expr) -> Option<&(&'a Expr, EId, i64)> {
        self.nodes.get(&e)
    }
    pub(super) fn nodes(&self) -> impl Iterator<Item = &(&'a Expr, EId, i64)> {
        self.nodes.values()
    }
    pub(super) fn arrow_env(&self, e: &Expr) -> Option<EId> {
        self.arrow_envs.get(&(e as *const Expr)).copied()
    }
    pub(super) fn readers(&self) -> &[ReaderRec<'a>] {
        &self.readers
    }
    /// What a computation reads: a view's readers, then the effects' inputs.
    pub(super) fn inputs(&self) -> impl Iterator<Item = &ReaderRec<'a>> {
        self.readers.iter().chain(&self.effect_ins)
    }
    pub(super) fn load_ons(&self) -> &[ReaderRec<'a>] {
        &self.load_ons
    }
    pub(super) fn handlers(&self) -> &[HandlerRec<'a>] {
        &self.handlers
    }
    pub(super) fn apps(&self) -> &[AppRec<'a>] {
        &self.apps
    }
    pub(super) fn actions(&self) -> &[ActionRec<'a>] {
        &self.actions
    }
    pub(super) fn provisions(&self) -> &[Provision<'a>] {
        &self.provisions
    }
}
