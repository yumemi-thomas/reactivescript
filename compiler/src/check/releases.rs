//! EF-5a: what undoes a registration (`() => void`) is kept by the program, or taken by the effect's run it was made in
//! (ref/compile/cleanup.ts). What is refused is a position that certainly drops one nothing took.

use super::*;

/// A value the program drops, or a function whose answer its caller drops: where, and whether an effect's run is there to
/// take what it acquires.
struct Drop<'a> {
    e: &'a Expr,
    env: EId,
    taken: bool,
    line: i64,
    how: How,
}
enum How {
    /// `e` is a statement, or a local no one names again (its name)
    Value(Option<String>),
    /// `e` is written to a place
    Written(String),
    /// `e` is a function, given to what drops its answer
    Answer,
}
#[derive(Default)]
pub(super) struct Releases<'a> {
    drops: Vec<Drop<'a>>,
    /// closures that run where they are written: given to what calls them during the call, or a local only called
    now: HashSet<*const Expr>,
}
impl<'a> Releases<'a> {
    pub(super) fn answer_dropped(&mut self, e: &'a Expr, env: EId, taken: bool, line: i64) {
        self.drops.push(Drop { e, env, taken, line, how: How::Answer });
    }
    pub(super) fn is_now(&self, e: &Expr) -> bool {
        self.now.contains(&(e as *const Expr))
    }
    pub(super) fn runs_now(&mut self, e: &Expr) {
        if matches!(e.k, ExprKind::Fn { .. }) { self.now.insert(e); }
    }
}
/// Whether `v`, or what is in it, undoes something and nothing has it: `taken` says the run it was made in does.
fn loose(v: &Value, taken: bool) -> bool {
    v.disposer && !(taken && v.cleanup) || v.fields.iter().any(|(_, f)| loose(f, taken))
}
/// Whether the block uses the closure `name` only by calling it here: never hands it on, nor calls it from a closure of its
/// own (but a list method's, which runs now).
fn only_called(n: Node, name: &str) -> bool {
    match n {
        Node::E(Expr { k: ExprKind::Id(x), .. }) => x != name,
        Node::E(Expr { k: ExprKind::Call { f, args, .. }, .. }) => {
            let runs = method_callee(f).is_some_and(|(_, p)| crate::reads::ITER_METHODS.contains(&p.as_str()));
            (matches!(&f.k, ExprKind::Id(x) if x == name) || only_called(Node::E(f), name))
                && args.iter().all(|a| match &a.k {
                    ExprKind::Fn { .. } if runs => children(Node::E(a), false).into_iter().all(|c| only_called(c, name)),
                    _ => only_called(Node::E(a), name),
                })
        }
        Node::E(e @ Expr { k: ExprKind::Fn { .. }, .. }) => {
            let mut used = IndexSet::new();
            free_names(e, &HashSet::new(), &mut used);
            !used.contains(name)
        }
        _ => children(n, false).into_iter().all(|c| only_called(c, name)),
    }
}

/// For each `let` of a block, whether the statements after it read its name, a chain of dead copies not counting (`let b =
/// a` with `b` never read does not read `a`): one backward pass for the whole block, each statement's names read once.
/// The state after the statements past `i` is what a pass from the block's end reaches there, so every `let` shares it.
/// (2026-12-18, CP-9 cost) each `let` made that pass over the rest of its block anew: n²/2 statements read.
pub(super) fn copies_used(ss: &[Stmt]) -> Vec<bool> {
    let mut used: IndexSet<String> = IndexSet::new();
    let mut out = vec![false; ss.len()];
    for (i, next) in ss.iter().enumerate().rev() {
        if let StmtKind::Let { name, e, .. } = &next.k {
            out[i] = used.contains(name);
            if matches!(e.k, ExprKind::Id(_)) && !used.contains(name) { continue; }
            used.shift_remove(name);
        }
        free_names_stmts(std::slice::from_ref(next), &HashSet::new(), &mut used);
    }
    out
}

/// What of `v` undoes something, and where in it.
fn undoes(v: &Value) -> Value {
    Value { disposer: v.disposer, fields: v.fields.iter().filter(|(_, f)| loose(f, false)).map(|(k, f)| (k.clone(), undoes(f))).collect(), ..Value::default() }
}

