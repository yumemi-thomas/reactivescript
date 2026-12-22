//! 06 AC-1e (2026-12-21, third review; `ref/src/taken.ts` is the same code): what a value takes of the sources it was
//! computed from, read through the closures that run while it is computed: a list method's callback, a function applied
//! where it is written, a local closure that is called, and the function of a functional write. What each part of the
//! value stands in is said with it, so `{ ...r, name }` in the place of a row is told from an id used to find one.
//!
//! - **The present value.** A part computed together with the value as it is now (the parameter of `xs => …`, an item of a
//!   list read now) does not overwrite it: `v + d`, `[...xs, r]`, `without(xs, id)` and `{ ...x, done }` take the old value
//!   as something added or named on purpose. An old value alone, or spread in the place of the present one, puts it back.
//! - **What a callback is asked** (a condition, what `filter` or `find` tests) is no part of the value.
//! - **A list changed in place** (`keep.push(r)`) holds what it was given, from a callback too.

use std::collections::{HashMap, HashSet};

use indexmap::{IndexMap, IndexSet};

use crate::ast::*;
use crate::locals::{lit_key, root_id, stmt_await};

/// Keys from the source; "*" a computed key.
pub type Path = Vec<String>;
/// How long a path is followed. A loop that walks a list of parts (`cur = cur.next`) names no more places than these.
const LONGEST: usize = 8;
/// How many places of one source, as of one moment, a value is followed to: no bound on a local, which may hold as many of each.
/// A loop that moves a local along one of several fields (`cur = c ? cur.a : cur.b`) names some power of them. Past it the
/// longest paths are cut shorter, which says more, never less: a read of `a` stands for any place in `a`. So a value read from 33
/// places in `a` (33 fields named one by one will do) is taken to be computed from all of `a`, and writing another place in `a`
/// may be refused though it is safe. The first key is kept: places apart from it on stay apart, however many the text names.
const MANY: usize = 32;
/// A read of a source: its key, the path read, and how many `await`s the run had passed when it read (AC-1e).
#[derive(Clone, PartialEq, Debug)]
pub struct Read {
    pub k: String,
    pub path: Path,
    pub epoch: u32,
    /// the value is what stands there (`let r = rows[0]`): a part of it is what stood at that part
    pub at: bool,
}
impl Read {
    /// A parameter of the run (`param r`, `scalar id`), not a source.
    pub fn param(&self) -> bool { self.k.starts_with("param ") || self.k.starts_with("scalar ") }
    pub fn part(&self, path: &[String], at: bool) -> Read {
        let mut r = self.clone();
        if r.at { r.path.extend(path.iter().cloned()); }
        r.at &= at && r.path.len() <= LONGEST;
        r.path.truncate(LONGEST);
        r
    }
}
/// Whether `a` says all that `b` does: it is the same read, or stands for any part of a place that `b` is in.
pub fn covers(a: &Read, b: &Read) -> bool {
    a.k == b.k && a.epoch == b.epoch && (a.at == b.at && a.path == b.path || !a.at && b.path.starts_with(&a.path))
}
/// Adds what `to` does not say yet; whether there was any. `to` never says less afterwards.
pub fn add(to: &mut Vec<Read>, more: impl IntoIterator<Item = Read>) -> bool {
    let mut new = false;
    for r in more { if !to.iter().any(|x| covers(x, &r)) { to.push(r); new = true; } }
    if new { widen(to, MANY); }
    new
}
fn widen(reads: &mut Vec<Read>, many: usize) {
    if reads.len() <= many { return; }
    let groups: IndexSet<(String, u32)> = reads.iter().map(|r| (r.k.clone(), r.epoch)).collect();
    for (k, epoch) in groups {
        let of = |r: &Read| r.epoch == epoch && r.k == k;
        loop {
            let (n, longest) = reads.iter().filter(|r| of(r)).fold((0, 0), |(n, l), r| (n + 1, l.max(r.path.len())));
            if n <= many || longest <= 1 { break; }
            let mut out: Vec<Read> = vec![];
            for mut r in std::mem::take(reads) {
                if of(&r) && r.path.len() == longest { r.path.pop(); r.at = false; }
                if !out.iter().any(|x| covers(x, &r)) { out.retain(|x| !covers(&r, x)); out.push(r); }
            }
            *reads = out;
        }
    }
}

