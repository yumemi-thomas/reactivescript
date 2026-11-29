//! TY-1 (spec/13), ported from `ref/types/project.ts`: a checked program projected to TSX that TypeScript checks, and that an
//! editor asks for types (TY-1c). The projection is the reference's, text for text (`ref/crate.ts --project` diffs them);
//! what the crate adds is where each piece came from (CP-8): every name, member, literal and written type the projection
//! copies from the `.rx` is a mapping, generated offset to source offset, of text that is the same on both sides.

use crate::ast::*;
use crate::modules::ModuleSet;
use crate::names::{in_prelude, language};
use crate::parse::JsDecl;
use crate::signature::{ExportSig, ModSig};
use indexmap::{IndexMap, IndexSet};
use regex::Regex;
use std::collections::{HashMap, HashSet};
use std::sync::LazyLock;

/// The helpers every projection imports (`__`), and the prelude's names (`len`, `map`, …): `ref/types/project.ts`'s PRELUDE.
pub const PRELUDE: &str = include_str!("prelude.ts");

static ROW_WORDS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^((?:io|pending|lane|fails\([^)]*\))\s+)+").unwrap());
static SOURCE_WORD: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^source\s+").unwrap());
/// MO-10f: a field's row words in a component's props type, after the field's `:` (group 2).
static PROP_ROWS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(:\s*)((?:pending\s+|fails\([^)]*\)\s*)+)").unwrap());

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

