//! Where an expression stands, and which lists a function owns (spec/14-analysis.md §9.2). Both are read from the syntax
//! alone, before any inference: the rules that use them (R-f-6a, W-1b, R-io-5a) restrict where a function that can reject, a
//! change in place or an adapter may be written, so that the value summary need not follow every way JavaScript has of
//! moving them. ref/src/uses.ts is the same walk, in the same order.
use rustc_hash::{FxHashMap, FxHashSet};
use crate::ast::{Decl, Expr, ExprKind, Field, Lit, Markup, MarkupKind, PathSeg, Stmt, StmtKind, TplPart};
use crate::ty::{ty_members, ty_step, TStep};
use indexmap::IndexMap;
use std::collections::{HashMap, HashSet};
use std::rc::Rc;

/// What a function frame is: a closure's expression, or a fn's, an action's or a server function's declaration.
#[derive(Clone, Copy)]
pub enum Frame<'a> { Expr(&'a Expr), Decl(&'a Decl) }
impl Frame<'_> {
    pub fn key(self) -> (bool, usize) {
        match self { Frame::Expr(e) => (false, e as *const Expr as usize), Frame::Decl(d) => (true, d as *const Decl as usize) }
    }
}
/// Where an expression stands. The arms of a `?:` and the answers of `&&`, `||` and `??` stand where the whole does.
#[derive(Clone)]
pub enum Use<'a> {
    /// `f(…)`
    Callee(&'a Expr),
    /// an argument, or a field of a literal written as one ("()": what a closure written there answers)
    Given { call: &'a Expr, i: usize, path: Vec<String> },
    /// an attribute: its component's or element's own contract
    Attr,
    /// what a field or a method (p) is read from
    Object(Option<&'a str>),
    /// its truth, or its identity
    Test,
    Await,
    Statement,
    /// its items are copied; to: where the record stands its fields are copied into, those (but) written after it apart
    Spread { to: Option<Rc<Use<'a>>>, but: Vec<&'a str> },
    /// its items are copied into the list that stands at `of`
    Items(Rc<Use<'a>>),
    /// a field of a record literal no call or attribute is given, or ("*") an item of the list `map` answers
    Field { key: String, of: Rc<Use<'a>> },
    /// what a function answers; into: where a literal a closure answers stands, when the closure is an argument or an attribute
    Answer { frame: Frame<'a>, into: Option<Rc<Use<'a>>> },
    /// written: a function is an updater (W-1a), a value is stored
    Write,
    /// kept: an item, a source, a provision …; bound: an equation's or a local's, whose fields are still known by name
    Value { at: String, bound: bool },
}
#[derive(Default)]
pub struct Uses<'a> {
    pub at: IndexMap<*const Expr, (&'a Expr, Use<'a>), rustc_hash::FxBuildHasher>,
    /// The occurrences of each frame's parameters, by position.
    pub params: IndexMap<(bool, usize), IndexMap<usize, Vec<&'a Expr>>>,
    /// The parameter each of them is, and those a closure that may run later names.
    pub param_at: FxHashMap<*const Expr, ((bool, usize), usize)>,
    pub later: FxHashSet<*const Expr>,
    /// The calls written in a function's body, a component's own apart.
    pub framed: FxHashSet<*const Expr>,
    /// Which of a function's parameters is its rest one.
    pub rests: FxHashMap<(bool, usize), usize>,
    /// The changes in place of a list its function owns, each with the method reads that must be a list's own for it to be
    /// one (`xs.slice()`, `rows.forEach(…)`); and why a local list is no longer its function's alone.
    pub own: FxHashMap<*const Expr, Vec<&'a Expr>>,
    pub shared: FxHashMap<*const Expr, String>,
    /// The calls a list its function owns was given to before it changes it: the function's alone still if none of them keeps it.
    pub lent: FxHashMap<*const Expr, Vec<Lent<'a>>>,
    /// What each parameter's function does with the list it is given there that may hold it after the call ends.
    pub holds: FxHashMap<((bool, usize), usize), Vec<Lent<'a>>>,
    /// The written type of a name, where it is named.
    pub typed: FxHashMap<*const Expr, String>,
    /// The module's own type aliases, and the names it imports, which may stand for anything.
    pub types: Types<'a>,
    /// The calls of a method named as a list's whose receiver is written with a type that is no list (`a: Animation`).
    pub other: FxHashSet<*const Expr>,
}

/// A list given to a call (argument i), and what a message says of it.
#[derive(Clone)]
pub struct Lent<'a> { pub why: String, pub to: Option<(&'a Expr, usize)> }
#[derive(Clone, Default)]
pub struct Types<'a> { aliases: HashMap<&'a str, String>, foreign: HashSet<&'a str> }
impl Types<'_> {
    pub fn imported(&self, name: &str) -> bool { self.foreign.contains(name) }
    /// The type a name of this module's stands for, one member at a time.
    pub fn opened(&self, t: Option<String>) -> Option<String> {
        let mut t = t?;
        for _ in 0..8 {
            let ms = ty_members(&t, true);
            if ms.len() != 1 { return Some(t); }
            match self.aliases.get(ms[0].as_str()) { None => return ms.into_iter().next(), Some(to) => t = to.clone() }
        }
        Some(t)
    }
}

