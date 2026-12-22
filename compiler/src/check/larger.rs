//! AC-1h (2026-12-22): an action that awaits, called in a larger change (`larger` in `ref/src/check.ts`). `await save()` is
//! over when the run goes on, unless `save` starts work it does not wait for; what it wrote is then the caller's, as if
//! written in its place. What goes on beside such a call, or was shared by then, holds the call's last writes too.
use super::*;
use crate::infer::{RunCall, RunWrite};
use std::collections::BTreeSet;

type Pending = Option<(String, String, u32)>;
/// `firm`: for more work of the run that starts it; else for another run that overlaps it.
#[derive(Clone)]
pub(super) struct Larger {
    pub firm: bool,
    pub by: String,
    pub line: u32,
}
/// What the runs of a module say of the changes they make, each by its run.
pub(super) struct Changes {
    pub pending: Vec<Pending>,
    /// it starts work that may outlast it
    pub starts: Vec<bool>,
    /// what two runs that overlap share: what is written or guessed before the last `await`
    pub shares: Vec<Vec<String>>,
    pub within: HashMap<usize, Larger>,
    pub joins: Vec<(SId, Vec<String>)>,
    pub strays: Vec<SId>,
    /// the calls of imported actions that count after their work, in a larger change
    pub counted: Vec<Vec<(i64, Span, SId, String)>>,
}
struct Reach<'c, 'a> {
    c: &'c Checker<'a>,
    runs: &'c [LostRun],
    action_run: &'c IndexMap<SId, usize>,
    /// an inline action's run, by its body
    bodies: HashMap<*const Stmt, usize>,
    /// of each run, whether each of its calls starts an action that awaits
    waits: Vec<Vec<bool>>,
    pending: Vec<Pending>,
    stray: HashMap<usize, bool>,
    within: HashMap<usize, Larger>,
}
/// A run and those of the inline actions in it, which are its caller's change too.
pub(super) fn with_inline(runs: &[LostRun], bodies: &HashMap<*const Stmt, usize>, i: usize) -> Vec<usize> {
    let mut out = vec![i];
    for e in &runs[i].0.events { if let Some(&x) = e.inline_body().and_then(|b| bodies.get(&b)) { out.extend(with_inline(runs, bodies, x)); } }
    out
}
impl Reach<'_, '_> {
    fn callee(&self, i: usize, c: &RunCall) -> Option<SId> { self.c.syms.callee_action(c.f, self.runs[i].1) }
    fn is_src(&self, i: usize, w: &RunWrite) -> bool { self.c.lookup(self.runs[i].1, &w.name).is_some_and(|t| self.c.syms[t].kind == SymKind::Source) }
    fn starts(&mut self, i: usize) -> bool {
        let f = &self.runs[i].0;
        f.inline || (0..f.calls.len()).any(|k| self.waits[i][k] && !self.over(i, k))
    }
    fn strays(&mut self, i: usize) -> bool {
        if let Some(&v) = self.stray.get(&i) { return v; }
        self.stray.insert(i, true); // one that calls itself
        let v = self.pending[i].is_some() || self.starts(i);
        self.stray.insert(i, v);
        v
    }
    /// The run waits for this call, and nothing it started goes on after.
    fn over(&mut self, i: usize, k: usize) -> bool {
        let c = &self.runs[i].0.calls[k];
        let Some(b) = self.callee(i, c).filter(|_| c.awaited) else { return false };
        match self.action_run.get(&b) { Some(&r) => !self.strays(r), None => !self.c.syms[b].strays }
    }
    /// What a call of `a` writes or guesses, ever: what two overlapping callers share. A write of an `onFlush` is none (it
    /// lands at once), nor is `affects`.
    fn touches(&self, a: SId, seen: &mut HashSet<SId>, out: &mut BTreeSet<String>) {
        if !seen.insert(a) { return; }
        let Some(&i) = self.action_run.get(&a) else { out.extend(self.c.syms[a].joins.iter().cloned()); return };
        for i in with_inline(self.runs, &self.bodies, i) {
            let f = &self.runs[i].0;
            out.extend(f.guessed.iter().chain(f.writes.iter().filter(|w| self.is_src(i, w))).map(|w| w.name.clone()));
            for c in &f.calls { if let Some(b) = self.callee(i, c) { self.touches(b, seen, out); } }
        }
    }
    fn shares(&self, i: usize, out: &mut BTreeSet<String>) {
        let f = &self.runs[i].0;
        out.extend(f.held.iter().chain(f.guessed.iter().filter(|w| w.epoch < f.epochs)).map(|w| w.name.clone()));
        for e in &f.events {
            let Some(c) = e.c.map(|c| &f.calls[c]) else { continue };
            let Some(b) = self.callee(i, c) else { continue };
            // what an awaited one writes last too: where one answer resumes two runs, the first has not ended yet
            if if self.c.syms[b].awaits { c.awaited } else { c.epoch < f.epochs } { self.touches(b, &mut HashSet::new(), out); }
        }
    }
    fn larger(&mut self, i: usize, x: usize) -> Option<Larger> {
        let runs = self.runs;
        let (f, _, _, me, _) = &runs[i];
        let ev = &f.events[x];
        let call = ev.c.map(|c| &f.calls[c]);
        let (epoch, up) = (ev.epoch, self.within.get(&i).map(|u| u.firm));
        let by = me.map_or("a handler".to_string(), |s| format!("{}(…)", self.c.syms[s].name));
        let so = |firm| Some(Larger { firm, by: by.clone(), line: call.map_or(ev.line, |c| c.line) });
        let beside = |j: usize| f.together.iter().any(|&(a, b)| (a, b) == (x, j) || (b, a) == (x, j));
        let before = |e: u32, j: usize| e < epoch || e == epoch && beside(j);
        if up == Some(true) || ev.later || self.pending[i].is_some() || !call.is_some_and(|c| c.awaited) && f.repeated.contains(&x) { return so(true); }
        for (j, y) in f.events.iter().enumerate() {
            if j == x { continue; }
            if if y.inline { y.epoch > epoch || before(y.epoch, j) } else { y.c.is_some_and(|k| self.waits[i][k] && (beside(j) || f.calls[k].epoch > epoch || f.calls[k].epoch < epoch && !self.over(i, k))) } { return so(true); }
        }
        // a run that waits for the call ends after it, if only by a moment
        if call.is_some_and(|c| c.awaited) || up.is_some() || f.guessed.iter().any(|w| w.epoch <= epoch) { return so(false); }
        let shared = f.events.iter().enumerate().any(|(j, y)| {
            if j == x { return false; }
            if let Some(w) = &y.w { return self.is_src(i, w) && before(w.epoch, j); }
            let Some(c) = y.c.map(|c| &f.calls[c]) else { return false };
            let Some(b) = self.callee(i, c) else { return false };
            if !(if self.c.syms[b].awaits { c.epoch < epoch } else { before(c.epoch, j) }) { return false; }
            let mut all = BTreeSet::new();
            self.touches(b, &mut HashSet::new(), &mut all);
            !all.is_empty()
        });
        if shared { so(false) } else { None }
    }
}
impl Checker<'_> {
    pub(super) fn run_changes(&self, runs: &[LostRun], action_run: &IndexMap<SId, usize>, pending: Vec<Pending>) -> Changes {
        let waits = runs.iter().map(|(f, env, ..)| f.calls.iter().map(|c| self.awaits_at(c.f, *env) || self.invoked_awaits(c, *env)).collect()).collect();
        let mut r = Reach { c: self, runs, action_run, bodies: self.runs.by_body(), waits, pending, stray: HashMap::new(), within: HashMap::new() };
        let (mut joins, mut strays) = (vec![], vec![]);
        for (&a, &i) in action_run {
            let mut all = BTreeSet::new();
            r.touches(a, &mut HashSet::new(), &mut all);
            if !all.is_empty() { joins.push((a, all.into_iter().collect())); }
            if self.syms[a].awaits && r.strays(i) { strays.push(a); }
        }
        let mut more = true;
        while more {
            more = false;
            for i in 0..runs.len() {
                for (x, e) in runs[i].0.events.iter().enumerate() {
                    let of = match e.c {
                        Some(c) => r.callee(i, &runs[i].0.calls[c]).filter(|b| self.syms[*b].awaits).and_then(|b| action_run.get(&b)),
                        None => e.inline_body().and_then(|b| r.bodies.get(&b)),
                    };
                    let Some(&of) = of else { continue };
                    let had = r.within.get(&of).map(|h| h.firm);
                    if had == Some(true) { continue; }
                    if let Some(now) = r.larger(i, x).filter(|n| had.is_none() || n.firm) { r.within.insert(of, now); more = true; }
                }
            }
        }
        let mut counted = vec![];
        for i in 0..runs.len() {
            let mut out = vec![];
            for (x, e) in runs[i].0.events.iter().enumerate() {
                let Some(c) = e.c.map(|c| &runs[i].0.calls[c]) else { continue };
                let Some(b) = r.callee(i, c).filter(|b| self.syms[*b].awaits && !action_run.contains_key(b)) else { continue };
                let Some(n) = self.syms[b].counts.first() else { continue };
                if r.larger(i, x).is_some() { out.push((c.line as i64, c.span, b, n.clone())); }
            }
            counted.push(out);
        }
        let starts = (0..runs.len()).map(|i| r.starts(i)).collect();
        let shares = (0..runs.len()).map(|i| { let mut all = BTreeSet::new(); r.shares(i, &mut all); all.into_iter().collect() }).collect();
        Changes { pending: r.pending, starts, shares, within: r.within, joins, strays, counted }
    }
}
