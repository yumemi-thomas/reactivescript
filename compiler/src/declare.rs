//! Declaration files (`.d.rx`, MO-8 and on): what a JS module's exports take, answer and hold, read line by line.

use crate::ast::*;
use crate::scan::*;
use crate::text::{code_of, js_trim, masked, split_top};
use crate::ty::{self, Part, Shape};
use regex::Regex;
use std::sync::LazyLock;

// Capture the word itself. Its preceding delimiter can be more than one
// byte and must stay with the return type.
re!(ROW, r"(?:^|[^A-Za-z0-9_])(rejects\()|(?:^|[^A-Za-z0-9_$])((?:uses|provides|nests|under|joins|methods|cleanup|keeps|relays|updates)\(|(?:renders|carries|trusted|forwards)\b|instantiates(?:[^A-Za-z0-9_$]|$))");
// MO-10f: a row word written before a type where no record field took it (a tuple's part, a member of a union, a type argument)
re!(OLD_HOLDS, r"(^|[:,\[{]\s*)holds\b");

// A missing tree cannot mean "no callbacks, effects or keys". Even an unmarked callback
// in a declaration can constrain how a command is passed to JavaScript.
fn contract_type(c: &Cursor, t: &str, answer: bool) -> R<()> {
    let Some(ty) = ty::parse(t) else {
        return c.fail(&format!("cannot read declaration type `{t}` — check its syntax or simplify the type so RX can check its contract"));
    };
    stray_cleanup(c, t, &ty, answer)
}

fn stray_cleanup(c: &Cursor, t: &str, ty: &ty::Ty, answer: bool) -> R<()> {
    if ty::ty_stray_cleanup(&ty, answer) {
        return c.refuse("CONTRACT_WORD_UNREAD", &format!("`cleanup` in `{t}` sits where no contract is read: RX takes a release only from the call that answers it, `on(f: () => void): cleanup () => void` or `(cleanup () => void) | undefined`, not through a promise, a record's field, a list, a parameter or an alias — move the word to the function that answers the release, or drop it and the caller keeps the release and calls it (EF-5a)"));
    }
    Ok(())
}

