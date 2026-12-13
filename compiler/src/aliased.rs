//! 06 ST-2d (Simplify S1, 2026-12-11): ALIASED_STATE. A source's list or record is one store for life, written in place,
//! as in Solid; a write that keeps another source's whole list or record (`past := p => [...p, todos]`, `todos := snap`,
//! `todos := past[i]`) puts one object under two names, and where a later write would show through the other name the
//! keep is refused and the same write is printed with a copy built from the type. What the checker reads for it: the
//! places a written value keeps (`keeps`), the shape of a source (`Shape`: its declared type, its first value, its
//! writes), where two paths may meet (`meets`), and the copy (`copy_text`); `aliased_state` decides. ref/src/aliased.ts.
//!
//! A child of `check` (it reads the checker's own tables); nothing else of the crate names it.
use super::*;
use crate::parse::members;

/// A step of a path: an index (`[i]`, any) or a field.
#[derive(Clone, Debug, PartialEq)]
pub enum Step {
    Idx,
    Field(String),
}

/// What a value is made of, as far as the program says: a scalar or an object Solid does not wrap (`Leaf`), a list, a
/// record (its fields, as far as known), one that may be null or undefined (`Opt`), or nothing known (`Unknown`).
#[derive(Clone, Debug, PartialEq)]
pub enum Shape {
    Leaf,
    Unknown,
    List(Box<Shape>),
    Rec(Vec<(String, Shape)>),
    Opt(Box<Shape>),
}

pub fn steps_of(path: &[PathSeg]) -> Vec<Step> {
    path.iter().map(|p| match p { PathSeg::Name(n) => Step::Field(n.clone()), PathSeg::Expr(_) => Step::Idx }).collect()
}

/// `a`, `a.b`, `a[i]`, `a.b[i].c`: the name it starts from and its steps.
pub fn chain(e: &Expr) -> Option<(&str, Vec<Step>)> {
    match &e.k {
        ExprKind::Id(n) => Some((n.as_str(), vec![])),
        ExprKind::Member { o, p, .. } => {
            let (n, mut s) = chain(o)?;
            s.push(Step::Field(p.clone()));
            Some((n, s))
        }
        ExprKind::Index { o, .. } => {
            let (n, mut s) = chain(o)?;
            s.push(Step::Idx);
            Some((n, s))
        }
        _ => None,
    }
}

/// A place a written value keeps what an expression names as it is: the value itself (`top`), an item of a list
/// literal, a field of a record literal, either arm of `?:`, an operand of `??` and `||`, the right of `&&`; the items of
/// a list it spreads (`[...xs]`) or answers from `filter`, `slice`, `toReversed`, `toSorted` (`Items`: a row is shared by
/// design, a list among them is kept whole); the fields a record literal spreads from another (`{ ...r }`: `Fields`, those
/// it does not set after the spread); and what a `map`'s callback answers of each item (`xs.map((r) => ({ ...r }))`).
/// `src`: the name in the write's own scope the keep starts at (a callback's parameter read as its list's item), `more`
/// the steps after it; `x`: the text the copy is made of, and replaces; `paren`: a conditional copy is wrapped there;
/// `depth`: the copy's own parameters are named from it on (`r`, `r2`, …), past the callbacks' names around it.
#[derive(Clone, Debug, PartialEq)]
pub enum KeepKind {
    Value,
    Items,
    Fields(Vec<String>),
}
pub struct Keep<'a> {
    pub x: &'a Expr,
    pub src: &'a Expr,
    pub more: Vec<Step>,
    pub top: bool,
    pub paren: bool,
    pub kind: KeepKind,
    pub depth: usize,
    /// an index lies between the written value's top and the keep (an item of a list literal, a `map`'s answer): what
    /// it puts there is a row of the target
    pub row: bool,
}
type Binds<'a> = Vec<(&'a str, &'a Expr, Vec<Step>)>;
fn param_name(d: usize) -> String {
    if d == 0 { "r".to_string() } else { format!("r{}", d + 1) }
}
/// A chain read where it starts: a callback's parameter is its list's item.
fn resolve<'a>(e: &'a Expr, binds: &Binds<'a>) -> Option<(&'a Expr, Vec<Step>)> {
    let (n, st) = chain(e)?;
    if let Some((_, src, more)) = binds.iter().rev().find(|b| b.0 == n) {
        let mut m = more.clone();
        m.extend(st);
        return Some((src, m));
    }
    Some((e, vec![]))
}
/// The list whose items a value holds as they are: the list itself, or what `filter`, `slice`, `toReversed`, `toSorted` answer of it.
fn items_of<'a>(e: &'a Expr, binds: &Binds<'a>) -> Option<(&'a Expr, Vec<Step>)> {
    match &e.k {
        ExprKind::Call { f, .. } => match &f.k {
            ExprKind::Member { o, p, .. } if matches!(p.as_str(), "filter" | "slice" | "toReversed" | "toSorted") => items_of(o, binds),
            _ => None,
        },
        _ => resolve(e, binds),
    }
}
pub fn keeps<'a>(e: &'a Expr, top: bool, paren: bool, out: &mut Vec<Keep<'a>>) {
    keeps_in(e, top, paren, false, &vec![], out);
}
fn keeps_in<'a>(e: &'a Expr, top: bool, paren: bool, row: bool, binds: &Binds<'a>, out: &mut Vec<Keep<'a>>) {
    let mut depth = binds.len();
    while binds.iter().any(|b| b.0 == param_name(depth)) {
        depth += 1;
    }
    match &e.k {
        ExprKind::Id(_) | ExprKind::Member { .. } | ExprKind::Index { .. } => {
            if let Some((src, more)) = resolve(e, binds) {
                out.push(Keep { x: e, src, more, top, paren, kind: KeepKind::Value, depth, row });
            }
        }
        ExprKind::Arr(xs) => {
            for x in xs {
                match &x.k {
                    ExprKind::Spread(inner) => {
                        if let Some((src, mut more)) = items_of(inner, binds) {
                            more.push(Step::Idx);
                            out.push(Keep { x: inner, src, more, top: false, paren: false, kind: KeepKind::Items, depth, row: true });
                        }
                    }
                    _ => keeps_in(x, false, false, true, binds, out),
                }
            }
        }
        ExprKind::Rec(fs) => {
            for (i, f) in fs.iter().enumerate() {
                match f {
                    Field::Kv { v, .. } => keeps_in(v, false, false, row, binds, out),
                    Field::Spread(inner) => {
                        if let Some((src, more)) = resolve(inner, binds) {
                            let after: Vec<String> = fs[i + 1..].iter().filter_map(|f| if let Field::Kv { key, .. } = f { Some(key.clone()) } else { None }).collect();
                            out.push(Keep { x: inner, src, more, top: false, paren: false, kind: KeepKind::Fields(after), depth, row });
                        }
                    }
                }
            }
        }
        // (the arm a null test leaves to the null it tested holds no list or record: `x == null ? x : copy`, the copy printed
        // for a nullable source, keeps only the copy)
        ExprKind::If { c, t, f } => {
            let (null_t, null_f) = null_arms(c, t, f);
            if !null_t {
                keeps_in(t, top, false, row, binds, out);
            }
            if !null_f {
                keeps_in(f, top, false, row, binds, out);
            }
        }
        ExprKind::Bin { op, l, r } if op == "??" || op == "||" => {
            keeps_in(l, top, true, row, binds, out);
            keeps_in(r, top, true, row, binds, out);
        }
        ExprKind::Bin { op, r, .. } if op == "&&" => keeps_in(r, top, true, row, binds, out),
        ExprKind::Peek(x) | ExprKind::Latest(x) => keeps_in(x, top, false, row, binds, out),
        ExprKind::Call { f, args, .. } => {
            let ExprKind::Member { o, p, .. } = &f.k else { return };
            if matches!(p.as_str(), "filter" | "slice" | "toReversed" | "toSorted") {
                if let Some((src, mut more)) = items_of(o, binds) {
                    more.push(Step::Idx);
                    out.push(Keep { x: e, src, more, top: false, paren: false, kind: KeepKind::Items, depth, row: true });
                }
            } else if p == "map" {
                if let (Some((src, mut more)), Some(Expr { k: ExprKind::Fn { params, body, stmts: None, .. }, .. })) = (items_of(o, binds), args.first()) {
                    if let Some(pn) = params.first() {
                        more.push(Step::Idx);
                        let mut b2 = binds.clone();
                        b2.push((pn.as_str(), src, more));
                        keeps_in(body, false, false, true, &b2, out);
                    }
                }
            }
        }
        _ => {}
    }
}

