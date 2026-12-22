//! AC-1p (2026-12-22, upstream #128): a value an action sets while it works and puts back before it ends. An action's
//! writes show when it ends (AC-1), so nothing that reads the value plainly ever shows it. Mirrors `ref/src/transient.ts`
//! and `neverShown` in `ref/src/check.ts`.

use super::*;

/// The sources that start with a literal, and every write or guess of one.
#[derive(Default)]
pub(super) struct Transient<'a> {
    seeds: IndexMap<SId, &'a Lit>,
    /// the condition of each `{if}`'s branch, and which it is
    branches: HashMap<RId, (&'a Expr, EId, bool)>,
    writes: HashMap<SId, Vec<(*const Stmt, bool)>>,
}
impl<'a> Transient<'a> {
    pub(super) fn seed(&mut self, s: SId, e: &'a Expr) {
        if let ExprKind::Lit(v) = &e.k { self.seeds.insert(s, v); }
    }
    pub(super) fn seeds(&self) -> &IndexMap<SId, &'a Lit> { &self.seeds }
    pub(super) fn branch(&mut self, r: RId, c: &'a Expr, env: EId, then: bool) { self.branches.insert(r, (c, env, then)); }
    pub(super) fn branch_of(&self, r: RId) -> Option<(&'a Expr, EId, bool)> { self.branches.get(&r).copied() }
    /// The writes and guesses of `s` that may give it another value than it starts with.
    pub(super) fn moves(&self, s: SId) -> impl Iterator<Item = *const Stmt> + '_ {
        let seed = self.seeds.get(&s).copied();
        self.writes.get(&s).into_iter().flatten().filter(move |w| !(w.1 && matches!(&unsafe { &*w.0 }.k, StmtKind::Write { e: Expr { k: ExprKind::Lit(v), .. }, .. } if Some(v) == seed))).map(|w| w.0)
    }
    /// `s` is written by `at`, a literal in the whole of it.
    pub(super) fn write(&mut self, s: SId, at: &Stmt) {
        let plain = matches!(&at.k, StmtKind::Write { target, e } if target.path.is_empty() && matches!(e.k, ExprKind::Lit(_)));
        self.writes.entry(s).or_default().push((at, plain));
    }
}

fn any(e: &Expr, hit: fn(&Expr) -> bool) -> bool {
    children(Node::E(e), false).into_iter().any(|n| matches!(n, Node::E(x) if hit(x)))
}
fn waits(e: &Expr) -> bool {
    !matches!(e.k, ExprKind::Fn { .. } | ExprKind::ServerFn { .. }) && (matches!(e.k, ExprKind::Await { .. }) || any(e, waits))
}
/// Whether evaluating `e` may leave the body by a failure: an `await` without a `catch` of every class, a `throw`.
fn leaves(e: &Expr) -> bool {
    match &e.k {
        ExprKind::Fn { .. } | ExprKind::ServerFn { .. } => false,
        ExprKind::Catch { e: x, classes: None, alt, .. } => leaves(alt) || any(x, leaves),
        ExprKind::Await { .. } | ExprKind::Throw(_) => true,
        _ => any(e, leaves),
    }
}
/// What a path has last written: the value the source starts with (or nothing), another.
const BACK: u8 = 1;
const AWAY: u8 = 2;
#[derive(Clone, Copy, Default)]
struct Ends { on: u8, done: u8, failed: u8 }
struct Paths<'b> { name: &'b str, seed: &'b Lit, seen: HashSet<*const Stmt>, held: bool, shown: bool, plain: &'b dyn Fn(&Expr, EId) -> bool, env: EId }
/// What `e` waits for.
fn asked<'e>(e: &'e Expr, out: &mut Vec<&'e Expr>) {
    if matches!(e.k, ExprKind::Fn { .. } | ExprKind::ServerFn { .. }) { return; }
    if let ExprKind::Await { e: x, .. } = &e.k { out.push(x); }
    for c in children(Node::E(e), false) { if let Node::E(x) = c { asked(x, out); } }
}
impl Paths<'_> {
    fn look(&mut self, e: &Expr, x: &mut Ends) {
        if x.on & AWAY != 0 && waits(e) {
            self.held = true;
            let mut of = vec![];
            asked(e, &mut of);
            self.shown |= !of.into_iter().all(|x| (self.plain)(x, self.env));
        }
        if leaves(e) { x.failed |= x.on; }
    }
    fn inner(&mut self, ss: &[Stmt], on: u8, x: &mut Ends) -> u8 {
        let b = self.block(ss, on);
        x.done |= b.done;
        x.failed |= b.failed;
        b.on
    }
    fn block(&mut self, ss: &[Stmt], on: u8) -> Ends {
        let mut x = Ends { on, ..Ends::default() };
        for s in ss {
            match &s.k {
                StmtKind::Write { target, e } => if target.name == self.name && !target.is_ctx() {
                    self.seen.insert(s);
                    if x.on != 0 { x.on = if matches!(&e.k, ExprKind::Lit(v) if v == self.seed) { BACK } else { AWAY }; }
                },
                StmtKind::Let { e, .. } | StmtKind::Expr(e) => self.look(e, &mut x),
                StmtKind::Return(e) => {
                    if let Some(e) = e { self.look(e, &mut x); }
                    x.done |= x.on;
                    x.on = 0;
                }
                StmtKind::Throw(_) => { x.failed |= x.on; x.on = 0; }
                StmtKind::Sif { c, t, f } => {
                    self.look(c, &mut x);
                    let on = x.on;
                    x.on = self.inner(t, on, &mut x) | self.inner(f, on, &mut x);
                }
                StmtKind::For { e, body, .. } => {
                    self.look(e, &mut x);
                    for _ in 0..2 { x.on |= self.inner(body, x.on, &mut x); }
                }
                StmtKind::Try { body, catch_classes, handler, fin, .. } => {
                    let b = self.block(body, x.on);
                    let h = match handler { Some(h) => self.block(h, b.failed), None => Ends { failed: b.failed, ..Ends::default() } };
                    let ends = Ends { on: b.on | h.on, done: b.done | h.done, failed: h.failed | if catch_classes.is_some() { b.failed } else { 0 } };
                    match fin {
                        None => { x.done |= ends.done; x.failed |= ends.failed; x.on = ends.on; }
                        Some(fin) => {
                            x.on = self.inner(fin, ends.on, &mut x);
                            let (d, f) = (self.block(fin, ends.done), self.block(fin, ends.failed));
                            x.done |= d.on | d.done | f.done;
                            x.failed |= f.on | f.failed | d.failed;
                        }
                    }
                }
                _ => {}
            }
        }
        x
    }
}

