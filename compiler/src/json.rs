//! JSON written straight from the typed trees at the edge (rsvelte P5): the syntax tree as `ref/crate.ts` diffs it, a
//! declaration's canonical text for its DEV-2b shape, and the crate's answers. No `serde_json::Value` is built to be
//! printed: what is written is what `serde_json::to_string` (or `to_string_pretty`) of the old tree of values wrote,
//! byte for byte — keys in the order they were inserted, a string escaped as serde_json escapes one, a number as it
//! formats one.

use crate::ast::*;
use std::fmt::Write as _;

/// A JSON text being written. `canonical`: every object's keys sorted and its `line` dropped (DEV-2b, as
/// `ref/compile/devkeys.ts` writes it); `pretty`: as `serde_json::to_string_pretty`, two spaces an indent.
pub struct Json {
    out: String,
    stack: Vec<Frame>,
    /// a key was just written: the value that follows takes no comma
    keyed: bool,
    canonical: bool,
    pretty: bool,
    /// the program's lines, when a tree is written: each node's `line` is its span's, computed here (rsvelte P4)
    lines: Option<std::sync::Arc<LineIndex>>,
}
struct Frame {
    obj: bool,
    n: usize,
    /// canonical: where the object's text starts, its pairs so far, and the key whose value is being written (and where)
    pairs: Vec<(String, String)>,
    start: usize,
    pending: Option<(String, usize)>,
}
impl Default for Json {
    fn default() -> Self {
        Json::new()
    }
}
impl Json {
    pub fn new() -> Self {
        Json { out: String::new(), stack: vec![], keyed: false, canonical: false, pretty: false, lines: None }
    }
    pub fn canonical() -> Self {
        Json { canonical: true, ..Json::new() }
    }
    pub fn pretty() -> Self {
        Json { pretty: true, ..Json::new() }
    }
    /// A node's `line`: the line its span starts on (the canonical form drops it, and has no lines to count).
    fn f_line(&mut self, at: Span) {
        let l = self.lines.as_ref().map_or(0, |x| x.of(at));
        self.f_int("line", l);
    }
    pub fn finish(self) -> String {
        self.out
    }
    fn indent(&mut self) {
        for _ in 0..self.stack.len() {
            self.out.push_str("  ");
        }
    }
    /// Before a value: the comma (and the line) of an array's next item.
    fn item(&mut self) {
        if std::mem::take(&mut self.keyed) {
            return;
        }
        let Some(f) = self.stack.last_mut() else { return };
        let first = f.n == 0;
        f.n += 1;
        if self.pretty {
            self.out.push_str(if first { "\n" } else { ",\n" });
            self.indent();
        } else if !first {
            self.out.push(',');
        }
    }
    pub fn key(&mut self, k: &str) {
        let canonical = self.canonical;
        let f = self.stack.last_mut().expect("a key is written in an object");
        if canonical {
            if let Some((pk, at)) = f.pending.take() {
                let v = self.out[at..].to_string();
                f.pairs.push((pk, v));
            }
            let at = self.out.len();
            f.pending = Some((k.to_string(), at));
            self.keyed = true;
            return;
        }
        let first = f.n == 0;
        f.n += 1;
        if self.pretty {
            self.out.push_str(if first { "\n" } else { ",\n" });
            self.indent();
        } else if !first {
            self.out.push(',');
        }
        escape(&mut self.out, k);
        self.out.push_str(if self.pretty { ": " } else { ":" });
        self.keyed = true;
    }
    pub fn obj(&mut self) {
        self.item();
        let start = self.out.len();
        self.out.push('{');
        self.stack.push(Frame { obj: true, n: 0, pairs: vec![], start, pending: None });
    }
    pub fn arr(&mut self) {
        self.item();
        self.out.push('[');
        self.stack.push(Frame { obj: false, n: 0, pairs: vec![], start: 0, pending: None });
    }
    /// Ends the object or the array last begun.
    pub fn end(&mut self) {
        let mut f = self.stack.pop().expect("an end ends something");
        if f.obj && self.canonical {
            if let Some((pk, at)) = f.pending.take() {
                f.pairs.push((pk, self.out[at..].to_string()));
            }
            self.out.truncate(f.start);
            f.pairs.retain(|(k, _)| k != "line");
            f.pairs.sort_by(|a, b| a.0.cmp(&b.0));
            self.out.push('{');
            for (i, (k, v)) in f.pairs.iter().enumerate() {
                if i > 0 {
                    self.out.push(',');
                }
                escape(&mut self.out, k);
                self.out.push(':');
                self.out.push_str(v);
            }
            self.out.push('}');
            return;
        }
        if self.pretty && f.n > 0 {
            self.out.push('\n');
            self.indent();
        }
        self.out.push(if f.obj { '}' } else { ']' });
    }
    pub fn str(&mut self, s: &str) {
        self.item();
        escape(&mut self.out, s);
    }
    pub fn bool(&mut self, b: bool) {
        self.item();
        self.out.push_str(if b { "true" } else { "false" });
    }
    pub fn null(&mut self) {
        self.item();
        self.out.push_str("null");
    }
    pub fn int(&mut self, n: impl std::fmt::Display) {
        self.item();
        let _ = write!(self.out, "{n}");
    }
    /// A number as `num_json` made it: an integer where it is one (below 9e15), else serde_json's float (`null` for one
    /// that is not finite).
    pub fn num(&mut self, n: f64) {
        if n.fract() == 0.0 && n.abs() < 9.0e15 {
            return self.int(n as i64);
        }
        self.item();
        if n.is_finite() {
            self.out.push_str(&serde_json::to_string(&n).expect("a finite number is written"));
        } else {
            self.out.push_str("null");
        }
    }
    /// JSON text already written (by another `Json`).
    pub fn raw(&mut self, text: &str) {
        self.item();
        self.out.push_str(text);
    }
    pub fn strs<S: AsRef<str>>(&mut self, xs: &[S]) {
        self.arr();
        xs.iter().for_each(|x| self.str(x.as_ref()));
        self.end();
    }
    // a field, where the old tree of values had one
    pub fn f_str(&mut self, k: &str, v: &str) {
        self.key(k);
        self.str(v);
    }
    pub fn f_ostr(&mut self, k: &str, v: Option<&str>) {
        if let Some(v) = v {
            self.f_str(k, v);
        }
    }
    pub fn f_bool(&mut self, k: &str, v: bool) {
        self.key(k);
        self.bool(v);
    }
    /// a flag written only when it is set
    pub fn f_flag(&mut self, k: &str, v: bool) {
        if v {
            self.f_bool(k, true);
        }
    }
    pub fn f_int(&mut self, k: &str, n: impl std::fmt::Display) {
        self.key(k);
        self.int(n);
    }
    pub fn f_strs<S: AsRef<str>>(&mut self, k: &str, xs: &[S]) {
        self.key(k);
        self.strs(xs);
    }
}
/// A string as serde_json writes one: `"` and `\` escaped, the control characters as `\b \t \n \f \r` or `\u00xx`.
pub fn escape(out: &mut String, s: &str) {
    out.push('"');
    let b = s.as_bytes();
    let mut from = 0;
    for (i, &c) in b.iter().enumerate() {
        let esc = match c {
            b'"' => "\\\"",
            b'\\' => "\\\\",
            0x08 => "\\b",
            0x09 => "\\t",
            0x0a => "\\n",
            0x0c => "\\f",
            0x0d => "\\r",
            0..=0x1f => "",
            _ => continue,
        };
        out.push_str(&s[from..i]);
        if esc.is_empty() {
            let _ = write!(out, "\\u{:04x}", c);
        } else {
            out.push_str(esc);
        }
        from = i + 1;
    }
    out.push_str(&s[from..]);
    out.push('"');
}
/// `JSON.stringify` of a string.
pub fn quote(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 2);
    escape(&mut out, s);
    out
}

