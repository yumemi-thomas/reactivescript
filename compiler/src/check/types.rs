//! What a value is and holds, as far as the module says (spec/14-analysis.md).

use super::*;

impl<'a> Checker<'a> {
    // A closure starts its own summary. Only calls made while evaluating
    // this body constrain the caller, including calls below operators.
    pub(super) fn summary(&self, body: &Expr, env: EId, busy: &mut Inference, arrows: &[&Expr], decl: Option<&Decl>) -> Value {
        let mut result = self.infer_value(body, env, busy, arrows);
        let mut stack = vec![(Node::E(body), Mode::Return)];
        if let Some(Decl::Fn { decls, .. }) = decl {
            for d in decls.iter().rev() {
                match d {
                    Decl::Eq { e, .. } | Decl::Source { init: e, .. } => stack.push((Node::E(e), Mode::Sync)),
                    _ => {}
                }
            }
        }
        while let Some((n, mode)) = stack.pop() {
            if let Node::E(x) = n {
                // A function returning an await answers later even when its
                // rejection is caught. Carry that on the callable itself so
                // an alias or selected method has the same calling convention.
                if matches!(mode, Mode::Return) && (matches!(x.k, ExprKind::Await { .. })
                    || matches!(&x.k, ExprKind::Catch { e, .. } if matches!(e.k, ExprKind::Await { .. }))) {
                    result.pending = true;
                }
                match &x.k {
                    ExprKind::Fn { .. } | ExprKind::ServerFn { .. } => continue,
                    ExprKind::Call { .. } => {
                        // A run in return position hands its answer to the caller.
                        // Apply the caller's mode only to those runs, exactly as
                        // invocation does. Inner catches and sync callbacks keep theirs.
                        // Even a recursive call can use its own runs if every
                        // input is still in this inference's private cache.
                        let saved = busy.cache.get(&(x, arrows.len())).filter(|(_, runs, _, local)| {
                            if self.sharing.replaying() { busy.cycles == 0 && (mode == Mode::Return || runs.is_empty()) }
                            else { busy.cycles == 0 || !busy.overwritten && *local == Some(env) }
                        });
                        let runs = match saved {
                            Some((_, runs, h, _)) => {
                                self.depth.observe(*h);
                                let mut out = runs.clone();
                                if mode != Mode::Return && out.period().iter().any(|(_, _, m)| *m == Mode::Return) {
                                    for (_, _, m) in out.period_mut() {
                                        if *m == Mode::Return { m.clone_from(&mode); }
                                    }
                                }
                                out
                            }
                            None => self.infer_call(x, env, mode, busy, arrows).1.runs,
                        };
                        result.runs.append_all(runs);
                        // IO-2 (2026-12-21): what a source holds calls a parameter given from elsewhere (`cb := () => x => f(x)`)
                        if busy.held && matches!(&x.k, ExprKind::Call { f, .. } if self.infer_value(f, env, busy, arrows).opaque) {
                            result.runs.push((Value { sources: vec![vec![crate::value::UNKNOWN.to_string()]].into(), ..Value::default() }, Default::default(), Mode::Sync));
                        }
                    }
                    ExprKind::If { c, t, f } => {
                        stack.extend([(Node::E(f), mode.clone()), (Node::E(t), mode), (Node::E(c), Mode::Sync)]);
                        continue;
                    }
                    ExprKind::Catch { e, classes, alt, .. } if matches!(e.k, ExprKind::Await { .. }) => {
                        let ExprKind::Await { e, init, .. } = &e.k else { unreachable!() };
                        let caught = match self.syms.catches(classes, env) {
                            Catch::All => vec![],
                            Catch::Set(names) => names.into_iter().collect(),
                        };
                        stack.push((Node::E(alt), mode.clone()));
                        if let Some(v) = init { stack.push((Node::E(v), mode)); }
                        stack.push((Node::E(e), Mode::Catch(caught)));
                        continue;
                    }
                    ExprKind::Await { e, init, .. } => {
                        if let Some(v) = init { stack.push((Node::E(v), mode)); }
                        stack.push((Node::E(e), Mode::Await));
                        continue;
                    }
                    _ => {}
                }
            }
            stack.extend(children(n, false).into_iter().rev().map(|x| (x, Mode::Sync)));
        }
        result.unique_lists();
        result
    }

    /// C-3: a scalar result still depends on its operands. Selection and
    /// substitution already preserve reads on the selected value. Keep the
    /// reads of closures and record fields at the point of use.
    fn reading(&self, e: &Expr, env: EId, v: &mut Value, busy: &mut Inference, arrows: &[&Expr]) {
        if !self.runs.tracks_reads() { return; }
        if matches!(e.k, ExprKind::Member { .. } | ExprKind::Index { .. } | ExprKind::Call { .. }) { v.read_selection(); }
        // A deferred call keeps its actual arguments (and their answers)
        // for substitution. Copying those answers again grows exponentially.
        let deferred = matches!(e.k, ExprKind::Call { .. }) && !v.answers.is_empty();
        let mut add = |x: &Expr| {
            let child = self.infer_shared(x, env, busy, arrows);
            if deferred { v.read_inputs(&child); }
            else if matches!(e.k, ExprKind::Call { .. }) { v.read_from(&child); }
            else { v.read_operand(&child); }
        };
        match &e.k {
            ExprKind::Peek(_) => v.snapshot(true),
            ExprKind::Index { i, .. } => add(i),
            ExprKind::If { c, .. } => add(c),
            ExprKind::Bin { .. } | ExprKind::Un { .. } | ExprKind::Tpl(_) | ExprKind::Call { .. }
                | ExprKind::Await { .. } | ExprKind::Pending(_) | ExprKind::Throw(_) => e.exprs(&mut add),
            _ => {}
        }
        v.factor_reads();
    }

