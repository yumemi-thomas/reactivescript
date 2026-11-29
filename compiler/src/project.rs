//! TY-1 (spec/13), ported from `ref/types/project.ts`: a checked program projected to TSX that TypeScript checks, and that an
//! editor asks for types (TY-1c). The projection is the reference's, text for text (`ref/crate.ts --project` diffs them);
//! what the crate adds is where each piece came from (CP-8): every name, member, literal and written type the projection
//! copies from the `.rx` is a mapping, generated offset to source offset, of text that is the same on both sides.

use crate::ast::*;
use crate::modules::ModuleSet;
use crate::names::{in_prelude, language};
use crate::parse::JsDecl;
use crate::signature::{ExportSig, ModSig};
use crate::tsx::{Place, Tsx};
use crate::ast::{Program, Span};
use oxc_allocator::ArenaVec;
use oxc_span::GetSpan;
use oxc_allocator::ArenaBox;
use oxc_ast::ast::*;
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

pub use crate::tsx::{Mapping, Of, Range};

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
    /// nodes of the tree whose printed extent was not read back (`tsx::Printed::drift`): 0
    pub drift: usize,
    /// `(start, length)` of the helper text the projection writes by design with no place in the `.rx` (`Place::design`)
    pub generated: Vec<(u32, u32)>,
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

/// A declared name written again: the same leaf, as a node of its own (placed by it; it was found once, in its
/// declaration's text).
fn again(p: Place) -> Place {
    Place { copy: p.copy.map(|c| crate::tsx::Copy { of: Of { node: Span { start: c.src, end: c.src + c.len }, found: false }, ..c }), ..Place::GEN }
}

