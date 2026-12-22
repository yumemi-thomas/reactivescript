//! The parser: `ref/src/parse.ts`, a hand-rolled scanner and recursive descent over `.rx` text (07). It produces the same
//! tree, and fails with the same messages, as the reference; `ref/crate.ts` diffs the two on every scenario program.

use crate::ty;
use crate::ast::*;
use crate::locals::{self, Bad};
use crate::ast::{asks_together, PROMISE_ALL};
use crate::scan::*;
use crate::text::*;
use regex::Regex;
use std::collections::{HashMap, HashSet};
use std::sync::LazyLock;

re!(NEW_OBJECT, r"^[ \t]+[A-Za-z_$]");
re!(SPLIT_KEY, r"^([\s\S]*?)\s+key\s+([A-Za-z_$][A-Za-z0-9_$]*)$");
re!(SOURCE_KEY, r"^key\s+[A-Za-z_$][A-Za-z0-9_$]*\s*(=|:=)[^=>]");
re!(EQ_KEY, r"^key\s+[A-Za-z_$][A-Za-z0-9_$]*\s*=[^=>]");
re!(ROWS_AHEAD, r"^for\s+[A-Za-z_$][\w$]*\s+in\b");
re!(IMPORT_SIDE, r"^(server|client)\s+(pure[^A-Za-z0-9_]|pure$|\{)");
re!(ERROR_DECL, r"^error\s+[A-Z]");
re!(TYPE_DECL, r"^(type|interface)([^A-Za-z0-9_]|$)");
re!(SERVER_DECL, r"^server\s+(fn|action)([^A-Za-z0-9_]|$)");
re!(WRITE_AHEAD, r"^[A-Za-z_$][A-Za-z0-9_$.\[\]]*\s*:=");
re!(DRAFT, r"^draft\s*\(");
re!(BRACE_AHEAD, r"^\s*\{");
re!(STYLE, r"^<style([^A-Za-z0-9_]|$)");
re!(SERVER_FN_EXPR, r"^server\s+fn\s*\(");
re!(AS_TYPE, r"^as\s+[^\s=:]");
re!(BARE_CALL, r"^([a-zA-Z_$][\w$]*(?:\.[a-zA-Z_$][\w$]*)*)[ \t]*\(");
re!(NUMBER, r"^\d[\d_]*(\.\d+)?");

/// An expression from `start` to where the cursor is.
fn ex(start: usize, k: ExprKind, c: &Cursor) -> Expr {
    Expr::new(k, Span::new(start, c.i))
}
/// A statement from `start` to where the cursor is.
/// The line a statement that starts at `start` is on.
fn st_line(start: usize, c: &Cursor) -> u32 {
    c.line_at(start) as u32
}
fn st(start: usize, k: StmtKind, c: &Cursor) -> Stmt {
    Stmt { k, to: None, span: Span::new(start, c.i), line: st_line(start, c) }
}

/// `x: T key k = …` (ST-4): the type ends where the key begins.
fn split_key(ty: Option<String>) -> (Option<String>, Option<String>) {
    if let Some(t) = ty.as_ref().filter(|t| t.contains("key")) {
        if let Some(m) = SPLIT_KEY.captures(t) {
            return (Some(m[1].to_string()), Some(m[2].to_string()));
        }
    }
    (ty, None)
}

pub fn parse_program(src: &str) -> R<Program> {
    let (program, errors) = program(src, false);
    match errors.into_iter().next() {
        Some(e) => Err(e),
        None => Ok(program),
    }
}

/// CP-8e: an editor skips a broken declaration and keeps projecting the others.
/// A complete file has the same entry and diagnostics in both modes. In particular
/// the checker knows where the view starts and how to fix top-level markup (MO-1c).
pub fn parse_program_recovering(src: &str) -> (Program, Vec<ParseError>) {
    program(src, true)
}

fn program(src: &str, recover: bool) -> (Program, Vec<ParseError>) {
    let mut c = Cursor::new(src);
    c.recover = recover;
    let mut decls = vec![];
    let mut view = vec![];
    c.ws(true);
    while !c.eof() {
        let (at, n) = (c.i, c.errors.len());
        let step = if looks_like_decl(&mut c) {
            parse_decls1(&mut c).map(|ds| decls.extend(ds))
        } else {
            match parse_markup(&mut c, Close::Top) {
                Ok(items) => {
                    view = items;
                    c.ws(true);
                    if !c.eof() { c.note("expected a declaration or markup"); }
                    break;
                }
                Err(e) => Err(e),
            }
        };
        if let Err(e) = step {
            c.errors.truncate(n);
            c.errors.push(e);
            if !recover { break; }
            c.i = at;
            skip_line(&mut c);
        }
        c.ws(true);
        c.eat(";");
        c.ws(true);
    }
    applied_values(&mut decls, &mut view, &HashMap::new(), &HashSet::new(), &[]);
    let mut entries = decls.iter().filter_map(|d| match d {
        Decl::Component { name, line, is_default: true, .. } => Some((name, *line)),
        _ => None,
    });
    let mut legacy_view = Some(!view.is_empty());
    if let Some((name, line)) = entries.next() {
        if entries.next().is_some() { c.note("two default components: a module has one entry"); }
        if view.is_empty() {
            let kind = MarkupKind::El { tag: name.clone(), attrs: vec![], children: vec![] };
            view.push(Markup { kind, line: Some(line), span: Span::NONE });
            legacy_view = None;
        }
    }
    // 07 §5b: `x = e` in an arrow names a step of it. Where the module has a `source x`, or imports an `x`, it was meant
    // as a write
    for (name, at) in std::mem::take(&mut c.steps) {
        if c.sources.contains(&name) || c.imported.contains(&name) {
            c.i = at;
            if recover || c.errors.is_empty() { c.note("expected ':='"); }
        }
    }
    (Program { decls, view, legacy_view }, c.errors)
}

/// On to the next line that starts at column 0 with something other than a closing brace (where a declaration may).
fn skip_line(c: &mut Cursor) {
    loop {
        match c.rest().find('\n') {
            None => {
                c.i = c.src.len();
                return;
            }
            Some(j) => c.i += j + 1,
        }
        let ch = c.peek();
        if !ch.is_whitespace() && ch != '}' && ch != '\0' {
            return;
        }
    }
}

