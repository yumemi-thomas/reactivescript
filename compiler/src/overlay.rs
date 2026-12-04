//! 09 MO-8y (2026-11-29): a project's declaration of a package is read **over** the declaration below it (the package's
//! own, a shared one, a generated draft — MO-8k's places 2 to 4), row by row. An `export` row of the project's file is the
//! export's row, whole; an `extend` row adds words to the row below and restates nothing of it; every export the file
//! does not name keeps the row below. `ref/src/overlay.ts` is the same, function for function.
//!
//! ```rx
//! export context queryClient
//! extend component QueryClientProvider provides(queryClient)
//! extend fn useQuery: { data: pending fails(Error) } uses(queryClient)
//! extend fn useMutation(options: { onSuccess: handler })
//! extend pure fn useQueryClient
//! ```
//!
//! The words are applied to the row as the parser read it (the row's types stay the library's: nothing is written out,
//! so nothing is restated and TypeScript holds what it held).
use crate::ast::Span;
use crate::parse::{context_names, js_trim, members, parse_classes, parse_declarations, Cursor, JsDecl, JsProp, ParseError, Shape};

type R<T> = Result<T, ParseError>;

/// A word of a named place: a parameter's field, a prop.
#[derive(Debug, Clone, PartialEq)]
pub enum Word {
    Handler,
    Pure,
    /// `catches(A | B)`; `None`: every class (`catches(*)`, `catches(Error)`)
    Catches(Option<Vec<String>>),
}
/// A parameter an `extend` row names: `ref options`, `draft list`, `callback: handler`, `options: { onSuccess: handler }`.
#[derive(Debug, Clone, Default)]
pub struct Place {
    pub name: String,
    pub r#ref: bool,
    pub draft: bool,
    pub handler: bool,
    pub fields: Vec<(String, Word)>,
    pub at: usize,
}
/// An `extend` row: the words it adds to the row of `name` below.
#[derive(Debug, Clone, Default)]
pub struct Extend {
    pub comp: bool,
    pub name: String,
    pub span: Span,
    pub pure: bool,
    pub places: Vec<Place>,
    /// a result's fields: `(field, pending, fails)`
    pub held: Vec<(String, bool, Vec<String>)>,
    /// a result's functions that do something: `mutate: io`
    pub io: Vec<String>,
    pub rejects: Option<Vec<String>>,
    pub instantiates: bool,
    pub uses: Vec<String>,
    pub provides: Vec<String>,
    pub fails: Vec<String>,
    pub nests: Option<(String, String)>,
    pub renders: Option<String>,
}

const FORM: &str = "an `extend` row adds words to the row the declaration below has for the export and restates nothing of it: `extend pure fn name`, `extend fn name(ref options, done: handler, options: { onSuccess: handler }): { data: pending fails(Error); refetch: io } rejects(E) instantiates uses(c)`, `extend component Name(props: { onChange: handler; format: pure; children: catches(E) }) uses(c) provides(c) fails(E)` (09 MO-8y)";