/// Text with the mappings of the pieces in it that came from the source, and for each mapping the node of the syntax tree
/// it is the text of (`o`): a name, a literal or a member read is its own node, placed by its span; a declared name, a
/// parameter or a written type is in the text of the declaration, statement or expression that declares it, and not in any
/// node within that one, found there by its text (`Of::found`).
#[derive(Default, Clone)]
struct Code {
    s: String,
    m: Vec<Mapping>,
    o: Vec<Of>,
    r: Vec<Range>,
}
/// The node a mapping is the text of, and whether it was found by its text in that node (`Proj::find`) or placed by a span.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Of {
    pub node: Span,
    pub found: bool,
}
impl Code {
    fn new() -> Self {
        Code::default()
    }
    fn of(s: &str) -> Self {
        Code { s: s.to_string(), m: vec![], o: vec![], r: vec![] }
    }
    /// All of this text was written for `sp`.
    fn from(mut self, sp: Span) -> Self {
        if !sp.is_none() {
            self.r.push(Range { gen: 0, glen: self.s.len() as u32, src: sp.start, len: sp.end - sp.start });
        }
        self
    }
    /// The text but its first `a` and last `b` bytes was written for `sp`: the expression inside the parentheses the
    /// projection puts around it (`(a + b)`, `((x) => y)`), which is the node TypeScript reports on.
    fn inside(mut self, sp: Span, a: usize, b: usize) -> Self {
        if !sp.is_none() && self.s.len() >= a + b {
            self.r.push(Range { gen: a as u32, glen: (self.s.len() - a - b) as u32, src: sp.start, len: sp.end - sp.start });
        }
        self
    }
    /// `text`, written for the `len` bytes at `src` (not the same text: a record's key, quoted).
    fn for_text(mut self, text: &str, src: Option<(usize, usize)>) -> Self {
        if let Some((src, len)) = src {
            self.r.push(Range { gen: self.s.len() as u32, glen: text.len() as u32, src: src as u32, len: len as u32 });
        }
        self.s.push_str(text);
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
        self.o.extend(o.o);
        self.r.extend(o.r.into_iter().map(|r| Range { gen: r.gen + at, ..r }));
        self.s.push_str(&o.s);
    }
    /// `text`, mapped to `src` when it was found there, in the text of the node `of`.
    fn at(self, text: &str, src: Option<usize>, of: Span) -> Self {
        self.at_of(text, src, Of { node: of, found: false })
    }
    /// A name this text already maps (a declared name), written again: mapped onto the same leaf, as a node of its own
    /// (it was found once, in its declaration's text; here it is placed by that leaf).
    fn again(&self) -> Self {
        let mut c = Code::of(&self.s);
        for m in &self.m {
            c.m.push(*m);
            c.o.push(Of { node: Span { start: m.src, end: m.src + m.len }, found: false });
        }
        c
    }
    fn at_of(mut self, text: &str, src: Option<usize>, of: Of) -> Self {
        if let Some(src) = src {
            self.m.push(Mapping { gen: self.s.len() as u32, src: src as u32, len: text.len() as u32 });
            self.o.push(of);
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
    /// for each mapping, the node of the `.rx`'s syntax tree whose text it is (`names_misplaced`)
    pub of: Vec<Of>,
    pub ranges: Vec<Range>,
}

/// A written type, without its row words (`pending T` → `T`, 04 CN-4a) or a context's `source` (RG-7c).
fn type_text(t: &Option<String>) -> Option<String> {
    let t = t.as_ref()?;
    let x = ROW_WORDS.replace(t, "");
    let x = SOURCE_WORD.replace(&x, "");
    let x = crate::parse::js_trim(&x);
    if x.is_empty() {
        None
    } else {
        Some(x.to_string())
    }
}
/// `JSON.stringify` of a literal.
fn j(l: &Lit) -> String {
    match l {
        Lit::BigInt(d) => return format!("{d}n"),
        Lit::Regex(p, f) => return format!("/{p}/{f}"),
        Lit::Num(n) if !n.is_finite() => return "(1 / 0)".into(),
        _ => {}
    }
    if matches!(l, Lit::Undefined) {
        return "undefined".into();
    }
    let mut j = crate::json::Json::new();
    crate::json::lit(&mut j, l);
    j.finish()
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
        let p = &set.programs[path];
        let src = set.sources.get(path).map(|s| s.as_str()).unwrap_or("");
        let mut pr = Proj { w: W::new(), lines: p.lines.clone(), set, path, src, js_stubs: &mut js_stubs, used: IndexSet::new(), declared: HashSet::new(), ref_fns: HashMap::new(), ref_parts: HashMap::new(), views: crate::modules::ViewProps::of(set, &set.programs[path].decls), loose: HashSet::new(), props_of: None, types: crate::modules::types_of(set, path), prelude, written: HashSet::new(), scopes: vec![], held: HashSet::new(), bound: HashSet::new(), nodes: tree_nodes(p) };
        pr.module(p);
        let w = pr.w;
        out.push(Projected { path: projected_path(path), code: w.buf.s, lines: w.lines, rx: path.clone(), mappings: w.buf.m, of: w.buf.o, ranges: w.buf.r });
    }
    for (rx, sig) in &set.signatures {
        out.push(Projected { path: format!("{rx}.d.ts"), code: signature_stub(sig), lines: vec![], rx: rx.strip_suffix(".rx").map(|s| format!("{s}.d.rx")).unwrap_or(rx.clone()), mappings: vec![], of: vec![], ranges: vec![] });
    }
    for (dts, decls) in &set.declarations {
        let path = types_path_of(dts).unwrap_or_else(|| dts.strip_suffix(".d.rx").map(|s| format!("{s}.d.ts")).unwrap_or(dts.clone()));
        out.push(Projected { path, code: declaration_file(decls), lines: vec![], rx: dts.clone(), mappings: vec![], of: vec![], ranges: vec![] });
    }
    for (m, names) in js_stubs {
        let code = names.iter().map(|n| if n == "default" { "declare const __d: any; export default __d;".to_string() } else { format!("export declare const {n}: any;") }).collect::<Vec<_>>().join("\n");
        out.push(Projected { path: m.clone(), code, lines: vec![], rx: m, mappings: vec![], of: vec![], ranges: vec![] });
    }
    out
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

/// The names of a projection against the syntax tree of its `.rx` (CP-8): text that is the same on both sides may still be
/// the wrong occurrence of a name (a parameter's, mapped onto a read of it in the body). A mapping's node is the one it
/// claims to be the text of; the mapping must be inside it, and in no node within it (an expression, a statement, a
/// nested declaration, markup): a declared name, a parameter or a written type is in its declaration's own text, once.
pub struct NameCheck {
    /// the mappings found by their text within a node (a declared name, a parameter, a written type, an import's names)
    pub names: usize,
    /// …of which the node's text holds the same word more than once
    pub ambiguous: usize,
    /// …and its own text too (outside the nodes within it): which of those it is, the order of the declaration says
    pub own_ambiguous: usize,
    pub misplaced: Vec<Mapping>,
}
pub fn names_misplaced(p: &Projected, prog: &Program, src: &str) -> NameCheck {
    let nodes = tree_nodes(prog);
    let mut out = NameCheck { names: 0, ambiguous: 0, own_ambiguous: 0, misplaced: vec![] };
    // a node's own text holds each name it declares once: two of its names on one place are one found twice (a type
    // written twice in a head, `fn f(x: T): T`, mapped both times to the first)
    let mut placed: HashSet<(u32, u32, u32)> = HashSet::new();
    // CP-8a: a found name is in a leaf of its node (`Program::names`), and every own leaf of a node that holds a word the
    // projection found for that node is where one of them was placed (a name put on a later leaf leaves its own unmapped)
    let nodes_ = &nodes;
    let own = |of: Span| prog.names.iter().filter(move |l| of.start <= l.start && l.end <= of.end && !in_child(nodes_, of, l.start, l.end));
    let mut words: HashMap<(u32, u32), Vec<(String, Mapping)>> = HashMap::new();
    for (m, &Of { node: of, found }) in p.mappings.iter().zip(&p.of) {
        let (a, b) = (m.src, m.src + m.len);
        let inside = !of.is_none() && of.start <= a && b <= of.end;
        let in_leaf = !found || own(of).any(|l| l.start <= a && b <= l.end);
        if !inside || !in_leaf || in_child(&nodes, of, a, b) || (found && !placed.insert((of.start, of.end, a))) {
            out.misplaced.push(*m);
        }
        if found && inside {
            words.entry((of.start, of.end)).or_default().push((src.get(a as usize..b as usize).unwrap_or("").to_string(), *m));
        }
        if found {
            out.names += 1;
            let word = src.get(a as usize..b as usize).unwrap_or("");
            if occurrences(of.text(src), word, 0).nth(1).is_some() {
                out.ambiguous += 1;
                if occurrences(of.text(src), word, of.start as usize).filter(|&i| !in_child(&nodes, of, i as u32, (i + word.len()) as u32)).nth(1).is_some() {
                    out.own_ambiguous += 1;
                }
            }
        }
    }
    for ((s, e), ws) in &words {
        let of = Span { start: *s, end: *e };
        // a name is a whole leaf: each own leaf that is the same name is one the projection placed a name on
        for (w, m) in ws.iter().filter(|(_, m)| own(of).any(|l| l.start == m.src && l.end == m.src + m.len)) {
            if let Some(l) = own(of).find(|l| l.text(src) == w && !ws.iter().any(|(_, x)| x.src == l.start)) {
                out.misplaced.push(Mapping { gen: m.gen, src: l.start, len: m.len });
            }
        }
    }
    out
}
/// Every span of a program's syntax tree (`spans::walk`), sorted by start, the longest first.
fn tree_nodes(prog: &Program) -> Vec<Span> {
    let mut nodes: Vec<Span> = vec![];
    crate::spans::walk(prog, &mut |s| {
        if !s.is_none() {
            nodes.push(s)
        }
    });
    nodes.sort_by_key(|s| (s.start, std::cmp::Reverse(s.end)));
    nodes.dedup();
    nodes
}
/// `a..b` overlaps a node within `of` (`nodes` sorted by start, the longest first).
fn in_child(nodes: &[Span], of: Span, a: u32, b: u32) -> bool {
    let i = nodes.partition_point(|s| s.start < of.start);
    nodes[i..].iter().take_while(|s| s.start < b).any(|s| *s != of && s.end <= of.end && a < s.end)
}
/// Where `word` is in `hay`, as a whole word when it is a word, each offset plus `base`.
fn occurrences<'h>(hay: &'h str, word: &'h str, base: usize) -> impl Iterator<Item = usize> + 'h {
    let wordy = word.starts_with(is_word);
    hay.match_indices(word).filter_map(move |(i, _)| {
        let before = hay[..i].chars().next_back();
        let after = hay[i + word.len()..].chars().next();
        (!word.is_empty() && (!wordy || (!before.is_some_and(is_word) && !after.is_some_and(is_word)))).then_some(base + i)
    })
}

/// TY-4c: an `.rx` module read by its signature (MO-9) is typed by the `.d.ts` TypeScript emits from its projection (TY-1c);
/// none is shipped here, so its exports are `any`.
fn signature_stub(sig: &ModSig) -> String {
    sig.exports
        .iter()
        .map(|(n, x)| match x {
            ExportSig::Type(..) => format!("export type {n} = any;"),
            ExportSig::Comp { .. } => format!("export declare function {n}(props: any): any;"),
            // a class is a value and the type of its instances (`errored fallback(e: NotFound)`)
            ExportSig::ErrClass { .. } => format!("export declare const {n}: any;\nexport type {n} = any;"),
            _ => format!("export declare const {n}: any;"),
        })
        .collect::<Vec<_>>()
        .join("\n")
}
/// MO-8: a `.d.rx` as TypeScript's `.d.ts` for the same JS module.
pub(crate) fn declaration_file(decls: &[JsDecl]) -> String {
    let own: IndexSet<&str> = decls.iter().filter(|d| matches!(d, JsDecl::Type { .. })).map(|d| d.name()).collect();
    let mut head: Vec<String> = vec![];
    if decls.iter().any(|d| matches!(d, JsDecl::Comp { .. } | JsDecl::Fn { shape: crate::parse::Shape::Comp, .. })) {
        // MO-11a: a field's types
        if !own.contains("View") {
            head.push("type View = import(\"@solidjs/web/jsx-runtime\").JSX.Element;".into());
        }
        if !own.contains("Component") {
            head.push("type Component<P = any> = (props: P) => View;".into());
        }
    }
    // MO-8d: a generic component's type parameters come before its props, as a generic function's do
    let fn_of = |props: &[crate::parse::JsProp], tparams: &Option<String>, props_type: &Option<String>| -> String { format!("{}(props: {}) => View", tparams.as_deref().unwrap_or(""), props_text(props, props_type, false)) };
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
                JsDecl::Comp { name, props, tparams, props_type, .. } => format!("{}: {};", &name[h.len() + 1..], fn_of(props, tparams, props_type)),
                _ => unreachable!(),
            })
            .collect();
        format!("{{ {} }}", ms.join(" "))
    };
    let comps: HashSet<&str> = decls.iter().filter(|d| matches!(d, JsDecl::Comp { .. })).map(|d| d.name()).collect();
    let objects: Vec<String> = members.keys().filter(|h| !comps.contains(h.as_str())).map(|h| format!("export declare const {h}: {};", object_of(h))).collect();
    // MO-8t: `export fn toaster.show(…)` — a method of a declared value, a member of that value's type; of a declared fn,
    // a function of the namespace TypeScript merges with it
    let sig_of = |d: &JsDecl| -> (String, String, String) {
        let JsDecl::Fn { params, ptypes, ret, tparams, refs, shape, opts, .. } = d else { unreachable!() };
        // MO-10a: a `ref` parameter is an accessor in JS; MO-8e: an optional one is `?`
        let ps = params.iter().enumerate().map(|(i, n)| {
            let o = if opts.get(i).copied().unwrap_or(false) { "?" } else { "" };
            match (refs.get(i).copied().unwrap_or(false), ptypes.get(i).and_then(|t| t.as_ref())) {
                (true, t) => format!("{n}{o}: (() => {})", t.map(String::as_str).unwrap_or("any")),
                (false, Some(t)) => format!("{n}{o}: {t}"),
                (false, None) if !o.is_empty() => format!("{n}?: any"),
                (false, None) => n.clone(),
            }
        });
        (tparams.clone().unwrap_or_default(), ps.collect::<Vec<_>>().join(", "), accessor_result(ret.as_ref(), shape))
    };
    let mut methods: HashMap<&str, Vec<&JsDecl>> = HashMap::new();
    for d in decls {
        if let JsDecl::Fn { name, .. } = d {
            if let Some((h, _)) = name.split_once('.') {
                methods.entry(h).or_default().push(d);
            }
        }
    }
    let methods_of = |h: &str| -> &[&JsDecl] { methods.get(h).map_or(&[], Vec::as_slice) };
    head.into_iter()
        .chain(objects)
        .chain(decls.iter().filter(|d| !matches!(d, JsDecl::Context { .. } | JsDecl::Import { .. } | JsDecl::Host { .. }) && !matches!(d, JsDecl::Comp { name, .. } | JsDecl::Fn { name, .. } if name.contains('.'))).map(|d| match d {
            // MO-8u: the row named `default` is the module's default export — a word TypeScript does not take as a name
            JsDecl::Comp { name, props, tparams, props_type, .. } if name == "default" => format!("declare function __default{}(props: {}): View;\nexport default __default;", tparams.as_deref().unwrap_or(""), props_text(props, props_type, false)),
            JsDecl::Value { name, ty, .. } if name == "default" => format!("declare const __default: {};\nexport default __default;", ty.as_deref().unwrap_or("any")),
            JsDecl::Fn { name, .. } if name == "default" => {
                let (tp, ps, ret) = sig_of(d);
                format!("declare function __default{tp}({ps}): {ret};\nexport default __default;")
            }
            JsDecl::Comp { name, props, tparams, props_type, .. } if members.contains_key(name) => format!("export declare const {name}: ({}) & {};", fn_of(props, tparams, props_type), object_of(name)),
            JsDecl::Comp { name, props, tparams, props_type, .. } => format!("export declare function {name}{}(props: {}): View;", tparams.as_deref().unwrap_or(""), props_text(props, props_type, false)),
            JsDecl::Type { text, .. } => format!("export {text}"),
            JsDecl::Error { name, .. } => format!("export declare class {name}$ extends Error {{}}\nexport declare const {name}: (message?: string) => {name}$;\nexport type {name} = {name}$;"),
            JsDecl::Fn { name, .. } => {
                let (tp, ps, ret) = sig_of(d);
                let ms = methods_of(name);
                let ns = if ms.is_empty() { String::new() } else { format!("\nexport declare namespace {name} {{ {} }}", ms.iter().map(|m| { let (tp, ps, ret) = sig_of(m); format!("function {}{tp}({ps}): {ret};", &m.name()[name.len() + 1..]) }).collect::<Vec<_>>().join(" ")) };
                format!("export declare function {name}{tp}({ps}): {ret};{ns}")
            }
            JsDecl::Context { .. } | JsDecl::Import { .. } | JsDecl::Host { .. } => unreachable!(), // MO-12a, MO-14: filtered above
            JsDecl::Value { name, ty, .. } => {
                // MO-8g; MO-8t: with the methods its declaration gives rows
                let ms = methods_of(name);
                if ms.is_empty() {
                    format!("export declare const {name}: {};", ty.as_deref().unwrap_or("any"))
                } else {
                    let obj = ms.iter().map(|m| { let (tp, ps, ret) = sig_of(m); format!("{}: {tp}({ps}) => {ret};", &m.name()[name.len() + 1..]) }).collect::<Vec<_>>().join(" ");
                    match ty.as_deref() {
                        Some(t) => format!("export declare const {name}: ({t}) & {{ {obj} }};"),
                        None => format!("export declare const {name}: {{ {obj} }};"),
                    }
                }
            }
        }))
        .collect::<Vec<_>>()
        .join("\n")
        + "\n"
}