/// MO-8: a declaration file (`api.d.rx`) for a JS module.
#[derive(Debug, Clone)]
pub enum JsDecl {
    /// ret: the type text with `ref` taken out (for TY); MO-10: refs (ref parameters), shape (what the result is),
    /// instantiates (written, or inferred from a ref on either side)
    Fn { name: String, pure: bool, trusted: bool, overlay: bool, params: Vec<String>, rejects: Option<Vec<String>>, line: usize, side: Option<Side>, ptypes: Vec<Option<String>>, ret: Option<String>, refs: Vec<bool>, shape: Shape, instantiates: bool, uses: Vec<String>, provides: Vec<String>, tparams: Option<String>, nests: Option<(String, String)>, joins: Option<String>, forwards: bool, held: Vec<(String, bool, Vec<String>)>, cbs: Vec<Option<(bool, Vec<String>)>>, keys: Vec<Option<(bool, Vec<String>)>>, keyed: Vec<Option<(bool, Vec<String>)>>, opts: Vec<bool>, renders: bool, renders_root: bool, carries: Vec<String>, sigs: Vec<bool>, carrier: bool, under: Option<(String, String)>, drafts: Vec<(usize, Vec<usize>)>, part_drafts: Vec<(String, Vec<(usize, Vec<usize>)>)>, methods: Vec<String>, cleanup: bool, keeps: Vec<usize>, relays: Vec<[usize; 3]>, updates: Vec<String>, draft_args: Vec<usize> },
    /// SV-5a: `fields`, what of an instance is sent to the client (`export error HttpError(status, code)`); none, name and message only
    /// `ftypes`: each field's type as written, for TypeScript
    Error { name: String, line: usize, fields: Vec<String>, ftypes: Vec<Option<String>> },
    Type { name: String, line: usize, text: String },
    /// a name a TypeScript file imports, or (`exported`) exports under another or from another file: `name` there, in the file
    /// `path` (`""`: one that is not read; none: its own) — `ts::types`
    From { alias: String, name: String, path: Option<String>, exported: bool, line: usize },
    /// MO-11a: a Solid component
    Comp { name: String, line: usize, props: Vec<JsProp>, fails: Vec<String>, content: Option<crate::content::Shape>, uses: Vec<String>, provides: Vec<String>, outlet: bool, controls: Vec<Controlled> },
    /// MO-12a: a JS context (Solid's createContext), named by uses(…) and provides(…)
    Context { name: String, line: usize },
    /// MO-8g: a value the module exports (`export const pageSearch: Schema`)
    Value { name: String, line: usize, ty: Option<String> },
}
/// MO-11t (2026-12-14): `controls(open by onOpenChange default defaultOpen)` — a prop that, given, the component no
/// longer changes itself (its change goes to `by`'s callback), and the prop it reads once instead, as it mounts.
#[derive(Debug, Clone, PartialEq)]
pub struct Controlled {
    pub value: String,
    pub by: String,
    pub default: Option<String>,
}
/// MO-11a: a declared JS component's prop — its TypeScript type, what the component discharges for it (`None` in the list:
/// every class), and whether it takes a component value (MO-11c: its type is `Component`).
#[derive(Debug, Clone)]
pub struct JsProp {
    pub name: String,
    pub optional: bool,
    pub ty: Option<String>,
    pub catches: Option<Option<Vec<String>>>,
    pub component: bool,
    /// MO-11k: a function giving a View (a render prop)
    pub render: bool,
    /// MO-10g: any other function (a callback, checked as a handler)
    pub callback: bool,
    /// MO-10g: a function type without `handler`: pure, whatever the prop's name
    pub pure: bool,
    /// MO-11o: it renders the components its value carries (`router: renders any`)
    pub carried: bool,
}
impl JsDecl {
    pub(crate) fn line(&self) -> usize {
        match self {
            JsDecl::Fn { line, .. } | JsDecl::Error { line, .. } | JsDecl::Type { line, .. } | JsDecl::Comp { line, .. } | JsDecl::Context { line, .. } | JsDecl::Value { line, .. } | JsDecl::From { line, .. } => *line,
        }
    }
    /// An overlay requires the original TypeScript module. Synthesizing its
    /// types from the semantic rows would erase overloads and constraints.
    pub fn overlay(&self) -> bool {
        match self {
            JsDecl::Fn { overlay, .. } => *overlay,
            JsDecl::Type { name, text, .. } => text.split_whitespace().eq(["type", name.as_str()]),
            _ => false,
        }
    }
    pub fn name(&self) -> &str {
        match self {
            JsDecl::Fn { name, .. } | JsDecl::Error { name, .. } | JsDecl::Type { name, .. } | JsDecl::Comp { name, .. } | JsDecl::Context { name, .. } | JsDecl::Value { name, .. } | JsDecl::From { alias: name, .. } => name,
        }
    }
}
/// MO-8j, TY-7: what running must show before a row counts as verified, each a claim the row makes as this parser read
/// it, however it is laid out: `exists` (the export is there, of its kind), `pure`, `uses`, `provides`, `fields` (a result
/// part that is `ref`, `pending` or `fails(…)`), `fails` (a field, or a component, that fails with a class), `callbacks`
/// (a function-typed parameter or record field: handler, tracked or pure), `draft`, `placement` (`renders…`, `nests(…)`,
/// `forwards`, `joins(…)`, `outlet`, a prop that `renders`, a carrier). rx-verify tags each result with the claim it
/// ran; a claim no result answers is not verified.
pub fn obligations(d: &JsDecl) -> Vec<String> {
    let mut out: Vec<String> = vec!["exists".into()];
    match d {
        JsDecl::Fn { params, pure, instantiates, uses, provides, held, shape, ptypes, renders, renders_root, nests, forwards, joins, carrier, under, drafts, part_drafts, methods, cleanup, keeps, relays, .. } => {
            // Shape and existence probes cannot establish temporal claims.
            if *cleanup { out.push("cleanup".into()); }
            if !keeps.is_empty() || !relays.is_empty() { out.push("retention".into()); }
            if *pure && !*instantiates {
                out.push("pure".into());
            }
            if !uses.is_empty() {
                out.push("uses".into());
            }
            // RFC 28: each context it provides is a claim of its own: one hook that uses `a` says nothing of `b`
            for c in provides {
                out.push(format!("provides:{c}"));
            }
            if !held.is_empty() || shape.has_ref() {
                out.push("fields".into());
            }
            if held.iter().any(|h| !h.2.is_empty()) {
                out.push("fails".into());
            }
            // RFC 29: each callback position is a claim of its own (`callbacks:onChange`, `callbacks:options.onSuccess`), as
            // rx-verify names what it ran; any other function type's (a
            // method's, a generic one's, an alias's) is found in serve.rs (`inferredCallbacks`)
            for (i, t) in ptypes.iter().enumerate() {
                let Some(t) = t.as_deref().and_then(ty::parse) else { continue };
                let name = params.get(i).map(|n| n.trim_start_matches("...").to_string()).unwrap_or_else(|| i.to_string());
                let direct = |t: &ty::Ty| matches!(t.k, ty::Kind::Fn(..)) && t.text.starts_with('(') && !t.has("io");
                if direct(&t) { out.push(format!("callbacks:{name}")); }
                for f in t.slots().iter().filter(|f| !f.method && f.ty.as_ref().is_some_and(direct)) { let Some(field) = f.name.filter(|n| *n != "*") else { continue }; out.push(format!("callbacks:{name}.{field}")); }
            }
            if !drafts.is_empty() || !part_drafts.is_empty() {
                out.push("draft".into());
            }
            if !methods.is_empty() {
                out.push("methods".into());
            }
            if *renders || *renders_root || nests.is_some() || *forwards || joins.is_some() || *carrier || under.is_some() || matches!(shape, Shape::Comp) {
                out.push("placement".into());
            }
        }
        JsDecl::Comp { props, fails, uses, provides, outlet, controls, .. } => {
            if !uses.is_empty() {
                out.push("uses".into());
            }
            // MO-11t (2026-12-14, after review): each controlled prop is a claim of its own — given, the component leaves
            // its change to `by`; given only its default, it changes it itself and reads the default once
            for k in controls {
                out.push(format!("controls:{}", k.value));
            }
            for c in provides {
                out.push(format!("provides:{c}"));
            }
            // RFC 29: a function-typed prop (`ref: handler (el) => void`, `onPick: (id) => void`) is a callback claim, each
            // prop its own: that the export is a function says nothing of how it calls them
            for p in props.iter().filter(|p| p.callback || p.pure) {
                out.push(format!("callbacks:{}", p.name));
            }
            if !fails.is_empty() {
                out.push("fails".into());
            }
            if *outlet || props.iter().any(|p| p.carried) {
                out.push("placement".into());
            }
        }
        JsDecl::Error { .. } | JsDecl::Value { .. } | JsDecl::Type { .. } | JsDecl::Context { .. } | JsDecl::From { .. } => {}
    }
    out
}
/// MO-11a: `component A(props: { href: string; children?: View }) fails(…) shape(…)`.
pub(crate) fn parse_js_component(c: &mut Cursor, line: usize) -> R<JsDecl> {
    c.ws(true);
    let mut name = c.ident_or("component name")?;
    while c.peek() == '.' {
        // MO-11q: a member component, `component Dialog.Root(…)`
        c.i += 1;
        name.push('.');
        name.push_str(&c.ident_or("a member component's name: `component Dialog.Root(…)`")?);
    }
    c.ws(true);
    c.expect("(")?;
    c.ws(true);
    let mut props = vec![];
    if !c.starts_with(")") {
        if c.ident().as_deref() != Some("props") {
            return c.fail("a component's props: `(props: { … })`");
        }
        c.ws(true);
        c.expect(":")?;
        c.ws(true);
        c.expect("{")?;
        loop {
            c.ws(true);
            if c.eat("}") {
                break;
            }
            let fname = c.ident_or("a prop name")?;
            c.ws(false);
            let optional = c.eat("?");
            c.ws(false);
            let (mut ty, mut catches) = (None, None);
            if c.eat(":") {
                c.ws(false);
                if c.keyword("catches") {
                    c.ws(false);
                    c.expect("(")?;
                    c.ws(true);
                    catches = Some(if c.eat("*") { None } else { parse_classes(c)? });
                    c.ws(true);
                    c.expect(")")?;
                    c.ws(false);
                }
                let t0 = c.i;
                let mut depth = 0i32;
                while !c.eof() {
                    let ch = c.peek();
                    if depth == 0 && (matches!(ch, ';' | ',' | '}' | '\n') || c.starts_with("//")) {
                        break;
                    }
                    // a string literal type
                    if ch == '"' || ch == '\'' || ch == '`' {
                        c.bump();
                        while !c.eof() && c.peek() != ch {
                            if c.peek() == '\\' {
                                c.bump();
                            }
                            c.bump();
                        }
                        c.bump();
                        continue;
                    }
                    if "([{<".contains(ch) {
                        depth += 1;
                    } else if ")]}".contains(ch) || (ch == '>' && c.i > 0 && c.src.as_bytes()[c.i - 1] != b'=') {
                        depth -= 1;
                    }
                    c.bump();
                }
                let t = js_trim(&c.src[t0..c.i]);
                ty = (!t.is_empty()).then(|| t.to_string());
            }
            // MO-11o: `router: renders any`
            let mut carried = false;
            if let Some(t) = ty.clone() {
                if let Some(rest) = t.strip_prefix("renders ") {
                    carried = true;
                    let rest = js_trim(rest);
                    ty = (!rest.is_empty()).then(|| rest.to_string());
                }
            }
            // MO-10j: `onTick: tracked (n: number) => void` — called inside a computation, so not a handler
            let mut tracked = false;
            if let Some(t) = ty.clone() {
                if let Some(rest) = t.strip_prefix("tracked ") {
                    tracked = true;
                    let rest = js_trim(rest);
                    if ty::part_of(rest) != Part::Fn || !rest.starts_with('(') {
                        return c.fail(&format!("`tracked` on prop {}: it goes before a function type, one the library calls inside a computation (MO-10j)", fname));
                    }
                    ty = Some(rest.to_string());
                }
            }
            // MO-10g: `valueChange: handler (v: number) => void` — called later, outside any computation: a handler
            let mut handler = false;
            if let Some(t) = ty.clone() {
                if let Some(rest) = t.strip_prefix("handler ") {
                    handler = true;
                    let rest = js_trim(rest);
                    if ty::part_of(rest) != Part::Fn || !rest.starts_with('(') {
                        return c.fail(&format!("`handler` on prop {}: it goes before a function type, one the library calls later, outside any computation (MO-10g)", fname));
                    }
                    ty = Some(rest.to_string());
                }
            }
            let component = ty.as_deref().and_then(ty::parse).is_some_and(|t| ty::component(&t));
            let render = ty.as_deref().is_some_and(|t| t.ends_with("View") && ty::parse(t).is_some_and(|t| matches!(&t.k, ty::Kind::Fn(_, r) if r.text == "View")));
            let callback = handler && !tracked && !render && !component && ty.as_deref().is_some_and(|t| ty::part_of(t) == Part::Fn);
            let pure = !callback && !render && !component && ty.as_deref().is_some_and(|t| ty::part_of(t) == Part::Fn);
            props.push(JsProp { name: fname, optional, ty, catches, component, render, callback, pure, carried });
            // a newline separates fields too, as in TypeScript
            c.ws(false);
            if !c.eat(";") && !c.eat(",") && c.peek() != '\n' {
                c.ws(true);
                c.expect("}")?;
                break;
            }
        }
        c.ws(true);
    }
    c.expect(")")?;
    for prop in &props {
        if let Some(t) = &prop.ty { contract_type(c, t, false)?; }
    }
    let mut fails = vec![];
    let mut content = None;
    let (mut uses, mut provides) = (vec![], vec![]);
    let mut outlet = false;
    let mut controls = vec![];
    loop {
        c.ws(false);
        if c.keyword("controls") {
            // MO-11t: `controls(value by onChange default defaultValue, …)`
            c.ws(false);
            c.expect("(")?;
            loop {
                c.ws(true);
                if c.eat(")") {
                    break;
                }
                let value = c.ident_or("a prop name")?;
                c.ws(true);
                if !c.keyword("by") {
                    return c.fail("controls(…): write `<prop> by <its change callback>`, e.g. `controls(open by onOpenChange)` (MO-11t)");
                }
                c.ws(true);
                let by = c.ident_or("the prop its change goes to")?;
                c.ws(true);
                let default = if c.keyword("default") {
                    c.ws(true);
                    Some(c.ident_or("the prop read once instead")?)
                } else {
                    None
                };
                controls.push(Controlled { value, by, default });
                c.ws(true);
                c.eat(",");
            }
            continue;
        }
        if c.keyword("outlet") {
            // MO-11p: it renders, where it is written, what nests under its component
            outlet = true;
            continue;
        }
        if c.keyword("trusted") {
            // MO-8j: a row taken on trust where nothing verifies it
            let l = c.line();
            c.trusted.push(l);
            continue;
        }
        if c.keyword("uses") {
            // MO-12b
            c.ws(false);
            uses.extend(context_names(c)?);
            continue;
        }
        if c.keyword("provides") {
            // MO-12c
            c.ws(false);
            provides.extend(context_names(c)?);
            continue;
        }
        if c.keyword("fails") {
            c.ws(false);
            c.expect("(")?;
            fails = parse_classes(c)?.unwrap_or_else(|| vec!["Error".to_string()]);
            c.ws(true);
            c.expect(")")?;
            continue;
        }
        if c.keyword("shape") {
            c.ws(false);
            c.expect("(")?;
            let t0 = c.i;
            while !c.eof() && c.peek() != ')' {
                c.bump();
            }
            let t = c.src[t0..c.i].to_string();
            c.expect(")")?;
            match crate::content::content_shape_of(Some(&t)) {
                Ok(sh) => content = Some(sh),
                Err(e) => return c.fail(&e),
            }
            continue;
        }
        break;
    }
    Ok(JsDecl::Comp { name, line, props, fails, content, uses, provides, outlet, controls })
}
/// MO-12: `(router, theme)` — contexts the same declaration file declares.
pub(crate) fn context_names(c: &mut Cursor) -> R<Vec<String>> {
    c.expect("(")?;
    let mut out = vec![];
    loop {
        c.ws(true);
        if c.eat(")") {
            return Ok(out);
        }
        out.push(c.ident_or("a context name")?);
        c.ws(true);
        if !c.eat(",") {
            c.ws(true);
            c.expect(")")?;
            return Ok(out);
        }
    }
}
/// MO-12e: a conditional context need, `<context key> unless <parameter name>`: the call reads the context only when it
/// leaves that optional parameter out. Kept as one string so it travels where a need does (signatures, re-exports,
/// installed packages); `need_parts` splits it where a call is checked.
pub const UNLESS: &str = " unless ";
pub fn need_parts(k: &str) -> (&str, Option<&str>) {
    match k.split_once(UNLESS) {
        Some((key, p)) => (key, Some(p)),
        None => (k, None),
    }
}
/// Applies a context-key map to a need's key, keeping its `unless` (MO-12e)
pub fn map_need(k: &mut String, map: &dyn Fn(&mut String)) {
    match k.split_once(UNLESS) {
        Some((key, p)) => {
            let (mut key, p) = (key.to_string(), p.to_string());
            map(&mut key);
            *k = format!("{key}{UNLESS}{p}");
        }
        None => map(k),
    }
}
/// `uses(a, b unless p)` on a fn (MO-12b, MO-12e)
pub(crate) fn context_uses(c: &mut Cursor) -> R<Vec<(String, Option<String>)>> {
    c.expect("(")?;
    let mut out = vec![];
    loop {
        c.ws(true);
        if c.eat(")") {
            return Ok(out);
        }
        let n = c.ident_or("a context name")?;
        c.ws(true);
        let unless = if c.keyword("unless") {
            c.ws(true);
            // MO-12e: a parameter, or a field path of one (`unless opts.router`)
            let mut p = c.ident_or("uses(ctx unless p): an optional parameter's name")?;
            while c.eat(".") {
                p.push('.');
                p.push_str(&c.ident_or("uses(ctx unless p.field): a field name")?);
            }
            Some(p)
        } else {
            None
        };
        out.push((n, unless));
        c.ws(true);
        if !c.eat(",") {
            c.ws(true);
            c.expect(")")?;
            return Ok(out);
        }
    }
}
pub fn parse_declarations(src: &str) -> R<Vec<JsDecl>> {
    parse_declaration_rows(src).map(|r| r.0)
}
/// `import type { Card, Item } from "./api"`, the word `import` read. Only types can be imported here, so `type` may be left out.
fn type_import(c: &mut Cursor, line: usize) -> R<Vec<JsDecl>> {
    let from_js = "a declaration file imports only the types another one declares: `import type { Card } from \"./api\"`";
    c.ws(true);
    if c.keyword("type") { c.ws(true); }
    if !c.eat("{") { return c.fail(from_js); }
    c.ws(true);
    let mut names = vec![];
    while !c.starts_with("}") {
        names.push(c.ident_or("a type's name")?);
        c.ws(true);
        if c.keyword("as") { return c.fail("a declaration file imports a type under its own name, without `as`"); }
        if !c.eat(",") { break; }
        c.ws(true);
    }
    c.expect("}")?;
    c.ws(true);
    if !c.keyword("from") { return c.fail(from_js); }
    c.ws(true);
    let q = c.peek();
    let end = if matches!(q, '"' | '\'') { c.src[c.i + 1..].find([q, '\n']) } else { None };
    let Some(end) = end.filter(|&e| c.src[c.i + 1 + e..].starts_with(q)) else { return c.fail("module path") };
    let from = c.src[c.i + 1..c.i + 1 + end].to_string();
    if !from.starts_with('.') || from.ends_with(".rx") { return c.fail("a declaration file imports types from a JavaScript module's declaration in this project (`\"./api\"`); write any other type here, `export type Card = { … }`"); }
    c.i += end + 2;
    c.ws(false);
    c.eat(";");
    Ok(names.into_iter().map(|n| JsDecl::From { alias: n.clone(), name: n, path: Some(from.clone()), exported: false, line }).collect())
}
/// MO-8j: a declaration file's rows as the parser reads them — each declaration, the line its row starts on, and the lines
/// where a row says `trusted` — for strict declarations (TY-7), which hash and trust rows by the parser, not by a text search.
pub fn parse_declaration_rows(src: &str) -> R<(Vec<JsDecl>, Vec<usize>, Vec<usize>)> {
    let mut c = Cursor::new(src);
    let mut out = vec![];
    let mut starts = vec![];
    let mut outdated: Vec<(usize, String, String)> = vec![];
    loop {
        c.ws(true);
        if c.eof() {
            // AC-4b: what a command changes is a question this file declares, above or below it
            for (at, name, of) in outdated {
                if !out.iter().any(|x| matches!(x, JsDecl::Fn { name, pure: true, .. } if *name == of)) {
                    c.i = at;
                    return c.fail(&format!("updates({of}) on fn {name}: expected a `pure fn` this file declares (AC-4b)"));
                }
            }
            return Ok((out, starts, c.trusted));
        }
        let line = c.line();
        starts.push(line);
        if !c.keyword("export") {
            // MO-8 (2026-12-21): `import type { Card } from "./api"`, the types another declaration file declares
            if c.keyword("import") {
                let rows = type_import(&mut c, line)?;
                starts.extend(rows.iter().skip(1).map(|_| line));
                out.extend(rows);
                continue;
            }
            return c.fail("a declaration file declares exports: `export pure fn …`, `export fn …`, `export component …`, `export error …`, `export type …`");
        }
        c.ws(true);
        if c.starts_with("type") || c.starts_with("interface") {
            let t0 = c.i;
            let alias = c.keyword("type");
            if !alias { c.keyword("interface"); }
            c.ws(true);
            let name = c.ident_or("type name")?;
            c.ws(true);
            let generic = type_params(&mut c).is_some();
            c.ws(true);
            let bare = alias && !generic && !c.starts_with("=") && !c.starts_with("{");
            let mut body = c.i;
            if c.eat("=") {
                body = c.i;
                c.ws(true);
                parse_type(&mut c, false, true)?;
            } else if c.starts_with("{") {
                let mut depth = 0;
                loop {
                    if c.peek() == '{' {
                        depth += 1;
                    }
                    if c.peek() == '}' {
                        depth -= 1;
                    }
                    c.bump();
                    if c.eof() || depth == 0 {
                        break;
                    }
                }
            }
            let text = if bare {
                format!("type {name}")
            } else {
                strip_type_comments(&c.src[t0..c.i])
            };
            if ty::words(&text).iter().any(|w| w.name == "draft") {
                return c.fail(&format!("`draft` in type {}: a type alias or interface does not carry it — the fn using the type would lose the draft; write the callback's function type in the fn's own declaration (MO-10i)", name));
            }
            let body = strip_type_comments(&c.src[body..c.i]);
            if let Some(ty) = ty::parse(&body) { stray_cleanup(&c, js_trim(&body), &ty, false)?; }
            out.push(JsDecl::Type { name, line, text });
            continue;
        }
        if c.keyword("error") {
            c.ws(true);
            let name = c.ident_or("error class name")?;
            c.ws(false);
            let (mut fields, mut ftypes) = (vec![], vec![]);
            if c.eat("(") {
                let t0 = c.i;
                let mut depth = 1;
                while !c.eof() && depth > 0 {
                    let ch = c.peek();
                    if "([{<".contains(ch) {
                        depth += 1;
                    } else if ")]}>".contains(ch) {
                        depth -= 1;
                    }
                    c.i += ch.len_utf8();
                }
                // SV-5a: an optional field keeps its `?` (`code?`): an instance may come without it
                for f in split_top(&c.src[t0..c.i - 1], ",") {
                    let (n, t) = f.split_once(':').unwrap_or((&f, ""));
                    let n: String = n.chars().filter(|ch| !ch.is_whitespace()).collect();
                    if n.is_empty() || n == "?" { continue; }
                    fields.push(n);
                    ftypes.push(Some(t.trim().to_string()).filter(|t| !t.is_empty()));
                }
            }
            out.push(JsDecl::Error { name, line, fields, ftypes });
            continue;
        }
        if c.keyword("const") {
            // MO-8g
            c.ws(true);
            let name = c.ident_or("const name")?;
            c.ws(false);
            let ty = if c.eat(":") {
                c.ws(true);
                Some(parse_type(&mut c, false, true)?)
            } else {
                None
            };
            if let Some(t) = &ty { contract_type(&c, t, false)?; }
            out.push(JsDecl::Value { name, line, ty });
            continue;
        }
        if c.keyword("context") {
            // MO-12a
            c.ws(true);
            let name = c.ident_or("context name")?;
            out.push(JsDecl::Context { name, line });
            continue;
        }
        if c.keyword("component") {
            out.push(parse_js_component(&mut c, line)?);
            continue;
        }
        let side = if c.keyword("server") {
            Some(Side::Server)
        } else if c.keyword("client") {
            Some(Side::Client)
        } else {
            None
        };
        c.ws(true);
        let pure = c.keyword("pure");
        c.ws(true);
        if !c.keyword("fn") {
            let at = c.i;
            let name = c.ident();
            c.ws(true);
            if let (Some(n), true) = (name, c.starts_with(":")) { c.i = at; return c.fail(&format!("a value the module exports is declared `export const {n}: …`")); }
            c.i = at;
            return c.fail("fn");
        }
        c.ws(true);
        let name = c.ident_or("fn name")?;
        c.ws(true);
        let tparams = type_params(&mut c); // MO-8d: `fn f<const S extends string>(…)`, TypeScript's, for TY
        c.ws(true);
        c.expect("(")?;
        c.ws(true);
        let mut params = vec![];
        let mut ptypes = vec![];
        let mut refs = vec![];
        let mut sigs = vec![];
        let mut opts = vec![];
        let mut draft_args: Vec<usize> = vec![];
        let mut overlay = false;
        while !c.starts_with(")") {
            // Unlike ...items, a final ... supplies no parameter of its own.
            if c.starts_with("...") && c.src[c.i + 3..].trim_start().starts_with(')') {
                if tparams.is_some() || params.iter().any(|p: &String| p.starts_with("...")) {
                    return c.fail("an overlay takes its generics and rest parameter from TypeScript");
                }
                c.eat("...");
                c.ws(true);
                overlay = true;
                break;
            }
            let r = c.keyword("ref"); // MO-10a: a ref parameter takes an accessor
            if r {
                c.ws(true);
            }
            refs.push(r);
            // MO-10h: a `signal` parameter takes a Solid signal, made of the value passed (a parameter named signal stays a name)
            let sv = c.i;
            let mut g = !r && c.keyword("signal");
            if g {
                c.ws(true);
                if !(c.peek().is_ascii_alphabetic() || c.peek() == '_' || c.peek() == '$') {
                    c.i = sv;
                    g = false;
                }
            }
            sigs.push(g);
            // MO-10i (2026-11-22): `draft list: T[]` — a parameter the fn changes in place, now, and does not keep: a draft
            // is given to it as it is (a parameter named draft stays a name)
            if !r && !g {
                let sd = c.i;
                if c.keyword("draft") {
                    c.ws(true);
                    if c.peek().is_ascii_alphabetic() || c.peek() == '_' || c.peek() == '$' {
                        draft_args.push(refs.len() - 1);
                    } else {
                        c.i = sd;
                    }
                }
            }
            let rest = !r && !g && c.eat("..."); // MO-8h: a rest parameter, `...items: T[]`
            let n = c.ident_or("param")?;
            params.push(if rest { format!("...{}", n) } else { n });
            c.ws(false);
            opts.push(c.eat("?")); // MO-8e: a caller may leave it out
            c.ws(false);
            ptypes.push(if c.peek() == ':' {
                c.bump();
                c.ws(true);
                Some(parse_type(&mut c, false, true)?)
            } else {
                None
            });
            c.ws(true);
            if !c.eat(",") {
                break;
            }
            c.ws(true);
        }
        c.expect(")")?;
        if pure && !draft_args.is_empty() {
            return c.fail(&format!("{}: a fn that changes what it is given (`draft {}`) is not `pure` (MO-10i)", name, params[draft_args[0]]));
        }
        let save = c.i;
        c.ws(false);
        let mut ret = None;
        let mut shape = None;
        let mut held = vec![];
        let mut cleanup = false;
        if c.peek() == ':' {
            c.bump();
            c.ws(true);
            let line0 = c.rest().split('\n').next().unwrap_or("");
            let t = code_of(line0); // words in a `// comment` are not rows
            let m = masked(t); // nor words in a string literal or inside brackets (`: "trusted"`, `: { trusted: boolean }`)
            let r = ROW.captures(&m).and_then(|c| c.get(1).or_else(|| c.get(2))).map(|word| word.start());
            let head = match r {
                Some(at) => &t[..at],
                None => &t[..],
            };
            if head.contains("holds") && OLD_HOLDS.is_match(head) {
                return c.fail("`holds` on a field is now `pending`, the row `.rx` reads it with (MO-8i)");
            }
            let head = js_trim(head);
            let head = if head.starts_with("cleanup ") || ty::ty_cleanup(head).is_some() {
                cleanup = true;
                let t = ty::ty_cleanup(head).filter(|_| !pure);
                let Some(t) = t else { return c.fail("cleanup requires an io function returning () => void (EF-5a)"); };
                t
            } else { head.to_string() };
            let (head, h) = ty::field_rows(&head); // MO-10f
            held = h;
            if ty::stray_rows(&head) {
                return c.fail("`pending` and `fails(…)` are written on a field of a result that is a record, `{ data: pending fails(Error) T }` (MO-10f): the read of that field is what holds or fails. A tuple's part that holds is an accessor, `ref T`; a result that may be absent, or one inside another type, has no field the checker could follow");
            }
            let head = if let Some(t) = head.strip_prefix("setup").filter(|t| t.starts_with(char::is_whitespace)) {
                let t = js_trim(t);
                if !pure || ty::part_of(t) != Part::Fn {
                    return c.fail("setup requires a pure declaration returning a function");
                }
                shape = Some(Shape::Part(Part::Setup));
                t.to_string()
            } else { head };
            if !head.is_empty() { contract_type(&c, &head, true)?; }
            if shape.is_none() && !head.is_empty() {
                shape = Some(ty::shape_of(&head)); // MO-10b: `ref T` is an accessor, read as T
            }
            let stripped = ty::strip(&head, &["ref"]);
            ret = if stripped.is_empty() { None } else { Some(stripped) };
            c.i += r.unwrap_or(line0.len());
        } else {
            c.i = save;
        }
        c.ws(false);
        let mut rejects = None;
        if c.keyword("rejects") {
            c.ws(true);
            c.expect("(")?;
            rejects = Some(parse_classes(&mut c)?.unwrap_or_else(|| vec!["Error".to_string()]));
            c.ws(true);
            c.expect(")")?;
        }
        let (mut written, mut uses, mut provides, mut nests, mut renders) = (false, vec![], vec![], None, false);
        let mut renders_root = false;
        let mut carries: Vec<String> = vec![];
        let mut carrier = false;
        let mut under: Option<(String, String)> = None;
        let mut forwards = false;
        let mut methods: Vec<String> = vec![];
        let mut keeps = vec![];
        let mut trusted = false;
        let mut relays: Vec<[usize; 3]> = vec![];
        let mut updates: Vec<String> = vec![];
        let mut joins: Option<String> = None;
        loop {
            // MO-12b: `instantiates`, `uses(…)`, `provides(…)`, in any order
            c.ws(false);
            if c.keyword("instantiates") {
                written = true;
                continue;
            }
            if c.keyword("forwards") {
                // MO-11g: inside a factory's arguments, it hands the components it is given on to the factory
                forwards = true;
                continue;
            }
            if c.keyword("keeps") {
                c.ws(false);
                c.expect("(")?;
                loop {
                    c.ws(true);
                    let arg = c.ident_or("keeps(name, …): a parameter kept beyond the call")?;
                    let Some(i) = params.iter().position(|p| p == &arg) else {
                        return c.fail(&format!("keeps({arg}): expected a named parameter of {name} (O-4a)"));
                    };
                    if keeps.contains(&i) { return c.fail(&format!("keeps({arg}): repeated parameter of {name} (O-4a)")); }
                    keeps.push(i);
                    c.ws(true);
                    if !c.eat(",") { break; }
                }
                c.expect(")")?;
                continue;
            }
            if c.keyword("updates") {
                // AC-4b: `updates(fetchPerson)`, after a call what those functions answered may be out of date
                c.ws(false);
                c.expect("(")?;
                loop {
                    c.ws(true);
                    let at = c.i;
                    let of = c.ident_or("updates(name, …): a function whose answer it changes")?;
                    if pure { return c.fail(&format!("updates({of}): fn {name} is `pure`, so a call of it changes nothing (AC-4b)")); }
                    if updates.contains(&of) { return c.fail(&format!("updates({of}): repeated (AC-4b)")); }
                    outdated.push((at, name.clone(), of.clone()));
                    updates.push(of);
                    c.ws(true);
                    if !c.eat(",") { break; }
                }
                c.expect(")")?;
                continue;
            }
            if c.keyword("relays") {
                // O-4b: `relays(send(read))`, it calls its parameter `send` with its parameter `read` (`_` skips a position)
                c.ws(false);
                c.expect("(")?;
                loop {
                    c.ws(true);
                    let recv = c.ident_or("relays(receiver(argument, …), …): a parameter it calls")?;
                    let Some(r) = params.iter().position(|p| p == &recv) else {
                        return c.fail(&format!("relays({recv}(…)): expected a named parameter of {name} (O-4b)"));
                    };
                    c.ws(true);
                    c.expect("(")?;
                    let mut pos = 0;
                    let mut named = false;
                    loop {
                        c.ws(true);
                        if c.eat(")") { break; }
                        let arg = c.ident_or("relays(receiver(argument, …)): a parameter, or `_`")?;
                        if arg != "_" {
                            let Some(a) = params.iter().position(|p| p == &arg) else {
                                return c.fail(&format!("relays({recv}({arg})): expected a named parameter of {name} (O-4b)"));
                            };
                            if a == r { return c.fail(&format!("relays({recv}({arg})): a parameter relayed to itself (O-4b)")); }
                            if relays.contains(&[r, pos, a]) { return c.fail(&format!("relays({recv}({arg})): repeated (O-4b)")); }
                            relays.push([r, pos, a]);
                            named = true;
                        }
                        pos += 1;
                        c.ws(true);
                        if !c.eat(",") { c.ws(true); c.expect(")")?; break; }
                    }
                    if !named { return c.fail(&format!("relays({recv}()): name the parameter it is called with (O-4b)")); }
                    c.ws(true);
                    if !c.eat(",") { break; }
                }
                c.expect(")")?;
                continue;
            }
            if c.keyword("methods") {
                // E-10 (RFC 14, bounded): the methods of its instance that make a value once from what they are given
                c.ws(false);
                c.expect("(")?;
                loop {
                    c.ws(true);
                    methods.push(c.ident_or("methods(name, …): the methods of the instance it makes")?);
                    c.ws(true);
                    if !c.eat(",") {
                        break;
                    }
                }
                c.expect(")")?;
                continue;
            }
            if c.keyword("joins") {
                // MO-11i: the projection joins this field's literal paths with its parents'
                c.ws(false);
                c.expect("(")?;
                c.ws(true);
                joins = Some(c.ident_or("joins(path): the field of a nested record whose literal paths join with its parents'")?);
                c.ws(true);
                c.expect(")")?;
                continue;
            }
            if c.keyword("trusted") {
                trusted = true;
                let l = c.line();
                c.trusted.push(l);
                continue;
            }
            // MO-11r: one placement vocabulary — `renders` (here), `renders(root, ctx…)`, `renders(later)`; `nests(…)` for the tree
            if c.keyword("carries") {
                return c.fail("`carries` is now `renders(later)`: the components travel in the result and a JS component's prop declared `renders` renders them (MO-11r)");
            }
            if c.keyword("under") {
                return c.fail("`under(parent in component)` is now `nests(component under parent)`, beside `renders(later)` (MO-11r)");
            }
            if c.keyword("renders") {
                c.ws(false);
                if c.peek() != '(' {
                    // MO-11l: here, where its result is bound
                    renders = true;
                    continue;
                }
                c.i += 1;
                c.ws(true);
                if c.keyword("later") {
                    // MO-11o: the components travel in its result
                    c.ws(true);
                    c.expect(")")?;
                    carrier = true;
                    continue;
                }
                if !c.keyword("root") {
                    return c.fail("renders(root, …) or renders(later): where the library renders the components it is given (MO-11r)");
                }
                // MO-11n: renders(root)
                renders = true;
                c.ws(true);
                while c.eat(",") {
                    // MO-11n: the contexts it carries into its root; it reads them where it is called
                    c.ws(true);
                    let n = c.ident_or("renders(root, ctx): a context the library carries into its root")?;
                    carries.push(n.clone());
                    uses.push(n);
                    c.ws(true);
                }
                c.expect(")")?;
                renders_root = true;
                continue;
            }
            if c.keyword("uses") {
                c.ws(false);
                // MO-12e: `uses(ctx unless p)`: the fn reads ctx only when its optional parameter p is not given
                for (n, unless) in context_uses(&mut c)? {
                    match unless {
                        None => uses.push(n),
                        Some(p) => {
                            // a parameter's field (`opts.router`) may be under a required parameter
                            let (root, field) = p.split_once('.').map_or((p.as_str(), false), |(r, _)| (r, true));
                            if !params.iter().zip(&opts).any(|(q, o)| *q == root && (*o || field)) {
                                return c.fail(&format!("uses({n} unless {p}) on fn {name}: `unless` names one of the fn's optional parameters, or a field of one of its parameters (MO-12e)"));
                            }
                            uses.push(format!("{n}{}{p}", crate::declare::UNLESS));
                        }
                    }
                }
                continue;
            }
            if c.keyword("provides") {
                c.ws(false);
                provides.extend(context_names(&mut c)?);
                continue;
            }
            if c.keyword("nests") {
                c.ws(false);
                c.expect("(")?;
                c.ws(true);
                let first = c.ident_or("nests(children in component) or nests(component under parent): a field of the record (MO-11r)")?;
                c.ws(true);
                if c.keyword("in") {
                    // MO-11i: a children field
                    c.ws(true);
                    let inside = c.ident_or("nests(children in component): the field that holds the component")?;
                    c.ws(true);
                    c.expect(")")?;
                    nests = Some((first, inside));
                    continue;
                }
                if c.keyword("under") {
                    // MO-11p: a parent link
                    c.ws(true);
                    let parent = c.ident_or("nests(component under parent): the field that names the parent value")?;
                    c.ws(true);
                    c.expect(")")?;
                    under = Some((parent, first));
                    continue;
                }
                return c.fail("nests(children in component) or nests(component under parent) (MO-11r)");
            }
            break;
        }
        // MO-10i (2026-11-22): a result with a function part that hands out drafts is state the call made: a primitive
        let makes_drafts = !ty::draft_parts(ret.as_deref()).is_empty();
        let instantiates = written || shape == Some(Shape::Part(Part::Setup)) || refs.iter().any(|x| *x) || sigs.iter().any(|x| *x) || carrier || shape.as_ref().is_some_and(|s| s.has_ref() || *s == Shape::Comp) || !uses.is_empty() || !held.is_empty() || renders || makes_drafts; // MO-10a; MO-11f: a component handed back; MO-12b: a context read needs the caller's owner
        if nests.is_some() && shape != Some(Shape::Comp) {
            return c.fail(&format!("nests(…) on fn {}: only a fn that hands back a Component renders what it is given (MO-11i)", name));
        }
        if let (Some(j), None) = (&joins, &nests) {
            return c.fail(&format!("joins({}) on fn {}: it joins paths through the tree nests(children in component) describes: add that (MO-11i)", j, name));
        }
        if let (Some((parent, inside)), false) = (&under, carrier) {
            return c.fail(&format!("nests({} under {}) on fn {}: it places what the result carries, which is rendered later — add renders(later) (MO-11r)", inside, parent, name));
        }
        if !provides.is_empty() && shape != Some(Shape::Comp) {
            return c.fail(&format!("provides(…) on fn {}: only a fn that hands back a Component provides a context, to what it renders (MO-12c)", name));
        }
        let shape = shape.unwrap_or(Shape::Part(Part::Value));
        // MO-10j: `tracked` goes before a function type; the callbacks are found before the word is taken out
        for t in ptypes.iter().flatten().chain(ret.iter()) {
            if ty::misplaced(t, "tracked") {
                return c.fail(&format!("`tracked` on fn {}: it goes before a function type, one the library calls inside a computation (MO-10j)", name));
            }
        }
        for t in ptypes.iter().flatten().chain(ret.iter()) {
            if ty::misplaced(t, "handler") {
                return c.fail(&format!("`handler` on fn {}: it goes before a function type, one the library calls later, outside any computation (MO-10g)", name));
            }
        }
        for t in ptypes.iter().flatten() { contract_type(&c, t, false)?; }
        let cbs = ty::marked(&ptypes, "handler");
        let keys = ty::marked(&ptypes, "key");
        let keyed = ty::marked(&ptypes, "keyed");
        if !keyed.is_empty() && keys.is_empty() {
            return c.fail(&format!("`keyed` on fn {}: work cached under a key needs a parameter or field marked `key` (MO-10l)", name));
        }
        // MO-10i: callbacks whose parameters are a library's drafts, by position; the word is the .d.rx's, not TypeScript's
        let drafts: Vec<(usize, Vec<usize>)> = ptypes.iter().enumerate().filter_map(|(i, t)| { let ds = t.as_deref().and_then(ty::parse).map(|t| ty::draft_params(&t)).unwrap_or_default(); (!ds.is_empty()).then_some((i, ds)) }).collect();
        let part_drafts = ty::draft_parts(ret.as_deref());
        // MO-10i (2026-12-13): fail closed — a `draft` written where neither reader takes it (a whole-result union or
        // optional, an intersection, a nested callback, a record field of a parameter) would be stripped and lost
        let marks: usize = ptypes.iter().flatten().chain(ret.iter()).map(|t| ty::words(t).iter().filter(|w| w.name == "draft").count()).sum();
        let read: usize = drafts.iter().chain(part_drafts.iter().flat_map(|(_, d)| d.iter())).map(|(_, ds)| ds.len()).sum();
        if marks != read {
            return c.fail(&format!("`draft` on fn {}: it is read only on a parameter of a callback the fn takes (`update: (draft s: T) => void`), or of one a function part of its result takes (a tuple element or record field: `[T, (u: (draft s: T) => void) => void]`) — written elsewhere (a whole-result union, optional or intersection, a type alias, a nested callback) the draft would be lost: write the result's tuple or record itself (MO-10i)", name));
        }
        let plain = |t: String| ty::strip(&t, &["key", "keyed", "tracked", "handler", "draft"]);
        let ptypes: Vec<Option<String>> = ptypes.into_iter().map(|t| t.map(plain)).collect();
        let ret = ret.map(plain);
        out.push(JsDecl::Fn { name, pure, trusted, overlay, params, rejects, line, side, ptypes, ret, refs, shape, instantiates, uses, provides, tparams, nests, joins, forwards, held, cbs, keys, keyed, opts, renders, renders_root, carries, sigs, carrier, under, drafts, part_drafts, methods, cleanup, keeps, relays, updates, draft_args });
    }
}

