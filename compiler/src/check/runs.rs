//! A run of statements over its `await`s and held writes (SC-2, AC-1).

use super::*;

/// SC-2e: a run's statements and the names it binds first, its scope, and the action it is the body of.
pub(super) struct RunBody<'a> {
    pub(super) stmts: &'a [Stmt],
    pub(super) bound: &'a [String],
    pub(super) env: EId,
    pub(super) me: Option<SId>,
    /// A closure that is one expression: that one.
    pub(super) expression: Option<&'a Expr>,
    /// The closure it is the body of.
    pub(super) arrow: Option<*const Expr>,
    pub(super) line: i64,
}
/// RG-2e: an unkeyed application of a component of rx.
pub(super) struct Editor<'a> {
    pub(super) comp: SId,
    pub(super) attrs: &'a [Attr],
    pub(super) env: EId,
    pub(super) span: Span,
    pub(super) line: i64,
}
impl<'a> Runs<'a> {
    pub(super) fn mention(&mut self, used: (HashSet<String>, HashSet<String>)) { self.used = used; }
    pub(super) fn keep_drafts(&mut self, drafts: HashMap<RId, Vec<crate::signature::Draft>>) { self.drafts = drafts; }
    pub(super) fn drafts_of(&self, comp: RId) -> &[crate::signature::Draft] { self.drafts.get(&comp).map_or(&[], Vec::as_slice) }
    /// SC-2e: the runs' bodies, for a check that reports as it reads them, and gives them back.
    pub(super) fn give_bodies(&mut self, bodies: Vec<RunBody<'a>>) { self.bodies = bodies; }
    pub(super) fn take_bodies(&mut self) -> Vec<RunBody<'a>> { std::mem::take(&mut self.bodies) }
    pub(super) fn bodies(&self) -> &[RunBody<'a>] { &self.bodies }
    pub(super) fn narrows(&mut self, env: EId, name: &str, s: SId) { self.narrowed.push((env, name.to_string(), s)); }
    pub(super) fn narrowed(&self) -> &[(EId, String, SId)] { &self.narrowed }
    pub(super) fn editor(&mut self, e: Editor<'a>) { self.editors.push(e); }
    pub(super) fn take_editors(&mut self) -> Vec<Editor<'a>> { std::mem::take(&mut self.editors) }
}
/// An effect's apply block: its run, the sources its compute half reads, its inputs and where it is written.
pub(super) struct Apply<'a> {
    pub(super) run: usize,
    read: HashSet<SId>,
    inputs: &'a [Expr],
    env: EId,
    line: i64,
}
/// What a module does with its names (`Runs::used`). owners: the names a field of which is taken, met before they are.
pub(super) fn mentions(n: Node, (whole, fields): &mut (HashSet<String>, HashSet<String>), owners: &mut HashSet<*const Expr>) {
    match n {
        Node::D(d) => if let Some(n) = d.name().filter(|_| d.exported()) { whole.insert(n.to_string()); },
        Node::E(e) => match &e.k {
            ExprKind::Id(n) => if !owners.contains(&std::ptr::from_ref(e)) { whole.insert(n.clone()); },
            ExprKind::Member { o, p, .. } => { fields.insert(p.clone()); owners.insert(&**o); }
            ExprKind::Index { o, i, .. } => {
                fields.insert(match &i.k { ExprKind::Lit(Lit::Str(s)) => s.clone(), ExprKind::Lit(Lit::Num(n)) => n.to_string(), _ => return });
                owners.insert(&**o);
            }
            _ => {}
        },
        _ => {}
    }
}
enum RowOwner { View(RId), Factory(SId) }
/// AC-1: each imperative run (an action's, a handler's, a closure's), what is kept, written and awaited in it, and what a
/// component hands on that nobody awaits.
#[derive(Default)]
pub(super) struct Runs<'a> {
    applies: Vec<Apply<'a>>,
    // ST-4b is checked after binding, so a later handler or component
    // definition counts exactly like an earlier one.
    stateful: HashSet<RId>,
    lists: Vec<(&'a Expr, EId, i64, RowOwner)>,
    /// AC-1h: every imperative run's writes, reads and calls, with its scope and (for a declared action) its symbol
    all: Vec<(RunFacts, EId, bool, Option<SId>, Option<*const Expr>)>,
    bodies: Vec<RunBody<'a>>,
    /// AC-1d: the same runs once `lost_updates` has read them, for what the module's exports say of its state
    known: super::crossing::Known,
    /// the names this module uses whole (`c`, `save("a")`, an export), and the fields it takes of any
    used: (HashSet<String>, HashSet<String>),
    /// RG-1c, SC-2e: each `{if x { … }}` that narrows a name: the branch's scope, the name and what it names outside
    narrowed: Vec<(EId, String, SId)>,
    editors: Vec<Editor<'a>>,
    /// RG-2e: the drafts each component of this module keeps, or has in one it gives a prop of its own to
    drafts: HashMap<RId, Vec<crate::signature::Draft>>,
    /// RG-2e: each component's `key`, its component, scope and line
    keys: Vec<(&'a Expr, &'a str, EId, i64)>,
    /// SC-2d: the values the runs keep: what each kept `let` is bound to and each kept loop goes through, and the kept
    /// parameters of each action and closure
    kept_sites: HashSet<*const Expr>,
    kept_params: HashMap<Keeper, HashSet<String>>,
    /// SC-2d: the type a source or an action's parameter is declared with
    declared: HashMap<SId, String>,
    /// W-6: a function written to a whole source, and that source
    updated: HashMap<*const Expr, SId>,
    /// SC-2d: each write of a whole source
    written_at: Vec<(SId, &'a Expr, EId)>,
    /// AC-1h: the input paths called where nothing awaits them: the component, the path, the line
    nowait_needed: Vec<(RId, Vec<String>, i64)>,
    /// AC-1h: a component's provided members that are actions that await, and those that are what it was given
    prov_awaits: HashMap<RId, Vec<Vec<String>>>,
    prov_forwards: HashMap<RId, Vec<(Vec<String>, Vec<String>)>>,
    /// AC-1h: a component's input paths it calls where its writes may be held
    nowaits: HashMap<RId, Vec<Vec<String>>>,
    /// G6: a component's props a pending equation reads (through its own applications too), each with that equation
    pends: HashMap<RId, Vec<Vec<String>>>,
    /// 07 §3: the calls that answer later (`pending_sources`); the lowerings lift each as an `await` of it
    later_calls: HashSet<*const Expr>,
    /// AC-1h: statement-bodied arrows whose call holds the caller's writes
    awaiting_arrows: HashSet<*const Expr>,
    /// C-3 (2026-12-17): a statement-bodied arrow's parameter positions it calls before its call ends; 2026-12-18: an
    /// expression closure's too (it was read where called, 8 levels deep, and its value carried nothing)
    arrow_invokes: HashMap<usize, Vec<At>>,
    /// C-3: the module sources a closure writes, through the functions it calls (an action's are its symbol's)
    arrow_writes: HashMap<usize, Vec<String>>,
    /// C-3: the declaration each source belongs to, including private state
    /// read and written through the module's public interface.
    sources: HashMap<SId, String>,
    /// A factory's declaration and the name bound to this call, as key prefixes.
    bindings: HashMap<*const Expr, (String, String)>,
    tracks_reads: bool,
    /// the props whose answer a component shows at once, by component
    sync_results: HashSet<(RId, String)>,
    /// D-7: the callbacks one JS host is given together (one JS component's handlers, one JS call's callbacks)
    host_groups: Vec<Vec<(*const Expr, EId)>>,
}
impl<'a> Runs<'a> {
    pub(super) fn known(&self) -> &super::crossing::Known { &self.known }
    pub(super) fn stmts(&self, run: usize) -> &'a [Stmt] { self.bodies[run].stmts }
    /// Each run by where its statements are.
    pub(super) fn by_body(&self) -> HashMap<*const Stmt, usize> { self.bodies.iter().enumerate().map(|(i, b)| (b.stmts.as_ptr(), i)).collect() }
    /// Whether a run is an effect's apply block.
    pub(super) fn applies_empty(&self) -> bool { self.applies.is_empty() }
    pub(super) fn applied(&self, run: usize) -> bool { self.applies.iter().any(|a| a.run == run) }
    pub(super) fn source_key(&self, s: SId) -> Option<&String> { self.sources.get(&s) }
    pub(super) fn binding(&self, call: &Expr) -> Option<&(String, String)> { self.bindings.get(&(call as *const Expr)) }
    pub(super) fn tracks_reads(&self) -> bool { self.tracks_reads }
    /// What the closure `f` calls of its parameters.
    pub(super) fn set_calls(&mut self, f: usize, ats: Vec<At>, writes: Vec<String>) {
        self.arrow_invokes.insert(f, ats);
        self.arrow_writes.insert(f, writes);
    }
    pub(super) fn owns_state(&mut self, region: RId) { self.stateful.insert(region); }
    pub(super) fn row_view(&mut self, xs: &'a Expr, env: EId, line: i64, row: RId) {
        self.lists.push((xs, env, line, RowOwner::View(row)));
    }
    pub(super) fn row_factory(&mut self, xs: &'a Expr, env: EId, line: i64, factory: SId) {
        self.lists.push((xs, env, line, RowOwner::Factory(factory)));
    }
    pub(super) fn key(&mut self, e: &'a Expr, tag: &'a str, env: EId, line: i64) {
        self.keys.push((e, tag, env, line));
    }
    pub(super) fn declared_as(&self, s: SId) -> Option<&str> { self.declared.get(&s).map(String::as_str) }
    /// The source the closure `f` gives a new value.
    pub(super) fn updates(&self, f: *const Expr) -> Option<SId> { self.updated.get(&f).copied() }
    /// The type `s` is declared with.
    pub(super) fn declare(&mut self, s: SId, ty: String) {
        self.declared.insert(s, ty);
    }
    /// The whole source `s` is written with `e`.
    pub(super) fn writes(&mut self, s: SId, e: &'a Expr, env: EId) {
        self.written_at.push((s, e, env));
        if matches!(e.k, ExprKind::Fn { .. }) { self.updated.insert(e, s); }
    }
    /// Whether the source `s` is written whole.
    pub(super) fn replaced(&self, s: SId) -> bool {
        self.written_at.iter().any(|(t, ..)| *t == s)
    }
    /// The input at `path` of component `comp` is called where nothing awaits it.
    pub(super) fn unawaited(&mut self, comp: RId, path: Vec<String>, line: i64) {
        self.nowait_needed.push((comp, path, line));
    }
    /// What one JS host is given together, and may call in one change (D-7).
    pub(super) fn one_host(&mut self, given: Vec<(*const Expr, EId)>) {
        if !given.is_empty() { self.host_groups.push(given); }
    }
    /// C-3 (2026-12-17): a statement-bodied arrow's (2026-12-18: or an expression closure's) parameters it calls before its
    /// call ends.
    pub(super) fn invoked_by(&self, arrow: &Expr) -> &[At] { self.invoked_at(arrow) }
    pub(super) fn invoked_at(&self, arrow: *const Expr) -> &[At] { self.arrow_invokes.get(&(arrow as usize)).map_or(&[], Vec::as_slice) }
    /// C-3: the module sources a closure writes, through the functions it calls: what an importer is told.
    pub(super) fn written_by(&self, arrow: &Expr) -> &[String] {
        self.arrow_writes.get(&(arrow as *const Expr as usize)).map_or(&[], Vec::as_slice)
    }
    pub(super) fn holds_caller(&self, arrow: &Expr) -> bool {
        self.awaiting_arrows.contains(&(arrow as *const Expr))
    }
    /// 07 §3: the calls that answer later; the lowerings lift each.
    pub(super) fn is_later(&self, e: &Expr) -> bool { self.later_calls.contains(&(e as *const Expr)) }
    pub(super) fn into_later(self) -> HashSet<*const Expr> {
        self.later_calls
    }
    /// Whether the component shows what the prop answers at once.
    pub(super) fn shows_result(&self, comp: RId, prop: &str) -> bool {
        self.sync_results.contains(&(comp, prop.to_string()))
    }
    /// A component's rows: what it leaves unawaited, the provisions it makes that await, the members it hands on, and the
    /// props its pending equations read.
    pub(super) fn component(&self, comp: RId) -> (Vec<Vec<String>>, Vec<Vec<String>>, Vec<(Vec<String>, Vec<String>)>, Vec<Vec<String>>) {
        let of = |m: &HashMap<RId, Vec<Vec<String>>>| m.get(&comp).cloned().unwrap_or_default();
        (of(&self.nowaits), of(&self.prov_awaits), self.prov_forwards.get(&comp).cloned().unwrap_or_default(), of(&self.pends))
    }
}

/// A source's own name, from its key.
fn last_name(key: &str) -> String { key.rsplit_once(['#', '.']).map_or(key, |x| x.1).to_string() }
/// `by`: the call, and the type written that may hold a function (`unfollowed`)
fn unknown_write(n: &str, by: Option<&(String, Option<String>)>) -> String {
    if let Some((f, Some(t))) = by {
        return format!("the apply block calls {f}(…), where a value of type `{t}` may hold a function, for all the checker can read of that type, and the call may write {n} read by its compute half — {READABLE}, or call it from the event that changes {n}");
    }
    format!("the apply block calls a function the checker cannot follow (one given from elsewhere, or past an analysis bound), which may write {n} read by its compute half — call it from the event that changes {n}, or give it a function written in this module")
}
/// How a declared type is read as data (`shapes.rs`).
pub(super) const READABLE: &str = "write that type so that it is read as data (primitives, lists and records of them, a record with a required field no function has), in this module, an `.rx` module or a relative TypeScript file";
/// EF-5: what an apply block's body answers for its cleanup: each `return`, and a closure as its last statement.
fn cleanups(ss: &[Stmt]) -> Vec<&Expr> {
    fn go<'a>(ss: &'a [Stmt], out: &mut Vec<&'a Expr>) {
        for s in ss {
            if let StmtKind::Return(Some(e)) = &s.k { out.push(e); }
            if !matches!(s.k, StmtKind::Action(_)) { for b in s.blocks() { go(b, out); } }
        }
    }
    let mut out = vec![];
    go(ss, &mut out);
    if let Some(Stmt { k: StmtKind::Expr(e @ Expr { k: ExprKind::Fn { .. }, .. }), .. }) = ss.last() { out.push(e); }
    out
}

// The interpreter retains the last evaluated expression on each
// fall-through path. A subsequent expression replaces it, an empty
// branch or a loop with no turns may leave it in place. Explicit
// returns and the trailing literal closure are checked above.
fn implicit_cleanups(ss: &[Stmt]) -> Vec<&Expr> {
    fn tails<'a>(ss: &'a [Stmt], out: &mut Vec<&'a Expr>) -> bool {
        for s in ss.iter().rev() {
            match &s.k {
                StmtKind::Expr(e) => { out.push(e); return false; }
                StmtKind::Return(_) | StmtKind::Throw(_) => return false,
                StmtKind::Sif { t, f, .. } => if !(tails(t, out) | tails(f, out)) { return false; },
                StmtKind::For { body, .. } => { tails(body, out); }
                StmtKind::Try { body, handler, fin, .. } => {
                    if !tails(fin.as_deref().unwrap_or_default(), out) { return false; }
                    let pass = tails(body, out);
                    if !handler.as_ref().is_some_and(|h| tails(h, out)) && !pass { return false; }
                }
                _ => {}
            }
        }
        true
    }
    let mut out = vec![];
    if !matches!(ss.last().map(|s| &s.k), Some(StmtKind::Expr(Expr { k: ExprKind::Fn { .. }, .. }))) {
        tails(ss, &mut out);
    }
    out
}

impl<'a> Checker<'a> {
    pub(super) fn note_apply(&mut self, read: &HashSet<SId>, inputs: &'a [Expr], env: EId) {
        self.runs.applies.push(Apply { run: self.runs.all.len() - 1, read: read.clone(), inputs, env, line: self.line });
    }
    /// C-3: each declaration belongs to its module, its enclosing factory, or a
    /// local region. Only the first two travel in signatures. Binding an instance
    /// replaces its factory prefix, so `pair.left.n` and `pair.right.n` remain
    /// distinct even in another package. Captured sources keep their own keys.
    pub(super) fn declaration_key(&self, id: SId) -> String {
        let file = self.opts.file.as_deref().unwrap_or_default();
        let s = &self.syms[id];
        if let Some(k) = &s.export_key { return k.clone(); }
        if self.regions[s.region].parent.is_none() { return format!("{file}#{}", s.name); }
        if let Some(f) = self.calls.fn_of(s.region).filter(|f| self.syms[*f].instantiating) {
            return format!("{}.{}", self.declaration_key(f), s.name);
        }
        format!("{file}#@{}.{}", self.regions[s.region].id, s.name)
    }
    /// The factory prefix each binding of an instance replaces.
    pub(super) fn bind_keys(&mut self) {
        for id in 0..self.syms.len() {
            let s = &self.syms[id];
            if s.kind != SymKind::Eq { continue; }
            let Some((e @ Expr { k: ExprKind::Call { f, .. }, .. }, env)) = s.val else { continue };
            let ExprKind::Id(n) = &f.k else { continue };
            if let Some(maker) = self.lookup(env, n).filter(|f| self.syms[*f].instantiating) {
                self.runs.bindings.insert(e, (self.declaration_key(maker) + ".", self.declaration_key(id) + "."));
            }
        }
    }
    fn source_keys(&mut self) {
        for id in 0..self.syms.len() {
            if self.syms[id].kind == SymKind::Source { self.runs.sources.insert(id, self.declaration_key(id)); }
        }
        // A module with no sources can still read a field of an argument.
        self.runs.tracks_reads = true;
    }

