//! What is known of a closure literal from where it is written: the name it is bound to, the call it is given to, what that
//! call hands its parameters, and the closures the walk is in.
use super::*;

#[derive(Default)]
pub(super) struct Closures<'a> {
    /// W-6: resolve updater identities after the call graph has settled.
    setters: Vec<(&'a Expr, EId, i64, String)>,
    /// MO-10i: the closures being walked (ids, innermost last), and the last id given
    stack: Vec<usize>,
    last: usize,
    /// MO-10i: of them, the draft callbacks
    draft_cbs: Vec<usize>,
    /// MO-10k: the name a closure literal is bound to
    owner: HashMap<*const Expr, SId>,
    /// MO-10k: a closure literal's other arguments in the call it is given to (its parameters may be any of them)
    srcs: HashMap<*const Expr, Vec<(&'a Expr, EId)>>,
    /// (2026-12-18, follow-ups 3) a closure literal given first to a list method (`ITEM_FIRST`): the list it is called on
    lists: HashMap<*const Expr, (&'a Expr, EId)>,
    /// (2026-12-21) a closure literal given first to `reduce` or `reduceRight`: the list it is called on and the first
    /// value given, if one is (`data_expr`: its accumulator and item)
    reduced: HashMap<*const Expr, (&'a Expr, Option<&'a Expr>, EId)>,
    /// MO-10i: closures passed where a JS fn's declaration makes their parameters drafts, with those positions
    drafts: HashMap<*const Expr, Vec<usize>>,
    /// MO-10i: a draft path's updater (`d.n := v => v + 1`): applied where it is written, not a closure that runs later
    updaters: HashSet<*const Expr>,
    /// MO-10i (2026-11-22): where a name is written as a call's whole argument, in this module: name → (callee's name,
    /// argument index). What `updater_positions` reads to find a named closure's uses before it walks its body
    arg_calls: HashMap<String, Vec<(String, usize)>>,
    /// …and the arguments so written that a draft-handing call took as its callback
    updater_ok: HashSet<*const Expr>,
    /// W-1a: the functions of functional writes of a source (`x := xs => …`): their parameter is the slot's value
    borrowed: HashMap<*const Expr, Vec<Option<String>>>,
    /// MO-10g: closures passed where a declared JS fn takes a callback
    callbacks: HashSet<*const Expr>,
    /// MO-8l: a statement-bodied closure a generated draft is given where nothing said `handler`, refused (by default) as
    /// it would be in reactive scope, with the draft named: (draft, what it was given to)
    undecided: HashMap<*const Expr, (String, String)>,
}
impl<'a> Closures<'a> {
    pub(super) fn new(arg_calls: HashMap<String, Vec<(String, usize)>>) -> Self {
        Closures { arg_calls, ..Closures::default() }
    }
    pub(super) fn write(&mut self, e: &'a Expr, env: EId, line: i64, target: String) {
        self.setters.push((e, env, line, target));
    }
    pub(super) fn setter_target(&self, f: usize) -> Option<String> {
        self.setters.iter().find(|(e, ..)| *e as *const Expr as usize == f).map(|(_, _, _, target)| target.clone())
    }
    pub(super) fn take_setters(&mut self) -> Vec<(&'a Expr, EId, i64, String)> {
        std::mem::take(&mut self.setters)
    }
    /// The walk enters `e`, and leaves it with what this answered.
    pub(super) fn enter(&mut self, e: &Expr) -> bool {
        self.last += 1;
        self.stack.push(self.last);
        let draft = self.drafts(e).is_some();
        if draft { self.draft_cbs.push(self.last); }
        draft
    }
    pub(super) fn leave(&mut self, draft: bool) {
        if draft { self.draft_cbs.pop(); }
        self.stack.pop();
    }
    /// The closure the walk is in, the innermost.
    pub(super) fn inside(&self) -> Option<usize> {
        self.stack.last().copied()
    }
    /// Whether that is a draft callback itself, not a closure in one.
    pub(super) fn in_draft(&self) -> bool {
        self.draft_cbs.last().is_some() && self.draft_cbs.last() == self.stack.last()
    }
    pub(super) fn bound_to(&mut self, e: &Expr, s: SId) {
        self.owner.insert(e, s);
    }
    pub(super) fn owner(&self, e: *const Expr) -> Option<SId> {
        self.owner.get(&e).copied()
    }
    pub(super) fn given_beside(&mut self, e: &Expr, others: Vec<(&'a Expr, EId)>) {
        self.srcs.insert(e, others);
    }
    pub(super) fn called_on(&mut self, e: &Expr, list: &'a Expr, env: EId) {
        self.lists.insert(e, (list, env));
    }
    pub(super) fn list_of(&self, e: &Expr) -> Option<(&'a Expr, EId)> {
        self.lists.get(&(e as *const Expr)).copied()
    }
    pub(super) fn reduces(&mut self, e: &Expr, list: &'a Expr, init: Option<&'a Expr>, env: EId) {
        self.reduced.insert(e, (list, init, env));
    }
    pub(super) fn reduced_of(&self, e: &Expr) -> Option<(&'a Expr, Option<&'a Expr>, EId)> {
        self.reduced.get(&(e as *const Expr)).copied()
    }
    pub(super) fn is_listed(&self, e: *const Expr) -> bool { self.lists.contains_key(&e) || self.reduced.contains_key(&e) }
    pub(super) fn srcs(&self, e: &Expr) -> Vec<(&'a Expr, EId)> {
        self.srcs.get(&(e as *const Expr)).cloned().unwrap_or_default()
    }
    /// `e`'s parameters at `positions` are a library's drafts; an earlier word stands where `keep` is said.
    pub(super) fn hands_drafts(&mut self, e: &Expr, positions: Vec<usize>, keep: bool) {
        if !keep || self.drafts(e).is_none() { self.drafts.insert(e, positions); }
    }
    pub(super) fn drafts(&self, e: &Expr) -> Option<&Vec<usize>> {
        self.drafts.get(&(e as *const Expr))
    }
    pub(super) fn updates_path(&mut self, e: &Expr) {
        self.updaters.insert(e);
    }
    pub(super) fn is_path_update(&self, e: &Expr) -> bool {
        self.updaters.contains(&(e as *const Expr))
    }
    pub(super) fn given_to(&self, name: &str) -> Vec<(String, usize)> {
        self.arg_calls.get(name).cloned().unwrap_or_default()
    }
    pub(super) fn taken_as_updater(&mut self, e: &Expr) {
        self.updater_ok.insert(e);
    }
    pub(super) fn is_updater(&self, e: &Expr) -> bool {
        self.updater_ok.contains(&(e as *const Expr))
    }
    /// What each parameter of `e` is the value of, for messages.
    pub(super) fn borrows(&mut self, e: &Expr, places: Vec<Option<String>>) {
        self.borrowed.insert(e, places);
    }
    pub(super) fn borrowed(&self, e: &Expr, i: usize) -> Option<String> {
        self.borrowed.get(&(e as *const Expr)).and_then(|ps| ps.get(i)).cloned().flatten()
    }
    /// `e` is a declared JS fn's callback; whether that is news.
    pub(super) fn is_given(&mut self, e: &Expr) -> bool {
        self.callbacks.insert(e)
    }
    pub(super) fn is_callback(&self, e: &Expr) -> bool {
        self.callbacks.contains(&(e as *const Expr))
    }
    pub(super) fn undecided_by(&mut self, e: &Expr, draft: String, what: String) {
        self.undecided.entry(e).or_insert((draft, what));
    }
    pub(super) fn undecided(&self, e: &Expr) -> Option<(String, String)> {
        self.undecided.get(&(e as *const Expr)).cloned()
    }
}
