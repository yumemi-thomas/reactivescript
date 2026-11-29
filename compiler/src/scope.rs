//! The scoped visitor (`ref/src/scope.ts`): every expression of a tree with the names bound around it, the one way down
//! a tree with its scope (rsvelte P5, oxc's `Visit`); and the tree changed in place where the scope does not matter. The
//! walks built on them: a namespace import's members named, a fn that only names values, the names a body calls.

use crate::ast::*;

// ---------------------------------------------------------------- the scoped visitor
/// The names bound around a node, innermost last, each with where the declaration or the `let` that binds it starts (its
/// span's start, the binding's identity: `ref/src/scope.ts` names it by its line; -1 for a parameter, props, a loop's variable, a caught error, a draft's `d`). A block's declarations are bound in all of
/// it (a component may be applied above its declaration), a statement list's `let`s in all of the list; an import and a
/// provision bind nothing here: what is bound stands between a mention and the module's imports. `ref/src/scope.ts`.
#[derive(Default)]
pub struct Scope<'a> {
    bound: Vec<(&'a str, i64)>,
}
impl<'a> Scope<'a> {
    /// The innermost binding of `name`: where it starts, -1 for one with no place of its own.
    pub fn at_of(&self, name: &str) -> Option<i64> {
        self.bound.iter().rev().find(|b| b.0 == name).map(|b| b.1)
    }
    pub fn binds(&self, name: &str) -> bool {
        self.bound.iter().any(|b| b.0 == name)
    }
}
/// What a pass asks of every expression of a tree, with the names bound around it (rsvelte's and oxc's `Visit`). The walk
/// (`walk_block`, `walk_stmts`) is the one way down a tree with its scope.
pub trait Visit<'a> {
    /// An expression, before the expressions inside it.
    fn expr(&mut self, e: &'a Expr, scope: &Scope<'a>);
}
fn param(n: &str) -> (&str, i64) {
    (n.trim_start_matches("..."), -1)
}
/// A tree walked with its scope (`Scope`), handing each expression to `v`.
pub struct Walk<'a, 'v, V: Visit<'a>> {
    pub v: &'v mut V,
    pub scope: Scope<'a>,
}
impl<'a, 'v, V: Visit<'a>> Walk<'a, 'v, V> {
    pub fn new(v: &'v mut V) -> Self {
        Walk { v, scope: Scope::default() }
    }
    fn with(&mut self, more: impl IntoIterator<Item = (&'a str, i64)>, go: impl FnOnce(&mut Self)) {
        let n = self.scope.bound.len();
        self.scope.bound.extend(more);
        go(self);
        self.scope.bound.truncate(n);
    }
    fn lets(ss: &'a [Stmt]) -> impl Iterator<Item = (&'a str, i64)> {
        ss.iter().filter_map(|s| if let StmtKind::Let { name, .. } = &s.k { Some((name.as_str(), s.span.start as i64)) } else { None })
    }
    /// A block, after the names `more` (parameters, props): its declarations, then `rest`, each with every declaration of
    /// the block bound.
    pub fn block(&mut self, more: impl IntoIterator<Item = (&'a str, i64)>, ds: &'a [Decl], rest: impl FnOnce(&mut Self)) {
        let declared = ds.iter().filter(|d| !matches!(d, Decl::Import { .. } | Decl::Provide { .. })).filter_map(|d| Some((d.name()?, d.span().start as i64)));
        let more: Vec<(&'a str, i64)> = more.into_iter().chain(declared).collect();
        self.with(more, |w| {
            w.decls(ds);
            rest(w);
        });
    }
    /// A statement list, after the names `more` (parameters), with its `let`s bound in all of it.
    pub fn stmts(&mut self, more: impl IntoIterator<Item = (&'a str, i64)>, ss: &'a [Stmt]) {
        let more: Vec<(&'a str, i64)> = more.into_iter().chain(Self::lets(ss)).collect();
        self.with(more, |w| ss.iter().for_each(|s| w.stmt(s)));
    }
    fn opt(&mut self, e: &'a Option<Box<Expr>>) {
        if let Some(e) = e {
            self.expr(e);
        }
    }
    pub fn expr(&mut self, e: &'a Expr) {
        self.v.expr(e, &self.scope);
        match &e.k {
            ExprKind::Lit(_) | ExprKind::Id(_) | ExprKind::Use(_) | ExprKind::StyleMap { .. } => {}
            ExprKind::Bin { l, r, .. } => {
                self.expr(l);
                self.expr(r);
            }
            ExprKind::Un { e, .. } | ExprKind::Peek(e) | ExprKind::Latest(e) | ExprKind::Pending(e) | ExprKind::Spread(e) | ExprKind::Omit { e, .. } | ExprKind::Throw(e) | ExprKind::Member { o: e, .. } => self.expr(e),
            ExprKind::Pre { init, .. } => self.opt(init),
            ExprKind::Await { e, init, .. } => {
                self.expr(e);
                self.opt(init);
            }
            ExprKind::If { c, t, f } => {
                self.expr(c);
                self.expr(t);
                self.expr(f);
            }
            ExprKind::Tpl(parts) => parts.iter().for_each(|p| {
                if let TplPart::Expr(e) = p {
                    self.expr(e);
                }
            }),
            ExprKind::Index { o, i, .. } => {
                self.expr(o);
                self.expr(i);
            }
            ExprKind::Call { f, args, .. } => {
                self.expr(f);
                args.iter().for_each(|a| self.expr(a));
            }
            ExprKind::Arr(items) => items.iter().for_each(|x| self.expr(x)),
            ExprKind::Rec(fields) => fields.iter().for_each(|x| match x {
                Field::Kv { v, .. } => self.expr(v),
                Field::Spread(e) => self.expr(e),
            }),
            ExprKind::Fn { params, body, stmts, .. } => self.with(params.iter().map(|p| param(p)), |w| {
                w.expr(body);
                if let Some(ss) = stmts {
                    w.stmts([], ss);
                }
            }),
            ExprKind::Draft { seed, body } => {
                self.expr(seed);
                self.stmts([("d", -1)], body);
            }
            ExprKind::Catch { e, name, alt, .. } => {
                self.expr(e);
                self.with(name.iter().map(|n| param(n)), |w| w.expr(alt));
            }
            ExprKind::ServerFn { params, body, .. } => self.stmts(params.iter().map(|p| param(p)), body),
        }
    }
    fn stmt(&mut self, s: &'a Stmt) {
        match &s.k {
            StmtKind::Write { target, e } | StmtKind::Optimistic { target, e } => {
                for p in &target.path {
                    if let PathSeg::Expr(x) = p {
                        self.expr(x);
                    }
                }
                self.expr(e);
            }
            StmtKind::Let { e, .. } | StmtKind::Expr(e) | StmtKind::Throw(e) => self.expr(e),
            StmtKind::Refresh(_) | StmtKind::Affects(_) => {}
            StmtKind::Action(body) => self.stmts([], body),
            StmtKind::Sif { c, t, f } => {
                self.expr(c);
                self.stmts([], t);
                self.stmts([], f);
            }
            StmtKind::For { name, e, body } => {
                self.expr(e);
                self.stmts([param(name)], body);
            }
            StmtKind::Return(e) => {
                if let Some(e) = e {
                    self.expr(e);
                }
            }
            StmtKind::Try { body, catch_name, handler, fin, .. } => {
                self.stmts([], body);
                if let Some(h) = handler {
                    self.stmts(catch_name.iter().map(|n| param(n)), h);
                }
                if let Some(h) = fin {
                    self.stmts([], h);
                }
            }
        }
    }
    pub fn decls(&mut self, ds: &'a [Decl]) {
        for d in ds {
            match d {
                Decl::Source { init: e, .. } | Decl::Eq { e, .. } | Decl::Provide { e, .. } => self.expr(e),
                Decl::Import { .. } | Decl::TypeDecl { .. } => {}
                Decl::Error { params, msg, .. } => {
                    if let Some(m) = msg {
                        self.with(params.iter().map(|p| param(p)), |w| w.expr(m));
                    }
                }
                Decl::Effect { inputs, body, .. } => {
                    inputs.iter().for_each(|i| self.expr(i));
                    self.stmts([], body);
                }
                Decl::Fn { params, decls, tail, .. } => self.block(params.iter().map(|p| param(&p.name)), decls, |w| w.expr(tail)),
                Decl::Component { props, decls, view, .. } => self.block([param(props)], decls, |w| w.markups(view)),
                Decl::Action { params, body, .. } | Decl::Server { params, body, .. } => self.stmts(params.iter().map(|p| param(p)), body),
                Decl::Context { dflt, .. } => {
                    if let Some(e) = dflt {
                        self.expr(e);
                    }
                }
            }
        }
    }
    pub fn markups(&mut self, ms: &'a [Markup]) {
        for m in ms {
            match &m.kind {
                MarkupKind::El { attrs, children, .. } => {
                    attrs.iter().for_each(|a| self.expr(&a.e));
                    self.markups(children);
                }
                MarkupKind::Read(e) => self.expr(e),
                MarkupKind::Text(_) | MarkupKind::Style(_) => {}
                MarkupKind::Mif { c, t, t_decls, f, f_decls } => {
                    self.expr(c);
                    self.block([], t_decls, |w| w.markups(t));
                    self.block([], f_decls, |w| w.markups(f));
                }
                MarkupKind::Mfor { name, index, xs, decls, body } => {
                    self.expr(xs);
                    self.block(std::iter::once(param(name)).chain(index.iter().map(|i| param(i))), decls, |w| w.markups(body));
                }
                MarkupKind::Mview { params, decls, body, .. } => self.block(params.iter().map(|p| param(p)), decls, |w| w.markups(body)),
                MarkupKind::Loading { on, fallback, decls, body } => {
                    if let Some(e) = on {
                        self.expr(e);
                    }
                    self.markups(fallback);
                    self.block([], decls, |w| w.markups(body));
                }
                MarkupKind::Errored { fallback, decls, body, err_name, .. } => {
                    self.with(err_name.iter().map(|n| param(n)), |w| w.markups(fallback));
                    self.block([], decls, |w| w.markups(body));
                }
                MarkupKind::Portal { to, decls, body } => {
                    if let Some(e) = to {
                        self.expr(e);
                    }
                    self.block([], decls, |w| w.markups(body));
                }
            }
        }
    }
}
/// Visits every expression of a module's tree with its scope.
pub fn visit<'a>(decls: &'a [Decl], view: &'a [Markup], v: &mut impl Visit<'a>) {
    Walk::new(v).block([], decls, |w| w.markups(view));
}
impl<'a, F: FnMut(&'a Expr, &Scope<'a>)> Visit<'a> for F {
    fn expr(&mut self, e: &'a Expr, scope: &Scope<'a>) {
        self(e, scope)
    }
}

// ---------------------------------------------------------------- the tree changed in place
/// What a pass changes in every node of a tree that holds it, where the scope does not matter: an expression (before
/// those inside it), a fn's declaration (after its body), a type's text and a tag (`tag`).
pub trait VisitMut {
    fn expr(&mut self, _e: &mut Expr) {}
    fn fn_decl(&mut self, _d: &mut Decl) {}
    fn text(&mut self, _t: &mut String, _tag: bool) {}
}
/// Changes every node of a module's tree, in the order of the text.
pub fn visit_mut(p: &mut Program, v: &mut impl VisitMut) {
    WalkMut(v).decls(&mut p.decls);
    WalkMut(v).markups(&mut p.view);
}
struct WalkMut<'v, V: VisitMut>(&'v mut V);
impl<V: VisitMut> WalkMut<'_, V> {
    fn ty<'t>(&mut self, ts: impl IntoIterator<Item = &'t mut String>) {
        ts.into_iter().for_each(|t| self.0.text(t, false));
    }
    fn opt(&mut self, e: &mut Option<Box<Expr>>) {
        if let Some(e) = e {
            self.expr(e);
        }
    }
    fn expr(&mut self, e: &mut Expr) {
        self.0.expr(e);
        match &mut e.k {
            ExprKind::Lit(_) | ExprKind::Id(_) | ExprKind::Use(_) | ExprKind::StyleMap { .. } => {}
            ExprKind::Bin { l, r, .. } => {
                self.expr(l);
                self.expr(r);
            }
            ExprKind::Un { e, .. } | ExprKind::Peek(e) | ExprKind::Latest(e) | ExprKind::Pending(e) | ExprKind::Spread(e) | ExprKind::Omit { e, .. } | ExprKind::Throw(e) | ExprKind::Member { o: e, .. } => self.expr(e),
            ExprKind::Pre { init, .. } => self.opt(init),
            ExprKind::Await { e, init, .. } => {
                self.expr(e);
                self.opt(init);
            }
            ExprKind::If { c, t, f } => {
                self.expr(c);
                self.expr(t);
                self.expr(f);
            }
            ExprKind::Tpl(parts) => parts.iter_mut().for_each(|p| {
                if let TplPart::Expr(e) = p {
                    self.expr(e);
                }
            }),
            ExprKind::Index { o, i, .. } => {
                self.expr(o);
                self.expr(i);
            }
            ExprKind::Call { f, args, .. } => {
                self.expr(f);
                args.iter_mut().for_each(|a| self.expr(a));
            }
            ExprKind::Arr(items) => items.iter_mut().for_each(|x| self.expr(x)),
            ExprKind::Rec(fields) => fields.iter_mut().for_each(|x| match x {
                Field::Kv { v, .. } => self.expr(v),
                Field::Spread(e) => self.expr(e),
            }),
            ExprKind::Fn { body, stmts, .. } => {
                self.expr(body);
                if let Some(ss) = stmts {
                    self.stmts(ss);
                }
            }
            ExprKind::Draft { seed, body } => {
                self.expr(seed);
                self.stmts(body);
            }
            ExprKind::Catch { e, alt, .. } => {
                self.expr(e);
                self.expr(alt);
            }
            ExprKind::ServerFn { body, .. } => self.stmts(body),
        }
    }
    fn stmts(&mut self, ss: &mut [Stmt]) {
        for s in ss {
            match &mut s.k {
                StmtKind::Write { target, e } | StmtKind::Optimistic { target, e } => {
                    for p in &mut target.path {
                        if let PathSeg::Expr(x) = p {
                            self.expr(x);
                        }
                    }
                    self.expr(e);
                }
                StmtKind::Let { e, ty, .. } => {
                    self.ty(ty.iter_mut());
                    self.expr(e)
                }
                StmtKind::Expr(e) | StmtKind::Throw(e) => self.expr(e),
                StmtKind::Refresh(_) | StmtKind::Affects(_) => {}
                StmtKind::Action(body) => self.stmts(body),
                StmtKind::Sif { c, t, f } => {
                    self.expr(c);
                    self.stmts(t);
                    self.stmts(f);
                }
                StmtKind::For { e, body, .. } => {
                    self.expr(e);
                    self.stmts(body);
                }
                StmtKind::Return(e) => {
                    if let Some(e) = e {
                        self.expr(e);
                    }
                }
                StmtKind::Try { body, handler, fin, .. } => {
                    self.stmts(body);
                    if let Some(h) = handler {
                        self.stmts(h);
                    }
                    if let Some(h) = fin {
                        self.stmts(h);
                    }
                }
            }
        }
    }
    fn decls(&mut self, ds: &mut [Decl]) {
        for d in ds {
            match d {
                Decl::Source { ty, .. } | Decl::Eq { ty, .. } | Decl::Context { ty, .. } => self.ty(ty.iter_mut()),
                Decl::TypeDecl { text, .. } => self.ty([text]),
                Decl::Error { ptypes, .. } => self.ty(ptypes.iter_mut().flatten()),
                Decl::Action { ptypes, ret, .. } => self.ty(ptypes.iter_mut().flatten().chain(ret.iter_mut())),
                Decl::Server { ptypes, ret, .. } => self.ty(ptypes.iter_mut().flatten().chain(ret.iter_mut())),
                Decl::Fn { params, ret, tparams, .. } => self.ty(params.iter_mut().filter_map(|p| p.ty.as_mut()).chain(ret.iter_mut()).chain(tparams.iter_mut())),
                Decl::Component { props_type, tparams, .. } => self.ty(props_type.iter_mut().chain(tparams.iter_mut())),
                Decl::Import { .. } | Decl::Effect { .. } | Decl::Provide { .. } => {}
            }
            match d {
                Decl::Source { init: e, .. } | Decl::Eq { e, .. } | Decl::Provide { e, .. } => self.expr(e),
                Decl::Import { .. } | Decl::TypeDecl { .. } => {}
                Decl::Error { msg, .. } => {
                    if let Some(m) = msg {
                        self.expr(m);
                    }
                }
                Decl::Effect { inputs, body, .. } => {
                    inputs.iter_mut().for_each(|i| self.expr(i));
                    self.stmts(body);
                }
                Decl::Fn { decls, tail, .. } => {
                    self.decls(decls);
                    self.expr(tail);
                    self.0.fn_decl(d);
                }
                Decl::Component { decls, view, .. } => {
                    self.decls(decls);
                    self.markups(view);
                }
                Decl::Action { body, .. } | Decl::Server { body, .. } => self.stmts(body),
                Decl::Context { dflt, .. } => {
                    if let Some(e) = dflt {
                        self.expr(e);
                    }
                }
            }
        }
    }
    fn markups(&mut self, ms: &mut [Markup]) {
        for m in ms {
            match &mut m.kind {
                MarkupKind::El { tag, attrs, children } => {
                    self.0.text(tag, true);
                    attrs.iter_mut().for_each(|a| self.expr(&mut a.e));
                    self.markups(children);
                }
                MarkupKind::Read(e) => self.expr(e),
                MarkupKind::Text(_) | MarkupKind::Style(_) => {}
                MarkupKind::Mif { c, t, t_decls, f, f_decls } => {
                    self.expr(c);
                    self.decls(t_decls);
                    self.markups(t);
                    self.decls(f_decls);
                    self.markups(f);
                }
                MarkupKind::Mfor { xs, decls, body, .. } => {
                    self.expr(xs);
                    self.decls(decls);
                    self.markups(body);
                }
                MarkupKind::Mview { decls, body, .. } => {
                    self.decls(decls);
                    self.markups(body);
                }
                MarkupKind::Loading { on, fallback, decls, body } => {
                    if let Some(e) = on {
                        self.expr(e);
                    }
                    self.markups(fallback);
                    self.decls(decls);
                    self.markups(body);
                }
                MarkupKind::Errored { fallback, decls, body, .. } => {
                    self.markups(fallback);
                    self.decls(decls);
                    self.markups(body);
                }
                MarkupKind::Portal { to, decls, body } => {
                    if let Some(e) = to {
                        self.expr(e);
                    }
                    self.decls(decls);
                    self.markups(body);
                }
            }
        }
    }
}