    pub(super) fn invocation(&self, e: &Expr, env: EId, mode: Mode) -> (Value, Value) {
        self.infer_call(e, env, mode, &mut Inference::default(), &[])
    }

    fn array_value<'e>(items: &'e [Expr], mut go: impl FnMut(&'e Expr) -> Value) -> Value {
        // Direct forwarding preserves exact indexed paths across helpers.
        // A copy all the same: the list is new, its items the spread value's (W-1a, `[...roles]`)
        // an iterator's items are the copy's (2026-12-15: `[...xs.values()]`)
        if let [Expr { k: ExprKind::Spread(x), .. }] = items {
            let v = go(x);
            let items = v.fields.iter().find(|(k, _)| k == crate::value::ITEMS).map(|(_, it)| it.clone());
            let mut out = v.copied();
            if let Some(it) = items { out.add("*".into(), it); }
            return out;
        }
        let mut out = Value::default();
        let mut spread = false;
        for (i, v) in items.iter().enumerate() {
            let child = if let ExprKind::Spread(x) = &v.k {
                spread = true;
                go(x).select("*")
            } else { go(v) };
            // After a spread these are possible values of one item.
            // Keep all ownership facts until the enclosing operation.
            if spread { out.add_with("*".into(), child, true); }
            else { out.add(i.to_string(), child); }
        }
        out
    }

    fn infer_call(&self, e: &Expr, env: EId, mode: Mode, busy: &mut Inference, arrows: &[&Expr]) -> (Value, Value) {
        let (answer, mut effects) = self.infer_call_inner(e, env, mode, busy, arrows);
        // IO-2 (2026-12-21): a call that is a command, among what the body around it runs: calling that body is one too
        let ExprKind::Call { f, .. } = &e.k else { unreachable!() };
        let command = effects.effect.or_else(|| (self.syms.void_method(f, env) || matches!(&f.k, ExprKind::Id(n) if n == "log" && self.lookup(env, n).is_none())).then_some(Effect::Io));
        // (2026-12-21) and so is one that calls what a prop, a context or a source was given, which may be one
        if command.is_some() || !effects.inputs.is_empty() || !effects.sources.is_empty() {
            effects.runs.push((Value { effect: command, undecided: effects.undecided.clone(), inputs: effects.inputs.clone(), sources: effects.sources.clone(), ..Value::default() }, Default::default(), Mode::Sync));
        }
        // (2026-12-18, follow-ups 3) a type argument written at the call that is not data (`holder<any>()`): what its type
        // parameters type is not checked as their declared types say (`Value::checked`)
        match &e.k {
            ExprKind::Call { targs: Some(t), .. } if !self.data_args(t) => (answer.unchecked(), effects.unchecked()),
            // (2026-12-19) nor is it where TypeScript may infer one as `any`, from an argument that is or holds one
            ExprKind::Call { targs: None, args, .. } if answer.some_checked() && args.iter().any(|a| self.untyped(a, env, 0)) => (answer.unchecked(), effects.unchecked()),
            _ => (answer, effects),
        }
    }