    /// AC-1c, AC-1d, AC-1e over one imperative run (`crate::infer`).
    pub(super) fn run_checks(&mut self, stmts: &'a [Stmt], action: bool, bound: &'a [String], inferred: bool, env: EId) {
        self.run_checks_with(stmts, action, bound, inferred, vec![], None, env, None, None);
    }
    /// SC-2d: what is at `path` under `e`: a record or a list (`true`), a primitive (`false`), or `None` where nothing here
    /// says. The reference's `sortOf`.
    pub(super) fn sort_of(&self, e: &Expr, env: EId, path: &[TStep], depth: usize) -> Option<bool> {
        if depth > 16 { return None; }
        let at = |x: &Expr, n: EId, p: &[TStep]| self.sort_of(x, n, p, depth + 1);
        let on = |s: TStep| -> Vec<TStep> { std::iter::once(s).chain(path.iter().cloned()).collect() };
        let of_type = |t: Option<String>| -> Option<bool> {
            // `User | null`: a User, where there is one
            let there = |t: Option<String>| { let n = self.syms.named_ty(t)?; match ty_members(&n, true).as_slice() { [one] => self.syms.named_ty(Some(one.clone())), _ => Some(n) } };
            let mut t = there(t)?;
            for s in path { t = there(ty_step(&t, s))?; }
            if ty_scalar(&t) { Some(false) } else if ty_fields(&t).is_some() || ty_step(&t, &TStep::Elem).is_some() { Some(true) } else { None }
        };
        let of_source = |s: SId| match self.runs.declared.get(&s) {
            Some(t) => of_type(Some(t.clone())),
            None => self.syms[s].writes.iter().filter(|w| w.2.is_empty() && !matches!(w.0.k, ExprKind::Fn { .. })).find_map(|w| at(w.0, w.1, path)),
        };
        let scalar = || path.is_empty().then_some(false);
        match &e.k {
            ExprKind::Lit(Lit::Null | Lit::Undefined) => None,
            ExprKind::Lit(_) | ExprKind::Tpl(_) | ExprKind::Un { .. } | ExprKind::Pending(_) => scalar(),
            ExprKind::Bin { op, l, r } => match op.as_str() { "??" | "||" => at(l, env, path).or_else(|| at(r, env, path)), "&&" => at(r, env, path), _ => scalar() },
            ExprKind::If { t, f, .. } => at(t, env, path).or_else(|| at(f, env, path)),
            ExprKind::Peek(e) | ExprKind::Latest(e) | ExprKind::Catch { e, .. } => at(e, env, path),
            ExprKind::Await { e, .. } => {
                let ExprKind::Call { f, .. } = &e.k else { return None };
                let ExprKind::Id(n) = &f.k else { return None };
                let t = self.syms[self.lookup(env, n)?].answer_ty.as_deref()?;
                of_type(Some(promise_payload(t).unwrap_or(t).to_string()))
            }
            ExprKind::Arr(xs) => match path.first() {
                None => Some(true),
                Some(TStep::Elem) => xs.iter().find_map(|x| if let ExprKind::Spread(x) = &x.k { at(x, env, path) } else { at(x, env, &path[1..]) }),
                _ => None,
            },
            ExprKind::Rec(fields) => match path.first() {
                None => Some(true),
                Some(TStep::Field(p)) => {
                    let mut found = None;
                    for f in fields.iter().rev() { match f { Field::Kv { key, v, computed: None } => if key == p { found = Some(v); break }, _ => break } }
                    at(found?, env, &path[1..])
                }
                _ => None,
            },
            ExprKind::Member { p, .. } if p == "length" && path.is_empty() => Some(false),
            ExprKind::Member { o, p, .. } => at(o, env, &on(TStep::Field(p.clone()))),
            ExprKind::Index { o, i, .. } => at(o, env, &on(match (&i.k, lit_key(i)) { (ExprKind::Lit(Lit::Num(_)), _) | (_, None) => TStep::Elem, (_, Some(k)) => TStep::Field(k) })),
            ExprKind::Call { f, .. } => match &f.k {
                ExprKind::Member { o, p, .. } if SAME_ITEMS.contains(&p.as_str()) => at(o, env, path),
                ExprKind::Member { o, p, .. } if ONE_ITEM.contains(&p.as_str()) => at(o, env, &on(TStep::Elem)),
                ExprKind::Id(n) => of_type(self.syms[self.lookup(env, n)?].answer_ty.clone()),
                _ => None,
            },
            ExprKind::Id(n) => {
                let id = self.lookup(env, n)?;
                let s = &self.syms[id];
                if s.kind == SymKind::Source { return of_source(id); }
                if s.kind == SymKind::Props {
                    return match self.syms[self.syms.component(s.region)?].comp? { Decl::Component { props_type, .. } => of_type(props_type.clone()), _ => None };
                }
                if let Some(t) = self.runs.declared.get(&id).or(s.ret_ty.as_ref()) { return of_type(Some(t.clone())); }
                if let Some((l, lenv)) = s.row_of.or(s.iter_of) { return at(l, lenv, &on(TStep::Elem)); }
                if let Some((v, venv)) = s.val.or(if s.kind == SymKind::Eq { s.expr } else { None }) { return at(v, venv, path); }
                if let Some(f) = s.of_fn {
                    if s.param_ix != Some(0) { return None; }
                    if let Some(&w) = self.runs.updated.get(&f) { return of_source(w); }
                    let p = on(TStep::Elem);
                    return s.srcs.iter().find_map(|&(x, xenv)| at(x, xenv, &p));
                }
                self.syms[s.param_of?].call_args.iter().filter(|a| Some(a.2) == s.param_ix).find_map(|a| at(a.0, a.1, path))
            }
            _ => None,
        }
    }
    /// ST-4b. A row owns its nested regions and the local components
    /// mounted in them. A declaration alone doesn't mount a component.
    fn list_identity(&mut self) {
        if self.runs.lists.is_empty() { return; }
        let mut sites: HashMap<RId, Vec<RId>> = HashMap::new();
        for a in self.walk.apps() { sites.entry(a.comp).or_default().push(a.site); }
        let mut work: Vec<_> = self.runs.stateful.drain().collect();
        let mut owners = HashSet::new();
        while let Some(r) = work.pop() {
            if !owners.insert(r) { continue; }
            if self.regions[r].is_component_root {
                if let Some(at) = sites.get(&r) { work.extend(at); }
            } else if self.calls.fn_of(r).is_none() {
                work.extend(self.regions[r].parent);
            }
        }
        for (xs, env, line, owner) in std::mem::take(&mut self.runs.lists) {
            let region = match owner {
                RowOwner::View(r) => r,
                RowOwner::Factory(f) => {
                    let Some((_, at)) = self.syms[f].fn_tail else { continue };
                    let r = self.reg(at);
                    if self.calls.fn_of(r) != Some(f) { continue; }
                    r
                }
            };
            if !owners.contains(&region) { continue; }
            if let Some(s) = self.unkeyed_records(xs, env) {
                let name = &self.syms[s].name;
                let decl = if self.syms[s].kind == SymKind::Eq { format!("{name} key id = …") }
                    else if self.syms[s].question { format!("source {name} key id = …") }
                    else { format!("source {name} key id := …") };
                self.line = line;
                self.err("UNSTABLE_LIST_IDENTITY", "ST-4b", format!("for … in {name}: replacing records can reset this row's local state. Declare `{decl}`, using a unique, stable field of each record in place of `id`"));
            }
        }
    }

