//! Statements of imperative scope (07 §5, W, AC).

use super::*;

impl<'a> Checker<'a> {
    // Inferred handlers only. A named action can share its caller's hold.
    // Do not speculate about control flow or a call that could start work.
    pub(super) fn check_guess_work(&mut self, body: &[Stmt], env: EId) {
        let mut first = None;
        for s in body {
            match &s.k {
                StmtKind::Optimistic { target, .. } => { first.get_or_insert((&target.name, s.line)); }
                StmtKind::Let { e, .. } if Self::simple_read(e) => {}
                StmtKind::Expr(Expr { k: ExprKind::Call { f, args, .. }, .. })
                    if matches!(&f.k, ExprKind::Id(n) if matches!(n.as_str(), "onFlush" | "onSettled") && self.lookup(env, n).is_none()) &&
                        matches!(args.as_slice(), [Expr { k: ExprKind::Fn { .. }, .. }]) => {}
                _ => return,
            }
        }
        if let Some((name, line)) = first {
            let msg = format!("This handler guesses `{name}` without an await, refresh or separate action call. The guess ends with its hold. Start the work it anticipates, or use a plain write for a lasting change to a source.");
            self.report.advise(Span::NONE, line as i64, "GUESS_WITHOUT_WORK", "AC-1b", msg);
        }
    }

    // Advice never recommends moving a nested call, a command, a
    // suspension or a statement-bodied closure across an await.
    fn simple_read(e: &Expr) -> bool {
        match &e.k {
            ExprKind::Lit(_) | ExprKind::Id(_) | ExprKind::Use(_) => true,
            ExprKind::Fn { body, stmts: None, .. } => Self::simple_read(body),
            ExprKind::Member { .. } | ExprKind::Index { .. } | ExprKind::Tpl(_) | ExprKind::Arr(_) |
            ExprKind::Rec(_) | ExprKind::If { .. } | ExprKind::Bin { .. } | ExprKind::Un { .. } |
            ExprKind::Spread(_) | ExprKind::Peek(_) =>
                children(Node::E(e), false).into_iter().all(|n| matches!(n, Node::E(x) if Self::simple_read(x))),
            _ => false,
        }
    }

