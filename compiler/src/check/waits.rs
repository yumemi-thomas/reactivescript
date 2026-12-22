//! A handler's snapshot of a value that may be absent (R-8), and a guess made while its target loads (AC-3a).

use super::*;

/// A body a click runs: how it is reached, and through which application of its component.
#[derive(Clone)]
struct Clicked<'a> {
    root: Node<'a>,
    env: EId,
    via: Option<String>,
    site: Option<usize>,
}
impl<'a> Checker<'a> {
    /// R-8: every element handler's snapshot reads of an equation that can have no value yet (a first load with no `-> v`)
    /// or can fail, unless handled (`-> v`; a `try` or `catch` for the failure) or covered (the element's `disabled` reads
    /// it, or the element sits in a `loading` / `errored` region whose content reads it).
    pub(super) fn snapshot_guards(&mut self) {
        let hs: Vec<(&'a [Attr], &'a Expr, EId, RId, i64, String)> = self.walk.handlers().iter().map(|h| (h.attrs, h.h, h.env, h.region, h.line, h.what.clone())).collect();
        let mut absent_memo: HashMap<SId, bool> = HashMap::new();
        let mut done: HashSet<*const Expr> = HashSet::new();
        for (attrs, h, env, region, line, what) in hs {
            if !done.insert(h as *const Expr) {
                continue;
            }
            if !what.ends_with(" ref") && matches!(h.k, ExprKind::Fn { .. }) {
                Sub::E(h).visit(&mut |node| {
                    if let Node::E(call @ Expr { k: ExprKind::Call { f, args, .. }, .. }) = node {
                        if let Some(&(_, at, l)) = self.walk.node(call) {
                            for i in self.value(f, at).delayed {
                                if let Some(a @ Expr { k: ExprKind::Id(n), .. }) = args.get(i) {
                                    if self.arrow_argument(n, at, h) == Some(0) {
                                        self.line = l;
                                        self.err_site(a.span, "EXPIRED_EVENT_FIELD", "SC-4a", format!("{} may read currentTarget after event dispatch. Pass the value you need from {}.currentTarget during dispatch", show(f), n));
                                    }
                                }
                            }
                        }
                    }
                    true
                });
            }
            let mut locals: HashSet<String> = HashSet::new();
            let mut reads = vec![];
            snapshot_reads(Node::E(h), false, &mut locals, &mut reads);
            let (mut seen, mut said): (HashSet<SId>, HashSet<SId>) = Default::default();
            // R-8 (2026-12-22): a failure takes the element away, and the browser fires this handler as it does: no region
            // covers it
            let (leaving, event) = (super::clicked::leaves(&what, attrs), super::clicked::event_of(&what));
            let taken = |read: &str| format!("when {read} fails, the element is taken away, and the browser fires {event} on a focused field it removes, so the handler reads the failed value and throws — read it inside `try {{ … }} catch (e) {{ … }}`");
            for (n, caught, field) in reads {
                if locals.contains(&n) {
                    continue;
                }
                let Some(s) = self.lookup(env, &n) else { continue };
                // a prop the handler reads, or one a source it reads was seeded from and nothing beside that source shows
                let given: Vec<(RId, String, String)> = if caught { vec![] }
                    else if self.syms[s].kind == SymKind::Props { field.iter().filter(|f| leaving || !self.prop_shown(region, s, f)).map(|f| (self.syms[s].region, f.clone(), format!("{n}.{f}"))).collect() }
                    else if self.seeded(s) && said.insert(s) && !self.seed_shown(s) { self.sym_fails(s).props.into_iter().map(|p| (p.comp, p.field.clone(), format!("{n}, seeded from its prop {},", p.field))).collect() }
                    else { vec![] };
                {
                    for (comp, field, read) in given {
                        // A local application can supply a failing equation to a
                        // handler's prop. Check its guards with this site's literals.
                        let sites: Vec<_> = self.walk.apps().iter().enumerate().filter(|(_, a)| a.comp == comp)
                            .filter_map(|(i, a)| {
                                let (_, arg, env) = a.args.iter().find(|(key, ..)| key == &field)?;
                                let ExprKind::Id(name) = &arg.k else { return None };
                                Some((i, self.lookup(*env, name)?))
                            }).collect();
                        for (i, t) in sites {
                            if !matches!(self.syms[t].kind, SymKind::Eq | SymKind::Source) || self.syms[t].kind == SymKind::Source && !self.syms[t].question
                                || self.syms[t].fails_t.is_none() || self.sym_fails(t).cls.is_empty() { continue; }
                            let site = &self.walk.apps()[i];
                            if !leaving && (self.region_reads_in(site.site, t, |r| r.catches.is_some(), false)
                                || self.guarded_region(region, t, |r| r.catches.is_some(), false, Some(site))
                                || attrs.iter().any(|a| a.name == "disabled" && self.syms.guard_reads(&a.e, env, t, false, Some(site)))) { continue; }
                            self.line = line;
                            self.err("UNGUARDED_SNAPSHOT", "R-8", format!("{what} reads {read} in a handler. <{}> on line {} passes {}, which can fail. {}", site.tag, site.line, self.syms[t].name, if leaving { format!("And {}", taken(&self.syms[t].name)) } else { "Read the value unconditionally inside the surrounding errored region, or catch the failure in the handler.".into() }));
                        }
                    }
                }
                if !matches!(self.syms[s].kind, SymKind::Eq | SymKind::Source) || seen.contains(&s) {
                    continue;
                }
                let absent = self.absent(s, &mut absent_memo, &mut HashSet::new());
                // R-8 (2026-12-14, 2026-12-21): a source seeded once (`source draft := peek(todo.data.title)`) takes its failure as
                // its region is made: where the region shows it, no element of it exists to be clicked (seeds.rs)
                let failing = !caught && !(self.seeded(s) && self.seed_shown(s)) && self.syms[s].fails_t.is_some() && !self.sym_fails(s).cls.is_empty();
                if !absent && !failing {
                    continue;
                }
                seen.insert(s);
                // a `disabled` that reads `s` covers the handler; for a failure it must read the value, since
                // `pending? s` of a failed `s` is false and leaves the element enabled
                let disabled_by = |probes: bool| attrs.iter().any(|a| a.name == "disabled" && self.syms.guard_reads(&a.e, env, s, probes, None));
                let need_hold = absent && !disabled_by(true) && !self.region_reads_in(region, s, |r| r.provides.contains(HOLD), true);
                let mut need_catch = failing && (leaving || !disabled_by(false) && !self.region_reads_in(region, s, |r| r.catches.is_some(), false));
                if need_catch && leaving {
                    self.line = line;
                    self.err("UNGUARDED_SNAPSHOT", "R-8", format!("{what} reads {n} as a snapshot, and {n} can fail: {}", taken(&n)));
                    need_catch = false;
                }
                if !need_hold && !need_catch {
                    continue;
                }
                let why = match (need_hold, need_catch) {
                    (true, true) => "can have no value yet (a first load) and can fail",
                    (true, false) => "can have no value yet (a first load)",
                    _ => "can fail",
                };
                self.line = line;
                self.err(
                    "UNGUARDED_SNAPSHOT",
                    "R-8",
                    format!(
                        "{} reads {} as a snapshot, and {} {}: the click then {} — move the element inside a `loading` / `errored` region whose content reads {} (with `disabled={{pending? {}}}` for a new question){}",
                        what,
                        n,
                        n,
                        why,
                        if need_hold { "sees no value" } else { "throws its error" },
                        n,
                        n,
                        if need_catch { format!(", or read it inside `try {{ … }} catch (e) {{ … }}`") } else { String::new() }
                    ),
                );
            }
        }
    }

