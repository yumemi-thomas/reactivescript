//! TY-1 (spec/13), ported from `ref/types/project.ts`: a checked program projected to TSX that TypeScript checks, and that an
//! editor asks for types (TY-1c). The projection is the reference's, text for text (`ref/crate.ts --project` diffs them);
//! what the crate adds is where each piece came from (CP-8): every name, member, literal and written type the projection
//! copies from the `.rx` is a mapping, generated offset to source offset, of text that is the same on both sides.

use crate::ast::*;
use crate::modules::ModuleSet;
use crate::declare::JsDecl;
use crate::signature::{ExportSig, ModSig};
use crate::ty::ROW_WORDS;
use crate::visit::{Node, Sub};
use indexmap::{IndexMap, IndexSet};
use regex::Regex;
use std::collections::{HashMap, HashSet};
use std::sync::LazyLock;

/// The helpers every projection imports (`__`), and the prelude's names (`len`, `map`, …): `ref/types/project.ts`'s PRELUDE.
pub const PRELUDE: &str = include_str!("prelude.ts");

static SOURCE_WORD: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^source\s+").unwrap());
fn builtin(n: &str) -> bool {
    crate::reads::builtin(n) || matches!(n, "log" | "until" | "onSettled" | "onFlush")
}

/// One mapping: `len` bytes at `gen` in the projection are the same text as `len` bytes at `src` in the `.rx`.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Mapping {
    pub gen: u32,
    pub src: u32,
    pub len: u32,
}

/// A coarser correspondence: `glen` bytes at `gen` in the projection were written for the `len` bytes at `src` (an
/// expression, a statement, a declaration's line), not the same text. An editor maps through it what falls between
/// mappings (a type error on `(a + b)` starts at its parenthesis); it is listed innermost first.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Range {
    pub gen: u32,
    pub glen: u32,
    pub src: u32,
    pub len: u32,
}

/// Text with the mappings of the pieces in it that came from the source.
#[derive(Default, Clone)]
struct Code {
    s: String,
    m: Vec<Mapping>,
    r: Vec<Range>,
}
impl Code {
    fn new() -> Self {
        Code::default()
    }
    fn of(s: &str) -> Self {
        Code { s: s.to_string(), m: vec![], r: vec![] }
    }
    /// All of this text was written for `sp`.
    fn from(mut self, sp: Span) -> Self {
        if !sp.is_none() {
            self.r.push(Range { gen: 0, glen: self.s.len() as u32, src: sp.start, len: sp.end - sp.start });
        }
        self
    }
    fn t(mut self, s: &str) -> Self {
        self.s.push_str(s);
        self
    }
    fn c(mut self, o: Code) -> Self {
        self.push(o);
        self
    }
    fn push(&mut self, o: Code) {
        let at = self.s.len() as u32;
        self.m.extend(o.m.into_iter().map(|m| Mapping { gen: m.gen + at, ..m }));
        self.r.extend(o.r.into_iter().map(|r| Range { gen: r.gen + at, ..r }));
        self.s.push_str(&o.s);
    }
    /// `text`, mapped to `src` when it was found there.
    fn at(mut self, text: &str, src: Option<usize>) -> Self {
        if let Some(src) = src {
            self.m.push(Mapping { gen: self.s.len() as u32, src: src as u32, len: text.len() as u32 });
        }
        self.s.push_str(text);
        self
    }
    fn join(xs: Vec<Code>, sep: &str) -> Code {
        let mut out = Code::new();
        for (i, x) in xs.into_iter().enumerate() {
            if i > 0 {
                out.s.push_str(sep);
            }
            out.push(x);
        }
        out
    }
}

/// The reference's `W`: lines, each with the `.rx` line it came from.
#[derive(Default)]
struct W {
    buf: Code,
    lines: Vec<usize>,
    last: usize,
}
impl W {
    fn new() -> Self {
        W { buf: Code::new(), lines: vec![], last: 1 }
    }
    /// A statement or a markup item carries no line of its own (0): it is on its declaration's.
    fn emit(&mut self, text: Code, line: usize) {
        if line != 0 {
            self.last = line;
        }
        let n = text.s.matches('\n').count() + 1;
        if !self.lines.is_empty() {
            self.buf.s.push('\n');
        }
        self.buf.push(text);
        for _ in 0..n {
            self.lines.push(if line != 0 { line } else { self.last });
        }
    }
}

/// One projected file: its TSX, for each of its lines the `.rx` line it came from, and its mappings onto the `.rx`.
pub struct Projected {
    pub path: String,
    pub code: String,
    pub lines: Vec<usize>,
    pub rx: String,
    pub mappings: Vec<Mapping>,
    pub ranges: Vec<Range>,
}

impl Projected {
    /// Declaration builds check the TSX as an in-memory file. Carry its CP-8
    /// positions as a compact source map for the build's diagnostics only.
    pub(crate) fn diagnostic_map(&self, source: &str) -> String {
        fn positions(text: &str) -> impl Fn(u32) -> (u32, u32) {
            let units = crate::text::utf16_index(text);
            let starts: Vec<_> = std::iter::once(0).chain(text.match_indices('\n').map(|(i, _)| i + 1)).collect();
            move |byte| {
                let line = starts.partition_point(|&start| start <= byte as usize) - 1;
                (line as u32, units[byte as usize] - units[starts[line]])
            }
        }
        let generated = positions(&self.code);
        let original = positions(source);
        // A copied token takes precedence over its expression (inner
        // ranges first), then the declaration for generated scaffolding.
        let mut points = Vec::with_capacity(self.mappings.len() + self.ranges.len() + self.lines.len());
        points.extend(self.mappings.iter().map(|m| (generated(m.gen), original(m.src))));
        points.extend(self.ranges.iter().map(|r| (generated(r.gen), original(r.src))));
        points.extend(self.lines.iter().enumerate().map(|(i, &l)| ((i as u32, 0), (l.saturating_sub(1) as u32, 0))));
        points.sort_by_key(|p| p.0);
        points.dedup_by_key(|p| p.0);
        let mut map = oxc_sourcemap::SourceMapBuilder::default();
        let id = map.add_source_and_content(&self.rx, "");
        for ((line, col), (src_line, src_col)) in points {
            map.add_token(line, col, src_line, src_col, Some(id), None);
        }
        map.into_sourcemap().to_json_string()
    }
}

/// A written type, without its row words (`pending T` → `T`, 04 CN-4a) or a context's `source` (RG-7c).
fn type_text(t: &Option<String>) -> Option<String> {
    let t = t.as_ref()?;
    let x = ROW_WORDS.replace(t, "");
    let x = SOURCE_WORD.replace(&x, "");
    let x = crate::text::js_trim(&x);
    if x.is_empty() {
        None
    } else {
        Some(x.to_string())
    }
}
/// A literal as JavaScript writes it.
fn j(l: &Lit) -> String {
    if let Lit::Regex(s) = l { return s.clone(); }
    match crate::ast::lit_json(l) {
        None => "undefined".into(),
        Some(v) => serde_json::to_string(&v).unwrap(),
    }
}
fn js_str(s: &str) -> String {
    serde_json::to_string(s).unwrap()
}
fn is_handler(a: &str) -> bool {
    crate::awaits::is_handler(a)
}
fn is_word(c: char) -> bool {
    c.is_alphanumeric() || c == '_' || c == '$'
}

/// The file a module projects to: `main.rx` → `main.rx.tsx`, so `import … from "./lib.rx"` resolves to the projection.
pub fn projected_path(rx: &str) -> String {
    format!("{rx}.tsx")
}

pub fn project_modules(set: &ModuleSet) -> Vec<Projected> {
    project_modules_with(set, None)
}
/// `prelude`: where the projections import the prelude from, in place of `__prelude.ts` at the program's root (an editor
/// writes it once, where the project's own `@solidjs/web` resolves).
pub fn project_modules_with(set: &ModuleSet, prelude: Option<&str>) -> Vec<Projected> {
    let mut out = vec![];
    let mut js_stubs: IndexMap<String, IndexSet<String>> = IndexMap::new();
    for path in &set.order {
        out.push(project_one(set, path, prelude, &mut js_stubs));
    }
    for (rx, sig) in &set.signatures {
        out.push(Projected { path: format!("{rx}.d.ts"), code: signature_stub(sig), lines: vec![], rx: rx.strip_suffix(".rx").map(|s| format!("{s}.d.rx")).unwrap_or(rx.clone()), mappings: vec![], ranges: vec![] });
    }
    for (dts, decls) in &set.declarations {
        // (a TypeScript file whose types were read is TypeScript's own)
        if !dts.ends_with(".d.rx") || decls.iter().any(JsDecl::overlay) { continue; }
        let path = types_path_of(dts).unwrap_or_else(|| dts.strip_suffix(".d.rx").map(|s| format!("{s}.d.ts")).unwrap_or(dts.clone()));
        out.push(Projected { path, code: declaration_file(decls), lines: vec![], rx: dts.clone(), mappings: vec![], ranges: vec![] });
    }
    for (m, names) in js_stubs {
        let code = names.iter().map(|n| if n == "default" { "declare const __d: any; export default __d;".to_string() } else if n.starts_with("type ") { format!("export {n} = any;") } else { format!("export declare const {n}: any;") }).collect::<Vec<_>>().join("\n");
        out.push(Projected { path: m.clone(), code, lines: vec![], rx: m, mappings: vec![], ranges: vec![] });
    }
    out
}

/// Editor requests need just the entry, never the projections of its dependencies.
pub(crate) fn project_entry(set: &ModuleSet, prelude: Option<&str>) -> Option<Projected> {
    set.programs.contains_key(&set.entry).then(|| project_one(set, &set.entry, prelude, &mut IndexMap::new()))
}

fn project_one(set: &ModuleSet, path: &str, prelude: Option<&str>, js_stubs: &mut IndexMap<String, IndexSet<String>>) -> Projected {
    let p = &set.programs[path];
    let src = set.sources.get(path).map(|s| s.as_str()).unwrap_or("");
    let mut pr = Proj { w: W::new(), set, path, src, js_stubs, used: IndexSet::new(), declared: HashSet::new(), ref_fns: HashMap::new(), nest_fns: HashMap::new(), prelude };
    pr.module(p);
    let w = pr.w;
    Projected { path: projected_path(path), code: w.buf.s, lines: w.lines, rx: path.to_owned(), mappings: w.buf.m, ranges: w.buf.r }
}