/// How a view reads a source: as its last committed value (through which name, if not its own), or as it is now.
#[derive(Default)]
struct Shown { plain: Option<String>, live: bool }

impl<'a> Checker<'a> {
    fn viewed(&self, e: &Expr, env: EId, t: SId, live: bool, busy: &mut HashSet<SId>, out: &mut Shown) {
        match &e.k {
            ExprKind::Fn { .. } | ExprKind::ServerFn { .. } | ExprKind::Peek(_) => {}
            ExprKind::Latest(x) | ExprKind::Pending(x) => self.viewed(x, env, t, true, busy, out),
            ExprKind::Id(n) => {
                let Some(u) = self.lookup(env, n) else { return };
                if u == t {
                    if live { out.live = true; } else if out.plain.is_none() { out.plain = Some(n.clone()); }
                } else if self.syms[u].kind == SymKind::Eq {
                    if let Some((x, at)) = self.syms[u].expr {
                        if waits(x) || !busy.insert(u) { return; }
                        let mut of = Shown::default();
                        self.viewed(x, at, t, live, busy, &mut of);
                        busy.remove(&u);
                        out.live |= of.live;
                        if of.plain.is_some() && out.plain.is_none() { out.plain = Some(n.clone()); }
                    }
                }
            }
            _ => for c in children(Node::E(e), false) { if let Node::E(x) = c { self.viewed(x, env, t, live, busy, out); } },
        }
    }
    /// The sources each view reads only as they are now (`latest x`, `pending? x`).
    pub(super) fn shown_live(&self, t: SId) -> bool {
        let mut out = Shown::default();
        for r in self.walk.readers() { self.viewed(r.e, r.env, t, false, &mut HashSet::new(), &mut out); }
        for a in self.walk.apps() { for (_, e, env) in &a.args { self.viewed(e, *env, t, false, &mut HashSet::new(), &mut out); } }
        out.live && out.plain.is_none()
    }
    /// AC-1p: every write of the source is in an action that puts it back on every path, with an `await` between: a plain
    /// read in a view never shows another value. Answers the sources it is said of.
    pub(super) fn never_shown(&mut self) -> HashSet<SId> {
        let mut said = HashSet::new();
        // a source handed on whole (a `ref` argument, a provision) may be written there
        let mut handed: HashSet<SId> = HashSet::new();
        let id = |c: &Self, e: &Expr, env: EId| if let ExprKind::Id(n) = &e.k { c.lookup(env, n) } else { None };
        for (e, env, _) in self.walk.nodes() { if let ExprKind::Call { args, .. } = &e.k { handed.extend(args.iter().filter_map(|a| id(self, a, *env))); } }
        for p in self.walk.provisions() { handed.extend(id(self, p.e, p.env)); }
        // an answer of a declared function is only an answer; another promise (a router's `navigate`) may commit what is
        // held (AC-1m)
        let plain = |e: &Expr, env: EId| match &e.k {
            ExprKind::Call { f, .. } => matches!(&f.k, ExprKind::Id(n) if self.lookup(env, n).is_none_or(|s| matches!(self.syms[s].kind, SymKind::Import | SymKind::Server))),
            _ => false,
        };
        let mut errs = vec![];
        for (&t, &seed) in &self.transient.seeds {
            let s = &self.syms[t];
            let Some(writes) = self.transient.writes.get(&t).filter(|w| w.iter().all(|w| w.1)) else { continue };
            if handed.contains(&t) || !self.regions[s.region].is_component_root { continue; }
            let mut paths = Paths { name: &s.name, seed, seen: HashSet::new(), held: false, shown: false, plain: &plain, env: 0 };
            let mut by: Option<&str> = None;
            let mut back = true;
            for a in self.walk.actions() {
                if a.name.starts_with("inferred here") || self.lookup(a.env, &s.name) != Some(t) { continue; }
                paths.held = false;
                paths.env = a.env;
                let x = paths.block(a.body, BACK);
                back &= (x.on | x.done | x.failed) & AWAY == 0;
                if paths.held && by.is_none() { by = Some(&a.name); }
            }
            let Some(by) = by.filter(|_| back && !paths.shown && writes.iter().all(|w| paths.seen.contains(&w.0))) else { continue };
            for r in self.walk.readers() {
                let mut out = Shown::default();
                self.viewed(r.e, r.env, t, false, &mut HashSet::new(), &mut out);
                let Some(read) = out.plain else { continue };
                let n = &s.name;
                let away = writes.iter().find_map(|w| match &unsafe { &*w.0 }.k { StmtKind::Write { e, .. } if !matches!(&e.k, ExprKind::Lit(v) if v == seed) => Some(show(e)), _ => None }).unwrap_or_default();
                let through = if &read == n { String::new() } else { format!(", which reads {n}") };
                let act = if by == "(inline)" { "an inline `action`".to_string() } else { format!("action {by}") };
                errs.push((r.line, format!("this shows {read}{through}, and it never changes here: {act} sets {n}, waits, and puts it back before it ends, and what an action writes shows only when it ends (AC-1). Write `guess {n} := {away}` in the action, which shows at once and leaves by itself (AC-3), or read `latest {read}` here (R-12)")));
                said.insert(t);
            }
        }
        for (line, msg) in errs {
            self.line = line;
            self.err("HELD_TRANSIENT_READ", "AC-1p", msg);
        }
        said
    }