/// The fields JavaScript calls by itself: a conversion, an `await`.
const IMPLICIT: [&str; 4] = ["toString", "valueOf", "toJSON", "then"];
/// The methods of a list that change it in place, and those of them that answer the list itself.
const CHANGES: [&str; 9] = ["push", "pop", "shift", "unshift", "splice", "sort", "reverse", "fill", "copyWithin"];
const ITSELF: [&str; 4] = ["sort", "reverse", "fill", "copyWithin"];
/// The methods that answer a new list.
const COPIES: [&str; 12] = ["slice", "concat", "map", "filter", "flat", "flatMap", "toSorted", "toReversed", "toSpliced", "with", "split", "splice"];
/// The methods that run the closure they are given before they answer.
pub(crate) const RUNS: [&str; 14] = ["every", "filter", "find", "findIndex", "findLast", "findLastIndex", "flatMap", "forEach", "map", "reduce", "reduceRight", "some", "sort", "toSorted"];
/// The methods of a list that answer neither the list nor anything that reads it later.
const READS: [&str; 25] = ["at", "concat", "every", "filter", "find", "findIndex", "findLast", "findLastIndex", "flat", "flatMap", "forEach", "includes", "indexOf", "join", "lastIndexOf", "map", "reduce", "reduceRight", "slice", "some", "toReversed", "toSorted", "toSpliced", "toString", "with"];
/// TypeScript's own names for what may be a list.
const MAYBE: [&str; 25] = ["any", "unknown", "object", "Object", "NonNullable", "Readonly", "Required", "Partial", "Awaited", "Exclude", "Extract", "NoInfer", "Pick", "Omit", "Record", "Iterable", "IterableIterator", "ArrayLike", "ConcatArray", "Parameters", "ConstructorParameters", "ReturnType", "InstanceType", "ThisType", "PromiseLike"];
/// The platform's functions that answer something new, and hold nothing they are given.
const FORGETS: [&str; 12] = ["JSON.stringify", "Array.from", "Array.isArray", "String", "Boolean", "structuredClone", "console.log", "console.warn", "console.error", "Math.max", "Math.min", "Object.keys"];
/// W-1a, W-1b: an Array's methods that change it in place.
pub fn changes(name: &str) -> bool { CHANGES.contains(&name) }
/// A list's methods, by name.
pub fn list_method(name: &str) -> bool { changes(name) || READS.contains(&name) || COPIES.contains(&name) }
/// A method read off a value, by name: `o.p`, or `o["p"]`.
pub fn method(f: &Expr) -> Option<(&Expr, &str)> {
    match &f.k {
        ExprKind::Member { o, p, .. } => Some((o, p)),
        ExprKind::Index { o, i, .. } => match &i.k { ExprKind::Lit(Lit::Str(p)) => Some((o, p)), _ => None },
        _ => None,
    }
}
/// A call that runs the function it is given on a list's items, as its method's name says (or the prelude's `map`, `filter`,
/// `every`): the list, the function, the positions of the item and of the list itself, and what a `reduce` starts from.
pub struct Turns<'a> { pub list: &'a Expr, pub f: &'a Expr, pub items: &'static [usize], pub whole: Option<usize>, pub seed: Option<&'a Expr> }
pub fn turns<'a>(f: &'a Expr, args: &'a [Expr]) -> Option<(&'a str, Turns<'a>)> {
    if let ExprKind::Id(n) = &f.k {
        let [list, f, ..] = args else { return None };
        return matches!(n.as_str(), "map" | "filter" | "every").then_some((n, Turns { list, f, items: &[0], whole: Some(2), seed: None }));
    }
    let (list, p) = method(f)?;
    let f = args.first().filter(|a| RUNS.contains(&p) && !matches!(a.k, ExprKind::Spread(_)))?;
    Some((p, match p {
        "reduce" | "reduceRight" => Turns { list, f, items: &[1], whole: Some(3), seed: args.get(1) },
        "sort" | "toSorted" => Turns { list, f, items: &[0, 1], whole: None, seed: None },
        _ => Turns { list, f, items: &[0], whole: Some(2), seed: None },
    }))
}
/// Whether an expression makes a list where it stands: a literal, or a copy of one.
pub fn made_list(e: &Expr) -> bool {
    match &e.k {
        ExprKind::Arr(_) => true,
        ExprKind::Call { f, .. } => method(f).is_some_and(|(o, p)| (COPIES.contains(&p) || ITSELF.contains(&p)) && made_list(o)),
        _ => false,
    }
}

/// What must be true for a new list: every alternative makes one, and each
/// named call or method here must be proved to do so once names are bound.
pub fn fresh<'a>(e: &'a Expr, needs: &mut Vec<&'a Expr>) -> bool {
    match &e.k {
        ExprKind::Arr(_) => true,
        ExprKind::Peek(e) => fresh(e, needs),
        ExprKind::If { t, f, .. } => fresh(t, needs) && fresh(f, needs),
        ExprKind::Bin { op, l, r } => (op == "||" || op == "??") && fresh(l, needs) && fresh(r, needs),
        ExprKind::Call { f, .. } => match method(f) {
            Some((_, p)) if COPIES.contains(&p) => { needs.push(f); true }
            Some((o, p)) => ITSELF.contains(&p) && fresh(o, needs),
            None if matches!(f.k, ExprKind::Id(_)) => { needs.push(f); true }
            None => false,
        },
        _ => false,
    }
}

/// A list a `let` made, and what else holds it on a path that reaches here.
struct Own<'a> {
    id: usize,
    name: String,
    needs: Vec<&'a Expr>,
    /// the `reduce` callback every turn of which is given it, and answers it
    turn: Option<(bool, usize)>,
    /// a parameter's: the function it is given to, which changes no list it did not make, and may keep it
    of: Option<(bool, usize)>,
}
#[derive(Clone, Default)]
struct Name<'a> {
    own: Option<Rc<Own<'a>>>,
    /// what stands for the list a parameter may be given
    given: Option<Rc<Own<'a>>>,
    param: Option<(Frame<'a>, usize)>,
    ty: Option<String>,
    draft: bool,
    /// a local closure, and how many scopes are around it
    closure: Option<(&'a Expr, usize)>,
    /// a function the module declares: how many parameters it takes, a rest one counting as every one
    takes: Option<usize>,
    prelude: Option<&'a str>,
}
struct Scope<'a> { names: HashMap<String, Name<'a>>, frame: bool, inline: bool }