/// RG-4b, 07 §5: a destructuring pattern, `{ a, b: c, d = 1, e: { f }, ...rest }` or `[a, , b, ...rest]`.
enum Pat {
    Name { name: String, line: usize, span: Span },
    Obj(Vec<(String, Pat, Option<Expr>)>, Option<Box<Pat>>),
    Arr(Vec<Option<(Pat, Option<Expr>)>>, Option<Box<Pat>>),
}
/// `...name`, the last element of a pattern closed by `close`.
fn parse_rest(c: &mut Cursor, close: &str) -> R<Pat> {
    c.i += 3;
    c.ws(true);
    let (line, start) = (c.line(), c.i);
    let name = match c.ident() {
        Some(n) if !is_kw(&n) => n,
        _ => return c.fail("a name for the rest"),
    };
    let span = Span::new(start, c.i);
    c.ws(true);
    if !c.starts_with(close) {
        return c.fail(&format!("a rest element is last, with no default: `...{name}{close}`"));
    }
    Ok(Pat::Name { name, line, span })
}
fn pat_default(c: &mut Cursor) -> R<Option<Expr>> {
    if c.peek() == '=' && c.peek_at(1) != '=' && c.peek_at(1) != '>' {
        c.bump();
        c.ws(true);
        return Ok(Some(parse_expr(c)?));
    }
    Ok(None)
}
fn parse_pattern(c: &mut Cursor) -> R<Pat> {
    nested(c, parse_pattern0)
}
fn parse_pattern0(c: &mut Cursor) -> R<Pat> {
    c.ws(true);
    if c.eat("{") {
        let mut props = vec![];
        loop {
            c.ws(true);
            if c.starts_with("}") {
                break;
            }
            if c.starts_with("...") {
                let rest = parse_rest(c, "}")?;
                c.expect("}")?;
                return Ok(Pat::Obj(props, Some(Box::new(rest))));
            }
            let (kline, kstart) = (c.line(), c.i);
            let key = c.ident_or("a field name")?;
            let kspan = Span::new(kstart, c.i);
            c.ws(true);
            let pat = if c.eat(":") { parse_pattern(c)? } else { Pat::Name { name: key.clone(), line: kline, span: kspan } };
            c.ws(true);
            let dflt = pat_default(c)?;
            props.push((key, pat, dflt));
            c.ws(true);
            if !c.eat(",") {
                break;
            }
        }
        c.ws(true);
        c.expect("}")?;
        return Ok(Pat::Obj(props, None));
    }
    if c.eat("[") {
        let mut items = vec![];
        loop {
            c.ws(true);
            if c.starts_with("]") {
                break;
            }
            if c.starts_with(",") {
                c.bump();
                items.push(None);
                continue;
            }
            if c.starts_with("...") {
                let rest = parse_rest(c, "]")?;
                c.expect("]")?;
                return Ok(Pat::Arr(items, Some(Box::new(rest))));
            }
            let pat = parse_pattern(c)?;
            c.ws(true);
            let dflt = pat_default(c)?;
            items.push(Some((pat, dflt)));
            c.ws(true);
            if !c.eat(",") {
                break;
            }
        }
        c.ws(true);
        c.expect("]")?;
        return Ok(Pat::Arr(items, None));
    }
    let (line, start) = (c.line(), c.i);
    let name = c.ident();
    match name {
        Some(n) if !is_kw(&n) => Ok(Pat::Name { name: n, line, span: Span::new(start, c.i) }),
        _ => c.fail("a name to bind"),
    }
}
/// Each name a pattern binds, with its projection of `base` (a default applies when the field is `undefined`, as in JS).
/// The projections are the parser's own: they have no span (CP-8). An object rest is `omit` of the named keys: Solid's
/// live view in reactive scope, a copy of it when `snap` (a `let`).
fn expand_pattern(pat: &Pat, base: Expr, out: &mut Vec<(String, Expr, usize, Span)>, snap: bool) {
    let syn = |k: ExprKind| Expr::new(k, Span::NONE);
    let dfl = |v: Expr, d: &Option<Expr>| match d {
        Some(d) => syn(ExprKind::If {
            c: Box::new(syn(ExprKind::Bin { op: "===".into(), l: Box::new(v.clone()), r: Box::new(syn(ExprKind::Lit(Lit::Undefined))) })),
            t: Box::new(d.clone()),
            f: Box::new(v),
        }),
        None => v,
    };
    match pat {
        Pat::Name { name, line, span } => out.push((name.clone(), base, *line, *span)),
        Pat::Obj(props, rest) => {
            for (key, p, d) in props {
                let v = syn(ExprKind::Member { o: Box::new(base.clone()), p: key.clone(), opt: false });
                expand_pattern(p, dfl(v, d), out, snap);
            }
            if let Some(r) = rest {
                let o = syn(ExprKind::Omit { e: Box::new(base.clone()), keys: props.iter().map(|(k, _, _)| k.clone()).collect() });
                expand_pattern(r, if snap { syn(ExprKind::Rec(vec![Field::Spread(o)])) } else { o }, out, snap);
            }
        }
        Pat::Arr(items, rest) => {
            for (i, it) in items.iter().enumerate() {
                if let Some((p, d)) = it {
                    let v = syn(ExprKind::Index { o: Box::new(base.clone()), i: Box::new(syn(ExprKind::Lit(Lit::Num(i as f64)))), opt: false });
                    expand_pattern(p, dfl(v, d), out, snap);
                }
            }
            if let Some(r) = rest {
                let f = syn(ExprKind::Member { o: Box::new(base.clone()), p: "slice".into(), opt: false });
                expand_pattern(r, syn(ExprKind::Call { f: Box::new(f), args: vec![syn(ExprKind::Lit(Lit::Num(items.len() as f64)))], targs: None, opt: false }), out, snap);
            }
        }
    }
}
/// A right side that is read again per name without asking twice: a name or a path of names.
fn is_path(e: &Expr) -> bool {
    match &e.k {
        ExprKind::Id(_) => true,
        ExprKind::Member { o, opt: false, .. } => is_path(o),
        _ => false,
    }
}
/// At a block's `{ … } = e` or `[ … ] = e`: a destructuring declaration, not a read in the view.
fn destructuring_ahead(c: &Cursor) -> bool {
    let open = c.peek();
    if open != '{' && open != '[' {
        return false;
    }
    let b = c.src.as_bytes();
    let (mut depth, mut j) = (0i64, c.i);
    while j < b.len() {
        let ch = b[j];
        if ch == b'{' || ch == b'[' {
            depth += 1;
        } else if ch == b'}' || ch == b']' {
            depth -= 1;
            if depth == 0 {
                break;
            }
        } else if ch == b'"' || ch == b'\'' {
            let q = ch;
            j += 1;
            while j < b.len() && b[j] != q && b[j] != b'\n' {
                if b[j] == b'\\' {
                    j += 1;
                }
                j += 1;
            }
        } else if ch == b'/' && b.get(j + 1) == Some(&b'/') {
            while j < b.len() && b[j] != b'\n' {
                j += 1;
            }
        } else if ch == b'/' && b.get(j + 1) == Some(&b'*') {
            let Some(end) = c.src[j + 2..].find("*/") else { return false };
            j += end + 3;
        } else if ch == b'<' || ch == b'`' {
            return false;
        }
        j += 1;
    }
    let rest = &c.src[(j + 1).min(c.src.len())..];
    let t = rest.trim_start_matches([' ', '\t']);
    t.starts_with('=') && !t.starts_with("==") && !t.starts_with("=>")
}
/// RG-4b: `{ a, b } = e` is one equation per name, each a projection of `e` that keeps updating.
fn parse_destructuring_decl(c: &mut Cursor) -> R<Vec<Decl>> {
    let (line, start) = (c.line(), c.i);
    let pat = parse_pattern(c)?;
    c.ws(true);
    c.expect("=")?;
    c.ws(true);
    // `[n, setN] = createSignal(0)`: JS_API's hint
    // — unless the module imports that name from a declared JS module (`[todos, setTodos] = createStore(…)`, MO-10i)
    let line0 = c.src[c.i..].split('\n').next().unwrap_or("");
    if let Some(m) = JS_APIS.captures(line0) {
        if m.get(0).is_some_and(|x| x.start() == 0) && !c.imported.contains(&m[1]) {
            return c.fail("a hook's pair is not .rx");
        }
    }
    let mut base = parse_expr(c)?;
    let mut out = vec![];
    if !is_path(&base) {
        c.temps += 1;
        let t = format!("$${}", c.temps);
        out.push(Decl::Eq { name: t.clone(), e: base, line, span: Span::new(start, c.i), deferred: false, key: None, ty: None, exported: false, per_row: None });
        base = Expr::new(ExprKind::Id(t), Span::NONE);
    }
    let mut names = vec![];
    expand_pattern(&pat, base, &mut names, false);
    for (name, e, line, span) in names {
        out.push(Decl::Eq { name, e, line, span, deferred: false, key: None, ty: None, exported: false, per_row: None });
    }
    Ok(out)
}
/// One declaration, or the several a destructuring declares.
fn parse_decls1(c: &mut Cursor) -> R<Vec<Decl>> {
    c.ws(true);
    let start = c.i;
    // 07 §2: `const x = e` is `x = e`
    if c.keyword("const") {
        c.ws(true);
        if destructuring_ahead(c) {
            return parse_destructuring_decl(c);
        }
        c.i = start;
    }
    if destructuring_ahead(c) {
        return parse_destructuring_decl(c);
    }
    let d = parse_decl(c)?;
    match c.row_fn.take() {
        // RG-2d: the row's fn, then the equation that maps it
        Some(mut f) => {
            f.set_span(d.span());
            Ok(vec![f, d])
        }
        None => Ok(vec![d]),
    }
}
/// RG-2d: `x = for y in xs { Decl*; e }` — each element of xs gets a row region, as a `for` row of a view does (RG-2a),
/// and x is the list of the rows' values. Written out as a fn of one value parameter that declares the row (`x·row`), and
/// an equation that instantiates it once per element (`per_row`; its argument `x·item` is the element). `·` is no RX
/// identifier character, so neither name can be written.
fn parse_rows(c: &mut Cursor, name: String, line: usize, ty: Option<String>) -> R<Decl> {
    c.keyword("for");
    c.ws(true);
    let y = c.ident_or("for name")?;
    c.ws(true);
    if !c.keyword("in") {
        return c.fail("in");
    }
    c.ws(true);
    let xs = parse_expr(c)?;
    c.ws(true);
    c.expect("{")?;
    let mut decls = vec![];
    loop {
        c.ws(true);
        if !looks_like_decl(c) {
            break;
        }
        decls.extend(parse_decls1(c)?);
        c.ws(true);
        c.eat(";");
    }
    c.ws(true);
    if c.starts_with("}") {
        return c.fail("the row's value after its declarations (`for y in xs { … ; value }`)");
    }
    let tail = parse_expr(c)?;
    c.ws(true);
    c.expect("}")?;
    let (fname, elem) = (format!("{name}·row"), format!("{name}·item"));
    let at = |k| Expr { k, span: Span::NONE };
    let e = at(ExprKind::Call { f: Box::new(at(ExprKind::Id(fname.clone()))), args: vec![at(ExprKind::Id(elem.clone()))], targs: None, opt: false });
    let param = Param { name: y, r#ref: false, rest: false, optional: false, ty: None };
    c.row_fn = Some(Decl::Fn { name: fname, tparams: None, params: vec![param], overloads: vec![], decls, tail, line, span: Span::NONE, ret: None, exported: false, row: true });
    Ok(Decl::Eq { name, e, line, span: Span::NONE, deferred: false, key: None, ty, exported: false, per_row: Some(Box::new(PerRow { elem, xs })) })
}

fn parse_decl(c: &mut Cursor) -> R<Decl> {
    c.ws(true);
    let start = c.i;
    let (scope, was) = (c.scope.len(), (c.values, c.arm));
    // what a declaration computes is a value (07 §5b); its own bodies of statements say otherwise (`parse_body`)
    (c.values, c.arm) = (true, false);
    let d = parse_decl_at(c);
    (c.values, c.arm) = was;
    c.scope.truncate(scope);
    let mut d = d?;
    d.set_span(Span::new(start, c.i));
    if let Some(name) = d.name() {
        if matches!(d, Decl::Source { .. }) { c.sources.insert(name.to_string()); }
        c.scope.push(name.to_string());
    }
    Ok(d)
}
// Overloads are type-only. Exactly one implementation determines the
// runtime calling convention and the reactive summary for every signature.
/// G7: `(A | B)` after `rejects`, the classes named.
fn class_list(c: &mut Cursor) -> R<Vec<String>> {
    c.ws(true);
    if c.starts_with("{") { return c.fail("`rejects` names what the action hands on, `rejects(NotFound | Offline)`: `rejects(Error)` is every failure"); }
    c.expect("(")?;
    let mut out = vec![];
    loop {
        c.ws(true);
        out.push(c.ident_or("an error class")?);
        c.ws(true);
        if c.eat(")") { return Ok(out); }
        c.expect("|")?;
    }
}

fn parse_fn(c: &mut Cursor, line: usize, exported: bool) -> R<Decl> {
    let mut header_line = line;
    let mut expected = None;
    let mut overloads = vec![];
    c.ws(true);
    loop {
        let start = c.i;
        let name = c.ident_or("fn name")?;
        if expected.as_ref().is_some_and(|n| n != &name) {
            return c.fail("overload signatures must immediately precede the same function");
        }
        c.ws(true);
        let tparams = type_params(c);
        c.ws(true);
        c.expect("(")?;
        c.ws(true);
        let mut params = vec![];
        let mut refs = vec![];
        while !c.starts_with(")") {
            let ref_at = c.i;
            let r = c.keyword("ref");
            c.ws(true);
            if r { refs.push((ref_at - start, c.i - start)); }
            let rest = c.eat("...");
            c.ws(true);
            let pname = c.ident_or("param")?;
            c.ws(false);
            let optional = c.eat("?");
            if rest && (r || optional) { return c.fail("a non-optional value rest parameter"); }
            if !rest && !optional && params.last().is_some_and(|p: &Param| p.optional) {
                return c.fail("an optional parameter after an optional parameter");
            }
            let ty = opt_type(c, false)?;
            c.scope.push(pname.clone());
            params.push(Param { name: pname, r#ref: r, rest, optional, ty });
            c.ws(true);
            if rest || !c.eat(",") {
                break;
            }
            c.ws(true);
        }
        c.expect(")")?;
        let ret = opt_type(c, true)?;
        let end = c.i;
        c.ws(true);
        if !c.starts_with("=>") && !c.starts_with("{") {
            if ret.is_none() || params.iter().any(|p| p.ty.is_none()) {
                return c.fail("an overload requires typed parameters and a return type");
            }
            // OV-1 (2026-12-13): an overload states types only. `ref` repeats the implementation's (checked below); the
            // contract words are the implementation's alone, as the checker and the printed signature read only it.
            if params.iter().any(|p| p.ty.as_deref().is_some_and(|t| !ty::ranges(t, &ty::MARKS).is_empty())) {
                return c.fail("contract words (`key`, `keyed`, `tracked`, `handler`) on the implementation's parameters only, not an overload's");
            }
            overloads.push(Overload { line: header_line, header: c.src[start..end].trim_end().to_owned(), refs: std::mem::take(&mut refs), params: params.iter().map(|p| (p.r#ref, p.rest)).collect() });
            expected = Some(name);
            c.eat(";");
            c.ws(true);
            header_line = c.line();
            if c.keyword("export") != exported { return c.fail("the same export visibility on every overload"); }
            c.ws(true);
            if !c.keyword("fn") { return c.fail("a function implementation after the overload signatures"); }
            c.ws(true);
            continue;
        }
        // OV-1: every overload takes `ref` and rest where the implementation does, at each position it has (TypeScript
        // checks the rest of the agreement, TS2394), so the one calling convention is the implementation's.
        // The implementation's rest gathers values, so an overload may take those positions as value parameters, or as
        // a rest (2026-12-14: solid-primitives' `update(object, keys, setter)` over `update(object, ...args)`).
        let rest_at = params.iter().position(|p| p.rest);
        let fits = |i: usize, r: bool, rest: bool| {
            let p = match rest_at { Some(at) if i >= at => params.get(at), _ => params.get(i) };
            match p { Some(p) if p.rest => !r, Some(p) => r == p.r#ref && !rest, None => false }
        };
        for o in &overloads {
            if !o.params.iter().enumerate().all(|(i, (r, rest))| fits(i, *r, *rest)) {
                return c.fail("an overload with `ref` and rest parameters where its implementation has them");
            }
        }
        if c.eat("=>") {
            c.ws(true);
            let tail = parse_expr(c)?;
            return Ok(Decl::Fn { name, tparams, params, overloads, decls: vec![], tail, line, span: Span::NONE, ret, exported, row: false });
        }
        c.expect("{")?;
        let mut decls = vec![];
        loop {
            c.ws(true);
            if !looks_like_decl(c) {
                break;
            }
            decls.extend(parse_decls1(c)?);
            c.ws(true);
            c.eat(";");
        }
        c.ws(true);
        // 07 §5b: `if (…) { return … }` and what follows it, or a `let`: the rest of the body is a value written as statements
        let tail = if c.rest().strip_prefix("if").is_some_and(|s| s.trim_start().starts_with('(')) || matches!(c.peek_ident().as_deref(), Some("let")) {
            parse_fn_value(c)?
        } else {
            c.keyword("return");
            c.ws(true);
            let tail = parse_expr(c)?;
            c.ws(true);
            c.eat(";");
            tail
        };
        c.ws(true);
        c.expect("}")?;
        return Ok(Decl::Fn { name, tparams, params, overloads, decls, tail, line, span: Span::NONE, ret, exported, row: false });
    }
}

fn parse_decl_at(c: &mut Cursor) -> R<Decl> {
    let line = c.line();
    let reexport = c.keyword("export");
    c.ws(true);
    let named = c.starts_with("{") || c.rest().strip_prefix("type").is_some_and(|s| s.trim_start().starts_with('{'));
    if reexport && !named {
        if c.keyword("fn") { return parse_fn(c, line, true); }
        if c.keyword("default") {
            c.ws(true);
            let mut d = parse_decl(c)?;
            match &mut d {
                Decl::Component { exported, is_default, .. } => {
                    *exported = true;
                    *is_default = true;
                }
                _ => return c.fail("export default: only a component is a module's default export (the app's entry, MO-1c)"),
            }
            return Ok(d);
        }
        let mut d = parse_decl(c)?;
        if matches!(d, Decl::Import { .. } | Decl::Effect { .. } | Decl::Provide { .. }) {
            return c.fail("export of a non-declaration");
        }
        d.set_exported();
        return Ok(d);
    }
    if reexport || c.keyword("import") {
        c.ws(true);
        if c.peek() == '"' || c.peek() == '\'' {
            // 07 §1a: `import "./styles.css"`, for its effect (a stylesheet, a polyfill)
            let from = match parse_primary(c)?.k {
                ExprKind::Lit(Lit::Str(s)) => s,
                _ => return c.fail("module path"),
            };
            if from.ends_with(".rx") {
                return c.fail(&format!("import \"{}\": an .rx module is imported for what it exports, `import {{ … }} from \"{}\"`", from, from));
            }
            return Ok(Decl::Import { reexport: false, type_only: false, names: vec![], from, pure: false, side: None, line, span: Span::NONE, fails: None, resolved: None, declared: None, declared_key: None, declared_errors: None, declared_error_fields: None, declared_pure: None, declared_side: None });
        }
        let type_only = c.rest().strip_prefix("type").is_some_and(|s| s.trim_start().starts_with('{')) && c.keyword("type");
        c.ws(true);
        let side = if (c.starts_with("server") || c.starts_with("client")) && IMPORT_SIDE.is_match(c.rest()) {
            if c.keyword("server") {
                Some(Side::Server)
            } else {
                c.keyword("client");
                Some(Side::Client)
            }
        } else {
            None
        };
        c.ws(true);
        let pure = c.keyword("pure");
        c.ws(true);
        let mut names = vec![];
        if c.eat("{") {
            c.ws(true);
            while !c.starts_with("}") {
                let name = c.ident_or("import name")?;
                let name_span = Span::new(c.i - name.len(), c.i);
                let mut alias_span = name_span;
                c.ws(true);
                let mut alias = name.clone();
                if c.keyword("as") {
                    c.ws(true);
                    alias = c.ident_or("alias")?;
                    alias_span = Span::new(c.i - alias.len(), c.i);
                    c.ws(true);
                }
                if !reexport && !type_only { c.imported.insert(alias.clone()); }
                names.push(ImportName { name, alias, name_span, alias_span });
                if !c.eat(",") {
                    break;
                }
                c.ws(true);
            }
            c.expect("}")?;
        } else {
            let name = c.ident_or("import name")?;
            c.imported.insert(name.clone());
            let alias_span = Span::new(c.i - name.len(), c.i);
            names.push(ImportName { name: "default".into(), alias: name, name_span: alias_span, alias_span });
        }
        c.ws(true);
        if !c.keyword("from") {
            return c.fail("from");
        }
        c.ws(true);
        let from = match parse_primary(c)?.k {
            ExprKind::Lit(Lit::Str(s)) => s,
            _ => return c.fail("module path"),
        };
        let save = c.i;
        c.ws(false);
        let mk = |fails| Decl::Import { reexport, type_only, names, from, pure, side, line, span: Span::NONE, fails, resolved: None, declared: None, declared_key: None, declared_errors: None, declared_error_fields: None, declared_pure: None, declared_side: None };
        if !type_only && !reexport && c.keyword("fails") {
            c.ws(true);
            let fails = parse_classes(c)?.unwrap_or_else(|| vec!["Error".to_string()]);
            return Ok(mk(Some(fails)));
        }
        c.i = save;
        return Ok(mk(None));
    }
    if c.starts_with("error") && ERROR_DECL.is_match(c.rest()) {
        c.keyword("error");
        c.ws(true);
        let name = c.ident_or("error class name")?;
        c.ws(false);
        let mut params = vec![];
        let mut ptypes = vec![];
        if c.eat("(") {
            c.ws(true);
            while !c.starts_with(")") {
                params.push(c.ident_or("field")?);
                ptypes.push(opt_type(c, false)?);
                c.ws(true);
                if !c.eat(",") {
                    break;
                }
                c.ws(true);
            }
            c.expect(")")?;
        }
        let save = c.i;
        c.ws(false);
        if c.eat("=>") {
            c.ws(true);
            let msg = parse_expr(c)?;
            return Ok(Decl::Error { name, params, ptypes, msg: Some(msg), line, span: Span::NONE, exported: false });
        }
        c.i = save;
        return Ok(Decl::Error { name, params, ptypes, msg: None, line, span: Span::NONE, exported: false });
    }
    if (c.starts_with("type") || c.starts_with("interface")) && TYPE_DECL.is_match(c.rest()) {
        let t0 = c.i;
        let _ = c.keyword("type") || c.keyword("interface");
        c.ws(true);
        let name = c.ident_or("type name")?;
        c.ws(true);
        type_params(c); // retained verbatim in TypeDecl.text
        c.ws(true);
        if c.eat("=") {
            c.ws(true);
            parse_type(c, false, true)?;
        } else {
            c.expect("{")?;
            let mut depth = 1;
            while !c.eof() && depth != 0 {
                if c.peek() == '{' {
                    depth += 1;
                }
                if c.peek() == '}' {
                    depth -= 1;
                }
                c.bump();
            }
        }
        return Ok(Decl::TypeDecl { name, line, span: Span::NONE, text: c.src[t0..c.i].to_string(), exported: false });
    }
    if c.keyword("source") {
        c.ws(true);
        let name = c.ident_or("source name")?;
        let (ty, mut key) = split_key(opt_type(c, false)?);
        c.ws(true);
        if c.starts_with("key") && SOURCE_KEY.is_match(c.rest()) {
            c.keyword("key");
            c.ws(true);
            key = Some(c.ident_or("key name")?);
            c.ws(true);
        }
        if c.eat(":=") {
            c.ws(true);
            let init = parse_expr(c)?;
            return Ok(Decl::Source { name, init, line, span: Span::NONE, question: false, ty, exported: false, key });
        }
        c.expect("=")?;
        c.ws(true);
        let init = parse_expr(c)?;
        return Ok(Decl::Source { name, init, line, span: Span::NONE, question: true, ty, exported: false, key });
    }
    if c.keyword("effect") {
        c.ws(true);
        let changes = c.keyword("changes");
        c.ws(true);
        c.expect("(")?;
        c.ws(true);
        let mut inputs = vec![];
        while !c.starts_with(")") {
            inputs.push(parse_expr(c)?);
            c.ws(true);
            if !c.eat(",") {
                break;
            }
            c.ws(true);
        }
        c.expect(")")?;
        c.ws(true);
        let body = parse_body(c)?;
        if changes && inputs.is_empty() {
            return c.fail("effect changes requires at least one input");
        }
        return Ok(Decl::Effect { changes, inputs, body, line, span: Span::NONE });
    }
    if c.keyword("deferred") {
        c.ws(true);
        let name = c.ident_or("deferred name")?;
        let ty = opt_type(c, false)?;
        c.ws(true);
        c.expect("=")?;
        c.ws(true);
        let e = parse_expr(c)?;
        return Ok(Decl::Eq { name, e, line, span: Span::NONE, deferred: true, key: None, ty, exported: false, per_row: None });
    }
    if c.keyword("action") {
        c.ws(true);
        let name = c.ident_or("action name")?;
        c.ws(true);
        c.expect("(")?;
        c.ws(true);
        let mut params = vec![];
        let mut ptypes = vec![];
        let mut optional_from = None;
        while !c.starts_with(")") {
            let param = c.ident_or("param")?;
            c.ws(false);
            if c.eat("?") { optional_from.get_or_insert(params.len()); }
            else if optional_from.is_some() { return c.fail("an optional parameter after an optional parameter"); }
            params.push(param);
            ptypes.push(opt_type(c, false)?);
            c.ws(true);
            if !c.eat(",") { break; }
            c.ws(true);
        }
        c.expect(")")?;
        c.ws(true);
        // G7 (2026-12-13): `rejects(A | B)` — the failures the action hands to its caller's promise (R-f-6)
        let rejects = if c.keyword("rejects") { Some(class_list(c)?) } else { None };
        c.ws(true);
        c.scope.extend(params.iter().cloned());
        let body = parse_body(c)?;
        return Ok(Decl::Action { name, params, ptypes, optional_from, rejects, body, line, span: Span::NONE, exported: false });
    }
    if c.starts_with("server") && SERVER_DECL.is_match(c.rest()) {
        c.keyword("server");
        c.ws(true);
        if c.keyword("action") {
            return c.fail("`server fn` (SF-1: one form — it is io when its body is; there is no `server action`)");
        }
        c.keyword("fn");
        c.ws(true);
        let name = c.ident_or("server function name")?;
        c.ws(true);
        c.expect("(")?;
        c.ws(true);
        let (params, ptypes) = params_typed(c)?;
        c.expect(")")?;
        let ret = opt_type(c, true)?;
        c.ws(true);
        c.scope.extend(params.iter().cloned());
        let body = parse_body(c)?;
        return Ok(Decl::Server { name, params, ptypes, ret, body, line, span: Span::NONE, exported: false });
    }
    if c.keyword("context") {
        c.ws(true);
        let name = c.ident_or("context name")?;
        c.ws(false);
        let mut ty = None;
        let mut source = false;
        if c.peek() == ':' && c.peek_at(1) != '=' {
            c.bump();
            c.ws(true);
            source = c.keyword("source");
            c.ws(true);
            ty = Some(parse_type(c, false, true)?);
        }
        let save = c.i;
        c.ws(false);
        if c.peek() == '=' && c.peek_at(1) != '=' && c.peek_at(1) != '>' {
            c.bump();
            c.ws(true);
            let dflt = parse_expr(c)?;
            return Ok(Decl::Context { name, ty, source, dflt: Some(dflt), line, span: Span::NONE, exported: false });
        }
        c.i = save;
        return Ok(Decl::Context { name, ty, source, dflt: None, line, span: Span::NONE, exported: false });
    }
    if c.keyword("provide") {
        c.ws(true);
        let name = c.ident_or("provide name")?;
        c.ws(true);
        c.expect("=")?;
        c.ws(true);
        let e = parse_expr(c)?;
        return Ok(Decl::Provide { name, e, line, span: Span::NONE });
    }
    if c.keyword("fn") { return parse_fn(c, line, false); }
    if c.keyword("component") {
        c.ws(true);
        let name = c.ident_or("component name")?;
        c.ws(true);
        let tparams = type_params(c);
        c.ws(true);
        c.expect("(")?;
        c.ws(true);
        // RG-4b: `component C({ a, b })` — each name a projection of props
        let sig = if c.peek() == '{' { Some(parse_pattern(c)?) } else { None };
        let no_props = sig.is_none() && c.peek() == ')'; // `component C()`: no props (RG-4b)
        let props = if sig.is_some() || c.peek() == ')' { "props".to_string() } else { c.ident_or("props name")? };
        let props_type = opt_type(c, false)?;
        c.ws(true);
        c.expect(")")?;
        c.ws(true);
        c.expect("{")?;
        let (mut decls, view) = parse_block_body(c)?;
        if let Some(sig) = &sig {
            let mut names = vec![];
            expand_pattern(sig, Expr::new(ExprKind::Id(props.clone()), Span::NONE), &mut names, false);
            let pre: Vec<Decl> = names.into_iter().map(|(name, e, line, span)| Decl::Eq { name, e, line, span, deferred: false, key: None, ty: None, exported: false, per_row: None }).collect();
            decls.splice(0..0, pre);
        }
        return Ok(Decl::Component { name, tparams, props, decls, view, line, span: Span::NONE, props_type, no_props, exported: false, is_default: false });
    }
    let save = c.i;
    if c.keyword("const") {
        let at = c.i;
        c.ws(true);
        // `const [n, setN] = useState(0)`: the habit is named, not read
        if JS_APIS.captures(c.rest().split('\n').next().unwrap_or("")).is_some_and(|m| !c.imported.contains(&m[1])) {
            c.i = save;
            return c.fail("declaration");
        }
        if c.i == at { return c.fail("a name after `const`"); }
    }
    let name = c.ident();
    c.ws(false);
    let mut key = None;
    let mut ty = None;
    let plain = name.as_deref().is_some_and(|n| !is_kw(n));
    if plain {
        let (t, k) = split_key(opt_type(c, false)?);
        ty = t;
        key = k;
        c.ws(false);
    }
    if plain && c.starts_with("key") && EQ_KEY.is_match(c.rest()) {
        c.keyword("key");
        c.ws(true);
        key = Some(c.ident_or("key name")?);
        c.ws(false);
    }
    if plain && c.peek() == '=' && c.peek_at(1) != '=' && c.peek_at(1) != '>' {
        c.bump();
        c.ws(true);
        if c.rest().strip_prefix("for").is_some_and(|s| s.starts_with(char::is_whitespace)) && ROWS_AHEAD.is_match(c.rest()) {
            if key.is_some() {
                return c.fail("a row list (`x = for y in xs { … }`) keeps its rows by element: no `key` on it (key the list it maps, ST-4)");
            }
            return parse_rows(c, name.unwrap(), line, ty);
        }
        let e = parse_expr(c)?;
        return Ok(Decl::Eq { name: name.unwrap(), e, line, span: Span::NONE, deferred: false, key, ty, exported: false, per_row: None });
    }
    c.i = save;
    if c.peek_ident().is_some() && WRITE_AHEAD.is_match(c.rest()) {
        return c.fail("W-2: write in reactive scope (no statement position)");
    }
    if matches!(c.peek_ident().as_deref(), Some("let" | "var")) {
        return c.fail("an equation is written `LIMIT = 3` or `const LIMIT = 3`; a value that changes is `source LIMIT := 3`");
    }
    c.fail("declaration")
}

/// One level deeper for what `f` parses (`Cursor::enter`).
fn nested<T>(c: &mut Cursor, f: impl FnOnce(&mut Cursor) -> R<T>) -> R<T> {
    c.enter()?;
    let r = f(c);
    c.depth -= 1;
    r
}
/// A chain's links are levels of what it builds: what `f` entered is taken back as it ends.
fn chain<T>(c: &mut Cursor, f: impl FnOnce(&mut Cursor) -> R<T>) -> R<T> {
    let base = c.depth;
    let r = f(c);
    c.depth = base;
    r
}
pub fn parse_block(c: &mut Cursor) -> R<Vec<Stmt>> {
    nested(c, parse_block0)
}
fn parse_block0(c: &mut Cursor) -> R<Vec<Stmt>> {
    c.ws(true);
    c.expect("{")?;
    c.ws(true);
    let scope = c.scope.len();
    let out = parse_block_stmts(c);
    c.scope.truncate(scope);
    let out = out?;
    c.expect("}")?;
    Ok(out)
}
fn parse_block_stmts(c: &mut Cursor) -> R<Vec<Stmt>> {
    let mut out = vec![];
    while !c.starts_with("}") {
        let start = c.i;
        out.push(parse_stmt(c)?);
        out.append(&mut c.pending);
        c.ws(true);
        c.eat(";");
        c.ws(true);
        // Recovery can synthesize an empty expression without consuming
        // the unexpected token. Let declaration recovery resynchronize.
        if c.i == start { return c.fail("statement or closing brace"); }
    }
    Ok(out)
}
/// The body of an action, an effect, a server function: statements that run, not a value (07 §5b), its locals settled.
fn parse_body(c: &mut Cursor) -> R<Vec<Stmt>> {
    let was = (std::mem::replace(&mut c.values, false), std::mem::take(&mut c.assigns), std::mem::take(&mut c.consts));
    let body = parse_block(c).and_then(|mut ss| match settle(c, &mut ss)?.first() {
        Some((_, at)) => assignment(c, *at),
        None => Ok(ss),
    });
    (c.values, c.assigns, c.consts) = was;
    body
}
/// `x = e` where nothing is assigned: the write or the `let` it stands for.
fn assignment<T>(c: &mut Cursor, at: usize) -> R<T> {
    c.i = at;
    c.fail("expected ':='")
}
/// 07 §5a: the assignments of a body to its own `let`s (locals.rs); what it assigns that is no local of it.
fn settle(c: &mut Cursor, ss: &mut Vec<Stmt>) -> R<Vec<(String, usize)>> {
    locals::settle(ss, &c.consts, &c.assigns).or_else(|bad| {
        let (at, why) = match bad {
            Bad::Const(x, at) => (at, format!("`{x}` is bound once: declare it `let {x} = …` in this body to assign it")),
            Bad::Fn(x, at) => (at, format!("`{x}` is assigned a function: a local that changes holds data. Choose the function where it is bound, `let {x} = c ? f : g`")),
            Bad::Many(at) => (at, "this body assigns its locals more than 24 times: compute a part of it in a `fn`".to_string()),
        };
        c.i = at;
        c.refuse("ASSIGNMENT", &why)
    })
}
/// 07 §5b: the rest of a fn's body, from its first `if (…)` or `let`: statements that only compute and answer a value.
fn parse_fn_value(c: &mut Cursor) -> R<Expr> {
    let start = c.i;
    let was = (std::mem::take(&mut c.assigns), std::mem::take(&mut c.consts), c.scope.len());
    let ss = parse_block_stmts(c);
    let out = ss.and_then(|mut ss| { let steps = settle(c, &mut ss)?; value(c, &ss, true, steps) });
    (c.assigns, c.consts) = (was.0, was.1);
    c.scope.truncate(was.2);
    match out? {
        Some(e) => Ok(e),
        None => {
            c.i = start;
            c.refuse("PARSE", "a fn computes a value: `x = e`, `const`, `if (…) { return … }` and a `return` (or a last expression) on every way through. For a loop use `map`, `filter` or `reduce`, and for a value that depends on a test `x = c ? a : b`; assigning a `let` again, a write and an `await` belong in an action")
        }
    }
}
/// What `ss` computes, if it does only that. `steps`: the names it gives with `x = e`, none of which may be bound around it.
fn value(c: &mut Cursor, ss: &[Stmt], tail: bool, steps: Vec<(String, usize)>) -> R<Option<Expr>> {
    if let Some((_, at)) = steps.iter().find(|(n, _)| c.scope.contains(n)) { return assignment(c, *at); }
    let depth = c.depth;
    for _ in 0..locals::steps(ss) { c.enter()?; }
    c.depth = depth;
    let e = locals::value_of(ss, tail);
    if e.is_some() { c.steps.extend(steps); }
    Ok(e)
}

pub fn parse_stmts(src: &str) -> R<Vec<Stmt>> {
    let mut c = Cursor::new(src);
    let mut out = vec![];
    c.ws(true);
    while !c.eof() {
        out.push(parse_stmt(&mut c)?);
        out.append(&mut c.pending);
        c.ws(true);
        c.eat(";");
        c.ws(true);
    }
    match settle(&mut c, &mut out)?.first() {
        Some((_, at)) => { let at = *at; assignment(&mut c, at) }
        None => Ok(out),
    }
}

fn parse_path(c: &mut Cursor) -> R<Vec<PathSeg>> {
    let mut path = vec![];
    loop {
        if c.eat(".") {
            path.push(PathSeg::Name(c.ident_or("member")?));
        } else if c.eat("[") {
            c.ws(true);
            path.push(PathSeg::Expr(parse_expr(c)?));
            c.ws(true);
            c.expect("]")?;
        } else {
            break;
        }
    }
    Ok(path)
}

fn parse_stmt(c: &mut Cursor) -> R<Stmt> {
    nested(c, parse_stmt0)
}
fn parse_stmt0(c: &mut Cursor) -> R<Stmt> {
    c.ws(true);
    let start = c.i;
    if c.keyword("guess") {
        c.ws(true);
        let name = c.ident_or("target")?;
        let path = parse_path(c)?;
        c.ws(true);
        c.expect(":=")?;
        c.ws(true);
        let e = parse_expr(c)?;
        return Ok(st(start, StmtKind::Optimistic { target: Target { name, path, ctx: None }, e }, c));
    }
    if c.keyword("refresh") {
        c.ws(true);
        return Ok(st(start, StmtKind::Refresh(c.ident_or("name")?), c));
    }
    if c.keyword("affects") {
        c.ws(true);
        return Ok(st(start, StmtKind::Affects(c.ident_or("name")?), c));
    }
    if c.keyword("action") {
        c.ws(true);
        return Ok(st(start, StmtKind::Action(parse_body(c)?), c));
    }
    let constant = c.keyword("const");
    if constant || c.keyword("let") {
        if constant { c.consts.insert(start); }
        c.ws(true);
        if c.peek() == '{' || c.peek() == '[' {
            // 07 §5: a destructuring local — each name a snapshot, as in JS
            let pat = parse_pattern(c)?;
            c.ws(true);
            c.expect("=")?;
            c.ws(true);
            let mut base = parse_expr(c)?;
            let mut out = vec![];
            if !is_path(&base) {
                c.temps += 1;
                let t = format!("$${}", c.temps);
                out.push(st(start, StmtKind::Let { name: t.clone(), e: base, ty: None }, c));
                base = Expr::new(ExprKind::Id(t), Span::NONE);
            }
            let mut names = vec![];
            expand_pattern(&pat, base, &mut names, true);
            for (name, e, _, span) in names {
                if constant { c.consts.insert(span.start as usize); }
                c.scope.push(name.clone());
                out.push(Stmt { k: StmtKind::Let { name, e, ty: None }, to: None, span, line: st_line(start, c) });
            }
            if out.is_empty() {
                return c.fail("a destructuring that binds nothing");
            }
            let first = out.remove(0);
            c.pending.extend(out);
            return Ok(first);
        }
        let name = c.ident_or("let name")?;
        let ty = opt_type(c, false)?;
        c.ws(true);
        c.expect("=")?;
        c.ws(true);
        let e = parse_expr(c)?;
        c.scope.push(name.clone());
        return Ok(st(start, StmtKind::Let { name, e, ty }, c));
    }
    if c.keyword("try") {
        c.ws(true);
        let body = parse_block(c)?;
        c.ws(true);
        let mut catch_name = None;
        let mut handler = None;
        let mut fin = None;
        let mut catch_classes = None;
        if c.keyword("catch") {
            c.ws(true);
            if c.eat("(") {
                c.ws(true);
                catch_name = Some(c.ident_or("catch name")?);
                c.ws(false);
                if c.eat(":") {
                    catch_classes = parse_classes(c)?;
                }
                c.ws(true);
                c.expect(")")?;
            }
            c.ws(true);
            handler = Some(parse_block(c)?);
            c.ws(true);
        }
        if c.keyword("finally") {
            c.ws(true);
            fin = Some(parse_block(c)?);
        }
        if handler.is_none() && fin.is_none() {
            return c.fail("catch or finally");
        }
        return Ok(st(start, StmtKind::Try { body, catch_name, catch_classes, handler, fin }, c));
    }
    if c.keyword("throw") {
        c.ws(true);
        return Ok(st(start, StmtKind::Throw(parse_expr(c)?), c));
    }
    if c.keyword("return") {
        c.ws(false);
        if c.peek() == '}' || c.peek() == ';' || c.peek() == '\n' || c.eof() {
            return Ok(st(start, StmtKind::Return(None), c));
        }
        let e = parse_expr(c)?;
        // 07 §5: `return await e` (with its `catch` too) is the `let` that waits, then the return of what it holds
        if matches!(&e.k, ExprKind::Await { .. }) || matches!(&e.k, ExprKind::Catch { e, .. } if matches!(e.k, ExprKind::Await { .. })) {
            c.temps += 1;
            let t = format!("$${}", c.temps);
            let end = st(start, StmtKind::Return(Some(Expr::new(ExprKind::Id(t.clone()), Span::NONE))), c);
            c.pending.push(end);
            return Ok(st(start, StmtKind::Let { name: t, e, ty: None }, c));
        }
        return Ok(st(start, StmtKind::Return(Some(e)), c));
    }
    if c.keyword("if") {
        c.ws(true);
        c.expect("(")?;
        c.ws(true);
        let cond = parse_expr(c)?;
        c.ws(true);
        c.expect(")")?;
        c.ws(true);
        let t = if c.peek() == '{' { parse_block(c)? } else { let mut v = vec![parse_stmt(c)?]; v.append(&mut c.pending); v };
        c.ws(true);
        let mut f = vec![];
        if c.keyword("else") {
            c.ws(true);
            f = if c.peek() == '{' { parse_block(c)? } else { let mut v = vec![parse_stmt(c)?]; v.append(&mut c.pending); v };
        }
        return Ok(st(start, StmtKind::Sif { c: cond, t, f }, c));
    }
    // 07 §5: `for (const x of e) { … }` — a loop over what `e` holds now, its body imperative scope
    if c.keyword("for") {
        c.ws(true);
        c.expect("(")?;
        c.ws(true);
        if !(c.keyword("const") || c.keyword("let")) {
            return c.fail("`for (const x of e) { … }`: the loop of imperative scope binds one name per turn");
        }
        c.ws(true);
        let name = c.ident_or("loop variable")?;
        c.ws(true);
        if !c.keyword("of") {
            return c.fail("`of`: the loop of imperative scope is `for (const x of e) { … }`");
        }
        c.ws(true);
        let e = parse_expr(c)?;
        c.ws(true);
        c.expect(")")?;
        c.ws(true);
        c.scope.push(name.clone());
        let body = parse_block(c)?;
        c.scope.pop();
        return Ok(st(start, StmtKind::For { name, e, body }, c));
    }
    // write?  target := expr
    let save = c.i;
    let mut name = c.ident();
    let mut ctx = false;
    if name.as_deref() == Some("use") {
        c.ws(true);
        name = Some(c.ident_or("provision name")?);
        ctx = true;
    }
    if let Some(n) = name {
        if !is_kw(&n) || ctx {
            let path = parse_path(c)?;
            c.ws(false);
            if c.eat(":=") {
                c.ws(true);
                let e = parse_expr(c)?;
                let target = Target { name: n, path, ctx: Some(ctx) };
                // 07 §5: `x := await e` (with its `catch` too) is the `let` that waits, then the write of what it holds. A
                // computed key would be read after the wait though it is written before it, so that one stays two steps
                let waits = matches!(&e.k, ExprKind::Await { .. }) || matches!(&e.k, ExprKind::Catch { e, .. } if matches!(e.k, ExprKind::Await { .. }));
                if waits && target.path.iter().all(|p| !matches!(p, PathSeg::Expr(k) if !matches!(k.k, ExprKind::Lit(_)))) {
                    c.temps += 1;
                    let t = format!("$${}", c.temps);
                    let write = st(start, StmtKind::Write { target, e: Expr::new(ExprKind::Id(t.clone()), Span::NONE) }, c);
                    c.pending.push(write);
                    return Ok(st(start, StmtKind::Let { name: t, e, ty: None }, c));
                }
                return Ok(st(start, StmtKind::Write { target, e }, c));
            }
            // 07 §5a: a local assigned again, or a step of a value; `settle` says which
            if path.is_empty() && !ctx && c.peek() == '=' && !matches!(c.peek_at(1), '=' | '>') {
                c.assigns.insert(start, c.i);
                c.bump();
                c.ws(true);
                let e = parse_expr(c)?;
                return Ok(Stmt { to: Some(n.into()), ..st(start, StmtKind::Expr(e), c) });
            }
        }
    }
    c.i = save;
    Ok(st(start, StmtKind::Expr(parse_expr(c)?), c))
}

// ---- expressions ----
/// An expression, with any trailing `catch (x: A | B) => alt` (R-f-4).
pub fn parse_expr(c: &mut Cursor) -> R<Expr> {
    chain(c, parse_expr0)
}
fn parse_expr0(c: &mut Cursor) -> R<Expr> {
    let mut e = parse_expr_no_catch(c)?;
    let start = e.span.start as usize;
    loop {
        let save = c.i;
        c.ws(true);
        let clause = c.i;
        if !c.keyword("catch") {
            c.i = save;
            return Ok(e);
        }
        c.enter()?;
        c.ws(true);
        let mut name = None;
        let mut classes = None;
        if c.eat("(") {
            c.ws(true);
            name = Some(c.ident_or("catch name")?);
            c.ws(false);
            if c.eat(":") {
                classes = parse_classes(c)?;
            }
            c.ws(true);
            c.expect(")")?;
            c.ws(true);
        }
        c.expect("=>")?;
        c.ws(true);
        let alt = parse_expr_no_catch(c)?;
        // Keep the enclosing declaration available to the editor. A lost
        // component would otherwise give a second error at every use site.
        if c.starts_with("->") && matches!(e.k, ExprKind::Await { init: None, .. }) {
            let (at, line) = (c.i, c.line());
            c.i += 2;
            c.ws(true);
            let seed = parse_unary(c)?;
            let (head, initial, handler) = (c.src[start..clause].trim(), c.src[at..c.i].trim(), c.src[clause..at].trim());
            let example = if c.src[start..c.i].contains(['\n', '`']) || c.src[start..c.i].chars().count() > 160 {
                "await load(id) -> initial catch => fallback".to_string()
            } else { format!("{head} {initial} {handler}") };
            let error = ParseError(format!("line {line}: the initial value goes before `catch`. Write `{example}`"), Some(at), None, "PARSE");
            if !c.recover { return Err(error); }
            c.errors.push(error);
            if let ExprKind::Await { init, .. } = &mut e.k { *init = Some(Box::new(seed)); }
        }
        e = Expr::new(ExprKind::Catch { e: Box::new(e), name, classes, alt: Box::new(alt) }, Span::new(start, c.i));
    }
}

fn draft_ahead(c: &Cursor) -> bool {
    if !(c.starts_with("draft") && DRAFT.is_match(c.rest())) {
        return false;
    }
    let b = c.src.as_bytes();
    let mut i = c.i + 5;
    let mut depth = 0;
    while i < b.len() {
        let ch = b[i];
        if ch == b'(' {
            depth += 1;
        } else if ch == b')' {
            depth -= 1;
            if depth == 0 {
                break;
            }
        }
        i += 1;
    }
    let from = (i + 1).min(c.src.len());
    c.src.is_char_boundary(from) && BRACE_AHEAD.is_match(&c.src[from..])
}

fn parse_expr_no_catch(c: &mut Cursor) -> R<Expr> {
    nested(c, parse_expr_no_catch0)
}
fn parse_expr_no_catch0(c: &mut Cursor) -> R<Expr> {
    c.ws(true);
    let start = c.i;
    if draft_ahead(c) {
        c.keyword("draft");
        c.ws(true);
        c.expect("(")?;
        c.ws(true);
        let seed = parse_expr(c)?;
        c.ws(true);
        c.expect(")")?;
        c.ws(true);
        let body = parse_body(c)?;
        return Ok(ex(start, ExprKind::Draft { seed: Box::new(seed), body }, c));
    }
    {
        // 07 §3: TS arrow functions, verbatim — `x => e`, `(a, b) => e`
        let save = c.i;
        let mut params = vec![];
        let mut ptypes: Vec<Option<String>> = vec![];
        let mut ok = false;
        let mut rest = false;
        let mut optional_from = None;
        let mut ret = None;
        let (arm, scope) = (c.arm, c.scope.len());
        if c.peek() == '(' {
            c.bump();
            c.ws(true);
            ok = true;
            while !c.starts_with(")") {
                rest = c.eat("...");
                match c.ident() {
                    Some(id) => params.push(id),
                    None => {
                        ok = false;
                        break;
                    }
                }
                c.ws(true);
                if !rest && c.eat("?") {
                    optional_from.get_or_insert(params.len() - 1);
                    c.ws(true);
                } else if !rest && optional_from.is_some() {
                    ok = false;
                    break;
                }
                // 07 §3: `(v: string) => …`, the type is TypeScript's
                if c.starts_with(":") && !c.starts_with(":=") {
                    // `:=` is a write, not a type; a type that does not parse is not an arrow's parameter
                    c.bump();
                    c.ws(true);
                    match parse_type(c, false, true) {
                        Ok(t) if !t.trim().is_empty() => ptypes.push(Some(t.trim().to_string())),
                        _ => {
                            ok = false;
                            break;
                        }
                    }
                    c.ws(true);
                } else {
                    ptypes.push(None);
                }
                if rest || !c.eat(",") {
                    break;
                }
                c.ws(true);
            }
            if ok && c.eat(")") {
                c.ws(false);
                // `(x: T): U => e`, the answer's type
                if c.peek() == ':' && c.peek_at(1) != '=' {
                    let at = c.i;
                    c.bump();
                    c.ws(true);
                    ret = parse_type(c, true, false).ok().filter(|_| c.starts_with("=>"));
                    if ret.is_none() { c.i = at; }
                }
                ok = c.starts_with("=>");
            } else {
                ok = false;
            }
        } else if let Some(id) = c.ident() {
            if !is_kw(&id) {
                params.push(id);
                c.ws(false);
                ok = c.starts_with("=>");
            }
        }
        if ok {
            c.expect("=>")?;
            c.ws(true);
            c.scope.extend(params.iter().cloned());
            let f = parse_arrow_body(c);
            c.scope.truncate(scope);
            // `c ? (a) : b => e`: the arrow is `b => e`, unless the conditional's own `:` follows
            let whole = ret.is_none() || !arm || { let at = c.i; c.ws(true); let more = c.peek() == ':'; c.i = at; more };
            if whole {
                let (body, stmts) = f?;
                return Ok(ex(start, ExprKind::Fn { params, rest, optional_from, body: Box::new(body), stmts, ptypes, ret }, c));
            }
        }
        c.i = save;
    }
    if c.keyword("fn") {
        c.ws(true);
        c.expect("(")?;
        c.ws(true);
        let mut params = vec![];
        while !c.starts_with(")") {
            params.push(c.ident_or("param")?);
            c.ws(true);
            if !c.eat(",") {
                break;
            }
            c.ws(true);
        }
        c.expect(")")?;
        c.ws(true);
        c.expect("=>")?;
        c.ws(true);
        let body = parse_expr(c)?;
        return Ok(ex(start, ExprKind::Fn { rest: false, optional_from: None, ptypes: vec![None; params.len()], params, body: Box::new(body), stmts: None, ret: None }, c));
    }
    let cond = parse_bin(c, 0)?;
    c.ws(false);
    if c.starts_with("as") && AS_TYPE.is_match(c.rest()) {
        // An editor keeps the expression and the surrounding declaration
        // so a cast inside a helper does not unbind it at all its callers.
        let e = ParseError(format!("line {}: Give the binding or function result a checked type in place of an `as` cast. For example, write `items: string[] = []` or `fn make(): Row => …`. For text from an input or a URL, look it up in the list of what it can be: `KINDS.find(k => k === text) ?? KINDS[0]`", c.line()), Some(c.i), None, "PARSE");
        if !c.recover { return Err(e); }
        c.errors.push(e);
        c.i += 2;
        c.ws(true);
        parse_type(c, false, true)?;
    }
    if c.starts_with(":=") {
        return c.fail("W-2: write in reactive scope (no statement position)");
    }
    if c.peek() == '?' && c.peek_at(1) != '.' {
        c.bump();
        c.ws(true);
        let arm = std::mem::replace(&mut c.arm, true);
        let t = parse_expr_no_catch(c);
        c.arm = arm;
        let t = t?;
        c.ws(true);
        c.expect(":")?;
        c.ws(true);
        let f = parse_expr_no_catch(c)?;
        return Ok(ex(cond.span.start as usize, ExprKind::If { c: Box::new(cond), t: Box::new(t), f: Box::new(f) }, c));
    }
    Ok(cond)
}

/// An arrow's body, after its `=>`: an expression, or a block. A block is the value it computes where only a value can be
/// (07 §5b), and wherever it names its steps as a fn does (`x = e`, then the result); else statements that run.
fn parse_arrow_body(c: &mut Cursor) -> R<(Expr, Option<Vec<Stmt>>)> {
    let was = (std::mem::take(&mut c.assigns), std::mem::take(&mut c.consts), std::mem::replace(&mut c.arm, false));
    let out = parse_arrow_body0(c, was.2);
    (c.assigns, c.consts, c.arm) = was;
    out
}
fn parse_arrow_body0(c: &mut Cursor, arm: bool) -> R<(Expr, Option<Vec<Stmt>>)> {
    if c.peek() == '{' {
        let (at, noted) = (c.i, c.steps.len());
        let mut block = None;
        match parse_block(c) {
            // refused for its depth, or for what it assigns: no other reading of it is any better
            Err(e) if e.3 == "NESTING_TOO_DEEP" || !c.assigns.is_empty() => return Err(e),
            Err(e) => block = Some(e),
            Ok(mut stmts) if stmts.iter().any(|st| st.to.is_some() || !matches!(&st.k, StmtKind::Expr(Expr { k: ExprKind::Id(_), .. }))) => {
                let steps = settle(c, &mut stmts)?;
                let named = steps.first().map(|s| s.1);
                if c.values || named.is_some() {
                    if let Some(e) = value(c, &stmts, named.is_some(), steps)? { return Ok((e, None)); }
                }
                if let Some(at) = named { return assignment(c, at); }
                return Ok((Expr::made(ExprKind::Lit(Lit::Undefined)), Some(stmts)));
            }
            _ => {}
        }
        c.steps.truncate(noted);
        c.assigns.clear();
        c.i = at;
        c.arm = arm;
        // neither reads: the reading that went further says what is wrong
        return parse_expr(c).map(|e| (e, None)).map_err(|e| match block { Some(b) if b.1 > e.1 => b, _ => e });
    }
    c.arm = arm;
    Ok((parse_expr(c)?, None))
}

const LEVELS: &[&[&str]] = &[&["??"], &["||"], &["&&"], &["===", "!==", "==", "!="], &["<=", ">=", "<", ">"], &["+", "-"], &["*", "/", "%"]];
fn parse_bin(c: &mut Cursor, lvl: usize) -> R<Expr> {
    if lvl >= LEVELS.len() {
        return parse_unary(c);
    }
    let l = parse_bin(c, lvl + 1)?;
    chain(c, |c| parse_bin_links(c, lvl, l))
}
fn parse_bin_links(c: &mut Cursor, lvl: usize, mut l: Expr) -> R<Expr> {
    let start = l.span.start as usize;
    loop {
        c.ws(false);
        // Look past a line break once per operand. A leading minus can
        // start a new expression, and '<' often starts the component view.
        if lvl + 1 == LEVELS.len() && c.peek() == '\n' {
            let end = c.i;
            c.ws(true);
            let more = (c.peek() == '?' && c.peek_at(1) != '.') ||
                LEVELS.iter().flat_map(|ops| *ops).any(|op| !matches!(*op, "-" | "<") && c.starts_with(op));
            if !more { c.i = end; }
        }
        let op = LEVELS[lvl].iter().find(|o| c.starts_with(o) && !(**o == "-" && c.peek_at(1) == '>'));
        let Some(op) = op else { return Ok(l) };
        c.i += op.len();
        c.ws(true);
        c.enter()?;
        let r = parse_bin(c, lvl + 1)?;
        // 02 E-6a: `===` is `==`, but against a written `null` or `undefined`, where `==` is true of both, as in JS
        let op = match *op {
            "===" if !nothing(&l) && !nothing(&r) => "==",
            "!==" if !nothing(&l) && !nothing(&r) => "!=",
            o => o,
        };
        l = Expr::new(ExprKind::Bin { op: op.to_string(), l: Box::new(l), r: Box::new(r) }, Span::new(start, c.i));
    }
}
fn parse_unary(c: &mut Cursor) -> R<Expr> {
    nested(c, parse_unary0)
}
fn parse_unary0(c: &mut Cursor) -> R<Expr> {
    c.ws(true);
    let start = c.i;
    if c.eat("!") {
        return Ok(ex(start, ExprKind::Un { op: "!".into(), e: Box::new(parse_unary(c)?) }, c));
    }
    if c.peek() == '-' && c.peek_at(1) != '>' {
        c.bump();
        return Ok(ex(start, ExprKind::Un { op: "-".into(), e: Box::new(parse_unary(c)?) }, c));
    }
    if c.keyword("typeof") {
        return Ok(ex(start, ExprKind::Un { op: "typeof".into(), e: Box::new(parse_unary(c)?) }, c));
    }
    if c.keyword("pre") {
        c.ws(true);
        let name = c.ident_or("pre name")?;
        c.ws(false);
        if c.eat("->") {
            c.ws(true);
            return Ok(ex(start, ExprKind::Pre { name, init: Some(Box::new(parse_unary(c)?)) }, c));
        }
        return Ok(ex(start, ExprKind::Pre { name, init: None }, c));
    }
    if c.keyword("peek") {
        c.ws(true);
        return Ok(ex(start, ExprKind::Peek(Box::new(parse_unary(c)?)), c));
    }
    if c.keyword("await") {
        let stream = c.eat("*");
        c.ws(true);
        let mut e = parse_unary(c)?;
        if let ExprKind::Call { f, args, .. } = &mut e.k {
            if let (ExprKind::Member { o, p, .. }, [asks]) = (&f.k, args.as_slice()) {
                if p == "all" && matches!(&o.k, ExprKind::Id(n) if n == "Promise") && !c.imported.contains("Promise") && asks_together(asks).is_some() {
                    f.k = ExprKind::Id(PROMISE_ALL.into());
                }
            }
        }
        c.ws(false);
        if c.eat("->") {
            c.ws(true);
            let init = parse_unary(c)?;
            return Ok(ex(start, ExprKind::Await { e: Box::new(e), init: Some(Box::new(init)), stream }, c));
        }
        return Ok(ex(start, ExprKind::Await { e: Box::new(e), init: None, stream }, c));
    }
    if c.keyword("latest") {
        c.ws(true);
        return Ok(ex(start, ExprKind::Latest(Box::new(parse_unary(c)?)), c));
    }
    if c.keyword("throw") {
        c.ws(true);
        return Ok(ex(start, ExprKind::Throw(Box::new(parse_unary(c)?)), c));
    }
    if c.keyword("use") {
        c.ws(true);
        return Ok(ex(start, ExprKind::Use(c.ident_or("context name")?), c));
    }
    if c.starts_with("pending?") {
        c.i += 8;
        c.ws(true);
        return Ok(ex(start, ExprKind::Pending(Box::new(parse_unary(c)?)), c));
    }
    parse_postfix(c)
}
fn parse_item(c: &mut Cursor) -> R<Expr> {
    let start = c.i;
    if !c.eat("...") { return inside(c, parse_expr); }
    c.ws(true);
    let e = inside(c, parse_expr)?;
    Ok(ex(start, ExprKind::Spread(Box::new(e)), c))
}

/// Inside brackets, where no `:` of a conditional outside them can follow.
fn inside<T>(c: &mut Cursor, f: impl FnOnce(&mut Cursor) -> R<T>) -> R<T> {
    let arm = std::mem::replace(&mut c.arm, false);
    let r = f(c);
    c.arm = arm;
    r
}
fn parse_postfix(c: &mut Cursor) -> R<Expr> {
    chain(c, parse_postfix0)
}
fn parse_postfix0(c: &mut Cursor) -> R<Expr> {
    // A grouped primary keeps its inner span. A longer chain needs both
    // parentheses in its span (for example, a copy fix on `(a || b).f()`).
    c.ws(true);
    let start = c.i;
    let mut e = parse_primary(c)?;
    let mut targs: Option<String> = None;
    loop {
        // A leading member access can only continue its receiver. Keep
        // '(' and '[' on the next line available to start a new statement.
        let end = c.i;
        c.ws(true);
        if !c.starts_with("?.") && !(c.peek() == '.' && c.peek_at(1) != '.') { c.i = end; }
        let opt = c.starts_with("?.(") || c.starts_with("?.<");
        if opt {
            c.i += 2;
            if c.peek() == '<' {
                let Some((text, len)) = type_args_at(&c.src[c.i..]) else { return c.fail("type arguments and a call after `?.`"); };
                c.i += len;
                targs = Some(text);
            }
        }
        if opt || c.starts_with("?.") || c.starts_with(".") || c.peek() == '[' || c.peek() == '(' {
            c.enter()?;
        }
        if !opt && c.eat("?.") {
            if c.peek() == '[' {
                c.bump();
                c.ws(true);
                let i = parse_expr(c)?;
                c.ws(true);
                c.expect("]")?;
                e = Expr::new(ExprKind::Index { o: Box::new(e), i: Box::new(i), opt: true }, Span::new(start, c.i));
            } else {
                let p = c.member()?;
                e = Expr::new(ExprKind::Member { o: Box::new(e), p, opt: true }, Span::new(start, c.i));
            }
        } else if c.eat(".") {
            let p = c.member()?;
            e = Expr::new(ExprKind::Member { o: Box::new(e), p, opt: false }, Span::new(start, c.i));
        } else if c.peek() == '[' {
            c.bump();
            c.ws(true);
            let i = parse_expr(c)?;
            c.ws(true);
            c.expect("]")?;
            e = Expr::new(ExprKind::Index { o: Box::new(e), i: Box::new(i), opt: false }, Span::new(start, c.i));
        } else if c.peek() == '<' && matches!(e.k, ExprKind::Id(_) | ExprKind::Member { .. }) {
            // 07 §3: type arguments at a call, `f<T>(…)`; else `a < b` stays a comparison
            match type_args_at(&c.src[c.i..]) {
                Some((text, len)) => {
                    c.i += len;
                    targs = Some(text);
                    continue;
                }
                None => return Ok(e),
            }
        } else if c.peek() == '(' {
            c.bump();
            c.ws(true);
            let mut args = vec![];
            while !c.starts_with(")") {
                args.push(parse_item(c)?);
                c.ws(true);
                if !c.eat(",") {
                    break;
                }
                c.ws(true);
            }
            c.expect(")")?;
            e = Expr::new(ExprKind::Call { f: Box::new(e), args, targs: targs.take(), opt }, Span::new(start, c.i));
        } else {
            return Ok(e);
        }
    }
}
/// A quoted string or template's cooked escape (07 §3).
fn string_escape(c: &mut Cursor, out: &mut String) -> R<()> {
    fn hex(c: &mut Cursor, count: usize) -> R<u32> {
        let Some(digits) = c.rest().get(..count).filter(|s| s.bytes().all(|b| b.is_ascii_hexdigit())) else {
            return c.fail("expected hex digits in string escape");
        };
        c.i += count;
        Ok(u32::from_str_radix(digits, 16).unwrap())
    }
    c.bump(); // backslash
    if c.eof() { return c.fail("unterminated string escape"); }
    let ch = c.peek();
    c.bump();
    out.push(match ch {
        'n' => '\n',
        'r' => '\r',
        't' => '\t',
        'b' => '\x08',
        'f' => '\x0c',
        'v' => '\x0b',
        '\r' => { c.eat("\n"); return Ok(()); }
        '\n' | '\u{2028}' | '\u{2029}' => return Ok(()),
        'x' => char::from_u32(hex(c, 2)?).unwrap(),
        'u' => {
            let cp = if c.eat("{") {
                let start = c.i;
                while c.peek().is_ascii_hexdigit() { c.bump(); }
                if c.i == start { return c.fail("expected hex digits in string escape"); }
                let digits = &c.src[start..c.i];
                c.expect("}")?;
                let digits = digits.trim_start_matches('0');
                if digits.is_empty() { 0 } else { u32::from_str_radix(digits, 16).unwrap_or(u32::MAX) }
            } else {
                let high = hex(c, 4)?;
                if (0xd800..=0xdbff).contains(&high) && c.eat("\\u") {
                    let low = hex(c, 4)?;
                    if !(0xdc00..=0xdfff).contains(&low) { return c.fail("invalid Unicode scalar in string escape"); }
                    0x10000 + ((high - 0xd800) << 10) + low - 0xdc00
                } else { high }
            };
            let Some(scalar) = char::from_u32(cp) else { return c.fail("invalid Unicode scalar in string escape"); };
            scalar
        }
        '0' if !c.peek().is_ascii_digit() => '\0',
        '0'..='9' => return c.fail("legacy numeric string escape"),
        _ => ch,
    });
    Ok(())
}

fn parse_primary(c: &mut Cursor) -> R<Expr> {
    c.ws(true);
    let start = c.i;
    if c.starts_with("<style") && STYLE.is_match(c.rest()) {
        let line = c.line();
        c.i += "<style".len();
        c.ws(true);
        if !c.eat(">") {
            return c.fail("CSS-5: a class map is `<style>…</style>`, with no attributes");
        }
        let Some(end) = c.rest().find("</style>") else { return c.fail("expected </style>") };
        let css = sheet_text(&c.rest()[..end]);
        c.i += end + "</style>".len();
        return Ok(ex(start, ExprKind::StyleMap { css, line }, c));
    }
    if c.starts_with("server") && SERVER_FN_EXPR.is_match(c.rest()) {
        c.keyword("server");
        c.ws(true);
        c.keyword("fn");
        c.ws(true);
        c.expect("(")?;
        c.ws(true);
        let (params, ptypes) = params_typed(c)?;
        c.expect(")")?;
        let ret = opt_type(c, true)?;
        c.ws(true);
        let body = parse_body(c)?;
        return Ok(ex(start, ExprKind::ServerFn { params, ptypes, ret, body }, c));
    }
    let ch = c.peek();
    if ch == '`' {
        c.bump();
        let mut parts = vec![];
        let mut s = String::new();
        while !c.eof() && c.peek() != '`' {
            if c.starts_with("${") {
                c.i += 2;
                if !s.is_empty() {
                    parts.push(TplPart::Str(std::mem::take(&mut s)));
                }
                c.ws(true);
                parts.push(TplPart::Expr(parse_expr(c)?));
                c.ws(true);
                c.expect("}")?;
                continue;
            }
            if c.peek() == '\\' {
                string_escape(c, &mut s)?;
            } else if c.eat("\r") {
                c.eat("\n");
                s.push('\n');
            } else {
                s.push(c.peek());
                c.bump();
            }
        }
        c.expect("`")?;
        if !s.is_empty() || parts.is_empty() {
            parts.push(TplPart::Str(s));
        }
        return Ok(ex(start, ExprKind::Tpl(parts), c));
    }
    if ch == '"' || ch == '\'' {
        c.bump();
        let mut s = String::new();
        while !c.eof() && c.peek() != ch {
            if c.peek() == '\\' {
                string_escape(c, &mut s)?;
            } else {
                s.push(c.peek());
                c.bump();
            }
        }
        c.expect(&ch.to_string())?;
        return Ok(ex(start, ExprKind::Lit(Lit::Str(s)), c));
    }
    if let Some(m) = (!ch.is_ascii() || ch.is_ascii_digit()).then(|| NUMBER.find(c.rest())).flatten() {
        let text = m.as_str().to_string();
        c.i += text.len();
        return Ok(ex(start, ExprKind::Lit(Lit::Num(text.replace('_', "").parse::<f64>().unwrap_or(f64::NAN))), c));
    }
    if c.eat("(") {
        c.ws(true);
        let e = inside(c, parse_expr)?;
        c.ws(true);
        c.expect(")")?;
        return Ok(e);
    }
    if c.eat("[") {
        c.ws(true);
        let mut items = vec![];
        while !c.starts_with("]") {
            items.push(parse_item(c)?);
            c.ws(true);
            if !c.eat(",") {
                break;
            }
            c.ws(true);
        }
        c.expect("]")?;
        return Ok(ex(start, ExprKind::Arr(items), c));
    }
    if c.eat("{") {
        c.ws(true);
        let mut fields = vec![];
        while !c.starts_with("}") {
            if c.eat("...") {
                c.ws(true);
                fields.push(Field::Spread(parse_expr(c)?));
                c.ws(true);
                if !c.eat(",") {
                    break;
                }
                c.ws(true);
                continue;
            }
            if c.eat("[") {
                // 02 E-13: a field keyed by a value, `[K]: e` — K a name, or a path of one; the checker holds it to an import
                const WHAT: &str = "a computed key: a name, or a path of one (`[K]`, `[ns.K]`)";
                c.ws(true);
                let p0 = c.i;
                let Some(first) = c.ident() else { return c.fail(WHAT) };
                let mut path = first.clone();
                let mut key_e = Expr::new(ExprKind::Id(first.clone()), Span::new(p0, p0 + first.len()));
                while c.starts_with(".") {
                    c.i += 1;
                    let Some(p) = c.ident() else { return c.fail(WHAT) };
                    path.push('.');
                    path.push_str(&p);
                    key_e = Expr::new(ExprKind::Member { o: Box::new(key_e), p, opt: false }, Span::new(p0, c.i));
                }
                c.ws(true);
                c.expect("]")?;
                c.ws(true);
                c.expect(":")?;
                c.ws(true);
                let v = parse_expr(c)?;
                fields.push(Field::Kv { key: format!("[{path}]"), v, computed: Some(Box::new(key_e)) });
                c.ws(true);
                if !c.eat(",") {
                    break;
                }
                c.ws(true);
                continue;
            }
            let k0 = c.i;
            let key = match c.ident() {
                Some(k) => k,
                None => {
                    if c.peek() == '"' || c.peek() == '\'' {
                        match parse_primary(c)?.k {
                            ExprKind::Lit(Lit::Str(s)) => s,
                            _ => unreachable!(),
                        }
                    } else {
                        return c.fail("field");
                    }
                }
            };
            c.ws(true);
            if c.eat(":") {
                c.ws(true);
                let v = inside(c, parse_expr)?;
                fields.push(Field::Kv { key, v, computed: None });
            } else {
                fields.push(Field::Kv { v: Expr::new(ExprKind::Id(key.clone()), Span::new(k0, k0 + key.len())), key, computed: None });
            }
            c.ws(true);
            if !c.eat(",") {
                break;
            }
            c.ws(true);
        }
        c.expect("}")?;
        return Ok(ex(start, ExprKind::Rec(fields), c));
    }
    if c.keyword("true") {
        return Ok(ex(start, ExprKind::Lit(Lit::Bool(true)), c));
    }
    if c.keyword("false") {
        return Ok(ex(start, ExprKind::Lit(Lit::Bool(false)), c));
    }
    if c.keyword("undefined") {
        return Ok(ex(start, ExprKind::Lit(Lit::Undefined), c));
    }
    if c.keyword("null") {
        return Ok(ex(start, ExprKind::Lit(Lit::Null), c));
    }
    if c.recover && (c.i == 0 || c.src.as_bytes()[c.i - 1] == b'\n') && looks_like_decl(c) {
        c.note("expression");
        return Ok(ex(start, ExprKind::Id(String::new()), c));
    }
    if let Some(mut id) = c.ident() {
        if id == "new" && NEW_OBJECT.is_match(c.rest()) {   // JS_NEW
            c.ws(false);
            if !c.recover { return c.fail("expression"); }
            c.note("expression");
            id = c.ident().unwrap_or(id);
        }
        return Ok(ex(start, ExprKind::Id(id), c));
    }
    if c.peek() == '/' {
        match parse_regex(c) {
            Err(_) if c.recover => c.i = start,
            e => return e,
        }
    }
    if c.recover {
        // a missing expression; what follows (on its own line) is the next declaration's
        c.note("expression");
        return Ok(ex(start, ExprKind::Id(String::new()), c));
    }
    c.fail("expression")
}

/// CSS-5: a sheet written in braces and backquotes, as a JSX file has to, is the text between them.
fn sheet_text(css: &str) -> String {
    let inner = css.trim().strip_prefix('{').and_then(|x| x.strip_suffix('}')).map(str::trim).and_then(|x| x.strip_prefix('`')).and_then(|x| x.strip_suffix('`'));
    match inner {
        Some(t) if !t.contains(['`', '\\']) && !t.contains("${") => {
            // the lines stay where they are
            let at = css.find('`').unwrap() + 1;
            css[..at].chars().map(|x| if x == '\n' { '\n' } else { ' ' }).chain(t.chars()).collect()
        }
        _ => css.to_string(),
    }
}
/// 07 §3: `/…/flags`. One with `g` or `y` keeps its place between calls (`lastIndex`), so it is written where a string
/// method is given it, and no name ever holds it.
fn parse_regex(c: &mut Cursor) -> R<Expr> {
    const TAKES: [&str; 6] = ["match", "matchAll", "replace", "replaceAll", "search", "split"];
    let start = c.i;
    c.bump();
    let mut class = false;
    while !c.eof() && !matches!(c.peek(), '\n' | '\r') && (class || c.peek() != '/') {
        match c.peek() { '\\' => c.bump(), '[' => class = true, ']' => class = false, _ => {} }
        if !c.eof() { c.bump(); }
    }
    c.expect("/")?;
    let flags = c.i;
    while c.peek().is_ascii_alphabetic() { c.bump(); }
    let stateful = c.src[flags..c.i].contains(['g', 'y']);
    let given = c.src[..start].trim_end().strip_suffix('(').is_some_and(|b| TAKES.iter().any(|m| b.strip_suffix(m).is_some_and(|o| o.ends_with('.'))));
    if stateful && !given {
        let at = c.i;
        c.i = start;
        let shown = c.src[start..at].to_string();
        let refused = c.refuse("REGEX_STATE", &format!("{shown} remembers where it stopped (`g`, `y`), so the same test answers differently the next time: write it where it is used, `text.replaceAll({shown}, …)` (or `match`, `matchAll`, `replace`, `search`, `split`), or drop the flag to test a string"));
        match refused {
            Err(e) if c.recover => { c.errors.push(e); c.i = at; }
            r => return r,
        }
    }
    Ok(ex(start, ExprKind::Lit(Lit::Regex(c.src[start..c.i].to_string())), c))
}

// ---- markup ----
#[derive(Clone)]
enum Close {
    /// the top level: markup runs to the end of input
    Top,
    /// a control form's body, up to `}`
    Brace,
    /// an element, up to `</tag>` (`""`: a fragment's `</>`)
    Tag(String),
}

fn parse_markup(c: &mut Cursor, close: Close) -> R<Vec<Markup>> {
    nested(c, |c| parse_markup0(c, close))
}
fn parse_markup0(c: &mut Cursor, close: Close) -> R<Vec<Markup>> {
    let mut out: Vec<Markup> = vec![];
    let in_element = matches!(close, Close::Tag(_));
    let close_text = match &close {
        Close::Top => None,
        Close::Brace => Some("}".to_string()),
        Close::Tag(t) => Some(t.clone()),
    };
    let mut broke = false;
    loop {
        let start = c.i;
        if in_element {
            let mut s = String::new();
            while !c.eof() && " \t\r\n".contains(c.peek()) {
                s.push(c.peek());
                c.bump();
            }
            broke = s.contains('\n');
            let tag = close_text.as_deref().unwrap();
            if !s.is_empty() && !broke && !c.starts_with(&format!("</{}>", tag)) && !out.is_empty() {
                out.push(Markup { kind: MarkupKind::Text(" ".into()), line: None, span: Span::NONE });
            }
        } else {
            c.ws(true);
        }
        if c.eof() {
            if let Some(t) = &close_text {
                return c.fail(&format!("expected </{}>", t));
            }
            return Ok(out);
        }
        if let Close::Tag(t) = &close {
            if c.starts_with(&format!("</{}>", t)) {
                c.i += t.len() + 3;
                return Ok(out);
            }
        }
        if matches!(close, Close::Brace) && c.starts_with("}") {
            c.bump();
            return Ok(out);
        }
        let line = c.line();
        let m0 = c.i;
        if c.starts_with("<") {
            let mut m = parse_element(c)?;
            m.line = Some(line);
            m.span = Span::new(m0, c.i);
            out.push(m);
            continue;
        }
        if c.starts_with("{") {
            c.bump();
            c.ws(true);
            if let Some(mut ctl) = parse_control(c)? {
                c.ws(true);
                c.expect("}")?;
                ctl.line = Some(line);
                ctl.span = Span::new(m0, c.i);
                out.push(ctl);
                continue;
            }
            let e = parse_expr(c)?;
            c.ws(true);
            c.expect("}")?;
            out.push(Markup { kind: MarkupKind::Read(e), line: Some(line), span: Span::new(m0, c.i) });
            continue;
        }
        if !in_element {
            if let Some(mut ctl) = parse_control(c)? {
                ctl.line = Some(line);
                ctl.span = Span::new(m0, c.i);
                out.push(ctl);
                continue;
            }
        }
        if matches!(close, Close::Top) && looks_like_decl(c) {
            return c.fail("declaration after markup: a block is declarations, then its view");
        }
        let mut s = String::new();
        let s0 = c.i;
        while !c.eof() && !"<{}\n".contains(c.peek()) {
            s.push(c.peek());
            c.bump();
        }
        if c.peek() == '\n' || c.eof() {
            s = s.trim_end_matches([' ', '\t', '\r']).to_string();
        }
        if !in_element {
            if js_trim(&s).is_empty() {
                if c.peek() == '\n' {
                    c.bump();
                }
                if c.i == start {
                    // the reference loops here forever (a stray `}`); this ends it
                    return c.fail("expected a declaration or markup");
                }
                continue;
            }
            if matches!(close, Close::Brace) && out.is_empty() {
                if let Some(call) = BARE_CALL.captures(&s) {
                    c.i = s0;
                    if hint(c.src, s0, "").is_some() { return c.fail("expected a declaration or markup"); }
                    let name = &call[1];
                    return c.refuse("PARSE", &format!("A component starts with declarations. Bind a result with `x = {name}(…)`. For a subscription that returns a cleanup, use `effect () {{ return {name}(…) }}`"));
                }
            }
            if s.contains(":=") {
                return c.fail("W-2: write in reactive scope (no statement position)");
            }
            return c.fail("expected a declaration or markup");
        }
        if broke && matches!(out.last(), Some(Markup { kind: MarkupKind::Text(_), .. })) {
            out.push(Markup { kind: MarkupKind::Text(" ".into()), line: None, span: Span::NONE });
        }
        if !s.is_empty() {
            let span = Span::new(s0, s0 + s.len());
            out.push(Markup { kind: MarkupKind::Text(s), line: None, span });
        }
        if c.i == start {
            // the reference loops here forever (a stray `}` in an element); this ends it
            return c.fail("expected a declaration or markup");
        }
    }
}

/// Control forms of a view: `if c { … } else if d { … } else { … }`, `for x in e { … }`, `loading … { … }`, `errored …`, `portal …`.
fn parse_control(c: &mut Cursor) -> R<Option<Markup>> {
    let save = c.i;
    let mk = |kind| Some(Markup { kind, line: None, span: Span::NONE });
    if c.keyword("if") {
        c.ws(true);
        let cond = parse_expr(c)?;
        c.ws(true);
        if !c.starts_with("{") {
            c.i = save;
            return Ok(None);
        }
        c.expect("{")?;
        let (t_decls, t) = parse_block_body(c)?;
        c.ws(true);
        let (mut f_decls, mut f) = (vec![], vec![]);
        if c.keyword("else") {
            c.ws(true);
            let at = c.i;
            if c.keyword("if") {
                // `else if c { … }` is `else { if c { … } }`
                c.i = at;
                match parse_control(c)? {
                    Some(next) => f = vec![next],
                    None => return c.fail("a block after `else if`: else if c { … }"),
                }
            } else {
                c.expect("{")?;
                (f_decls, f) = parse_block_body(c)?;
            }
        }
        return Ok(mk(MarkupKind::Mif { c: cond, t, t_decls, f, f_decls }));
    }
    if c.keyword("loading") {
        c.ws(true);
        let mut on = None;
        if c.keyword("on") {
            c.ws(true);
            c.expect("(")?;
            c.ws(true);
            on = Some(parse_expr(c)?);
            c.ws(true);
            c.expect(")")?;
            c.ws(true);
        }
        if !c.keyword("fallback") {
            return c.fail("fallback");
        }
        c.ws(true);
        c.expect("{")?;
        let fallback = parse_markup(c, Close::Brace)?;
        c.ws(true);
        c.expect("{")?;
        let (decls, body) = parse_block_body(c)?;
        return Ok(mk(MarkupKind::Loading { on, fallback, decls, body }));
    }
    if c.keyword("portal") {
        c.ws(true);
        let mut to = None;
        if c.keyword("to") {
            c.ws(true);
            c.expect("(")?;
            c.ws(true);
            to = Some(parse_expr(c)?);
            c.ws(true);
            c.expect(")")?;
            c.ws(true);
        }
        c.expect("{")?;
        let (decls, body) = parse_block_body(c)?;
        return Ok(mk(MarkupKind::Portal { to, decls, body }));
    }
    if c.keyword("errored") {
        c.ws(true);
        if !c.keyword("fallback") {
            return c.fail("fallback");
        }
        c.ws(false);
        let mut err_name = None;
        let mut classes = None;
        if c.eat("(") {
            c.ws(true);
            err_name = Some(c.ident_or("error name")?);
            c.ws(false);
            if c.eat(":") {
                classes = parse_classes(c)?;
            }
            c.ws(true);
            c.expect(")")?;
        }
        c.ws(true);
        c.expect("{")?;
        let fallback = parse_markup(c, Close::Brace)?;
        c.ws(true);
        c.expect("{")?;
        let (decls, body) = parse_block_body(c)?;
        return Ok(mk(MarkupKind::Errored { fallback, decls, body, err_name, classes }));
    }
    {
        // MO-11k: `view (a, b) { … }`, only with names in the parentheses and a block after them
        let save = c.i;
        if c.keyword("view") {
            c.ws(true);
            // a named render prop
            let mut prop = None;
            if !c.starts_with("(") {
                if let Some(n) = c.ident() {
                    if !KEYWORDS.contains(n.as_str()) {
                        prop = Some(n);
                        c.ws(true);
                    }
                }
            }
            let mut params = vec![];
            let mut ok = c.eat("(");
            while ok {
                c.ws(true);
                if c.eat(")") {
                    break;
                }
                match c.ident() {
                    Some(n) if !KEYWORDS.contains(n.as_str()) => params.push(n),
                    _ => {
                        ok = false;
                        break;
                    }
                }
                c.ws(true);
                if !c.eat(",") && !c.starts_with(")") {
                    ok = false;
                }
            }
            if ok {
                c.ws(true);
                if c.eat("{") {
                    let (decls, body) = parse_block_body(c)?;
                    return Ok(mk(MarkupKind::Mview { prop, params, decls, body }));
                }
            }
        }
        c.i = save;
    }
    if c.keyword("for") {
        c.ws(true);
        let name = c.ident_or("for name")?;
        c.ws(true);
        if !c.keyword("in") {
            return c.fail("in");
        }
        c.ws(true);
        let xs = parse_expr(c)?;
        c.ws(true);
        c.expect("{")?;
        let (decls, body) = parse_block_body(c)?;
        return Ok(mk(MarkupKind::Mfor { name, xs, decls, body }));
    }
    Ok(None)
}
/// A reactive block body: declarations, then markup, up to the closing `}` (03).
fn parse_block_body(c: &mut Cursor) -> R<(Vec<Decl>, Vec<Markup>)> {
    let mut decls = vec![];
    loop {
        c.ws(true);
        if !looks_like_decl(c) {
            break;
        }
        decls.extend(parse_decls1(c)?);
        c.ws(true);
        c.eat(";");
    }
    Ok((decls, parse_markup(c, Close::Brace)?))
}
fn looks_like_decl(c: &mut Cursor) -> bool {
    let save = c.i;
    c.ws(true);
    let r = destructuring_ahead(c)
        || c.starts_with("source ")
        || c.starts_with("effect")
        || c.starts_with("fn ")
        || c.starts_with("component ")
        || c.starts_with("const ")
        || c.starts_with("deferred ")
        || c.starts_with("action ")
        || c.starts_with("provide ")
        || c.starts_with("context ")
        || c.starts_with("import ")
        || c.starts_with("export ")
        || c.starts_with("type ")
        || c.starts_with("interface ")
        || c.starts_with("error") && ERROR_DECL.is_match(c.rest())
        || c.starts_with("server") && SERVER_DECL.is_match(c.rest())
        || {
            let id = c.ident();
            c.ws(false);
            match id {
                Some(id) if !is_kw(&id) => {
                    if c.peek() == ':' && c.peek_at(1) != '=' {
                        true
                    } else {
                        (c.peek() == '=' && c.peek_at(1) != '=') || c.starts_with("key") && EQ_KEY.is_match(c.rest())
                    }
                }
                _ => false,
            }
        };
    c.i = save;
    r
}
/// RG-4e: an element that applies a component held in a value reads that value: `<props.icon …>`, or `<Icon …>` for an
/// equation `Icon` that takes a prop or picks by a condition. The expression is written as its first attribute, `TAG`, so
/// what looks at an element's attributes sees the read. `above`: the names in scope bound to such an equation (false: to
/// anything else); `above_props`: the names in scope that are a component's props.
fn applied_values(decls: &mut [Decl], view: &mut [Markup], above: &HashMap<String, bool>, above_props: &HashSet<String>, bound: &[String]) {
    let (mut held, mut props) = (above.clone(), above_props.clone());
    let mut hides = |held: &mut HashMap<String, bool>, n: &str| { held.insert(n.into(), false); props.remove(n); };
    for n in bound { hides(&mut held, n); }
    for d in decls.iter() {
        if let Decl::Import { names, .. } = d { for n in names { hides(&mut held, &n.alias); } } else if let Some(n) = d.name() { hides(&mut held, n); }
    }
    for d in decls.iter() {
        let Decl::Eq { name, e, per_row: None, .. } = d else { continue };
        if match &e.k { ExprKind::If { .. } => true, ExprKind::Member { o, .. } => matches!(&o.k, ExprKind::Id(n) if props.contains(n)), _ => false } { held.insert(name.clone(), true); }
    }
    for d in decls.iter_mut() {
        let Decl::Component { props: p, decls, view, .. } = d else { continue };
        let (mut inner, mut ps) = (held.clone(), props.clone());
        inner.insert(p.clone(), false);
        ps.insert(p.clone());
        applied_values(decls, view, &inner, &ps, &[]);
    }
    fn walk(ms: &mut [Markup], held: &HashMap<String, bool>, props: &HashSet<String>) {
        for m in ms {
            let at = m.span;
            match &mut m.kind {
                MarkupKind::El { tag, attrs, children } => {
                    let span = |n: usize| if at.is_none() { Span::NONE } else { Span::new(at.start as usize + 1, at.start as usize + 1 + n) };
                    let (head, path) = tag.split_once('.').map_or((tag.as_str(), None), |(h, p)| (h, Some(p)));
                    let mut end = head.len();
                    let id = Expr::new(ExprKind::Id(head.to_string()), span(end));
                    let e = match path {
                        Some(path) if !head.starts_with(|c: char| c.is_ascii_uppercase()) => Some(path.split('.').fold(id, |o, p| {
                            end += 1 + p.len();
                            Expr::new(ExprKind::Member { o: Box::new(o), p: p.to_string(), opt: false }, span(end))
                        })),
                        None if head.starts_with(|c: char| c.is_ascii_uppercase()) && held.get(head) == Some(&true) => Some(id),
                        _ => None,
                    };
                    if let Some(e) = e { attrs.insert(0, Attr { name: TAG.into(), e, span: Span::NONE }); }
                    walk(children, held, props);
                }
                MarkupKind::Mif { t, t_decls, f, f_decls, .. } => {
                    applied_values(t_decls, t, held, props, &[]);
                    applied_values(f_decls, f, held, props, &[]);
                }
                MarkupKind::Mfor { name, decls, body, .. } => applied_values(decls, body, held, props, std::slice::from_ref(name)),
                MarkupKind::Mview { params, decls, body, .. } => applied_values(decls, body, held, props, params),
                MarkupKind::Loading { fallback, decls, body, .. } => {
                    walk(fallback, held, props);
                    applied_values(decls, body, held, props, &[]);
                }
                MarkupKind::Errored { fallback, decls, body, err_name, .. } => {
                    applied_values(&mut [], fallback, held, props, err_name.as_slice());
                    applied_values(decls, body, held, props, &[]);
                }
                MarkupKind::Portal { decls, body, .. } => applied_values(decls, body, held, props, &[]),
                MarkupKind::Read(_) | MarkupKind::Text(_) | MarkupKind::Style(_) => {}
            }
        }
    }
    walk(view, &held, &props);
}
fn parse_element(c: &mut Cursor) -> R<Markup> {
    let start = c.i;
    c.expect("<")?;
    let mk = |kind| Markup { kind, line: None, span: Span::NONE };
    if c.eat(">") {
        let children = parse_markup(c, Close::Tag(String::new()))?;
        return Ok(mk(MarkupKind::El { tag: String::new(), attrs: vec![], children }));
    }
    let Some(tag) = c.tag_name() else { return c.fail("tag") };
    // CSS-1a: a `<style>` written with attributes is the HTML element, parsed as any element is
    let after_tag = c.i;
    c.ws(true);
    let sheet = tag == "style" && c.eat(">");
    if tag == "style" && !sheet && c.rest().starts_with("ref") {
        return c.fail("CSS-5: a class map is a declaration, `styles = <style>…</style>` — TSRX's `<style ref={styles}>` assigns into a variable, and a name here is bound once, by its declaration");
    }
    if !sheet {
        c.i = after_tag;
    }
    if sheet {
        let Some(end) = c.rest().find("</style>") else { return c.fail("expected </style>") };
        let css = sheet_text(&c.rest()[..end]);
        c.i += end + "</style>".len();
        return Ok(mk(MarkupKind::Style(css)));
    }
    let mut attrs = vec![];
    // RG-2e: `key={e}` on a component is no prop: the component is the one row of a list of `e`
    let (line, component) = (c.line(), tag.starts_with(|x: char| x.is_ascii_uppercase()) || tag.contains('.'));
    let mut key: Option<(Expr, Span)> = None;
    let made = |key: Option<(Expr, Span)>, el: MarkupKind, end: usize| match key {
        Some((e, at)) => {
            let body = vec![Markup { kind: el, line: Some(line), span: Span::new(start, end) }];
            let xs = Expr::new(ExprKind::Arr(vec![e]), at);
            mk(MarkupKind::Mfor { name: KEY_ROW.into(), xs, decls: vec![], body })
        }
        None => mk(el),
    };
    loop {
        c.ws(true);
        if c.eat("/>") {
            return Ok(made(key, MarkupKind::El { tag, attrs, children: vec![] }, c.i));
        }
        if c.eat(">") {
            break;
        }
        let a0 = c.i;
        // 07 §4: a spread attribute, `{...e}`: every field of e, in order with the named ones
        if c.starts_with("{") {
            c.eat("{");
            c.ws(true);
            let d0 = c.i;
            if !c.eat("...") {
                return c.fail("attr: an attribute in braces is a spread, `{...props}`");
            }
            let span = Span::new(d0, c.i);
            c.ws(true);
            let e = parse_expr(c)?;
            attrs.push(Attr { name: "...".into(), e, span });
            c.ws(true);
            c.expect("}")?;
            continue;
        }
        let Some(name) = c.tag_name() else { return c.fail("attr") };
        let span = Span::new(a0, c.i);
        c.ws(false);
        if component && name == "key" {
            if key.is_some() { return c.fail("RG-2e: one `key` on a component"); }
            if !c.eat("=") { return c.fail("RG-2e: `key` on a component is the identity it lives by: write `key={id}`"); }
            c.ws(true);
            let v0 = c.i;
            let e = if c.eat("{") {
                c.ws(true);
                let e = parse_expr(c)?;
                c.ws(true);
                c.expect("}")?;
                e
            } else { parse_primary(c)? };
            key = Some((e, Span::new(v0, c.i)));
            continue;
        }
        if !c.eat("=") {
            attrs.push(Attr { name, e: Expr::new(ExprKind::Lit(Lit::Bool(true)), span), span });
            continue;
        }
        c.ws(true);
        if c.eat("{") {
            c.ws(true);
            // a block given to a component or an event runs; elsewhere in markup it is the value it computes (07 §5b)
            let was = std::mem::replace(&mut c.values, !component && !name.starts_with("on") && name != "ref");
            let e = parse_expr(c);
            c.values = was;
            attrs.push(Attr { name, e: e?, span });
            c.ws(true);
            c.expect("}")?;
        } else {
            let e = parse_primary(c)?;
            attrs.push(Attr { name, e, span });
        }
    }
    let children = parse_markup(c, Close::Tag(tag.clone()))?;
    Ok(made(key, MarkupKind::El { tag, attrs, children }, c.i))
}

#[cfg(test)]
mod recovering {
    use super::*;

    fn names(p: &Program) -> Vec<String> {
        p.decls.iter().filter_map(|d| d.name().map(|n| n.to_string())).collect()
    }

    #[test]
    fn module_entry_errors_agree_in_the_editor() {
        let src = "source n := 1\n\n<p>{n}</p>";
        let (p, errors) = parse_program_recovering(src);
        assert!(errors.is_empty());
        assert_eq!(p.legacy_view, Some(true));
        for editor in [false, true] {
            let params = serde_json::json!({"editor":editor, "file":"main.rx", "overlays":{"main.rx":src}});
            let result = crate::serve::analyze(&params, &|_| None);
            let d = &result["diagnostics"][0];
            assert_eq!(d["code"], "TOP_LEVEL_MARKUP", "{result}");
            assert_eq!(d["line"], 3);
            assert!(d["message"].as_str().unwrap().contains("export default component"));
        }
        let src = "export default component One() {}\nexport default component Two() {}";
        let (_, errors) = parse_program_recovering(src);
        assert_eq!(errors.len(), 1);
        assert_eq!(errors[0].0, parse_program(src).unwrap_err().0);
    }

    #[test]
    fn a_leading_operator_continues_only_an_unfinished_expression() {
        for op in ["??", "||", "&&", "==", "===", "!=", "!==", "<=", ">=", ">", "+", "*", "/", "%"] {
            let src = format!("x = a // why\r\n  {op} b\ny = c");
            assert_eq!(names(&parse_program(&src).unwrap()), ["x", "y"], "{op}");
        }
        let src = "component App() {\n  ok = a\n    && b\n    ? 1 : 0\n  <p>{ok}</p>\n}";
        assert!(parse_program(src).is_ok());
        assert_eq!(parse_stmts("n\n-n").unwrap().len(), 2);
        assert!(parse_program("x = 1\n-2").is_err());
        assert!(parse_program("x = a\n?.b").is_ok());
    }

    #[test]
    fn a_chain_continues_without_eating_the_next_declaration() {
        let src = "export fn leaders(xs: number[]) => xs // ranks\r\n  .filter(b => xs.every(o => o <= b))\n  .map(b => b * 2)\n  .join(\", \")\ny = a\n  ?.x\n  ?.()\n  ?.[0]\nz = y";
        assert_eq!(names(&parse_program(src).unwrap()), ["leaders", "y", "z"]);
        assert_eq!(parse_stmts("f()\n[g()]\n(h())").unwrap().len(), 3);
        assert!(parse_program("x = a;\n.b").is_err());
    }

    #[test]
    fn a_misplaced_initial_value_keeps_the_component_for_the_editor() {
        let src = "component Row() {\n x = await get(id) catch (e) => -1 -> 0\n <p>{x}</p>\n}\ny = 1";
        let err = parse_program(src).unwrap_err();
        assert_eq!(err.1, src.find("->"));
        assert!(err.0.contains("Write `await get(id) -> 0 catch (e) => -1`"), "{err:?}");
        let (p, errors) = parse_program_recovering(src);
        assert_eq!(names(&p), ["Row", "y"]);
        assert_eq!(errors.len(), 1);
        assert!(parse_program("x = await get(id) -> 0 catch => -1").is_ok());
        assert!(parse_program("x = await get(id) catch => await other(id) -> 0").is_ok());
    }

    #[test]
    fn diagnostics_at_unicode_line_endings() {
        for suffix in ["é", "値", "🌱", "e\u{301}", "終  \n"] {
            let input = format!("source label := \"{suffix}");
            let failure = parse_program(&input).unwrap_err();
            assert_eq!(failure.1, Some(input.len()));
            assert_eq!(failure.3, "PARSE");
            let (_, errors) = parse_program_recovering(&input);
            assert!(!errors.is_empty());
        }
    }

    #[test]
    fn a_write_to_a_prefix_operator_explains_the_conflict() {
        for name in ["latest", "peek", "pre", "await", "use", "throw"] {
            let src = format!("source {name} := 0\naction change() {{ {name} := 1 }}");
            let err = parse_program(&src).unwrap_err();
            assert!(err.0.contains(&format!("{name}Value")), "{err}");
        }
        assert!(parse_program("source latestValue := 0\naction change() { latestValue := 1 }").is_ok());
        assert!(parse_program("source state := { latest: 0 }\naction change() { state.latest := 1 }").is_ok());
    }

    #[test]
    fn optional_arrow_arguments_precede_the_rest() {
        assert!(parse_program("f = (x: number, y?: string, ...more: string[]) => y").is_ok());
        assert!(parse_program("f = (x?: number, y: string) => y").is_err());
        assert!(parse_program("f = (...xs?: number[]) => xs").is_err());
        assert!(parse_program("v = (x ? y : z)").is_ok());
    }

    #[test]
    fn arrow_rest_is_last_and_keeps_its_type() {
        for body in ["items.length", "{ return items.length }"] {
            let p = parse_program(&format!("f = (first: number, ...items: string[]) => {body}")).unwrap();
            let Decl::Eq { e, .. } = &p.decls[0] else { panic!() };
            let ExprKind::Fn { params, ptypes, rest: true, .. } = &e.k else { panic!() };
            assert_eq!(params, &["first", "items"]);
            assert_eq!(ptypes[1].as_deref(), Some("string[]"));
        }
        for invalid in ["(...xs, y)", "(...xs,)", "(...)", "(...xs, ...ys)"] {
            assert!(parse_program(&format!("f = {invalid} => xs")).is_err());
        }
    }

    #[test]
    fn unfinished_handler_stops_at_eof() {
        let src = "export default component App() {\n  <button onClick={() => { c";
        let (_, errs) = parse_program_recovering(src);
        assert!(!errs.is_empty());
    }

    #[test]
    fn string_and_template_control_escapes() {
        let p = parse_program(r#"a = "\n\r\t\b\f\v\0\\n\""
b = `\n\t\${literal}`"#).unwrap();
        let Decl::Eq { e, .. } = &p.decls[0] else { panic!() };
        assert!(matches!(&e.k, ExprKind::Lit(Lit::Str(s)) if s == "\n\r\t\x08\x0c\x0b\0\\n\""));
        let Decl::Eq { e, .. } = &p.decls[1] else { panic!() };
        assert!(matches!(&e.k, ExprKind::Tpl(parts) if matches!(&parts[..], [TplPart::Str(s)] if s == "\n\t${literal}")));
    }

    #[test]
    fn type_delimiters_ignore_quoted_punctuation() {
        for tag in [r#""α>β""#, r#""a<b""#, "'🙂]'", r#""x\">""#, "`a,;|}`", "'a) => b'"] {
            let field = format!("tag: {tag}");
            let fields = format!("{field}; close(): void");
            assert_eq!(split_top(&fields, ",;"), [field, "close(): void".to_string()]);
            let ty = format!("Promise<{{ {fields} }}>");
            assert_eq!(closes_at(&ty, 7), Some(ty.len() - 1));
        }
    }

    #[test]
    fn callback_aliases_project_without_contract_words() {
        assert_eq!(ty::plain("type Listener = handler () => void"), "type Listener = () => void");
        assert_eq!(ty::plain("type Read<T> = tracked (x: T) => T"), "type Read<T> = (x: T) => T");
        let literal = r#"type Example = { handler: "α = handler ()"; tracked: "x = tracked Y" }"#;
        assert_eq!(ty::plain(literal), literal);
    }

    #[test]
    fn record_members_split_at_line_breaks() {
        // R-g: one member a line, no separators; a type that goes on across a break stays one member
        let body = "\n  push: (path: string) => void\n  back(): void\n  status:\n    | \"idle\"\n    | \"busy\"\n  build: (to: string) =>\n    string\n  nested: {\n    a: A\n    b: B\n  }\n";
        assert_eq!(split_top(body, ",;"), ["push: (path: string) => void", "back(): void", "status:\n    | \"idle\"\n    | \"busy\"", "build: (to: string) =>\n    string", "nested: {\n    a: A\n    b: B\n  }"]);
        // only a member list splits at a break: a union or a tuple does not
        assert_eq!(split_top("A\n| B", "|").len(), 2);
        assert_eq!(split_top("[A,\n B]", ",").len(), 1);
    }

    #[test]
    fn context_function_types_stop_before_the_default() {
        let program = parse_program("context read: (value: boolean) => boolean = value => value\ncontext change: (value: boolean) => void").unwrap();
        assert_eq!(program.decls.len(), 2);
    }

    #[test]
    fn typeof_binds_to_member_before_comparison() {
        let p = parse_program(r#"a = typeof value.field === "number"
b = typeofValue"#).unwrap();
        let Decl::Eq { e, .. } = &p.decls[0] else { panic!() };
        let ExprKind::Bin { l, .. } = &e.k else { panic!() };
        assert!(matches!(&l.k, ExprKind::Un { op, e } if op == "typeof" && matches!(e.k, ExprKind::Member { .. })));
    }

    #[test]
    fn half_typed_member_and_expression_still_parse() {
        let src = "source user := { name: \"a\" }\nshown = user.\nnext = \nexport default component App() {\n  <p>{shown}</p>\n}\n";
        let (p, errs) = parse_program_recovering(src);
        assert_eq!(names(&p), ["user", "shown", "next", "App"]);
        assert_eq!(errs.len(), 2);
        let Decl::Eq { e, .. } = &p.decls[1] else { panic!() };
        assert!(matches!(&e.k, ExprKind::Member { p, .. } if p.is_empty()));
        assert_eq!(e.span.text(src), "user.");
    }

    #[test]
    fn recovery_exits_a_stalled_handler_block() {
        for src in ["component View() { <b onClick={() => { ) }} /> }\nnext = 1", "action save() {"] {
            let (p, errors) = parse_program_recovering(src);
            assert!(!errors.is_empty());
            if src.contains("next") { assert_eq!(names(&p), ["next"]); }
        }
    }

    #[test]
    fn a_broken_declaration_is_left_out_and_the_rest_parse() {
        let src = "source a := 1\nfn f(x => x\nb = a + 1\ncomponent Item(props) {\n  <li>{props.x</li>\n}\nexport default component App() {\n  <Item x={b} />\n}\n";
        let (p, errs) = parse_program_recovering(src);
        assert_eq!(names(&p), ["a", "b", "App"]);
        assert_eq!(errs.len(), 2);
        assert!(parse_program(src).is_err());
    }

    #[test]
    fn function_types_in_props_and_type_aliases() {
        let src = "type Pick = (id: number) => void\ncomponent Row(props: { id: number; onPick: (id: number) => void; onDrop: Pick }) {\n  source n: number := peek(props.id)\n  <li onClick={() => { props.onPick(n) }}>{n}</li>\n}\nfn twice(x: number): number => x * 2\nexport default component App() {\n  <Row id={twice(1)} onPick={id => { log(id) }} onDrop={id => { log(id) }} />\n}\n";
        let p = parse_program(src).expect("parses");
        assert_eq!(names(&p), ["Pick", "Row", "twice", "App"]);
    }
    #[test]
    fn type_arguments_are_parsed_completely() {
        // 07 §3: what TypeScript reads as type arguments is a call; anything else stays comparisons
        for t in [
            "Todos", "string[]", "{ a: string; b?: number }[]", "A | B", "A & { x: 1 }", "Record<string, number>", "Map<K, V[]>", "[a: string, b?: number, ...rest: T[]]",
            "(x: T) => U", "<T>(x: T) => T", "new () => Foo", "K extends keyof T ? T[K] : never", "T[K]", "typeof foo.bar", "import(\"./x\").Y<Z>", "-1 | 0 | 1",
            "\"a\" | 'b'", "`p-${string}`", "{ [K in keyof T]-?: T[K] }", "{ readonly [k: string]: number }", "{ (x: number): string; new (): Foo; m<T>(a: T): void }",
            "keyof T", "readonly string[]", "unique symbol", "T extends (infer U)[] ? U : never", "(x: unknown) => x is string", "A,", "Array<Array<number>>", "this", "{ +readonly [K in T]+?: 1 }", "{\n  done: number\n  items: string[]\n}", "`x${T}-${number}`", "`a${`b${string}`}`", "`k${{ a: 1 }[\"a\"]}`",
            // R4: a `}` in a string inside a substitution does not end it
            "`x${\"}\"}`", "`x${'}'}`", "`x${`}`}`", "`x${\"{\"}`", "{ k: `x${\"}\"}` }", "\"}\"",
        ] {
            assert!(ty::type_args(t), "{t} is a type list");
        }
        for t in ["b[c+1]", "b && c", "b ? c : d", "b + c", "b - c", "b * c", "b(c)", "b = c", "b, c + 1", "!b", "b.c(d)", "b[c]()", "b[0] + 1", "{ a }", "b c", "", "typeof f(x)", "(b, c)", "b == c", "{ a: 1 b: 2 }", "`x${c+1}`", "`x${c(1)}`", "-\"1\"", "-'1'", "-`1`", "import(1)", "`x${\"}\" + 1}`", "`x${\"}\"`"] {
            assert!(!ty::type_args(t), "{t} is not");
        }
    }
    #[test]
    fn a_brace_in_a_string_type_argument_keeps_the_call() {
        // R4 (RFC 11): `}` inside a string, in a template literal type or as a type argument, is not a closer
        for (src, targs) in [("x = f<`k${\"}\"}`>(1)\n", "`k${\"}\"}`"), ("x = f<\"}\">(1)\n", "\"}\""), ("x = f<{ a: `${'}'}` }>(1)\n", "{ a: `${'}'}` }")] {
            let p = parse_program(src).expect("parses");
            let json = serde_json::to_string(&p.to_json()).unwrap();
            assert!(json.contains(&format!("\"targs\":{}", serde_json::to_string(targs).unwrap())), "{src}: {json}");
        }
    }
}