#[cfg(test)]
mod retained_parameters {
    use super::*;

    #[test]
    fn retention_is_separate_from_the_return_type() {
        let decls = parse_declarations("export fn keep(a: string, b: () => void): void keeps(b)").unwrap();
        let JsDecl::Fn { keeps, ret, .. } = &decls[0] else { panic!("expected fn") };
        assert_eq!(keeps, &[1]);
        assert_eq!(ret.as_deref(), Some("void"));
        for args in ["missing", "b, b", "", "...b"] {
            assert!(parse_declarations(&format!("export fn keep(b: () => void): void keeps({args})")).is_err());
        }
    }

    #[test]
    fn a_relay_names_its_receiver_and_the_parameters_it_hands_it() {
        let decls = parse_declarations("export fn hand(send: (f: () => number) => void, read: () => number): void relays(send(read))").unwrap();
        let JsDecl::Fn { relays, keeps, ret, .. } = &decls[0] else { panic!("expected fn") };
        assert_eq!(relays, &[[0, 0, 1]]);
        assert!(keeps.is_empty());
        assert_eq!(ret.as_deref(), Some("void"));
        let decls = parse_declarations("export fn hand(send: (a: number, f: () => number) => void, read: () => number): void relays(send(_, read)) keeps(read)").unwrap();
        let JsDecl::Fn { relays, keeps, .. } = &decls[0] else { panic!("expected fn") };
        assert_eq!(relays, &[[0, 1, 1]]);
        assert_eq!(keeps, &[1]);
        for (args, why) in [("nope(read)", "expected a named parameter"), ("send(nope)", "expected a named parameter"), ("send(send)", "relayed to itself"),
                            ("send(read), send(read)", "repeated"), ("send()", "name the parameter"), ("send(_)", "name the parameter")] {
            let err = parse_declarations(&format!("export fn hand(send: (f: () => number) => void, read: () => number): void relays({args})")).unwrap_err();
            assert!(err.0.contains(why) && err.0.contains("O-4b"), "relays({args}): {}", err.0);
        }
    }
}

