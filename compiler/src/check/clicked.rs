//! R-f-6 (2026-12-22): which elements' handlers start an action, where nothing else can. An element's click runs the action
//! up to its first `await`, and what a reader around the element shows cannot have failed there, or the element is gone.

use super::failures::When;
use super::*;

/// The events of what a person does to an element that is there. Not those a browser fires as it takes a focused field away
/// (`leaves`), when the value has already failed, nor any other: it may come at any time.
const CLICKS: [&str; 21] = ["click", "dblclick", "auxclick", "contextmenu", "submit", "reset", "input", "beforeinput", "keydown", "keyup", "keypress", "pointerdown", "pointerup", "mousedown", "mouseup", "touchstart", "touchend", "paste", "copy", "cut", "drop"];
pub(super) fn event_of(what: &str) -> String {
    let event = what.rsplit(' ').next().and_then(|n| n.strip_prefix("on")).unwrap_or("");
    event.strip_prefix(':').unwrap_or(event).to_lowercase()
}
/// R-8 (2026-12-22): a browser fires these as it takes a focused field away: `blur` and `focusout`, and `change` of a text
/// field, whose typing is not over. A select, a checkbox and a radio change when a person picks. The bubbling ones reach an
/// element around the field.
pub(super) fn leaves(what: &str, attrs: &[Attr]) -> bool {
    let event = event_of(what);
    if event != "change" { return event == "blur" || event == "focusout"; }
    let picked = attrs.iter().find(|a| a.name == "type").is_some_and(|a| matches!(&a.e.k, ExprKind::Lit(Lit::Str(t)) if t == "checkbox" || t == "radio"));
    !what.starts_with("<select>") && !(what.starts_with("<input>") && picked && !attrs.iter().any(|a| a.name == "..."))
}
fn clicks(what: &str, attrs: &[Attr]) -> bool {
    let event = event_of(what);
    CLICKS.contains(&event.as_str()) || event == "change" && !leaves(what, attrs)
}

/// The regions of the elements that start the action being read (`When::Clicked`).
#[derive(Default)]
pub(super) struct Clicked {
    at: Vec<RId>,
    /// what a `refresh` anywhere in the module asks for again
    asked: IndexMap<SId, Vec<i64>>,
    /// AC-4 (2026-12-23): `refresh f`, a function that asks: each one so named, where and in what scope
    loaders: Vec<(SId, i64, EId)>,
}
impl Clicked {
    pub(super) fn refresh_loader(&mut self, f: SId, line: i64, env: EId) { self.loaders.push((f, line, env)); }
    pub(super) fn loaders(&self) -> &[(SId, i64, EId)] { &self.loaders }
    pub(super) fn refresh(&mut self, s: SId, line: i64) { self.asked.entry(s).or_default().push(line); }
    pub(super) fn refreshed(&self, s: SId) -> bool { self.asked.contains_key(&s) }
    pub(super) fn asked_at(&self) -> Vec<(SId, i64)> { self.asked.iter().flat_map(|(&s, at)| at.iter().map(move |&l| (s, l))).collect() }
    /// Reads the next action as started from these; how it is read.
    pub(super) fn from(&mut self, at: Vec<RId>) -> When {
        self.at = at;
        if self.at.is_empty() { When::Acting } else { When::Clicked }
    }
    pub(super) fn all(&self, hit: impl Fn(RId) -> bool) -> bool { self.at.iter().all(|&r| hit(r)) }
}

/// Where the module's actions are named, and what its element handlers start.
#[derive(Default)]
pub(super) struct Starts {
    named: HashMap<SId, Vec<*const Expr>>,
    /// a name a handler starts: the handler itself (`onClick={save}`), or what it calls before it waits
    starts: HashMap<*const Expr, Vec<RId>>,
    /// AC-1b: a handler's own statements
    bodies: HashMap<*const Stmt, Vec<RId>>,
}
impl Starts {
    fn calls(&mut self, e: &Expr, r: RId) {
        if matches!(e.k, ExprKind::Fn { .. } | ExprKind::ServerFn { .. }) { return; }
        if let ExprKind::Call { f, .. } = &e.k {
            if matches!(f.k, ExprKind::Id(_)) { self.starts.entry(&**f as *const Expr).or_default().push(r); }
        }
        e.exprs(&mut |x| self.calls(x, r));
    }
    /// The calls a block makes before it waits.
    fn run(&mut self, ss: &[Stmt], r: RId) {
        for s in ss {
            let waits = first_await(std::slice::from_ref(s)).is_some();
            if waits && !gives_first(s) { return; }
            match &s.k {
                StmtKind::Let { e, .. } => self.calls(crate::locals::first(e), r),
                StmtKind::Expr(e) | StmtKind::Write { e, .. } | StmtKind::Return(Some(e)) => self.calls(e, r),
                StmtKind::Sif { c, t, f } => { self.calls(c, r); self.run(t, r); self.run(f, r); }
                StmtKind::For { e, body, .. } => { self.calls(e, r); self.run(body, r); }
                StmtKind::Try { body, handler, fin, .. } => {
                    self.run(body, r);
                    self.run(handler.as_deref().unwrap_or(&[]), r);
                    self.run(fin.as_deref().unwrap_or(&[]), r);
                }
                _ => {}
            }
            if waits { return; }
        }
    }
}
/// `await f(x)` as a statement: `x` is read, and `f` called, before it waits. A `catch` on it runs later.
pub(super) fn gives_first(s: &Stmt) -> bool {
    matches!(&s.k, StmtKind::Let { e, .. } | StmtKind::Expr(e) if matches!(e.k, ExprKind::Await { .. }))
}

impl<'a> Checker<'a> {
    pub(super) fn starts(&self) -> Starts {
        let mut out = Starts::default();
        for &(e, env, _) in self.walk.nodes() {
            let ExprKind::Id(n) = &e.k else { continue };
            if let Some(s) = self.lookup(env, n).filter(|&s| self.syms[s].kind == SymKind::Action) { out.named.entry(s).or_default().push(e as *const Expr); }
        }
        for h in self.walk.handlers().iter().filter(|h| clicks(&h.what, h.attrs)) {
            match &h.h.k {
                ExprKind::Id(_) => out.starts.entry(h.h as *const Expr).or_default().push(h.region),
                ExprKind::Fn { stmts: Some(ss), .. } => {
                    out.bodies.entry(ss.as_ptr()).or_default().push(h.region);
                    out.run(ss, h.region);
                }
                ExprKind::Fn { body, .. } => out.calls(body, h.region),
                _ => {}
            }
        }
        out
    }
    /// The regions of the elements that start it. None where the action is exported, or named anywhere but as a handler
    /// (`onClick={save}`) or as what one calls before it waits: a timer, an effect, a prop, another action or a
    /// `blur` may start it at any time.
    pub(super) fn click_regions(&self, all: &Starts, name: &str, body: &[Stmt], env: EId, line: i64) -> Vec<RId> {
        if let Some(own) = all.bodies.get(&body.as_ptr()) { return own.clone(); }
        let Some(s) = self.lookup(env, name).filter(|&s| self.syms[s].kind == SymKind::Action && self.syms[s].line == line) else { return vec![] };
        let Some(at) = all.named.get(&s).filter(|_| !self.held.is_exported(s)) else { return vec![] };
        if !at.iter().all(|e| all.starts.contains_key(e)) { return vec![]; }
        at.iter().flat_map(|e| all.starts[e].iter().copied()).collect()
    }
}
