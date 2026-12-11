//! Round F (2026-12-03, re-check 16's F2, M1): 06 AC-1n, the callbacks a run hands out — a promise's `.then`, `.catch`,
//! `.finally`, a JS fn's `handler` parameter — and what each writes, itself or through what it calls; the awaited form a
//! message prints, where it is accepted. `ref/src/check.ts` `lateCallbacks`.
//!
//! A child of `check` (it reads the checker's own tables); nothing else of the crate names it.
use super::*;

/// AC-1n: what the body a callback is handed out from is given — a closure's parameters, a declared action's.
pub(super) enum LateGiven<'a> {
    None,
    Fn(&'a [String]),
    Params(&'a [String]),
}
/// AC-1n: the closures a body binds (`let done = (r) => { … }`) and every name it binds — what a printed action cannot
/// see; `declared`: the body is a declared action's; `bare`: a handler written with no braces.
struct LateCx<'a> {
    locals: HashMap<String, &'a Expr>,
    bound: HashSet<String>,
    given: LateGiven<'a>,
    declared: bool,
    bare: bool,
}
/// AC-1n: what a callback writes itself (`w`), or what it calls that writes (`call`, `who`; given by its name: `who` alone).
struct Late<'a> {
    w: Option<&'a Stmt>,
    call: Option<&'a Expr>,
    who: Option<String>,
    local: bool,
}
impl<'a> Checker<'a> {
    /// 06 AC-1n (2026-12-02, re-check 15's F-A): a closure a handler or an action gives to what calls it later — a promise's
    /// `.then`/`.catch`/`.finally`, a JS fn's parameter (or option field) declared `handler` — and that writes a source
    /// plainly is refused: no run orders its write, so of two clicks the older answer can show. ref's `lateCallbacks`.
    pub(super) fn late_callbacks(&mut self, body: &'a [Stmt], env: EId, given: LateGiven<'a>, declared: bool) {
        let mut cx = LateCx { locals: HashMap::new(), bound: HashSet::new(), given, declared, bare: false };
        self.late_bind(body, &mut cx);
        let mut said: HashSet<NodeId> = HashSet::new();
        let mut out: Vec<(Span, String)> = vec![];
        self.late_walk(body, env, &cx, &mut said, &mut out);
        self.late_say(out);
    }
    /// …and a handler written with no braces, `() => load().then(…)` (re-check 16): its body is the one statement.
    pub(super) fn late_callbacks_bare(&mut self, body: &'a Expr, env: EId, given: LateGiven<'a>) {
        let cx = LateCx { locals: HashMap::new(), bound: HashSet::new(), given, declared: false, bare: true };
        let mut said: HashSet<NodeId> = HashSet::new();
        let mut out: Vec<(Span, String)> = vec![];
        self.late_visit(body, Some(body), None, env, &cx, &mut said, &mut out);
        self.late_say(out);
    }
    fn late_say(&mut self, out: Vec<(Span, String)>) {
        for (sp, msg) in out {
            let was = self.at;
            self.at = sp;
            self.err("LATE_CALLBACK_WRITE", "AC-1n", msg);
            self.at = was;
        }
    }
    /// The actions a message printed: each a name of its own, and none the scope has (re-check 16's M2). ref's `lateName`.
    pub(super) fn late_name(&self, k: &str, env: EId) -> String {
        let mut m = self.late_names.borrow_mut();
        let n = m.entry(k.to_string()).or_insert(0);
        loop {
            *n += 1;
            let name = if *n == 1 { k.to_string() } else { format!("{k}{n}") };
            if self.lookup(env, &name).is_none() {
                return name;
            }
        }
    }
    fn late_bind(&self, ss: &'a [Stmt], cx: &mut LateCx<'a>) {
        for x in ss {
            match &x.k {
                StmtKind::Let { name, e, .. } => {
                    cx.bound.insert(name.clone());
                    if matches!(e.k, ExprKind::Fn { .. }) {
                        cx.locals.insert(name.clone(), e);
                    }
                }
                StmtKind::Sif { t, f, .. } => {
                    self.late_bind(t, cx);
                    self.late_bind(f, cx);
                }
                StmtKind::For { body, .. } => self.late_bind(body, cx),
                StmtKind::Try { body, handler, fin, .. } => {
                    self.late_bind(body, cx);
                    self.late_bind(handler.as_deref().unwrap_or(&[]), cx);
                    self.late_bind(fin.as_deref().unwrap_or(&[]), cx);
                }
                _ => {}
            }
        }
    }
    fn late_plain_writes<'s>(&self, ss: &'s [Stmt], params: &[String], env: EId, out: &mut Vec<&'s Stmt>) {
        for x in ss {
            match &x.k {
                StmtKind::Write { target, e } => {
                    if !params.contains(&target.name) && !matches!(e.k, ExprKind::Fn { .. }) && (target.is_ctx() || self.lookup(env, &target.name).is_some_and(|t| self.syms[t].kind == SymKind::Source)) {
                        out.push(x);
                    }
                }
                StmtKind::Sif { t, f, .. } => {
                    self.late_plain_writes(t, params, env, out);
                    self.late_plain_writes(f, params, env, out);
                }
                StmtKind::For { body, .. } => self.late_plain_writes(body, params, env, out),
                StmtKind::Try { body, handler, fin, .. } => {
                    self.late_plain_writes(body, params, env, out);
                    self.late_plain_writes(handler.as_deref().unwrap_or(&[]), params, env, out);
                    self.late_plain_writes(fin.as_deref().unwrap_or(&[]), params, env, out);
                }
                _ => {}
            }
        }
    }
    fn late_inner(&self, f: &Expr) -> String {
        let t = self.src_of(f);
        let b = match t.find("=>") {
            Some(i) => t[i + 2..].trim().to_string(),
            None => t,
        };
        if b.starts_with('{') && b.ends_with('}') { b[1..b.len() - 1].trim().to_string() } else { b }
    }
    /// The calls of a closure's body, not those of the closures in it.
    fn late_fn_calls(&self, f: &'a Expr) -> Vec<&'a Expr> {
        fn calls_in<'x>(e: &'x Expr, out: &mut Vec<&'x Expr>) {
            if matches!(e.k, ExprKind::Fn { .. }) {
                return;
            }
            if matches!(e.k, ExprKind::Call { .. }) {
                out.push(e);
            }
            for c in children(Node::E(e), false) {
                if let Node::E(x) = c {
                    calls_in(x, out);
                }
            }
        }
        fn stmt_calls<'x>(ss: &'x [Stmt], out: &mut Vec<&'x Expr>) {
            for x in ss {
                match &x.k {
                    StmtKind::Expr(e) | StmtKind::Let { e, .. } | StmtKind::Write { e, .. } | StmtKind::Optimistic { e, .. } | StmtKind::Throw(e) | StmtKind::Return(Some(e)) => calls_in(e, out),
                    StmtKind::Sif { c, t, f } => {
                        calls_in(c, out);
                        stmt_calls(t, out);
                        stmt_calls(f, out);
                    }
                    StmtKind::For { e, body, .. } => {
                        calls_in(e, out);
                        stmt_calls(body, out);
                    }
                    StmtKind::Try { body, handler, fin, .. } => {
                        stmt_calls(body, out);
                        stmt_calls(handler.as_deref().unwrap_or(&[]), out);
                        stmt_calls(fin.as_deref().unwrap_or(&[]), out);
                    }
                    _ => {}
                }
            }
        }
        let mut out = vec![];
        if let ExprKind::Fn { body, stmts, .. } = &f.k {
            match stmts {
                Some(ss) => stmt_calls(ss, &mut out),
                None => calls_in(body, &mut out),
            }
        }
        out
    }
    /// (Re-check 16's F2) what a call calls, where calling it late is a write nothing orders: an action, a function given
    /// (a prop's, a context's, a parameter), a closure that writes — of the component, or one this body binds.
    fn late_callee(&self, f: &'a Expr, env: EId, cx: &LateCx<'a>, depth: usize) -> Option<(String, bool)> {
        if let ExprKind::Id(name) = &f.k {
            if let Some(&c) = cx.locals.get(name) {
                let ExprKind::Fn { params, stmts, .. } = &c.k else { return None };
                let mut w = vec![];
                if let Some(ss) = stmts {
                    self.late_plain_writes(ss, params, env, &mut w);
                }
                let writes = depth < 4 && (!w.is_empty() || self.late_fn_calls(c).into_iter().any(|x| matches!(&x.k, ExprKind::Call { f: g, .. } if self.late_callee(g, env, cx, depth + 1).is_some())));
                return if writes { Some((format!("{name}, a closure that writes"), true)) } else { None };
            }
            // (a declared action's parameter; a closure's is not read as one: `new Promise((res) => after(…, res))` hands on its own)
            let given = matches!(&cx.given, LateGiven::Params(ps) if ps.contains(name));
            if given {
                return Some((format!("{name}, a function it is given"), false));
            }
        }
        self.given_callee(f, env, f.id()).map(|w| (w, false))
    }
    /// A callback: what it writes itself, and what it calls that writes (`reads`: only what is given what the callback is
    /// called with).
    fn late_of(&self, a: &'a Expr, env: EId, cx: &LateCx<'a>, reads: Option<&[String]>) -> Option<Late<'a>> {
        match &a.k {
            ExprKind::Fn { params, stmts, .. } => {
                let mut w = vec![];
                if let Some(ss) = stmts {
                    self.late_plain_writes(ss, params, env, &mut w);
                }
                if let Some(&w) = w.iter().find(|w| reads.map_or(true, |r| matches!(&w.k, StmtKind::Write { e: we, .. } if late_reads(we, r)))) {
                    return Some(Late { w: Some(w), call: None, who: None, local: true });
                }
                for c in self.late_fn_calls(a) {
                    let ExprKind::Call { f, args, .. } = &c.k else { continue };
                    if reads.is_some_and(|r| !args.iter().any(|x| late_reads(x, r))) {
                        continue;
                    }
                    if let Some((who, local)) = self.late_callee(f, env, cx, 0) {
                        return Some(Late { w: None, call: Some(c), who: Some(who), local });
                    }
                }
                None
            }
            ExprKind::Id(_) | ExprKind::Member { .. } => self.late_callee(a, env, cx, 0).map(|(who, local)| Late { w: None, call: None, who: Some(who), local }),
            _ => None,
        }
    }
    fn late_fresh(&self, base: &str, text: &str, env: EId) -> String {
        let mut n = base.to_string();
        let mut i = 2;
        while word_at(text, &n) || self.lookup(env, &n).is_some() {
            n = format!("{base}{i}");
            i += 1;
        }
        n
    }
    /// A callback's steps where the run awaits: a closure's own, or the call of what was given by its name.
    fn late_steps(&self, a: Option<&Expr>, arg: Option<String>) -> (Option<String>, String) {
        match a {
            None => (None, String::new()),
            Some(a) => match &a.k {
                ExprKind::Fn { params, body, stmts, .. } => (params.first().cloned(), if stmts.is_some() { self.late_inner(a) } else { self.src_of(body) }),
                _ => {
                    let t = format!("{}({})", self.src_of(a), arg.clone().unwrap_or_default());
                    (arg, t)
                }
            },
        }
    }
    /// Where the awaited form goes: in the handler where it then writes itself (an action, AC-1b) or calls only its own
    /// closures; as a declared action where it calls what was given or an action.
    fn late_place(&self, fix: &str, chain: &str, lates: &[&Late<'a>], env: EId, ac: &str, cx: &LateCx<'a>) -> Option<String> {
        if cx.declared || lates.iter().any(|l| l.w.is_some()) || lates.iter().all(|l| l.local) {
            let f = if cx.bare { format!("{{ {fix} }}") } else { fix.to_string() };
            return Some(format!("in the handler, where the run that started last writes{ac}: write `{f}` in place of `{chain}`"));
        }
        if cx.bound.iter().any(|n| word_at(fix, n)) {
            return None;
        }
        // (…nor what the handler is given: its event)
        let given: &[String] = match &cx.given {
            LateGiven::None => &[],
            LateGiven::Fn(ps) | LateGiven::Params(ps) => ps,
        };
        if given.iter().any(|n| word_at(fix, n)) {
            return None;
        }
        let name = self.late_name("awaited", env);
        Some(format!("in an action, whose runs are numbered (AC-1l): write `action {name}() {{ {fix} }}` beside the declarations of the block this is in (the component's, or a `for`'s), and `{name}()` in place of `{chain}`"))
    }
    /// (M1) the plain writes of this list before the statement: held until the body ends once it awaits (AC-1c).
    fn late_before(&self, list: &'a [Stmt], at: &'a Stmt, env: EId, cx: &LateCx<'a>) -> String {
        if cx.declared || self.opts.src.is_empty() {
            return String::new();
        }
        let mut out = String::new();
        for x in list {
            if std::ptr::eq(x, at) {
                break;
            }
            let mut w = vec![];
            if matches!(x.k, StmtKind::Write { .. }) {
                self.late_plain_writes(std::slice::from_ref(x), &[], env, &mut w);
            }
            if w.is_empty() || x.span.is_none() {
                continue;
            }
            let s = x.span.text(self.opts.src).trim().trim_end_matches(';').to_string();
            out.push_str(&format!(", and `onFlush(() => {{ {s} }})` in place of `{s}` (a write before the `await` is held until the handler ends, AC-1c; `onFlush` lands it now)"));
        }
        out
    }
    fn late_walk(&self, ss: &'a [Stmt], env: EId, cx: &LateCx<'a>, said: &mut HashSet<NodeId>, out: &mut Vec<(Span, String)>) {
        for x in ss {
            let at = Some((ss, x));
            match &x.k {
                StmtKind::Expr(e) => self.late_visit(e, Some(e), at, env, cx, said, out),
                StmtKind::Let { e, .. } | StmtKind::Throw(e) => self.late_visit(e, None, at, env, cx, said, out),
                StmtKind::Write { target, e } | StmtKind::Optimistic { target, e } => {
                    for p in &target.path {
                        if let PathSeg::Expr(p) = p {
                            self.late_visit(p, None, None, env, cx, said, out);
                        }
                    }
                    self.late_visit(e, None, at, env, cx, said, out);
                }
                StmtKind::Return(Some(e)) => self.late_visit(e, None, None, env, cx, said, out),
                StmtKind::Sif { c, t, f } => {
                    self.late_visit(c, None, None, env, cx, said, out);
                    self.late_walk(t, env, cx, said, out);
                    self.late_walk(f, env, cx, said, out);
                }
                StmtKind::For { e, body, .. } => {
                    self.late_visit(e, None, None, env, cx, said, out);
                    self.late_walk(body, env, cx, said, out);
                }
                StmtKind::Try { body, handler, fin, .. } => {
                    self.late_walk(body, env, cx, said, out);
                    self.late_walk(handler.as_deref().unwrap_or(&[]), env, cx, said, out);
                    self.late_walk(fin.as_deref().unwrap_or(&[]), env, cx, said, out);
                }
                _ => {}
            }
        }
    }
    #[allow(clippy::too_many_arguments)]
    fn late_visit(&self, e: &'a Expr, root: Option<&'a Expr>, stmt: Option<(&'a [Stmt], &'a Stmt)>, env: EId, cx: &LateCx<'a>, said: &mut HashSet<NodeId>, out: &mut Vec<(Span, String)>) {
        if matches!(e.k, ExprKind::Fn { .. }) {
            return;
        }
        let promise = |x: &Expr| -> Option<&'static str> {
            match &x.k {
                ExprKind::Call { f, .. } => match &f.k {
                    ExprKind::Member { p, .. } => match p.as_str() { "then" => Some("then"), "catch" => Some("catch"), "finally" => Some("finally"), _ => None },
                    _ => None,
                },
                _ => None,
            }
        };
        let args_of = |x: &'a Expr| -> &'a [Expr] { match &x.k { ExprKind::Call { args, .. } => args, _ => &[] } };
        let is_root = root.is_some_and(|r| std::ptr::eq(r, e));
        let at_of = |l: &Late<'a>, dflt: &Expr| -> Span {
            let sp = match (l.w, l.call) { (Some(w), _) => match &w.k { StmtKind::Write { e: we, .. } => we.span, _ => Span::NONE }, (_, Some(c)) => c.span, _ => Span::NONE };
            if !sp.is_none() { sp } else if !dflt.span.is_none() { dflt.span } else { self.at }
        };
        if let ExprKind::Call { f, args, .. } = &e.k {
            if promise(e).is_some() && !said.contains(&e.id()) {
                // the chain, from what answers the promise: `p.then(ok)`, `p.then(ok).catch(ce)`, `p.then(ok, ce)`, `….finally(fin)`
                let mut links: Vec<&'a Expr> = vec![];
                let mut recv: &'a Expr = e;
                while promise(recv).is_some() {
                    links.insert(0, recv);
                    said.insert(recv.id());
                    let ExprKind::Call { f: g, .. } = &recv.k else { unreachable!() };
                    let ExprKind::Member { o, .. } = &g.k else { unreachable!() };
                    recv = o;
                }
                let found: Vec<(&'a Expr, &'a Expr, Late<'a>)> = links.iter().flat_map(|l| args_of(l).iter().map(move |a| (*l, a))).filter_map(|(l, a)| self.late_of(a, env, cx, None).map(|x| (l, a, x))).collect();
                if !found.is_empty() {
                    let m = |l: &Expr| promise(l).unwrap();
                    let rank = |s: &str| match s { "then" => 0, "catch" => 1, _ => 2 };
                    let shape_ok = links.windows(2).all(|w| rank(m(w[0])) < rank(m(w[1]))) && links.iter().all(|l| args_of(l).len() <= if m(l) == "then" { 2 } else { 1 } && args_of(l).iter().all(|a| matches!(a.k, ExprKind::Fn { .. } | ExprKind::Id(_) | ExprKind::Member { .. })));
                    let all = self.src_of(e);
                    let fix = if shape_ok {
                        let th = links.iter().find(|l| m(l) == "then");
                        let ca = links.iter().find(|l| m(l) == "catch");
                        let fi = links.iter().find(|l| m(l) == "finally");
                        let a0 = th.and_then(|t| args_of(t).first());
                        let ok = self.late_steps(a0, a0.filter(|a| !matches!(a.k, ExprKind::Fn { .. })).map(|_| self.late_fresh("r", &all, env)));
                        let cea = ca.and_then(|c| args_of(c).first()).or_else(|| th.and_then(|t| args_of(t).get(1)));
                        let ce = self.late_steps(cea, Some(self.late_fresh("e", &all, env)));
                        let fin = self.late_steps(fi.and_then(|c| args_of(c).first()), None);
                        let cep = match cea { Some(_) => ce.0.clone().unwrap_or_else(|| "e".into()), None => "e".into() };
                        let t = format!("try {{ {}await {}{} }} catch ({cep}) {{ {} }}{}", ok.0.as_ref().map(|p| format!("let {p} = ")).unwrap_or_default(), self.src_of(recv), if ok.1.is_empty() { String::new() } else { format!("; {}", ok.1) }, ce.1, if fi.is_some() { format!(" finally {{ {} }}", fin.1) } else { String::new() });
                        Some(collapse_empty_braces(&t))
                    } else {
                        None
                    };
                    let lates: Vec<&Late<'a>> = found.iter().map(|x| &x.2).collect();
                    let l0 = lates[0];
                    let place = fix.as_ref().and_then(|fx| self.late_place(fx, &all, &lates, env, "", cx));
                    let what = match l0.w {
                        Some(w) => { let StmtKind::Write { target, .. } = &w.k else { unreachable!() }; format!("`{} := …` is written", target.name) }
                        None => {
                            let callee = match l0.call { Some(c) => match &c.k { ExprKind::Call { f: g, .. } => self.src_of(g), _ => String::new() }, None => self.src_of(found[0].1) };
                            format!("`{callee}(…)` is called ({})", l0.who.clone().unwrap_or_default())
                        }
                    };
                    let lm = m(found[0].0);
                    let tail = match &place {
                        Some(w) => format!(" {w}{}", if is_root && w.starts_with("in the handler") { stmt.map(|(l, s)| self.late_before(l, s, env, cx)).unwrap_or_default() } else { String::new() }),
                        None => " in an action, where the run that started last writes — `let r = await …` in place of `.then(r => …)`, in `action name(…) { … }` given what these steps read of the handler".to_string(),
                    };
                    out.push((at_of(l0, e), format!("{what} in a promise's `.{lm}` callback: {} lands when the promise settles, in the order the promises settle, and nothing orders it, since the callback is outside the run that handed it out, so of two clicks the older answer can show (AC-1l: the run that started last writes). Await it{tail} (statements after it then run after the answer: move above it what must not wait)", if l0.w.is_some() { "it" } else { "what it writes" })));
                }
            }
            if let ExprKind::Id(fname) = &f.k {
                if let Some(sym) = self.lookup(env, fname) {
                    let y = &self.syms[sym];
                    for (i, a0) in args.iter().enumerate() {
                        let Some(Some(c)) = y.cbs.get(i) else { continue };
                        if y.listens.iter().any(|l| l.0 == i) {
                            continue;
                        }
                        let a = match &a0.k { ExprKind::Spread(x) => x.as_ref(), _ => a0 };
                        let callable = |x: &Expr| matches!(x.k, ExprKind::Fn { .. } | ExprKind::Id(_) | ExprKind::Member { .. });
                        let mut cbs: Vec<(&'a Expr, String)> = vec![];
                        if c.0 && callable(a) {
                            cbs.push((a, format!("{fname}(…)")));
                        }
                        if let ExprKind::Rec(fs) = &a.k {
                            for fl in fs {
                                if let Field::Kv { key, v } = fl {
                                    if c.1.contains(key) && callable(v) {
                                        cbs.push((v, format!("{fname}(…)'s `{key}`")));
                                    }
                                }
                            }
                        }
                        for (cb, wh) in cbs {
                            // (what the call answers, written: a write of what the callback is called with)
                            let none: Vec<String> = vec![];
                            let (cps, cpt, is_fn): (&Vec<String>, Option<&Vec<Option<String>>>, bool) = match &cb.k { ExprKind::Fn { params, ptypes, .. } => (params, Some(ptypes), true), _ => (&none, None, false) };
                            let Some(late) = self.late_of(cb, env, cx, if is_fn { Some(cps.as_slice()) } else { None }) else { continue };
                            let row_ty = if c.0 { y.row_params.get(i).and_then(|r| r.1.as_deref()).and_then(late_first_param_type) } else { None };
                            let ty = cpt.and_then(|t| t.first().cloned().flatten()).or(row_ty);
                            let call = self.src_of(e);
                            let cb_text = self.src_of(cb);
                            let st = self.late_steps(Some(cb), if is_fn { None } else { Some(self.late_fresh("v", &call, env)) });
                            let p0 = st.0.as_ref();
                            let awaited = if is_root && cps.len() <= 1 && (p0.is_none() || ty.is_some()) && call.contains(&cb_text) {
                                Some(format!("try {{ {}await new Promise((res) => {}); {} }} catch (e) {{ }}", p0.map(|p| format!("let {p}: {} = ", ty.as_deref().unwrap_or("").trim())).unwrap_or_default(), call.replacen(&cb_text, "res", 1), st.1))
                            } else {
                                None
                            };
                            let placed = awaited.as_ref().and_then(|fx| self.late_place(fx, &call, &[&late], env, " (AC-1l)", cx));
                            let imp = if self.lookup(env, "Promise").is_some() { String::new() } else { " (with `import { Promise } from \"@reactivescript/std/platform\"`)".to_string() };
                            let msg = if let Some(w) = late.w {
                                let StmtKind::Write { target, e: we } = &w.k else { unreachable!() };
                                let v0 = self.src_of(we);
                                let selfw = target.path.is_empty() && !target.is_ctx() && word_at(&v0, &target.name);
                                let v = if selfw { replace_word_all(&v0, &target.name, "cur") } else { v0.clone() };
                                let arg = if selfw { "cur" } else { "_" };
                                let mut path = format!("{}{}", if target.is_ctx() { "use " } else { "" }, target.name);
                                for q in &target.path {
                                    match q {
                                        PathSeg::Name(n) => path.push_str(&format!(".{n}")),
                                        PathSeg::Expr(x) => path.push_str(&format!("[{}]", self.src_of(x))),
                                    }
                                }
                                let head = format!("`{path} := …` is written in the callback given to {wh}, which its declaration says runs later (`handler`): it lands when {fname} calls it, in the order the calls come back, and nothing orders it, since the callback is outside the run that handed it out, so of two clicks the older answer can show. ");
                                match &placed {
                                    Some(p) => format!("{head}Await it {p}{imp} (statements after it then run after the answer: move above it what must not wait). Where {fname} calls it many times (a listener), write it functionally instead, `{path} := {arg} => {v}` in place of `{path} := {v0}` (W-6): every call's write lands, and the last to come back shows"),
                                    None => format!("{head}Write it functionally, `{path} := {arg} => {v}` in place of `{path} := {v0}` (W-6): every call's write lands, and the last to come back shows; for the last click to show, call what answers a promise and await it in the handler (`let r = await …; {path} := r`, AC-1l)"),
                                }
                            } else {
                                let callee = match late.call { Some(c) => match &c.k { ExprKind::Call { f: g, .. } => self.src_of(g), _ => String::new() }, None => self.src_of(cb) };
                                let head = format!("`{callee}(…)` is called ({}) {} the callback given to {wh}, which its declaration says runs later (`handler`): what it writes lands when {fname} calls it, in the order the calls come back, and nothing orders it, since the callback is outside the run that handed it out, so of two clicks the older answer can show. ", late.who.clone().unwrap_or_default(), if is_fn { "in" } else { "as" });
                                match &placed {
                                    Some(p) => format!("{head}Await it {p}{imp} (statements after it then run after the answer: move above it what must not wait). Where {fname} calls it many times (a listener), what {callee} writes is written functionally instead (`x := cur => …`, W-6)"),
                                    None => format!("{head}Call what answers a promise and await it in an action (`let r = await …; {callee}(r)`, AC-1l), or, where {fname} calls it many times (a listener), write what {callee} writes functionally (`x := cur => …`, W-6)"),
                                }
                            };
                            out.push((at_of(&late, cb), msg));
                        }
                    }
                }
            }
        }
        for c in children(Node::E(e), false) {
            if let Node::E(x) = c {
                self.late_visit(x, root, stmt, env, cx, said, out);
            }
        }
    }
}