/// Whether an `extend` row begins at `i`, the first character of a line that is not blank.
fn extend_at(src: &str, i: usize) -> bool {
    src[i..].strip_prefix("extend").is_some_and(|r| r.starts_with([' ', '\t']))
}
fn dotted(c: &mut Cursor, what: &str) -> R<String> {
    let Some(mut name) = c.ident() else { return c.fail(what) };
    while c.peek() == '.' {
        c.i += 1;
        let Some(m) = c.ident() else { return c.fail(what) };
        name.push('.');
        name.push_str(&m);
    }
    Ok(name)
}
/// `{ a: word; b: word }` after its `{`: each field with the one word it is given. `comp`: a component's props.
fn fields(c: &mut Cursor, comp: bool) -> R<Vec<(String, Word)>> {
    let mut out = vec![];
    loop {
        c.ws(true);
        if c.eat("}") {
            return Ok(out);
        }
        // N8-2 (2026-12-03): `[key: string]: handler` — the record's index signature, every field it does not name
        let name = if !comp && c.peek() == '[' {
            let Some(end) = crate::parse::closes(c.src, c.i) else { return c.fail(FORM) };
            c.i = end;
            crate::parse::EVERY_FIELD.to_string()
        } else {
            let Some(name) = c.ident() else { return c.fail(FORM) };
            name
        };
        c.ws(false);
        c.eat("?");
        c.ws(false);
        c.expect(":")?;
        c.ws(false);
        let word = if c.keyword("handler") {
            Word::Handler
        } else if comp && c.keyword("pure") {
            Word::Pure
        } else if comp && c.keyword("catches") {
            c.ws(false);
            c.expect("(")?;
            c.ws(true);
            let classes = if c.eat("*") { None } else { parse_classes(c)? };
            c.ws(true);
            c.expect(")")?;
            Word::Catches(classes)
        } else {
            return c.fail(if comp { "a prop of an `extend` row has one word and no type: `handler`, `pure` or `catches(E)` (09 MO-8y)" } else { "a field of a parameter in an `extend` row has the word `handler` and no type (09 MO-8y)" });
        };
        out.push((name, word));
        c.ws(false);
        if !c.eat(";") && !c.eat(",") && c.peek() != '\n' {
            c.ws(true);
            c.expect("}")?;
            return Ok(out);
        }
    }
}
/// One `extend` row, the cursor on its `extend`.
fn parse_extend(c: &mut Cursor) -> R<Extend> {
    let row0 = c.i;
    c.keyword("extend");
    c.ws(false);
    let mut e = Extend { pure: c.keyword("pure"), ..Default::default() };
    c.ws(false);
    if c.keyword("component") {
        e.comp = true;
        if e.pure {
            return c.fail(FORM);
        }
    } else if !c.keyword("fn") && !c.keyword("class") {
        // (SV-7a, 2026-12-03: `extend class C`, a class's row — its constructor's, which takes a fn's words)
        return c.fail(FORM);
    }
    c.ws(false);
    e.name = dotted(c, FORM)?;
    c.ws(false);
    if c.eat("(") {
        loop {
            c.ws(true);
            if c.eat(")") {
                break;
            }
            let at = c.i;
            let mut p = Place { at, ..Default::default() };
            if !e.comp {
                // (a parameter named `ref` or `draft` stays a name: the word is one before a name)
                for (w, is_ref) in [("ref", true), ("draft", false)] {
                    let save = c.i;
                    if c.keyword(w) {
                        c.ws(false);
                        if c.peek_ident().is_some() {
                            if is_ref { p.r#ref = true } else { p.draft = true }
                            break;
                        }
                        c.i = save;
                    }
                }
            }
            // (R9-2, 2026-12-04: `...args`, a rest parameter written as the row writes it — the same place as `args`)
            if !e.comp && !p.r#ref && !p.draft {
                c.eat("...");
            }
            let Some(name) = c.ident() else { return c.fail(FORM) };
            p.name = name;
            c.ws(false);
            c.eat("?");
            c.ws(false);
            if c.eat(":") {
                c.ws(true);
                if c.eat("{") {
                    p.fields = fields(c, e.comp)?;
                } else if !e.comp && c.keyword("handler") {
                    p.handler = true;
                } else {
                    return c.fail("a parameter of an `extend` row has no type: a word before its name (`ref options`, `draft list`), `handler` after it (`done: handler`), or the fields that take `handler` (`options: { onSuccess: handler }`) (09 MO-8y)");
                }
            } else if !p.r#ref && !p.draft {
                return c.fail("a parameter an `extend` row names is given a word: `ref options`, `draft list`, `done: handler`, `options: { onSuccess: handler }` (09 MO-8y)");
            }
            e.places.push(p);
            c.ws(true);
            if !c.eat(",") {
                c.ws(true);
                c.expect(")")?;
                break;
            }
        }
        c.ws(false);
    }
    if !e.comp && c.eat(":") {
        c.ws(true);
        if !c.eat("{") {
            return c.fail("the result of an `extend` row is the fields that wait or fail where they are read and the functions that do something, `: { data: pending fails(Error); refetch: io }` (09 MO-10m, MO-10b, MO-8y) — any other word of a result is written in the row whole, `export fn …`");
        }
        loop {
            c.ws(true);
            if c.eat("}") {
                break;
            }
            let Some(name) = c.ident() else { return c.fail(FORM) };
            c.ws(false);
            c.eat("?");
            c.ws(false);
            c.expect(":")?;
            c.ws(false);
            if c.keyword("io") {
                e.io.push(name);
                c.ws(false);
                if !c.eat(";") && !c.eat(",") && c.peek() != '\n' {
                    c.ws(true);
                    c.expect("}")?;
                    break;
                }
                continue;
            }
            let (mut pending, mut fails, mut any) = (false, vec![], false);
            loop {
                c.ws(false);
                if c.keyword("pending") {
                    pending = true;
                } else if c.keyword("fails") {
                    c.ws(false);
                    c.expect("(")?;
                    c.ws(true);
                    fails = parse_classes(c)?.unwrap_or_else(|| vec!["Error".to_string()]);
                    c.ws(true);
                    c.expect(")")?;
                } else {
                    break;
                }
                any = true;
            }
            if !any {
                return c.fail("a field of the result in an `extend` row has `pending`, `fails(E)` or both, or `io` (a function of the result that does something), and no type (09 MO-10m, MO-10b, MO-8y)");
            }
            e.held.push((name, pending, fails));
            c.ws(false);
            if !c.eat(";") && !c.eat(",") && c.peek() != '\n' {
                c.ws(true);
                c.expect("}")?;
                break;
            }
        }
    }
    loop {
        c.ws(false);
        if !e.comp && c.keyword("rejects") {
            c.ws(false);
            c.expect("(")?;
            e.rejects = Some(parse_classes(c)?.unwrap_or_else(|| vec!["Error".to_string()]));
            c.ws(true);
            c.expect(")")?;
        } else if !e.comp && c.keyword("instantiates") {
            e.instantiates = true;
        } else if c.keyword("uses") {
            c.ws(false);
            e.uses.extend(context_names(c)?);
        } else if c.keyword("provides") {
            c.ws(false);
            e.provides.extend(context_names(c)?);
        } else if e.comp && c.keyword("fails") {
            c.ws(false);
            c.expect("(")?;
            e.fails.extend(parse_classes(c)?.unwrap_or_else(|| vec!["Error".to_string()]));
            c.ws(true);
            c.expect(")")?;
        } else if !e.comp && c.keyword("nests") {
            c.ws(false);
            c.expect("(")?;
            c.ws(true);
            let Some(kids) = c.ident() else { return c.fail("nests(children in component) (MO-11i)") };
            c.ws(true);
            if !c.keyword("in") {
                return c.fail("nests(children in component) (MO-11i)");
            }
            c.ws(true);
            let Some(inside) = c.ident() else { return c.fail("nests(children in component) (MO-11i)") };
            c.ws(true);
            c.expect(")")?;
            e.nests = Some((kids, inside));
        } else if !e.comp && c.keyword("renders") {
            c.ws(false);
            c.expect("(")?;
            c.ws(true);
            e.renders = Some(dotted(c, "renders(H): H is a component the declaration has (MO-11u)")?);
            c.ws(true);
            c.expect(")")?;
        } else {
            break;
        }
    }
    c.ws(false);
    if !c.eof() && c.peek() != '\n' {
        return c.fail(FORM);
    }
    e.span = Span::new(row0, c.i);
    if !e.pure && e.places.is_empty() && e.held.is_empty() && e.io.is_empty() && e.rejects.is_none() && !e.instantiates && e.uses.is_empty() && e.provides.is_empty() && e.fails.is_empty() && e.nests.is_none() && e.renders.is_none() {
        c.i = row0;
        return c.fail(&format!("`extend` of {} adds no word — {FORM}", e.name));
    }
    Ok(e)
}
/// A declaration file's `extend` rows, and its text with each of them blank (every other character where it was, so a
/// row's line and offset are the file's). A file with none is given back as it is.
pub fn split(src: &str) -> R<(std::borrow::Cow<'_, str>, Vec<Extend>)> {
    if !src.contains("extend") {
        return Ok((std::borrow::Cow::Borrowed(src), vec![]));
    }
    let mut out: Vec<Extend> = vec![];
    let mut text: Option<String> = None;
    let mut at = 0;
    while at < src.len() {
        let line_end = src[at..].find('\n').map_or(src.len(), |n| at + n);
        let i = at + (src[at..line_end].len() - src[at..line_end].trim_start_matches([' ', '\t']).len());
        if out.last().is_none_or(|e| e.span.end as usize <= i) && extend_at(src, i) {
            let mut c = Cursor::new(src);
            c.rows = true;
            c.i = i;
            let e = parse_extend(&mut c)?;
            if let Some(other) = out.iter().find(|x| x.name == e.name) {
                c.i = i;
                let mut o = Cursor::new(src);
                o.i = other.span.start as usize;
                return c.fail(&format!("{} is extended again: an export has one `extend` row, with every word it adds (it has one on line {}) (09 MO-8y)", e.name, o.line()));
            }
            let t = text.get_or_insert_with(|| src.to_string());
            let blank: String = src[i..e.span.end as usize].chars().map(|ch| if ch == '\n' { "\n".to_string() } else { " ".repeat(ch.len_utf8()) }).collect();
            t.replace_range(i..e.span.end as usize, &blank);
            out.push(e);
        }
        at = line_end + 1;
    }
    Ok(match text {
        Some(t) => (std::borrow::Cow::Owned(t), out),
        None => (std::borrow::Cow::Borrowed(src), out),
    })
}

