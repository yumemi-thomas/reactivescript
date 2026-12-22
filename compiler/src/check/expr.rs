//! An expression: its names, and what may stand in it, where (E, R, SC-1).

use super::*;

fn prelude_name(name: &str, ctx: Ctx) -> bool {
    builtin(name) || ctx.imperative && (name == "log" || DOLLAR_PARAM.is_match(name))
}

impl<'a> Checker<'a> {
    pub(super) fn resolve(&mut self, name: &str, env: EId, ctx: Ctx, span: Span) -> Option<SId> {
        if let Some(s) = self.lookup(env, name) {
            if let Some(c) = self.syms[s].no_props.clone() {
                self.err_at(span, "UNBOUND", "RG-4b", format!("{} is not declared here: component {} declares no props — declare what it takes, `component {}(props: {{ … }})`, and pass it where it is applied", name, c, c));
            }
            self.sided(s, ctx);
            return Some(s);
        }
        if prelude_name(name, ctx) {
            self.err_at(span, "UNBOUND", "SCOPE", format!("{name} is a built-in value. Use the name of a declared source or equation here"));
            return None;
        }
        let message = match name {
            "Promise" => "Promise is used in one form, awaited where it is written: `await Promise.all(xs.map(x => ask(x)))`, one ask for each item, or `await Promise.all([ask(a), ask(b)])`. For anything else write a JS helper that answers a promise, and declare it.".into(),
            "JSON" => "JSON is not an RX built-in. Use `str(value)` to display data. For parsing, import a helper that validates the input and handles invalid JSON.".into(),
            "Object" => "Object is not an RX built-in. Copy a record with `{ ...record }`. For other operations, use `import pure` only for a helper that can safely repeat without changing its inputs.".into(),
            "Date" => "Date is not an RX built-in. Read the clock in a JS helper imported without `pure`. Call it from an action or handler and store the result in a source.".into(),
            "parseInt" => "parseInt is not an RX built-in. Use `Number(text)` to convert a whole numeric string. For prefix or radix parsing, use `import pure` with a deterministic JS helper.".into(),
            _ => format!("{name} is not declared here (a component sees its declaration site, not its caller — RG-7a)"),
        };
        self.err_at(span, "UNBOUND", "SCOPE", message);
        None
    }
    /// 12 SF-3/SF-5: what a name may be on this side.
    fn sided(&mut self, s: SId, ctx: Ctx) {
        self.sides.named(s, ctx.server);
        let (name, kind, side) = (self.syms[s].name.clone(), self.syms[s].kind, self.syms[s].side);
        if !ctx.server {
            if side == Some(Side::Server) {
                self.err("SERVER_ONLY", "SF-5a", format!("{} is `server` JS: it is not in the client bundle — call it in a `server fn` body", name));
            }
            return;
        }
        if side == Some(Side::Client) {
            self.err("CLIENT_IN_SERVER", "SF-5c", format!("{} is `client` JS and this is a server function's body", name));
            return;
        }
        let what = if self.syms.constant_eq(s) {
            None
        } else if kind.reactive() {
            Some(match kind {
                SymKind::Source => "a source",
                SymKind::Eq => "an equation",
                _ => "the component's props",
            })
        } else {
            match kind {
                SymKind::Context => Some("a context"),
                SymKind::Comp => Some("a component"),
                SymKind::Action => Some("a client action"),
                _ => None,
            }
        };
        let via = if what.is_some() { None } else if kind == SymKind::Fn { self.syms.reach(s, &mut HashMap::new()).map(|(by, what)| by.into_iter().chain([what]).collect::<Vec<_>>().join(" → ")) } else { None };
        if what.is_some() || via.is_some() {
            let w = match what {
                Some(w) => w.to_string(),
                None => format!("a fn that reads {}", via.unwrap()),
            };
            self.err(
                "SERVER_CAPTURE",
                "SF-3",
                format!("a server function's body names {}, {}: it runs in its own request on the server, where that is not the client's — pass what it needs as an argument", name, w),
            );
        }
    }