/// Mappings whose two sides are not the same text: none, when the projection keeps its promise (CP-8).
pub fn unverified(p: &Projected, src: &str) -> Vec<Mapping> {
    p.mappings
        .iter()
        .filter(|m| {
            let g = p.code.get(m.gen as usize..(m.gen + m.len) as usize);
            let s = src.get(m.src as usize..(m.src + m.len) as usize);
            g.is_none() || g != s
        })
        .copied()
        .collect()
}

/// TY-4c: an `.rx` module read by its signature (MO-9) is typed by the `.d.ts` TypeScript emits from its projection (TY-1c);
/// none is shipped here, so its exports are `any`.
fn signature_stub(sig: &ModSig) -> String {
    sig.exports
        .iter()
        .map(|(n, x)| match x {
            ExportSig::Type { .. } => format!("export type {n} = any;"),
            ExportSig::Comp { .. } => format!("export declare function {n}(props: any): any;"),
            _ => format!("export declare const {n}: any;"),
        })
        .collect::<Vec<_>>()
        .join("\n")
}
/// MO-8: a `.d.rx` as TypeScript's `.d.ts` for the same JS module.
pub(crate) fn declaration_file(decls: &[JsDecl]) -> String {
    let own: IndexSet<&str> = decls.iter().filter(|d| matches!(d, JsDecl::Type { .. })).map(|d| d.name()).collect();
    let mut head: Vec<String> = vec![];
    if decls.iter().any(|d| matches!(d, JsDecl::Comp { .. } | JsDecl::Fn { shape: crate::ty::Shape::Comp, .. })) {
        // MO-11a: a field's types
        if !own.contains("View") {
            head.push("type View = import(\"@solidjs/web/jsx-runtime\").JSX.Element;".into());
        }
        if !own.contains("Component") {
            head.push("type Component<P = any> = (props: P) => View;".into());
        }
    }
    let fn_of = |props: &[crate::declare::JsProp]| -> String {
        let fs: Vec<String> = props.iter().map(|p| format!("{}{}: {};", p.name, if p.optional { "?" } else { "" }, p.ty.as_deref().unwrap_or("any"))).collect();
        format!("(props: {{ {} }}) => View", fs.join(" "))
    };
    // MO-11q: `Dialog.Root` and its siblings are members of one exported object (itself a component when it is declared one)
    let mut members: IndexMap<String, Vec<&JsDecl>> = IndexMap::new();
    for d in decls {
        if let JsDecl::Comp { name, .. } = d {
            if let Some((h, _)) = name.split_once('.') {
                members.entry(h.to_string()).or_default().push(d);
            }
        }
    }
    let object_of = |h: &str| -> String {
        let ms: Vec<String> = members[h]
            .iter()
            .map(|m| match m {
                JsDecl::Comp { name, props, .. } => format!("{}: {};", &name[h.len() + 1..], fn_of(props)),
                _ => unreachable!(),
            })
            .collect();
        format!("{{ {} }}", ms.join(" "))
    };
    let objects: Vec<String> = members.keys().filter(|h| !decls.iter().any(|d| matches!(d, JsDecl::Comp { name, .. } if name == *h))).map(|h| format!("export declare const {h}: {};", object_of(h))).collect();
    head.into_iter()
        .chain(objects)
        .chain(decls.iter().filter(|d| !matches!(d, JsDecl::Context { .. }) && !matches!(d, JsDecl::Comp { name, .. } if name.contains('.'))).map(|d| match d {
            JsDecl::Comp { name, props, .. } if members.contains_key(name) => format!("export declare const {name}: ({}) & {};", fn_of(props), object_of(name)),
            JsDecl::Comp { name, props, .. } => {
                let fs: Vec<String> = props.iter().map(|p| format!("{}{}: {};", p.name, if p.optional { "?" } else { "" }, p.ty.as_deref().unwrap_or("any"))).collect();
                format!("export declare function {name}(props: {{ {} }}): View;", fs.join(" "))
            }
            // R-g: a declared type keeps its words for the checker; TypeScript reads it without them
            JsDecl::Type { text, .. } => format!("export {}", crate::ty::plain(text)),
            JsDecl::From { .. } => String::new(),
            JsDecl::Error { name, fields, ftypes, .. } => {
                let own: String = fields.iter().zip(ftypes).filter(|(f, _)| !matches!(f.trim_end_matches('?'), "name" | "message" | "stack" | "cause")).map(|(f, t)| format!(" {f}: {};", crate::ty::plain(t.as_deref().unwrap_or("any")))).collect();
                format!("export declare class {name}$ extends Error {{{own}{}}}\nexport declare const {name}: (message?: string) => {name}$;\nexport type {name} = {name}$;", if own.is_empty() { "" } else { " " })
            }
            JsDecl::Fn { name, params, ptypes, ret, tparams, refs, shape, opts, sigs, .. } => {
                // MO-10a: a `ref` parameter is an accessor in JS; MO-8e: an optional one is `?`; MO-10h: a `signal` one a pair
                let ps = params.iter().enumerate().map(|(i, n)| {
                    let o = if opts.get(i).copied().unwrap_or(false) { "?" } else { "" };
                    if sigs.get(i).copied().unwrap_or(false) {
                        return format!("{n}{o}: import(\"solid-js\").Signal<{}>", ptypes.get(i).and_then(|t| t.as_deref()).unwrap_or("any"));
                    }
                    match (refs.get(i).copied().unwrap_or(false), ptypes.get(i).and_then(|t| t.as_ref())) {
                        (true, t) => format!("{n}{o}: (() => {})", t.map(String::as_str).unwrap_or("any")),
                        (false, Some(t)) => format!("{n}{o}: {t}"),
                        (false, None) if !o.is_empty() => format!("{n}?: any"),
                        (false, None) => n.clone(),
                    }
                });
                format!("export declare function {name}{}({}): {};", tparams.as_deref().unwrap_or(""), ps.collect::<Vec<_>>().join(", "), accessor_result(ret.as_deref().map(crate::ty::plain).as_ref(), shape))
            }
            JsDecl::Context { .. } => unreachable!(), // MO-12a: filtered above
            JsDecl::Value { name, ty, .. } => format!("export declare const {name}: {};", ty.as_deref().map(crate::ty::plain).as_deref().unwrap_or("any")), // MO-8g
        }))
        .collect::<Vec<_>>()
        .join("\n")
        + "\n"
}

/// The names an expression reads, in the order the reference's walk meets them; a `pre` reads the previous instant, so
/// nothing under it orders.
fn free_ids(e: &Expr) -> IndexSet<String> {
    let mut out = IndexSet::new();
    Sub::E(e).visit(&mut |n| {
        if let Node::E(Expr { k: ExprKind::Id(n), .. }) = n { out.insert(n.clone()); }
        !matches!(n, Node::E(Expr { k: ExprKind::Pre { .. }, .. }))
    });
    out
}

struct Proj<'a> {
    w: W,
    set: &'a ModuleSet,
    path: &'a str,
    src: &'a str,
    js_stubs: &'a mut IndexMap<String, IndexSet<String>>,
    /// prelude names the module reads
    used: IndexSet<String>,
    /// names the module declares (they shadow the prelude)
    declared: HashSet<String>,
    /// MO-10: declared JS fns with a `ref` parameter or result, by local name
    ref_fns: HashMap<String, JsDecl>,
    /// MO-10b: equations bound to such a fn's tuple or record result
    /// MO-11i: declared factories that nest, by local name: (kids field, component field)
    nest_fns: HashMap<String, (String, String, String)>,
    prelude: Option<&'a str>,
}