/// The words of `e` put on `row`, the row below. `comps`: the components the two files declare (`renders(H)`).
fn apply(row: &mut JsDecl, e: &Extend, comps: &[String]) -> Result<(), String> {
    let name = &e.name;
    match row {
        JsDecl::Fn { pure, params, rejects, span, ptypes, ret, refs, shape, instantiates, makes, uses, provides, nests, held, cbs, draft_args, renders, io_parts, .. } if !e.comp => {
            *span = e.span;
            if e.pure {
                *pure = true;
            }
            for p in &e.places {
                let Some(i) = params.iter().position(|n| n.trim_start_matches("...") == p.name) else {
                    return Err(format!("extend fn {name}: the row below has no parameter {} (it has {})", p.name, if params.is_empty() { "none".to_string() } else { params.join(", ") }));
                };
                if p.r#ref {
                    refs.resize(params.len().max(refs.len()), false);
                    refs[i] = true;
                }
                if p.draft && !draft_args.contains(&i) {
                    draft_args.push(i);
                    draft_args.sort();
                }
                if p.handler || !p.fields.is_empty() {
                    // a record written out says its fields: one it has not is a word that checks nothing
                    let t = ptypes.get(i).and_then(|t| t.as_deref()).map(js_trim);
                    let written: Option<Vec<String>> = t.filter(|t| t.starts_with('{') && t.ends_with('}') && t.len() >= 2).map(|t| members(&t[1..t.len() - 1]).iter().filter_map(|f| crate::parse::member_split(f).map(|(k, _)| crate::parse::member_key(k))).collect());
                    // (N8-2: a record with an index signature has every name; `[key: string]` is the index signature's)
                    let every = written.as_ref().is_some_and(|w| w.iter().any(|k| k == crate::parse::EVERY_FIELD));
                    for (f, _) in &p.fields {
                        if written.as_ref().is_some_and(|w| !w.contains(f)) && !(every && f != crate::parse::EVERY_FIELD) {
                            let what = if f == crate::parse::EVERY_FIELD { "no index signature (`[key: string]: …`)".to_string() } else { format!("no field {f}") };
                            return Err(format!("extend fn {name}: the row below types {} as a record with {what} (it has {})", p.name, written.unwrap_or_default().join(", ")));
                        }
                    }
                    cbs.resize(params.len().max(cbs.len()), None);
                    let (whole, mut fs) = cbs[i].take().unwrap_or((false, vec![]));
                    for (f, _) in &p.fields {
                        if !fs.contains(f) {
                            fs.push(f.clone());
                        }
                    }
                    // N8-2: an index signature's word does not reach a field the record names without it
                    if p.fields.iter().any(|(f, _)| f == crate::parse::EVERY_FIELD) {
                        for k in written.iter().flatten().filter(|k| *k != crate::parse::EVERY_FIELD) {
                            if !fs.contains(k) && !fs.contains(&format!("!{k}")) {
                                fs.push(format!("!{k}"));
                            }
                        }
                    }
                    cbs[i] = Some((whole || p.handler, fs));
                }
            }
            if *pure && !draft_args.is_empty() {
                return Err(format!("extend fn {name}: a fn that changes what it is given (`draft {}`) is not `pure` (MO-10i)", params[draft_args[0]].trim_start_matches("...")));
            }
            if !e.held.is_empty() || !e.io.is_empty() {
                let t = ret.as_deref().map(js_trim);
                let written: Option<Vec<String>> = t.filter(|t| t.starts_with('{') && t.ends_with('}') && t.len() >= 2).map(|t| members(&t[1..t.len() - 1]).iter().filter_map(|f| crate::parse::member_split(f).map(|(k, _)| crate::parse::member_key(k))).collect());
                if matches!(shape, Shape::Items(_)) || matches!(shape, Shape::Part(crate::parse::Part::Ref)) || *shape == Shape::Comp {
                    return Err(format!("extend fn {name}: the result below is no record — a field that waits or fails where it is read is a field of the result's record (09 MO-10m); any other word of a result is written in the row whole, `export fn {name}(…)`"));
                }
                for (f, pending, fails) in &e.held {
                    if written.as_ref().is_some_and(|w| !w.contains(f)) {
                        return Err(format!("extend fn {name}: the row below types the result as a record with no field {f} (it has {})", written.unwrap_or_default().join(", ")));
                    }
                    held.retain(|h| h.0 != *f);
                    held.push((f.clone(), *pending, fails.clone()));
                }
                for f in &e.io {
                    if written.as_ref().is_some_and(|w| !w.contains(f)) {
                        return Err(format!("extend fn {name}: the row below types the result as a record with no field {f} (it has {})", written.unwrap_or_default().join(", ")));
                    }
                    if !io_parts.contains(f) {
                        io_parts.push(f.clone());
                    }
                }
            }
            if let Some(r) = &e.rejects {
                *rejects = Some(r.clone());
            }
            for c in &e.uses {
                if !uses.contains(c) {
                    uses.push(c.clone());
                }
            }
            if !e.provides.is_empty() || e.nests.is_some() {
                if *shape != Shape::Comp {
                    return Err(format!("extend fn {name}: only a fn that hands back a Component provides a context to what it renders, or nests it (MO-12c, MO-11i) — the row below hands back none"));
                }
                for c in &e.provides {
                    if !provides.contains(c) {
                        provides.push(c.clone());
                    }
                }
                if e.nests.is_some() {
                    *nests = e.nests.clone();
                }
            }
            if let Some(h) = &e.renders {
                if *shape == Shape::Comp {
                    return Err(format!("renders({h}) on fn {name}: a fn that hands back a Component renders what it is given inside the component it makes (MO-11f) — leave the word out"));
                }
                if !comps.contains(h) {
                    return Err(format!("renders({h}) on fn {name}: neither this file nor the declaration below declares a component {h} (MO-11u)"));
                }
                *renders = Some(h.clone());
            }
            if e.instantiates || !e.uses.is_empty() {
                *makes = true;
            }
            *instantiates = *instantiates || e.instantiates || refs.iter().any(|x| *x) || !uses.is_empty() || !held.is_empty() || !io_parts.is_empty() || (*pure && renders.is_some());
            Ok(())
        }
        JsDecl::Comp { span, props, fails, uses, provides, props_type, .. } if e.comp => {
            *span = e.span;
            for p in &e.places {
                for (f, w) in &p.fields {
                    let at = match props.iter().position(|x| x.name == *f) {
                        Some(at) => at,
                        None => {
                            // a row that writes its props out, and names no type for them, says its props: one it has
                            // not is a word that checks nothing (2026-11-30, the third review's R3-1; a type the row
                            // names is asked by rx-tsc, TY-6g)
                            if props_type.is_none() && !props.is_empty() {
                                return Err(format!("extend component {name}: the row below writes its props out, and has no prop {f} (it has {})", props.iter().map(|x| x.name.as_str()).collect::<Vec<_>>().join(", ")));
                            }
                            props.push(JsProp { name: f.clone(), optional: true, ty: None, catches: None, component: false, components: false, render: false, callback: false, pure: false, pure_word: false, view: false });
                            props.len() - 1
                        }
                    };
                    let x = &mut props[at];
                    match w {
                        Word::Handler | Word::Pure if x.render || x.component => return Err(format!("extend component {name}: the row below types {f} as a {} — it is called as one, and takes no `handler` or `pure` (MO-10g)", if x.render { "render prop" } else { "component" })),
                        Word::Handler => {
                            x.callback = true;
                            x.pure = false;
                            x.pure_word = false;
                        }
                        Word::Pure => {
                            x.callback = false;
                            x.pure = true;
                            x.pure_word = true;
                        }
                        Word::Catches(c) => x.catches = Some(c.clone()),
                    }
                }
            }
            for c in &e.uses {
                if !uses.contains(c) {
                    uses.push(c.clone());
                }
            }
            for c in &e.provides {
                if !provides.contains(c) {
                    provides.push(c.clone());
                }
            }
            for c in &e.fails {
                if !fails.contains(c) {
                    fails.push(c.clone());
                }
            }
            Ok(())
        }
        _ => Err(format!("extend {} {name}: the row below is {} (09 MO-8y)", if e.comp { "component" } else { "fn" }, match row {
            JsDecl::Fn { .. } => "a fn's: `extend fn`",
            JsDecl::Comp { .. } => "a component's: `extend component`",
            _ => "no fn's and no component's: only those take words",
        })),
    }
}