/// MO-6d: a namespace import, `import * as Select from "m"`, is the named imports of the members the module names: each
/// `Select.Item` — a tag's first part, or a type's in a type's text — is the name `Select$Item`, imported as `Item`. The
/// namespace itself is no value. `ref/src/parse.ts` `namespaces`.
pub fn namespaces(p: &mut Program) {
    let nss: Vec<String> = p.decls.iter().filter_map(|d| if let Decl::Import { ns: Some(n), .. } = d { Some(n.clone()) } else { None }).collect();
    if nss.is_empty() {
        return;
    }
    // (`\w` is ASCII in ref's JavaScript pattern and every letter in Rust's: written out, so a combining mark after a
    // member's first letter ends its name on both sides — found by ref/crate.ts --text, `Select.e\u{301}Opt`)
    let res: Vec<(String, regex::Regex)> = nss.iter().map(|n| (n.clone(), regex::Regex::new(&format!(r"(^|[^A-Za-z0-9_$.]){}\.([A-Za-z_$][A-Za-z0-9_$]*)", regex::escape(n))).unwrap())).collect();
    let found = std::cell::RefCell::new(std::collections::BTreeSet::<(String, String)>::new());
    let ty = |t: &mut String| {
        for (ns, re) in &res {
            if t.contains(&format!("{ns}.")) {
                *t = re.replace_all(t, |c: &regex::Captures| {
                    found.borrow_mut().insert((ns.clone(), c[2].to_string()));
                    format!("{}{ns}${}", &c[1], &c[2])
                }).into_owned();
            }
        }
    };
    let mut text = |t: &mut String, tag: bool| {
        if !tag {
            return ty(t);
        }
        let Some(i) = t.find('.') else { return };
        if !nss.iter().any(|n| *n == t[..i]) {
            return;
        }
        let rest = t[i + 1..].to_string();
        found.borrow_mut().insert((t[..i].to_string(), rest.split('.').next().unwrap_or("").to_string()));
        *t = format!("{}${rest}", &t[..i]);
    };
    struct Ns<'t, T: FnMut(&mut String, bool), Y: Fn(&mut String)>(&'t mut T, &'t Y);
    impl<T: FnMut(&mut String, bool), Y: Fn(&mut String)> VisitMut for Ns<'_, T, Y> {
        fn expr(&mut self, e: &mut Expr) {
            match &mut e.k {
                ExprKind::Call { targs: Some(t), .. } => (self.1)(t),
                ExprKind::Fn { ptypes, .. } => ptypes.iter_mut().flatten().for_each(self.1),
                ExprKind::ServerFn { ptypes, ret, .. } => ptypes.iter_mut().flatten().chain(ret.iter_mut()).for_each(self.1),
                _ => {}
            }
        }
        fn text(&mut self, t: &mut String, tag: bool) {
            (self.0)(t, tag)
        }
    }
    visit_mut(p, &mut Ns(&mut text, &ty));
    let found = found.into_inner();
    for d in &mut p.decls {
        if let Decl::Import { ns: Some(ns), names, .. } = d {
            *names = found.iter().filter(|(n, _)| n == ns).map(|(_, m)| ImportName { name: m.clone(), alias: format!("{ns}${m}") }).collect();
        }
    }
}
/// Every fn the program declares, in whatever block.
pub fn fns_mut(p: &mut Program, d: &mut dyn FnMut(&mut Decl)) {
    struct Fns<'d>(&'d mut dyn FnMut(&mut Decl));
    impl VisitMut for Fns<'_> {
        fn fn_decl(&mut self, d: &mut Decl) {
            (self.0)(d)
        }
    }
    visit_mut(p, &mut Fns(d));
}
/// E-9b: a body that only names values — plain equations, and nothing in it that waits, remembers, reads a context or
/// makes anything. Whether one of them is a call that instantiates is the loader's to see (`modules::name_locals`).
pub fn names_only(d: &Decl) -> bool {
    let Decl::Fn { params, decls, tail, .. } = d else { return false };
    if decls.is_empty() || params.iter().any(|p| p.r#ref) || !decls.iter().all(|d| matches!(d, Decl::Eq { deferred: false, key: None, .. } | Decl::TypeDecl { .. })) || std::iter::once(tail).chain(decls.iter().filter_map(|d| if let Decl::Eq { e, .. } = d { Some(e) } else { None })).any(|e| crate::ast::reads_context(Node::E(e))) {
        return false;
    }
    let mut ok = true;
    let mut f = |e: &Expr, _: &Scope| ok &= !matches!(e.k, ExprKind::Await { .. } | ExprKind::Pre { .. } | ExprKind::Use(_) | ExprKind::Draft { .. } | ExprKind::ServerFn { .. } | ExprKind::StyleMap { .. });
    Walk::new(&mut f).decls(std::slice::from_ref(d));
    ok
}
/// The names a body calls that nothing in it binds, its parameters included.
pub fn free_calls(params: &[String], body: &[Stmt]) -> Vec<String> {
    let mut out = vec![];
    let mut f = |e: &Expr, scope: &Scope| {
        if let ExprKind::Call { f, .. } = &e.k {
            if let ExprKind::Id(n) = &f.k {
                if !scope.binds(n) {
                    out.push(n.clone());
                }
            }
        }
    };
    Walk::new(&mut f).stmts(params.iter().map(|p| param(p)), body);
    out
}
