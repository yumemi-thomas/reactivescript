//! 07 §5a, §5b (2026-12-21): the locals of a body, settled as it is read, so that every check after the parser sees forms
//! it already knows.
//!
//! - **`x = e` of a `let x` of the same body** is a statement that evaluates `e` (`Stmt::to` names the local, for the
//!   emitters). What the local may hold is then every value it is given, so its `let` says so: `LATER ? e0 : e1`, whose
//!   first arm is the value it starts with and whose other arms are the later ones, with the locals those read bound
//!   around them (`((r) => r.id)(…)`). Nothing visits the later arms where they stand; what follows a value does.
//! - **A block that only computes a value** (`const`, `if … return`, `return`) is that value: an application and
//!   conditionals. A fn's body, and an arrow that names its steps as a fn does (`x = e` and then the result), read so.
//! `ref/src/locals.ts` is the same code.

use std::collections::{HashMap, HashSet};

use indexmap::IndexSet;

use crate::ast::*;
use crate::visit::free_names;

/// The methods that run the closure they are given before they answer.
pub(crate) const RUNS: [&str; 14] = ["every", "filter", "find", "findIndex", "findLast", "findLastIndex", "flatMap", "forEach", "map", "reduce", "reduceRight", "some", "sort", "toSorted"];
/// AC-1: a run suspends only at a statement-level `await` (`await e`, `let v = await e`, either with a `catch`).
pub fn stmt_await(s: &Stmt) -> bool {
    let e = match &s.k {
        StmtKind::Let { e, .. } | StmtKind::Expr(e) => e,
        _ => return false,
    };
    match &e.k {
        ExprKind::Await { .. } => true,
        ExprKind::Catch { e, .. } => matches!(e.k, ExprKind::Await { .. }),
        _ => false,
    }
}
/// The name a field or index path starts at.
pub fn root_id(e: &Expr) -> Option<&str> {
    match &e.k { ExprKind::Id(n) => Some(n), ExprKind::Member { o, .. } | ExprKind::Index { o, .. } => root_id(o), _ => None }
}
pub fn lit_key(e: &Expr) -> String {
    match &e.k {
        ExprKind::Lit(Lit::Str(s)) => s.clone(),
        _ => "*".into(),
    }
}

/// The condition of a `let`'s value whose later arms are what the local is given afterwards.
pub const LATER: &str = "·later";
/// How many assignments one body may make: each arm repeats the locals it reads.
const MAX_ASSIGNMENTS: usize = 24;

/// The value a `let` starts with.
pub fn first(e: &Expr) -> &Expr {
    match &e.k {
        ExprKind::If { c, t, .. } if matches!(&c.k, ExprKind::Lit(Lit::Str(s)) if s == LATER) => t,
        _ => e,
    }
}
fn mk(k: ExprKind) -> Expr { Expr::new(k, Span::NONE) }
fn apply(name: &str, ty: Option<String>, e: Expr, body: Expr, span: Span) -> Expr {
    let f = ExprKind::Fn { params: vec![name.to_string()], rest: false, optional_from: None, body: Box::new(body), stmts: None, ptypes: vec![ty], ret: None };
    Expr::new(ExprKind::Call { f: Box::new(Expr::new(f, span)), args: vec![e], targs: None, opt: false }, span)
}

/// Whether `e` waits (an `await` in a closure is the closure's).
fn waits(e: &Expr) -> bool {
    match &e.k {
        ExprKind::Await { .. } => true,
        ExprKind::Fn { .. } | ExprKind::ServerFn { .. } => false,
        _ => {
            let mut hit = false;
            e.exprs(&mut |x| hit |= waits(x));
            hit
        }
    }
}
/// A function is written here: what a local may hold is then a closure, which the checks place where it is written.
fn written_fn(e: &Expr) -> bool {
    match &e.k {
        ExprKind::Fn { .. } | ExprKind::ServerFn { .. } => true,
        // what a call answers is followed by the checks; its arguments are not what the local holds
        ExprKind::Call { f, args, .. } => matches!(f.k, ExprKind::Fn { .. }) && (args.iter().any(written_fn) || matches!(&f.k, ExprKind::Fn { body, .. } if written_fn(body))),
        ExprKind::If { t, f, .. } => written_fn(t) || written_fn(f),
        ExprKind::Bin { op, l, r } => matches!(op.as_str(), "??" | "||" | "&&") && (written_fn(l) || written_fn(r)),
        ExprKind::Arr(_) | ExprKind::Rec(_) | ExprKind::Spread(_) | ExprKind::Catch { .. } => {
            let mut hit = false;
            e.exprs(&mut |x| hit |= written_fn(x));
            hit
        }
        _ => false,
    }
}

/// What is wrong, and where (`None`: the assignment itself).
pub enum Bad {
    /// `x = e` where `x` is a `const`
    Const(String, usize),
    /// `x = () => …`
    Fn(String, usize),
    Many(usize),
}