/// What a declaration file reads as: its rows, how many of them are its own (`own`: the file's `export` rows and the rows
/// its `extend` rows made, their spans the file's; the rest are the rows below, as that file has them), and the
/// declaration below with whether it is a generated draft.
pub struct Declared {
    pub rows: Vec<JsDecl>,
    pub own: usize,
    pub below: Option<(String, bool)>,
    /// the exports the file has an `extend` row of (N7-1), each `name\0row`: the row as written (re-check 15: printed merged)
    pub extended: Vec<String>,
    /// MO-8y, MO-15c: from which of `rows` on they are a generated draft's — the rows below a project's declaration where
    /// that is a draft, and where a file (or the one below) says `//@ drafted below`, the rows after that line
    pub drafted_from: Option<usize>,
}
/// MO-15c (2026-12-01): `//@ drafted below` — the rows after this line are rx-declare's draft as it wrote them (a shared
/// declaration keeps the draft's rows it says nothing more of): drafted, as a generated draft's are (MO-8l). The byte the
/// line starts at.
pub fn drafted_below(text: &str) -> Option<usize> {
    let mut at = 0;
    for l in text.split_inclusive('\n') {
        if l.trim() == "//@ drafted below" {
            return Some(at);
        }
        at += l.len();
    }
    None
}
fn row_start(d: &JsDecl) -> usize {
    match d {
        JsDecl::Fn { span, .. } | JsDecl::Error { span, .. } | JsDecl::Type { span, .. } | JsDecl::Comp { span, .. } | JsDecl::Context { span, .. } | JsDecl::Value { span, .. } | JsDecl::Import { span, .. } | JsDecl::Host { span, .. } => span.start as usize,
    }
}