    /// AC-3a (D-34, Solid's `OPTIMISTIC_WRITE_WHILE_LOADING`): a handler starts a guess (in its own body, an inferred
    /// or inline action, or a named action it calls) on an equation or source that awaits, whose question reads what
    /// the click reads (a selection, a row), from an element that is not covered (R-8: inside a `loading` region whose
    /// content reads the target, or `disabled` reading it). While that question is out the guess composes on the
    /// previous answer, and the new answer replaces it: the user's change disappears while its action is out. Before the
    /// target's own first answer (2026-12-22, upstream #125) a guess made from what is there, a function or a path, has
    /// nothing to be made from, whatever the click reads.
    pub(super) fn guess_while_loading(&mut self) {
        let hs: Vec<(&'a [Attr], &'a [Markup], &'a Expr, EId, RId, i64, String)> = self.walk.handlers().iter().map(|h| (h.attrs, h.kids, h.h, h.env, h.region, h.line, h.what.clone())).collect();
        let acts: Vec<(String, i64, &'a [Stmt], EId)> = self.walk.actions().iter().map(|a| (a.name.clone(), a.line, a.body, a.env)).collect();
        let mut done: HashSet<*const Expr> = HashSet::new();
        // the handlers each write is written in
        let mut clicked: HashMap<*const Stmt, Vec<usize>> = HashMap::new();
        for (i, h) in self.walk.handlers().iter().enumerate() {
            let mut st = vec![Node::E(h.h)];
            while let Some(n) = st.pop() {
                if let Node::S(s @ Stmt { k: StmtKind::Write { .. } | StmtKind::Optimistic { .. }, .. }) = n { clicked.entry(s).or_default().push(i); }
                st.extend(children(n, false));
            }
        }
        for (attrs, kids, h, env, region, line, what) in hs {
            if !done.insert(h as *const Expr) {
                continue;
            }
            // a form submits only through its buttons: disabled submit buttons block it (HTML implicit submission)
            let mut submits: Vec<&'a [Attr]> = vec![];
            if what == "<form> onSubmit" {
                submit_buttons(kids, &mut submits);
            }
            // the bodies the click runs: the handler, the actions it calls by name, and what a site gives a callback prop
            // it calls, with the actions that calls (`site`: that application)
            let mut bodies = vec![Clicked { root: Node::E(h), env, via: None, site: None }];
            let mut work = bodies.clone();
            if !matches!(h.k, ExprKind::Fn { .. }) { self.clicked_calls(h, env, None, "", &acts, &mut bodies, &mut work); }
            while let Some(b) = work.pop() {
                if let Node::E(Expr { k: ExprKind::Call { f, .. }, .. }) = b.root { self.clicked_calls(f, b.env, b.site, "", &acts, &mut bodies, &mut work); }
                work.extend(children(b.root, false).into_iter().map(|root| Clicked { root, ..b.clone() }));
            }
            // what the click is about: the names those bodies read, outside their own writes and guesses
            let mut inputs: Vec<SId> = vec![];
            for Clicked { root, env: benv, .. } in &bodies {
                let mut st = vec![*root];
                while let Some(n) = st.pop() {
                    match n {
                        Node::S(x) if matches!(x.k, StmtKind::Optimistic { .. } | StmtKind::Write { .. }) => continue,
                        Node::E(x) => {
                            if let ExprKind::Id(name) = &x.k {
                                if let Some(v) = self.lookup(*benv, name) {
                                    if matches!(self.syms[v].kind, SymKind::Source | SymKind::Eq | SymKind::Value | SymKind::Props) && !inputs.contains(&v) {
                                        inputs.push(v);
                                    }
                                }
                            }
                        }
                        _ => {}
                    }
                    st.extend(children(n, false));
                }
            }
            let mut seen: HashSet<SId> = HashSet::new();
            for Clicked { root, env: benv, via, site } in bodies {
                let mut st = vec![root];
                while let Some(n) = st.pop() {
                    if let Node::S(x) = n {
                        if let StmtKind::Optimistic { target, e: guess } = &x.k {
                            if let Some(t) = self.lookup(benv, &target.name) {
                                let app = site.map(|i| &self.walk.apps()[i]);
                                let asks = self.syms.asks_about(t, &inputs);
                                let disabled = |attrs: &[Attr]| attrs.iter().any(|a| a.name == "disabled" && self.syms.depends_at(&a.e, env, t, true, app));
                                // made from the value that is there: `x => …`, or one field of it
                                let building = || !target.path.is_empty() || match &guess.k {
                                    ExprKind::Fn { .. } => true,
                                    ExprKind::Id(f) => self.lookup(benv, f).is_some_and(|f| self.syms[f].kind == SymKind::Fn),
                                    _ => false,
                                };
                                if !seen.contains(&t)
                                    && self.syms.awaits(t, &mut HashSet::new())
                                    && (asks || building() && self.syms.unpainted(t) && !self.shown_with(region, t, app) && !self.opened_after(region, t, &clicked) && !app.is_some_and(|a| self.shown_with(a.site, t, None) || self.opened_after(a.site, t, &clicked)))
                                    && !disabled(attrs)
                                    && !(!submits.is_empty() && submits.iter().all(|b| disabled(b)))
                                    && !self.region_reads(region, t, app)
                                    && !app.is_some_and(|a| self.region_reads(a.site, t, None))
                                {
                                    seen.insert(t);
                                    let n = &target.name;
                                    let when = if asks {
                                        format!("while {n} is loading a new question (its question reads what the click reads): the guess composes on the previous answer, and the new answer replaces it, so the change disappears while it is out (D-34)")
                                    } else {
                                        format!("before {n} has its first answer: the guess is made from the value that is there, and there is none yet, so the click fails or shows nothing")
                                    };
                                    self.line = line;
                                    self.err(
                                        "GUESS_WHILE_LOADING",
                                        "AC-3a",
                                        format!(
                                            "{what} {} `guess {n}` {when} — put the element inside the `loading` region whose content reads {n}, {}",
                                            match &via { Some(a) => format!("starts {a}, which can run"), None => "can run".into() },
                                            if asks { format!("or give it `disabled={{pending? {n}}}`, or keep the pending change in a source of its own until it lands") } else { format!("or give {n} a first paint, `{n} = await … -> …`") }
                                        ),
                                    );
                                }
                            }
                        }
                    }
                    st.extend(children(n, false));
                }
            }
        }
    }
    /// What a click runs when it calls `f`.
    fn clicked_calls(&self, f: &'a Expr, env: EId, site: Option<usize>, given: &str, acts: &[(String, i64, &'a [Stmt], EId)], bodies: &mut Vec<Clicked<'a>>, work: &mut Vec<Clicked<'a>>) {
        match &f.k {
            ExprKind::Id(name) => {
                let Some(a) = self.lookup(env, name).filter(|&a| self.syms[a].kind == SymKind::Action) else { return };
                for (an, al, body, aenv) in acts {
                    if an == name && *al == self.syms[a].line {
                        bodies.extend(body.iter().map(|st| Clicked { root: Node::S(st), env: *aenv, via: Some(format!("`{name}`{given}")), site }));
                    }
                }
            }
            ExprKind::Member { o, p, .. } if site.is_none() => {
                let ExprKind::Id(root) = &o.k else { return };
                let Some(props) = self.lookup(env, root).filter(|&s| self.syms[s].kind == SymKind::Props) else { return };
                let prop = format!("`{root}.{p}`");
                for (i, a) in self.walk.apps().iter().enumerate().filter(|(_, a)| a.comp == self.syms[props].region) {
                    for (_, e, at) in a.passed.iter().filter(|(field, ..)| field == p) {
                        if matches!(e.k, ExprKind::Fn { .. }) {
                            let b = Clicked { root: Node::E(e), env: *at, via: Some(format!("what {prop} is given")), site: Some(i) };
                            bodies.push(b.clone());
                            work.push(b);
                        } else {
                            self.clicked_calls(e, *at, Some(i), &format!(", given as {prop}"), acts, bodies, work);
                        }
                    }
                }
            }
            _ => {}
        }
    }
    // Recompute at the export. In particular a guarded read of an imported
    // first load can be absent later but need not hold the initial render.
    pub(super) fn exported_rows(&mut self, s: SId) -> IndexSet<String> {
        let mut rows = self.sym_rows(s);
        for (first, key) in [(true, "first"), (false, "absent")] {
            rows.shift_remove(key);
            if self.sym_absent(s, first, &mut HashMap::new(), &mut HashSet::new()) {
                rows.insert(key.into());
            }
        }
        rows
    }