/// The list methods that answer the list's own items, and one of them.
pub fn keeps_items(m: &str) -> bool { matches!(m, "filter" | "slice" | "toSorted" | "toReversed" | "sort" | "reverse" | "flat") }
pub fn gives_item(m: &str) -> bool { matches!(m, "find" | "findLast" | "at" | "pop" | "shift") }
/// Of a method that changes its list, the arguments the list then holds.
fn put<'a>(m: &str, args: &'a [Expr]) -> Option<&'a [Expr]> {
    match m {
        "push" | "unshift" => Some(args),
        "splice" => Some(args.get(2..).unwrap_or(&[])),
        "fill" => Some(args.get(..1).unwrap_or(&[])),
        _ => None,
    }
}
fn is_fn(e: &Expr) -> bool { matches!(e.k, ExprKind::Fn { .. }) }
/// Not computed here: a closure, or a read that is none of now.
fn later(e: &Expr) -> bool {
    matches!(e.k, ExprKind::Fn { .. } | ExprKind::ServerFn { .. } | ExprKind::Draft { .. } | ExprKind::Pending(_) | ExprKind::Latest(_) | ExprKind::Pre { .. } | ExprKind::Peek(_))
}
/// Whether computing `e` runs a closure or changes a list: all that a reading of its own names misses.
pub fn runs(e: &Expr, known: &dyn Fn(&str) -> bool) -> bool {
    let ExprKind::Call { f, args, .. } = &e.k else {
        let mut hit = false;
        if !later(e) { e.exprs(&mut |x| hit = hit || runs(x, known)); }
        return hit;
    };
    let here = match &f.k {
        ExprKind::Fn { .. } => true,
        ExprKind::Id(n) => known(n),
        ExprKind::Member { p, .. } => put(p, args).is_some() || args.iter().any(|a| is_fn(a) || matches!(&a.k, ExprKind::Id(n) if known(n))),
        _ => false,
    };
    here || runs(f, known) || args.iter().any(|a| runs(a, known))
}

/// A local closure of the run: what it was written as, how many names stood in scope there, and how many were hidden.
#[derive(Clone, Copy)]
pub struct Known { pub f: *const Expr, pub names: usize, pub hidden: usize }

/// The locals a closure sees: those of the run, and what it binds or changes itself.
#[derive(Clone)]
pub struct Env<'s> {
    held: &'s IndexMap<String, Vec<Read>>,
    names: &'s IndexSet<String>,
    /// of `names`, those in scope where the closure was written
    count: usize,
    over: HashMap<String, Vec<Read>>,
    /// bound by a closure around, and by this one
    inner: HashSet<String>,
    own: HashSet<String>,
    /// the present value, or a part of it
    now: HashSet<String>,
    pub grown: Vec<(String, Vec<Read>)>,
}
impl<'s> Env<'s> {
    pub fn new(held: &'s IndexMap<String, Vec<Read>>, names: &'s IndexSet<String>) -> Env<'s> {
        Env { held, names, count: names.len(), over: HashMap::new(), inner: HashSet::new(), own: HashSet::new(), now: HashSet::new(), grown: vec![] }
    }
    /// The scope a local closure was written in: what was hidden since stands again.
    pub fn of(held: &'s IndexMap<String, Vec<Read>>, names: &'s IndexSet<String>, count: usize, again: impl Iterator<Item = (String, Vec<Read>)>) -> Env<'s> {
        Env { count, over: again.collect(), ..Env::new(held, names) }
    }
    fn child(&self) -> Env<'s> { Env { own: HashSet::new(), grown: vec![], ..self.clone() } }
    fn bind(&mut self, n: &str, reads: Vec<Read>, now: bool) {
        self.over.insert(n.into(), reads);
        self.inner.insert(n.into());
        self.own.insert(n.into());
        if now { self.now.insert(n.into()); } else { self.now.remove(n); }
    }
    /// What a local holds; `None`: no local.
    fn local(&self, n: &str) -> Option<&[Read]> {
        if let Some(r) = self.over.get(n) { return Some(r); }
        self.names.get_index_of(n).filter(|&i| i < self.count).map(|_| self.held.get(n).map_or(&[][..], |r| r))
    }
    fn grow(&mut self, n: &str, reads: Vec<Read>) -> bool {
        let Some(had) = self.local(n) else { return false };
        let mut all = had.to_vec();
        let more = add(&mut all, reads.iter().cloned());
        if more { self.over.insert(n.into(), all); self.grown.push((n.into(), reads)); }
        more
    }
    /// What a closure or a block inside changed, but its own names.
    fn close(&mut self, inside: Env<'s>) -> bool {
        let mut more = false;
        for (n, reads) in inside.grown { if !inside.own.contains(&n) { more |= self.grow(&n, reads); } }
        more
    }
}