/// MO-8y: what a project's declaration of a package (`<dir>/rx-types/<spec>.d.rx`) is read over — the package it
/// declares, and a module of the folder that holds `rx-types/`, from which the declaration below is found (MO-8k's
/// places 2 to 4: `modules::declaration_below`). `None` for any other file.
pub fn project_declaration(file: &str) -> Option<(String, String)> {
    let segs: Vec<&str> = file.split('/').collect();
    let at = segs.iter().rposition(|s| *s == "rx-types")?;
    if at + 1 >= segs.len() || segs[..at].contains(&"node_modules") {
        return None;
    }
    let spec = segs[at + 1..].join("/");
    let spec = spec.strip_suffix(".d.rx")?.to_string();
    Some((segs[..at].iter().copied().chain(std::iter::once("rx-types.rx")).collect::<Vec<_>>().join("/"), spec))
}

/// A declaration file as the checker reads it (MO-8y): alone, or — a project's declaration of a package with one below
/// it — over that one. `text`: the file's; `base`: the declaration below it, its file and text (`modules::read_over`
/// finds it). An `extend` row with nothing below, or in any other file, is an error.
pub fn declared(text: &str, base: Option<(String, String)>) -> R<Declared> {
    let (own_text, extends) = split(text)?;
    let mut rows = parse_declarations(&own_text)?;
    let Some((base_file, base_text)) = base else {
        // MO-15c (2026-12-02): a shared declaration's `extend` rows name rows of its own draft, after `//@ drafted below`
        if let (Some(m), false) = (drafted_below(text), extends.is_empty()) {
            let comps: Vec<String> = rows.iter().filter_map(|d| if let JsDecl::Comp { name, .. } = d { Some(name.clone()) } else { None }).collect();
            let fail = |e: &Extend, msg: String| -> ParseError { let mut c = Cursor::new(text); c.i = e.span.start as usize; c.fail::<()>(&msg).unwrap_err() };
            for e in &extends {
                let k = if e.comp { "component" } else { "fn" };
                let row = |d: &JsDecl, below: bool| d.name() == e.name && (row_start(d) >= m) == below && !matches!(d, JsDecl::Import { .. } | JsDecl::Host { .. });
                if e.span.start as usize >= m {
                    return Err(fail(e, format!("extend {k} {}: an `extend` row of this file is written above its `//@ drafted below`, over a row of the draft (09 MO-15c)", e.name)));
                } else if rows.iter().any(|d| row(d, false)) {
                    return Err(fail(e, format!("{} has an `export` row above this file's draft, which is its row, whole: the words go there (09 MO-8y)", e.name)));
                }
                let Some(at) = rows.iter().position(|d| row(d, true)) else { return Err(fail(e, format!("extend {k} {0}: the draft below this file's `//@ drafted below` has no row for {0} — write the row whole, `export {k} {0}(…)` (09 MO-8y)", e.name))) };
                let mut row = rows.remove(at);
                apply(&mut row, e, &comps).map_err(|x| fail(e, x))?;
                rows.push(row);
            }
            rows.sort_by_key(|d| row_start(d)); // (read alone, as the file below a project's is too)
            return Ok(Declared { own: rows.len(), drafted_from: Some(rows.iter().filter(|d| row_start(d) < m).count()), rows, below: None, extended: vec![] });
        }
        if let Some(e) = extends.first() {
            let mut c = Cursor::new(text);
            c.i = e.span.start as usize;
            return c.fail(&format!("extend {} {}: no declaration is below this file — an `extend` row adds words to the row a package's own declaration, a shared one or a generated draft has (09 MO-8k, MO-8y; drafts are written by rx-tsc, the Vite plugin and the editor before the program is read). Write the row whole, `export {} {}(…)`", if e.comp { "component" } else { "fn" }, e.name, if e.comp { "component" } else { "fn" }, e.name));
        }
        let drafted_from = drafted_below(text).map(|m| rows.iter().filter(|d| row_start(d) < m).count());
        return Ok(Declared { own: rows.len(), rows, below: None, extended: vec![], drafted_from });
    };
    let theirs = declared(&base_text, None).map(|d| d.rows).map_err(|e| ParseError(format!("{}: {}", base_file, e.0), None, Some(base_file.clone()), e.3))?;
    let fail = |e: &Extend, msg: String| -> ParseError {
        let mut c = Cursor::new(text);
        c.i = e.span.start as usize;
        c.fail::<()>(&msg).unwrap_err()
    };
    let comps: Vec<String> = rows.iter().chain(theirs.iter()).filter_map(|d| if let JsDecl::Comp { name, .. } = d { Some(name.clone()) } else { None }).collect();
    let mut made: Vec<JsDecl> = vec![];
    for e in &extends {
        if rows.iter().any(|d| d.name() == e.name && !matches!(d, JsDecl::Import { .. } | JsDecl::Host { .. })) {
            return Err(fail(e, format!("{} has an `export` row in this file, which is its row, whole: the words go there (09 MO-8y)", e.name)));
        }
        let Some(row) = theirs.iter().find(|d| d.name() == e.name && !matches!(d, JsDecl::Import { .. } | JsDecl::Host { .. })) else {
            return Err(fail(e, format!("extend {} {}: {} has no row for {} — write the row whole, `export {} {}(…)` (09 MO-8y)", if e.comp { "component" } else { "fn" }, e.name, base_file, e.name, if e.comp { "component" } else { "fn" }, e.name)));
        };
        let mut row = row.clone();
        apply(&mut row, e, &comps).map_err(|m| fail(e, m))?;
        made.push(row);
    }
    // the file's rows in the file's order
    rows.extend(made);
    rows.sort_by_key(|d| match d {
        JsDecl::Fn { span, .. } | JsDecl::Error { span, .. } | JsDecl::Type { span, .. } | JsDecl::Comp { span, .. } | JsDecl::Context { span, .. } | JsDecl::Value { span, .. } | JsDecl::Import { span, .. } | JsDecl::Host { span, .. } => span.start,
    });
    let own = rows.len();
    let named: std::collections::HashSet<String> = rows.iter().filter(|d| !matches!(d, JsDecl::Import { .. } | JsDecl::Host { .. })).map(|d| d.name().to_string()).collect();
    let kept: Vec<JsDecl> = theirs.into_iter().filter(|d| !matches!(d, JsDecl::Import { .. } | JsDecl::Host { .. }) && !named.contains(d.name())).collect();
    let drafted = crate::parse::is_generated(&base_file);
    // (MO-15c: below a shared declaration, its rows after `//@ drafted below` are the draft's)
    let drafted_from = if drafted { Some(own) } else { drafted_below(&base_text).map(|m| own + kept.iter().filter(|d| row_start(d) < m).count()) };
    rows.extend(kept);
    Ok(Declared { rows, own, below: Some((base_file, drafted)), extended: extends.iter().map(|e| format!("{}\u{0}{}", e.name, e.span.text(text).trim())).collect(), drafted_from })
}