struct Walk<'a> {
    uses: Uses<'a>,
    scopes: Vec<Scope<'a>>,
    shares: HashMap<usize, Vec<Lent<'a>>>,
    /// the local closures that are more than called where they were made, as the first of two walks found them; and the
    /// ones being walked where they are called
    kept: HashSet<*const Expr>,
    again: bool,
    inside: Vec<&'a Expr>,
    generics: Vec<(String, Option<String>, Option<String>)>,
    made: usize,
    /// The method reads that must run their closure at once for what it changes to be changed here.
    pending: Vec<Vec<&'a Expr>>,
}

fn value<'a>(at: impl Into<String>) -> Use<'a> { Use::Value { at: at.into(), bound: false } }
fn name_of(f: &Expr) -> String {
    match &f.k {
        ExprKind::Id(n) => n.clone(),
        ExprKind::Member { o, p, .. } => match &o.k { ExprKind::Id(_) | ExprKind::Member { .. } => format!("{}.{p}", name_of(o)), _ => p.clone() },
        _ => "a function".into(),
    }
}
/// Where the parts of a literal standing at `u` are read: the call or the attribute it is written for, or the record it makes.
fn into<'a>(u: &Use<'a>) -> Option<Use<'a>> {
    match u {
        Use::Given { .. } | Use::Attr | Use::Field { .. } => Some(u.clone()),
        Use::Answer { into, .. } => into.as_deref().cloned(),
        _ => None,
    }
}
/// `None`: where `u` itself says what becomes of a part.
fn below<'a>(u: &Use<'a>, key: &str) -> Option<Use<'a>> {
    match u {
        Use::Given { call, i, path } => Some(Use::Given { call, i: *i, path: path.iter().cloned().chain([key.to_string()]).collect() }),
        Use::Field { .. } | Use::Answer { .. } | Use::Value { bound: true, .. } => Some(Use::Field { key: key.into(), of: Rc::new(u.clone()) }),
        _ => None,
    }
}
fn whole<'a>(u: &Use<'a>) -> Use<'a> { match u { Use::Answer { into: Some(to), .. } => (**to).clone(), _ => u.clone() } }
/// How many parameters a closure takes, a rest one counting as every one.
fn takes_of(e: &Expr) -> Option<usize> { if let ExprKind::Fn { params, rest, .. } = &e.k { Some(if *rest { usize::MAX } else { params.len() }) } else { None } }
/// Whether a block surely leaves its function.
fn leaves(ss: &[Stmt]) -> bool {
    ss.iter().any(|s| match &s.k { StmtKind::Return(_) | StmtKind::Throw(_) => true, StmtKind::Sif { t, f, .. } => leaves(t) && leaves(f), _ => false })
}
/// `type A = …`, `interface A { … }` without type parameters: what the name stands for.
fn alias_body(text: &str) -> Option<String> {
    let word = |s: &str| s.find(|c: char| !(c.is_ascii_alphanumeric() || c == '_' || c == '$')).unwrap_or(s.len());
    let (rest, record) = match text.strip_prefix("type") { Some(r) => (r, false), None => (text.strip_prefix("interface")?, true) };
    let named = rest.trim_start();
    if named.len() == rest.len() { return None; }
    let n = word(named);
    if n == 0 { return None; }
    let rest = named[n..].trim_start();
    let body = if record { rest.starts_with('{').then_some(rest)? } else { rest.strip_prefix('=')?.trim_start() };
    let body = body.trim();
    Some(body.strip_suffix(';').unwrap_or(body).to_string())
}

pub fn uses_of<'a>(decls: &'a [Decl], view: &'a [Markup]) -> Uses<'a> {
    let mut types = Types::default();
    for d in decls {
        match d {
            Decl::TypeDecl { name, text, .. } => match alias_body(text) { Some(b) => { types.aliases.insert(name, b); } None => { types.foreign.insert(name); } },
            Decl::Import { names, .. } => types.foreign.extend(names.iter().map(|n| n.alias.as_str())),
            _ => {}
        }
    }
    let walk = |types, kept: HashSet<*const Expr>, again: bool| {
        let uses = Uses { types, ..Uses::default() };
        let mut w = Walk { uses, scopes: vec![], shares: HashMap::new(), kept, again, inside: vec![], generics: vec![], made: 0, pending: vec![] };
        w.decls(decls);
        w.markup(view);
        (w.uses, w.kept)
    };
    let (first, kept) = walk(types, HashSet::new(), false);
    // a local closure that is only called, where it was made, does what it does at each call: walked there, once the first
    // walk has seen every mention of it
    let mut uses = if first.shared.is_empty() { first } else { walk(first.types, kept, true).0 };
    uses.param_at = uses.params.iter().flat_map(|(f, ps)| ps.iter().flat_map(move |(i, xs)| xs.iter().map(move |x| (*x as *const Expr, (*f, *i))))).collect();
    uses
}