    /// `field`: the member read of an identifier (`props.title`), for the model (CP-6).
    pub(super) fn expr(&mut self, e: &'a Expr, env: EId, ctx: Ctx, field: Option<&str>) {
        self.walk.at(e, env, self.line);
        if self.sites.is_some() {
            match &e.k {
                ExprKind::Id(name) | ExprKind::Pre { name, .. } | ExprKind::Use(name) => self.note_site(name, e.span, env),
                ExprKind::Member { .. } => self.sites.as_mut().unwrap().members.push((e, env)),
                _ => {}
            }
        }
        self.record_operation(e, env);
        // G7: a rejecting action's promise where nothing handles it — an argument, a written value, an array item …
        match &e.k {
            ExprKind::Await { e: x, .. } | ExprKind::Fn { body: x, stmts: None, .. } => self.drops.promise_handled(x),
            // judged in `resolve_drops`: a write later in the file (`h.click := c => save`) decides what it calls
            ExprKind::Call { f, .. } if ctx.imperative => self.drops.arg(e, f, env, self.line),
            _ => {}
        }
        // MO-10i: the closures being walked, innermost last — a library's draft is its callback's alone
        if let ExprKind::Fn { .. } = &e.k {
            // a draft path's updater is applied where it is written: part of the callback, not a closure of its own
            if self.closures.is_path_update(e) {
                return self.expr_k(e, env, ctx, field);
            }
            let draft = self.closures.enter(e);
            self.frames.enter(Frame::Arrow(e));
            self.expr_k(e, env, ctx, field);
            self.frames.leave();
            self.closures.leave(draft);
            return;
        }
        self.expr_k(e, env, ctx, field)
    }
    fn expr_k(&mut self, e: &'a Expr, env: EId, ctx: Ctx, field: Option<&str>) {
        match &e.k {
            ExprKind::Lit(_) => {}
            ExprKind::Id(name) if self.views.is_component_value(e) || self.views.component_allowed(e) && self.lookup(env, name).is_some_and(|s| self.syms[s].kind == SymKind::Comp) => self.escape_comp(name, env),
            ExprKind::Id(name) if prelude_name(name, ctx) && self.lookup(env, name).is_none() => {
                if name == "Math" {
                    self.err_at(e.span, "UNBOUND", "SCOPE", "Use a named Math operation (abs, ceil, floor, round, sign, trunc, min, max) or constant (E, PI). For randomness, import a JS function and call it from a handler or action.".into());
                }
                if name == "Array" {
                    self.err_at(e.span, "UNBOUND", "SCOPE", "Array is not an RX built-in value. `Array.isArray(x)` tests for a list, and `[]` is an empty one. To make a list of n items, import a JS function that returns it.".into());
                }
            }
            ExprKind::Id(name) => {
                self.escape_comp(name, env);
                self.component_as_value(e, env);
                let s = self.resolve(name, env, ctx, e.span);
                if let Some(s) = s {
                    self.draft_here(s, name);
                    // MO-10i: a named draft callback is given to what hands it a draft, and used for nothing else
                    if self.syms[s].updater.is_some() && !self.closures.is_updater(e) {
                        self.err("DRAFT_ESCAPES", "MO-10i", format!("{name} is a draft callback (it is given to a function that hands its parameter a library's draft, and writes it): it is used only there, `setStore({name})` — called by hand, passed elsewhere or stored, it would be given something that is no draft, or keep one"));
                    }
                    // MO-10i: a function that hands its callback a draft is called by its own name, where the callback is written
                    if !self.syms[s].drafts.is_empty() && !self.confined.is_callee(e) {
                        self.err("DRAFT_ESCAPES", "MO-10i", format!("{name} hands its callback a library's draft: it is called by this name, with the callback written in the call (`{name}((d) => {{ … }})`), and not passed, stored or given another name — a function that travels would be given a callback the checker cannot see; share the change as an action"));
                    }
                    self.whole_use(e, env);
                    self.read(s, ctx, false, field);
                    match self.syms[s].kind {
                        // MO-11m: a made component's properties (`Router.paths`) are values
                        SymKind::Comp if field.is_some() && self.syms[s].factory.is_some() && !self.syms[s].renders => {}
                        SymKind::Comp => self.err("COMPONENT_AS_VALUE", "RG-4a", format!("component {} used as a value: apply it in a view, or give it to a prop typed `Component` (RG-4e) or to a JS factory (MO-11f)", name)),
                        SymKind::Context => self.err("CONTEXT_AS_VALUE", "RG-7", format!("context {} used as a value: read the nearest provision with `use {}`", name, name)),
                        _ => {}
                    }
                }
            }
            ExprKind::Pre { name, init } => {
                let s = self.resolve(name, env, ctx, e.span);
                if let Some(s) = s {
                    self.read(s, ctx, true, None);
                    if !self.syms[s].kind.reactive() {
                        self.err("PRE_OF_NON_REACTIVE", "C-2", format!("pre of {}, which is not reactive", name));
                    }
                }
                if let Some(i) = init {
                    self.expr(i, env, ctx, None);
                }
            }
            ExprKind::Use(name) => {
                if ctx.server {
                    self.err("SERVER_CAPTURE", "SF-3", format!("a server function's body reads `use {}`: a provision is the client's — pass it as an argument", name));
                }
                let c = self.ctx_of(name, env);
                if let Some(c) = c {
                    self.read(c, ctx, false, None);
                    let info = self.syms[c].ctx.clone().unwrap();
                    if !info.dflt {
                        let region = self.reg(env);
                        self.calls.needs(UseRec { region, name: info.key, line: self.line, display: name.clone() });
                    }
                }
            }
            ExprKind::Peek(x) => {
                self.model.snap += 1;
                self.expr(x, env, ctx, None);
                self.model.snap -= 1;
            }
            ExprKind::Latest(x) | ExprKind::Pending(x) => {
                // R-9: a declared action has a fixed identity even while a
                // call of it holds a change. Only advise on a known action.
                if let (ExprKind::Pending(_), ExprKind::Id(name)) = (&e.k, &x.k) {
                    if self.lookup(env, name).is_some_and(|id| self.syms[id].kind == SymKind::Action) {
                        self.report.advise(e.span, self.line, "PENDING_ACTION", "R-9", format!("`pending? {name}` probes the action value itself. Calling it leaves that value unchanged. To show progress, put `affects status` in the action and read `pending? status` on the source it updates."));
                    }
                }
                let save = self.model.probe;
                self.model.probe = Some(if matches!(&e.k, ExprKind::Latest(_)) { "latest" } else { "pending" });
                self.expr(x, env, ctx, None);
                self.model.probe = save;
            }
            ExprKind::Un { e: x, .. } => {
                self.confined.whole_here(x); // `!q`, `typeof q`: no field of it is read
                self.expr(x, env, ctx, None)
            }
            ExprKind::Spread(x) => self.expr(x, env, ctx, None),
            ExprKind::Omit { e: x, keys } => {
                // MO-10f: the rest of a result is a value: every field that holds or fails is named beside it
                let named = match &x.k {
                    ExprKind::Id(n) => self.lookup(env, n).is_some_and(|t| self.syms[t].held.iter().all(|h| keys.iter().any(|k| h.0 == *k || h.0.starts_with(&format!("{k}."))))),
                    _ => false,
                };
                if named {
                    self.confined.whole_here(x);
                }
                self.expr(x, env, ctx, None)
            }
            ExprKind::Await { e: inner, init, .. } => {
                if ctx.imperative && !self.calls.is_statement(e) {
                    let sh = show(e);
                    self.err(
                        "AWAIT_IN_EXPRESSION",
                        "AC-1",
                        format!("`{}` inside an expression of imperative scope: a run suspends only at a statement — bind it first, `let v = {}` (a `catch (e) => alt` may follow it)", sh, sh),
                    );
                }
                // MO-10i: the draft is the callback's only while the library's call of it runs
                if self.closures.in_draft() {
                    self.err("DRAFT_ESCAPES", "MO-10i", "an `await` in a callback that is handed a library's draft: the callback ends when the library's call of it does, and what runs after the `await` would write a draft the library has taken back — await first, then call the setter with what was answered".into());
                }
                self.calls.awaits(inner);
                if let ExprKind::Call { f, args, .. } = &inner.k {
                    // R-io-5b: `Promise.all`, or a JS function whose declaration takes the promises, waits for them
                    if let Some(waits) = (match &f.k { ExprKind::Id(n) => self.lookup(env, n), _ => None }).map(|s| self.syms[s].waits.clone()) {
                        let spread = args.iter().position(|a| matches!(a.k, ExprKind::Spread(_))).unwrap_or(args.len());
                        for i in waits.into_iter().filter(|&i| i < spread) {
                            match args.get(i).and_then(asks_together) {
                                Some(Asks::Map(call, _)) => self.calls.waits_for(call),
                                // (2026-12-21) `await Promise.all([f(x), g(y)])`: the `await` is what fails
                                Some(Asks::Each(items)) => items.iter().for_each(|x| self.drops.promise_handled(x)),
                                None => if let Some(list) = args.get(i) { self.calls.asks_unread(list, f); },
                            }
                        }
                    }
                }
                self.expr(inner, env, ctx, None);
                if let Some(i) = init {
                    self.expr(i, env, ctx, None);
                }
            }
            ExprKind::ServerFn { params, body, .. } => {
                let region = self.reg(env);
                let inner = self.syms.env(Some(env), region);
                for p in params {
                    self.syms.set_value(inner, p, self.line);
                }
                self.comp("server", env, None, None, |c| c.stmts(body, inner, Ctx { server: true, ..Ctx::imperative() }));
                if let Some(sym) = self.calls.server(e) {
                    self.syms.edit(sym).server_rejects = Some(ServerRejects::Body { body, env: inner, cache: None });
                }
            }
            ExprKind::Throw(x) => {
                self.sink(x, env, "thrown, to whichever boundary catches it".into());
                self.expr(x, env, ctx, None)
            }
            ExprKind::Catch { e: inner, name, classes, alt } => {
                if !matches!(&inner.k, ExprKind::Await { .. }) {
                    self.err(
                        "CATCH_NOT_ON_AWAIT",
                        "R-f-4",
                        format!("`{} catch …`: a catch follows an `await` — its rejection becomes an answer. A failure read from a value belongs to its own section: show it under `errored fallback(e) {{ … }} {{ … }}` where it is read", show(inner)),
                    );
                }
                self.expr(inner, env, ctx, None);
                if let Some(cs) = classes {
                    for n in cs {
                        self.err_class(n, env);
                    }
                }
                let region = self.reg(env);
                let ienv = self.syms.env(Some(env), region);
                if let Some(n) = name {
                    self.syms.set_value(ienv, n, self.line);
                }
                self.expr(alt, ienv, ctx, None);
            }
            ExprKind::Bin { op, l, r } => {
                // MO-10f: comparing a result, or testing it, reads no field of it
                if matches!(op.as_str(), "==" | "!=" | "===" | "!==") {
                    self.confined.whole_here(l);
                    self.confined.whole_here(r);
                    if crate::ast::nothing(r) { self.component_test(l); }
                    if crate::ast::nothing(l) { self.component_test(r); }
                } else if op == "&&" {
                    self.confined.whole_here(l);
                    self.component_test(l);
                }
                self.expr(l, env, ctx, None);
                self.expr(r, env, ctx, None);
            }
            // 07 §5a: what a local is given later is read where it is given
            ExprKind::If { t, .. } if !std::ptr::eq(crate::locals::first(e), e) => self.expr(t, env, ctx, None),
            ExprKind::If { c, t, f } => {
                self.confined.whole_here(c);
                self.component_test(c);
                self.expr(c, env, ctx, None);
                self.expr(t, env, ctx, None);
                self.expr(f, env, ctx, None);
            }
            ExprKind::Tpl(parts) => {
                for p in parts {
                    if let TplPart::Expr(x) = p {
                        self.expr(x, env, ctx, None);
                    }
                }
            }
            // SV-7a: the prelude exposes selected Math properties, never the ambient object.
            ExprKind::Member { o, .. } | ExprKind::Index { o, .. }
                if matches!(&o.k, ExprKind::Id(n) if self.lookup(env, n).is_none()
                    && method_callee(e).is_some_and(|(_, key)| namespace(n).contains(&key.as_str()))) => {}
            ExprKind::Member { o, p, .. } => {
                self.component_as_value(e, env);
                self.confined.whole_here(o);
                self.held_member(e, env);
                self.whole_use(e, env);
                self.part_use(e, env);
                if let ExprKind::Id(_) = &o.k {
                    self.expr(o, env, ctx, Some(p));
                } else {
                    self.expr(o, env, ctx, None);
                }
            }
            ExprKind::Index { o, i, .. } => {
                self.confined.whole_here(o);
                self.held_member(e, env);
                self.whole_use(e, env);
                self.part_use(e, env);
                self.expr(o, env, ctx, None);
                self.expr(i, env, ctx, None);
            }
            ExprKind::Arr(items) => {
                for x in items {
                    self.expr(x, env, ctx, None);
                }
            }
            ExprKind::Rec(fields) => {
                for f in fields {
                    if let Field::Kv { computed: Some(k), .. } = f {
                        self.computed_key(k, env);
                    }
                    match f {
                        Field::Kv { v, .. } => self.expr(v, env, ctx, None),
                        Field::Spread(x) => self.expr(x, env, ctx, None),
                    }
                }
            }
            ExprKind::Call { f, args, .. } => {
                // EF-5a: an apply run takes what is acquired while it runs, but not what a closure it made acquires
                // later: a listener another effect's run dispatches would hand its release to that run
                if ctx.imperative && self.value_of(e, env).cleanup {
                    self.calls.acquire(e, ctx.apply && !ctx.later);
                }
                self.call_marks(f, args, env);
                // W-1a: what a function changes of its parameters
                if self.frames.first_visit(e) { self.frames.frame_site(e, env); }
                if !args.is_empty() { self.kept.call(e, CallSite { e, f, args, env, line: self.line }); } // O-4a
                // AC-1i (2026-12-13): a promise is awaited, never given callbacks — a callback on it runs whenever it
                // settles, after a later run's, with no hold and no latest-wins
                if let ExprKind::Member { o, p, .. } = &f.k {
                    if matches!(p.as_str(), "then" | "catch" | "finally") && !self.value_of(o, env).promise.is_empty() {
                        let how = if ctx.imperative {
                            "In an action use `try { let answer = await save() } catch { … }`. Put the success writes after the await inside the try."
                        } else {
                            "For a read, use `answer = await load(id) catch => null` if null marks failure. Compute the label in a separate equation."
                        };
                        self.err_site(e.span, "PROMISE_CALLBACK", "AC-1i", format!(".{p}(…) can run after a newer request and apply the old answer. {how}"));
                    }
                }
                // W-1a (2026-11-22): the value of a source, an equation or a prop is changed by a write, never in place:
                // `rows.push(x)` changes the array every reader holds and tells none of them
                // R-g (2026-12-14): a method the receiver's declaration gives as a command is that method, not the
                // array's: `router.history.push(path)` navigates, it changes no array
                // W-1a (2026-12-14): a JS module's value (`export const roles`) is shared by every reader whatever language
                // declares it: changed in place while the view computes, it is changed for all of them on every run
                // (2026-12-15) checked once the walk is done: a closure in the receiver (`[src].map(y => y)[0]`) is summarized
                // only once the walk has entered it
                // only a call to an array mutator (`xs.push(…)`, `xs.push.call(…)`) is one: the others are never inferred for it
                if matches!(&f.k, ExprKind::Index { i, .. } if lit_key(i).is_none()) || method_callee(f).is_some_and(|(o, p)| array_mutator(&p) || (matches!(p.as_str(), "call" | "apply" | "bind") && method_callee(o).is_some_and(|(_, n)| array_mutator(&n)))) {
                    self.later.push(Later::Mutation { e, env, imperative: ctx.imperative, line: self.line });
                }
                // MO-10b (2026-11-22): a function part of a declared result that answers nothing (`nextPage: () => void`)
                // is called for what it does: it is io, called from imperative scope
                self.later.push(Later::Callee { e, env, ctx, line: self.line });
                if let ExprKind::Id(fname) = &f.k {
                    if fname == "until" && self.lookup(env, "until").is_none() {
                        if !ctx.imperative {
                            self.err("IO_IN_REACTIVE", "AC-6", "until(…) waits for the world to confirm a condition: it is called from imperative scope (an action or a handler), and awaited".into());
                        }
                        let ok = args.len() == 1 && matches!(&args[0].k, ExprKind::Fn { params, .. } if params.is_empty());
                        if !ok {
                            self.err("UNTIL_PREDICATE", "AC-6", "until takes a predicate, `until(() => e)`: a value would be read once and never change".into());
                            for a in args {
                                self.expr(a, env, ctx, None);
                            }
                            return;
                        }
                        self.expr(&args[0], env, Ctx { server: ctx.server, ..Ctx::reactive() }, None);
                        return;
                    }
                    // EF-7, EF-8: Solid's onSettled / onFlush, functions of the language
                    if (fname == "onSettled" || fname == "onFlush") && self.lookup(env, fname).is_none() {
                        let settled = fname == "onSettled";
                        let rule = if settled { "EF-7" } else { "EF-8" };
                        if !ctx.imperative {
                            self.err("IO_IN_REACTIVE", rule, if settled { "onSettled(…) schedules work from imperative scope (a handler, an apply block, an action); in a component body the mount hook is `effect () { … }` (EF-4)".into() } else { "onFlush(…) is called from imperative scope (a handler, an apply block, an action): it starts a run of its own after this flush".into() });
                        }
                        let ok = args.len() == 1 && matches!(&args[0].k, ExprKind::Fn { params, .. } if params.is_empty());
                        if !ok {
                            self.err("HOOK_CALLBACK", rule, format!("{} takes a closure, `{}(() => {{ … }})`: its body is the run it schedules", fname, fname));
                            for a in args {
                                self.expr(a, env, ctx, None);
                            }
                            return;
                        }
                        if settled && returns_closure(&args[0]) {
                            self.err("SETTLED_CLEANUP_UNOWNED", "EF-7", "an onSettled callback returns a cleanup, but it has no region to bind it to: setup with teardown is `effect () { … }` (EF-4, EF-5)".into());
                        }
                        // the callback is imperative scope
                        self.releases.answer_dropped(&args[0], env, false, self.line);
                        self.expr(&args[0], env, Ctx { server: ctx.server, ..Ctx::imperative() }, None);
                        return;
                    }
                    let s = self.lookup(env, fname);
                    let (io, kind, side, io_via, instantiating, arity) = match s {
                        Some(s) => (self.syms[s].io || self.syms[s].call_io, Some(self.syms[s].kind), self.syms[s].side, self.syms[s].io_via.clone(), self.syms[s].instantiating, self.syms[s].arity),
                        None => (false, None, None, None, false, None),
                    };
                    if !ctx.imperative && !ctx.carried && ((io && !matches!(kind, Some(SymKind::Action | SymKind::Eq))) || (s.is_none() && fname == "log")) {
                        let (code, rule, mut msg) = if ctx.in_fn {
                            ("IO_IN_FN", "R-io-2", super::calls::setup_computes(&fname))
                        } else {
                            ("IO_IN_REACTIVE", "IO-2", format!("{fname}(…) is io and is called in reactive scope (R-io-3)"))
                        };
                        // An unanswered host question needs a choice. Only show a copyable
                        // assertion for the one binding the import can actually restate.
                        let sym = s.map(|i| &self.syms[i]);
                        let hint = sym.and_then(|s| {
                            let name = s.read_binding?;
                            let from = s.generated.as_ref().or(s.undeclared.as_ref())?;
                            let binding = if name == "default" { fname.clone() } else if name == fname {
                                format!("{{ {name} }}")
                            } else { format!("{{ {name} as {fname} }}") };
                            Some(format!("Move a command to a handler or action. Only if this is a repeatable read with no side effects, move this binding to `import pure {binding} from {}`", js_string(from)))
                        });
                        if let Some(g) = sym.and_then(|s| s.generated.as_ref()) {
                            self.report.draft_advice(e.span, self.line, code, rule, msg, g, hint.as_deref().unwrap_or(DRAFT_IO_Q));
                        } else {
                            if let Some(hint) = hint {
                                msg.push_str(". ");
                                msg.push_str(&hint);
                            } else if !ctx.in_fn {
                                if let Some(v) = io_via { msg.push_str(&format!(" — its server body calls {v}")); }
                                if sym.is_some_and(|s| s.call_io) {
                                    msg.push_str(" — it is declared a value (`export const`), which says nothing of what calling it does: if calling it writes nothing, declare it `pure fn` (MO-8g)");
                                }
                            }
                            self.err_site(e.span, code, rule, msg);
                        }
                    }
                    if side == Some(Side::Client) && !ctx.imperative && !ctx.server && !self.calls.is_awaited(e) {
                        self.err_site(e.span,
                            "CLIENT_NOT_AWAITED",
                            "SF-5b",
                            format!("{}(…) is `client` JS: in reactive scope it is awaited — a client question, asked once the browser has the page (SV-7b) — never called for its value now", fname),
                        );
                    }
                    if kind == Some(SymKind::Fn) && instantiating && s.is_some_and(|id| self.syms[id].foreign.is_none()) && self.calls.is_returned(e) {
                        let id = s.unwrap();
                        self.calls.native(e, id);
                        self.snapshot(e, env, Snapshot::Call(id));
                    } else if kind == Some(SymKind::Fn) && instantiating
                        && !(ctx.imperative && s.is_some_and(|id| self.syms[id].foreign.is_none() && self.syms[id].value.as_ref().is_some_and(|v| v.disposer))) {
                        self.err_site(e.span, "INSTANTIATION_NOT_BOUND", "E-9", format!("{}(…) creates an instance. Bind it once with `x = {}(…)` and read `x` (RG-6)", fname, fname));
                    }
                    if kind == Some(SymKind::Comp) {
                        self.err_site(e.span, "COMPONENT_AS_VALUE", "RG-4a", format!("component {} called as a function: apply it in a view", fname));
                    }
                    if let Some(s) = s {
                        self.mark_callbacks(args, s, env);
                    }
                    if let (Some(SymKind::Action), Some((min, max))) = (kind, arity) {
                        if !(min..=max).contains(&args.len()) {
                            let takes = match max {
                                _ if min != max => format!("{min} to {max} arguments"),
                                0 => "no arguments".to_string(),
                                1 => "1 argument".to_string(),
                                n => format!("{} arguments", n),
                            };
                            self.err_site(e.span, "ARGUMENT_COUNT", "AC-1f", format!("{} takes {} and is called with {}: pass all required arguments and only the optional arguments it declares", fname, takes, args.len()));
                        }
                    }
                    self.model.call(s, kind.map(|k| k.as_str()).unwrap_or(""));
                    if s.is_some_and(|s| self.syms.unplaced_fn(s)) {
                        self.unplaced(args, env, s.and_then(|s| self.syms[s].generated.clone())); // MO-11s
                    }
                }
                self.callback_positions(f, args, env, ctx);
                self.expr(f, env, ctx, None);
                for a in args {
                    self.expr(a, env, ctx, None);
                }
            }
            ExprKind::Fn { params, body, stmts, .. } => {
                match stmts {
                    Some(ss) => { let mut out = vec![]; super::held::returned_exprs(ss, &mut out); for x in out { self.calls.hands_on(x); } }
                    None => self.calls.hands_on(body),
                }
                let later = ctx.later || !self.releases.is_now(e);
                let region = self.reg(env);
                let inner = self.syms.env(Some(env), region);
                self.walk.arrow(e, inner);
                let drafts = self.closures.drafts(e).cloned().unwrap_or_default();
                let srcs = self.closures.srcs(e);
                for (j, p) in params.iter().enumerate() {
                    self.syms.set_value(inner, p, self.line);
                    let s = self.syms.here(inner, p.as_str()).unwrap();
                    // MO-10k: what the parameter may be given
                    self.syms.edit(s).srcs = srcs.clone();
                    if j == 0 { self.syms.edit(s).item_of = self.closures.list_of(e); }
                    self.syms.edit(s).of_fn = Some(e as *const Expr);
                    self.syms.edit(s).param_ix = Some(j); // O-4a
                    self.syms.edit(s).borrowed = self.closures.borrowed(e, j);
                    if drafts.contains(&j) {
                        // MO-10i
                        self.syms.edit(s).js_draft = true;
                        self.syms.edit(s).draft_fn = self.closures.inside();
                    }
                }
                if let Some(ss) = stmts {
                    if !ctx.imperative && !self.closures.is_callback(e) {
                        match self.closures.undecided(e) {
                            // MO-8l: refused by default, the draft that leaves it undecided named
                            Some((g, what)) => {
                                if !self.report.draft_advice(e.span, self.line, "REACTIVE_WRITE_IN_OWNED_SCOPE", "W-2", format!("a statement-bodied closure given to {what} in reactive scope (SC-3: a closure created here is a pure function)"), &g, DRAFT_HANDLER_Q) {
                                    return;
                                }
                            }
                            None => {
                                self.err("REACTIVE_WRITE_IN_OWNED_SCOPE", "W-2", "a statement-bodied closure in reactive scope (SC-3: a closure created here is a pure function): a block that answers a value ends each way with `return`, and one that writes belongs in a handler or an action".into());
                                return;
                            }
                        }
                    }
                    // AC-1b: an arrow that guesses, or writes and awaits, is an action
                    let why = if ctx.server { None } else { inferred_action(ss) };
                    self.stmts(ss, inner, Ctx { server: ctx.server, in_action: why.is_some(), apply: ctx.apply, later, ..Ctx::imperative() });
                    if why == Some(crate::infer::Trigger::Optimistic) { self.check_guess_work(ss, inner); }
                    if let Some(w) = why {
                        self.walk.acts(ActionRec { name: format!("inferred here (AC-1b: {})", trigger_text(w)), body: ss, env: inner, line: self.line, rejects: None });
                    }
                    if !ctx.server {
                        self.run_checks_with(ss, why.is_some(), params, why.is_some(), vec![], None, inner, None, Some(e));
                    }
                    return;
                }
                // MO-10g applies to expression bodies too. A draft callback only has permission to edit its draft.
                let handler = self.closures.is_callback(e) && !self.closures.drafts(e).is_some();
                self.expr(body, inner, Ctx { imperative: handler || ctx.imperative, in_fn: !handler && ctx.in_fn, carried: true, server: ctx.server, in_action: false, apply: ctx.apply, later }, None);
                if !ctx.server && (handler || ctx.imperative) {
                    self.run_checks_with(&[], false, params, false, vec![], None, inner, None, Some(e));
                }
            }
            ExprKind::Draft { seed, body } => {
                self.expr(seed, env, ctx, None);
                let region = self.reg(env);
                let inner = self.syms.env(Some(env), region);
                self.syms.set_value(inner, "d", self.line);
                for s in body {
                    match &s.k {
                        StmtKind::Let { name, e, .. } => {
                            self.expr(e, inner, ctx, None);
                            self.syms.set_value(inner, name, self.line);
                        }
                        StmtKind::Expr(x) => self.expr(x, inner, ctx, None),
                        StmtKind::Write { target, e } => {
                            if target.name != "d" || target.is_ctx() {
                                self.err("DRAFT_WRITE_OUTSIDE_DRAFT", "ST-3a", format!("a draft block writes only its draft, not {}{}", if target.is_ctx() { "use " } else { "" }, target.name));
                            }
                            for p in &target.path {
                                if let PathSeg::Expr(x) = p {
                                    self.expr(x, inner, ctx, None);
                                }
                            }
                            self.expr(e, inner, ctx, None);
                        }
                        other => self.err("ASYNC_STORE_SETTER", "ST-3b", format!("{} in a draft block: it is reactive scope (only let, expressions and writes to d)", other.kind())),
                    }
                }
            }
            ExprKind::StyleMap { css, .. } => {
                if super::views::style_expression(css) { self.err("STYLE_EXPRESSION", "CSS-1", super::views::STYLE_EXPRESSION_MSG.into()); }
            }
        }
    }
}
impl<'a> Names<'a> {
    /// SF-3b: an equation whose value is the same in every app and on both sides.
    pub(super) fn constant_eq(&self, s: SId) -> bool {
        self[s].kind == SymKind::Eq && crate::visit::first_refused(s, &mut self.constants.borrow_mut(), &mut |&s| {
            let t = &self[s];
            let mut names = vec![];
            let is = t.kind == SymKind::Eq && match t.expr {
                Some((e, env)) => crate::visit::constant(e, &mut |n| { let s = self.lookup(env, n); names.extend(s); s.is_some() }),
                None => t.export_fixed && t.page.is_empty(),
            };
            if is { Ok(names) } else { Err(()) }
        }).is_none()
    }
    /// SF-3: the reactive state a value fn reads, and the fns it calls on the way there; `None` if none.
    pub(super) fn reach(&self, f: SId, known: &mut HashMap<SId, Option<String>>) -> Option<(Vec<String>, String)> {
        let (path, what) = crate::visit::first_refused(f, known, &mut |&f| {
            let t = &self[f];
            if t.kind != SymKind::Fn { return if t.kind.reactive() && !self.constant_eq(f) || t.kind == SymKind::Context { Err(t.name.clone()) } else { Ok(vec![]) }; }
            let (Some(Decl::Fn { params, decls, tail, .. }), Some(denv)) = (t.fn_decl, t.decl_env) else {
                // an imported fn: what its module says that a call of it reads
                let place = t.state.as_ref().and_then(|s| s.sees.first()?.first());
                let what = place.map(|p| match (p.strip_prefix("use "), p.rfind('#')) {
                    (Some(_), at) => format!("use {}", &p[at.map_or(4, |i| i + 1)..]),
                    (None, at) => p[at.map_or(0, |i| i + 1)..].to_string(),
                }).or_else(|| t.page.first().cloned());
                return what.map_or(Ok(vec![]), Err);
            };
            let bound: HashSet<String> = params.iter().map(|p| p.name.clone()).chain(decls.iter().filter_map(|x| x.name()).map(str::to_string)).collect();
            let mut names = IndexSet::new();
            for x in decls {
                match x {
                    Decl::Eq { e, .. } => free_names(e, &bound, &mut names),
                    Decl::Source { init, .. } => free_names(init, &bound, &mut names),
                    _ => {}
                }
            }
            free_names(tail, &bound, &mut names);
            let used = |p: Sub<'a>| p.first(|n| if let Node::E(Expr { k: ExprKind::Use(c), .. }) = n { Some(c) } else { None });
            if let Some(c) = used(Sub::D(decls)).or_else(|| used(Sub::E(tail))) { return Err(format!("use {c}")); }
            Ok(names.iter().filter_map(|n| self.lookup(denv, strip_pre(n))).collect())
        })?;
        Some((path[1..].iter().filter(|&&s| self[s].kind == SymKind::Fn).map(|&s| self[s].name.clone()).collect(), what))
    }
}