// ---------------------------------------------------------------- the syntax tree, as ref/'s JSON.stringify writes it
/// A program's tree (`ref/crate.ts` diffs it node for node).
pub fn program(p: &Program) -> String {
    let mut j = Json { lines: Some(p.lines.clone()), ..Json::new() };
    j.obj();
    j.key("decls");
    decls(&mut j, &p.decls);
    j.key("view");
    markups(&mut j, &p.view);
    if let Some(l) = p.legacy_view {
        j.f_bool("legacyView", l);
    }
    j.end();
    j.finish()
}
/// DEV-2b: a declaration as canonical JSON (keys sorted, every `line` dropped).
pub fn canonical_decl(d: &Decl) -> String {
    let mut j = Json::canonical();
    decl(&mut j, d);
    j.finish()
}
/// DEV-8a: an element's attributes as canonical JSON (`[{ e, name }, …]`), what its site's shape hashes.
pub fn canonical_attrs(attrs: &[Attr]) -> String {
    let mut j = Json::canonical();
    j.arr();
    for a in attrs {
        j.obj();
        j.f_str("name", &a.name);
        e_(&mut j, "e", &a.e);
        j.end();
    }
    j.end();
    j.finish()
}
/// A literal's value, as `lit_json` gave it: `None` for `undefined`.
pub fn lit(j: &mut Json, l: &Lit) {
    match l {
        Lit::Undefined => unreachable!("undefined has no JSON"),
        Lit::Null => j.null(),
        Lit::Bool(b) => j.bool(*b),
        Lit::Num(n) => j.num(*n),
        Lit::Str(x) => j.str(x),
        Lit::BigInt(d) => {
            j.obj();
            j.f_str("bigint", d);
            j.end();
        }
        Lit::Regex(p, f) => {
            j.obj();
            j.f_str("regex", p);
            j.f_str("flags", f);
            j.end();
        }
    }
}
fn ostrs(j: &mut Json, xs: &[Option<String>]) {
    j.arr();
    for x in xs {
        match x {
            Some(x) => j.str(x),
            None => j.null(),
        }
    }
    j.end();
}
fn e_(j: &mut Json, k: &str, e: &Expr) {
    j.key(k);
    expr(j, e);
}
fn oe(j: &mut Json, k: &str, e: Option<&Expr>) {
    if let Some(e) = e {
        e_(j, k, e);
    }
}
fn ss_(j: &mut Json, k: &str, ss: &[Stmt]) {
    j.key(k);
    stmts(j, ss);
}
pub fn expr(j: &mut Json, e: &Expr) {
    j.obj();
    j.f_str("k", e.kind());
    match &e.k {
        ExprKind::Lit(l) => {
            if !matches!(l, Lit::Undefined) {
                j.key("v");
                lit(j, l);
            }
        }
        ExprKind::Id(n) | ExprKind::Use(n) => j.f_str("name", n),
        ExprKind::Bin { op, l, r } => {
            j.f_str("op", op);
            e_(j, "l", l);
            e_(j, "r", r);
        }
        ExprKind::Un { op, e } => {
            j.f_str("op", op);
            e_(j, "e", e);
        }
        ExprKind::Pre { name, init } => {
            j.f_str("name", name);
            oe(j, "init", init.as_deref());
        }
        ExprKind::Peek(e) | ExprKind::Latest(e) | ExprKind::Pending(e) | ExprKind::Spread(e) | ExprKind::Throw(e) => e_(j, "e", e),
        ExprKind::Omit { e, keys } => {
            e_(j, "e", e);
            j.f_strs("keys", keys);
        }
        ExprKind::Await { e, init, stream } => {
            e_(j, "e", e);
            oe(j, "init", init.as_deref());
            j.f_bool("stream", *stream);
        }
        ExprKind::If { c, t, f } => {
            e_(j, "c", c);
            e_(j, "t", t);
            e_(j, "f", f);
        }
        ExprKind::Tpl(parts) => {
            j.key("parts");
            j.arr();
            for p in parts {
                match p {
                    TplPart::Str(x) => j.str(x),
                    TplPart::Expr(e) => expr(j, e),
                }
            }
            j.end();
        }
        ExprKind::Member { o, p, opt } => {
            e_(j, "o", o);
            j.f_str("p", p);
            j.f_flag("opt", *opt);
        }
        ExprKind::Index { o, i, opt } => {
            e_(j, "o", o);
            e_(j, "i", i);
            j.f_flag("opt", *opt);
        }
        ExprKind::Call { f, args, targs, make } => {
            e_(j, "f", f);
            j.key("args");
            exprs(j, args);
            j.f_ostr("targs", targs.as_deref());
            j.f_flag("make", *make);
        }
        ExprKind::Arr(items) => {
            j.key("items");
            exprs(j, items);
        }
        ExprKind::Rec(fields) => {
            j.key("fields");
            j.arr();
            for f in fields {
                j.obj();
                match f {
                    Field::Kv { key, v } => {
                        j.f_str("key", key);
                        e_(j, "v", v);
                    }
                    Field::Spread(e) => e_(j, "spread", e),
                }
                j.end();
            }
            j.end();
        }
        ExprKind::Fn { params, body, stmts, ptypes } => {
            j.f_strs("params", params);
            e_(j, "body", body);
            if let Some(ss) = stmts {
                ss_(j, "stmts", ss);
            }
            if ptypes.iter().any(|t| t.is_some()) {
                j.key("ptypes");
                ostrs(j, ptypes);
            }
        }
        ExprKind::Draft { seed, body } => {
            e_(j, "seed", seed);
            ss_(j, "body", body);
        }
        ExprKind::Catch { e, name, classes, alt } => {
            e_(j, "e", e);
            j.f_ostr("name", name.as_deref());
            if let Some(c) = classes {
                j.f_strs("classes", c);
            }
            e_(j, "alt", alt);
        }
        ExprKind::StyleMap { css } => {
            j.f_str("css", css);
            j.f_line(e.span);
        }
        ExprKind::ServerFn { params, ptypes, ret, body } => {
            j.f_strs("params", params);
            j.key("ptypes");
            ostrs(j, ptypes);
            j.f_ostr("ret", ret.as_deref());
            ss_(j, "body", body);
        }
    }
    j.end();
}
fn exprs(j: &mut Json, es: &[Expr]) {
    j.arr();
    es.iter().for_each(|e| expr(j, e));
    j.end();
}
pub fn stmts(j: &mut Json, ss: &[Stmt]) {
    j.arr();
    ss.iter().for_each(|s| stmt(j, s));
    j.end();
}
fn stmt(j: &mut Json, s: &Stmt) {
    j.obj();
    j.f_str("k", s.kind());
    match &s.k {
        StmtKind::Write { target, e } | StmtKind::Optimistic { target, e } => {
            j.key("target");
            j.obj();
            j.f_str("name", &target.name);
            j.key("path");
            j.arr();
            for p in &target.path {
                match p {
                    PathSeg::Name(n) => j.str(n),
                    PathSeg::Expr(e) => expr(j, e),
                }
            }
            j.end();
            if let Some(c) = target.ctx {
                j.f_bool("ctx", c);
            }
            j.end();
            e_(j, "e", e);
        }
        StmtKind::Let { name, e, ty } => {
            j.f_str("name", name);
            e_(j, "e", e);
            j.f_ostr("type", ty.as_deref());
        }
        StmtKind::Expr(e) | StmtKind::Throw(e) => e_(j, "e", e),
        StmtKind::Refresh(n) | StmtKind::Affects(n) => j.f_str("name", n),
        StmtKind::Action(body) => ss_(j, "body", body),
        StmtKind::Sif { c, t, f } => {
            e_(j, "c", c);
            ss_(j, "t", t);
            ss_(j, "f", f);
        }
        StmtKind::For { name, e, body } => {
            j.f_str("name", name);
            e_(j, "e", e);
            ss_(j, "body", body);
        }
        StmtKind::Return(e) => oe(j, "e", e.as_ref()),
        StmtKind::Try { body, catch_name, catch_classes, handler, fin, .. } => {
            ss_(j, "body", body);
            j.f_ostr("catchName", catch_name.as_deref());
            if let Some(c) = catch_classes {
                j.f_strs("catchClasses", c);
            }
            if let Some(h) = handler {
                ss_(j, "handler", h);
            }
            if let Some(h) = fin {
                ss_(j, "fin", h);
            }
        }
    }
    j.f_line(s.span);
    j.end();
}
pub fn decls(j: &mut Json, ds: &[Decl]) {
    j.arr();
    ds.iter().for_each(|d| decl(j, d));
    j.end();
}
fn str_map<'x>(j: &mut Json, k: &str, xs: impl Iterator<Item = (&'x str, &'x str)>) {
    // as a serde_json Map built by insert: a key given twice keeps its first place and its last value
    let mut m: indexmap::IndexMap<&str, &str> = indexmap::IndexMap::new();
    for (a, b) in xs {
        m.insert(a, b);
    }
    j.key(k);
    j.obj();
    for (a, b) in m {
        j.f_str(a, b);
    }
    j.end();
}
pub fn decl(j: &mut Json, d: &Decl) {
    j.obj();
    match d {
        Decl::Source { name, init, question, ty, exported, key, .. } => {
            j.f_str("k", "source");
            j.f_str("name", name);
            e_(j, "init", init);
            j.f_line(d.span());
            j.f_flag("question", *question);
            j.f_ostr("type", ty.as_deref());
            j.f_ostr("key", key.as_deref());
            j.f_flag("exported", *exported);
        }
        Decl::Eq { name, e, deferred, key, ty, exported, .. } => {
            j.f_str("k", "eq");
            j.f_str("name", name);
            e_(j, "e", e);
            j.f_line(d.span());
            j.f_flag("deferred", *deferred);
            j.f_ostr("key", key.as_deref());
            j.f_ostr("type", ty.as_deref());
            j.f_flag("exported", *exported);
        }
        Decl::Import { ns, names, from, pure, reads, side, fails, resolved, declared, declared_errors, declared_error_fields, declared_pure, declared_side, prelude, reexport, through, .. } => {
            j.f_flag("reexport", *reexport);
            if let Some(t) = through {
                j.key("through");
                j.obj();
                j.f_str("resolved", &t.resolved);
                str_map(j, "names", t.names.iter().map(|(a, b)| (a.as_str(), b.as_str())));
                j.end();
            }
            j.f_str("k", "import");
            j.f_ostr("ns", ns.as_deref());
            j.key("names");
            j.arr();
            for n in names {
                j.obj();
                j.f_str("name", &n.name);
                j.f_str("alias", &n.alias);
                j.end();
            }
            j.end();
            j.f_str("from", from);
            j.f_bool("pure", *pure);
            j.f_flag("reads", *reads); // MO-15f
            j.f_line(d.span());
            if let Some(f) = fails {
                j.f_strs("fails", f);
            }
            j.f_ostr("side", side.map(|s| s.as_str()));
            j.f_ostr("resolved", resolved.as_deref());
            j.f_flag("prelude", *prelude);
            j.f_ostr("declared", declared.as_deref());
            if let Some(f) = declared_errors {
                j.f_strs("declaredErrors", f);
            }
            if let Some(xs) = declared_error_fields {
                let mut m: indexmap::IndexMap<&str, &[String]> = indexmap::IndexMap::new();
                for (k, v) in xs {
                    m.insert(k, v);
                }
                j.key("declaredErrorFields");
                j.obj();
                for (k, v) in m {
                    j.f_strs(k, v);
                }
                j.end();
            }
            if let Some(f) = declared_pure {
                j.f_strs("declaredPure", f);
            }
            if let Some(xs) = declared_side {
                str_map(j, "declaredSide", xs.iter().map(|(n, s)| (n.as_str(), s.as_str())));
            }
        }
        Decl::Error { name, params, ptypes, msg, exported, .. } => {
            j.f_str("k", "error");
            j.f_str("name", name);
            j.f_strs("params", params);
            j.key("ptypes");
            ostrs(j, ptypes);
            oe(j, "msg", msg.as_ref());
            j.f_line(d.span());
            j.f_flag("exported", *exported);
        }
        Decl::TypeDecl { name, text, exported, .. } => {
            j.f_str("k", "typedecl");
            j.f_str("name", name);
            j.f_line(d.span());
            j.f_str("text", text);
            j.f_flag("exported", *exported);
        }
        Decl::Effect { inputs, body, .. } => {
            j.f_str("k", "effect");
            j.key("inputs");
            exprs(j, inputs);
            ss_(j, "body", body);
            j.f_line(d.span());
        }
        Decl::Fn { name, params, decls: ds, tail, ret, exported, tparams, named, .. } => {
            j.f_str("k", "fn");
            j.f_str("name", name);
            j.key("params");
            j.arr();
            for p in params {
                j.obj();
                j.f_str("name", &p.name);
                j.f_bool("ref", p.r#ref);
                j.f_ostr("type", p.ty.as_deref());
                j.f_flag("opt", p.opt);
                j.end();
            }
            j.end();
            j.key("decls");
            decls(j, ds);
            e_(j, "tail", tail);
            j.f_line(d.span());
            j.f_ostr("ret", ret.as_deref());
            j.f_flag("exported", *exported);
            j.f_ostr("tparams", tparams.as_deref());
            j.f_flag("named", *named);
        }
        Decl::Component { name, props, decls: ds, view, props_type, no_props, exported, is_default, tparams, kids_value, .. } => {
            j.f_flag("kidsValue", *kids_value);
            j.f_str("k", "component");
            j.f_str("name", name);
            j.f_str("props", props);
            j.key("decls");
            decls(j, ds);
            j.key("view");
            markups(j, view);
            j.f_line(d.span());
            j.f_ostr("propsType", props_type.as_deref());
            j.f_flag("noProps", *no_props);
            j.f_flag("exported", *exported);
            j.f_flag("isDefault", *is_default);
            j.f_ostr("tparams", tparams.as_deref());
        }
        Decl::Action { name, params, ptypes, required, ret, body, exported, .. } => {
            j.f_str("k", "action");
            j.f_str("name", name);
            j.f_strs("params", params);
            j.key("ptypes");
            ostrs(j, ptypes);
            if let Some(n) = required {
                j.f_int("required", n);
            }
            j.f_ostr("ret", ret.as_deref());
            ss_(j, "body", body);
            j.f_line(d.span());
            j.f_flag("exported", *exported);
        }
        Decl::Server { name, params, ptypes, ret, body, exported, .. } => {
            j.f_str("k", "server");
            j.f_str("name", name);
            j.f_strs("params", params);
            j.key("ptypes");
            ostrs(j, ptypes);
            j.f_ostr("ret", ret.as_deref());
            ss_(j, "body", body);
            j.f_line(d.span());
            j.f_flag("exported", *exported);
        }
        Decl::Provide { name, e, .. } => {
            j.f_str("k", "provide");
            j.f_str("name", name);
            e_(j, "e", e);
            j.f_line(d.span());
        }
        Decl::Context { name, ty, source, dflt, exported, .. } => {
            j.f_str("k", "context");
            j.f_str("name", name);
            j.f_ostr("type", ty.as_deref());
            j.f_bool("source", *source);
            oe(j, "dflt", dflt.as_ref());
            j.f_line(d.span());
            j.f_flag("exported", *exported);
        }
    }
    j.end();
}
pub fn markups(j: &mut Json, ms: &[Markup]) {
    j.arr();
    ms.iter().for_each(|m| markup(j, m));
    j.end();
}
fn ms_(j: &mut Json, k: &str, ms: &[Markup]) {
    j.key(k);
    markups(j, ms);
}
fn ds_(j: &mut Json, k: &str, ds: &[Decl]) {
    j.key(k);
    decls(j, ds);
}
fn markup(j: &mut Json, m: &Markup) {
    j.obj();
    match &m.kind {
        MarkupKind::El { tag, attrs, children } => {
            j.f_str("k", "el");
            j.f_str("tag", tag);
            j.key("attrs");
            j.arr();
            for a in attrs {
                j.obj();
                j.f_str("name", &a.name);
                e_(j, "e", &a.e);
                j.end();
            }
            j.end();
            ms_(j, "children", children);
        }
        MarkupKind::Read(e) => {
            j.f_str("k", "read");
            e_(j, "e", e);
        }
        MarkupKind::Text(x) => {
            j.f_str("k", "text");
            j.f_str("s", x);
        }
        MarkupKind::Style(css) => {
            j.f_str("k", "style");
            j.f_str("css", css);
        }
        MarkupKind::Mif { c, t, t_decls, f, f_decls } => {
            j.f_str("k", "mif");
            e_(j, "c", c);
            ms_(j, "t", t);
            ds_(j, "tDecls", t_decls);
            ms_(j, "f", f);
            ds_(j, "fDecls", f_decls);
        }
        MarkupKind::Mview { prop, params, decls: ds, body } => {
            j.f_str("k", "mview");
            j.f_ostr("prop", prop.as_deref());
            j.f_strs("params", params);
            ds_(j, "decls", ds);
            ms_(j, "body", body);
        }
        MarkupKind::Mfor { name, index, xs, decls: ds, body } => {
            j.f_str("k", "mfor");
            j.f_str("name", name);
            j.f_ostr("index", index.as_deref());
            e_(j, "xs", xs);
            ds_(j, "decls", ds);
            ms_(j, "body", body);
        }
        MarkupKind::Loading { on, fallback, decls: ds, body } => {
            j.f_str("k", "loading");
            oe(j, "on", on.as_ref());
            ms_(j, "fallback", fallback);
            ds_(j, "decls", ds);
            ms_(j, "body", body);
        }
        MarkupKind::Errored { fallback, decls: ds, body, err_name, classes } => {
            j.f_str("k", "errored");
            ms_(j, "fallback", fallback);
            ds_(j, "decls", ds);
            ms_(j, "body", body);
            j.f_ostr("errName", err_name.as_deref());
            if let Some(c) = classes {
                j.f_strs("classes", c);
            }
        }
        MarkupKind::Portal { to, decls: ds, body } => {
            j.f_str("k", "portal");
            oe(j, "to", to.as_ref());
            ds_(j, "decls", ds);
            ms_(j, "body", body);
        }
    }
    if !matches!(m.kind, MarkupKind::Text(_)) && !m.span.is_none() {
        j.f_line(m.span);
    }
    j.end();
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn strings_as_serde_json_writes_them() {
        let mut all: String = (0u32..0x80).filter_map(char::from_u32).collect();
        all.push_str("é漢😀\u{2028}\u{2029}\u{feff}\u{85}\u{7f}");
        for s in [all.as_str(), "", "a\"b\\c", "\u{1f}x\u{0}"] {
            assert_eq!(quote(s), serde_json::to_string(s).unwrap());
        }
    }
    #[test]
    fn numbers_as_serde_json_writes_them() {
        for n in [0.0, -0.0, 1.5, -2.25, 1e300, 1e-7, 123456789.125, 9.0e15, 1.0e16, -1.0e21, 0.1 + 0.2, f64::NAN, f64::INFINITY] {
            let mut j = Json::new();
            j.num(n);
            let want = if n.fract() == 0.0 && n.abs() < 9.0e15 { serde_json::json!(n as i64) } else { serde_json::json!(n) };
            assert_eq!(j.finish(), serde_json::to_string(&want).unwrap(), "{n}");
        }
    }
    #[test]
    fn pretty_as_serde_json_writes_it() {
        let v = serde_json::json!({ "a": [], "b": {}, "c": [1, { "d": "x", "e": [true, null] }], "f": "g" });
        let mut j = Json::pretty();
        j.obj();
        j.key("a");
        j.arr();
        j.end();
        j.key("b");
        j.obj();
        j.end();
        j.key("c");
        j.arr();
        j.int(1);
        j.obj();
        j.f_str("d", "x");
        j.key("e");
        j.arr();
        j.bool(true);
        j.null();
        j.end();
        j.end();
        j.end();
        j.f_str("f", "g");
        j.end();
        assert_eq!(j.finish(), serde_json::to_string_pretty(&v).unwrap());
    }
}