/// Which arms of `c ? t : f` are the null `c` tested: `x == null ? x : …`, `x != null ? … : x` (`===`, `!==`, `undefined` too).
fn null_arms(c: &Expr, t: &Expr, f: &Expr) -> (bool, bool) {
    let ExprKind::Bin { op, l, r } = &c.k else { return (false, false) };
    let nil = |e: &Expr| matches!(e.k, ExprKind::Lit(Lit::Null | Lit::Undefined));
    let x = if nil(r) { l } else if nil(l) { r } else { return (false, false) };
    let Some(cx) = chain(x).filter(|c| !c.1.contains(&Step::Idx)) else { return (false, false) };
    let same = |e: &Expr| chain(e).is_some_and(|ce| ce == cx);
    match op.as_str() {
        "==" | "===" => (same(t), false),
        "!=" | "!==" => (false, same(f)),
        _ => (false, false),
    }
}

/// What a write puts: an updater's answer (`p => …`, its parameter), or the value.
pub fn written(e: &Expr) -> (&Expr, &[String]) {
    match &e.k {
        ExprKind::Fn { params, body, stmts: None, .. } if params.len() == 1 => (body, params),
        _ => (e, &[]),
    }
}

/// A type's shape, as written: aliases the module declares (`types`) are followed.
pub fn shape_of_type(t: &str, types: &HashMap<String, String>, depth: usize) -> Shape {
    if depth > 12 {
        return Shape::Unknown;
    }
    let all: Vec<String> = split_top(ty_clean(t), "|").iter().map(|m| ty_clean(m).to_string()).collect();
    let nullish = all.iter().any(|m| m == "null" || m == "undefined");
    let rest: Vec<&String> = all.iter().filter(|m| *m != "null" && *m != "undefined").collect();
    let inner = match rest.as_slice() {
        [] => Shape::Leaf,
        [m] => one_type(m, types, depth),
        _ => {
            if rest.iter().all(|m| ty_scalar(m)) {
                Shape::Leaf
            } else {
                Shape::Unknown
            }
        }
    };
    if nullish && structured(&inner) {
        Shape::Opt(Box::new(inner))
    } else {
        inner
    }
}
const UNWRAPPED: [&str; 12] = ["Date", "Map", "Set", "WeakMap", "WeakSet", "RegExp", "Promise", "Error", "File", "Blob", "URL", "Function"];
fn one_type(m: &str, types: &HashMap<String, String>, depth: usize) -> Shape {
    if ty_scalar(m) {
        return Shape::Leaf;
    }
    if let Some(e) = m.strip_suffix("[]") {
        return Shape::List(Box::new(shape_of_type(e, types, depth + 1)));
    }
    for w in ["Array<", "ReadonlyArray<"] {
        if let Some(r) = m.strip_prefix(w) {
            if let Some(e) = r.strip_suffix('>') {
                return Shape::List(Box::new(shape_of_type(e, types, depth + 1)));
            }
        }
    }
    if m.starts_with('{') && m.ends_with('}') && m.len() >= 2 {
        let mut fs = vec![];
        for f in members(&m[1..m.len() - 1]) {
            let Some(i) = f.find(':') else { return Shape::Unknown };
            let k = f[..i].trim();
            let k = k.strip_prefix("readonly ").map(str::trim).unwrap_or(k);
            if k.starts_with('[') {
                return Shape::Unknown; // an index signature: no fields known
            }
            if k.contains('(') || k.contains('<') {
                continue; // a method
            }
            let (k, opt) = match k.strip_suffix('?') {
                Some(k) => (k.trim(), true),
                None => (k, false),
            };
            let k = k.trim_matches(|c| c == '"' || c == '\'');
            let s = shape_of_type(&f[i + 1..], types, depth + 1);
            fs.push((k.to_string(), if opt && structured(&s) && !matches!(s, Shape::Opt(_)) { Shape::Opt(Box::new(s)) } else { s }));
        }
        return Shape::Rec(fs);
    }
    if m.starts_with('(') || m.contains("=>") {
        return Shape::Leaf; // a function
    }
    if m.starts_with('[') {
        return Shape::List(Box::new(Shape::Unknown)); // a tuple
    }
    if m.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '$') {
        if let Some(t) = types.get(m) {
            return shape_of_type(t, types, depth + 1);
        }
        if UNWRAPPED.contains(&m) {
            return Shape::Leaf;
        }
    }
    Shape::Unknown
}