    fn infer_call_inner(&self, e: &Expr, env: EId, mode: Mode, busy: &mut Inference, arrows: &[&Expr]) -> (Value, Value) {
        let ExprKind::Call { f, args, .. } = &e.k else { unreachable!() };
        let mut go = |v| self.infer_value(v, env, busy, arrows);
        // (2026-12-15, soundness round) an array's built-in applied to another receiver, `xs.m.call(r, …)` or
        // `xs.m.apply(r, […])`: the method called on r, when xs is a list where it stands
        if let Some((recv, name, rest)) = Self::adapted_method(f, args) {
            let xs = go(recv);
            let actual: Vec<Value> = rest.iter().map(|x| go(x)).collect();
            let ints: Vec<Option<i64>> = rest.iter().map(|x| int_literal(x)).collect();
            let len = self.syms.exact_items(recv, env, 0);
            return match Value::collection_result(&name, &xs, &actual, &ints, len) {
                Some(r) => (r, Value::default()),
                None => Value::collection(&name, xs, actual.first().cloned().unwrap_or_default(), actual.get(1).cloned(), len),
            };
        }
        let mut callee = go(f);
        let mut listed = None;
        if let Some((from, to)) = self.runs.binding(e) {
            callee.map_keys(&|k| { if k.starts_with(from) { k.replace_range(..from.len(), to); } });
        }
        // a method of a list made where it stands (`[["x"]].concat(xs).join(…)`) is the built-in, not what the summary's `*`
        // holds under its name (an item that is a JS value, whose call is io)
        if let Some((o, p)) = method_callee(f) {
            if (callee.effect.is_some() || callee.result.is_some() || !callee.adapters.is_empty()) && uses::list_method(&p) && uses::made_list(o) { callee = Value::default(); }
            // (2026-12-21) a method of a value declared as data is the built-in: such a value holds no function, so the call
            // is not deferred to what the receiver may hold (nested in fn after fn, those deferred calls grew without end).
            // TypeScript does not check a value of `any` it is given there: the place is kept (`Mode::List`) and asked where
            // a caller gives it a value; and a function already known to be there is called, not the built-in.
            else if collection_method(&p) && (self.data_expr(o, env, 0) || self.list_expr(o, env)) {
                listed = callee.take_list();
                if callee.effect.is_none() && callee.result.is_none() && callee.adapters.is_empty() {
                    // whoever gives a source its value, from another module, is asked there
                    callee = Value { inputs: std::mem::take(&mut callee.inputs), sources: std::mem::take(&mut callee.sources), ..Value::default() };
                }
            }
        }
        // (2026-12-21) a value of any type may be a list, whatever else its `map` may be
        let method = method_callee(f).filter(|(_, name)| (callee.result.is_none() && callee.effect.is_none() && callee.adapters.is_empty() || callee.repeats()) && collection_method(name));
        let prelude = matches!(&f.k, ExprKind::Id(name) if self.lookup(env, name).is_none() && matches!(name.as_str(), "map" | "filter" | "every"));
        let start = self.syms.spread_start(f, args, env).ok().flatten();
        let tail = start.map(|i| Self::array_value(&args[i..], &mut go));
        let actual = if prelude || method.is_some() || !callee.adapters.is_empty() || !callee.args.is_empty() || !callee.answers.is_empty() || callee.result.is_some() {
            args[..start.unwrap_or(args.len())].iter().map(&mut go).collect::<Vec<_>>()
        } else { vec![] };
        let collection = if let Some((o, name)) = method {
            let xs = go(o);
            let ints: Vec<Option<i64>> = args.iter().map(int_literal).collect();
            let len = self.syms.exact_items(o, env, 0);
            Some(if let Some(result) = Value::collection_result(&name, &xs, &actual, &ints, len) {
                (result, Value::default())
            } else {
                Value::collection(&name, xs, actual.first().cloned().unwrap_or_default(), actual.get(1).cloned(), len)
            })
        } else if let ExprKind::Id(name) = &f.k {
            prelude.then(|| Value::collection(name, actual.first().cloned().unwrap_or_default(), actual.get(1).cloned().unwrap_or_default(), None, None))
        } else { None };
        // An instantiating handler factory may deliver its returned
        // trigger's arguments later. Only reads of dispatch-only fields matter.
        let mut delayed = vec![];
        if callee.instantiates {
            if let ExprKind::Id(n) = &f.k {
                if let Some(s) = self.lookup(env, n) {
                    for (i, a) in args.iter().enumerate() {
                        if matches!(self.syms[s].cbs.get(i), Some(Some((true, _)))) {
                            for j in go(a).transient { if !delayed.contains(&j) { delayed.push(j); } }
                        }
                    }
                }
            }
        }
        let (mut answer, mut effects) = callee.invoke_at(actual, mode, tail.as_ref(), &|key| {
            if self.calls.native_of(e).is_some() {
                Value { args: vec![(0, Argument::Context { context: key.into() }, vec![])].into(), ..Value::default() }
            } else { self.context_input(self.reg(env), key, arrows.len()) }
        });
        if !delayed.is_empty() { answer.join(Value { delayed: delayed.into(), ..Value::default() }); }
        if let Some((v, r)) = collection {
            answer.join(v);
            effects.join(r);
        }
        if let Some(run) = listed { effects.runs.push(run); }
        (answer, effects)
    }

    pub(super) fn arrow_argument(&self, name: &str, env: EId, arrow: &Expr) -> Option<usize> {
        let mut id = self.lookup(env, name)?;
        for _ in 0..32 {
            let s = &self.syms[id];
            if s.of_fn == Some(arrow as *const Expr) { return s.param_ix; }
            let (Expr { k: ExprKind::Id(n), .. }, scope) = s.val? else { return None };
            id = self.lookup(scope, n)?;
        }
        None
    }

    /// A closure's free names and its `x.currentTarget` reads (`closure_text`), walked once.
    fn closure_text(&self, e: &Expr) -> super::sharing::ClosureText {
        let key = e as *const Expr as usize;
        if let Some(t) = self.sharing.closure_text(key) { return t; }
        let mut reads = vec![];
        Sub::E(e).visit(&mut |node| {
            if let Node::E(x @ Expr { k: ExprKind::Member { .. } | ExprKind::Index { .. }, .. }) = node {
                if let Some((name, path)) = field_path(x) {
                    if path.len() == 1 && path[0].as_deref() == Some("currentTarget") { reads.push((x as *const Expr, name.to_string())); }
                }
            }
            true
        });
        let t = std::rc::Rc::new((names_of(e), reads));
        self.sharing.keep_closure_text(key, t.clone());
        t
    }
    /// CP-9b: one inference (or a name's rows or failures) deeper, unless that is past `INFER_LIMIT`: then the first such
    /// expression is kept (the program is refused for it) and the caller reads nothing further. The caller takes the
    /// level back.
    pub(super) fn deeper(&self, e: &Expr) -> bool {
        if self.sharing.replaying() && self.depth.level() == 0 { self.frames.next_query(); }
        self.depth.enter(e as *const Expr)
    }
    /// A statement body can call a parameter with an item, a field, a
    /// captured source, or a fresh copy. Keep that argument for W-1a, as
    /// an expression body does. An action with no such call needs no row.
    pub(super) fn statement_runs(&self, frame: Frame, busy: &mut Inference, result: &mut Value) {
        for site in self.frames.calls(frame) {
            if site.depth != 0 { continue; }
            let ExprKind::Call { f, args, .. } = &site.e.k else { continue };
            if !matches!(f.k, ExprKind::Id(_) | ExprKind::Member { .. } | ExprKind::Index { .. }) { continue; }
            let named = matches!(frame, Frame::Fn(_));
            let waited = self.calls.is_awaited(site.e);
            let local = !named || match &f.k { ExprKind::Id(n) => self.lookup(site.env, n).is_some_and(|id| self.syms[id].kind == SymKind::Value), _ => true };
            let target = self.infer_value(f, site.env, busy, &site.arrows).target();
            if !local || if named { args.is_empty() } else { waited } || !target.args.iter().any(|a| a.0 == 0) {
                self.passed_on(site.e, &target, site.env, busy, &site.arrows, result);
                continue;
            }
            let actual: Vec<_> = args.iter().map(|a| self.infer_value(a, site.env, busy, &site.arrows).without_reads()).collect();
            if named && actual.iter().all(Value::empty) { continue; }
            result.runs.push((target, actual.into(), if waited { Mode::Await } else { Mode::Sync }));
        }
    }
    /// IO-2 (2026-12-21): what a known callee does with this body's own parameters, given to it: calls one (`each(f, set)`),
    /// or stores one where that is known only from another argument. Whoever calls the body is asked again there.
    fn passed_on(&self, e: &Expr, target: &Value, env: EId, busy: &mut Inference, arrows: &[&Expr], result: &mut Value) {
        let ExprKind::Call { f, args, .. } = &e.k else { return };
        if args.is_empty() || target.adapters.is_empty() && !target.result.as_ref().is_some_and(|r| !r.runs.is_empty()) && !self.lists_functions(f, args, env) { return; }
        let (_, effects) = self.infer_call(e, env, Mode::Sync, busy, arrows);
        for (t, a, mode) in effects.runs.period() {
            if matches!(mode, Mode::Opaque | Mode::List) || !(t.args.iter().any(|a| a.0 == 0) || !t.stores.is_empty()) { continue; }
            let run = (Value { args: t.args.clone(), answers: t.answers.clone(), stores: t.stores.clone(), ..Value::default() }, a.clone(), Mode::May);
            if !result.runs.period().contains(&run) { result.runs.push(run); }
        }
    }
    /// A list method given a function written there: its items are what the function is called with (`[put].forEach(…)`).
    pub(super) fn lists_functions(&self, f: &Expr, args: &[Expr], env: EId) -> bool {
        method_callee(f).is_some_and(|(o, k)| DRAFT_CALLBACKS.contains(&k.as_str()) && !self.data_expr(o, env, 0)) && !args.is_empty()
    }