impl Proj<'_> {
    // ---- where a name or a written type is, in the source ----
    /// The first whole-word `word` in `within`, at or after `from`.
    fn find(&self, word: &str, within: Span, from: usize) -> Option<usize> {
        if within.is_none() || word.is_empty() {
            return None;
        }
        let (a, b) = ((within.start as usize).max(from), within.end as usize);
        let hay = self.src.get(a..b)?;
        let wordy = word.starts_with(is_word);
        hay.match_indices(word).find_map(|(i, _)| {
            let before = hay[..i].chars().next_back();
            let after = hay[i + word.len()..].chars().next();
            (!wordy || (!before.is_some_and(is_word) && !after.is_some_and(is_word))).then_some(a + i)
        })
    }
    /// `word` as found in `within` from `*from` on, mapped; `*from` moves past it.
    fn name(&self, word: &str, within: Span, from: &mut usize) -> Code {
        let at = self.find(word, within, *from);
        if let Some(a) = at {
            *from = a + word.len();
        }
        Code::new().at(word, at)
    }
    /// A written type's text (row words dropped), found after `*from`.
    fn ty(&self, t: &str, within: Span, from: &mut usize) -> Code {
        self.name(t, within, from)
    }
    /// `: T`, or nothing.
    fn ann(&self, t: &Option<String>, within: Span, from: &mut usize) -> Code {
        match type_text(t) {
            Some(x) => Code::of(": ").c(self.ty(&x, within, from)),
            None => Code::new(),
        }
    }
    /// G2: `: T` for a native fn's parameter, its declaration words (`key`, `keyed`, `tracked`, `handler`) left out and each
    /// piece between them mapped where it is written.
    fn ann_words(&self, t: &Option<String>, within: Span, from: &mut usize) -> Code {
        let Some(x) = type_text(t) else { return Code::new() };
        let mut c = Code::of(": ");
        let mut last = 0;
        for (a, b) in crate::ty::ranges(&x, &crate::ty::MARKS) {
            if a > last {
                c = c.c(self.ty(&x[last..a], within, from));
            }
            last = b;
        }
        c.c(self.ty(&x[last..], within, from))
    }
    /// `n` or `n: T` for a parameter list of names and their written types (no row words to drop).
    fn params(&self, params: &[String], ptypes: &[Option<String>], within: Span, from: &mut usize) -> Code {
        self.params_with_options(params, ptypes, None, false, within, from)
    }
    fn params_with_options(&self, params: &[String], ptypes: &[Option<String>], optional_from: Option<usize>, rest: bool, within: Span, from: &mut usize) -> Code {
        let ps = params
            .iter()
            .enumerate()
            .map(|(i, n)| {
                let c = self.name(n, within, from);
                let c = if rest && i + 1 == params.len() {
                    Code::of("...").c(c)
                } else if optional_from.is_some_and(|first| i >= first) {
                    c.t("?")
                } else {
                    c
                };
                match ptypes.get(i).and_then(|t| t.as_ref()) {
                    Some(t) => c.t(": ").c(self.ty(t, within, from)),
                    None => c,
                }
            })
            .collect();
        Code::join(ps, ", ")
    }

    fn module(&mut self, p: &Program) {
        let saved = std::mem::replace(&mut self.w, W::new());
        self.decls(&p.decls, "", true);
        if !p.view.is_empty() {
            self.w.emit(Code::of("export const __view = ("), p.view[0].line.unwrap_or(1));
            self.markup(&p.view, "  ");
            self.w.emit(Code::of(");"), p.view[p.view.len() - 1].line.unwrap_or(1));
        }
        if let Some(Decl::Component { line, .. }) = p.decls.iter().find(|d| matches!(d, Decl::Component { is_default: true, .. })) {
            // CP-4a: what JS imports from an entry
            self.w.emit(Code::of("declare const __main: __.Main; export default __main;"), *line);
        }
        let body = std::mem::replace(&mut self.w, saved);
        let prelude: Vec<String> = self.used.iter().filter(|n| !self.declared.contains(*n)).cloned().collect();
        let types: Vec<&str> = ["View", "Panic", "Component"].into_iter().filter(|n| !self.declared.contains(*n)).collect();
        let rel = self.prelude.map(|p| p.to_string()).unwrap_or_else(|| self.rel("__prelude.ts"));
        let mut head = format!("import * as __ from \"{rel}\"; import type {{ {} }} from \"{rel}\";", types.join(", "));
        if !prelude.is_empty() {
            head += &format!(" const {{ {} }} = __;", prelude.join(", "));
        }
        self.w.emit(Code::of(&head), 0);
        if !body.lines.is_empty() {
            self.w.buf.s.push('\n');
            self.w.buf.push(body.buf);
            self.w.lines.extend(body.lines);
        }
    }
    /// A path relative to this module's directory, for the prelude (at the root of the program).
    fn rel(&self, f: &str) -> String {
        let depth = self.path.split('/').count() as i64 - 1 - (self.set.entry.split('/').count() as i64 - 1);
        if depth > 0 {
            "../".repeat(depth as usize) + f
        } else {
            format!("./{f}")
        }
    }

    // ---- declarations, in dependency order (functions are hoisted; values are not) ----
    // TS2322 can land on the generated return keyword, before any copied
    // token. It belongs to the expression that supplies the answer.
    fn returned(&mut self, tail: &Expr, live: bool) -> Code {
        let value = self.expr(tail, false, None);
        let wrapped = if live { Code::of("__.instance(").c(value).t(")") } else { value };
        Code::of("return ").c(wrapped).from(tail.span)
    }

    fn decls(&mut self, ds: &[Decl], ind: &str, top: bool) {
        let ex = |d: &Decl| if top && d.exported() { "export " } else { "" };
        // A type or a binding inside one component cannot shadow the module's
        // prelude values. Bind them from __ above so a type import can coexist.
        if top {
            for d in ds {
                if let Some(n) = d.name().filter(|n| !matches!(d, Decl::TypeDecl { .. }) || !builtin(n)) {
                    self.declared.insert(n.to_owned());
                }
            }
        }
        for d in ds {
            let sp = d.span();
            let mut at = sp.start as usize;
            match d {
                Decl::Import { .. } => self.import_decl(d, ind),
                Decl::TypeDecl { text, line, .. } => {
                    // R-g: its declaration words (MO-10m) are the checker's, each piece between them mapped where it is written
                    let mut c = Code::of(ind).t(ex(d));
                    let mut last = 0;
                    for (a, b) in crate::ty::ranges(text, &crate::ty::MARKS) {
                        if a > last { c = c.c(self.name(&text[last..a], sp, &mut at)); }
                        last = b;
                    }
                    let c = c.c(self.name(&text[last..], sp, &mut at));
                    self.w.emit(c, *line);
                }
                Decl::Error { name, params, ptypes, msg, line, .. } => {
                    let fields = params.iter().enumerate().map(|(i, n)| format!("declare {n}: {};", ptypes.get(i).and_then(|t| t.as_deref()).unwrap_or("any"))).collect::<Vec<_>>().join(" ");
                    let nm = self.name(name, sp, &mut at);
                    let ps = self.params(params, ptypes, sp, &mut at);
                    let body = match msg {
                        Some(m) => Code::of("{ void (").c(self.expr(m, false, None)).t(&format!("); return new {name}$(); }}")),
                        None => Code::of(&format!("new {name}$()")),
                    };
                    let c = Code::of(&format!("{ind}{}class {name}$ extends Error {{ {fields} }}\n{ind}{}const ", ex(d), ex(d)))
                        .c(nm)
                        .t(" = (")
                        .c(ps)
                        .t(&format!("): {name}$ => "))
                        .c(body)
                        .t(&format!(";\n{ind}{}type {name} = {name}$;", ex(d)));
                    self.w.emit(c, *line);
                }
                Decl::Context { name, ty, dflt, line, .. } => {
                    let nm = self.name(name, sp, &mut at);
                    let t = match type_text(ty) {
                        Some(x) => self.ty(&x, sp, &mut at),
                        None => Code::of("any"),
                    };
                    let dv = dflt.as_ref().map(|e| self.expr(e, false, None)).unwrap_or_default();
                    let c = Code::of(ind).t(ex(d)).t("const ").c(nm).t(" = __.ctx<").c(t).t(">(").c(dv).t(");");
                    self.w.emit(c, *line);
                }
                _ => {}
            }
        }
        for d in ds {
            let sp = d.span();
            let mut at = sp.start as usize;
            match d {
                // RG-2d: projected inline, as the map of its row list
                Decl::Fn { row: true, .. } => {}
                Decl::Fn { name, tparams, params, overloads, decls, tail, line, ret, .. } => {
                    for o in overloads {
                        // OV-1: the signature as written, its `ref` words left out, each piece mapped where it is
                        let mut text = Code::new();
                        let mut last = 0;
                        for &(a, b) in &o.refs {
                            text = text.c(self.ty(&o.header[last..a], sp, &mut at));
                            last = b;
                        }
                        text = text.c(self.ty(&o.header[last..], sp, &mut at));
                        self.w.emit(Code::of(ind).t(ex(d)).t("function ").c(text).t(";"), o.line);
                    }
                    let nm = self.name(name, sp, &mut at);
                    let generics = tparams.as_ref().map(|t| self.ty(t, sp, &mut at)).unwrap_or_else(Code::new);
                    let ps = Code::join(
                        params
                            .iter()
                            .map(|p| {
                                let n = self.name(&p.name, sp, &mut at);
                                let n = if p.rest { Code::of("...").c(n) } else { n };
                                n.t(if p.optional { "?" } else { "" }).c(self.ann_words(&p.ty, sp, &mut at))
                            })
                            .collect(),
                        ", ",
                    );
                    let r = self.ann(ret, sp, &mut at);
                    let head = Code::of(ind).t(ex(d)).t("function ").c(nm).c(generics).t("(").c(ps).t(")").c(r);
                    let live = crate::reads::instantiates(params, decls, tail) && tail.factory_fields().is_some();
                    if decls.is_empty() {
                        let t = self.returned(tail, live);
                        self.w.emit(head.t(" { ").c(t).t("; }"), *line);
                        continue;
                    }
                    self.w.emit(head.t(" {"), *line);
                    self.decls(decls, &format!("{ind}  "), false);
                    let t = self.returned(tail, live);
                    self.w.emit(Code::of(&format!("{ind}  ")).c(t).t(&format!(";\n{ind}}}")), *line);
                }
                Decl::Component { name, tparams, props, decls, view, line, props_type, .. } => {
                    let nm = self.name(name, sp, &mut at);
                    let generics = tparams.as_ref().map(|t| self.ty(t, sp, &mut at)).unwrap_or_else(Code::new);
                    let pn = self.name(props, sp, &mut at);
                    let pt = match props_type {
                        // MO-10f: a field's row words (`data: pending fails(Error) T`) are `.rx`'s, not TypeScript's: the
                        // type is written without them, each piece between them mapped where it is
                        Some(t) => {
                            let mut c = Code::of(": ");
                            let mut last = 0;
                            for (a, b) in crate::ty::ranges(t, &["pending", "fails"]) {
                                c = c.c(self.ty(&t[last..a], sp, &mut at));
                                last = b;
                            }
                            c.c(self.ty(&t[last..], sp, &mut at))
                        }
                        None => Code::of(": any"),
                    };
                    self.w.emit(Code::of(ind).t(ex(d)).t("function ").c(nm).c(generics).t("(").c(pn).c(pt).t(") {"), *line);
                    self.decls(decls, &format!("{ind}  "), false);
                    self.w.emit(Code::of(&format!("{ind}  return (")), *line);
                    self.markup(view, &format!("{ind}    "));
                    self.w.emit(Code::of(&format!("{ind}  );\n{ind}}}")), *line);
                }
                Decl::Action { name, params, ptypes, body, line, .. } | Decl::Server { name, params, ptypes, body, line, .. } => {
                    let nm = self.name(name, sp, &mut at);
                    let optional = if let Decl::Action { optional_from, .. } = d { *optional_from } else { None };
                    let ps = self.params_with_options(params, ptypes, optional, false, sp, &mut at);
                    let r = match d {
                        Decl::Server { ret: Some(r), .. } => Code::of(": Promise<").c(self.ty(r, sp, &mut at)).t(">"),
                        _ => Code::new(),
                    };
                    self.w.emit(Code::of(ind).t(ex(d)).t("async function ").c(nm).t("(").c(ps).t(")").c(r).t(" {"), *line);
                    self.stmts(body, &format!("{ind}  "));
                    self.w.emit(Code::of(&format!("{ind}}}")), *line);
                    if matches!(d, Decl::Server { .. }) {
                        // SF-6a, statically where the types are known
                        self.w.emit(Code::of(&format!("{ind}__.wire({name}, ")).c(Code::of("true").from(sp)).t(");"), *line);
                    }
                }
                _ => {}
            }
        }
        for d in self.order(ds) {
            let sp = d.span();
            let mut at = sp.start as usize;
            match d {
                Decl::Source { name, init, line, ty, .. } => {
                    let nm = self.name(name, sp, &mut at);
                    let a = self.ann(ty, sp, &mut at);
                    let v = match type_text(ty) {
                        Some(t) => Code::of(&format!("__.typed<{t}>(")).c(self.expr(init, false, None)).t(")"),
                        None => Code::of("__.src(").c(self.expr(init, false, None)).t(")"),
                    };
                    // A guard narrows reads in the branch. A whole write
                    // still takes the complete slot type at the declaration.
                    self.w.emit(Code::of(ind).t(ex(d)).t("const ").c(nm).c(a).t(" = ").c(v).t(";").from(sp).t(&format!(" type __rx$slot${name} = typeof {name};")), *line);
                }
                Decl::Eq { name, line, ty, per_row: Some(pr), .. } => {
                    // RG-2d: each row is the map's callback, its element typed by the list
                    let Some(Decl::Fn { params, decls, tail, .. }) = row_fn(ds, d) else { continue };
                    let nm = self.name(name, sp, &mut at);
                    let a = self.ann(ty, sp, &mut at);
                    let y = self.name(&params[0].name, sp, &mut at);
                    let xs = self.expr(&pr.xs, false, None);
                    self.w.emit(Code::of(ind).t(ex(d)).t("const ").c(nm).c(a).t(" = __.eq((").c(xs).t(").map((").c(y).t(") => {").from(sp), *line);
                    self.decls(decls, &format!("{ind}  "), false);
                    let t = self.returned(tail, tail.factory_fields().is_some());
                    self.w.emit(Code::of(&format!("{ind}  ")).c(t).t(&format!(";\n{ind}}}), ok => ok === true); type __rx$slot${name} = typeof {name};")), *line);
                }
                Decl::Eq { name, e, line, ty, .. } => {
                    let nm = self.name(name, sp, &mut at);
                    let a = self.ann(ty, sp, &mut at);
                    // MO-10b: a `ref` result is read as its value
                    let x = match &e.k {
                        ExprKind::Call { f, .. } => match &f.k {
                            ExprKind::Id(g) => self.ref_fns.get(g).and_then(|d| if let JsDecl::Fn { shape, .. } = d { Some(shape.clone()) } else { None }),
                            _ => None,
                        },
                        _ => None,
                    };
                    use crate::ty::{Part, Shape};
                    // Unwrap at the binding, just as __rt.lazy does. The whole
                    // object now retains its type through aliases and exports.
                    let keys: Vec<_> = match &x {
                        Some(Shape::Items(parts)) => parts.iter().enumerate().filter(|(_, p)| **p == Part::Ref).map(|(i, _)| js_str(&i.to_string())).collect(),
                        Some(Shape::Fields(parts)) => parts.iter().filter(|(_, p)| *p == Part::Ref).map(|(k, _)| js_str(k)).collect(),
                        _ => vec![],
                    };
                    // An annotation gives self-referential pre a non-circular type, even for an empty seed.
                    let mut value = self.expr(e, false, if ty.is_some() { None } else { Some(name) });
                    if !keys.is_empty() {
                        value = Code::of("__.parts(").c(value).t(", ").t(&keys.join(", ")).t(")");
                    } else if matches!(x, Some(Shape::Part(Part::Ref))) {
                        value = value.t("()");
                    }
                    // TS follows a named test only when it sees the initializer. Keep the
                    // sync check after such a test (even a logical operator may return a
                    // promise). Other values retain contextual typing, including empty lists.
                    let lhs = Code::of(ind).t(ex(d)).t("const ").c(nm).c(a).t(" = ");
                    let checked = if ty.is_none() && matches!(e.k, ExprKind::Bin { .. } | ExprKind::Un { .. }) {
                        lhs.c(value).t("; __.eq(").t(name).t(", ok => ok === true);")
                    } else {
                        lhs.t("__.eq(").c(value).t(", ok => ok === true);")
                    };
                    self.w.emit(checked.from(sp).t(&format!(" type __rx$slot${name} = typeof {name};")), *line);
                }
                Decl::Provide { name, e, line, .. } => {
                    let nm = self.name(name, sp, &mut at);
                    let v = self.expr(e, false, None);
                    self.w.emit(Code::of(&format!("{ind}__.provide(")).c(nm).t(", ").c(v).t(");"), *line);
                }
                _ => {}
            }
        }
        for d in ds {
            if let Decl::Effect { inputs, body, line, span, .. } = d {
                // TypeScript reports an invalid cleanup on the generated
                // callback. Map both endpoints back to the written effect.
                self.w.emit(Code::of(&format!("{ind}__.effect(() => {{")).from(*span), *line);
                for (i, e) in inputs.iter().enumerate() {
                    let v = self.expr(e, false, None);
                    self.w.emit(Code::of(&format!("{ind}  const ${i} = ")).c(v).t(";"), *line);
                }
                self.stmts(body, &format!("{ind}  "));
                self.w.emit(Code::of(&format!("{ind}}});")).from(*span), *line);
            }
        }
    }

    fn import_decl(&mut self, d: &Decl, ind: &str) {
        let Decl::Import { names, from, line, resolved, declared, reexport, type_only, .. } = d else { return };
        if !*reexport { self.declared.extend(names.iter().filter(|n| !*type_only || !builtin(&n.alias)).map(|n| n.alias.clone())); }
        // Only the explicit prelude import binds a runtime helper.
        // Keep the ordinary import mappings, including a renamed binding.
        let sp = d.span();
        let prelude = resolved.is_none() && from == "./prelude";
        if names.is_empty() {
            return;
        }
        if let Some(dp) = declared {
            for n in names {
                let x = self.set.declarations.get(dp).and_then(|ds| ds.iter().find(|y| matches!(y, JsDecl::Fn { name, .. } if *name == n.name)));
                if let Some(x @ JsDecl::Fn { refs, shape, nests, sigs, joins, .. }) = x {
                    if refs.iter().any(|r| *r) || sigs.iter().any(|g| *g) || shape.has_ref() {
                        self.ref_fns.insert(n.alias.clone(), x.clone());
                    }
                    // MO-11i (revised 2026-11-21): paths are joined only under a factory that says which field holds them
                    if let (Some(ns), Some(j)) = (nests, joins) {
                        self.nest_fns.insert(n.alias.clone(), (ns.0.clone(), ns.1.clone(), j.clone()));
                    }
                }
            }
        }
        if !prelude && resolved.is_none() && declared.is_none() {
            // a JS module with no declaration: `any`
            let key = self.mod_path(from) + ".ts";
            let s = self.js_stubs.entry(key).or_default();
            for n in names {
                s.insert(if *type_only { format!("type {}", n.name) } else { n.name.clone() });
            }
        }
        let mut at = sp.start as usize;
        let def = names.iter().find(|n| n.name == "default").map(|n| self.name(&n.alias, sp, &mut at));
        let parts: Vec<Code> = names
            .iter()
            .filter(|n| n.name != "default")
            .map(|n| {
                if n.name == n.alias {
                    self.name(&n.name, sp, &mut at)
                } else {
                    let a = self.name(&n.name, sp, &mut at);
                    a.t(" as ").c(self.name(&n.alias, sp, &mut at))
                }
            })
            .collect();
        let mut c = Code::of(ind).t(if *reexport { "export " } else { "import " });
        if *type_only { c = c.t("type "); }
        let has_parts = !parts.is_empty();
        if let Some(def) = def {
            c = c.c(def).t(if has_parts { ", " } else { "" });
        }
        if has_parts {
            c = c.t("{ ").c(Code::join(parts, ", ")).t(" }");
        }
        let q = if prelude {
            js_str(&self.prelude.map(str::to_owned).unwrap_or_else(|| self.rel("__prelude.ts")))
        } else { js_str(from) };
        let fa = self.find(&q[1..q.len() - 1], sp, at).map(|a| a - 1).filter(|a| self.src[*a..].starts_with(&q));
        c = c.t(" from ").at(&q, fa).t(";");
        self.w.emit(c, *line);
    }
    /// A JS import's module, from the program's root (where the stubs are written).
    fn mod_path(&self, from: &str) -> String {
        let mut parts: Vec<&str> = self.path.split('/').collect();
        parts.pop();
        for seg in from.split('/') {
            if seg == "." || seg.is_empty() {
                continue;
            }
            if seg == ".." {
                parts.pop();
            } else {
                parts.push(seg);
            }
        }
        parts.join("/")
    }
    /// E-7: values in dependency order (C-1 makes it a DAG; a `pre` reads the previous instant, so it is no edge).
    fn order<'d>(&self, ds: &'d [Decl]) -> Vec<&'d Decl> {
        let vals: Vec<&Decl> = ds.iter().filter(|d| matches!(d, Decl::Source { .. } | Decl::Eq { .. } | Decl::Provide { .. })).collect();
        let mut by_name: IndexMap<&str, usize> = IndexMap::new();
        for (i, d) in vals.iter().enumerate() {
            if !matches!(d, Decl::Provide { .. }) {
                by_name.insert(d.name().unwrap(), i);
            }
        }
        fn visit<'d>(i: usize, vals: &[&'d Decl], all: &'d [Decl], by_name: &IndexMap<&str, usize>, done: &mut Vec<bool>, busy: &mut Vec<bool>, out: &mut Vec<&'d Decl>) {
            if done[i] || busy[i] {
                return;
            }
            busy[i] = true;
            let es: Vec<&Expr> = match vals[i] {
                // RG-2d: what a row list's rows read from its block (its row fn's tail; a row's own names are inside it)
                d @ Decl::Eq { per_row: Some(pr), .. } => {
                    let mut es = vec![&pr.xs];
                    if let Some(Decl::Fn { decls, tail, .. }) = row_fn(all, d) {
                        es.push(tail);
                        es.extend(decls.iter().filter_map(|x| match x {
                            Decl::Eq { e, .. } => Some(e),
                            Decl::Source { init, .. } => Some(init),
                            _ => None,
                        }));
                    }
                    es
                }
                Decl::Eq { e, .. } | Decl::Provide { e, .. } => vec![e],
                Decl::Source { init, .. } => vec![init],
                _ => unreachable!(),
            };
            for e in es {
                for n in free_ids(e) {
                    if let Some(&t) = by_name.get(n.as_str()) {
                        if t != i {
                            visit(t, vals, all, by_name, done, busy, out);
                        }
                    }
                }
            }
            busy[i] = false;
            done[i] = true;
            out.push(vals[i]);
        }
        let (mut done, mut busy, mut out) = (vec![false; vals.len()], vec![false; vals.len()], vec![]);
        for i in 0..vals.len() {
            visit(i, &vals, ds, &by_name, &mut done, &mut busy, &mut out);
        }
        out
    }

    // ---- imperative scope ----
    fn stmts(&mut self, ss: &[Stmt], ind: &str) {
        let mut skip = false;
        for (i, s) in ss.iter().enumerate() {
            if std::mem::take(&mut skip) { continue; }
            let sp = s.span;
            let mut at = sp.start as usize;
            match &s.k {
                StmtKind::Let { name, e, ty } => {
                    let nm = self.name(name, sp, &mut at);
                    let a = self.ann(ty, sp, &mut at);
                    // 07 §5a: a local that changes is declared with the value it starts with
                    skip = crate::locals::waited(ss, i);
                    let e = match &ss.get(i + 1).map(|n| &n.k) { Some(StmtKind::Expr(e)) if skip => e, _ => crate::locals::first(e) };
                    let v = self.expr(e, true, None);
                    self.w.emit(Code::of(&format!("{ind}let ")).c(nm).c(a).t(" = ").c(v).t(";").from(sp), 0);
                }
                StmtKind::Expr(e) => {
                    let to = match &s.to { Some(x) => self.name(x, sp, &mut at).t(" = "), None => Code::new() };
                    let v = self.expr(e, true, None);
                    self.w.emit(Code::of(ind).c(to).c(v).t(";").from(sp), 0);
                }
                StmtKind::Return(e) => {
                    let v = match e {
                        Some(e) => Code::of(" ").c(self.expr(e, true, None)),
                        None => Code::new(),
                    };
                    self.w.emit(Code::of(&format!("{ind}return")).c(v).t(";").from(sp), 0);
                }
                StmtKind::Throw(e) => {
                    let v = self.expr(e, true, None);
                    self.w.emit(Code::of(&format!("{ind}throw ")).c(v).t(";").from(sp), 0);
                }
                StmtKind::Write { target, e } | StmtKind::Optimistic { target, e } => {
                    let t = self.target(target, sp, &mut at);
                    let v = self.expr(e, true, None);
                    // a guess, like a write, takes what the declaration holds, not what a guard above it narrowed
                    let ty = if !target.is_ctx() && target.path.is_empty() {
                        format!("<__rx$slot${}>", target.name)
                    } else { String::new() };
                    self.w.emit(Code::of(&format!("{ind}__.set{ty}(")).c(t).t(")(").c(v).t(");").from(sp), 0);
                }
                StmtKind::Refresh(n) | StmtKind::Affects(n) => {
                    let nm = self.name(n, sp, &mut at);
                    self.w.emit(Code::of(&format!("{ind}void ")).c(nm).t(";"), 0);
                }
                StmtKind::Action(body) => {
                    self.w.emit(Code::of(&format!("{ind}void (async () => {{")), 0);
                    self.stmts(body, &format!("{ind}  "));
                    self.w.emit(Code::of(&format!("{ind}}})();")), 0);
                }
                StmtKind::Sif { c, t, f } => {
                    let v = self.expr(c, true, None);
                    self.w.emit(Code::of(&format!("{ind}if (")).c(v).t(") {"), 0);
                    self.stmts(t, &format!("{ind}  "));
                    self.w.emit(Code::of(&format!("{ind}}} else {{")), 0);
                    self.stmts(f, &format!("{ind}  "));
                    self.w.emit(Code::of(&format!("{ind}}}")), 0);
                }
                StmtKind::For { name, e, body } => {
                    let nm = self.name(name, sp, &mut at);
                    let v = self.expr(e, true, None);
                    self.w.emit(Code::of(&format!("{ind}for (const ")).c(nm).t(" of ").c(v).t(") {"), 0);
                    self.stmts(body, &format!("{ind}  "));
                    self.w.emit(Code::of(&format!("{ind}}}")), 0);
                }
                StmtKind::Try { body, catch_name, catch_classes, handler, fin } => {
                    self.w.emit(Code::of(&format!("{ind}try {{")), 0);
                    self.stmts(body, &format!("{ind}  "));
                    if let Some(h) = handler {
                        let bind = match catch_name {
                            Some(n) => format!(" const {n} = __e as {};", catch_classes.as_ref().map(|c| c.join(" | ")).unwrap_or("Error".into())),
                            None => String::new(),
                        };
                        self.w.emit(Code::of(&format!("{ind}}} catch (__e) {{{bind}")), 0);
                        self.stmts(h, &format!("{ind}  "));
                    }
                    if let Some(f) = fin {
                        self.w.emit(Code::of(&format!("{ind}}} finally {{")), 0);
                        self.stmts(f, &format!("{ind}  "));
                    }
                    self.w.emit(Code::of(&format!("{ind}}}")), 0);
                }
            }
        }
    }
    fn target(&mut self, t: &Target, within: Span, at: &mut usize) -> Code {
        let nm = self.name(&t.name, within, at);
        let mut s = if t.is_ctx() { Code::of("__.use(").c(nm).t(")") } else { nm };
        for (i, p) in t.path.iter().enumerate() {
            // Preserve parent narrowing without narrowing the written field.
            if i + 1 == t.path.len() { s = Code::of("__.typed(").c(s).t(")"); }
            s = match p {
                PathSeg::Name(n) => {
                    let m = self.name(n, within, at);
                    s.t(".").c(m)
                }
                PathSeg::Expr(e) => s.t("[").c(self.expr(e, true, None)).t("]"),
            };
        }
        s
    }

    // ---- expressions: `imp` imperative scope (a real `await`); `me` the equation being defined (its own `pre`) ----
    /// A type error on a record field starts at the generated opening quote.
    /// Associate the entire quoted key with the source key, including in nested routes.
    fn field_key(&self, key: &str, value: &Expr) -> Code {
        let code = Code::of(&js_str(key));
        let Some(before) = self.src.get(..value.span.start as usize) else { return code };
        if let Some(prefix) = before.trim_end().strip_suffix(':') {
            let end = prefix.trim_end();
            if let Some(start) = end.strip_suffix(key) {
                return code.from(Span::new(start.len(), end.len()));
            }
        }
        code.from(value.span)
    }

    /// MO-11i, types only: under a factory that nests and `joins(field)`, a record's literal `field` is written joined with its parents' (the
    /// projection is never run), so a child route's types see its parents' params. `prefix` None: a parent path the
    /// projection cannot read, so nothing below is rewritten.
    fn nest_arg(&mut self, e: &Expr, prefix: Option<Vec<String>>, n: &(String, String, String), imp: bool, me: Option<&str>) -> Code {
        let Some(prefix) = prefix else { return self.expr(e, imp, me) };
        let code = match &e.k {
            ExprKind::Arr(items) => {
                let a = items.iter().map(|x| if matches!(x.k, ExprKind::Spread(_)) { self.expr(x, imp, me) } else { self.nest_arg(x, Some(prefix.clone()), n, imp, me) }).collect();
                Code::of("[").c(Code::join(a, ", ")).t("]")
            }
            ExprKind::Call { f, args, targs, opt } => {
                let fc = self.expr(f, imp, me);
                let a = args.iter().map(|x| self.nest_arg(x, Some(prefix.clone()), n, imp, me)).collect();
                fc.t(if *opt { "?." } else { "" }).t(&format!("{}(", targs.as_ref().map(|t| format!("<{}>", t)).unwrap_or_default())).c(Code::join(a, ", ")).t(")")
            }
            ExprKind::Rec(fields) => {
                let path = fields.iter().position(|f| matches!(f, Field::Kv { key, .. } if *key == n.2));
                // a path is a literal or an array of literals (alternatives); under alternatives, each joined with each
                let (lits, is_arr): (Option<Vec<String>>, bool) = match path.map(|i| &fields[i]) {
                    Some(Field::Kv { v: Expr { k: ExprKind::Lit(Lit::Str(s)), .. }, .. }) => (Some(vec![s.clone()]), false),
                    Some(Field::Kv { v: Expr { k: ExprKind::Arr(items), .. }, .. })
                        if !items.is_empty() && items.iter().all(|x| matches!(x.k, ExprKind::Lit(Lit::Str(_)))) =>
                    {
                        (Some(items.iter().map(|x| if let ExprKind::Lit(Lit::Str(s)) = &x.k { s.clone() } else { unreachable!() }).collect()), true)
                    }
                    _ => (None, false),
                };
                let own: Option<Vec<String>> = match (path, lits) {
                    (None, _) => Some(prefix.clone()),
                    (Some(_), Some(ls)) => Some(prefix.iter().flat_map(|p| ls.iter().map(move |l| join_route_path(p, l))).collect()),
                    (Some(_), None) => None,
                };
                let written = |o: &Vec<String>| if o.len() == 1 && !is_arr { js_str(&o[0]) } else { format!("[{}]", o.iter().map(|x| js_str(x)).collect::<Vec<_>>().join(", ")) };
                let fs = fields
                    .iter()
                    .enumerate()
                    .map(|(i, f)| match f {
                        Field::Spread(x) => Code::of("...").c(self.expr(x, imp, me)),
                        Field::Kv { key, v, .. } if Some(i) == path && own.is_some() => self.field_key(key, v).t(": ").t(&written(own.as_ref().unwrap())),
                        Field::Kv { v, computed: Some(c), .. } => Code::of("[").c(self.expr(c, imp, me)).t("]: ").c(self.expr(v, imp, me)),
                        Field::Kv { key, v, .. } if *key == n.0 || path.is_none() => self.field_key(key, v).t(": ").c(self.nest_arg(v, own.clone(), n, imp, me)),
                        Field::Kv { key, v, .. } => self.field_key(key, v).t(": ").c(self.expr(v, imp, me)),
                    })
                    .collect();
                Code::of("({ ").c(Code::join(fs, ", ")).t(" })")
            }
            _ => return self.expr(e, imp, me),
        };
        code.from(e.span)
    }
    fn expr(&mut self, e: &Expr, imp: bool, me: Option<&str>) -> Code {
        self.expr_text(e, imp, me).from(e.span)
    }
    // A literal status can be tested with ===. Const inference on the whole alternative
    // would also turn ordinary fallbacks like [item] into readonly tuples.
    fn alternative(&mut self, e: &Expr, imp: bool, me: Option<&str>) -> Code {
        let code = self.expr(e, imp, me);
        match &e.k {
            ExprKind::Lit(Lit::Str(_) | Lit::Num(_) | Lit::Bool(_)) => code.t(" as const"),
            ExprKind::Un { op, e } if op == "-" && matches!(e.k, ExprKind::Lit(Lit::Num(_))) => code.t(" as const"),
            _ => code,
        }
    }
    fn expr_text(&mut self, e: &Expr, imp: bool, me: Option<&str>) -> Code {
        let sp = e.span;
        let src_at = |text: &str| -> Option<usize> { (!sp.is_none() && sp.text(self.src) == text).then_some(sp.start as usize) };
        macro_rules! go {
            ($x:expr) => {
                self.expr($x, imp, me)
            };
        }
        match &e.k {
            ExprKind::Lit(l) => {
                let t = j(l);
                let at = src_at(&t);
                Code::new().at(&t, at)
            }
            ExprKind::Id(n) => {
                if builtin(n) && !self.declared.contains(n) {
                    self.used.insert(n.clone());
                }
                let at = src_at(n);
                Code::new().at(n, at)
            }
            ExprKind::Pre { name, init } => {
                let mut from = sp.start as usize;
                if me == Some(name.as_str()) {
                    match init {
                        Some(i) => Code::of("__.pre(").c(go!(i)).t(")"),
                        None => Code::of("__.pre<any>()"),
                    }
                } else {
                    let nm = self.name(name, sp, &mut from);
                    let iv = init.as_ref().map(|i| go!(i)).unwrap_or_default();
                    Code::of("__.pre<typeof ").c(nm).t(">(").c(iv).t(")")
                }
            }
            ExprKind::Peek(x) | ExprKind::Latest(x) => go!(x),
            ExprKind::Pending(x) => Code::of("__.pending(").c(go!(x)).t(")"),
            ExprKind::Await { e: x, init, stream } => {
                if imp {
                    return Code::of("(await ").c(go!(x)).t(")");
                }
                let v = Code::of(if *stream { "__.awaitS(" } else { "__.await_(" }).c(go!(x)).t(")");
                match init {
                    Some(i) => Code::of("__.first(").c(v).t(", ").c(self.alternative(i, imp, me)).t(")"),
                    None => v,
                }
            }
            ExprKind::If { c, t, f } => Code::of("(").c(go!(c)).t(" ? ").c(go!(t)).t(" : ").c(go!(f)).t(")"),
            ExprKind::Throw(x) => Code::of("__.raise(").c(go!(x)).t(")"),
            ExprKind::Catch { e: x, name, classes, alt } => {
                let v = go!(x);
                let a = self.alternative(alt, imp, me);
                Code::of("__.caught(").c(v).t(&format!(", ({}: {}) => ", name.as_deref().unwrap_or("__e"), classes.as_ref().map(|c| c.join(" | ")).unwrap_or("Error".into()))).c(a).t(")")
            }
            ExprKind::Tpl(parts) => {
                let mut c = Code::of("`");
                for p in parts {
                    match p {
                        TplPart::Str(s) => c = c.t(&escape_tpl(s)),
                        TplPart::Expr(x) => c = c.t("${").c(go!(x)).t("}"),
                    }
                }
                c.t("`")
            }
            ExprKind::Member { o, p, opt } => {
                // `.p` with its dot, so that a position just after the dot (what is being typed) is mapped too
                let dot = format!(".{p}");
                let at = (!sp.is_none() && sp.text(self.src).ends_with(dot.as_str())).then(|| sp.end as usize - dot.len());
                go!(o).t(if *opt { "?" } else { "" }).at(&dot, at)
            }
            ExprKind::Index { o, i, opt } => go!(o).t(if *opt { "?.[" } else { "[" }).c(go!(i)).t("]"),
            ExprKind::StyleMap { css, .. } => Code::of(&class_map(css)),
            ExprKind::Call { f, args, targs, opt } if matches!(&f.k, ExprKind::Id(g) if self.nest_fns.contains_key(g)) => {
                // MO-11i: a nested route typed with its parents' path
                let ExprKind::Id(g) = &f.k else { unreachable!() };
                let ns = self.nest_fns[g].clone();
                let fc = go!(f);
                let a = args.iter().map(|a| self.nest_arg(a, Some(vec![String::new()]), &ns, imp, me)).collect();
                fc.t(if *opt { "?." } else { "" }).t(&format!("{}(", targs.as_ref().map(|t| format!("<{}>", t)).unwrap_or_default())).c(Code::join(a, ", ")).t(")")
            }
            ExprKind::Call { f, args, targs, opt } => {
                // MO-10a: a `ref` argument is an accessor
                let sigs: Vec<bool> = match &f.k {
                    ExprKind::Id(g) => self.ref_fns.get(g).map(|d| if let JsDecl::Fn { sigs, .. } = d { sigs.clone() } else { vec![] }).unwrap_or_default(),
                    _ => vec![],
                };
                let refs: Vec<bool> = match &f.k {
                    ExprKind::Id(g) => self.ref_fns.get(g).map(|d| if let JsDecl::Fn { refs, .. } = d { refs.clone() } else { vec![] }).unwrap_or_default(),
                    _ => vec![],
                };
                let fc = go!(f);
                // MO-10a: a `ref` argument is an accessor; MO-10h: a `signal` one a signal of the value
                let a = args.iter().enumerate().map(|(i, a)| if refs.get(i).copied().unwrap_or(false) { Code::of("() => (").c(go!(a)).t(")") } else if sigs.get(i).copied().unwrap_or(false) { Code::of("__.signal(").c(go!(a)).t(")") } else { go!(a) }).collect();
                fc.t(if *opt { "?." } else { "" }).t(&format!("{}(", targs.as_ref().map(|t| format!("<{}>", t)).unwrap_or_default())).c(Code::join(a, ", ")).t(")")   // 07 §3: type arguments, as written
            }
            ExprKind::Arr(items) => {
                let a = items.iter().map(|a| go!(a)).collect();
                Code::of("[").c(Code::join(a, ", ")).t("]")
            }
            ExprKind::Rec(fields) => {
                let fs = fields
                    .iter()
                    .map(|f| match f {
                        Field::Spread(x) => Code::of("...").c(go!(x)),
                        Field::Kv { v, computed: Some(c), .. } => Code::of("[").c(go!(c)).t("]: ").c(go!(v)),   // E-13: a computed key
                        Field::Kv { key, v, .. } => self.field_key(key, v).t(": ").c(go!(v)),
                    })
                    .collect();
                Code::of("({ ").c(Code::join(fs, ", ")).t(" })")
            }
            ExprKind::Spread(x) => Code::of("...").c(go!(x)),
            ExprKind::Omit { e: x, keys } => {
                let ks: String = keys.iter().map(|k| format!(", {}", js_str(k))).collect();
                Code::of("__.omit(").c(go!(x)).t(&ks).t(")")
            }
            ExprKind::Fn { params, body, stmts, ptypes, rest, optional_from, ret } => {
                let mut from = sp.start as usize;
                let ps = self.params_with_options(params, ptypes, *optional_from, *rest, sp, &mut from);   // 07 §3: a parameter's type
                let r = match ret { Some(r) => Code::of(": ").c(self.ty(r, sp, &mut from)), None => Code::new() };
                let Some(ss) = stmts else {
                    return Code::of("((").c(ps).t(")").c(r).t(" => ").c(self.expr(body, imp, me)).t(")");
                };
                let inner = self.nested(|me| me.stmts(ss, "  "));
                Code::of(if Sub::S(ss).awaits() { "(async (" } else { "((" }).c(ps).t(")").c(r).t(" => {\n").c(inner).t("\n})")
            }
            ExprKind::ServerFn { params, ptypes, ret, body } => {
                let mut from = sp.start as usize;
                let ps = self.params(params, ptypes, sp, &mut from);
                let r = match ret {
                    Some(r) => Code::of(": Promise<").c(self.ty(r, sp, &mut from)).t(">"),
                    None => Code::new(),
                };
                let inner = self.nested(|me| me.stmts(body, "  "));
                // SF-1d: an async function, its wire checked (TY-5a)
                Code::of("((__f) => (__.wire(__f, true), __f))(async (").c(ps).t(")").c(r).t(" => {\n").c(inner).t("\n})")
            }
            ExprKind::Draft { seed, body } => {
                let s = go!(seed);
                let inner = self.nested(|me| me.stmts(body, "  "));
                Code::of("__.draft(").c(s).t(", (d) => {\n").c(inner).t("\n})")
            }
            ExprKind::Use(n) => {
                let mut from = sp.start as usize + 3;
                Code::of("__.use(").c(self.name(n, sp, &mut from)).t(")")
            }
            ExprKind::Bin { op, l, r } => {
                let nothing = |x: &Expr| matches!(x.k, ExprKind::Lit(Lit::Null | Lit::Undefined));
                let o = match op.as_str() {
                    "==" | "!=" if nothing(l) || nothing(r) => op,   // E-6a
                    "==" => "===",
                    "!=" => "!==",
                    o => o,
                };
                Code::of("(").c(go!(l)).t(&format!(" {o} ")).c(go!(r)).t(")")
            }
            ExprKind::Un { op, e: x } => Code::of("(").t(if op == "typeof" { "typeof " } else { op }).c(go!(x)).t(")"),
        }
    }
    /// What `f` writes, as one piece of text (a closure's body).
    fn nested(&mut self, f: impl FnOnce(&mut Self)) -> Code {
        let saved = std::mem::replace(&mut self.w, W::new());
        f(self);
        std::mem::replace(&mut self.w, saved).buf
    }

    // ---- views: JSX over Solid's JSX types ----
    fn markup(&mut self, ms: &[Markup], ind: &str) {
        if ms.is_empty() {
            self.w.emit(Code::of(&format!("{ind}null")), 0);
            return;
        }
        self.w.emit(Code::of(&format!("{ind}<>")), ms[0].line.unwrap_or(0));
        for m in ms {
            self.child(m, &format!("{ind}  "));
        }
        self.w.emit(Code::of(&format!("{ind}</>")), ms[ms.len() - 1].line.unwrap_or(0));
    }
    fn region(&mut self, decls: &[Decl], view: &[Markup], ind: &str, line: usize) {
        if decls.is_empty() {
            self.markup(view, ind);
            return;
        }
        self.w.emit(Code::of(&format!("{ind}(() => {{")), line);
        self.decls(decls, &format!("{ind}  "), false);
        self.w.emit(Code::of(&format!("{ind}  return (")), line);
        self.markup(view, &format!("{ind}    "));
        self.w.emit(Code::of(&format!("{ind}  );\n{ind}}})()")), line);
    }
    fn child(&mut self, m: &Markup, ind: &str) {
        let line = m.line.unwrap_or(0);
        let sp = m.span;
        let i2 = format!("{ind}  ");
        match &m.kind {
            MarkupKind::Text(s) => self.w.emit(Code::of(&format!("{ind}{{{}}}", js_str(s))), line),
            MarkupKind::Style(_) => {}
            MarkupKind::Read(e) => {
                let v = self.expr(e, false, None);
                self.w.emit(Code::of(&format!("{ind}{{")).c(v).t("}").from(sp), line);
            }
            MarkupKind::El { tag, attrs, children } => {
                if tag.is_empty() {
                    self.w.emit(Code::of(&format!("{ind}<>")), line);
                    for c in children {
                        self.child(c, &i2);
                    }
                    self.w.emit(Code::of(&format!("{ind}</>")), line);
                    return;
                }
                let tag_at = (!sp.is_none() && sp.text(self.src)[1..].starts_with(tag.as_str())).then_some(sp.start as usize + 1);
                // RG-4e: the component the value is
                let applied = crate::ast::applied_by(attrs);
                let (written, tag, tag_at) = if applied.is_some() { (tag, "__.Dyn", None) } else { (tag, tag.as_str(), tag_at) };
                let mut a = Code::new();
                for at in attrs {
                    if applied.is_some_and(|b| std::ptr::eq(b, &at.e)) {
                        a = a.t(" $c={").c(self.expr(&at.e, false, None)).t("}");
                        continue;
                    }
                    // 07 §4: a spread, as JSX's
                    if at.name == "..." {
                        a = a.t(" {...").c(self.expr(&at.e, false, None)).t("}");
                        continue;
                    }
                    let name_at = (!at.span.is_none() && at.span.text(self.src) == at.name).then_some(at.span.start as usize);
                    a = a.t(" ").at(&at.name, name_at);
                    if !matches!(at.e.k, ExprKind::Lit(Lit::Bool(true))) {
                        a = a.t("={").c(self.expr(&at.e, is_handler(&at.name), None)).t("}");
                    }
                }
                let open = Code::of(&format!("{ind}<")).at(tag, tag_at).c(a);
                // MO-11k: named render props are attributes
                let named: Vec<&Markup> = children.iter().filter(|c| matches!(&c.kind, MarkupKind::Mview { prop: Some(_), .. })).collect();
                if !named.is_empty() {
                    self.w.emit(open, line);
                    let i4 = format!("{ind}    ");
                    for v in &named {
                        let MarkupKind::Mview { prop: Some(p), params, decls, body } = &v.kind else { continue };
                        let vl = v.line.unwrap_or(line);
                        let vsp = v.span;
                        let mut from = vsp.start as usize;
                        let mut c = Code::of(&format!("{ind}  {p}={{(("));
                        for (i, q) in params.iter().enumerate() {
                            if i > 0 {
                                c = c.t(", ");
                            }
                            let nm = self.name(q, vsp, &mut from);
                            c = c.c(nm);
                        }
                        self.w.emit(c.t(") => ("), vl);
                        self.region(decls, body, &i4, vl);
                        self.w.emit(Code::of(&format!("{ind}  ))}}")), vl);
                    }
                    let kids: Vec<&Markup> = children.iter().filter(|c| !matches!(&c.kind, MarkupKind::Mview { prop: Some(_), .. })).collect();
                    if kids.is_empty() {
                        self.w.emit(Code::of(&format!("{ind}/>")), line);
                        return;
                    }
                    self.w.emit(Code::of(&format!("{ind}>")), line);
                    for c in kids {
                        self.child(c, &i2);
                    }
                    self.w.emit(Code::of(&format!("{ind}</{tag}>")), line);
                    return;
                }
                if children.is_empty() {
                    self.w.emit(open.t(" />"), line);
                    return;
                }
                self.w.emit(open.t(">"), line);
                for c in children {
                    self.child(c, &i2);
                }
                let close_at = self.src.get(..sp.end as usize).filter(|s| !sp.is_none() && applied.is_none() && s.ends_with(&format!("</{written}>"))).map(|_| sp.end as usize - tag.len() - 1);
                self.w.emit(Code::of(&format!("{ind}</")).at(tag, close_at).t(">"), line);
            }
            MarkupKind::Mif { c, t, t_decls, f, f_decls } => {
                let v = self.expr(c, false, None);
                self.w.emit(Code::of(&format!("{ind}{{")).c(v).t(" ? ("), line);
                self.region(t_decls, t, &i2, line);
                self.w.emit(Code::of(&format!("{ind}) : (")), line);
                self.region(f_decls, f, &i2, line);
                self.w.emit(Code::of(&format!("{ind})}}")), line);
            }
            MarkupKind::Mview { params, decls, body, .. } => {
                // MO-11k: the render prop, as the function the component's types expect
                let mut from = sp.start as usize;
                let mut c = Code::of(&format!("{ind}{{(("));
                for (i, p) in params.iter().enumerate() {
                    if i > 0 {
                        c = c.t(", ");
                    }
                    let nm = self.name(p, sp, &mut from);
                    c = c.c(nm);
                }
                self.w.emit(c.t(") => ("), line);
                self.region(decls, body, &i2, line);
                self.w.emit(Code::of(&format!("{ind}))}}")), line);
            }
            MarkupKind::Mfor { name, xs, decls, body } => {
                let mut from = sp.start as usize;
                let nm = self.name(name, sp, &mut from);
                let v = self.expr(xs, false, None);
                self.w.emit(Code::of(&format!("{ind}{{__.each(")).c(v).t(", (").c(nm).t(") => ("), line);
                self.region(decls, body, &i2, line);
                self.w.emit(Code::of(&format!("{ind}))}}")), line);
            }
            MarkupKind::Loading { on, fallback, decls, body } => {
                if let Some(on) = on {
                    let v = self.expr(on, false, None);
                    self.w.emit(Code::of(&format!("{ind}{{void ")).c(v).t("}"), line);
                }
                self.w.emit(Code::of(&format!("{ind}{{(")), line);
                self.markup(fallback, &i2);
                self.w.emit(Code::of(&format!("{ind})}}{{(")), line);
                self.region(decls, body, &i2, line);
                self.w.emit(Code::of(&format!("{ind})}}")), line);
            }
            MarkupKind::Portal { to, decls, body } => {
                if let Some(to) = to {
                    let v = self.expr(to, false, None);
                    self.w.emit(Code::of(&format!("{ind}{{void ")).c(v).t("}"), line);
                }
                self.w.emit(Code::of(&format!("{ind}{{(")), line);
                self.region(decls, body, &i2, line);
                self.w.emit(Code::of(&format!("{ind})}}")), line);
            }
            MarkupKind::Errored { fallback, decls, body, err_name, classes } => {
                let head = format!("{ind}{{(({}: {}) => (", err_name.as_deref().unwrap_or("__err"), classes.as_ref().map(|c| c.join(" | ")).unwrap_or("Error".into()));
                self.w.emit(Code::of(&head), line);
                self.markup(fallback, &i2);
                self.w.emit(Code::of(&format!("{ind}))(null!)}}{{(")), line);
                self.region(decls, body, &i2, line);
                self.w.emit(Code::of(&format!("{ind})}}")), line);
            }
        }
    }
}