/// A value's shape, as a literal says it (a source's first value, what a write puts).
pub fn shape_of_value(e: &Expr) -> Shape {
    match &e.k {
        ExprKind::Arr(xs) => Shape::List(Box::new(match xs.iter().find(|x| !matches!(x.k, ExprKind::Spread(_))) {
            Some(x) => shape_of_value(x),
            None => Shape::Unknown,
        })),
        ExprKind::Rec(fs) => Shape::Rec(fs.iter().filter_map(|f| if let Field::Kv { key, v } = f { Some((key.clone(), shape_of_value(v))) } else { None }).collect()),
        ExprKind::Lit(crate::ast::Lit::Null | crate::ast::Lit::Undefined) => Shape::Unknown,
        ExprKind::Lit(_) | ExprKind::Tpl(_) | ExprKind::Un { .. } => Shape::Leaf,
        ExprKind::Bin { op, .. } if !matches!(op.as_str(), "??" | "||" | "&&") => Shape::Leaf,
        ExprKind::Call { make: true, .. } => Shape::Leaf,
        _ => Shape::Unknown,
    }
}

pub fn structured(s: &Shape) -> bool {
    match s {
        Shape::List(_) | Shape::Rec(_) => true,
        Shape::Opt(x) => structured(x),
        _ => false,
    }
}

/// What both say, the first where they differ.
pub fn merge(a: Shape, b: Shape) -> Shape {
    match (a, b) {
        (Shape::Unknown, b) => b,
        (a, Shape::Unknown) => a,
        (Shape::Opt(x), Shape::Opt(y)) => Shape::Opt(Box::new(merge(*x, *y))),
        (Shape::Opt(x), y) | (y, Shape::Opt(x)) => Shape::Opt(Box::new(merge(*x, y))),
        (Shape::List(x), Shape::List(y)) => Shape::List(Box::new(merge(*x, *y))),
        (Shape::Rec(mut f), Shape::Rec(g)) => {
            for (k, s) in g {
                match f.iter_mut().find(|x| x.0 == k) {
                    Some(x) => x.1 = merge(std::mem::replace(&mut x.1, Shape::Unknown), s),
                    None => f.push((k, s)),
                }
            }
            Shape::Rec(f)
        }
        (a, _) => a,
    }
}

/// What a write along `steps` says of the shape: the containers it goes through, and what it puts at its end.
pub fn add_write(s: &mut Shape, steps: &[Step], value: Shape) {
    let Some((first, rest)) = steps.split_first() else {
        *s = merge(std::mem::replace(s, Shape::Unknown), value);
        return;
    };
    if let Shape::Opt(x) = s {
        return add_write(x, steps, value);
    }
    match first {
        Step::Idx => {
            if *s == Shape::Unknown {
                *s = Shape::List(Box::new(Shape::Unknown));
            }
            if let Shape::List(x) = s {
                add_write(x, rest, value);
            }
        }
        Step::Field(f) => {
            if *s == Shape::Unknown {
                *s = Shape::Rec(vec![]);
            }
            if let Shape::Rec(fs) = s {
                if !fs.iter().any(|x| &x.0 == f) {
                    fs.push((f.clone(), Shape::Unknown));
                }
                let x = fs.iter_mut().find(|x| &x.0 == f).unwrap();
                add_write(&mut x.1, rest, value);
            }
        }
    }
}

/// The shape one path below.
pub fn step(s: &Shape, steps: &[Step]) -> Shape {
    let Some((first, rest)) = steps.split_first() else { return s.clone() };
    match (s, first) {
        (Shape::Opt(x), _) => step(x, steps),
        (Shape::List(x), Step::Idx) => step(x, rest),
        (Shape::Rec(fs), Step::Field(f)) => fs.iter().find(|x| &x.0 == f).map_or(Shape::Unknown, |x| step(&x.1, rest)),
        _ => Shape::Unknown,
    }
}

/// Whether two paths may name the same place, as far as one goes: an index may be any.
pub fn meets(a: &[Step], b: &[Step]) -> bool {
    a.iter().zip(b).all(|p| match p {
        (Step::Field(x), Step::Field(y)) => x == y,
        _ => true,
    })
}

pub fn path_text(name: &str, steps: &[Step]) -> String {
    let mut s = name.to_string();
    for p in steps {
        match p {
            Step::Idx => s.push_str("[…]"),
            Step::Field(f) => {
                s.push('.');
                s.push_str(f);
            }
        }
    }
    s
}