    pub(super) fn value(&self, e: &Expr, env: EId) -> Value {
        Rc::unwrap_or_clone(self.value_of(e, env))
    }
    /// The same, shared: for what only reads it. A value is copied whole, and one that holds many calls is large.
    pub(super) fn value_of(&self, e: &Expr, env: EId) -> Rc<Value> {
        let key = self.key_of(e, env);
        if let Some(v) = self.sharing.value(key, &self.depth) { return v; }
        // Even while the module is being walked, facts hold still for
        // this query alone. A provisional frame cycle ends it early.
        let local = !self.sharing.replaying() && !self.sharing.frozen() && self.depth.level() == 0;
        if local { self.sharing.freeze(true); }
        let (v, _, height) = self.compute(e, env, &mut Inference::default(), &[]);
        if local { self.sharing.freeze(false); }
        else { self.sharing.keep_value(key, &v, height); }
        v
    }

    /// `xs.m.call(r, …args)`, `xs.m.apply(r, […args])` where `xs` is a list where it stands and `m` a
    /// built-in the value summary models: r, the method's name, and the arguments as written.
    fn adapted_method<'e>(f: &'e Expr, args: &'e [Expr]) -> Option<(&'e Expr, String, Vec<&'e Expr>)> {
        let ExprKind::Member { o: inner, p: how, .. } = &f.k else { return None };
        let (xs, name) = method_callee(inner)?;
        if !collection_method(&name) { return None; }
        let recv = args.first().filter(|a| !matches!(a.k, ExprKind::Spread(_)))?;
        let rest: Vec<&Expr> = match (how.as_str(), args.get(1).map(|a| &a.k)) {
            ("call", _) => args[1..].iter().collect(),
            ("apply", None) => vec![],
            ("apply", Some(ExprKind::Arr(items))) => items.iter().collect(),
            _ => return None,
        };
        if rest.iter().any(|x| matches!(x.k, ExprKind::Spread(_))) { return None; }
        uses::made_list(xs).then_some((recv, name, rest))
    }

    pub(super) fn infer_value(&self, e: &Expr, env: EId, busy: &mut Inference, arrows: &[&Expr]) -> Value {
        Rc::unwrap_or_clone(self.infer_shared(e, env, busy, arrows))
    }
    fn infer_shared(&self, e: &Expr, env: EId, busy: &mut Inference, arrows: &[&Expr]) -> Rc<Value> {
        let key = (e as *const Expr, arrows.len());
        if let Some((v, _, h, _)) = busy.cache.get(&key) { self.depth.observe(*h); return v.clone(); }
        // (2026-12-18) a part at the top level, outside every summary being made, is what a fresh inference of it gives:
        // while nothing can change, the inferences share it (a call nested n deep is inferred once, not once per level)
        let reusable = !busy.snapshot && arrows.is_empty() && busy.params.is_none() && self.sharing.frozen()
            && !busy.held && (!self.sharing.replaying() || busy.busy.is_empty());
        if reusable && busy.busy.is_empty() {
            if let Some(v) = self.sharing.value(self.key_of(e, env), &self.depth) { return v; }
        }
        let (v, runs, height) = self.compute(e, env, busy, arrows);
        // An open name or arrow excludes hits on the top-level cache:
        // every input of a call here is held in `busy.cache` itself.
        let local = (!busy.busy.is_empty() || !arrows.is_empty()).then_some(env);
        busy.overwritten |= busy.cache.insert(key, (v.clone(), runs, height, local)).is_some();
        if reusable && busy.cycles == 0 {
            self.sharing.keep_value(self.key_of(e, env), &v, height);
        }
        v
    }

    // A root has no later use of its private cache. Only its children
    // can be visited again by the same inference.
    fn compute(&self, e: &Expr, env: EId, busy: &mut Inference, arrows: &[&Expr]) -> (Rc<Value>, DeferredRuns, usize) {
        if !self.deeper(e) { return Default::default(); }
        let mark = self.depth.begin();
        let mut runs = DeferredRuns::default();
        let mut v = self.infer_uncached(e, env, busy, arrows, &mut runs);
        self.reading(e, env, &mut v, busy, arrows);
        if !v.calls_fit() { self.depth.cut_calls(e); v = Value::default(); }
        let v = Rc::new(v);
        let height = self.depth.end(mark) + 1;
        self.depth.leave();
        (v, runs, height)
    }

    fn infer_uncached(&self, e: &Expr, env: EId, busy: &mut Inference, arrows: &[&Expr], runs: &mut DeferredRuns) -> Value {
        let mut go = |v| self.infer_value(v, env, busy, arrows);
        let mut out = Value::default();
        match &e.k {
            ExprKind::Id(n) => {
                let Some(id) = self.lookup(env, n) else { return out };
                let s = &self.syms[id];
                if busy.snapshot {
                    // E-4, E-10: a row itself is a fixed binding. Its fields
                    // may seed a source and are checked at value arguments.
                    // Props and ref parameters, even captured by a helper,
                    // still change here. None of these local reads escape.
                    if s.row_of.is_some() { return out; }
                    if s.kind == SymKind::Props || s.kind == SymKind::Eq && s.param {
                        out.reads.push(crate::value::Read::Source(n.clone()));
                        return out;
                    }
                }
                if s.kind == SymKind::Action {
                    self.sharing.consulted(Keeper::S(id));
                    let (keeps, escapes) = self.kept.kept_value(Keeper::S(id), self.regions[s.region].depth, &s.sig_keeps);
                    // C-3, O-4b (2026-12-18, follow-ups 2): what calling it answers, as far as calling that goes
                    let mut result = s.value.as_deref().cloned().map(|v| Value { any: false, ..v.localized(id) }).filter(|v| !v.empty());
                    if let Some(a) = self.action_answer(id, busy).filter(|a| !a.empty()) { result.get_or_insert_with(Value::default).join(a); }
                    let s = &self.syms[id];
                    // (2026-12-18, follow-ups 3) the parameters it declares as data bind its answer's places as data
                    let data = if result.as_ref().is_some_and(|r| !r.empty()) { self.data_positions(id) } else { vec![] };
                    return Value { mutates: self.exported_mutates(id).into(), writes: s.sig_writes.clone().into(), local: vec![Keeper::S(id)].into(), owned: self.regions[s.region].depth > 0, keeps: keeps.into(), escapes: escapes.into(), stores: self.stores_of(Keeper::S(id)).into(), relays: self.exported_relays(id).into(), invokes: s.sig_invokes.clone().into(), awaits: s.awaits, rejects: s.rejects.iter().flatten().cloned().collect(), data: data.into(), result: result.map(Box::new), ..Value::action() };
                }
                if s.kind == SymKind::Props {
                    out.inputs.push((s.region, vec![String::new()]));
                    out.origins.extend(self.syms.name_origin(id));
                    return out;
                }
                if let Some(f) = s.of_fn {
                    if let Some(d) = arrows.iter().position(|a| std::ptr::eq(*a, f)) {
                        if let ExprKind::Fn { params, rest, .. } = &arrows[d].k {
                            if let Some(i) = params.iter().position(|p| p == n) {
                                let arg = if *rest && i + 1 == params.len() { Argument::Tail { rest: i } } else { Argument::One(i) };
                                out.args.push((d, arg, vec![]));
                                return out;
                            }
                        }
                    }
                }
                if !busy.held && busy.params.is_some() && s.param_of.is_some() {
                    if s.param_of != busy.params { return out; }
                    if let Some(i) = s.param_ix.filter(|_| self.syms[busy.params.unwrap()].act_decl.is_some()) {
                        out.args.push((arrows.len(), Argument::One(i), vec![]));
                        return out;
                    }
                }
                if busy.held && (s.param_of.is_some() || s.of_fn.is_some()) {
                    if let Some(i) = busy.params.and_then(|o| self.param_index(o, id)) {
                        out.args.push((arrows.len(), Argument::One(i), vec![]));
                        return out;
                    }
                    if !busy.busy.insert(id) { busy.cycles += 1; return out; }
                    out = self.held_param(id, busy);
                    busy.busy.remove(&id);
                    return out;
                }
                if let Some((i, p)) = s.param_of.and_then(|f| self.syms[f].params.as_ref()).and_then(|ps| ps.iter().enumerate().find(|(_, p)| p.name == *n)) {
                    let arg = if p.rest { Argument::Tail { rest: i } } else { Argument::One(i) };
                    out.args.push((arrows.len(), arg, vec![]));
                    return out;
                }
                if !busy.busy.insert(id) { busy.cycles += 1; return out; }
                // C-3, O-4b (2026-12-18): what a source of this module may hold, and an effect's `$n` (its input), as far
                // as calling it goes
                let held = if s.kind == SymKind::Source && s.from_module.is_none() && s.imported.is_none() { Some(self.held_value(id, busy)) }
                    else { self.effect_input(id).map(|(x, xenv)| self.infer_value(x, xenv, busy, arrows).callable_part()) };
                if let Some(v) = &s.value { out = Value { any: false, ..v.as_ref().clone().localized(id) }; }
                if let Some(h) = held { out.join(h); }
                if s.kind == SymKind::Source && self.held_ready() { out.join(self.seeded_value(id, busy, arrows)); }
                if s.kind == SymKind::Source && s.export_key.is_some() { out.join(self.given_value(id, busy)); }
                // IO-2 (2026-12-21): what is called there may be a function given from elsewhere
                if s.kind == SymKind::Source && self.held_ready() && (out.given() || self.open_source(id)) { out.sources.push(vec![self.declaration_key(id)]); }
                if let Some((xs, scope)) = s.iter_of.or(s.row_of) { out = self.infer_value(xs, scope, busy, arrows).select("*"); }
                if matches!(s.kind, SymKind::Eq | SymKind::Value) {
                    if let Some((v, scope)) = s.val { out = self.infer_value(v, scope, busy, arrows); }
                }
                if !s.call_io && matches!(s.kind, SymKind::Fn | SymKind::Import | SymKind::Server) {
                    self.sharing.consulted(Keeper::S(id));
                    let mut result = match s.fn_tail {
                        Some((v, scope)) => {
                            let shared = busy.functions.get(&id).map(|(v, h)| {
                                self.depth.observe(*h);
                                v.clone()
                            }).or_else(|| self.sharing.summary(id, &self.depth));
                            if let Some(summary) = shared {
                                out.join(summary);
                            } else {
                                let cycles = busy.cycles;
                                // a fn's own parameters are its summary's places, whatever part is being read
                                let held = (std::mem::take(&mut busy.held), busy.params.take());
                                let mark = self.depth.begin();
                                let summary = self.summary(v, scope, busy, &[], s.fn_decl);
                                let height = self.depth.end(mark);
                                (busy.held, busy.params) = held;
                                if cycles == busy.cycles {
                                    busy.functions.insert(id, (summary.clone(), height));
                                    if busy.cycles == 0 { self.sharing.keep_summary(id, &summary, height); }
                                }
                                out.join(summary);
                            }
                            out
                        },
                        None => out,
                    };
                    for (path, pending, fails) in &s.held {
                        let read = Value { pending: *pending, fails: fails.clone().into(), ..Value::default() };
                        result.join(read.at(&path.split('.').map(String::from).collect::<Vec<_>>()));
                    }
                    if s.kind == SymKind::Server || s.side == Some(Side::Client) || s.returns_promise {
                        result.promise = s.rejects.iter().flatten().cloned().collect();
                        if result.promise.is_empty() { result.promise.push("Error".into()); }
                    }
                    if let Some(read) = &s.call_read { result.join(*read.clone()); }
                    result.renders |= s.carrier || s.renders;
                    // W-1a (2026-12-15): what it changes of its arguments: a JS fn's drafts, an .rx fn's parameters (as its
                    // body says, or its module's signature)
                    out = Value {
                        local: if self.kept.has_relays(Keeper::S(id)) || busy.held && !s.captures.is_empty() { vec![Keeper::S(id)].into() } else { List::default() },
                        escapes: self.exported_keeps(id).into(),
                        relays: self.exported_relays(id).into(),
                        invokes: s.sig_invokes.clone().into(),
                        writes: s.sig_writes.clone().into(),
                        mutates: self.named_mutations(e, id).into(),
                        instantiates: s.instantiating,
                        rejects: s.rejects.iter().flatten().cloned().collect(),
                        // (2026-12-18, follow-ups 3) the parameters it declares as data bind its result's places as data
                        // (an imported one: as its signature's `data` row says)
                        data: if result.empty() || s.kind != SymKind::Fn && s.from_module.is_none() && s.imported.is_none() { List::default() } else { self.data_positions(id).into() },
                        result: (!result.empty()).then(|| Box::new(result)),
                        ..Value::default()
                    };
                }
                if (s.io || s.call_io && !s.noncallable) && out.effect.is_none() { out.effect = Some(Effect::Io); out.undecided = s.generated.as_deref().map(Into::into); }
                // R-f-6 (2026-12-15): a JS row that declares `rejects(…)`, as the summary carries it through any shape
                if s.kind == SymKind::Import && s.rejects_declared { out.rejecting = true; }
                // W-1a (2026-12-15): the shared place this name is
                if let Some(k) = self.runs.source_key(id) {
                    if !s.question { out.snapshot(false); }
                    else if let Some((init, scope)) = s.expr { out.read_from(&self.infer_shared(init, scope, busy, arrows)); }
                    let read = crate::value::Read::Source(k.clone());
                    if !out.reads.contains(&read) { out.reads.push(read); }
                }
                if let Some(o) = self.syms.name_origin(id) {
                    if !out.origins.contains(&o) { out.origins.push(o); }
                }
                busy.busy.remove(&id);
            }
            ExprKind::Use(n) => {
                if let Some(ctx) = self.lookup(env, n).and_then(|s| self.syms[s].ctx.as_ref()) {
                    out = self.context_input(self.reg(env), &ctx.key, arrows.len());
                }
            }
            ExprKind::Fn { stmts, body, .. } => {
                if let Some(target) = self.calls.native_of(body) {
                    out.setup = Some(Setup::Native);
                    out.needs = self.syms[target].needs.clone().into();
                }
                let text = self.closure_text(e);
                for (x, name) in &text.1 {
                    // SAFETY: an expression of the checked program, which outlives the checker
                    if let Some((_, at, _)) = self.walk.node(unsafe { &**x }) {
                        if let Some(i) = self.arrow_argument(name, *at, e) {
                            if !out.transient.contains(&i) { out.transient.push(i); }
                        }
                    }
                }
                let k = Keeper::L(e as *const Expr as usize);
                if busy.held || stmts.is_some() || self.kept.has_relays(k) { out.local.push(k); }
                out.relays = self.value_relays(k).into();
                self.sharing.consulted(k);
                out.invokes = self.runs.invoked_by(e).to_vec().into();
                out.writes = self.runs.written_by(e).to_vec().into();
                let (keeps, escapes) = self.kept.kept_value(Keeper::L(e as *const Expr as usize), self.regions[self.reg(env)].depth, &[]);
                (out.keeps, out.escapes) = (keeps.into(), escapes.into());
                out.stores = self.stores_of(k).into();
                out.mutates = self.frame_mutates(Frame::Arrow(e)).into();
                if stmts.is_some() {
                    out.effect = Some(Effect::Action);
                    out.awaits = self.runs.holds_caller(e);
                    let mut result = Value::default();
                    self.statement_runs(Frame::Arrow(e), busy, &mut result);
                    // R-f-6 (2026-12-16): a statement body answers a rejection where one of its `return`s does
                    let mut answers = Vec::new();
                    returned_scoped(stmts.as_deref().unwrap_or(&[]), &[], &mut answers);
                    for (x, _) in answers {
                        let Some(&(_, at, _)) = self.walk.node(x) else { continue };
                        let answer = self.infer_value(x, at, busy, &[&[e][..], arrows].concat());
                        if answer.rejected { result.rejected = true; }
                        // C-3, O-4b (2026-12-19): what calling what it answers runs, as an action's `return`s say
                        if self.held_ready() { result.join(answer.callable_part()); }
                    }
                    if !result.empty() { out.result = Some(Box::new(result)); }
                }
                else if let Some(inner) = self.walk.arrow_env(e) {
                    let result = self.summary(body, inner, busy, &[&[e][..], arrows].concat(), None);
                    if !result.empty() {
                        out.result = Some(Box::new(result));
                        // (2026-12-18, follow-ups 3) its parameters typed as data bind its result's places as data
                        if let ExprKind::Fn { ptypes, rest, params, .. } = &e.k {
                            out.data = (0..params.len()).filter(|&i| !(*rest && i + 1 == params.len()) && self.data_type(ptypes.get(i).and_then(|t| t.as_deref()))).collect();
                        }
                    }
                }
                out.owned = text.0.iter().any(|n| self.lookup(env, strip_pre(n)).is_some_and(|id| {
                    let s = &self.syms[id];
                    s.kind.reactive() && (self.regions[s.region].depth > 0 || s.param)
                }));
            }
            ExprKind::Member { o, p, .. } => return go(o).select(p),
            ExprKind::Index { o, i, .. } => return go(o).select(&lit_key(i).unwrap_or_else(|| "*".into())),
            ExprKind::Call { .. } => {
                let mark = self.depth.begin();
                let (answer, effects) = self.infer_call(e, env, Mode::Return, busy, arrows);
                let height = self.depth.end(mark);
                if !self.sharing.replaying() && !busy.snapshot && !busy.held && arrows.is_empty() && busy.params.is_none() && busy.cycles == 0 {
                    self.sharing.keep_rows(e, env, &effects, height);
                }
                *runs = effects.runs;
                return answer;
            }
            ExprKind::Await { e, .. } => return go(e).awaited(),
            ExprKind::Rec(fields) => {
                for f in fields {
                    match f {
                        // (2026-12-15) the last write of a name wins: a field named overrides what came before under it
                        Field::Kv { key, v, computed: None } => out.set_field(key.clone(), go(v)),
                        Field::Kv { key, v, .. } => out.add(key.clone(), go(v)),
                        // a spread copies: the record is new, its fields the spread value's (W-1a)
                        Field::Spread(v) => {
                            for key in self.syms.definite_keys(v, env, 0) { out.overwrite(&key); }
                            out.join(go(v).copied());
                        }
                    }
                }
                // (2026-12-15) bounded, as the reference's (`Value::bounded`)
                return out.bounded();
            }
            ExprKind::Arr(items) => return Self::array_value(items, go).bounded(),
            ExprKind::If { t, f, .. } | ExprKind::Catch { e: t, alt: f, .. }
            | ExprKind::Bin { l: t, r: f, .. } => {
                if let ExprKind::Bin { op, .. } = &e.k {
                    if !matches!(op.as_str(), "&&" | "||" | "??") { return out; }
                }
                out = go(t);
                let other = go(f);
                let nullish = |x: &Expr| matches!(x.k, ExprKind::Lit(Lit::Null | Lit::Undefined));
                if out.setup != other.setup && !nullish(t) && !nullish(f) { out.setup = Some(Setup::Mixed); }
                out.join(other);
            }
            ExprKind::Peek(v) | ExprKind::Latest(v) => return go(v),
            // a destructuring's rest is a new record (W-1a): the fields it does not name, the same values
            ExprKind::Omit { e, keys } => {
                out = go(e).copied();
                for k in keys { out.overwrite(k); }
            }
            _ => {}
        }
        out
    }
    /// SC-4 (2026-11-22): a handler is a function, called when its event happens. An attribute that takes one, given a
    /// call of something that is io — an action, an io import, a setter, a method declared to answer nothing — would make
    /// that call while the view computes, and hand the handler its result: `onClick={save()}` for `onClick={() => {
    /// save() }}`. The arms of a condition are read the same way.
    pub(super) fn handler_called(&mut self, e: &'a Expr, env: EId, attr: &str) {
        if self.value_of(e, env).setup.is_some() {
            self.err_site(e.span, "INSTANTIATION_NOT_BOUND", "E-9", format!("{attr} takes a handler. Bind the setup factory in an equation and pass a handler from its result"));
            return;
        }
        match &e.k {
            ExprKind::Call { f, .. } => {
                let effect = self.call_effect(f, env, &[], &None);
                let code = match &f.k {
                    _ if effect == Some(Effect::Action) => Some("ACTION_CALLED_IN_OWNED_SCOPE"),
                    _ if effect == Some(Effect::Io) => Some("IO_IN_REACTIVE"),
                    ExprKind::Id(n) => match self.lookup(env, n) {
                        Some(s) if self.syms[s].io => Some("IO_IN_REACTIVE"),
                        None if n == "log" => Some("IO_IN_REACTIVE"),
                        _ => None,
                    },
                    _ if self.syms.void_method(f, env) => Some("IO_IN_REACTIVE"),
                    _ => None,
                };
                if let Some(code) = code {
                    if let Some(sites) = &mut self.sites {
                        sites.handlers.push((self.line, code, attr.to_string(), e.span));
                    }
                    self.err_site(e.span, code, "SC-4", format!("{attr}={{{}}} calls {}(…) while the view computes, and gives the handler what it answers: a handler is a function, called when its event happens — `{attr}={{() => {{ {} }}}}`", show(e), show(f), show(e)));
                }
            }
            ExprKind::If { t, f, .. } => {
                self.handler_called(t, env, attr);
                self.handler_called(f, env, attr);
            }
            ExprKind::Bin { op, l, r } if matches!(op.as_str(), "&&" | "||" | "??") => {
                if op != "&&" {
                    self.handler_called(l, env, attr);
                }
                self.handler_called(r, env, attr);
            }
            _ => {}
        }
    }
}
impl<'a> Names<'a> {
    /// (2026-12-15) How many items a list certainly has, when it is written out (`[save, quiet]`, no spread), a name bound to
    /// one, or what a method that keeps or cuts it by literal numbers answers (`map`, `toReversed`, `toSorted`, `with`,
    /// `slice(1)`, `concat` of lists written out): `at(-1)`, `slice(1)` and `map(…)[1]` then select the very items.
    pub(super) fn exact_items(&self, e: &Expr, env: EId, depth: usize) -> Option<usize> {
        if depth > 16 { return None; }
        match &e.k {
            ExprKind::Arr(items) => (!items.iter().any(|x| matches!(x.k, ExprKind::Spread(_)))).then_some(items.len()),
            ExprKind::Id(n) => self.lookup(env, n).and_then(|id| {
                let s = &self[id];
                if matches!(s.kind, SymKind::Eq | SymKind::Value) { s.val } else { None }
            }).and_then(|(v, scope)| self.exact_items(v, scope, depth + 1)),
            ExprKind::Call { f, args, .. } => {
                let (o, name) = method_callee(f)?;
                let n = self.exact_items(o, env, depth + 1)?;
                match name.as_str() {
                    "map" | "toReversed" | "toSorted" | "with" => Some(n),
                    "slice" => {
                        let ints: Vec<Option<i64>> = args.iter().map(int_literal).collect();
                        slice_range(n, &ints).map(|r| r.len())
                    }
                    "concat" => args.iter().try_fold(n, |acc, a| self.exact_items(a, env, depth + 1).map(|m| acc + m)),
                    _ => None,
                }
            }
            _ => None,
        }
    }
    /// (2026-12-15) The names a record certainly has, so a spread of it overwrites them (`{ k: roles, ...{ k: [] } }.k` is
    /// the empty list alone): a literal's named fields and its spreads' (a computed key names nothing for certain), through
    /// names bound to one and both arms of a choice. Anything else may lack any name: nothing is overwritten.
    fn definite_keys(&self, e: &Expr, env: EId, depth: usize) -> Vec<String> {
        if depth > 16 { return vec![]; }
        match &e.k {
            ExprKind::Rec(fields) => {
                let mut out: Vec<String> = vec![];
                for f in fields {
                    let keys = match f {
                        Field::Kv { key, computed: None, .. } => vec![key.clone()],
                        Field::Kv { .. } => vec![],
                        Field::Spread(v) => self.definite_keys(v, env, depth + 1),
                    };
                    for k in keys { if !out.contains(&k) { out.push(k); } }
                }
                out
            }
            ExprKind::Id(n) => self.lookup(env, n).and_then(|id| {
                let s = &self[id];
                if matches!(s.kind, SymKind::Eq | SymKind::Value) { s.val } else { None }
            }).map(|(v, scope)| self.definite_keys(v, scope, depth + 1)).unwrap_or_default(),
            ExprKind::If { t, f, .. } => {
                let b = self.definite_keys(f, env, depth + 1);
                self.definite_keys(t, env, depth + 1).into_iter().filter(|k| b.contains(k)).collect()
            }
            _ => vec![],
        }
    }
    /// MO-10b: a method of a declared JS result whose declared type answers nothing, `() => void`.
    pub(super) fn void_method(&self, f: &Expr, env: EId) -> bool {
        matches!(f.k, ExprKind::Member { .. } | ExprKind::Index { .. }) && self.decl_ty(f, env, 0).and_then(|t| ty_step(&t, &TStep::Call)).is_some_and(|r| ty_clean(&r) == "void")
    }
    /// MO-10i: a read through a draft: its name, a path below it, or what a method called on one answers.
    pub(super) fn draft_chain(&self, e: &Expr, env: EId) -> bool {
        match &e.k {
            ExprKind::Id(n) => self.lookup(env, n).is_some_and(|t| self[t].js_draft),
            ExprKind::Member { o, .. } | ExprKind::Index { o, .. } => self.draft_chain(o, env),
            ExprKind::Call { f, .. } => matches!(&f.k, ExprKind::Member { o, .. } | ExprKind::Index { o, .. } if self.draft_chain(o, env)),
            _ => false,
        }
    }
    /// MO-10i: the draft a place belongs to: the draft's name, or a path below it.
    pub(super) fn draft_place(&self, e: &Expr, env: EId) -> Option<SId> {
        match &e.k {
            ExprKind::Id(n) => self.lookup(env, n).filter(|&t| self[t].js_draft),
            ExprKind::Member { o, .. } | ExprKind::Index { o, .. } => self.draft_place(o, env),
            _ => None,
        }
    }
}