#[derive(Clone, Copy)]
enum Bound { Let(usize), For(usize), Catch }
struct Walk<'a> {
    consts: &'a HashSet<usize>,
    at: &'a HashMap<usize, usize>,
    /// the names in scope of this body, the innermost last
    frames: Vec<(String, Bound)>,
    lets: Vec<Expr>,
    let_key: Vec<(usize, String)>,
    loops: Vec<Expr>,
    /// (the local's `let`, the frames in scope at the assignment, the value)
    given: Vec<(usize, Vec<(String, Bound)>, Expr)>,
    unbound: Vec<(String, usize)>,
    bad: Option<Bad>,
}
impl Walk<'_> {
    fn block(&mut self, ss: &[Stmt]) {
        let mark = self.frames.len();
        for s in ss {
            match &s.k {
                StmtKind::Let { name, e, .. } => {
                    self.lets.push(e.clone());
                    self.let_key.push((s.span.start as usize, name.clone()));
                    self.frames.push((name.clone(), Bound::Let(self.lets.len() - 1)));
                }
                StmtKind::Expr(e) => if let Some(to) = &s.to {
                    let at = self.at.get(&(s.span.start as usize)).copied().unwrap_or(s.span.start as usize);
                    match self.frames.iter().rev().find(|f| f.0 == **to).map(|f| f.1) {
                        Some(Bound::Let(i)) => {
                            let bad = if self.consts.contains(&self.let_key[i].0) { Some(Bad::Const(to.to_string(), at)) }
                                else if written_fn(e) || written_fn(&self.lets[i]) { Some(Bad::Fn(to.to_string(), at)) }
                                else if self.given.len() >= MAX_ASSIGNMENTS { Some(Bad::Many(at)) }
                                else { None };
                            if self.bad.is_none() { self.bad = bad; }
                            self.given.push((i, self.frames.clone(), e.clone()));
                        }
                        Some(_) => { if self.bad.is_none() { self.bad = Some(Bad::Const(to.to_string(), at)); } }
                        None => {
                            self.unbound.push((to.to_string(), at));
                        }
                    }
                },
                StmtKind::Sif { t, f, .. } => { self.block(t); self.block(f); }
                StmtKind::For { name, e, body } => {
                    self.loops.push(e.clone());
                    self.frames.push((name.clone(), Bound::For(self.loops.len() - 1)));
                    self.block(body);
                    self.frames.pop();
                }
                StmtKind::Try { body, catch_name, handler, fin, .. } => {
                    self.block(body);
                    if let Some(h) = handler {
                        let n = self.frames.len();
                        if let Some(c) = catch_name { self.frames.push((c.clone(), Bound::Catch)); }
                        self.block(h);
                        self.frames.truncate(n);
                    }
                    if let Some(f) = fin { self.block(f); }
                }
                _ => {}
            }
        }
        self.frames.truncate(mark);
    }
    /// What the local of `let` number `i` is given after it starts, read where the `let` stands.
    fn arms(&self, i: usize, memo: &mut HashMap<usize, Vec<Expr>>) -> Vec<Expr> {
        if let Some(a) = memo.get(&i) { return a.clone(); }
        let mut out = vec![];
        for (to, frames, e) in &self.given {
            if *to != i { continue; }
            let d = frames.iter().position(|f| matches!(f.1, Bound::Let(j) if j == i)).unwrap();
            // the answer of a server, or of anything waited for, is new data
            let mut body = if waits(e) { mk(ExprKind::Lit(Lit::Undefined)) } else { e.clone() };
            for (j, (name, b)) in frames.iter().enumerate().skip(d).rev() {
                // a name bound twice: the inner one is what the assignment reads
                let mut free = IndexSet::new();
                free_names(&body, &HashSet::new(), &mut free);
                if !free.contains(name) { continue; }
                let v = match b {
                    Bound::Let(k) if j == d => clean(&self.lets[*k]),
                    Bound::Let(k) => self.held(*k, memo),
                    Bound::For(k) => mk(ExprKind::Index { o: Box::new(clean(&self.loops[*k])), i: Box::new(mk(ExprKind::Lit(Lit::Num(0.0)))), opt: false }),
                    Bound::Catch => mk(ExprKind::Lit(Lit::Undefined)),
                };
                body = apply(name, None, v, body, Span::NONE);
            }
            out.push(body);
        }
        memo.insert(i, out.clone());
        out
    }
    /// Every value the local of `let` number `i` may hold.
    fn held(&self, i: usize, memo: &mut HashMap<usize, Vec<Expr>>) -> Expr {
        joined(clean(&self.lets[i]), self.arms(i, memo))
    }
}
fn clean(e: &Expr) -> Expr { if waits(e) { mk(ExprKind::Lit(Lit::Undefined)) } else { e.clone() } }
fn joined(e: Expr, arms: Vec<Expr>) -> Expr {
    let span = e.span;
    let Some(rest) = arms.into_iter().reduce(|f, t| mk(ExprKind::If { c: Box::new(marker()), t: Box::new(t), f: Box::new(f) })) else { return e };
    Expr::new(ExprKind::If { c: Box::new(marker()), t: Box::new(e), f: Box::new(rest) }, span)
}
fn marker() -> Expr { mk(ExprKind::Lit(Lit::Str(LATER.into()))) }