fn ident(f: &str) -> bool {
    !f.is_empty() && f.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '$') && !f.chars().next().unwrap().is_ascii_digit()
}
#[derive(PartialEq)]
enum Form {
    Same,
    Obj,
    Cond,
    Other,
}
fn copy_of(x: &str, s: &Shape, depth: usize) -> (String, Form) {
    match s {
        Shape::Leaf | Shape::Unknown => (x.to_string(), Form::Same),
        Shape::List(item) => {
            let p = if depth == 0 { "r".to_string() } else { format!("r{}", depth + 1) };
            match copy_of(&p, item, depth + 1) {
                (_, Form::Same) => (format!("[...{x}]"), Form::Other),
                (c, Form::Obj) => (format!("{x}.map(({p}) => ({c}))"), Form::Other),
                (c, _) => (format!("{x}.map(({p}) => {c})"), Form::Other),
            }
        }
        Shape::Rec(fs) => {
            let mut parts = vec![format!("...{x}")];
            for (f, fs) in fs {
                let at = if ident(f) { format!("{x}.{f}") } else { format!("{x}[\"{f}\"]") };
                let (c, form) = copy_of(&at, fs, depth);
                if form != Form::Same {
                    parts.push(format!("{}: {c}", if ident(f) { f.clone() } else { format!("\"{f}\"") }));
                }
            }
            (format!("{{ {} }}", parts.join(", ")), Form::Obj)
        }
        Shape::Opt(inner) => match copy_of(x, inner, depth) {
            (_, Form::Same) => (x.to_string(), Form::Same),
            (c, Form::Cond) => (format!("{x} == null ? {x} : ({c})"), Form::Cond),
            (c, _) => (format!("{x} == null ? {x} : {c}"), Form::Cond),
        },
    }
}
/// The copy of `x` (its text) a write keeps in its place: as deep as the shape goes, each list mapped, each record
/// spread. None: nothing to copy (a scalar, a shape not known).
pub fn copy_text(x: &str, s: &Shape, paren: bool) -> Option<String> {
    copy_text_at(x, s, paren, 0)
}
pub fn copy_text_at(x: &str, s: &Shape, paren: bool, depth: usize) -> Option<String> {
    match copy_of(x, s, depth) {
        (_, Form::Same) => None,
        (c, Form::Cond) if paren => Some(format!("({c})")),
        (c, _) => Some(c),
    }
}

/// A `let` local read after a statement of the same body writes `src` where `hits` says the write shows: that write's
/// target (W: the first). A statement other than a plain write that both writes it and reads the local counts (a loop).
pub fn read_after_write<'a>(ss: &'a [Stmt], local: &str, src: &str, hits: &dyn Fn(&[PathSeg]) -> bool) -> Option<(&'a Target, &'a Stmt)> {
    let mentions = |n: Node| any_node(n, &|m| matches!(m, Node::E(Expr { k: ExprKind::Id(x) | ExprKind::Pre { name: x, .. }, .. }) if x == local));
    fn writes<'a>(s: &'a Stmt, src: &str, hits: &dyn Fn(&[PathSeg]) -> bool) -> Option<(&'a Target, &'a Stmt)> {
        let mut found: Option<(&'a Target, &'a Stmt)> = None;
        fn walk<'a>(ss: &'a [Stmt], src: &str, hits: &dyn Fn(&[PathSeg]) -> bool, found: &mut Option<(&'a Target, &'a Stmt)>) {
            for s in ss {
                if found.is_some() {
                    return;
                }
                match &s.k {
                    StmtKind::Write { target, .. } | StmtKind::Optimistic { target, .. } => {
                        if !target.is_ctx() && target.name == src && hits(&target.path) {
                            *found = Some((target, s));
                        }
                    }
                    StmtKind::Action(b) => walk(b, src, hits, found),
                    StmtKind::Sif { t, f, .. } => {
                        walk(t, src, hits, found);
                        walk(f, src, hits, found);
                    }
                    StmtKind::For { body, .. } => walk(body, src, hits, found),
                    StmtKind::Try { body, handler, fin, .. } => {
                        walk(body, src, hits, found);
                        if let Some(h) = handler {
                            walk(h, src, hits, found);
                        }
                        if let Some(f) = fin {
                            walk(f, src, hits, found);
                        }
                    }
                    _ => {}
                }
            }
        }
        walk(std::slice::from_ref(s), src, hits, &mut found);
        found
    }
    // (an `if`'s test is read before either branch runs, and each branch after what came before it: the read in
    // `let was = active; if (was …) { active := … }` is no read after the write)
    type Found<'a> = Option<(&'a Target, &'a Stmt)>;
    fn scan<'a>(ss: &'a [Stmt], after: &mut Found<'a>, mentions: &dyn Fn(Node) -> bool, src: &str, hits: &dyn Fn(&[PathSeg]) -> bool, writes: &dyn Fn(&'a Stmt, &str, &dyn Fn(&[PathSeg]) -> bool) -> Found<'a>) -> Found<'a> {
        for s in ss {
            if let StmtKind::Sif { c, t, f } = &s.k {
                if after.is_some() && mentions(Node::E(c)) {
                    return *after;
                }
                let (mut a1, mut a2) = (*after, *after);
                if let Some(r) = scan(t, &mut a1, mentions, src, hits, writes).or_else(|| scan(f, &mut a2, mentions, src, hits, writes)) {
                    return Some(r);
                }
                *after = after.or(a1).or(a2);
                continue;
            }
            let reads = mentions(Node::S(s));
            if reads && after.is_some() {
                return *after;
            }
            if let Some(w) = writes(s, src, hits) {
                if reads && !matches!(s.k, StmtKind::Write { .. } | StmtKind::Optimistic { .. }) {
                    return Some(w);
                }
                *after = after.or(Some(w));
            }
        }
        None
    }
    scan(ss, &mut None, &mentions, src, hits, &writes)
}