    /// AC-4: `refresh x` of an equation that asks nothing itself: running it again answers the same.
    pub(super) fn idle_refreshes(&mut self) {
        for (s, line) in self.clicked.asked_at() {
            if self.syms[s].kind != SymKind::Eq || self.syms[s].eq_decl.is_none() || self.syms[s].reader { continue; }
            let Some((e, env)) = self.syms[s].expr else { continue };
            if self.asks(e, env) { continue; }
            let n = self.syms[s].name.clone();
            self.line = line;
            self.err("INVALID_REFRESH_TARGET", "AC-4", format!("{n} has no question to re-ask: it awaits nothing itself, so running it again gives the same value. Refresh what it reads: the source or the equation whose own expression awaits"));
        }
    }
    /// Why no question waits for what `f` answers (AC-4, 2026-12-23: `refresh f`). A JavaScript function with no declaration
    /// may answer later.
    fn asks_nothing(&self, f: SId, env: EId, seen: &mut HashSet<SId>) -> Option<&'static str> {
        const NOW: Option<&str> = Some("answers at once, so no question waits for it");
        let s = &self.syms[f];
        if s.kind == SymKind::Server || !seen.insert(f) { return None; }
        if s.kind == SymKind::Import {
            if s.io { return Some("is a command: call it. `refresh` asks a question again"); }
            return if s.declared_fn { if s.returns_promise { None } else { NOW } } else if s.answer_ty.is_some() || s.value.is_some() { Some("is not a function that answers later") } else { None };
        }
        if s.instantiating { return Some("makes an instance, and is no question"); }
        let v = self.value_of(&Expr::new(ExprKind::Id(s.name.clone()), Span::NONE), env);
        let got = v.as_ref().clone().invoke(vec![], Mode::Return);
        if got.1.pending || !got.0.promise.is_empty() || !v.rejects.is_empty() || s.rejects.as_ref().is_some_and(|r| !r.is_empty()) || s.fn_tail.is_none() && v.any { return None; }
        let Some((tail, at)) = s.fn_tail else { return NOW };
        if self.waits_in(tail, at, seen) { None } else { NOW }
    }
    fn waits_in(&self, e: &Expr, at: EId, seen: &mut HashSet<SId>) -> bool {
        match &e.k {
            ExprKind::If { t, f, .. } => self.waits_in(t, at, seen) || self.waits_in(f, at, seen),
            ExprKind::Bin { op, l, r } => matches!(op.as_str(), "??" | "||" | "&&") && (self.waits_in(l, at, seen) || self.waits_in(r, at, seen)),
            ExprKind::Call { f, .. } => {
                let ExprKind::Id(g) = &f.k else { return false };
                let Some(g) = self.lookup(at, g) else { return g == "fetch" };
                matches!(self.syms[g].kind, SymKind::Import | SymKind::Server | SymKind::Fn) && self.asks_nothing(g, at, seen).is_none()
            }
            _ => false,
        }
    }
    fn asks_of(&self, e: &Expr, env: EId, f: SId, seen: &mut HashSet<SId>) -> bool {
        if let ExprKind::Call { f: g, .. } = &e.k {
            if let Some(g) = if let ExprKind::Id(n) = &g.k { self.lookup(env, n) } else { None } {
                if g == f { return true; }
                if let Some((tail, at)) = self.syms[g].fn_tail.filter(|_| self.syms[g].kind == SymKind::Fn) {
                    if seen.insert(g) && self.asks_of(tail, at, f, seen) { return true; }
                }
            }
        }
        !matches!(e.k, ExprKind::Fn { .. } | ExprKind::ServerFn { .. }) && children(Node::E(e), false).into_iter().any(|n| matches!(n, Node::E(x) if self.asks_of(x, env, f, seen)))
    }
    pub(super) fn refreshed_loaders(&mut self) {
        for (f, line, env) in self.clicked.loaders().to_vec() {
            if let Some(why) = self.asks_nothing(f, env, &mut HashSet::new()) {
                self.line = line;
                self.err("INVALID_REFRESH_TARGET", "AC-4", format!("{} {why}", self.syms[f].name));
                continue;
            }
            // E-5a: the answers that ask it change
            let asked: Vec<SId> = self.syms.all().enumerate().filter(|(_, s)| (s.kind == SymKind::Eq && s.eq_decl.is_some() || s.kind == SymKind::Source && s.question) && s.expr.is_some_and(|(e, at)| self.asks_of(e, at, f, &mut HashSet::new()))).map(|(i, _)| i).collect();
            for s in asked { self.peeks.changes(s); }
        }
    }
    fn asks(&self, e: &Expr, env: EId) -> bool {
        match &e.k {
            ExprKind::Fn { .. } | ExprKind::ServerFn { .. } | ExprKind::Peek(_) => false,
            ExprKind::Await { .. } => true,
            ExprKind::Call { .. } if self.call_rows(e, env).pending => true,
            _ => children(Node::E(e), false).into_iter().any(|n| matches!(n, Node::E(x) if self.asks(x, env))),
        }
    }
}