/// TY-2a: the names a closure binds — its parameters, its `let`s and loop names, a `catch`'s, a nested arrow's.
fn bound_in(params: &[String], ss: &[Stmt]) -> HashSet<String> {
    fn walk(n: Node, out: &mut HashSet<String>) {
        match n {
            Node::S(Stmt { k: StmtKind::Let { name, .. } | StmtKind::For { name, .. }, .. }) => {
                out.insert(name.clone());
            }
            Node::S(Stmt { k: StmtKind::Try { catch_name: Some(name), .. }, .. }) => {
                out.insert(name.clone());
            }
            Node::E(Expr { k: ExprKind::Fn { params, .. }, .. }) => out.extend(params.iter().cloned()),
            _ => {}
        }
        children(n, true).into_iter().for_each(|c| walk(c, out));
    }
    let mut out: HashSet<String> = params.iter().cloned().collect();
    ss.iter().for_each(|s| walk(Node::S(s), &mut out));
    out
}
/// TY-2a: every name statements read.
fn ids_in(ss: &[Stmt]) -> HashSet<String> {
    fn walk(n: Node, out: &mut HashSet<String>) {
        if let Node::E(Expr { k: ExprKind::Id(name), .. }) = n {
            out.insert(name.clone());
        }
        children(n, true).into_iter().for_each(|c| walk(c, out));
    }
    let mut out = HashSet::new();
    ss.iter().for_each(|s| walk(Node::S(s), &mut out));
    out
}
/// An `await` anywhere in them, closures included.
fn has_await(ss: &[Stmt]) -> bool {
    ss.iter().any(|s| crate::ast::has_await(Node::S(s)))
}
/// The names an expression reads, in the order the reference's walk meets them; a `pre` reads the previous instant, so
/// nothing under it orders.
fn free_ids(e: &Expr) -> IndexSet<String> {
    fn go(n: Node, out: &mut IndexSet<String>) {
        match n {
            Node::E(Expr { k: ExprKind::Id(name), .. }) => {
                out.insert(name.clone());
            }
            Node::E(Expr { k: ExprKind::Pre { .. }, .. }) => return,
            _ => {}
        }
        children(n, true).into_iter().for_each(|c| go(c, out));
    }
    let mut out = IndexSet::new();
    go(Node::E(e), &mut out);
    out
}
/// The sources a block's declarations write plainly (no path, not a context's): what has an alias of its declared type.
fn written_in(n: Node, out: &mut HashSet<String>) {
    if let Node::S(Stmt { k: StmtKind::Write { target, .. } | StmtKind::Optimistic { target, .. }, .. }) = n {
        if target.path.is_empty() && !target.is_ctx() {
            out.insert(target.name.clone());
        }
    }
    children(n, true).into_iter().for_each(|c| written_in(c, out));
}
/// TY-2a: every name read in a closure that runs later — a handler, an action (declared, or a block), a statement-bodied
/// arrow (a superset: what is bound there is left in).
fn held_in(n: Node, inside: bool, out: &mut HashSet<String>) {
    match n {
        Node::E(Expr { k: ExprKind::Id(name), .. }) if inside => {
            out.insert(name.clone());
        }
        Node::M(Markup { kind: MarkupKind::El { attrs, children: kids, .. }, .. }) => {
            for a in attrs {
                held_in(Node::E(&a.e), inside || is_handler(&a.name), out);
            }
            kids.iter().for_each(|m| held_in(Node::M(m), inside, out));
            return;
        }
        _ => {}
    }
    let later = matches!(n, Node::E(Expr { k: ExprKind::Fn { stmts: Some(_), .. }, .. }) | Node::S(Stmt { k: StmtKind::Action(_), .. }) | Node::D(Decl::Action { .. }));
    children(n, true).into_iter().for_each(|c| held_in(c, inside || later, out));
}

struct Proj<'a> {
    w: W,
    /// the module's lines: a TSX line's `.rx` line is computed from the span of what it projects (rsvelte P4)
    lines: std::sync::Arc<LineIndex>,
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
    ref_parts: HashMap<String, crate::parse::Shape>,
    /// MO-11t: the props of the JS components this module imports that take a view
    views: crate::modules::ViewProps,
    /// RG-4c: what the component shows as a view that may be plain content, or nothing
    loose: HashSet<String>,
    /// the props of the component being projected: their name, and their type with its aliases read
    props_of: Option<(String, String)>,
    types: crate::modules::Types,
    prelude: Option<&'a str>,
    /// the sources the module writes, and per block being projected the sources and the other names it declares
    written: HashSet<String>,
    scopes: Vec<(HashSet<String>, HashSet<String>, HashSet<String>)>,
    /// every node of the module's syntax tree with a span (`tree_nodes`)
    nodes: Vec<Span>,
    /// TY-2a: the names read in a closure that runs later (a handler, an action), and those the closure being projected
    /// binds itself (its parameters, its locals, anywhere in it)
    held: HashSet<String>,
    bound: HashSet<String>,
}