/// The text `whole` (of the node spanning `at..`) with the part `part` (at its offsets) replaced.
/// The fix printed as "write `NEW` in place of `OLD` (line n)" is pasted at OLD's first occurrence from line n, as a word
/// (compiler/test/paste-apply.mjs `copy`): where `src[a..b]` is not that first occurrence (`if (bk != null) { xs := bk }`),
/// OLD takes in the words before it until it is (`xs := bk`). Answers (NEW, OLD).
pub fn unambiguous(src: &str, line: i64, mut a: usize, b: usize, new: &str) -> (String, String) {
    let s = src.as_bytes();
    let word = |c: u8| c.is_ascii_alphanumeric() || c == b'_' || c == b'$' || c == b'.';
    let from = if line <= 1 { 0 } else { src.match_indices('\n').nth(line as usize - 2).map_or(0, |(i, _)| i + 1) };
    let first = |a: usize| -> Option<usize> {
        let old = &src[a..b];
        let ends_word = old.as_bytes().last().is_some_and(|&c| c.is_ascii_alphanumeric() || c == b'_' || c == b'$');
        let mut i = from;
        while let Some(k) = src.get(i..).and_then(|t| t.find(old)) {
            let at = i + k;
            let before = at > 0 && word(s[at - 1]);
            let after = ends_word && s.get(at + old.len()).is_some_and(|&c| word(c));
            if !before && !after {
                return Some(at);
            }
            i = at + 1;
        }
        None
    };
    let orig = a;
    while a > from && first(a) != Some(a) || a > from && b":=?|&+-*/<>!".contains(&s[a]) {
        let mut j = a;
        while j > from && s[j - 1].is_ascii_whitespace() {
            j -= 1;
        }
        while j > from && !s[j - 1].is_ascii_whitespace() {
            j -= 1;
        }
        if j == a {
            break;
        }
        a = j;
    }
    if first(a) != Some(a) {
        a = orig;
    }
    (format!("{}{new}", &src[a..orig]), src[a..b].to_string())
}

/// The text a written value spans, whole: without the blanks after it, and with the parentheses around its first or last
/// operand that its span leaves out (`(bk) ?? xs` spans `bk) ?? xs `).
pub fn whole_span(src: &str, mut a: usize, mut b: usize) -> (usize, usize) {
    let s = src.as_bytes();
    b = b.min(s.len());
    while b > a && s[b - 1].is_ascii_whitespace() {
        b -= 1;
    }
    let (mut depth, mut low, mut i) = (0i64, 0i64, a);
    while i < b {
        match s[i] {
            q @ (b'"' | b'\'' | b'`') => {
                i += 1;
                while i < b && s[i] != q {
                    i += if s[i] == b'\\' { 2 } else { 1 };
                }
            }
            b'(' => depth += 1,
            b')' => {
                depth -= 1;
                low = low.min(depth);
            }
            _ => {}
        }
        i += 1;
    }
    for _ in 0..-low {
        let mut j = a;
        while j > 0 && s[j - 1].is_ascii_whitespace() {
            j -= 1;
        }
        if j == 0 || s[j - 1] != b'(' {
            break;
        }
        a = j - 1;
    }
    for _ in 0..(depth - low) {
        let mut j = b;
        while j < s.len() && s[j].is_ascii_whitespace() {
            j += 1;
        }
        if j >= s.len() || s[j] != b')' {
            break;
        }
        b = j + 1;
    }
    (a, b)
}
pub fn replaced(whole: &str, whole_at: usize, part_at: (usize, usize), by: &str) -> Option<String> {
    let a = part_at.0.checked_sub(whole_at)?;
    let b = part_at.1.checked_sub(whole_at)?;
    if b > whole.len() || a > b {
        return None;
    }
    Some(format!("{}{by}{}", whole.get(..a)?, whole.get(b..)?))
}

/// Where a kept value comes from: a source, the steps below it, and the `let` that named it first, where one did. (An
/// action's parameter comes from none: the call gives it a copy, 06 AC-1j.)
struct Origin(SId, Vec<Step>, Option<SId>);