impl<'a> Checker<'a> {
    /// A statement that drops what `e` answers, a local the rest of its block (`rest`) never names, or a write of it.
    /// `used_later`: for a `let`, whether the rest of its block reads its name (`copies_used`).
    pub(super) fn release_stmt(&mut self, s: &'a Stmt, rest: &'a [Stmt], env: EId, ctx: Ctx, used_later: bool) {
        let (e, how) = match &s.k {
            StmtKind::Expr(e) => (e, How::Value(None)),
            StmtKind::Write { target, e } | StmtKind::Optimistic { target, e } => (e, How::Written(target.path.iter().fold(target.name.clone(), |s, p| match p { PathSeg::Name(n) => format!("{s}.{n}"), PathSeg::Expr(e) => format!("{s}[{}]", show(e)) }))),
            StmtKind::Let { name, e, .. } => {
                if ctx.apply && rest.iter().all(|x| only_called(Node::S(x), name)) { self.releases.runs_now(e); }
                // A chain of dead copies is still a dropped handle (`copies_used`, read once for the block).
                if used_later || matches!(e.k, ExprKind::Id(_)) { return; }
                (e, How::Value(Some(name.clone())))
            }
            _ => return,
        };
        self.releases.drops.push(Drop { e, env, taken: ctx.apply && !ctx.later, line: self.line, how });
    }
    /// The parts of `e` that may be its answer and leave something nothing undoes. An action answers what its body returns.
    fn loose_in<'e>(&self, e: &'e Expr, env: EId, taken: bool, depth: usize, out: &mut Vec<&'e Expr>) {
        if depth > 6 { return; }
        let mut part = |e: &'e Expr, taken: bool| self.loose_in(e, env, taken, depth, out);
        match &e.k {
            ExprKind::If { t, f, .. } => { part(t, taken); part(f, taken); }
            ExprKind::Bin { op, l, r } if matches!(op.as_str(), "&&" | "||" | "??") => { part(l, taken); part(r, taken); }
            ExprKind::Await { e, .. } => part(e, false),
            ExprKind::Catch { e, alt, .. } => { part(e, taken); part(alt, taken); }
            ExprKind::Lit(_) | ExprKind::Fn { .. } => {}
            ExprKind::Call { f, args, .. } => {
                let action = self.value_of(f, env).effect == Some(Effect::Action);
                let list = method_callee(f).filter(|(_, p)| p == "map" || p == "flatMap").and(args.first());
                // an action's body is its own: nothing around the call has what it acquired
                if loose(&self.value_of(e, env), taken && !action) || list.is_some_and(|a| self.answers_loose(a, env, taken, depth + 1))
                    || action && self.answers_loose(f, env, false, depth + 1) { out.push(e); }
            }
            _ => if loose(&self.value_of(e, env), taken) { out.push(e); },
        }
    }
    /// Whether calling `f`, a closure, an action of this module or another function value, answers something to undo.
    fn answers_loose(&self, f: &Expr, env: EId, taken: bool, depth: usize) -> bool {
        let action = if let ExprKind::Id(n) = &f.k { self.lookup(env, n).and_then(|s| self.syms[s].act_decl) } else { None };
        if let Some(Decl::Action { body, .. }) = action { return !self.returned(Sub::S(body), false, depth).is_empty(); }
        match &f.k {
            ExprKind::Fn { stmts: None, body, .. } => !self.returned(Sub::E(body), taken, depth).is_empty(),
            ExprKind::Fn { stmts: Some(ss), .. } => !self.returned(Sub::S(ss), taken, depth).is_empty(),
            _ => self.value_of(f, env).result.as_deref().is_some_and(|r| loose(r, false)),
        }
    }
    /// What calling the action declared by `d` answers that undoes something, for its signature.
    pub(super) fn released(&self, d: &Decl) -> Value {
        if let Decl::Action { body, .. } = d { self.released_by(body, 0) } else { Value::default() }
    }
    fn released_by(&self, body: &[Stmt], depth: usize) -> Value {
        let mut out = Value::default();
        for e in self.returned(Sub::S(body), false, depth) {
            let Some(&(_, env, _)) = self.walk.node(e) else { continue };
            out.join(self.release_in(e, env, depth));
        }
        out
    }
    /// What `e`, found by `loose_in`, undoes: the value's own, or what its closures or the action it calls answer.
    fn release_in(&self, e: &Expr, env: EId, depth: usize) -> Value {
        if let ExprKind::Call { f, .. } = &e.k {
            let action = if let ExprKind::Id(n) = &f.k { self.lookup(env, n).and_then(|s| self.syms[s].act_decl) } else { None };
            if let Some(Decl::Action { body, .. }) = action { return self.released_by(body, depth + 1); }
        }
        undoes(&self.value_of(e, env))
    }
    /// What a body answers of it: its expression, or each of its `return`s.
    fn returned<'e>(&self, body: Sub<'e>, taken: bool, depth: usize) -> Vec<&'e Expr> {
        let mut out = vec![];
        let mut one = |e: &'e Expr| if let Some(&(_, at, _)) = self.walk.node(e) { self.loose_in(e, at, taken, depth, &mut out); };
        match body {
            Sub::E(e) => one(e),
            ss => ss.visit(&mut |n| {
                if let Node::S(Stmt { k: StmtKind::Return(Some(e)), .. }) = n { one(e); }
                !matches!(n, Node::E(Expr { k: ExprKind::Fn { .. }, .. }))
            }),
        }
        out
    }
    /// EF-3a: the effect registers only a function returned synchronously.
    /// A declared action always returns a promise, even without an await.
    /// An ordinary block arrow can be synchronous, so its effect alone
    /// does not establish this.
    pub(super) fn promised_cleanup(&self, e: &Expr) -> bool {
        let mut todo = vec![e];
        let mut seen = HashSet::new();
        while let Some(x) = todo.pop() {
            let Some(&(_, env, _)) = self.walk.node(x) else { continue };
            match &x.k {
                ExprKind::Id(n) => {
                    let Some(s) = self.lookup(env, n) else { continue };
                    if self.syms[s].kind == SymKind::Value && seen.insert(s) {
                        if let Some((v, _)) = self.syms[s].val { todo.push(v); }
                    }
                }
                ExprKind::If { t, f, .. } => todo.extend([&**t, &**f]),
                ExprKind::Arr(items) => todo.extend(items),
                ExprKind::Rec(fields) => todo.extend(fields.iter().map(|f| match f {
                    Field::Kv { v, .. } | Field::Spread(v) => v,
                })),
                ExprKind::Bin { op, l, r } if matches!(op.as_str(), "&&" | "||" | "??") => {
                    if op != "&&" { todo.push(l); }
                    todo.push(r);
                }
                ExprKind::Call { f, .. } => {
                    if !self.value_of(x, env).promise.is_empty() || self.value_of(f, env).local.iter().any(|k|
                        matches!(k, Keeper::S(s) if self.syms[*s].kind == SymKind::Action)) { return true; }
                }
                _ => {}
            }
        }
        false
    }

    /// EF-5a, once every statement is read.
    pub(super) fn releases_dropped(&mut self) {
        let line0 = self.line;
        let mut drops = std::mem::take(&mut self.releases.drops);
        drops.extend(self.walk.handlers().iter().map(|h| Drop { e: h.h, env: h.env, taken: false, line: h.line, how: How::Answer }));
        let mut done: HashSet<*const Expr> = HashSet::new();
        for Drop { e, env, taken, line, how } in drops {
            if !done.insert(e) { continue; }
            self.line = line;
            let mut found = vec![];
            let why = match how {
                How::Value(name) => {
                    self.loose_in(e, env, taken, 0, &mut found);
                    found.retain(|e| matches!(e.k, ExprKind::Call { .. }));
                    name.map_or("the call is a statement, and what it answers is dropped".to_string(), |n| format!("`{n}` is never used after it is bound"))
                }
                How::Written(to) => {
                    self.loose_in(e, env, false, 0, &mut found);
                    // what is in a record or a list is kept
                    found.retain(|e| self.release_in(e, env, 0).disposer);
                    for e in found {
                        let what = show(e);
                        let (first, name) = if matches!(e.k, ExprKind::Id(_)) { (String::new(), what.clone()) } else { (format!("let release = {what}; "), "release".to_string()) };
                        self.err_site(e.span, "RELEASE_AS_UPDATER", "W-6", format!("`{to} := …` is given a function, and a write applies a function to the value there now: {what} would be undone at once, and {to} would keep what that answers, nothing — write a function that answers the release, `{first}{to} := () => {name}`"));
                    }
                    continue;
                }
                How::Answer => {
                    let body = match &e.k {
                        ExprKind::Fn { stmts: None, body, .. } => Some(Sub::E(body)),
                        ExprKind::Fn { stmts: Some(ss), .. } => Some(Sub::S(ss)),
                        _ => None,
                    };
                    if let Some(body) = body { found = self.returned(body, taken, 0); }
                    else if self.answers_loose(e, env, false, 0) {
                        let n = show(e);
                        self.err_site(e.span, "DISPOSER_DROPPED", "EF-5a", format!("{n} answers the function that undoes it (its declaration: `() => void`), and what it answers is dropped where it is given: call it in an effect, from a closure written there, `() => {n}(…)`, or keep what it answers and call it when the region ends"));
                    }
                    "the closure answers it to a caller that drops it".to_string()
                }
            };
            for e in found {
                if let Some(&(_, _, l)) = self.walk.node(e) { self.line = l; }
                let n = if let ExprKind::Call { f, .. } = &e.k { format!("{}(…)", show(f)) } else { show(e) };
                self.err_site(e.span, "DISPOSER_DROPPED", "EF-5a", format!("{n} answers the function that undoes it (its declaration: `() => void`), and {why}: what it set up — a listener, a subscription, a timer — then outlives the component — keep it and call it when the region ends: in `effect () {{ let stop = {n}; return () => {{ stop() }} }}`, or from the handler that ends it"));
            }
        }
        self.line = line0;
    }
}