#[cfg(test)]
mod tests {
    /// MO-8y (2026-11-29): a project's declaration of a package is read over the declaration below it, row by row — an
    /// `extend` row adds its words to the draft's row, an `export` row is the export's row, and what the file does not
    /// name is the draft's. The cases, with their controls, are `ref/overlay.cases.json`, which `ref/units.ts` runs too.
    #[test]
    fn a_projects_declaration_is_read_over_the_one_below() {
        let all: serde_json::Value = serde_json::from_str(include_str!("../../ref/overlay.cases.json")).unwrap();
        let entry = all["entry"].as_str().unwrap();
        for c in all["cases"].as_array().unwrap() {
            let name = c["name"].as_str().unwrap();
            let mut fs: std::collections::HashMap<String, String> = all["files"].as_object().unwrap().iter().map(|(k, v)| (k.clone(), v.as_str().unwrap().to_string())).collect();
            for e in c["edits"].as_array().unwrap() {
                let f = e[0].as_str().unwrap();
                match e[1].as_str() {
                    None => {
                        fs.remove(f);
                    }
                    Some(a) => {
                        assert!(fs[f].contains(a), "{name}: the edit applies");
                        let t = fs[f].replacen(a, e[2].as_str().unwrap(), 1);
                        fs.insert(f.to_string(), t);
                    }
                }
            }
            let read = |p: &str| fs.get(p).cloned();
            let (codes, said): (Vec<String>, String) = match crate::modules::load_modules(entry, &read) {
                // (what is said: a parse error's text, or the checker's messages)
                Ok(set) => {
                    let ds = crate::check::check_modules(&set, false).diags;
                    (ds.iter().map(|d| d.code.clone()).collect(), ds.iter().map(|d| d.msg.clone()).collect::<Vec<_>>().join("\n"))
                }
                Err(e) => (vec![e.3.to_string()], e.0),
            };
            let want: Vec<String> = c["codes"].as_array().unwrap().iter().map(|x| x.as_str().unwrap().to_string()).collect();
            assert_eq!(codes, want, "{name}: {said}");
            if let Some(says) = c["says"].as_str() {
                assert!(said.contains(says), "{name}: {said}");
            }
        }
    }
}