impl<'a> Walk<'a> {
    fn within<T>(&mut self, names: HashMap<String, Name<'a>>, frame: bool, inline: bool, f: impl FnOnce(&mut Self) -> T) -> T {
        self.scopes.push(Scope { names, frame, inline });
        let r = f(self);
        self.scopes.pop();
        r
    }
    /// A name: what it is, and whether a closure that runs later stands between it and here.
    fn look(&self, name: &str) -> Option<(&Name<'a>, bool)> {
        let mut captured = false;
        for s in self.scopes.iter().rev() {
            if let Some(n) = s.names.get(name) { return Some((n, captured)); }
            if s.frame && !s.inline { captured = true; }
        }
        None
    }
    fn opened(&self, t: Option<String>) -> Option<String> {
        let t = t?;
        let bound = self.generics.iter().rev().find(|(n, _, _)| n == &t);
        self.uses.types.opened(bound.map_or(t, |(_, c, _)| c.clone().unwrap_or_else(|| "unknown".into())).into())
    }
    fn type_of(&self, e: &Expr) -> Option<String> {
        let step = |o: &Expr, s: TStep| {
            let t = self.opened(self.type_of(o))?;
            if matches!(t.as_str(), "any" | "unknown") { Some(t) } else { ty_step(&t, &s) }
        };
        match &e.k {
            ExprKind::Id(n) => self.look(n)?.0.ty.clone(),
            ExprKind::Member { o, p, .. } => step(o, TStep::Field(p.clone())),
            ExprKind::Index { o, .. } => step(o, TStep::Elem),
            ExprKind::Call { f, .. } => step(f, TStep::Call),
            _ => None,
        }
    }
    fn elem(&self, xs: &Expr) -> Option<String> { ty_step(&self.opened(self.type_of(xs))?, &TStep::Elem) }
    /// Whether a written type is surely no list: a record, a function, or a name of the platform's (`Animation`, `Map<K, V>`).
    fn no_list(&self, t: Option<String>) -> bool {
        let Some(t) = t else { return false };
        ty_members(&t, true).into_iter().all(|m| {
            let m = self.opened(Some(m)).unwrap_or_default();
            if ty_members(&m, true).len() > 1 { return self.no_list(Some(m)); }
            let n = m.find(|c: char| !(c.is_ascii_alphanumeric() || c == '_' || c == '$')).unwrap_or(m.len());
            let rest = m[n..].trim_start();
            if n > 0 && !m.as_bytes()[0].is_ascii_digit() && (rest.is_empty() || rest.starts_with('<')) {
                let name = &m[..n];
                return !self.uses.types.foreign.contains(name) && !self.uses.types.aliases.contains_key(name) && !self.generics.iter().any(|(n, _, _)| n == name) && !name.ends_with("Array") && !MAYBE.contains(&name);
            }
            (m.len() >= 2 && m.starts_with('{') && m.ends_with('}')) || ty_step(&m, &TStep::Call).is_some()
        })
    }
    fn generic<T>(&mut self, tparams: &'a Option<String>, f: impl FnOnce(&mut Self) -> T) -> T {
        let n = self.generics.len();
        if let Some(t) = tparams { self.generics.extend(crate::ty::type_param_list(t)); }
        let r = f(self);
        self.generics.truncate(n);
        r
    }
    fn drafted(&self, e: &Expr) -> bool {
        match &e.k {
            ExprKind::Id(n) => self.look(n).is_some_and(|(n, _)| n.draft),
            ExprKind::Member { o, .. } | ExprKind::Index { o, .. } => self.drafted(o),
            ExprKind::Call { f, .. } => matches!(&f.k, ExprKind::Member { o, .. } | ExprKind::Index { o, .. } if self.drafted(o)),
            _ => false,
        }
    }
    fn share(&mut self, o: &Own, why: impl Into<String>) { self.lend(o, Lent { why: why.into(), to: None }); }
    /// The first that surely shares it says why; before it, each call it was given to once.
    fn lend(&mut self, o: &Own, by: Lent<'a>) {
        let held = self.shares.entry(o.id).or_default();
        if held.iter().any(|x| x.to.is_none() || x.to.zip(by.to).is_some_and(|(x, y)| std::ptr::eq(x.0, y.0) && x.1 == y.1)) { return; }
        held.push(by);
    }
    fn join(&mut self, held: HashMap<usize, Vec<Lent<'a>>>) {
        for (id, xs) in held { for x in xs { self.lend(&Own { id, name: String::new(), needs: vec![], turn: None, of: None }, x); } }
    }
    /// The local list `e` names, when this function owns it.
    fn local(&self, e: &Expr) -> Option<Rc<Own<'a>>> {
        let ExprKind::Id(n) = &e.k else { return None };
        self.look(n).filter(|(_, captured)| !captured).and_then(|(n, _)| n.own.clone().or_else(|| n.given.clone()))
    }
    fn expr(&mut self, e: &'a Expr, u: Use<'a>) {
        self.uses.at.insert(e as *const Expr, (e, u.clone()));
        match &e.k {
            ExprKind::Lit(_) | ExprKind::Use(_) | ExprKind::StyleMap { .. } => {}
            ExprKind::Pre { init, .. } => if let Some(i) = init { self.expr(i, value("a previous value")); },
            ExprKind::Id(name) => {
                let Some((n, captured)) = self.look(name).map(|(n, c)| (n.clone(), c)) else { return };
                if let Some((frame, i)) = n.param {
                    let xs = self.uses.params.entry(frame.key()).or_default().entry(i).or_default();
                    if !xs.iter().any(|x| std::ptr::eq(*x, e)) { xs.push(e); }
                }
                if captured && n.param.is_some() { self.uses.later.insert(e as *const Expr); }
                if let Some((f, _)) = n.closure { if captured || !matches!(u, Use::Callee(_)) { self.kept.insert(f as *const Expr); } }
                if let Some(t) = &n.ty { self.uses.typed.insert(e as *const Expr, t.clone()); }
                let Some(o) = n.own.or(n.given) else { return };
                if captured { self.share(&o, "a closure that may run later holds it"); return; }
                match &u {
                    Use::Given { call, i, path } => {
                        let ExprKind::Call { f, .. } = &call.k else { return };
                        let name = name_of(f);
                        if self.look(name.split('.').next().unwrap()).is_none() && !self.uses.types.foreign.contains(name.as_str()) && (FORGETS.contains(&name.as_str()) || path.is_empty() && matches!(name.as_str(), "str" | "len")) { return; }
                        let why = format!("{name}(…) was given it");
                        self.lend(&o, Lent { why, to: path.is_empty().then_some((*call, *i)) })
                    }
                    Use::Await => self.share(&o, "an `await` answers it"),
                    Use::Value { at, .. } => self.share(&o, format!("{at} holds it")),
                    Use::Write => self.share(&o, "a write stored it"),
                    Use::Attr => self.share(&o, "an attribute was given it"),
                    Use::Field { .. } => self.share(&o, "a record holds it"),
                    Use::Answer { frame, .. } if o.of == Some(frame.key()) => self.share(&o, "its answer is it"),
                    Use::Answer { frame, into: Some(_) } if Some(frame.key()) != o.turn && self.scopes.iter().any(|s| s.inline) => self.share(&o, "a callback answers it"),
                    _ => {}
                }
            }
            ExprKind::Member { o, p, .. } => self.expr(o, Use::Object(Some(p))),
            ExprKind::Index { o, i, .. } => { self.expr(o, Use::Object(method(e).map(|(_, p)| p))); self.expr(i, Use::Test); }
            ExprKind::Un { e, .. } => self.expr(e, Use::Test),
            ExprKind::Peek(e) | ExprKind::Latest(e) | ExprKind::Pending(e) => self.expr(e, u),
            ExprKind::Await { e, init, .. } => {
                // what follows it may run after its caller went on
                for f in &self.inside { self.kept.insert(*f as *const Expr); }
                self.expr(e, Use::Await); if let Some(i) = init { self.expr(i, value("a first value")); } }
            ExprKind::Catch { e, name, alt, .. } => {
                self.expr(e, u.clone());
                let names = name.iter().map(|n| (n.clone(), Name::default())).collect();
                self.within(names, false, true, |w| w.expr(alt, u));
            }
            ExprKind::Throw(e) => self.expr(e, value("a failure")),
            ExprKind::Tpl(parts) => for x in parts { if let TplPart::Expr(x) = x { self.expr(x, Use::Test); } },
            ExprKind::If { c, t, f } => { self.expr(c, Use::Test); self.expr(t, u.clone()); self.expr(f, u); }
            ExprKind::Bin { op, l, r } => match op.as_str() {
                "||" | "??" => { self.expr(l, u.clone()); self.expr(r, u); }
                "&&" => { self.expr(l, Use::Test); self.expr(r, u); }
                _ => { self.expr(l, Use::Test); self.expr(r, Use::Test); }
            },
            ExprKind::Spread(e) => self.expr(e, Use::Spread { to: None, but: vec![] }),
            ExprKind::Omit { e, .. } => self.expr(e, Use::Object(None)),
            ExprKind::Arr(items) => {
                let to = into(&u).filter(|t| !matches!(t, Use::Field { .. }));
                for (i, x) in items.iter().enumerate() {
                    if let ExprKind::Spread(y) = &x.k {
                        self.uses.at.insert(x as *const Expr, (x, Use::Items(Rc::new(u.clone()))));
                        self.expr(y, Use::Items(Rc::new(u.clone())));
                        continue;
                    }
                    let at = match &to { Some(t) => below(t, &i.to_string()).unwrap_or_else(|| t.clone()), None => value("a list") };
                    self.expr(x, at);
                }
            }
            ExprKind::Rec(fields) => {
                let to = whole(&u);
                for (i, f) in fields.iter().enumerate() {
                    let (key, v, computed) = match f {
                        Field::Spread(x) => {
                            let but = fields[i + 1..].iter().filter_map(|g| match g { Field::Kv { key, computed: None, .. } => Some(key.as_str()), _ => None }).collect();
                            self.expr(x, Use::Spread { to: Some(Rc::new(to.clone())), but });
                            continue;
                        }
                        Field::Kv { key, v, computed } => (key, v, computed),
                    };
                    if let Some(k) = computed { self.expr(k, Use::Test); }
                    // what JavaScript calls by itself, and a key read from a module, are no fields of the program's
                    let at = if computed.is_none() && IMPLICIT.contains(&key.as_str()) { value(format!("the field `{key}`, which JavaScript calls by itself,")) }
                        else if computed.is_some() && !matches!(to, Use::Given { .. } | Use::Attr) { value("a computed field") }
                        else if matches!(to, Use::Attr) { Use::Attr }
                        else { below(&to, if computed.is_some() { "*" } else { key }).unwrap_or_else(|| value(format!("the field `{key}` of a record"))) };
                    self.expr(v, at);
                }
            }
            ExprKind::Fn { .. } => self.closure(e, u, false, None, None),
            ExprKind::ServerFn { params, ptypes, body, .. } => {
                let frame = Frame::Expr(e);
                self.frame(frame, params, |i| ptypes.get(i).cloned().flatten(), false, |w| w.stmts(body, &Use::Answer { frame, into: None }));
            }
            ExprKind::Draft { seed, body } => {
                self.expr(seed, Use::Test);
                let names = HashMap::from([("d".to_string(), Name { draft: true, ..Name::default() })]);
                self.within(names, false, true, |w| w.stmts(body, &u));
            }
            ExprKind::Call { f, args, .. } => self.call(e, f, args),
        }
    }
    fn frame(&mut self, key: Frame<'a>, params: &'a [String], types: impl Fn(usize) -> Option<String>, inline: bool, body: impl FnOnce(&mut Self)) {
        let names = params.iter().enumerate().map(|(i, p)| (p.clone(), self.param(key, i, types(i)))).collect();
        self.given(key, params.len(), |w| w.within(names, true, inline, body));
    }
    fn param(&self, key: Frame<'a>, i: usize, ty: Option<String>) -> Name<'a> {
        let given = Rc::new(Own { id: self.made + i, name: String::new(), needs: vec![], turn: None, of: Some(key.key()) });
        Name { param: Some((key, i)), ty, given: Some(given), ..Name::default() }
    }
    /// The body of a function whose n parameters `param` named, and what it does with the lists it is given.
    fn given(&mut self, key: Frame<'a>, n: usize, body: impl FnOnce(&mut Self)) {
        let first = self.made;
        self.made += n;
        body(self);
        for i in 0..n { let held = self.shares.remove(&(first + i)).unwrap_or_default(); self.uses.holds.insert((key.key(), i), held); }
    }
    fn closure(&mut self, e: &'a Expr, u: Use<'a>, inline: bool, item: Option<Use<'a>>, own: Option<Rc<Own<'a>>>) {
        let ExprKind::Fn { params, rest, ptypes, body, stmts, .. } = &e.k else { return };
        // a closure written as an argument: a record it answers is still what the call is given (`useQuery(() => ({ queryFn: f }))`)
        let to = item.or_else(|| into(&u).filter(|t| !matches!(t, Use::Field { .. })).map(|t| below(&t, "()").unwrap_or(t)));
        let answer = Use::Answer { frame: Frame::Expr(e), into: to.map(Rc::new) };
        let before = (!inline).then(|| self.shares.clone());
        if *rest { self.uses.rests.insert(Frame::Expr(e).key(), params.len() - 1); }
        self.frame(Frame::Expr(e), params, |i| ptypes.get(i).cloned().flatten(), inline, |w| {
            if let Some(own) = own { w.scopes.last_mut().unwrap().names.insert(params[0].clone(), Name { param: Some((Frame::Expr(e), 0)), own: Some(own), ..Name::default() }); }
            if let Some(ss) = stmts { w.stmts(ss, &answer); } else { w.expr(body, answer); }
        });
        // what it holds is shared from here; what it does is not done yet
        if let Some(before) = before { let held = std::mem::replace(&mut self.shares, before); self.join(held); }
    }
    /// `xs.reduce((acc, x) => { acc.push(x); return acc }, [])`: every turn is given the list the first one was.
    fn gathers(&self, a: &'a Expr, seed: Option<&'a Expr>, needs: &mut Vec<&'a Expr>) -> bool {
        let ExprKind::Fn { params, body, stmts, .. } = &a.k else { return false };
        let (Some(acc), Some(seed)) = (params.first(), seed) else { return false };
        if !fresh(seed, needs) { return false; }
        fn it(x: &Expr, acc: &str) -> bool {
            match &x.k {
                ExprKind::Id(n) => n == acc,
                ExprKind::If { t, f, .. } => it(t, acc) && it(f, acc),
                ExprKind::Arr(_) => true,
                ExprKind::Call { f, .. } => method(f).is_some_and(|(o, p)| ITSELF.contains(&p) && it(o, acc)),
                _ => false,
            }
        }
        fn out(ss: &[Stmt], acc: &str) -> bool {
            ss.iter().all(|s| match &s.k {
                StmtKind::Return(e) => e.as_ref().is_some_and(|e| it(e, acc)),
                StmtKind::Sif { t, f, .. } => out(t, acc) && out(f, acc),
                StmtKind::For { body, .. } => out(body, acc),
                StmtKind::Try { body, handler, fin, .. } => out(body, acc) && handler.iter().chain(fin).all(|b| out(b, acc)),
                StmtKind::Let { name, .. } => name != acc,
                _ => true,
            })
        }
        match stmts { Some(ss) => out(ss, acc), None => it(body, acc) }
    }
    fn call(&mut self, e: &'a Expr, f: &'a Expr, args: &'a [Expr]) {
        let method = method(f);
        let prelude = match &f.k {
            ExprKind::Id(n) => self.look(n).map_or(Some(n.as_str()), |(s, _)| s.prelude)
                .filter(|n| matches!(*n, "map" | "filter" | "every" | "indexOf")),
            _ => None,
        };
        let list = method.and_then(|(o, _)| self.local(o)).or_else(|| prelude.and_then(|_| self.local(args.first()?)));
        if let ExprKind::Index { o, .. } = &f.k {
            if method.is_none() {
                if let Some(list) = self.local(o) { self.share(&list, "a call through a computed key may answer it or keep it"); }
            }
        }
        let own = list.clone().filter(|o| o.of.is_none() && method.is_some_and(|(_, p)| changes(p)));
        self.expr(f, Use::Callee(e));
        if let Some((o, _)) = method.filter(|(_, p)| RUNS.contains(p) || COPIES.contains(p)) {
            if let Some(t) = self.opened(self.type_of(o)) { self.uses.typed.insert(o, t); }
        }
        if self.scopes.iter().any(|s| s.frame) { self.uses.framed.insert(e as *const Expr); }
        let runs = match method { Some((_, p)) => RUNS.contains(&p), None => prelude.is_some() };
        // a local closure, called where it was made
        if let ExprKind::Id(n) = &f.k {
            if let Some((c, depth)) = self.look(n).and_then(|(n, _)| n.closure).filter(|(c, _)| self.again && !self.kept.contains(&(*c as *const Expr)) && !self.inside.iter().any(|x| std::ptr::eq(*x, *c))) {
                let u = self.uses.at[&(c as *const Expr)].1.clone();
                let around = self.scopes.split_off(depth);
                self.inside.push(c);
                self.closure(c, u, true, None, None);
                self.inside.pop();
                self.scopes.extend(around);
            }
        }
        if let (Some(list), Some((_, p))) = (&list, method) { if own.is_none() && !READS.contains(&p) && !(changes(p) && !ITSELF.contains(&p)) { self.share(list, format!("{p}(…) answers it or reads it later")); } }
        let name = method.map(|(_, p)| p).or(prelude).unwrap_or("");
        let callback = usize::from(prelude.is_some());
        for (i, a) in args.iter().enumerate() {
            let given = Use::Given { call: e, i, path: vec![] };
            match &a.k {
                ExprKind::Fn { params, rest, .. } if runs && i == callback || matches!(f.k, ExprKind::Fn { .. }) => {
                    self.uses.at.insert(a as *const Expr, (a, given.clone()));
                    // its last parameter may be the list itself
                    if let Some(list) = list.as_ref().filter(|_| *rest || params.len() > if name.starts_with("reduce") { 3 } else { 2 }) { self.share(list, "a callback's last parameter names it"); }
                    let item = (name == "map").then(|| Use::Field { key: "*".into(), of: Rc::new(whole(&self.uses.at[&(e as *const Expr)].1)) });
                    let mut needs = vec![];
                    let acc = (i == 0 && name.starts_with("reduce") && self.gathers(a, args.get(1), &mut needs)).then(|| {
                        self.made += 1;
                        Rc::new(Own { id: self.made - 1, name: params[0].clone(), needs, turn: Some(Frame::Expr(a).key()), of: None })
                    });
                    self.twice(|w| {
                        w.pending.push(if runs && method.is_some() { vec![f] } else { vec![] });
                        w.closure(a, given.clone(), true, item.clone(), acc.clone());
                        w.pending.pop();
                    });
                }
                ExprKind::Spread(_) => self.expr(a, Use::Spread { to: None, but: vec![] }),
                _ => {
                    // a function named as the callback: one this module declares says how many parameters it takes
                    if let Some(list) = list.as_ref().filter(|_| runs && i == callback) {
                        let known = match &a.k {
                            ExprKind::Id(n) => match self.look(n) { Some((n, _)) => n.takes, None => matches!(n.as_str(), "String" | "Number" | "Boolean" | "str").then_some(1) },
                            ExprKind::Lit(_) => Some(0),
                            _ => None,
                        };
                        if known.is_none_or(|n| n > if name.starts_with("reduce") { 3 } else { 2 }) { let why = format!("{p}(…) hands it to {}, as a last argument", name_of(a), p = name); self.share(list, why); }
                    }
                    self.expr(a, given)
                }
            }
        }
        let Some((o, p)) = method.filter(|(_, p)| changes(p)) else { return };
        let key = e as *const Expr;
        // a closure's body, walked at each call of it: what one call may not change, none may
        if !self.inside.is_empty() && self.uses.shared.contains_key(&key) { return; }
        self.uses.own.remove(&key);
        self.uses.shared.remove(&key);
        self.uses.lent.remove(&key);
        let mut needs = vec![];
        if self.drafted(o) { self.uses.own.insert(key, vec![]); }
        else if self.no_list(self.type_of(o)) { self.uses.other.insert(key); }
        else if let Some(own) = &own {
            let held: Vec<Lent> = self.shares.get(&own.id).into_iter().flatten().map(|x| Lent { why: format!("`{}` is not this function's alone here: {}", own.name, x.why), to: x.to }).collect();
            if let Some(x) = held.iter().find(|x| x.to.is_none()) { self.uses.shared.insert(key, x.why.clone()); }
            else {
                self.uses.own.insert(key, own.needs.iter().chain(self.pending.iter().flatten()).copied().collect());
                if !held.is_empty() { self.uses.lent.insert(key, held); }
            }
        }
        else if fresh(o, &mut needs) { self.uses.own.insert(key, needs); }
        else if let ExprKind::Id(n) = &o.k {
            if self.look(n).is_some_and(|(n, captured)| captured && n.own.is_some()) { self.uses.shared.insert(key, format!("`{n}` is another function's: this closure may run after it ended")); }
        }
        if let Some(own) = own.filter(|_| ITSELF.contains(&p)) {
            if !matches!(self.uses.at[&key].1, Use::Statement | Use::Object(_) | Use::Test) { self.share(&own, format!("{p}(…) answers it")); }
        }
    }
    /// Code that may run again: what a turn shares of the lists made before it is shared for the next turn.
    fn twice(&mut self, mut f: impl FnMut(&mut Self)) {
        let before = self.made;
        let count = |w: &Self| w.shares.iter().filter(|(id, _)| **id < before).map(|(_, xs)| xs.len()).sum::<usize>();
        let n = count(self);
        f(self);
        if count(self) != n { f(self); }
    }
    fn stmts(&mut self, ss: &'a [Stmt], answer: &Use<'a>) { self.within(HashMap::new(), false, true, |w| for s in ss { w.stmt(s, answer); }); }
    fn stmt(&mut self, s: &'a Stmt, answer: &Use<'a>) {
        let one = |n: &String, ty: Option<String>| HashMap::from([(n.clone(), Name { ty, ..Name::default() })]);
        match &s.k {
            StmtKind::Let { name, e, ty } => {
                let mut needs = vec![];
                let at = Use::Value { at: format!("the local `{name}`"), bound: true };
                if matches!(e.k, ExprKind::Fn { .. }) {
                    self.uses.at.insert(e as *const Expr, (e, at.clone()));
                    let inline = self.again && !self.kept.contains(&(e as *const Expr));
                    self.inside.push(e);
                    self.closure(e, at, inline, None, None);
                    self.inside.pop();
                } else { self.expr(e, at); }
                let own = fresh(e, &mut needs).then(|| { self.made += 1; Rc::new(Own { id: self.made - 1, name: name.clone(), needs, turn: None, of: None }) });
                let ty = ty.clone().or_else(|| self.type_of(e));
                let closure = matches!(e.k, ExprKind::Fn { .. }).then(|| (e, self.scopes.len()));
                let takes = takes_of(e);
                self.scopes.last_mut().unwrap().names.insert(name.clone(), Name { own, ty, closure, takes, ..Name::default() });
            }
            StmtKind::Expr(e) => self.expr(e, Use::Statement),
            StmtKind::Throw(e) => self.expr(e, value("a failure")),
            StmtKind::Return(e) => if let Some(e) = e { self.expr(e, answer.clone()); },
            StmtKind::Write { target, e } | StmtKind::Optimistic { target, e } => {
                for p in &target.path { if let PathSeg::Expr(p) = p { self.expr(p, Use::Test); } }
                self.expr(e, Use::Write);
            }
            StmtKind::Sif { c, t, f } => {
                self.expr(c, Use::Test);
                let before = self.shares.clone();
                self.stmts(t, answer);
                let a = if leaves(t) { before.clone() } else { self.shares.clone() };
                self.shares = before.clone();
                self.stmts(f, answer);
                if leaves(f) { self.shares = before; }
                self.join(a);
            }
            StmtKind::For { name, e, body } => {
                self.expr(e, Use::Test);
                self.twice(|w| { let ty = w.elem(e); w.within(one(name, ty), false, true, |w| w.stmts(body, answer)); });
            }
            StmtKind::Try { body, catch_name, handler, fin, .. } => {
                self.stmts(body, answer);
                if let Some(h) = handler { let names = catch_name.as_ref().map(|n| one(n, None)).unwrap_or_default(); self.within(names, false, true, |w| w.stmts(h, answer)); }
                if let Some(f) = fin { self.stmts(f, answer); }
            }
            StmtKind::Action(body) => self.stmts(body, &Use::Statement),
            StmtKind::Refresh(_) | StmtKind::Affects(_) => {}
        }
    }
    fn decls(&mut self, ds: &'a [Decl]) {
        if self.scopes.is_empty() { self.scopes.push(Scope { names: HashMap::new(), frame: false, inline: true }); }
        // a function the block declares, whatever stands before it
        for d in ds {
            if let Decl::Import { names, reexport: false, type_only: false, from, .. } = d {
                for n in names {
                    let prelude = (from == "./prelude").then_some(n.name.as_str());
                    self.scopes.last_mut().unwrap().names.insert(n.alias.clone(), Name { prelude, ..Name::default() });
                }
            }
            let takes = match d {
                Decl::Fn { params, .. } => if params.iter().any(|p| p.rest) { usize::MAX } else { params.len() },
                Decl::Action { params, .. } | Decl::Server { params, .. } => params.len(),
                Decl::Eq { e, .. } => match takes_of(e) { Some(n) => n, None => continue },
                _ => continue,
            };
            let (Decl::Fn { name, .. } | Decl::Action { name, .. } | Decl::Server { name, .. } | Decl::Eq { name, .. }) = d else { continue };
            self.scopes.last_mut().unwrap().names.insert(name.clone(), Name { takes: Some(takes), ..Name::default() });
        }
        for d in ds {
            let frame = Frame::Decl(d);
            let answer = Use::Answer { frame, into: None };
            match d {
                Decl::Source { name, init, .. } => self.expr(init, value(format!("the source `{name}`"))),
                Decl::Eq { name, e, per_row, .. } => {
                    self.expr(e, Use::Value { at: format!("the equation `{name}`"), bound: true });
                    if let Some(p) = per_row { self.expr(&p.xs, Use::Test); }
                }
                Decl::Error { params, msg, .. } => if let Some(m) = msg { let names = params.iter().map(|n| (n.clone(), Name::default())).collect(); self.within(names, false, true, |w| w.expr(m, Use::Test)); },
                Decl::Effect { inputs, body, .. } => {
                    for x in inputs { self.expr(x, value("an effect's input")); }
                    self.within(HashMap::new(), true, false, |w| w.stmts(body, &answer));
                }
                Decl::Fn { tparams, params, decls, tail, .. } => self.generic(tparams, |w| {
                    if let Some(i) = params.iter().position(|p| p.rest) { w.uses.rests.insert(frame.key(), i); }
                    let names = params.iter().enumerate().map(|(i, q)| (q.name.clone(), w.param(frame, i, q.ty.clone()))).collect();
                    w.given(frame, params.len(), |w| w.within(names, true, false, |w| { w.decls(decls); w.expr(tail, answer); }));
                }),
                Decl::Component { tparams, props, props_type, decls, view, .. } => self.generic(tparams, |w| {
                    w.within(HashMap::from([(props.clone(), Name { ty: props_type.clone(), ..Name::default() })]), false, false, |w| { w.decls(decls); w.markup(view); });
                }),
                Decl::Action { params, ptypes, body, .. } | Decl::Server { params, ptypes, body, .. } =>
                    self.frame(frame, params, |i| ptypes.get(i).cloned().flatten(), false, |w| w.stmts(body, &answer)),
                Decl::Provide { name, e, .. } => self.expr(e, value(format!("the context `{name}`"))),
                Decl::Context { name, dflt, .. } => if let Some(e) = dflt { self.expr(e, value(format!("the context `{name}`"))); },
                Decl::Import { .. } | Decl::TypeDecl { .. } => {}
            }
        }
    }
    fn block(&mut self, ds: &'a [Decl], ms: &'a [Markup], names: &[&String]) {
        self.within(names.iter().map(|n| (n.to_string(), Name::default())).collect(), false, true, |w| { w.decls(ds); w.markup(ms); });
    }
    fn markup(&mut self, ms: &'a [Markup]) {
        for m in ms {
            match &m.kind {
                MarkupKind::El { attrs, children, .. } => { for a in attrs { self.expr(&a.e, Use::Attr); } self.markup(children); }
                MarkupKind::Read(e) => self.expr(e, value("the view")),
                MarkupKind::Mif { c, t, t_decls, f, f_decls } => { self.expr(c, Use::Test); self.block(t_decls, t, &[]); self.block(f_decls, f, &[]); }
                MarkupKind::Mfor { name, xs, decls, body } => { self.expr(xs, Use::Test); self.block(decls, body, &[name]); }
                MarkupKind::Mview { params, decls, body, .. } => self.block(decls, body, &params.iter().collect::<Vec<_>>()),
                MarkupKind::Loading { on, fallback, decls, body } => { if let Some(e) = on { self.expr(e, Use::Test); } self.block(&[], fallback, &[]); self.block(decls, body, &[]); }
                MarkupKind::Errored { fallback, decls, body, err_name, .. } => { self.block(&[], fallback, &err_name.iter().collect::<Vec<_>>()); self.block(decls, body, &[]); }
                MarkupKind::Portal { to, decls, body } => { if let Some(e) = to { self.expr(e, Use::Test); } self.block(decls, body, &[]); }
                MarkupKind::Text(_) | MarkupKind::Style(_) => {}
            }
        }
    }
}