#[cfg(test)]
mod draft_marks_fail_closed {
    use super::*;

    // MO-10i (2026-12-13): every `draft` a declaration writes is read, or the declaration is refused
    #[test]
    fn a_draft_no_reader_takes_is_refused() {
        for ok in [
            "export pure fn s<T>(i: T): [T, (update: (draft state: T) => T | void) => void]",
            "export pure fn s<T>(i: T): { set: (update: (draft state: T) => void) => void }",
            "export pure fn s<T>(i: T): ({ set: ((update: (draft state: T) => void)) => void })",
            "export fn edit(update: (draft s: any) => void): void",
            "export fn label(x: 'draft x: y', y: \"a draft b\"): void",
            "export fn named(mydraft: number, $draft: string): void",
            "export fn moveItem(draft list: any[], from: number): void",
            // the spellings compiler/test/drafts.mjs runs
            "export pure fn n(init: unknown): [state: unknown, set?: (update: <T>(draft s: T) => void) => void]",
            "export pure fn g(init: unknown): ([unknown, ((update: (<T>(draft s: T) => void)) => void)])",
            "export pure fn u(init: unknown): readonly [unknown, (update: (<T>(draft state: T) => T | void) | unknown) => void]",
            "export pure fn q(init: unknown): [unknown, (update: <T>(draft state: T, op?: '>') => T | void) => void]",
            "export type Draft = { draft: boolean }",
        ] {
            assert!(parse_declarations(ok).is_ok(), "{ok}: {:?}", parse_declarations(ok).err());
        }
        for bad in [
            "export pure fn s<T>(i: T): [T, (update: (draft state: T) => void) => void] | undefined",
            "export pure fn s<T>(i: T): [T, (update: (draft state: T) => void) => void] & { x: 1 }",
            "export pure fn s<T>(i: T): ([T, (update: (draft state: T) => void) => void]) | null",
            "export fn edit(opts: { update: (draft s: any) => void }): void",
            "export fn edit(f: (g: (draft s: any) => void) => void): void",
            "export type Store<T> = [T, (update: (draft state: T) => void) => void]",
            "export interface Store<T> { set(update: (draft state: T) => void): void }",
        ] {
            let e = parse_declarations(bad).err().unwrap_or_else(|| panic!("accepted: {bad}"));
            assert!(format!("{e:?}").contains("MO-10i"), "{bad}: {e:?}");
        }
    }
}