    /// Follow aliases and selections to the list whose rows they keep.
    /// Scalar items, fixed lists and updates confined to fields keep identity.
    fn unkeyed_records(&mut self, mut xs: &'a Expr, mut env: EId) -> Option<SId> {
        // Selecting or reordering existing elements cannot rebuild a kept row.
        fn selects(e: &Expr, name: &str) -> bool {
            match &e.k {
                ExprKind::Id(n) => n == name,
                ExprKind::Fn { params, body, stmts: None, .. } => params.first().is_some_and(|p| selects(body, p)),
                ExprKind::Call { f, args, .. } => match &f.k {
                    ExprKind::Member { o, p, .. } if matches!(p.as_str(), "filter" | "slice" | "toSorted" | "toReversed") => selects(o, name),
                    ExprKind::Id(n) if n == "filter" => args.first().is_some_and(|x| selects(x, name)),
                    _ => false,
                },
                _ => false,
            }
        }
        let mut seen = HashSet::new();
        let mut path = vec![TStep::Elem];
        let original = xs;
        loop {
            match &xs.k {
                ExprKind::Member { o, p, .. } => { path.insert(0, TStep::Field(p.clone())); xs = o; }
                ExprKind::Call { f, args, .. } => match &f.k {
                    ExprKind::Member { o, p, .. } if SAME_ITEMS.contains(&p.as_str()) => xs = o,
                    ExprKind::Id(n) if n == "filter" => xs = args.first()?,
                    _ => return None,
                },
                ExprKind::Id(n) => {
                    let id = self.lookup(env, n)?;
                    let s = &self.syms[id];
                    if !seen.insert(id) || s.row_key.is_some() || s.row_list { return None; }
                    if s.maps_records { return (!std::ptr::eq(original, xs)).then_some(id); } // direct use already reported
                    let records = self.sort_of(xs, env, &path, 0) == Some(true);
                    if s.kind == SymKind::Source && self.runs.written_at.iter().any(|(t, e, _)| *t == id && !selects(e, n)) {
                        let rebuilt = self.runs.written_at.iter().any(|(t, e, at)| {
                            if *t != id { return false; }
                            let body = match &e.k { ExprKind::Fn { body, .. } => body.as_ref(), _ => e };
                            maps_into_records(body) || matches!(body.k, ExprKind::Arr(_)) && self.sort_of(body, *at, &path, 0) == Some(true)
                        });
                        return (records || rebuilt).then_some(id);
                    }
                    let (value, at) = s.expr?;
                    let question = s.question;
                    if matches!(value.k, ExprKind::Arr(_) | ExprKind::Await { .. } | ExprKind::Catch { .. } | ExprKind::If { .. }) {
                        let objects = records || self.sort_of(value, at, &path, 0) == Some(true);
                        return (objects && (question || !self.constant(id))).then_some(id);
                    }
                    if maps_into_records(value) { return Some(id); }
                    xs = value;
                    env = at;
                }
                _ => return None,
            }
        }
    }
    /// RG-2e: a component's `key` is compared, so it is no record and no list. What a source holds is one object to the
    /// compiled page however often the program replaces it, so a record there says nothing about which one it is. One whose
    /// type nothing here says is refused when it is read (`componentKey`).
    fn record_keys(&mut self) {
        for (e, tag, env, line) in self.runs.keys.clone() {
            if self.sort_of(e, env, &[], 0) != Some(true) { continue; }
            self.line = line;
            let of = show(e);
            let sort = if matches!(e.k, ExprKind::Arr(_)) { "list" } else { "record" };
            let path = of.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | '[' | ']'));
            let give = if path { format!("`key={{{of}.id}}`") } else { "`key={user.id}`, or a string of several, `key={`${a}-${b}`}`".to_string() };
            self.err("KEY_NOT_SCALAR", "RG-2e", format!("<{tag} key={{{of}}}>: a component's `key` is compared, and {of} is a {sort}: one put in its place is the same object to the page, which would keep the component it had — give it what tells one from another, a string or a number: {give}"));
        }
    }
    /// SC-2d: the names a name's record comes through in its run, itself first: the local it was taken from, the list a loop
    /// or a callback goes through.
    fn record_via(&self, s: Option<SId>, out: &mut HashSet<SId>) {
        let Some(id) = s else { return };
        if !out.insert(id) { return; }
        let s = &self.syms[id];
        if matches!(s.kind, SymKind::Source | SymKind::Eq) { return; }
        self.record_via(s.of_fn.and_then(|f| self.runs.updated.get(&f).copied()), out);
        for (x, env) in [s.val, s.iter_of, s.row_of].into_iter().flatten().chain(s.srcs.iter().copied()) { self.record_via(self.syms.record_root(x, env), out); }
    }
    fn is_kept(&self, id: SId) -> bool {
        let s = &self.syms[id];
        if s.kind != SymKind::Value { return false; }
        if let Some((e, env)) = s.val.or(s.iter_of) { return self.runs.kept_sites.contains(&(e as *const Expr)) && self.syms.from_state(e, env, 0); }
        let Some(k) = s.param_of.map(Keeper::S).or(s.of_fn.map(|f| Keeper::L(f as usize))) else { return false };
        self.runs.kept_params.get(&k).is_some_and(|ns| ns.contains(&s.name))
    }
    /// SC-2d (2026-12-16), advice: a record an action keeps is a copy, never the object a source holds, so comparing the two
    /// with `==`, `!=`, `indexOf`, `lastIndexOf` or `includes` answers the same whichever record it is. Told where one side
    /// is a kept name (or a source a kept record was written to), the other is not read from that same name, and what is
    /// compared is known to be a record: ids, strings and `row == null` are compared as before. The reference's
    /// `keptIdentity`.
    fn kept_identity(&mut self) {
        if self.runs.kept_sites.is_empty() && self.runs.kept_params.values().all(|ns| ns.is_empty()) { return; }
        // a field of it is read somewhere: a record
        let fielded: HashSet<SId> = self.walk.nodes().filter_map(|(e, env, _)| match &e.k {
            ExprKind::Member { o, p, .. } if !VALUE_MEMBERS.contains(&p.as_str()) => match &o.k { ExprKind::Id(n) => self.lookup(*env, n), _ => None },
            _ => None,
        }).collect();
        let sort = |e: &Expr, env: EId| self.sort_of(e, env, &[], 0).or_else(|| match &e.k { ExprKind::Id(n) if self.lookup(env, n).is_some_and(|s| fielded.contains(&s)) => Some(true), _ => None });
        // the sources a kept record is written to, whole or in a list: what they hold is that copy
        fn gives<'e>(e: &'e Expr, out: &mut Vec<&'e Expr>) {
            match &e.k {
                ExprKind::Arr(xs) => for x in xs { gives(x, out); },
                ExprKind::If { t, f, .. } => { gives(t, out); gives(f, out); }
                ExprKind::Fn { body, stmts: None, .. } => gives(body, out),
                ExprKind::Call { f, args, .. } if matches!(&f.k, ExprKind::Member { p, .. } if p == "concat") => for a in args { gives(a, out); },
                ExprKind::Id(_) => out.push(e),
                _ => {}
            }
        }
        let mut stored: HashMap<SId, SId> = HashMap::new();
        for &(t, e, env) in &self.runs.written_at {
            let mut gs = vec![];
            gives(e, &mut gs);
            for g in gs {
                let at = self.walk.own_env(g, env);
                let Some(s) = self.syms.record_root(g, at) else { continue };
                if !stored.contains_key(&t) && self.is_kept(s) && sort(g, at) == Some(true) { stored.insert(t, s); }
            }
        }
        let mut said = vec![];
        for &(e, env, line) in self.walk.nodes() {
            let (a, b, m, op) = match &e.k {
                ExprKind::Call { f, args, .. } => match &f.k {
                    ExprKind::Member { o, p, .. } if matches!(p.as_str(), "includes" | "indexOf" | "lastIndexOf") && !args.is_empty() => (&**o, &args[0], Some(p.as_str()), ""),
                    _ => continue,
                },
                ExprKind::Bin { op, l, r } if matches!(op.as_str(), "==" | "!=") => (&**l, &**r, None, op.as_str()),
                _ => continue,
            };
            let (sa, sb) = (if m.is_some() { self.sort_of(a, env, &[TStep::Elem], 0) } else { sort(a, env) }, sort(b, env));
            if sa == Some(false) || sb == Some(false) || sa.or(sb) != Some(true) || [a, b].iter().any(|x| matches!(x.k, ExprKind::Lit(_))) || m.is_some() && self.sort_of(a, env, &[], 0) == Some(false) { continue; }
            let (Some(ra), Some(rb)) = (self.syms.record_root(a, env), self.syms.record_root(b, env)) else { continue };
            let (mut va, mut vb) = (HashSet::new(), HashSet::new());
            self.record_via(Some(ra), &mut va);
            self.record_via(Some(rb), &mut vb);
            if va.iter().any(|s| self.syms[*s].kind == SymKind::Value && vb.contains(s)) { continue; }
            let own = [rb, ra].into_iter().find(|&s| self.is_kept(s));
            let into = if own.is_some() { None } else { [rb, ra].into_iter().find(|s| stored.contains_key(s)) };
            if own.is_none() && into.is_none_or(|s| if s == ra { vb.contains(&s) } else { va.contains(&s) }) { continue; }
            let by = &self.syms[own.unwrap_or_else(|| stored[&into.unwrap()])].name;
            let (text, instead, was) = match m {
                Some(p) => (
                    format!("{}.{p}({})", show(a), show(b)),
                    format!("`{}.{}(x => x.id == {}.id)`", show(a), match p { "includes" => "some", "indexOf" => "findIndex", _ => "findLastIndex" }, show(b)),
                    if p == "includes" { "is `false`" } else { "is `-1`" },
                ),
                None => (show(e), format!("`{}.id {op} {}.id`", show(a), show(b)), if op == "==" { "is `false`" } else { "is `true`" }),
            };
            let copy = match into { Some(t) => format!("{} holds the copy an action wrote there ({by})", self.syms[t].name), None => format!("{by} is a copy") };
            let msg = format!("`{text}` compares records by identity, and {copy}: {by} is read after an `await`, or by a closure that runs later, so the action keeps the record as it was when it took it, and a copy is never the object a source holds. The comparison {was} for every record. Compare what names the record instead: {instead}, or the field that is its key.");
            said.push((e.span, line, msg));
        }
        for (span, line, msg) in said { self.report.advise(span, line, "KEPT_IDENTITY", "SC-2d", msg); }
    }
    /// `answers_in`: a declared action's scope, where AC-1g asks which names are sources with a question.
    #[allow(clippy::too_many_arguments)]
    pub(super) fn run_checks_with(&mut self, stmts: &'a [Stmt], action: bool, bound: &'a [String], inferred: bool, ptypes: Vec<Option<String>>, answers_in: Option<EId>, env: EId, me: Option<SId>, arrow: Option<&'a Expr>) {
        let expression = arrow.and_then(|f| match &f.k {
            ExprKind::Fn { stmts: None, body, .. } => Some((&**body, self.line as u32)),
            _ => None,
        });
        let arrow = arrow.map(std::ptr::from_ref);
        let answered = |n: &str| answers_in.and_then(|env| self.lookup(env, n)).map_or(false, |t| self.syms[t].kind == SymKind::Source && self.syms[t].question);
        let stateful = |n: &str| answers_in.and_then(|env| self.lookup(env, n)).map_or(false, |t| self.syms[t].kind == SymKind::Source || self.syms[t].kind == SymKind::Eq);
        let (found, facts) = run_findings(stmts, expression, action, bound, inferred, &RunOpts { ptypes, most: None, source: Some(&|n| self.lookup(env, n).is_some_and(|s| self.syms[s].kind == SymKind::Source)), sure: Some(&|n| self.lookup(env, n).is_some_and(|s| self.syms[s].kind == SymKind::Action && self.syms[s].rejects.as_ref().is_none_or(IndexSet::is_empty))), answered: if answers_in.is_some() { Some(&answered) } else { None }, stateful: if answers_in.is_some() { Some(&stateful) } else { None } });
        self.runs.all.push((facts, env, action, me, arrow));
        self.runs.bodies.push(RunBody { stmts, bound, env, me, expression: expression.map(|x| x.0), arrow, line: self.line });
        let k = crate::kept::kept(stmts, bound, &|n| self.lookup(env, n).is_some(), false);
        // SAFETY: statements of this run's body, alive here
        self.runs.kept_sites.extend(k.sites.iter().filter_map(|s| match &unsafe { &**s }.k { StmtKind::Let { e, .. } | StmtKind::For { e, .. } => Some(e as *const Expr), _ => None }));
        if let Some(me) = me.map(Keeper::S).or(arrow.map(|f| Keeper::L(f as usize))) { self.runs.kept_params.entry(me).or_default().extend(k.params); }
        for (f, ns) in k.fns { self.runs.kept_params.entry(Keeper::L(f as usize)).or_default().extend(ns); }
        if k.deep || found.iter().any(|f| f.code == Code::TooDeep) {
            self.err("ANALYSIS_TOO_DEEP", "CP-9b", "this body is too deeply nested for the checker to follow what its locals hold: loops in loops are read again on each turn of the outer one — move the inner loops into an action of their own".into());
        }
        for f in found {
            let n = &f.name;
            match f.code {
                Code::TooDeep => {}
                Code::StaleCapture => {
                    let v = f.via.clone().unwrap_or_default();
                    self.err("STALE_CAPTURE", "AC-1g", format!("{n} := … after an `await` writes {v}, which is not the server's: {n} is the server's answer, and after the `await` it takes only what the server answered, plain arguments (an id, a title, an index) and its own value at the write (`{n} := rs => …`, finding rows there by id). A row passed in, or read from a source before the `await` or after it, is what the screen showed, and may be stale by now (a rename accepted, a reload, an earlier write declined, a write another action holds) — when the answer alone doesn't say where a row is now, re-ask the answers it left and joined (`refresh`)"))
                }
                Code::HeldWrite => self.err("HELD_WRITE", "AC-1c", format!("{n} := … comes before an `await` in a body that is an action because it writes and awaits (AC-1b), so it is held until the body ends (AC-1): for state that shows while the work runs, `guess {n} := …` (a source with a question, ST-5c); for a reset that lands now, `onFlush(() => {{ {n} := … }})` (EF-8); to hold it on purpose, declare the action (`action name() {{ … }}`); or write it after the `await`")),
                Code::StaleOwnRead if f.via.as_deref() == Some("latest") => self.err("STALE_OWN_READ", "AC-1d", format!("latest {n} misses this change's earlier write to {n}. It includes writes held by other changes (R-12). Keep the new value in a local and read it directly (`let v = …; {n} := v`).")),
                Code::StaleOwnRead => self.err("STALE_OWN_READ", "AC-1d", format!("{n} is read after this change wrote it: the read sees the committed value, not the write (W-4) — keep the value you wrote in a local (`let v = …; {n} := v`) and read that, or write functionally (`{n} := v => …`, W-6)")),
                // AC-1e through a closure that runs at the write: it is functional already, or a list method's callback
                Code::StaleWriteBack if f.via.is_some() => {
                    let old = f.via.as_deref().filter(|v| !v.is_empty()).map_or(format!("a value of {n}"), |v| format!("`{v}`"));
                    self.err("STALE_WRITE_BACK", "AC-1e", format!("{n} := … after an `await` puts back {old}, read from {n} before that `await`: whatever changed there in between (another action, a reload) is overwritten — start from the value as it stands at the write and name only what you change (`{n} := xs => xs.map(x => x.id === id ? {{ ...x, done: true }} : x)`, W-6); an id read before finds the row. To put an old value back only where nothing changed, name the value it replaces: `{n} := v => v === \"\" ? old : v`"))
                }
                Code::StaleWriteBack => self.err("STALE_WRITE_BACK", "AC-1e", format!("{n} := … after an `await` is computed from {n} as it was read before that `await`: whatever changed {n} in between (another action, a reload) is overwritten — write functionally (`{n} := v => …`, W-6), which applies to {n} as it stands at the write, or guess it (`guess`, AC-3) and let the answer replace the guess")),
            }
        }
    }

    /// AC-1h (2026-12-13, `lostUpdates` in `ref/src/check.ts`): a source some action holds a write to is written
    /// functionally where the value reads it. A held write is one an action's later `await` holds (AC-1), or any plain
    /// write of a run that launches an action that awaits (the same change, D-7). While it is held, a read sees the
    /// committed value (H-10), so `x := x + 1` anywhere drops it. Only the block that declares a source writes it (W-5),
    /// so its writers are all in this module. Whether a callee awaits is its value's `awaits` (MO-3a); a value read
    /// through an action's parameter and written by it is read and written by the caller; a run some read-modify-write
    /// overlaps leaves an obligation on what it calls that it was given (`nowait`), checked where that is given.
    /// G6 (AC-1, S-infer-13): the sources a pending equation reads — directly, through equations, or through a component's
    /// props fed at its applications in this module — each with the equation that awaits on it. A run that writes one starts
    /// work that holds every write of that run until the equation settles.
    fn pending_sources(&mut self) -> IndexMap<SId, Vec<(Vec<String>, String)>> {
        // A call that starts work carries that fact on the callable.
        // Reading a pending equation does not start another flight.
        let later_call = |e: &Expr, env: EId| self.call_rows(e, env).pending;
        let awaits_here = |e: &Expr, env: EId| -> bool {
            let mut stack = vec![Node::E(e)];
            while let Some(n) = stack.pop() {
                if let Node::E(x) = n {
                    match &x.k {
                        ExprKind::Fn { .. } | ExprKind::ServerFn { .. } | ExprKind::Peek(_) | ExprKind::Latest(_) | ExprKind::Pending(_) => continue,
                        ExprKind::Await { .. } => return true,
                        ExprKind::Call { .. } if later_call(x, env) => return true,
                        _ => {}
                    }
                }
                stack.extend(children(n, false));
            }
            false
        };
        // the sources and props fields `e` reads, through the equations it reads; `latest`, `pending?` and `peek` hold nothing
        let reach = |e: &Expr, env: EId, srcs: &mut IndexSet<(SId, Vec<String>)>, props: &mut IndexSet<(RId, String, Vec<String>)>| {
            let mut busy = HashSet::new();
            let mut work = vec![(e as *const Expr, env)];
            while let Some((e, env)) = work.pop() {
                let mut stack = vec![Node::E(unsafe { &*e })];
                while let Some(n) = stack.pop() {
                    if let Node::E(x) = n {
                        match &x.k {
                            ExprKind::Fn { .. } | ExprKind::ServerFn { .. } | ExprKind::Peek(_) | ExprKind::Latest(_) | ExprKind::Pending(_) => continue,
                            ExprKind::Member { o, p, .. } if matches!(&o.k, ExprKind::Id(n) if self.lookup(env, n).is_some_and(|t| self.syms[t].kind == SymKind::Props)) => {
                                let ExprKind::Id(n) = &o.k else { unreachable!() };
                                props.insert((self.syms[self.lookup(env, n).unwrap()].region, p.clone(), vec![]));
                                continue;
                            }
                            // a path under a props field (`props.form.a`): the static keys after the field narrow what it reads where it is fed a source path
                            ExprKind::Member { .. } | ExprKind::Index { .. } if field_path(x).is_some_and(|(r, fp)| fp.first().is_some_and(|f| f.is_some()) && self.lookup(env, r).is_some_and(|t| self.syms[t].kind == SymKind::Props)) => {
                                let (r, fp) = field_path(x).unwrap();
                                let mut it = fp.into_iter();
                                let field = it.next().unwrap().unwrap();
                                props.insert((self.syms[self.lookup(env, r).unwrap()].region, field, it.map_while(|p| p).collect()));
                                let mut y = x;
                                loop {
                                    match &y.k {
                                        ExprKind::Member { o, .. } => y = o,
                                        ExprKind::Index { o, i, .. } => { stack.push(Node::E(i)); y = o; }
                                        _ => break,
                                    }
                                }
                                continue;
                            }
                            // a field of a source: only a write overlapping its path asks again (disjoint keys)
                            ExprKind::Member { .. } | ExprKind::Index { .. } if field_root(x).is_some_and(|r| self.lookup(env, r).is_some_and(|t| self.syms[t].kind == SymKind::Source)) => {
                                let (r, fp) = field_path(x).unwrap();
                                srcs.insert((self.lookup(env, r).unwrap(), fp.into_iter().map_while(|p| p).collect()));
                                let mut y = x;
                                loop {
                                    match &y.k {
                                        ExprKind::Member { o, .. } => y = o,
                                        ExprKind::Index { o, i, .. } => { stack.push(Node::E(i)); y = o; }
                                        _ => break,
                                    }
                                }
                                continue;
                            }
                            ExprKind::Id(name) => {
                                if let Some(t) = self.lookup(env, name) {
                                    match self.syms[t].kind {
                                        SymKind::Source => { srcs.insert((t, vec![])); }
                                        SymKind::Props => { props.insert((self.syms[t].region, "*".into(), vec![])); }
                                        _ => {}
                                    }
                                    if busy.insert(t) {
                                        // a named `fn` runs in the reader: what its body reads, the reader reads
                                        if let Some((te, tenv)) = self.syms[t].expr { work.push((te as *const Expr, tenv)); }
                                        else if let Some((te, tenv)) = self.syms[t].fn_tail.filter(|_| self.syms[t].kind == SymKind::Fn) { work.push((te as *const Expr, tenv)); }
                                    }
                                }
                                continue;
                            }
                            _ => {}
                        }
                    }
                    stack.extend(children(n, false));
                }
            }
        };
        // an instance whose field holds: a call whose result's field is pending (an RX `instantiates` export's value)
        fn field_pending(v: &Value) -> bool { v.fields.iter().any(|(_, f)| f.pending || field_pending(f)) }
        let mut out: IndexMap<SId, Vec<(Vec<String>, String)>> = IndexMap::new();
        // 07 §3: a call that answers later, outside closures, in an equation, a view read or an effect's input — the
        // lowerings lift each one that is not an equation's own result to a flight of its own, as they do an `await`
        let mut later: Vec<*const Expr> = vec![];
        {
            let mut roots: Vec<(&Expr, EId)> = self.syms.all().filter(|s| s.kind == SymKind::Eq).filter_map(|s| s.expr).collect();
            roots.extend(self.walk.inputs().map(|rd| (rd.e, rd.env)));
            // a provision is an equation the block makes (`provide Who = { name: load(id) }`)
            roots.extend(self.walk.provisions().iter().filter(|p| !p.dflt).map(|p| (p.e, p.env)));
            for (e, env) in roots {
                let mut stack = vec![Node::E(e)];
                while let Some(n) = stack.pop() {
                    if let Node::E(x) = n {
                        match &x.k {
                            ExprKind::Fn { .. } | ExprKind::ServerFn { .. } | ExprKind::Draft { .. } => continue,
                            ExprKind::Call { .. } if later_call(x, env) => later.push(x as *const Expr),
                            _ => {}
                        }
                    }
                    stack.extend(children(n, false));
                }
            }
        }
        // 07 §3 (LATER_NOT_LIFTED): where no lowering can lift a call that answers later, its promise would be read as a
        // value. (a) Inside a closure of a view read or an effect's input (`{ids.map(x => load(x))}`): the closure runs
        // once per item, with a lifetime of its own; an `await` operand around it is the program's own promise. (b) In a
        // `fn` body, where its answer is used rather than passed on as the fn's own (`load(id) + 1`, `load(id).name`, an
        // argument): the fn's answer is a promise its callers lift; a use inside the body sees the promise.
        let mut unlifted: Vec<(Span, i64, String)> = vec![];
        let later_fn = |x: &Expr, env: EId| self.value(x, env).invoke(vec![], Mode::Return).1.pending;
        // a callee whose declaration says what its callbacks answer: a JS function called by name (not RX's own
        // `map`/`filter`/`every`, and not an RX `fn`, local or imported from an `.rx` module, a barrel or an installed RX
        // library — its body calls its parameter as a plain function, and its signature says nothing of what a callback
        // answers), or a method its declaration says answers later itself (`client.run(…)`: the call is lifted whole, and
        // the work it is handed is its own). A collection method (`ids.map(…)`) declares nothing: its answer is an array,
        // not a promise. An equation that only names another function (`g = each`) is that function
        // an RX `fn` callee, through equations that name one and the branches that choose one (`g = on ? each : other`,
        // `g = f ?? each`): what it is handed, it calls as plain functions
        let rx_callee = |f: &Expr, env: EId| -> bool {
            let mut busy: HashSet<SId> = HashSet::new();
            let mut work: Vec<(&Expr, EId)> = vec![(f, env)];
            while let Some((f, env)) = work.pop() {
                match &f.k {
                    ExprKind::If { t, f, .. } => work.extend([(&**t, env), (&**f, env)]),
                    ExprKind::Bin { op, l, r } if matches!(op.as_str(), "&&" | "||" | "??") => work.extend([(&**l, env), (&**r, env)]),
                    ExprKind::Id(n) => {
                        let Some(t) = self.lookup(env, n) else { continue };
                        if !busy.insert(t) { continue; }
                        let s = &self.syms[t];
                        if s.kind == SymKind::Fn && s.foreign.is_none() { return true; }
                        if s.kind == SymKind::Eq { if let Some((e2, env2)) = s.expr { work.push((e2, env2)); } }
                    }
                    _ => {}
                }
            }
            false
        };
        let declares = |f: &Expr, env: EId| -> bool {
            if rx_callee(f, env) { return false; }
            let ExprKind::Id(n) = &f.k else { return self.value(f, env).invoke(vec![], Mode::Return).1.pending };
            self.lookup(env, n).is_some() || !matches!(n.as_str(), "map" | "filter" | "every")
        };
        // the function values a record or array argument holds (`{ cb: get }`, `[get]`), through nested ones
        fn held_fns<'e>(a: &'e Expr, out: &mut Vec<&'e Expr>) {
            match &a.k {
                ExprKind::Rec(fs) => for fl in fs { match fl { Field::Kv { v, .. } => held_fns(v, out), Field::Spread(v) => held_fns(v, out) } },
                ExprKind::Arr(xs) => for x in xs { held_fns(x, out) },
                ExprKind::Spread(v) => held_fns(v, out),
                _ => out.push(a),
            }
        }
        let hand_on = "for a callback that answers later on purpose, hand it where a declaration takes one: in an options record (`{ queryFn: … }`), or to a JS function called by name or one that answers later itself";
        let mut closure_roots: Vec<(&Expr, EId, i64, String)> = self.walk.inputs().map(|rd| (rd.e, rd.env, rd.line, "a view read or an effect's input".to_string())).collect();
        closure_roots.extend(self.syms.all().filter(|s| s.kind == SymKind::Eq).filter_map(|s| s.expr.map(|(e, env)| (e, env, s.line, format!("equation {}", s.name)))));
        closure_roots.extend(self.walk.provisions().iter().filter(|p| !p.dflt).map(|p| (p.e, p.env, p.line, "a provision".to_string())));
        closure_roots.extend(self.syms.all().filter(|s| s.kind == SymKind::Fn).filter_map(|s| s.fn_tail.map(|(e, env)| (e, env, s.line, format!("fn {}", s.name)))));
        // an `await` written in an expression closure (`ids.map(x => await load(x))`, `f = x => await load(x)`): only an
        // equation's result, a view read and a `fn`'s last step are lifted, and an imperative statement suspends; a closure
        // of reactive scope has no flight to wait in, so neither emitter lowers it. Collected through nested expression
        // closures; a statement closure, a server fn or a draft is its own scope.
        fn closure_awaits<'e>(n: Node<'e>, in_closure: bool, out: &mut Vec<&'e Expr>) {
            if let Node::E(x) = n {
                match &x.k {
                    ExprKind::Fn { stmts: Some(_), .. } | ExprKind::ServerFn { .. } | ExprKind::Draft { .. } => return,
                    ExprKind::Fn { body, .. } => return closure_awaits(Node::E(body), true, out),
                    ExprKind::Await { .. } if in_closure => return out.push(x),
                    _ => {}
                }
            }
            for c in children(n, false) { closure_awaits(c, in_closure, out); }
        }
        // A direct view read of props.cb() displays the return value. Follow plain
        // prop forwarding, but leave handlers and explicitly awaited calls alone.
        let prop = |e: &Expr, env: EId| {
            let ExprKind::Member { o, p, .. } = &e.k else { return None };
            let ExprKind::Id(n) = &o.k else { return None };
            let t = &self.syms[self.lookup(env, n)?];
            (t.kind == SymKind::Props && !self.contracts[t.region].renders.contains_key(p)).then(|| (t.region, p.clone()))
        };
        let mut work_props = vec![];
        // These expressions consume their operands synchronously. Stop at call
        // arguments and await operands, which may intentionally take a promise.
        for rd in self.walk.readers() {
            let mut displayed = vec![Node::E(rd.e)];
            while let Some(n) = displayed.pop() {
                let Node::E(e) = n else { continue };
                match &e.k {
                    ExprKind::Call { f, .. } => work_props.extend(prop(f, rd.env)),
                    ExprKind::Tpl(_) | ExprKind::Bin { .. } | ExprKind::Un { .. } | ExprKind::If { .. } =>
                        displayed.extend(children(n, false)),
                    _ => {}
                }
            }
        }
        for a in self.walk.apps() {
            if let Some(sig) = &self.regions[a.comp].sig {
                for (field, _, _) in &a.args {
                    if sig.props.get(field).is_some_and(|p| p.sync_result) { work_props.push((a.comp, field.clone())); }
                }
            }
        }
        let mut sync_results = HashSet::new();
        while let Some((comp, field)) = work_props.pop() {
            if !sync_results.insert((comp, field.clone())) { continue; }
            for a in self.walk.apps().iter().filter(|a| a.comp == comp) {
                for (key, e, env) in &a.args {
                    if key != &field { continue; }
                    let (callback, scope) = self.syms.static_part(e, *env, 0);
                    work_props.extend(prop(callback, scope));
                    let calls_later = matches!(&callback.k, ExprKind::Fn { stmts: None, body, .. }
                        if matches!(body.k, ExprKind::Call { .. }) && later_call(body, scope));
                    if later_fn(callback, scope) || calls_later {
                        unlifted.push((e.span, a.line, format!("{} reads the result of {field} directly in its view. This callback returns a promise. Ask in an equation and pass the resolved value to the component.", a.tag)));
                    }
                }
            }
        }
        let mut awaits_seen: HashSet<*const Expr> = HashSet::new();
        for (root, env, line, what) in closure_roots {
            // (node, inside a closure, handed: a call's argument whose callee declares its callbacks, or a record or array
            // literal in any call's argument)
            let mut stack: Vec<(Node, bool, bool)> = vec![(Node::E(root), false, false)];
            while let Some((n, inside, handed)) = stack.pop() {
                let mut inside = inside;
                if let Node::E(x) = n {
                    if matches!(x.k, ExprKind::Await { .. } | ExprKind::Fn { stmts: None, .. }) {
                        let mut found = vec![];
                        match &x.k { ExprKind::Await { e: op, .. } => closure_awaits(Node::E(op), false, &mut found), _ => closure_awaits(n, false, &mut found) }
                        for a in found {
                            if !awaits_seen.insert(a as *const Expr) { continue; }
                            let ExprKind::Await { e: op, .. } = &a.k else { continue };
                            let fix = if handed {
                                format!("the callee takes the closure's answer as it is: hand it the call itself, without the `await` (`() => {}`)", show(op))
                            } else {
                                format!("give each item a component of its own that asks it in an equation (`{{for x in xs {{ <Item x={{x}} /> }}}}` with `u = {}` in Item), or ask it in an equation and pass the answer in", show(a))
                            };
                            unlifted.push((a.span, line, format!("`{}` inside a closure of {what}: only an equation's result, a view read or a `fn`'s last step is waited for, and a closure there runs once for each call of it, with no flight of its own to wait in — {fix}", show(a))));
                        }
                    }
                    match &x.k {
                        ExprKind::Await { .. } | ExprKind::ServerFn { .. } | ExprKind::Draft { .. } => continue,
                        // a closure handed to a callee that declares its callbacks, or in an options record or array given to
                        // any call, is the callee's callback: its declaration says what it answers (`queryFn: () => load(id)`)
                        ExprKind::Fn { .. } if handed => continue,
                        ExprKind::Fn { .. } => inside = true,
                        ExprKind::Call { .. } if inside && later_call(x, env) => {
                            unlifted.push((x.span, line, format!("`{}` answers later, inside a closure of {what}: the closure runs once for each call of it, with no flight of its own to lift, so its promise would be the value — give each item a component of its own that asks it in an equation (`{{for x in xs {{ <Item x={{x}} /> }}}}` with `u = {}` in Item); {hand_on}", show(x), show(x))));
                            continue;
                        }
                        ExprKind::Call { f, args, .. } => {
                            let declared = declares(f, env);
                            // an options record or array is the callee's to read only where the callee declares one: an
                            // RX `fn` handed `{ cb: x => load(x) }` calls `o.cb(x)` as a plain function
                            let rx = rx_callee(f, env);
                            stack.push((Node::E(f), inside, false));
                            for a in args.iter() {
                                // a named function that answers later, handed as a value (`ids.map(cb)`), is the closure `x => cb(x)`
                                let mut held = vec![];
                                if rx { held_fns(a, &mut held); } else if !declared { held.push(a); }
                                if let Some(g) = held.into_iter().find(|g| later_fn(g, env)) {
                                    unlifted.push((g.span, line, format!("`{}` answers later, and is handed to `{}` in {what}, which calls it as a plain function: each call's promise would be a value, with no flight of its own to lift — give each item a component of its own that asks it in an equation (`{{for x in xs {{ <Item x={{x}} /> }}}}` with `u = {}(x)` in Item); {hand_on}", show(g), show(x), show(g))));
                                    continue;
                                }
                                stack.push(match &a.k {
                                    ExprKind::Rec(_) | ExprKind::Arr(_) => (Node::E(a), inside, !rx),
                                    ExprKind::Fn { .. } => (Node::E(a), inside, declared),
                                    _ => (Node::E(a), inside, false),
                                });
                            }
                            continue;
                        }
                        ExprKind::Rec(_) | ExprKind::Arr(_) | ExprKind::Spread(_) if handed => {
                            stack.extend(children(n, false).into_iter().map(|c| (c, inside, true)));
                            continue;
                        }
                        _ => {}
                    }
                }
                stack.extend(children(n, false).into_iter().map(|c| (c, inside, false)));
            }
        }
        // a closure given as a prop of an RX component (not a handler, whose scope is imperative): the component calls it
        // as a plain function
        for a in self.walk.apps() {
            for (field, e, _) in &a.args {
                let mut found = vec![];
                closure_awaits(Node::E(e), false, &mut found);
                for x in found {
                    if !awaits_seen.insert(x as *const Expr) { continue; }
                    unlifted.push((x.span, a.line, format!("`{}` inside a closure given as {}'s prop {field}: only an equation's result, a view read or a `fn`'s last step is waited for, and the component calls the closure as a plain function, with no flight of its own to wait in — ask it in an equation and pass the answer in, or pass what it needs and let {} await it in an equation of its own", show(x), a.tag, a.tag)));
                }
            }
        }
        for s in self.syms.all() {
            if s.kind != SymKind::Fn { continue; }
            let Some((tail, tenv)) = s.fn_tail else { continue };
            // (node, passed on as the fn's answer, at its last step: an `if` branch, the operand of a `catch` — the one place
            // an `await` of its own lowers; its callers lift the fn's answer)
            let mut stack: Vec<(Node, bool, bool)> = vec![(Node::E(tail), true, true)];
            while let Some((n, on, last)) = stack.pop() {
                if let Node::E(x) = n {
                    match &x.k {
                        ExprKind::Fn { .. } | ExprKind::ServerFn { .. } | ExprKind::Draft { .. } => continue,
                        ExprKind::Await { .. } => {
                            if !last {
                                unlifted.push((x.span, s.line, format!("`{}` in fn {}'s body is not its answer: a `fn` body is not an equation, so nothing lifts an `await` the body uses (only one that is the fn's answer, its last step, is waited for, by its callers) — ask it in an equation and pass the answer in (`u = {}`, then `{}(u)`), or make the `await` the fn's answer and use it where it is read", show(x), s.name, show(x), s.name)));
                            }
                            continue;
                        }
                        ExprKind::Call { .. } if !on && later_call(x, tenv) => {
                            unlifted.push((x.span, s.line, format!("`{}` answers later, and fn {} uses its answer in its own body: a `fn` body is not an equation, so the call is not lifted and the use would see its promise — ask it in an equation and pass the answer in (`u = {}`, then `{}(u)`), or make the call the fn's answer and use it where it is read", show(x), s.name, show(x), s.name)));
                            continue;
                        }
                        ExprKind::If { c, t, f } => { stack.extend([(Node::E(c), false, false), (Node::E(t), on, last), (Node::E(f), on, last)]); continue; }
                        ExprKind::Catch { e, alt, .. } if matches!(e.k, ExprKind::Await { .. }) => { stack.extend([(Node::E(e), on, last), (Node::E(alt), false, false)]); continue; }
                        ExprKind::Bin { op, l, r } if matches!(op.as_str(), "&&" | "||" | "??") => { stack.extend([(Node::E(l), false, false), (Node::E(r), on, false)]); continue; }
                        _ => {}
                    }
                }
                stack.extend(children(n, false).into_iter().map(|c| (c, false, false)));
            }
        }
        let mut work: Vec<((RId, String, Vec<String>), String, Vec<(RId, String, usize)>)> = vec![];
        let mut seen: HashSet<(RId, String, Vec<String>)> = HashSet::new();
        for s in self.syms.all() {
            if s.kind != SymKind::Eq { continue; }
            let Some((e, env)) = s.expr else { continue };
            // an `await` of its own, or a JS result with a field that holds (MO-10f: `q.data` of a query)
            if !awaits_here(e, env) && !s.held.iter().any(|h| h.1) && !(matches!(e.k, ExprKind::Call { .. }) && field_pending(&self.value(e, env))) { continue; }
            let (mut srcs, mut props) = (IndexSet::new(), IndexSet::new());
            reach(e, env, &mut srcs, &mut props);
            for (t, path) in srcs { out.entry(t).or_default().push((path, s.name.clone())); }
            for p in props { work.push((p, s.name.clone(), vec![])); }
        }
        // a view read with an `await` of its own (`{await f(id)}`, an attribute, an `if`/`for` head) is an equation the
        // view makes: it is pending the same way (measured on solid-js 2.0.5, S-infer-13 "View reads")
        let views: Vec<(&'a Expr, EId, i64)> = self.walk.readers().iter().filter(|rd| awaits_here(rd.e, rd.env)).map(|rd| (rd.e, rd.env, rd.line)).collect();
        for (e, env, line) in views {
            let name = format!("{{await …}} (line {line})");
            let (mut srcs, mut props) = (IndexSet::new(), IndexSet::new());
            reach(e, env, &mut srcs, &mut props);
            for (t, path) in srcs { out.entry(t).or_default().push((path, name.clone())); }
            for p in props { work.push((p, name.clone(), vec![])); }
        }
        // across modules: an imported component's props its signature says a pending equation reads (`pends`)
        for a in self.walk.apps() {
            let Some(sig) = &self.regions[a.comp].sig else { continue };
            for row in &sig.pends {
                if let [p, eq, path @ ..] = row.as_slice() {
                    work.push(((a.comp, p.clone(), path.to_vec()), format!("{}'s {eq}", a.tag), vec![]));
                }
            }
        }
        let mut pends: HashMap<RId, Vec<Vec<String>>> = HashMap::new();
        while let Some(((r, field, mut sub), eq, mut trail)) = work.pop() {
            // A recursive prop such as node={props.node.child} can grow paths forever.
            // Widen only a growing cycle. Unchanged paths terminate via seen.
            if trail.iter().any(|(owner, prop, depth)| *owner == r && prop == &field && *depth < sub.len()) {
                sub.clear();
            }
            trail.push((r, field.clone(), sub.len()));
            if !seen.insert((r, field.clone(), sub.clone())) { continue; }
            // Keep all distinct reads, including siblings reached through different wrappers.
            if self.regions[r].sig.is_none() {
                let mut row = vec![field.clone(), eq.clone()];
                row.extend_from_slice(&sub);
                pends.entry(r).or_default().push(row);
            }
            for a in self.walk.apps().iter().filter(|a| a.comp == r) {
                for (name, e, env) in &a.passed {
                    if field != "*" && *name != field { continue; }
                    // fed a static path to a source, or forwarded a props field: the path read under the field extends it; anything else reads it whole
                    if !sub.is_empty() && field != "*" {
                        let fp: Option<(&str, Vec<Option<String>>)> = match &e.k { ExprKind::Id(n) => Some((n.as_str(), vec![])), ExprKind::Member { .. } | ExprKind::Index { .. } => field_path(e), _ => None };
                        if let Some((root, path)) = fp.filter(|(_, p)| p.iter().all(|x| x.is_some())) {
                            let path: Vec<String> = path.into_iter().map(|x| x.unwrap()).collect();
                            if let Some(t) = self.lookup(*env, root) {
                                if self.syms[t].kind == SymKind::Source {
                                    out.entry(t).or_default().push((path.into_iter().chain(sub.iter().cloned()).collect(), eq.clone()));
                                    continue;
                                }
                                if self.syms[t].kind == SymKind::Props && !path.is_empty() {
                                    let mut it = path.into_iter();
                                    let f = it.next().unwrap();
                                    work.push(((self.syms[t].region, f, it.chain(sub.iter().cloned()).collect()), eq.clone(), trail.clone()));
                                    continue;
                                }
                            }
                        }
                    }
                    let (mut srcs, mut props) = (IndexSet::new(), IndexSet::new());
                    reach(e, *env, &mut srcs, &mut props);
                    for (t, path) in srcs { out.entry(t).or_default().push((path, eq.clone())); }
                    for p in props { work.push((p, eq.clone(), vec![])); }
                }
            }
        }
        for ps in pends.values_mut() { ps.sort(); }
        self.runs.sync_results = sync_results;
        self.runs.pends = pends;
        self.runs.later_calls.extend(later);
        let line0 = self.line;
        for (span, line, msg) in unlifted {
            self.line = line;
            self.err_site(span, "LATER_NOT_LIFTED", "AC-1h", msg);
        }
        self.line = line0;
        out
    }
    /// AC-1h: whether what a call is given may outlast the run: an action, or a function whose caller decides what it is.
    pub(super) fn leaves_run(&self, f: *const Expr, env: EId) -> bool {
        if self.syms.callee_action(f, env).is_some() || self.awaits_at(f, env) { return true; }
        // SAFETY: as above
        let (mut x, mut env, mut steps) = (unsafe { &*f }, env, 0);
        loop {
            match &x.k {
                ExprKind::Member { o, .. } | ExprKind::Index { o, .. } => x = o,
                ExprKind::Use(_) => return true,
                ExprKind::Id(n) => {
                    let Some(s) = self.lookup(env, n).map(|s| &self.syms[s]) else { return false };
                    match s.val.or(s.expr).filter(|_| matches!(s.kind, SymKind::Eq | SymKind::Value)) {
                        // a name for one: `add = props.onAdd`, `cmd = use Cmd`
                        Some((e, to)) if steps < 16 => { (x, env, steps) = (e, to, steps + 1); }
                        Some(_) => return false,
                        None => return s.kind == SymKind::Props || s.kind == SymKind::Value,
                    }
                }
                _ => return false,
            }
        }
    }
    /// RG-2e: whether a component has a prop of its own named `key`: its declared type says so, or its body reads it.
    pub(super) fn names_key(&self, s: SId) -> bool {
        let s = &self.syms[s];
        if s.kind != SymKind::Comp { return false; }
        if s.comp_region.and_then(|r| self.regions[r].sig.as_ref()).is_some_and(|sig| sig.props.contains_key("key")) { return true; }
        let Some(d @ Decl::Component { props, props_type, .. }) = s.comp else { return false };
        if props_type.as_deref().and_then(ty_fields).is_some_and(|fs| fs.iter().any(|(k, _)| k == "key")) { return true; }
        Sub::D(std::slice::from_ref(d)).any(|n| matches!(n, Node::E(Expr { k: ExprKind::Member { o, p, .. }, .. }) if p == "key" && matches!(&o.k, ExprKind::Id(x) if x == props)))
    }
    pub(super) fn lost_updates(&mut self) {
        let runs = std::mem::take(&mut self.runs.all);
        let src = |c: &Self, env: EId, n: &str| c.lookup(env, n).filter(|t| c.syms[*t].kind == SymKind::Source);
        let mut action_run: IndexMap<SId, usize> = IndexMap::new();
        for (i, r) in runs.iter().enumerate() {
            if let Some(me) = r.3 { action_run.insert(me, i); }
        }
        self.source_keys();
        let effects = self.reach_calls(&runs);
        self.sharing.boundary(true);
        // Apply runs are recorded after their nested closures. Traverse only
        // actual calls, including forward references and recursive components.
        for Apply { run: i, read, inputs, env, line } in std::mem::take(&mut self.runs.applies) {
            let mut parts = self.input_reads(inputs, env);
            for &s in &read { if let Some(key) = self.runs.source_key(s) { parts.remove(key); } }
            let answers = cleanups(self.runs.bodies[i].stmts);
            for &e in &answers {
                if self.promised_cleanup(e) {
                    self.line = self.walk.node(e).map_or(line, |n| n.2);
                    self.err_site(e.span, "AWAIT_IN_EFFECT", "EF-3a", "An effect needs its cleanup immediately. Returning a promise loses any cleanup it resolves to. Return a synchronous subscription directly, `effect () { return listen(receive) }`. To start work without a cleanup, call the action as a statement.".into());
                }
            }
            if read.is_empty() && parts.is_empty() { continue; }
            let mut ordered: Vec<SId> = read.iter().copied().collect();
            ordered.sort_by(|a, b| (&self.syms[*a].name, self.syms[*a].line).cmp(&(&self.syms[*b].name, self.syms[*b].line)));
            let part = |keys: &BTreeSet<String>| parts.intersection(keys).next().map(|k| last_name(k));
            // Its cleanup runs when the inputs change, before the next apply: what it writes of them changes them again.
            let implicit = implicit_cleanups(self.runs.bodies[i].stmts);
            for (e, inferred) in answers.into_iter().map(|e| (e, false)).chain(implicit.into_iter().map(|e| (e, true))) {
                let keys = if inferred {
                    // Only a callable result is registered. A returned
                    // record or list does not register its children.
                    let mut target = self.value(e, self.walk.own_env(e, runs[i].1));
                    target.fields.clear();
                    let mut writes = BTreeSet::new();
                    target.reached(false, &mut |t, _| {
                        if t.opaque { writes.insert(super::held::ANY_WRITE.into()); }
                        writes.extend(t.writes.iter().cloned());
                    });
                    // Prefer the direct call's diagnostic for an overlapping write.
                    if effects[i].0.contains(super::held::ANY_WRITE) { continue; }
                    writes.retain(|w| !effects[i].0.contains(w));
                    writes
                } else { self.reached_from(e, runs[i].1) };
                let any = keys.contains(super::held::ANY_WRITE);
                let names: Vec<String> = ordered.iter().copied().filter(|&t| self.runs.source_key(t).is_some_and(|k| keys.contains(k)) || any && self.may_change(t))
                    .map(|t| self.syms[t].name.clone()).chain(part(&keys).or_else(|| any.then(|| parts.first().map(|k| last_name(k))).flatten())).collect();
                for n in names {
                    if let Some(&(_, _, l)) = self.walk.node(e) { self.line = l; }
                    self.err_site(e.span, "EFFECT_WRITES_OWN_SOURCE", "C-3", format!("the effect's cleanup writes {n}, which its compute half reads: the cleanup runs each time {n} changes, so the write undoes the change, or makes another — write {n} from the event that changes it; to reset it when the region ends, use an effect that does not read it, `effect () {{ return () => {{ … }} }}`"));
                }
            }
            let keys = &effects[i].0;
            let any = keys.contains(super::held::ANY_WRITE);
            let mut by = None;
            // Local bodies give a more specific message at the declaration.
            let mut reported = HashSet::new();
            let mut seen = HashSet::new();
            let mut stack = vec![i];
            while let Some(j) = stack.pop() {
                if !seen.insert(j) { continue; }
                let (facts, scope, _, me, arrow) = &runs[j];
                if any && by.is_none() { by = self.unfollowed(j, *scope); }
                stack.extend(&effects[j].1);
                for w in &facts.writes {
                    if let Some(t) = src(self, *scope, &w.name).filter(|t| read.contains(t) && self.runs.source_key(*t).is_some_and(|k| keys.contains(k))) {
                        reported.insert(t);
                        if j != i {
                            let n = &self.syms[t].name;
                            match (me, arrow) {
                                (Some(a), _) => {
                                    self.line = self.syms[*a].line;
                                    self.err("EFFECT_WRITES_OWN_SOURCE", "C-3", format!("the apply block calls {}, which writes {} read by its compute half", self.syms[*a].name, n));
                                }
                                // 2026-12-17: a callback the apply makes (`onSettled`, `onFlush`, a closure it calls) is where
                                // the write is, not the source it writes
                                (None, Some(f)) => {
                                    // SAFETY: a closure of the program, alive while it is checked
                                    let f = unsafe { &**f };
                                    let line = self.walk.node(f).map_or(self.syms[t].line, |&(_, _, l)| l);
                                    self.line = line;
                                    self.err_site(f.span, "EFFECT_WRITES_OWN_SOURCE", "C-3", format!("the apply block makes a callback that writes {n}, which its compute half reads: the callback runs after the apply, and its write runs the effect again — write {n} from the event that changes it (to keep it in a range, clamp it there, `{n} := v => v > 10 ? 10 : v`), or derive what you show as an equation (`shown = {n} > 10 ? 10 : {n}`)"));
                                }
                                (None, None) => {
                                    self.line = self.syms[t].line;
                                    self.err("EFFECT_WRITES_OWN_SOURCE", "C-3", format!("the apply block calls a callback, which writes {} read by its compute half", n));
                                }
                            }
                        }
                    }
                }
            }
            for id in ordered {
                if reported.contains(&id) { continue; }
                if self.runs.source_key(id).is_some_and(|key| keys.contains(key)) {
                    self.line = self.syms[id].line;
                    self.err("EFFECT_WRITES_OWN_SOURCE", "C-3", format!("the apply block calls an action which writes {} read by its compute half", self.syms[id].name));
                } else if any && self.may_change(id) {
                    self.line = line;
                    self.err("EFFECT_WRITES_OWN_SOURCE", "C-3", unknown_write(&self.syms[id].name, by.as_ref()));
                }
            }
            if let Some(n) = part(keys) {
                self.line = line;
                self.err("EFFECT_WRITES_OWN_SOURCE", "C-3", format!("the apply block calls a function that writes {n}, a source its compute half reads: the write runs the effect again — write {n} from the event that changes it, or derive what you show as an equation"));
            } else if any {
                if let Some(k) = parts.first() { let n = last_name(k); self.line = line; self.err("EFFECT_WRITES_OWN_SOURCE", "C-3", unknown_write(&n, by.as_ref())); }
            }
        }
        self.sharing.boundary(true);
        // what calling it holds: an action that awaits, an inline action that does, or a call of either, to a fixpoint
        // (2026-12-18) the inferences share their results between two marks: a mark changes what they read
        let mut more = true;
        while more {
            more = false;
            for (f, env, action, me, arrow) in &runs {
                let marked = if let Some(me) = me { self.syms[*me].awaits } else if let Some(a) = arrow { self.runs.awaiting_arrows.contains(a) } else { true };
                if marked { continue; }
                if !((*action && f.awaits) || f.inline || f.calls.iter().any(|c| self.awaits_at(c.f, *env) || self.invoked_awaits(c, *env))) { continue; }
                if let Some(me) = me { self.syms.edit(*me).awaits = true; } else { self.runs.awaiting_arrows.insert(arrow.unwrap()); }
                self.sharing.freeze(true);
                more = true;
            }
        }
        // the marks are settled: the rest of the pass changes nothing an inference reads, and keeps sharing
        // the sources an action's parameter is written to, through the actions it hands it to
        let mut passes: IndexMap<SId, Vec<(usize, SId, Vec<String>, u32)>> = IndexMap::new();
        let add_pass = |passes: &mut IndexMap<SId, Vec<(usize, SId, Vec<String>, u32)>>, a: SId, p: (usize, SId, Vec<String>, u32)| -> bool {
            let ps = passes.entry(a).or_default();
            if ps.iter().any(|q| q.0 == p.0 && q.1 == p.1 && q.2 == p.2 && q.3 == p.3) { return false; }
            ps.push(p);
            true
        };
        for (&a, &i) in &action_run {
            let (f, env, ..) = &runs[i];
            for p in &f.passes {
                if let Some(t) = src(self, *env, &p.name) { add_pass(&mut passes, a, (p.ix, t, p.path.clone(), p.line)); }
            }
        }
        let mut more = true;
        while more {
            more = false;
            for (&a, &i) in &action_run {
                let (f, env, ..) = &runs[i];
                for c in &f.calls {
                    let Some(b) = self.syms.callee_action(c.f, *env) else { continue };
                    // by index: what is added here may be `b`'s own; and only what a call hands on is copied
                    for at in 0..passes.get(&b).map_or(0, Vec::len) {
                        let handed = c.params.get(passes[&b][at].0).map(Vec::as_slice).unwrap_or(&[]);
                        if handed.is_empty() { continue; }
                        let p = passes[&b][at].clone();
                        for &ix in handed {
                            if add_pass(&mut passes, a, (ix, p.1, p.2.clone(), p.3)) { more = true; }
                        }
                    }
                }
            }
        }
        // AC-1e (2026-12-21) through an equation or a `fn`: what it said before the `await` was computed from the source
        for (f, env, ..) in &runs {
            let mut told: HashSet<SId> = HashSet::new();
            for b in &f.behind {
                let Some(t) = src(self, *env, &b.name) else { continue };
                let through = b.reads.iter().find(|(k, path, to)| self.syms.plain_reads(&vec![(k.clone(), path.clone(), 0), (format!("(){k}"), vec![], 0)], *env).iter().any(|(s, p, _)| *s == t && overlaps_path(p, to)));
                let Some((via, ..)) = through.filter(|_| told.insert(t)) else { continue };
                let n = &b.name;
                self.line = b.line as i64;
                self.err_site(b.span, "STALE_WRITE_BACK", "AC-1e", format!("{n} := … after an `await` takes {via} as it was before that `await`, and {via} is computed from {n}: whatever changed {n} in between (another action, a reload) is overwritten — start from {n} as it stands at the write and name only what you change (`{n} := v => …`, W-6); an id read before finds a row"));
            }
        }
        // (source, name, path, line, span, statement, through, beside a plain read)
        let mut rmws: Vec<(SId, String, Vec<String>, u32, Span, *const (), Option<String>, bool)> = vec![];
        for (f, env, ..) in &runs {
            for w in &f.rmw {
                if let Some(t) = src(self, *env, &w.name) { rmws.push((t, w.name.clone(), w.path.clone(), w.line, w.span, w.stmt.cast(), None, false)); }
            }
            for c in &f.calls {
                let Some(b) = self.syms.callee_action(c.f, *env) else { continue };
                for p in passes.get(&b).into_iter().flatten() {
                    if c.reads.get(p.0).is_some_and(|rs| rs.iter().any(|(k, path)| src(self, *env, k) == Some(p.1) && overlaps_path(path, &p.2))) && !rmws.iter().any(|m| m.5 == c.site && m.0 == p.1) {
                        rmws.push((p.1, self.syms[p.1].name.clone(), p.2.clone(), c.line, c.span, c.site, Some(self.syms[b].name.clone()), false));
                    }
                }
            }
        }
        // a functional write counts right, and what the same change read plainly beside it does not: a value computed from
        // that read may not leave the change (given to an action, awaited, stored), where a second click's would be the same
        // SAFETY: the facts hold expressions of the program this checker borrows
        let applies = |c: &Self, env: EId, w: &RunWrite| { let e = unsafe { &*w.value }; matches!(e.k, ExprKind::Fn { .. }) || c.fn_valued(e, env) };
        // what an action writes before it awaits, found once for each (`first_writes`)
        let mut firsts: HashMap<SId, Vec<(SId, &RunWrite, EId)>> = HashMap::new();
        for (f, env, ..) in &runs {
            let mut left: Vec<(*const Stmt, SId, Vec<String>, u32)> = vec![];
            for (stmt, from) in &f.kept { for (t, p, ep) in self.syms.plain_reads(from, *env) { left.push((*stmt, t, p, ep)); } }
            for c in &f.calls {
                if c.awaited || self.leaves_run(c.f, *env) { for from in &c.from { for (t, p, ep) in self.syms.plain_reads(from, *env) { left.push((std::ptr::null(), t, p, ep)); } } }
            }
            if left.is_empty() { continue; }
            let stale = |t: SId, w: &RunWrite, stmt: Option<*const Stmt>, ep: u32| left.iter().any(|(s, u, p, e)| Some(*s) != stmt && *u == t && *e == ep && overlaps_path(p, &w.path));
            for w in &f.writes {
                let Some(t) = src(self, *env, &w.name).filter(|_| applies(self, *env, w)) else { continue };
                if stale(t, w, Some(w.stmt), w.epoch) && !rmws.iter().any(|m| m.5 == w.stmt.cast()) { rmws.push((t, w.name.clone(), w.path.clone(), w.line, w.span, w.stmt.cast(), None, true)); }
            }
            for c in &f.calls {
                let Some(b) = self.syms.callee_action(c.f, *env) else { continue };
                let first = &*firsts.entry(b).or_insert_with(|| { let mut out = vec![]; first_writes(self, &runs, &action_run, b, &mut HashSet::new(), &mut out); out });
                for &(t, w, at) in first {
                    if applies(self, at, w) && stale(t, w, None, c.epoch) && !rmws.iter().any(|m| m.5 == c.site && m.0 == t) {
                        rmws.push((t, self.syms[t].name.clone(), w.path.clone(), c.line, c.span, c.site, Some(self.syms[b].name.clone()), true));
                    }
                }
            }
        }
        // Resolve the called value where it was used, including a block-local
        // alias or a known field. Do not descend into callbacks it returns.
        fn targets(c: &Checker, call: &crate::infer::RunCall, at: EId) -> Vec<SId> {
            // SAFETY: these are call expressions in the current module's AST.
            let f = unsafe { &*call.f };
            c.leaves(f, c.walk.own_env(f, at), &[]).into_iter().filter_map(|l| match &l.e.k {
                ExprKind::Id(n) if l.rest.is_empty() => c.lookup(l.env, n).filter(|s| matches!(c.syms[*s].kind, SymKind::Action | SymKind::Fn)),
                _ => None,
            }).collect()
        }
        // … and those an action makes before it awaits
        fn first_writes<'r>(c: &Checker, runs: &'r [LostRun], action_run: &IndexMap<SId, usize>, a: SId, seen: &mut HashSet<SId>, out: &mut Vec<(SId, &'r RunWrite, EId)>) {
            let Some(&i) = action_run.get(&a) else { return };
            if !seen.insert(a) { return; }
            let (f, env, ..) = &runs[i];
            for w in f.writes.iter().filter(|w| w.epoch == 0) {
                if let Some(t) = c.lookup(*env, &w.name).filter(|t| c.syms[*t].kind == SymKind::Source) { out.push((t, w, *env)); }
            }
            for call in f.calls.iter().filter(|x| x.epoch == 0) { for b in targets(c, call, *env) { first_writes(c, runs, action_run, b, seen, out); } }
        }
        let mut held: IndexMap<SId, Vec<&RunWrite>> = IndexMap::new();
        // callbacks a JS host is given together may run in one change: one that launches an action that awaits holds the
        // writes of the others (AC-1h, host callbacks)
        let groups = self.runs.host_groups.clone();
        for g in &groups {
            let launching: Vec<bool> = g.iter().map(|&(e, env)| self.value_of(unsafe { &*e }, env).awaits || (matches!(unsafe { &*e }.k, ExprKind::Fn { .. }) && self.runs.awaiting_arrows.contains(&e))).collect();
            let n = launching.iter().filter(|x| **x).count();
            if n == 0 { continue; }
            for (i, &(e, env)) in g.iter().enumerate() {
                if n == 1 && launching[i] { continue; }
                let mut out: Vec<(SId, &RunWrite)> = vec![];
                self.syms.given_writes(&runs, &action_run, e, env, &mut out);
                for (t, w) in out { held.entry(t).or_default().push(w); }
            }
        }
        // G6: a run that writes a source a pending equation reads holds all its writes until the equation settles
        let pend = self.pending_sources();
        let mut held_by: HashMap<*const Stmt, (String, String, u32)> = HashMap::new();
        // `tail`: held only when two runs overlap
        let (mut joined, mut tail) = (HashSet::new(), HashSet::<*const Stmt>::new());
        let mut firm: HashSet<*const Stmt> = held.values().flatten().map(|w| w.stmt).collect();
        // the sources a call of an action writes or guesses in its caller's change: what two overlapping callers share. A write
        // of an `onFlush` is none (it lands at once), nor is `affects`
        let pending_of: Vec<_> = runs.iter().map(|(f, env, ..)| f.writes.iter().find_map(|w| src(self, *env, &w.name).and_then(|t| pend.get(&t)).and_then(|ps| ps.iter().find(|(p, _)| overlaps_path(p, &w.path))).map(|(_, eq)| (w.name.clone(), eq.clone(), w.line)))).collect();
        let mut changes = self.run_changes(&runs, &action_run, pending_of);
        for (a, all) in std::mem::take(&mut changes.joins) { self.syms.edit(a).joins = all; }
        for a in std::mem::take(&mut changes.strays) { self.syms.edit(a).strays = true; }
        // the writes an action called in a larger change makes last, with that change
        let mut within_by: HashMap<*const Stmt, (String, larger::Larger)> = HashMap::new();
        let mut known = super::crossing::Known::new(&runs);
        known.bodies = self.runs.by_body();
        // the places those writes that compute from the value they replace write, and each run's of them, for whoever holds it
        let local: Vec<crate::places::Place> = { let at = super::crossing::Reach { c: self, runs: &runs, known: &known }; rmws.iter().map(|m| std::iter::once(at.key(m.0)).chain(m.2.iter().cloned()).collect()).collect() };
        known.own_counts = runs.iter().map(|(f, ..)| rmws.iter().zip(&local).filter(|(w, _)| !w.7 && (f.writes.iter().any(|x| w.5 == x.stmt.cast()) || f.calls.iter().any(|c| c.site == w.5))).map(|(_, p)| p.clone()).collect()).collect();
        let (mut holders, mut holding) = (vec![], vec![]);
        for (i, (f, env, action, me, _)) in runs.iter().enumerate() {
            let (pending_w, up) = (&changes.pending[i], changes.within.get(&i));
            let launches = changes.starts[i] || up.is_some_and(|u| u.firm);
            let written = |c: &crate::infer::RunCall| {
                let mut out = vec![];
                if let Some(b) = self.syms.callee_action(c.f, *env).filter(|b| !self.syms[*b].awaits) { all_writes(&self.syms, &runs, &action_run, b, &mut HashSet::new(), &mut out); }
                out
            };
            // (2026-12-22) an action that guesses or writes before its last `await`: two runs that overlap share that source,
            // so they are one change, and what the first writes after its work waits for the second's
            let joins = *action && !launches && pending_w.is_none() && !changes.shares[i].is_empty();
            if joins { joined.insert(std::ptr::from_ref(f)); }
            else if let Some(up) = up.filter(|_| !changes.starts[i] && pending_w.is_none()) {
                let name = me.map_or("This `action { … }`".to_string(), |s| format!("{}(…)", self.syms[s].name));
                for w in f.writes.iter().filter(|w| w.epoch >= f.epochs) { within_by.insert(w.stmt, (name.clone(), up.clone())); }
            }
            let joins = joins || up.is_some() && !launches;
            let ws: &[RunWrite] = if launches || pending_w.is_some() || joins { &f.writes } else if *action { &f.held } else { &[] };
            for w in ws {
                if let Some(t) = src(self, *env, &w.name) {
                    if !launches { if let Some(p) = pending_w { held_by.insert(w.stmt, p.clone()); } }
                    if joins && w.epoch >= f.epochs { tail.insert(w.stmt); } else { firm.insert(w.stmt); }
                    held.entry(t).or_default().push(w);
                }
            }
            for c in &f.calls {
                if !(launches || joins || (*action && c.epoch < f.epochs)) { continue; }
                if joins && c.epoch >= f.epochs { tail.insert(c.site.cast()); }
                for (t, w) in written(c) {
                    if joins && c.epoch >= f.epochs { tail.insert(w.stmt); } else { firm.insert(w.stmt); }
                    held.entry(t).or_default().push(w);
                }
                super::crossing::Reach { c: self, runs: &runs, known: &known }.holds(&runs[i], c, false, &mut holders, &mut holding);
            }
            for &c in &changes.outlasted[i] { super::crossing::Reach { c: self, runs: &runs, known: &known }.holds(&runs[i], &f.calls[c], true, &mut holders, &mut holding); }
        }
        tail.retain(|s| !firm.contains(s));
        let line0 = self.line;
        let mut holds: Vec<crate::places::Place> = vec![];
        let open = {
            let at = super::crossing::Reach { c: self, runs: &runs, known: &known };
            for (t, ws) in &held { for w in ws { holds.push(std::iter::once(at.key(*t)).chain(w.path.iter().cloned()).collect()); } }
            at.cross(holding, &mut vec![], Some(&mut holders))
        };
        known.keep(open);
        known.held = crate::places::places(holds.into_iter().chain(holders.iter().map(|h| h.p.clone())));
        known.holders = holders;
        let mut out = vec![];
        super::crossing::Reach { c: self, runs: &runs, known: &known }.counted_elsewhere(&local, &self.runs.used, line0, &mut out);
        self.crossed(out);
        let mut work = vec![];
        // AC-1d. Resolve each call in its lexical scope once. Only writes
        // before the callee suspends can precede the caller's next statement.
        for (facts, env, ..) in &runs {
            if facts.after_calls.is_empty() && !facts.calls.iter().any(|c| !c.before.is_empty() || !c.prior.is_empty()) { continue; }
            let mut told: HashSet<(*const (), String)> = HashSet::new();
            let key = |c: &Self, t: SId| super::crossing::Reach { c, runs: &runs, known: &known }.key(t);
            let mut writes = vec![];
            let mut reads = vec![];
            for call in &facts.calls {
                let mut todo = targets(self, call, *env);
                let mut ws = vec![];
                for &a in &todo { first_writes(self, &runs, &action_run, a, &mut HashSet::new(), &mut ws); }
                writes.push(ws);
                let mut rs = vec![];
                let mut visited = HashSet::new();
                while let Some(a) = todo.pop() {
                    if !visited.insert(a) { continue; }
                    if let Some(&i) = action_run.get(&a) {
                        let (body, at, ..) = &runs[i];
                        for (n, path, latest, _) in &body.reads {
                            if let Some(t) = src(self, *at, n) { rs.push((t, path.clone(), *latest)); }
                        }
                        for c in &body.calls { todo.extend(targets(self, c, *at)); }
                    } else if let Some((tail, at)) = self.syms[a].fn_tail {
                        for (t, path, _) in self.syms.plain_reads(&crate::infer::plain_uses(tail), at) { rs.push((t, path, false)); }
                        for (t, path, _) in self.syms.plain_reads(&crate::infer::latest_uses(tail), at) { rs.push((t, path, true)); }
                    }
                }
                reads.push(rs);
            }
            let writer = |prior: &[usize], t, p: &[String]| prior.iter().copied().find(|&i| writes[i].iter().any(|(s, w, _)| *s == t && overlaps_path(&w.path, p)));
            for crate::infer::AfterCall { name: n, path, latest, line, span, prior, site, .. } in &facts.after_calls {
                let Some(t) = src(self, *env, n) else { continue };
                let Some(i) = writer(prior, t, path) else { continue };
                let by = show(unsafe { &*facts.calls[i].f });
                told.insert((*site, key(self, t)));
                let read = if *latest { "latest " } else { "" };
                self.line = *line as i64;
                self.err_site(*span, "STALE_OWN_READ", "AC-1d", format!("{read}{n} misses the write made by {by}(…) in this change. Compute the replacement once and pass it to {by}, then use that same local here."));
            }
            for (call, rs) in facts.calls.iter().zip(reads) {
                let mut said = HashSet::new();
                for (t, path, latest) in rs {
                    let n = &self.syms[t].name;
                    let direct = src(self, *env, n) == Some(t) && call.before.get(n).is_some_and(|ws| ws.iter().any(|w| overlaps_path(w, &path)));
                    if (!direct && writer(&call.prior, t, &path).is_none()) || !said.insert(t) { continue; }
                    let by = show(unsafe { &*call.f });
                    told.insert((call.site, key(self, t)));
                    let read = if latest { "latest " } else { "" };
                    self.line = call.line as i64;
                    self.err_site(call.span, "STALE_OWN_READ", "AC-1d", format!("{by}(…) reads {read}{n} after this change wrote {n}. Pass the replacement as an argument or read before the write."));
                }
            }
            let mut out = vec![];
            super::crossing::Reach { c: self, runs: &runs, known: &known }.reads_after_writes(facts, *env, &mut told, &mut work, &mut out);
            self.crossed(out);
        }
        let (mut out, at) = (vec![], super::crossing::Reach { c: self, runs: &runs, known: &known });
        for (facts, env, ..) in &runs { at.values_given(facts, *env, &mut work); }
        for (facts, env, ..) in &runs { at.given_beside(facts, *env, &|s, key| rmws.iter().any(|m| m.7 && m.5 == s && at.key(m.0) == key), &mut work); }
        let open = at.cross(work, &mut out, None);
        known.keep(open);
        self.crossed(out);
        self.line = line0;
        // AC-1h, two sources: `m := n + 1; n := 2` in a change that is held. The run computes what it stores in `m` from a
        // plain read of `n`, and moves `n` in the same change: until that change lands the read sees the committed `n`, so a
        // second run computes `m` from the value the first one already moved on from.
        for (i, (f, env, ..)) in runs.iter().enumerate() {
            let launches = changes.starts[i] || changes.within.contains_key(&i);
            for &(a, z) in &f.together {
                for (i, j) in [(a, z), (z, a)] {
                    let (m, n) = (&f.events[i], &f.events[j]);
                    let Some(mw) = m.w.as_ref().filter(|w| src(self, *env, &w.name).is_some()) else { continue };
                    let nc = n.c.map(|c| &f.calls[c]);
                    if Some(mw.stmt.cast()) == n.w.as_ref().map(|w| w.stmt.cast()).or(nc.map(|c| c.site)) { continue; }
                    let b = nc.and_then(|c| self.syms.callee_action(c.f, *env));
                    let own: Vec<(SId, &RunWrite, EId)> = n.w.iter().filter_map(|w| src(self, *env, &w.name).map(|t| (t, w, *env))).collect();
                    let moved: &[(SId, &RunWrite, EId)] = match b {
                        Some(b) if n.w.is_none() => &*firsts.entry(b).or_insert_with(|| { let mut out = vec![]; first_writes(self, &runs, &action_run, b, &mut HashSet::new(), &mut out); out }),
                        _ => &own,
                    };
                    // what the write's value read, found when it is first asked
                    let mut read: Option<Vec<(SId, Vec<String>, u32)>> = None;
                    for &(t, w, _) in moved {
                        if rmws.iter().any(|x| x.5 == mw.stmt.cast() && x.0 == t) { continue; }
                        // said below, at the functional write
                        if rmws.iter().any(|x| x.7 && x.0 == t && (x.5 == w.stmt.cast() || nc.is_some_and(|c| c.site == x.5)) && held.get(&t).is_some_and(|hs| hs.iter().any(|h| overlaps_path(&h.path, &x.2)))) { continue; }
                        // held together: on one path, with a later `await` of it, a launch or a pending equation holding them both
                        if !(launches || f.waited.contains(&(a, z)) || held_by.contains_key(&mw.stmt) || mw.epoch > 0 && joined.contains(&std::ptr::from_ref(f))) { continue; }
                        if !read.get_or_insert_with(|| self.syms.plain_reads(&m.from, *env)).iter().any(|(u, p, ep)| *u == t && *ep == mw.epoch && overlaps_path(p, &w.path)) { continue; }
                        // STALE_OWN_READ (AC-1d) says it
                        let value = unsafe { &*mw.value };
                        if j < i && n.w.is_some() && !matches!(value.k, ExprKind::Fn { .. }) && crate::infer::plain_uses(value).iter().any(|(k, p, _)| *k == w.name && overlaps_path(p, &w.path)) { continue; }
                        self.line = mw.line as i64;
                        let (me, t) = (&mw.name, self.syms[t].name.clone());
                        let who = match b { Some(b) => format!("{}(…)", self.syms[b].name), None => "the same run".into() };
                        self.err_site(mw.span, "LOST_UPDATE", "AC-1h", format!("{me} := … is computed from {t} as this run reads it, and {who} writes {t} (line {}), which is held with the rest of the change until its work ends (AC-1): a second run in between (a second click) reads the committed {t}, not the value this one moved it to, and stores the same {me} again — read it as `latest {t}` (R-12), the value the held write moves it toward", w.line));
                    }
                }
            }
        }
        // 2026-12-16, advice (`earlyWrites` in `ref/src/check.ts`): a plain write an action holds while its work runs. A
        // declared `action` says its body is one change (AC-1), and a write before an `await` in it lands only when the body
        // ends — often not what a `busy := true`, an `error := ""` or an `open := false` was for. Never an error: a write
        // that must land with the rest is what an action is for. An inferred action's own writes are HELD_WRITE (AC-1c); one
        // a pending equation awaits on (`id := 2`, then its prefetch) starts the work, and one the run guesses too shows at
        // once: both are left alone.
        let never = self.never_shown();
        for (f, env, action, ..) in &runs {
            let mut told: HashSet<SId> = f.guessed.iter().filter_map(|g| src(self, *env, &g.name)).collect();
            // what starts work that awaits, in the same change
            let mut launch: HashMap<usize, String> = HashMap::new();
            if !f.inferred {
                let launcher: Vec<Option<String>> = f.events.iter().map(|e| {
                    if e.inline { return Some("an inline `action` that awaits".into()); }
                    let c = &f.calls[e.c?];
                    if c.awaited { return None; }
                    let name = show(unsafe { &*c.f });
                    if self.awaits_at(c.f, *env) || self.invoked_awaits(c, *env) { return Some(format!("{name}(…), an action that awaits")); }
                    self.may_await(&runs, &action_run, c.f, *env, &mut HashSet::new()).then(|| format!("{name}(…), which starts an action that awaits where this component is used"))
                }).collect();
                for &(a, b) in &f.together {
                    if let Some(by) = &launcher[b] { launch.entry(a).or_insert_with(|| by.clone()); }
                    if let Some(by) = &launcher[a] { launch.entry(b).or_insert_with(|| by.clone()); }
                }
            }
            for (ix, ev) in f.events.iter().enumerate() {
                if ev.inline { continue; }
                let waits = ev.held && *action && !f.inferred;
                let call = ev.c.map(|c| &f.calls[c]);
                let by = launch.get(&ix).filter(|_| ev.w.as_ref().map_or_else(|| call.unwrap().epoch, |w| w.epoch) == 0);
                if !waits && by.is_none() { continue; }
                let b = call.and_then(|c| self.syms.callee_action(c.f, *env));
                let mut ws: Vec<(SId, &RunWrite)> = vec![];
                if let Some(w) = &ev.w { if let Some(t) = src(self, *env, &w.name) { ws.push((t, w)); } }
                else if let Some(b) = b { if !self.syms[b].awaits { all_writes(&self.syms, &runs, &action_run, b, &mut HashSet::new(), &mut ws); } }
                // what the parent writes when this component tells it
                else { self.prop_writes(&runs, &action_run, call.unwrap().f, *env, &mut HashSet::new(), &mut ws); }
                for (t, w) in ws {
                    if told.contains(&t) || never.contains(&t) || self.shown_live(t) || pend.get(&t).is_some_and(|ps| ps.iter().any(|(p, _)| overlaps_path(p, &w.path))) { continue; }
                    told.insert(t);
                    let n = &self.syms[t].name;
                    let f = call.filter(|_| b.is_none()).map(|c| show(unsafe { &*c.f }));
                    let what = match (b, &f) { (Some(b), _) => format!("{}(…) writes {n}", self.syms[b].name), (_, Some(f)) => format!("{f}(…) writes {n} where this component is used, and"), _ => format!("{n} := …") };
                    let when = if waits { "comes before an `await` in this action, so it shows".to_string() } else { format!("is in one change with {}, so it shows", by.unwrap()) };
                    let fix = match &f {
                        Some(f) => format!("To show it now and keep it, `onFlush(() => {{ {f}(…) }})` (EF-8); if it is meant to land with the result, call it after the last `await`."),
                        None => format!("To show it now and keep it, `onFlush(() => {{ {n} := … }})` (EF-8); to show it now while the work runs, add `guess {n} := …` beside it (AC-3), and this write is what stays; if it is meant to land with the result, write it after the last `await`, beside what it waits for."),
                    };
                    let msg = format!("{what} {when} only when that work ends (AC-1), however long it takes. {fix}");
                    let (line, span) = ev.w.as_ref().map(|w| (w.line, w.span)).unwrap_or_else(|| call.map(|c| (c.line, c.span)).unwrap());
                    self.report.advise(span, line as i64, "WRITE_BEFORE_AWAIT", "AC-1c", msg);
                }
            }
        }
        self.started_together(&runs, &action_run);
        // A record memo and a record provision each publish one value.
        // Warn only for a held write and an independently written source.
        let plain: HashSet<_> = runs.iter().flat_map(|(f, env, ..)| f.writes.iter().filter_map(|w| src(self, *env, &w.name))).filter(|t| !held.contains_key(t)).collect();
        if !held.is_empty() && !plain.is_empty() {
            let equations = self.syms.all().filter_map(|s| {
                let (e, env) = s.expr?;
                (s.eq_decl.is_some() && self.calls.fn_of(s.region).is_none()).then(|| (s.name.clone(), e, env, s.line, false))
            });
            let providers = self.walk.provisions().iter().filter(|p| !p.dflt).map(|p| (format!("provide {}", key_name(&p.key)), p.e, p.env, p.line, true));
            // plain_uses includes snapshots for stale-read inference. A
            // peek adds no tracking edge, so omit ambiguous candidates.
            let tracked = |e: &Expr| {
                let mut peeks = vec![];
                crate::reads::peeks_in(Node::E(e), &mut peeks);
                peeks.is_empty()
            };
            for (name, e, env, line, provider) in equations.chain(providers) {
                if !matches!(e.k, ExprKind::Rec(_) | ExprKind::Arr(_) | ExprKind::Tpl(_) | ExprKind::Bin { .. }) || !tracked(e) { continue; }
                let mut inputs = vec![];
                for (k, path, _) in crate::infer::plain_uses(e) {
                    let Some(t) = self.lookup(env, &k) else { continue };
                    match self.syms[t].kind {
                        SymKind::Source => inputs.push((t, path)),
                        SymKind::Props if !path.is_empty() => {
                            for app in self.walk.apps().iter().filter(|a| a.comp == self.syms[t].region) {
                                for (_, v, at) in app.passed.iter().filter(|a| a.0 == path[0] && tracked(a.1)) {
                                    for (id, p, _) in self.syms.plain_reads(&crate::infer::plain_uses(v), *at) { inputs.push((id, p)); }
                                }
                            }
                        }
                        _ => {}
                    }
                }
                let Some((a, _)) = inputs.iter().find(|(t,p)| held.get(t).is_some_and(|ws| ws.iter().any(|w| overlaps_path(p, &w.path)))) else { continue };
                let Some((b, _)) = inputs.iter().find(|(t,_)| plain.contains(t)) else { continue };
                let (a,b) = (&self.syms[*a].name, &self.syms[*b].name);
                let fix = if provider { "Provide them in separate contexts" } else { "Remove an unused equation or compute the fields separately" };
                self.report.advise(e.span, line, "COUPLED_WRITES", "E-3", format!("`{name}` reads both {a} and {b}. While a write to {a} waits, an independent write to {b} can wait too, even if nobody reads `{name}`. {fix} if {b} should show immediately."));
            }
        }
        self.list_identity();
        self.record_keys();
        self.kept_identity();
        self.refresh_too_early();
        self.props_after_await();
        self.draft_identity();
        for ((t, n, path, line, span, site, via, beside), at) in rmws.iter().zip(&local) {
            // beside a functional write, what waits only for an overlapping run counts in that run: another one hands on what was shown
            let Some(by) = held.get(t).and_then(|hs| hs.iter().find(|h| overlaps_path(&h.path, path) && (!beside || !tail.contains(&h.stmt) || tail.contains(&site.cast())))) else {
                if *beside || via.is_some() { continue; }
                let Some(h) = known.holders.iter().find(|h| known.forms(&h.p).iter().any(|q| crate::places::meets(q, at))) else { continue };
                self.line = *line as i64;
                self.err_site(*span, "LOST_UPDATE", "AC-1h", format!("{} on line {}, inside a change that ends later, and that writes {n}: the write waits until the change ends (AC-1). Another update can read the old value and overwrite it. Use `{n} := v => …` and compute the next value from v (W-6).", h.who, h.line));
                continue;
            };
            let msg = if *beside {
                let why = match held_by.get(&by.stmt) { Some((_, eq, _)) => format!("the run's writes are held until {eq} settles"), None => format!("an action holds a write to {n} until its work ends (line {})", by.line) };
                let write = match via { Some(a) => format!("{a}(…) writes {n} := … as a function of {n}"), None => format!("{n} := … is a function of {n}") };
                format!("{write} as it stands at the write, but a value this run hands on was computed from a plain read of {n}, and {why}: while it is held, that read sees the committed value, so a second click computes the same one again (two items given one id) — read it as `latest {n}` (R-12), the value the held write moves it toward, or read it inside the function")
            } else if let Some(via) = via {
                format!("{via}(…) is given a value computed from {n} as this run reads it, and writes it to {n}; but an action holds a write to {n} until its work ends (line {}): while it is held, the read sees the committed value, so this write drops the held one — a lost update when the two overlap (a second click, another action). Hand {via} the change, not the new value: a function it applies with `{n} := f` (W-6)", by.line)
            } else if let Some((s, eq, sl)) = held_by.get(&by.stmt) {
                format!("A second click can overwrite the first change to {n}. Writing {s} on line {sl} starts {} {eq}, so {n} can still show its old value. Use `{n} := v => …` and compute the next value from v (W-6).", if eq.contains("{await …}") { "the view read" } else { "the pending equation" })
            } else if let Some((a, l)) = within_by.get(&by.stmt) {
                format!("{a} runs inside a larger change: {} starts it on line {}, and that change ends later than this. So the write to {n} on line {} can wait, and the next run reads the old value and overwrites it. Use `{n} := v => …` and compute the next value from v (W-6).", l.by, l.line, by.line)
            } else if tail.contains(&by.stmt) {
                format!("Two runs of an action that overlap land together when it guesses or writes before its `await` (AC-1), so the write to {n} on line {} can wait for another run, and the next one reads the old value and overwrites it. Use `{n} := v => …` and compute the next value from v (W-6).", by.line)
            } else {
                format!("An action holds a write to {n} on line {}. Another update can read the old value and overwrite that change. Use `{n} := v => …` and compute the next value from v (W-6).", by.line)
            };
            self.line = *line as i64;
            self.err_site(*span, "LOST_UPDATE", "AC-1h", msg);
        }
        // obligations: a run some read-modify-write overlaps calls what it was given; what is given there may not await
        let mut cx = ObligeCx { runs: &runs, action_run: &action_run, nowait_at: IndexMap::new(), seen: HashSet::new(), seen_actions: HashSet::new(), capture: None };
        for (f, env, ..) in &runs {
            let Some(w) = f.writes.iter().find(|w| src(self, *env, &w.name).is_some_and(|t| rmws.iter().any(|m| m.0 == t && overlaps_path(&m.2, &w.path)))) else { continue };
            let why = format!("this run writes {} (line {}), which a read-modify-write also writes", w.name, w.line);
            for c in &f.calls {
                if self.awaits_at(c.f, *env) { continue; }
                let what = show(unsafe { &*c.f });
                self.oblige(&mut cx, c.f, *env, c.line as i64, &what, &why, &[]);
            }
        }
        // an imported action's obligations, at this module's calls
        for (f, env, ..) in &runs {
            for c in &f.calls {
                let Some(b) = self.syms.callee_action(c.f, *env) else { continue };
                if self.syms[b].nowait.is_empty() || action_run.contains_key(&b) { continue; }
                let name = self.syms[b].name.clone();
                for ix in self.syms[b].nowait.clone() {
                    let Some(&arg) = c.args.get(ix) else { continue };
                    let (what, why) = (format!("{name}(…)'s argument {}", ix + 1), format!("{name} calls it in a run whose writes may be held (its signature: `nowait`)"));
                    self.oblige(&mut cx, arg, *env, c.line as i64, &what, &why, &[]);
                }
            }
        }
        // a component's obligations, where it is applied
        for a in self.walk.apps() {
            if let Some(sig) = &self.regions[a.comp].sig {
                self.runs.nowait_needed.extend(sig.nowait.iter().map(|p| (a.comp, p.clone(), a.line)));
            }
        }
        let mut visited = HashSet::new();
        let mut i = 0;
        while i < self.runs.nowait_needed.len() {
            let (site, path, line) = self.runs.nowait_needed[i].clone();
            i += 1;
            if !visited.insert((site, path.clone())) { continue; }
            let Some((key, pick)) = path.split_first() else { continue };
            if !key.is_empty() {
                // a context's member: the provision above the reader
                let what = std::iter::once(key.split('#').last().unwrap()).chain(pick.iter().map(String::as_str)).collect::<Vec<_>>().join(".");
                let why = "a reader calls it in a run whose writes a read-modify-write overlaps";
                if let Some(provider) = self.regions.provider_of(site, key) {
                    if self.regions[provider].sig.as_ref().is_some_and(|s| s.provided_awaits.iter().any(|p| matches_action_path(p, &path))) {
                        self.line = line;
                        self.err("LOST_UPDATE", "AC-1h", format!("{what} is provided an action that awaits by the component around it, but {why}: launching it holds those writes until its work ends (AC-1), and while they are held a read sees the committed value — the read-modify-write drops them (a lost update). Provide an action that does not await here, or write functionally there (`x := v => …`, W-6)"));
                    }
                    let ps: Vec<(*const Expr, EId)> = self.walk.provisions().iter().filter(|p| p.key == *key && self.reg(p.env) == provider).map(|p| (p.e as *const Expr, p.env)).collect();
                    for (e, env) in ps { self.oblige(&mut cx, e, env, line, &what, why, pick); }
                    // what it provides there is what it was given
                    let forwards = self.regions[provider].sig.as_ref().map(|s| s.forwards.clone()).unwrap_or_default();
                    for (from, to) in forwards {
                        if from.len() > path.len() || !from.iter().zip(&path).all(|(a, b)| a == b || a == "*" || b == "*") { continue; }
                        let target: Vec<String> = to.iter().chain(&path[from.len()..]).cloned().collect();
                        if to[0].is_empty() { self.runs.nowait_needed.push((provider, target, line)); }
                        else {
                            let sites: Vec<(RId, i64)> = self.walk.apps().iter().filter(|a| a.comp == provider).map(|a| (a.site, a.line)).collect();
                            for (s, l) in sites { self.runs.nowait_needed.push((s, target.clone(), l)); }
                        }
                    }
                    continue;
                }
                // no provision above it in its component: the context's default, and the component's applications, which
                // find the provision above each of them (across modules by its signature, MO-3)
                let ps: Vec<(*const Expr, EId)> = self.walk.provisions().iter().filter(|p| p.key == *key && p.dflt).map(|p| (p.e as *const Expr, p.env)).collect();
                for (e, env) in ps { self.oblige(&mut cx, e, env, line, &what, why, pick); }
                let dflt_awaits = self.syms.bound(self.syms.root()).any(|s| {
                    let sym = &self.syms[s];
                    sym.ctx.as_ref().is_some_and(|c| c.key == *key) && sym.value.as_ref().is_some_and(|v| v.project(pick).awaits)
                });
                if dflt_awaits {
                    self.line = line;
                    self.err("LOST_UPDATE", "AC-1h", format!("{what} defaults to an action that awaits, but {why}: launching it holds those writes until its work ends (AC-1) — the read-modify-write drops them (a lost update). Write functionally there (`x := v => …`, W-6)"));
                }
                let Some(comp) = self.regions[site].component else { continue };
                let paths = self.runs.nowaits.entry(comp).or_default();
                if !paths.contains(&path) { paths.push(path.clone()); }
                let sites: Vec<(RId, i64)> = self.walk.apps().iter().filter(|a| a.comp == comp).map(|a| (a.site, a.line)).collect();
                for (s, l) in sites { self.runs.nowait_needed.push((s, path.clone(), l)); }
                continue;
            }
            let Some(comp) = self.regions[site].component else { continue };
            let paths = self.runs.nowaits.entry(comp).or_default();
            if !paths.contains(&path) { paths.push(path.clone()); }
            let todo: Vec<(i64, String, String, *const Expr, EId)> = self.walk.apps().iter().filter(|a| a.comp == comp).flat_map(|a| a.passed.iter()
                .filter(|(field, ..)| field == "*" || pick.first().is_some_and(|k| k == "*" || k == field))
                .map(move |(field, v, env)| (a.line, a.tag.clone(), field.clone(), *v as *const Expr, *env))).collect();
            for (at, tag, field, v, env) in todo {
                let (what, why) = (format!("<{}> props.{}", tag, pick.join(".")), format!("{tag} calls it in a run whose writes a read-modify-write overlaps"));
                self.oblige(&mut cx, v, env, at, &what, &why, if field == "*" { pick } else { &pick[1..] });
            }
        }
        // a component's provisions, for its signature (MO-3): the members that await, and those that are what it was given
        fn members(v: &crate::value::Value, depth: usize, out: &mut Vec<Vec<String>>, at: &mut Vec<String>) {
            out.push(at.clone());
            if depth >= 8 { return; }
            for (k, f) in v.members() {
                at.push(k.into());
                members(f, depth + 1, out, at);
                at.pop();
            }
        }
        let provs: Vec<(String, *const Expr, EId, RId)> = self.walk.provisions().iter().filter(|p| !p.dflt && self.syms.component(self.reg(p.env)).is_some()).map(|p| (p.key.clone(), p.e as *const Expr, p.env, self.reg(p.env))).collect();
        for (key, e, env, g) in provs {
            let mut ats = vec![];
            members(&self.value_of(unsafe { &*e }, env), 0, &mut ats, &mut vec![]);
            for at in ats {
                cx.capture = Some((false, vec![]));
                cx.seen.clear();
                cx.seen_actions.clear();
                self.oblige(&mut cx, e, env, line0, "", "", &at);
                let (awaits, needs) = cx.capture.take().unwrap();
                let from: Vec<String> = std::iter::once(key.clone()).chain(at.iter().cloned()).collect();
                if awaits { self.runs.prov_awaits.entry(g).or_default().push(from); continue; }
                for (region, to) in needs {
                    if self.regions[region].component != Some(g) && to.first().is_none_or(String::is_empty) { continue; }
                    let xs = self.runs.prov_forwards.entry(g).or_default();
                    if !xs.iter().any(|(f, t)| *f == from && *t == to) { xs.push((from.clone(), to)); }
                }
            }
        }
        self.sharing.boundary(false);
        self.line = line0;
        self.runs.known = known.with(runs);
        self.stale_after_update();   // reads what is known of the runs
    }
    fn crossed(&mut self, said: Vec<super::crossing::Said>) {
        for (line, at, kind, msg) in said {
            self.line = line;
            let (code, rule) = match kind { crate::places::Crosses::Stale => ("STALE_OWN_READ", "AC-1d"), _ => ("LOST_UPDATE", "AC-1h") };
            if let Some(span) = at { self.err_site(span, code, rule, msg); } else { self.err(code, rule, msg); }
        }
    }

    /// AC-1h: a call that runs a function it is given, now (its value says so, MO-3a), launches what that function
    /// launches: `runNow(save)` holds the writes of the run that calls it when `save` awaits.
    /// Where a component gives a function on from its props: what this module's applications give there.
    fn given_props(&self, f: *const Expr, env: EId) -> Vec<(*const Expr, EId)> {
        let v = self.value(unsafe { &*f }, env);
        let mut out = vec![];
        for (region, path) in &v.inputs {
            let [key, field] = path.as_slice() else { continue };
            if !key.is_empty() { continue; }
            let Some(comp) = self.regions[*region].component else { continue };
            for a in self.walk.apps().iter().filter(|a| a.comp == comp) {
                out.extend(a.passed.iter().filter(|p| p.0 == *field).map(|p| (p.1 as *const Expr, p.2)));
            }
        }
        out
    }
    /// AC-1c: calling it may launch work that awaits, through what the applications give a prop.
    fn may_await(&self, runs: &[LostRun], action_run: &IndexMap<SId, usize>, e: *const Expr, env: EId, seen: &mut HashSet<*const Expr>) -> bool {
        if self.awaits_at(e, env) || self.runs.awaiting_arrows.contains(&e) { return true; }
        if let Some(fs) = tail_calls(unsafe { &*e }) { return fs.into_iter().any(|f| seen.insert(f) && self.may_await(runs, action_run, f, env, seen)); }
        if let Some(i) = self.syms.lost_run(runs, action_run, e, env) {
            let (f, renv, ..) = &runs[i];
            return f.calls.iter().any(|c| seen.insert(c.f) && self.may_await(runs, action_run, c.f, *renv, seen));
        }
        self.given_props(e, env).into_iter().any(|(x, xenv)| seen.insert(x) && self.may_await(runs, action_run, x, xenv, seen))
    }
    /// AC-1n: the action that awaits which a statement of a run starts and does not wait for: whether what it does after an
    /// `await` shows (a plain write, or a call that lets the caller write), and what it writes or guesses before that.
    fn launched<'r>(&self, runs: &'r [LostRun], action_run: &IndexMap<SId, usize>, f: *const Expr, env: EId) -> Option<(bool, Vec<(SId, &'r RunWrite)>)> {
        let source = |env: EId, n: &str| self.lookup(env, n).filter(|&s| self.syms[s].kind == SymKind::Source);
        let (r, env, action, ..) = &runs[self.syms.lost_run(runs, action_run, f, env)?];
        if !*action || !r.awaits { return None; }
        let writes = r.writes.iter().any(|w| w.epoch > 0 && source(*env, &w.name).is_some());
        let tells = || r.calls.iter().any(|c| c.epoch > 0 && !c.awaited && {
            let f = unsafe { &*c.f };
            if let Some(b) = self.syms.callee_action(f, *env) {
                let mut out = vec![];
                all_writes(&self.syms, runs, action_run, b, &mut HashSet::new(), &mut out);
                return !self.syms[b].awaits && !out.is_empty();
            }
            // a callback it was given: a prop, a context's member, a parameter
            matches!(&f.k, ExprKind::Id(n) if self.lookup(*env, n).is_some_and(|s| self.syms[s].param_ix.is_some())) || !self.value(f, *env).inputs.is_empty()
        });
        Some((writes || tells(), r.held.iter().chain(&r.guessed).filter_map(|w| Some((source(*env, &w.name)?, w))).collect()))
    }
    /// AC-1n (2026-12-21), advice (`startedTogether` in `ref/src/check.ts`): one run that starts two actions that await, or
    /// one of them again on each turn of a loop. They are one change (W-3, AC-1), so the answer of the first shows when the
    /// last has ended; one that shows nothing itself holds the others. Exact: only calls one path makes with no `await`
    /// between them, whose answers are dropped. Two that may write or guess one value before their `await` are one change
    /// however they are started (H-2), so the fix would not help them: `WRITE_BEFORE_AWAIT` says what to do about such a
    /// write. A key of a record is a value of its own: `rows[i].saving` with another `i` is another one.
    fn started_together(&mut self, runs: &[LostRun], action_run: &IndexMap<SId, usize>) {
        struct Launch<'x> { f: *const Expr, args: Vec<*const Expr>, line: u32, span: Span, again: bool, shows: bool, early: Vec<(SId, &'x RunWrite)>, turns: Vec<usize>, arms: &'x [usize] }
        let mut told: HashSet<*const Expr> = HashSet::new();
        for (f, env, ..) in runs {
            let starts: Vec<Vec<Launch<'_>>> = f.events.iter().enumerate().map(|(ix, ev)| {
                let Some(c) = ev.c.map(|c| &f.calls[c]).filter(|c| c.alone && !c.awaited) else { return vec![] };
                let again = f.repeated.contains(&ix);
                if let Some((shows, early)) = self.launched(runs, action_run, c.f, *env) { return vec![Launch { f: c.f, args: c.args.clone(), line: c.line, span: c.span, again, shows, early, turns: c.turns.clone(), arms: &c.arms }]; }
                // `ids.forEach(id => { ask(id) })` starts one for each item
                let (ExprKind::Member { p, .. }, Some(&g)) = (&unsafe { &*c.f }.k, c.args.first()) else { return vec![] };
                if p != "forEach" { return vec![]; }
                let each = |g: *const Expr, env: EId, line: u32, span: Span, args: &[*const Expr], turns: Vec<usize>| self.launched(runs, action_run, g, env).map(|(shows, early)| Launch { f: g, args: args.to_vec(), line, span, again: true, shows, early, turns, arms: &c.arms });
                // the callback itself: given the item and its index
                let ExprKind::Fn { params, body, stmts, .. } = &unsafe { &*g }.k else { return each(g, *env, c.line, c.span, &[], vec![0, 1]).into_iter().collect() };
                if stmts.is_none() {
                    let ExprKind::Call { args, .. } = &body.k else { return vec![] };
                    let turns: Vec<usize> = (0..args.len()).filter(|&i| { let mut ns = IndexSet::new(); free_names(&args[i], &HashSet::new(), &mut ns); params.iter().any(|p| ns.contains(p)) }).collect();
                    let args: Vec<*const Expr> = args.iter().map(std::ptr::from_ref).collect();
                    return tail_calls(unsafe { &*g }).into_iter().flatten().filter_map(|x| each(x, *env, c.line, c.span, &args, turns.clone())).collect();
                }
                let Some(i) = self.syms.lost_run(runs, action_run, g, *env) else { return vec![] };
                runs[i].0.calls.iter().filter(|x| x.alone && !x.awaited && x.epoch == 0 && x.arms.is_empty()).filter_map(|x| each(x.f, runs[i].1, x.line, x.span, &x.args, (0..x.args.len()).filter(|&a| !x.params[a].is_empty()).collect())).collect()
            }).collect();
            // one path makes both: one stands in every `if` the other does. Two under tests of their own may exclude each other.
            // Two keys no turn or call gives twice, as far as is told here: two names, or two constants an action is given for them.
            let given = |l: &Launch<'_>, w: &RunWrite, i: usize| match &w.keys[i] { (of, true) => of.first().and_then(|&p| l.args.get(p)).and_then(|&a| match &unsafe { &*a }.k { ExprKind::Lit(v) => Some(v), _ => None }), _ => None };
            let two = |a: &Launch<'_>, (s, w): &(SId, &RunWrite), b: &Launch<'_>, (t, v): &(SId, &RunWrite)| s != t || (0..w.path.len().min(v.path.len())).any(|i| match (w.path[i].as_str(), v.path[i].as_str()) {
                ("*", "*") => matches!((given(a, w, i), given(b, v, i)), (Some(x), Some(y)) if x != y),
                (x, y) => x != y && x != "*" && y != "*",
            });
            let apart = |a: &Launch<'_>, b: &Launch<'_>| (a.shows || b.shows) && (a.arms.starts_with(b.arms) || b.arms.starts_with(a.arms)) && a.early.iter().all(|w| b.early.iter().all(|v| two(a, w, b, v)));
            let turned = |l: &Launch<'_>| l.again && l.shows && l.early.iter().all(|(_, w)| w.keys.iter().any(|(of, _)| of.iter().any(|p| l.turns.contains(p))));
            let mut held: BTreeSet<(usize, usize)> = BTreeSet::new();
            for (i, xs) in starts.iter().enumerate() {
                for (j, x) in xs.iter().enumerate() {
                    if turned(x) { held.insert((i, j)); }
                    for (k, y) in xs.iter().enumerate() { if k != j && apart(x, y) { held.insert((i, j)); } }
                }
            }
            for &(a, b) in &f.together {
                for (i, x) in starts[a].iter().enumerate() { for (j, y) in starts[b].iter().enumerate() { if apart(x, y) { held.insert((a, i)); held.insert((b, j)); } } }
            }
            let held: Vec<&Launch<'_>> = held.into_iter().map(|(i, j)| &starts[i][j]).collect();
            let Some(first) = held.first() else { continue };
            if held.iter().filter(|l| !told.insert(l.f)).count() == held.len() { continue; }
            let name = show(unsafe { &*first.f });
            let (what, both, read) = if held.len() == 1 {
                (format!("{name}(…) starts again on each turn, all in one run, so the calls are one change: what each does after its `await` shows only when the last one has ended (AC-1)."),
                    "`await Promise.all(…)` over the calls".to_string(), "give each item a component with its own equation (`x = await …`)")
            } else {
                let mut lines: Vec<String> = held[1..].iter().map(|l| l.line.to_string()).collect();
                lines.dedup();
                let others = match (&held[1..], lines.pop()) {
                    ([l], _) => format!("{}(…) on line {}", show(unsafe { &*l.f }), l.line),
                    (_, Some(last)) if !lines.is_empty() => format!("the actions on lines {} and {last}", lines.join(", ")),
                    (_, last) => format!("the actions on line {}", last.unwrap_or_default()),
                };
                (format!("{name}(…) starts in one run with {others}, so they are one change: what each does after its `await` shows only when the last one has ended (AC-1)."),
                    format!("`await Promise.all([{}])`", held.iter().map(|l| format!("{}(…)", show(unsafe { &*l.f }))).collect::<Vec<_>>().join(", ")), "write one equation for each read (`x = await …`)")
            };
            // a constant and a local are what they were when the callback runs
            let later = held.iter().any(|l| l.args.iter().any(|&a| match &unsafe { &*a }.k { ExprKind::Lit(_) => false, ExprKind::Id(n) => self.lookup(*env, n).is_some(), _ => true }));
            let bind = if later { format!(", with what it is given bound before: `let v = …; onFlush(() => {{ {name}(v) }})`") } else { format!(": `onFlush(() => {{ {name}(…) }})`") };
            let msg = format!("{what} To show each as it ends, start each in an instant of its own{bind} (EF-8). If they belong together, say so: {both}, or one action. If it only loads something, {read} instead.");
            self.report.advise(first.span, first.line as i64, "STARTED_TOGETHER", "AC-1n", msg);
        }
    }
    fn prop_writes<'r>(&self, runs: &'r [LostRun], action_run: &IndexMap<SId, usize>, e: *const Expr, env: EId, seen: &mut HashSet<*const Expr>, out: &mut Vec<(SId, &'r RunWrite)>) {
        for (x, xenv) in self.given_props(e, env) {
            if !seen.insert(x) { continue; }
            self.syms.given_writes(runs, action_run, x, xenv, out);
            self.prop_writes(runs, action_run, x, xenv, seen, out);
        }
    }
    pub(super) fn invoked_awaits(&self, c: &crate::infer::RunCall, env: EId) -> bool {
        let f = self.value(unsafe { &*c.f }, env);
        if f.result.is_none() && f.adapters.is_empty() { return false; }
        let args: Vec<crate::value::Value> = c.args.iter().map(|&a| self.value(unsafe { &*a }, env)).collect();
        f.invoke(args, crate::value::Mode::Sync).1.awaits
    }
    pub(super) fn awaits_at(&self, f: *const Expr, env: EId) -> bool {
        self.value_of(unsafe { &*f }, env).awaits
    }
}
impl<'a> Names<'a> {
    /// SC-2d: the name a record was read from: `row`, `row.owner`, `rows[0]`, `rows.find(…)`.
    fn record_root(&self, mut e: &Expr, env: EId) -> Option<SId> {
        loop {
            e = match &e.k {
                ExprKind::Member { o, .. } | ExprKind::Index { o, .. } => o,
                ExprKind::Peek(e) | ExprKind::Latest(e) | ExprKind::Catch { e, .. } => e,
                ExprKind::Call { f, .. } => match &f.k { ExprKind::Member { o, p, .. } if SAME_ITEMS.contains(&p.as_str()) || ONE_ITEM.contains(&p.as_str()) => o, _ => return None },
                ExprKind::Id(n) => return self.lookup(env, n),
                _ => return None,
            };
        }
    }
    /// Whether a kept name's value came from a source, a prop or a caller: an answer, or a record made here, is no copy.
    fn from_state(&self, e: &Expr, env: EId, depth: usize) -> bool {
        if depth > 16 { return false; }
        match &e.k {
            ExprKind::If { t: l, f: r, .. } | ExprKind::Bin { l, r, .. } => return self.from_state(l, env, depth + 1) || self.from_state(r, env, depth + 1),
            _ => {}
        }
        let Some(s) = self.record_root(e, env).map(|s| &self[s]) else { return false };
        if s.kind != SymKind::Value { return matches!(s.kind, SymKind::Source | SymKind::Eq | SymKind::Props); }
        match s.val.or(s.iter_of).or(s.row_of) { Some((e, env)) => self.from_state(e, env, depth + 1), None => s.param_of.is_some() || s.of_fn.is_some() }
    }
    /// AC-1h: the sources a run's value was computed from, through the equations and fns it names.
    fn plain_reads(&self, from: &crate::infer::Uses, env: EId) -> Vec<(SId, Vec<String>, u32)> {
        let mut out = vec![];
        for (k, path, ep) in from {
            let mut todo = vec![(k.clone(), path.clone(), env)];
            let mut seen = HashSet::new();
            while let Some((k, path, env)) = todo.pop() {
                let (called, n) = match k.strip_prefix("()") { Some(n) => (true, n), None => (false, k.as_str()) };
                let Some(s) = self.lookup(env, n) else { continue };
                if !called && self[s].kind == SymKind::Source { out.push((s, path, *ep)); continue; }
                if !seen.insert((s, called)) { continue; }
                let sy = &self[s];
                let to = match sy.kind {
                    SymKind::Fn if called => sy.fn_tail,
                    SymKind::Eq if !called => sy.expr.or(sy.val),
                    // an equation that holds a closure
                    SymKind::Eq => sy.expr.or(sy.val).and_then(|(e, env)| match &e.k { ExprKind::Fn { body, stmts: None, .. } => Some((&**body, env)), _ => None }),
                    _ => None,
                };
                if let Some((e, env)) = to { todo.extend(crate::infer::plain_uses(e).into_iter().map(|(k, p, _)| (k, p, env))); }
            }
        }
        out
    }
    /// The run a function given as a value is: an arrow's, or an action's of this module.
    fn lost_run(&self, runs: &[LostRun], action_run: &IndexMap<SId, usize>, e: *const Expr, env: EId) -> Option<usize> {
        match &unsafe { &*e }.k {
            ExprKind::Fn { .. } => runs.iter().position(|r| r.4 == Some(e)),
            _ => self.callee_action(e, env).and_then(|t| action_run.get(&t).copied()),
        }
    }
    /// The writes a function given as a value makes when it is called: an arrow's run, an action's (with those it calls).
    fn given_writes<'r>(&self, runs: &'r [LostRun], action_run: &IndexMap<SId, usize>, e: *const Expr, env: EId, out: &mut Vec<(SId, &'r RunWrite)>) {
        if let Some(t) = self.callee_action(e, env) {
            if !self[t].awaits { all_writes(self, runs, action_run, t, &mut HashSet::new(), out); }
        } else if let Some(fs) = tail_calls(unsafe { &*e }) {
            for f in fs { if matches!(unsafe { &*f }.k, ExprKind::Id(_)) { self.given_writes(runs, action_run, f, env, out); } }
        } else if let Some((f, renv, ..)) = runs.iter().find(|r| r.4 == Some(e)) {
            for w in &f.writes { if let Some(t) = self.lookup(*renv, &w.name).filter(|t| self[*t].kind == SymKind::Source) { out.push((t, w)); } }
            for c in &f.calls {
                if let Some(b) = self.callee_action(c.f, *renv) { if !self[b].awaits { all_writes(self, runs, action_run, b, &mut HashSet::new(), out); } }
            }
        }
    }
    pub(super) fn callee_action(&self, f: *const Expr, env: EId) -> Option<SId> {
        match &unsafe { &*f }.k {
            ExprKind::Id(n) => self.lookup(env, n).filter(|t| self[*t].kind == SymKind::Action),
            _ => None,
        }
    }
}
