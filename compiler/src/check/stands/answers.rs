//! A promise a call answers, and who hears it fail (G7, EF-7, R-f-6).

use super::*;

impl<'a> Checker<'a> {
    /// AC-1h: what is given where a run some read-modify-write overlaps calls it may not be an action that awaits: an arrow
    /// by what it calls, a parameter of an action by that action's call sites, a prop or context member where it is given.
    #[allow(clippy::too_many_arguments)]
    pub(in crate::check) fn oblige(&mut self, cx: &mut ObligeCx, e: *const Expr, env: EId, line: i64, what: &str, why: &str, rest: &[String]) {
        let ex = unsafe { &*e };
        if let (Some(k), ExprKind::Rec(fields)) = (rest.first(), &ex.k) {
            if let Some(f) = rec_field(fields, k) { return self.oblige(cx, f, env, line, what, why, &rest[1..]); }
        }
        if rest.is_empty() {
            // an action of this module: by what it calls
            if let ExprKind::Id(n) = &ex.k {
                if let Some(t) = self.lookup(env, n).filter(|t| self.syms[*t].kind == SymKind::Action) {
                    if let Some(&i) = cx.action_run.get(&t) {
                        if cx.seen_actions.insert(t) {
                            let r = &cx.runs[i];
                            let calls: Vec<(*const Expr, EId)> = r.0.calls.iter().filter(|c| !self.awaits_at(c.f, r.1)).map(|c| (c.f, r.1)).collect();
                            for (f, env) in calls { self.oblige(cx, f, env, line, what, why, &[]); }
                        }
                    }
                }
            }
            if let ExprKind::Fn { stmts: Some(_), .. } = &ex.k {
                if !cx.seen.insert(e) { return; }
                if let Some(r) = cx.runs.iter().find(|r| r.4 == Some(e)) {
                    let calls: Vec<(*const Expr, EId)> = r.0.calls.iter().filter(|c| !self.awaits_at(c.f, r.1)).map(|c| (c.f, r.1)).collect();
                    for (f, env) in calls { self.oblige(cx, f, env, line, what, why, &[]); }
                }
            }
            if let ExprKind::Id(n) = &ex.k {
                if let Some(t) = self.lookup(env, n) {
                    if let (Some(a), Some(ix)) = (self.syms[t].param_of, self.syms[t].param_ix) {
                        if self.syms[a].kind == SymKind::Action && cx.action_run.contains_key(&a) {
                            let ixs = cx.nowait_at.entry(a).or_default();
                            if ixs.insert(ix) {
                                let mut v: Vec<usize> = ixs.iter().copied().collect();
                                v.sort();
                                self.syms.edit(a).nowait = v;
                                self.param_sites(cx, a);
                            }
                            return;
                        }
                    }
                }
            }
        }
        let mut v = self.value_of(ex, env).project(rest);
        // a closure awaits where what it calls does: `k => save(k)`
        if let (true, ExprKind::Fn { stmts: None, body, .. }) = (rest.is_empty(), &ex.k) {
            let (inner, tails) = (self.walk.own_env(body, env), crate::reads::tails(ex).unwrap_or_default());
            if !tails.is_empty() && cx.seen.insert(e) {
                for (f, _) in &tails { if self.awaits_at(*f, inner) { v.awaits = true; } else { self.oblige(cx, *f, inner, line, what, why, &[]); } }
            }
        }
        v.awaits |= self.runs.holds_caller(ex);
        if let Some((awaits, needs)) = &mut cx.capture {
            if v.awaits { *awaits = true; } else { needs.extend(v.inputs); }
            return;
        }
        if v.awaits {
            self.line = line;
            self.err("LOST_UPDATE", "AC-1h", format!("{what} is given an action that awaits, but {why}: launching it holds those writes until its work ends (AC-1), and while they are held a read sees the committed value — the read-modify-write drops them (a lost update). Give an action that does not await here, or write functionally there (`x := v => …`, W-6), reading it with `latest x` where the run needs its value"));
            return;
        }
        for (region, path) in v.inputs { self.runs.unawaited(region, path, line); }
    }
    fn param_sites(&mut self, cx: &mut ObligeCx, a: SId) {
        let mut todo = vec![];
        for (f, env, ..) in cx.runs {
            for c in &f.calls {
                if self.syms.callee_action(c.f, *env) != Some(a) { continue; }
                for &ix in &self.syms[a].nowait {
                    if let Some(&arg) = c.args.get(ix) { todo.push((arg, *env, c.line as i64, ix)); }
                }
            }
        }
        let at = cx.action_run.get(&a).and_then(|&i| cx.runs[i].0.writes.first()).map_or("?".to_string(), |w| w.line.to_string());
        let name = self.syms[a].name.clone();
        for (e, env, line, ix) in todo {
            let (what, why) = (format!("{name}(…)'s argument {}", ix + 1), format!("{name} calls it in a run whose writes a read-modify-write overlaps (line {at})"));
            self.oblige(cx, e, env, line, &what, &why, &[]);
        }
    }

