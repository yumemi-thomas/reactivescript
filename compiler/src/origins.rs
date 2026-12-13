//! W-1a, C-3 (2026-11-30, the third review's R3-2, R3-7): where a value may hold the program's state — `ref/src/check.ts`'s
//! `origins` and what stands on it, function for function (the reference says why; this file says the same thing).
//!
//! *Default-deny.* Three rounds each closed the spellings a review listed of "a row of the state reaches a mutating
//! method" and the next found more (a row spread, an `entries` pair, a conditional, a fn of the module, a closure). So
//! the question is asked the other way round: what an expression's value holds of the program's state, with an answer
//! for every expression — and one no rule names answers "whatever it was made from, anywhere in it" (`o_smear`). What
//! is the program's own to change is what a rule proves: a list or a record written out, a copy one level deep (the
//! container), what `JSON.parse` answers, a primitive, and what JavaScript answers (its declaration's; what it was
//! lent of the state is checked by the development build, `__rt.lent`).
//!
//! A child of `check` (it reads the checker's own tables); nothing else of the crate names it.
use super::*;

/// A step that is not a key as written: some key (`O_SOME`: a computed one, an item a method picked — with `:name`
/// after it, a key computed from that name, one key throughout the statement that is read), or each key in its place
/// (`O_ALL`: what a copy keeps of what it copied — every item once).
pub(super) const O_SOME: &str = "\u{0}some";
pub(super) const O_ALL: &str = "\u{0}all";
pub(super) fn o_key(s: &str) -> bool {
    !s.starts_with('\u{0}')
}
/// What an origin is of: a symbol (a source, the props, an equation, a JS store's result, a local bound to a list or
/// a record written out), or such a literal bound where a body is read by its text.
#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub(super) enum Root {
    Sym(SId),
    Lit(NodeId),
}
/// The object reached from a value by the steps `at` may be the object `root` holds at `path` (`any`: or anything
/// below it). `pair`: the step of `at` and the step of `path` that are one `O_ALL`; `ex`: the keys a record written
/// out sets after a spread, which the spread's step does not reach; `row`: handed out by an operation; `src`: a source
/// no symbol of this scope names; `js`: a JS store's state (`tuple`: read off its whole result); `own`: a list or a
/// record a name was bound to, written out.
#[derive(Clone, Debug)]
pub(super) struct Origin {
    pub at: Vec<String>,
    pub any: bool,
    pub root: Root,
    pub path: Vec<String>,
    pub row: bool,
    pub src: bool,
    pub ex: Option<(usize, Vec<String>)>,
    pub pair: Option<(usize, usize)>,
    pub as_: Option<String>,
    pub js: bool,
    pub tuple: bool,
    pub own: bool,
}
impl Origin {
    pub(super) fn of(root: Root) -> Self {
        Origin { at: vec![], any: false, root, path: vec![], row: false, src: false, ex: None, pair: None, as_: None, js: false, tuple: false, own: false }
    }
}
pub(super) type OvId = usize;
/// What a method that adds was given, where: the argument, the scope, the names bound around it.
pub(super) type OvAdd<'a> = (&'a Expr, EId, Option<OvId>);
#[derive(Clone)]
pub(super) struct Smear<'a> {
    pub es: Vec<&'a Expr>,
    pub env: EId,
    pub ov: Option<OvId>,
}
/// What a name is bound to where a body is read that the checker is not walking: an expression read in a scope (`row`:
/// a turn of a loop over it; `adds`: what was put into it since), origins already known, whatever some expressions
/// hold, or nothing the module's text says.
#[derive(Clone)]
pub(super) enum OvEntry<'a> {
    Bound { e: &'a Expr, env: EId, ov: Option<OvId>, row: bool, adds: Vec<OvAdd<'a>> },
    Os(Vec<Origin>),
    Smear(Vec<Smear<'a>>),
    Unknown,
}
/// A function of the module's text a call may run: a closure, a fn, an action — `skip`: the arguments before its
/// first parameter's (`.call(this, …)`: 1), -1 where the positions are not written (`.apply`, `.bind`).
#[derive(Clone)]
pub(super) struct Callee<'a> {
    pub fn_: Option<&'a Expr>,
    pub decl: Option<SId>,
    pub act: Option<SId>,
    pub env: EId,
    pub ov: Option<OvId>,
    pub skip: i32,
    pub extra: Vec<Smear<'a>>,
}
/// What a call gives each parameter of a callee.
pub(super) enum Given<'a> {
    Args { args: &'a [Expr], env: EId, ov: Option<OvId>, skip: usize },
    All(OvEntry<'a>),
    Fixed(Vec<OvEntry<'a>>),
}
impl<'a> Given<'a> {
    fn at(&self, i: usize) -> OvEntry<'a> {
        match self {
            Given::Args { args, env, ov, skip } => match args.get(i + skip) {
                Some(a) => OvEntry::Bound { e: a, env: *env, ov: *ov, row: false, adds: vec![] },
                None => OvEntry::Unknown,
            },
            Given::All(e) => e.clone(),
            Given::Fixed(es) => es.get(i).cloned().unwrap_or(OvEntry::Unknown),
        }
    }
}
pub(super) enum Body<'a> {
    Tail(&'a Expr),
    Stmts(&'a [Stmt]),
}
#[derive(Clone, PartialEq, Eq, Hash)]
pub(super) enum BusyKey {
    Sym(SId),
    Ov(OvId, String),
    Fn(NodeId),
    Decl(SId),
    Act(SId),
    Lit(NodeId),
}
/// W-1a: a parameter a body changes in place — its position, the call that does, the path below it that is changed.
pub(super) type Mut = (usize, String, Vec<Option<String>>);
#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum OShape {
    List,
    Prim,
    Other,
}
/// C-3 (2026-11-30, R3-2): a place of the state — a source or a JS store, and a path of it (`any`: or anything below);
/// and two places that may hold one object, with the line that put it there.
#[derive(Clone, Debug)]
pub(super) struct Place {
    pub t: SId,
    pub path: Vec<String>,
    pub any: bool,
}
#[derive(Clone, Debug)]
pub(super) struct Link {
    pub a: Place,
    pub b: Place,
    pub line: i64,
}
/// Two paths meet when one is the other, holds it or is inside it — a key that is not written out is any key.
pub(super) fn meet_wild(a: &[String], b: &[String]) -> bool {
    a.iter().zip(b.iter()).all(|(x, y)| !(o_key(x) && o_key(y) && x != y))
}
fn all_digits(k: &str) -> bool {
    !k.is_empty() && k.bytes().all(|c| c.is_ascii_digit())
}
/// One step down: a field, an item.
pub(super) fn o_down(os: Vec<Origin>, k: &str) -> Vec<Origin> {
    let mut out = vec![];
    for mut o in os {
        if o.at.is_empty() {
            if !o.any {
                o.path.push(k.to_string());
            }
            out.push(o);
            continue;
        }
        let h = o.at[0].clone();
        if o_key(&h) && o_key(k) && h != k {
            continue;
        }
        if h == O_ALL && o_key(k) && o.ex.as_ref().is_some_and(|(i, keys)| *i == 0 && keys.iter().any(|x| x == k)) {
            continue;
        }
        o.at.remove(0);
        o.ex = match o.ex.take() {
            Some((0, _)) | None => None,
            Some((i, keys)) => Some((i - 1, keys)),
        };
        o.pair = match o.pair.take() {
            Some((0, pi)) => {
                o.path[pi] = k.to_string();
                None
            }
            Some((ai, pi)) => Some((ai - 1, pi)),
            None => None,
        };
        out.push(o);
    }
    out
}
/// Put under a key of a container made here.
pub(super) fn o_wrap(os: Vec<Origin>, k: &str) -> Vec<Origin> {
    os.into_iter()
        .map(|mut o| {
            o.at.insert(0, k.to_string());
            o.pair = o.pair.map(|(a, p)| (a + 1, p));
            o.ex = o.ex.map(|(i, keys)| (i + 1, keys));
            o
        })
        .collect()
}
/// A copy one level deep (a spread, `slice`, `filter`, an object rest with `ex`): the container is new, what it holds
/// is what the copied one held, each in its place.
pub(super) fn o_copy(os: Vec<Origin>, ex: &[String]) -> Vec<Origin> {
    let mut out = vec![];
    for mut o in os {
        if o.any && o.at.is_empty() {
            o.at = vec![O_SOME.to_string()];
            out.push(o);
            continue;
        }
        if o.at.is_empty() {
            let n = o.path.len();
            o.at = vec![O_ALL.to_string()];
            o.path.push(O_ALL.to_string());
            o.pair = Some((0, n));
            o.row = true;
            if !ex.is_empty() {
                o.ex = Some((0, ex.to_vec()));
            }
            out.push(o);
            continue;
        }
        if o_key(&o.at[0]) && ex.contains(&o.at[0]) {
            continue;
        }
        if !ex.is_empty() && o.at[0] == O_ALL && o.ex.as_ref().is_none_or(|(i, _)| *i == 0) {
            let mut keys = o.ex.take().map(|(_, k)| k).unwrap_or_default();
            keys.extend(ex.iter().cloned());
            o.ex = Some((0, keys));
        }
        out.push(o);
    }
    out
}
/// The items of a list (or the fields of a record) as items of a new list: `Object.values`, `flat`, a `flatMap`'s answers.
pub(super) fn o_items(os: Vec<Origin>, each: &str) -> Vec<Origin> {
    os.into_iter()
        .map(|mut o| {
            if o.any && o.at.is_empty() {
                o.at = vec![O_SOME.to_string()];
                return o;
            }
            o.row = true;
            if o.at.is_empty() {
                let n = o.path.len();
                o.ex = None;
                o.at = vec![each.to_string()];
                o.path.push(each.to_string());
                o.pair = (each == O_ALL).then_some((0, n));
                return o;
            }
            // (what was said of the first step is said of a key, not of a place in the list)
            if o.pair.is_some_and(|p| p.0 == 0) {
                o.pair = None;
            }
            if o.ex.as_ref().is_some_and(|e| e.0 == 0) {
                o.ex = None;
            }
            o.at[0] = O_SOME.to_string();
            o
        })
        .collect()
}
/// Whatever these hold, anywhere in the value: what an operation nobody names answered.
pub(super) fn o_smear(os: Vec<Origin>) -> Vec<Origin> {
    let mut out: Vec<Origin> = vec![];
    for o in os {
        if !out.iter().any(|x| x.root == o.root && x.as_ == o.as_) {
            out.push(Origin { any: true, row: true, src: o.src, js: o.js, own: o.own, as_: o.as_, ..Origin::of(o.root) });
        }
    }
    out
}
pub(super) fn o_row(os: Vec<Origin>) -> Vec<Origin> {
    os.into_iter()
        .map(|mut o| {
            o.row = true;
            o
        })
        .collect()
}
/// One container holds each thing once: what two copies of one list put into it is there twice (`[...xs, ...xs]`),
/// and is no longer "each in its place".
pub(super) fn o_once(os: Vec<Origin>) -> Vec<Origin> {
    let key = |o: &Origin| (o.pair.is_some_and(|p| p.0 == 0) && o.at.first().is_some_and(|h| h == O_ALL)).then(|| o.path.clone());
    let keys: Vec<Option<Vec<String>>> = os.iter().map(key).collect();
    let twice: Vec<bool> = (0..os.len()).map(|i| keys[i].is_some() && (0..os.len()).any(|j| j != i && os[j].root == os[i].root && keys[j] == keys[i])).collect();
    os.into_iter()
        .zip(twice)
        .map(|(mut o, t)| {
            if t {
                let pi = o.pair.unwrap().1;
                o.at[0] = O_SOME.to_string();
                o.path[pi] = O_SOME.to_string();
                o.pair = None;
                o.ex = None;
            }
            o
        })
        .collect()
}
/// The name a path of fields and items is read from (no call on the way).
pub(super) fn static_root(e: &Expr) -> Option<&str> {
    match &e.k {
        ExprKind::Id(n) => Some(n),
        ExprKind::Member { o, .. } | ExprKind::Index { o, .. } => static_root(o),
        _ => None,
    }
}
pub(super) fn unspread(x: &Expr) -> &Expr {
    match &x.k {
        ExprKind::Spread(s) => s,
        _ => x,
    }
}
/// W-1a: the methods that put what they are given into what they are called on.
const ADDERS: &[&str] = &["push", "unshift", "splice", "fill", "set", "add"];
/// W-1a: the methods of plain data that answer a primitive, nothing, or a list of primitives, whatever they are called
/// on (R-io-3d's list), and a Date's readers that do.
#[rustfmt::skip]
const ANSWERS_OWN: &[&str] = &["push", "unshift", "includes", "indexOf", "lastIndexOf", "join", "keys", "has", "delete", "clear", "forEach", "findIndex", "findLastIndex", "some", "every",
    "trim", "trimStart", "trimEnd", "toUpperCase", "toLowerCase", "startsWith", "endsWith", "padStart", "padEnd", "split", "replace", "replaceAll", "charAt", "charCodeAt", "codePointAt", "substring", "repeat", "normalize", "localeCompare", "match", "search",
    "toFixed", "toPrecision", "toString", "toLocaleString", "hasOwnProperty", "getTime", "toISOString", "toJSON", "getFullYear", "getMonth", "getDate", "getDay", "getHours", "getMinutes", "getSeconds", "getMilliseconds", "toDateString"];
const ANSWERS_OWN_MORE: &[&str] = &["toLocaleDateString", "toLocaleTimeString"];
/// W2's lists (the reference's `ITEM_OF`, `SAME_ITEMS`).
const O_ITEM_OF: &[&str] = &["at", "find", "findLast", "pop", "shift"];
const O_SAME_ITEMS: &[&str] = &["filter", "toSorted", "toReversed", "slice", "concat", "reverse", "sort", "flat", "with", "toSpliced", "splice", "fill", "copyWithin", "values"];

impl<'a> Checker<'a> {
    // ---- the names of a body read where it is called -------------------------------------------------------------
    pub(super) fn ov_get(&self, ov: Option<OvId>, n: &str) -> Option<OvEntry<'a>> {
        self.ovs.borrow().get(ov?)?.get(n).cloned()
    }
    pub(super) fn ov_has(&self, ov: Option<OvId>, n: &str) -> bool {
        ov.is_some_and(|o| self.ovs.borrow().get(o).is_some_and(|m| m.contains_key(n)))
    }
    pub(super) fn ov_new(&self, from: Option<OvId>) -> OvId {
        let mut ovs = self.ovs.borrow_mut();
        let m = from.and_then(|o| ovs.get(o).cloned()).unwrap_or_default();
        ovs.push(m);
        ovs.len() - 1
    }
    pub(super) fn ov_set(&self, ov: OvId, n: &str, e: OvEntry<'a>) {
        self.ovs.borrow_mut()[ov].insert(n.to_string(), e);
    }
    fn ov_names(&self, ov: OvId) -> Vec<String> {
        self.ovs.borrow()[ov].keys().cloned().collect()
    }
    fn once(&self, key: BusyKey, f: impl FnOnce() -> Vec<Origin>) -> Vec<Origin> {
        if self.origin_busy.borrow().contains_key(&key) {
            return vec![];
        }
        self.origin_busy.borrow_mut().insert(key.clone(), 1);
        let r = f();
        self.origin_busy.borrow_mut().remove(&key);
        r
    }

    // ---- origins --------------------------------------------------------------------------------------------------
    pub(super) fn origins(&self, e: &'a Expr, env: EId, ov: Option<OvId>, depth: usize, tok: bool) -> Vec<Origin> {
        if depth > 48 {
            return o_smear(self.mentioned(e, env, ov, 0, true));
        }
        let go = |x: &'a Expr| self.origins(x, env, ov, depth + 1, tok);
        match &e.k {
            ExprKind::Lit(_) | ExprKind::Tpl(_) | ExprKind::Un { .. } | ExprKind::StyleMap { .. } | ExprKind::Pending(_) | ExprKind::Throw(_) | ExprKind::ServerFn { .. } | ExprKind::Fn { .. } | ExprKind::Draft { .. } => vec![],
            ExprKind::Id(n) | ExprKind::Pre { name: n, .. } => self.name_origins(n, env, ov, depth),
            ExprKind::Use(n) => match self.lookup(env, n) {
                Some(c) => vec![Origin { as_: Some(format!("the provision {n}")), ..Origin::of(Root::Sym(c)) }],
                None => vec![],
            },
            ExprKind::Peek(x) | ExprKind::Latest(x) | ExprKind::Spread(x) => go(x),
            ExprKind::Await { e: x, init, .. } => {
                let mut out = go(x);
                if let Some(i) = init {
                    out.extend(go(i));
                }
                out
            }
            ExprKind::Omit { e: x, keys } => o_copy(go(x), keys),
            ExprKind::Catch { e: x, name, alt, .. } => {
                let mut out = go(x);
                let ov2 = match name {
                    Some(n) => {
                        let o = self.ov_new(ov);
                        self.ov_set(o, n, OvEntry::Unknown);
                        Some(o)
                    }
                    None => ov,
                };
                out.extend(self.origins(alt, env, ov2, depth + 1, tok));
                out
            }
            ExprKind::Bin { op, l, r } => match op.as_str() {
                "??" | "||" => {
                    let mut out = go(l);
                    out.extend(go(r));
                    out
                }
                "&&" => go(r),
                _ => vec![],
            },
            ExprKind::If { t, f, .. } => {
                let mut out = go(t);
                out.extend(go(f));
                out
            }
            ExprKind::Member { o, p, .. } => o_down(go(o), p),
            // (`tok`: a key computed from a name, written in the statement that is being read, is one key throughout it)
            ExprKind::Index { o, i, .. } => {
                let k = lit_key(i).unwrap_or_else(|| match &i.k {
                    ExprKind::Id(n) if tok => format!("{O_SOME}:{n}"),
                    _ => O_SOME.to_string(),
                });
                o_down(go(o), &k)
            }
            ExprKind::Arr(items) => {
                let mut out = vec![];
                let mut exact = true;
                for (i, x) in items.iter().enumerate() {
                    if let ExprKind::Spread(s) = &x.k {
                        exact = false;
                        out.extend(o_copy(go(s), &[]));
                    } else {
                        out.extend(o_wrap(go(x), &if exact { i.to_string() } else { O_SOME.to_string() }));
                    }
                }
                o_once(out)
            }
            ExprKind::Rec(fields) => {
                let mut out: Vec<Origin> = vec![];
                for f in fields {
                    match f {
                        Field::Spread(s) => out.extend(o_copy(go(s), &[])),
                        Field::Kv { key, v } => {
                            // a field written after a spread, or after itself, is what the record has there
                            out = out
                                .into_iter()
                                .filter_map(|mut o| {
                                    if o.at.is_empty() {
                                        return Some(o);
                                    }
                                    if &o.at[0] == key {
                                        return None;
                                    }
                                    if o.at[0] == O_ALL && o.ex.as_ref().is_none_or(|(i, _)| *i == 0) {
                                        let mut keys = o.ex.take().map(|(_, k)| k).unwrap_or_default();
                                        keys.push(key.clone());
                                        o.ex = Some((0, keys));
                                    }
                                    Some(o)
                                })
                                .collect();
                            out.extend(o_wrap(go(v), key));
                        }
                    }
                }
                out
            }
            ExprKind::Call { f, args, make, .. } => self.call_origins(f, args, *make, env, ov, depth),
        }
    }
    /// What the names an expression mentions hold: what a value nothing reads the making of may hold.
    fn mentioned(&self, e: &'a Expr, env: EId, ov: Option<OvId>, depth: usize, shallow: bool) -> Vec<Origin> {
        let mut names: IndexSet<String> = IndexSet::new();
        free_names(e, &HashSet::new(), &mut names);
        self.names_origins(names, env, ov, depth, shallow)
    }
    fn names_origins(&self, names: IndexSet<String>, env: EId, ov: Option<OvId>, depth: usize, shallow: bool) -> Vec<Origin> {
        let mut out = vec![];
        for n in names {
            let name = n.strip_prefix("pre:").unwrap_or(&n);
            if shallow {
                if !self.ov_has(ov, name) {
                    if let Some(s) = self.lookup(env, name).filter(|&s| matches!(self.syms[s].kind, SymKind::Source | SymKind::Props)) {
                        out.push(Origin::of(Root::Sym(s)));
                    }
                }
            } else {
                out.extend(self.name_origins(name, env, ov, depth + 1));
            }
        }
        out
    }
    pub(super) fn name_origins(&self, name: &str, env: EId, ov: Option<OvId>, depth: usize) -> Vec<Origin> {
        if let Some(b) = self.ov_get(ov, name) {
            let key = BusyKey::Ov(ov.unwrap(), name.to_string());
            return match b {
                OvEntry::Unknown => vec![],
                OvEntry::Os(os) => os,
                OvEntry::Smear(ms) => self.once(key, || o_smear(ms.iter().flat_map(|m| m.es.iter().flat_map(|x| self.origins(unspread(x), m.env, m.ov, depth + 1, false)).collect::<Vec<_>>()).collect())),
                OvEntry::Bound { e, env: benv, ov: bov, row, adds } => self.once(key, || {
                    let base = self.origins(e, benv, bov, depth + 1, false);
                    let v = if row { o_row(o_down(base, O_SOME)) } else { base };
                    let mut out = vec![];
                    if !row && matches!(e.k, ExprKind::Rec(_) | ExprKind::Arr(_)) {
                        out.push(Origin { own: true, ..Origin::of(Root::Lit(e.id())) });
                    }
                    out.extend(v);
                    for (ae, aenv, aov) in adds {
                        out.extend(o_wrap(self.origins(ae, aenv, aov, depth + 1, false), O_SOME));
                    }
                    out
                }),
            };
        }
        let Some(s) = self.lookup(env, name) else { return vec![] };
        let sy = &self.syms[s];
        // MO-10i, C-3: a JS store, read beside its setter — its state (the part the declaration types as the draft)
        if let Some(root) = self.store_root(Some(s)) {
            let k = self.state_part(root);
            if s == root {
                return vec![Origin { js: true, any: k.is_none(), tuple: k.is_some(), ..Origin::of(Root::Sym(root)) }];
            }
            let key = sy.expr.and_then(|(x, _)| match &x.k {
                ExprKind::Member { p, .. } => Some(p.clone()),
                ExprKind::Index { i, .. } => lit_key(i),
                _ => None,
            });
            return vec![Origin { js: true, any: !(k.is_some() && key == k), ..Origin::of(Root::Sym(root)) }];
        }
        if sy.foreign.is_some() || sy.ret_ty.is_some() || sy.js_draft {
            return vec![];
        }
        if matches!(sy.kind, SymKind::Source | SymKind::Props) {
            return vec![Origin::of(Root::Sym(s))];
        }
        if !matches!(sy.kind, SymKind::Eq | SymKind::Value) {
            return vec![];
        }
        // a `catch`'s binding: whatever its `try` throws (N4-6)
        if let Some((es, tenv)) = sy.thrown.clone() {
            return self.once(BusyKey::Sym(s), || es.iter().flat_map(|x| self.origins(x, tenv, None, depth + 1, false)).collect());
        }
        // a row of a view's `for`, a turn of a loop, a row an Array's method hands its callback: the row itself
        if let Some((list, lenv)) = sy.row_of.or(sy.turn_of) {
            return self.once(BusyKey::Sym(s), || o_row(o_down(self.origins(list, lenv, None, depth + 1, false), O_SOME)));
        }
        if let Some((wn, wenv)) = sy.of_fn.and_then(|f| self.write_fns.get(&f)) {
            return match self.lookup(*wenv, wn) {
                Some(t) => vec![Origin { as_: Some(format!("the value the write is given ({name})")), ..Origin::of(Root::Sym(t)) }],
                None => vec![],
            };
        }
        if sy.handed {
            return vec![Origin { as_: Some(format!("what the component hands its view ({name})")), ..Origin::of(Root::Sym(s)) }];
        }
        // `reduce`'s first: what it starts from, and what its callback answers
        if let Some((init, recv, aenv, f)) = sy.acc_of {
            return self.once(BusyKey::Sym(s), || {
                let rows = o_row(o_down(self.origins(recv, aenv, None, depth + 1, false), O_SOME));
                let start = match init {
                    Some(i) => self.origins(i, aenv, None, depth + 1, false),
                    None => rows.clone(),
                };
                let c = Callee { fn_: Some(f), decl: None, act: None, env: aenv, ov: None, skip: 0, extra: vec![] };
                let mut out = start.clone();
                out.extend(self.return_origins(&c, &Given::Fixed(vec![OvEntry::Os(start), OvEntry::Os(rows)]), depth));
                out
            });
        }
        if sy.given_rx {
            return self.once(BusyKey::Sym(s), || o_smear(sy.srcs.iter().flat_map(|(x, xenv)| self.origins(unspread(x), *xenv, None, depth + 1, false)).collect()));
        }
        let Some((v, venv)) = sy.val else { return vec![] };
        if matches!(v.k, ExprKind::Fn { .. }) {
            return vec![];
        }
        self.once(BusyKey::Sym(s), || {
            let base = self.origins(v, venv, None, depth + 1, false);
            if sy.kind == SymKind::Value {
                // a local is what it was bound to, and what was put into it
                let mut out = vec![];
                if matches!(v.k, ExprKind::Rec(_) | ExprKind::Arr(_)) {
                    out.push(Origin { own: true, ..Origin::of(Root::Sym(s)) });
                }
                out.extend(base);
                for (ae, aenv, aov) in &sy.adds {
                    out.extend(o_wrap(self.origins(ae, *aenv, *aov, depth + 1, false), O_SOME));
                }
                return out;
            }
            let mut out = vec![Origin { as_: Some(format!("the equation {name}")), ..Origin::of(Root::Sym(s)) }];
            out.extend(base);
            out
        })
    }
    /// A callee that is not the module's text: JavaScript's (an import, a declared result, a server fn), or a
    /// context's. What it answers is its declaration's (MO-10b); what it was lent of the state is guarded where it runs.
    pub(super) fn outside(&self, f: &Expr, env: EId, ov: Option<OvId>) -> bool {
        let mut r = f;
        loop {
            r = match &r.k {
                ExprKind::Member { o, .. } | ExprKind::Index { o, .. } => o,
                ExprKind::Call { f, .. } => f,
                ExprKind::Peek(x) | ExprKind::Latest(x) | ExprKind::Await { e: x, .. } => x,
                _ => break,
            };
        }
        let ExprKind::Id(n) = &r.k else { return false };
        if self.ov_has(ov, n) {
            return false;
        }
        let Some(s) = self.lookup(env, n) else { return false };
        let sy = &self.syms[s];
        matches!(sy.kind, SymKind::Import | SymKind::ErrClass | SymKind::Server | SymKind::Comp | SymKind::Context) || sy.foreign.is_some() || (sy.ret_ty.is_some() && sy.kind != SymKind::Props) || sy.js_draft
    }
    /// W-1a (2026-12-04, re-check 9's R9-3): a source whose value is an instance of a JavaScript class — its written type
    /// names a class a JS import's row declares (`source pad: SignaturePad | null := null`), or it is made by `new` of a JS
    /// import — holds JavaScript's object, not the program's data: what a method of it answers (`pad.toData()`) is
    /// JavaScript's own, no row of the source, as what a method of an import answers is (`outside`). Decided by where the
    /// value comes from, not by the method's name; a method of plain data (a list's, a record's) is read by its name above.
    /// `ref/src/check.ts` `jsInstance` the same.
    pub(super) fn js_instance(&self, o: &Expr, env: EId, ov: Option<OvId>) -> bool {
        let mut r = o;
        while let ExprKind::Peek(x) | ExprKind::Latest(x) = &r.k {
            r = x;
        }
        let ExprKind::Id(n) = &r.k else { return false };
        if self.ov_has(ov, n) {
            return false;
        }
        let Some(s) = self.lookup(env, n) else { return false };
        let sy = &self.syms[s];
        if sy.kind != SymKind::Source {
            return false;
        }
        let Some((mx, menv, ty)) = sy.made else { return false };
        let class = |c: &str| self.lookup(menv, c).is_some_and(|t| self.js_imports.contains(&t) && self.syms[t].ctor_row);
        if let Some(ty) = ty {
            let named: Vec<String> = crate::parse::split_top(ty, "|").iter().map(|x| js_trim(x).to_string()).filter(|x| x != "null" && x != "undefined").collect();
            return named.len() == 1 && {
                let t = named[0].split('<').next().unwrap_or("").trim();
                !t.is_empty() && t.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '$') && class(t)
            };
        }
        matches!(&mx.k, ExprKind::Call { f, make: true, .. } if matches!(&f.k, ExprKind::Id(c) if self.lookup(menv, c).is_some_and(|t| self.js_imports.contains(&t))))
    }
    fn o_bound(&self, n: &str, env: EId, ov: Option<OvId>) -> bool {
        self.ov_has(ov, n) || self.lookup(env, n).is_some()
    }
    fn call_origins(&self, f: &'a Expr, args: &'a [Expr], make: bool, env: EId, ov: Option<OvId>, depth: usize) -> Vec<Origin> {
        let go = |x: &'a Expr| self.origins(unspread(x), env, ov, depth + 1, false);
        let held = || {
            let mut os: Vec<Origin> = args.iter().flat_map(go).collect();
            os.extend(self.mentioned(f, env, ov, depth, false));
            o_smear(os)
        };
        if make {
            return if matches!(&f.k, ExprKind::Id(n) if n == "Date") && crate::names::builtin("Date", self.o_bound("Date", env, ov)).is_some() { vec![] } else { held() };
        }
        if let ExprKind::Member { o, p, .. } = &f.k {
            if let ExprKind::Id(on) = &o.k {
                if crate::names::builtin(on, self.o_bound(on, env, ov)).is_some() {
                    return self.static_origins(on, p, args, env, ov, depth);
                }
            }
        }
        if let ExprKind::Id(n) = &f.k {
            if !self.o_bound(n, env, ov) {
                // the language's (`len`, `map`, `log`, …), a built-in called (`Number(x)`): none keeps what it is given but these two
                if self.lang(env, n) != Some(Lang::Fn) || args.is_empty() {
                    return vec![];
                }
                // (names.rs: a list of rows made anew, or of its argument's own)
                return match crate::names::list_of(n, false) {
                    Some(false) => self.map_origins(go(&args[0]), args.get(1), env, ov, depth, false),
                    Some(true) => o_copy(go(&args[0]), &[]),
                    None => vec![],
                };
            }
        }
        // a function the module's text holds — by a name, a field or an item of what is written out, an arm of a choice,
        // what such a function answers, `.call` — answers what its body does, read with what this call gives it
        if let Some(cs) = self.callees_of(f, env, ov, depth) {
            return cs.iter().flat_map(|c| self.return_origins(c, &self.given_by(c, args, env, ov), depth)).collect();
        }
        if let ExprKind::Member { o, p: m, .. } = &f.k {
            // a method of plain data, by its name (JavaScript's closed lists)
            let m = m.as_str();
            let recv = || go(o);
            let cat = |mut a: Vec<Origin>, b: Vec<Origin>| {
                a.extend(b);
                a
            };
            if O_ITEM_OF.contains(&m) {
                return o_row(o_down(recv(), O_SOME));
            }
            if m == "map" || m == "flatMap" {
                return self.map_origins(recv(), args.first(), env, ov, depth, m == "flatMap");
            }
            if m == "reduce" || m == "reduceRight" {
                let r = recv();
                let rows = o_row(o_down(r.clone(), O_SOME));
                let start = match args.get(1) {
                    Some(a) => go(a),
                    None => rows.clone(),
                };
                let fs = args.first().and_then(|a| self.callees_of(a, env, ov, depth));
                let Some(fs) = fs else {
                    let mut os = cat(r, start);
                    if let Some(a) = args.first() {
                        os.extend(self.mentioned(a, env, ov, depth, false));
                    }
                    return o_smear(os);
                };
                let given = Given::Fixed(vec![OvEntry::Os(start.clone()), OvEntry::Os(rows), OvEntry::Unknown, OvEntry::Os(r)]);
                let mut out = start;
                for c in &fs {
                    out.extend(self.return_origins(c, &given, depth));
                }
                return out;
            }
            if m == "concat" {
                let mut out = o_copy(recv(), &[]);
                for a in args {
                    let x = go(a);
                    out.extend(o_copy(x.clone(), &[]));
                    out.extend(o_wrap(x, O_SOME));
                }
                return o_once(out);
            }
            if m == "flat" {
                let r = recv();
                return cat(o_copy(r.clone(), &[]), o_items(o_down(r, O_SOME), O_SOME));
            }
            if m == "toSpliced" || m == "splice" {
                let mut out = o_copy(recv(), &[]);
                for a in args.iter().skip(2) {
                    out.extend(o_wrap(go(a), O_SOME));
                }
                return out;
            }
            if m == "with" {
                return cat(o_copy(recv(), &[]), args.get(1).map(|a| o_wrap(go(a), O_SOME)).unwrap_or_default());
            }
            if m == "fill" {
                return cat(recv(), args.first().map(|a| o_wrap(go(a), O_SOME)).unwrap_or_default());
            }
            // the receiver itself
            if matches!(m, "sort" | "reverse" | "copyWithin" | "valueOf") {
                return recv();
            }
            // filter, slice, toSorted, toReversed, values
            if O_SAME_ITEMS.contains(&m) {
                return o_copy(recv(), &[]);
            }
            if ANSWERS_OWN.contains(&m) || ANSWERS_OWN_MORE.contains(&m) {
                return vec![];
            }
            if self.outside(o, env, ov) || self.js_instance(o, env, ov) {
                return vec![];
            }
            return o_smear(cat(recv(), args.iter().flat_map(go).collect()));
        }
        if self.outside(f, env, ov) { vec![] } else { held() }
    }
    /// SV-7a: what a built-in's function answers of what it is given (the list is closed: `names.rs`).
    fn static_origins(&self, ns: &str, m: &str, args: &'a [Expr], env: EId, ov: Option<OvId>, depth: usize) -> Vec<Origin> {
        let go = |x: Option<&'a Expr>| x.map(|x| self.origins(unspread(x), env, ov, depth + 1, false)).unwrap_or_default();
        match (ns, m) {
            ("Array", "from") => return if args.len() == 1 { o_copy(go(args.first()), &[]) } else { self.map_origins(go(args.first()), args.get(1), env, ov, depth, false) },
            ("Array", "of") => {
                let mut out = vec![];
                for (i, a) in args.iter().enumerate() {
                    out.extend(if matches!(a.k, ExprKind::Spread(_)) { o_copy(go(Some(a)), &[]) } else { o_wrap(go(Some(a)), &i.to_string()) });
                }
                return o_once(out);
            }
            ("Object", "values") => return o_items(go(args.first()), O_SOME),
            ("Object", "entries") => {
                return o_items(go(args.first()), O_SOME)
                    .into_iter()
                    .map(|mut o| {
                        o.at.insert(1, "1".to_string());
                        o.ex = o.ex.map(|(i, k)| (i + 1, k));
                        o
                    })
                    .collect();
            }
            ("Object", "fromEntries") => return o_row(o_wrap(o_down(o_down(go(args.first()), O_SOME), "1"), O_SOME)),
            ("Object", "groupBy") => return o_wrap(o_copy(go(args.first()), &[]), O_SOME),
            _ => {}
        }
        // Math, Number, String, JSON (a parse is new all the way down), Date, console: primitives, or new
        if ns != "Object" && ns != "Array" {
            return vec![];
        }
        if ["keys", "is", "hasOwn", "getOwnPropertyNames", "getPrototypeOf", "isFrozen", "isSealed", "isExtensible", "isArray"].contains(&m) {
            return vec![];
        }
        o_smear(args.iter().flat_map(|a| go(Some(a))).collect())
    }
    /// `xs.map(f)`, `Array.from(xs, f)`: a new list of what `f` answers for each row, in its place; `flat`: of the items
    /// of what it answers. A callback the module's text does not hold may answer anything it was handed.
    fn map_origins(&self, list: Vec<Origin>, cb: Option<&'a Expr>, env: EId, ov: Option<OvId>, depth: usize, flat: bool) -> Vec<Origin> {
        let cs = cb.and_then(|cb| self.callees_of(cb, env, ov, depth));
        let Some(cs) = cs else {
            // (`xs.map(Number)`, `xs.map(String)`)
            if let Some(ExprKind::Id(n)) = cb.map(|c| &c.k) {
                if !self.ov_has(ov, n) && self.lookup(env, n).is_none() && (crate::names::builtin(n, false).is_some() || self.lang(env, n).is_some()) {
                    return vec![];
                }
            }
            let mut os = list;
            if let Some(cb) = cb {
                os.extend(self.mentioned(cb, env, ov, depth, false));
            }
            return o_smear(os);
        };
        let rows = o_row(o_down(list.clone(), O_ALL));
        let given = Given::Fixed(vec![OvEntry::Os(rows), OvEntry::Unknown, OvEntry::Os(list)]);
        let body: Vec<Origin> = cs.iter().flat_map(|c| self.return_origins(c, &given, depth)).collect();
        if flat {
            let mut out = o_items(body.clone(), O_SOME);
            out.extend(o_wrap(body, O_ALL));
            out
        } else {
            o_wrap(body, O_ALL)
        }
    }
    /// The functions of the module's text a callee may be: a closure written there, a fn or an action of the module,
    /// under whatever names it — a name, a field or an item of what is written out, an arm of a choice, what such a
    /// function answers, `.call`, `.apply`, `.bind(…)`. None: one of them is not the module's text to read.
    pub(super) fn callees_of(&self, f: &'a Expr, env: EId, ov: Option<OvId>, depth: usize) -> Option<Vec<Callee<'a>>> {
        if depth > 48 {
            return None;
        }
        let go = |x: &'a Expr, en: EId, o: Option<OvId>| self.callees_of(x, en, o, depth + 1);
        let all = |xs: Vec<Option<Vec<Callee<'a>>>>| -> Option<Vec<Callee<'a>>> {
            let mut out = vec![];
            for x in xs {
                out.extend(x?);
            }
            Some(out)
        };
        match &f.k {
            ExprKind::Fn { .. } => Some(vec![Callee { fn_: Some(f), decl: None, act: None, env, ov, skip: 0, extra: vec![] }]),
            ExprKind::Peek(x) | ExprKind::Latest(x) => go(x, env, ov),
            ExprKind::If { t, f: e, .. } => all(vec![go(t, env, ov), go(e, env, ov)]),
            ExprKind::Bin { op, l, r } => match op.as_str() {
                "??" | "||" => all(vec![go(l, env, ov), go(r, env, ov)]),
                "&&" => go(r, env, ov),
                _ => None,
            },
            ExprKind::Id(n) => {
                if let Some(b) = self.ov_get(ov, n) {
                    return match b {
                        OvEntry::Bound { e, env: benv, ov: bov, row: false, .. } => go(e, benv, bov),
                        _ => None,
                    };
                }
                let s = self.lookup(env, n)?;
                let sy = &self.syms[s];
                match sy.kind {
                    SymKind::Fn => (sy.fn_decl.is_some() && sy.decl_env.is_some()).then(|| vec![Callee { fn_: None, decl: Some(s), act: None, env: sy.decl_env.unwrap(), ov: None, skip: 0, extra: vec![] }]),
                    SymKind::Action => (sy.action_decl.is_some() && sy.decl_env.is_some()).then(|| vec![Callee { fn_: None, decl: None, act: Some(s), env: sy.decl_env.unwrap(), ov: None, skip: 0, extra: vec![] }]),
                    SymKind::Eq | SymKind::Value if sy.row_of.is_none() && sy.turn_of.is_none() && sy.foreign.is_none() && !sy.js_draft => {
                        let (v, venv) = sy.val?;
                        go(v, venv, None)
                    }
                    _ => None,
                }
            }
            ExprKind::Member { o, .. } | ExprKind::Index { o, .. } => {
                let k = match &f.k {
                    ExprKind::Member { p, .. } => Some(p.clone()),
                    ExprKind::Index { i, .. } => lit_key(i),
                    _ => None,
                };
                if let (ExprKind::Member { .. }, Some("call" | "apply")) = (&f.k, k.as_deref()) {
                    if let Some(cs) = go(o, env, ov) {
                        let call = k.as_deref() == Some("call");
                        return Some(
                            cs.into_iter()
                                .map(|mut c| {
                                    c.skip = if call && c.skip != -1 { c.skip + 1 } else { -1 };
                                    c
                                })
                                .collect(),
                        );
                    }
                }
                let ls = self.lits_of(o, env, ov, depth + 1)?;
                let mut parts: Vec<Option<Vec<Callee<'a>>>> = vec![];
                for (le, lenv, lov) in ls {
                    match &le.k {
                        ExprKind::Rec(fields) => {
                            if fields.iter().any(|x| matches!(x, Field::Spread(_))) {
                                parts.push(None);
                            } else if let Some(k) = &k {
                                let x = fields.iter().rev().find_map(|x| match x {
                                    Field::Kv { key, v } if key == k => Some(v),
                                    _ => None,
                                });
                                parts.push(x.and_then(|v| go(v, lenv, lov)));
                            } else {
                                for x in fields {
                                    if let Field::Kv { v, .. } = x {
                                        parts.push(go(v, lenv, lov));
                                    }
                                }
                            }
                        }
                        ExprKind::Arr(items) => {
                            if items.iter().any(|x| matches!(x.k, ExprKind::Spread(_))) {
                                parts.push(None);
                            } else if let Some(k) = &k {
                                let x = if all_digits(k) { k.parse::<usize>().ok().and_then(|n| items.get(n)) } else { None };
                                parts.push(x.and_then(|v| go(v, lenv, lov)));
                            } else {
                                for x in items {
                                    parts.push(go(x, lenv, lov));
                                }
                            }
                        }
                        _ => parts.push(None),
                    }
                }
                all(parts)
            }
            ExprKind::Call { f: ff, args, .. } => {
                if let ExprKind::Member { o, p, .. } = &ff.k {
                    if p == "bind" {
                        let cs = go(o, env, ov)?;
                        return Some(
                            cs.into_iter()
                                .map(|mut c| {
                                    c.skip = -1;
                                    c.extra.push(Smear { es: args.iter().skip(1).collect(), env, ov });
                                    c
                                })
                                .collect(),
                        );
                    }
                }
                let cs = go(ff, env, ov)?;
                let mut parts = vec![];
                for c in &cs {
                    let (senv, sov, body) = self.call_scope(c, &self.given_by(c, args, env, ov));
                    let rets: Vec<&'a Expr> = match body {
                        Body::Tail(t) => vec![t],
                        Body::Stmts(ss) => self.stmt_returns(ss, senv, sov),
                    };
                    parts.push(all(rets.into_iter().map(|r| go(r, senv, Some(sov))).collect()));
                }
                all(parts)
            }
            _ => None,
        }
    }
    /// The lists and records written out that an expression may be: itself, through the names and the arms of a choice.
    fn lits_of(&self, e: &'a Expr, env: EId, ov: Option<OvId>, depth: usize) -> Option<Vec<(&'a Expr, EId, Option<OvId>)>> {
        if depth > 48 {
            return None;
        }
        match &e.k {
            ExprKind::Rec(_) | ExprKind::Arr(_) => Some(vec![(e, env, ov)]),
            ExprKind::Peek(x) | ExprKind::Latest(x) => self.lits_of(x, env, ov, depth + 1),
            ExprKind::If { t, f, .. } => {
                let mut a = self.lits_of(t, env, ov, depth + 1)?;
                a.extend(self.lits_of(f, env, ov, depth + 1)?);
                Some(a)
            }
            ExprKind::Id(n) => {
                // (a list something was put into since is no longer what was written)
                if let Some(b) = self.ov_get(ov, n) {
                    return match b {
                        OvEntry::Bound { e, env: benv, ov: bov, row: false, adds } if adds.is_empty() || matches!(e.k, ExprKind::Rec(_)) => self.lits_of(e, benv, bov, depth + 1),
                        _ => None,
                    };
                }
                let sy = &self.syms[self.lookup(env, n)?];
                if !matches!(sy.kind, SymKind::Eq | SymKind::Value) || sy.row_of.is_some() || sy.turn_of.is_some() || sy.foreign.is_some() {
                    return None;
                }
                let (v, venv) = sy.val?;
                if !sy.adds.is_empty() && !matches!(v.k, ExprKind::Rec(_)) {
                    return None;
                }
                self.lits_of(v, venv, None, depth + 1)
            }
            _ => None,
        }
    }
    /// What a call gives each parameter of a callee: the argument in its position, or — where the positions are not
    /// written (a spread, `.apply`, `.bind`) — whatever any of them holds.
    fn given_by(&self, c: &Callee<'a>, args: &'a [Expr], env: EId, ov: Option<OvId>) -> Given<'a> {
        if c.skip == -1 || args.iter().any(|a| matches!(a.k, ExprKind::Spread(_))) {
            let mut ms = vec![Smear { es: args.iter().collect(), env, ov }];
            ms.extend(c.extra.iter().cloned());
            return Given::All(OvEntry::Smear(ms));
        }
        Given::Args { args, env, ov, skip: c.skip as usize }
    }
    /// A callee's body, with its parameters bound to what a call gives them.
    fn call_scope(&self, c: &Callee<'a>, given: &Given<'a>) -> (EId, OvId, Body<'a>) {
        if let Some(f) = c.fn_ {
            let ExprKind::Fn { params, body, stmts, .. } = &f.k else { unreachable!("a callee's closure") };
            let ov = self.ov_new(c.ov);
            for (i, p) in params.iter().enumerate() {
                self.ov_set(ov, p, given.at(i));
            }
            return (
                c.env,
                ov,
                match stmts {
                    Some(ss) => Body::Stmts(ss),
                    None => Body::Tail(body),
                },
            );
        }
        let ov = self.ov_new(None);
        if let Some(d) = c.decl {
            let Some(Decl::Fn { name: fname, params, decls, tail, .. }) = self.syms[d].fn_decl else { unreachable!("a callee's fn") };
            for (i, p) in params.iter().enumerate() {
                self.ov_set(ov, &p.name, given.at(i));
            }
            for x in decls {
                match x {
                    Decl::Eq { name, e, .. } => self.ov_set(ov, name, OvEntry::Bound { e, env: c.env, ov: Some(ov), row: false, adds: vec![] }),
                    Decl::Source { name, .. } => self.ov_set(ov, name, OvEntry::Os(vec![Origin { path: vec![name.clone()], src: true, as_: Some(format!("the source {name} of {fname}(…)")), ..Origin::of(Root::Sym(d)) }])),
                    Decl::Error { name, .. } | Decl::TypeDecl { name, .. } | Decl::Fn { name, .. } | Decl::Component { name, .. } | Decl::Action { name, .. } | Decl::Server { name, .. } | Decl::Provide { name, .. } | Decl::Context { name, .. } => {
                        self.ov_set(ov, name, OvEntry::Unknown)
                    }
                    Decl::Import { .. } | Decl::Effect { .. } => {}
                }
            }
            return (c.env, ov, Body::Tail(tail));
        }
        let Some(Decl::Action { params, body, .. }) = self.syms[c.act.unwrap()].action_decl else { unreachable!("a callee's action") };
        for (i, p) in params.iter().enumerate() {
            self.ov_set(ov, p, given.at(i));
        }
        (c.env, ov, Body::Stmts(body))
    }
    /// What a callee answers, read with what a call gives it. A function met again while it is being read (it calls
    /// itself, or is given its own answer) answers what anything it mentions holds.
    pub(super) fn return_origins(&self, c: &Callee<'a>, given: &Given<'a>, depth: usize) -> Vec<Origin> {
        let key = match (c.fn_, c.decl, c.act) {
            (Some(f), _, _) => BusyKey::Fn(f.id()),
            (_, Some(d), _) => BusyKey::Decl(d),
            (_, _, a) => BusyKey::Act(a.unwrap()),
        };
        let n = self.origin_busy.borrow().get(&key).copied().unwrap_or(0);
        if n >= 4 {
            return vec![];
        }
        let (senv, sov, body) = self.call_scope(c, given);
        self.origin_busy.borrow_mut().insert(key.clone(), n + 1);
        let out = if n >= 2 || depth > 40 {
            let mut names: IndexSet<String> = IndexSet::new();
            match body {
                Body::Tail(t) => free_names(t, &HashSet::new(), &mut names),
                Body::Stmts(ss) => free_names_stmts(ss, &HashSet::new(), &mut names),
            }
            for p in self.ov_names(sov) {
                names.insert(p);
            }
            o_smear(self.names_origins(names, senv, Some(sov), depth, false))
        } else {
            let rets: Vec<&'a Expr> = match body {
                Body::Tail(t) => vec![t],
                Body::Stmts(ss) => self.stmt_returns(ss, senv, sov),
            };
            rets.into_iter().flat_map(|r| self.origins(r, senv, Some(sov), depth + 1, false)).collect()
        };
        if n > 0 {
            self.origin_busy.borrow_mut().insert(key, n);
        } else {
            self.origin_busy.borrow_mut().remove(&key);
        }
        out
    }
    /// A statement body's names, bound in `ov` (each `let` with what the body puts into it), and what it answers.
    fn stmt_returns(&self, ss: &'a [Stmt], env: EId, ov: OvId) -> Vec<&'a Expr> {
        let mut adds: IndexMap<String, Vec<OvAdd<'a>>> = IndexMap::new();
        self.collect_adds(ss, env, Some(ov), &mut adds, &mut |_, _| {});
        // (a parameter the body puts things into holds them too: `reduce((acc, t) => { acc.push(t); return acc }, [])`)
        for (n, list) in &adds {
            if matches!(self.ov_get(Some(ov), n), Some(e) if !matches!(e, OvEntry::Unknown)) {
                let mut os = self.name_origins(n, env, Some(ov), 0);
                for (ae, aenv, aov) in list {
                    os.extend(o_wrap(self.origins(ae, *aenv, *aov, 0, false), O_SOME));
                }
                self.ov_set(ov, n, OvEntry::Os(os));
            }
        }
        let mut rets = vec![];
        self.sr_walk(ss, env, ov, &adds, &mut rets);
        rets
    }
    fn sr_walk(&self, list: &'a [Stmt], env: EId, ov: OvId, adds: &IndexMap<String, Vec<OvAdd<'a>>>, rets: &mut Vec<&'a Expr>) {
        for st in list {
            match &st.k {
                StmtKind::Let { name, e, .. } => self.ov_set(ov, name, OvEntry::Bound { e, env, ov: Some(ov), row: false, adds: adds.get(name).cloned().unwrap_or_default() }),
                StmtKind::For { name, e, body } => {
                    self.ov_set(ov, name, OvEntry::Bound { e, env, ov: Some(ov), row: true, adds: vec![] });
                    self.sr_walk(body, env, ov, adds, rets);
                }
                StmtKind::Sif { t, f, .. } => {
                    self.sr_walk(t, env, ov, adds, rets);
                    self.sr_walk(f, env, ov, adds, rets);
                }
                StmtKind::Try { body, catch_name, handler, fin, .. } => {
                    self.sr_walk(body, env, ov, adds, rets);
                    if let Some(h) = handler {
                        if let Some(c) = catch_name {
                            self.ov_set(ov, c, OvEntry::Unknown);
                        }
                        self.sr_walk(h, env, ov, adds, rets);
                    }
                    if let Some(f) = fin {
                        self.sr_walk(f, env, ov, adds, rets);
                    }
                }
                StmtKind::Action(body) => self.sr_walk(body, env, ov, adds, rets),
                StmtKind::Return(Some(e)) => rets.push(e),
                _ => {}
            }
        }
    }
    /// What the statements put into the names they are given by a method that adds (`xs.push(row)`, `m.set(k, row)`):
    /// each argument, with the names bound between here and there — a loop's turn, a `let`, a callback's parameters
    /// (which may be handed whatever the call they are written in holds). `on_write`: each write, with those names.
    pub(super) fn collect_adds(&self, ss: &'a [Stmt], env: EId, ov: Option<OvId>, out: &mut IndexMap<String, Vec<OvAdd<'a>>>, on_write: &mut dyn FnMut(&'a Stmt, Option<OvId>)) {
        self.ca_stmts(ss, env, ov, &HashSet::new(), out, on_write);
    }
    #[allow(clippy::too_many_arguments)]
    fn ca_expr(&self, x: &'a Expr, env: EId, o: Option<OvId>, b: &HashSet<String>, out: &mut IndexMap<String, Vec<OvAdd<'a>>>, on_write: &mut dyn FnMut(&'a Stmt, Option<OvId>)) {
        match &x.k {
            ExprKind::ServerFn { .. } | ExprKind::Draft { .. } => {}
            ExprKind::Fn { params, body, stmts, .. } => {
                let o2 = self.ov_new(o);
                let mut b2 = b.clone();
                for p in params {
                    self.ov_set(o2, p, OvEntry::Unknown);
                    b2.insert(p.clone());
                }
                match stmts {
                    Some(ss) => self.ca_stmts(ss, env, Some(o2), &b2, out, on_write),
                    None => self.ca_expr(body, env, Some(o2), &b2, out, on_write),
                }
            }
            ExprKind::Call { f, args, .. } => {
                if let ExprKind::Member { o: fo, p, .. } = &f.k {
                    if ADDERS.contains(&p.as_str()) {
                        if let Some(r) = static_root(fo).filter(|r| !b.contains(*r)) {
                            for a in args {
                                out.entry(r.to_string()).or_default().push((unspread(a), env, o));
                            }
                        }
                    }
                }
                let recv: Option<&'a Expr> = match &f.k {
                    ExprKind::Member { o, .. } | ExprKind::Index { o, .. } => Some(o),
                    _ => None,
                };
                self.ca_expr(f, env, o, b, out, on_write);
                for a in args {
                    let ExprKind::Fn { params, body, stmts, .. } = &a.k else {
                        self.ca_expr(a, env, o, b, out, on_write);
                        continue;
                    };
                    let o2 = self.ov_new(o);
                    let mut b2 = b.clone();
                    let es: Vec<&'a Expr> = recv.into_iter().chain(args.iter().filter(|y| !std::ptr::eq(*y, a) && !matches!(y.k, ExprKind::Fn { .. }))).collect();
                    // an Array's calling method hands the row
                    let ks: &[usize] = match &f.k {
                        ExprKind::Member { p, .. } if DRAFT_CALLBACKS.contains(&p.as_str()) => match p.as_str() {
                            "reduce" | "reduceRight" => &[1],
                            "sort" | "toSorted" => &[0, 1],
                            _ => &[0],
                        },
                        _ => &[],
                    };
                    for (j, p) in params.iter().enumerate() {
                        let entry = if ks.contains(&j) { OvEntry::Bound { e: recv.unwrap(), env, ov: o, row: true, adds: vec![] } } else { OvEntry::Smear(vec![Smear { es: es.clone(), env, ov: o }]) };
                        self.ov_set(o2, p, entry);
                        b2.insert(p.clone());
                    }
                    match stmts {
                        Some(ss) => self.ca_stmts(ss, env, Some(o2), &b2, out, on_write),
                        None => self.ca_expr(body, env, Some(o2), &b2, out, on_write),
                    }
                }
            }
            _ => {
                for c in children(Node::E(x), false) {
                    if let Node::E(y) = c {
                        self.ca_expr(y, env, o, b, out, on_write);
                    }
                }
            }
        }
    }
    #[allow(clippy::too_many_arguments)]
    fn ca_stmts(&self, list: &'a [Stmt], env: EId, o0: Option<OvId>, b0: &HashSet<String>, out: &mut IndexMap<String, Vec<OvAdd<'a>>>, on_write: &mut dyn FnMut(&'a Stmt, Option<OvId>)) {
        let mut o = o0;
        let mut b = b0.clone();
        for s in list {
            match &s.k {
                StmtKind::Let { name, e, .. } => {
                    self.ca_expr(e, env, o, &b, out, on_write);
                    let o2 = self.ov_new(o);
                    self.ov_set(o2, name, OvEntry::Bound { e, env, ov: o, row: false, adds: vec![] });
                    o = Some(o2);
                    b.insert(name.clone());
                }
                StmtKind::For { name, e, body } => {
                    self.ca_expr(e, env, o, &b, out, on_write);
                    let o2 = self.ov_new(o);
                    self.ov_set(o2, name, OvEntry::Bound { e, env, ov: o, row: true, adds: vec![] });
                    let mut b2 = b.clone();
                    b2.insert(name.clone());
                    self.ca_stmts(body, env, Some(o2), &b2, out, on_write);
                }
                StmtKind::Write { target, e } | StmtKind::Optimistic { target, e } => {
                    for p in &target.path {
                        if let PathSeg::Expr(x) = p {
                            self.ca_expr(x, env, o, &b, out, on_write);
                        }
                    }
                    self.ca_expr(e, env, o, &b, out, on_write);
                    on_write(s, o);
                }
                StmtKind::Expr(e) | StmtKind::Throw(e) => self.ca_expr(e, env, o, &b, out, on_write),
                StmtKind::Return(e) => {
                    if let Some(e) = e {
                        self.ca_expr(e, env, o, &b, out, on_write);
                    }
                }
                StmtKind::Sif { c, t, f } => {
                    self.ca_expr(c, env, o, &b, out, on_write);
                    self.ca_stmts(t, env, o, &b, out, on_write);
                    self.ca_stmts(f, env, o, &b, out, on_write);
                }
                StmtKind::Try { body, catch_name, handler, fin, .. } => {
                    self.ca_stmts(body, env, o, &b, out, on_write);
                    if let Some(h) = handler {
                        match catch_name {
                            Some(c) => {
                                let o2 = self.ov_new(o);
                                self.ov_set(o2, c, OvEntry::Unknown);
                                let mut b2 = b.clone();
                                b2.insert(c.clone());
                                self.ca_stmts(h, env, Some(o2), &b2, out, on_write);
                            }
                            None => self.ca_stmts(h, env, o, &b, out, on_write),
                        }
                    }
                    if let Some(f) = fin {
                        self.ca_stmts(f, env, o, &b, out, on_write);
                    }
                }
                StmtKind::Action(body) => self.ca_stmts(body, env, o, &b, out, on_write),
                StmtKind::Refresh(_) | StmtKind::Affects(_) => {}
            }
        }
    }

    // ---- W-1a: a change in place ----------------------------------------------------------------------------------
    /// W-1a: whether what a place of the state holds is a list, by the type written at its root or by what the root
    /// was first given, written out; `Prim`, `Other`: it is said, and is none. None: nothing says.
    pub(super) fn shape_of(&self, o: &Origin) -> Option<OShape> {
        if o.any || o.src || o.own {
            return None;
        }
        let Root::Sym(r) = o.root else { return None };
        let mut path: &[String] = &o.path;
        if o.js && o.tuple {
            let k = self.state_part(r)?;
            if path.first() != Some(&k) {
                return None;
            }
            path = &path[1..];
        }
        let ex_at: Option<usize> = match (&o.ex, o.pair) {
            (Some((i, _)), Some((ai, pi))) if ai == *i => pi.checked_sub(if o.tuple { 1 } else { 0 }),
            _ => None,
        };
        let cx = ShapeCx { path, ex_at, ex: o.ex.as_ref().map(|e| e.1.as_slice()).unwrap_or(&[]) };
        if o.js {
            return self.shape_lit(self.store_lit(r), 0, &cx);
        }
        let sy = &self.syms[r];
        let ty: Option<String> = match sy.kind {
            SymKind::Props => self.props_ty.get(&sy.region).cloned(),
            SymKind::Source | SymKind::Eq => sy.made.and_then(|m| m.2).map(str::to_string),
            _ => None,
        };
        match ty {
            Some(t) => self.shape_ty(&t, 0, &cx),
            None => self.shape_lit(if matches!(sy.kind, SymKind::Source | SymKind::Eq) { sy.made.map(|m| m.0) } else { None }, 0, &cx),
        }
    }
    fn shape_ty(&self, ty: &str, i: usize, cx: &ShapeCx) -> Option<OShape> {
        let t = self.opts.types.get(ty.trim()).map(String::as_str).unwrap_or(ty);
        if matches!(ty_clean(t), "any" | "unknown") {
            return None;
        }
        if i == cx.path.len() {
            return Some(if ty_list(t) {
                OShape::List
            } else if ty_scalar(t) {
                OShape::Prim
            } else {
                OShape::Other
            });
        }
        let k = &cx.path[i];
        if ty_list(t) {
            return self.shape_ty(&ty_step(t, &TStep::Elem)?, i + 1, cx);
        }
        if o_key(k) {
            return self.shape_ty(&ty_step(t, &TStep::Field(k.clone()))?, i + 1, cx);
        }
        // a key that is not written out: every field alike, or nothing is said
        let fs: Vec<(String, String)> = ty_fields(t)?.into_iter().filter(|f| !cx.not(i, &f.0)).collect();
        one_shape(fs.iter().map(|f| self.shape_ty(&f.1, i + 1, cx)).collect())
    }
    fn shape_lit(&self, x: Option<&Expr>, i: usize, cx: &ShapeCx) -> Option<OShape> {
        let x = x?;
        if i == cx.path.len() {
            return match &x.k {
                ExprKind::Arr(_) => Some(OShape::List),
                ExprKind::Tpl(_) => Some(OShape::Prim),
                ExprKind::Lit(l) if !matches!(l, Lit::Null | Lit::Undefined) => Some(OShape::Prim),
                ExprKind::Rec(_) | ExprKind::Fn { .. } => Some(OShape::Other),
                _ => None,
            };
        }
        let k = &cx.path[i];
        match &x.k {
            ExprKind::Rec(fields) => {
                if fields.iter().any(|f| matches!(f, Field::Spread(_))) {
                    return None;
                }
                if o_key(k) {
                    return self.shape_lit(rec_field(fields, k), i + 1, cx);
                }
                one_shape(
                    fields
                        .iter()
                        .filter_map(|f| match f {
                            Field::Kv { key, v } if !cx.not(i, key) => Some(self.shape_lit(Some(v), i + 1, cx)),
                            _ => None,
                        })
                        .collect(),
                )
            }
            ExprKind::Arr(items) => {
                if items.is_empty() || items.iter().any(|y| matches!(y.k, ExprKind::Spread(_))) {
                    return None;
                }
                if o_key(k) && all_digits(k) {
                    if let Some(y) = k.parse::<usize>().ok().and_then(|n| items.get(n)) {
                        return self.shape_lit(Some(y), i + 1, cx);
                    }
                }
                one_shape(items.iter().map(|y| self.shape_lit(Some(y), i + 1, cx)).collect())
            }
            _ => None,
        }
    }
    pub(super) fn place_text(&self, o: &Origin) -> String {
        let base = o.as_.clone().unwrap_or_else(|| match o.root {
            Root::Sym(r) => {
                let sy = &self.syms[r];
                match sy.kind {
                    SymKind::Source => format!("the source {}", sy.name),
                    SymKind::Props => format!("a prop of {}", sy.name),
                    _ => format!("the equation {}", sy.name),
                }
            }
            Root::Lit(_) => String::new(),
        });
        if o.row { format!("a row of {base}") } else { base }
    }
    /// The overlays a reading made are its own: what a symbol keeps (a `let`'s `adds`) was made while the tree was walked.
    fn reading<T>(&self, f: impl FnOnce() -> T) -> T {
        let mark = self.ovs.borrow().len();
        let r = f();
        if self.origin_busy.borrow().is_empty() {
            self.ovs.borrow_mut().truncate(mark);
        }
        r
    }
    /// `e`, read down `below` (a key that is not written out: some item).
    fn origins_below(&self, e: &'a Expr, below: &[Option<String>], env: EId) -> Vec<Origin> {
        let mut os = self.origins(e, env, None, 0, false);
        for k in below {
            os = o_down(os, k.as_deref().unwrap_or(O_SOME));
        }
        os
    }
    /// W-1a: what `e` reads its value from, when that is the program's state.
    pub(super) fn reactive_place(&self, e: &'a Expr, env: EId) -> Option<String> {
        self.reading(|| self.origins(e, env, None, 0, false).iter().find(|x| x.at.is_empty() && !x.js && !x.own).map(|o| self.place_text(o)))
    }
    /// W-1a: `e` (at `below`), about to be changed where it stands, is the state's. What a source holds is refused
    /// unless something says it is no list (default-deny: a source holds data, and data has no other method of these
    /// names); what a prop or an equation holds is refused where something says it is one (it may be a JavaScript
    /// object with a method of that name — `router.push("/a")`). `.1`: refused for what nothing says the shape of.
    pub(super) fn in_place(&self, e: &'a Expr, below: &[Option<String>], env: EId) -> Option<(String, bool)> {
        self.reading(|| {
            let hits: Vec<Origin> = self.origins_below(e, below, env).into_iter().filter(|x| x.at.is_empty() && !x.js && !x.own).collect();
            if hits.is_empty() {
                return None;
            }
            let steps: Vec<TStep> = below
                .iter()
                .map(|k| match k {
                    Some(k) => TStep::Field(k.clone()),
                    None => TStep::Elem,
                })
                .collect();
            let shapes: Vec<Option<OShape>> = hits.iter().map(|h| self.shape_of(h)).collect();
            let text = |n: usize| self.place_text(if hits[0].as_.is_some() && matches!(hits[0].root, Root::Sym(r) if self.syms[r].kind == SymKind::Eq) { &hits[0] } else { &hits[n] });
            let i = shapes.iter().position(|s| *s == Some(OShape::List));
            if i.is_some() || self.is_list(e, env, &steps, 0) {
                return Some((text(i.unwrap_or(0)), false));
            }
            if self.unsaid(e, env, &steps, 0) {
                return Some((text(0), true));
            }
            let j = hits.iter().zip(&shapes).position(|(h, s)| (h.src || matches!(h.root, Root::Sym(r) if self.syms[r].kind == SymKind::Source)) && s.is_none())?;
            Some((text(j), false))
        })
    }
    /// W-1a (2026-11-30): the parameters a closure changes in place, each with the call that does.
    pub(super) fn closure_mutates(&self, f: &'a Expr, env: EId, seen: &mut Vec<BusyKey>) -> Vec<Mut> {
        let ExprKind::Fn { params, body, stmts, .. } = &f.k else { return vec![] };
        let key = BusyKey::Fn(f.id());
        if seen.contains(&key) {
            return vec![];
        }
        seen.push(key.clone());
        let roots: Vec<Node<'a>> = match stmts {
            Some(ss) => ss.iter().map(Node::S).collect(),
            None => vec![Node::E(body)],
        };
        let out = self.mutates_in(params.iter().map(String::as_str).collect(), roots, env, seen, &[]);
        seen.retain(|x| *x != key);
        out
    }
    /// W-1a: the parameters a body changes in place, with the call that does and the path below the parameter that
    /// is changed (`(r) => { r.tags.push(x) }`: `tags`) — a mutating method on a path of the parameter, of a name the
    /// body binds to one (a `let`, a turn of a loop over one, an equation of a fn), or a fn or a closure of the module
    /// given a path of it where that one changes its own. Closures in the body are read too.
    pub(super) fn mutates_in(&self, params: Vec<&str>, roots: Vec<Node<'a>>, env: EId, seen: &mut Vec<BusyKey>, eqs: &[(&'a str, &'a Expr)]) -> Vec<Mut> {
        type Ch = (usize, Vec<Option<String>>);
        fn chain(x: &Expr, alias: &IndexMap<String, Ch>) -> Option<Ch> {
            match &x.k {
                ExprKind::Id(n) => alias.get(n).cloned(),
                ExprKind::Member { o, p, .. } => chain(o, alias).map(|(i, mut path)| {
                    path.push(Some(p.clone()));
                    (i, path)
                }),
                ExprKind::Index { o, i: ix, .. } => chain(o, alias).map(|(i, mut path)| {
                    path.push(lit_key(ix));
                    (i, path)
                }),
                _ => None,
            }
        }
        let mut alias: IndexMap<String, Ch> = params.iter().enumerate().map(|(i, p)| (p.to_string(), (i, vec![]))).collect();
        loop {
            let mut more = false;
            for (n, e) in eqs {
                if !alias.contains_key(*n) {
                    if let Some(c) = chain(e, &alias) {
                        alias.insert(n.to_string(), c);
                        more = true;
                    }
                }
            }
            if !more {
                break;
            }
        }
        let mut out: Vec<Mut> = vec![];
        let add = |out: &mut Vec<Mut>, c: Ch, how: String, below: &[Option<String>]| {
            let path: Vec<Option<String>> = c.1.into_iter().chain(below.iter().cloned()).collect();
            if !out.iter().any(|m| m.0 == c.0 && m.2 == path) {
                out.push((c.0, how, path));
            }
        };
        let mut stack: Vec<Node<'a>> = roots;
        stack.reverse();
        while let Some(n) = stack.pop() {
            if let Node::S(st) = n {
                if let StmtKind::Let { name, e, .. } | StmtKind::For { name, e, .. } = &st.k {
                    if !alias.contains_key(name) {
                        if let Some((i, mut path)) = chain(e, &alias) {
                            if matches!(st.k, StmtKind::For { .. }) {
                                path.push(None);
                            }
                            alias.insert(name.clone(), (i, path));
                        }
                    }
                }
            }
            if let Node::E(o) = n {
                if let ExprKind::Call { f, args, .. } = &o.k {
                    if let ExprKind::Member { o: m, p, .. } = &f.k {
                        if ARRAY_MUTATORS.contains(&p.as_str()) {
                            if let Some(c) = chain(m, &alias) {
                                add(&mut out, c, format!("{}(…)", show(f)), &[]);
                            }
                        }
                    }
                    if let ExprKind::Id(g) = &f.k {
                        if !alias.contains_key(g) {
                            let ms: Vec<Mut> = match self.lookup(env, g) {
                                Some(gt) if self.syms[gt].kind == SymKind::Fn && self.syms[gt].fn_decl.is_some() && self.syms[gt].decl_env.is_some() => self.mutated_params(gt, seen),
                                Some(gt) if matches!(self.syms[gt].kind, SymKind::Eq | SymKind::Value) => match self.syms[gt].val {
                                    Some((v, venv)) if matches!(v.k, ExprKind::Fn { .. }) => self.closure_mutates(v, venv, seen),
                                    _ => vec![],
                                },
                                _ => vec![],
                            };
                            for (j, how, below) in ms {
                                if let Some(c) = args.get(j).and_then(|a| chain(a, &alias)) {
                                    add(&mut out, c, how, &below);
                                }
                            }
                        }
                    }
                }
            }
            let mut cs = children(n, true);
            cs.reverse();
            stack.extend(cs);
        }
        out
    }
    /// W-1a (2026-11-27): the parameters a fn of the module changes in place (`mutates_in`, over its equations and tail).
    pub(super) fn mutated_params(&self, t: SId, seen: &mut Vec<BusyKey>) -> Vec<Mut> {
        let (Some(Decl::Fn { params, decls, tail, .. }), Some(env)) = (self.syms[t].fn_decl, self.syms[t].decl_env) else { return vec![] };
        let key = BusyKey::Decl(t);
        if seen.contains(&key) {
            return vec![];
        }
        seen.push(key.clone());
        let eqs: Vec<(&'a str, &'a Expr)> = decls
            .iter()
            .filter_map(|d| match d {
                Decl::Eq { name, e, .. } => Some((name.as_str(), e)),
                _ => None,
            })
            .collect();
        let roots: Vec<Node<'a>> = eqs.iter().map(|(_, e)| Node::E(e)).chain(std::iter::once(Node::E(tail))).collect();
        let out = self.mutates_in(params.iter().map(|p| p.name.as_str()).collect(), roots, env, seen, &eqs);
        seen.retain(|x| *x != key);
        out
    }

    // ---- C-3: one object under two paths ---------------------------------------------------------------------------
    /// C-3 (2026-11-30, R3-2): what a JS store's state is first given, where the module writes it out — the list or
    /// the record written as the first argument of the call that makes the store, or a name bound to one. What is
    /// written in `.rx` has no getter; what JavaScript made (`makeCart()`) may.
    pub(super) fn store_lit(&self, root: SId) -> Option<&'a Expr> {
        let sy = &self.syms[root];
        let (mut x, env) = sy.expr.or(sy.val)?;
        if let ExprKind::Await { e, .. } = &x.k {
            x = e;
        }
        let ExprKind::Call { args, .. } = &x.k else { return None };
        let a = args.first().filter(|a| !matches!(a.k, ExprKind::Spread(_)))?;
        let ls = self.reading(|| self.lits_of(a, env, None, 0))?;
        (ls.len() == 1).then(|| ls[0].0)
    }
    /// …and a path of the state as far as it is written out there: below a field that JavaScript made (a call's
    /// answer, a name), or one a spread may have put there, the place is that field, whole.
    pub(super) fn store_cut(&self, root: SId, path: Vec<String>) -> Vec<String> {
        let mut x: Option<&Expr> = self.store_lit(root);
        for i in 0..path.len() {
            let Some(cur) = x else { return path[..i].to_vec() };
            let k = &path[i];
            match &cur.k {
                ExprKind::Rec(fields) => {
                    if fields.iter().any(|f| matches!(f, Field::Spread(_))) {
                        return path[..i].to_vec();
                    }
                    let f = fields.iter().rev().find_map(|f| match f {
                        Field::Kv { key, v } if key == k => Some(v),
                        _ => None,
                    });
                    match f {
                        Some(v) => x = Some(v),
                        None => return path,
                    }
                }
                ExprKind::Arr(items) => {
                    if items.iter().any(|y| matches!(y.k, ExprKind::Spread(_))) || !o_key(k) {
                        return path[..i].to_vec();
                    }
                    let y = if all_digits(k) { k.parse::<usize>().ok().and_then(|n| items.get(n)) } else { None }.or(items.first());
                    match y {
                        Some(y) => x = Some(y),
                        None => return path,
                    }
                }
                ExprKind::Lit(_) | ExprKind::Tpl(_) => return path,
                _ => return path[..i].to_vec(),
            }
        }
        path
    }
    fn place_name(&self, p: &Place) -> String {
        let n = &self.syms[p.t].name;
        let mut out = if n.starts_with("$$") { "the store's state".to_string() } else { n.clone() };
        for k in &p.path {
            if !o_key(k) {
                out.push_str("[…]");
            } else if all_digits(k) {
                out.push_str(&format!("[{k}]"));
            } else if is_ident(k) {
                out.push_str(&format!(".{k}"));
            } else {
                out.push_str(&format!("[{}]", crate::json::quote(k)));
            }
        }
        out
    }
    /// C-3 (2026-11-30, R3-2): the places of the state that may hold one object (the reference's `aliasLinks`).
    pub(super) fn alias_links(&self) -> std::rc::Rc<Vec<Link>> {
        if let Some(l) = self.links_memo.borrow().as_ref() {
            return l.clone();
        }
        let links = std::rc::Rc::new(self.reading(|| self.alias_links_now()));
        *self.links_memo.borrow_mut() = Some(links.clone());
        links
    }
    fn alias_links_now(&self) -> Vec<Link> {
        let mut links: Vec<Link> = vec![];
        let mut held: Vec<(Root, Vec<String>, Place, i64)> = vec![];
        let wild = |p: &[String]| -> Vec<String> { p.iter().map(|k| if o_key(k) || k == O_ALL { k.clone() } else { O_SOME.to_string() }).collect() };
        let keys = |path: &[PathSeg]| -> Vec<String> {
            path.iter()
                .map(|p| match p {
                    PathSeg::Name(n) => n.clone(),
                    PathSeg::Expr(x) => lit_key(x).unwrap_or_else(|| match &x.k {
                        ExprKind::Id(n) => format!("{O_SOME}:{n}"),
                        _ => O_SOME.to_string(),
                    }),
                })
                .collect()
        };
        let mut note = |t: SId, p: &[String], os: Vec<Origin>, line: i64| {
            for o in os {
                if self.shape_of(&o) == Some(OShape::Prim) {
                    continue;
                }
                let (mut path, mut any) = (o.path.clone(), o.any);
                if o.tuple {
                    let Root::Sym(r) = o.root else { continue };
                    match self.state_part(r) {
                        Some(k) if path.first() == Some(&k) => {
                            path.remove(0);
                        }
                        _ => {
                            path = vec![];
                            any = true;
                        }
                    }
                }
                let full: Vec<String> = p.iter().cloned().chain(o.at.iter().cloned()).collect();
                let at = Place { t, path: wild(&full), any: false };
                match o.root {
                    Root::Sym(r) if !o.own && (o.js || self.syms[r].kind == SymKind::Source) => {
                        let same = r == t && !any && path.len() == full.len() && full.iter().zip(&path).all(|(k, q)| k == q && k != O_SOME);
                        if !same {
                            links.push(Link { a: at, b: Place { t: r, path: wild(&path), any }, line });
                        }
                    }
                    root => held.push((root, wild(&path), at, line)),
                }
            }
        };
        for t in 0..self.syms.len() {
            if self.syms[t].kind != SymKind::Source {
                continue;
            }
            if let Some((e, env, _)) = self.syms[t].made {
                note(t, &[], self.origins(e, env, None, 0, true), self.syms[t].line);
            }
        }
        for (&t, ws) in &self.src_writes {
            for &(wpath, e, env, line) in ws {
                let p = keys(wpath);
                if matches!(e.k, ExprKind::Fn { .. }) {
                    // an updater: what it answers, given the slot
                    let c = Callee { fn_: Some(e), decl: None, act: None, env, ov: None, skip: 0, extra: vec![] };
                    let os = self.return_origins(&c, &Given::Fixed(vec![OvEntry::Os(vec![Origin { path: p.clone(), ..Origin::of(Root::Sym(t)) }])]), 0);
                    note(t, &p, os, line);
                } else {
                    note(t, &p, self.origins(e, env, None, 0, true), line);
                }
            }
        }
        for (root, drafts, args, env, line) in &self.store_calls {
            let (root, env, line) = (*root, *env, *line);
            // (compared whole)
            if self.state_part(root).is_none() {
                continue;
            }
            for (ai, pps) in drafts {
                let Some(f) = args.get(*ai) else { continue };
                let ExprKind::Fn { params, body, stmts, .. } = &f.k else { continue };
                for pp in pps {
                    let Some(d) = params.get(*pp) else { continue };
                    let ov = self.ov_new(None);
                    self.ov_set(ov, d, OvEntry::Os(vec![Origin { js: true, ..Origin::of(Root::Sym(root)) }]));
                    let Some(ss) = stmts else {
                        // a callback that answers a value replaces the state
                        if !matches!(body.k, ExprKind::Call { .. }) {
                            note(root, &[], self.origins(body, env, Some(ov), 0, true), line);
                        }
                        continue;
                    };
                    let mut found: Vec<(Vec<String>, Vec<Origin>)> = vec![];
                    self.collect_adds(ss, env, Some(ov), &mut IndexMap::new(), &mut |st, o| {
                        let (StmtKind::Write { target, e } | StmtKind::Optimistic { target, e }) = &st.k else { return };
                        for b in self.name_origins(&target.name, env, o, 0) {
                            if b.js && b.root == Root::Sym(root) && b.at.is_empty() && !b.any {
                                let p: Vec<String> = b.path.iter().cloned().chain(keys(&target.path)).collect();
                                found.push((p, self.origins(e, env, o, 0, true)));
                            }
                        }
                    });
                    for (p, os) in found {
                        note(root, &p, os, line);
                    }
                }
            }
        }
        for i in 0..held.len().min(400) {
            for j in i + 1..held.len().min(400) {
                let (x, y) = (&held[i], &held[j]);
                if x.0 != y.0 || !meet_wild(&x.1, &y.1) {
                    continue;
                }
                if x.2.t == y.2.t && x.2.path.len() == y.2.path.len() && x.2.path.iter().zip(&y.2.path).all(|(k, q)| k == q && k != O_SOME) {
                    continue;
                }
                links.push(Link { a: x.2.clone(), b: y.2.clone(), line: y.3 });
            }
        }
        links
    }
    /// Whether what is read at `from` may be the object written at `to`, through the places that may hold one object:
    /// the link that says so. A path below a linked place is the same path below the other.
    fn reaches(&self, from: Place, to: &Place, links: &[Link]) -> Option<Link> {
        let mut seen: Vec<Place> = vec![from];
        let mut first: Vec<Option<usize>> = vec![None];
        let mut i = 0;
        while i < seen.len() && seen.len() < 64 {
            let p = seen[i].clone();
            for (li, l) in links.iter().enumerate() {
                for (x, y) in [(&l.a, &l.b), (&l.b, &l.a)] {
                    if p.t != x.t || !meet_wild(&p.path, &x.path) {
                        continue;
                    }
                    let q = if p.path.len() >= x.path.len() && !x.any && !y.any {
                        Place { t: y.t, path: y.path.iter().cloned().chain(p.path[x.path.len()..].iter().cloned()).collect(), any: p.any }
                    } else {
                        Place { t: y.t, path: y.path.clone(), any: true }
                    };
                    let fl = first[i].unwrap_or(li);
                    if q.t == to.t && meet_wild(&q.path, &to.path) {
                        return Some(links[fl].clone());
                    }
                    if !seen.iter().any(|z| z.t == q.t && z.any == q.any && z.path == q.path) {
                        seen.push(q);
                        first.push(Some(fl));
                    }
                }
            }
            i += 1;
        }
        None
    }
    /// The read a write feeds: at its own path (`eff_feeds`), or through two places that may hold one object.
    pub(super) fn feeds(&self, w: &EffWrite<'a>, read: &IndexMap<SId, EffRead>) -> Option<(EffRead, Vec<String>, Option<Link>)> {
        if let Some(r) = read.get(&w.t) {
            if let Some(hit) = eff_feeds(w, r) {
                return Some((r.clone(), hit, None));
            }
        }
        if w.refresh {
            return None;
        }
        let links = self.alias_links();
        if links.is_empty() {
            return None;
        }
        let to = Place { t: w.t, path: w.path.clone(), any: false };
        for (&t, x) in read {
            if x.eq {
                continue;
            }
            for p in &x.paths {
                if let Some(link) = self.reaches(Place { t, path: p.clone(), any: false }, &to, &links) {
                    return Some((x.clone(), p.clone(), Some(link)));
                }
            }
        }
        None
    }
    pub(super) fn link_text(&self, l: &Link) -> (String, String) {
        (self.place_name(&l.a), self.place_name(&l.b))
    }
}
struct ShapeCx<'s> {
    path: &'s [String],
    ex_at: Option<usize>,
    ex: &'s [String],
}
impl ShapeCx<'_> {
    fn not(&self, i: usize, k: &str) -> bool {
        self.ex_at == Some(i) && self.ex.iter().any(|x| x == k)
    }
}
fn one_shape(xs: Vec<Option<OShape>>) -> Option<OShape> {
    let first = *xs.first()?;
    xs.iter().all(|x| *x == first).then_some(first).flatten()
}
fn is_ident(k: &str) -> bool {
    let mut cs = k.chars();
    cs.next().is_some_and(|c| c.is_ascii_alphabetic() || c == '_' || c == '$') && cs.all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '$')
}