/// Settles a body's assignments. Answers the names it assigns that no `let` of it declares, and where.
pub fn settle(ss: &mut Vec<Stmt>, consts: &HashSet<usize>, at: &HashMap<usize, usize>) -> Result<Vec<(String, usize)>, Bad> {
    if at.is_empty() { return Ok(vec![]); }
    let mut w = Walk { consts, at, frames: vec![], lets: vec![], let_key: vec![], loops: vec![], given: vec![], unbound: vec![], bad: None };
    w.block(ss);
    if let Some(b) = w.bad { return Err(b); }
    if !w.given.is_empty() {
        let (mut memo, mut all) = (HashMap::new(), HashMap::new());
        for i in w.given.iter().map(|g| g.0).collect::<HashSet<_>>() {
            all.insert(w.let_key[i].clone(), joined(w.lets[i].clone(), w.arms(i, &mut memo)));
        }
        put(ss, &mut all);
    }
    Ok(w.unbound)
}
fn put(ss: &mut Vec<Stmt>, all: &mut HashMap<(usize, String), Expr>) {
    let mut asked = vec![];
    for (i, s) in ss.iter_mut().enumerate() {
        let at = s.span.start as usize;
        match &mut s.k {
            StmtKind::Let { name, e, .. } => if let Some(mut v) = all.remove(&(at, name.clone())) {
                // `let r = await f()` of a local that changes: bound, then assigned what it waits for (`waited`)
                if let (true, ExprKind::If { t, .. }) = (waits(e), &mut v.k) {
                    **t = mk(ExprKind::Lit(Lit::Undefined));
                    asked.push((i, Stmt { k: StmtKind::Expr(e.clone()), to: Some(name.as_str().into()), span: s.span, line: s.line }));
                }
                *e = v;
            },
            StmtKind::Sif { t, f, .. } => { put(t, all); put(f, all); }
            StmtKind::For { body, .. } => put(body, all),
            StmtKind::Try { body, handler, fin, .. } => {
                put(body, all);
                if let Some(h) = handler { put(h, all); }
                if let Some(f) = fin { put(f, all); }
            }
            _ => {}
        }
    }
    for (i, s) in asked.into_iter().rev() { ss.insert(i + 1, s); }
}
/// The one written `let x = await …`, of a local that changes: the statement after `ss[i]` holds what it waits for.
pub fn waited(ss: &[Stmt], i: usize) -> bool {
    matches!(&ss[i].k, StmtKind::Let { e, .. } if !std::ptr::eq(first(e), e) && first(e).span.is_none())
        && ss.get(i + 1).is_some_and(|n| n.to.is_some() && n.span == ss[i].span)
}

/// Every way through `ss` ends in an answer.
fn answers(ss: &[Stmt]) -> bool {
    match ss.last().map(|s| &s.k) {
        Some(StmtKind::Return(Some(_))) => true,
        Some(StmtKind::Sif { t, f, .. }) => answers(t) && answers(f),
        _ => false,
    }
}
/// From the start of `s` to the end of what follows it: the source of the value a block makes of the two.
fn through(s: &Stmt, rest: &[&Expr]) -> Span {
    Span { end: rest.iter().map(|e| e.span.end).fold(s.span.end, u32::max), ..s.span }
}
/// The value `ss` computes and answers, if it does only that. `tail`: a last expression is the answer, as in a fn's body.
pub fn value_of(ss: &[Stmt], tail: bool) -> Option<Expr> {
    let (s, rest) = ss.split_first()?;
    match &s.k {
        StmtKind::Let { name, e, ty } if !waits(e) && std::ptr::eq(first(e), e) => {
            let body = value_of(rest, tail)?;
            let at = through(s, &[&body]);
            Some(apply(name, ty.clone(), e.clone(), body, at))
        }
        StmtKind::Expr(e) if !waits(e) => match &s.to {
            Some(name) => {
                let body = value_of(rest, tail)?;
                let at = through(s, &[&body]);
                Some(apply(name, None, e.clone(), body, at))
            }
            None => (tail && rest.is_empty()).then(|| e.clone()),
        },
        StmtKind::Return(Some(e)) if rest.is_empty() && !waits(e) => Some(e.clone()),
        StmtKind::Sif { c, t, f } if !waits(c) => {
            let (a, b) = match (answers(t), answers(f)) {
                (true, true) if rest.is_empty() => (value_of(t, false)?, value_of(f, false)?),
                (true, false) => (value_of(t, false)?, value_of(&[f, rest].concat(), tail)?),
                (false, true) => (value_of(&[t, rest].concat(), tail)?, value_of(f, false)?),
                _ => return None,
            };
            let at = through(s, &[&a, &b]);
            Some(Expr::new(ExprKind::If { c: Box::new(c.clone()), t: Box::new(a), f: Box::new(b) }, at))
        }
        _ => None,
    }
}
/// How deep `value_of` nests what it answers.
pub fn steps(ss: &[Stmt]) -> usize {
    ss.iter().map(|s| 1 + s.blocks().into_iter().map(steps).max().unwrap_or(0)).sum()
}