/// A template literal's text: `` ` ``, `\` and `${` escaped.
fn escape_tpl(s: &str) -> String {
    let mut out = String::new();
    let mut it = s.chars().peekable();
    while let Some(c) = it.next() {
        match c {
            '`' | '\\' => {
                out.push('\\');
                out.push(c);
            }
            '$' if it.peek() == Some(&'{') => {
                out.push_str("\\${");
                it.next();
            }
            _ => out.push(c),
        }
    }
    out
}

/// 07 CSS-5: TSRX's class map, as its typecheck projection writes it — each class a `string`.
fn class_map(css: &str) -> String {
    use solidjs_compiler::style::*;
    let r = compile_style(StyleInput { css, location: StyleLocation { filename: "class-map.tsrx", line: 1, column: 19 }, elements: &[], kind: StyleKind::Expression, minify: false });
    let Ok(r) = r else { return "({} as const)".into() };
    if r.class_map.is_empty() {
        return "({} as const)".into();
    }
    let fields: Vec<String> = r.class_map.into_iter().map(|c| format!("{}: \"\" as string", js_str(&c.class_name))).collect();
    format!("({{ {} }} as const)", fields.join(", "))
}

/// MO-10b: a declared result's type as JS has it: a `ref` result, or a `ref` part of a tuple or record, is an accessor.
pub(crate) fn accessor_result(ret: Option<&String>, shape: &crate::ty::Shape) -> String {
    use crate::ty::{Part, Shape};
    let accessor = |t: &str| format!("(() => {})", t);
    let Some(r) = ret else { return "any".into() };
    match shape {
        Shape::Part(Part::Ref) => accessor(r),
        // MO-10b: an `as const` tuple
        _ if r.starts_with("readonly ") && r["readonly ".len()..].trim_start().starts_with('[') => {
            format!("readonly {}", accessor_result(Some(&r["readonly ".len()..].trim_start().to_string()), shape))
        }
        Shape::Items(items) if items.contains(&Part::Ref) && r.starts_with('[') && r.ends_with(']') => {
            let xs = crate::text::split_top(&r[1..r.len() - 1], ",");
            format!("[{}]", xs.iter().enumerate().map(|(i, x)| if items.get(i) == Some(&Part::Ref) { accessor(x.trim()) } else { x.trim().to_string() }).collect::<Vec<_>>().join(", "))
        }
        Shape::Fields(fields) if fields.iter().any(|f| f.1 == Part::Ref) => {
            let Some(crate::ty::Kind::Rec(ms)) = crate::ty::parse(r).map(|t| t.k) else { return r.clone() };
            let member = |m: &crate::ty::Slot| match &m.ty {
                Some(t) if !m.method => format!("{}: {};", m.head, if fields.iter().any(|f| Some(f.0.as_str()) == m.name && f.1 == Part::Ref) { accessor(t.full) } else { t.full.into() }),
                _ => format!("{};", m.text),
            };
            format!("{{ {} }}", ms.iter().map(member).collect::<Vec<_>>().join(" "))
        }
        _ => r.clone(),
    }
}
/// TY-6: the boundary check for a `.d.rx` — its rows as TypeScript types, and the real module's exports assigned to them.
/// A `ref` parameter or result part is an accessor (`() => T`); a component is a function of its declared props; an error
/// class a constructor of an `Error`. Rows TypeScript cannot see (`pure`, `uses`, `pending`, `fails`) are not checked here.
/// Returns the code and, per check, (its line in the code, the declaration's line, the export's name).
pub fn boundary_file(decls: &[JsDecl], module: &str) -> (String, Vec<(usize, usize, String)>) {
    let own: IndexSet<&str> = decls.iter().filter(|d| matches!(d, JsDecl::Type { .. })).map(|d| d.name()).collect();
    let mut out: Vec<String> = vec![format!("import * as __real from {};", serde_json::to_string(module).unwrap_or_default())];
    if !own.contains("View") {
        out.push("type View = import(\"@solidjs/web\").JSX.Element;".into());
    }
    if !own.contains("Component") {
        out.push("type Component<P = any> = (props: P) => View;".into());
    }
    let mut checks = vec![];
    for d in decls {
        if let JsDecl::Type { name, text, line } = d {
            if d.overlay() {
                out.push(format!("import type {{ {name} }} from {}; export type {{ {name} }};", serde_json::to_string(module).unwrap()));
                checks.push((out.len(), *line, name.clone()));
            } else {
                out.push(crate::ty::plain(text));
            }
        }
    }
    let accessor = |t: &str| format!("(() => {})", t);
    let result = accessor_result;
    for d in decls {
        let (name, line, ty) = match d {
            JsDecl::Fn { name, line, params, ptypes, refs, ret, shape, tparams, opts, sigs, .. } => {
                let ps: Vec<String> = params
                    .iter()
                    .enumerate()
                    .map(|(i, n)| {
                        let t = ptypes.get(i).and_then(|t| t.clone()).unwrap_or_else(|| "any".into());
                        // MO-10h: a `signal` parameter is a getter and a setter
                        let t = if sigs.get(i).copied().unwrap_or(false) { format!("import(\"solid-js\").Signal<{}>", t) } else if refs.get(i).copied().unwrap_or(false) { accessor(&t) } else { t };
                        format!("{}{}: {}", n, if opts.get(i).copied().unwrap_or(false) { "?" } else { "" }, t)
                    })
                    .collect();
                (name, *line, format!("{}({}) => {}", tparams.as_deref().unwrap_or(""), ps.join(", "), result(ret.as_deref().map(crate::ty::plain).as_ref(), shape)))
            }
            JsDecl::Comp { name, line, props, .. } => {
                let fs: Vec<String> = props.iter().map(|p| format!("{}{}: {};", p.name, if p.optional { "?" } else { "" }, p.ty.as_deref().unwrap_or("any"))).collect();
                (name, *line, format!("(props: {{ {} }}) => any", fs.join(" ")))
            }
            JsDecl::Error { name, line, .. } => (name, *line, "abstract new (...args: any[]) => Error".into()),
            JsDecl::Value { name, line, ty } => (name, *line, ty.as_deref().map(crate::ty::plain).unwrap_or_else(|| "any".into())),
            JsDecl::Type { .. } | JsDecl::Context { .. } | JsDecl::From { .. } => continue,
        };
        let key = name.replace('.', "$$"); // MO-11q: a member (`Dialog.Trigger`), read as a property of its object
        if d.overlay() {
            // The TS pass compares the explicit positions with *every* call
            // signature. A single function assignment checks only one.
            out.push(format!("export type __decl_{key} = {ty};"));
            out.push(format!("export const __check_{key} = __real.{name};"));
        } else {
            out.push(format!("type __decl_{} = {};", key, ty));
            out.push(format!("const __check_{}: __decl_{} = __real.{};", key, key, name));
        }
        checks.push((out.len(), line, name.clone()));
    }
    (out.join("\n") + "\n", checks)
}