    pub(super) fn stmts(&mut self, ss: &'a [Stmt], env0: EId, ctx: Ctx) {
        let region = self.reg(env0);
        let env = self.syms.env(Some(env0), region);
        // 99, advice (ASYNC_WATERFALL): the last question this run awaited, and the locals bound since
        let mut asked: Option<(String, HashSet<String>)> = None;
        let mut guessed = HashSet::new();
        // a statement's diagnostics are placed on its own line; what follows the block, where it was
        let line0 = self.line;
        // whether each `let`'s name is read after it (`flow_why`), read once for the block
        let used_after = std::cell::OnceCell::new();
        // and whether it is read, a chain of dead copies not counting (`release_stmt`)
        let copies: std::cell::OnceCell<Vec<bool>> = std::cell::OnceCell::new();
        for (at, s) in ss.iter().enumerate() {
            self.line = s.line as i64;
            if let StmtKind::Let { e, .. } | StmtKind::Expr(e) = &s.k {
                let t = if let ExprKind::Catch { e: inner, .. } = &e.k { &**inner } else { e };
                if let ExprKind::Await { e: q, .. } = &t.k {
                    let question = self.syms.pure_question(q, env) && !matches!(&e.k, ExprKind::Catch { alt, .. } if !Self::simple_read(alt));
                    if let (Some((first, bound)), true) = (&asked, question) {
                        let mut names = IndexSet::new();
                        free_names(q, &HashSet::new(), &mut names);
                        if !names.iter().any(|n| bound.contains(strip_pre(n))) {
                            let msg = format!("`await {}` reads nothing that `await {first}` answered: asked one after the other, the second waits for the first for nothing — ask both first and await them together (`let [a, b] = await Promise.all([f(…), g(…)])`), or make each an equation (`a = await f(…)`), which Solid asks side by side", show(q));
                            self.report.advise(Span::NONE, self.line, "ASYNC_WATERFALL", "R-pending", msg);
                        }
                    }
                    asked = question.then(|| (show(q), HashSet::new()));
                } else if !matches!(s.k, StmtKind::Let { .. }) || !Self::simple_read(e) {
                    asked = None;
                }
            } else {
                asked = None;
            }
            if let (Some((_, bound)), StmtKind::Let { name, .. }) = (&mut asked, &s.k) {
                bound.insert(name.clone());
            }
            // A discarded answer cannot supply this guess. A follow-up edit
            // to an earlier guess may intentionally wait for confirmation.
            if let StmtKind::Optimistic { target, e } = &s.k {
                let name = &target.name;
                if ctx.in_action && guessed.insert(name) && at > 0 {
                    if let StmtKind::Expr(Expr { k: ExprKind::Await { e: q, .. }, .. }) = &ss[at - 1].k {
                        if matches!(q.k, ExprKind::Call { .. }) && Self::simple_read(e) &&
                            target.path.iter().all(|p| !matches!(p, PathSeg::Expr(x) if !Self::simple_read(x))) {
                            let msg = format!("The guess for `{name}` only appears after `await {}` finishes. To show it while the request runs, move the guess before the await.", show(q));
                            self.report.advise(Span::NONE, self.line, "GUESS_AFTER_AWAIT", "AC-3", msg);
                        }
                    }
                }
            }
            let used_later = matches!(s.k, StmtKind::Let { .. }) && copies.get_or_init(|| super::releases::copies_used(ss))[at];
            self.release_stmt(s, &ss[at + 1..], env, ctx, used_later);
            // G7: a local holding a rejecting promise must handle it on every path before another suspension or exit.
            if let StmtKind::Let { e, .. } | StmtKind::Expr(e) | StmtKind::Return(Some(e)) = &s.k {
                if let StmtKind::Let { name, .. } = &s.k {
                    let flow_why = || {
                        let used: &Vec<bool> = used_after.get_or_init(|| bound_used_after(ss));
                        if !used[at] { return Some("is never used after it is bound"); }
                        let left = |held| {
                            let (fall, drop) = promise_flow(&ss[at + 1..], name, &mut Flow { held, caught: false, threw: false });
                            fall == Some(true) || drop
                        };
                        (left(false) && !(crate::awaits::held_answers(&ss[at..]).contains(&std::ptr::from_ref(e)) && !left(true))).then_some("is not handled on every path before another await or exit")
                    };
                    // judged in `resolve_drops`, once every write is known (a later `h.click := c => save`)
                    if let Some(why) = flow_why() { self.drops.local(e, env, self.line, name.clone(), why); }
                }
                self.drops.promise_handled(e);
            }
            if let StmtKind::Let { e, .. } | StmtKind::Expr(e) = &s.k {
                let t = if let ExprKind::Catch { e: inner, .. } = &e.k { &**inner } else { e };
                if let ExprKind::Await { .. } = &t.k {
                    self.calls.awaits_statement(t);
                }
            }
            match &s.k {
                StmtKind::Let { name, e, .. } => {
                    let updater = self.updater_positions(name, e, env); // MO-10i: a named draft callback
                    self.expr(e, env, ctx, None);
                    let captures = self.stored(e, env, false);
                    let ret = self.stored(e, env, true);
                    let mut sym = Sym::new(SymKind::Value, name, region, self.line);
                    sym.updater = updater;
                    sym.captures = captures;
                    sym.ret_captures = Some(ret);
                    sym.val = Some((e, env)); // MO-10k
                    let id = self.syms.new_sym(sym);
                    if matches!(e.k, ExprKind::Fn { .. }) {
                        self.closures.bound_to(e, id);
                    }
                    self.syms.put(env, name.clone(), id);
                }
                StmtKind::Expr(e) => {
                    if ctx.imperative { self.confined.command(e); }
                    // EF-5b (2026-12-14): a statement that is only a function's name or field path does nothing
                    // (`return () => { stop }`, `onClick={() => { props.onCycle }}`)
                    if s.to.is_none() && (matches!(e.k, ExprKind::Id(_)) || (matches!(e.k, ExprKind::Member { .. } | ExprKind::Index { .. }) && field_path(e).is_some())) && (self.fn_valued(e, env) || self.syms.answered_fn(e, env)) {
                        let x = show(e);
                        self.err("NAMED_NOT_CALLED", "EF-5b", format!("`{x}` names a function and does not call it: the statement does nothing — call it, `{x}()`"));
                    }
                    // G7: a rejecting action called and not awaited: its failure reaches no one
                    self.drops.call(e, env, self.line, None);
                    self.expr(e, env, ctx, None);
                }
                StmtKind::Throw(e) => {
                    self.sink(e, env, "thrown, to whichever boundary catches it".into());
                    self.expr(e, env, ctx, None)
                }
                StmtKind::Return(e) => {
                    if let Some(e) = e {
                        self.expr(e, env, ctx, None);
                    }
                }
                // 07 §5: a loop over what `e` holds now; its variable is a constant of each turn
                StmtKind::For { name, e, body } => {
                    self.expr(e, env, ctx, None);
                    let lenv = self.syms.env(Some(env), region);
                    let mut v = Sym::new(SymKind::Value, name, region, self.line);
                    v.srcs.push((e, env)); // MO-10k
                    v.iter_of = Some((e, env));
                    v.borrowed = self.syms.row_place(e, env, &mut HashSet::new());
                    // MO-10i: a turn of a loop over a path of a draft is a place of that draft
                    if let Some(d) = self.syms.draft_place(e, env) {
                        v.js_draft = true;
                        v.draft_fn = self.syms[d].draft_fn;
                    }
                    let v = self.syms.new_sym(v);
                    self.syms.put(lenv, name.clone(), v);
                    self.stmts(body, lenv, ctx);
                }
                StmtKind::Write { target, e } | StmtKind::Optimistic { target, e } => {
                    // ST-4d (2026-11-22): rows written out with two alike keys, where a keyed list is written or guessed —
                    // the new value, or what an updater answers (`rows := rs => [{ id: 9 }, { id: 9 }, ...rs]`)
                    if target.path.is_empty() && !target.is_ctx() {
                        if let Some(t) = self.lookup(env, &target.name) {
                            if let Some(k) = self.syms[t].row_key.clone() {
                                let val = match &e.k {
                                    ExprKind::Fn { body, stmts: None, .. } => &**body,
                                    _ => e,
                                };
                                if let Some(v) = duplicate_key(val, &k) {
                                    let name = self.syms[t].name.clone();
                                    self.err("DUPLICATE_KEY", "ST-4d", format!("{name} is keyed by {k}, and two of the rows written here have {k}: {v} — a key names one row: rows with one key share one identity, so one's state shows for both, or one is dropped. Give each row its own {k}"));
                                }
                            }
                        }
                    }
                    // W-1a: a functional write's function is given the slot's value: it answers the next one, and does
                    // not change the one it is given
                    if let ExprKind::Fn { params, .. } = &e.k {
                        if !params.is_empty() && (target.is_ctx() || matches!(s.k, StmtKind::Optimistic { .. }) ||
                            self.lookup(env, &target.name).is_some_and(|t| self.syms[t].kind == SymKind::Source)) {
                            self.closures.borrows(e, vec![Some(format!("the value the write is given ({})", params[0]))]);
                        }
                    }
                    // G7: what a source record holds after a write, for the drops that follow it (`reach_step`); a function
                    // written is an updater, applied to the value (W-1a, W-6): its promise is dropped
                    if !target.is_ctx() {
                        if let Some(t) = self.lookup(env, &target.name).filter(|&t| self.syms[t].kind == SymKind::Source) {
                            // a computed key the checker can read (`h[1]`, `h[k]` for `k = "other"`) is that key; any other is any key
                            let wp = target.path.iter().map(|k| match k {
                                PathSeg::Name(n) => Some(n.clone()),
                                PathSeg::Expr(x) => self.syms.key_of(x, env, &[]),
                            }).collect();
                            self.syms.edit(t).writes.push((e, env, wp));
                            if target.path.is_empty() {
                                // SC-2d
                                self.runs.writes(t, e, env);
                            }
                        }
                    }
                    // a function written answers what is stored: a promise there is unhandled
                    self.drops.call(e, env, self.line, Some(target.name.clone()));
                    self.sink(e, env, format!("written to {}", target.name));
                    let op = if matches!(&s.k, StmtKind::Optimistic { .. }) { "optimistic" } else { "write" };
                    if ctx.server {
                        self.err(
                            "SERVER_WRITE",
                            "SF-4",
                            format!(
                                "a server function writes {}{}: return the value, and write it in the action that awaited the call (`let r = await f(…); {} := r`)",
                                if target.is_ctx() { "use " } else { "" },
                                target.name,
                                target.name
                            ),
                        );
                        for p in &target.path {
                            if let PathSeg::Expr(x) = p {
                                self.expr(x, env, ctx, None);
                            }
                        }
                        self.expr(e, env, ctx, None);
                        continue;
                    }
                    if self.sites.is_some() { self.note_site(&target.name, s.span, env); }
                    let mut tsym = None;
                    if target.is_ctx() {
                        if let Some(c) = self.ctx_of(&target.name, env) {
                            self.model.write(Some(c), op, !target.path.is_empty());
                            let info = self.syms[c].ctx.clone().unwrap();
                            self.calls.needs(UseRec { region, name: info.key.clone(), line: self.line, display: target.name.clone() });
                            if !info.source {
                                self.err_at(s.span, "WRITE_TO_NON_SOURCE", "O-4", format!("context {} is read beneath its provision: call an action it provides that writes it", target.name));
                            }
                        }
                    } else {
                        tsym = self.resolve(&target.name, env, ctx, s.span);
                        if op == "write" && !target.path.is_empty() && tsym.is_some_and(|t| self.syms[t].js_draft) {
                            // MO-10i: a path of a library's draft: the library's write, not a source's
                            self.draft_here(tsym.unwrap(), &target.name);
                            // W-6: an updater is applied in place, as this statement
                            if matches!(&e.k, ExprKind::Fn { params, stmts: None, .. } if params.len() == 1) {
                                self.closures.updates_path(e);
                            }
                            for p in &target.path {
                                if let PathSeg::Expr(x) = p {
                                    self.expr(x, env, ctx, None);
                                }
                            }
                            self.expr(e, env, ctx, None);
                            continue;
                        }
                        self.model.write(tsym, op, !target.path.is_empty());
                        if let Some(t) = tsym {
                            self.peeks.changes(t); // E-5a
                            self.transient.write(t, s); // AC-1p
                            let k = self.syms[t].kind;
                            // AC-3: a guess may sit over an equation (Solid's createOptimistic(fn)); it is not a write of the truth
                            let guessable = op == "optimistic" && k == SymKind::Eq && self.syms[t].eq_decl.is_some() && !self.syms[t].param && self.syms[t].imported.is_none();
                            if guessable && self.syms[t].eq_decl == Some(true) {
                                self.err_at(s.span,
                                    "GUESS_ON_DEFERRED",
                                    "AC-3",
                                    format!("{} is deferred: its value is a lagging copy (V-16), so nothing would confirm a guess on it — guess the equation it lags", target.name),
                                );
                            } else if guessable && self.syms[t].row_list {
                                self.err_at(s.span, "WRITE_TO_NON_SOURCE", "RG-2d", format!("{} is a row list: its rows are instances (RG-6d), which a guess would replace — guess a source its rows read, or call a row's action", target.name));
                            } else if guessable {
                            } else if let Some((list, outer)) = self.syms[t].row_of {
                                let hint = match &list.k {
                                    ExprKind::Id(name) => {
                                        let key = self.lookup(outer, name).and_then(|id| self.syms[id].row_key.as_deref());
                                        match key {
                                            Some(key) => format!("pass `{}.{key}` to an action that updates `{name}` by key", target.name),
                                            None => format!("call an action that updates the source behind `{name}`"),
                                        }
                                    }
                                    _ => "call an action that updates the list's source".to_string(),
                                };
                                self.err_at(s.span, "WRITE_TO_NON_SOURCE", "W-1", format!("{} is a read-only row — {hint}", target.name));
                            } else if k != SymKind::Source {
                                let what = match k {
                                    SymKind::Eq => "an equation".to_string(),
                                    SymKind::Props => "props".to_string(),
                                    k => format!("a {}", k.as_str()),
                                };
                                let hint = if self.syms[t].js_draft {
                                    format!(" — a library's draft is written along its paths (`{}.field := …`), or the callback returns the new value (MO-10i)", target.name)
                                } else if k == SymKind::Value && !target.path.is_empty() {
                                    " — a field of a callback's parameter is written only when the library declares it a draft, `(draft state: T) => void` (MO-10i)".to_string()
                                } else if k == SymKind::Props || k == SymKind::Value || self.syms[t].param {
                                    " — a source is written only in the region that declares it: have its owner pass an action that writes it (O-4)".to_string()
                                } else {
                                    String::new()
                                };
                                self.err_at(s.span, "WRITE_TO_NON_SOURCE", "W-1", format!("{} is {}: only sources are written{}", target.name, what, hint));
                            } else if let Some(imp) = self.syms[t].imported.clone() {
                                self.err_at(s.span,
                                    "WRITE_TO_NON_SOURCE",
                                    "MO-2",
                                    format!("{} is a source of {}{}: a module boundary is a value boundary — write it through an action {} exports", target.name, imp, self.syms[t].origin, imp),
                                );
                            }
                        }
                    }
                    if op == "optimistic" {
                        if !ctx.in_action {
                            self.err("GUESS_OUTSIDE_HOLD", "AC-3", "a guess outside an action: it needs a hold to live in — an apply block is never an action (its return is the cleanup, EF-5): declare one, `action save(v) { guess … }`, and call it from the block".into());
                        }
                    }
                    for p in &target.path {
                        if let PathSeg::Expr(x) = p {
                            self.expr(x, env, ctx, None);
                        }
                    }
                    let place = write_place(target, op == "optimistic");
                    self.closures.write(e, env, self.line, place);
                    self.expr(e, env, ctx, None);
                    self.later.push(Later::Escape { target, e, tsym, env, line: self.line }); // O-3: after every fn's result is known
                }
                StmtKind::Refresh(name) | StmtKind::Affects(name) => {
                    let is_refresh = matches!(&s.k, StmtKind::Refresh(_));
                    if ctx.server {
                        self.err(
                            "SERVER_CAPTURE",
                            "SF-3",
                            format!("`{} {}` in a server function's body: it is the client's (do it in the action that awaited the call)", if is_refresh { "refresh" } else { "affects" }, name),
                        );
                        continue;
                    }
                    let t = self.resolve(name, env, ctx, s.span);
                    // AC-4: `refresh f`, each live answer that called f
                    if let Some(f) = t.filter(|&t| is_refresh && matches!(self.syms[t].kind, SymKind::Import | SymKind::Fn | SymKind::Server)) {
                        self.clicked.refresh_loader(f, self.line, env);
                        continue;
                    }
                    if let Some(t) = t {
                        self.peeks.changes(t); // E-5a
                    }
                    if is_refresh {
                        self.model.write(t, "refresh", false);
                        if let Some(t) = t {
                            self.clicked.refresh(t, self.line);
                            let k = self.syms[t].kind;
                            if !(k == SymKind::Eq || (k == SymKind::Source && self.syms[t].question)) {
                                self.err("INVALID_REFRESH_TARGET", "AC-4", format!("{} has no question to re-ask", name));
                            }
                        }
                    } else {
                        self.model.write(t, "affects", false);
                        if let Some(t) = t {
                            if !self.syms[t].kind.reactive() {
                                self.err("INVALID_AFFECTS_TARGET", "AC-5", format!("{} is not reactive", name));
                            }
                        }
                    }
                }
                StmtKind::Action(body) => {
                    if ctx.server {
                        self.err("SERVER_CAPTURE", "SF-3", "`action { … }` in a server function's body: it is the client's (do it in the action that awaited the call)".into());
                        continue;
                    }
                    self.comp("action", env, Some("(inline)".into()), None, |c| c.stmts(body, env, Ctx { in_action: true, ..Ctx::imperative() }));
                    self.walk.acts(ActionRec { name: "(inline)".into(), body, env, line: self.line, rejects: None });
                    self.run_checks(body, true, &[], false, env);
                }
                StmtKind::Sif { c, t, f } => {
                    self.confined.whole_here(c); // MO-10f: a condition reads no field
                    self.component_test(c);
                    self.expr(c, env, ctx, None);
                    self.stmts(t, env, ctx);
                    self.stmts(f, env, ctx);
                }
                StmtKind::Try { body, catch_name, catch_classes, handler, fin } => {
                    if handler.is_some() { self.catch_without_await(body, env); }
                    self.stmts(body, env, ctx);
                    if let Some(cs) = catch_classes {
                        for n in cs {
                            self.err_class(n, env);
                        }
                    }
                    if let Some(h) = handler {
                        let henv = self.syms.env(Some(env), region);
                        if let Some(n) = catch_name {
                            self.syms.set_value(henv, n, self.line);
                        }
                        self.stmts(h, henv, ctx);
                    }
                    if let Some(f) = fin {
                        self.stmts(f, env, ctx);
                    }
                }
            }
        }
        self.line = line0;
    }
}
impl<'a> Names<'a> {
    pub(super) fn pure_question(&self, q: &Expr, env: EId) -> bool {
        let ExprKind::Call { f, args, .. } = &q.k else { return false };
        let ExprKind::Id(name) = &f.k else { return false };
        if !args.iter().all(Checker::simple_read) { return false; }
        let mut id = self.lookup(env, name);
        let mut seen = HashSet::new();
        while let Some(i) = id {
            if !seen.insert(i) { break; }
            let s = &self[i];
            if s.kind == SymKind::Import { return !s.io; }
            let Some((alias, scope)) = s.val else { break };
            let ExprKind::Id(n) = &alias.k else { break };
            id = self.lookup(scope, n);
        }
        false
    }
}

pub(super) fn write_place(t: &Target, guess: bool) -> String {
    let mut place = format!("{}{}", if guess { "guess " } else if t.is_ctx() { "use " } else { "" }, t.name);
    for p in &t.path { match p {
        PathSeg::Name(k) => place.push_str(&format!(".{k}")),
        PathSeg::Expr(e) => place.push_str(&format!("[{}]", show(e))),
    } }
    place
}