impl<'a> Checker<'a> {
    fn kept_origin(&self, x: &Expr, env: EId, params: &[String], depth: usize) -> Option<Origin> {
        let (n, steps) = chain(x)?;
        if params.iter().any(|p| p == n) || depth > 4 {
            return None;
        }
        let s = self.lookup(env, n)?;
        let y = &self.syms[s];
        if y.kind == SymKind::Source {
            return (y.imported.is_none() && !y.js_draft).then_some(Origin(s, steps, None));
        }
        if y.kind != SymKind::Value {
            return None;
        }
        if y.given_at.is_some() {
            return None;
        }
        // (a `for`'s row: an item of the list it runs over)
        if let Some((list, lenv)) = y.row_of.or(y.turn_of) {
            let Origin(k, mut st, _) = self.kept_origin(list, lenv, &[], depth + 1)?;
            st.push(Step::Idx);
            st.extend(steps);
            return Some(Origin(k, st, None));
        }
        let (e2, env2) = y.val.filter(|_| y.let_of.is_some())?;
        let Origin(k, mut st, via) = self.kept_origin(e2, env2, &[], depth + 1)?;
        st.extend(steps);
        Some(Origin(k, st, via.or(Some(s))))
    }
    /// Whether what a source born of no list or record holds is always a store's row: each value written into it is a row
    /// read from a source (`sel := xs[0]`, a `for`'s row) or no object. Its record is then a row wherever it is put (ST-2);
    /// one it was given otherwise (a copy, a literal, an argument) is its own object, which a list it is put in would change
    /// in place behind the source's back. ref's `holdsRows`.
    fn holds_rows(&self, k: SId) -> bool {
        fn row_read(c: &Checker, e: &Expr, env: EId, params: &[String]) -> bool {
            match &e.k {
                ExprKind::Lit(Lit::Null | Lit::Undefined) => true,
                ExprKind::Id(n) if n == "undefined" => true,
                ExprKind::If { t, f, .. } => row_read(c, t, env, params) && row_read(c, f, env, params),
                ExprKind::Bin { op, l, r } if op == "??" || op == "||" => row_read(c, l, env, params) && row_read(c, r, env, params),
                _ => matches!(c.kept_origin(e, env, params, 0), Some(Origin(_, xs, _)) if xs.contains(&Step::Idx)),
            }
        }
        self.src_writes.get(&k).map_or(true, |ws| {
            ws.iter().all(|(path, we, env, _)| {
                if !path.is_empty() {
                    return false;
                }
                let (body, params) = written(we);
                row_read(self, body, *env, params)
            })
        })
    }
    /// Whether no value written into a source keeps another source's object (every write is fresh: a literal, a copy, an
    /// action's argument, no object). A keyed source written whole with what it holds reconciles the rows into its own
    /// (ST-4a): a row no store held is merged by its key, never taken (Solid's `merge`, the interpreter's `reconcile`), so
    /// nothing the keyed source writes later reaches it. ref's `freshOnly`.
    fn fresh_only(&self, k: SId) -> bool {
        self.src_writes.get(&k).map_or(true, |ws| {
            ws.iter().all(|(_, we, env, _)| {
                let (body, params) = written(we);
                let mut ks = vec![];
                keeps(body, true, false, &mut ks);
                ks.iter().all(|kp| {
                    let Some(Origin(k2, xs0, _)) = self.kept_origin(kp.src, *env, params, 0) else { return true };
                    let xs: Vec<Step> = xs0.into_iter().chain(kp.more.iter().cloned()).collect();
                    // (what is kept is no object: a leaf, or a record's fields that are leaves, `{ ...r }`)
                    fn obj(s: &Shape) -> bool {
                        match s {
                            Shape::Leaf => false,
                            Shape::Opt(x) => obj(x),
                            _ => true,
                        }
                    }
                    match (&kp.kind, step(&self.src_shape(k2), &xs)) {
                        (KeepKind::Fields(set), Shape::Rec(fs)) => !fs.iter().any(|(f, fsh)| !set.contains(f) && obj(fsh)),
                        (_, sh) => !obj(&sh),
                    }
                })
            })
        })
    }
    /// A source's shape: its declared type (or its first value), and what its writes say.
    fn src_shape(&self, k: SId) -> Shape {
        let y = &self.syms[k];
        let mut s = match y.made {
            Some((_, _, Some(t))) => shape_of_type(t, &self.opts.types, 0),
            Some((e, _, None)) => shape_of_value(e),
            None => Shape::Unknown,
        };
        for (path, we, _, _) in self.src_writes.get(&k).map(|w| w.as_slice()).unwrap_or(&[]) {
            add_write(&mut s, &steps_of(path), shape_of_value(written(we).0));
        }
        s
    }
    /// Whether what `xs` names of the source is kept whole: a list or a record, and not a row (a record reached through
    /// an index, ST-2's shared row; `row`: or one a source born of no list or record holds, put where an index leads).
    fn kept_whole(s: &Shape, xs: &[Step], row: bool) -> bool {
        let bare = match s {
            Shape::Opt(x) => x,
            x => x,
        };
        if row || xs.contains(&Step::Idx) {
            matches!(bare, Shape::List(_))
        } else {
            structured(s)
        }
    }
    /// What a message says is kept: the keep's text, a field of the record it spreads (`r.subs`), or the items of a list it
    /// spreads or filters.
    fn kept_text(&self, kp: &Keep, _k: SId, xs0: &[Step], xs: &[Step]) -> String {
        let text = self.src_of(kp.x);
        let what = match (&kp.kind, xs.last()) {
            (KeepKind::Items, _) => return format!("the items of {text} themselves, not copies"),
            (KeepKind::Fields(_), Some(Step::Field(f))) if xs.len() == xs0.len() + kp.more.len() + 1 => if ident(f) { format!("{text}.{f}") } else { format!("{text}[\"{f}\"]") },
            _ => text,
        };
        format!("{what} itself, not a copy")
    }
    /// The wholes a keep keeps of `k` (each a path from k's root: the keep's own, or one per field a spread record takes
    /// that is a whole), and the copy its text is replaced by. `tshape`: the target's shape where a keep is its whole value.
    /// `held_row`: k is a source born of no list or record (06 ST-1: it holds what it is given as it is, and its own
    /// writes only replace that) and the keep is put where an index leads in the target — a record it holds is a row there.
    fn kept_wholes(&self, kp: &Keep, k: SId, xs0: &[Step], tshape: Option<Shape>, held_row: bool) -> (Vec<Vec<Step>>, Option<String>) {
        let xs: Vec<Step> = xs0.iter().cloned().chain(kp.more.iter().cloned()).collect();
        let mut sh = step(&self.src_shape(k), &xs);
        let text = self.src_of(kp.x);
        match &kp.kind {
            KeepKind::Value => {
                if let Some(ts) = tshape {
                    sh = merge(sh, ts);
                }
                if !Self::kept_whole(&sh, &xs, held_row) {
                    return (vec![], None);
                }
                (vec![xs], copy_text_at(&text, &sh, kp.paren, kp.depth))
            }
            // (a list's items, rows too, kept as a list: what a spread, `filter` or `slice` keeps is the list's rows, as
            // the list itself kept at a root is — `snap := [...todos]` is `snap := todos`)
            KeepKind::Items => {
                if !structured(&sh) {
                    return (vec![], None);
                }
                (vec![xs], copy_text_at(&text, &Shape::List(Box::new(sh)), kp.paren, kp.depth))
            }
            KeepKind::Fields(set) => {
                let Shape::Rec(fs) = &sh else { return (vec![], None) };
                let (mut paths, mut parts) = (vec![], vec![text.clone()]);
                for (f, fsh) in fs {
                    let mut p = xs.clone();
                    p.push(Step::Field(f.clone()));
                    if set.contains(f) || !Self::kept_whole(fsh, &p, held_row) {
                        continue;
                    }
                    let at = if ident(f) { format!("{text}.{f}") } else { format!("{text}[\"{f}\"]") };
                    if let Some(c) = copy_text_at(&at, fsh, false, kp.depth) {
                        parts.push(format!("{}: {c}", if ident(f) { f.clone() } else { format!("\"{f}\"") }));
                    }
                    paths.push(p);
                }
                let c = (parts.len() > 1).then(|| parts.join(", "));
                (paths, c)
            }
        }
    }
    /// A write that would show the keep through the other name: one of the source's below what is kept, or one of the
    /// target's below where it is put. `root`: the keep is the target's whole value (its root takes a copy of the
    /// list or record, and shares what it holds); otherwise the object itself is put there. Its text and line.
    fn kept_shows(&self, k: SId, xs: &[Step], t: SId, pos: &[Step], root: bool, this: *const Expr) -> Option<(String, i64, bool)> {
        let none: &[(&[PathSeg], &Expr, EId, i64)] = &[];
        let kw = self.src_writes.get(&k).map_or(none, |w| w.as_slice());
        let tw = self.src_writes.get(&t).map_or(none, |w| w.as_slice());
        let keyed = |s: SId| self.syms[s].row_key.is_some();
        let text = |s: SId, w: &[PathSeg]| path_text(&self.syms[s].name, &steps_of(w));
        // (a source born of no list or record holds what it is given as it is: its writes replace that, and change nothing it held)
        let kw = if self.held_whole(k).is_some() { none } else { kw };
        let mut ks: Vec<(Vec<Step>, String, i64)> = kw.iter().map(|(w, _, _, l)| (steps_of(w), text(k, w), *l)).collect();
        ks.extend(self.held_rows(k, &[t]));
        let mut ts: Vec<(Vec<Step>, String, i64)> = tw.iter().filter(|w| !std::ptr::eq(w.1, this)).map(|(w, _, _, l)| (steps_of(w), text(t, w), *l)).collect();
        ts.extend(self.held_rows(t, &[k]));
        // A write below what is kept, or below where it is put, reaches it; a keyed source's whole write is reconciled into
        // it, at every depth, in place, and reaches it only where a row of the same key comes with other values: the
        // message names one of the first kind wherever there is one.
        let k_below = |w: &[Step]| if root { meets(w, xs) && w.len() >= xs.len() + 2 } else { meets(w, xs) && (w.len() > xs.len() || xs.is_empty()) };
        let t_below = |w: &[Step]| if root { w.len() >= 2 } else { meets(w, pos) && w.len() > pos.len() };
        let hit = ks.iter().find(|w| k_below(&w.0)).map(|w| (w, true))
            .or_else(|| ts.iter().find(|w| t_below(&w.0)).map(|w| (w, false)))
            .or_else(|| ks.iter().find(|w| keyed(k) && w.0.is_empty()).map(|w| (w, true)))
            .or_else(|| ts.iter().find(|w| keyed(t) && w.0.is_empty()).map(|w| (w, false)));
        hit.map(|((_, wt, l), side)| (wt.clone(), *l, side))
    }
    /// The writes another source makes into a row of `of` it holds (a row kept is shared, ST-2): each as a path of `of`
    /// (the row's own path, then the steps the write goes below where it was put), with its text and line. Where the row
    /// was put inside the written value, one step is taken for the place (`[…, r]`, `{ sel: r }`).
    fn held_rows(&self, of: SId, except: &[SId]) -> Vec<(Vec<Step>, String, i64)> {
        let mut out = vec![];
        for (&u, ws) in self.src_writes.iter() {
            if u == of || except.contains(&u) || self.syms[u].imported.is_some() || self.held_whole(u).is_some() {
                continue;
            }
            for (path, we, env, _) in ws {
                let (body, params) = written(we);
                let mut ks = vec![];
                keeps(body, true, false, &mut ks);
                for kp in ks {
                    let Some(Origin(k2, xs0, _)) = self.kept_origin(kp.src, *env, params, 0) else { continue };
                    let xs_u: Vec<Step> = xs0.iter().cloned().chain(kp.more.iter().cloned()).collect();
                    if k2 != of || !xs_u.contains(&Step::Idx) {
                        continue;
                    }
                    let (upos, extra) = (steps_of(path), if kp.top { 0 } else { 1 });
                    for (uw, _, _, ul) in ws {
                        let uws = steps_of(uw);
                        if uws.len() > upos.len() + extra && uws.starts_with(&upos) {
                            let mut tr = xs_u.clone();
                            tr.extend(uws[upos.len() + extra..].iter().cloned());
                            out.push((tr, path_text(&self.syms[u].name, &uws), *ul));
                        }
                    }
                }
            }
        }
        out
    }
    /// The copy a fix writes: at the `let` that named the source first, or in place of `x` inside `whole` (its text).
    fn fix_at(&self, via: Option<SId>, k: SId, whole: &Expr, x: &Expr, c: Option<String>, line: i64) -> Option<(String, String, i64)> {
        let src: &str = &self.opts.src;
        if let Some(l) = via {
            let (e2, _) = self.syms[l].val?;
            let (_, st2) = chain(e2)?;
            let c = copy_text(&self.src_of(e2), &step(&self.src_shape(k), &st2), false)?;
            if e2.span.is_none() || src.is_empty() {
                return Some((c, self.src_of(e2), self.syms[l].line));
            }
            let (new, old) = unambiguous(src, self.syms[l].line, e2.span.start as usize, e2.span.end as usize, &c);
            return Some((new, old, self.syms[l].line));
        }
        let c = c?;
        if whole.span.is_none() || src.is_empty() {
            let old = self.src_of(whole);
            let new = replaced(&old, whole.span.start as usize, (x.span.start as usize, x.span.end as usize), &c)?;
            return Some((new, old, line));
        }
        let (a, b) = whole_span(src, whole.span.start as usize, whole.span.end as usize);
        let new = replaced(src.get(a..b)?, a, (x.span.start as usize, x.span.end as usize), &c)?;
        Some(unambiguous(src, line, a, b, &new)).map(|(n, o)| (n, o, line))
    }
    /// 06 ST-2d (Simplify S1): `ALIASED_STATE`, an error — a keep of another source's whole list or record that a write
    /// would show through the other name, with the same write printed with a copy. ref's `aliasedState`.
    pub(super) fn aliased_state(&mut self) {
        if self.opts.src.is_empty() {
            return;
        }
        let mut out: Vec<(i64, Span, String)> = vec![];
        let writes: Vec<(SId, &'a [PathSeg], &'a Expr, EId, i64)> = self.src_writes.iter().flat_map(|(t, ws)| ws.iter().map(move |w| (*t, w.0, w.1, w.2, w.3))).collect();
        for (t, path, we, env, line) in writes {
            if self.syms[t].imported.is_some() {
                continue;
            }
            let (body, params) = written(we);
            let mut ks = vec![];
            keeps(body, true, false, &mut ks);
            let tsteps = steps_of(path);
            let root = path.is_empty() && self.held_whole(t).is_none();
            for kp in ks {
                let mut pos = tsteps.clone();
                if !kp.top {
                    pos.push(Step::Idx);
                }
                let tshape = kp.top.then(|| step(&self.src_shape(t), &tsteps));
                let Some(Origin(k, xs0, via)) = self.kept_origin(kp.src, env, params, 0) else { continue };
                // (a keyed source written whole with what a source born of no list or record holds, there or as a row, and
                // that one only ever given fresh values: its rows are merged into the keyed source's own by key, at every
                // depth, and nothing is shared)
                if k == t || (root && self.syms[t].row_key.is_some() && self.held_whole(k).is_some() && self.fresh_only(k)) {
                    continue;
                }
                let held_row = self.held_whole(k).is_some() && self.holds_rows(k) && (kp.row || tsteps.contains(&Step::Idx));
                let (wholes, c) = self.kept_wholes(&kp, k, &xs0, tshape, held_row);
                let Some((xs, (wt, wl, of_k))) = wholes.into_iter().find_map(|xs| self.kept_shows(k, &xs, t, &pos, kp.top && root, we).map(|sh| (xs, sh))) else { continue };
                let Some((new, old, fl)) = self.fix_at(via, k, we, kp.x, c, line) else { continue };
                let tn = path_text(&self.syms[t].name, &tsteps);
                let what = if of_k { format!("what {} holds", self.syms[t].name) } else { self.syms[k].name.clone() };
                out.push((line, we.span, format!("`{tn} := …` keeps {}: a source's list or record is one object wherever it is kept (06 ST-2d), and `{wt} := …` (line {wl}) changes {what} too. Keep a copy: write `{new}` in place of `{old}` (line {fl})", self.kept_text(&kp, k, &xs0, &xs))));
            }
        }
        // a `let` read after a write of what it names, in the same body
        for (ls, rest) in self.let_sites.clone() {
            let Some((e, env)) = self.syms[ls].val else { continue };
            let name = self.syms[ls].name.clone();
            let mut ks = vec![];
            keeps(e, true, false, &mut ks);
            for kp in ks {
                let Some(Origin(k, xs0, via)) = self.kept_origin(kp.src, env, &[], 0) else { continue };
                if self.held_whole(k).is_some() {
                    continue; // (what it named stays what it was: k's writes replace it)
                }
                let (wholes, c) = self.kept_wholes(&kp, k, &xs0, None, false);
                let kn = self.syms[k].name.clone();
                let Some((xs, (wt, ws))) = wholes.into_iter().find_map(|xs| {
                    let hits = |p: &[PathSeg]| {
                        let w = steps_of(p);
                        meets(&w, &xs) && (w.len() > xs.len() || xs.is_empty()) || (self.syms[k].row_key.is_some() && w.is_empty())
                    };
                    read_after_write(rest, &name, &kn, &hits).map(|f| (xs.clone(), f))
                }) else { continue };
                let Some((new, old, fl)) = self.fix_at(via, k, e, kp.x, c, self.syms[ls].line) else { continue };
                let (wt, wl) = (path_text(&wt.name, &steps_of(&wt.path)), self.lines.of(ws.span) as i64);
                out.push((self.syms[ls].line, e.span, format!("`let {name} = …` names {}, and is read after `{wt} := …` (line {wl}) changed it: a source's list or record is one object wherever it is kept (06 ST-2d). Keep a copy: write `{new}` in place of `{old}` (line {fl})", self.kept_text(&kp, k, &xs0, &xs))));
            }
        }
        out.sort_by_key(|o| (o.0, o.1.start));
        let mut said: HashSet<String> = HashSet::new();
        let (line0, at0) = (self.line, self.at);
        for (line, at, msg) in out {
            let fix = msg.rsplit_once("Keep a copy: ").map_or(msg.clone(), |x| x.1.to_string());
            if !said.insert(fix) {
                continue;
            }
            self.set_line(line);
            self.at = at;
            self.err("ALIASED_STATE", "ST-2d", msg);
        }
        self.set_line(line0);
        self.at = at0;
    }
}