    pub(super) fn seeded_result(&self, s: SId) -> bool {
        if let Some(RowsT::Fixed(rows)) = &self.syms[s].rows { return rows.contains("seeded"); }
        let mut tail = self.syms[s].fn_tail;
        let mut seen = HashSet::new();
        while let Some((e, env)) = tail {
            match &e.k {
                ExprKind::Await { init: Some(_), .. } => return true,
                ExprKind::Id(n) => {
                    let Some(id) = self.lookup(env, n) else { break };
                    if !seen.insert(id) { break; }
                    tail = self.syms[id].expr;
                }
                _ => break,
            }
        }
        false
    }
    /// R-8: `s` can be read before its first answer: an `await` with no first paint (`-> v`, R-7) in it or what it reads.
    pub(super) fn absent(&self, s: SId, memo: &mut HashMap<SId, bool>, busy: &mut HashSet<SId>) -> bool {
        self.sym_absent(s, false, memo, busy)
    }
    /// `first`: on the first load (CN-3d) rather than at any time (R-8). `memo` is per mode.
    fn sym_absent(&self, s: SId, first: bool, memo: &mut HashMap<SId, bool>, busy: &mut HashSet<SId>) -> bool {
        if let Some(&b) = memo.get(&s) {
            return b;
        }
        if self.holds_mode.get() {
            // MO-10: a reader may hold; a primitive's other parts are bound as they are
            if self.syms[s].reader {
                return true;
            }
            if matches!(self.syms[s].foreign, Some(FShape::Part(Part::Fn | Part::Value))) {
                return false;
            }
        }
        let Some((e, env)) = self.syms[s].expr else {
            return matches!(&self.syms[s].rows, Some(RowsT::Fixed(r)) if r.contains(if first { "first" } else { "absent" }));
        };
        if !busy.insert(s) {
            return false;
        }
        let out = self.expr_absent(e, env, Some(s), first, memo, busy);
        busy.remove(&s);
        memo.insert(s, out);
        out
    }
    /// `e` can have no value yet: it awaits without a first paint (`-> v`), here or in an equation it reads (a probe
    /// too: R-9, no verdict before a first answer). R-8 (a handler's snapshot, at any time): `peek` is the snapshot's own read, and
    /// every branch counts. CN-3d (`first`): only what the first load surely asks: a question behind a condition
    /// (`c ? null : await f()`, `c && await f()`, a `catch`'s alternative) waits only if `c` lets it, which the
    /// checker cannot know.
    pub(super) fn expr_absent(&self, e: &Expr, env: EId, own: Option<SId>, first: bool, memo: &mut HashMap<SId, bool>, busy: &mut HashSet<SId>) -> bool {
        let mut stack = vec![Node::E(e)];
        while let Some(n) = stack.pop() {
            if let Node::E(x) = n {
                match &x.k {
                    ExprKind::Fn { .. } | ExprKind::ServerFn { .. } => continue,
                    ExprKind::Peek(_) if !first => continue,
                    ExprKind::Await { init: None, .. } => return true,
                    ExprKind::Await { init: Some(_), .. } => continue,
                    ExprKind::Call { f, .. } if self.call_rows(x, env).pending => {
                        if !matches!(&f.k, ExprKind::Id(n) if self.lookup(env, n).is_some_and(|s| self.seeded_result(s))) { return true; }
                    }
                    ExprKind::Member { .. } | ExprKind::Index { .. } if self.held_field(x, env).is_some_and(|h| h.0) => return true, // MO-10f: a field that holds
                    ExprKind::If { c, .. } if first => {
                        stack.push(Node::E(c));
                        continue;
                    }
                    ExprKind::Bin { op, l, .. } if first && matches!(op.as_str(), "&&" | "||" | "??") => {
                        stack.push(Node::E(l));
                        continue;
                    }
                    ExprKind::Catch { e: inner, .. } if first => {
                        stack.push(Node::E(inner));
                        continue;
                    }
                    ExprKind::Id(name) => {
                        if let Some(t) = self.lookup(env, name) {
                            if Some(t) != own && matches!(self.syms[t].kind, SymKind::Eq | SymKind::Source) && self.sym_absent(t, first, memo, busy) {
                                return true;
                            }
                        }
                        continue;
                    }
                    _ => {}
                }
            }
            stack.extend(children(n, false));
        }
        false
    }
    /// CN-3e: a `loading on(k)` region re-arms when `k` changes, to show its fallback while what it waits on loads again.
    /// A reader outside the region of an equation that region waits on, and that `k` re-asks, holds the same change
    /// (nothing above it shows a fallback), so the region's fallback can never show: the change waits silently. Solid's
    /// dev build warns this at run time (LOADING_ON_OUTSIDE_HOLD); the checker sees it when both reads are in one
    /// component. `latest`, `pending?` and `peek` reads hold nothing.
    pub(super) fn loading_on_outside(&mut self) {
        let mut found: Vec<(i64, String, String)> = vec![];
        let all_keys: Vec<Vec<(SId, Option<&str>)>> = self.walk.load_ons().iter().map(|lo| self.syms.on_keys(lo)).collect();
        for (li, lo) in self.walk.load_ons().iter().enumerate() {
            let keys = &all_keys[li];
            // a reader in another region that re-arms on the same change shows that region's fallback: it holds nothing
            let rearmed = |r: RId| self.walk.load_ons().iter().enumerate().any(|(oi, o)| oi != li && self.regions.inside(r, o.region) && all_keys[oi].iter().any(|k| keys.contains(k)));
            // what the region waits on: questions read inside it that a key re-asks
            let mut waits: Vec<SId> = vec![];
            for rd in self.walk.readers() {
                if !self.regions.inside(rd.region, lo.region) {
                    continue;
                }
                for t in self.held_reads(rd.e, rd.env) {
                    if !waits.contains(&t) && keys.iter().any(|&(k, f)| t == k || self.syms[t].expr.is_some_and(|(e, env)| self.syms.reads_key(e, env, k, f, &mut HashSet::new()))) {
                        waits.push(t);
                    }
                }
            }
            for rd in self.walk.inputs() {
                if self.regions.inside(rd.region, lo.region) || std::ptr::eq(rd.e, lo.e) || self.regions[rd.region].component != self.regions[lo.region].component || rearmed(rd.region) {
                    continue;
                }
                let held = self.held_reads(rd.e, rd.env);
                if let Some(&t) = waits.iter().find(|&&t| held.contains(&t)) {
                    found.push((rd.line, self.syms[t].name.clone(), show(lo.e)));
                }
            }
        }
        for (line, name, on) in found {
            self.line = line;
            self.err(
                "LOADING_ON_OUTSIDE_HOLD",
                "CN-3e",
                format!(
                    "`{}` is read here, outside the `loading on({})` region that waits on it: when `{}` changes this read holds the change, so the region's fallback never shows and the old content stays up with no sign of the wait — move the read under the region, or read `latest {}` here",
                    name, on, on, name
                ),
            );
        }
    }
    /// CN-3e: the questions (async equations and sources) `e` holds on: what it reads, directly or through the equations it
    /// reads, outside `latest`, `pending?` and `peek`.
    fn held_reads(&self, e: &Expr, env: EId) -> Vec<SId> {
        let mut out = vec![];
        let mut busy = HashSet::new();
        let mut stack = vec![(e, env)];
        while let Some((e, env)) = stack.pop() {
            let mut nodes = vec![Node::E(e)];
            while let Some(n) = nodes.pop() {
                if let Node::E(x) = n {
                    match &x.k {
                        ExprKind::Fn { .. } | ExprKind::ServerFn { .. } | ExprKind::Peek(_) | ExprKind::Latest(_) | ExprKind::Pending(_) => continue,
                        ExprKind::Id(name) => {
                            if let Some(t) = self.lookup(env, name) {
                                if matches!(self.syms[t].kind, SymKind::Eq | SymKind::Source) && busy.insert(t) {
                                    self.holds_mode.set(true);
                                    let held = self.absent(t, &mut HashMap::new(), &mut HashSet::new());
                                    self.holds_mode.set(false);
                                    if held {
                                        out.push(t);
                                    }
                                    if let Some((te, tenv)) = self.syms[t].expr {
                                        stack.push((te, tenv));
                                    }
                                }
                            }
                            continue;
                        }
                        _ => {}
                    }
                }
                nodes.extend(children(n, false));
            }
        }
        out
    }
    /// R-8: some region around `r` that is `kind` has a reader of `s` in it.
    fn region_reads(&self, r: RId, s: SId, site: Option<&AppRec>) -> bool {
        // AC-3a asks whether a dependency exists. R-8 additionally
        // requires that the guard evaluate it on every path.
        self.region_has_reader(r, |r| r.provides.contains(HOLD), |rd| self.syms.depends_at(rd.e, rd.env, s, true, site))
    }
    /// `r` is in an `{if}` that is closed at first, and that only a click on what waits for `t` opens.
    fn opened_after(&self, r: RId, t: SId, clicked: &HashMap<*const Stmt, Vec<usize>>) -> bool {
        let waits = |&i: &usize| {
            let h = &self.walk.handlers()[i];
            h.attrs.iter().any(|a| a.name == "disabled" && self.syms.depends_at(&a.e, h.env, t, true, None)) || self.region_reads(h.region, t, None) || self.shown_with(h.region, t, None)
        };
        let mut cur = Some(r);
        while let Some(c) = cur.filter(|&c| !self.regions[c].is_component_root) {
            cur = self.regions[c].parent;
            let Some((e, env, then)) = self.transient.branch_of(c) else { continue };
            if self.syms.known(e, env, None, Some(self.transient.seeds())).is_none_or(|v| truthy(&v) == then) { continue; }
            let mut names = IndexSet::new();
            free_names(e, &HashSet::new(), &mut names);
            if names.iter().filter_map(|n| self.lookup(env, n)).flat_map(|s| self.transient.moves(s)).all(|w| clicked.get(&w).is_some_and(|hs| hs.iter().all(waits))) { return true; }
        }
        false
    }
    /// A read of `s` in `r`, or around it, with no `loading` of its own: nothing there shows before `s` has a value.
    fn shown_with(&self, r: RId, s: SId, site: Option<&AppRec>) -> bool {
        let mut cur = Some(r);
        while let Some(c) = cur {
            if self.walk.readers().iter().any(|rd| rd.region == c && self.syms.depends_at(rd.e, rd.env, s, false, site)) { return true; }
            if self.regions[c].is_component_root { break; }
            cur = self.regions[c].parent;
        }
        false
    }
    /// `probes`: whether a read under `pending?` counts. For the failure half it does not: the region catches only
    /// what its content reads (ruled 2026-11-13, found by the desk9 reference's fuzz seed 11).
    fn region_reads_in(&self, r: RId, s: SId, kind: impl Fn(&Region) -> bool, probes: bool) -> bool {
        self.guarded_region(r, s, kind, probes, None)
    }
    fn guarded_region(&self, r: RId, s: SId, kind: impl Fn(&Region) -> bool, probes: bool, site: Option<&AppRec>) -> bool {
        self.region_has_reader(r, kind, |rd| self.syms.guard_reads(rd.e, rd.env, s, probes, site))
    }
    fn region_has_reader(&self, r: RId, kind: impl Fn(&Region) -> bool, reads: impl Fn(&ReaderRec) -> bool) -> bool {
        let mut cur = Some(r);
        while let Some(c) = cur {
            if kind(&self.regions[c]) {
                for rd in self.walk.readers() {
                    if self.regions.inside(rd.region, c) && reads(rd) {
                        return true;
                    }
                }
            }
            if self.regions[c].is_component_root {
                break;
            }
            cur = self.regions[c].parent;
        }
        false
    }
}
impl<'a> Names<'a> {
    /// AC-3a: `t`'s value comes from an `await` (with or without a first paint), here or in what it reads.
    pub(super) fn awaits(&self, t: SId, busy: &mut HashSet<SId>) -> bool {
        let Some((e, env)) = self[t].expr else { return matches!(&self[t].rows, Some(RowsT::Fixed(r)) if r.contains("pending")); };
        if !busy.insert(t) {
            return false;
        }
        let mut stack = vec![Node::E(e)];
        while let Some(n) = stack.pop() {
            if let Node::E(x) = n {
                match &x.k {
                    ExprKind::Fn { .. } | ExprKind::ServerFn { .. } | ExprKind::Peek(_) => continue,
                    ExprKind::Await { .. } => return true,
                    ExprKind::Id(name) => {
                        if let Some(u) = self.lookup(env, name) {
                            if u != t && matches!(self[u].kind, SymKind::Eq | SymKind::Source) && self.awaits(u, busy) {
                                return true;
                            }
                        }
                        continue;
                    }
                    _ => {}
                }
            }
            stack.extend(children(n, false));
        }
        false
    }
    /// AC-3a: `t`'s own question waits with no first paint: until the first answer it has no value.
    fn unpainted(&self, t: SId) -> bool {
        let Some((e, _)) = self[t].expr else { return false };
        let mut stack = vec![Node::E(e)];
        while let Some(n) = stack.pop() {
            if let Node::E(x) = n {
                match &x.k {
                    ExprKind::Fn { .. } | ExprKind::ServerFn { .. } | ExprKind::Peek(_) => continue,
                    ExprKind::Await { init: None, .. } => return true,
                    _ => {}
                }
            }
            stack.extend(children(n, false));
        }
        false
    }
    /// AC-3a: `t`'s question reads one of `inputs` (what a click reads) that does not itself follow `t`.
    fn asks_about(&self, t: SId, inputs: &[SId]) -> bool {
        let Some((e, env)) = self[t].expr else { return false };
        inputs.iter().any(|&i| i != t && !self[i].expr.is_some_and(|(ie, ienv)| self.depends(ie, ienv, t, &mut HashSet::new())) && self.depends(e, env, i, &mut HashSet::new()))
    }
    /// CN-3e: the keys of a `loading on(…)`: the names its `on` reads, and for props the field read (`on(props.selected)`
    /// keys on `selected` alone).
    fn on_keys(&self, lo: &ReaderRec<'a>) -> Vec<(SId, Option<&'a str>)> {
        let mut keys = vec![];
        let mut stack = vec![Node::E(lo.e)];
        while let Some(n) = stack.pop() {
            if let Node::E(x) = n {
                if let ExprKind::Member { o, p, .. } = &x.k {
                    if let ExprKind::Id(name) = &o.k {
                        if let Some(t) = self.lookup(lo.env, name).filter(|&t| self[t].kind == SymKind::Props) {
                            keys.push((t, Some(p.as_str())));
                            continue;
                        }
                    }
                }
                if let ExprKind::Id(name) = &x.k {
                    if let Some(t) = self.lookup(lo.env, name) {
                        keys.push((t, None));
                    }
                    continue;
                }
            }
            stack.extend(children(n, false));
        }
        keys
    }
    /// CN-3e: `e` reads `k` (with `f`, only the prop field `k.f`), directly or through the equations it reads.
    fn reads_key(&self, e: &Expr, env: EId, k: SId, f: Option<&str>, busy: &mut HashSet<SId>) -> bool {
        let Some(f) = f else { return self.depends(e, env, k, busy) };
        let mut stack = vec![Node::E(e)];
        while let Some(n) = stack.pop() {
            if let Node::E(x) = n {
                match &x.k {
                    ExprKind::Fn { .. } | ExprKind::ServerFn { .. } => continue,
                    ExprKind::Member { o, p, .. } if p == f && matches!(&o.k, ExprKind::Id(name) if self.lookup(env, name) == Some(k)) => return true,
                    ExprKind::Id(name) => {
                        if let Some(t) = self.lookup(env, name) {
                            if let Some((te, tenv)) = self[t].expr {
                                if busy.insert(t) && self.reads_key(te, tenv, k, Some(f), busy) {
                                    return true;
                                }
                            }
                        }
                        continue;
                    }
                    _ => {}
                }
            }
            stack.extend(children(n, false));
        }
        false
    }
    /// R-8: `e` reads `s`, directly or through the equations it reads.
    fn depends(&self, e: &Expr, env: EId, s: SId, busy: &mut HashSet<SId>) -> bool {
        self.depends_in(e, env, s, busy, true, false, None)
    }
    /// As `depends`; `site`: an application of the component `e` is in, whose props are what it gives them.
    fn depends_at(&self, e: &Expr, env: EId, s: SId, probes: bool, site: Option<&AppRec>) -> bool {
        self.depends_in(e, env, s, &mut HashSet::new(), probes, false, site)
    }
    // R-8: a guard counts only when it evaluates the read. Follow a
    // component's own props to the arguments of this particular application.
    fn guard_reads(&self, e: &Expr, env: EId, s: SId, probes: bool, site: Option<&AppRec>) -> bool {
        self.depends_in(e, env, s, &mut HashSet::new(), probes, true, site)
    }
    fn prop_at<'b>(&self, e: &Expr, env: EId, site: Option<&AppRec<'b>>) -> Option<(&'b Expr, EId)> {
        let site = site?;
        let ExprKind::Member { o, p, .. } = &e.k else { return None };
        let ExprKind::Id(root) = &o.k else { return None };
        let sym = &self[self.lookup(env, root)?];
        if sym.kind != SymKind::Props || sym.region != site.comp { return None; }
        site.args.iter().find(|(k, ..)| k == p).map(|(_, e, env)| (*e, *env))
    }
    fn guard_value(&self, e: &Expr, env: EId, site: Option<&AppRec>) -> Option<Lit> {
        self.known(e, env, site, None)
    }
    /// What `e` is, where literals say it: a prop's from `site`, a source's from `seeds`.
    fn known(&self, e: &Expr, env: EId, site: Option<&AppRec>, seeds: Option<&IndexMap<SId, &Lit>>) -> Option<Lit> {
        let value = |e| self.known(e, env, site, seeds);
        match &e.k {
            ExprKind::Lit(v) => Some(v.clone()),
            ExprKind::Id(n) => seeds?.get(&self.lookup(env, n)?).map(|&v| v.clone()),
            ExprKind::Member { .. } => match &self.prop_at(e, env, site)?.0.k {
                ExprKind::Lit(v) => Some(v.clone()), _ => None,
            },
            ExprKind::Un { op, e } if op == "!" => Some(Lit::Bool(!truthy(&value(e)?))),
            ExprKind::Bin { op, l, r } => {
                let a = value(l)?;
                let nothing = |x: &Lit| matches!(x, Lit::Null | Lit::Undefined);
                match op.as_str() {
                    // 02 E-6a
                    "==" | "!=" if nothing(&a) => Some(Lit::Bool(nothing(&value(r)?) == (op == "=="))),
                    "==" | "===" => Some(Lit::Bool(a == value(r)?)),
                    "!=" | "!==" => Some(Lit::Bool(a != value(r)?)),
                    "&&" | "||" | "??" => if evaluates_right(op, &a) { value(r) } else { Some(a) },
                    _ => None,
                }
            }
            _ => None,
        }
    }
    /// `probes: false`: only reads of `s`'s value count, not of its verdict (`pending? s`), which takes no failure
    /// (R-8, ruled 2026-11-13).
    fn depends_in(&self, e: &Expr, env: EId, s: SId, busy: &mut HashSet<SId>, probes: bool, sure: bool, site: Option<&AppRec>) -> bool {
        let mut stack = vec![Node::E(e)];
        while let Some(n) = stack.pop() {
            if let Node::E(x) = n {
                match &x.k {
                    ExprKind::Fn { .. } | ExprKind::ServerFn { .. } => continue,
                    ExprKind::Pending(_) if !probes => continue,
                    ExprKind::Bin { op, l, r } if sure && matches!(op.as_str(), "&&" | "||" | "??") => {
                        if self.guard_value(l, env, site).is_some_and(|v| evaluates_right(op, &v)) { stack.push(Node::E(r)); }
                        stack.push(Node::E(l));
                        continue;
                    }
                    ExprKind::If { c, t, f } if sure => {
                        if let Some(v) = self.guard_value(c, env, site) { stack.push(Node::E(if truthy(&v) { t } else { f })); }
                        stack.push(Node::E(c));
                        continue;
                    }
                    ExprKind::Member { .. } if site.is_some() => {
                        if let Some((arg, at)) = self.prop_at(x, env, site) {
                            if self.depends_in(arg, at, s, busy, probes, sure, None) { return true; }
                            continue;
                        }
                    }
                    ExprKind::Id(name) => {
                        if let Some(t) = self.lookup(env, name) {
                            if t == s {
                                return true;
                            }
                            if let Some((te, tenv)) = self[t].expr {
                                if busy.insert(t) && self.depends_in(te, tenv, s, busy, probes, sure, site) {
                                    return true;
                                }
                            }
                        }
                        continue;
                    }
                    _ => {}
                }
            }
            stack.extend(children(n, false));
        }
        false
    }
}
fn truthy(v: &Lit) -> bool {
    match v { Lit::Bool(b) => *b, Lit::Num(n) => *n != 0.0, Lit::Str(s) => !s.is_empty(), Lit::Regex(_) => true, _ => false }
}
fn evaluates_right(op: &str, v: &Lit) -> bool {
    match op { "&&" => truthy(v), "||" => !truthy(v), "??" => matches!(v, Lit::Null | Lit::Undefined), _ => false }
}
impl Regions {
    pub(super) fn inside(&self, r: RId, anc: RId) -> bool {
        let mut cur = Some(r);
        while let Some(c) = cur {
            if c == anc {
                return true;
            }
            cur = self[c].parent;
        }
        false
    }
}