impl Proj<'_> {
    // ---- where a name or a written type is, in the source ----
    /// The first whole-word `word` at or after `from` in a leaf of the node `within` (CP-8a, `Program::names`: where the
    /// parser read a declared name, a parameter, a written type, a target, an import's name or path, a record's key) that
    /// is its own — in no expression, statement, declaration or markup within it (a parameter is not the body's read of
    /// it). A name is its leaf; a written type's text with its row words dropped is found in its leaf, in the order the
    /// pieces are written. `names_misplaced` checks each mapping so made.
    fn find(&self, word: &str, within: Span, from: usize) -> Option<usize> {
        if within.is_none() || word.is_empty() {
            return None;
        }
        let a = (within.start as usize).max(from);
        let leaves = &self.set.programs.get(self.path)?.names;
        let lo = leaves.partition_point(|s| s.start < within.start);
        leaves[lo..].iter().take_while(|s| s.start < within.end).filter(|s| s.end <= within.end && s.end as usize > a && !in_child(&self.nodes, within, s.start, s.end)).find_map(|s| {
            let b = (s.start as usize).max(a);
            occurrences(self.src.get(b..s.end as usize)?, word, b).next()
        })
    }
    /// `word` as found in `within` from `*from` on, mapped; `*from` moves past it.
    fn name(&self, word: &str, within: Span, from: &mut usize) -> Code {
        let at = self.find(word, within, *from);
        if let Some(a) = at {
            *from = a + word.len();
        }
        Code::new().at_of(word, at, Of { node: within, found: true })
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
    /// `n` or `n: T` for a parameter list of names and their written types (no row words to drop).
    fn params(&self, params: &[String], ptypes: &[Option<String>], required: Option<usize>, within: Span, from: &mut usize) -> Code {
        let ps = params
            .iter()
            .enumerate()
            .map(|(i, n)| {
                let c = self.name(n, within, from);
                // AC-1f: a parameter an action's call may leave out
                let c = if required.is_some_and(|r| i >= r) { c.t("?") } else { c };
                match ptypes.get(i).and_then(|t| t.as_ref()) {
                    Some(t) => c.t(": ").c(self.ty(t, within, from)),
                    None => c,
                }
            })
            .collect();
        Code::join(ps, ", ")
    }

    /// The line a declaration starts on.
    fn dline(&self, d: &Decl) -> usize {
        d.line(&self.lines)
    }
    /// The line markup starts on, where it has one.
    fn mline(&self, m: &Markup) -> Option<usize> {
        m.line(&self.lines)
    }
    fn module(&mut self, p: &Program) {
        let saved = std::mem::replace(&mut self.w, W::new());
        self.decls(&p.decls, "", true);
        if !p.view.is_empty() {
            self.w.emit(Code::of("export const __view = ("), self.mline(&p.view[0]).unwrap_or(1));
            self.markup(&p.view, "  ");
            self.w.emit(Code::of(");"), self.mline(&p.view[p.view.len() - 1]).unwrap_or(1));
        }
        if let Some(d) = p.decls.iter().find(|d| matches!(d, Decl::Component { is_default: true, .. })) {
            // CP-4a: what JS imports from an entry
            self.w.emit(Code::of("declare const __main: __.Main; export default __main;"), self.dline(d));
        }
        let body = std::mem::replace(&mut self.w, saved);
        let prelude: Vec<String> = self.used.iter().cloned().collect();
        let types: Vec<&str> = ["View", "Panic"].into_iter().filter(|n| !self.declared.contains(*n)).collect();
        let rel = self.prelude.map(|p| p.to_string()).unwrap_or_else(|| self.rel("__prelude.ts"));
        let mut head = format!("import * as __ from \"{rel}\"; import type {{ {} }} from \"{rel}\";", types.join(", "));
        if !prelude.is_empty() {
            head += &format!(" import {{ {} }} from \"{rel}\";", prelude.join(", "));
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
    /// A write names the alias of its source's type when the nearest block that declares its name declares a source.
    fn aliased(&self, name: &str) -> bool {
        for (src, other, _) in self.scopes.iter().rev() {
            if src.contains(name) {
                return true;
            }
            if other.contains(name) {
                return false;
            }
        }
        false
    }
    /// TY-2a: a read of `name` in a closure that runs later is of a source or an equation (the nearest block that declares
    /// the name declares one), whose type alias the closure reads it by.
    fn held_slot(&self, name: &str) -> bool {
        for (_, other, slots) in self.scopes.iter().rev() {
            if slots.contains(name) {
                return true;
            }
            if other.contains(name) {
                return false;
            }
        }
        false
    }
    /// TY-2a: after a statement that awaits, a handler or an action reads a source or an equation as it is then, not as
    /// the view branch around it (or a check before the `await`) narrowed it: the branch may no longer hold. The rest of
    /// the statements are a block that binds each slot it reads again, to a value of the slot's declared type (`{ const
    /// detail = __.now<__w_detail>(); …`). What the closure binds itself is its own. Sorted, as `ref/types/project.ts`.
    fn shadows(&self, rest: &[Stmt]) -> Vec<String> {
        let inner = bound_in(&[], rest);
        let mut out: Vec<String> = ids_in(rest).into_iter().filter(|n| !self.bound.contains(n) && !inner.contains(n) && self.held_slot(n)).collect();
        out.sort();
        out.iter().map(|n| format!("const {n} = __.now<__w_{n}>();")).collect()
    }
    /// A write is typed by what its source was declared to hold, not by what an `if` around it narrowed a read of it to
    /// (`if (a) { a := undefined }`): a source the module writes has an alias of its type beside it, `type __w_a = typeof
    /// a`, which a type query at the write would not be (it narrows as a read does).
    fn decls(&mut self, ds: &[Decl], ind: &str, top: bool) {
        if top {
            for d in ds {
                written_in(Node::D(d), &mut self.written);
                held_in(Node::D(d), false, &mut self.held);
            }
        }
        let src = ds.iter().filter_map(|d| match d {
            Decl::Source { name, .. } if self.written.contains(name) => Some(name.clone()),
            _ => None,
        });
        let other = ds.iter().flat_map(|d| match d {
            Decl::Source { .. } => vec![],
            Decl::Import { names, .. } => names.iter().map(|n| n.alias.clone()).collect(),
            _ => d.name().map(|n| vec![n.to_string()]).unwrap_or_default(),
        });
        let slots = ds.iter().filter_map(|d| match d {
            Decl::Source { name, .. } | Decl::Eq { name, .. } if self.held.contains(name) => Some(name.clone()),
            _ => None,
        });
        // (the block's: its view and its tail are in it too — who calls this ends it, `self.scopes.pop()`)
        self.scopes.push((src.collect(), other.collect(), slots.collect()));
        self.decls_in(ds, ind, top);
    }
    fn decls_in(&mut self, ds: &[Decl], ind: &str, top: bool) {
        let ex = |d: &Decl| if top && d.exported() { "export " } else { "" };
        // what the module binds at its top; a nested name shadows the prelude's where it stands
        for d in ds.iter().filter(|_| top) {
            if let Some(n) = d.name() {
                self.declared.insert(n.to_string());
            }
            if let Decl::Import { names, .. } = d {
                self.declared.extend(names.iter().map(|n| n.alias.clone()));
            }
        }
        for d in ds {
            let sp = d.span();
            let mut at = sp.start as usize;
            match d {
                Decl::Import { .. } => self.import_decl(d, ind),
                Decl::TypeDecl { text, .. } => {
                    let c = Code::of(ind).t(ex(d)).c(self.name(text, sp, &mut at));
                    self.w.emit(c, self.dline(d));
                }
                Decl::Error { name, params, ptypes, msg, .. } => {
                    let fields = params.iter().enumerate().map(|(i, n)| format!("declare {n}: {};", ptypes.get(i).and_then(|t| t.as_deref()).unwrap_or("any"))).collect::<Vec<_>>().join(" ");
                    let nm = self.name(name, sp, &mut at);
                    let ps = self.params(params, ptypes, None, sp, &mut at);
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
                    self.w.emit(c, self.dline(d));
                }
                Decl::Context { name, ty, dflt, .. } => {
                    let nm = self.name(name, sp, &mut at);
                    let t = match type_text(ty) {
                        Some(x) => self.ty(&x, sp, &mut at),
                        None => Code::of("any"),
                    };
                    let dv = dflt.as_ref().map(|e| Code::of("() => ").c(self.expr(e, false, None))).unwrap_or_default();   // read where a part asks for it
                    let c = Code::of(ind).t(ex(d)).t("const ").c(nm).t(" = __.ctx<").c(t).t(">(").c(dv).t(");");
                    self.w.emit(c, self.dline(d));
                }
                _ => {}
            }
        }
        for d in ds {
            let sp = d.span();
            let mut at = sp.start as usize;
            match d {
                Decl::Fn { name, params, decls, tail, ret, tparams, .. } => {
                    let nm = self.name(name, sp, &mut at);
                    let nm = match tparams {
                        Some(t) => nm.c(self.ty(t, sp, &mut at)),
                        None => nm,
                    };
                    let ps = Code::join(
                        params
                            .iter()
                            .map(|p| {
                                let n = self.name(&p.name, sp, &mut at).t(if p.opt { "?" } else { "" });
                                n.c(self.ann(&p.ty, sp, &mut at))
                            })
                            .collect(),
                        ", ",
                    );
                    let r = self.ann(ret, sp, &mut at);
                    let head = Code::of(ind).t(ex(d)).t("function ").c(nm).t("(").c(ps).t(")").c(r);
                    if decls.is_empty() {
                        let t = self.expr(tail, false, None);
                        self.w.emit(head.t(" { return ").c(t).t("; }"), self.dline(d));
                        continue;
                    }
                    self.w.emit(head.t(" {"), self.dline(d));
                    self.decls(decls, &format!("{ind}  "), false);
                    let t = self.expr(tail, false, None);
                    self.w.emit(Code::of(&format!("{ind}  return ")).c(t).t(&format!(";\n{ind}}}")), self.dline(d));
                    self.scopes.pop();
                }
                Decl::Component { name, props, decls, view, props_type, no_props, tparams, .. } => {
                    let nm = self.name(name, sp, &mut at);
                    let nm = match tparams {
                        Some(t) => nm.c(self.ty(t, sp, &mut at)),
                        None => nm,
                    };
                    // TY-3d (2026-11-24): `component C()` declares no props, and takes none — a function of nothing
                    if *no_props {
                        self.w.emit(Code::of(ind).t(ex(d)).t("function ").c(nm).t("() {"), self.dline(d));
                        self.decls(decls, &format!("{ind}  "), false);
                        self.w.emit(Code::of(&format!("{ind}  return (")), self.dline(d));
                        self.markup(view, &format!("{ind}    "));
                        self.w.emit(Code::of(&format!("{ind}  );\n{ind}}}")), self.dline(d));
                        self.scopes.pop();
                        continue;
                    }
                    let pn = self.name(props, sp, &mut at);
                    let pt = match props_type {
                        // MO-10f: a field's row words (`data: pending fails(Error) T`) are `.rx`'s, not TypeScript's: the
                        // type is written without them, each piece between them mapped where it is
                        Some(t) => {
                            let mut c = Code::of(": ");
                            let mut last = 0;
                            for m in PROP_ROWS.captures_iter(t) {
                                let words = m.get(2).unwrap();
                                c = c.c(self.ty(&t[last..words.start()], sp, &mut at));
                                last = words.end();
                            }
                            c.c(self.ty(&t[last..], sp, &mut at))
                        }
                        None => Code::of(": any"),
                    };
                    self.w.emit(Code::of(ind).t(ex(d)).t("function ").c(nm).t("(").c(pn).c(pt).t(") {"), self.dline(d));
                    let shown = crate::modules::shown(props, props_type.as_deref(), decls, view, &self.types, tparams.as_deref());
                    let was = std::mem::replace(&mut self.loose, shown.iter().filter(|(_, v)| v.mixed || v.optional).map(|(f, _)| format!("{props}.{f}")).collect());
                    let was_props = std::mem::replace(&mut self.props_of, props_type.as_deref().map(|t| (props.clone(), crate::modules::expand_type(t, &crate::modules::without(&self.types, tparams.as_deref()), 0))));
                    self.decls(decls, &format!("{ind}  "), false);
                    self.w.emit(Code::of(&format!("{ind}  return (")), self.dline(d));
                    self.markup(view, &format!("{ind}    "));
                    self.w.emit(Code::of(&format!("{ind}  );\n{ind}}}")), self.dline(d));
                    self.scopes.pop();
                    self.loose = was;
                    self.props_of = was_props;
                }
                Decl::Action { name, params, ptypes, body, .. } | Decl::Server { name, params, ptypes, body, .. } => {
                    let nm = self.name(name, sp, &mut at);
                    let required = match d {
                        Decl::Action { required, .. } => *required,
                        _ => None,
                    };
                    let ps = self.params(params, ptypes, required, sp, &mut at);
                    let r = match d {
                        Decl::Server { ret: Some(r), .. } => Code::of(": Promise<").c(self.ty(r, sp, &mut at)).t(">"),
                        Decl::Action { ret: Some(r), .. } => Code::of(": ").c(self.ty(r, sp, &mut at)), // AC-1i: answers at the call
                        _ => Code::new(),
                    };
                    let kw = if matches!(d, Decl::Action { ret: Some(_), .. }) { "function " } else { "async function " };
                    self.w.emit(Code::of(ind).t(ex(d)).t(kw).c(nm).t("(").c(ps).t(")").c(r).t(" {"), self.dline(d));
                    let was = std::mem::replace(&mut self.bound, bound_in(params, body));
                    self.stmts(body, &format!("{ind}  "));
                    self.bound = was;
                    self.w.emit(Code::of(&format!("{ind}}}")), self.dline(d));
                    if matches!(d, Decl::Server { .. }) {
                        // SF-6a, statically where the types are known
                        self.w.emit(Code::of(&format!("{ind}__.wire({name}, true);")), self.dline(d));
                    }
                }
                _ => {}
            }
        }
        for d in self.order(ds) {
            let sp = d.span();
            let mut at = sp.start as usize;
            match d {
                Decl::Source { name, init, ty, .. } => {
                    let nm = self.name(name, sp, &mut at);
                    let a = self.ann(ty, sp, &mut at);
                    let v = match type_text(ty) {
                        Some(t) => Code::of(&format!("__.typed<{t}>(")).c(self.expr(init, false, None)).t(")"),
                        None => Code::of("__.src(").c(self.expr(init, false, None)).t(")"),
                    };
                    let alias = if self.written.contains(name) || self.held.contains(name) { Code::of(&format!(" type __w_{name} = typeof ")).c(nm.again()).t(";") } else { Code::new() };
                    self.w.emit(Code::of(ind).t(ex(d)).t("const ").c(nm).c(a).t(" = ").c(v).t(";").from(sp).c(alias), self.dline(d));
                }
                Decl::Eq { name, e, ty, .. } => {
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
                    if let Some(sh @ (crate::parse::Shape::Items(_) | crate::parse::Shape::Fields(_))) = &x {
                        self.ref_parts.insert(name.clone(), sh.clone());
                    }
                    let whole = matches!(x, Some(crate::parse::Shape::Part(crate::parse::Part::Ref)));
                    let v = Code::of("__.eq(").c(self.expr(e, false, Some(name))).t(if whole { "(), true)" } else { ", true)" });   // R-1: no promise without `await`
                    let alias = if self.held.contains(name) { Code::of(&format!(" type __w_{name} = typeof ")).c(nm.again()).t(";") } else { Code::new() };
                    self.w.emit(Code::of(ind).t(ex(d)).t("const ").c(nm).c(a).t(" = ").c(v).t(";").from(sp).c(alias), self.dline(d));
                }
                Decl::Provide { name, e, .. } => {
                    let nm = self.name(name, sp, &mut at);
                    let v = self.expr(e, false, None);
                    // RG-4c: a view the component may not have been given is provided as it is — the context then holds none,
                    // and what shows it shows nothing (`item?: (o) => View`, `provide item = props.item`)
                    let optional = match (&e.k, &self.props_of) {
                        (ExprKind::Member { o, p, .. }, Some((props, ty))) if matches!(&o.k, ExprKind::Id(n) if n == props) => {
                            crate::modules::field_type(ty, p).is_some_and(|(t, opt)| opt && matches!(crate::modules::view_type(t.trim()), Some((false, _))))
                        }
                        _ => false,
                    };
                    self.w.emit(Code::of(&format!("{ind}__.provide{}(", if optional { "Or" } else { "" })).c(nm).t(", ").c(v).t(");"), self.dline(d));
                }
                _ => {}
            }
        }
        for d in ds {
            if let Decl::Effect { inputs, body, .. } = d {
                self.w.emit(Code::of(&format!("{ind}__.effect(() => {{")), self.dline(d));
                for (i, e) in inputs.iter().enumerate() {
                    let v = self.expr(e, false, None);
                    self.w.emit(Code::of(&format!("{ind}  const ${i} = ")).c(v).t(";"), self.dline(d));
                }
                self.stmts(body, &format!("{ind}  "));
                self.w.emit(Code::of(&format!("{ind}}});")), self.dline(d));
            }
        }
    }

    fn import_decl(&mut self, d: &Decl, ind: &str) {
        let Decl::Import { names, from, resolved, declared, reexport, .. } = d else { return };
        let sp = d.span();
        // the prelude's own (`import { log } from "./prelude"`)
        for n in names.iter().filter(|n| in_prelude(d, &n.name, self.set.conformance)) {
            self.used.insert(if n.name == n.alias { n.name.clone() } else { format!("{} as {}", n.name, n.alias) });
        }
        let mut rest: Vec<&ImportName> = names.iter().filter(|n| !in_prelude(d, &n.name, self.set.conformance)).collect();
        if rest.is_empty() {
            return;
        }
        // MO-6g: a name the import cannot give is a stand-in, `any` to TypeScript (the mistake is the checker's to say, once,
        // at the import: TS2307, TS2614, TS2724 were said beside it); an import left with no name is not written
        let gone = self.standins(d, &rest);
        if !gone.is_empty() {
            let mut at = sp.start as usize;
            for n in rest.iter().filter(|n| gone.contains(&n.name)) {
                let c = Code::of(ind).t("declare const ").c(self.name(&n.alias, sp, &mut at)).t(": any;");
                self.w.emit(c, self.dline(d));
            }
            rest.retain(|n| !gone.contains(&n.name));
            if rest.is_empty() {
                return;
            }
        }
        if let Some(dp) = declared {
            for n in &rest {
                let x = self.set.declarations.get(dp).and_then(|ds| ds.iter().find(|y| matches!(y, JsDecl::Fn { name, .. } if *name == n.name)));
                if let Some(x @ JsDecl::Fn { refs, shape, .. }) = x {
                    if refs.iter().any(|r| *r) || shape.has_ref() {
                        self.ref_fns.insert(n.alias.clone(), x.clone());
                    }
                }
            }
        }
        if resolved.is_none() && declared.is_none() {
            // a JS module with no declaration: `any`
            let key = self.mod_path(from) + ".ts";
            let s = self.js_stubs.entry(key).or_default();
            for n in &rest {
                s.insert(n.name.clone());
            }
        }
        let mut at = sp.start as usize;
        // MO-6e: a name the module also imports to use it (`import { A }` beside `export { A }`) is bound by that import
        let plain: HashSet<String> = if *reexport {
            self.set.programs.get(self.path).map(|p| p.decls.iter().flat_map(|x| match x { Decl::Import { names, reexport: false, .. } => names.iter().map(|n| n.alias.clone()).collect::<Vec<_>>(), _ => vec![] }).collect()).unwrap_or_default()
        } else {
            HashSet::new()
        };
        let mine: Vec<&ImportName> = rest.iter().copied().filter(|n| !plain.contains(&n.alias)).collect();
        let def = mine.iter().find(|n| n.name == "default").map(|n| self.name(&n.alias, sp, &mut at));
        let parts: Vec<Code> = mine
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
        // MO-6e: a re-export's names again, each onto the leaf its import maps it to
        let again_parts: Vec<Code> = parts.iter().map(Code::again).collect();
        let mut c = Code::of(ind).t("import ");
        let has_parts = !parts.is_empty();
        if let Some(def) = def {
            c = c.c(def).t(if has_parts { ", " } else { "" });
        }
        if has_parts {
            c = c.t("{ ").c(Code::join(parts, ", ")).t(" }");
        }
        // MO-13d: an import whose declaration is a printed signature is typed as the .rx module the signature stands for
        // (TY-4c: `x.rx.d.ts`, beside it), so its specifier is that module's, and maps nowhere
        // MO-6e: a package's entry, as TypeScript reads it
        let again = reexport.then(|| {
            // the names `mine` holds are mapped; one a plain import binds as well is written as it is
            let mine_names: HashSet<&str> = mine.iter().map(|n| n.alias.as_str()).collect();
            let mut ap = again_parts.into_iter();
            let xs: Vec<Code> = rest.iter().map(|n| {
                if mine_names.contains(n.alias.as_str()) && n.name != "default" { ap.next().unwrap_or_default() } else if n.name == n.alias { Code::of(&n.name) } else { Code::of(&format!("{} as {}", n.name, n.alias)) }
            }).collect();
            Code::of(&format!("{ind}export {{ ")).c(Code::join(xs, ", ")).t(" } from ")
        });
        let bound = !mine.is_empty();
        if let (Some(r), false) = (resolved, crate::modules::is_rx(from)) {
            let spec = js_str(&crate::modules::relative_module(&self.path, r));
            c = c.t(" from ").t(&spec).t(";");
            if bound {
                self.w.emit(c, self.dline(d));
            }
            if let Some(a) = again {
                self.w.emit(a.t(&spec).t(";"), self.dline(d));
            }
            return;
        }
        let q = js_str(from);
        let fa = self.find(&q[1..q.len() - 1], sp, at).map(|a| a - 1).filter(|a| self.src[*a..].starts_with(&q));
        c = c.t(" from ").at(&q, fa, sp).t(";");
        if bound {
            self.w.emit(c, self.dline(d));
        }
        if let Some(a) = again {
            self.w.emit(a.t(&q).t(";"), self.dline(d));
        }
    }
    /// MO-6g: the names of an import that it cannot give — from `""`, from an `.rx` module that is not there or does not
    /// parse (an editor's load, CP-8e), or that the module (or a JS module's declaration) does not export.
    fn standins(&self, d: &Decl, names: &[&ImportName]) -> HashSet<String> {
        let Decl::Import { from, resolved, declared, .. } = d else { return HashSet::new() };
        let all = || names.iter().map(|n| n.name.clone()).collect();
        if from.is_empty() {
            return all();
        }
        let given: HashSet<String> = if let Some(r) = resolved.as_ref().filter(|_| crate::modules::is_rx(from)) {
            if self.set.parse_errors.iter().any(|e| e.2.as_deref() == Some(r.as_str())) {
                return all();
            }
            if let Some(p) = self.set.programs.get(r) {
                p.decls
                    .iter()
                    .flat_map(|x| match x {
                        Decl::Import { names, reexport: true, .. } => names.iter().map(|n| n.alias.clone()).collect::<Vec<_>>(),
                        Decl::Component { is_default: true, name, .. } => vec!["default".to_string(), name.clone()],
                        _ if x.exported() => x.name().into_iter().map(String::from).collect(),
                        _ => vec![],
                    })
                    .collect()
            } else if let Some(sig) = self.set.signatures.get(r) {
                sig.exports.keys().cloned().collect()
            } else {
                return all();
            }
        } else if let Some(ds) = declared.as_ref().filter(|dp| !crate::parse::is_generated(dp)).and_then(|dp| self.set.declarations.get(dp)) {
            // (MO-8l: a name a generated draft has no row for is an undeclared import, `any` already — not a missing one)
            names.iter().filter(|n| ds.iter().any(|y| y.name() == n.name || y.name().starts_with(&format!("{}.", n.name)))).map(|n| n.name.clone()).collect()
        } else {
            return HashSet::new();
        };
        names.iter().filter(|n| !given.contains(&n.name)).map(|n| n.name.clone()).collect()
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
        fn visit<'d>(i: usize, vals: &[&'d Decl], by_name: &IndexMap<&str, usize>, done: &mut Vec<bool>, busy: &mut Vec<bool>, out: &mut Vec<&'d Decl>) {
            if done[i] || busy[i] {
                return;
            }
            busy[i] = true;
            let e = match vals[i] {
                Decl::Eq { e, .. } | Decl::Provide { e, .. } => e,
                Decl::Source { init, .. } => init,
                _ => unreachable!(),
            };
            for n in free_ids(e) {
                if let Some(&t) = by_name.get(n.as_str()) {
                    if t != i {
                        visit(t, vals, by_name, done, busy, out);
                    }
                }
            }
            busy[i] = false;
            done[i] = true;
            out.push(vals[i]);
        }
        let (mut done, mut busy, mut out) = (vec![false; vals.len()], vec![false; vals.len()], vec![]);
        for i in 0..vals.len() {
            visit(i, &vals, &by_name, &mut done, &mut busy, &mut out);
        }
        out
    }

    // ---- imperative scope ----
    fn stmts(&mut self, ss: &[Stmt], ind: &str) {
        // TY-2a: the statements after one that awaits, in a block of their own (`shadows`)
        let Some(k) = ss.iter().position(|s| has_await(std::slice::from_ref(s))).filter(|k| k + 1 < ss.len()) else { return self.stmts_plain(ss, ind) };
        self.stmts_plain(&ss[..=k], ind);
        let sh = self.shadows(&ss[k + 1..]);
        if sh.is_empty() {
            return self.stmts(&ss[k + 1..], ind);
        }
        self.w.emit(Code::of(&format!("{ind}{{ {}", sh.join(" "))), 0);
        self.stmts(&ss[k + 1..], &format!("{ind}  "));
        self.w.emit(Code::of(&format!("{ind}}}")), 0);
    }
    fn stmts_plain(&mut self, ss: &[Stmt], ind: &str) {
        for s in ss {
            let sp = s.span;
            let mut at = sp.start as usize;
            match &s.k {
                StmtKind::Let { name, e, ty } => {
                    let nm = self.name(name, sp, &mut at);
                    let a = self.ann(ty, sp, &mut at);
                    let v = self.expr(e, true, None);
                    self.w.emit(Code::of(&format!("{ind}let ")).c(nm).c(a).t(" = ").c(v).t(";").from(sp), 0);
                }
                StmtKind::Expr(e) => {
                    let v = self.expr(e, true, None);
                    self.w.emit(Code::of(ind).c(v).t(";").from(sp), 0);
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
                    let set = if !target.path.is_empty() {
                        "setAt".to_string()
                    } else if !target.is_ctx() && self.aliased(&target.name) {
                        format!("set<__w_{}>", target.name)
                    } else {
                        "set".to_string()
                    };
                    self.w.emit(Code::of(&format!("{ind}__.{set}(")).c(t).t(")(").c(v).t(");").from(sp), 0);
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
                StmtKind::Try { body, catch_name, catch_classes, handler, fin, .. } => {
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
        for p in &t.path {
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
    fn expr(&mut self, e: &Expr, imp: bool, me: Option<&str>) -> Code {
        self.expr_text(e, imp, me).from(e.span)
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
                Code::new().at(&t, at, sp)
            }
            ExprKind::Id(n) => {
                if language(n, self.declared.contains(n), self.set.conformance).is_some() {
                    self.used.insert(n.clone());
                }
                let at = src_at(n);
                Code::new().at(n, at, sp)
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
                    return Code::of("(await ").c(go!(x)).t(")").inside(sp, 1, 1);
                }
                let v = Code::of(if *stream { "__.awaitS(" } else { "__.await_(" }).c(go!(x)).t(")");
                match init {
                    Some(i) => Code::of("__.first(").c(v).t(", ").c(go!(i)).t(")"),
                    None => v,
                }
            }
            ExprKind::If { c, t, f } => Code::of("(").c(go!(c)).t(" ? ").c(go!(t)).t(" : ").c(go!(f)).t(")").inside(sp, 1, 1),
            ExprKind::Throw(x) => Code::of("__.raise(").c(go!(x)).t(")"),
            ExprKind::Catch { e: x, name, classes, alt } => {
                let v = go!(x);
                let a = go!(alt);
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
                let call = match &o.k {
                    ExprKind::Id(on) => matches!(self.ref_parts.get(on), Some(crate::parse::Shape::Fields(fs)) if fs.iter().any(|f| &f.0 == p && f.1 == crate::parse::Part::Ref)),
                    _ => false,
                };
                go!(o).t(if *opt { "?" } else { "" }).at(&dot, at, sp).t(if call { "()" } else { "" }) // MO-10b
            }
            ExprKind::Index { o, i, opt } => {
                let call = match (&o.k, &i.k) {
                    (ExprKind::Id(on), ExprKind::Lit(Lit::Num(v))) => matches!(self.ref_parts.get(on), Some(crate::parse::Shape::Items(items)) if *v >= 0.0 && v.fract() == 0.0 && items.get(*v as usize) == Some(&crate::parse::Part::Ref)),
                    _ => false,
                };
                go!(o).t(if *opt { "?.[" } else { "[" }).c(go!(i)).t("]").t(if call { "()" } else { "" }) // MO-10b
            }
            ExprKind::StyleMap { css, .. } => Code::of(&class_map(css)),
            ExprKind::Call { f, args, targs } => {
                // MO-10a: a `ref` argument is an accessor
                let refs: Vec<bool> = match &f.k {
                    ExprKind::Id(g) => self.ref_fns.get(g).map(|d| if let JsDecl::Fn { refs, .. } = d { refs.clone() } else { vec![] }).unwrap_or_default(),
                    _ => vec![],
                };
                let fc = go!(f);
                let a = args.iter().enumerate().map(|(i, a)| if refs.get(i).copied().unwrap_or(false) { Code::of("() => (").c(go!(a)).t(")").from(a.span) } else { go!(a) }).collect();
                fc.t(&format!("{}(", targs.as_ref().map(|t| format!("<{}>", t)).unwrap_or_default())).c(Code::join(a, ", ")).t(")")   // 07 §3: type arguments, as written
            }
            ExprKind::Arr(items) => {
                let a = items.iter().map(|a| go!(a)).collect();
                Code::of("[").c(Code::join(a, ", ")).t("]")
            }
            ExprKind::Rec(fields) => {
                // a key is written quoted: a range onto where it is written (its quotes too), in the record's own text
                let mut from = sp.start as usize;
                let fs = fields
                    .iter()
                    .map(|f| match f {
                        Field::Spread(x) => {
                            from = from.max(x.span.end as usize);
                            Code::of("...").c(go!(x))
                        }
                        Field::Kv { key, v } => {
                            let at = self.find(key, sp, from).map(|a| {
                                let q = self.src[..a].chars().next_back().filter(|q| matches!(q, '"' | '\'') && self.src[a + key.len()..].starts_with(*q));
                                q.map_or((a, key.len()), |_| (a - 1, key.len() + 2))
                            });
                            if let Some((a, n)) = at {
                                from = a + n;
                            }
                            from = from.max(v.span.end as usize);
                            Code::new().for_text(&js_str(key), at).t(": ").c(go!(v))
                        }
                    })
                    .collect();
                Code::of("({ ").c(Code::join(fs, ", ")).t(" })").inside(sp, 1, 1)
            }
            ExprKind::Spread(x) => Code::of("...").c(go!(x)),
            ExprKind::Omit { e: x, keys } => {
                let ks: String = keys.iter().map(|k| format!(", {}", js_str(k))).collect();
                Code::of("__.omit(").c(go!(x)).t(&ks).t(")")
            }
            ExprKind::Fn { params, body, stmts, ptypes } => {
                let mut from = sp.start as usize;
                let ps = self.params(params, ptypes, None, sp, &mut from);   // 07 §3: a parameter's type
                let Some(ss) = stmts else {
                    return Code::of("((").c(ps).t(") => ").c(self.expr(body, imp, me)).t(")").inside(sp, 1, 1);
                };
                let was = std::mem::replace(&mut self.bound, bound_in(params, ss));
                let inner = self.nested(|me| me.stmts(ss, "  "));
                self.bound = was;
                Code::of(if has_await(ss) { "(async (" } else { "((" }).c(ps).t(") => {\n").c(inner).t("\n})").inside(sp, 1, 1)
            }
            ExprKind::ServerFn { params, ptypes, ret, body } => {
                let mut from = sp.start as usize;
                let ps = self.params(params, ptypes, None, sp, &mut from);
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
                let o = match op.as_str() {
                    "==" => "===",
                    "!=" => "!==",
                    o => o,
                };
                Code::of("(").c(go!(l)).t(&format!(" {o} ")).c(go!(r)).t(")").inside(sp, 1, 1)
            }
            ExprKind::Un { op, e: x } => Code::of("(").t(op).t(if op.starts_with(|ch: char| ch.is_ascii_lowercase()) { " " } else { "" }).c(go!(x)).t(")").inside(sp, 1, 1),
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
        self.w.emit(Code::of(&format!("{ind}<>")), self.mline(&ms[0]).unwrap_or(0));
        for m in ms {
            self.child(m, &format!("{ind}  "));
        }
        self.w.emit(Code::of(&format!("{ind}</>")), self.mline(&ms[ms.len() - 1]).unwrap_or(0));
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
        self.scopes.pop();
    }
    fn child(&mut self, m: &Markup, ind: &str) {
        let line = self.mline(m).unwrap_or(0);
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
                // MO-1c: the mounted view of a module's default component is that component, applied where it is declared:
                // its tag is the component's name, found in its declaration's text
                let mount = !sp.is_none() && !sp.text(self.src).starts_with('<');
                let tag_at = if mount { self.find(tag, sp, sp.start as usize) } else { tag_at };
                let mut a = Code::new();
                for at in attrs {
                    // 07 §4: a spread, as JSX's
                    if at.name == "..." {
                        a = a.t(" {...").c(self.expr(&at.e, false, None)).t("}");
                        continue;
                    }
                    let name_at = (!at.span.is_none() && at.span.text(self.src) == at.name).then_some(at.span.start as usize);
                    a = a.t(" ").at(&at.name, name_at, at.span);
                    // MO-11t: a component given by name to a prop typed `View` is the component applied, which is what
                    // the library's type takes (an element) and what types its props (it is given none)
                    if let Some(n) = self.views.given(tag, &at.name, &at.e) {
                        let n_at = (!at.e.span.is_none() && at.e.span.text(self.src) == n).then_some(at.e.span.start as usize);
                        a = a.t("={<").at(n, n_at, at.e.span).t(" />}");
                        continue;
                    }
                    if !matches!(at.e.k, ExprKind::Lit(Lit::Bool(true))) {
                        a = a.t("={").c(self.expr(&at.e, is_handler(&at.name), None)).t("}");
                    }
                }
                // RG-4c: optional, or plain content is taken as well
                if self.loose.contains(tag) {
                    let name = Code::of("V$").from(tag_at.map_or(Span::NONE, |at| Span { start: at as u32, end: (at + tag.len()) as u32 }));
                    self.w.emit(Code::of(&format!("{ind}{{((V$) => <")).c(name).c(a).t(" />)(__.view(").at(tag, tag_at, sp).t("))}"), line);
                    return;
                }
                // RG-4c: the view a context holds, shown with what its type says
                if let Some(u) = crate::modules::used_in(tag) {
                    // (the tag stands where it was written: an argument it lacks is reported there)
                    let name = Code::of("V$").from(tag_at.map_or(Span::NONE, |at| Span { start: at as u32, end: (at + tag.len()) as u32 }));
                    self.w.emit(Code::of(&format!("{ind}{{((V$) => <")).c(name).c(a).t(" />)(__.use(").at(u, tag_at.map(|x| x + 4), sp).t("))}"), line);
                    return;
                }
                // (the mount's tag is the declared name again, placed by its leaf: the declaration maps it first)
                let tag_of = match (mount, tag_at) {
                    (true, Some(t)) => Of { node: Span { start: t as u32, end: (t + tag.len()) as u32 }, found: false },
                    _ => Of { node: sp, found: false },
                };
                let open = Code::of(&format!("{ind}<")).at_of(tag, tag_at, tag_of).c(a);
                // MO-11k: named render props are attributes
                let named: Vec<&Markup> = children.iter().filter(|c| matches!(&c.kind, MarkupKind::Mview { prop: Some(_), .. })).collect();
                if !named.is_empty() {
                    self.w.emit(open, line);
                    let i4 = format!("{ind}    ");
                    for v in &named {
                        let MarkupKind::Mview { prop: Some(p), params, decls, body } = &v.kind else { continue };
                        let vl = self.mline(v).unwrap_or(line);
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
                    let close_at = self.src.get(..sp.end as usize).filter(|s| !sp.is_none() && s.ends_with(&format!("</{tag}>"))).map(|_| sp.end as usize - tag.len() - 1);
                    self.w.emit(Code::of(&format!("{ind}</")).at(tag, close_at, sp).t(">"), line);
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
                let close_at = self.src.get(..sp.end as usize).filter(|s| !sp.is_none() && s.ends_with(&format!("</{tag}>"))).map(|_| sp.end as usize - tag.len() - 1);
                self.w.emit(Code::of(&format!("{ind}</")).at(tag, close_at, sp).t(">"), line);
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
pub(crate) fn accessor_result(ret: Option<&String>, shape: &crate::parse::Shape) -> String {
    use crate::parse::{Part, Shape};
    let accessor = |t: &str| format!("(() => {})", t);
    let Some(r) = ret else { return "any".into() };
    match shape {
        Shape::Part(Part::Ref) => accessor(r),
        // MO-10b: an `as const` tuple
        _ if r.starts_with("readonly ") && r["readonly ".len()..].trim_start().starts_with('[') => {
            format!("readonly {}", accessor_result(Some(&r["readonly ".len()..].trim_start().to_string()), shape))
        }
        Shape::Items(items) if items.contains(&Part::Ref) && r.starts_with('[') && r.ends_with(']') => {
            let xs = crate::parse::split_top(&r[1..r.len() - 1], ",");
            format!("[{}]", xs.iter().enumerate().map(|(i, x)| if items.get(i) == Some(&Part::Ref) { accessor(x.trim()) } else { x.trim().to_string() }).collect::<Vec<_>>().join(", "))
        }
        Shape::Fields(fields) if fields.iter().any(|f| f.1 == Part::Ref) && r.starts_with('{') && r.ends_with('}') => {
            let xs = crate::parse::members(&r[1..r.len() - 1]);
            format!(
                "{{ {} }}",
                xs.iter()
                    .map(|x| match x.find(':') {
                        Some(i) => {
                            let k = x[..i].trim();
                            let name = k.strip_prefix("readonly ").map(str::trim).unwrap_or(k).trim_end_matches('?');
                            let ref_part = fields.iter().any(|f| f.0 == name && f.1 == Part::Ref);
                            format!("{}: {};", k, if ref_part { accessor(x[i + 1..].trim()) } else { x[i + 1..].trim().to_string() })
                        }
                        None => format!("{};", x.trim()),
                    })
                    .collect::<Vec<_>>()
                    .join(" ")
            )
        }
        _ => r.clone(),
    }
}
/// A declared component's props as TypeScript reads them: the record of its fields, or (MO-8o) the type the library
/// declares and, after `&`, the record of the fields that carry words.
/// `held`: for the boundary check (TY-6), where the row's type parameters are found from the library's type alone
/// (`NoInfer`): a field written again must not decide what `Option` is.
fn props_text(props: &[crate::parse::JsProp], props_type: &Option<String>, held: bool) -> String {
    let fs: Vec<String> = props.iter().map(|p| format!("{}{}: {};", p.name, if p.optional { "?" } else { "" }, p.ty.as_deref().unwrap_or("any"))).collect();
    let rec = format!("{{ {} }}", fs.join(" "));
    match props_type {
        None => rec,
        Some(t) if props.is_empty() => t.clone(),
        Some(t) if held => format!("{} & NoInfer<{}>", t, rec),
        Some(t) => format!("{} & {}", t, rec),
    }
}
/// TY-6: the boundary check for a `.d.rx` — its rows as TypeScript types, and the real module's exports assigned to them.
/// A `ref` parameter or result part is an accessor (`() => T`); a component is a function of its declared props; an error
/// class a constructor of an `Error`. Rows TypeScript cannot see (`pure`, `uses`, `pending`, `fails`) are not checked here.
/// Returns the code and, per check, (its line in the code, the declaration's row, the export's name).
pub fn boundary_file(decls: &[JsDecl], module: &str) -> (String, Vec<(usize, Span, String)>) {
    let (code, checks, _) = boundary_checks(decls, module);
    (code, checks)
}
/// MO-8o, TY-6f: a field of the record after a props' type, held against the library's type for that prop. `at`: the
/// check's line in the code; `row`, `name`: the row (its text, whose line the answer computes); `has`: the line asks that the prop exists (else that the field's
/// type fits it); `says`: the finding, to which TypeScript's reason is added for a type.
pub struct OverlayCheck {
    pub at: usize,
    pub row: Span,
    pub name: String,
    pub prop: String,
    pub has: bool,
    pub says: String,
}
/// A row's type parameters, read: for each, its modifiers, its name, its bound and its default.
fn tparams_read(tparams: Option<&str>) -> Vec<(String, String, Option<String>, Option<String>)> {
    let Some(t) = tparams.map(str::trim).filter(|t| t.starts_with('<') && t.ends_with('>')) else { return vec![] };
    let is_word = |c: char| c.is_alphanumeric() || c == '_' || c == '$';
    let mut out = vec![];
    for part in crate::parse::split_top(&t[1..t.len() - 1], ",") {
        let mut rest = part.as_str();
        while let Some(r) = ["const ", "in ", "out "].iter().find_map(|m| rest.strip_prefix(m)) {
            rest = r.trim_start();
        }
        let mods = part[..part.len() - rest.len()].to_string();
        let n = rest.find(|c: char| !is_word(c)).unwrap_or(rest.len());
        let (name, rest) = (rest[..n].to_string(), rest[n..].trim());
        if name.is_empty() {
            continue;
        }
        // the default: after the first `=` outside brackets that is not an arrow's
        let (mut depth, mut i) = (0i64, 0);
        while i < rest.len() && !(depth == 0 && rest[i..].starts_with('=') && !rest[i..].starts_with("=>")) {
            depth += crate::parse::nests(rest, i);
            i = crate::parse::token_end(rest, i);
        }
        let (bound, default) = (&rest[..i], rest.get(i + 1..).map(|d| d.trim().to_string()));
        let bound = bound.trim().strip_prefix("extends").map(|b| b.trim().to_string()).filter(|b| !b.is_empty());
        out.push((mods, name, bound, default.filter(|d| !d.is_empty())));
    }
    out
}
/// TypeScript 7.1 (microsoft/TypeScript#64673) relates two instances of a conditional type that distributes over a type
/// parameter, and does not relate an instance of one to the type as it is written: `<T>(v: T) => T extends any[] ? T[number]
/// : T` is not assignable to itself. A row that writes such a conditional is therefore held as an instance: its type is an
/// alias of a parameter of its own (`unknown`), which each of the row's type parameters is bound by besides. What the row
/// says is the same: a parameter bound by `unknown` is bound by nothing, and a default says nothing to an assignment.
fn as_instance(tparams: Option<&str>) -> Option<String> {
    let ps = tparams_read(tparams);
    if ps.is_empty() {
        return None;
    }
    let each = |(mods, name, bound, _): (String, String, Option<String>, Option<String>)| format!("{mods}{name} extends {}", bound.map_or("__Any".into(), |b| format!("({b}) & __Any")));
    Some(format!("<{}>", ps.into_iter().map(each).collect::<Vec<_>>().join(", ")))
}
/// A row's type parameters as types of the block an overlay check is written in, so that the library's props are a type
/// TypeScript can read a prop of (a conditional over a type parameter is not): a parameter is its default, else its
/// bound, else a type of its own that nothing else is; one whose bound comes back to itself is `any`.
fn tparams_held(tparams: Option<&str>) -> String {
    let is_word = |c: char| c.is_alphanumeric() || c == '_' || c == '$';
    let mentions = |text: &str, name: &str| text.match_indices(name).any(|(i, _)| !text[..i].chars().next_back().is_some_and(|c| is_word(c) || c == '.') && !text[i + name.len()..].chars().next().is_some_and(is_word));
    // (name, the type it is held at, or None: a type of its own)
    let mut ps: Vec<(String, Option<String>)> = tparams_read(tparams).into_iter().map(|(_, name, bound, default)| (name, default.or(bound))).collect();
    if ps.is_empty() {
        return String::new();
    }
    // a parameter held at a type that comes back to it would be a circular alias
    let names: Vec<String> = ps.iter().map(|p| p.0.clone()).collect();
    let reaches = |from: usize, ps: &[(String, Option<String>)]| -> bool {
        let mut seen = vec![false; ps.len()];
        let mut todo = vec![from];
        while let Some(i) = todo.pop() {
            let Some(text) = &ps[i].1 else { continue };
            for (j, n) in names.iter().enumerate() {
                if mentions(text, n) {
                    if j == from {
                        return true;
                    }
                    if !seen[j] {
                        seen[j] = true;
                        todo.push(j);
                    }
                }
            }
        }
        false
    };
    for i in 0..ps.len() {
        if reaches(i, &ps) {
            ps[i].1 = Some("any".into());
        }
    }
    ps.iter()
        .map(|(n, held)| match held {
            Some(t) => format!("type {} = {}; ", n, t),
            None => format!("interface {} {{ readonly __rx_type_parameter: {}; }} ", n, js_str(n)),
        })
        .collect()
}
/// TY-6 with, per check of a record's field against the library's props (MO-8o), what it asks.
pub fn boundary_checks(decls: &[JsDecl], module: &str) -> (String, Vec<(usize, Span, String)>, Vec<OverlayCheck>) {
    let mut overlay: Vec<OverlayCheck> = vec![];
    let own: IndexSet<&str> = decls.iter().filter(|d| matches!(d, JsDecl::Type { .. })).map(|d| d.name()).collect();
    let mut out: Vec<String> = vec![format!("import * as __real from {};", serde_json::to_string(module).unwrap_or_default())];
    if !own.contains("View") {
        out.push("type View = import(\"@solidjs/web\").JSX.Element;".into());
    }
    if !own.contains("Component") {
        out.push("type Component<P = any> = (props: P) => View;".into());
    }
    for d in decls {
        if let JsDecl::Type { text, .. } = d {
            out.push(text.clone());
        }
    }
    let accessor = |t: &str| format!("(() => {})", t);
    let result = accessor_result;
    let mut checks = vec![];
    for d in decls {
        let (name, line, ty) = match d {
            JsDecl::Fn { name, span: line, params, ptypes, refs, ret, shape, tparams, opts, .. } => {
                let ps: Vec<String> = params
                    .iter()
                    .enumerate()
                    .map(|(i, n)| {
                        let t = ptypes.get(i).and_then(|t| t.clone()).unwrap_or_else(|| "any".into());
                        let t = if refs.get(i).copied().unwrap_or(false) { accessor(&t) } else { t };
                        format!("{}{}: {}", n, if opts.get(i).copied().unwrap_or(false) { "?" } else { "" }, t)
                    })
                    .collect();
                (name, *line, format!("{}({}) => {}", tparams.as_deref().unwrap_or(""), ps.join(", "), result(ret.as_ref(), shape)))
            }
            JsDecl::Comp { name, span: line, props, tparams, props_type, .. } => (name, *line, format!("{}(props: {}) => any", tparams.as_deref().unwrap_or(""), props_text(props, props_type, true))),
            JsDecl::Error { name, span: line, .. } => (name, *line, "abstract new (...args: any[]) => Error".into()),
            JsDecl::Value { name, span: line, ty } => (name, *line, ty.clone().unwrap_or_else(|| "any".into())),
            JsDecl::Type { .. } | JsDecl::Context { .. } | JsDecl::Import { .. } | JsDecl::Host { .. } => continue,
        };
        let key = name.replace('.', "$$"); // MO-11q: a member (`Dialog.Trigger`), read as a property of its object
        let tparams = match d {
            JsDecl::Fn { tparams, .. } | JsDecl::Comp { tparams, .. } => tparams.as_deref(),
            _ => None,
        };
        let conditional = |rest: &str| rest.contains(" extends ") && rest.contains('?');
        match (tparams, as_instance(tparams)) {
            (Some(tp), Some(held)) if ty.strip_prefix(tp).is_some_and(conditional) => out.push(format!("type __decl_{}<__Any = unknown> = {}{};", key, held, &ty[tp.len()..])),
            _ => out.push(format!("type __decl_{} = {};", key, ty)),
        }
        out.push(format!("const __check_{}: __decl_{} = __real.{};", key, key, name));
        checks.push((out.len(), line, name.clone()));
        // MO-8o, TY-6f: `P & NoInfer<{ … }>` holds the component to the type and says nothing of the record, which an
        // intersection can only narrow. Each field of the record is held on its own: the library's props have a prop of
        // that name (in one member of a union at least; an index signature has every name), and what the field says
        // the prop is is something the library's type for it takes (the record narrows a prop, it does not retype it).
        if let JsDecl::Comp { props, tparams, props_type: Some(pt), .. } = d {
            let held = tparams_held(tparams.as_deref());
            for p in props {
                let k = js_str(&p.name);
                out.push(format!("{{ {}const __has: __rx_has<{}, {}> = true; }}", held, pt, k));
                overlay.push(OverlayCheck { at: out.len(), row: line, name: name.clone(), prop: p.name.clone(), has: true, says: format!("`{}` is written in the record after the props' type, and {} has no prop of that name: a field of the record is a prop of the library's, written again for its words (MO-8o)", p.name, pt) });
                if let Some(t) = &p.ty {
                    out.push(format!("{{ {}const __is: __rx_prop<{}, {}> | undefined = undefined as unknown as ({}); }}", held, pt, k, t));
                    overlay.push(OverlayCheck { at: out.len(), row: line, name: name.clone(), prop: p.name.clone(), has: false, says: format!("`{}` is written `{}` in the record after the props' type, and the library's type for that prop does not take it: the record may narrow a prop of {}, not give it another type (MO-8o)", p.name, t, pt) });
                }
            }
        }
    }
    if !overlay.is_empty() {
        // a prop of the props' type, over each member of a union; whether any member has it
        out.push("type __rx_prop<P, K extends PropertyKey> = P extends unknown ? K extends keyof P ? P[K] : never : never;".into());
        out.push("type __rx_has<P, K extends PropertyKey> = [P extends unknown ? K extends keyof P ? true : never : never] extends [never] ? false : true;".into());
    }
    (out.join("\n") + "\n", checks, overlay)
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

    /// CP-8: a parameter is mapped to its declaration's own text, not to a read of it in the body (which is the same text,
    /// and which `unverified` cannot tell from it); `names_misplaced` finds a mapping moved there, or found twice.
    #[test]
    fn a_name_maps_to_its_own_occurrence_and_the_check_sees_another() {
        let src = "fn step(n: number, by: number): number => n + by\nexport default component App() {\n  source n := 0\n  action add(k: number) { n := step(n, k) }\n  <button onClick={() => add(1)}>{n}</button>\n}\n";
        let files: HashMap<&str, &str> = [("main.rx", src)].into_iter().collect();
        let set = load_modules("main.rx", &|p| files.get(p).map(|s| s.to_string())).expect("loads");
        let prog = &set.programs["main.rx"];
        let mut main = project_modules(&set).into_iter().find(|p| p.rx == "main.rx").unwrap();
        assert!(unverified(&main, src).is_empty());
        let c = names_misplaced(&main, prog, src);
        assert!(c.misplaced.is_empty(), "{:?}", c.misplaced);
        assert!(c.names >= 6 && c.ambiguous >= 2, "{} {}", c.names, c.ambiguous);
        // the parameter `n` of `step`: at its declaration, the first `n` of the line
        let i = main.mappings.iter().position(|m| m.src as usize == src.find("n:").unwrap() && m.len == 1).expect("the parameter is mapped");
        assert!(main.of[i].found);
        // moved onto the body's `n` (`n + by`): the same text, so it holds, but it is inside the body's expression
        main.mappings[i].src = src.find("n + by").unwrap() as u32;
        assert!(unverified(&main, src).is_empty());
        assert!(!names_misplaced(&main, prog, src).misplaced.is_empty()); // (and its own leaf is left unmapped)
        // the return type `number` mapped onto the first parameter's: one place of the head found twice
        main.mappings[i].src = src.find("n:").unwrap() as u32;
        let ret = src.find("): number").unwrap() + 3;
        let j = main.mappings.iter().position(|m| m.src as usize == ret).expect("the return type is mapped");
        main.mappings[j].src = src.find("number").unwrap() as u32;
        assert!(unverified(&main, src).is_empty());
        assert!(!names_misplaced(&main, prog, src).misplaced.is_empty());
    }
}