/// MO-11i: a route path under its parent's: `/org/:org` and `/:id` give `/org/:org/:id`; `/` under anything is the parent.
fn join_route_path(parent: &str, child: &str) -> String {
    if parent.is_empty() || parent == "/" {
        return child.to_string();
    }
    if child == "/" || child.is_empty() {
        return parent.to_string();
    }
    format!("{}{}", parent.trim_end_matches('/'), if child.starts_with('/') { child.to_string() } else { format!("/{}", child) })
}

/// MO-8k: a package's declaration that is not beside the package's file (the project's `rx-types/`, a shared `@rx-types`
/// package, a generated `.rx-types/` draft) is projected where TypeScript looks for a package's types when it ships none:
/// `node_modules/@types/<scope>__<name>/<subpath or index>.d.ts`.
pub fn types_path_of(dts: &str) -> Option<String> {
    let stem = dts.strip_suffix(".d.rx")?;
    let (root, spec) = if let Some(i) = stem.find("node_modules/.rx-types/") {
        (&stem[..i], &stem[i + "node_modules/.rx-types/".len()..])
    } else if let Some(i) = stem.find("node_modules/@rx-types/") {
        let rest = &stem[i + "node_modules/@rx-types/".len()..];
        let (m, sub) = rest.split_once('/')?;
        return Some(format!("{}node_modules/@types/{m}/{sub}.d.ts", &stem[..i]));
    } else if stem.starts_with("rx-types/") {
        ("", &stem["rx-types/".len()..])
    } else if let Some(i) = stem.find("/rx-types/") {
        (&stem[..i + 1], &stem[i + "/rx-types/".len()..])
    } else {
        return None;
    };
    let seg: Vec<&str> = spec.split('/').collect();
    let n = if spec.starts_with('@') { 2 } else { 1 };
    if seg.len() < n {
        return None;
    }
    let m = seg[..n].join("/").trim_start_matches('@').replacen('/', "__", 1);
    let sub = if seg.len() > n { seg[n..].join("/") } else { "index".to_string() };
    Some(format!("{root}node_modules/@types/{m}/{sub}.d.ts"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::modules::load_modules;
    use std::collections::HashMap;

    #[test]
    fn imported_hooks_keep_their_local_names() {
        let files = HashMap::from([
            ("app/main.rx", "import { onSettled as after, onFlush as flush } from \"./host.js\"\nexport hooks = { after, flush }"),
            ("app/host.d.rx", "export const onSettled: Function\nexport const onFlush: Function"),
        ]);
        let set = load_modules("app/main.rx", &|p| files.get(p).map(|s| s.to_string())).expect("loads");
        let main = project_entry(&set, None).unwrap();
        assert!(main.code.contains("onSettled as after"), "{}", main.code);
        assert!(main.code.contains("onFlush as flush"), "{}", main.code);
    }

    #[test]
    fn an_entry_default_is_the_apps_main_and_its_component_keeps_its_mappings() {
        let files: HashMap<&str, &str> = [
            ("app/main.rx", "import { Badge } from \"./badge.rx\"\nexport default component App() {\n  source n := 0\n  <Badge n={n} />\n}\n"),
            ("app/badge.rx", "export component Badge(props: { n: number }) {\n  <b>{props.n}</b>\n}\n"),
        ]
        .into_iter()
        .collect();
        let set = load_modules("app/main.rx", &|p| files.get(p).map(|s| s.to_string())).expect("loads");
        let out = project_modules(&set);
        let main = out.iter().find(|p| p.rx == "app/main.rx").unwrap();
        assert!(main.code.ends_with("\ndeclare const __main: __.Main; export default __main;"), "{}", main.code);
        assert_eq!(main.code.matches("export default").count(), 1);
        assert_eq!(main.lines.len(), main.code.lines().count());
        let at = main.code.find("export function App(").unwrap() + "export function ".len();
        let src = files["app/main.rx"].find("App").unwrap();
        assert!(main.mappings.iter().any(|m| m.gen as usize == at && m.src as usize == src && m.len == 3));
        let dep = out.iter().find(|p| p.rx == "app/badge.rx").unwrap();
        assert!(!dep.code.contains("export default"), "{}", dep.code);
        assert!(PRELUDE.contains("export type Main = (app: object) => () => View;"));
    }
}

/// RG-2d: a row list's row fn, declared beside it.
fn row_fn<'d>(ds: &'d [Decl], eq: &Decl) -> Option<&'d Decl> {
    let Decl::Eq { e: Expr { k: ExprKind::Call { f, .. }, .. }, .. } = eq else { return None };
    let ExprKind::Id(g) = &f.k else { return None };
    ds.iter().find(|x| matches!(x, Decl::Fn { name, row: true, .. } if name == g))
}