/// A read a value takes, and where in the value it stands.
#[derive(Clone, Debug)]
pub struct Take { pub read: Read, pub to: Path }
/// Each take once. Past `MANY` places the longer ones are cut, as `widen` does: a take that stands in a part of `a` then
/// stands for all of `a`.
fn once(takes: Vec<Take>, many: usize) -> Vec<Take> {
    let mut places: IndexMap<Path, Vec<Read>> = IndexMap::new();
    for t in takes { add(places.entry(t.to).or_default(), [t.read]); }
    loop {
        let longest = places.keys().map(Vec::len).max().unwrap_or(0);
        if places.len() <= many || longest <= 1 { break; }
        for (mut to, reads) in std::mem::take(&mut places) { to.truncate(longest - 1); add(places.entry(to).or_default(), reads); }
    }
    places.into_iter().flat_map(|(to, reads)| reads.into_iter().map(move |read| Take { read, to: to.clone() })).collect()
}
fn under(to: &[String], k: &str) -> Path { let mut to = to.to_vec(); if to.len() < LONGEST { to.push(k.into()); } to }

type Given = (Vec<Read>, bool);
/// `key`: the source being written (`None`: a local, of any); `epoch`: the `await`s passed.
pub struct Taker<'k, 's> {
    pub key: Option<&'k str>,
    pub epoch: u32,
    pub known: &'k dyn Fn(&str) -> Option<(*const Expr, Env<'s>)>,
    /// what the local closures called here changed
    pub grown: Vec<(String, Vec<Read>)>,
    pub stack: Vec<*const Expr>,
    pub memo: Vec<(*const Expr, Vec<Given>, bool, Vec<Take>, bool)>,
    /// how many closures and blocks were read, and how many may be: past it nothing more is, and the run is refused (CP-9b)
    pub walks: usize,
    pub most: usize,
}
impl<'s> Taker<'_, 's> {
    fn stale(&self, r: &Read) -> bool { !r.param() && r.epoch < self.epoch }
    /// Whether these are a read of the value as it is now.
    fn present(&self, reads: &[Read]) -> bool {
        !reads.is_empty() && !reads.iter().any(|r| self.stale(r)) && reads.iter().any(|r| !r.param() && self.key.is_none_or(|k| k == r.k))
    }
    /// Parts computed into one value: beside the present value, an old one is something added to it.
    fn combine(&self, parts: Vec<(Vec<Take>, bool)>, out: &mut Vec<Take>) -> bool {
        let any = parts.iter().any(|p| p.1);
        for (takes, present) in parts { out.extend(takes.into_iter().filter(|t| !any || present || !self.stale(&t.read))); }
        any
    }
    fn one(&mut self, e: &Expr, to: &[String], at: bool, env: &mut Env<'s>) -> (Vec<Take>, bool) {
        let mut out = vec![];
        let now = self.value(e, to, at, env, &mut out);
        (out, now)
    }
    fn given(&mut self, e: &Expr, env: &mut Env<'s>) -> Given {
        let (takes, now) = self.one(e, &[], true, env);
        let mut reads = vec![];
        add(&mut reads, takes.into_iter().map(|t| t.read));
        (reads, now)
    }
    /// What a callback, or a local's name, runs: the function and the scope it was written in.
    fn callee<'a>(&self, e: &'a Expr, env: &Env<'s>) -> Option<(&'a Expr, Option<Env<'s>>)> {
        match &e.k {
            ExprKind::Fn { .. } => Some((e, None)),
            // SAFETY: a closure of the body this run reads, alive while it is read
            ExprKind::Id(n) if !env.inner.contains(n) => (self.known)(n).map(|(f, scope)| (unsafe { &*f }, Some(scope))),
            _ => None,
        }
    }
    /// A function runs here, with these arguments: its answer stands at `to`.
    fn call(&mut self, (f, scope): (&Expr, Option<Env<'s>>), args: Vec<Given>, to: &[String], at: bool, env: &mut Env<'s>, out: &mut Vec<Take>) -> bool {
        let ExprKind::Fn { params, body, stmts, .. } = &f.k else { return false };
        self.walks += 1;
        if self.walks > self.most { return false; }
        let own = scope.is_none();
        let ptr: *const Expr = f;
        if !own {
            if self.stack.contains(&ptr) { return false; }
            if let Some((.., takes, now)) = self.memo.iter().find(|m| m.0 == ptr && m.2 == at && m.1 == args) {
                out.extend(takes.iter().map(|t| Take { read: t.read.clone(), to: to.iter().chain(&t.to).take(LONGEST).cloned().collect() }));
                return *now;
            }
        }
        let mut inside = scope.unwrap_or_else(|| env.child());
        for (i, p) in params.iter().enumerate() {
            let (reads, now) = args.get(i).cloned().unwrap_or_default();
            inside.bind(p, reads, now);
        }
        if own {
            let now = self.body(body, stmts.as_deref(), to, at, &mut inside, out);
            env.close(inside);
            return now;
        }
        self.stack.push(ptr);
        let mut takes = vec![];
        let now = self.body(body, stmts.as_deref(), &[], at, &mut inside, &mut takes);
        self.stack.pop();
        // a closure that names another twice (`() => [f(), f()]`) doubled them at each step
        let takes = once(takes, MANY);
        for (n, reads) in std::mem::take(&mut inside.grown) { if !inside.own.contains(&n) { self.grown.push((n, reads)); } }
        out.extend(takes.iter().map(|t| Take { read: t.read.clone(), to: to.iter().chain(&t.to).take(LONGEST).cloned().collect() }));
        self.memo.push((ptr, args, at, takes, now));
        now
    }
    fn body(&mut self, e: &Expr, stmts: Option<&[Stmt]>, to: &[String], at: bool, env: &mut Env<'s>, out: &mut Vec<Take>) -> bool {
        match stmts {
            Some(ss) => self.run(ss, to, at, env, out) == Some(true),
            None => self.value(e, to, at, env, out),
        }
    }
    /// The value a function applied to the present one answers (`xs => …`).
    pub fn updater(&mut self, f: &Expr, to: &[String], env: &mut Env<'s>) -> Vec<Take> {
        let mut out = vec![];
        if let Some(f) = self.callee(f, env) { self.call(f, vec![(vec![], true)], to, false, env, &mut out); }
        out
    }
    /// What `e` takes, each read with where it stands in the value; the answer: whether it is computed from the present
    /// value. `at`: the value is itself what stands where it was read.
    pub fn value(&mut self, e: &Expr, to: &[String], at: bool, env: &mut Env<'s>, out: &mut Vec<Take>) -> bool {
        let (mut path, mut x): (Path, _) = (vec![], e);
        loop {
            match &x.k {
                ExprKind::Member { o, p, .. } => { path.insert(0, p.clone()); x = o; }
                ExprKind::Index { o, i, .. } => { path.insert(0, lit_key(i)); self.one(i, &[], false, env); x = o; }
                _ => break,
            }
        }
        if !path.is_empty() && !matches!(x.k, ExprKind::Id(_) | ExprKind::Use(_)) {
            let (takes, now) = self.one(x, to, true, env);
            out.extend(takes.into_iter().map(|t| Take { read: t.read.part(&path, at), to: t.to }));
            return now;
        }
        match &x.k {
            ExprKind::Id(n) => {
                if let Some(reads) = env.local(n) {
                    let now = env.now.contains(n) || self.present(reads);
                    out.extend(reads.iter().map(|r| Take { read: r.part(&path, at), to: to.to_vec() }));
                    return now;
                }
                self.source(n.clone(), path, to, at, out)
            }
            ExprKind::Use(n) => self.source(format!("use {n}"), path, to, at, out),
            ExprKind::Lit(_) | ExprKind::StyleMap { .. } => false,
            ExprKind::Await { e, init, .. } => { self.one(e, &[], false, env); if let Some(i) = init { self.one(i, &[], false, env); } false }
            _ if later(x) => false,
            ExprKind::Throw(e) => { self.one(e, &[], false, env); false }
            ExprKind::If { c, t, f } => {
                self.one(c, &[], false, env);
                if let Some((put, kept)) = self.swaps(c, t, f, env) {
                    let (takes, _) = self.one(put, to, at, env);
                    out.extend(takes.into_iter().filter(|t| !self.stale(&t.read) || self.key.is_none_or(|k| k != t.read.k)));
                    return self.value(kept, to, at, env, out);
                }
                let (a, b) = (self.value(t, to, at, env, out), self.value(f, to, at, env, out));
                let lit = |e: &Expr| matches!(e.k, ExprKind::Lit(_));
                a && b || a && lit(f) || b && lit(t)
            }
            // one of the two, as `if` says it; what stands before `&&` is a test
            ExprKind::Bin { op, l, r } if op == "&&" => { self.one(l, &[], false, env); self.value(r, to, at, env, out) }
            ExprKind::Bin { op, l, r } if op == "??" || op == "||" => {
                let (a, b) = (self.value(l, to, at, env, out), self.value(r, to, at, env, out));
                let lit = |e: &Expr| matches!(e.k, ExprKind::Lit(_));
                a && b || a && lit(r) || b && lit(l)
            }
            ExprKind::Catch { e, alt, .. } => { let (a, b) = (self.value(e, to, at, env, out), self.value(alt, to, at, env, out)); a && b }
            ExprKind::Spread(e) | ExprKind::Omit { e, .. } => self.value(e, to, at, env, out),
            ExprKind::Arr(items) => {
                if let [Expr { k: ExprKind::Spread(e), .. }] = &items[..] { return self.value(e, to, at, env, out); }
                let item = under(to, "*");
                let parts = items.iter().map(|x| if let ExprKind::Spread(e) = &x.k { self.one(e, to, false, env) } else { self.one(x, &item, false, env) }).collect();
                self.combine(parts, out)
            }
            ExprKind::Rec(fields) => {
                let parts: Vec<(Vec<Take>, bool)> = fields.iter().map(|f| match f {
                    Field::Spread(e) => self.one(e, to, false, env),
                    Field::Kv { key, v, .. } => self.one(v, &under(to, key), false, env),
                }).collect();
                let any = parts.iter().any(|p| p.1);
                // what the present value is spread over stands no more
                let over = fields.iter().zip(&parts).rposition(|(f, p)| matches!(f, Field::Spread(_)) && p.1).unwrap_or(0);
                for (i, (takes, present)) in parts.into_iter().enumerate() {
                    let kept = present || if matches!(fields[i], Field::Spread(_)) { i >= over } else { !any };
                    out.extend(takes.into_iter().filter(|t| kept || !self.stale(&t.read)));
                }
                any
            }
            ExprKind::Call { f, args, .. } => self.applied(f, args, to, at, env, out),
            _ => {
                let mut parts = vec![];
                x.exprs(&mut |e| parts.push(self.one(e, to, false, env)));
                self.combine(parts, out)
            }
        }
    }
    /// `v === k ? old : v` (2026-12-22): the present value, changed only where it is one the program names, so what is
    /// written over is known. The answer: what is put there, and the present value kept elsewhere. `k` is a literal or a
    /// name that is none of the present value: `v === v.trim() ? old : v` names nothing.
    fn swaps<'a>(&mut self, c: &Expr, t: &'a Expr, f: &'a Expr, env: &mut Env<'s>) -> Option<(&'a Expr, &'a Expr)> {
        let ExprKind::Bin { op, l, r } = &c.k else { return None };
        let (put, kept) = match op.as_str() { "===" | "==" => (t, f), "!==" | "!=" => (f, t), _ => return None };
        let ExprKind::Id(n) = &kept.k else { return None };
        let is = |e: &Expr| matches!(&e.k, ExprKind::Id(m) if m == n);
        let named = if is(l) { r } else if is(r) { l } else { return None };
        let mut x: &Expr = named;
        while let ExprKind::Member { o, .. } = &x.k { x = o; }
        if !matches!(named.k, ExprKind::Lit(_)) && (!matches!(x.k, ExprKind::Id(_)) || self.one(named, &[], false, env).1) { return None; }
        self.one(kept, &[], false, env).1.then_some((put, kept))
    }
    fn source(&self, k: String, path: Path, to: &[String], at: bool, out: &mut Vec<Take>) -> bool {
        let read = Read { k, path, epoch: self.epoch, at };
        let now = self.present(std::slice::from_ref(&read));
        out.push(Take { read, to: to.to_vec() });
        now
    }
    fn applied(&mut self, f: &Expr, args: &[Expr], to: &[String], at: bool, env: &mut Env<'s>, out: &mut Vec<Take>) -> bool {
        if let Some(callee) = self.callee(f, env) {
            let given = args.iter().map(|a| self.given(a, env)).collect();
            return self.call(callee, given, to, at, env, out);
        }
        let ExprKind::Member { o, p, .. } = &f.k else {
            let mut parts = vec![self.one(f, to, false, env)];
            if matches!(f.k, ExprKind::Id(_)) { parts.clear(); }
            for a in args { parts.push(self.one(a, to, false, env)); }
            return self.combine(parts, out);
        };
        let item = under(to, "*");
        let (list, now) = self.given(o, env);
        let each: Vec<Read> = list.iter().map(|r| r.part(&["*".into()], true)).collect();
        let whole = |out: &mut Vec<Take>, reads: &[Read], to: &[String], at: bool| out.extend(reads.iter().map(|r| Take { read: r.part(&[], at), to: to.to_vec() }));
        let callback = args.first().and_then(|a| self.callee(a, env));
        match (p.as_str(), callback) {
            ("map" | "flatMap", Some(cb)) => {
                self.call(cb, vec![(each, now), (vec![], false), (list, now)], if p == "map" { &item } else { to }, false, env, out);
                now
            }
            ("reduce" | "reduceRight", Some(cb)) => {
                let (first, begun) = match args.get(1) { Some(i) => self.given(i, env), None => (each.clone(), now) };
                whole(out, &first, to, false);
                self.call(cb, vec![(first, begun), (each, now), (vec![], false), (list, now)], to, false, env, out) || now
            }
            (m, cb) => {
                // what it asks of each item, or does with it, is no part of the answer
                if let Some(cb) = cb {
                    let args = if matches!(m, "sort" | "toSorted") { vec![(each.clone(), now), (each.clone(), now)] } else { vec![(each.clone(), now), (vec![], false), (list.clone(), now)] };
                    self.call(cb, args, &[], false, env, &mut vec![]);
                }
                let rest: Vec<(Vec<Take>, bool)> = args.iter().map(|a| self.one(a, &item, false, env)).collect();
                if let Some(held) = put(m, args) {
                    if let (Some(n), true) = (root_id(o), !held.is_empty()) {
                        let from = args.len() - held.len();
                        let upto = if m == "fill" { 1 } else { args.len() };
                        let from = if m == "fill" { 0 } else { from };
                        let mut reads = vec![];
                        for (takes, _) in &rest[from..upto] { add(&mut reads, takes.iter().map(|t| Read { at: false, ..t.read.clone() })); }
                        env.grow(n, reads);
                    }
                }
                if keeps_items(m) { whole(out, &list, to, at); return now; }
                if gives_item(m) { whole(out, &each, to, at); return now; }
                // an item in the place of another; inserted, it is added
                if m == "with" || m == "toSpliced" && !matches!(args.get(1), Some(Expr { k: ExprKind::Lit(Lit::Num(n)), .. }) if *n == 0.0) {
                    whole(out, &list, to, at);
                    for (takes, _) in rest.into_iter().skip(if m == "with" { 1 } else { 2 }) { out.extend(takes); }
                    return now;
                }
                let mut own = vec![];
                whole(&mut own, &list, to, false);
                self.combine(std::iter::once((own, now)).chain(rest).collect(), out)
            }
        }
    }
    /// The statements of a function that runs here: what its `return`s give, and whether each is computed from the present
    /// value (`None`: it returns nothing).
    fn run(&mut self, ss: &[Stmt], to: &[String], at: bool, env: &mut Env<'s>, out: &mut Vec<Take>) -> Option<bool> {
        let mut answer: Option<bool> = None;
        let join = |answer: &mut Option<bool>, now: Option<bool>| if let Some(n) = now { *answer = Some(answer.unwrap_or(true) && n); };
        for s in ss {
            match &s.k {
                StmtKind::Let { name, e, .. } => {
                    let (reads, now) = self.given(crate::locals::first(e), env);
                    if stmt_await(s) { env.bind(name, vec![], false); } else { env.bind(name, reads, now); }
                }
                StmtKind::Expr(e) => {
                    let (reads, _) = self.given(e, env);
                    if let Some(to) = s.to.as_deref().filter(|_| !stmt_await(s)) { env.grow(to, reads); }
                }
                StmtKind::Return(Some(e)) => { let now = self.value(e, to, at, env, out); join(&mut answer, Some(now)); }
                StmtKind::Throw(e) | StmtKind::Write { e, .. } | StmtKind::Optimistic { e, .. } => { self.one(e, &[], false, env); }
                StmtKind::Sif { c, t, f } => {
                    self.one(c, &[], false, env);
                    for b in [t, f] { let now = self.block(b, None, to, at, env, out); join(&mut answer, now); }
                }
                StmtKind::For { name, e, body } => {
                    let (list, now) = self.given(e, env);
                    let each: Vec<Read> = list.iter().map(|r| r.part(&["*".into()], true)).collect();
                    let mark = out.len();
                    loop {
                        out.truncate(mark);
                        let grown = env.grown.len();
                        let said = self.block(body, Some((name, each.clone(), now)), to, at, env, out);
                        // what a local may hold is bounded (`MANY`), so there is a turn that adds nothing
                        if env.grown.len() == grown { join(&mut answer, said); break; }
                    }
                }
                StmtKind::Try { body, catch_name, handler, fin, .. } => {
                    let now = self.block(body, None, to, at, env, out);
                    join(&mut answer, now);
                    let named = catch_name.as_ref().map(|n| (n, vec![], false));
                    for (b, bound) in [(handler, named), (fin, None)] {
                        if let Some(b) = b { let now = self.block(b, bound, to, at, env, out); join(&mut answer, now); }
                    }
                }
                StmtKind::Return(None) | StmtKind::Action(_) | StmtKind::Refresh(_) | StmtKind::Affects(_) => {}
            }
        }
        answer
    }
    fn block(&mut self, ss: &[Stmt], bound: Option<(&String, Vec<Read>, bool)>, to: &[String], at: bool, env: &mut Env<'s>, out: &mut Vec<Take>) -> Option<bool> {
        self.walks += 1;
        if self.walks > self.most { return None; }
        let mut inside = env.child();
        if let Some((n, reads, now)) = bound { inside.bind(n, reads, now); }
        let said = self.run(ss, to, at, &mut inside, out);
        env.close(inside);
        said
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn read(path: &str) -> Read { Read { k: "s".into(), path: path.chars().map(String::from).collect(), epoch: 0, at: true } }
    /// 2026-12-21: `cur = cur.a` or `cur.b` in a loop names a power of the fields. The list is cut, and says no less.
    /// (`ref/units.ts` holds the same cases.)
    #[test]
    fn what_a_local_holds_is_bounded_and_says_no_less() {
        let all: Vec<Read> = ["a", "b", "aa", "ab", "ba", "bb", "aaa", "aab", "bba"].map(read).to_vec();
        let mut cut = all.clone();
        widen(&mut cut, 4);
        assert!(cut.len() <= 4, "{cut:?}");
        assert!(all.iter().all(|r| cut.iter().any(|c| covers(c, r))));
        // the first key is never lost, and another source or moment is left alone
        assert!(cut.iter().all(|r| !r.path.is_empty()) && !cut.iter().any(|c| covers(c, &read("c"))));
        let other = Read { epoch: 1, ..read("xyz") };
        let mut two = all.clone();
        two.push(other.clone());
        widen(&mut two, 4);
        assert!(two.contains(&other));
        // what is covered is nothing new, so a loop that goes on naming longer paths ends
        assert!(!add(&mut cut, all.iter().map(|r| r.part(&["a".into(), "b".into()], true))));
        // keys the program writes itself are all kept
        let mut flat: Vec<Read> = "abcdefg".chars().map(|c| read(&c.to_string())).collect();
        widen(&mut flat, 4);
        assert_eq!(flat.len(), 7);
    }
    #[test]
    fn what_a_closure_takes_is_bounded_and_says_no_less() {
        let all: Vec<Take> = ["a", "b", "aa", "ab", "ba", "bb", "aa"].iter().map(|to| Take { read: read("n"), to: read(to).path }).collect();
        assert_eq!(once(all.clone(), 9).len(), 6);
        let cut = once(all.clone(), 4);
        assert!(cut.len() <= 4 && all.iter().all(|t| cut.iter().any(|c| t.to.starts_with(&c.to) && covers(&c.read, &t.read))), "{cut:?}");
    }
}