    /// G7: the action that declares `rejects(…)` whose promise `e` answers (`call` false), or calling `e` answers
    /// (`call` true) — through an alias (`alias = save`, `let f = save`), a named `fn`'s result, a conditional, `&&`,
    /// `||`, `??`, an arrow's result and a statement-bodied arrow's `return`s. `await` ends the search: it handles it.
    fn rejecting_action(&self, e: &Expr, env: EId, call: bool) -> Option<String> {
        self.rejecting_answer(e, env, call, &mut FxHashSet::default(), &mut Vec::new())
    }
    /// G7: the `return`s of a body whose promise is a rejecting action's — a body's own `let`s resolved too.
    pub(in crate::check) fn rejecting_returns<'e>(&self, ss: &'e [Stmt], env: EId) -> Vec<&'e Expr> where 'a: 'e {
        let mut out = Vec::new();
        returned_scoped(ss, &[], &mut out);
        // a returned local (`let p = save(); return p`) stands for what it was bound to, so its classes are the action's
        fn bound<'e>(x: &'e Expr, rest: &[(&'e str, &'e Expr)]) -> &'e Expr {
            match &x.k {
                ExprKind::Id(n) => match rest.iter().rposition(|(m, _)| *m == n.as_str()) {
                    Some(i) => bound(rest[i].1, &rest[..i]),
                    None => x,
                },
                _ => x,
            }
        }
        out.into_iter().filter(|(x, lets)| self.drops.searched(|| self.rejecting_answer(x, env, false, &mut FxHashSet::default(), &mut lets.clone())).0.is_some()).map(|(x, lets)| bound(x, &lets)).collect()
    }
    pub(super) fn rejecting_value(&self, e: &Expr, env: EId, call: bool) -> bool {
        if !call { return false; }
        let v = self.value_of(e, self.walk.own_env(e, env));
        value_rejects(&v, &[]) || v.call_rejects(&[], 8)
    }
    /// `lets`: a statement body's own locals, which `env` does not hold yet (each followed once).
    pub(super) fn rejecting_answer<'e>(&self, e: &'e Expr, env: EId, call: bool, seen: &mut FxHashSet<SId>, lets: &mut Vec<(&'e str, &'e Expr)>) -> Option<String> where 'a: 'e {
        let a = self.rejecting_step(e, env, call, seen, lets);
        if a.is_some() { self.drops.crossed.borrow_mut().push(e); }
        a
    }
    fn rejecting_step<'e>(&self, e: &'e Expr, env: EId, call: bool, seen: &mut FxHashSet<SId>, lets: &mut Vec<(&'e str, &'e Expr)>) -> Option<String> where 'a: 'e {
        match &e.k {
            // what it was given rejects (`call(save)`)
            ExprKind::Call { f, .. } if !call => (if let Some(site) = self.called(e) { self.entering(e, site, seen, |seen| self.rejecting_answer(f, env, true, seen, lets)) } else { self.rejecting_answer(f, env, true, seen, lets) }).or_else(|| self.answered_args(e, env, seen)).or_else(|| self.value_of(e, self.walk.own_env(e, env)).rejected.then(|| show(f))),
            // calling what a call answers (`pick(ok)()`, `onClick={pick(ok)}`): a named `fn`'s result, else the call's value summary
            ExprKind::Call { f, .. } => {
                // `f.bind(…)` answers f, bound: calling it calls f
                if let ExprKind::Member { o, p, .. } = &f.k {
                    if p == "bind" {
                        if let Some(a) = self.rejecting_answer(o, env, true, seen, lets) { return Some(a); }
                    }
                }
                if let Some(a) = self.answers_at(e, env, &[], seen, lets) { return Some(a); }
                self.rejecting_value(e, env, true).then(|| show(e))
            }
            ExprKind::If { t, f, .. } => self.rejecting_answer(t, env, call, seen, lets).or_else(|| self.rejecting_answer(f, env, call, seen, lets)),
            // a promise (or an action) is truthy: `p && x` answers x, and p is dropped where it stands
            ExprKind::Bin { op, r, .. } if op == "&&" => self.rejecting_answer(r, env, call, seen, lets),
            ExprKind::Bin { op, l, r } if matches!(op.as_str(), "||" | "??") => {
                self.rejecting_answer(l, env, call, seen, lets).or_else(|| self.rejecting_answer(r, env, call, seen, lets))
            }
            ExprKind::Fn { params, body, stmts, .. } if call => {
                // its parameters shadow what they name
                let mut inner = lets.clone();
                inner.extend(params.iter().map(|p| (p.as_str(), &OPAQUE)));
                match stmts {
                    None => self.rejecting_answer(body, env, false, seen, &mut inner),
                    Some(ss) => {
                        let mut out = Vec::new();
                        returned_scoped(ss, &inner, &mut out);
                        out.into_iter().find_map(|(x, mut vis)| self.rejecting_answer(x, env, false, seen, &mut vis))
                    }
                }
            }
            ExprKind::Id(_) if self.drops.open_param(e, lets) => {
                if !call { return None; }
                self.given_param(e, &[], seen).or_else(|| self.rejecting_value(e, env, true).then(|| show(e)))
            }
            // a local visible here: what it was bound to, where only the locals before it are
            ExprKind::Id(n) if lets.iter().any(|(m, _)| *m == n.as_str()) => {
                let i = lets.iter().rposition(|(m, _)| *m == n.as_str()).unwrap();
                let x = lets[i].1;
                self.rejecting_answer(x, env, call, seen, &mut lets[..i].to_vec())
            }
            ExprKind::Id(n) => {
                let s = self.lookup(env, n)?;
                if call && self.syms[s].kind == SymKind::Action {
                    if self.syms[s].rejects.as_ref().is_some_and(|r| !r.is_empty()) { return Some(n.clone()); }
                    // what it returns is what it was given answered: `action run(f) { return f() }`
                    let Some(Decl::Action { body, .. }) = self.syms[s].act_decl else { return None };
                    if !seen.insert(s) { return None; }
                    let mut out = Vec::new();
                    returned_scoped(body, &[], &mut out);
                    return out.into_iter().find_map(|(x, mut vis)| self.rejecting_answer(x, self.walk.own_env(x, env), false, seen, &mut vis));
                }
                // R-f-6 (2026-12-14): a JS fn whose row says what its promise rejects with is dropped as an action's is —
                // read from its value summary (`rejecting`, 2026-12-15), as every other shape of it is
                if !seen.insert(s) { return None; }
                if call && self.syms[s].kind == SymKind::Fn {
                    if let Some((t, te)) = self.syms[s].fn_tail { return self.rejecting_answer(t, te, false, seen, &mut Vec::new()); }
                }
                // G7: a source called holds what a whole write gives it too (`cb := save`), or what a functional write's function answers
                if call && self.syms[s].kind == SymKind::Source {
                    for (w, we, wp) in &self.syms[s].writes {
                        if !wp.is_empty() { continue; }
                        let (we, results) = self.syms.written_results(w, *we, &OPAQUE);
                        for (value, mut locals) in results {
                            let n = self.rejecting_answer(value, we, true, seen, &mut locals);
                            if n.is_some() { return n; }
                        }
                    }
                }
                if let Some((x, xe)) = self.syms[s].expr.or(self.syms[s].val) {
                    return self.rejecting_answer(x, xe, call, seen, &mut Vec::new());
                }
                // an item of a list: what the list holds
                if let Some((xs, xe)) = self.syms[s].row_of.or(self.syms[s].iter_of).filter(|_| call) {
                    if let Some(a) = self.reach_at(xs, xe, &["*".into()], seen, &[]) { return Some(a); }
                }
                // an import's value summary (an exported alias of an action, MO-3)
                (self.syms[s].kind != SymKind::Fn && self.rejecting_value(e, env, call)).then(|| n.clone())
            }
            // `f.call(…)`, `f.apply(…)` call f
            ExprKind::Member { o, p, .. } if call && matches!(p.as_str(), "call" | "apply") => self.rejecting_answer(o, env, true, seen, lets),
            // G7: calling a field: the record's field, followed (`h.click` for `h = { click: save }`, `make().click`); a prop of
            // the component's own (`props.click`, `props.h.click`, `q.click` for `q = props`, `props[key]`) is for the application
            // to decide (`drops`); a key the checker cannot read is any key, `*`
            ExprKind::Member { o, .. } | ExprKind::Index { o, .. } => {
                if !call { return None; }
                let step = match &e.k { ExprKind::Member { p, .. } => seg_key(p), ExprKind::Index { i, .. } => self.syms.key_of(i, env, lets).map(|k| seg_key(&k)).unwrap_or_else(|| "*".into()), _ => unreachable!() };
                // (2026-12-15, item 3) what the walk cannot follow (a helper's or a callback's answer, `same([save])[0]`,
                // `copy(…)[0]`, `rec({ k: save }).k`): the value summary, as for a call's answer
                self.reach_at(o, env, &[step], seen, lets).or_else(|| self.rejecting_value(e, env, true).then(|| show(e)))
            }
            _ => None,
        }
    }
    /// G7: the rejecting action a spread `{...x}` hands a prop called where its answer is dropped — `pat` a step (`click`, `*`,
    /// `on*`), `later` the fields given after the spread, which override it.
    fn spread_answer(&self, x: &'a Expr, env: EId, pat: &str, later: &HashSet<String>) -> Option<String> {
        let seg = seg_without(pat, later)?;
        self.reach_at(x, env, &[seg], &mut FxHashSet::default(), &[])
    }
    /// G7: the rejecting action that calling `x` at `path` answers (`path` steps as in `seg_matches`) — through records (the
    /// last field of a name wins, spreads, a destructuring's rest), aliases, a local `fn`'s result, conditionals and the
    /// logical operators; what the search cannot see into (an import, another call) by its value summary. The component's own
    /// props at a path are recorded as that component's drops (`h.click`), for its applications.
    pub(super) fn reach_at<'e>(&self, x: &'e Expr, env: EId, path: &[String], seen: &mut FxHashSet<SId>, lets: &[(&'e str, &'e Expr)]) -> Option<String> where 'a: 'e {
        if path.is_empty() { return self.rejecting_answer(x, env, true, seen, &mut lets.to_vec()); }
        // what is here, then what it holds
        if path[0] == ALL && !self.drops.open_param(x, lets) {
            if let Some(a) = self.rejecting_answer(x, env, true, seen, &mut lets.to_vec()) { return Some(a); }
        }
        let top = self.drops.seen.borrow().is_none();
        if top { *self.drops.seen.borrow_mut() = Some(FxHashMap::default()); self.drops.lets_seen.borrow_mut().clear(); }
        let r = self.reach_step(x, env, path, seen, lets);
        if top { *self.drops.seen.borrow_mut() = None; }
        r
    }
    pub(super) fn reach_step<'e>(&self, x: &'e Expr, env: EId, path: &[String], seen: &mut FxHashSet<SId>, lets: &[(&'e str, &'e Expr)]) -> Option<String> where 'a: 'e {
        let summary = || value_rejects(&self.value_of(x, env), path).then(|| show(x));
        // a path that only grows (`a = { x: a.x.x }`): the summary decides
        if path.len() > 16 { return summary(); }
        let (seg, rest) = path.split_first().unwrap();
        let deep = seg == ALL;
        let rest = if deep { path } else { rest };
        let with = |s: String| { let mut v = vec![s]; v.extend(rest.iter().cloned()); v };
        // the step once what `given` names is left out: of everything held, each step but those
        let without = |given: &HashSet<String>| seg_without(if deep { "*" } else { seg }, given);
        match &x.k {
            ExprKind::Id(_) if self.drops.open_param(x, lets) => self.given_param(x, path, seen).or_else(summary),
            ExprKind::Id(n) => {
                if let Some(i) = lets.iter().rposition(|(m, _)| *m == n.as_str()) {
                    let way = self.drops.entered.borrow().iter().map(|e| e.2).chain(lets[..=i].iter().map(|(_, x)| *x as *const Expr)).collect();
                    let path = new_path(self.drops.lets_seen.borrow_mut().entry(way).or_default(), path)?;
                    return self.reach_at(lets[i].1, env, &path, seen, &lets[..i]);
                }
                let s = self.lookup(env, n)?;
                if self.syms[s].kind == SymKind::Props {
                    self.collect(Binder::Prop(self.syms[s].region), path, self.drops.stands.typed.get(&(x as *const Expr)));
                    return None;
                }
                let path = &self.drops.reach_first(s, path)?[..];
                let rest = if deep { path } else { &path[1..] };
                let first = match self.syms[s].expr.or(self.syms[s].val) {
                    // a list of what each turn answers
                    Some((y, ye)) if self.syms[s].row_list => self.reach_at(y, ye, rest, seen, &[]),
                    Some((y, ye)) => {
                        self.reach_at(y, ye, path, seen, &[])
                    }
                    // an item of a list: what the list holds
                    None => self.syms[s].row_of.or(self.syms[s].iter_of).and_then(|(xs, xe)| self.reach_at(xs, xe, &[&["*".to_string()], path].concat(), seen, &[]))
                        .or_else(summary), // an import: its value summary (MO-3)
                };
                // a source holds what any of its writes gives, too; a functional write answers its body, its parameter
                // the value before (followed through the other writes)
                // a field written (`h.click := v`) holds v at that field: a path through it reaches the rest in v (a key the
                // checker cannot read is any key); a functional write stores what its function answers there (W-1a)
                first.or_else(|| self.syms[s].writes.iter().find_map(|(w, we, wp)| {
                    let (w, we) = (*w, *we);
                    let at = &seg_under(path, &wp.iter().map(|k| k.clone().unwrap_or_else(|| "*".into())).collect::<Vec<_>>())?[..];
                    // a function written is applied as an updater (W-1a) — through aliases of one (`up = () => save; h.click := up`);
                    // its parameter is the value before: the source itself for a whole write (`h := c => ({ ...c, click: c.other })`)
                    let (we, results) = self.syms.written_results(w, we, if wp.is_empty() { x } else { &OPAQUE });
                    results.into_iter().find_map(|(value, locals)| self.reach_at(value, we, at, seen, &locals))
                }))
            }
            ExprKind::Rec(fields) => {
                // the last field of a name wins: walk back, each name given once
                let mut given: HashSet<String> = HashSet::new();
                for f in fields.iter().rev() {
                    match f {
                        Field::Kv { key, v, computed } => {
                            let known = computed.is_none();
                            if (!known || deep || seg_matches(seg, key)) && !(known && given.contains(key)) {
                                if let Some(a) = self.reach_at(v, env, rest, seen, lets) { return Some(a); }
                            }
                            if known { given.insert(key.clone()); }
                        }
                        Field::Spread(y) => {
                            if let Some(s2) = without(&given) {
                                if let Some(a) = self.reach_at(y, env, &with(s2), seen, lets) { return Some(a); }
                            }
                            // what it surely holds overrides what comes before
                            given.extend(self.syms.sure_keys(y, env, lets, 0));
                        }
                    }
                }
                None
            }
            // a list literal (fixed 2026-12-14 after review: `let xs = [save]; xs[0]("a")` dropped `save`'s rejection
            // unseen): the item at the index, every item for an index the checker cannot read; after a spread, any item may
            // be at any index
            ExprKind::Arr(items) => {
                let mut shifted = false;
                for (n, it) in items.iter().enumerate() {
                    if let ExprKind::Spread(y) = &it.k {
                        shifted = true;
                        if let Some(a) = self.reach_at(y, env, &with("*".into()), seen, lets) { return Some(a); }
                    } else if shifted || deep || seg_matches(seg, &n.to_string()) {
                        if let Some(a) = self.reach_at(it, env, rest, seen, lets) { return Some(a); }
                    }
                }
                None
            }
            // the rest of a destructuring: what it does not name
            ExprKind::Omit { e, keys } => {
                let s2 = without(&keys.iter().cloned().collect())?;
                self.reach_at(e, env, &with(s2), seen, lets)
            }
            ExprKind::Member { p, .. } if matches!(p.as_str(), "call" | "apply" | "bind") => summary(),
            ExprKind::Member { o, p, .. } => { let mut v = vec![seg_key(p)]; v.extend(path.iter().cloned()); self.reach_at(o, env, &v, seen, lets) }
            ExprKind::Index { o, i, .. } => {
                let mut v = vec![self.syms.key_of(i, env, lets).map(|k| seg_key(&k)).unwrap_or_else(|| "*".into())];
                v.extend(path.iter().cloned());
                self.reach_at(o, env, &v, seen, lets)
            }
            ExprKind::Call { .. } => self.answers_at(x, env, path, seen, lets).or_else(summary),
            ExprKind::If { t, f, .. } => self.reach_at(t, env, path, seen, lets).or_else(|| self.reach_at(f, env, path, seen, lets)),
            ExprKind::Bin { op, r, .. } if op == "&&" => self.reach_at(r, env, path, seen, lets),
            ExprKind::Bin { op, l, r } if matches!(op.as_str(), "||" | "??") => self.reach_at(l, env, path, seen, lets).or_else(|| self.reach_at(r, env, path, seen, lets)),
            ExprKind::Bin { .. } | ExprKind::Lit(_) => None,
            _ => summary(),
        }
    }
    /// `spread_answer`, with the component's own props it spreads on: the caller records them.
    pub(super) fn dropped_spread(&self, x: &'a Expr, env: EId, pat: &str, later: &HashSet<String>) -> Found { self.drops.searched(|| self.spread_answer(x, env, pat, later)) }
    pub(super) fn collect(&self, b: Binder, path: &[String], ty: Option<&String>) {
        let mut collect = self.drops.collect.borrow_mut();
        let Some(got) = collect.as_mut() else { return };
        if let Some(t) = ty {
            let mut memo = self.drops.plain.borrow_mut();
            let by_path = memo.entry(t.clone()).or_default();
            let plain = *by_path.entry(path.to_vec()).or_insert_with(|| self.drops.plain(t, path, 0));
            if plain { return; }
        }
        got.push((b, path.join("."), self.line));
    }
    /// The function a call calls, when it is written in this module, with what it is given.
    pub(super) fn called(&self, e: &Expr) -> Option<(uses::Frame<'a>, &'a [Expr], EId)> {
        let &(e, env, _) = self.walk.node(e)?;
        let ExprKind::Call { f, args, .. } = &e.k else { return None };
        Some((self.syms.frame_at(f, env)?, args, env))
    }
    /// A search that goes into the function a call calls: its parameters stand for the arguments there, and it may be entered
    /// again for another call — by one call again, inside itself, as often as it has arguments to pass round. Where that, the
    /// depth or the search's whole `fuel` ends, the call's value summary decides.
    fn entering(&self, e: &Expr, (frame, args, at): (uses::Frame<'a>, &'a [Expr], EId), seen: &FxHashSet<SId>, f: impl FnOnce(&mut FxHashSet<SId>) -> Option<String>) -> Option<String> {
        self.drops.walked(e, frame, Entered::Args(args, at), args.len(), || f(&mut seen.clone()))
    }
    /// What a parameter holds at `path`: what the call that led here gave it, else its callers' (`drop_collect`).
    fn given_param(&self, x: &Expr, path: &[String], seen: &mut FxHashSet<SId>) -> Option<String> {
        let &(frame, i) = self.drops.stands.param_at.get(&(x as *const Expr))?;
        let Some(at) = self.drops.entered.borrow().iter().rposition(|(f, ..)| *f == frame) else {
            self.collect(Binder::Param(frame, i), path, self.drops.stands.typed.get(&(x as *const Expr)));
            return None;
        };
        let below = self.drops.entered.borrow_mut().split_off(at);
        let rest = self.drops.stands.rests.get(&frame) == Some(&i);
        // a rest parameter's item n is what stands n after it
        let at = |j: usize| -> Option<&[String]> {
            if !rest { return (j == i).then_some(path); }
            if j < i { return None; }
            let (seg, more) = path.split_first()?;
            if seg == ALL { Some(path) } else { seg_matches(seg, &(j - i).to_string()).then_some(more) }
        };
        let item = |p: &[String]| std::iter::once("*".into()).chain(p.iter().cloned()).collect::<Vec<_>>();
        let found = match &below[0].1 {
            Entered::Args(args, env) => {
                let spread = args.iter().position(|a| matches!(a.k, ExprKind::Spread(_))).unwrap_or(args.len());
                args.iter().enumerate().find_map(|(j, a)| match &a.k {
                    ExprKind::Spread(xs) => (spread <= i || rest).then(|| self.reach_at(xs, self.walk.own_env(xs, *env), &item(if rest { at(i).unwrap_or_default() } else { path }), seen, &[])).flatten(),
                    _ => self.reach_at(a, self.walk.own_env(a, *env), if j > spread { path } else { at(j)? }, seen, &[]),
                })
            }
            Entered::Turns(t, env) => t.items.iter().find_map(|&j| self.reach_at(t.list, self.walk.own_env(t.list, *env), &item(at(j)?), seen, &[]))
                .or_else(|| self.reach_at(t.list, self.walk.own_env(t.list, *env), at(t.whole?)?, seen, &[]))
                .or_else(|| t.seed.and_then(|s| self.reach_at(s, self.walk.own_env(s, *env), at(0)?, seen, &[]))),
        };
        self.drops.entered.borrow_mut().extend(below);
        found
    }
    /// What an imported function's signature says its call answers: what an argument called at that path answers.
    fn answered_args(&self, e: &Expr, env: EId, seen: &mut FxHashSet<SId>) -> Option<String> {
        let &(e, at, _) = self.walk.node(e)?;
        let ExprKind::Call { f, args, .. } = &e.k else { return None };
        let ExprKind::Id(n) = &f.k else { return None };
        let s = self.lookup(at, n)?;
        self.syms[s].sig_answers.iter().find_map(|(i, p)| self.reach_at(args.get(*i)?, self.walk.own_env(&args[*i], env), p, seen, &[]))
    }
    /// What a call answers, at `path`: a function's of this module, a list's method's that hands on what the list holds.
    fn answers_at<'e>(&self, x: &'e Expr, env: EId, path: &[String], seen: &mut FxHashSet<SId>, lets: &[(&'e str, &'e Expr)]) -> Option<String> where 'a: 'e {
        let ExprKind::Call { f, args, .. } = &x.k else { return None };
        if let Some((name, t)) = uses::turns(f, args).filter(|(_, _)| !matches!(&f.k, ExprKind::Id(n) if self.lookup(env, n).is_some())) {
            let answers = matches!(name, "map" | "flatMap" | "reduce" | "reduceRight");
            let frame = self.walk.node(t.f).and_then(|&(g, ge, _)| self.syms.frame_at(g, ge)).filter(|_| answers);
            if let (Some(frame), Some(&(ExprKind::Call { f, args, .. }, at))) = (frame, self.walk.node(x).map(|n| (&n.0.k, n.1)).as_ref()) {
                let t = uses::turns(f, args).unwrap().1;
                let seed = t.seed;
                // an item of the list `map` answers is what one turn answers; `flatMap`'s, an item of it
                let one = match path.split_first() { Some((seg, rest)) if name == "map" && seg != ALL => rest, _ => path };
                let a = self.drops.walked(x, frame, Entered::Turns(t, at), 1, || self.frame_answers(frame, one, seen));
                return a.or_else(|| seed.and_then(|s| self.reach_at(s, self.walk.own_env(s, env), path, seen, &[])));
            }
        }
        if let Some((o, p)) = uses::method(f) {
            let item = match p {
                "find" | "findLast" | "at" | "pop" | "shift" => path,
                "filter" | "slice" | "toSorted" | "toReversed" | "sort" | "reverse" | "splice" | "toSpliced" | "with" | "concat" | "flat" | "fill" | "copyWithin" => match path.split_first() {
                    Some((seg, rest)) => if seg == ALL { path } else { rest },
                    None => return None,
                },
                _ => return None,
            };
            let item = [&["*".to_string()], item].concat();
            return self.reach_at(o, env, &item, seen, lets).or_else(|| args.iter().filter(|_| p == "concat").find_map(|a| self.reach_at(a, env, &item, seen, lets)));
        }
        if let ExprKind::Id(n) = &f.k {
            if let ("filter", [xs, ..], None) = (n.as_str(), args.as_slice(), self.lookup(env, n)) { return self.reach_at(xs, env, path, seen, lets); }
            if lets.iter().any(|(m, _)| *m == n.as_str()) { return None; }
        }
        let site @ (frame, ..) = self.called(x)?;
        if matches!(frame, uses::Frame::Decl(Decl::Action { .. } | Decl::Server { .. })) { return None; }
        self.entering(x, site, seen, |seen| self.frame_answers(frame, path, seen))
    }
    /// What a function answers, at `path`.
    fn frame_answers(&self, frame: uses::Frame<'a>, path: &[String], seen: &mut FxHashSet<SId>) -> Option<String> {
        match frame {
            uses::Frame::Decl(Decl::Fn { tail, .. }) => self.reach_at(tail, self.walk.own_env(tail, 0), path, seen, &[]),
            uses::Frame::Expr(Expr { k: ExprKind::Fn { params, body, stmts, .. }, .. }) => {
                let locals: Lets<'a> = params.iter().map(|p| (p.as_str(), &OPAQUE)).collect();
                let mut out = Vec::new();
                match stmts { Some(ss) => returned_scoped(ss, &locals, &mut out), None => out.push((&**body, locals)) }
                out.into_iter().find_map(|(x, lets)| self.reach_at(x, self.walk.own_env(x, 0), path, seen, &lets))
            }
            _ => None,
        }
    }
    /// `rejecting_action`, with the component's own props it reaches in a dropping position: the caller records them.
    pub(in crate::check) fn dropped_action(&self, e: &Expr, env: EId, call: bool) -> Found { self.drops.searched(|| self.rejecting_action(e, env, call)) }
}
impl<'a> Walk<'a> {
    /// G7: the calls whose promise `e` answers, as its position handles them (`await`, `return`, a statement, a local).
    /// Where an expression stands, once the walk has been there: a closure's parameters and a body's own locals are named
    /// in an env of their own (`env` is its caller's: the closure's, or the component's). The reference's `ownEnv`.
    pub(in crate::check) fn own_env(&self, e: &Expr, env: EId) -> EId { self.node(e).map_or(env, |n| n.1) }
}
impl<'a> Drops<'a> {
    /// Whether `e` names a parameter, and what it is given here is not known: an updater's is the value before.
    fn open_param(&self, e: &Expr, lets: &[(&str, &Expr)]) -> bool {
        let ExprKind::Id(n) = &e.k else { return false };
        self.stands.param_at.contains_key(&(e as *const Expr)) && lets.iter().rev().find(|(m, _)| m == n).is_none_or(|(_, x)| std::ptr::eq(*x, &OPAQUE))
    }
    /// `path`, when `s` is reached at it for the first time in this search
    fn reach_first<'p>(&self, s: SId, path: &'p [String]) -> Option<std::borrow::Cow<'p, [String]>> {
        new_path(self.seen.borrow_mut().as_mut()?.entry(s).or_default(), path)
    }
    /// A search from where nothing has been entered: the action it found, and the binders' values it reached instead.
    pub(super) fn searched(&self, f: impl FnOnce() -> Option<String>) -> Found {
        let prev = self.collect.replace(Some(Vec::new()));
        // a value the search asks for may start a search of its own
        let outer = (self.entered.take(), self.crossed.take(), self.fuel.replace((0, 512)), self.seen.take(), self.lets_seen.take());
        let name = f();
        let got = self.collect.replace(prev).unwrap_or_default();
        self.entered.replace(outer.0);
        if self.collect.borrow().is_some() { self.crossed.replace(outer.1); }
        self.fuel.set(outer.2);
        self.seen.replace(outer.3);
        self.lets_seen.replace(outer.4);
        (name, got)
    }
    /// Whether a written type surely has no function at `path` whose answer could be a promise.
    pub(super) fn plain(&self, t: &str, path: &[String], depth: usize) -> bool {
        if depth > 8 { return false; }
        let ms = ty_members(t, false);
        !ms.is_empty() && ms.iter().all(|m| {
            if ty_scalar(m) { return true; }
            if let Some(to) = self.stands.types.opened(Some(m.clone())).filter(|to| to != m) { return self.plain(&to, path, depth + 1); }
            let Some(ty) = crate::ty::parse(m) else { return false };
            let item = ty.step(&TStep::Elem);
            let answers = ty.step(&TStep::Call);
            match path.split_first() {
                None => item.is_some() || m.starts_with('{') || answers.is_some_and(|r| ty_scalar(&r) && !ty_members(&r, false).iter().any(|x| x == "void")),
                Some((seg, rest)) => {
                    let deep = seg == ALL;
                    let rest = if deep { path } else { rest };
                    if let Some(t) = item { return (deep || seg.contains('*') || seg.chars().all(|c| c.is_ascii_digit())) && self.plain(&t, rest, depth + 1); }
                    if answers.is_some() { return deep && self.plain(m, &[], depth + 1); }
                    let Some(fs) = ty.fields() else { return false };
                    if deep || seg.contains('*') { return fs.iter().all(|f| self.plain(&f.1, rest, depth + 1)); }
                    fs.iter().find(|f| &f.0 == seg).is_some_and(|f| self.plain(&f.1, rest, depth + 1))
                }
            }
        })
    }
    pub(super) fn walked(&self, e: &Expr, frame: uses::Frame<'a>, given: Entered<'a>, again: usize, f: impl FnOnce() -> Option<String>) -> Option<String> {
        let (depth, fuel) = self.fuel.get();
        if depth == 32 || fuel == 0 || self.entered.borrow().iter().filter(|x| x.2 == e as *const Expr).count() > again { return None; }
        self.fuel.set((depth + 1, fuel - 1));
        self.entered.borrow_mut().push((frame.key(), given, e));
        let r = f();
        self.entered.borrow_mut().pop();
        self.fuel.set((depth, self.fuel.get().1));
        r
    }
    pub(super) fn add_drops(&mut self, got: Vec<(Binder, String, i64)>, why: &str) -> bool {
        let mut grew = false;
        for (b, path, line) in got {
            grew |= match b {
                Binder::Prop(c) => self.add_drop(c, path, line),
                Binder::Param(..) => {
                    let m = self.unhandled.entry(b).or_default();
                    if m.contains_key(&path) { false } else { m.insert(path, why.into()); true }
                }
            };
        }
        grew
    }
}
impl<'a> Names<'a> {
        /// G7: a computed key the checker can read: a literal, or a name bound to one (`key = "click"`).
    pub(in crate::check) fn key_of<'e>(&self, i: &'e Expr, env: EId, lets: &[(&'e str, &'e Expr)]) -> Option<String> where 'a: 'e {
        let (mut x, mut xe, mut ls, mut seen) = (i, env, lets.to_vec(), HashSet::new());
        loop {
            let ExprKind::Id(n) = &x.k else { return lit_key(x) };
            if let Some(j) = ls.iter().rposition(|(m, _)| *m == n.as_str()) { x = ls[j].1; ls.truncate(j); continue; }
            let s = self.lookup(xe, n)?;
            if !seen.insert(s) { return None; }
            let (y, ye) = self[s].expr.or(self[s].val)?;
            (x, xe) = (y, ye);
            ls.clear();
        }
    }
    /// G7: the keys a spread surely gives — a record literal's names (through its own spreads and aliases of it).
    fn sure_keys<'e>(&self, x: &'e Expr, env: EId, lets: &[(&'e str, &'e Expr)], depth: usize) -> Vec<String> where 'a: 'e {
        if depth > 8 { return vec![]; }
        match &x.k {
            ExprKind::Rec(fields) => fields.iter().flat_map(|f| match f {
                Field::Spread(y) => self.sure_keys(y, env, lets, depth + 1),
                Field::Kv { key, computed: None, .. } => vec![key.clone()],
                Field::Kv { .. } => vec![],
            }).collect(),
            ExprKind::Id(n) => {
                if let Some(i) = lets.iter().rposition(|(m, _)| *m == n.as_str()) { return self.sure_keys(lets[i].1, env, &lets[..i], depth + 1); }
                let Some(s) = self.lookup(env, n) else { return vec![] };
                if matches!(self[s].kind, SymKind::Props | SymKind::Source) { return vec![]; }
                match self[s].expr.or(self[s].val) { Some((y, ye)) => self.sure_keys(y, ye, &[], depth + 1), None => vec![] }
            }
            _ => vec![],
        }
    }
    // A functional write stores the returned value. Each return sees only its own enclosing locals.
    pub(in crate::check) fn written_results<'e>(&self, w: &'a Expr, env: EId, previous: &'e Expr) -> (EId, Vec<(&'e Expr, Lets<'e>)>) where 'a: 'e {
        let (mut f, mut scope) = (w, env);
        let mut seen = HashSet::new();
        while let ExprKind::Id(n) = &f.k {
            let Some(s) = self.lookup(scope, n) else { break };
            let sym = &self[s];
            if !seen.insert(s) || matches!(sym.kind, SymKind::Source | SymKind::Props | SymKind::Action) { break; }
            if let (Some(Decl::Fn { params, .. }), Some((tail, fe))) = (sym.fn_decl, sym.fn_tail) {
                let locals = params.iter().enumerate().map(|(i, p)| (p.name.as_str(), if i == 0 { previous } else { &OPAQUE })).collect();
                return (fe, vec![(tail, locals)]);
            }
            let Some(alias) = sym.expr.or(sym.val) else { break };
            (f, scope) = alias;
        }
        let ExprKind::Fn { params, body, stmts, .. } = &f.k else { return (env, vec![(w, vec![])]) };
        let locals: Lets<'e> = params.iter().enumerate().map(|(i, p)| (p.as_str(), if i == 0 { previous } else { &OPAQUE })).collect();
        let mut out = Vec::new();
        if let Some(ss) = stmts { returned_scoped(ss, &locals, &mut out); }
        else { out.push((body.as_ref(), locals)); }
        (scope, out)
    }
}