/// For each line of a projection, the `.rx` line of what starts first on it (a mapping or a range), else the line's before.
fn line_table(p: &crate::tsx::Printed, lines: &LineIndex) -> Vec<usize> {
    // (a line is what `str::lines` counts: none after the last line end)
    let starts: Vec<usize> = std::iter::once(0).chain(p.code.match_indices('\n').map(|(i, _)| i + 1)).filter(|&i| i < p.code.len()).collect();
    let mut first: Vec<Option<(u32, u32)>> = vec![None; starts.len()];
    let seen = p.mappings.iter().map(|m| (m.gen, m.src)).chain(p.ranges.iter().map(|r| (r.gen, r.src)));
    for (g, s) in seen {
        let l = starts.partition_point(|&x| x <= g as usize) - 1;
        if first[l].is_none_or(|(g0, _)| g < g0) {
            first[l] = Some((g, s));
        }
    }
    let mut last = 1;
    first.iter().map(|f| {
        if let Some((_, s)) = f {
            last = lines.line(*s);
        }
        last
    }).collect()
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
        let alloc = oxc_allocator::Allocator::default();
        let t = Tsx::new(&alloc);
        let mut pr = Proj { t: &t, set, path, src, js_stubs: &mut js_stubs, used: IndexSet::new(), declared: HashSet::new(), ref_fns: HashMap::new(), ref_parts: HashMap::new(), views: crate::modules::ViewProps::of(set, &set.programs[path].decls), loose: HashSet::new(), props_of: None, types: crate::modules::types_of(set, path), prelude, written: HashSet::new(), scopes: vec![], held: HashSet::new(), bound: HashSet::new(), nodes: tree_nodes(p), depth: 0 };
        let body = pr.module(p);
        let printed = t.print(body);
        let lines = line_table(&printed, &p.lines);
        out.push(Projected { path: projected_path(path), code: printed.code, lines, rx: path.clone(), mappings: printed.mappings, of: printed.of, ranges: printed.ranges, drift: printed.drift, generated: printed.generated });
    }
    for (rx, sig) in &set.signatures {
        out.push(Projected { path: format!("{rx}.d.ts"), code: signature_stub(sig), lines: vec![], rx: rx.strip_suffix(".rx").map(|s| format!("{s}.d.rx")).unwrap_or(rx.clone()), mappings: vec![], of: vec![], ranges: vec![], drift: 0, generated: vec![] });
    }
    for (dts, decls) in &set.declarations {
        let path = types_path_of(dts).unwrap_or_else(|| dts.strip_suffix(".d.rx").map(|s| format!("{s}.d.ts")).unwrap_or(dts.clone()));
        out.push(Projected { path, code: declaration_file(decls), lines: vec![], rx: dts.clone(), mappings: vec![], of: vec![], ranges: vec![], drift: 0, generated: vec![] });
    }
    for (m, names) in js_stubs {
        let code = names.iter().map(|n| if n == "default" { "declare const __d: any; export default __d;".to_string() } else { format!("export declare const {n}: any;") }).collect::<Vec<_>>().join("\n");
        out.push(Projected { path: m.clone(), code, lines: vec![], rx: m, mappings: vec![], of: vec![], ranges: vec![], drift: 0, generated: vec![] });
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

struct Proj<'s, 'a> {
    t: &'s Tsx<'a>,
    set: &'s ModuleSet,
    path: &'s str,
    src: &'s str,
    js_stubs: &'s mut IndexMap<String, IndexSet<String>>,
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
    prelude: Option<&'s str>,
    /// the sources the module writes, and per block being projected the sources and the other names it declares
    written: HashSet<String>,
    scopes: Vec<(HashSet<String>, HashSet<String>, HashSet<String>)>,
    /// every node of the module's syntax tree with a span (`tree_nodes`)
    nodes: Vec<Span>,
    /// TY-2a: the names read in a closure that runs later (a handler, an action), and those the closure being projected
    /// binds itself (its parameters, its locals, anywhere in it)
    held: HashSet<String>,
    bound: HashSet<String>,
    /// how deep in markup the children being written are (their layout: one a line)
    depth: usize,
}

type Ex<'a> = Expression<'a>;
type St<'a> = Statement<'a>;

impl<'s, 'a> Proj<'s, 'a> {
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
    /// `word` as found in `within` from `*from` on: where it is; `*from` moves past it.
    fn name(&self, word: &str, within: Span, from: &mut usize) -> Place {
        let at = self.find(word, within, *from);
        if let Some(a) = at {
            *from = a + word.len();
        }
        Place::copy(word, at, Of { node: within, found: true })
    }
    /// A name declared (or a parameter), found in `within`.
    fn bind(&self, word: &str, within: Span, from: &mut usize) -> BindingIdentifier<'a> {
        let p = self.name(word, within, from);
        self.t.bind(word, p)
    }
    /// A written type's text (row words dropped), found after `*from`.
    fn ty(&self, text: &str, within: Span, from: &mut usize) -> TSType<'a> {
        let p = self.name(text, within, from);
        self.t.raw_type(text, p, &[])
    }
    /// `T`, or nothing.
    fn ann(&self, t: &Option<String>, within: Span, from: &mut usize) -> Option<TSType<'a>> {
        type_text(t).map(|x| self.ty(&x, within, from))
    }
    /// Error classes as the type of what is caught (`A | B`, `Error` when none is written), each class found in `within`
    /// from `*from` on.
    fn classes(&self, classes: &Option<Vec<String>>, within: Span, from: &mut usize) -> TSType<'a> {
        let Some(cs) = classes else { return self.gen_ty("Error") };
        let mut text = String::new();
        let mut pieces = vec![];
        for (i, c) in cs.iter().enumerate() {
            if i > 0 {
                text.push_str(" | ");
            }
            if let Some(cp) = self.name(c, within, from).copy {
                pieces.push((text.len() as u32, cp));
            }
            text.push_str(c);
        }
        self.t.raw_type(&text, Place::GEN, &pieces)
    }
    /// The projection's own type text.
    fn gen_ty(&self, text: &str) -> TSType<'a> {
        self.t.raw_type(text, Place::GEN, &[])
    }
    /// `n` or `n: T` for a parameter list of names and their written types (no row words to drop).
    fn params(&self, params: &[String], ptypes: &[Option<String>], required: Option<usize>, within: Span, from: &mut usize) -> Vec<FormalParameter<'a>> {
        params
            .iter()
            .enumerate()
            .map(|(i, n)| {
                let b = self.bind(n, within, from);
                // AC-1f: a parameter an action's call may leave out
                let opt = required.is_some_and(|r| i >= r);
                let t = ptypes.get(i).and_then(|t| t.as_ref()).map(|t| self.ty(t, within, from));
                self.t.param(b, opt, t)
            })
            .collect()
    }
    /// A type parameter list, `<…>` as written, found in `within`.
    fn tparams(&self, t: &Option<String>, within: Span, from: &mut usize) -> Option<ArenaBox<'a, TSTypeParameterDeclaration<'a>>> {
        let t = t.as_ref()?;
        let mut p = self.name(t, within, from);
        let inner = t.strip_prefix('<').and_then(|x| x.strip_suffix('>'));
        let Some(inner) = inner else { return Some(self.t.raw_tparams(t, p)) };
        // the brackets are the printer's (which writes `<T,>` in TSX): the mapping is what is between them
        if let Some(c) = p.copy.as_mut() {
            c.src += 1;
            c.len -= 2;
        }
        Some(self.t.raw_tparams(inner, p))
    }

    /// The module's statements: the prelude's imports, its declarations, its view, what JS imports from an entry.
    fn module(&mut self, p: &Program) -> Vec<St<'a>> {
        let t = self.t;
        let mut body = self.decls(&p.decls, true);
        if !p.view.is_empty() {
            let v = self.markup(&p.view);
            // MO-1c: the mounted view of the module's default component maps nowhere, by design: what TypeScript says of the
            // mount (a route page's component wants the props its router gives) is no error of the `.rx`, and an error with
            // no place is dropped
            let d = t.var_decl(t.gen(), VariableDeclarationKind::Const, t.bind("__view", Place::GEN), None, Some(v), false);
            body.push(t.exported(true, t.key(Place::DESIGN), Declaration::VariableDeclaration(t.boxed(d))));
        }
        if p.decls.iter().any(|d| matches!(d, Decl::Component { is_default: true, .. })) {
            // CP-4a: what JS imports from an entry
            body.push(t.var(t.gen(), VariableDeclarationKind::Const, t.bind("__main", Place::GEN), Some(self.gen_ty("__.Main")), None, true));
            body.push(Statement::new_export_default_declaration(t.gen(), ExportDefaultDeclarationKind::from(t.id("__main", Place::GEN)), &t.b));
        }
        let types: Vec<&str> = ["View", "Panic"].into_iter().filter(|n| !self.declared.contains(*n)).collect();
        let rel = self.prelude.map(|p| p.to_string()).unwrap_or_else(|| self.rel("__prelude.ts"));
        let mut head = vec![];
        let ns = ImportDeclarationSpecifier::new_import_namespace_specifier(t.gen(), t.bind("__", Place::GEN), &t.b);
        // the prelude's imports: by design (where the `.rx` imports a prelude name, from its own prelude module, it is
        // imported here from the prelude an editor writes)
        head.push(self.import_as(Place::DESIGN, vec![ns], &rel, Place::GEN, ImportOrExportKind::Value));
        let ts = types.iter().map(|n| self.import_name(n, n, Place::GEN, Place::GEN)).collect();
        head.push(self.import_as(Place::DESIGN, ts, &rel, Place::GEN, ImportOrExportKind::Type));
        if !self.used.is_empty() {
            let us = self.used.iter().map(|u| match u.split_once(" as ") {
                Some((n, a)) => self.import_name(n, a, Place::GEN, Place::GEN),
                None => self.import_name(u, u, Place::GEN, Place::GEN),
            });
            let us: Vec<_> = us.collect();
            head.push(self.import_as(Place::DESIGN, us, &rel, Place::GEN, ImportOrExportKind::Value));
        }
        head.extend(body);
        head
    }
    fn import(&self, specs: Vec<ImportDeclarationSpecifier<'a>>, from: &str, at: Place, kind: ImportOrExportKind) -> St<'a> {
        self.import_as(Place::GEN, specs, from, at, kind)
    }
    /// An import statement that is `whole` (the prelude's, `Place::DESIGN`).
    fn import_as(&self, whole: Place, specs: Vec<ImportDeclarationSpecifier<'a>>, from: &str, at: Place, kind: ImportOrExportKind) -> St<'a> {
        let t = self.t;
        Statement::new_import_declaration(t.key(whole), Some(t.vec(specs)), t.string(from, at), None, None::<ArenaBox<'a, WithClause<'a>>>, kind, &t.b)
    }
    fn import_name(&self, name: &str, alias: &str, n: Place, a: Place) -> ImportDeclarationSpecifier<'a> {
        let t = self.t;
        // (one name written once: its place is the imported name's)
        let a = if name == alias { Place::GEN } else { a };
        let imported = ModuleExportName::IdentifierName(t.name(name, n));
        ImportDeclarationSpecifier::new_import_specifier(t.gen(), imported, t.bind(alias, a), ImportOrExportKind::Value, &t.b)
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
    fn shadows(&self, rest: &[Stmt]) -> Vec<St<'a>> {
        let t = self.t;
        let inner = bound_in(&[], rest);
        let mut out: Vec<String> = ids_in(rest).into_iter().filter(|n| !self.bound.contains(n) && !inner.contains(n) && self.held_slot(n)).collect();
        out.sort();
        out.iter()
            .map(|n| {
                let v = t.call_helper("now", Some(t.targs(vec![self.gen_ty(&format!("__w_{n}"))])), vec![]);
                // (by design: the slot bound again has no one place in the `.rx`)
                t.var(t.key(Place::DESIGN), VariableDeclarationKind::Const, t.bind(n, Place::GEN), None, Some(v), false)
            })
            .collect()
    }
    /// A write is typed by what its source was declared to hold, not by what an `if` around it narrowed a read of it to
    /// (`if (a) { a := undefined }`): a source the module writes has an alias of its type beside it, `type __w_a = typeof
    /// a`, which a type query at the write would not be (it narrows as a read does).
    fn decls(&mut self, ds: &[Decl], top: bool) -> Vec<St<'a>> {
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
        let mut out = vec![];
        self.decls_in(ds, top, &mut out);
        out
    }
    fn decls_in(&mut self, ds: &[Decl], top: bool, out: &mut Vec<St<'a>>) {
        let t = self.t;
        let ex = |d: &Decl| top && d.exported();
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
                Decl::Import { .. } => self.import_decl(d, out),
                Decl::TypeDecl { text, .. } => {
                    let p = self.name(text, sp, &mut at);
                    let lead = if ex(d) { "export " } else { "" };
                    out.push(t.raw_stmt(&format!("{lead}{text}"), Place::GEN, p.copy.map(|c| (lead.len() as u32, c))));
                }
                Decl::Error { name, params, ptypes, msg, .. } => {
                    let e = if ex(d) { "export " } else { "" };
                    let fields = params.iter().enumerate().map(|(i, n)| format!("declare {n}: {};", ptypes.get(i).and_then(|t| t.as_deref()).unwrap_or("any"))).collect::<Vec<_>>().join(" ");
                    out.push(t.raw_stmt(&format!("{e}class {name}$ extends Error {{ {fields} }}"), Place::GEN, None));
                    let np = self.name(name, sp, &mut at);
                    let nm = t.bind(name, np);
                    let ps = self.params(params, ptypes, None, sp, &mut at);
                    let made = || t.raw(&format!("new {name}$()"), Place::GEN);
                    let f = match msg {
                        Some(m) => {
                            let v = self.expr(m, false, None);
                            let void = Expression::new_unary_expression(t.gen(), UnaryOperator::Void, v, &t.b);
                            t.arrow_block(t.gen(), false, ps, Some(self.gen_ty(&format!("{name}$"))), vec![t.expr_stmt(t.gen(), void), t.ret(t.gen(), Some(made()))])
                        }
                        None => t.arrow_ret(t.gen(), ps, self.gen_ty(&format!("{name}$")), made()),
                    };
                    let decl = t.var_decl(t.gen(), VariableDeclarationKind::Const, nm, None, Some(f), false);
                    out.push(t.exported(ex(d), t.gen(), Declaration::VariableDeclaration(t.boxed(decl))));
                    // the type the class is known by: the declared name again, onto its leaf (as `type __w_x`)
                    out.push(t.raw_stmt(&format!("{e}type {name} = {name}$"), Place::GEN, again(np).copy.map(|c| ((e.len() + 5) as u32, c))));
                }
                Decl::Context { name, ty, dflt, .. } => {
                    let nm = self.bind(name, sp, &mut at);
                    let ty = match type_text(ty) {
                        Some(x) => self.ty(&x, sp, &mut at),
                        None => self.gen_ty("any"),
                    };
                    // read where a part asks for it
                    let dv: Vec<Ex<'a>> = dflt.as_ref().map(|e| t.arrow(t.gen(), false, vec![], self.expr(e, false, None))).into_iter().collect();
                    let v = t.call_helper("ctx", Some(t.targs(vec![ty])), dv);
                    let decl = t.var_decl(t.gen(), VariableDeclarationKind::Const, nm, None, Some(v), false);
                    out.push(t.exported(ex(d), t.gen(), Declaration::VariableDeclaration(t.boxed(decl))));
                }
                _ => {}
            }
        }
        for d in ds {
            let sp = d.span();
            let mut at = sp.start as usize;
            match d {
                Decl::Fn { name, params, decls, tail, ret, tparams, .. } => {
                    let nm = self.bind(name, sp, &mut at);
                    let tp = self.tparams(tparams, sp, &mut at);
                    let ps = params
                        .iter()
                        .map(|p| {
                            let n = self.bind(&p.name, sp, &mut at);
                            let ty = self.ann(&p.ty, sp, &mut at);
                            t.param(n, p.opt, ty)
                        })
                        .collect();
                    let r = self.ann(ret, sp, &mut at);
                    let mut body = vec![];
                    if !decls.is_empty() {
                        body = self.decls(decls, false);
                    }
                    let tv = self.expr(tail, false, None);
                    body.push(t.ret(t.gen(), Some(tv)));
                    if !decls.is_empty() {
                        self.scopes.pop();
                    }
                    let f = t.function(t.gen(), false, nm, tp, ps, r, body);
                    out.push(t.exported(ex(d), t.gen(), Declaration::FunctionDeclaration(t.boxed(f))));
                }
                Decl::Component { name, props, decls, view, props_type, no_props, tparams, .. } => {
                    let nm = self.bind(name, sp, &mut at);
                    let tp = self.tparams(tparams, sp, &mut at);
                    // TY-3d (2026-11-24): `component C()` declares no props, and takes none — a function of nothing
                    if *no_props {
                        let mut body = self.decls(decls, false);
                        let v = self.markup(view);
                        body.push(t.ret(t.gen(), Some(v)));
                        self.scopes.pop();
                        let f = t.function(t.gen(), false, nm, tp, vec![], None, body);
                        out.push(t.exported(ex(d), t.gen(), Declaration::FunctionDeclaration(t.boxed(f))));
                        continue;
                    }
                    let pp = self.name(props, sp, &mut at);
                    // (props the `.rx` destructures, `component Card({ title })`, are named by the loader: by design)
                    let pn = t.bind(props, if pp.copy.is_none() { Place::DESIGN } else { pp });
                    let pt = match props_type {
                        // MO-10f: a field's row words (`data: pending fails(Error) T`) are `.rx`'s, not TypeScript's: the
                        // type is written without them, each piece between them mapped where it is
                        Some(ty) => {
                            let mut text = String::new();
                            let mut pieces = vec![];
                            let mut last = 0;
                            let piece = |s: &str, text: &mut String, pieces: &mut Vec<(u32, crate::tsx::Copy)>, at: &mut usize| {
                                if let Some(c) = self.name(s, sp, at).copy {
                                    pieces.push((text.len() as u32, c));
                                }
                                text.push_str(s);
                            };
                            for m in PROP_ROWS.captures_iter(ty) {
                                let words = m.get(2).unwrap();
                                piece(&ty[last..words.start()], &mut text, &mut pieces, &mut at);
                                last = words.end();
                            }
                            piece(&ty[last..], &mut text, &mut pieces, &mut at);
                            t.raw_type(&text, Place::GEN, &pieces)
                        }
                        None => self.gen_ty("any"),
                    };
                    let shown = crate::modules::shown(props, props_type.as_deref(), decls, view, &self.types, tparams.as_deref());
                    let was = std::mem::replace(&mut self.loose, shown.iter().filter(|(_, v)| v.mixed || v.optional).map(|(f, _)| format!("{props}.{f}")).collect());
                    let was_props = std::mem::replace(&mut self.props_of, props_type.as_deref().map(|ty| (props.clone(), crate::modules::expand_type(ty, &crate::modules::without(&self.types, tparams.as_deref()), 0))));
                    let mut body = self.decls(decls, false);
                    let v = self.markup(view);
                    body.push(t.ret(t.gen(), Some(v)));
                    self.scopes.pop();
                    self.loose = was;
                    self.props_of = was_props;
                    let f = t.function(t.gen(), false, nm, tp, vec![t.param(pn, false, Some(pt))], None, body);
                    out.push(t.exported(ex(d), t.gen(), Declaration::FunctionDeclaration(t.boxed(f))));
                }
                Decl::Action { name, params, ptypes, body, .. } | Decl::Server { name, params, ptypes, body, .. } => {
                    let np = self.name(name, sp, &mut at);
                    let nm = t.bind(name, np);
                    let required = match d {
                        Decl::Action { required, .. } => *required,
                        _ => None,
                    };
                    let ps = self.params(params, ptypes, required, sp, &mut at);
                    let r = match d {
                        Decl::Server { ret: Some(r), .. } => {
                            let p = self.name(r, sp, &mut at);
                            Some(t.raw_type(&format!("Promise<{r}>"), Place::GEN, &p.copy.map(|c| (8, c)).into_iter().collect::<Vec<_>>()))
                        }
                        Decl::Action { ret: Some(r), .. } => Some(self.ty(r, sp, &mut at)), // AC-1i: answers at the call
                        _ => None,
                    };
                    let is_async = !matches!(d, Decl::Action { ret: Some(_), .. });
                    let was = std::mem::replace(&mut self.bound, bound_in(params, body));
                    let ss = self.stmts(body);
                    self.bound = was;
                    let f = t.function(t.gen(), is_async, nm, None, ps, r, ss);
                    out.push(t.exported(ex(d), t.gen(), Declaration::FunctionDeclaration(t.boxed(f))));
                    if matches!(d, Decl::Server { .. }) {
                        // SF-6a, statically where the types are known
                        // (the declared name again, onto its leaf)
                        let w = t.call_helper("wire", None, vec![t.id(name, again(np)), t.bool_(true)]);
                        out.push(t.expr_stmt(t.gen(), w));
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
                    let np = self.name(name, sp, &mut at);
                    let nm = t.bind(name, np);
                    let a = self.ann(ty, sp, &mut at);
                    let iv = self.expr(init, false, None);
                    let v = match type_text(ty) {
                        Some(x) => t.call_helper("typed", Some(t.targs(vec![self.gen_ty(&x)])), vec![iv]),
                        None => t.call_helper("src", None, vec![iv]),
                    };
                    let decl = t.var_decl(t.key(Place::atom(sp)), VariableDeclarationKind::Const, nm, a, Some(v), false);
                    out.push(t.exported(ex(d), t.key(Place::atom(sp)), Declaration::VariableDeclaration(t.boxed(decl))));
                    if self.written.contains(name) || self.held.contains(name) {
                        out.push(self.alias(name, np));
                    }
                }
                Decl::Eq { name, e, ty, .. } => {
                    let np = self.name(name, sp, &mut at);
                    let nm = t.bind(name, np);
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
                    let mut v = self.expr(e, false, Some(name));
                    if whole {
                        v = t.call(t.gen(), v, None, vec![]);
                    }
                    let v = t.call_helper("eq", None, vec![v, t.bool_(true)]); // R-1: no promise without `await`
                    let decl = t.var_decl(t.key(Place::atom(sp)), VariableDeclarationKind::Const, nm, a, Some(v), false);
                    out.push(t.exported(ex(d), t.key(Place::atom(sp)), Declaration::VariableDeclaration(t.boxed(decl))));
                    if self.held.contains(name) {
                        out.push(self.alias(name, np));
                    }
                }
                Decl::Provide { name, e, .. } => {
                    let np = self.name(name, sp, &mut at);
                    let nm = t.id(name, np);
                    let v = self.expr(e, false, None);
                    // RG-4c: a view the component may not have been given is provided as it is — the context then holds none,
                    // and what shows it shows nothing (`item?: (o) => View`, `provide item = props.item`)
                    let optional = match (&e.k, &self.props_of) {
                        (ExprKind::Member { o, p, .. }, Some((props, ty))) if matches!(&o.k, ExprKind::Id(n) if n == props) => {
                            crate::modules::field_type(ty, p).is_some_and(|(t, opt)| opt && matches!(crate::modules::view_type(t.trim()), Some((false, _))))
                        }
                        _ => false,
                    };
                    let c = t.call_helper(if optional { "provideOr" } else { "provide" }, None, vec![nm, v]);
                    out.push(t.expr_stmt(t.gen(), c));
                }
                _ => {}
            }
        }
        for d in ds {
            if let Decl::Effect { inputs, body, .. } = d {
                let mut ss = vec![];
                for (i, e) in inputs.iter().enumerate() {
                    let v = self.expr(e, false, None);
                    ss.push(t.var(t.gen(), VariableDeclarationKind::Const, t.bind(&format!("${i}"), Place::GEN), None, Some(v), false));
                }
                ss.extend(self.stmts(body));
                let f = t.arrow_block(t.gen(), false, vec![], None, ss);
                let c = t.call_helper("effect", None, vec![f]);
                out.push(t.expr_stmt(t.gen(), c));
            }
        }
    }
    /// `type __w_x = typeof x`: the declared name again, onto its leaf (placed by it, a node of its own).
    fn alias(&self, name: &str, declared: Place) -> St<'a> {
        let t = self.t;
        let q = t.type_of(t.id_ref(name, again(declared)));
        Statement::from(t.type_alias(t.gen(), t.bind(&format!("__w_{name}"), Place::GEN), q))
    }

    fn import_decl(&mut self, d: &Decl, out: &mut Vec<St<'a>>) {
        let t = self.t;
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
                let b = self.bind(&n.alias, sp, &mut at);
                out.push(t.var(t.gen(), VariableDeclarationKind::Const, b, Some(self.gen_ty("any")), None, true));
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
        let def = mine.iter().find(|n| n.name == "default").map(|n| (n, self.name(&n.alias, sp, &mut at)));
        // each part's places: its name, and its alias when it has one
        let parts: Vec<(&ImportName, Place, Place)> = mine
            .iter()
            .filter(|n| n.name != "default")
            .map(|n| {
                if n.name == n.alias {
                    let p = self.name(&n.name, sp, &mut at);
                    (*n, p, p)
                } else {
                    let a = self.name(&n.name, sp, &mut at);
                    let mut b = self.name(&n.alias, sp, &mut at);
                    // MO-11q: `Select$Root` is a member of `import * as Select`: a range onto the namespace's name
                    if let (None, Some((head, _))) = (b.copy, n.alias.split_once('$')) {
                        if let Some(h) = self.find(head, sp, sp.start as usize) {
                            b = Place::atom(Span { start: h as u32, end: (h + head.len()) as u32 });
                        }
                    }
                    (*n, a, b)
                }
            })
            .collect();
        // MO-13d: an import whose declaration is a printed signature is typed as the .rx module the signature stands for
        // (TY-4c: `x.rx.d.ts`, beside it), so its specifier is that module's, and maps nowhere
        // MO-6e: a package's entry, as TypeScript reads it
        let (spec, spec_at) = match (resolved, crate::modules::is_rx(from)) {
            (Some(r), false) => (crate::modules::relative_module(self.path, r), Place::GEN),
            _ => {
                let q = js_str(from);
                let fa = self.find(&q[1..q.len() - 1], sp, at).map(|a| a - 1).filter(|a| self.src[*a..].starts_with(&q));
                (from.clone(), Place::copy(&q, fa, Of { node: sp, found: false }))
            }
        };
        if !mine.is_empty() {
            let mut specs = vec![];
            if let Some((n, p)) = def {
                specs.push(ImportDeclarationSpecifier::new_import_default_specifier(t.gen(), t.bind(&n.alias, p), &t.b));
            }
            for (n, a, b) in &parts {
                specs.push(self.import_name(&n.name, &n.alias, *a, *b));
            }
            out.push(self.import(specs, &spec, spec_at, ImportOrExportKind::Value));
        }
        if *reexport {
            // MO-6e: a re-export's names again, each onto the leaf its import maps it to; one a plain import binds as well
            // is written as it is
            let mut from = at;
            let specs: Vec<ExportSpecifier<'a>> = rest
                .iter()
                .map(|n| {
                    let mapped = parts.iter().find(|(m, _, _)| m.alias == n.alias);
                    let (lp, ep) = match mapped {
                        Some((_, a, b)) if n.name != "default" => (again(*a), again(*b)),
                        // a name a plain import binds as well is mapped here, in the re-export's own text
                        None if plain.contains(&n.alias) && n.name == n.alias => {
                            let p = self.name(&n.name, sp, &mut from);
                            (p, p)
                        }
                        _ => (Place::GEN, Place::GEN),
                    };
                    let local = ModuleExportName::IdentifierName(t.name(&n.name, lp));
                    let exported = ModuleExportName::IdentifierName(t.name(&n.alias, if n.name == n.alias { lp } else { ep }));
                    let exported = if n.name == n.alias { ModuleExportName::IdentifierName(t.name(&n.alias, Place::GEN)) } else { exported };
                    let local = if n.name == n.alias { ModuleExportName::IdentifierName(t.name(&n.name, lp)) } else { local };
                    ExportSpecifier::new(t.gen(), local, exported, ImportOrExportKind::Value, &t.b)
                })
                .collect();
            out.push(Statement::new_export_from_declaration(t.gen(), t.vec(specs), t.string(&spec, Place::GEN), ImportOrExportKind::Value, None::<ArenaBox<'a, WithClause<'a>>>, &t.b));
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
    fn stmts(&mut self, ss: &[Stmt]) -> Vec<St<'a>> {
        // TY-2a: the statements after one that awaits, in a block of their own (`shadows`)
        let Some(k) = ss.iter().position(|s| has_await(std::slice::from_ref(s))).filter(|k| k + 1 < ss.len()) else { return self.stmts_plain(ss) };
        let mut out = self.stmts_plain(&ss[..=k]);
        let sh = self.shadows(&ss[k + 1..]);
        if sh.is_empty() {
            out.extend(self.stmts(&ss[k + 1..]));
            return out;
        }
        let mut inner = sh;
        inner.extend(self.stmts(&ss[k + 1..]));
        out.push(self.t.block(inner));
        out
    }
    fn stmts_plain(&mut self, ss: &[Stmt]) -> Vec<St<'a>> {
        let t = self.t;
        let mut out = vec![];
        for s in ss {
            let sp = s.span;
            let mut at = sp.start as usize;
            let here = || t.key(Place::atom(sp));
            match &s.k {
                StmtKind::Let { name, e, ty } => {
                    let nm = self.bind(name, sp, &mut at);
                    let a = self.ann(ty, sp, &mut at);
                    let v = self.expr(e, true, None);
                    out.push(t.var(here(), VariableDeclarationKind::Let, nm, a, Some(v), false));
                }
                StmtKind::Expr(e) => {
                    let v = self.expr(e, true, None);
                    out.push(t.expr_stmt(here(), v));
                }
                StmtKind::Return(e) => {
                    let v = e.as_ref().map(|e| self.expr(e, true, None));
                    out.push(t.ret(here(), v));
                }
                StmtKind::Throw(e) => {
                    let v = self.expr(e, true, None);
                    out.push(Statement::new_throw_statement(here(), v, &t.b));
                }
                StmtKind::Write { target, e } | StmtKind::Optimistic { target, e } => {
                    let tg = self.target(target, sp, &mut at);
                    let v = self.expr(e, true, None);
                    let set = if !target.path.is_empty() {
                        t.call_helper("setAt", None, vec![tg])
                    } else if !target.is_ctx() && self.aliased(&target.name) {
                        t.call_helper("set", Some(t.targs(vec![self.gen_ty(&format!("__w_{}", target.name))])), vec![tg])
                    } else {
                        t.call_helper("set", None, vec![tg])
                    };
                    let c = t.call(t.gen(), set, None, vec![Argument::from(v)]);
                    out.push(t.expr_stmt(here(), c));
                }
                StmtKind::Refresh(n) | StmtKind::Affects(n) => {
                    let p = self.name(n, sp, &mut at);
                    let v = Expression::new_unary_expression(t.gen(), UnaryOperator::Void, t.id(n, p), &t.b);
                    out.push(t.expr_stmt(t.gen(), v));
                }
                StmtKind::Action(body) => {
                    let ss = self.stmts(body);
                    let f = t.arrow_block(t.gen(), true, vec![], None, ss);
                    let c = t.call(t.gen(), f, None, vec![]);
                    let v = Expression::new_unary_expression(t.gen(), UnaryOperator::Void, c, &t.b);
                    out.push(t.expr_stmt(t.gen(), v));
                }
                StmtKind::Sif { c, t: th, f } => {
                    let v = self.expr(c, true, None);
                    let a = self.stmts(th);
                    let b = self.stmts(f);
                    out.push(Statement::new_if_statement(t.gen(), v, t.block(a), Some(t.block(b)), &t.b));
                }
                StmtKind::For { name, e, body } => {
                    let nm = self.bind(name, sp, &mut at);
                    let v = self.expr(e, true, None);
                    let ss = self.stmts(body);
                    let d = VariableDeclarator::new(t.gen(), BindingPattern::BindingIdentifier(t.boxed(nm)), None, None, false, &t.b);
                    let left = ForStatementLeft::new_variable_declaration(t.gen(), VariableDeclarationKind::Const, t.vec([d]), false, &t.b);
                    out.push(Statement::new_for_of_statement(t.gen(), false, left, v, t.block(ss), &t.b));
                }
                StmtKind::Try { body, catch_name, catch_classes, handler, fin, catch_at } => {
                    let b = self.stmts(body);
                    let h = handler.as_ref().map(|h| {
                        let mut hs = vec![];
                        if let Some(n) = catch_name {
                            let mut from = *catch_at as usize;
                            let v = t.as_(t.gen(), t.id("__e", Place::GEN), self.classes(catch_classes, sp, &mut from));
                            // the caught error's name where it is written (CP-8a, the parser's `catch_at`)
                            let at = (*catch_at as usize).checked_sub(0).filter(|&a| a != 0 && self.src.get(a..a + n.len()) == Some(n.as_str()));
                            hs.push(t.var(t.gen(), VariableDeclarationKind::Const, t.bind(n, Place::copy(n, at, Of { node: sp, found: false })), None, Some(v), false));
                        }
                        hs.extend(self.stmts(h));
                        let param = CatchParameter::new(t.gen(), BindingPattern::BindingIdentifier(t.boxed(t.bind("__e", Place::GEN))), None, &t.b);
                        t.boxed(CatchClause::new(t.gen(), Some(param), t.block_box(hs), &t.b))
                    });
                    let f = fin.as_ref().map(|f| {
                        let fs = self.stmts(f);
                        t.block_box(fs)
                    });
                    out.push(Statement::new_try_statement(t.gen(), t.block_box(b), h, f, &t.b));
                }
            }
        }
        out
    }
    fn target(&mut self, tg: &Target, within: Span, at: &mut usize) -> Ex<'a> {
        let t = self.t;
        let p = self.name(&tg.name, within, at);
        let mut s = if tg.is_ctx() { t.call_helper("use", None, vec![t.id(&tg.name, p)]) } else { t.id(&tg.name, p) };
        for seg in &tg.path {
            s = match seg {
                PathSeg::Name(n) => {
                    let mut p = self.name(n, within, at);
                    if let Some(c) = p.copy.as_mut() {
                        // the dot is written before it
                        c.lead = 0;
                    }
                    t.member(t.gen(), s, t.name(n, p), false)
                }
                PathSeg::Expr(e) => {
                    let i = self.expr(e, true, None);
                    Expression::new_computed_member_expression(t.gen(), s, i, false, &t.b)
                }
            };
        }
        s
    }

    // ---- expressions: `imp` imperative scope (a real `await`); `me` the equation being defined (its own `pre`) ----
    /// The expression, and a range onto its `.rx` span.
    fn expr(&mut self, e: &Expr, imp: bool, me: Option<&str>) -> Ex<'a> {
        let x = self.expr_text(e, imp, me);
        if e.span.is_none() {
            // a node the loader made has no span (CP-8a): its text is the compiler's, by design
            self.t.set_design(x.span());
        } else {
            self.t.set_atom(x.span(), e.span);
        }
        x
    }
    fn expr_text(&mut self, e: &Expr, imp: bool, me: Option<&str>) -> Ex<'a> {
        let t = self.t;
        let sp = e.span;
        let src_at = |text: &str| -> Option<usize> { (!sp.is_none() && sp.text(self.src) == text).then_some(sp.start as usize) };
        let of = Of { node: sp, found: false };
        macro_rules! go {
            ($x:expr) => {
                self.expr($x, imp, me)
            };
        }
        match &e.k {
            ExprKind::Lit(l) => {
                let text = j(l);
                let at = src_at(&text);
                t.raw(&text, Place::copy(&text, at, of))
            }
            ExprKind::Id(n) => {
                if language(n, self.declared.contains(n), self.set.conformance).is_some() {
                    self.used.insert(n.clone());
                }
                let at = src_at(n);
                t.id(n, Place::copy(n, at, of))
            }
            ExprKind::Pre { name, init } => {
                let mut from = sp.start as usize;
                if me == Some(name.as_str()) {
                    match init {
                        Some(i) => {
                            let v = go!(i);
                            t.call_helper("pre", None, vec![v])
                        }
                        None => t.call_helper("pre", Some(t.targs(vec![self.gen_ty("any")])), vec![]),
                    }
                } else {
                    let p = self.name(name, sp, &mut from);
                    let q = t.type_of(t.id_ref(name, p));
                    let iv: Vec<Ex<'a>> = init.as_ref().map(|i| go!(i)).into_iter().collect();
                    t.call_helper("pre", Some(t.targs(vec![q])), iv)
                }
            }
            ExprKind::Peek(x) | ExprKind::Latest(x) => go!(x),
            ExprKind::Pending(x) => {
                let v = go!(x);
                t.call_helper("pending", None, vec![v])
            }
            ExprKind::Await { e: x, init, stream } => {
                if imp {
                    let v = go!(x);
                    return t.await_(t.gen(), v);
                }
                let v = go!(x);
                let v = t.call_helper(if *stream { "awaitS" } else { "await_" }, None, vec![v]);
                match init {
                    Some(i) => {
                        let iv = go!(i);
                        t.call_helper("first", None, vec![v, iv])
                    }
                    None => v,
                }
            }
            ExprKind::If { c, t: a, f } => {
                let (c, a, f) = (go!(c), go!(a), go!(f));
                Expression::new_conditional_expression(t.gen(), c, a, f, &t.b)
            }
            ExprKind::Throw(x) => {
                let v = go!(x);
                t.call_helper("raise", None, vec![v])
            }
            ExprKind::Catch { e: x, name, classes, alt } => {
                let v = go!(x);
                let a = go!(alt);
                // the caught error's name and its classes, found in the expression's own text
                let mut from = sp.start as usize;
                let np = match name {
                    Some(n) => self.name(n, sp, &mut from),
                    None => Place::GEN,
                };
                let cls = self.classes(classes, sp, &mut from);
                let p = t.param(t.bind(name.as_deref().unwrap_or("__e"), np), false, Some(cls));
                let f = t.arrow(t.gen(), false, vec![p], a);
                t.call_helper("caught", None, vec![v, f])
            }
            ExprKind::Tpl(parts) => {
                let mut quasis = vec![];
                let mut xs = vec![];
                let mut cur = String::new();
                for p in parts {
                    match p {
                        TplPart::Str(s) => cur.push_str(&escape_tpl(s)),
                        TplPart::Expr(x) => {
                            quasis.push(std::mem::take(&mut cur));
                            xs.push(go!(x));
                        }
                    }
                }
                quasis.push(cur);
                t.template(quasis, xs)
            }
            ExprKind::Member { o, p, opt } => {
                // `.p` with its dot, so that a position just after the dot (what is being typed) is mapped too
                let dot = format!(".{p}");
                let at = (!sp.is_none() && sp.text(self.src).ends_with(dot.as_str())).then(|| sp.end as usize - dot.len());
                let call = match &o.k {
                    ExprKind::Id(on) => matches!(self.ref_parts.get(on), Some(crate::parse::Shape::Fields(fs)) if fs.iter().any(|f| &f.0 == p && f.1 == crate::parse::Part::Ref)),
                    _ => false,
                };
                let mut pp = Place::copy(&dot, at, of);
                if let Some(c) = pp.copy.as_mut() {
                    c.lead = 1;
                }
                let ov = go!(o);
                let m = t.chain(ov, |o| t.member(t.gen(), o, t.name(p, pp), *opt), *opt);
                if call {
                    t.chain(m, |f| t.call(t.gen(), f, None, vec![]), false) // MO-10b
                } else {
                    m
                }
            }
            ExprKind::Index { o, i, opt } => {
                let call = match (&o.k, &i.k) {
                    (ExprKind::Id(on), ExprKind::Lit(Lit::Num(v))) => matches!(self.ref_parts.get(on), Some(crate::parse::Shape::Items(items)) if *v >= 0.0 && v.fract() == 0.0 && items.get(*v as usize) == Some(&crate::parse::Part::Ref)),
                    _ => false,
                };
                let ov = go!(o);
                let iv = go!(i);
                let m = t.chain(ov, |o| Expression::new_computed_member_expression(t.gen(), o, iv, *opt, &t.b), *opt);
                if call {
                    t.chain(m, |f| t.call(t.gen(), f, None, vec![]), false) // MO-10b
                } else {
                    m
                }
            }
            ExprKind::StyleMap { css, .. } => t.raw(&class_map(css), Place::GEN),
            ExprKind::Call { f, args, targs } => {
                // MO-10a: a `ref` argument is an accessor
                let refs: Vec<bool> = match &f.k {
                    ExprKind::Id(g) => self.ref_fns.get(g).map(|d| if let JsDecl::Fn { refs, .. } = d { refs.clone() } else { vec![] }).unwrap_or_default(),
                    _ => vec![],
                };
                let fc = go!(f);
                let a: Vec<Argument<'a>> = args
                    .iter()
                    .enumerate()
                    .map(|(i, a)| {
                        if refs.get(i).copied().unwrap_or(false) {
                            let v = go!(a);
                            Argument::from(t.arrow(t.key(Place::atom(a.span)), false, vec![], v))
                        } else {
                            self.arg(a, imp, me)
                        }
                    })
                    .collect();
                // 07 §3: type arguments, as written
                let ta = targs.as_ref().map(|ty| t.raw_targs(ty, Place::GEN));
                t.chain(fc, |f| t.call(t.gen(), f, ta, a), false)
            }
            ExprKind::Arr(items) => {
                let xs = items
                    .iter()
                    .map(|a| match &a.k {
                        ExprKind::Spread(x) => {
                            let v = go!(x);
                            ArrayExpressionElement::SpreadElement(t.boxed(SpreadElement::new(t.key(Place::atom(a.span)), v, &t.b)))
                        }
                        _ => ArrayExpressionElement::from(go!(a)),
                    })
                    .collect();
                t.array(t.gen(), xs)
            }
            ExprKind::Rec(fields) => {
                // a key is written quoted: a range onto where it is written (its quotes too), in the record's own text
                let mut from = sp.start as usize;
                let fs = fields
                    .iter()
                    .map(|f| match f {
                        Field::Spread(x) => {
                            from = from.max(x.span.end as usize);
                            let v = go!(x);
                            t.spread_prop(v)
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
                            let kp = at.map_or(Place::GEN, |(a, n)| Place::atom(Span { start: a as u32, end: (a + n) as u32 }));
                            let vv = go!(v);
                            t.prop(key, kp, vv)
                        }
                    })
                    .collect();
                t.object(t.gen(), fs)
            }
            ExprKind::Spread(x) => go!(x), // (a spread is written where it stands: an array's item, a call's argument)
            ExprKind::Omit { e: x, keys } => {
                let mut a = vec![go!(x)];
                a.extend(keys.iter().map(|k| t.raw(&js_str(k), Place::GEN)));
                t.call_helper("omit", None, a)
            }
            ExprKind::Fn { params, body, stmts, ptypes } => {
                let mut from = sp.start as usize;
                let ps = self.params(params, ptypes, None, sp, &mut from); // 07 §3: a parameter's type
                let Some(ss) = stmts else {
                    let v = self.expr(body, imp, me);
                    return t.arrow(t.gen(), false, ps, v);
                };
                let was = std::mem::replace(&mut self.bound, bound_in(params, ss));
                let inner = self.stmts(ss);
                self.bound = was;
                t.arrow_block(t.gen(), has_await(ss), ps, None, inner)
            }
            ExprKind::ServerFn { params, ptypes, ret, body } => {
                let mut from = sp.start as usize;
                let ps = self.params(params, ptypes, None, sp, &mut from);
                let r = ret.as_ref().map(|r| {
                    let p = self.name(r, sp, &mut from);
                    t.raw_type(&format!("Promise<{r}>"), Place::GEN, &p.copy.map(|c| (8, c)).into_iter().collect::<Vec<_>>())
                });
                let inner = self.stmts(body);
                let f = t.arrow_block(t.gen(), true, ps, r, inner);
                // SF-1d: an async function, its wire checked (TY-5a)
                let w = t.call_helper("wire", None, vec![t.id("__f", Place::GEN), t.bool_(true)]);
                let seq = Expression::new_sequence_expression(t.gen(), t.vec([w, t.id("__f", Place::GEN)]), &t.b);
                let wrap = t.arrow(t.gen(), false, vec![t.param(t.bind("__f", Place::GEN), false, None)], seq);
                t.call(t.gen(), wrap, None, vec![Argument::from(f)])
            }
            ExprKind::Draft { seed, body } => {
                let s = go!(seed);
                let inner = self.stmts(body);
                let f = t.arrow_block(t.gen(), false, vec![t.param(t.bind("d", Place::GEN), false, None)], None, inner);
                t.call_helper("draft", None, vec![s, f])
            }
            ExprKind::Use(n) => {
                let mut from = sp.start as usize + 3;
                let p = self.name(n, sp, &mut from);
                t.call_helper("use", None, vec![t.id(n, p)])
            }
            ExprKind::Bin { op, l, r } => {
                let (l, r) = (go!(l), go!(r));
                match op.as_str() {
                    "&&" => Expression::new_logical_expression(t.gen(), l, LogicalOperator::And, r, &t.b),
                    "||" => Expression::new_logical_expression(t.gen(), l, LogicalOperator::Or, r, &t.b),
                    "??" => Expression::new_logical_expression(t.gen(), l, LogicalOperator::Coalesce, r, &t.b),
                    "," => Expression::new_sequence_expression(t.gen(), t.vec([l, r]), &t.b),
                    o => Expression::new_binary_expression(t.gen(), l, crate::oxc::binary(match o {
                        "==" => "===",
                        "!=" => "!==",
                        o => o,
                    }), r, &t.b),
                }
            }
            ExprKind::Un { op, e: x } => {
                let v = go!(x);
                let o = match op.as_str() {
                    "!" => UnaryOperator::LogicalNot,
                    "-" => UnaryOperator::UnaryNegation,
                    "+" => UnaryOperator::UnaryPlus,
                    "typeof" => UnaryOperator::Typeof,
                    "~" => UnaryOperator::BitwiseNot,
                    "void" => UnaryOperator::Void,
                    "delete" => UnaryOperator::Delete,
                    o => unreachable!("unary {o}"),
                };
                Expression::new_unary_expression(t.gen(), o, v, &t.b)
            }
        }
    }
    /// A call's argument: a spread where it stands.
    fn arg(&mut self, a: &Expr, imp: bool, me: Option<&str>) -> Argument<'a> {
        match &a.k {
            ExprKind::Spread(x) => {
                let v = self.expr(x, imp, me);
                Argument::new_spread_element(self.t.key(Place::atom(a.span)), v, &self.t.b)
            }
            _ => Argument::from(self.expr(a, imp, me)),
        }
    }

    // ---- views: JSX over Solid's JSX types ----
    /// A list of markup as a fragment (`null` when there is none).
    fn markup(&mut self, ms: &[Markup]) -> Ex<'a> {
        if ms.is_empty() {
            return self.t.null();
        }
        let kids = self.children(ms.iter());
        self.t.fragment(kids)
    }
    /// Markup's children, each on a line of its own: white space with a line break, which JSX drops (a layout, for a
    /// reader and for the line table, `line_table`).
    fn children<'m>(&mut self, ms: impl Iterator<Item = &'m Markup>) -> Vec<JSXChild<'a>> {
        self.depth += 1;
        let mut out = vec![];
        for m in ms {
            for c in self.child(m) {
                out.push(self.layout(self.depth));
                out.push(c);
            }
        }
        self.depth -= 1;
        if !out.is_empty() {
            out.push(self.layout(self.depth));
        }
        out
    }
    fn layout(&self, depth: usize) -> JSXChild<'a> {
        let t = self.t;
        let text = t.s(&format!("\n{}", "  ".repeat(depth + 1)));
        JSXChild::new_text(t.gen(), text, Some(text.into()), &t.b)
    }
    fn region(&mut self, decls: &[Decl], view: &[Markup]) -> Ex<'a> {
        if decls.is_empty() {
            return self.markup(view);
        }
        let t = self.t;
        let mut ss = self.decls(decls, false);
        let v = self.markup(view);
        ss.push(t.ret(t.gen(), Some(v)));
        self.scopes.pop();
        let f = t.arrow_block(t.gen(), false, vec![], None, ss);
        t.call(t.gen(), f, None, vec![])
    }
    /// `{x}`
    fn contain(&self, x: Ex<'a>, at: Place) -> JSXChild<'a> {
        JSXChild::new_expression_container(self.t.key(at), JSXExpression::from(x), &self.t.b)
    }
    /// A render prop's function: `(params) => (region)`, its parameters found in `within`.
    fn render_fn(&mut self, params: &[String], within: Span, decls: &[Decl], body: &[Markup]) -> Ex<'a> {
        let t = self.t;
        let mut from = within.start as usize;
        let ps = params.iter().map(|q| t.param(self.bind(q, within, &mut from), false, None)).collect();
        let v = self.region(decls, body);
        t.arrow(t.gen(), false, ps, v)
    }
    fn child(&mut self, m: &Markup) -> Vec<JSXChild<'a>> {
        let t = self.t;
        let sp = m.span;
        match &m.kind {
            MarkupKind::Text(s) => vec![self.contain(t.raw(&js_str(s), Place::GEN), Place::GEN)],
            MarkupKind::Style(_) => vec![],
            MarkupKind::Read(e) => {
                let v = self.expr(e, false, None);
                vec![self.contain(v, Place::atom(sp))]
            }
            MarkupKind::El { tag, attrs, children } => {
                if tag.is_empty() {
                    let kids = self.children(children.iter());
                    return vec![self.frag_child(kids)];
                }
                let made = self.element_of(m, tag, attrs, children);
                // markup the loader made (a render prop it forwards) has no span (CP-8a): the compiler's, by design
                if sp.is_none() {
                    for c in &made {
                        t.set_design(c.span());
                    }
                }
                made
            }
            _ => self.child_other(m),
        }
    }
    fn element_of(&mut self, m: &Markup, tag: &str, attrs: &[Attr], children: &[Markup]) -> Vec<JSXChild<'a>> {
        let t = self.t;
        let sp = m.span;
        {
            {
                let tag_at = (!sp.is_none() && sp.text(self.src)[1..].starts_with(tag)).then_some(sp.start as usize + 1);
                let mut a: Vec<JSXAttributeItem<'a>> = vec![];
                for at in attrs {
                    // 07 §4: a spread, as JSX's
                    if at.name == "..." {
                        let v = self.expr(&at.e, false, None);
                        a.push(JSXAttributeItem::new_spread_attribute(t.gen(), v, &t.b));
                        continue;
                    }
                    let name_at = (!at.span.is_none() && at.span.text(self.src) == at.name).then_some(at.span.start as usize);
                    // (an attribute the loader adds has no span, CP-8a: the compiler's, by design)
                    let np = if at.span.is_none() { Place::DESIGN } else { Place::copy(&at.name, name_at, Of { node: at.span, found: false }) };
                    let name = self.attr_name(&at.name, np);
                    // MO-11t: a component given by name to a prop typed `View` is the component applied, which is what
                    // the library's type takes (an element) and what types its props (it is given none)
                    if let Some(n) = self.views.given(tag, &at.name, &at.e) {
                        let n_at = (!at.e.span.is_none() && at.e.span.text(self.src) == n).then_some(at.e.span.start as usize);
                        let el = self.element(n, Place::copy(n, n_at, Of { node: at.e.span, found: false }), vec![], None);
                        let v = JSXAttributeValue::new_expression_container(t.gen(), JSXExpression::from(el), &t.b);
                        a.push(JSXAttributeItem::new_attribute(t.gen(), name, Some(v), &t.b));
                        continue;
                    }
                    let v = if matches!(at.e.k, ExprKind::Lit(Lit::Bool(true))) {
                        None
                    } else {
                        let x = self.expr(&at.e, is_handler(&at.name), None);
                        Some(JSXAttributeValue::new_expression_container(t.gen(), JSXExpression::from(x), &t.b))
                    };
                    a.push(JSXAttributeItem::new_attribute(t.gen(), name, v, &t.b));
                }
                let tag_span = tag_at.map_or(Span::NONE, |at| Span { start: at as u32, end: (at + tag.len()) as u32 });
                // RG-4c: optional, or plain content is taken as well
                if self.loose.contains(tag) {
                    let el = self.element("V$", Place::atom(tag_span), a, None);
                    let f = t.arrow(t.gen(), false, vec![t.param(t.bind("V$", Place::GEN), false, None)], el);
                    let shown = t.call_helper("view", None, vec![t.raw(tag, Place::copy(tag, tag_at, Of { node: sp, found: false }))]);
                    return vec![self.contain(t.call(t.gen(), f, None, vec![Argument::from(shown)]), Place::GEN)];
                }
                // RG-4c: the view a context holds, shown with what its type says
                if let Some(u) = crate::modules::used_in(tag) {
                    // (the tag stands where it was written: an argument it lacks is reported there)
                    let el = self.element("V$", Place::atom(tag_span), a, None);
                    let f = t.arrow(t.gen(), false, vec![t.param(t.bind("V$", Place::GEN), false, None)], el);
                    let held = t.call_helper("use", None, vec![t.raw(u, Place::copy(u, tag_at.map(|x| x + 4), Of { node: sp, found: false }))]);
                    return vec![self.contain(t.call(t.gen(), f, None, vec![Argument::from(held)]), Place::GEN)];
                }
                let mut tag_p = Place::copy(tag, tag_at, Of { node: sp, found: false });
                let close_at = self.src.get(..sp.end as usize).filter(|s| !sp.is_none() && s.ends_with(&format!("</{tag}>"))).map(|_| sp.end as usize - tag.len() - 1);
                let mut close_p = Place::copy(tag, close_at, Of { node: sp, found: false });
                // MO-11q: a namespace's member, `Select.Root` in the `.rx`, is `Select$Root` after the loader — not the same
                // text, so a range onto the member as written (an error on the tag, a prop it lacks, is placed there)
                if tag_at.is_none() && tag.contains('$') && !sp.is_none() {
                    let dotted = tag.replace('$', ".");
                    let text = sp.text(self.src);
                    if text[1..].starts_with(dotted.as_str()) {
                        tag_p = Place::atom(Span { start: sp.start + 1, end: sp.start + 1 + dotted.len() as u32 });
                    }
                    if close_at.is_none() && text.ends_with(&format!("</{dotted}>")) {
                        let at = sp.end - dotted.len() as u32 - 1;
                        close_p = Place::atom(Span { start: at, end: at + dotted.len() as u32 });
                    }
                }
                // MO-11k: named render props are attributes
                let named: Vec<&Markup> = children.iter().filter(|c| matches!(&c.kind, MarkupKind::Mview { prop: Some(_), .. })).collect();
                for v in &named {
                    let MarkupKind::Mview { prop: Some(p), params, decls, body } = &v.kind else { continue };
                    // the prop's name where the render prop writes it
                    let pp = self.name(p, v.span, &mut (v.span.start as usize));
                    let f = self.render_fn(params, v.span, decls, body);
                    let x = JSXAttributeValue::new_expression_container(t.gen(), JSXExpression::from(f), &t.b);
                    a.push(JSXAttributeItem::new_attribute(t.gen(), self.attr_name(p, pp), Some(x), &t.b));
                }
                let kids: Vec<&Markup> = children.iter().filter(|c| !matches!(&c.kind, MarkupKind::Mview { prop: Some(_), .. })).collect();
                if kids.is_empty() {
                    return vec![self.element_child(tag, tag_p, a, None)];
                }
                let cs = self.children(kids.into_iter());
                vec![self.element_child(tag, tag_p, a, Some((cs, close_p)))]
            }
        }
    }
    fn child_other(&mut self, m: &Markup) -> Vec<JSXChild<'a>> {
        let t = self.t;
        let sp = m.span;
        match &m.kind {
            MarkupKind::Text(_) | MarkupKind::Style(_) | MarkupKind::Read(_) | MarkupKind::El { .. } => unreachable!(),
            MarkupKind::Mif { c, t: th, t_decls, f, f_decls } => {
                let v = self.expr(c, false, None);
                let a = self.region(t_decls, th);
                let b = self.region(f_decls, f);
                vec![self.contain(Expression::new_conditional_expression(t.gen(), v, a, b, &t.b), Place::GEN)]
            }
            MarkupKind::Mview { params, decls, body, .. } => {
                // MO-11k: the render prop, as the function the component's types expect
                let f = self.render_fn(params, sp, decls, body);
                vec![self.contain(f, Place::GEN)]
            }
            MarkupKind::Mfor { name, xs, decls, body } => {
                let mut from = sp.start as usize;
                let nm = self.bind(name, sp, &mut from);
                let v = self.expr(xs, false, None);
                let r = self.region(decls, body);
                let f = t.arrow(t.gen(), false, vec![t.param(nm, false, None)], r);
                vec![self.contain(t.call_helper("each", None, vec![v, f]), Place::GEN)]
            }
            MarkupKind::Loading { on, fallback, decls, body } => {
                let mut out = vec![];
                if let Some(on) = on {
                    let v = self.expr(on, false, None);
                    out.push(self.contain(Expression::new_unary_expression(t.gen(), UnaryOperator::Void, v, &t.b), Place::GEN));
                }
                let fb = self.markup(fallback);
                out.push(self.contain(fb, Place::GEN));
                let r = self.region(decls, body);
                out.push(self.contain(r, Place::GEN));
                out
            }
            MarkupKind::Portal { to, decls, body } => {
                let mut out = vec![];
                if let Some(to) = to {
                    let v = self.expr(to, false, None);
                    out.push(self.contain(Expression::new_unary_expression(t.gen(), UnaryOperator::Void, v, &t.b), Place::GEN));
                }
                let r = self.region(decls, body);
                out.push(self.contain(r, Place::GEN));
                out
            }
            MarkupKind::Errored { fallback, decls, body, err_name, classes } => {
                // the error's name and its classes where the `errored` writes them
                let mut from = sp.start as usize;
                let np = match err_name {
                    Some(n) => self.name(n, sp, &mut from),
                    None => Place::GEN,
                };
                let cls = self.classes(classes, sp, &mut from);
                let p = t.param(t.bind(err_name.as_deref().unwrap_or("__err"), np), false, Some(cls));
                let fb = self.markup(fallback);
                let f = t.arrow(t.gen(), false, vec![p], fb);
                let none = Expression::new_ts_non_null_expression(t.gen(), t.null(), &t.b);
                let c = t.call(t.gen(), f, None, vec![Argument::from(none)]);
                let r = self.region(decls, body);
                vec![self.contain(c, Place::GEN), self.contain(r, Place::GEN)]
            }
        }
    }
    fn frag_child(&self, kids: Vec<JSXChild<'a>>) -> JSXChild<'a> {
        let t = self.t;
        JSXChild::new_fragment(t.gen(), JSXOpeningFragment::new(t.gen(), &t.b), t.vec(kids), JSXClosingFragment::new(t.gen(), &t.b), &t.b)
    }
    /// An attribute's name: a word, or `ns:name`.
    fn attr_name(&self, name: &str, p: Place) -> JSXAttributeName<'a> {
        let t = self.t;
        match name.split_once(':') {
            Some((ns, n)) => JSXAttributeName::new_namespaced_name(t.gen(), JSXIdentifier::new(t.key(p), t.s(ns), &t.b), JSXIdentifier::new(t.gen(), t.s(n), &t.b), &t.b),
            None => JSXAttributeName::new_identifier(t.key(p), t.s(name), &t.b),
        }
    }
    /// An element's name as oxc's parser reads it: lowercase or hyphenated a `JSXIdentifier`, else a reference, and a
    /// member (`Kit.Part`) a member expression; its first piece is `p`'s.
    fn tag_name(&self, tag: &str, p: Place) -> JSXElementName<'a> {
        let t = self.t;
        let parts: Vec<&str> = tag.split('.').collect();
        if parts.len() == 1 {
            if tag.as_bytes()[0].is_ascii_lowercase() || tag.contains('-') {
                return JSXElementName::Identifier(t.boxed(JSXIdentifier::new(t.key(p), t.s(tag), &t.b)));
            }
            return JSXElementName::new_identifier_reference(t.key(p), t.s(tag), &t.b);
        }
        let mut c = p.copy;
        if let Some(c) = c.as_mut() {
            c.len = tag.len() as u32;
        }
        let mut o = JSXMemberExpressionObject::new_identifier_reference(t.key(Place { copy: c, ..p }), t.s(parts[0]), &t.b);
        let mut last = None;
        for (i, q) in parts[1..].iter().enumerate() {
            let m = JSXMemberExpression::new(t.gen(), o, JSXIdentifier::new(t.gen(), t.s(q), &t.b), &t.b);
            if i + 2 == parts.len() {
                last = Some(m);
                break;
            }
            o = JSXMemberExpressionObject::MemberExpression(t.boxed(m));
        }
        JSXElementName::MemberExpression(t.boxed(last.unwrap()))
    }
    /// `<tag attrs />`, or `<tag attrs>kids</tag>` (the closing tag `close`'s).
    fn element(&self, tag: &str, p: Place, attrs: Vec<JSXAttributeItem<'a>>, kids: Option<(Vec<JSXChild<'a>>, Place)>) -> Ex<'a> {
        let t = self.t;
        let (o, cs, c) = self.element_parts(tag, p, attrs, kids);
        Expression::new_jsx_element(t.gen(), o, cs, c, &t.b)
    }
    fn element_child(&self, tag: &str, p: Place, attrs: Vec<JSXAttributeItem<'a>>, kids: Option<(Vec<JSXChild<'a>>, Place)>) -> JSXChild<'a> {
        let t = self.t;
        let (o, cs, c) = self.element_parts(tag, p, attrs, kids);
        JSXChild::new_element(t.gen(), o, cs, c, &t.b)
    }
    #[allow(clippy::type_complexity)]
    fn element_parts(&self, tag: &str, p: Place, attrs: Vec<JSXAttributeItem<'a>>, kids: Option<(Vec<JSXChild<'a>>, Place)>) -> (ArenaBox<'a, JSXOpeningElement<'a>>, ArenaVec<'a, JSXChild<'a>>, Option<ArenaBox<'a, JSXClosingElement<'a>>>) {
        let t = self.t;
        let open = t.boxed(JSXOpeningElement::new(t.gen(), self.tag_name(tag, p), None::<ArenaBox<'a, TSTypeParameterInstantiation<'a>>>, t.vec(attrs), &t.b));
        match kids {
            None => (open, t.vec([]), None),
            Some((cs, cp)) => {
                let close = t.boxed(JSXClosingElement::new(t.gen(), self.tag_name(tag, cp), &t.b));
                (open, t.vec(cs), Some(close))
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
        assert!(main.code.ends_with("\ndeclare const __main: __.Main;\nexport default __main;\n"), "{}", main.code);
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
