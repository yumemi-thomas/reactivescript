//! The checker: spec/08-constraints.md, ported from `ref/src/check.ts`. Every diagnostic is an error (CN-1a); codes keep
//! Solid's names where one exists (CN-1b); `rule` is the spec rule enforced. Names resolve lexically (RG-7a); provisions
//! resolve through the static application tree (RG-7b). The walk also records the resolved model (CP-6, `model.rs`).
//!
//! The port keeps the reference's structure — a walk that records readers, applications, actions and provisions, lazy row
//! and failure thunks over symbols, and a resolution over the application tree after the walk — so that its verdicts,
//! messages and their order are the reference's (`ref/crate.ts` diffs them on every scenario program).

use crate::parse::JsTrim;
use crate::ast::*;
use crate::content::{carried_by, misnested, misnested_inside, Shape, P_CLOSERS, P_SCOPE, USE};
use crate::infer::{action_joins, action_waits, held_word, inferred_action, run_findings, scalar_type, trigger_text, Code, RunOpts};
use crate::model::{ModelBuilder, ModelSymbol};
use crate::modules::{other_mention, shown, shown_in, takes_view, view_uses, ModuleSet, Shown};
static JS_EXT: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| regex::Regex::new(r"\.[cm]?[jt]sx?$").unwrap());
use crate::names::{builtin, builtin_member_missing, harness_reason, language, platform_method, platform_target, scalar, sync_dispatch, whole_object, Lang};
use crate::parse::{closes, js_trim, split_top, type_words, JsDecl, Part, Shape as FShape, Words};
use crate::signature::{Catch, CompSig, ExportSig, HostSite, Hosted, ModSig, Own, PropSig, SigParam, ViewSig, HOLD};
use indexmap::{IndexMap, IndexSet};
use regex::Regex;
use std::cell::{Cell, RefCell};
use std::collections::{HashMap, HashSet};
use std::sync::LazyLock;

/// W-1a, C-3 (2026-11-30): where a value may hold the program's state — the default-deny reading both rules stand on.
#[path = "origins.rs"]
mod origins;
use origins::{BusyKey, Link, OvAdd, OvEntry};

#[derive(Debug, Clone, PartialEq)]
pub struct Diagnostic {
    pub code: String,
    pub rule: String,
    pub line: i64,
    pub msg: String,
    pub file: Option<String>,
    /// the expression, name or node it is about (its anchor, spec/99 *Where a diagnostic is*), in `file`'s text; `None`:
    /// placed on its line alone
    pub at: Option<At>,
}
impl Diagnostic {
    /// As `ref/` prints one; `file`: the file named where the diagnostic names none. An anchored one has `col` and `end`
    /// (`{line, col}`, just past it), 1-based UTF-16 columns.
    pub fn write(&self, j: &mut crate::json::Json, file: Option<&str>) {
        j.obj();
        j.f_str("code", &self.code);
        j.f_str("rule", &self.rule);
        j.f_int("line", self.line);
        if let Some(a) = &self.at {
            j.f_int("col", a.col as i64);
            j.key("end");
            j.obj();
            j.f_int("line", a.end_line);
            j.f_int("col", a.end_col as i64);
            j.end();
        }
        j.f_str("msg", &self.msg);
        j.f_ostr("file", self.file.as_deref().or(file));
        j.end();
    }
}

/// MO-10k: the builtins that answer a primitive, whatever they are given
/// MO-10i (closed 2026-11-22): what is called on a draft is a method of plain data, by name — an Array's, a Map's, a
/// Set's, a string's or a number's. `DRAFT_CALLBACKS` are the ones that call a function they are given, now, with parts of
/// the data.
const DRAFT_METHODS: &[&str] = &[
    "push", "pop", "shift", "unshift", "splice", "reverse", "fill", "copyWithin", "includes", "indexOf", "lastIndexOf", "at", "slice", "concat", "join", "flat", "keys", "values", "entries", "with", "toReversed", "toSpliced",
    "set", "get", "has", "add", "delete", "clear",
    "trim", "trimStart", "trimEnd", "toUpperCase", "toLowerCase", "startsWith", "endsWith", "padStart", "padEnd", "split", "replace", "replaceAll", "charAt", "charCodeAt", "codePointAt", "substring", "repeat", "normalize", "localeCompare", "match", "search",
    "toFixed", "toPrecision", "toString", "toLocaleString", "valueOf", "hasOwnProperty",
];
const DRAFT_CALLBACKS: &[&str] = &["forEach", "map", "filter", "find", "findIndex", "findLast", "findLastIndex", "some", "every", "flatMap", "reduce", "reduceRight", "sort", "toSorted"];
/// W-1a: an Array's methods that change it in place.
/// W-1a (2026-11-29, N5): an Array's methods that answer a row of it, and those that answer a new list of its rows.
const ROW_PICKS: &[&str] = &["find", "findLast", "at"];
const ROW_COPIES: &[&str] = &["filter", "slice", "concat", "flat", "toSorted", "toReversed", "toSpliced", "with"];
const ARRAY_MUTATORS: &[&str] = &["push", "pop", "shift", "unshift", "splice", "sort", "reverse", "fill", "copyWithin"];
/// W-1a (2026-11-29): the methods that change a Map, a Set or a Date in place (and a WeakMap's, a WeakSet's).
fn builtin_mutators(kind: &str) -> &'static [&'static str] {
    match kind {
        "Map" => &["set", "delete", "clear"],
        "WeakMap" => &["set", "delete"],
        "Set" => &["add", "delete", "clear"],
        "WeakSet" => &["add", "delete"],
        "Date" => &["setDate", "setFullYear", "setHours", "setMilliseconds", "setMinutes", "setMonth", "setSeconds", "setTime", "setUTCDate", "setUTCFullYear", "setUTCHours", "setUTCMilliseconds", "setUTCMinutes", "setUTCMonth", "setUTCSeconds", "setYear"],
        _ => &[],
    }
}
/// EF-5's cleanup shapes: a `return` of a closure anywhere in the body, a closure as its last expression, or an expression body that is one.
fn returns_closure(f: &Expr) -> bool {
    fn in_stmts(ss: &[Stmt]) -> bool {
        ss.iter().any(|s| match &s.k {
            StmtKind::Return(Some(Expr { k: ExprKind::Fn { .. }, .. })) => true,
            StmtKind::Sif { t, f, .. } => in_stmts(t) || in_stmts(f),
            StmtKind::For { body, .. } => in_stmts(body),
            StmtKind::Try { body, handler, fin, .. } => in_stmts(body) || handler.as_deref().is_some_and(in_stmts) || fin.as_deref().is_some_and(in_stmts),
            _ => false,
        })
    }
    match &f.k {
        ExprKind::Fn { stmts: None, body, .. } => matches!(body.k, ExprKind::Fn { .. }),
        ExprKind::Fn { stmts: Some(ss), .. } => in_stmts(ss) || matches!(ss.last().map(|s| &s.k), Some(StmtKind::Expr(Expr { k: ExprKind::Fn { .. }, .. }))),
        _ => false,
    }
}

fn is_handler(attr: &str) -> bool {
    crate::awaits::is_handler(attr)
}
fn is_upper_tag(tag: &str) -> bool {
    tag.as_bytes().first().is_some_and(|c| c.is_ascii_uppercase())
}
static ROW_WORDS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^((?:io|pending|lane|fails\([^)]*\))\s+)+").unwrap());
static DOLLAR_PARAM: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^\$\d+$").unwrap());
/// The first context read in it, as written (`use c`): what a fn reaches that makes its call a region of its own.
fn first_use<'a>(n: Node<'a>) -> Option<&'a str> {
    if let Node::E(Expr { k: ExprKind::Use(c), .. }) = n {
        return Some(c);
    }
    children(n, true).into_iter().find_map(first_use)
}
static AT_SUFFIX: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"@\d+$").unwrap());

/// `s.split(/\s+(?![^(]*\))/)`: whitespace runs, except those inside a parenthesis.
fn split_rows(s: &str) -> Vec<String> {
    let mut out = vec![];
    let mut cur = String::new();
    let chars: Vec<(usize, char)> = s.char_indices().collect();
    let mut k = 0;
    while k < chars.len() {
        let (_, c) = chars[k];
        if crate::parse::js_ws(c) {
            let mut j = k;
            while j < chars.len() && crate::parse::js_ws(chars[j].1) {
                j += 1;
            }
            let after = if j < chars.len() { &s[chars[j].0..] } else { "" };
            let inside = match after.find(['(', ')']) {
                Some(i) => after.as_bytes()[i] == b')',
                None => false,
            };
            if inside {
                for (_, c) in &chars[k..j] {
                    cur.push(*c);
                }
            } else {
                out.push(std::mem::take(&mut cur));
            }
            k = j;
        } else {
            cur.push(c);
            k += 1;
        }
    }
    out.push(cur);
    out
}

/// A context key (`file#name`, `@n` for one declared in a block) → its name.
pub fn key_name(k: &str) -> String {
    let last = k.split('#').last().unwrap_or("");
    AT_SUFFIX.replace(last, "").to_string()
}

type RId = usize;
type SId = usize;
type EId = usize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum SymKind {
    Source,
    Eq,
    Props,
    Value,
    Fn,
    Action,
    Comp,
    Import,
    ErrClass,
    Context,
    Server,
}
impl SymKind {
    pub fn as_str(self) -> &'static str {
        match self {
            SymKind::Source => "source",
            SymKind::Eq => "eq",
            SymKind::Props => "props",
            SymKind::Value => "value",
            SymKind::Fn => "fn",
            SymKind::Action => "action",
            SymKind::Comp => "comp",
            SymKind::Import => "import",
            SymKind::ErrClass => "errclass",
            SymKind::Context => "context",
            SymKind::Server => "server",
        }
    }
    fn reactive(self) -> bool {
        matches!(self, SymKind::Source | SymKind::Eq | SymKind::Props)
    }
}

struct Region {
    id: usize,
    depth: i64,
    parent: Option<RId>,
    component: Option<RId>,
    is_component_root: bool,
    provides: IndexSet<String>,
    catches: Option<Catch>,
    /// children passed to a component: (the component's root, the site)
    kids: Option<(RId, RId)>,
    /// RG-4c: of what is given a component, the view of another name it is
    kids_view: Option<String>,
    /// MO-11a: a declared JS component's root
    js: bool,
    sig: Option<CompSig>,
    /// E-5a: a component root's identity across modules (`file#name`), for what its props are given
    key: Option<String>,
    /// MO-11u: a declared JS component some fn of its declaration `renders(…)` beneath: `declaration#Name`
    host_key: Option<String>,
    /// RG-6a: the region of a fn's calls
    fn_sym: Option<SId>,
    /// MO-6g: the children of a component that is not known (unbound, or a stand-in): what it provides and catches is
    /// not known, so nothing beneath it is said to escape it
    opaque: bool,
}

/// RG-4c: what is given to a context that holds a view, around a place: a view of the walked component (`own`), markup
/// written there, or a value.
#[derive(Clone)]
struct Carrier<'a> {
    key: String,
    own: Option<String>,
    content: Option<(Vec<&'a Markup>, EId)>,
    text: bool,
}
/// What a carrier holds, by a name: the markup (by its first node), text, or a view of the component given on.
fn carrier_id(x: &Carrier) -> String {
    match &x.content {
        Some((ms, _)) => format!("c{}", ms.first().map(|m| m.id().index()).unwrap_or(0)),
        None if x.text => "t".into(),
        None => format!("o{}", x.own.clone().unwrap_or_default()),
    }
}
fn put_at(sh: &mut Shape, f: &str, anc: Vec<String>) {
    if f == "children" {
        sh.children_at.push(anc);
    } else {
        sh.views_at.entry(f.to_string()).or_default().push(anc);
    }
}
#[derive(Clone)]
struct PropRef {
    comp: RId,
    field: String,
    pre: Vec<Catch>,
    /// RG-4c, read through a context that holds a view: the block that provides it, above every place that shows it
    from: Option<RId>,
}
#[derive(Clone, Default)]
struct Fails {
    cls: IndexSet<String>,
    props: Vec<PropRef>,
}
impl Fails {
    fn add(&mut self, b: Fails) {
        for x in b.cls {
            self.cls.insert(x);
        }
        self.props.extend(b.props);
    }
}

enum RowsT<'a> {
    Expr { e: &'a Expr, env: EId, cache: Option<IndexSet<String>>, busy: bool },
    Fixed(IndexSet<String>),
}
enum FailsT<'a> {
    Expr { e: &'a Expr, env: EId, cache: Option<Fails>, busy: bool },
    Fixed(IndexSet<String>),
}
enum ServerRejects<'a> {
    Body { body: &'a [Stmt], env: EId, cache: Option<IndexSet<String>> },
    Fixed(IndexSet<String>),
}

#[derive(Clone)]
struct CtxInfo {
    key: String,
    source: bool,
    dflt: bool,
    contract: Option<(IndexSet<String>, IndexSet<String>)>,
    /// its declared type, the row words taken out (MO-10k: read a step at a time, as a declared result's is)
    ty: Option<String>,
    /// RG-4c: it holds a view (whether one with a parameter, and the parameter's type)
    view: Option<(bool, Option<String>)>,
}

/// MO-10k: the kind of value the checker confines by mention (`Checker::tainted`)
#[derive(Clone, Copy, PartialEq, Eq, Hash)]
enum Taint {
    /// E-10, E-5a: the instance a declared primitive made
    Instance,
}
struct Sym<'a> {
    kind: SymKind,
    name: String,
    region: RId,
    line: i64,
    question: bool,
    io: bool,
    /// a fn's parameter: never a write target (O-4)
    param: bool,
    instantiating: bool,
    params: Option<Vec<SigParam>>,
    captures: Vec<SId>,
    /// what calling that value can return holding (O-3); None: as `captures`
    ret_captures: Option<Vec<SId>>,
    /// O-3: not a name but a prop's argument, stored — its captures are the caller's ("*": all of props)
    prop_of: Option<(RId, String)>,
    /// RG-4c: the parameter of a view given to an .rx component (its symbol, the field it is given for): its props
    view_of: Option<(SId, String)>,
    maps_records: bool,
    /// a declared equation, and whether it is deferred: a guess may sit over one that is not (AC-3, ST-5c)
    eq_decl: Option<bool>,
    rows: Option<RowsT<'a>>,
    comp: Option<&'a Decl>,
    expr: Option<(&'a Expr, EId)>,
    comp_region: Option<RId>,
    comp_env: Option<EId>,
    fails_t: Option<FailsT<'a>>,
    fn_tail: Option<(&'a Expr, EId)>,
    rejects: Option<IndexSet<String>>,
    imported: Option<String>,
    ctx: Option<CtxInfo>,
    side: Option<Side>,
    io_via: Option<String>,
    server_rejects: Option<ServerRejects<'a>>,
    fn_decl: Option<&'a Decl>,
    decl_env: Option<EId>,
    /// C-3 (2026-11-29): an action of this module — its body, read in `decl_env`, is what an apply's call of it writes
    action_decl: Option<&'a Decl>,
    /// MO-10: a declared JS primitive (a fn) or an instance of one, or a part of it (an equation): what its result is
    foreign: Option<FShape>,
    /// RFC 14: bound from a field of an instance (`w = size.width`), which tracks (MO-10b)
    via_field: bool,
    /// MO-6g: a name an import cannot give — its module is not there or does not parse, the specifier is `""`, or the module
    /// does not export it: every use accepts it as what the use asks (a component of any props, a value, a function callable
    /// anywhere), so the one mistake is said once, at the import
    standin: bool,
    /// E-5a: a `for` row's binding — the list it is a row of
    row_of: Option<(&'a Expr, EId)>,
    /// W-1a (2026-11-29): a turn of an imperative loop, `for (const t of e)` — the row itself, as `e` holds it
    turn_of: Option<(&'a Expr, EId)>,
    /// W-1a (2026-11-30, the fourth review's N4-6): a `catch`'s binding — what its `try` throws (`thrown_in`)
    thrown: Option<(Vec<&'a Expr>, EId)>,
    /// MO-10l: a JS fn's result parts — `ref` items of its tuple, `ref` fields of its record — that wait or fail where
    /// they are read (part, holds, classes); on a binding of its result too. MO-10f: the same of a prop's fields, by the
    /// component's props type
    held: Vec<(String, bool, Vec<String>)>,
    /// MO-8y: a JS fn whose row marks fields of a result it names by its type and does not write out — and a name bound
    /// to such a result: what its other functions do is not said
    unwritten: bool,
    /// MO-8y: the functions of such a result an `extend` row marks `io`
    io_fields: Vec<String>,
    /// MO-10g: where a declared fn's row types a callback the library computes with — a parameter that is a function
    /// with no `handler` (`.0`), the fields of an options record that are functions answering a value (`.1`)
    pure_cbs: Vec<Option<(bool, Vec<String>)>>,
    /// MO-10l: a JS fn whose whole result is an accessor that waits or fails (holds, classes)
    waits: Option<(bool, Vec<String>)>,
    /// MO-10g: where a declared JS fn takes callbacks, by parameter
    cbs: Vec<Option<(bool, Vec<String>)>>,
    /// C-3 (2026-12-01, the sixth review's N6-1): a callback parameter written `listener(target[, type])`, by parameter:
    /// the index of `target`, and of `type`
    listens: Vec<crate::parse::Listens>,
    /// MO-12b: the JS contexts a declared hook reads (keys) — a use at each call
    /// R-io-3: an import — the parts of its value (a fn's: of its result) that are actions, as paths
    action_parts: Vec<String>,
    /// R-io-3d: a closure's parameter, bound for a reading of its body — the statement closures it is given (B3)
    cl_parts: Vec<String>,
    /// R-io-3e: an import's callers, or a closure's parameter bound for a reading of its body
    call_parts: Vec<String>,
    /// R-io-3e: a closure's parameter that is an item of a list a calling method runs over
    item_src: Option<(&'a Expr, EId)>,
    /// R-io-3f: an action's parameter — what the calls of the action in the module give it
    given_at: Option<(SId, usize)>,
    /// R-io-3d: a closure's parameter — what the call the closure is written in may hand it (its other arguments, what it is called on)
    may_get: Option<Vec<(&'a Expr, EId)>>,
    /// MO-9b, W2: an imported fn's row, `calls(…)`: the paths of each parameter it calls while it runs
    calls: Vec<Vec<String>>,
    /// MO-13i: an imported fn, the parts of its result where they are known
    result: Option<crate::signature::Res>,
    /// MO-13i: an instantiating fn of this module, the names its body declares
    fn_decls: Option<HashSet<&'a str>>,
    needs: Vec<String>,
    /// MO-12c: the JS contexts a declared factory's component provides to what it renders
    gives: Vec<String>,
    /// MO-11i: how a declared factory (and the component it made) nests what it is given: (kids field, component field)
    nests: Option<(String, String)>,
    /// MO-11u: a declared JS fn `renders(H)` — H's key (`declaration#H`), its name as written, and the contexts H itself
    /// uses and provides
    renders_in: Option<(String, String, Vec<String>)>,
    /// MO-10i (2026-11-22): a closure bound to this name that is used only as the callback of a function that hands it a
    /// draft: the parameter positions that are drafts
    updater: Option<Vec<usize>>,
    /// EF-5a (2026-11-22): a declared JS fn whose result undoes the call (a subscription's disposer): the declared
    /// type that says so, `() => void` or `{ unsubscribe: () => void }` (`ty_undoes`)
    disposer: Option<String>,
    /// MO-10k: a declared JS fn's result type as written (rows and `ref` taken out), and on a binding of its result or
    /// of a part of it, that part's: the closed set of what the value answers (`ty_step`)
    ret_ty: Option<String>,
    /// MO-10b (2026-11-26): a declared fn's result type where it marks a function part `io`
    ret_io: Option<String>,
    /// MO-8t: a declared JS value's type (`export const client: { … }`), read a step at a time as a declared result's is
    const_ty: Option<String>,
    /// MO-8k: a JS import with no declaration in any of the four places: its specifier
    undeclared: Option<String>,
    /// N8-3 (2026-12-03): a JS import as the program writes it — the export's name, the local name, the specifier — and the
    /// declaration file that holds its row (none: no declaration), and whether that row is a class's (`export class C(…)`):
    /// what a message prints to be pasted is the import and the row as they are
    import_as: Option<(String, String, String)>,
    declared_in: Option<String>,
    ctor_row: bool,
    /// MO-11g: a JS fn declared or imported `pure` that makes nothing: it keeps nothing, and what it is given comes back
    /// only in its result (MO-10k), so among a factory's arguments it hands the components it is given on to the factory
    pure_fn: bool,
    /// MO-8l: a JS fn declared by a generated draft (node_modules/.rx-types): its package's specifier
    generated: Option<String>,
    /// MO-8y (N7-1): a JS fn whose row a project's declaration of its package extends (`extend fn …`): the package's
    /// specifier — a word the row lacks is added in that `extend` row, which states no type
    extended: Option<String>,
    /// C-3 (2026-12-01, the fifth review's N5-5): a declared JS fn's parameters, each with its type as its row writes it (the
    /// way-through hint prints the one to mark)
    row_params: Vec<(String, Option<String>)>,
    /// R9-2 (2026-12-04): …and whether a caller may leave each out (`cb?: …`): the head a message prints is the row's
    row_opts: Vec<bool>,
    /// N5-6 (2026-12-01): a name the package's draft has no row for — the package is declared, the name is not
    no_row: bool,
    /// MO-8l: …whose row says itself that a call makes something (`JsDecl::Fn::makes`)
    makes: bool,
    /// MO-10i: a JS fn's callbacks whose parameters are its drafts (argument index, parameter positions)
    drafts: Vec<(usize, Vec<usize>)>,
    /// MO-10i (2026-11-22): a declared JS fn's parameters marked `draft`: changed in place by the call
    draft_args: Vec<usize>,
    /// ST-4: `xs key id`, the field its rows are keyed by
    row_key: Option<String>,
    /// MO-10i: the same, for its result's function parts (tuple index or field)
    part_drafts: Vec<(String, Vec<(usize, Vec<usize>)>)>,
    /// MO-10i, N7-3 (2026-12-02): the fields of an options record whose callbacks a JS fn gives a library's draft
    field_drafts: Vec<(usize, String, Vec<usize>)>,
    /// MO-10i: a callback's parameter the library declares a draft: its paths are written
    js_draft: bool,
    /// MO-11k, W-1a: a view lambda's parameter: what the component hands its render prop, the component's own value
    handed: bool,
    /// MO-10i: the closure whose parameter the draft is (its `fn_stack` id)
    draft_fn: Option<usize>,
    /// W-1c (2026-11-29): a `let` of imperative scope — the closure it is declared in (its `fn_stack` id, 0 outside one),
    /// and whether it holds a primitive by its type or its first value
    let_of: Option<(usize, bool)>,
    /// every equation's expression (E-10: whether it ever changes)
    /// W-1a: what a source or an equation is made from, and the type written on it
    made: Option<(&'a Expr, EId, Option<&'a str>)>,
    eq_expr: Option<(&'a Expr, EId)>,
    /// MO-10k: the expression a name is bound to — an equation's, a local's
    val: Option<(&'a Expr, EId)>,
    /// MO-10k: what else a name's value may come from — for a closure's parameter, the call's other arguments and its
    /// receiver; for a loop's variable, what it loops over; for an effect's `$n`, its input
    srcs: Vec<(&'a Expr, EId)>,
    /// MO-10k: a closure literal's parameter: that closure 
    of_fn: Option<NodeId>,
    /// W-1a (2026-11-30): a `let` of imperative scope — what the rest of its block puts into it (`xs.push(row)`): it holds that too
    adds: Vec<OvAdd<'a>>,
    /// W-1a (2026-11-30): the first parameter of a closure given to `reduce` — what the call starts from (or, with nothing
    /// given, a row of what it runs over), what it runs over, the scope, and the closure
    acc_of: Option<(Option<&'a Expr>, &'a Expr, EId, &'a Expr)>,
    /// W-1a (2026-11-30): a parameter of a closure written among the arguments of a call the module's own code answers (a
    /// fn, a closure, a method of its data): it may be handed whatever the call holds (`srcs`)
    given_rx: bool,
    /// MO-10k: what an `.rx` fn or an action of this module may give back: the names its result mentions, in its scope
    ret_flows: Option<(IndexSet<String>, EId)>,
    /// MO-11j: an exported factory's component — the wrapper whose summary an importer sees
    exported_as: Option<SId>,
    /// MO-11j: on that wrapper, the made component its view applies (`<Router />`)
    wraps: Option<SId>,
    /// MO-14f: a JS component the host renders through — applied in a component's view, it renders that component's
    /// children there
    through: bool,
    /// MO-11f: a component a JS factory made — the call's arguments and the scope they name from
    factory: Option<(&'a [Expr], EId)>,
    /// MO-10d: bound from a foreign accessor — it may hold, as a question's reader does
    reader: bool,
    /// E-5a: an .rx import's `file#name`, whose changing the whole-program pass knows
    export_key: Option<String>,
    /// an action declared here: how many arguments a call passes (AC-1f)
    arity: Option<usize>,
    arity_min: Option<usize>,
    /// an action declared here: whether its change can outlast the call (an `await`, `refresh`, `affects`; AC-1h)
    outlasts: Option<bool>,
    /// AC-1h (2026-11-27): one that settles as it returns: the sources its run writes computed from their own value
    stale_writes: Vec<String>,
    /// RG-4b: the props of `component C()`, which declares none — C's name: reading them is UNBOUND
    no_props: Option<String>,
}
impl<'a> Sym<'a> {
    fn new(kind: SymKind, name: &str, region: RId, line: i64) -> Self {
        Sym {
            kind,
            name: name.to_string(),
            region,
            line,
            question: false,
            io: false,
            param: false,
            instantiating: false,
            params: None,
            captures: vec![],
            ret_captures: None,
            prop_of: None,
            view_of: None,
            maps_records: false,
            eq_decl: None,
            rows: None,
            comp: None,
            expr: None,
            comp_region: None,
            comp_env: None,
            fails_t: None,
            fn_tail: None,
            rejects: None,
            imported: None,
            ctx: None,
            side: None,
            io_via: None,
            server_rejects: None,
            fn_decl: None,
            decl_env: None,
            action_decl: None,
            foreign: None,
            via_field: false,
            standin: false,
            row_of: None,
            turn_of: None,
            thrown: None,
            held: vec![],
            unwritten: false,
            io_fields: vec![],
            pure_cbs: vec![],
            waits: None,
            cbs: vec![],
            listens: vec![],
            action_parts: vec![],
            cl_parts: vec![],
            call_parts: vec![],
            item_src: None,
            given_at: None,
            may_get: None,
            calls: vec![],
            result: None,
            fn_decls: None,
            needs: vec![],
            gives: vec![],
            nests: None,
            renders_in: None,
            updater: None,
            disposer: None,
            ret_ty: None,
            ret_io: None,
            const_ty: None,
            undeclared: None,
            import_as: None,
            declared_in: None,
            ctor_row: false,
            pure_fn: false,
            generated: None,
            extended: None,
            row_params: vec![],
            row_opts: vec![],
            no_row: false,
            makes: false,
            drafts: vec![],
            draft_args: vec![],
            row_key: None,
            part_drafts: vec![],
            field_drafts: vec![],
            js_draft: false,
            handed: false,
            draft_fn: None,
            let_of: None,
            made: None,
            eq_expr: None,
            val: None,
            srcs: vec![],
            of_fn: None,
            adds: vec![],
            acc_of: None,
            given_rx: false,
            ret_flows: None,
            exported_as: None,
            wraps: None,
            through: false,
            factory: None,
            reader: false,
            export_key: None,
            arity: None,
            arity_min: None,
            outlasts: None,
            stale_writes: vec![],
            no_props: None,
        }
    }
}

struct Env {
    vars: IndexMap<String, SId>,
    parent: Option<EId>,
    region: RId,
}

#[derive(Clone, Copy, Default)]
struct Ctx {
    imperative: bool,
    in_fn: bool,
    /// E-9: in the result of a fn that declares nothing
    lifted: bool,
    in_action: bool,
    server: bool,
}
impl Ctx {
    fn reactive() -> Ctx {
        Ctx::default()
    }
    fn imperative() -> Ctx {
        Ctx { imperative: true, ..Ctx::default() }
    }
}

/// R-8: the names a handler reads as snapshots (not under `pending?` or `peek`), each with whether a `try` or a `catch`
/// expression around it takes its failure; `locals`: the names the handler binds itself (parameters, `let`s).
fn snapshot_reads<'a>(n: Node<'a>, caught: bool, locals: &mut HashSet<String>, out: &mut Vec<(String, bool)>) {
    match n {
        Node::E(e) => match &e.k {
            ExprKind::Id(name) => {
                out.push((name.clone(), caught));
                return;
            }
            ExprKind::Pending(_) | ExprKind::Peek(_) => return,
            ExprKind::Fn { params, .. } => locals.extend(params.iter().cloned()),
            ExprKind::Catch { e: inner, alt, .. } => {
                snapshot_reads(Node::E(inner), true, locals, out);
                snapshot_reads(Node::E(alt), caught, locals, out);
                return;
            }
            _ => {}
        },
        Node::S(st) => match &st.k {
            StmtKind::Let { name, .. } | StmtKind::For { name, .. } => {
                locals.insert(name.clone());
            }
            StmtKind::Try { body, handler, fin, catch_name, .. } => {
                for x in body {
                    snapshot_reads(Node::S(x), caught || handler.is_some(), locals, out);
                }
                if let Some(n) = catch_name {
                    locals.insert(n.clone());
                }
                for x in handler.iter().chain(fin.iter()).flatten() {
                    snapshot_reads(Node::S(x), caught, locals, out);
                }
                return;
            }
            _ => {}
        },
        Node::D(_) | Node::M(_) => {}
    }
    for c in children(n, false) {
        snapshot_reads(c, caught, locals, out);
    }
}
/// R-8 through props: `props.f` reads in a handler (the root, the field, whether a `try`/`catch` covers it).
fn prop_snapshot_reads<'a>(n: Node<'a>, caught: bool, locals: &mut HashSet<String>, out: &mut Vec<(String, String, bool)>) {
    match n {
        Node::E(e) => match &e.k {
            ExprKind::Member { o, p, .. } => {
                if let ExprKind::Id(root) = &o.k {
                    out.push((root.clone(), p.clone(), caught));
                    return;
                }
            }
            ExprKind::Pending(_) | ExprKind::Peek(_) => return,
            ExprKind::Fn { params, .. } => locals.extend(params.iter().cloned()),
            ExprKind::Catch { e: inner, alt, .. } => {
                prop_snapshot_reads(Node::E(inner), true, locals, out);
                prop_snapshot_reads(Node::E(alt), caught, locals, out);
                return;
            }
            _ => {}
        },
        Node::S(st) => match &st.k {
            StmtKind::Let { name, .. } => {
                locals.insert(name.clone());
            }
            StmtKind::Try { body, handler, fin, catch_name, .. } => {
                for x in body {
                    prop_snapshot_reads(Node::S(x), caught || handler.is_some(), locals, out);
                }
                if let Some(n) = catch_name {
                    locals.insert(n.clone());
                }
                for x in handler.iter().chain(fin.iter()).flatten() {
                    prop_snapshot_reads(Node::S(x), caught, locals, out);
                }
                return;
            }
            _ => {}
        },
        Node::D(_) | Node::M(_) => {}
    }
    for c in children(n, false) {
        prop_snapshot_reads(c, caught, locals, out);
    }
}
/// R-8: one site's props, for `sure_parts`: the props value's name and the site's `(field, value)` pairs
type SiteArgs<'s, 'a> = Option<(&'s str, &'s [(String, &'a Expr, EId)])>;
#[derive(PartialEq)]
enum CV {
    B(bool),
    N(f64),
    S(String),
    Nil,
}
impl CV {
    fn truthy(&self) -> bool {
        match self {
            CV::B(b) => *b,
            CV::N(n) => *n != 0.0,
            CV::S(s) => !s.is_empty(),
            CV::Nil => false,
        }
    }
}
/// a value known at this site: a literal, a prop the site binds to a literal, and `!`, `==`, `!=`, `&&`, `||` over them
fn const_eval(e: &Expr, site: SiteArgs) -> Option<CV> {
    match &e.k {
        ExprKind::Lit(l) => Some(match l {
            Lit::Bool(b) => CV::B(*b),
            Lit::Num(n) => CV::N(*n),
            Lit::Str(s) => CV::S(s.clone()),
            Lit::Null | Lit::Undefined => CV::Nil,
            Lit::BigInt(_) | Lit::Regex(..) => return None,
        }),
        ExprKind::Member { o, p, .. } => {
            let (root, args) = site?;
            if !matches!(&o.k, ExprKind::Id(r) if r == root) {
                return None;
            }
            let (_, v, _) = args.iter().find(|(f, _, _)| f == p)?;
            if matches!(v.k, ExprKind::Lit(_)) { const_eval(v, None) } else { None }
        }
        ExprKind::Un { op, e } if op == "!" => const_eval(e, site).map(|v| CV::B(!v.truthy())),
        ExprKind::Bin { op, l, r } => match op.as_str() {
            "==" | "===" => Some(CV::B(const_eval(l, site)? == const_eval(r, site)?)),
            "!=" | "!==" => Some(CV::B(const_eval(l, site)? != const_eval(r, site)?)),
            "&&" => { let a = const_eval(l, site)?; if !a.truthy() { Some(a) } else { const_eval(r, site) } }
            "||" => { let a = const_eval(l, site)?; if a.truthy() { Some(a) } else { const_eval(r, site) } }
            _ => None,
        },
        _ => None,
    }
}
/// R-8: the parts of `e` that every evaluation reads: the left of `&&`, `||`, `??` and the test of `?:`, and what
/// they lead to only when the site's props decide it (`col == "done" && props.full` reads `props.full` only in the done
/// column)
fn sure_parts<'a>(e: &'a Expr, site: SiteArgs, out: &mut Vec<&'a Expr>) {
    match &e.k {
        ExprKind::Bin { op, l, r } if op == "&&" || op == "||" || op == "??" => {
            sure_parts(l, site, out);
            let go = match (op.as_str(), const_eval(l, site)) {
                ("&&", Some(v)) => v.truthy(),
                ("||", Some(v)) => !v.truthy(),
                ("??", Some(v)) => v == CV::Nil,
                _ => false,
            };
            if go {
                sure_parts(r, site, out);
            }
        }
        ExprKind::If { c, t, f } => {
            sure_parts(c, site, out);
            match const_eval(c, site) {
                Some(v) if v.truthy() => sure_parts(t, site, out),
                Some(_) => sure_parts(f, site, out),
                None => {}
            }
        }
        ExprKind::Fn { .. } => {}
        _ => out.push(e),
    }
}
/// `reads_member` over the parts of `e` that every evaluation reads (`sure_parts`)
fn reads_member_sure(e: &Expr, root: &str, f: &str, site: SiteArgs) -> bool {
    let mut ps = vec![];
    sure_parts(e, site, &mut ps);
    ps.iter().any(|p| match &p.k {
        ExprKind::Bin { l, r, .. } => reads_member_sure(l, root, f, site) || reads_member_sure(r, root, f, site),
        ExprKind::Un { e, .. } => reads_member_sure(e, root, f, site),
        _ => reads_member(p, root, f),
    })
}
/// whether `e` reads `root.f` (or the whole `root`, as a spread or an argument)
fn reads_member(e: &Expr, root: &str, f: &str) -> bool {
    let mut stack = vec![Node::E(e)];
    while let Some(n) = stack.pop() {
        if let Node::E(x) = n {
            match &x.k {
                ExprKind::Member { o, p, .. } => {
                    if let ExprKind::Id(r) = &o.k {
                        if r == root {
                            if p == f {
                                return true;
                            }
                            continue;
                        }
                    }
                }
                ExprKind::Id(r) if r == root => return true,
                _ => {}
            }
        }
        stack.extend(children(n, false));
    }
    false
}
/// AC-3a: the submit buttons of a form's markup (a `<button>` without `type`, or `type="submit"`), not through components.
/// 07 §4: a spread attribute (`{...e}`) passes every field: "*"
fn field_of(name: &str) -> String {
    if name == "..." { "*".into() } else { name.to_string() }
}

/// an argument as a message shows it: `x={…}`, or `{...…}` for a spread
fn arg_show(field: &str) -> String {
    if field == "*" { "{...…}".into() } else { format!("{field}={{…}}") }
}

fn submit_buttons<'a>(ms: &'a [Markup], out: &mut Vec<&'a [Attr]>) {
    for m in ms {
        match &m.kind {
            MarkupKind::El { tag, attrs, children } => {
                if tag == "button" && !attrs.iter().any(|a| a.name == "type" && !matches!(&a.e.k, ExprKind::Lit(Lit::Str(v)) if v == "submit")) {
                    out.push(attrs);
                }
                submit_buttons(children, out);
            }
            MarkupKind::Mif { t, f, .. } => {
                submit_buttons(t, out);
                submit_buttons(f, out);
            }
            MarkupKind::Mfor { body, .. } | MarkupKind::Mview { body, .. } | MarkupKind::Loading { body, .. } | MarkupKind::Errored { body, .. } | MarkupKind::Portal { body, .. } => submit_buttons(body, out),
            _ => {}
        }
    }
}
/// R-11: the name a probe's operand is rooted at (`pending? x.y`, `latest x`), if any.
fn probe_root(e: &Expr) -> Option<&str> {
    match &e.k {
        ExprKind::Id(n) => Some(n),
        ExprKind::Member { o, .. } | ExprKind::Index { o, .. } | ExprKind::Latest(o) => probe_root(o),
        _ => None,
    }
}
// ---------------------------------------------------------------- free names
/// Free identifiers of an expression (`pre:x` for `pre x`), minus names bound inside it.
pub(crate) fn free_names(e: &Expr, bound: &HashSet<String>, out: &mut IndexSet<String>) {
    let go = |x: &Expr, out: &mut IndexSet<String>| free_names(x, bound, out);
    match &e.k {
        ExprKind::Lit(_) | ExprKind::Use(_) => {}
        ExprKind::Id(n) => {
            if !bound.contains(n) {
                out.insert(n.clone());
            }
        }
        ExprKind::Pre { name, .. } => {
            if !bound.contains(name) {
                out.insert(format!("pre:{}", name));
            }
        }
        ExprKind::Peek(x) => go(x, out),
        ExprKind::Await { e, init, .. } => {
            go(e, out);
            if let Some(i) = init {
                go(i, out);
            }
        }
        ExprKind::Latest(x) | ExprKind::Pending(x) | ExprKind::Un { e: x, .. } | ExprKind::Spread(x) | ExprKind::Omit { e: x, .. } => go(x, out),
        ExprKind::Bin { l, r, .. } => {
            go(l, out);
            go(r, out);
        }
        ExprKind::If { c, t, f } => {
            go(c, out);
            go(t, out);
            go(f, out);
        }
        ExprKind::Tpl(parts) => {
            for p in parts {
                if let TplPart::Expr(x) = p {
                    go(x, out);
                }
            }
        }
        ExprKind::Member { o, .. } => go(o, out),
        ExprKind::Index { o, i, .. } => {
            go(o, out);
            go(i, out);
        }
        ExprKind::Call { f, args, .. } => {
            go(f, out);
            for a in args {
                go(a, out);
            }
        }
        ExprKind::Arr(items) => {
            for a in items {
                go(a, out);
            }
        }
        ExprKind::Rec(fields) => {
            for f in fields {
                match f {
                    Field::Kv { v, .. } => go(v, out),
                    Field::Spread(x) => go(x, out),
                }
            }
        }
        ExprKind::Fn { params, body, stmts, .. } => {
            let mut b = bound.clone();
            b.extend(params.iter().cloned());
            free_names(body, &b, out);
            if let Some(ss) = stmts {
                free_names_stmts(ss, &b, out);
            }
        }
        ExprKind::Draft { seed, body } => {
            go(seed, out);
            let mut b = bound.clone();
            b.insert("d".into());
            free_names_stmts(body, &b, out);
        }
        ExprKind::Throw(x) => go(x, out),
        ExprKind::Catch { e, name, alt, .. } => {
            go(e, out);
            match name {
                Some(n) => {
                    let mut b = bound.clone();
                    b.insert(n.clone());
                    free_names(alt, &b, out);
                }
                None => free_names(alt, bound, out),
            }
        }
        ExprKind::StyleMap { .. } | ExprKind::ServerFn { .. } => {}
    }
}
/// C-3a: what a value written by an apply block is computed from — the names its expression reads, and the names it
/// calls. Not what is under `peek(…)` (a reading said to be taken once), nor what a statement-bodied closure reads (it
/// runs later, as an event of its own).
fn write_reads(e: &Expr, bound: &HashSet<String>, names: &mut IndexSet<String>, callees: &mut IndexSet<String>) {
    match &e.k {
        ExprKind::Lit(_) | ExprKind::Use(_) | ExprKind::Pre { .. } | ExprKind::Peek(_) | ExprKind::Draft { .. } | ExprKind::StyleMap { .. } | ExprKind::ServerFn { .. } => {}
        ExprKind::Id(n) => {
            if !bound.contains(n) {
                names.insert(n.clone());
            }
        }
        ExprKind::Await { e, init, .. } => {
            write_reads(e, bound, names, callees);
            if let Some(i) = init {
                write_reads(i, bound, names, callees);
            }
        }
        ExprKind::Latest(x) | ExprKind::Pending(x) | ExprKind::Un { e: x, .. } | ExprKind::Spread(x) | ExprKind::Omit { e: x, .. } | ExprKind::Throw(x) => write_reads(x, bound, names, callees),
        ExprKind::Bin { l, r, .. } => {
            write_reads(l, bound, names, callees);
            write_reads(r, bound, names, callees);
        }
        ExprKind::If { c, t, f } => {
            write_reads(c, bound, names, callees);
            write_reads(t, bound, names, callees);
            write_reads(f, bound, names, callees);
        }
        ExprKind::Tpl(parts) => {
            for p in parts {
                if let TplPart::Expr(x) = p {
                    write_reads(x, bound, names, callees);
                }
            }
        }
        ExprKind::Member { o, .. } => write_reads(o, bound, names, callees),
        ExprKind::Index { o, i, .. } => {
            write_reads(o, bound, names, callees);
            write_reads(i, bound, names, callees);
        }
        ExprKind::Call { f, args, .. } => {
            match &f.k {
                ExprKind::Id(n) if !bound.contains(n) => {
                    callees.insert(n.clone());
                }
                _ => write_reads(f, bound, names, callees),
            }
            for a in args {
                write_reads(a, bound, names, callees);
            }
        }
        ExprKind::Arr(items) => {
            for a in items {
                write_reads(a, bound, names, callees);
            }
        }
        ExprKind::Rec(fields) => {
            for f in fields {
                match f {
                    Field::Kv { v, .. } => write_reads(v, bound, names, callees),
                    Field::Spread(x) => write_reads(x, bound, names, callees),
                }
            }
        }
        ExprKind::Fn { params, body, stmts, .. } => {
            if stmts.is_none() {
                let mut b = bound.clone();
                b.extend(params.iter().cloned());
                write_reads(body, &b, names, callees);
            }
        }
        ExprKind::Catch { e, name, alt, .. } => {
            write_reads(e, bound, names, callees);
            match name {
                Some(n) => {
                    let mut b = bound.clone();
                    b.insert(n.clone());
                    write_reads(alt, &b, names, callees);
                }
                None => write_reads(alt, bound, names, callees),
            }
        }
    }
}
/// `$0`, `$1`, …: an apply block's name for the value of its effect's n-th input (07 §5).
fn is_effect_param(n: &str) -> bool {
    n.len() > 1 && n.starts_with('$') && n[1..].bytes().all(|b| b.is_ascii_digit())
}
fn free_names_stmts(ss: &[Stmt], bound0: &HashSet<String>, out: &mut IndexSet<String>) {
    let mut bound = bound0.clone();
    for s in ss {
        match &s.k {
            StmtKind::Let { name, e, .. } => {
                free_names(e, &bound, out);
                bound.insert(name.clone());
            }
            StmtKind::Write { target, e } | StmtKind::Optimistic { target, e } => {
                if !target.is_ctx() && !bound.contains(&target.name) {
                    out.insert(target.name.clone());
                }
                for p in &target.path {
                    if let PathSeg::Expr(x) = p {
                        free_names(x, &bound, out);
                    }
                }
                free_names(e, &bound, out);
            }
            StmtKind::Expr(e) | StmtKind::Throw(e) => free_names(e, &bound, out),
            StmtKind::Return(e) => {
                if let Some(e) = e {
                    free_names(e, &bound, out);
                }
            }
            StmtKind::Refresh(n) | StmtKind::Affects(n) => {
                if !bound.contains(n) {
                    out.insert(n.clone());
                }
            }
            StmtKind::Action(body) => free_names_stmts(body, &bound, out),
            StmtKind::Sif { c, t, f } => {
                free_names(c, &bound, out);
                free_names_stmts(t, &bound, out);
                free_names_stmts(f, &bound, out);
            }
            StmtKind::For { name, e, body } => {
                free_names(e, &bound, out);
                let mut b = bound.clone();
                b.insert(name.clone());
                free_names_stmts(body, &b, out);
            }
            StmtKind::Try { body, catch_name, handler, fin, .. } => {
                free_names_stmts(body, &bound, out);
                if let Some(h) = handler {
                    let mut b = bound.clone();
                    if let Some(n) = catch_name {
                        b.insert(n.clone());
                    }
                    free_names_stmts(h, &b, out);
                }
                if let Some(f) = fin {
                    free_names_stmts(f, &bound, out);
                }
            }
        }
    }
}
/// A closure whose body makes another closure (O-3: what calling it returns may hold one).
fn contains_fn(f: &Expr) -> bool {
    fn any(n: Node) -> bool {
        children(n, true).into_iter().any(|c| matches!(c, Node::E(Expr { k: ExprKind::Fn { .. }, .. })) || any(c))
    }
    any(Node::E(f))
}
/// E-10, E-5a (2026-11-22, a closure given to a closure): how a closure's body uses one of its parameters, as far as
/// what it may call goes. `callees`: the paths of the parameter it calls (`g()`, `o.total()`, `o.fmt[0]()`; a step is a
/// field or a literal index); `passed`: what those calls are given; `any`: the parameter is used some other way that
/// may come to a call — handed to a call, kept in a local, a record or an array, written, looped over, called
/// through a computed slot. A read that makes a primitive (an operand, a template's part, a test), a value that is
/// dropped, and the value the closure answers (whoever calls that is read where it is called) are none of these.
#[derive(Default)]
struct ParamUses<'e> {
    any: bool,
    callees: Vec<Vec<String>>,
    passed: Vec<&'e Expr>,
}
/// The path an expression reads of `p`: `p` itself, `p.a`, `p["a"]`, `p[0]`; a computed step is `None`.
fn param_chain(e: &Expr, p: &str) -> Option<Vec<Option<String>>> {
    match &e.k {
        ExprKind::Id(n) if n == p => Some(vec![]),
        ExprKind::Member { o, p: k, .. } => {
            let mut c = param_chain(o, p)?;
            c.push(Some(k.clone()));
            Some(c)
        }
        ExprKind::Index { o, i, .. } => {
            let mut c = param_chain(o, p)?;
            c.push(lit_key(i));
            Some(c)
        }
        _ => None,
    }
}
fn param_uses<'e>(n: Node<'e>, p: &str, tail: bool, prim: bool, u: &mut ParamUses<'e>) {
    const PRIM_OPS: [&str; 19] = ["+", "-", "*", "/", "%", "**", "==", "!=", "===", "!==", "<", ">", "<=", ">=", "in", "instanceof", "&", "|", "^"];
    match n {
        Node::E(e) => {
            if param_chain(e, p).is_some() {
                if !(tail || prim) {
                    u.any = true;
                }
                return;
            }
            match &e.k {
                ExprKind::Call { f, args, .. } => {
                    match param_chain(f, p) {
                        Some(path) => match path.into_iter().collect::<Option<Vec<String>>>() {
                            Some(path) => {
                                u.callees.push(path);
                                u.passed.extend(args.iter());
                            }
                            None => u.any = true,
                        },
                        None => param_uses(Node::E(f), p, false, false, u),
                    }
                    for a in args {
                        param_uses(Node::E(a), p, false, false, u);
                    }
                }
                ExprKind::Fn { params, body, stmts, .. } => {
                    if params.iter().any(|q| q == p) {
                        return; // another value under the name
                    }
                    match stmts {
                        Some(ss) => ss.iter().for_each(|s| param_uses(Node::S(s), p, false, false, u)),
                        None => param_uses(Node::E(body), p, true, false, u),
                    }
                }
                ExprKind::Bin { op, l, r } => {
                    let prim = prim || PRIM_OPS.contains(&op.as_str());
                    param_uses(Node::E(l), p, tail && !prim, prim, u);
                    param_uses(Node::E(r), p, tail && !prim, prim, u);
                }
                ExprKind::Un { e, .. } => param_uses(Node::E(e), p, false, true, u),
                ExprKind::Tpl(_) => children(n, false).into_iter().for_each(|k| param_uses(k, p, false, true, u)),
                ExprKind::If { c, t, f } => {
                    param_uses(Node::E(c), p, false, true, u);
                    param_uses(Node::E(t), p, tail, prim, u);
                    param_uses(Node::E(f), p, tail, prim, u);
                }
                ExprKind::Index { o, i, .. } => {
                    param_uses(Node::E(o), p, false, false, u);
                    param_uses(Node::E(i), p, false, true, u);
                }
                _ => children(n, false).into_iter().for_each(|k| param_uses(k, p, false, false, u)),
            }
        }
        Node::S(s) => match &s.k {
            StmtKind::Expr(e) => param_uses(Node::E(e), p, false, true, u), // its value is dropped
            StmtKind::Return(Some(e)) => param_uses(Node::E(e), p, true, false, u),
            StmtKind::Sif { c, t, f } => {
                param_uses(Node::E(c), p, false, true, u);
                t.iter().chain(f.iter()).for_each(|s| param_uses(Node::S(s), p, false, false, u));
            }
            _ => children(n, true).into_iter().for_each(|k| param_uses(k, p, false, false, u)),
        },
        Node::D(_) | Node::M(_) => children(n, true).into_iter().for_each(|k| param_uses(k, p, false, false, u)),
    }
}
/// Every provision a program writes, by its context's name, and every name it declares by `action`: read from the text.
fn provides_in<'a>(decls: &'a [Decl], view: &'a [Markup], provided: &mut HashMap<String, Vec<&'a Expr>>, actions: &mut HashSet<String>) {
    for d in decls {
        match d {
            Decl::Provide { name, e, .. } => provided.entry(name.clone()).or_default().push(e),
            Decl::Action { name, .. } => {
                actions.insert(name.clone());
            }
            Decl::Component { decls, view, .. } => provides_in(decls, view, provided, actions),
            Decl::Fn { decls, .. } => provides_in(decls, &[], provided, actions),
            _ => {}
        }
    }
    for m in view {
        match &m.kind {
            MarkupKind::El { children, .. } => provides_in(&[], children, provided, actions),
            MarkupKind::Mif { t, t_decls, f, f_decls, .. } => {
                provides_in(t_decls, t, provided, actions);
                provides_in(f_decls, f, provided, actions);
            }
            MarkupKind::Mfor { decls, body, .. } | MarkupKind::Mview { decls, body, .. } | MarkupKind::Portal { decls, body, .. } => provides_in(decls, body, provided, actions),
            MarkupKind::Loading { fallback, decls, body, .. } | MarkupKind::Errored { fallback, decls, body, .. } => {
                provides_in(&[], fallback, provided, actions);
                provides_in(decls, body, provided, actions);
            }
            _ => {}
        }
    }
}
/// C-3, C-3b (2026-11-29, the second review's N1): what an effect's compute half reads — how the place was reached, and
/// the paths read of it (`eq`: an equation, which only `refresh` of it feeds) — and what its apply's run writes: the
/// place, the apply's statement that makes the write, how it gets there, the path written, the primitive constant written
/// there (`konst`), or that it is `refresh`.
#[derive(Clone)]
struct EffRead {
    via: String,
    paths: Vec<Vec<String>>,
    eq: bool,
}
#[derive(Clone)]
struct EffWrite<'a> {
    t: SId,
    st: &'a Stmt,
    how: String,
    path: Vec<String>,
    konst: Option<String>,
    refresh: bool,
    /// made by the apply's cleanup (what it answers, run before the next run) or by what `onSettled`/`onFlush` are given
    /// (run after it, in the same flush): a constant written there rests
    cleanup: bool,
    /// N4-4: the import whose callback the run counted as called, no declaration saying it runs later (the message's way
    /// through): its name, symbol, and the argument's position
    given: Option<(String, SId, usize, Option<String>)>,
    /// N5-5: the platform's call that delivered it in a microtask (a promise's reaction, `queueMicrotask`, a MutationObserver's)
    micro: Option<String>,
}
/// C-3: what a local of an apply's run holds that is not run by being bound: a closure written there (it runs where the
/// local is named), a record or a list written out (the closures written in it run where they are reached — `o.f()`,
/// `fs[0]()` — or where the whole of it goes anywhere). None in the map: any other local — the functions its value holds
/// ran where it was bound. `locals`: the block's names, as they stand when the closure runs.
#[derive(Clone)]
struct RwHeld<'a> {
    f: Option<&'a Expr>,
    lit: Option<&'a Expr>,
    scope: EId,
    locals: RwLocals<'a>,
}
type RwLocals<'a> = std::rc::Rc<RefCell<HashMap<String, Option<RwHeld<'a>>>>>;
/// …where a write is placed (the apply's statement), how the run got there, whether it is the cleanup's, and `lazy`:
/// what is being read is handed to what runs it later — a function it is, or answers, is not run.
#[derive(Clone)]
struct RwAt<'a> {
    st: &'a Stmt,
    how: String,
    cleanup: bool,
    lazy: bool,
    /// C-3 (2026-11-30, the fourth review's N4-4): the JS fn of an import that was given a function the run then counted
    /// as called — the first on the way to the write (and the argument's position)
    given: Option<(String, SId, usize, Option<String>)>,
    /// N5-5: the platform's call that delivers in a microtask, on the way to the write
    micro: Option<String>,
}
/// …and when a call runs what it is given at one position: now, later (its declaration says `handler`), or later for
/// the named fields of an options record.
enum RwWhen {
    Now,
    Later,
    /// what the language's `onSettled` and `onFlush` are given: after the run, within the same flush — part of the run, as
    /// the cleanup is (2026-11-30, the fourth review's N4-1)
    Settles,
    Fields(Vec<String>),
    /// N5-2: a listener that runs within the run, and why (the text the loop's message names it by)
    NowBecause(String),
}
/// W-1a (2026-11-30, the fourth review's N4-6): what a `try` body may throw to its `catch` — each `throw`'s value in it, and
/// in what it nests (a nested `try`'s body only where nothing catches there). `ref/src/check.ts` `thrownIn`.
fn thrown_in<'a>(ss: &'a [Stmt], mut out: Vec<&'a Expr>) -> Vec<&'a Expr> {
    for s in ss {
        match &s.k {
            StmtKind::Throw(e) => out.push(e),
            StmtKind::Sif { t, f, .. } => {
                out = thrown_in(t, out);
                out = thrown_in(f, out);
            }
            StmtKind::For { body, .. } | StmtKind::Action(body) => out = thrown_in(body, out),
            StmtKind::Try { body, handler, fin, .. } => {
                if handler.is_none() {
                    out = thrown_in(body, out);
                }
                out = thrown_in(handler.as_deref().unwrap_or(&[]), out);
                out = thrown_in(fin.as_deref().unwrap_or(&[]), out);
            }
            _ => {}
        }
    }
    out
}
/// Two paths meet when one is the other, holds it or is inside it.
fn paths_meet(a: &[String], b: &[String]) -> bool {
    a.iter().zip(b.iter()).all(|(x, y)| x == y)
}
fn path_text(p: &[String]) -> String {
    let ident = |k: &str| {
        let b = k.as_bytes();
        let id0 = |c: u8| c.is_ascii_alphabetic() || c == b'_' || c == b'$';
        b.first().is_some_and(|&c| id0(c)) && b.iter().all(|&c| id0(c) || c.is_ascii_digit())
    };
    p.iter()
        .map(|k| {
            if !k.is_empty() && k.bytes().all(|c| c.is_ascii_digit()) {
                format!("[{k}]")
            } else if ident(k) {
                format!(".{k}")
            } else {
                format!("[{}]", js_string(k))
            }
        })
        .collect()
}
/// The read path a write feeds: none when it feeds none of them.
fn eff_feeds(w: &EffWrite, r: &EffRead) -> Option<Vec<String>> {
    if r.eq {
        return w.refresh.then(Vec::new);
    }
    if w.refresh {
        return Some(vec![]);
    }
    r.paths.iter().find(|p| paths_meet(p, &w.path)).cloned()
}
/// A path written with names and literal keys: `form.q`, `rows[0].done`.
fn static_chain(e: &Expr) -> Option<(&str, Vec<String>)> {
    match &e.k {
        ExprKind::Id(n) => Some((n.as_str(), vec![])),
        ExprKind::Member { o, p, .. } => static_chain(o).map(|(n, mut path)| {
            path.push(p.clone());
            (n, path)
        }),
        ExprKind::Index { o, i, .. } => {
            let k = lit_key(i)?;
            static_chain(o).map(|(n, mut path)| {
                path.push(k);
                (n, path)
            })
        }
        _ => None,
    }
}
/// A write target's path as far as it is written with names and literal keys; the flag: all of it is.
fn static_path(path: &[PathSeg]) -> (Vec<String>, bool) {
    let mut out = vec![];
    for p in path {
        match p {
            PathSeg::Name(n) => out.push(n.clone()),
            PathSeg::Expr(x) => match lit_key(x) {
                Some(k) => out.push(k),
                None => return (out, false),
            },
        }
    }
    (out, true)
}
/// A primitive constant, as written: a literal, a negative number, a template with no hole.
fn konst_of(e: &Expr) -> Option<String> {
    match &e.k {
        ExprKind::Lit(Lit::Undefined) => Some("undefined:".to_string()),
        ExprKind::Lit(Lit::Null) => Some("null:".to_string()),
        ExprKind::Lit(Lit::Bool(b)) => Some(format!("boolean:{b}")),
        ExprKind::Lit(Lit::Num(n)) => Some(format!("number:{n}")),
        ExprKind::Lit(Lit::Str(s)) => Some(format!("string:{s}")),
        ExprKind::Un { op, e } if op == "-" => match &e.k {
            ExprKind::Lit(Lit::Num(n)) => Some(format!("number:{}", -n)),
            _ => None,
        },
        ExprKind::Tpl(parts) => {
            let mut s = String::from("string:");
            for p in parts {
                match p {
                    crate::ast::TplPart::Str(t) => s.push_str(t),
                    _ => return None,
                }
            }
            Some(s)
        }
        _ => None,
    }
}
/// C-3 (N1): the free names an expression reads, each with the paths it is read at — `form.q` reads `form` at `q`; a
/// method's receiver is read (`form.items.filter(…)`: `items`), a `length` is its list's, a computed key ends the path,
/// and a name read any other way (inside a closure, a draft block, a `catch`) is read whole.
fn path_reads(x: &Expr, bound: &HashSet<String>, out: &mut IndexMap<String, Vec<Vec<String>>>) {
    if let ExprKind::Member { o, p, .. } = &x.k {
        if p == "length" {
            return path_reads(o, bound, out);
        }
    }
    if matches!(x.k, ExprKind::Id(_) | ExprKind::Member { .. } | ExprKind::Index { .. }) {
        if let Some((n, p)) = static_chain(x) {
            if !bound.contains(n) {
                out.entry(n.to_string()).or_default().push(p);
            }
            return;
        }
    }
    match &x.k {
        ExprKind::Lit(_) | ExprKind::Use(_) | ExprKind::Id(_) => {}
        ExprKind::Pre { name, .. } => {
            if !bound.contains(name) {
                out.entry(name.clone()).or_default().push(vec![]);
            }
        }
        ExprKind::Peek(e) | ExprKind::Latest(e) | ExprKind::Pending(e) | ExprKind::Spread(e) | ExprKind::Throw(e) => path_reads(e, bound, out),
        ExprKind::Un { e, .. } | ExprKind::Omit { e, .. } => path_reads(e, bound, out),
        ExprKind::Await { e, init, .. } => {
            path_reads(e, bound, out);
            if let Some(i) = init {
                path_reads(i, bound, out);
            }
        }
        ExprKind::Bin { l, r, .. } => {
            path_reads(l, bound, out);
            path_reads(r, bound, out);
        }
        ExprKind::If { c, t, f } => {
            path_reads(c, bound, out);
            path_reads(t, bound, out);
            path_reads(f, bound, out);
        }
        ExprKind::Tpl(parts) => {
            for p in parts {
                if let crate::ast::TplPart::Expr(e) = p {
                    path_reads(e, bound, out);
                }
            }
        }
        ExprKind::Member { o, .. } => path_reads(o, bound, out),
        ExprKind::Index { o, i, .. } => {
            path_reads(o, bound, out);
            path_reads(i, bound, out);
        }
        ExprKind::Call { f, args, .. } => {
            match &f.k {
                ExprKind::Member { o, .. } => path_reads(o, bound, out),
                _ => path_reads(f, bound, out),
            }
            for a in args {
                path_reads(a, bound, out);
            }
        }
        ExprKind::Arr(items) => {
            for i in items {
                path_reads(i, bound, out);
            }
        }
        ExprKind::Rec(fields) => {
            for f in fields {
                match f {
                    Field::Kv { v, .. } => path_reads(v, bound, out),
                    Field::Spread(s) => path_reads(s, bound, out),
                }
            }
        }
        _ => {
            let mut names = IndexSet::new();
            free_names(x, bound, &mut names);
            for n in names {
                out.entry(strip_pre(&n).to_string()).or_default().push(vec![]);
            }
        }
    }
}
/// W-1a: a method that changes a Map, a Set or a Date in place, whichever it is of.
fn builtin_mutator_name(p: &str) -> bool {
    ["Map", "WeakMap", "Set", "WeakSet", "Date"].iter().any(|k| builtin_mutators(k).contains(&p))
}
/// C-3 (N1): the paths of its draft `d` that a draft callback writes (MO-10i) — `(d) => { d.page := 1 }`: `page`, with the
/// constant written there. A write is a statement's (`d.a.b := e`, of a turn of a loop over a path, of a row an Array's
/// calling method hands its callback: that path), a method that changes a path in place (`d.items.push(x)`: `items`), or
/// a path given to a fn that may change it (`may_change`). None: not read — the callback answers a value, which replaces
/// the draft's, or a name of the draft is bound again.
fn draft_writes_of(f: &Expr, d: &str, may_change: &dyn Fn(&str) -> bool) -> Option<Vec<(Vec<String>, Option<String>)>> {
    let ExprKind::Fn { body, stmts, .. } = &f.k else { return None };
    let mut w = DraftWalk { out: vec![], whole: false, roots: HashMap::from([(d.to_string(), (vec![], true))]), handed: HashSet::new(), may_change };
    match stmts {
        Some(ss) => w.ss(ss),
        None if matches!(body.k, ExprKind::Call { .. }) => w.ex(body),
        None => w.whole = true,
    }
    (!w.whole).then_some(w.out)
}
/// `draft_writes_of`'s walk. `roots`: the draft, and each name bound to a path of it — a path, and whether every step of
/// it so far is written (a turn's, a row's is not).
struct DraftWalk<'f> {
    out: Vec<(Vec<String>, Option<String>)>,
    whole: bool,
    roots: HashMap<String, (Vec<String>, bool)>,
    handed: HashSet<usize>,
    may_change: &'f dyn Fn(&str) -> bool,
}
impl DraftWalk<'_> {
    fn chain(&self, x: &Expr) -> Option<(Vec<String>, bool)> {
        match &x.k {
            ExprKind::Id(n) => self.roots.get(n).cloned(),
            ExprKind::Member { o, p, .. } => self.chain(o).map(|(mut path, open)| {
                if open {
                    path.push(p.clone());
                }
                (path, open)
            }),
            ExprKind::Index { o, i, .. } => self.chain(o).map(|(mut path, open)| match lit_key(i) {
                Some(k) if open => {
                    path.push(k);
                    (path, true)
                }
                _ => (path, false),
            }),
            _ => None,
        }
    }
    /// What a name bound to `e` may be a path of: `e` itself, the receiver of a method, an argument of a call.
    fn from(&self, e: &Expr) -> Option<(Vec<String>, bool)> {
        let ExprKind::Call { f, args, .. } = &e.k else { return self.chain(e) };
        if let ExprKind::Member { o, .. } = &f.k {
            if let Some(c) = self.chain(o) {
                return Some(c);
            }
        }
        args.iter().find_map(|a| {
            self.chain(match &a.k {
                ExprKind::Spread(x) => x,
                _ => a,
            })
        })
    }
    fn name(&mut self, n: &str, c: Option<(Vec<String>, bool)>) {
        if self.roots.contains_key(n) {
            self.whole = true;
        } else if let Some((path, _)) = c {
            self.roots.insert(n.to_string(), (path, false));
        }
    }
    fn ex(&mut self, x: &Expr) {
        match &x.k {
            ExprKind::ServerFn { .. } | ExprKind::Draft { .. } => return,
            ExprKind::Fn { params, body, stmts, .. } => {
                if !self.handed.contains(&(x as *const Expr as usize)) && params.iter().any(|p| self.roots.contains_key(p)) {
                    self.whole = true;
                    return;
                }
                match stmts {
                    Some(ss) => self.ss(ss),
                    None => self.ex(body),
                }
                return;
            }
            ExprKind::Call { f, args, .. } => match &f.k {
                ExprKind::Member { o, p, .. } => {
                    if let Some((path, _)) = self.chain(o) {
                        if ARRAY_MUTATORS.contains(&p.as_str()) || builtin_mutator_name(p) {
                            self.out.push((path.clone(), None));
                        }
                        if DRAFT_CALLBACKS.contains(&p.as_str()) {
                            for a in args {
                                if let ExprKind::Fn { params, .. } = &a.k {
                                    self.handed.insert(a as *const Expr as usize);
                                    for q in params {
                                        self.name(q, Some((path.clone(), false)));
                                    }
                                }
                            }
                        }
                    }
                }
                ExprKind::Id(n) if self.roots.contains_key(n) || (self.may_change)(n) => {
                    for a in args {
                        let c = self.chain(match &a.k {
                            ExprKind::Spread(x) => x,
                            _ => a,
                        });
                        if let Some((path, _)) = c {
                            self.out.push((path, None));
                        }
                    }
                }
                _ => {}
            },
            _ => {}
        }
        for c in crate::ast::children(crate::ast::Node::E(x), false) {
            if let crate::ast::Node::E(y) = c {
                self.ex(y);
            }
        }
    }
    fn ss(&mut self, list: &[Stmt]) {
        for st in list {
            match &st.k {
                StmtKind::Write { target, e } | StmtKind::Optimistic { target, e } => {
                    for p in &target.path {
                        if let PathSeg::Expr(x) = p {
                            self.ex(x);
                        }
                    }
                    self.ex(e);
                    if target.is_ctx() {
                        continue;
                    }
                    let Some((rpath, open)) = self.roots.get(&target.name).cloned() else { continue };
                    let (p, whole) = static_path(&target.path);
                    let k = if open && whole && matches!(st.k, StmtKind::Write { .. }) { konst_of(e) } else { None };
                    self.out.push((if open { [rpath, p].concat() } else { rpath }, k));
                }
                StmtKind::Let { name, e, .. } => {
                    self.ex(e);
                    let c = self.from(e);
                    self.name(name, c);
                }
                StmtKind::For { name, e, body } => {
                    self.ex(e);
                    let c = self.from(e);
                    self.name(name, c);
                    self.ss(body);
                }
                StmtKind::Expr(e) | StmtKind::Throw(e) => self.ex(e),
                StmtKind::Return(e) => {
                    if e.is_some() {
                        self.whole = true;
                    }
                }
                StmtKind::Sif { c, t, f } => {
                    self.ex(c);
                    self.ss(t);
                    self.ss(f);
                }
                StmtKind::Try { body, handler, fin, .. } => {
                    self.ss(body);
                    if let Some(h) = handler {
                        self.ss(h);
                    }
                    if let Some(f) = fin {
                        self.ss(f);
                    }
                }
                StmtKind::Action(body) => self.ss(body),
                StmtKind::Refresh(_) | StmtKind::Affects(_) => {}
            }
        }
    }
}
fn names_of(e: &Expr) -> IndexSet<String> {
    let mut out = IndexSet::new();
    free_names(e, &HashSet::new(), &mut out);
    out
}
fn strip_pre(n: &str) -> &str {
    n.strip_prefix("pre:").unwrap_or(n)
}
/// MO-10k (ruled 2026-11-22): the names an expression's value may come from, **by mention**. One syntactic rule, no
/// values followed: a value comes from the names written in the expression, except where what is written there cannot
/// be handed on — an operand of an operator that makes a primitive (arithmetic, a comparison, `!`, `typeof`, a template),
/// a condition, a key, the argument of a builtin that answers a primitive (`len`, `str`, `sum`, `every`, `indexOf`). A
/// call is opaque: what it gives may be anything it was given (its callee, its arguments); a closure gives what it
/// returns (its parameters give nothing by themselves: the call that hands them a value is where they are named). Names
/// bound inside (`bound`) give nothing; a closure's own locals (`locals`) give what their values do. `use c` is written
/// `use:c`, for the checks that must know a value came from where they cannot look.
/// MO-11c, MO-10i: how many times each binding is mentioned as an expression of its own (an `id`, a `pre`), and where it
/// is written as a call's whole argument — `f(x)` gives `x → (f, 0)`. By binding (`name@at`: a declaration or a
/// `let`, by where it starts — `ref/src/scope.ts` names it by its line), not by spelling: a sibling component's local of the same name is another binding. Read off every node of the
/// tree, so no mention is missed: a callee, a path, a handler's statement.
#[derive(Default)]
pub(crate) struct ScopeFacts {
    pub(crate) mentions: HashMap<String, usize>,
    pub(crate) arg_calls: HashMap<String, Vec<(String, usize)>>,
}
/// MO-11c, MO-10i: the facts read off a module's tree with the names bound around each node (`ast::Scope`, as
/// `ref/src/scope.ts` reads them). A parameter, props, a loop's variable, a caught error and a draft's `d` have no place
/// of their own, and are no binding here.
pub(crate) fn scope_facts(decls: &[Decl], view: &[Markup]) -> ScopeFacts {
    let mut out = ScopeFacts::default();
    let binding = |scope: &crate::scope::Scope, name: &str| scope.at_of(name).filter(|l| *l >= 0).map(|l| format!("{name}@{l}"));
    crate::scope::visit(decls, view, &mut |e: &Expr, scope: &crate::scope::Scope| match &e.k {
        ExprKind::Id(n) | ExprKind::Pre { name: n, .. } => {
            if let Some(b) = binding(scope, n) {
                *out.mentions.entry(b).or_default() += 1;
            }
        }
        ExprKind::Call { f, args, .. } => {
            // the callee by its name, or a field of a name (`thing.set(up)`, MO-10i: a result's function part, 2026-11-29)
            let callee = match &f.k {
                ExprKind::Id(fname) => Some(fname.clone()),
                ExprKind::Member { o, p, .. } => match &o.k {
                    ExprKind::Id(on) => Some(format!("{on}.{p}")),
                    _ => None,
                },
                _ => None,
            };
            if let Some(fname) = callee {
                for (i, a) in args.iter().enumerate() {
                    if let ExprKind::Id(an) = &a.k {
                        if let Some(b) = binding(scope, an) {
                            out.arg_calls.entry(b).or_default().push((fname.clone(), i));
                        }
                    }
                }
            }
        }
        _ => {}
    });
    out
}
/// MO-11c (2026-11-25): an equation bound to a record or array literal with components in it, read as that literal where
/// it is given, by name, to a JS component's prop whose type holds components.
struct NamedLit {
    name: String,
    ids: Vec<(NodeId, String)>,
    env: EId,
    line: i64,
    /// where its declaration starts: the binding's identity in `scope_facts`
    at: u32,
    sites: IdSet,
    exported: bool,
}
/// ST-4d: a key two rows of a list literal share — `[{ id: 1, … }, { id: 1, … }]` keyed by `id` — as written.
fn duplicate_key(e: &Expr, key: &str) -> Option<String> {
    let ExprKind::Arr(items) = &e.k else { return None };
    let mut seen: Vec<String> = vec![];
    for it in items {
        let ExprKind::Rec(fields) = &it.k else { continue };
        let Some(v) = rec_field(fields, key) else { continue };
        let ExprKind::Lit(l) = &v.k else { continue };
        let shown = show(v);
        if matches!(l, Lit::Undefined | Lit::Null) {
            continue;
        }
        if seen.contains(&shown) {
            return Some(shown);
        }
        seen.push(shown);
    }
    None
}
/// What `flows` asks of where it is read: whether a name is a builtin there (not bound), and whether an expression is a
/// primitive by its declaration (`Checker::decl_prim`).
struct Look<'x> {
    builtin: &'x dyn Fn(&str) -> bool,
    prim: &'x dyn Fn(&Expr) -> bool,
}
/// The name a path is read from: `table` of `table.getState().page`.
fn path_root(e: &Expr) -> Option<&str> {
    match &e.k {
        ExprKind::Id(n) => Some(n.as_str()),
        ExprKind::Member { o, .. } | ExprKind::Index { o, .. } => path_root(o),
        ExprKind::Call { f, .. } => path_root(f),
        _ => None,
    }
}
/// A slot of a literal written where it is read: `[clock, 5][1]` is `5`, `{ a: x, b: y }.b` is `y`. Only what the
/// expression itself says: no spread before the slot, one field of that name.
fn literal_part(e: &Expr) -> Option<&Expr> {
    match &e.k {
        ExprKind::Index { o, i, .. } => match (&o.k, &i.k) {
            (ExprKind::Arr(items), ExprKind::Lit(Lit::Num(_))) => {
                let n = lit_key(i)?.parse::<usize>().ok()?;
                if items.iter().take(n + 1).any(|x| matches!(x.k, ExprKind::Spread(_))) {
                    return None;
                }
                items.get(n)
            }
            (ExprKind::Rec(fields), _) => rec_field(fields, &lit_key(i)?),
            _ => None,
        },
        ExprKind::Member { o, p, .. } => match &o.k {
            ExprKind::Rec(fields) => rec_field(fields, p),
            _ => None,
        },
        _ => None,
    }
}
fn rec_field<'e>(fields: &'e [Field], key: &str) -> Option<&'e Expr> {
    if fields.iter().any(|f| matches!(f, Field::Spread(_))) {
        return None;
    }
    let mut hit = fields.iter().filter_map(|f| match f {
        Field::Kv { key: k, v } if k == key => Some(v),
        _ => None,
    });
    let v = hit.next()?;
    hit.next().is_none().then_some(v)
}
fn flows(e: &Expr, bound: &HashSet<String>, locals: &HashMap<String, IndexSet<String>>, builtin: &Look, out: &mut IndexSet<String>) {
    let go = |x: &Expr, out: &mut IndexSet<String>| flows(x, bound, locals, builtin, out);
    // what its declaration says is a primitive holds nothing (a declared scalar field, what a declared method answers)
    if matches!(e.k, ExprKind::Member { .. } | ExprKind::Index { .. } | ExprKind::Call { .. }) && path_root(e).is_some_and(|n| !bound.contains(n) && !locals.contains_key(n)) && (builtin.prim)(e) {
        return;
    }
    match &e.k {
        ExprKind::Lit(_) | ExprKind::Tpl(_) | ExprKind::Un { .. } | ExprKind::Pending(_) | ExprKind::StyleMap { .. } | ExprKind::ServerFn { .. } => {}
        ExprKind::Id(n) => match locals.get(n) {
            Some(names) => out.extend(names.iter().cloned()),
            None if bound.contains(n) => {}
            None => {
                out.insert(n.clone());
            }
        },
        ExprKind::Pre { name, init } => {
            if !bound.contains(name) {
                out.insert(name.clone());
            }
            if let Some(i) = init {
                go(i, out);
            }
        }
        ExprKind::Use(name) => {
            out.insert(format!("use:{name}"));
        }
        ExprKind::Peek(x) | ExprKind::Latest(x) | ExprKind::Spread(x) | ExprKind::Omit { e: x, .. } | ExprKind::Throw(x) => go(x, out),
        ExprKind::Await { e: x, init, .. } => {
            go(x, out);
            if let Some(i) = init {
                go(i, out);
            }
        }
        ExprKind::Bin { op, l, r } => {
            if matches!(op.as_str(), "??" | "||" | "&&") {
                go(l, out);
                go(r, out);
            }
        }
        ExprKind::If { t, f, .. } => {
            go(t, out);
            go(f, out);
        }
        // a slot of a literal written here is that slot: `[clock, 5][1]` is `5`
        ExprKind::Member { o, .. } | ExprKind::Index { o, .. } => match literal_part(e) {
            Some(x) => go(x, out),
            None => go(o, out),
        },
        ExprKind::Call { f, args, .. } => {
            if let ExprKind::Id(n) = &f.k {
                if scalar(n, bound.contains(n) || locals.contains_key(n) || !(builtin.builtin)(n)) {
                    return;
                }
            }
            go(f, out);
            for a in args {
                go(a, out);
            }
        }
        ExprKind::Arr(items) => {
            for x in items {
                go(x, out);
            }
        }
        ExprKind::Rec(fields) => {
            for f in fields {
                match f {
                    Field::Kv { v, .. } => go(v, out),
                    Field::Spread(x) => go(x, out),
                }
            }
        }
        ExprKind::Fn { params, body, stmts, .. } => {
            let mut b = bound.clone();
            b.extend(params.iter().map(|p| p.trim_start_matches("...").to_string()));
            let mut ls = locals.clone();
            for p in params {
                ls.remove(p.trim_start_matches("..."));
            }
            match stmts {
                Some(ss) => flows_returns(ss, &mut b, &mut ls, builtin, out),
                None => flows(body, &b, &ls, builtin, out),
            }
        }
        ExprKind::Catch { e: x, name, alt, .. } => {
            go(x, out);
            match name {
                Some(n) => {
                    let mut b = bound.clone();
                    b.insert(n.clone());
                    let mut ls = locals.clone();
                    ls.remove(n);
                    flows(alt, &b, &ls, builtin, out);
                }
                None => go(alt, out),
            }
        }
        ExprKind::Draft { seed, body } => {
            go(seed, out);
            let mut b = bound.clone();
            b.insert("d".into());
            let mut ls = locals.clone();
            ls.remove("d");
            for s in body {
                match &s.k {
                    StmtKind::Let { name, e, .. } => {
                        let mut v = IndexSet::new();
                        flows(e, &b, &ls, builtin, &mut v);
                        b.remove(name);
                        ls.insert(name.clone(), v);
                    }
                    StmtKind::Write { e, .. } => flows(e, &b, &ls, builtin, out),
                    _ => {}
                }
            }
        }
    }
}
/// What a statement body returns (`flows`): each `return`'s value, its `let`s standing for their values.
fn flows_returns(ss: &[Stmt], bound: &mut HashSet<String>, locals: &mut HashMap<String, IndexSet<String>>, builtin: &Look, out: &mut IndexSet<String>) {
    for s in ss {
        match &s.k {
            StmtKind::Let { name, e, .. } => {
                let mut v = IndexSet::new();
                flows(e, bound, locals, builtin, &mut v);
                bound.remove(name);
                locals.insert(name.clone(), v);
            }
            StmtKind::Return(Some(e)) => flows(e, bound, locals, builtin, out),
            StmtKind::Sif { t, f, .. } => {
                flows_returns(t, &mut bound.clone(), &mut locals.clone(), builtin, out);
                flows_returns(f, &mut bound.clone(), &mut locals.clone(), builtin, out);
            }
            StmtKind::For { name, e, body } => {
                let mut v = IndexSet::new();
                flows(e, bound, locals, builtin, &mut v);
                let (mut b, mut ls) = (bound.clone(), locals.clone());
                b.remove(name);
                ls.insert(name.clone(), v);
                flows_returns(body, &mut b, &mut ls, builtin, out);
            }
            StmtKind::Action(b) => flows_returns(b, &mut bound.clone(), &mut locals.clone(), builtin, out),
            StmtKind::Try { body, catch_name, handler, fin, .. } => {
                flows_returns(body, &mut bound.clone(), &mut locals.clone(), builtin, out);
                if let Some(h) = handler {
                    let (mut b, mut ls) = (bound.clone(), locals.clone());
                    if let Some(n) = catch_name {
                        b.insert(n.clone());
                        ls.remove(n);
                    }
                    flows_returns(h, &mut b, &mut ls, builtin, out);
                }
                if let Some(f) = fin {
                    flows_returns(f, &mut bound.clone(), &mut locals.clone(), builtin, out);
                }
            }
            _ => {}
        }
    }
}
/// What an `.rx` fn gives (`flows`): its tail, its own equations and sources standing for their values, its parameters
/// for nothing.
fn flows_fn(params: &[crate::ast::Param], decls: &[Decl], tail: &Expr, builtin: &Look, out: &mut IndexSet<String>) {
    let mut bound: HashSet<String> = params.iter().map(|p| p.name.clone()).collect();
    let mut locals: HashMap<String, IndexSet<String>> = HashMap::new();
    // equations may be read before they are written: to a fixpoint (a name gives what any name it reads gives)
    for d in decls {
        if let Some(n) = d.name() {
            bound.insert(n.to_string());
        }
    }
    loop {
        let mut grew = false;
        for d in decls {
            let (name, e) = match d {
                Decl::Eq { name, e, .. } => (name, e),
                Decl::Source { name, init, .. } => (name, init),
                _ => continue,
            };
            let mut v = IndexSet::new();
            let mut b = bound.clone();
            for k in locals.keys() {
                b.remove(k);
            }
            flows(e, &b, &locals, builtin, &mut v);
            let old = locals.entry(name.clone()).or_default();
            let n0 = old.len();
            old.extend(v);
            grew |= old.len() != n0;
        }
        if !grew {
            break;
        }
    }
    for k in locals.keys() {
        bound.remove(k);
    }
    flows(tail, &bound, &locals, builtin, out);
}
/// Free names outside `peek` — the reads that make an initializer a snapshot (E-4).
fn reads_outside_peek(n: Node, out: &mut IndexSet<String>) {
    match n {
        Node::E(Expr { k: ExprKind::Peek(_), .. }) | Node::E(Expr { k: ExprKind::Fn { .. }, .. }) => {}
        Node::E(Expr { k: ExprKind::Id(name), .. }) => {
            out.insert(name.clone());
        }
        Node::E(Expr { k: ExprKind::Pre { name, .. }, .. }) => {
            out.insert(name.clone());
        }
        _ => {
            for c in children(n, false) {
                reads_outside_peek(c, out);
            }
        }
    }
}
/// RFC 14: the names read outside `peek` at the root of a field or index read (`size.width`, `todos.items[0]`): a
/// primitive's instance never changes, but what is read through it tracks (MO-10b); a method called on it is not a read
/// of a field.
/// RFC 14 (bounded, 2026-11-21): the methods called on a name outside `peek` and closures, `route.addChildren(…)` as
/// `(route, addChildren)`: what a stable instance keeps stable only when its declaration names the method.
/// A method callee: `o.p`, or `o["p"]` — a literal key names the method as a dot does (RFC 14, 34).
fn method_callee(f: &Expr) -> Option<(&Expr, String)> {
    match &f.k {
        ExprKind::Member { o, p, .. } => Some((o, p.clone())),
        ExprKind::Index { o, i, .. } if !matches!(i.k, ExprKind::Lit(Lit::Num(_))) => lit_key(i).map(|p| (&**o, p)),
        _ => None,
    }
}
fn method_calls(e: &Expr, out: &mut Vec<(String, String)>) {
    match &e.k {
        ExprKind::Peek(_) | ExprKind::Fn { .. } => {}
        _ => {
            if let ExprKind::Call { f, .. } = &e.k {
                if let Some((o, p)) = method_callee(f) {
                    if let ExprKind::Id(n) = &o.k {
                        out.push((n.clone(), p));
                    }
                }
            }
            for c in children(Node::E(e), false) {
                if let Node::E(x) = c {
                    method_calls(x, out);
                }
            }
        }
    }
}
fn rooted_reads(e: &Expr, out: &mut IndexSet<String>) {
    match &e.k {
        ExprKind::Peek(_) | ExprKind::Fn { .. } => {}
        ExprKind::Call { f, args, .. } if method_callee(f).is_some() => {
            // a method called on the instance (`route.addChildren(…)`) reads no field of it; a field on the way does
            if let Some((o, _)) = method_callee(f) {
                if !matches!(o.k, ExprKind::Id(_)) {
                    rooted_reads(o, out);
                }
            }
            for a in args {
                rooted_reads(a, out);
            }
        }
        ExprKind::Member { .. } | ExprKind::Index { .. } => {
            let mut x = e;
            loop {
                match &x.k {
                    ExprKind::Member { o, .. } => x = o,
                    ExprKind::Index { o, i, .. } => {
                        rooted_reads(i, out);
                        x = o;
                    }
                    _ => break,
                }
            }
            match &x.k {
                ExprKind::Id(n) => {
                    out.insert(n.clone());
                }
                _ => rooted_reads(x, out),
            }
        }
        _ => {
            for c in children(Node::E(e), false) {
                if let Node::E(c) = c {
                    rooted_reads(c, out);
                }
            }
        }
    }
}
/// `map(xs, x => ({…}))` / `xs.map(x => ({…}))`
fn maps_into_records(e: &Expr) -> bool {
    let ExprKind::Call { f, args, .. } = &e.k else { return false };
    let fn_arg = match &f.k {
        ExprKind::Id(n) if n == "map" => args.get(1),
        ExprKind::Member { p, .. } if p == "map" => args.first(),
        _ => None,
    };
    matches!(fn_arg, Some(Expr { k: ExprKind::Fn { stmts: None, body, .. }, .. }) if matches!(&body.k, ExprKind::Rec(_)))
}
/// 12 SF-1d: the server fn a declaration's value is — itself, or wrapped by calls.
pub fn unwrap_server(e: &Expr) -> Option<&Expr> {
    match &e.k {
        ExprKind::ServerFn { .. } => Some(e),
        ExprKind::Call { args, .. } => {
            let inner: Vec<&Expr> = args.iter().filter_map(unwrap_server).collect();
            if inner.len() == 1 { Some(inner[0]) } else { None }
        }
        _ => None,
    }
}
fn js_string(s: &str) -> String {
    serde_json::Value::String(s.to_string()).to_string()
}
/// A short rendering of an expression, for messages.
/// MO-8j: the language's methods and functions that call a function they are given while the call runs.
const CALLS_NOW: [&str; 10] = ["map", "filter", "some", "every", "find", "reduce", "forEach", "flatMap", "toSorted", "replace"];
/// W2: an Array's methods that answer a list of some of the items it holds, as they are.
const SAME_ITEMS: [&str; 14] = ["filter", "toSorted", "toReversed", "slice", "concat", "reverse", "sort", "flat", "with", "toSpliced", "splice", "fill", "copyWithin", "values"];
/// R-io-3d (2026-11-27): …that answer one of its items; that put what they are given among the items; and the methods of
/// plain data that answer a primitive, nothing, or a list of primitives, whatever they are called on. A method that is in
/// none of these lists answers a value that holds whatever it was called on or given held (`?`).
const ITEM_OF: [&str; 5] = ["at", "find", "findLast", "pop", "shift"];
const GIVEN_ITEMS: [&str; 5] = ["concat", "with", "toSpliced", "splice", "fill"];
const ANSWERS_PLAIN: [&str; 38] = [
    "push", "unshift", "includes", "indexOf", "lastIndexOf", "join", "keys", "has", "delete", "clear", "forEach", "findIndex", "findLastIndex", "some", "every",
    "trim", "trimStart", "trimEnd", "toUpperCase", "toLowerCase", "startsWith", "endsWith", "padStart", "padEnd", "split", "replace", "replaceAll", "charAt", "charCodeAt", "codePointAt", "substring", "repeat", "normalize", "localeCompare", "match", "search",
    "toFixed", "toPrecision",
];
const ANSWERS_PLAIN_MORE: [&str; 3] = ["toString", "toLocaleString", "hasOwnProperty"];
fn answers_plain(m: &str) -> bool {
    ANSWERS_PLAIN.contains(&m) || ANSWERS_PLAIN_MORE.contains(&m)
}
/// A method of plain data, by name (MO-10i's lists): what a value of a shape that is not known is called with.
fn plain_method(m: &str) -> bool {
    DRAFT_METHODS.contains(&m) || DRAFT_CALLBACKS.contains(&m)
}
fn is_index(s: &str) -> bool {
    !s.is_empty() && s.bytes().all(|c| c.is_ascii_digit())
}
/// R-io-3d (2026-11-27): `?` ends a path — somewhere at it or below, where the form that made the value is not one the
/// checker reads; `()` is what calling the value answers.
fn cut_at(p: &str) -> String {
    if !p.contains('?') {
        return p.to_string();
    }
    let segs: Vec<&str> = p.split('.').collect();
    match segs.iter().position(|x| *x == "?") {
        Some(i) => segs[..=i].join("."),
        None => p.to_string(),
    }
}
/// R-io-3e (2026-11-27): `!` marks a caller — a function that calls what it is given: before it, where the value holds
/// one; after it, the path of what it is given that it calls (`0.render.!.go`). Each side ends at its `?`.
fn deep_cut(p: String) -> String {
    let b = p.as_bytes();
    let i = if p == "!" || p.starts_with("!.") { Some(0) } else { p.find(".!") };
    let Some(i) = i.filter(|&i| i == 0 || b.get(i + 2).is_none_or(|c| *c == b'.')) else { return cut_at(&p) };
    let w = cut_at(&p[..i]);
    let c = cut_at(p.get(if i == 0 { 2 } else { i + 3 }..).unwrap_or(""));
    format!("{}!{}", if w.is_empty() { String::new() } else { format!("{w}.") }, if c.is_empty() { String::new() } else { format!(".{c}") })
}
/// …the callers a value holds: where, and what each calls of what it is given.
pub fn callers_in<'s>(ps: impl IntoIterator<Item = &'s String>) -> Vec<(String, String)> {
    ps.into_iter()
        .filter_map(|p| {
            let s: Vec<&str> = p.split('.').collect();
            s.iter().position(|x| *x == "!").map(|i| (s[..i].join("."), s[i + 1..].join(".")))
        })
        .collect()
}
fn caller_path(calls: &str) -> String {
    if calls.is_empty() {
        "!".to_string()
    } else {
        format!("!.{calls}")
    }
}
/// R-io-3e: what a signature says a value holds — the io parts, and the callers.
fn held_split(ps: &[String]) -> (Vec<String>, Vec<String>) {
    ps.iter().cloned().partition(|q| !q.split('.').any(|x| x == "!"))
}
/// …the path of a caller from its `!` on, if it is one.
fn caller_tail(q: &str) -> Option<String> {
    let s: Vec<&str> = q.split('.').collect();
    s.iter().position(|x| *x == "!").map(|i| s[i..].join("."))
}
/// …every path of a value under which a part of it may be handed on: the path itself and each of its ends.
fn tails_of<'s>(ps: impl IntoIterator<Item = &'s String>) -> IndexSet<String> {
    let mut out = IndexSet::new();
    for q in ps {
        let segs: Vec<&str> = if q.is_empty() { vec![] } else { q.split('.').collect() };
        for k in 0..=segs.len() {
            out.insert(segs[k..].join("."));
        }
    }
    out
}
/// The name an expression is a part of, through fields, items and calls.
fn root_of(e: &Expr) -> Option<&str> {
    match &e.k {
        ExprKind::Id(n) => Some(n.as_str()),
        ExprKind::Member { o, .. } | ExprKind::Index { o, .. } => root_of(o),
        ExprKind::Call { f, .. } => root_of(f),
        ExprKind::Peek(x) | ExprKind::Latest(x) => root_of(x),
        _ => None,
    }
}
/// R-io-3f: the values a statement body gives to what it writes — what is written (`d.x := v`), what a call is given
/// (`d.push(v)`).
fn written_in<'e>(body: &'e [Stmt], out: &mut Vec<&'e Expr>) {
    for st in body {
        match &st.k {
            StmtKind::Write { e, .. } | StmtKind::Optimistic { e, .. } => out.push(e),
            StmtKind::Let { e, .. } => out.push(e),
            StmtKind::Expr(e) => {
                if let ExprKind::Call { args, .. } = &e.k {
                    out.extend(args.iter());
                }
            }
            StmtKind::Action(b) => written_in(b, out),
            StmtKind::Sif { t, f, .. } => {
                written_in(t, out);
                written_in(f, out);
            }
            StmtKind::For { body, .. } => written_in(body, out),
            StmtKind::Try { body, handler, fin, .. } => {
                written_in(body, out);
                if let Some(h) = handler {
                    written_in(h, out);
                }
                if let Some(f) = fin {
                    written_in(f, out);
                }
            }
            StmtKind::Return(Some(e)) => out.push(e),
            _ => {}
        }
    }
}
/// …what a value with these io parts holds at a key (`*`: an item, any index; None: a key that is not known, any).
pub fn parts_at(o: &IndexSet<String>, k: Option<&str>) -> IndexSet<String> {
    let mut out = IndexSet::new();
    for p in o {
        if p.is_empty() {
            continue;
        }
        let (h, rest) = match p.find('.') {
            Some(i) => (&p[..i], &p[i + 1..]),
            None => (p.as_str(), ""),
        };
        if h == "!" {
            continue;
        }
        if h == "?" {
            out.insert(p.clone());
        } else if match k {
            None => h != "()",
            Some("*") => h == "*" || is_index(h),
            Some(k) => h == k || (h == "*" && is_index(k)),
        } {
            out.insert(rest.to_string());
        }
    }
    out
}
/// W2 (2026-11-26): a path into a value — fields by name, an item of a list `*` — "" is the value itself.
pub fn join_path(a: &str, b: &str) -> String {
    deep_cut(if a.is_empty() {
        b.to_string()
    } else if b.is_empty() {
        a.to_string()
    } else {
        format!("{a}.{b}")
    })
}
/// …with each index an item (`0.go` is `*.go`).
pub fn item_path(p: &str) -> String {
    if p.is_empty() {
        return String::new();
    }
    p.split('.').map(|s| if !s.is_empty() && s.bytes().all(|c| c.is_ascii_digit()) { "*" } else { s }).collect::<Vec<_>>().join(".")
}
/// W2: whether a value with these io parts holds one at a path that is called (paths as `item_path` writes them).
pub fn calls_held<'s>(parts: impl IntoIterator<Item = &'s String>, called: &IndexSet<String>) -> Option<String> {
    for q in parts {
        let a: Vec<&str> = if q.is_empty() { vec![] } else { q.split('.').collect() };
        for c in called {
            let b: Vec<&str> = if c.is_empty() { vec![] } else { c.split('.').collect() };
            let mut i = 0;
            loop {
                if a.get(i) == Some(&"?") {
                    // somewhere in it: a method of plain data called on a part of it is no call of it
                    if !plain_method(b.last().copied().unwrap_or("")) {
                        return Some(c.clone());
                    }
                    break;
                }
                if b.get(i) == Some(&"?") {
                    return Some(c.clone());
                }
                if i >= a.len() || i >= b.len() {
                    if a.len() == b.len() {
                        return Some(c.clone());
                    }
                    break;
                }
                let x = if is_index(a[i]) { "*" } else { a[i] };
                let y = if is_index(b[i]) { "*" } else { b[i] };
                if x != y {
                    break;
                }
                i += 1;
            }
        }
    }
    None
}
/// MO-8j, W2 (2026-11-26): the paths of a fn's i-th parameter that its body calls while the fn runs ("": the parameter
/// itself; `go`: its field; `*`: an item of it). Called by its name or a path of it, or given (by a path) to one of
/// `CALLS_NOW` — whose callback's parameter is then an item of what it is called on —, or to a parameter of another fn
/// that calls that one now (`is_fn`: a fn of the module or one imported by its row; `called`: its paths): a fixpoint
/// over the module's fns, the cycle cut where it closes (by the caller of `called`). Outside any closure, or in a closure
/// given to one of `CALLS_NOW`. A closure kept, a statement body, a call of JavaScript: not read — what is not known to
/// call now is not refused. `ref/src/check.ts` `calledPaths`.
struct CalledAt<'c, 'a> {
    c: &'c mut Checker<'a>,
    env: EId,
    /// R-io-3e: the scope the body is read in, where it is not `env` (a fn's own: its locals)
    at: Option<EId>,
}
impl<'a> CalledAsk<'a> for CalledAt<'_, 'a> {
    fn callers(&mut self, callee: &'a Expr) -> Vec<String> {
        let env = self.at.unwrap_or(self.env);
        self.c.callee_calls(callee, env).into_iter().collect()
    }
    fn is_fn(&mut self, n: &str) -> bool {
        self.c.lookup(self.env, n).is_some_and(|s| self.c.syms[s].kind == SymKind::Fn)
    }
    fn called(&mut self, n: &str, j: usize) -> IndexSet<String> {
        let s = self.c.lookup(self.env, n);
        self.c.called_of(s, j)
    }
}
/// What `called_paths` asks of the names a fn's body calls.
pub trait CalledAsk<'e> {
    fn is_fn(&mut self, n: &str) -> bool;
    fn called(&mut self, n: &str, j: usize) -> IndexSet<String>;
    /// R-io-3e: what the callers a callee of the scope around the body holds call of what they are given
    fn callers(&mut self, _callee: &'e Expr) -> Vec<String> {
        vec![]
    }
}
pub fn called_paths<'e>(d: &'e Decl, i: usize, ask: &mut dyn CalledAsk<'e>) -> IndexSet<String> {
    let Decl::Fn { params, decls, tail, .. } = d else { return IndexSet::new() };
    let ps: Vec<String> = params.iter().map(|x| x.name.clone()).collect();
    called_paths_of(&ps, decls, tail, i, ask)
}
/// …of a fn, or of a closure of an expression (its parameters, no declarations, its body).
pub fn called_paths_of<'e>(params: &[String], decls: &'e [Decl], tail: &'e Expr, i: usize, ask: &mut dyn CalledAsk<'e>) -> IndexSet<String> {
    let Some(p) = params.get(i).cloned() else { return IndexSet::new() };
    // the paths of the parameter a name may stand for; None: a name that is none (a closure's parameter, a local)
    type Names = IndexMap<String, Option<IndexSet<String>>>;
    fn scoped(names: &Names, ps: &[String], bind: &[Option<IndexSet<String>>]) -> Names {
        let mut m = names.clone();
        for (j, q) in ps.iter().enumerate() {
            m.insert(q.clone(), bind.get(j).cloned().flatten().filter(|b| !b.is_empty()));
        }
        m
    }
    struct V<'f, 'e> {
        out: IndexSet<String>,
        ask: &'f mut dyn CalledAsk<'e>,
        /// the locals that name a closure written there
        closures: IndexMap<String, &'e Expr>,
        depth: usize,
    }
    impl<'e> V<'_, 'e> {
        fn fn_of(&mut self, n: &str, names: &Names) -> bool {
            !names.contains_key(n) && self.ask.is_fn(n)
        }
        /// R-io-3d: a form that is not read holds whatever the names in it hold — each path they stand for, and anything below.
        fn mentions(&mut self, x: &Expr, names: &Names, to: &mut IndexSet<String>) {
            match &x.k {
                ExprKind::Id(n) => {
                    if let Some(Some(qs)) = names.get(n) {
                        for q in qs {
                            to.insert(join_path(q, "?"));
                        }
                    }
                }
                ExprKind::Call { f, args, .. } => {
                    self.mentions(f, names, to);
                    for a in args {
                        self.mentions(a, names, to);
                    }
                }
                ExprKind::Fn { params: ps, body, stmts, .. } => {
                    if stmts.is_none() {
                        let s = scoped(names, ps, &[]);
                        self.mentions(body, &s, to);
                    }
                }
                ExprKind::Bin { l, r, .. } => {
                    self.mentions(l, names, to);
                    self.mentions(r, names, to);
                }
                ExprKind::Un { e, .. } | ExprKind::Peek(e) | ExprKind::Latest(e) | ExprKind::Pending(e) | ExprKind::Spread(e) | ExprKind::Omit { e, .. } | ExprKind::Throw(e) => self.mentions(e, names, to),
                ExprKind::Await { e, init, .. } => {
                    self.mentions(e, names, to);
                    if let Some(i) = init {
                        self.mentions(i, names, to);
                    }
                }
                ExprKind::Pre { init, .. } => {
                    if let Some(i) = init {
                        self.mentions(i, names, to);
                    }
                }
                ExprKind::If { c, t, f } => {
                    self.mentions(c, names, to);
                    self.mentions(t, names, to);
                    self.mentions(f, names, to);
                }
                ExprKind::Catch { e, alt, .. } => {
                    self.mentions(e, names, to);
                    self.mentions(alt, names, to);
                }
                ExprKind::Tpl(parts) => {
                    for q in parts {
                        if let TplPart::Expr(e) = q {
                            self.mentions(e, names, to);
                        }
                    }
                }
                ExprKind::Member { o, .. } => self.mentions(o, names, to),
                ExprKind::Index { o, i, .. } => {
                    self.mentions(o, names, to);
                    self.mentions(i, names, to);
                }
                ExprKind::Arr(items) => {
                    for y in items {
                        self.mentions(y, names, to);
                    }
                }
                ExprKind::Rec(fields) => {
                    for f in fields {
                        match f {
                            Field::Kv { v, .. } => self.mentions(v, names, to),
                            Field::Spread(e) => self.mentions(e, names, to),
                        }
                    }
                }
                ExprKind::Draft { seed, .. } => self.mentions(seed, names, to),
                ExprKind::Lit(_) | ExprKind::Use(_) | ExprKind::StyleMap { .. } | ExprKind::ServerFn { .. } => {}
            }
        }
        /// The paths of the parameter an expression's value may be (R-io-3d): through names, fields, items, choices and
        /// the methods of a list that answer its items; any other form by `mentions`.
        fn paths_of(&mut self, x: &Expr, names: &Names) -> IndexSet<String> {
            let mut r = IndexSet::new();
            fn all(r: &mut IndexSet<String>, ps: IndexSet<String>, k: &str) {
                for q in ps {
                    r.insert(join_path(&q, k));
                }
            }
            match &x.k {
                ExprKind::Id(n) => {
                    if let Some(Some(qs)) = names.get(n) {
                        all(&mut r, qs.clone(), "");
                    }
                }
                ExprKind::Member { o, p, .. } => {
                    let ps = self.paths_of(o, names);
                    all(&mut r, ps, p);
                }
                ExprKind::Index { o, i, .. } => {
                    let k = lit_key(i);
                    let ps = self.paths_of(o, names);
                    all(&mut r, ps, match &k {
                        None => "?",
                        Some(k) if is_index(k) => "*",
                        Some(k) => k,
                    });
                }
                ExprKind::Peek(e) | ExprKind::Latest(e) | ExprKind::Await { e, .. } | ExprKind::Omit { e, .. } => {
                    let ps = self.paths_of(e, names);
                    all(&mut r, ps, "");
                }
                ExprKind::If { t, f, .. } => {
                    let ps = self.paths_of(t, names);
                    all(&mut r, ps, "");
                    let ps = self.paths_of(f, names);
                    all(&mut r, ps, "");
                }
                ExprKind::Bin { op, l, r: rr } => {
                    if matches!(op.as_str(), "??" | "||" | "&&") {
                        if op != "&&" {
                            let ps = self.paths_of(l, names);
                            all(&mut r, ps, "");
                        }
                        let ps = self.paths_of(rr, names);
                        all(&mut r, ps, "");
                    }
                }
                ExprKind::Catch { e, alt, .. } => {
                    let ps = self.paths_of(e, names);
                    all(&mut r, ps, "");
                    let ps = self.paths_of(alt, names);
                    all(&mut r, ps, "");
                }
                ExprKind::Call { f, args, .. } => {
                    let id = matches!(f.k, ExprKind::Id(_));
                    let m: Option<&str> = match &f.k {
                        ExprKind::Member { p, .. } => Some(p.as_str()),
                        ExprKind::Id(n) if !names.contains_key(n) && !self.ask.is_fn(n) => Some(n.as_str()),
                        _ => None,
                    };
                    let (o, rest): (Option<&Expr>, &[Expr]) = match &f.k {
                        ExprKind::Member { o, .. } => (Some(o), args),
                        _ => (args.first(), args.get(1..).unwrap_or(&[])),
                    };
                    match (m, o) {
                        (Some(m), Some(o)) if ITEM_OF.contains(&m) => {
                            let ps = self.paths_of(o, names);
                            all(&mut r, ps, "*");
                        }
                        (Some(m), Some(o)) if SAME_ITEMS.contains(&m) => {
                            let ps = self.paths_of(o, names);
                            all(&mut r, ps, "");
                            if GIVEN_ITEMS.contains(&m) {
                                for a in rest {
                                    let ps = self.paths_of(a, names);
                                    all(&mut r, ps, "?");
                                }
                            }
                        }
                        (Some(m), _) if answers_plain(m) || (id && scalar(m, false)) => {}
                        _ => self.mentions(x, names, &mut r),
                    }
                }
                ExprKind::Lit(_) | ExprKind::Tpl(_) | ExprKind::Un { .. } | ExprKind::Pending(_) | ExprKind::Throw(_) | ExprKind::StyleMap { .. } | ExprKind::ServerFn { .. } | ExprKind::Use(_) => {}
                // arr, rec, fn, spread, draft, pre: not read
                _ => self.mentions(x, names, &mut r),
            }
            r
        }
        /// …a path the callee calls, under a path it is given: a method of plain data called on a part that is not known is no call of it
        fn under(&mut self, ap: &str, q: &str) {
            if !(ap.ends_with('?') && plain_method(q.rsplit('.').next().unwrap_or(""))) {
                self.out.insert(join_path(ap, q));
            }
        }
        fn visit(&mut self, x: &'e Expr, now: bool, names: &Names) {
            match &x.k {
                ExprKind::Call { f, args, .. } => {
                    if now {
                        let plain = matches!(&f.k, ExprKind::Member { p, .. } if plain_method(p));
                        for fp in self.paths_of(f, names) {
                            if !(plain && fp.ends_with('?')) {
                                self.out.insert(fp);
                            }
                        }
                    }
                    let method: Option<&str> = match &f.k {
                        ExprKind::Member { p, .. } => Some(p.as_str()),
                        ExprKind::Id(n) if !names.contains_key(n) && !self.fn_of(n, names) => Some(n.as_str()),
                        _ => None,
                    };
                    let c = now && method.is_some_and(|m| CALLS_NOW.contains(&m));
                    let recv: Option<&Expr> = if !c {
                        None
                    } else {
                        match &f.k {
                            ExprKind::Member { o, .. } => Some(o),
                            _ => args.first(),
                        }
                    };
                    let rps = recv.map(|r| self.paths_of(r, names)).unwrap_or_default();
                    let k = if method == Some("reduce") { 1 } else { 0 };
                    let member = matches!(f.k, ExprKind::Member { .. });
                    let g = match &f.k {
                        ExprKind::Id(n) if self.fn_of(n, names) => Some(n.clone()),
                        _ => None,
                    };
                    // a closure written there and called where it is written, or by the local that names it: its body, with what it is given
                    let own: Option<&'e Expr> = match &f.k {
                        ExprKind::Fn { .. } => Some(&**f),
                        ExprKind::Id(n) if matches!(names.get(n), Some(None)) => self.closures.get(n).copied(),
                        _ => None,
                    };
                    if let Some(Expr { k: ExprKind::Fn { params: ps, body, stmts: None, .. }, .. }) = own {
                        if now && self.depth < 8 {
                            self.depth += 1;
                            let bind: Vec<Option<IndexSet<String>>> = args.iter().map(|a| Some(self.paths_of(a, names))).collect();
                            let s = scoped(names, ps, &bind);
                            self.visit(body, true, &s);
                            self.depth -= 1;
                        }
                    }
                    if !matches!(f.k, ExprKind::Id(_) | ExprKind::Fn { .. }) {
                        self.visit(f, now, names);
                    }
                    // R-io-3e: a callee the body does not make — a name of the scope around it, a part of one — that holds
                    // a caller calls, of what it is given here, what that caller calls
                    if now && own.is_none() && g.is_none() && !c {
                        if let Some(root) = root_of(f) {
                            if !names.contains_key(root) {
                                let cs = self.ask.callers(f);
                                if !cs.is_empty() {
                                    for a in args {
                                        for ap in self.paths_of(a, names) {
                                            for q in &cs {
                                                self.under(&ap, q);
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                    for (j, a) in args.iter().enumerate() {
                        let cb = c && (member || j > 0);
                        if cb {
                            if let ExprKind::Fn { params: ps, body, stmts, .. } = &a.k {
                                if stmts.is_none() {
                                    let it: IndexSet<String> = rps.iter().map(|q| join_path(q, "*")).collect();
                                    let acc: Option<IndexSet<String>> = (method == Some("reduce")).then(|| {
                                        let mut all: Vec<String> = rps.iter().cloned().collect();
                                        for (jj, y) in args.iter().enumerate() {
                                            if (member || jj > 0) && jj != j {
                                                all.extend(self.paths_of(y, names));
                                            }
                                        }
                                        all.iter().map(|r| join_path(r, "?")).collect()
                                    });
                                    let bind: Vec<Option<IndexSet<String>>> = (0..ps.len()).map(|q| if q == k { Some(it.clone()) } else if q == 0 { acc.clone() } else { None }).collect();
                                    let s = scoped(names, ps, &bind);
                                    self.visit(body, true, &s);
                                }
                                continue;
                            }
                            let aps = self.paths_of(a, names);
                            if !aps.is_empty() {
                                self.out.extend(aps);
                                continue;
                            }
                            if let ExprKind::Id(n) = &a.k {
                                if self.fn_of(n, names) {
                                    for rp in &rps {
                                        for q in self.ask.called(n, k) {
                                            self.under(&join_path(rp, "*"), &q);
                                        }
                                    }
                                }
                            }
                            self.visit(a, now, names);
                            continue;
                        }
                        if let (Some(g), true) = (&g, now) {
                            for ap in self.paths_of(a, names) {
                                for q in self.ask.called(g, j) {
                                    self.under(&ap, &q);
                                }
                            }
                        }
                        if let ExprKind::Fn { params: ps, body, stmts, .. } = &a.k {
                            if stmts.is_none() {
                                let s = scoped(names, ps, &[]);
                                self.visit(body, false, &s);
                            }
                            continue;
                        }
                        self.visit(a, now, names);
                    }
                }
                ExprKind::Fn { params: ps, body, stmts, .. } => {
                    if stmts.is_none() {
                        let s = scoped(names, ps, &[]);
                        self.visit(body, false, &s);
                    }
                }
                ExprKind::Bin { l, r, .. } => {
                    self.visit(l, now, names);
                    self.visit(r, now, names);
                }
                ExprKind::Un { e, .. } | ExprKind::Peek(e) | ExprKind::Latest(e) | ExprKind::Pending(e) | ExprKind::Spread(e) | ExprKind::Omit { e, .. } | ExprKind::Throw(e) => self.visit(e, now, names),
                ExprKind::Await { e, init, .. } => {
                    self.visit(e, now, names);
                    if let Some(i) = init {
                        self.visit(i, now, names);
                    }
                }
                ExprKind::Pre { init, .. } => {
                    if let Some(i) = init {
                        self.visit(i, now, names);
                    }
                }
                ExprKind::If { c, t, f } => {
                    self.visit(c, now, names);
                    self.visit(t, now, names);
                    self.visit(f, now, names);
                }
                ExprKind::Catch { e, alt, .. } => {
                    self.visit(e, now, names);
                    self.visit(alt, now, names);
                }
                ExprKind::Tpl(parts) => {
                    for q in parts {
                        if let TplPart::Expr(e) = q {
                            self.visit(e, now, names);
                        }
                    }
                }
                ExprKind::Member { o, .. } => self.visit(o, now, names),
                ExprKind::Index { o, i, .. } => {
                    self.visit(o, now, names);
                    self.visit(i, now, names);
                }
                ExprKind::Arr(items) => {
                    for y in items {
                        self.visit(y, now, names);
                    }
                }
                ExprKind::Rec(fields) => {
                    for f in fields {
                        match f {
                            Field::Kv { v, .. } => self.visit(v, now, names),
                            Field::Spread(e) => self.visit(e, now, names),
                        }
                    }
                }
                ExprKind::Draft { seed, .. } => self.visit(seed, now, names),
                ExprKind::Lit(_) | ExprKind::Id(_) | ExprKind::Use(_) | ExprKind::StyleMap { .. } | ExprKind::ServerFn { .. } => {}
            }
        }
    }
    let mut names: Names = IndexMap::new();
    names.insert(p, Some([String::new()].into_iter().collect()));
    for x in decls {
        let n = match x {
            Decl::Source { name, .. } | Decl::Eq { name, .. } | Decl::Error { name, .. } | Decl::TypeDecl { name, .. } | Decl::Fn { name, .. } | Decl::Component { name, .. } | Decl::Action { name, .. } | Decl::Server { name, .. } | Decl::Provide { name, .. } | Decl::Context { name, .. } => Some(name),
            _ => None,
        };
        if let Some(n) = n {
            names.insert(n.clone(), None);
        }
    }
    let mut v = V { out: IndexSet::new(), ask, closures: IndexMap::new(), depth: 0 };
    // a local is the paths its expression may be; one written above what it reads is read again (twice: a chain of three)
    for _ in 0..3 {
        for x in decls {
            if let Decl::Eq { name, e, .. } = x {
                if matches!(e.k, ExprKind::Fn { .. }) {
                    v.closures.insert(name.clone(), e);
                } else {
                    let ps = v.paths_of(e, &names);
                    names.insert(name.clone(), if ps.is_empty() { None } else { Some(ps) });
                }
            }
        }
    }
    for x in decls {
        match x {
            Decl::Eq { e, .. } => v.visit(e, true, &names),
            Decl::Source { init, .. } => v.visit(init, true, &names),
            _ => {}
        }
    }
    v.visit(tail, true, &names);
    v.out.iter().map(|p| item_path(p)).collect()
}
/// N8-3 (2026-12-03): a declaration's file as the program names it — beside a module the import names by its folder
/// (`./lib/x.d.rx`), a project's `rx-types/…`, a package's own by its path below `node_modules/` (ref's `rowFile`).
fn row_file(declared: &str, from: &str) -> String {
    let base = declared.rsplit('/').next().unwrap_or(declared);
    match from.rfind('/') {
        Some(i) if from.starts_with('.') => format!("{}/{base}", &from[..i]),
        _ if declared.contains("node_modules/") => declared.rsplit("node_modules/").next().unwrap_or(declared).to_string(),
        _ => declared.rsplit_once("rx-types/").map_or(base.to_string(), |(_, r)| format!("rx-types/{r}")),
    }
}
/// SV-7a: `new X(…)` of what is neither a built-in made so nor a JavaScript import (ref's `madeMsg`).
fn made_msg(x: &str) -> String {
    let n: String = x.chars().filter(|c| c.is_alphanumeric() || *c == '_' || *c == '$').collect();
    format!("new {x}(…): `new` makes a built-in that is made so — `new Date(…)`, an observer (`new IntersectionObserver(…)`, `ResizeObserver`, `MutationObserver`, `PerformanceObserver`), `new AbortController()` — or a class a JavaScript import gives (`import {{ Chart }} from \"chart.js\"`, then `new Chart(…)`: its constructor, called, by its row's words as any call is) (10 SV-7a). {x} is neither: a class of JavaScript's own (`Map`, `URL`) or of the program's is made in a `.js` module of the app's own — `export const make{n} = (...args) => new {x}(...args)` in ./made.js, its row `export fn make{n}(...args: any[]): InstanceType<typeof {x}>` in ./made.d.rx beside it — imported, `import {{ make{n} }} from \"./made.js\"`, and called as `make{n}(…)`")
}
/// ST-1, R10-1: what holds a source whole (`held_whole`).
#[derive(Clone, Debug)]
struct Whole {
    obj: Option<String>,
    first: Option<String>,
    record: bool,
    ty: Option<String>,
}
/// `t` with its first word `w` (whole, not part of a longer name) replaced by `by`.
fn replace_word(t: &str, w: &str, by: &str) -> String {
    let id = |c: char| c.is_ascii_alphanumeric() || c == '_' || c == '$';
    let mut from = 0;
    while let Some(i) = t[from..].find(w).map(|i| i + from) {
        let before = t[..i].chars().next_back();
        let after = t[i + w.len()..].chars().next();
        if !before.is_some_and(id) && !after.is_some_and(id) {
            return format!("{}{by}{}", &t[..i], &t[i + w.len()..]);
        }
        from = i + w.len();
    }
    t.to_string()
}
/// ST-1, R10-1 (2026-12-05): WRITE_TO_NON_SOURCE for a path into a source the runtime holds whole — a whole value written
/// to the source (a record that begins as `null`), or a helper of JavaScript's that sets the property (an element's, an
/// instance's), its module, its `.d.ts` and its call printed whole. `ref/src/check.ts` `wholeWriteMsg`.
/// ST-1, W-1 (2026-12-05): a property set JavaScript's way — the helper's module, its `.d.ts`, its import and the call that
/// does the write, printed whole. `ref/src/check.ts` `setterText`.
fn setter_text(name: &str, path: &[PathSeg], e: &Expr, ty: &str, text: &dyn Fn(&Expr) -> String) -> String {
    let v = text(e);
    let last = path.iter().rev().find_map(|p| match p { PathSeg::Name(n) => Some(n.as_str()), _ => None }).unwrap_or("value");
    let mut cs = last.chars();
    let fname: String = format!("set{}{}", cs.next().map(|c| c.to_ascii_uppercase()).unwrap_or('V'), cs.as_str()).chars().filter(|c| c.is_alphanumeric() || *c == '_' || *c == '$').collect();
    let vty = match &e.k {
        ExprKind::Lit(Lit::Str(_)) | ExprKind::Tpl(_) => "string",
        ExprKind::Lit(Lit::Num(_)) => "number",
        ExprKind::Lit(Lit::Bool(_)) => "boolean",
        _ => "any",
    };
    // (a computed key is a parameter of the helper's: `(o, k0, v) => { o.rows[k0].done = v }`)
    let keys: Vec<&Expr> = path.iter().filter_map(|p| match p { PathSeg::Expr(x) => Some(x), _ => None }).collect();
    let kps: Vec<String> = (0..keys.len()).map(|i| format!("k{i}")).collect();
    let mut ki = 0;
    let jpath: String = path.iter().map(|p| match p { PathSeg::Name(n) => format!(".{n}"), PathSeg::Expr(_) => { ki += 1; format!("[k{}]", ki - 1) } }).collect();
    let js_params = std::iter::once("o".to_string()).chain(kps.iter().cloned()).chain(std::iter::once("v".to_string())).collect::<Vec<_>>().join(", ");
    let ts_params = std::iter::once(format!("o: {ty}")).chain(kps.iter().map(|k| format!("{k}: any"))).chain(std::iter::once(format!("v: {vty}"))).collect::<Vec<_>>().join(", ");
    let call_args = std::iter::once(name.to_string()).chain(keys.iter().map(|k| text(k))).chain(std::iter::once(v)).collect::<Vec<_>>().join(", ");
    format!("set in JavaScript — a helper in a `.js` module of the app's, `export const {fname} = ({js_params}) => {{ o{jpath} = v }}` in ./set.js, its types beside it in ./set.d.ts for TypeScript, `export declare function {fname}({ts_params}): void`, imported, `import {{ {fname} }} from \"./set.js\"`, and the write called as `{fname}({call_args})`")
}
fn whole_write_msg(name: &str, path: &[PathSeg], e: &Expr, w: &Whole, text: &dyn Fn(&Expr) -> String) -> String {
    let ptext: String = path.iter().map(|p| match p { PathSeg::Name(n) => format!(".{n}"), PathSeg::Expr(x) => format!("[{}]", text(x)) }).collect();
    let v = text(e);
    let helper = setter_text(name, path, e, w.ty.as_deref().unwrap_or("any"), text);
    let names: Option<Vec<&str>> = path.iter().map(|p| match p { PathSeg::Name(n) => Some(n.as_str()), _ => None }).collect();
    fn nest(base: &str, ks: &[&str], v: &str) -> String {
        match ks.split_first() {
            None => v.to_string(),
            Some((k, rest)) => format!("{{ ...{base}, {k}: {} }}", nest(&format!("{base}.{k}"), rest, v)),
        }
    }
    let whole = match (&names, path) {
        (Some(ns), _) => Some(format!("`{name} := {}`", nest(name, ns, &v))),
        (None, [PathSeg::Expr(i)]) => Some(format!("`{name} := {name}.with({}, {v})`", text(i))),
        _ => None,
    };
    if let Some(obj) = &w.obj {
        let an = ["A", "E", "I", "O", "U", "HTML", "SVG", "URL", "RTC", "IDB", "MIDI"].iter().any(|p| obj.starts_with(p));
        return format!("{name}{ptext} := …: {name} holds {} {obj}, which is no record and no list: the runtime keeps it whole, as a signal keeps a number (ST-1), and a path written into it is no change of {name} — a property of an element or of a JavaScript object (a video's `volume`, a canvas's `width`, an instance's field) is no state of the program's: it is {helper}", if an { "an" } else { "a" });
    }
    let whole_text = match whole { Some(x) => format!("write it whole, {x}"), None => format!("write it whole, a new value made from it (`{name} := …`)") };
    format!(
        "{name}{ptext} := …: {name} begins as {}, so the runtime holds it whole, as a signal (ST-1: a source is a store, written along its paths, only when its first value is a record or a list), and a path written into it is no change it can make — {}{whole_text}{}",
        w.first.as_deref().unwrap_or("a value"),
        if w.record { "" } else { "for a record or a list, " },
        if w.record { String::new() } else { format!("; for an element or a JavaScript object, its property is {helper}") }
    )
}
pub fn show(e: &Expr) -> String {
    match &e.k {
        ExprKind::Lit(l) => match l {
            Lit::Undefined => "undefined".into(),
            Lit::Null => "null".into(),
            Lit::Bool(b) => b.to_string(),
            Lit::Num(n) => js_number(*n),
            Lit::Str(s) => js_string(s),
            Lit::BigInt(d) => format!("{d}n"),
            Lit::Regex(p, f) => format!("/{p}/{f}"),
        },
        ExprKind::Id(n) => n.clone(),
        ExprKind::Member { o, p, .. } => format!("{}.{}", show(o), p),
        ExprKind::Call { f, .. } => format!("{}(…)", show(f)),
        ExprKind::Await { e, .. } => format!("await {}", show(e)),
        ExprKind::Latest(e) => format!("latest {}", show(e)),
        ExprKind::Pending(e) => format!("pending? {}", show(e)),
        ExprKind::Peek(e) => format!("peek {}", show(e)),
        ExprKind::Throw(e) => format!("throw {}", show(e)),
        ExprKind::Index { o, .. } => format!("{}[…]", show(o)),
        ExprKind::Use(n) => format!("use {}", n),
        ExprKind::Catch { e, .. } => format!("{} catch …", show(e)),
        ExprKind::Tpl(_) => "`…`".into(),
        ExprKind::Bin { op, l, r } => format!("{} {} {}", show(l), op, show(r)),
        ExprKind::If { c, .. } => format!("{} ? … : …", show(c)),
        _ => "…".into(),
    }
}
pub fn js_number(n: f64) -> String {
    if n.is_nan() {
        "null".into()
    } else if n.is_infinite() {
        (if n > 0.0 { "Infinity" } else { "-Infinity" }).into()
    } else if n.fract() == 0.0 && n.abs() < 1e21 {
        format!("{}", n as i128)
    } else {
        format!("{}", n)
    }
}

// ---------------------------------------------------------------- the checker

#[derive(Clone)]
struct Step {
    f: Option<Catch>,
    p: Option<Catch>,
}
#[derive(Clone)]
struct PFEntry {
    chain: Vec<Step>,
    term: Option<(i64, String)>,
}
#[derive(Clone)]
struct Item {
    cls: String,
    line: i64,
    what: String,
    /// what it is about (the reader, the application): its diagnostic's anchor
    at: Span,
}
#[derive(Clone)]
struct Req {
    name: String,
    line: i64,
    what: String,
    at: Span,
}
#[derive(Clone, Default)]
struct Esc {
    fails: Vec<Item>,
    reqs: Vec<Req>,
}
fn ck(c: &Option<Catch>) -> String {
    match c {
        None => "-".into(),
        Some(Catch::All) => "*".into(),
        Some(Catch::Set(s)) => {
            let mut v: Vec<&String> = s.iter().collect();
            v.sort();
            v.into_iter().cloned().collect::<Vec<_>>().join("|")
        }
    }
}
fn chain_key(c: &[Step]) -> String {
    c.iter().map(|x| format!("{}~{}", ck(&x.f), ck(&x.p))).collect::<Vec<_>>().join("/")
}
fn dedupe_chains(xs: Vec<Vec<Step>>) -> Vec<Vec<Step>> {
    let mut seen = HashSet::new();
    xs.into_iter().filter(|x| seen.insert(chain_key(x))).collect()
}
fn dedupe_entries(xs: Vec<PFEntry>) -> Vec<PFEntry> {
    let mut seen = HashSet::new();
    xs.into_iter()
        .filter(|x| {
            let term = match &x.term {
                None => "null".to_string(),
                Some((l, n)) => format!("{{\"line\":{},\"name\":{}}}", l, js_string(n)),
            };
            seen.insert(chain_key(&x.chain) + &term)
        })
        .collect()
}
fn esc_f(chain: &[Step], cls: &str) -> bool {
    !chain.iter().any(|s| s.f.as_ref().is_some_and(|f| f.caught(cls)))
}
fn esc_p(chain: &[Step], name: &str) -> bool {
    !chain.iter().any(|s| match &s.p {
        Some(Catch::All) => true,
        Some(Catch::Set(p)) => p.contains(name),
        None => false,
    })
}
/// RG-7b: the same for a `use` written in its own provision: the first provision on its way up is that one, and is not its.
fn esc_above(chain: &[Step], name: &str) -> bool {
    let at = chain.iter().position(|s| match &s.p {
        Some(Catch::All) => true,
        Some(Catch::Set(p)) => p.contains(name),
        None => false,
    });
    match at {
        None => true,
        Some(i) => esc_p(&chain[i + 1..], name),
    }
}
/// MO-11u: a list of places in the order a signature prints (by key, then by what each discharges and provides).
fn sort_sites(m: IndexMap<String, Vec<HostSite>>) -> IndexMap<String, Vec<HostSite>> {
    let mut m: Vec<(String, Vec<HostSite>)> = m.into_iter().collect();
    m.sort_by(|a, b| a.0.cmp(&b.0));
    m.into_iter()
        .map(|(k, mut xs)| {
            xs.sort_by_key(site_key);
            (k, xs)
        })
        .collect()
}
fn join_catch(a: &Catch, b: &Catch) -> Catch {
    match (a, b) {
        (Catch::All, _) | (_, Catch::All) => Catch::All,
        (Catch::Set(a), Catch::Set(b)) => Catch::Set(a.iter().chain(b.iter()).cloned().collect()),
    }
}
fn site_key(x: &HostSite) -> String {
    format!("{}~{}", ck(&Some(x.f.clone())), ck(&Some(x.p.clone())))
}
fn meet(a: Catch, b: &Catch) -> Catch {
    match (a, b) {
        (Catch::All, b) => b.clone(),
        (a, Catch::All) => a,
        (Catch::Set(a), Catch::Set(b)) => Catch::Set(a.into_iter().filter(|x| b.contains(x)).collect()),
    }
}
fn along(chain: &[Step], f: bool) -> Catch {
    let mut out = IndexSet::new();
    for st in chain {
        let c = if f { &st.f } else { &st.p };
        match c {
            Some(Catch::All) => return Catch::All,
            Some(Catch::Set(s)) => out.extend(s.iter().cloned()),
            None => {}
        }
    }
    Catch::Set(out)
}

#[derive(Clone)]
enum Via {
    Reader(RId),
    /// RG-4c: a view shown through a context: up from where it is shown to that component's root, then from the block that provides it
    ReaderFrom(RId, RId),
    /// `whole`: the whole of the props spread on a component, `<Root {...props} />` — a field of them goes where that
    /// component's field of the same name goes (its children are Root's children)
    Arg { comp: RId, field: String, site: RId, whole: bool },
    Action { line: i64, name: String },
}
#[derive(Clone)]
struct Occ {
    comp: RId,
    field: String,
    pre: Vec<Step>,
    via: Via,
}

/// MO-11i: a component value and the values nested in it (applied among its children).
struct VTree {
    tag: String,
    /// Where its name is written.
    at: usize,
    /// spec/99 *Where a diagnostic is*: what it is placed on when it is placed on itself — its name where it is given
    sp: Span,
    kids: Vec<VTree>,
}
const JS_GLOBALS: &str = "Math JSON Date Number String Boolean Array Object Promise Set Map WeakMap WeakSet Symbol RegExp BigInt Intl URL console document window globalThis navigator localStorage sessionStorage location history setTimeout setInterval clearTimeout clearInterval requestAnimationFrame queueMicrotask structuredClone parseInt parseFloat isNaN crypto performance alert encodeURIComponent decodeURIComponent encodeURI decodeURI";
/// A type's text on one line, as a signature's row is (MO-9b): a line's end between two members is their `;`.
fn one_line(t: &str) -> String {
    t.split('\n').map(js_trim).filter(|x| !x.is_empty()).fold(String::new(), |a, b| {
        if a.is_empty() {
            return b.to_string();
        }
        let glue = if a.ends_with(['{', '(', '[', '<', '|', '&', ',', ';', ':', '>']) || b.starts_with(['}', ')', ']', '>', '|', '&']) { " " } else { "; " };
        a + glue + b
    })
}
#[derive(Clone)]
struct UseRec {
    region: RId,
    name: String,
    line: i64,
    /// the `use` (or the reader, the call) it is
    at: Span,
    display: String,
    /// RG-7b: written in its own provision — what is above that provision
    above: bool,
}
struct ReaderRec<'a> {
    region: RId,
    e: &'a Expr,
    env: EId,
    line: i64,
}
/// R-8: an event handler on an element, with the element's attributes (its `disabled` covers the handler).
struct HandlerRec<'a> {
    attrs: &'a [Attr],
    /// the element's children: a `<form>`'s submit buttons cover its `onSubmit` (AC-3a)
    kids: &'a [Markup],
    h: &'a Expr,
    env: EId,
    region: RId,
    line: i64,
    what: String,
    /// a callback prop's: the component it is given to
    comp: Option<RId>,
}
struct AppRec<'a> {
    comp: RId,
    site: RId,
    line: i64,
    /// the application's tag
    at: Span,
    tag: String,
    args: Vec<(String, &'a Expr, EId)>,
    /// every attribute, handlers too (O-3)
    passed: Vec<(String, &'a Expr, EId)>,
}
/// C-3b: an effect — its line, what its compute half reads (by the path that reaches it), and what its apply's run writes
/// (the target, the apply's statement that makes the write, how: "" or " through f(…)")
struct EffectRec<'a> {
    line: i64,
    read: IndexMap<SId, EffRead>,
    /// what its apply's run writes that it does not read itself (C-3 has refused those)
    writes: Vec<EffWrite<'a>>,
    /// …and those too
    all: Vec<EffWrite<'a>>,
}
/// C-3: `run_writes`'s walk — the writes found, and the actions, closures and named values already read
struct RunWrites<'a> {
    out: Vec<EffWrite<'a>>,
    followed: HashSet<BusyKey>,
    /// N5-2 (2026-12-01): the event types the apply dispatches at once, anywhere in it — each with the call that does; ""
    /// for any type (`rw_scan`)
    dispatched: IndexMap<String, String>,
    /// N6-8 (2026-12-01): the effect's inputs, which `$n` names — the type written for one is `$n`'s
    inputs: &'a [Expr],
    in_env: EId,
}
/// N5-2: the calls under `n` that dispatch an event synchronously (`sync_dispatch`), in the reference's order.
fn rw_scan(n: Node, out: &mut IndexMap<String, String>) {
    if let Node::E(Expr { k: ExprKind::Call { f, .. }, .. }) = n {
        if let ExprKind::Member { p, .. } = &f.k {
            if let Some(ts) = sync_dispatch(p) {
                let by = format!("{}(…)", show(f));
                let ts: Vec<&str> = if ts.is_empty() { vec![""] } else { ts.to_vec() };
                for t in ts {
                    out.entry(t.to_string()).or_insert_with(|| by.clone());
                }
            }
        }
    }
    for c in children(n, true) {
        rw_scan(c, out);
    }
}
struct ActionRec<'a> {
    name: String,
    body: &'a [Stmt],
    env: EId,
    line: i64,
    /// its name (the closure an action is inferred from, an inline `action`)
    at: Span,
}
struct Provision<'a> {
    key: String,
    e: &'a Expr,
    env: EId,
    /// of a context that holds a view, the region of its `provide`
    block: Option<RId>,
}
enum Later<'a> {
    Content { ms: &'a [Markup], env: EId, anc: Vec<String> },
    /// RG-4c: `<use.item … />`: every provision of the context in the module may be the view shown there
    ShownCarried { key: String, region: RId, attrs: Vec<(String, &'a Expr, EId)> },
    Provide { name: String, e: &'a Expr, env: EId, line: i64, at: Span, contract: (IndexSet<String>, IndexSet<String>) },
    RowFails { name: String, env: EId, fw: Option<String>, written: String, line: i64, at: Span },
    Escape { target: &'a Target, e: &'a Expr, tsym: Option<SId>, env: EId, line: i64, at: Span },
    /// R-io-3: a call in reactive scope that may be of an action a value carries
    Carried { e: &'a Expr, env: EId, line: i64, at: Span, attr: Option<String>, in_fn: bool },
    /// MO-8j: a value that may carry an action, given to what calls it while the call runs
    /// MO-8j, W2: an argument that may hold io at a path the callee calls: `held` 0, its parts; 1, an item of `over`; 2, its parts and its items' (and itself, `named`)
    Given { a: &'a Expr, over: Option<&'a Expr>, f: &'a Expr, env: EId, line: i64, at: Span, in_fn: bool, called: IndexSet<String>, held: u8, named: bool, action: bool },
    /// R-io-3e: what a call of a fn (or of closures the module writes, `own`) hands on to the callers its arguments hold
    Hands { f: &'a Expr, args: &'a [Expr], env: EId, line: i64, at: Span, in_fn: bool, own: Vec<(&'a Expr, EId)> },
    /// R-io-3e: a callee no form says the inside of, and the callers it holds
    Callee { f: &'a Expr, args: &'a [Expr], env: EId, line: i64, at: Span, in_fn: bool },
    /// AC-4 (2026-11-27): `refresh` of a source with a question that asks nothing: refused where nothing writes or guesses it
    RefreshSource { t: SId, msg: String, line: i64, at: Span },
}

/// E-5a: whether a value can change: by what this module sees (`yes`), or only if one of `deps` does — a prop of a component
/// (`prop|file#Comp|field`, `*` for all of them), a context's provisions (`ctx|key`), an .rx module's export (`exp|file#name`).
#[derive(Clone, Default)]
pub struct Ch {
    pub yes: bool,
    pub deps: IndexSet<String>,
}
fn add_ch(acc: &mut Ch, c: &Ch) {
    if c.yes {
        acc.yes = true;
    }
    acc.deps.extend(c.deps.iter().cloned());
}
#[derive(Clone, Copy, PartialEq)]
enum ChMode {
    All,
    Out,
    In,
}
/// E-5a: a kept peek the whole-program pass decides (the peek and what it reads, as messages show them).
pub struct Deferred {
    pub line: i64,
    /// the `peek`, placed in its module (`place`)
    pub at: Option<At>,
    pub peek: String,
    pub what: String,
    pub p: Ch,
    pub o: Ch,
}
/// E-5a: what a module tells the whole-program pass — the arguments its applications give each prop (component, field),
/// its provisions, its exports, the components it passes as values (their props come from JS), and the kept peeks that wait.
#[derive(Default)]
pub struct PeekFacts {
    pub apps: Vec<(String, String, Ch)>,
    pub provs: Vec<(String, Ch)>,
    pub exports: Vec<(String, Ch)>,
    pub escapes: Vec<String>,
    pub exported: Vec<String>,
    pub aliases: Vec<(String, String)>,
    pub deferred: Vec<Deferred>,
}
/// E-5a: the outermost `peek`s of an expression, outside closures (a closure's body is read when it is called).
fn peeks_in<'a>(n: Node<'a>, out: &mut Vec<&'a Expr>) {
    match n {
        Node::E(e @ Expr { k: ExprKind::Peek(_), .. }) => out.push(e),
        Node::E(Expr { k: ExprKind::Fn { .. } | ExprKind::ServerFn { .. }, .. }) => {}
        _ => {
            for c in children(n, false) {
                peeks_in(c, out);
            }
        }
    }
}
/// N7-3 (2026-12-02): the names a module hands on — called (`f()`), a method's receiver (`x.m()`, `x.a.m()`), a call's
/// argument (`g(x)`), a component's prop (`<Field of={x}>`) — as against one that is only read. `ref/src/check.ts`
/// `handedNames`.
fn handed_names(p: &Program) -> HashSet<String> {
    fn root(e: &Expr) -> Option<&str> {
        let mut r = e;
        while let ExprKind::Member { o, .. } | ExprKind::Index { o, .. } = &r.k {
            r = o;
        }
        if let ExprKind::Id(n) = &r.k { Some(n.as_str()) } else { None }
    }
    fn walk(n: Node, out: &mut HashSet<String>) {
        match n {
            Node::E(Expr { k: ExprKind::Call { f, args, .. }, .. }) => {
                if let Some(r) = root(f) {
                    out.insert(r.to_string());
                }
                for a in args {
                    if let ExprKind::Id(x) = &origins::unspread(a).k {
                        out.insert(x.clone());
                    }
                }
            }
            Node::M(Markup { kind: MarkupKind::El { tag, attrs, .. }, .. }) if tag.starts_with(|c: char| c.is_ascii_uppercase()) || tag.contains('.') => {
                for a in attrs {
                    if let ExprKind::Id(x) = &origins::unspread(&a.e).k {
                        out.insert(x.clone());
                    }
                }
            }
            _ => {}
        }
        for c in crate::ast::children(n, false) {
            walk(c, out);
        }
    }
    let mut out = HashSet::new();
    for d in &p.decls {
        walk(Node::D(d), &mut out);
    }
    for m in &p.view {
        walk(Node::M(m), &mut out);
    }
    out
}
/// MO-11q, 07 §4: `<wardic.div>`, where wardic is a name of the module — a tag that begins with a small letter is an
/// element's, and a member component is applied through a name with a capital.
fn member_tag_lowercase(tag: &str) -> String {
    let dot = tag.find('.').unwrap_or(tag.len());
    let (head, rest) = tag.split_at(dot);
    let mut cs = head.chars();
    let cap: String = cs.next().map(|c| c.to_uppercase().collect::<String>() + cs.as_str()).unwrap_or_default();
    format!("<{tag}> is not {head}'s member {}: a tag is a component's by its capital (07 §4), so this is an element named \"{tag}\", which no element is — import {head} under a capital, `import {{ {head} as {cap} }}`, and apply the member, <{cap}{rest}> (declared `export component {tag}(…)`, MO-11q)", rest.trim_start_matches('.'))
}
/// N7-3 (2026-12-02): `<ctx.Provider>` where `ctx` is a value the component made — the one-line JS hand-back that works,
/// under names nothing in scope has. `ref/src/check.ts` `memberTagLocal`.
fn member_tag_local(tag: &str, bound: &dyn Fn(&str) -> bool) -> String {
    let (head, m) = tag.split_once('.').unwrap_or((tag, ""));
    let mut cs = m.chars();
    let low: String = cs.next().map(|c| c.to_lowercase().collect::<String>() + cs.as_str()).unwrap_or_default();
    let mut cs = m.chars();
    let cap: String = cs.next().map(|c| c.to_uppercase().collect::<String>() + cs.as_str()).unwrap_or_default();
    let free = |n: String| -> String {
        let mut x = n.clone();
        let mut k = 2;
        while bound(&x) {
            x = format!("{n}{k}");
            k += 1;
        }
        x
    };
    let (f, c) = (free(format!("{low}Of")), free(cap.clone()));
    format!("<{tag}> is not {head}'s member {m}: a tag is a component's by its capital (07 §4), so this is an element named \"{tag}\", which no element is — and {head} is a value made here, not an import: a component that is a field of what a call answers is applied through a name of its own, which a JS module of the app's hands back. Write `export const {f} = (made) => made.{m}` in ./{low}.js and `export pure fn {f}(made: {{ {m}: Component }}): Component` in ./{low}.d.rx beside it, then `import {{ {f} }} from \"./{low}.js\"`, `{c} = {f}({head})` in the component, and <{c}> here (MO-11q)")
}
/// MO-11a, MO-8k: what UNKNOWN_COMPONENT says for a JS import — where its declaration goes, and for a package how to draft one.
pub fn unknown_js_component(tag: &str, from: Option<&str>, no_row: bool) -> String {
    match from {
        // (2026-12-01, the fifth review's N5-6) a package whose declaration is there, and has no such export
        Some(f) if no_row && !f.starts_with('.') && !f.starts_with('/') => format!("<{tag}> is imported from {f}, whose declaration (drafted from its types) has no export {tag}: the package exports no such name — check the name and the version (TypeScript says the same, TS2305) (MO-8k, MO-11a)"),
        Some(f) if !f.starts_with('.') && !f.starts_with('/') => format!("<{tag}> is imported from {f}, which has no declaration: write rx-types/{f}.d.rx with `export component {tag}(props: {{ … }})`, or draft it from the package's types: `npx rx-declare {f} --out rx-types/{f}.d.rx` (MO-8k, MO-11a)"),
        _ => format!("<{tag}> is imported from JS, which declares no component {tag}: declare it beside the module, `export component {tag}(props: {{ … }})` (MO-11a)"),
    }
}

fn kept_msg(peek: &str, why: &str) -> String {
    format!("`{}` is kept where it is read, but {} — it would keep its first value: drop peek to read it live, or name the snapshot, `source saved := {}`", peek, why, peek)
}
/// E-5a: why a kept peek's value can change, when this module alone cannot tell that it does not.
fn why_of(what: &str, c: &Ch) -> String {
    if c.yes {
        format!("{} changes", what)
    } else if c.deps.iter().any(|d| d.starts_with("prop|")) {
        // `props.value` is the prop; `r.x`, a row of `props.rows`, comes from one
        let direct = what.split_once('.').is_some_and(|(_, f)| c.deps.iter().any(|d| d.starts_with("prop|") && d.rsplit('|').next() == Some(f)));
        format!("{} {}: the parent can change it", what, if direct { "is a prop" } else { "comes from a prop" })
    } else if c.deps.iter().any(|d| d.starts_with("ctx|")) {
        format!("{} reads a provision, which can change", what)
    } else {
        format!("{} is imported and can change", what)
    }
}
fn ch_val(c: &Ch, truth: &HashSet<String>) -> bool {
    c.yes || c.deps.iter().any(|d| truth.contains(d))
}
/// E-5a, the whole-program pass: each prop, provision and export changes when what can reach it does (a least fixpoint);
/// then each kept peek that waited on them is decided. A component the entry exports, or one passed as a value, is applied by
/// JS: its props can change. A module known only by its signature (MO-9) is not seen: what comes from it can change.
/// `hosts`: modules a JS host imports with `?rx-lib` (CP-4d): their exported components are applied by JS, as the entry's are.
fn resolve_peeks(all: &[(String, PeekFacts)], set: &ModuleSet, hosts: &[String]) -> Vec<Diagnostic> {
    let alias: HashMap<&str, &str> = all.iter().flat_map(|(_, f)| f.aliases.iter().map(|(a, b)| (a.as_str(), b.as_str()))).collect();
    let kk = |x: &str| -> String { alias.get(x).map(|s| s.to_string()).unwrap_or_else(|| x.to_string()) };
    let seen = |x: &str| set.programs.contains_key(x.split('#').next().unwrap_or(""));
    let mut escapes: HashSet<String> = HashSet::new();
    for (path, f) in all {
        for k in &f.escapes {
            escapes.insert(kk(k));
        }
        if *path == set.entry || hosts.contains(path) {
            for k in &f.exported {
                escapes.insert(kk(k));
            }
        }
    }
    let apps: Vec<&(String, String, Ch)> = all.iter().flat_map(|(_, f)| f.apps.iter()).collect();
    let provs: Vec<&(String, Ch)> = all.iter().flat_map(|(_, f)| f.provs.iter()).collect();
    let mut exps: IndexMap<&str, &Ch> = IndexMap::new();
    for (_, f) in all {
        for (k, c) in &f.exports {
            exps.insert(k.as_str(), c);
        }
    }
    let mut nodes: IndexSet<String> = IndexSet::new();
    let chs = apps.iter().map(|a| &a.2).chain(provs.iter().map(|p| &p.1)).chain(exps.values().copied()).chain(all.iter().flat_map(|(_, f)| f.deferred.iter().flat_map(|x| [&x.p, &x.o])));
    for c in chs {
        nodes.extend(c.deps.iter().cloned());
    }
    let mut truth: HashSet<String> = HashSet::new();
    let holds = |n: &str, truth: &HashSet<String>| -> bool {
        let parts: Vec<&str> = n.split('|').collect();
        let kind = parts[0];
        let key = kk(parts.get(1).copied().unwrap_or(""));
        let field = parts.get(2).copied().unwrap_or("");
        if !seen(&key) {
            return true;
        }
        match kind {
            "prop" => escapes.contains(&key) || apps.iter().any(|a| kk(&a.0) == key && (field == "*" || a.1 == field || a.1 == "*") && ch_val(&a.2, truth)),
            "ctx" => provs.iter().any(|p| p.0 == key && ch_val(&p.1, truth)),
            _ => exps.get(key.as_str()).is_none_or(|c| ch_val(c, truth)),
        }
    };
    loop {
        let mut grew = false;
        for n in &nodes {
            if !truth.contains(n) && holds(n, &truth) {
                truth.insert(n.clone());
                grew = true;
            }
        }
        if !grew {
            break;
        }
    }
    let mut out: Vec<Diagnostic> = vec![];
    for (path, f) in all {
        for x in &f.deferred {
            if !ch_val(&x.p, &truth) || ch_val(&x.o, &truth) {
                continue;
            }
            let d = Diagnostic { code: "SNAPSHOT_KEPT".into(), rule: "E-5a".into(), line: x.line, msg: kept_msg(&x.peek, &format!("{} changes", x.what)), file: Some(path.clone()), at: x.at };
            if !out.iter().any(|y| y.file == d.file && y.line == d.line && y.msg == d.msg) {
                out.push(d);
            }
        }
    }
    out
}

pub struct Opts<'a> {
    pub sigs: &'a IndexMap<String, ModSig>,
    pub file: Option<String>,
    pub declarations: &'a IndexMap<String, Vec<JsDecl>>,
    /// MO-8y: a project's declaration read over a generated draft — from which of its rows on they are the draft's
    pub drafted: &'a HashMap<String, usize>,
    /// MO-8y: a project's declaration read over another — the exports it has an `extend` row of
    pub extended: &'a HashMap<String, Vec<String>>,
    /// CN-3d: a client-only build (no SSR): a first load nothing holds shows nothing, so every reader that can have
    /// no value yet needs a `loading` region above it, as a client question's reader does (SV-7b).
    pub spa: bool,
    /// E-5a: the modules checked are the whole program
    pub whole: bool,
    /// MO-14d: a JS host renders the module's components: its default component is no mounted view
    pub hosted: bool,
    /// MO-1c: the module is not the program's entry: its default component is a component like any other, mounted by no one
    pub dependency: bool,
    /// MO-14f: in a host's view — the JS components the host renders through (`declaration#Name`)
    pub through: &'a HashSet<String>,
    /// MO-14h: the components a host's view places (`module#Name`), and the JS components its declaration says the host
    /// renders through: a component given to a fn that `renders(H)`, H among them, is checked where the view places it
    pub placed: &'a HashSet<String>,
    pub under: &'a HashSet<String>,
    /// CP-4c: a program loaded for the scenario runners, where `fetch` and `fail` are the scenario prelude's
    pub conformance: bool,
    /// what the module's types stand for, its own and what it imports from `.rx`
    pub types: crate::modules::Types,
    /// the module's text: where an anchor is in it (a name in its declaration, a text without its white space)
    pub src: &'a str,
}

pub struct Checker<'a> {
    /// the module's lines: a node's line is computed from its span (rsvelte P4)
    lines: std::sync::Arc<LineIndex>,
    /// MO-6d: the module's namespaces
    nss: Vec<String>,
    /// SV-7d: the scope a read is written in (a view's parameter, a loop's variable, a block's names)
    read_env: IdMap<EId>,
    /// MO-11f: the components in a factory call's arguments (values there, not reads), and each factory's, by its symbol
    value_ids: IdSet,
    /// MO-11u: the calls of `renders(H)` fns that were given components (H's key, its name, the fn, the root the
    /// components were applied under, the line, what H itself uses and provides)
    hosted_calls: Vec<(String, String, String, RId, i64, Vec<String>, Option<At>)>,
    /// MO-11u: each application of a component a fn `renders(…)` beneath (its key, its root, its children's region)
    host_sites: Vec<(String, RId, RId)>,
    /// MO-11u: what the walk found of them, resolved (the module's signature)
    hosted: Vec<Hosted>,
    hosts: IndexMap<String, Vec<HostSite>>,
    s_memo: HashMap<Option<RId>, IndexMap<String, Vec<HostSite>>>,
    s_busy: HashSet<Option<RId>>,
    factory_values: HashMap<SId, Vec<String>>,
    /// MO-11f: the factories being expanded, per walk (markup, content, shape); a factory may be given itself (C-1 reports it)
    expanding: [HashSet<SId>; 3],
    /// AC-1g: local type aliases of a plain value
    scalar_aliases: HashSet<String>,
    /// MO-10d: CN-3e asks what may hold, where a foreign reader counts (R-8 asks what may be absent, where it does not)
    holds_mode: Cell<bool>,
    pub diags: Vec<Diagnostic>,
    pub model: ModelBuilder,
    opts: Opts<'a>,
    root_env: Option<EId>,
    line: i64,
    /// the node being walked, innermost (a declaration, a statement, markup, an expression): a diagnostic said while it is
    /// walked, on its line, is placed on it (spec/99 *Where a diagnostic is*)
    at: Span,
    /// SV-7d: the node `content_check` is at — what a content-model diagnostic is placed on
    cc_at: Span,
    /// C-1: each equation of the block `cycles` is at, by name: its declared name (a cycle is placed on it)
    cyc_at: HashMap<String, Span>,
    seq: usize,
    uses: Vec<UseRec>,
    /// RG-7b: the contexts whose provision's expression is being read
    own_ctx: Vec<String>,
    /// the calls of fns that instantiate, each in its region (RG-6a)
    hook_calls: Vec<(RId, SId, i64, String, Span)>,
    parts_memo: HashMap<SId, IndexSet<String>>,
    /// B3: what `parts_of` answered of a name, in its closure mode
    closure_memo: HashMap<SId, IndexSet<String>>,
    /// W2: the closures a calling method hands an item of a list: the parameter, what it runs over
    item_of: IdMap<(usize, &'a Expr, EId)>,
    /// W-1a (N5): a closure's parameters that an Array's calling method hands a row of what it runs over (`call_marks`)
    row_fns: IdMap<(&'static [usize], &'a Expr, EId)>,
    /// MO-6e: what each imported name of a block is, and whether it is given on
    imported_as: HashMap<(EId, String), (String, bool)>,
    /// R-io-3d: a closure among a call's arguments: the one parameter (or all) that may be handed the others
    handed_of: IdMap<(Option<usize>, Vec<(&'a Expr, EId)>)>,
    gives_memo: IdMap<Vec<usize>>,
    /// W2: `called_of`'s cycle, and what it answered at the top
    called_stack: IndexSet<SId>,
    /// R-io-3e: the second fact is being read (`parts_of`), and its memo
    m2: bool,
    caller_memo: HashMap<SId, IndexSet<String>>,
    closure_calls: IdMap<IndexSet<String>>,
    closure_stack: IdSet,
    /// R-io-3f: every write of a source (its path, the value, the scope), and each action's parameters
    src_writes: IndexMap<SId, Vec<(&'a [PathSeg], &'a Expr, EId, i64)>>,
    /// C-3 (2026-11-30): every call of a JS store's setter (its root, the callbacks that
    /// are handed the draft, the call's arguments): what `alias_links` reads for one object put under two paths
    store_calls: Vec<(SId, Vec<(usize, Vec<usize>)>, &'a [Expr], EId, i64)>,
    links_memo: RefCell<Option<std::rc::Rc<Vec<Link>>>>,
    /// W-1a (2026-11-30): the names of bodies read where they are called (`origins.rs`), and what is being read
    ovs: RefCell<Vec<IndexMap<String, OvEntry<'a>>>>,
    origin_busy: RefCell<HashMap<BusyKey, u32>>,
    /// W-1a (2026-11-30): a closure given to `reduce` — what its first parameter starts from, what the call runs over; and
    /// the closures written among the arguments of a call the module's own code answers (`call_marks`)
    acc_fns: IdMap<(Option<&'a Expr>, &'a Expr, EId)>,
    rx_given: HashSet<NodeId>,
    /// a call that is the whole of an equation (`form = createForm(…)`): bound where the block is made, as an instantiation is
    bound_calls: HashMap<NodeId, String>,
    /// N7-3 (2026-12-02): a closure written in a field of an options record given to a declared JS fn: the fn's name, its
    /// symbol, the argument's place and the field — where the word that says what its parameter is would be written
    field_closures: HashMap<NodeId, (String, SId, usize, String, Vec<String>)>,
    /// N7-3 (2026-12-02): the names of the module that are handed on — called, a method's receiver, a call's argument, a
    /// component's prop — as against a name that is only read (`input = getInput(form)`, read as `input.email`)
    handed: HashSet<String>,
    action_args: HashMap<(SId, usize), Vec<(&'a Expr, EId)>>,
    opaque_seen: std::cell::RefCell<Vec<SId>>,
    called_memo: HashMap<(SId, usize), IndexSet<String>>,
    results: HashMap<SId, Option<std::rc::Rc<Plan>>>,
    /// MO-10g: closures passed where a declared JS fn takes a callback
    callback_fns: IdSet,
    /// MO-10g (2026-11-29): a declared JS component's declaration file and whether a tool drafted it, by its region
    js_decl: HashMap<RId, (String, bool)>,
    /// MO-10g: the prop being walked of a JS component whose declaration types it a function without `handler` — its
    /// expression, and what a write or an action given there is told
    js_prop: Option<(NodeId, String)>,
    /// N8-3 (2026-12-03): a statement closure written as a JS fn's argument where its row does not say `handler`: what its
    /// message says of the call, with the word and where it goes (the action spelling is no way through there: an action
    /// given to JavaScript that may call it while it computes is refused as the closure is)
    given_tail: HashMap<NodeId, String>,
    /// R9-3: expression closures given to a JS fn, by where they are written, with the way through for an action they call
    given_act: Vec<(Span, String)>,
    /// MO-10i: closures passed where a JS fn's declaration makes their parameters drafts, with those positions
    draft_fns: IdMap<Vec<usize>>,
    /// MO-10i: the closures being walked (ids, innermost last), and the last id given
    fn_stack: Vec<usize>,
    fn_seq: usize,
    /// ST-5a (bug 42): the plain source whose seed is being walked, and the fn_stack's depth there
    seed: Option<(String, usize)>,
    /// MO-10i: a draft path's updater (`d.n := v => v + 1`): applied where it is written, not a closure that runs later
    updaters: IdSet,
    /// MO-10i: the draft callbacks being walked, innermost last (their `fn_stack` ids)
    draft_cbs: Vec<usize>,
    /// (2026-12-01, the sixth review's a08) the components given to an io call refused in reactive scope: the call and its
    /// line — what is above such a component is not followed, and CONTEXT_NOT_FOUND says why
    io_given: IndexMap<String, (String, i64)>,
    /// E-5a: the closures `ch_of` is reading through a call of them
    ch_fns: IdSet,
    /// MO-10k: memo of `tainted` (absent while a name is being decided)
    /// R-io-3, CN-1b: what this module provides for each context, by its name, and the names it declares by `action`
    /// (`provided_action`: read from the text before the walk, so a reader above its provider sees it)
    provided: HashMap<String, Vec<&'a Expr>>,
    action_names: HashSet<String>,
    /// a component's props type, as written (its row words taken out)
    props_ty: HashMap<RId, String>,
    taint_memo: HashMap<(Taint, SId), Option<SId>>,
    taint_busy: HashSet<(Taint, SId)>,
    taint_cut: usize,
    /// MO-10f, MO-10i: expressions written where a result with held fields, or one with draft parts, may stand whole:
    /// the object of a field read, an alias's value, an operand of a comparison, a condition
    whole_ok: IdSet,
    /// MO-10i: names written as what a call calls
    callee_ids: IdSet,
    /// 10 SV-7a: built-ins written as what a call calls; `builtin_made`, after `new`, with whether the call has arguments
    builtin_callees: IdSet,
    builtin_made: IdMap<bool>,
    /// MO-8l: what a `ref` attribute is, or lists: a call there runs as the element is made, under the region's owner
    ref_calls: IdSet,
    /// MO-10k: a closure literal's other arguments in the call it is given to (its parameters may be any of them)
    fn_srcs: IdMap<Vec<(&'a Expr, EId)>>,
    /// MO-11k: declared JS components' render props (fields typed as a function giving a View), by region
    render_props: HashMap<RId, HashSet<String>>,
    /// MO-11k: those of them the declaration marks optional (`children?: (item: T) => View`)
    render_optional: HashMap<RId, HashSet<String>>,
    /// MO-14f: each application of a component the host renders through — its children's region, and the component whose
    /// view applies it (whose children it renders there, as `{props.children}` among its own would)
    through_reads: Vec<(RId, RId)>,
    /// RG-4c: the views an `.rx` component takes and shows as `<props.f … />`, by field
    shown_memo: HashMap<SId, IndexMap<String, Shown>>,
    use_busy: HashSet<String>,
    /// what a view lambda is given to
    view_for: IdMap<(SId, String)>,
    /// by component and view, each place it shows it: what with
    placed: HashMap<(RId, String), Vec<Vec<(String, &'a Expr, EId)>>>,
    /// where a component shows its views: what is read there goes up from there
    shown_at: Vec<(RId, RId, String, Option<RId>)>,
    /// RG-4c: `provide item = props.f` of a view with a parameter: the context's key, the component, its prop, the block
    carried_fns: Vec<(String, SId, String, RId)>,
    /// the `use` of a context that holds a view that a reader shows
    shown_use: Option<NodeId>,
    /// O-3: what a view stores where it outlives it
    view_stores: Vec<((SId, String), String, i64, Span)>,
    /// the branch of `if props.f` where it is
    asked: HashMap<RId, String>,
    /// MO-11i: the components a factory's records nest others in — by name and line: its region, and the record's field
    nested: IndexMap<(String, i64), (RId, String, usize, Span)>,
    /// MO-6g: the children's region of a component that is not known, and the component whose view applies it (ref/mutants
    /// M1): it may render that component's children, inside it, where nothing escapes
    opaque_kids: Vec<(RId, RId)>,
    nesting_word: Option<String>,
    /// MO-11t: a JS component's props that take a view (typed `View`, not `children`)
    view_props: HashMap<RId, HashSet<String>>,
    /// MO-10f (2026-11-22): per component, the fields of its props that its type says hold or fail where they are
    /// read (`query.data`, holds, classes): the interface a JS result with held fields may be given whole through
    prop_held: HashMap<RId, Vec<(String, bool, Vec<String>)>>,
    /// MO-10i (2026-11-22), MO-11c (2026-11-25): where each binding of this module is written as a call's whole argument
    /// (what `updater_positions` reads to find a named closure's uses before it walks its body), and how many times it
    /// is mentioned — by binding, `name@line`
    scope: ScopeFacts,
    /// MO-14f (2026-11-25): the components declared at this module's top whose view applies a component the host renders
    /// through — the host's own, or an `.rx` component that applies one
    through_names: HashSet<String>,
    named_lits: IndexMap<SId, NamedLit>,
    /// …and the arguments so written that a draft-handing call took as its callback
    updater_ok: IdSet,
    /// W-1a: the functions of functional writes of a source (`x := xs => …`): their parameter is the slot's value
    /// W-1a: a functional write's function, and the source it writes
    write_fns: IdMap<(String, EId)>,
    /// 99, the advisory rows: what the checker says about a correct program
    pub advice: Vec<Diagnostic>,
    /// E-10: equations decided constant (None while being decided)
    const_eqs: HashMap<SId, Option<bool>>,
    /// MO-10g: declared JS components' callback props (fields typed as any other function), by region
    callback_props: HashMap<RId, HashSet<String>>,
    /// MO-10g: declared JS components' props typed as a function without `handler`: pure, whatever their name
    pure_props: HashMap<RId, HashSet<String>>,
    /// MO-11k: view lambdas in a render-prop position
    view_fns: IdSet,
    readers: Vec<ReaderRec<'a>>,
    /// R-11 (99, PROBE_BESIDE_HELD_READ): the equations, each a computation (name, expression, scope, line)
    eq_sites: Vec<(String, &'a Expr, EId, i64)>,
    /// R-11: the sources an action's body writes (`:=`): their writes can be held
    action_written: HashSet<SId>,
    /// CN-3e: `loading on(…)` regions (the region made, its `on`) and effect inputs, by where they are.
    load_ons: Vec<ReaderRec<'a>>,
    effect_ins: Vec<ReaderRec<'a>>,
    handlers: Vec<HandlerRec<'a>>,
    /// R-8: a callback prop given to a component (`onMove={(…) => …}`): it runs on the child's click
    comp_handlers: Vec<HandlerRec<'a>>,
    apps: Vec<AppRec<'a>>,
    actions: Vec<ActionRec<'a>>,
    /// C-3b (2026-11-29): what each effect's compute half reads (sources, JS stores) and what its apply's run writes that it
    /// does not read itself (C-3 has refused those), in the order the effects are declared
    effect_graph: Vec<EffectRec<'a>>,
    /// C-3a's advice, by the write it is about (its line and text): a write C-3b refuses is reported once, as C-3b's
    relay_advice: Vec<(&'a Stmt, i64, String)>,
    provisions: Vec<Provision<'a>>,
    /// MO-1d: the symbols import declarations bound, which no declaration in a nested block may shadow.
    import_syms: HashSet<SId>,
    /// SV-7a (2026-12-03): what a JavaScript import bound (a JS module's, a package's): `new` of it is a call of its
    /// constructor, under its row's words (a class row, `export class C(…)`, or a fn's), as a factory's call is
    js_imports: HashSet<SId>,
    later: Vec<Later<'a>>,
    comp_syms: HashMap<RId, SId>,
    rows_busy: HashSet<String>,
    /// O-3: per component, the props it stores where they outlive it — "d:<depth>" (a source), "p:<key>" (a provision above)
    retains: HashMap<RId, IndexMap<String, IndexSet<String>>>,
    regions: Vec<Region>,
    syms: Vec<Sym<'a>>,
    envs: Vec<Env>,
    awaited_calls: IdSet,
    server_exprs: IdMap<SId>,
    stmt_awaits: IdSet,
    /// MO-10b: the expressions an `await` is written on (`await x.load()`): a promise that is awaited is asked for
    awaited: IdSet,
    shapes: HashMap<SId, Option<Shape>>,
    /// RG-4c: each reader that shows a view its component was given, each argument and each content that gives one on (by
    /// the address of the `Markup` or the `Attr`): the props it is of. Per component, once (`view_placed`).
    view_places: IdMap<Vec<String>>,
    view_only: IdSet,
    /// RG-4c: each component's views provided to a context that holds a view (the context's name, the props)
    view_carried: HashMap<SId, Vec<(String, Vec<String>)>>,
    sh_carried: Vec<Carrier<'a>>,
    sh_depth: HashMap<Option<NodeId>, u8>,
    sh_walked: HashSet<String>,
    cc_carried: Vec<Carrier<'a>>,
    cc_depth: HashMap<Option<NodeId>, u8>,
    cc_seen: HashSet<String>,
    /// the element whose application is being walked (the key of its content's place)
    cur_el: Option<NodeId>,
    cc_quiet: u32,
    /// RG-4c: the contexts that hold a view and are given a value somewhere: text
    text_given: HashSet<String>,
    view_placed: HashSet<SId>,
    // the application tree (resolve_tree), kept for the signature's component summaries
    occ: Vec<Occ>,
    r_memo: HashMap<RId, Vec<Vec<Step>>>,
    r_busy: HashSet<RId>,
    pf_memo: HashMap<(RId, String), Vec<PFEntry>>,
    pf_busy: HashSet<(RId, String)>,
    esc_memo: HashMap<Option<RId>, Esc>,
    /// R-f-5 (`esc`): by component, the indices of its readers' failures, its uses, its applications' held arguments, the
    /// applications in it and their arguments' failures — each list in its own order (fixed once `resolve_tree` has them)
    esc_groups: Option<HashMap<Option<RId>, [Vec<usize>; 5]>>,
    /// R-8 (`prop_snapshot_guards`): the equations and sources that can fail, once asked
    snap_failing: Option<Vec<SId>>,
    esc_busy: HashSet<Option<RId>>,
    reader_f: Vec<(RId, &'a Expr, i64, Fails)>,
    arg_r: Vec<(usize, String)>,
    arg_f: Vec<(usize, String, Fails)>,
    /// E-5a: kept expressions that contain a `peek` (the expression, its scope, the line)
    kept_peeks: Vec<(&'a Expr, EId, i64)>,
    /// E-5a: written, guessed, refreshed or affected here
    changed: HashSet<SId>,
    /// E-5a: components passed as values: JS applies them
    escapes: IndexSet<String>,
    ch_memo: HashMap<SId, Ch>,
    deferred: Vec<Deferred>,
}

/// MO-13i: how the parts of what a fn answers are handed to JavaScript (`emit.rs`), each with what it is.
#[derive(Debug, Clone)]
pub enum Plan {
    /// an action, by its name
    Io(NodeId),
    /// one value: an accessor of the expression, or the value itself
    Leaf(NodeId, crate::signature::Res),
    Rec(Vec<(String, Plan)>),
    Arr(Vec<Plan>),
    /// the part at a path of what another fn's call answered, by the name it is bound to
    Inst(String, Vec<String>, crate::signature::Res),
}
impl Plan {
    /// The expressions it is read from (`Io`, `Leaf`), as ids into its fn.
    pub fn exprs(&self, out: &mut IdSet) {
        match self {
            Plan::Io(e) | Plan::Leaf(e, _) => {
                out.insert(*e);
            }
            Plan::Rec(fs) => fs.iter().for_each(|(_, p)| p.exprs(out)),
            Plan::Arr(xs) => xs.iter().for_each(|p| p.exprs(out)),
            Plan::Inst(..) => {}
        }
    }
    pub fn res(&self) -> crate::signature::Res {
        use crate::signature::Res;
        match self {
            Plan::Io(_) => Res::Io,
            Plan::Leaf(_, r) | Plan::Inst(_, _, r) => r.clone(),
            Plan::Rec(fs) => Res::Rec(fs.iter().map(|(k, p)| (k.clone(), p.res())).collect()),
            Plan::Arr(xs) => Res::Arr(xs.iter().map(Plan::res).collect()),
        }
    }
}
/// The fns whose result is handed out in parts, by their declarations.
pub type Plans = IdMap<Plan>;
/// MO-13i: a value that asks, or keeps what it was, is one equation's: its parts are read off that equation.
fn asks_or_keeps(n: Node) -> bool {
    if let Node::E(e) = n {
        match &e.k {
            ExprKind::Fn { .. } => return false,
            ExprKind::Await { .. } | ExprKind::Pre { .. } | ExprKind::Draft { .. } | ExprKind::Omit { .. } => return true,
            _ => {}
        }
    }
    children(n, true).into_iter().any(asks_or_keeps)
}
pub struct CheckResult {
    pub plans: Plans,
    pub diags: Vec<Diagnostic>,
    /// 99, the advisory rows: advice about a correct program, never an error
    pub advice: Vec<Diagnostic>,
    pub sig: ModSig,
    pub model: crate::model::Model,
    pub peeks: PeekFacts,
}

pub fn check_with_signature(p: &Program, opts: Opts) -> CheckResult {
    let file = opts.file.clone().unwrap_or_else(|| "main.rx".into());
    let mut c = Checker::new(opts);
    c.run(p);
    let sig = c.signature(p);
    let model = c.build_model(&file);
    let peeks = c.peek_facts(p);
    let mut plans = Plans::default();
    for d in &p.decls {
        if let Decl::Fn { name, .. } = d {
            if let Some(&s) = c.root_env.and_then(|e| c.envs[e].vars.get(name.as_str())) {
                if let Some(r) = c.fn_result(s).filter(|r| !r.res().is_reader()) {
                    plans.insert(d.id(), (*r).clone());
                }
            }
        }
    }
    CheckResult { plans, diags: c.diags, advice: c.advice, sig, model, peeks }
}

pub struct Checked {
    pub plans: Plans,
    pub diags: Vec<Diagnostic>,
    /// 99, the advisory rows: advice about a correct program — it never fails a build
    pub advice: Vec<Diagnostic>,
    pub sigs: IndexMap<String, ModSig>,
    pub models: IndexMap<String, crate::model::Model>,
}
/// CN-4b / MO-3: check every module of a program, dependencies first, each against its imports' signatures only.
/// RG-4e: what is said of a function shown as a child (the same words in `ref/src/check.ts`).
fn fn_shown(n: &str) -> String {
    format!("{n} is a function, shown as a child: Solid calls a function child as an accessor, with no argument — so `{{{n}}}` would show what `{n}()` answers, or fail — call it with what it takes, `{{{n}(…)}}`")
}
pub fn check_modules(set: &ModuleSet, spa: bool) -> Checked {
    check_modules_with(set, spa, false)
}
/// The same; `whole` (E-5a): the modules are the whole program, so a kept peek of a prop or a provision is decided by every
/// application and provision in them.
pub fn check_modules_with(set: &ModuleSet, spa: bool, whole: bool) -> Checked {
    check_modules_hosts(set, spa, whole, &[])
}
/// E-5a, whole program: as `check_modules_with`, with `hosts` the modules a JS host imports with `?rx-lib` (CP-4d).
pub fn check_modules_hosts(set: &ModuleSet, spa: bool, whole: bool, hosts: &[String]) -> Checked {
    check_modules_judged(set, spa, whole, hosts, true)
}
/// `judge` (MO-11u): this set is the program — a host's view is judged with the program it is the view of.
fn check_modules_judged(set: &ModuleSet, spa: bool, whole: bool, hosts: &[String], judge: bool) -> Checked {
    let mut host_sigs: Vec<ModSig> = vec![]; // MO-11u: the modules of a host's view (MO-14), judged with this program
    let mut sigs: IndexMap<String, ModSig> = set.signatures.clone();
    let mut diags = set.diags.clone();
    let mut models = IndexMap::new();
    let mut facts = vec![];
    let mut advice = vec![];
    let mut plans = Plans::default();
    for path in &set.order {
        let r = check_with_signature(&set.programs[path], Opts { sigs: &sigs, file: Some(path.clone()), declarations: &set.declarations, drafted: &set.drafted, extended: &set.extended, spa, whole, hosted: set.hosted.contains(path), dependency: *path != set.entry, through: &set.through, placed: &set.placed, under: &set.under, conformance: set.conformance, types: crate::modules::types_of(set, path), src: set.sources.get(path).map_or("", |s| s.as_str()) });
        diags.extend(r.diags);
        advice.extend(r.advice);
        plans.extend(r.plans);
        // MO-6g: what a module that does not parse exports is not known (an editor's load, CP-8e, reads what it could): its
        // importers bind stand-ins, and are told nothing that is not so (`NOT_EXPORTED` of a name it does declare)
        if !set.parse_errors.iter().any(|e| e.2.as_deref() == Some(path.as_str())) {
            sigs.insert(path.clone(), r.sig);
        }
        models.insert(path.clone(), r.model);
        facts.push((path.clone(), r.peeks));
    }
    if whole {
        // MO-14d: a module the host's declaration imports is one a JS host renders (CP-4d), whatever the build found
        let mut all: Vec<String> = hosts.to_vec();
        let mut hosted: Vec<&String> = set.hosted.iter().filter(|h| !hosts.contains(h)).collect();
        hosted.sort();
        all.extend(hosted.into_iter().cloned());
        diags.extend(resolve_peeks(&facts, set, &all));
        diags.extend(host_exports(&sigs, &all, spa, &set.placed));
    }
    if let Some(host) = &set.host {
        // MO-14c: the host's view, checked as a program of its own; what it says is the declaration's
        let h = check_modules_judged(&host.set, spa, whole, hosts, false);
        for (p, x) in &h.sigs {
            if !sigs.contains_key(p) {
                host_sigs.push(x.clone());
            }
        }
        let at = |mut d: Diagnostic| {
            if d.file.as_deref().unwrap_or(&host.entry) == host.entry {
                d.file = Some(host.file.clone());
                // spec/99: an anchor on the row's lines is on the lowered text, not the declaration's; below them, the lines
                // are the declaration's own text, at other offsets
                if let (Some(a), Some(p)) = (d.at, host.set.programs.get(&host.entry)) {
                    let start = |ends: &[u32], l: usize| if l < 2 { 0 } else { ends.get(l - 2).map_or(u32::MAX, |e| e + 1) };
                    let tree_line = host.row_lines.1 as usize;
                    // an offset of the lowered program as the declaration's: its imports and its tree are the declaration's
                    // text on the declaration's lines (None: the factory call's text)
                    let to = |o: u32| -> Option<u32> {
                        let l = p.lines.line(o);
                        if l > tree_line || l < host.row_lines.0 as usize { Some(o - start(p.lines.ends(), l) + start(host.lines.ends(), l)) } else if l == tree_line && o >= host.tree.1 { Some(o - host.tree.1 + host.tree.0) } else { None }
                    };
                    d.at = to(a.span.start).zip(to(a.span.end)).and_then(|(s, e)| At::of(&host.lines, Span { start: s, end: e }));
                }
            }
            d
        };
        let key = |d: &Diagnostic| format!("{}\0{}\0{}\0{}", d.file.as_deref().unwrap_or(&set.entry), d.line, d.code, d.msg);
        let mut have: HashSet<String> = diags.iter().map(key).collect();
        let mut said: HashSet<String> = advice.iter().map(key).collect();
        for d in h.diags.into_iter().map(at) {
            if have.insert(key(&d)) {
                diags.push(d);
            }
        }
        for d in h.advice.into_iter().map(at) {
            if said.insert(key(&d)) {
                advice.push(d);
            }
        }
    }
    // MO-11u: what the components given to a fn declared `renders(H)` need is judged at the program, at every application
    // of H in it — in whichever module the call and the application are (a component's `uses` is judged at its application)
    if judge {
        // CP-4d: a component a JS host applies, with nothing above it
        let mut all: Vec<&String> = hosts.iter().collect();
        let mut more: Vec<&String> = set.hosted.iter().filter(|h| !hosts.contains(h)).collect();
        more.sort();
        all.extend(more);
        let mut hosted_by: Vec<IndexMap<String, Vec<HostSite>>> = vec![];
        for h in all {
            let Some(sig) = sigs.get(h) else { continue };
            for (n, x) in &sig.exports {
                if let ExportSig::Comp { sig: c } = x {
                    if !set.placed.contains(&format!("{h}#{n}")) && !c.hosts.is_empty() {
                        hosted_by.push(c.hosts.clone());
                    }
                }
            }
        }
        let key = |d: &Diagnostic| format!("{}\0{}\0{}\0{}", d.file.as_deref().unwrap_or(&set.entry), d.line, d.code, d.msg);
        let mut have: HashSet<String> = diags.iter().map(key).collect();
        let all_sigs: Vec<&ModSig> = sigs.values().chain(host_sigs.iter()).collect();
        for d in judge_hosted(&all_sigs, &hosted_by, spa) {
            if have.insert(key(&d)) {
                diags.push(d);
            }
        }
    }
    Checked { plans, diags, advice, sigs, models }
}

/// MO-11u: a fn declared `renders(H)` hands the components it is given to H, which renders them later, any number of
/// times, among its children. So each is checked as applied there, with no arguments, at every application of H in the
/// program: what it lets out of H's children (its failures, the contexts it uses, a first load it waits on) must be
/// discharged above one of them: which application a call is for is the library's to say (an id, the nearest), so a need
/// that one application meets is let be (revised 2026-11-24). With no application of H anywhere, nothing renders them yet, and they are held to the
/// least H could have above it: what H itself uses and provides (already taken off), under a root of its own (MO-11s).
pub fn judge_hosted(sigs: &[&ModSig], extra: &[IndexMap<String, Vec<HostSite>>], spa: bool) -> Vec<Diagnostic> {
    let mut sites: IndexMap<String, Vec<HostSite>> = IndexMap::new();
    let mut seen: HashSet<&str> = HashSet::new();
    for s in sigs {
        if !seen.insert(s.file.as_str()) {
            continue;
        }
        for (k, xs) in &s.hosts {
            sites.entry(k.clone()).or_default().extend(xs.iter().cloned());
        }
    }
    for r in extra {
        for (k, xs) in r {
            sites.entry(k.clone()).or_default().extend(xs.iter().cloned());
        }
    }
    // a component given to such a fn may itself apply a host (a routed layout with the app's `<Toaster />` in it):
    // that place is wherever its own host renders it — what is above it there, and what is above the host — to a
    // fixed point
    let mut calls: Vec<&Hosted> = vec![];
    seen.clear();
    for s in sigs {
        if seen.insert(s.file.as_str()) {
            calls.extend(s.hosted.iter());
        }
    }
    let mut changed = true;
    while changed {
        changed = false;
        for h in &calls {
            for (k, xs) in &h.inner {
                let base: Vec<HostSite> = sites.get(&h.host).cloned().unwrap_or_default();
                for b in &base {
                    for x in xs {
                        let y = HostSite { f: join_catch(&x.f, &b.f), p: join_catch(&x.p, &b.p) };
                        let cur = sites.entry(k.clone()).or_default();
                        if !cur.iter().any(|z| site_key(z) == site_key(&y)) {
                            cur.push(y);
                            changed = true;
                        }
                    }
                }
            }
        }
    }
    let mut out = vec![];
    seen.clear();
    let bare = [HostSite { f: Catch::Set(IndexSet::new()), p: Catch::Set(IndexSet::new()) }];
    for s in sigs {
        if !seen.insert(s.file.as_str()) {
            continue;
        }
        for h in &s.hosted {
            let at = sites.get(&h.host).map(|v| v.as_slice()).unwrap_or(&[]);
            let none = at.is_empty();
            let xs: &[HostSite] = if none { &bare } else { at };
            let (f, n) = (&h.r#fn, &h.name);
            let wh = if none {
                format!("{f}() is declared `renders({n})`, and the program applies <{n}> nowhere: what it is given is checked under a root of its own, with what <{n}> itself uses and provides (MO-11u, MO-11s)")
            } else {
                format!("{f}() is declared `renders({n})`: what it is given is rendered beneath <{n}>, and no place the program applies it has that above it (MO-11u)")
            };
            let above = if none { "it".to_string() } else { format!("any application of <{n}>") };
            let file = (!s.file.is_empty()).then(|| s.file.clone());
            for cls in &h.fails {
                if xs.iter().all(|x| !x.f.caught(cls)) {
                    out.push(Diagnostic {
                        code: "UNHANDLED_FAILURE".into(),
                        rule: "R-f-5".into(),
                        line: h.line as i64,
                        msg: format!(
                            "a component given to {f}() can fail with {cls} where it renders, and no errored boundary above {above} discharges {cls} — {wh}: put <{n}> under `errored fallback(e{}) {{ … }} {{ … }}`, or catch it inside the component",
                            if cls == "Error" { String::new() } else { format!(": {cls}") }
                        ),
                        file: file.clone(), at: h.at });
                }
            }
            for k in &h.requires {
                if xs.iter().any(|x| match &x.p { Catch::All => true, Catch::Set(p) => p.contains(k) }) {
                    continue;
                }
                if k == HOLD {
                    out.push(Diagnostic {
                        code: if spa { "ASYNC_OUTSIDE_LOADING_BOUNDARY" } else { "CLIENT_QUESTION_UNHELD" }.into(),
                        rule: if spa { "CN-3d" } else { "SV-7b" }.into(),
                        line: h.line as i64,
                        msg: format!("a reader in a component given to {f}() can have no value yet, and no `loading` region above {above} holds it — {wh}: put <{n}> under `loading fallback {{ … }} {{ … }}`, or the reader under one inside the component"),
                        file: file.clone(), at: h.at });
                } else {
                    let decl = k.split('#').next().unwrap_or("").split('/').last().unwrap_or("");
                    out.push(Diagnostic {
                        code: "CONTEXT_NOT_FOUND".into(),
                        rule: "RG-7b".into(),
                        line: h.line as i64,
                        msg: format!("a component given to {f}() uses {} (declared in {decl}), and no provision of it is above {above} — {wh}: provide it above <{n}>, or give the component the value as a prop", key_name(k)),
                        file: file.clone(), at: h.at });
                }
            }
        }
    }
    out
}

/// 11 CP-4d: a component a JS host renders (`pages.rx?rx-lib`) is applied where the checker cannot see, so nothing
/// above it is credited to it — the cautious placement (09 MO-11s), a root of its own. What its summary lets out of its
/// root is therefore unhandled: a failure no boundary of its own discharges, a context nothing in it provides, a first
/// load nothing in it holds.
fn host_exports(sigs: &IndexMap<String, ModSig>, hosts: &[String], spa: bool, placed: &HashSet<String>) -> Vec<Diagnostic> {
    let mut out = vec![];
    for h in hosts {
        let Some(sig) = sigs.get(h) else { continue };
        for (name, x) in &sig.exports {
            let ExportSig::Comp { sig: c } = x else { continue };
            if placed.contains(&format!("{h}#{name}")) {
                continue; // MO-14d: the host's declaration says where it renders this one
            }
            let why = format!("{name} is exported from a module a JS host renders (`?rx-lib`): JS applies it where the checker cannot see, so no boundary or provision above it is credited (CP-4d)");
            for o in &c.own {
                let line = o.at.as_deref().and_then(|a| a.rsplit(':').next()).and_then(|n| n.parse::<i64>().ok()).unwrap_or(1);
                out.push(Diagnostic { code: "UNHANDLED_FAILURE".into(), rule: "R-f-5".into(), line, msg: format!("a reader of {} (in <{name}>) can fail with {} and no catch or errored boundary inside {name} discharges it — {why}: show it where it is read, `errored fallback(e) {{ … }} {{ … }}` inside the component", o.what, o.cls), file: Some(h.clone()), at: None });
            }
            for k in &c.requires {
                if k == HOLD {
                    let code = if spa { "ASYNC_OUTSIDE_LOADING_BOUNDARY" } else { "CLIENT_QUESTION_UNHELD" };
                    out.push(Diagnostic { code: code.into(), rule: if spa { "CN-3d" } else { "SV-7b" }.into(), line: 1, msg: format!("a reader in <{name}> can have no value yet, and no `loading` region inside {name} holds it — {why}: put the reader under `loading fallback {{ … }} {{ … }}` inside the component"), file: Some(h.clone()), at: None });
                } else {
                    out.push(Diagnostic { code: "CONTEXT_NOT_FOUND".into(), rule: "RG-7b".into(), line: 1, msg: format!("use {} (in <{name}>): no provision of it inside {name} — {why}: provide it inside the component, or take the value as a prop", key_name(k)), file: Some(h.clone()), at: None });
                }
            }
        }
    }
    out
}

impl<'a> Checker<'a> {
    pub fn new(opts: Opts<'a>) -> Self {
        Checker {
            lines: Default::default(),
            nss: vec![],
            read_env: Default::default(),
            holds_mode: Cell::new(false),
            value_ids: Default::default(),
            hosted_calls: vec![],
            host_sites: vec![],
            hosted: vec![],
            hosts: IndexMap::new(),
            s_memo: HashMap::new(),
            s_busy: HashSet::new(),
            factory_values: HashMap::new(),
            expanding: Default::default(),
            diags: vec![],
            model: ModelBuilder::default(),
            opts,
            root_env: None,
            line: 1,
            at: Span::NONE,
            cc_at: Span::NONE,
            cyc_at: HashMap::new(),
            seq: 0,
            uses: vec![],
            own_ctx: vec![],
            hook_calls: vec![],
            parts_memo: HashMap::new(),
            closure_memo: HashMap::new(),
            item_of: Default::default(),
            row_fns: Default::default(),
            imported_as: HashMap::new(),
            handed_of: Default::default(),
            gives_memo: Default::default(),
            called_stack: IndexSet::new(),
            m2: false,
            caller_memo: HashMap::new(),
            closure_calls: Default::default(),
            closure_stack: Default::default(),
            src_writes: IndexMap::new(),
            store_calls: vec![],
            links_memo: RefCell::new(None),
            ovs: RefCell::new(vec![]),
            origin_busy: RefCell::new(HashMap::new()),
            acc_fns: Default::default(),
            rx_given: HashSet::new(),
            bound_calls: HashMap::new(),
            handed: HashSet::new(),
            field_closures: HashMap::new(),
            action_args: HashMap::new(),
            opaque_seen: std::cell::RefCell::new(vec![]),
            called_memo: HashMap::new(),
            results: HashMap::new(),
            callback_fns: Default::default(),
            js_decl: Default::default(),
            given_tail: HashMap::new(),
            given_act: vec![],
            js_prop: None,
            draft_fns: Default::default(),
            fn_stack: vec![],
            seed: None,
            updaters: Default::default(),
            draft_cbs: vec![],
            io_given: IndexMap::new(),
            ch_fns: Default::default(),
            provided: HashMap::new(),
            action_names: HashSet::new(),
            props_ty: HashMap::new(),
            taint_memo: HashMap::new(),
            taint_busy: HashSet::new(),
            taint_cut: 0,
            whole_ok: Default::default(),
            callee_ids: Default::default(),
            builtin_callees: Default::default(),
            builtin_made: Default::default(),
            ref_calls: Default::default(),
            fn_srcs: Default::default(),
            fn_seq: 0,
            render_props: HashMap::new(),
            render_optional: HashMap::new(),
            through_reads: vec![],
            shown_memo: HashMap::new(),
            use_busy: HashSet::new(),
            view_for: Default::default(),
            placed: HashMap::new(),
            view_stores: vec![],
            shown_at: vec![],
            carried_fns: vec![],
            shown_use: None,
            asked: HashMap::new(),
            nested: IndexMap::new(),
            opaque_kids: vec![],
            nesting_word: None,
            view_props: HashMap::new(),
            scope: ScopeFacts::default(),
            through_names: HashSet::new(),
            named_lits: IndexMap::new(),
            updater_ok: Default::default(),
            write_fns: Default::default(),
            advice: vec![],
            prop_held: HashMap::new(),
            const_eqs: HashMap::new(),
            callback_props: HashMap::new(),
            pure_props: HashMap::new(),
            view_fns: Default::default(),
            readers: vec![],
            eq_sites: vec![],
            action_written: HashSet::new(),
            load_ons: vec![],
            effect_ins: vec![],
            handlers: vec![],
            comp_handlers: vec![],
            apps: vec![],
            actions: vec![],
            effect_graph: vec![],
            relay_advice: vec![],
            scalar_aliases: HashSet::new(),
            provisions: vec![],
            import_syms: HashSet::new(),
            js_imports: HashSet::new(),
            later: vec![],
            comp_syms: HashMap::new(),
            rows_busy: HashSet::new(),
            retains: HashMap::new(),
            regions: vec![],
            syms: vec![],
            envs: vec![],
            awaited_calls: Default::default(),
            server_exprs: Default::default(),
            stmt_awaits: Default::default(),
            awaited: Default::default(),
            shapes: HashMap::new(),
            view_places: Default::default(),
            view_only: Default::default(),
            view_carried: HashMap::new(),
            sh_carried: vec![],
            sh_depth: HashMap::new(),
            sh_walked: HashSet::new(),
            cc_carried: vec![],
            cc_depth: HashMap::new(),
            cc_seen: HashSet::new(),
            cur_el: None,
            cc_quiet: 0,
            text_given: HashSet::new(),
            view_placed: HashSet::new(),
            occ: vec![],
            r_memo: HashMap::new(),
            r_busy: HashSet::new(),
            pf_memo: HashMap::new(),
            pf_busy: HashSet::new(),
            esc_memo: HashMap::new(),
            esc_groups: None,
            snap_failing: None,
            esc_busy: HashSet::new(),
            reader_f: vec![],
            arg_r: vec![],
            arg_f: vec![],
            kept_peeks: vec![],
            changed: HashSet::new(),
            escapes: IndexSet::new(),
            ch_memo: HashMap::new(),
            deferred: vec![],
        }
    }

    fn err(&mut self, code: &str, rule: &str, msg: String) {
        let at = self.at;
        self.err_at(at, code, rule, msg)
    }
    /// A diagnostic about the node at `sp` (its anchor), said on the line diagnostics are said on now.
    fn err_on(&mut self, sp: Span, code: &str, rule: &str, msg: String) {
        self.err_at(sp, code, rule, msg)
    }
    fn err_at(&mut self, sp: Span, code: &str, rule: &str, mut msg: String) {
        // MO-6d: a namespace's member is `Select$Item` to the checker and `Select.Item` to its reader
        for n in &self.nss {
            if code == "UNBOUND" && msg.starts_with(&format!("{n} is not declared here")) {
                msg = format!("{n} is a namespace (`import * as {n}`): it is named as the first part of a tag or of a type, `<{n}.Item>`, and is no value (MO-6d)");
            }
            msg = msg.replace(&format!("{n}$"), &format!("{n}."));
        }
        let line = self.line;
        let at = self.place(sp);
        if !self.diags.iter().any(|d| d.line == line && d.code == code && d.msg == msg) {
            self.diags.push(Diagnostic { code: code.into(), rule: rule.into(), line, msg, file: self.opts.file.clone(), at });
        }
    }
    /// The anchor of a diagnostic said now about `sp` (spec/99 *Where a diagnostic is*): `sp` without its white space, where
    /// it starts on the diagnostic's line. The line is the diagnostic's key (CN-1a: every harness, the editor and the
    /// benchmark place it by its line), so an anchor never moves it: one that starts on another line — a node of a run said
    /// on the run's line, a line taken from a record when the walk is over — is not given.
    fn place(&self, sp: Span) -> Option<At> {
        let sp = self.trimmed(sp);
        if sp.is_none() || self.lines.of(sp) as i64 != self.line {
            return None;
        }
        At::of(&self.lines, sp)
    }
    /// 99, the advisory rows: about a program that is accepted.
    fn advise(&mut self, code: &str, rule: &str, msg: String) {
        let at = self.place(self.at);
        let line = self.line;
        if !self.advice.iter().any(|d| d.code == code && d.line == line && d.msg == msg) {
            self.advice.push(Diagnostic { code: code.into(), rule: rule.into(), line, msg, file: self.opts.file.clone(), at });
        }
    }
    /// `sp` without the white space it begins and ends with (a text of markup is read from the end of what is before it).
    fn trimmed(&self, sp: Span) -> Span {
        let t = sp.text(self.opts.src);
        if sp.is_none() || t.is_empty() {
            return sp;
        }
        // JavaScript's white space, as ref/'s `trimStart` and `trimEnd` (U+0085 is Unicode's and not JavaScript's: Rust's own
        // trim took it, and a text that was only that ended before it started — `ref/crate.ts --text`, 2026-11-30)
        let lead = t.len() - t.trim_start_matches(crate::parse::js_ws).len();
        Span::new(sp.start as usize + lead, sp.start as usize + t.trim_end_matches(crate::parse::js_ws).len())
    }
    /// The first place `name` is written as a whole name inside `sp` (a declaration's name, after its words), or `sp`.
    fn name_in(&self, sp: Span, name: &str) -> Span {
        let t = sp.text(self.opts.src);
        let word = |b: u8| b.is_ascii_alphanumeric() || b == b'_' || b == b'$';
        let mut from = 0;
        while let Some(i) = t[from..].find(name).map(|i| i + from) {
            let (b, e) = (t.as_bytes(), i + name.len());
            if (i == 0 || !word(b[i - 1])) && (e == t.len() || !word(b[e])) {
                return Span::new(sp.start as usize + i, sp.start as usize + e);
            }
            from = i + 1;
        }
        sp
    }
    /// A declaration's name, what a diagnostic about the declaration is placed on; one with no name, itself.
    fn decl_at(&self, d: &Decl) -> Span {
        match d.name() {
            Some(n) => self.name_in(d.span(), n),
            None => d.span(),
        }
    }
    /// An element's tag name (`p` of `<p …>`), what a diagnostic about the element is placed on; other markup, itself.
    fn tag_at(&self, m: &Markup) -> Span {
        match &m.kind {
            // (the mounted `<App />` is the default component's declaration: placed on its name)
            MarkupKind::El { tag, .. } if !tag.is_empty() && !m.span.is_none() && self.opts.src.as_bytes().get(m.span.start as usize) != Some(&b'<') => self.name_in(m.span, tag),
            MarkupKind::El { tag, .. } if !tag.is_empty() && !m.span.is_none() => Span::new(m.span.start as usize + 1, m.span.start as usize + 1 + tag.len()),
            MarkupKind::Text(_) => self.trimmed(m.span),
            MarkupKind::Style(_) if !m.span.is_none() => Span::new(m.span.start as usize + 1, m.span.start as usize + 6),
            _ => m.span,
        }
    }
    /// The line diagnostics are said on now, taken from a record or a node's line: no node is walked there (`at`) until one
    /// is named after it.
    fn set_line(&mut self, line: i64) {
        self.line = line;
        self.at = Span::NONE;
    }
    /// A diagnostic said after the walk about `sp` (a record's node): said on `sp`'s line and anchored on it; with no node,
    /// on `line` and `at` (the run's, the record's). Moves the line — for what a record carries, not the walk's node
    /// (ref/'s `onNode`).
    fn on_node(&mut self, sp: Span, line: i64, at: Span) {
        let t = self.trimmed(sp);
        if t.is_none() {
            self.line = line;
            self.at = at;
        } else {
            self.line = self.lines.of(t) as i64;
            self.at = sp;
        }
    }
    fn region(&mut self, parent: Option<RId>, kind: &'static str, component: bool, name: Option<String>) -> RId {
        let id = self.seq;
        self.seq += 1;
        let r = self.regions.len();
        let depth = parent.map(|p| self.regions[p].depth + 1).unwrap_or(0);
        let comp = if component { Some(r) } else { parent.and_then(|p| self.regions[p].component) };
        self.regions.push(Region { id, depth, parent, component: comp, is_component_root: component, provides: IndexSet::new(), catches: None, kids: None, kids_view: None, js: false, sig: None, key: None, host_key: None, fn_sym: None, opaque: false });
        self.model.region(id, kind, parent.map(|p| self.regions[p].id), name);
        r
    }
    fn env(&mut self, parent: Option<EId>, region: RId) -> EId {
        self.envs.push(Env { vars: IndexMap::new(), parent, region });
        self.envs.len() - 1
    }
    fn lookup(&self, env: EId, n: &str) -> Option<SId> {
        let mut e = Some(env);
        while let Some(i) = e {
            if let Some(&s) = self.envs[i].vars.get(n) {
                return Some(s);
            }
            e = self.envs[i].parent;
        }
        None
    }
    fn new_sym(&mut self, s: Sym<'a>) -> SId {
        self.syms.push(s);
        self.syms.len() - 1
    }
    /// A constant (`let`, a parameter, a row binding): bound, not part of the model.
    fn set_value(&mut self, env: EId, name: &str, line: i64) {
        let region = self.envs[env].region;
        let s = self.new_sym(Sym::new(SymKind::Value, name, region, line));
        self.envs[env].vars.insert(name.to_string(), s);
    }
    /// CP-6: a symbol bound in `env`, recorded for the model.
    fn bind(&mut self, env: EId, name: &str, sym: Sym<'a>) -> SId {
        let kind = sym.kind;
        let s = self.new_sym(sym);
        self.envs[env].vars.insert(name.to_string(), s);
        self.model.sym(s, kind.as_str());
        s
    }
    fn reg(&self, env: EId) -> RId {
        self.envs[env].region
    }
    /// CP-6: a computation the walk enters.
    fn comp<F: FnOnce(&mut Self)>(&mut self, kind: &'static str, env: EId, name: Option<String>, at: Option<String>, f: F) {
        let region = self.regions[self.reg(env)].id;
        let saved = self.model.within(kind, region, self.line, name, at);
        f(self);
        self.model.leave(saved);
    }
    fn read(&mut self, s: SId, ctx: Ctx, pre: bool, field: Option<&str>) {
        let kind = self.syms[s].kind.as_str();
        self.model.read(s, kind, ctx.imperative, pre, field);
    }
    pub fn build_model(&mut self, file: &str) -> crate::model::Model {
        let (syms, regions) = (&self.syms, &self.regions);
        self.model.finish(file, |i| {
            let s = &syms[i];
            ModelSymbol {
                name: s.name.clone(),
                kind: s.kind.as_str(),
                region: regions[s.region].id,
                line: s.line,
                question: if s.kind == SymKind::Source { Some(s.question) } else { None },
                io: s.io,
                from: s.imported.clone(),
            }
        })
    }

    /// MO-10b (2026-11-28): a `ref` part of a result is read as the value its accessor answers, so a call of it — of the
    /// part read off the result, or of a name bound to it — calls that value: REF_PART_CALLED. `ref/src/check.ts` `refCalled`.
    fn ref_called(&mut self, f: &Expr, env: EId) {
        let what = match &f.k {
            ExprKind::Id(n) => self.lookup(env, n).filter(|&s| self.syms[s].foreign == Some(FShape::Part(Part::Ref)) && self.syms[s].kind != SymKind::Fn).map(|_| n.clone()),
            ExprKind::Member { o, .. } | ExprKind::Index { o, .. } => {
                let ExprKind::Id(on) = &o.k else { return };
                let key = match &f.k {
                    ExprKind::Member { p, .. } => Some(p.clone()),
                    ExprKind::Index { i, .. } => lit_key(i),
                    _ => None,
                };
                let sh = self.lookup(env, on).and_then(|s| self.syms[s].foreign.clone());
                let part = match (&sh, &key) {
                    (Some(FShape::Items(items)), Some(k)) => k.parse::<usize>().ok().and_then(|i| items.get(i).copied()),
                    (Some(FShape::Fields(fields)), Some(k)) => fields.iter().find(|x| &x.0 == k).map(|x| x.1),
                    _ => None,
                };
                (part == Some(Part::Ref)).then(|| match &f.k {
                    ExprKind::Member { p, .. } => format!("{on}.{p}"),
                    _ => format!("{on}[{}]", key.clone().unwrap_or_default()),
                })
            }
            _ => None,
        };
        if let Some(w) = what {
            self.err("REF_PART_CALLED", "MO-10b", format!("{w}() calls a `ref` part of a library's result, which .rx reads as the value its accessor answers: write `{w}` — the accessor is called where the part is read (a JavaScript fn that takes the accessor is given the library's object whole)"));
        }
    }
    pub fn run(&mut self, p: &'a Program) {
        self.lines = p.lines.clone();
        self.nss = p.decls.iter().filter_map(|d| if let Decl::Import { ns: Some(n), .. } = d { Some(n.clone()) } else { None }).collect();
        self.scope = scope_facts(&p.decls, &p.view);
        self.handed = handed_names(p);
        self.through_pre(p);
        let r = self.region(None, "program", false, None);
        let root = self.env(None, r);
        self.root_env = Some(root);
        if p.legacy_view == Some(true) {
            self.set_line(p.view.first().and_then(|m| m.line(&p.lines)).unwrap_or(1) as i64);
            self.at = p.view.first().map_or(Span::NONE, |m| self.tag_at(m));
            self.err("TOP_LEVEL_MARKUP", "MO-1c", "markup at a module's top level: a module is declarations; the app's view is a component — `export default component App() { … }`".into());
        }
        // MO-14d: a hosted module's default component is rendered by the host, where its declaration says
        // MO-1c: the runtime mounts the entry's default component, and no other module's
        // markup at the top level is refused whole (TOP_LEVEL_MARKUP): what it reads is not asked, as no view of a component
        let view: &'a [Markup] = if self.opts.hosted || self.opts.dependency || p.legacy_view == Some(true) { &[] } else { &p.view };
        provides_in(&p.decls, view, &mut self.provided, &mut self.action_names);
        self.block(&p.decls, view, root, Ctx::reactive());
        self.later.push(Later::Content { ms: view, env: root, anc: vec![] });
        // R-io-3f: read again, now that every write of a source is known
        self.parts_memo.clear();
        self.closure_memo.clear();
        self.caller_memo.clear();
        self.closure_calls.clear();
        self.called_memo.clear();
        let mut i = 0;
        while i < self.later.len() {
            let job = std::mem::replace(&mut self.later[i], Later::Content { ms: &[], env: root, anc: vec![] });
            self.run_later(job);
            i += 1;
        }
        self.retained();
        self.views_stored();
        self.resolve_tree();
        self.loading_on_outside();
        self.probe_beside_held();
        self.snapshot_guards();
        self.guess_while_loading();
        self.kept_peek_check();
        self.named_lit_check();
        self.effect_cycles();
        // 07 CSS-2a
        for (line, msg, at) in style_scope(&p.decls, &p.lines) {
            self.set_line(line);
            self.at = at;
            self.err("STYLE_SCOPE", "CSS-2a", msg);
        }
    }
    /// MO-11c (2026-11-25): the components in a literal bound to a name are values on a condition — every mention of the
    /// name is the whole value of a prop that holds components, it is given to one, and it is not exported. A mention is
    /// the name's by its scope (`scope_facts`: counted over the module's tree, so one the walk does not resolve counts
    /// against it; a sibling component's local of the same name is another binding, and does not).
    fn named_lit_check(&mut self) {
        let ts: Vec<(String, Vec<String>, i64, u32, bool, usize)> = self.named_lits.values().map(|t| (t.name.clone(), t.ids.iter().map(|x| x.1.clone()).collect(), t.line, t.at, t.exported, t.sites.len())).collect();
        for (name, ids, line, at, exported, sites) in ts {
            let n = self.scope.mentions.get(&format!("{name}@{at}")).copied().unwrap_or(0);
            if !exported && sites > 0 && n == sites {
                continue;
            }
            self.set_line(line);
            let why = if exported { "it is exported, and a signature says nothing of the components a value holds" } else if sites == 0 { "it is given to no such prop" } else { "it is also read elsewhere" };
            for x in ids {
                self.err("COMPONENT_AS_VALUE", "RG-4a", format!("component {x} used as a value: {name} holds it, and a name bound to a record or an array of components is read as that literal only where every mention of the name is the whole value of a JS component's prop whose type holds components (`<Markdown builtins={{{name}}} />`) — {why} (MO-11c)"));
            }
        }
    }
    /// MO-14f (2026-11-25): read off the module's tree before it is walked (a component may be applied above its
    /// declaration); a tag that a component declared inside the view also names is left out.
    fn through_pre(&mut self, p: &'a Program) {
        if self.opts.through.is_empty() {
            return;
        }
        let mut from: HashSet<String> = HashSet::new();
        for d in &p.decls {
            if let Decl::Import { names, resolved, declared, .. } = d {
                for ImportName { name, alias } in names {
                    if let Some(r) = resolved {
                        if matches!(self.opts.sigs.get(r).and_then(|m| m.exports.get(name)), Some(ExportSig::Comp { sig }) if sig.through) {
                            from.insert(alias.clone());
                        }
                    } else if let Some(dts) = declared {
                        if self.opts.through.contains(&format!("{dts}#{name}")) {
                            from.insert(alias.clone());
                        }
                    }
                }
            }
        }
        fn walk(n: Node, applied: &mut HashSet<String>, inner: &mut HashSet<String>) {
            match n {
                Node::M(Markup { kind: MarkupKind::El { tag, .. }, .. }) if is_upper_tag(tag) => {
                    applied.insert(tag.clone());
                }
                Node::D(Decl::Component { name, .. }) => {
                    inner.insert(name.clone());
                }
                _ => {}
            }
            children(n, true).into_iter().for_each(|c| walk(c, applied, inner));
        }
        let mut tags: Vec<(String, HashSet<String>)> = vec![];
        for d in &p.decls {
            let Decl::Component { name, .. } = d else { continue };
            let (mut applied, mut inner) = (HashSet::new(), HashSet::new());
            children(Node::D(d), true).into_iter().for_each(|c| walk(c, &mut applied, &mut inner));
            for n in &inner {
                applied.remove(n);
            }
            tags.push((name.clone(), applied));
        }
        loop {
            let mut grew = false;
            for (name, applied) in &tags {
                if !self.through_names.contains(name) && !from.contains(name) && applied.iter().any(|t| from.contains(t) || self.through_names.contains(t)) {
                    self.through_names.insert(name.clone());
                    grew = true;
                }
            }
            if !grew {
                break;
            }
        }
    }
    fn is_through(&self, s: SId) -> bool {
        self.syms[s].through || (self.syms[s].kind == SymKind::Comp && self.through_names.contains(&self.syms[s].name) && self.root_env.is_some_and(|r| self.envs[r].vars.get(self.syms[s].name.as_str()) == Some(&s)))
    }
    fn named_lit_binding(&mut self, made: SId, name: &str, e: &'a Expr, env: EId, at: Span, exported: bool) {
        let line = self.lines.of(at) as i64;
        fn walk(c: &Checker, e: &Expr, env: EId, out: &mut Vec<(NodeId, String)>) {
            match &e.k {
                ExprKind::Id(n) => {
                    if is_upper_tag(n) && c.lookup(env, n).is_some_and(|s| c.syms[s].kind == SymKind::Comp) && !c.value_ids.contains(&(e.id())) {
                        out.push((e.id(), n.clone()));
                    }
                }
                ExprKind::Rec(fields) => {
                    for f in fields {
                        if let Field::Kv { v, .. } = f {
                            walk(c, v, env, out);
                        }
                    }
                }
                ExprKind::Arr(items) => {
                    for x in items {
                        if !matches!(x.k, ExprKind::Spread(_)) {
                            walk(c, x, env, out);
                        }
                    }
                }
                _ => {}
            }
        }
        let mut ids = vec![];
        walk(self, e, env, &mut ids);
        if ids.is_empty() {
            return;
        }
        for (at, _) in &ids {
            self.value_ids.insert(*at);
        }
        self.named_lits.insert(made, NamedLit { name: name.to_string(), ids, env, line, at: at.start, sites: Default::default(), exported });
    }
    /// The equation a prop's argument names, where it is one read as its literal here: every component in it is the
    /// same component at this place as where it was bound.
    fn named_lit_at(&self, e: &Expr, env: EId) -> Option<SId> {
        let ExprKind::Id(n) = &e.k else { return None };
        let s = self.lookup(env, n)?;
        let t = self.named_lits.get(&s)?;
        t.ids.iter().all(|(_, x)| self.lookup(env, x) == self.lookup(t.env, x)).then_some(s)
    }
    fn run_later(&mut self, job: Later<'a>) {
        match job {
            Later::Content { ms, env, anc } => self.content_check(ms, env, &anc),
            Later::RefreshSource { t, msg, line, at: l_at } => {
                if self.src_writes.get(&t).is_none_or(|w| w.is_empty()) {
                    let was = self.line;
                    self.set_line(line);
                    self.at = l_at;
                    self.err("INVALID_REFRESH_TARGET", "AC-4", msg);
                    self.set_line(was);
                }
            }
            Later::ShownCarried { key, region, attrs } => {
                for (k, cs, f, block) in self.carried_fns.clone() {
                    if k == key {
                        let r = self.syms[cs].comp_region.unwrap();
                        self.shown_at.push((region, r, f.clone(), Some(block)));
                        self.placed.entry((r, f)).or_default().push(attrs.clone());
                    }
                }
            }
            Later::Carried { e, env, line, at: l_at, attr, in_fn } => {
                let ExprKind::Call { f, .. } = &e.k else { return };
                // R-io-3d (2026-11-27): whatever form the callee is written in; `?` — the value may hold io somewhere, and
                // no form the checker reads says where — is a call of it too, but for a method of plain data (`names.join(…)`)
                let ps = self.action_parts(f, env);
                let deep = !ps.contains("") && ps.contains("?") && !matches!(&f.k, ExprKind::Member { p, .. } if plain_method(p));
                if !ps.contains("") && !deep {
                    return;
                }
                let was = self.line;
                self.set_line(line);
                self.at = l_at;
                let callee = if matches!(f.k, ExprKind::If { .. } | ExprKind::Bin { .. } | ExprKind::Catch { .. } | ExprKind::Await { .. }) { format!("({})", show(f)) } else { show(f) };
                let what = "may be io (it is made from a value that holds an action or a statement closure, by a form that does not say where it went: R-io-3d)";
                match attr {
                    Some(attr) => self.called_handler("ACTION_CALLED_IN_OWNED_SCOPE", e, &attr),
                    None if in_fn => self.err("IO_IN_FN", "R-io-2", format!("{callee}(…) {}; a fn is pure by definition", if deep { what } else { "is io (an action)" })),
                    None => self.err("ACTION_CALLED_IN_OWNED_SCOPE", "IO-2", format!("{callee}(…) {} called in reactive scope (R-io-3): it would run, and write, while the view computes — call it from a handler or an action", if deep { format!("{what}, and is") } else { "is an action,".to_string() })),
                }
                self.set_line(was);
            }
            Later::Given { a, over, f, env, line, at: l_at, in_fn, called, held, named, action } => {
                let parts: IndexSet<String> = match (held, over) {
                    (1, Some(o)) => self.item_parts(o, env, 0),
                    (2, _) => {
                        let mut ps = self.action_parts(a, env);
                        if named {
                            ps.insert(String::new());
                        }
                        ps
                    }
                    _ => self.action_parts(a, env),
                };
                let Some(hit) = calls_held(parts.iter(), &called) else { return };
                let was = self.line;
                self.set_line(line);
                self.at = l_at;
                let n = show(over.filter(|_| held == 1).unwrap_or(a));
                self.say_given(&n, &hit, f, in_fn, named, action);
                self.set_line(was);
            }
            Later::Hands { f, args, env, line, at: l_at, in_fn, own } => {
                let fs = match &f.k {
                    ExprKind::Id(n) => self.lookup(env, n),
                    _ => None,
                };
                let mut called = vec![];
                for i in 0..args.len() {
                    if own.is_empty() {
                        called.push(self.called_of(fs, i));
                    } else {
                        let mut all = IndexSet::new();
                        for &c in &own {
                            all.extend(self.own_calls(c, i));
                        }
                        called.push(all);
                    }
                }
                self.hands(f, args, env, (line, l_at), in_fn, called, false);
            }
            Later::Callee { f, args, env, line, at: l_at, in_fn } => {
                // JavaScript's, a prop's, a context's: its declaration's (MO-10b)
                if self.opaque(f, env, 0) {
                    return;
                }
                let plain = matches!(&f.k, ExprKind::Member { p, .. } if plain_method(p));
                let ks: Vec<(String, String)> = callers_in(self.caller_parts(f, env).iter()).into_iter().filter(|(at, _)| at.is_empty() || (at == "?" && !plain)).collect();
                let exact: IndexSet<String> = ks.iter().filter(|(at, _)| at.is_empty()).map(|(_, c)| c.clone()).collect();
                let mut deep_c: IndexSet<String> = ks.iter().filter(|(at, _)| at == "?").map(|(_, c)| c.clone()).collect();
                // a parameter nothing binds: what it is, its caller says
                let param = self.unbound_param(f, env);
                if param.is_some() && !plain {
                    deep_c.insert("?".to_string());
                }
                if exact.is_empty() && deep_c.is_empty() {
                    return;
                }
                for a in args {
                    let ps = self.io_parts(a, env);
                    let Some(at) = calls_held(ps.iter(), &exact).or_else(|| calls_held(tails_of(ps.iter()).iter(), &deep_c)) else { continue };
                    let was = self.line;
                    self.set_line(line);
                    self.at = l_at;
                    let who = match &param {
                        Some(p) if ks.is_empty() => format!("{}(…) gives it to what the parameter {p} is given, which may call it (R-io-3e: what a parameter is called with holds no io)", show(f)),
                        _ => format!("{}(…) is a function that calls {} (R-io-3e)", show(f), if at.is_empty() || at == "?" { "what it is given".to_string() } else { format!("`{at}` of what it is given") }),
                    };
                    self.tell_given(&format!("{} holds io", show(a)), &who, "", "ACTION_CALLED_IN_OWNED_SCOPE", in_fn);
                    self.set_line(was);
                    return;
                }
                let all: IndexSet<String> = exact.iter().chain(deep_c.iter()).cloned().collect();
                let loose = !deep_c.is_empty();
                self.hands(f, args, env, (line, l_at), in_fn, vec![all; args.len()], loose);
            }
            Later::Escape { target, e, tsym, env, line, at: l_at } => {
                self.set_line(line);
                self.at = l_at;
                self.escape(target, e, tsym, env);
            }
            Later::Provide { name, e, env, line, at: l_at, contract } => {
                let rows = self.rows_of(e, env);
                let f = self.fails_of(e, env, false, &HashMap::new());
                self.set_line(line);
                self.at = l_at;
                for r in rows {
                    if !contract.0.contains(&r) {
                        self.err("ROW_NARROWER_THAN_INFERRED", "RG-7e", format!("context {} is declared without `{}`, but this provision is {}", name, r, r));
                    }
                }
                for x in f.cls {
                    if !contract.1.contains("Error") && !contract.1.contains(&x) {
                        self.err("ROW_NARROWER_THAN_INFERRED", "RG-7e", format!("context {} is declared without fails({}), but this provision can fail with {}", name, x, x));
                    }
                }
            }
            Later::RowFails { name, env, fw, written, line, at: l_at } => {
                let Some(s) = self.envs[env].vars.get(&name).copied() else { return };
                if self.syms[s].fails_t.is_none() {
                    return;
                }
                let f = self.sym_fails(s);
                let allowed: Option<Vec<String>> = fw.as_ref().map(|fw| fw[6..fw.len() - 1].split('|').map(|x| js_trim(x).to_string()).filter(|x| !x.is_empty()).collect());
                let all = allowed.as_ref().is_none_or(|a| a.iter().any(|x| x == "Error"));
                if fw.is_none() && f.cls.is_empty() {
                    return;
                }
                for c in f.cls {
                    if fw.is_none() || (!all && !allowed.as_ref().unwrap().contains(&c)) {
                        self.set_line(line);
                        self.at = l_at;
                        self.err("ROW_NARROWER_THAN_INFERRED", "CN-4a", format!("{} is declared `{}` but its value also fails with {}", name, written, c));
                    }
                }
            }
        }
    }

    // ---- blocks: declarations, then a view (02 §1, 03) ----
    fn block(&mut self, decls: &'a [Decl], view: &'a [Markup], env: EId, ctx: Ctx) {
        let region = self.reg(env);
        // 1. names (E-7: one declaration per name in a block)
        for d in decls {
            self.set_line(self.lines.of(d.span()) as i64);
            self.at = self.decl_at(d);
            if let Decl::Import { names, from, resolved, reexport, .. } = d {
                // MO-6e (2026-11-27): a module may use a name and give it on — `import { A } from "./a.rx"` beside
                // `export { A } from "./a.rx"` — where both name one export of one module, under one name: one binding
                // 2026-11-26: the second was taken in silence
                for n in names {
                    let key = format!("{}#{}", resolved.as_deref().unwrap_or(from.as_str()), n.name);
                    let was = self.imported_as.get(&(env, n.alias.clone())).cloned();
                    let other = was.as_ref().is_some_and(|w| w.1 != *reexport);
                    if self.envs[env].vars.contains_key(n.alias.as_str()) && !(other && was.as_ref().is_some_and(|w| w.0 == key)) {
                        let msg = match &was {
                            Some(w) if other => format!("{} is imported and re-exported from two places in one module ({} and {}): one name, one binding — a name used here and given on is the same export of the same module in both (`import {{ {} }} from \"{from}\"` beside `export {{ {} }} from \"{from}\"`), or one of them takes another name (`as other`)", n.alias, w.0.replacen('#', ": ", 1), key.replacen('#', ": ", 1), n.name, n.name),
                            _ => format!("{} is imported twice in one module: one name, one import (`import {{ … as other }}`)", n.alias),
                        };
                        self.err("DUPLICATE_DECLARATION", "E-7", msg);
                    }
                    if was.is_none() {
                        self.imported_as.insert((env, n.alias.clone()), (key, *reexport));
                    }
                }
                if matches!(d, Decl::Import { resolved: Some(_), .. }) {
                    self.import_rx(d, env);
                } else if matches!(d, Decl::Import { declared: Some(_), .. }) {
                    self.import_declared(d, env);
                }
                if matches!(d, Decl::Import { resolved: Some(_), .. } | Decl::Import { declared: Some(_), .. }) {
                    let js = matches!(d, Decl::Import { resolved: None, .. });
                    let Decl::Import { from: spec, declared, .. } = d else { unreachable!() };
                    for n in names {
                        if let Some(&s) = self.envs[env].vars.get(&n.alias) {
                            self.import_syms.insert(s);
                            if js {
                                self.js_imports.insert(s);
                                let rows = declared.as_ref().and_then(|p| self.opts.declarations.get(p));
                                self.syms[s].import_as = Some((n.name.clone(), n.alias.clone(), spec.clone()));
                                self.syms[s].declared_in = declared.clone();
                                self.syms[s].ctor_row = rows.is_some_and(|ds| ds.iter().any(|y| matches!(y, JsDecl::Fn { name, ctor: true, .. } if *name == n.name)));
                            }
                        }
                        // R10-4 (2026-12-05, re-check 10): a method's row (`export fn default.createInstance(…)`, MO-8t) is
                        // bound as the name it is written by: it is the import's too, so a message prints its way through
                        if js {
                            let pre = format!("{}.", n.alias);
                            let methods: Vec<(String, SId)> = self.envs[env].vars.iter().filter(|(k, _)| k.starts_with(&pre)).map(|(k, &v)| (k.clone(), v)).collect();
                            for (k, m) in methods {
                                if self.syms[m].import_as.is_some() {
                                    continue;
                                }
                                let row = format!("{}{}", n.name, &k[n.alias.len()..]);
                                let rows = declared.as_ref().and_then(|p| self.opts.declarations.get(p));
                                self.syms[m].ctor_row = rows.is_some_and(|ds| ds.iter().any(|y| matches!(y, JsDecl::Fn { name, ctor: true, .. } if *name == row)));
                                self.syms[m].import_as = Some((row, k, spec.clone()));
                                self.syms[m].declared_in = declared.clone();
                            }
                        }
                    }
                    continue;
                }
            }
            match d {
                Decl::Import { names, from, .. } if from.is_empty() => {
                    let line = &self.lines.of(d.span());
                    // MO-6g: `from ""` names no module (the loader says MODULE_NOT_FOUND at the import): its names stand in
                    for n in names {
                        let mut s = Sym::new(SymKind::Import, &n.alias, region, *line as i64);
                        s.standin = true;
                        let s = self.bind(env, &n.alias, s);
                        self.import_syms.insert(s);
                    }
                    continue;
                }
                Decl::Import { names, pure, fails, side, from, .. } => {
                    let line = &self.lines.of(d.span());
                    for n in names {
                        let mut s = Sym::new(SymKind::Import, &n.alias, region, *line as i64);
                        s.undeclared = Some(from.clone());
                        s.io = !pure;
                        s.pure_fn = *pure;
                        s.rejects = Some(fails.clone().unwrap_or_else(|| vec!["Error".into()]).into_iter().collect());
                        s.side = *side;
                        s.import_as = Some((n.name.clone(), n.alias.clone(), from.clone()));
                        let s = self.bind(env, &n.alias, s);
                        self.import_syms.insert(s);
                        self.js_imports.insert(s);
                    }
                    continue;
                }
                Decl::TypeDecl { name, text, .. } => {
                    // AC-1g: a local alias of a plain value
                    let rhs = text.splitn(2, '=').nth(1).map(|r| r.js_trim());
                    if text.js_trim_start().starts_with("type") && rhs.map_or(false, scalar_type) {
                        self.scalar_aliases.insert(name.clone());
                    }
                    continue;
                }
                Decl::Effect { .. } | Decl::Provide { .. } => continue,
                Decl::Context { name, ty, source, dflt, exported, .. } => {
                    let line = &self.lines.of(d.span());
                    if self.envs[env].vars.contains_key(name) {
                        self.err("DUPLICATE_DECLARATION", "E-7", format!("{} is declared twice in one block", name));
                    }
                    let contract = if ty.as_ref().is_some_and(|t| ROW_WORDS.is_match(t)) || *exported { Some(contract_of(ty.as_deref())) } else { None };
                    if crate::modules::generic_ctx(ty.as_ref().map(|t| ROW_WORDS.replace(t, "").to_string()).as_deref(), &self.opts.types) {
                        self.err("GENERIC_CONTEXT", "RG-7a", format!("context {name} is declared a generic function type: a context is declared once, at module level, and has no type parameter — every provision and `use` of it is of one type. Write the parameter's place `any` or `unknown` (`context {name}: (p: {{ item: any }}) => View`); a generic root's props type the caller's view"));
                    }
                    if *source {
                        self.err("SOURCE_CONTEXT", "O-4", format!("context {}: source … is withdrawn (RG-7c, 2026-10-31): what is provided is read beneath it — provide the writes you allow, as actions (`context {}: {{ current: T; set: (v: T) => void }}`)", name, name));
                    }
                    let suffix = if self.regions[region].parent.is_some() {
                        let n = self.seq;
                        self.seq += 1;
                        format!("@{}", n)
                    } else {
                        String::new()
                    };
                    let key = format!("{}#{}{}", self.opts.file.as_deref().unwrap_or("main.rx"), name, suffix);
                    let mut s = Sym::new(SymKind::Context, name, region, *line as i64);
                    // RG-4c: a context that holds a view
                    let view = crate::modules::view_ctx(ty.as_ref().map(|t| ROW_WORDS.replace(t, "").to_string()).as_deref(), &self.opts.types);
                    s.ctx = Some(CtxInfo { key: key.clone(), source: *source, dflt: dflt.is_some(), contract, ty: ty.as_ref().map(|t| field_rows(&ROW_WORDS.replace(t, "")).0), view: view.clone() });
                    self.bind(env, name, s);
                    if view.is_some() {
                        if *exported {
                            self.err("VIEW_NOT_SHOWN", "RG-4c", format!("context {name} holds a view, and is exported: a view carried by a context is provided and shown in the module that declares it, where every place that shows it is checked — export the components that provide and show it"));
                        } else if ty.as_ref().is_some_and(|t| ROW_WORDS.is_match(t)) {
                            self.err("VIEW_NOT_SHOWN", "RG-4c", format!("context {name} holds a view: it has no rows of its own (what the view waits on and fails with is checked at each place that shows it)"));
                        }
                    }
                    if let Some(e) = dflt {
                        self.provisions.push(Provision { key, e, env, block: None });
                    }
                    continue;
                }
                _ => {}
            }
            let name = d.name().unwrap();
            if let Some(&prev) = self.envs[env].vars.get(name) {
                if self.syms[prev].kind != SymKind::Import {
                    self.err("DUPLICATE_DECLARATION", "E-7", format!("{} is declared twice in one block", name));
                }
            }
            if let Some(shadowed) = self.envs[env].parent.and_then(|p| self.lookup(p, name)) {
                if self.import_syms.contains(&shadowed) {
                    self.err("SHADOWED_IMPORT", "MO-1d", format!("{} shadows the imported {}: rename one (`import {{ {} as … }}`)", name, name, name));
                }
            }
            let kind = match d {
                Decl::Fn { .. } => SymKind::Fn,
                Decl::Component { .. } => SymKind::Comp,
                Decl::Action { .. } => SymKind::Action,
                Decl::Server { .. } => SymKind::Server,
                Decl::Source { .. } => SymKind::Source,
                Decl::Error { .. } => SymKind::ErrClass,
                _ => SymKind::Eq,
            };
            let mut sym = Sym::new(kind, name, region, self.lines.of(d.span()) as i64);
            let mut server_expr = None;
            match d {
                Decl::Server { params, .. } => sym.params = Some(params.iter().map(|n| SigParam { name: n.clone(), r#ref: false, ty: None, opt: false }).collect()),
                Decl::Source { question, key, init, ty, .. } => {
                    sym.made = Some((init, env, ty.as_deref()));
                    sym.question = *question;
                    sym.row_key = key.clone(); // ST-4d: what its rows are keyed by
                }
                Decl::Action { params, required, ret, body, .. } => {
                    sym.action_decl = Some(d); // C-3: what a call of it from an apply block writes
                    sym.decl_env = Some(env);
                    sym.io = true; // R-io-2: an action is io
                    sym.arity = Some(params.len()); // AC-1f: its parameters
                    sym.arity_min = *required; // …at least, where its last ones may be left out (`by?`)
                    sym.outlasts = Some(ret.is_none() && action_waits(body)); // AC-1h; AC-1i: one that answers at once never waits
                }
                Decl::Fn { params, decls: fdecls, tail, named, .. } => {
                    sym.params = Some(params.iter().map(|p| SigParam { name: p.name.clone(), r#ref: p.r#ref, ty: p.ty.clone(), opt: p.opt }).collect());
                    sym.instantiating = instantiates(params, fdecls, tail, *named);
                    sym.fn_decl = Some(d);
                    sym.decl_env = Some(env);
                }
                Decl::Component { name, .. } => {
                    sym.comp = Some(d);
                    let r = self.region(Some(region), "component", true, Some(name.clone()));
                    sym.comp_region = Some(r);
                    // E-5a
                    let file = self.opts.file.clone().unwrap_or_else(|| "main.rx".into());
                    let nested = if self.regions[region].parent.is_some() { format!("@{}", self.regions[r].id) } else { String::new() };
                    self.regions[r].key = Some(format!("{}#{}{}", file, name, nested));
                }
                Decl::Eq { e, key, deferred, ty, .. } => {
                    sym.made = Some((e, env, ty.as_deref()));
                    sym.row_key = key.clone();
                    sym.eq_decl = Some(*deferred);
                    sym.maps_records = key.is_none() && maps_into_records(e);
                    if let ExprKind::Id(n) = &e.k {
                        if let Some(t) = self.lookup(env, n) {
                            if self.syms[t].io {
                                sym.io = true;
                            }
                        }
                    }
                    self.foreign_part(&mut sym, e, env);
                    sym.eq_expr = Some((e, env));
                    sym.val = Some((e, env));
                    if sym.foreign == Some(FShape::Comp) {
                        if let ExprKind::Call { f, args, .. } = &e.k {
                            // MO-11f: the bound name is a component; MO-12c: what it provides to what it renders
                            let gives: IndexSet<String> = match &f.k {
                                ExprKind::Id(n) => self.lookup(env, n).map(|t| self.syms[t].gives.iter().cloned().collect()).unwrap_or_default(),
                                _ => IndexSet::new(),
                            };
                            sym.nests = match &f.k {
                                ExprKind::Id(n) => self.lookup(env, n).and_then(|t| self.syms[t].nests.clone()),
                                _ => None,
                            };
                            let r = self.region(None, "imported", true, Some(sym.name.clone()));
                            let mut props = IndexMap::new();
                            props.insert("*".to_string(), PropSig { f: Catch::Set(IndexSet::new()), p: Catch::Set(gives), rendered: true, pure: false, action: None, component: false, components: false, takes: vec![], view: None });
                            self.regions[r].sig = Some(CompSig { tparams: None, made: false, own: vec![], requires: vec![], props, shape: Some(crate::content::Shape { children_at: vec![vec![]], ..Default::default() }), stored: IndexMap::new(), hosts: IndexMap::new(), through: false });
                            sym.kind = SymKind::Comp;
                            sym.comp_region = Some(r);
                            sym.factory = Some((args.as_slice(), env));
                        }
                    }
                    if let Some(sf) = unwrap_server(e) {
                        sym.kind = SymKind::Server;
                        if let ExprKind::ServerFn { params, .. } = &sf.k {
                            sym.params = Some(params.iter().map(|n| SigParam { name: n.clone(), r#ref: false, ty: None, opt: false }).collect());
                        }
                        server_expr = Some(sf.id());
                    }
                }
                _ => {}
            }
            let comp_region = if sym.factory.is_some() { None } else { sym.comp_region };
            let s = self.bind(env, name, sym);
            if let Some(r) = comp_region {
                self.comp_syms.insert(r, s);
            }
            if let Some(p) = server_expr {
                self.server_exprs.insert(p, s);
            }
        }
        self.server_io(decls, env);
        self.prop_interfaces(decls, env);
        // AC-1h, AC-1 (D-7): an action that launches one whose change outlasts the call outlasts it too — its writes join
        // that change (an action that answers at the call included, AC-1i: it waits for nothing itself)
        loop {
            let mut changed = false;
            for d in decls {
                let Decl::Action { name, params, body, .. } = d else { continue };
                let s = self.envs[env].vars[name.as_str()];
                if self.syms[s].outlasts == Some(true) {
                    continue;
                }
                // only what is known to outlast: an action of another module (MO-3: its signature does not say) adds nothing here
                let out = |n: &str| !params.iter().any(|p| p == n) && self.lookup(env, n).is_some_and(|t| self.syms[t].kind == SymKind::Action && self.syms[t].outlasts == Some(true));
                if action_joins(body, &out).is_some() {
                    self.syms[s].outlasts = Some(true);
                    changed = true;
                }
            }
            if !changed {
                break;
            }
        }
        // AC-1h (2026-11-27): an action that settles as it returns writes in its caller's run (AC-1i), so what it writes
        // computed from its own value is the caller's write: a caller that joins an action that waits holds it, and the next
        // run mints the same id again (`let id = mint(); send(id)`). Read to a fixpoint, through the actions it calls
        loop {
            let mut changed = false;
            for d in decls {
                let Decl::Action { name, params, body, .. } = d else { continue };
                let s = self.envs[env].vars[name.as_str()];
                if self.syms[s].outlasts != Some(false) {
                    continue;
                }
                let w = {
                    let (is_action, stale_of, eq_deps) = self.run_scope(env);
                    crate::infer::own_next_writes(body, params, &RunOpts { is_action: Some(&is_action), stale_of: Some(&stale_of), eq_deps: Some(&eq_deps), ..RunOpts::default() })
                };
                if w.len() > self.syms[s].stale_writes.len() {
                    self.syms[s].stale_writes = w;
                    changed = true;
                }
            }
            if !changed {
                break;
            }
        }
        // MO-10k: what a fn or an action of this module may give back, by mention (every name of the block is bound now)
        for d in decls {
            let mut names = IndexSet::new();
            let name = match d {
                Decl::Fn { name, params, decls: fdecls, tail, .. } => {
                    flows_fn(params, fdecls, tail, &Look { builtin: &|n| self.lookup(env, n).is_none(), prim: &|x| self.decl_prim(x, env) }, &mut names);
                    name
                }
                Decl::Action { name, params, body, .. } => {
                    flows_returns(body, &mut params.iter().cloned().collect(), &mut HashMap::new(), &Look { builtin: &|n| self.lookup(env, n).is_none(), prim: &|x| self.decl_prim(x, env) }, &mut names);
                    name
                }
                _ => continue,
            };
            let s = self.envs[env].vars[name.as_str()];
            self.syms[s].ret_flows = Some((names, env));
        }
        for d in decls {
            if let Decl::Source { name, init, question: false, .. } = d {
                let s = self.envs[env].vars[name.as_str()];
                self.syms[s].fails_t = Some(FailsT::Expr { e: init, env, cache: None, busy: false });
            }
        }
        for d in decls {
            let (name, e) = match d {
                Decl::Eq { name, e, .. } => (name, e),
                Decl::Source { name, init, question: true, .. } => (name, init),
                _ => continue,
            };
            let s = self.envs[env].vars[name.as_str()];
            let sym = &mut self.syms[s];
            sym.rows = Some(RowsT::Expr { e, env, cache: None, busy: false });
            sym.expr = Some((e, env));
            sym.fails_t = Some(FailsT::Expr { e, env, cache: None, busy: false });
        }
        // 2. C-1 over this block's equations (the static graph, CN-3a)
        self.cycles(decls, env);
        // 3. each declaration
        for d in decls {
            self.set_line(self.lines.of(d.span()) as i64);
            self.at = self.decl_at(d);
            self.decl(d, env, ctx);
        }
        // 4. the view
        let view_root = self.regions[region].is_component_root || self.regions[region].parent.is_none();
        self.markup(view, env, view_root);
    }

    /// 12 SF-1: a server fn is io when its body calls io — JS declared io, `log`, or another server fn that is.
    fn server_io(&mut self, decls: &'a [Decl], env: EId) {
        let mut servers: Vec<(&str, &[String], &[Stmt])> = vec![];
        for d in decls {
            match d {
                Decl::Server { name, params, body, .. } => servers.push((name, params, body)),
                Decl::Eq { name, e, .. } => {
                    if let Some(Expr { k: ExprKind::ServerFn { params, body, .. }, .. }) = unwrap_server(e) {
                        servers.push((name, params, body));
                    }
                }
                _ => {}
            }
        }
        let mut changed = true;
        while changed {
            changed = false;
            for (name, params, body) in &servers {
                let s = self.envs[env].vars[*name];
                if self.syms[s].io {
                    continue;
                }
                let hit = crate::scope::free_calls(params, body).into_iter().find(|n| match self.lookup(env, n) {
                    Some(t) => self.syms[t].io,
                    None => self.lang(env, n) == Some(Lang::Log),
                });
                if let Some(h) = hit {
                    self.syms[s].io = true;
                    self.syms[s].io_via = Some(format!("{}(…)", h));
                    changed = true;
                }
            }
        }
    }

    /// MO-3/MO-4: bind an `.rx` import's names from its module's signature.
    fn import_rx(&mut self, d: &'a Decl, env: EId) {
        let Decl::Import { names, from, pure, fails, resolved, .. } = d else { return };
        let line = &self.lines.of(d.span());
        let region = self.reg(env);
        let line = *line as i64;
        let sigs = self.opts.sigs;
        let sig = sigs.get(resolved.as_ref().unwrap());
        if fails.is_some() {
            self.err_on(self.name_in(d.span(), "fails"), "IMPORT_ROW_MISMATCH", "MO-4", format!("`fails` asserts rows at the JS boundary; {} is .rx and its rows are its signature's", from));
        }
        let mut missing: Vec<String> = vec![];
        for ImportName { name, alias } in names {
            // MO-6g: what the import cannot give stands in — the module not found, not checked or not parsed (said where it
            // is), or the name not among its exports (said once below, for the whole declaration)
            let standin = || {
                let mut s = Sym::new(SymKind::Import, alias, region, line);
                s.standin = true;
                s
            };
            let Some(sig) = sig else {
                self.bind(env, alias, standin());
                continue;
            };
            let Some(x) = sig.exports.get(name) else {
                missing.push(if name == "default" { "a default".to_string() } else { name.clone() });
                self.bind(env, alias, standin());
                continue;
            };
            let set = |v: &Vec<String>| -> IndexSet<String> { v.iter().cloned().collect() };
            let sym = match x {
                ExportSig::Type(..) => continue,
                ExportSig::Source { question, rows, fails, actions } => {
                    let mut s = Sym::new(SymKind::Source, alias, region, line);
                    (s.action_parts, s.call_parts) = held_split(actions);
                    s.question = *question;
                    s.imported = Some(from.clone());
                    s.rows = Some(RowsT::Fixed(set(rows)));
                    s.fails_t = Some(FailsT::Fixed(set(fails)));
                    s
                }
                ExportSig::Eq { rows, fails, io, actions } => {
                    let mut s = Sym::new(SymKind::Eq, alias, region, line);
                    s.io = *io;
                    (s.action_parts, s.call_parts) = held_split(actions);
                    s.rows = Some(RowsT::Fixed(set(rows)));
                    s.fails_t = Some(FailsT::Fixed(set(fails)));
                    s
                }
                ExportSig::Fn { params, instantiating, rows, fails, rejects, uses, actions, result, calls, .. } => {
                    let mut s = Sym::new(SymKind::Fn, alias, region, line);
                    s.params = Some(params.clone());
                    s.instantiating = *instantiating;
                    s.rows = Some(RowsT::Fixed(set(rows)));
                    s.fails_t = Some(FailsT::Fixed(set(fails)));
                    s.rejects = Some(set(rejects));
                    s.needs = uses.clone();
                    (s.action_parts, s.call_parts) = held_split(actions);
                    s.calls = params.iter().map(|q| calls.iter().filter_map(|c| if *c == q.name { Some(String::new()) } else { c.strip_prefix(&format!("{}.", q.name)).map(String::from) }).collect()).collect();
                    s.result = result.clone();
                    s
                }
                ExportSig::Action => {
                    let mut s = Sym::new(SymKind::Action, alias, region, line);
                    s.io = true;
                    s
                }
                ExportSig::Server { io, params, rejects } => {
                    let mut s = Sym::new(SymKind::Server, alias, region, line);
                    s.io = *io;
                    s.params = Some(params.iter().map(|n| SigParam { name: n.clone(), r#ref: false, ty: None, opt: false }).collect());
                    s.server_rejects = Some(ServerRejects::Fixed(set(rejects)));
                    s
                }
                ExportSig::ErrClass { .. } => Sym::new(SymKind::ErrClass, alias, region, line),
                ExportSig::Comp { sig } => {
                    let r = self.region(None, "imported", true, Some(alias.clone()));
                    self.regions[r].sig = Some(sig.clone());
                    self.regions[r].key = Some(format!("{}#{}", resolved.as_ref().unwrap(), name)); // E-5a
                    // MO-10f: the fields of its props it reads as ones that hold or fail
                    let ph: Vec<(String, bool, Vec<String>)> = sig.props.iter().flat_map(|(k, v)| v.takes.iter().map(move |(p, h, c)| (format!("{k}.{p}"), *h, c.clone()))).collect();
                    if !ph.is_empty() {
                        self.prop_held.insert(r, ph);
                    }
                    let mut s = Sym::new(SymKind::Comp, alias, region, line);
                    s.comp_region = Some(r);
                    s.through = sig.through && !self.opts.through.is_empty(); // MO-14f: an `.rx` component that applies the host's own
                    s
                }
                ExportSig::Context { key, source, dflt, rows, fails, ty } => {
                    let mut s = Sym::new(SymKind::Context, alias, region, line);
                    s.ctx = Some(CtxInfo { key: key.clone(), source: *source, dflt: *dflt, contract: Some((set(rows), set(fails))), ty: ty.as_ref().map(|t| field_rows(t).0) , view: None });
                    s
                }
            };
            let mut sym = sym;
            if matches!(sym.kind, SymKind::Source | SymKind::Eq | SymKind::Fn) {
                sym.export_key = Some(format!("{}#{}", resolved.as_ref().unwrap(), name)); // E-5a
            }
            if *pure && sym.io {
                self.err_on(self.name_in(d.span(), name), "IMPORT_ROW_MISMATCH", "MO-4", format!("{} is io in {}'s signature; `pure` cannot lower an .rx row", name, from));
            }
            self.bind(env, alias, sym);
        }
        if !missing.is_empty() {
            self.err_on(self.name_in(d.span(), &missing[0]), "NOT_EXPORTED", "MO-6", format!("{} does not export {}", from, missing.join(", "))); // MO-6g: once a declaration
        }
    }
    /// MO-6g: a stand-in, or a name whose value is made from one — what a stand-in answers (`Router = createRouter(…)`), or a
    /// field of it — is a stand-in too: what it is is not known.
    fn made_of_standin(&self, s: SId, depth: usize) -> bool {
        if self.syms[s].standin {
            return true;
        }
        let Some((mut e, env)) = self.syms[s].expr else { return false };
        loop {
            match &e.k {
                ExprKind::Call { f, .. } => e = f,
                ExprKind::Member { o, .. } | ExprKind::Index { o, .. } => e = o,
                ExprKind::Await { e: x, .. } => e = x,
                ExprKind::Id(n) => return depth < 8 && self.lookup(env, n).is_some_and(|t| t != s && self.made_of_standin(t, depth + 1)),
                _ => return false,
            }
        }
    }
    /// RG-7: the context a `provide`/`use` names — lexically, like any name.
    fn ctx_of(&mut self, name: &str, env: EId) -> Option<SId> {
        let Some(s) = self.lookup(env, name) else {
            self.err("UNBOUND", "RG-7", format!("{} is not declared here: declare the context (`context {}: T`) or import it", name, name));
            return None;
        };
        let k = self.syms[s].kind;
        if k != SymKind::Context {
            let what = match k {
                SymKind::Source => "a source".to_string(),
                SymKind::Eq => "an equation".to_string(),
                k => format!("a {}", k.as_str()),
            };
            self.err("NOT_A_CONTEXT", "RG-7", format!("{} is {}, not a context: `provide` and `use` name a `context` declaration", name, what));
            return None;
        }
        Some(s)
    }
    /// MO-8: bind a JS import's names from its declaration file.
    fn import_declared(&mut self, d: &'a Decl, env: EId) {
        let Decl::Import { names, from, pure, fails, side, declared, .. } = d else { return };
        let line = &self.lines.of(d.span());
        let (d_pure, d_side) = (pure, side);
        let region = self.reg(env);
        let line = *line as i64;
        let declared = declared.as_ref().unwrap();
        let decls: &[JsDecl] = self.opts.declarations.get(declared).map(|v| v.as_slice()).unwrap_or(&[]);
        let file = declared.split('/').last().unwrap_or("").to_string();
        // MO-8l: a draft's rows — the whole file, or (MO-8y) the rows a project's declaration leaves to the draft below it
        let draft_from: Option<usize> = if crate::parse::is_generated(declared) { Some(0) } else { self.opts.drafted.get(declared).copied() };
        let drafted_row = |x: Option<&JsDecl>| -> bool { draft_from.is_some_and(|n| x.is_none_or(|x| decls.iter().position(|y| std::ptr::eq(y, x)).is_some_and(|i| i >= n))) };
        let by_draft = |x: Option<&JsDecl>| -> Option<String> { drafted_row(x).then(|| from.clone()) };
        // MO-12a: a JS context's key is its declaration file's
        let js_keys = |c: &mut Self, ns: &[String]| -> Vec<String> {
            ns.iter()
                .map(|n| match decls.iter().find_map(|y| if let JsDecl::Context { name, from, resolved, .. } = y { (name == n).then_some((from, resolved)) } else { None }) {
                    None => {
                        c.err("NOT_EXPORTED", "MO-12", format!("{} names context {} in uses(…) or provides(…) but declares none: add `export context {}`", file, n, n));
                        format!("{}#{}", declared, n)
                    }
                    Some((None, _)) => format!("{}#{}", declared, n),
                    // MO-12e: the context another module's declaration declares, under that declaration's key
                    Some((Some(_), Some(at))) => format!("{}#{}", at, n),
                    Some((Some(from), None)) => {
                        c.err("NOT_EXPORTED", "MO-12", format!("{} takes context {} from \"{}\", whose declaration declares none: it is declared there as `export context {}`, in the `.d.rx` an import of \"{}\" finds (MO-12e)", file, n, from, n, from));
                        format!("{}#{}", declared, n)
                    }
                })
                .collect()
        };
        let unsaid = |alias: &str| {
            let mut s = Sym::new(SymKind::Import, alias, region, line);
            s.undeclared = Some(from.clone());
            s.io = !pure;
            s.pure_fn = *pure;
            s.rejects = Some(fails.clone().unwrap_or_else(|| vec!["Error".into()]).into_iter().collect());
            s.side = *side;
            s
        };
        if fails.is_some() && names.iter().any(|n| !drafted_row(decls.iter().find(|y| y.name() == n.name))) {
            self.err_on(self.name_in(d.span(), "fails"), "IMPORT_ROW_MISMATCH", "MO-8", format!("{}'s rows are declared in {}: `fails` on the import cannot restate them", from, file));
        }
        // MO-11a: a Solid component — its declaration is its summary (MO-11q: a member too, bound by its written name)
        let bind_comp = |c: &mut Self, x: &JsDecl, alias: &str| {
            let generated = by_draft(Some(x));
            let JsDecl::Comp { name: xname, props: xprops, fails: xfails, content, uses: xuses, provides: xprovides, .. } = x else { return };
                // MO-11a: a Solid component — its declaration is its summary; MO-11b: an undeclared prop is read too
                let gives = js_keys(c, xprovides); // MO-12c: provided to everything it renders
                let requires = js_keys(c, xuses); // MO-12b: what it uses itself
                let empty = || Catch::Set(IndexSet::new());
                let given = || Catch::Set(gives.iter().cloned().collect());
                let mut props = IndexMap::new();
                props.insert("*".to_string(), PropSig { f: empty(), p: given(), rendered: true, pure: false, action: None, component: false, components: false, takes: vec![], view: None });
                for p in xprops {
                    let f = match &p.catches {
                        Some(c) => Catch::of(c),
                        None => empty(),
                    };
                    props.insert(p.name.clone(), PropSig { f, p: given(), rendered: true, pure: false, action: None, component: p.component, components: p.components, takes: vec![], view: None });
                }
                let own = xfails.iter().map(|c| Own { cls: c.clone(), what: format!("{}'s root", alias), at: Some(file.clone()) }).collect();
                let r = c.region(None, "imported", true, Some(alias.to_string()));
                c.regions[r].sig = Some(CompSig { tparams: None, made: false, own, requires, props, shape: content.clone(), stored: IndexMap::new(), hosts: IndexMap::new(), through: false });
                // MO-11u: its applications are where a fn's components render
                if decls.iter().any(|y| matches!(y, JsDecl::Fn { renders: Some(h), .. } if h == xname)) {
                    c.regions[r].host_key = Some(format!("{}#{}", declared, xname));
                }
                let renders: HashSet<String> = xprops.iter().filter(|p| p.render).map(|p| p.name.clone()).collect();
                if !renders.is_empty() {
                    c.render_props.insert(r, renders);
                    c.render_optional.insert(r, xprops.iter().filter(|p| p.render && p.optional).map(|p| p.name.clone()).collect());
                }
                // MO-11t: the props that take a view
                let views: HashSet<String> = xprops.iter().filter(|p| p.view).map(|p| p.name.clone()).collect();
                if !views.is_empty() {
                    c.view_props.insert(r, views);
                }
                let callbacks: HashSet<String> = xprops.iter().filter(|p| js_prop_handles(p)).map(|p| p.name.clone()).collect();
                if !callbacks.is_empty() {
                    c.callback_props.insert(r, callbacks);
                }
                let pures: HashSet<String> = xprops.iter().filter(|p| p.pure && !js_prop_handles(p)).map(|p| p.name.clone()).collect();
                if !pures.is_empty() {
                    c.pure_props.insert(r, pures);
                }
                c.regions[r].js = true;
                c.js_decl.insert(r, (file.clone(), generated.is_some()));
                let mut s = Sym::new(SymKind::Comp, alias, region, line);
                s.comp_region = Some(r);
                s.through = c.opts.through.contains(&format!("{declared}#{xname}"));
                c.bind(env, alias, s);
        };
        // MO-8t: `export fn toaster.show(…)`, `export fn toast.success(…)` — the methods a declaration gives rows, each a fn
        // named as it is written, bound after its object
        let mut items: Vec<(String, String, bool)> = vec![];
        let mut missing: Vec<String> = vec![];
        for ImportName { name, alias } in names {
            items.push((name.clone(), alias.clone(), true));
            let prefix = format!("{name}.");
            if decls.iter().any(|y| y.name() == name.as_str() && matches!(y, JsDecl::Value { .. } | JsDecl::Fn { .. })) {
                for m in decls.iter().filter(|y| matches!(y, JsDecl::Fn { name: n, .. } if n.starts_with(&prefix))) {
                    items.push((m.name().to_string(), format!("{}{}", alias, &m.name()[name.len()..]), false));
                }
            }
        }
        for (name, alias, base) in &items {
            let (name, alias) = (name, alias.as_str());
            let (pure, side) = (&(*pure && *base), if *base { side } else { &None });
            // MO-11q: `export component Dialog.Root(…)`: the import's members, each a component named as it is written
            let prefix = format!("{}.", name);
            let members: Vec<&JsDecl> = decls.iter().filter(|y| matches!(y, JsDecl::Comp { name: n, .. } if n.starts_with(&prefix))).collect();
            for m in &members {
                let full = format!("{}{}", alias, &m.name()[name.len()..]);
                bind_comp(self, m, &full);
            }
            if members.len() > 0 && !decls.iter().any(|y| y.name() == name) {
                // the object itself: a value
                let mut s = Sym::new(SymKind::Import, alias, region, line);
                s.io = false;
                s.rejects = Some(["Error".to_string()].into_iter().collect());
                self.bind(env, alias, s);
                continue;
            }
            let x = decls.iter().find(|y| y.name() == name);
            let generated = by_draft(x);
            let extended = (generated.is_none() && self.opts.extended.get(declared).is_some_and(|ns| ns.iter().any(|n| n == name))).then(|| from.clone());
            // MO-8l: what a draft does not say is not known, so what the import says of it stands, as with no declaration
            let stated = generated.is_some().then_some(*d_pure);
            // MO-8l: a name the draft has no row for
            if generated.is_some() && matches!(x, None | Some(JsDecl::Context { .. })) {
                let mut u = unsaid(alias);
                u.no_row = true;
                self.bind(env, alias, u);
                continue;
            }
            let Some(x) = x else {
                missing.push(name.clone()); // MO-6g: said once below; the name stands in
                let mut s = Sym::new(SymKind::Import, alias, region, line);
                s.standin = true;
                self.bind(env, alias, s);
                continue;
            };
            match x {
                JsDecl::Type { .. } | JsDecl::Context { .. } | JsDecl::Import { .. } | JsDecl::Host { .. } => continue, // MO-12a: a JS context is named only by its declaration file's rows; MO-14: a host's rows are the loader's
                JsDecl::Value { ty, .. } => {
                    // MO-8g: a value, read as any import, never io
                    let mut s = Sym::new(SymKind::Import, alias, region, line);
                    s.const_ty = if stated == Some(true) { None } else { ty.clone() }; // MO-8t: its type says what its function fields answer
                    s.pure_fn = stated == Some(true);
                    s.side = side.filter(|_| generated.is_some());
                    s.io = false;
                    s.rejects = Some(["Error".to_string()].into_iter().collect());
                    self.bind(env, alias, s);
                    continue;
                }
                JsDecl::Error { .. } => {
                    self.bind(env, alias, Sym::new(SymKind::ErrClass, alias, region, line));
                    continue;
                }
                JsDecl::Comp { .. } => {
                    bind_comp(self, x, alias);
                    continue;
                }
                JsDecl::Fn { pure: xpure, side: xside, rejects, params: xparams, ptypes: xptypes, io_parts: xio_parts, refs, shape, makes: xmakes, uses: xuses, provides: xprovides, nests: xnests, held: xheld, waits: xwaits, cbs: xcbs, listens: xlistens, drafts: xdrafts, field_drafts: xfield_drafts, part_drafts: xpart_drafts, ret: xret, ret_io: xret_io, draft_args: xdraft_args, renders: xrenders, opts: xopts, .. } => {
                    // MO-11u: `renders(H)` — H is a component of the same declaration; what H itself uses and provides is
                    // above everything it renders
                    let renders_in = |c: &mut Self| -> Option<(String, String, Vec<String>)> {
                        let h = xrenders.as_ref()?;
                        let mut credit: IndexSet<String> = IndexSet::new();
                        if let Some(JsDecl::Comp { uses: hu, provides: hp, .. }) = decls.iter().find(|y| matches!(y, JsDecl::Comp { name, .. } if name == h)) {
                            credit.extend(js_keys(c, hu));
                            credit.extend(js_keys(c, hp));
                        }
                        Some((format!("{}#{}", declared, h), h.clone(), credit.into_iter().collect()))
                    };
                    if x.instance(generated.is_some(), *d_pure) {
                        // MO-10a: a primitive is an instantiation (RG-6)
                        if *pure && !xpure && generated.is_none() {
                            // (2026-12-01, MO-15c: a hook or a primitive is no value a `pure` fn computes — review 10's e02
                            // wrote `import pure { useTranslation }`; the row says what it is, and the import goes without `pure`)
                            self.err_on(self.name_in(d.span(), name), "IMPORT_ROW_MISMATCH", "MO-8", format!("{} is declared `instantiates` in {}: calling it makes what lives with the component (state, an effect, a context it reads), which is no value a `pure` fn computes, and `pure` on the import cannot say otherwise — the import is `import {{ {} }} from {}`, without `pure`, and the call is made once, where the component is made (MO-10a)", name, file, name, serde_json::to_string(from).unwrap_or_default()));
                        }
                        let mut s = Sym::new(SymKind::Fn, alias, region, line);
                        s.params = Some(xparams.iter().enumerate().map(|(i, n)| SigParam { name: n.clone(), r#ref: refs.get(i).copied().unwrap_or(false), ty: None, opt: false }).collect());
                        s.instantiating = true;
                        s.generated = generated.clone();
                        s.extended = extended.clone();
                        s.makes = *xmakes;
                        s.foreign = Some(shape.clone());
                        s.rows = Some(RowsT::Fixed(IndexSet::new()));
                        s.fails_t = Some(FailsT::Fixed(IndexSet::new()));
                        s.rejects = Some(IndexSet::new());
                        s.needs = js_keys(self, xuses);
                        s.gives = js_keys(self, xprovides);
                        s.nests = xnests.clone();
                        s.drafts = xdrafts.clone();
                    s.field_drafts = xfield_drafts.clone();
                        s.part_drafts = xpart_drafts.clone();
                        s.held = xheld.clone();
                        s.waits = xwaits.clone();
                        s.cbs = xcbs.clone();
                        s.listens = xlistens.clone();
                        s.pure_cbs = pure_callbacks(xptypes, xcbs);
                        s.row_params = xparams.iter().enumerate().map(|(j, p)| (p.clone(), xptypes.get(j).cloned().flatten())).collect();
                        s.row_opts = xopts.clone();
                        s.ret_ty = xret_io.clone().or_else(|| xret.clone());
                        s.unwritten = !xheld.is_empty() && xret.as_deref().is_none_or(|t| ty_fields(t).is_none());
                        s.io_fields = xio_parts.clone();
                        s.renders_in = renders_in(self);
                        self.bind(env, alias, s);
                        continue;
                    }
                    let xpure = &(*xpure || stated == Some(true));
                    if *pure && !xpure {
                        let k = if matches!(x, JsDecl::Fn { ctor: true, .. }) { "class" } else { "fn" }; // (R9-4: a class's row is said as one)
                        self.err_on(self.name_in(d.span(), name), "IMPORT_ROW_MISMATCH", "MO-8", format!("{} is declared io in {} (`export {k}`, not `export pure {k}`); `pure` on the import cannot lower it — where calling it only computes, its row says so, `export pure {k} {}` in {}; otherwise the import is `import {{ {} }} from {}`, without `pure`", name, file, name, row_file(declared, from), name, serde_json::to_string(from).unwrap_or_default()));
                    }
                    if let Some(sd) = side {
                        if generated.is_none() && *xside != Some(*sd) {
                            self.err_on(
                                self.name_in(d.span(), name),
                                "IMPORT_ROW_MISMATCH",
                                "SF-5",
                                format!("{} is declared {} in {}; `{}` on the import cannot restate it", name, xside.map(|x| format!("`{}`", x.as_str())).unwrap_or_else(|| "for both sides".into()), file, sd.as_str()),
                            );
                        }
                    }
                    let mut s = Sym::new(SymKind::Import, alias, region, line);
                    s.io = !xpure;
                    s.extended = extended.clone();
                    s.row_params = xparams.iter().enumerate().map(|(j, p)| (p.clone(), xptypes.get(j).cloned().flatten())).collect();
                    s.row_opts = xopts.clone();
                    // (MO-8l: a draft's types are no claim — of a draft only a part it marks `io` is read)
                    s.ret_io = xret_io.clone().or_else(|| if generated.is_none() { xret.clone() } else { None });
                    // (EF-5a reads it off a type alone, which a draft may hold of any fn that answers a fn)
                    s.disposer = xret.as_deref().filter(|_| generated.is_none()).and_then(|t| ty_undoes(t, &|n| decls.iter().find_map(|y| match y { JsDecl::Type { name, text, .. } if name == n => alias_text(text), _ => None })));
                    s.rejects = Some(fails.clone().or_else(|| rejects.clone()).unwrap_or_else(|| vec!["Error".into()]).into_iter().collect());
                    s.side = xside.or(if generated.is_some() { side.or(d_side.filter(|s| *s == Side::Server)) } else { None });
                    s.cbs = xcbs.clone();
                    s.listens = xlistens.clone();
                        s.pure_cbs = pure_callbacks(xptypes, xcbs);
                    s.drafts = xdrafts.clone();
                    s.field_drafts = xfield_drafts.clone();
                    s.draft_args = xdraft_args.clone();
                    s.part_drafts = xpart_drafts.clone();
                    s.pure_fn = *xpure;
                    s.makes = *xmakes;
                    s.renders_in = renders_in(self);
                    s.generated = generated.clone();
                    self.bind(env, alias, s);
                }
            }
        }
        if !missing.is_empty() {
            self.err_on(self.name_in(d.span(), &missing[0]), "NOT_EXPORTED", "MO-8", format!("{} declares no export {} (declare it, or it is not {}'s)", file, missing.join(", "), from)); // MO-6g: once a declaration
        }
    }

    /// MO-10b: an equation bound from a primitive's result, or from a part of it (`[a, b] = f(…)`, `x.k`): a `ref` part is
    /// a reader (it may hold, MO-10d), a function part is io (R-io-3), anything else is a value.
    fn foreign_part(&self, sym: &mut Sym<'a>, e: &Expr, env: EId) {
        // MO-10b, MO-10f: an alias of a result is the result — its shape, its fields' rows and draft parts
        if let ExprKind::Id(n) = &e.k {
            let Some(t) = self.lookup(env, n) else { return };
            let t = &self.syms[t];
            if t.foreign.is_none() && t.kind == SymKind::Props && !t.held.is_empty() {
                // MO-10f: another name for props whose fields hold or fail is those props
                sym.held = t.held.clone();
                sym.ret_ty = t.ret_ty.clone();
                return;
            }
            if t.foreign.is_none() || t.kind == SymKind::Comp {
                return;
            }
            sym.foreign = t.foreign.clone();
            if !t.held.is_empty() {
                sym.held = t.held.clone();
            }
            if !t.part_drafts.is_empty() {
                sym.part_drafts = t.part_drafts.clone();
            }
            sym.ret_ty = t.ret_ty.clone();
            sym.unwritten = t.unwritten && t.kind != SymKind::Fn;
            if t.kind != SymKind::Fn {
                sym.io_fields = t.io_fields.clone();
            }
            sym.via_field |= t.via_field;
            sym.reader |= t.reader;
            if t.foreign == Some(FShape::Part(Part::Fn)) {
                sym.io = true;
            }
            return;
        }
        // MO-10i: a result's function parts that take drafts, and a part bound from them
        match &e.k {
            ExprKind::Call { f, .. } => {
                if let ExprKind::Id(n) = &f.k {
                    if let Some(t) = self.lookup(env, n) {
                        if !self.syms[t].part_drafts.is_empty() {
                            sym.part_drafts = self.syms[t].part_drafts.clone();
                        }
                    }
                }
            }
            ExprKind::Index { o, .. } | ExprKind::Member { o, .. } => {
                let key = match &e.k {
                    ExprKind::Member { p, .. } => Some(p.clone()),
                    ExprKind::Index { i, .. } => lit_key(i),
                    _ => None,
                };
                if let (Some(key), ExprKind::Id(on)) = (key, &o.k) {
                    if let Some(t) = self.lookup(env, on) {
                        if let Some((_, d)) = self.syms[t].part_drafts.iter().find(|(k, _)| *k == key) {
                            sym.drafts = d.clone();
                        }
                    }
                }
            }
            _ => {}
        }
        let shape: Option<FShape> = match &e.k {
            ExprKind::Call { f, .. } => match &f.k {
                ExprKind::Id(n) => self.lookup(env, n).and_then(|t| if self.syms[t].kind == SymKind::Fn { self.syms[t].foreign.clone() } else { None }),
                _ => None,
            },
            // `x["k"]` is `x.k`; `x[k]` may be any part, so it is the most changing of them (a reader, else io, else a value)
            ExprKind::Index { o, i, .. } => match &o.k {
                ExprKind::Id(on) => {
                    let key = lit_key(i);
                    let strongest = |ps: Vec<Part>| ps.iter().copied().find(|p| *p == Part::Ref).or_else(|| ps.iter().copied().find(|p| *p == Part::Fn)).or(ps.first().copied()).map(FShape::Part);
                    match (self.lookup(env, on).and_then(|t| self.syms[t].foreign.clone()), key) {
                        (Some(FShape::Items(items)), Some(k)) if matches!(&i.k, ExprKind::Lit(Lit::Num(_))) => k.parse::<usize>().ok().and_then(|n| items.get(n)).map(|p| FShape::Part(*p)),
                        (Some(FShape::Items(_)), Some(_)) => None,
                        (Some(FShape::Fields(fields)), Some(k)) => fields.iter().find(|f| f.0 == k).map(|f| FShape::Part(f.1)),
                        (Some(FShape::Items(items)), None) => strongest(items),
                        (Some(FShape::Fields(fields)), None) => strongest(fields.iter().map(|f| f.1).collect()),
                        _ => None,
                    }
                }
                _ => None,
            },
            ExprKind::Member { o, p, .. } => match &o.k {
                ExprKind::Id(on) => match self.lookup(env, on).and_then(|t| self.syms[t].foreign.clone()) {
                    Some(FShape::Fields(fields)) => fields.iter().find(|f| &f.0 == p).map(|f| FShape::Part(f.1)),
                    _ => None,
                },
                _ => None,
            },
            _ => None,
        };
        // MO-10f: a part of props whose fields hold or fail (`q = props.query`) keeps its fields' rows and its type
        if shape.is_none() {
            if let (ExprKind::Member { o, .. } | ExprKind::Index { o, .. }, Some((root, path))) = (&e.k, field_path(e)) {
                let _ = o;
                if let Some(t) = self.lookup(env, root).filter(|&t| self.syms[t].foreign.is_none() && !self.syms[t].held.is_empty()) {
                    if path.iter().all(|p| p.is_some()) {
                        let pre = format!("{}.", path.iter().flatten().cloned().collect::<Vec<_>>().join("."));
                        let sub: Vec<(String, bool, Vec<String>)> = self.syms[t].held.iter().filter_map(|h| h.0.strip_prefix(&pre).map(|r| (r.to_string(), h.1, h.2.clone()))).collect();
                        if !sub.is_empty() {
                            sym.held = sub;
                            let mut ty = self.syms[t].ret_ty.clone();
                            for seg in path.iter().flatten() {
                                ty = ty.and_then(|x| ty_step(&x, &TStep::Field(seg.clone())));
                            }
                            sym.ret_ty = ty;
                        }
                        if held_match(&self.syms[t].held, &path).is_some_and(|h| h.1) {
                            sym.reader = true;
                        }
                    }
                }
            }
        }
        let Some(shape) = shape else { return };
        if matches!(e.k, ExprKind::Member { .. }) || matches!(&e.k, ExprKind::Index { o, .. } if matches!(self.lookup_foreign(o, env), Some(FShape::Fields(_)))) {
            sym.via_field = true;
        }
        // MO-10f: its fields' rows come with it; a part bound from a field that holds reads as a reader (MO-10d)
        if let ExprKind::Call { f, .. } = &e.k {
            if let ExprKind::Id(n) = &f.k {
                if let Some(t) = self.lookup(env, n) {
                    sym.ret_ty = self.syms[t].ret_ty.clone(); // MO-10k: its declared type
                    sym.unwritten = self.syms[t].unwritten;
                    sym.io_fields = self.syms[t].io_fields.clone();
                    if !self.syms[t].held.is_empty() {
                        sym.held = self.syms[t].held.clone();
                    }
                }
            }
        }
        if self.held_field(e, env).is_some_and(|h| h.1) {
            sym.reader = true;
        }
        // a record part keeps its fields' rows
        let part_key = match &e.k {
            ExprKind::Member { o, p, .. } => Some((o, Some(p.clone()))),
            ExprKind::Index { o, i, .. } => Some((o, lit_key(i))),
            _ => None,
        };
        if let Some((o, key)) = part_key {
            if let ExprKind::Id(on) = &o.k {
                if let Some(t) = self.lookup(env, on) {
                    // MO-10k: a named part's declared type
                    sym.ret_ty = key.as_ref().and_then(|k| self.syms[t].ret_ty.as_deref().and_then(|ty| ty_step(ty, &TStep::Field(k.clone()))));
                    // `x[k]`: the rows of whichever part it is — each suffix's, combined
                    let mut sub: Vec<(String, bool, Vec<String>)> = vec![];
                    for h in &self.syms[t].held {
                        let Some((first, rest)) = h.0.split_once('.') else { continue };
                        if key.as_deref().is_some_and(|k| k != first) {
                            continue;
                        }
                        match sub.iter_mut().find(|x| x.0 == rest) {
                            Some(x) => {
                                x.1 |= h.1;
                                for c in &h.2 {
                                    if !x.2.contains(c) {
                                        x.2.push(c.clone());
                                    }
                                }
                            }
                            None => sub.push((rest.to_string(), h.1, h.2.clone())),
                        }
                    }
                    if !sub.is_empty() {
                        sym.held = sub;
                    }
                }
            }
        }
        if shape == FShape::Part(Part::Fn) {
            sym.io = true;
        }
        if shape == FShape::Part(Part::Ref) {
            sym.reader = true;
        }
        sym.foreign = Some(shape);
    }
    /// MO-10g: closures passed where a declared JS fn takes a callback — their bodies are imperative scope, as a handler's.
    fn mark_callbacks(&mut self, args: &[Expr], s: SId) {
        let cbs = self.syms[s].cbs.clone();
        for (i, a) in args.iter().enumerate() {
            let Some(Some((whole, fields))) = cbs.get(i) else { continue };
            if *whole {
                if matches!(a.k, ExprKind::Fn { .. }) {
                    self.callback_fns.insert(a.id());
                }
                // (R9-2, 2026-12-04: a list's items are the parameter's — `source: handler` is every item's)
                if let ExprKind::Arr(items) = &a.k {
                    for x in items {
                        if matches!(x.k, ExprKind::Fn { .. }) {
                            self.callback_fns.insert(x.id());
                        }
                    }
                }
            } else if let ExprKind::Rec(fs) = &a.k {
                for f in fs {
                    if let Field::Kv { key, v } = f {
                        if crate::parse::field_marked(fields, key) && matches!(v.k, ExprKind::Fn { .. }) {
                            self.callback_fns.insert(v.id());
                        }
                    }
                }
            }
        }
    }
    /// MO-10f: the declared rows of a field read, `x.data` where `x` was bound from a JS fn's result.
    /// `q["data"]` is `q.data`; `q[k]` may be any field at that depth, so it carries every one's rows (MO-10f).
    fn held_field(&self, e: &Expr, env: EId) -> Option<(String, bool, Vec<String>)> {
        // MO-10l: the call that makes an accessor that waits or fails — its reader's rows are read off it, as a
        // question's off its `await`
        if let ExprKind::Call { f, .. } = &e.k {
            let ExprKind::Id(n) = &f.k else { return None };
            let (holds, fails) = self.lookup(env, n).and_then(|t| self.syms[t].waits.clone())?;
            return Some((String::new(), holds, fails));
        }
        // `q.result.data`: the path from the bound name
        let (on, path) = field_path(e)?;
        let t = self.lookup(env, on)?;
        held_match(&self.syms[t].held, &path)
    }
    fn lookup_foreign(&self, o: &Expr, env: EId) -> Option<FShape> {
        let ExprKind::Id(on) = &o.k else { return None };
        self.lookup(env, on).and_then(|t| self.syms[t].foreign.clone())
    }
    /// MO-10f: a field that fails, at any depth, read by `.` or `[…]`
    fn held_fails(&self, e: &Expr, env: EId, bound: &HashMap<String, IndexSet<String>>, out: &mut Fails) {
        if let ExprKind::Call { f, .. } = &e.k {
            // MO-10l
            if matches!(&f.k, ExprKind::Id(n) if !bound.contains_key(n)) {
                if let Some(h) = self.held_field(e, env) {
                    out.cls.extend(h.2);
                }
            }
            return;
        }
        let Some((rn, _)) = field_path(e) else { return };
        if bound.contains_key(rn) {
            return;
        }
        if let Some(h) = self.held_field(e, env) {
            out.cls.extend(h.2);
        }
    }
    /// MO-3: this module's signature — every export as an importer sees it.
    pub fn signature(&mut self, p: &'a Program) -> ModSig {
        let mut exports = IndexMap::new();
        let env = self.root_env.unwrap();
        let arr = |x: IndexSet<String>| -> Vec<String> { x.into_iter().collect() };
        for d in &p.decls {
            if !d.exported() {
                continue;
            }
            let Some(name) = d.name() else { continue };
            if let Decl::TypeDecl { .. } = d {
                let text = self.opts.types.get(name).and_then(|t| printed_type(&one_line(t)));
                let tp = text.as_ref().and_then(|_| self.opts.types.get(&format!("{name}<"))).map(|t| one_line(t));
                exports.insert(name.to_string(), ExportSig::Type(text, tp));
                continue;
            }
            let Some(&s) = self.envs[env].vars.get(name) else { continue };
            let x = match self.syms[s].kind {
                SymKind::Source => {
                    let rows = if self.syms[s].rows.is_some() { self.sym_rows(s) } else { IndexSet::new() };
                    let fails = if self.syms[s].fails_t.is_some() { self.sym_fails(s).cls } else { IndexSet::new() };
                    // R-io-3f: what it holds
                    let was = std::mem::replace(&mut self.m2, false);
                    let mut all = self.source_parts(s, false);
                    self.m2 = true;
                    all.extend(self.source_parts(s, false));
                    self.m2 = was;
                    let mut actions: Vec<String> = all.into_iter().collect();
                    actions.sort();
                    ExportSig::Source { question: self.syms[s].question, rows: arr(rows), fails: arr(fails), actions }
                }
                SymKind::Eq => {
                    let rows = if self.syms[s].rows.is_some() { self.sym_rows(s) } else { IndexSet::new() };
                    let fails = if self.syms[s].fails_t.is_some() { self.sym_fails(s).cls } else { IndexSet::new() };
                    ExportSig::Eq { rows: arr(rows), fails: arr(fails), io: self.syms[s].io, actions: self.sorted_parts(self.syms[s].val) }
                }
                SymKind::Fn => {
                    let rows = if self.syms[s].rows.is_some() { self.sym_rows(s) } else { IndexSet::new() };
                    let fails = if self.syms[s].fails_t.is_some() { self.sym_fails(s).cls } else { IndexSet::new() };
                    let rejects = match self.syms[s].fn_tail {
                        Some((t, te)) => self.rejects(t, te, &mut HashSet::new()),
                        None => self.syms[s].rejects.clone().unwrap_or_default(),
                    };
                    // MO-9b, W2: the paths of its parameters it calls while it runs
                    let names: Vec<String> = self.syms[s].params.iter().flatten().map(|p| p.name.clone()).collect();
                    let mut calls = vec![];
                    for (i, q) in names.iter().enumerate() {
                        let mut ps: Vec<String> = self.called_of(Some(s), i).into_iter().collect();
                        ps.sort();
                        calls.extend(ps.iter().map(|p| join_path(q, p)));
                    }
                    ExportSig::Fn { tparams: if let Decl::Fn { tparams, .. } = d { tparams.as_deref().map(one_line) } else { None }, params: self.syms[s].params.iter().flatten().map(|p| SigParam { ty: p.ty.as_deref().map(one_line), ..p.clone() }).collect(), instantiating: self.syms[s].instantiating, rows: arr(rows), fails: arr(fails), rejects: arr(rejects), uses: self.syms[s].needs.clone(), actions: self.sorted_parts(self.syms[s].fn_tail), result: self.fn_result(s).map(|p| p.res()).filter(|r| !r.is_reader()), calls }
                }
                SymKind::Action => ExportSig::Action,
                SymKind::Server => {
                    let rejects = if self.syms[s].server_rejects.is_some() { self.sym_server_rejects(s) } else { IndexSet::new() };
                    ExportSig::Server { io: self.syms[s].io, params: self.syms[s].params.clone().unwrap_or_default().into_iter().map(|p| p.name).collect(), rejects: arr(rejects) }
                }
                SymKind::ErrClass => ExportSig::ErrClass { params: if let Decl::Error { params, .. } = d { params.clone() } else { vec![] } },
                SymKind::Comp => {
                    // MO-11j: a made component's summary is its wrapper's
                    let r = self.syms[s].exported_as.and_then(|w| self.syms[w].comp_region).or(self.syms[s].comp_region).unwrap();
                    let mut sig = self.comp_sig(r);
                    sig.made = self.syms[s].exported_as.is_some(); // a JS component
                    if let Decl::Component { tparams, .. } = d {
                        sig.tparams = tparams.as_deref().map(one_line);
                    }
                    sig.through = self.through_names.contains(d.name().unwrap_or_default());
                    ExportSig::Comp { sig }
                }
                SymKind::Context => {
                    let c = self.syms[s].ctx.clone().unwrap();
                    let (rows, fails) = c.contract.clone().unwrap_or_default();
                    let ty = if let Decl::Context { ty, .. } = d { ty.as_ref().map(|t| ROW_WORDS.replace(t, "").to_string()) } else { None };
                    ExportSig::Context { key: c.key, source: c.source, dflt: c.dflt, rows: arr(rows), fails: arr(fails), ty }
                }
                _ => continue,
            };
            exports.insert(name.to_string(), x);
        }
        // MO-6e
        let reexports = p.decls.iter().filter_map(|d| if let Decl::Import { reexport: true, from, names, .. } = d { Some(crate::signature::Reexport { from: from.clone(), names: names.iter().map(|n| (n.name.clone(), n.alias.clone())).collect() }) } else { None }).collect();
        ModSig { file: self.opts.file.clone().unwrap_or_default(), exports, hosted: self.hosted.clone(), hosts: self.hosts.clone(), reexports }
    }

    fn cycles(&mut self, decls: &'a [Decl], env: EId) {
        let mut eqs: IndexMap<&str, (&'a Expr, i64)> = IndexMap::new();
        for d in decls {
            match d {
                Decl::Eq { name, e, .. } => {
                    let line = &self.lines.of(d.span());
                    eqs.insert(name, (e, *line as i64));
                }
                Decl::Source { name, init, question: true, .. } => {
                    let line = &self.lines.of(d.span());
                    eqs.insert(name, (init, *line as i64));
                }
                _ => {}
            }
        }
        // RG-7b: a block's provision is the block's own too (`provide c`: a name no equation has)
        let provs: Vec<(String, &'a Expr, i64)> = decls.iter().filter_map(|d| if let Decl::Provide { name, e, .. } = d { Some((format!("provide {name}"), e, self.lines.of(d.span()) as i64)) } else { None }).collect();
        for (k, e, line) in &provs {
            if !eqs.contains_key(k.as_str()) {
                eqs.insert(k.as_str(), (e, *line));
            }
        }
        // … and a context's default is computed where the context is declared (`default c`)
        let dflts: Vec<(String, &'a Expr, i64)> = decls.iter().filter_map(|d| if let Decl::Context { name, dflt: Some(e), .. } = d { Some((format!("default {name}"), e, self.lines.of(d.span()) as i64)) } else { None }).collect();
        for (k, e, line) in &dflts {
            eqs.insert(k.as_str(), (e, *line));
        }
        self.cyc_at = decls
            .iter()
            .filter_map(|d| match d {
                Decl::Eq { name, .. } | Decl::Source { name, question: true, .. } => Some((name.clone(), self.decl_at(d))),
                Decl::Provide { name, .. } => Some((format!("provide {name}"), self.decl_at(d))),
                Decl::Context { name, dflt: Some(_), .. } => Some((format!("default {name}"), self.decl_at(d))),
                _ => None,
            })
            .collect();
        let mut color: HashMap<String, u8> = HashMap::new();
        let mut reported: HashSet<String> = HashSet::new();
        let names: Vec<&str> = eqs.keys().copied().collect();
        for n in names {
            self.visit_cycle(n, &[], &eqs, env, &mut color, &mut reported);
        }
    }
    fn visit_cycle(&mut self, n: &str, stack: &[String], eqs: &IndexMap<&str, (&'a Expr, i64)>, env: EId, color: &mut HashMap<String, u8>, reported: &mut HashSet<String>) {
        if color.get(n) == Some(&2) {
            return;
        }
        if color.get(n) == Some(&1) {
            let at = stack.iter().position(|s| s == n).map(|i| i as i64).unwrap_or(-1);
            let from = if at < 0 { stack.len().saturating_sub(1) } else { at as usize };
            let mut cyc: Vec<String> = stack[from..].to_vec();
            cyc.push(n.to_string());
            let mut sorted = cyc.clone();
            sorted.sort();
            let key = sorted.join(",");
            if reported.insert(key) {
                let df = cyc.iter().find(|x| x.starts_with("default "));
                match (cyc.iter().find(|x| x.starts_with("provide ")), df) {
                    (None, Some(df)) => {
                        self.set_line(eqs[df.as_str()].1);
                        self.at = self.cyc_at.get(df.as_str()).copied().unwrap_or(Span::NONE);
                        self.err("CYCLE", "C-1", format!("instantaneous cycle: {} — the default of context {} is computed where the context is declared, and nothing provides it there: a `use` of it there is that default", cyc.join(" → "), &df[8..]));
                    }
                    (None, None) => {
                        self.set_line(eqs[n].1);
                        self.at = self.cyc_at.get(n).copied().unwrap_or(Span::NONE);
                        self.err("CYCLE", "C-1", format!("instantaneous cycle: {} (break it with `pre`, C-2)", cyc.join(" → ")));
                    }
                    (Some(p), _) => {
                        let c = &p[8..];
                        self.set_line(eqs[p.as_str()].1);
                        self.at = self.cyc_at.get(p.as_str()).copied().unwrap_or(Span::NONE);
                        self.err("CYCLE", "C-1", format!("instantaneous cycle: {} — `use {c}` beside `provide {c}` is that provision (it is the block's, wherever it is written); what is above it is read in the provision itself: `provide {c} = … (use {c}) …`", cyc.join(" → ")));
                    }
                }
            }
            return;
        }
        color.insert(n.to_string(), 1);
        let names = names_of(eqs[n].0);
        let region = self.reg(env);
        for m0 in names {
            if m0 == format!("pre:{}", n) {
                continue;
            }
            let m = strip_pre(&m0);
            if eqs.contains_key(m) && self.envs[env].vars.get(m).is_some_and(|&s| self.syms[s].region == region) {
                let mut st = stack.to_vec();
                st.push(n.to_string());
                self.visit_cycle(m, &st, eqs, env, color, reported);
            }
        }
        // RG-7b: what uses, where it stands, a context this block provides reads that provision
        // (its own provision's: what is above it — here, the default.) … and a context's default, where nothing provides it
        if eqs.keys().any(|k| k.starts_with("provide ") || k.starts_with("default ")) {
            let mut us = IndexSet::new();
            uses_now(Node::E(eqs[n].0), false, None, &mut us);
            for c in us {
                let (p, d) = (format!("provide {c}"), format!("default {c}"));
                let k = if eqs.contains_key(p.as_str()) && p != n { p } else if eqs.contains_key(d.as_str()) { d } else { continue };
                let mut st = stack.to_vec();
                st.push(n.to_string());
                self.visit_cycle(&k, &st, eqs, env, color, reported);
            }
        }
        color.insert(n.to_string(), 2);
    }


    // ---- rows (R-13) ----
    fn sym_rows(&mut self, s: SId) -> IndexSet<String> {
        let (e, env) = match &mut self.syms[s].rows {
            None => return IndexSet::new(),
            Some(RowsT::Fixed(x)) => return x.clone(),
            Some(RowsT::Expr { cache: Some(c), .. }) => return c.clone(),
            Some(RowsT::Expr { busy: true, .. }) => return IndexSet::new(),
            Some(RowsT::Expr { e, env, busy, .. }) => {
                *busy = true;
                (*e, *env)
            }
        };
        let rows = self.rows_of(e, env);
        if let Some(RowsT::Expr { e: e2, cache, busy, .. }) = &mut self.syms[s].rows {
            if e2.id() == e.id() {
                *busy = false;
                *cache = Some(rows.clone());
            }
        }
        rows
    }
    /// A fresh rows thunk over `e`, evaluated once (`this.rowsThunk(e, env)()`).
    fn rows_of(&mut self, e: &'a Expr, env: EId) -> IndexSet<String> {
        let mut rows = IndexSet::new();
        self.rows_walk(Node::E(e), env, &mut rows);
        rows
    }
    fn rows_walk(&mut self, x: Node<'a>, env: EId, rows: &mut IndexSet<String>) {
        if let Node::E(e) = x {
            match &e.k {
                ExprKind::Await { e: inner, init, .. } => {
                    rows.insert("pending".into());
                    if init.is_none() && self.client_call(inner, env) {
                        rows.insert("client".into());
                    }
                }
                ExprKind::Latest(_) | ExprKind::Pending(_) => {
                    rows.insert("lane".into());
                }
                ExprKind::Member { .. } | ExprKind::Index { .. } | ExprKind::Call { .. } if self.held_field(e, env).is_some_and(|h| h.1) => {
                    rows.insert("pending".into()); // MO-10l, MO-10f: a part that holds
                }
                ExprKind::Fn { .. } | ExprKind::ServerFn { .. } => return,
                ExprKind::Use(name) => {
                    let Some(c) = self.lookup(env, name).and_then(|s| self.syms[s].ctx.clone()) else { return };
                    if let Some((r, _)) = &c.contract {
                        rows.extend(r.iter().cloned());
                        return;
                    }
                    let mut i = 0;
                    while i < self.provisions.len() {
                        let (pk, pe, penv) = (self.provisions[i].key.clone(), self.provisions[i].e, self.provisions[i].env);
                        if pk == c.key && !self.rows_busy.contains(&c.key) {
                            self.rows_busy.insert(c.key.clone());
                            let r = self.rows_of(pe, penv);
                            rows.extend(r);
                            self.rows_busy.remove(&c.key);
                        }
                        i += 1;
                    }
                    return;
                }
                ExprKind::Id(n) => {
                    if let Some(s) = self.lookup(env, n) {
                        if self.syms[s].rows.is_some() {
                            let r = self.sym_rows(s);
                            rows.extend(r);
                        }
                    }
                    return;
                }
                _ => {}
            }
        }
        for c in children(x, false) {
            self.rows_walk(c, env, rows);
        }
    }

    /// SF-5b: a call into `client` JS.
    fn client_call(&self, e: &Expr, env: EId) -> bool {
        let f = if let ExprKind::Catch { e, .. } = &e.k { &**e } else { e };
        match &f.k {
            ExprKind::Call { f, .. } => match &f.k {
                ExprKind::Id(n) => self.lookup(env, n).is_some_and(|s| self.syms[s].side == Some(Side::Client)),
                _ => false,
            },
            _ => false,
        }
    }

    fn decl(&mut self, d: &'a Decl, env: EId, ctx: Ctx) {
        let reactive = Ctx { in_fn: ctx.in_fn, ..Ctx::reactive() };
        // ST-4d (2026-11-22): the rows of a keyed list written out with two alike keys
        if let Decl::Source { name, init: e, key: Some(k), .. } | Decl::Eq { name, e, key: Some(k), .. } = d {
            if let Some(v) = duplicate_key(e, k) {
                self.err("DUPLICATE_KEY", "ST-4d", format!("{name} is keyed by {k}, and two of the rows written here have {k}: {v} — a key names one row: rows with one key share one identity, so one's state shows for both, or one is dropped. Give each row its own {k}"));
            }
        }
        match d {
            Decl::Import { fails, .. } => {
                if let Some(f) = fails {
                    for n in f {
                        self.err_class(n, env, d.span());
                    }
                }
            }
            Decl::TypeDecl { .. } => {}
            Decl::Error { params, msg, .. } => {
                let line = &self.lines.of(d.span());
                if let Some(m) = msg {
                    let region = self.reg(env);
                    let inner = self.env(Some(env), region);
                    for p in params {
                        self.set_value(inner, p, *line as i64);
                    }
                    self.expr(m, inner, Ctx { in_fn: true, ..Ctx::reactive() }, None);
                }
            }
            Decl::Source { name, init, question, ty, .. } => {
                if *question {
                    self.comp("question", env, Some(name.clone()), None, |c| c.expr(init, env, reactive, None));
                    self.row_check(name, ty.as_deref(), env);
                    return;
                }
                let mut reads = IndexSet::new();
                reads_outside_peek(Node::E(init), &mut reads);
                // (re-check 10, 2026-12-05: an equation that never changes and holds no closure — a module's list written
                // out — is no value to snapshot; a record of closures is, where one is called, and so is an instance made
                // once, where its fields are read: MO-10b)
                let cands: Vec<(String, SId)> = reads.iter().filter_map(|n| self.lookup(env, n).filter(|&s| self.syms[s].kind.reactive()).map(|s| (n.clone(), s))).collect();
                let mut hit = None;
                for (n, s) in cands {
                    let closure = self.syms[s].eq_expr.is_some_and(|(e, _)| matches!(e.k, ExprKind::Fn { .. }) || contains_fn(e));
                    if !self.constant_eq(s) || closure {
                        hit = Some(n);
                        break;
                    }
                }
                if let Some(h) = hit {
                    self.err("SNAPSHOT_INITIALIZER", "E-4", format!("source {} := … reads {} outside peek(…): write the snapshot as one, `source {} := peek({})` (DV-6) — or, for a source that follows it and that a write overrides, `source {} = {}` (ST-5)", name, h, name, show(init), name, show(init)));
                }
                let c2 = Ctx { in_fn: ctx.in_fn, ..Ctx::reactive() };
                self.comp("seed", env, Some(name.clone()), None, |c| {
                    c.model.snap += 1;
                    let was = c.seed.replace((name.clone(), c.fn_stack.len()));
                    c.expr(init, env, c2, None);
                    c.seed = was;
                });
            }
            Decl::Eq { name, e, deferred, key, ty, .. } => {
                if let Some(&made) = self.envs[env].vars.get(name.as_str()) {
                    if self.syms[made].factory.is_some() {
                        self.factory_values(made);
                        // the call runs once, here: its failures and holds are a reader's
                        self.readers.push(ReaderRec { region: self.reg(env), e, env, line: self.line });
                        if d.exported() {
                            self.export_made(made, name, self.lines.of(d.span()) as i64);
                        }
                    }
                }
                if d.exported() {
                    // MO-10f: a signature carries an equation's rows, not its fields': an importer's `x.data` would be unseen
                    if let Some(h) = self.envs[env].vars.get(name.as_str()).and_then(|&t| self.syms[t].held.first().cloned()) {
                        self.err("RESULT_AS_VALUE", "MO-10f", format!("{name} is a JS result whose fields hold or fail where each is read ({name}.{}), and a module's signature says nothing of a value's fields: export the field, `export {} = {name}.{}`, which carries its rows", h.0, h.0.rsplit('.').next().unwrap_or(""), h.0));
                    }
                    // B3
                    self.closure_given(e, env, &|_| false, &format!("as {name}, an export of the module, which what imports it (JavaScript too, a router's `route`) may call while it computes — export an action"));
                }
                // MO-11c: a literal of components bound to a name
                if matches!(e.k, ExprKind::Rec(_) | ExprKind::Arr(_)) {
                    if let Some(&made) = self.envs[env].vars.get(name.as_str()) {
                        if self.syms[made].factory.is_none() {
                            self.named_lit_binding(made, name, e, env, d.span(), d.exported());
                        }
                    }
                }
                // MO-10f, MO-10i: an equation may give a result another name (`q = orig`, `r = q.result`)
                if matches!(e.k, ExprKind::Id(_) | ExprKind::Member { .. } | ExprKind::Index { .. }) {
                    self.whole_ok.insert(e.id());
                }
                // MO-10i (2026-11-22): a closure bound here and given only to what hands it a draft is that callback
                if let Some(ps) = self.updater_positions(name, d.span().start, e, env) {
                    if let Some(&made) = self.envs[env].vars.get(name.as_str()) {
                        self.syms[made].updater = Some(ps);
                    }
                    if d.exported() {
                        self.err("DRAFT_ESCAPES", "MO-10i", format!("{name} is a draft callback: it is used only where it is given to the function that hands it a draft, in this module — an importer would call it with something that is no draft; export an action that calls the setter"));
                    }
                }
                let kind = if *deferred {
                    "deferred"
                } else if key.is_some() {
                    "keyed"
                } else {
                    "memo"
                };
                if let ExprKind::Call { f, args, .. } = &e.k {
                    if let ExprKind::Id(fname) = &f.k {
                        if let Some(fs) = self.lookup(env, fname) {
                            if self.syms[fs].kind == SymKind::Fn && self.syms[fs].instantiating {
                                self.call_marks(f, args, env);
                                self.io_given(f, args, env, false); // W2: an instantiation runs where it is written, in reactive scope
                                self.js_given(f, args, Some(fs), env); // B3
                                self.mark_callbacks(args, fs);
                                if self.unplaced_fn(fs) {
                                    self.unplaced(e, args, env, Some(fs)); // MO-11s, MO-11u
                                }
                                self.snapshot_args(e, fs, env);
                                // RG-7b, MO-12b: a hook reads its context where it is called
                                let region = self.reg(env);
                                self.hook_calls.push((region, fs, self.line, format!("{}()", fname), e.span));
                                let params = self.syms[fs].params.clone().unwrap_or_default();
                                for (i, a) in args.iter().enumerate() {
                                    if params.get(i).is_some_and(|p| p.r#ref) {
                                        self.keep(a, env); // E-5a: a ref argument is kept
                                    }
                                }
                                self.comp(kind, env, Some(name.clone()), None, |c| {
                                    c.model.call(Some(fs), "fn");
                                    for (i, a) in args.iter().enumerate() {
                                        let value = params.get(i).is_some_and(|p| !p.r#ref);
                                        if value {
                                            c.model.snap += 1;
                                        }
                                        c.expr(a, env, reactive, None);
                                        if value {
                                            c.model.snap -= 1;
                                        }
                                    }
                                });
                                self.row_check(name, ty.as_deref(), env);
                                return;
                            }
                        }
                    }
                }
                // E-9b: a part of the fn's result, no equation of its own
                if ctx.lifted {
                    self.expr(e, env, Ctx { lifted: true, ..reactive }, None);
                    self.row_check(name, ty.as_deref(), env);
                    return;
                }
                if matches!(e.k, ExprKind::Call { .. }) {
                    self.bound_calls.insert(e.id(), name.clone());
                }
                self.comp(kind, env, Some(name.clone()), None, |c| c.expr(e, env, reactive, None));
                self.keep(e, env);
                self.row_check(name, ty.as_deref(), env);
                self.eq_sites.push((name.clone(), e, env, self.lines.of(d.span()) as i64));
            }
            Decl::Provide { name, e, .. } => {
                self.comp("provide", env, Some(name.clone()), None, |c| {
                    c.own_ctx.push(name.clone());
                    c.expr(e, env, reactive, None);
                    c.own_ctx.pop();
                });
                self.keep(e, env);
                let Some(c) = self.ctx_of(name, env) else { return };
                let info = self.syms[c].ctx.clone().unwrap();
                let region = self.reg(env);
                self.regions[region].provides.insert(info.key.clone());
                let block = (info.view.is_some() && self.regions[region].component.is_some()).then_some(region);
                self.provisions.push(Provision { key: info.key.clone(), e, env, block });
                if let Some((false, _)) = &info.view {
                    // RG-4c: given what is no view of the component alone (a value, a choice with one), it may hold text
                    self.ensure_places(env);
                    let pure = self.regions[region].component.is_some() && self.view_only.contains(&(d.id()));
                    if !pure {
                        self.text_given.insert(info.key.clone());
                    }
                }
                if let Some((true, param)) = &info.view {
                    // RG-4c: a context that holds a view with a parameter is given one the component was given, as it is
                    let found = match &e.k {
                        ExprKind::Member { o, p, .. } => match &o.k {
                            ExprKind::Id(n) => self.lookup(env, n).filter(|&ps| self.syms[ps].kind == SymKind::Props && self.syms[ps].view_of.is_none()).and_then(|ps| self.comp_syms.get(&self.syms[ps].region).copied()).map(|cs| (cs, p.clone())),
                            _ => None,
                        },
                        _ => None,
                    };
                    let how = found.as_ref().and_then(|(cs, f)| self.shown_by(*cs).get(f).cloned());
                    match (found, how) {
                        (Some((cs, f)), Some(how)) => {
                            // (whether the two types are one is the type pass's to say, 13: it reads a recursive type, fields in
                            // another order, `Array<T>`; here, that both are a view with a parameter)
                            if how.mixed || how.param.is_none() != param.is_none() {
                                self.err("VIEW_NOT_SHOWN", "RG-4c", format!("context {name} is declared {}, and {} is another type: what shows it, `<use.{name} … />`, gives it what the context says", info.ty.clone().unwrap_or_default(), show(e)));
                            } else {
                                self.carried_fns.push((info.key.clone(), cs, f, region));
                            }
                        }
                        _ => self.err("VIEW_NOT_SHOWN", "RG-4c", format!("context {name} holds a view with a parameter: it is provided one this component was given, `provide {name} = props.item`, of a prop declared with the context's type")),
                    }
                }
                if let Some(contract) = info.contract {
                    let line = self.line;
                    self.later.push(Later::Provide { name: name.clone(), e, env, line, at: self.at, contract });
                }
            }
            Decl::Context { name, dflt, .. } => {
                if let Some(dflt) = dflt {
                    self.comp("default", env, Some(name.clone()), None, |c| c.expr(dflt, env, reactive, None));
                    self.keep(dflt, env);
                }
            }
            Decl::Effect { inputs, body, .. } => {
                let line = &self.lines.of(d.span());
                for i in inputs {
                    self.effect_ins.push(ReaderRec { region: self.reg(env), e: i, env, line: *line as i64 });
                }
                self.comp("effect", env, None, None, |c| {
                    for i in inputs {
                        c.expr(i, env, reactive, None);
                    }
                    c.comp("apply", env, None, None, |c| {
                        let region = c.reg(env);
                        let inner = c.env(Some(env), region);
                        // MO-10k: `$n` is the value of the n-th input
                        for (n, i) in inputs.iter().enumerate() {
                            let mut v = Sym::new(SymKind::Value, &format!("${n}"), region, c.line);
                            v.srcs.push((i, env));
                            let v = c.new_sym(v);
                            c.envs[inner].vars.insert(format!("${n}"), v);
                        }
                        c.stmts(body, inner, Ctx::imperative());
                    });
                    c.run_checks(body, env, false, &[], false);
                });
                let own = self.own_source_writes(inputs, body, env, self.lines.of(d.span()) as i64);
                self.relay_writes(inputs, body, env, &own);
            }
            Decl::Action { name, params, ptypes, ret, body, .. } => {
                let line = &self.lines.of(d.span());
                let region = self.reg(env);
                let inner = self.env(Some(env), region);
                // R-io-3f: what the module's calls give each parameter
                let me = self.lookup(env, name);
                for (i, p) in params.iter().enumerate() {
                    self.set_value(inner, p, *line as i64);
                    let q = self.envs[inner].vars[p.as_str()];
                    self.syms[q].given_at = me.map(|me| (me, i));
                }
                self.comp("action", env, Some(name.clone()), None, |c| c.stmts(body, inner, Ctx { in_action: true, ..Ctx::imperative() }));
                self.actions.push(ActionRec { name: name.clone(), body, env: inner, line: *line as i64, at: self.at });
                if let Some(ret) = ret {
                    // AC-1i (B10): an action that answers at the call never waits — its writes land as a handler's
                    // do, so nothing would hold a change, and its body is checked as a handler's run
                    if let Some((w, at, sp)) = held_word(body, &self.lines) {
                        let line0 = self.line;
                        if at > 0 {
                            self.set_line(at as i64);
                            self.at = sp; // spec/99 *Where a diagnostic is*: the statement of the word (the call, for a closure's)
                        }
                        self.err("ACTION_ANSWER_HELD", "AC-1i", format!("action {name} declares what it answers (`: {ret}`), so it answers at the call and never waits; `{w}` would make its change outlive the call, and the answer would come before its writes settle: leave the result out (a caller then gets a promise, which settles with the change), or move the waiting part to an action the caller launches after it"));
                        self.set_line(line0);
                    }
                    self.run_checks_with(body, inner, false, params, false, vec![], false, Some(inner));
                    return;
                }
                let ptypes: Vec<Option<String>> = ptypes.iter().map(|t| t.as_ref().map(|t| if self.scalar_aliases.contains(t.js_trim()) { "string".to_string() } else { t.clone() })).collect();
                self.run_checks_with(body, inner, true, params, false, ptypes, true, Some(inner)); // AC-1h (2026-11-27): a declared action that launches one that waits holds its own writes with it
            }
            Decl::Server { name, params, body, .. } => {
                let line = &self.lines.of(d.span());
                let region = self.reg(env);
                let inner = self.env(Some(env), region);
                for p in params {
                    self.set_value(inner, p, *line as i64);
                }
                self.comp("server", env, Some(name.clone()), None, |c| c.stmts(body, inner, Ctx { server: true, ..Ctx::imperative() }));
                let s = self.lookup(env, name).unwrap();
                self.syms[s].server_rejects = Some(ServerRejects::Body { body, env: inner, cache: None });
            }
            Decl::Fn { name, params, decls, tail, named, .. } => {
                let line = &self.lines.of(d.span());
                let region = self.reg(env);
                let r = if has_region(decls, tail, *named) { self.region(Some(region), "fn", false, Some(name.clone())) } else { region };
                if r != region {
                    self.regions[r].fn_sym = self.lookup(env, name);
                }
                let inner = self.env(Some(env), r);
                for p in params {
                    if p.r#ref {
                        let mut s = Sym::new(SymKind::Eq, &p.name, r, *line as i64);
                        s.param = true;
                        self.bind(inner, &p.name, s);
                    } else {
                        let mut s = Sym::new(SymKind::Value, &p.name, r, *line as i64);
                        s.param = true;
                        let s = self.new_sym(s);
                        self.envs[inner].vars.insert(p.name.clone(), s);
                    }
                }
                self.comp("fn", env, Some(name.clone()), None, |c| {
                    c.block(decls, &[], inner, Ctx { in_fn: true, lifted: *named, ..Ctx::reactive() });
                    c.expr(tail, inner, Ctx { in_fn: true, lifted: !instantiates(params, decls, tail, *named), ..Ctx::reactive() }, None);
                });
                let s = self.lookup(env, name).unwrap();
                let sym = &mut self.syms[s];
                sym.fn_tail = Some((tail, inner));
                sym.fn_decls = instantiates(params, decls, tail, *named).then(|| decls.iter().filter_map(|x| match x { Decl::Eq { name, e, deferred: false, key: None, .. } if !asks_or_keeps(Node::E(e)) => Some(name.as_str()), _ => None }).collect());
                sym.fails_t = Some(FailsT::Expr { e: tail, env: inner, cache: None, busy: false });
                sym.rows = Some(RowsT::Expr { e: tail, env: inner, cache: None, busy: false });
            }
            Decl::Component { name, props, decls, view, no_props, props_type, tparams, kids_value, .. } => {
                let line = &self.lines.of(d.span());
                let s = self.lookup(env, name).unwrap();
                let r = self.syms[s].comp_region.unwrap();
                let inner = self.env(Some(env), r);
                let mut ps = Sym::new(SymKind::Props, props, r, *line as i64);
                if let Some(t) = props_type {
                    self.props_ty.insert(r, field_rows(t).0);
                }
                // MO-10f (2026-11-22): a prop whose type is a record with field rows (`query: { data: pending fails(Error)
                // T }`) is read as a JS result with those fields is: a field at a time, each held field's read checked
                if let Some(held) = self.prop_held.get(&r).cloned() {
                    ps.held = held;
                    ps.ret_ty = props_type.as_deref().map(|t| field_rows(t).0);
                }
                if *no_props {
                    ps.no_props = Some(name.clone());
                }
                self.bind(inner, props, ps);
                self.syms[s].comp_env = Some(inner);
                let fields = self.shown_by(s);
                if let Some((f, at, sp)) = if fields.is_empty() { None } else { other_mention(props, decls, view, &fields, &|n| self.lookup(inner, n).and_then(|s| self.syms[s].ctx.as_ref()).is_some_and(|i| matches!(i.view, Some((true, _)))), &self.lines) } {
                    let was = self.line;
                    self.set_line(if at == 0 { *line as i64 } else { at as i64 });
                    self.at = sp;
                    let p = format!("{props}.{f}");
                    self.err("VIEW_FN_MISPLACED", "RG-4c", format!("{name} shows {p} as a view, `<{p} … />`: it is named nowhere else (not read, called, stored, passed or spread; `if {p}` asks for an optional one that takes no plain content, and `{{ {f}: none, ...rest }} = {props}` leaves it out of a rest)"));
                    self.set_line(was);
                }
                // 07 §2
                if let Some(t) = crate::modules::children_param(props_type.as_deref(), &self.opts.types, tparams.as_deref()) {
                    self.err("VIEW_NOT_SHOWN", "RG-4c", format!("{name}'s children are declared a type parameter, {t}: children are content, a view, and a type parameter stands for a value — declare them `View`, or a view with a parameter, `(r: {{ item: {t} }}) => View`"));
                }
                let skip: Vec<String> = fields.keys().cloned().collect();
                let uses = view_uses(props, props_type.as_deref(), tparams.as_deref(), decls, view, &self.opts.types, &skip, &|tag, attr| {
                    let s = self.lookup(inner, tag)?;
                    let Some(Decl::Component { props_type, tparams, .. }) = self.syms[s].comp else { return None };
                    takes_view(props_type.as_deref(), &self.opts.types, attr, tparams.as_deref())
                }, &|n| self.lookup(inner, n).and_then(|s| self.syms[s].ctx.as_ref()).is_some_and(|i| i.view.is_some()), *kids_value, &self.lines);
                if let Some((f, at, how, of, sp)) = uses.bad.into_iter().next() {
                    let was = self.line;
                    self.set_line(if at == 0 { *line as i64 } else { at as i64 });
                    self.at = sp;
                    self.err("VIEW_NOT_SHOWN", "RG-4c", crate::modules::view_not_shown(name, props, &f, &how, &of));
                    self.set_line(was);
                }
                self.block(decls, view, inner, Ctx::reactive());
                self.later.push(Later::Content { ms: view, env: inner, anc: vec![] });
            }
        }
    }

    /// C-3 (ruled 2026-10-23): an apply block's own run may not write a source its compute half reads, directly or through
    /// the equations it reads — a loop across instants. Its run is its statements and what they run now (2026-11-29,
    /// `run_writes`): an action of this module, a closure it calls, a store's setter. Writes inside closures the apply creates
    /// and does not call are later events. What it reads and writes is kept for C-3b (`effect_cycles`).
    /// *Paths (2026-11-29, the second review's N1).* A read and a write are of a place: the source (or the JS store) and the
    /// path written there, as far as it is written with names and literal keys (`form.q`, `rows[0].done`; a computed key
    /// ends it). A write feeds a read when one path is, holds or is inside the other: `effect (form.q) { form.page := 1 }`
    /// does not. `refresh x` asks `x` again, and feeds every read of it.
    fn own_source_writes(&mut self, inputs: &'a [Expr], body: &'a [Stmt], env: EId, line: i64) -> HashSet<SId> {
        let mut read: IndexMap<SId, EffRead> = IndexMap::new();
        let mut seen: HashSet<SId> = HashSet::new();
        for i in inputs {
            self.osw_visit(i, env, "", 0, &mut read, &mut seen);
        }
        let writes = self.run_writes(inputs, body, env);
        let mut own: HashSet<SId> = HashSet::new();
        let mut refused: HashSet<usize> = HashSet::new();
        for (k, w) in writes.iter().enumerate() {
            let Some(r) = read.get(&w.t) else { continue };
            let Some(hit) = eff_feeds(w, r) else { continue };
            // a cleanup's constant: its second write is equal, and tells no reader (W-3) — it rests
            if w.cleanup && w.konst.is_some() {
                continue;
            }
            own.insert(w.t);
            refused.insert(k);
            let line0 = self.line;
            if !w.st.span.is_none() {
                self.set_line(self.lines.of(w.st.span) as i64);
            }
            let source = self.syms[w.t].kind == SymKind::Source;
            let tn = self.syms[w.t].name.clone();
            let n = if source || w.refresh { tn.clone() } else { r.via.clone() };
            let msg = if w.refresh {
                format!(
                    "the apply block asks {n} again{} (`refresh {n}`), which its compute half reads ({}): each answer runs the block, which asks again — a loop across instants, and one no check at run time stops (each turn waits for an answer) — ask again from the event that calls for it: a handler, or a timer the block sets (`setInterval(() => {{ refresh {n} }}, …)`)",
                    w.how, r.via
                )
            } else {
                let fix = if source { format!("derive it as an equation, or as `source {tn} = …` (ST-5)") } else { "derive what it holds as an equation".to_string() };
                format!(
                    "the apply block writes {n}{}{}, which its compute half reads ({}{}): a loop across instants — {fix}, or write it from the event that changes the inputs{}{}{}",
                    path_text(&w.path),
                    w.how,
                    r.via,
                    path_text(&hit),
                    w.micro.as_ref().map(|m| format!(". {m}(…) runs what it is given in a microtask, before the page renders again — part of this run: a value that comes from a promise is an async equation, `x = await load(…)` (R-1), not a reaction in an effect")).unwrap_or_default(),
                    if source { self.flush_hint(w, &tn, inputs, env) } else { String::new() },
                    w.given.as_ref().map(|(g, s, i, k)| self.later_hint(g, *s, *i, k.as_deref())).unwrap_or_default()
                )
            };
            // (on the apply's statement that makes the write)
            self.err_on(w.st.span, "EFFECT_WRITES_OWN_SOURCE", "C-3", msg);
            self.set_line(line0);
        }
        let rest: Vec<EffWrite<'a>> = writes.iter().enumerate().filter(|(k, _)| !refused.contains(k)).map(|(_, w)| w.clone()).collect();
        self.effect_graph.push(EffectRec { line, read, writes: rest, all: writes });
        own
    }
    fn osw_note(read: &mut IndexMap<SId, EffRead>, s: SId, via: &str, paths: Vec<Vec<String>>, eq: bool) {
        match read.get_mut(&s) {
            Some(r) => {
                r.paths.extend(paths);
                if !eq {
                    r.eq = false;
                }
            }
            None => {
                read.insert(s, EffRead { via: via.to_string(), paths, eq });
            }
        }
    }
    #[allow(clippy::too_many_arguments)]
    fn osw_use(&self, n: &str, ps: Vec<Vec<String>>, scope: EId, via: &str, depth: usize, read: &mut IndexMap<SId, EffRead>, seen: &mut HashSet<SId>) {
        let Some(s) = self.lookup(scope, n) else { return };
        if depth > 32 {
            return;
        }
        let here = if via.is_empty() { self.syms[s].name.clone() } else { format!("{} → {}", via, self.syms[s].name) };
        // MO-10i: a JS store, by the name it was read through
        if let Some(root) = self.store_root(Some(s)) {
            Self::osw_note(read, root, &here, self.store_paths(s, root, ps), false);
            return;
        }
        match self.syms[s].kind {
            SymKind::Source => Self::osw_note(read, s, &here, ps.clone(), false),
            SymKind::Eq => Self::osw_note(read, s, &here, vec![], true), // (what `refresh` of an equation re-asks)
            _ => {}
        }
        // another name for a path (`q = form.q`, `{ q } = form`): the paths read of it are paths of what it names
        if self.syms[s].kind == SymKind::Eq {
            if let Some((x, xe)) = self.syms[s].expr {
                if let Some((an, ap)) = static_chain(x) {
                    let composed = ps.iter().map(|p| [ap.clone(), p.clone()].concat()).collect();
                    self.osw_use(an, composed, xe, &here, depth + 1, read, seen);
                    return;
                }
            }
        }
        if !seen.insert(s) {
            return;
        }
        if let Some((x, xe)) = self.syms[s].expr {
            self.osw_visit(x, xe, &here, depth + 1, read, seen);
        }
    }
    fn osw_visit(&self, e: &Expr, scope: EId, via: &str, depth: usize, read: &mut IndexMap<SId, EffRead>, seen: &mut HashSet<SId>) {
        let mut uses: IndexMap<String, Vec<Vec<String>>> = IndexMap::new();
        path_reads(e, &HashSet::new(), &mut uses);
        for (n, ps) in uses {
            self.osw_use(&n, ps, scope, via, depth, read, seen);
        }
    }
    /// MO-10i: the JS store a name is, or is a function part of — the result of a call whose declaration hands drafts
    /// (`[board, setBoard] = createStore(…)`: the result is the store, `setBoard` writes it, `board` reads it).
    fn store_root(&self, s: Option<SId>) -> Option<SId> {
        let s = s?;
        let no = |t: SId| matches!(self.syms[t].kind, SymKind::Fn | SymKind::Import);
        if no(s) {
            return None;
        }
        if !self.syms[s].part_drafts.is_empty() {
            return Some(s);
        }
        let (x, xe) = self.syms[s].expr?;
        let o = match &x.k {
            ExprKind::Member { o, .. } | ExprKind::Index { o, .. } => o,
            _ => return None,
        };
        let ExprKind::Id(on) = &o.k else { return None };
        let o = self.lookup(xe, on)?;
        (o != s && !no(o) && !self.syms[o].part_drafts.is_empty()).then_some(o)
    }
    /// C-3 (2026-11-29, N1): the part of a JS store's result that is its state, where the declaration's types say which —
    /// the one part typed as the draft its setter hands out is (`[T, (update: (draft state: T) => …) => void]`: part 0).
    /// A path of a draft is then a path of that part. No such part, or two: the store is compared whole.
    fn state_part(&self, root: SId) -> Option<String> {
        let sy = &self.syms[root];
        let pd = &sy.part_drafts;
        let rt = sy.ret_ty.as_deref()?;
        if pd.is_empty() {
            return None;
        }
        let t = ty_clean(rt);
        // (a tuple item's label, `state: T`, where the item begins with one)
        let unlabel = |x: &str| -> String {
            let b = x.as_bytes();
            let id0 = |c: u8| c.is_ascii_alphabetic() || c == b'_' || c == b'$';
            if b.first().is_some_and(|&c| id0(c)) {
                let mut i = 1;
                while i < b.len() && (id0(b[i]) || b[i].is_ascii_digit()) {
                    i += 1;
                }
                if i < b.len() && b[i] == b'?' {
                    i += 1;
                }
                while i < b.len() && b[i].is_ascii_whitespace() {
                    i += 1;
                }
                if i < b.len() && b[i] == b':' {
                    return x[i + 1..].trim().to_string();
                }
            }
            x.trim().to_string()
        };
        let parts: Vec<(String, String)> = if t.len() >= 2 && t.starts_with('[') && t.ends_with(']') {
            split_top(&t[1..t.len() - 1], ",").iter().enumerate().map(|(i, x)| (i.to_string(), unlabel(x))).collect()
        } else {
            ty_fields(t)?.into_iter().map(|(k, v)| (k, v.trim().to_string())).collect()
        };
        let params = |f: &str| -> Option<Vec<String>> {
            let c = ty_clean(f);
            if !c.starts_with('(') {
                return None;
            }
            let end = crate::parse::closes(c, 0)?;
            Some(
                split_top(&c[1..end - 1], ",")
                    .iter()
                    .map(|p| match p.find(':') {
                        Some(i) => p[i + 1..].trim().to_string(),
                        None => p.trim().to_string(),
                    })
                    .collect(),
            )
        };
        let mut drafts: IndexSet<String> = IndexSet::new();
        for (key, ds) in pd {
            let f = &parts.iter().find(|p| &p.0 == key)?.1;
            let ps = params(f)?;
            for (ai, pps) in ds {
                let cb = params(ps.get(*ai)?)?;
                for pp in pps {
                    drafts.insert(cb.get(*pp)?.clone());
                }
            }
        }
        if drafts.len() != 1 {
            return None;
        }
        let ty = &drafts[0];
        let hits: Vec<&(String, String)> = parts.iter().filter(|p| !pd.iter().any(|(k, _)| k == &p.0) && &p.1 == ty).collect();
        // (2026-11-30, R3-2) …and only where the module writes the state out: a store JavaScript made may hold a getter
        // (`get total() { return this.qty * this.price }`), a field that is every field it reads, under no path the module sees
        (hits.len() == 1 && self.store_lit(root).is_some()).then(|| hits[0].0.clone())
    }
    /// The paths of a store's state that paths `ps` of `s` — the store's result, or a part of it — read.
    fn store_paths(&self, s: SId, root: SId, ps: Vec<Vec<String>>) -> Vec<Vec<String>> {
        let Some(k) = self.state_part(root) else { return vec![vec![]] };
        if s == root {
            // another part may be computed from the state: the whole of it
            return ps.into_iter().map(|p| if p.first() == Some(&k) { self.store_cut(root, p[1..].to_vec()) } else { vec![] }).collect();
        }
        let key = self.syms[s].expr.and_then(|(x, _)| match &x.k {
            ExprKind::Member { p, .. } => Some(p.clone()),
            ExprKind::Index { i, .. } => lit_key(i),
            _ => None,
        });
        if key.as_ref() == Some(&k) { ps.into_iter().map(|p| self.store_cut(root, p)).collect() } else { vec![vec![]] }
    }
    /// C-3 (2026-11-29): the writes an apply block's run makes, each placed on the apply's own statement that makes it — its
    /// statements' writes, and what those statements run now: an action of this module they call (and what it calls), a
    /// closure they call (a local bound to one, or one called where it is written), and a function part of a JS store
    /// (MO-10i), which writes the store. A closure made and not called here runs later, and its writes are not the run's.
    /// *The second review's N4 (2026-11-29).* A closure is called under whatever names it: a second local (`let g = f;
    /// g()`), a field of a record or an item of a list written there (`o.f()`, `[f][0]()`), a parameter of a closure the
    /// block calls (`run(() => { … })`). A function given to one of an Array's own methods that call what they are given
    /// while they run (`forEach`, `map`, `some`, … — JavaScript's closed list, not a library's contract) runs now; the
    /// callback a store's setter is given too. `refresh x` asks `x` again. Each write has its path (N1), and a write of a
    /// primitive constant says which (`konst`): C-3b reads it.
    fn run_writes(&self, inputs: &'a [Expr], body: &'a [Stmt], env: EId) -> Vec<EffWrite<'a>> {
        let mut dispatched = IndexMap::new();
        for st in body {
            rw_scan(Node::S(st), &mut dispatched);
        }
        let mut w = RunWrites { out: vec![], followed: HashSet::new(), dispatched, inputs, in_env: env };
        self.rw_stmts(&mut w, body, env, &Default::default(), None, true);
        w.out
    }
    fn rw_via(how: &str, call: &str) -> String {
        if how.is_empty() { format!(" through {call}") } else { format!("{how} → {call}") }
    }
    fn rw_push(w: &mut RunWrites<'a>, t: SId, path: Vec<String>, konst: Option<String>, refresh: bool, at: &RwAt<'a>, how: Option<String>) {
        w.out.push(EffWrite { t, st: at.st, how: how.unwrap_or_else(|| at.how.clone()), path, konst, refresh, cleanup: at.cleanup, given: at.given.clone(), micro: at.micro.clone() });
    }
    fn rw_stmts(&self, w: &mut RunWrites<'a>, ss: &'a [Stmt], scope: EId, locals0: &RwLocals<'a>, top: Option<&RwAt<'a>>, apply: bool) {
        let locals: RwLocals<'a> = std::rc::Rc::new(RefCell::new(locals0.borrow().clone()));
        let block = |l: &RwLocals<'a>, n: Option<&String>| -> RwLocals<'a> {
            let mut m = l.borrow().clone();
            if let Some(n) = n {
                m.insert(n.clone(), None);
            }
            std::rc::Rc::new(RefCell::new(m))
        };
        for st in ss {
            let at: RwAt<'a> = match top {
                Some(t) => RwAt { lazy: false, ..t.clone() },
                None => RwAt { st, how: String::new(), cleanup: false, lazy: false, given: None, micro: None },
            };
            match &st.k {
                StmtKind::Write { target, e } | StmtKind::Optimistic { target, e } => {
                    for p in &target.path {
                        if let PathSeg::Expr(x) = p {
                            self.rw_val(w, x, scope, &locals, &at);
                        }
                    }
                    self.rw_val(w, e, scope, &locals, &at);
                    if !target.is_ctx() && !locals.borrow().contains_key(&target.name) {
                        if let Some(t) = self.lookup(scope, &target.name).filter(|&t| target.path.is_empty() || self.held_whole(t).is_none()) {
                            let (path, whole) = static_path(&target.path);
                            let konst = if whole && matches!(st.k, StmtKind::Write { .. }) { konst_of(e) } else { None };
                            Self::rw_push(w, t, path, konst, false, &at, None);
                        }
                    }
                }
                StmtKind::Refresh(name) => {
                    if !locals.borrow().contains_key(name) {
                        if let Some(t) = self.lookup(scope, name) {
                            Self::rw_push(w, t, vec![], None, true, &at, None);
                        }
                    }
                }
                StmtKind::Let { name, e, .. } => {
                    // a closure, a record or a list written out is not run by being bound
                    let h: Option<RwHeld<'a>> = match &e.k {
                        ExprKind::Fn { .. } => Some(RwHeld { f: Some(e), lit: None, scope, locals: locals.clone() }),
                        ExprKind::Rec(_) | ExprKind::Arr(_) => {
                            self.rw_made(w, e, scope, &locals, &at);
                            Some(RwHeld { f: None, lit: Some(e), scope, locals: locals.clone() })
                        }
                        ExprKind::Id(n) => locals.borrow().get(n).cloned().flatten(),
                        _ => None,
                    };
                    if h.is_none() {
                        self.rw_val(w, e, scope, &locals, &at);
                    }
                    locals.borrow_mut().insert(name.clone(), h);
                }
                StmtKind::Expr(e) | StmtKind::Throw(e) => self.rw_val(w, e, scope, &locals, &at),
                StmtKind::Return(e) => {
                    let Some(e) = e else { continue };
                    // what the apply answers is its cleanup: run before the next run, for the same change — a part of every run but the first
                    if apply {
                        self.rw_answered(w, e, scope, &locals, &at);
                    } else {
                        self.rw_val(w, e, scope, &locals, &RwAt { lazy: top.is_some_and(|t| t.lazy), ..at.clone() });
                    }
                }
                StmtKind::Sif { c, t, f } => {
                    self.rw_val(w, c, scope, &locals, &at);
                    self.rw_stmts(w, t, scope, &locals, top, apply);
                    self.rw_stmts(w, f, scope, &locals, top, apply);
                }
                StmtKind::For { name, e, body } => {
                    self.rw_val(w, e, scope, &locals, &at);
                    self.rw_stmts(w, body, scope, &block(&locals, Some(name)), top, apply);
                }
                StmtKind::Try { body, catch_name, handler, fin, .. } => {
                    self.rw_stmts(w, body, scope, &locals, top, apply);
                    if let Some(h) = handler {
                        match catch_name {
                            Some(c) => self.rw_stmts(w, h, scope, &block(&locals, Some(c)), top, apply),
                            None => self.rw_stmts(w, h, scope, &locals, top, apply),
                        }
                    }
                    if let Some(f) = fin {
                        self.rw_stmts(w, f, scope, &locals, top, apply);
                    }
                }
                StmtKind::Action(body) => self.rw_stmts(w, body, scope, &locals, top, apply),
                StmtKind::Affects(_) => {}
            }
        }
    }
    fn rw_parts(l: &'a Expr) -> Vec<&'a Expr> {
        match &l.k {
            ExprKind::Rec(fields) => fields
                .iter()
                .map(|f| match f {
                    Field::Kv { v, .. } => v,
                    Field::Spread(s) => s,
                })
                .collect(),
            ExprKind::Arr(items) => items.iter().collect(),
            _ => vec![],
        }
    }
    /// A record or a list written out and bound to a local: what is not a closure in it is computed now.
    fn rw_made(&self, w: &mut RunWrites<'a>, l: &'a Expr, scope: EId, locals: &RwLocals<'a>, at: &RwAt<'a>) {
        for x in Self::rw_parts(l) {
            match &x.k {
                ExprKind::Fn { .. } => {}
                ExprKind::Rec(_) | ExprKind::Arr(_) => self.rw_made(w, x, scope, locals, at),
                _ => self.rw_val(w, x, scope, locals, at),
            }
        }
    }
    /// …and where the whole of it goes somewhere, every closure written in it runs.
    fn rw_whole(&self, w: &mut RunWrites<'a>, l: &'a Expr, scope: EId, locals: &RwLocals<'a>, at: &RwAt<'a>) {
        if !w.followed.insert(BusyKey::Lit(l.id())) {
            return;
        }
        for x in Self::rw_parts(l) {
            match &x.k {
                ExprKind::Fn { .. } => self.rw_run(w, x, scope, locals, at, "a closure it keeps there"),
                ExprKind::Rec(_) | ExprKind::Arr(_) => self.rw_whole(w, x, scope, locals, at),
                _ => {}
            }
        }
    }
    /// What a path of fields and items written with names and literal keys reaches in a local's record or list: what is
    /// written there (None: a key that is not written out), and the local.
    fn rw_reached(&self, e: &'a Expr, locals: &RwLocals<'a>) -> Option<(Option<&'a Expr>, RwHeld<'a>)> {
        match &e.k {
            ExprKind::Id(n) => {
                let h = locals.borrow().get(n).cloned().flatten()?;
                let l = h.lit?;
                Some((Some(l), h))
            }
            ExprKind::Member { o, .. } | ExprKind::Index { o, .. } => {
                let (x, h) = self.rw_reached(o, locals)?;
                let k = match &e.k {
                    ExprKind::Member { p, .. } => Some(p.clone()),
                    ExprKind::Index { i, .. } => lit_key(i),
                    _ => None,
                };
                let found = match (x.map(|x| &x.k), k) {
                    (Some(ExprKind::Rec(fields)), Some(k)) => rec_field(fields, &k),
                    (Some(ExprKind::Arr(items)), Some(k)) if !k.is_empty() && k.bytes().all(|c| c.is_ascii_digit()) => k.parse::<usize>().ok().filter(|n| !items.iter().take(n + 1).any(|y| matches!(y.k, ExprKind::Spread(_)))).and_then(|n| items.get(n)),
                    _ => None,
                };
                Some((found, h))
            }
            _ => None,
        }
    }
    /// The apply's answer: a closure written there, or named, is the cleanup (the arms of a choice too); anything else is
    /// computed now — a call's result is what the callee made (`return every(ms, () => { … })`).
    fn rw_answered(&self, w: &mut RunWrites<'a>, e: &'a Expr, scope: EId, locals: &RwLocals<'a>, at: &RwAt<'a>) {
        match &e.k {
            ExprKind::Fn { .. } => self.rw_run(w, e, scope, locals, &RwAt { cleanup: true, lazy: false, ..at.clone() }, "its cleanup"),
            ExprKind::Id(n) => self.rw_named(w, n, scope, locals, &RwAt { st: at.st, how: Self::rw_via(&at.how, "its cleanup"), cleanup: true, lazy: false, given: at.given.clone(), micro: at.micro.clone() }, false),
            ExprKind::If { c, t, f } => {
                self.rw_val(w, c, scope, locals, at);
                self.rw_answered(w, t, scope, locals, at);
                self.rw_answered(w, f, scope, locals, at);
            }
            ExprKind::Bin { op, l, r } if matches!(op.as_str(), "??" | "||" | "&&") => {
                if op == "&&" {
                    self.rw_val(w, l, scope, locals, at);
                } else {
                    self.rw_answered(w, l, scope, locals, at);
                }
                self.rw_answered(w, r, scope, locals, at);
            }
            _ => self.rw_val(w, e, scope, locals, at),
        }
    }
    /// A closure runs: its statements, or what it answers (a function it answers runs too — nothing says it is kept —
    /// unless the answer is what is handed on, `lazy`).
    fn rw_run(&self, w: &mut RunWrites<'a>, fx: &'a Expr, scope: EId, locals: &RwLocals<'a>, at: &RwAt<'a>, call: &str) {
        let ExprKind::Fn { params, body, stmts, .. } = &fx.k else { return };
        if !w.followed.insert(BusyKey::Fn(fx.id())) {
            return;
        }
        let mut m = locals.borrow().clone();
        for p in params {
            m.insert(p.clone(), None);
        }
        let l: RwLocals<'a> = std::rc::Rc::new(RefCell::new(m));
        let inner = RwAt { st: at.st, how: Self::rw_via(&at.how, call), cleanup: at.cleanup, lazy: at.lazy, given: at.given.clone(), micro: at.micro.clone() };
        match stmts {
            Some(ss) => self.rw_stmts(w, ss, scope, &l, Some(&inner), false),
            None => self.rw_val(w, body, scope, &l, &inner),
        }
    }
    /// What a name runs, named anywhere that is not proven later: a local's closure, an action of the module (its body),
    /// a name of the block bound to a closure or to what holds one (its expression, read once).
    fn rw_named(&self, w: &mut RunWrites<'a>, name: &str, scope: EId, locals: &RwLocals<'a>, at: &RwAt<'a>, callee: bool) {
        let local = locals.borrow().get(name).cloned();
        if let Some(h) = local {
            if let Some(h) = h {
                if let Some(f) = h.f {
                    self.rw_run(w, f, h.scope, &h.locals, at, &format!("{name}()"));
                } else if let Some(l) = h.lit {
                    self.rw_whole(w, l, h.scope, &h.locals, at);
                }
            }
            return;
        }
        let Some(s) = self.lookup(scope, name) else { return };
        if w.followed.contains(&BusyKey::Sym(s)) {
            return;
        }
        let sy = &self.syms[s];
        if sy.kind == SymKind::Action {
            if let (Some(Decl::Action { params, body, .. }), Some(denv)) = (sy.action_decl, sy.decl_env) {
                w.followed.insert(BusyKey::Sym(s));
                let l: RwLocals<'a> = std::rc::Rc::new(RefCell::new(params.iter().map(|p| (p.clone(), None)).collect()));
                self.rw_stmts(w, body, denv, &l, Some(&RwAt { st: at.st, how: Self::rw_via(&at.how, &format!("{name}(…)")), cleanup: at.cleanup, lazy: false, given: at.given.clone(), micro: at.micro.clone() }), false);
                return;
            }
        }
        if matches!(sy.kind, SymKind::Eq | SymKind::Value) && sy.foreign.is_none() && !sy.js_draft {
            if let Some((v, venv)) = sy.val {
                w.followed.insert(BusyKey::Sym(s));
                let how = Self::rw_via(&at.how, &if callee { format!("{name}()") } else { name.to_string() });
                self.rw_val(w, v, venv, &Default::default(), &RwAt { st: at.st, how, cleanup: at.cleanup, lazy: false, given: at.given.clone(), micro: at.micro.clone() });
            }
        }
    }
    /// C-3 (2026-11-30, the fourth review's N4-4): the way through, where the loop was counted through a callback given to a
    /// JS fn that no declaration says calls it later — the word, and where it is written for this import.
    /// `ref/src/check.ts` `laterHint`.
    /// C-3 (2026-12-01, the sixth review's a07): an input written back where a promise answers — in its reaction, or by an
    /// action the apply calls — is a flush (a queue sent and cleared): the spelling that works is the action, called from
    /// the event that changes the input and from an effect on the other inputs. `ref/src/check.ts` `flushHint`.
    fn flush_hint(&self, w: &EffWrite<'a>, src: &str, inputs: &'a [Expr], env: EId) -> String {
        let others: Vec<String> = inputs.iter().map(show).filter(|t| t != src && !t.starts_with(&format!("{src}.")) && !t.starts_with(&format!("{src}["))).collect();
        let on = if others.is_empty() { String::new() } else { format!(" and from an effect on the other inputs, `effect ({}) {{ if ($0) {{ ACT() }} }}`", others.join(", ")) };
        let act = w.how.strip_prefix(" through ").and_then(|h| h.split_once("(…)")).map(|(n, _)| n).filter(|n| !n.is_empty() && n.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '$')).filter(|n| self.lookup(env, n).is_some_and(|s| self.syms[s].kind == SymKind::Action));
        match (act, &w.micro) {
            (Some(a), _) => format!(". {a} writes {src}: call {a}() from the event that changes {src} (the handler that adds to it){}, not from an effect that reads {src}", on.replace("ACT", a)),
            (None, Some(_)) => format!(". Where what the promise answers is written back into {src} (a queue sent and cleared), the work is an action that awaits it and reads {src} itself (`action send() {{ let r = await …; {src} := … }}`), called from the event that changes {src}{}, not from an effect that reads {src}", on.replace("ACT", "send")),
            _ => String::new(),
        }
    }
    fn later_hint(&self, n: &str, s: SId, i: usize, field: Option<&str>) -> String {
        let own = " — JavaScript's own timers, listeners and observers are the language's built-ins, whose callbacks are known to run later (`setTimeout`, `requestAnimationFrame`, `el.addEventListener`, `new IntersectionObserver`: 10 SV-7a)";
        // (2026-12-01, the fifth review's N5-3, N5-5) a microtask is not "later": what follows an `await`, a promise's reaction
        // and queueMicrotask run before the page renders again; and the row offered is the parameter as the declaration writes it
        let what = if field.is_some() { "that field" } else { "that parameter" };
        let head = format!(". If {n}(…) calls it in a later task — a timer, a listener, a frame; not in a promise's reaction or after an `await`, which run before the page renders again — {what} is `handler` (09 MO-10g)");
        format!("{head}{}{own}", self.handler_spelling(n, s, i, field))
    }
    /// N7-3 (2026-12-02, the seventh review's b04): a parameter of a callback written in a field of a declared fn's options
    /// record, written through — the field as its row would say that the library gives it its draft (`patch: handler (draft
    /// draft: S, msg: T) => void`), and where that is written. `ref/src/check.ts` `draftFieldHint`.
    fn draft_field_hint(&self, t: SId, pname: &str) -> Option<String> {
        let (n, s, i, k, params) = self.field_closures.get(&self.syms[t].of_fn?)?.clone();
        let j = params.iter().position(|p| p == pname)?;
        let sy = &self.syms[s];
        let (rp, rt) = sy.row_params.get(i).cloned()?;
        let ft = field_ty(rt.as_deref()?, &k)?;
        let ft = ft.strip_prefix("handler ").map(|x| x.trim_start().to_string()).unwrap_or(ft);
        let inner = crate::parse::fn_params_text_pub(&ft)?;
        let ps: Vec<String> = split_top(&inner, ",").iter().map(|x| js_trim(x).to_string()).collect();
        if j >= ps.len() {
            return None;
        }
        let rest = &ft[ft.find("=>")?..];
        let marked: Vec<String> = ps.iter().enumerate().map(|(q, x)| if q == j && !x.starts_with("draft ") { format!("draft {x}") } else { x.clone() }).collect();
        let field = format!("{k}: handler ({}) {rest}", marked.join(", "));
        let at = match (&sy.generated, &sy.extended) {
            (Some(g), _) | (None, Some(g)) => format!(" in its row, written whole in rx-types/{g}.d.rx (an `extend` row states no type) as the draft has it but for that field"),
            _ => format!(", in the record of {n}'s row"),
        };
        Some(format!(" — {pname} is a parameter of the callback written at `{k}`, given to {n}(…): a field of it is written only when the library declares it a draft (MO-10i), `{field}` ({rp}'s field){at}; `handler` there says the library calls it later, from an event (MO-10g)"))
    }
    /// MO-10g: where the word `handler` is written for a parameter of a declared fn, or for a field of its options record
    /// (N7-1): the row a person wrote, an `extend` row over a draft, or the command that drafts a declaration.
    /// `ref/src/check.ts` `handlerSpelling`.
    fn handler_spelling(&self, n: &str, s: SId, i: usize, field: Option<&str>) -> String {
        let what = if field.is_some() { "that field" } else { "that parameter" };
        let sy = &self.syms[s];
        let p = sy.row_params.get(i);
        if let Some(from) = &sy.undeclared {
            let out = if from.starts_with('.') { format!("{}.d.rx", JS_EXT.replace(from, "")) } else { format!("rx-types/{from}.d.rx") };
            return format!(": {from} has no declaration — `npx rx-declare {from} --out {out}` proves the word from the code (09 MO-8v); where it cannot, mark {what} in the row it writes");
        }
        let pname = p.map_or("…", |p| p.0.as_str());
        // (N8-3: the row by its export's name and kind, as the import writes it — a default import's row is `default`)
        let ename = sy.import_as.as_ref().map_or(n, |x| x.0.as_str());
        let kind = if sy.ctor_row { "class" } else { "fn" };
        // N8-2 (2026-12-03): a field the record does not name, of a record with an index signature, is the index
        // signature's — the word goes there, for every key (`[keybinding: string]: handler`)
        let keyed = match (p, field) {
            (Some((_, Some(ty))), Some(k)) if field_ty(ty, k).is_none() => index_sig(ty),
            _ => None,
        };
        let at_field = |k: &str| match &keyed {
            Some((key, _)) => format!("{pname}: {{ {key}: handler }}"),
            None => format!("{pname}: {{ {k}: handler }}"),
        };
        if let Some(g) = &sy.extended {
            // MO-8y: the row is extended in the project's declaration, which states no type — the word goes in that row
            let at = match field {
                Some(k) => at_field(k),
                None => format!("{pname}: handler"),
            };
            return format!(": say so in its `extend` row, in rx-types/{g}.d.rx — `({at})` after `extend {kind} {ename}` (09 MO-8y)");
        }
        if let Some(g) = &sy.generated {
            let at = match field {
                Some(k) => at_field(k),
                None => format!("{pname}: handler"),
            };
            return format!(", which the draft of {g} could not prove: say so over the draft, in rx-types/{g}.d.rx, `extend {kind} {ename}({at})` (09 MO-8y)");
        }
        // MO-15c (2026-12-01): a declaration under node_modules — the package's own, or a shared one (@rx-types) — is not
        // the program's to edit: the word is said over it, in the project's declaration, as over a draft (MO-8y; the io
        // message does the same)
        if let (Some(file), Some((_, _, from))) = (&sy.declared_in, &sy.import_as) {
            if file.contains("node_modules/") && !from.starts_with('.') {
                let at = match field {
                    Some(k) => at_field(k),
                    None => format!("{pname}: handler"),
                };
                let shown = file.rsplit("node_modules/").next().unwrap_or(file);
                return format!(": its declaration, {shown}, does not say so — say so over it, in rx-types/{from}.d.rx, `extend {kind} {ename}({at})` (09 MO-8y)");
            }
        }
        // (N8-3, 2026-12-03: the row's file, as the import names its folder — the place a paste goes)
        let row_of = match (&sy.declared_in, &sy.import_as) {
            (Some(file), Some((_, _, from))) => {
                let base = file.rsplit('/').next().unwrap_or(file);
                let shown = match from.rfind('/') {
                    Some(i) if from.starts_with('.') => format!("{}/{base}", &from[..i]),
                    _ if file.contains("node_modules/") => file.rsplit("node_modules/").next().unwrap_or(file).to_string(),
                    _ => file.rsplit_once("rx-types/").map_or(base.to_string(), |(_, r)| format!("rx-types/{r}")),
                };
                format!("{n}'s row, in {shown}")
            }
            _ => format!("{n}'s row"),
        };
        // N8-3: a row that takes the rest (`...args: any[]`, as a row written by hand starts) says nothing of a callback:
        // the callback's parameter is written before the rest, at its place
        if let Some(r) = sy.row_params.iter().position(|(n, _)| n.starts_with("...")).filter(|&r| field.is_none() && i >= r) {
            let (rest, rty) = &sy.row_params[r];
            let pad: String = (r..i).map(|k| format!("a{k}: any, ")).collect();
            return format!(": its declaration says so — {n}'s row takes the rest, `{rest}: {}`, which says nothing of a callback: the callback's parameter is written before it, `{pad}callback: handler (...args: any[]) => unknown`, before `{rest}` in {row_of}", rty.as_deref().unwrap_or("any[]"));
        }
        // R9-2 (2026-12-04, the corpus property, compiler/test/corpus.mjs): the place the word goes, as the row writes it —
        // the head of the parameter or of the field (`onIdle?:`, a field a caller may leave out), in the parameter that holds
        // it — and the whole of it after. It printed the field as `onIdle: handler (…)` with its types' names expanded
        // (`import("…").ItemType` for `ItemType`): no text of the row, and a field of the same name in the result was taken
        let q = if sy.row_opts.get(i).copied().unwrap_or(false) { "?" } else { "" };
        match (p, field) {
            (Some((name, Some(ty))), None) => format!(": its declaration says so — write `handler` after `{name}{q}:` in {row_of} (`{name}{q}: handler {ty}`)"),
            (Some((pn, Some(ty))), Some(k)) => match (field_ty(ty, k), &keyed) {
                (Some(ft), _) => {
                    let head = field_head(ty, k).unwrap_or_else(|| k.to_string());
                    format!(": its declaration says so — write `handler` after `{head}:` in the record of {pn}, in {row_of} (`{head}: handler {ft}`)")
                }
                (None, Some((key, kt))) => format!(": its declaration says so — write `handler` after `{key}:` in the record of {pn}, in {row_of}: its index signature, the word of every field the record does not name (`{key}: handler {kt}`)"),
                (None, None) => format!(": its declaration says so, the field `{k}` written `handler` in {row_of}"),
            },
            _ => format!(": its declaration says so, {what} written `handler`"),
        }
    }
    /// The argument positions of a call that its declaration says run later: a parameter marked `handler`, a field of an
    /// options record that is one (MO-10g). What the language's `onSettled` and `onFlush` are given is `Settles`
    /// (2026-11-30, the fourth review's N4-1): after this run, within the same flush — part of the run, as the cleanup is.
    /// `ref/src/check.ts` `later`.
    fn rw_later(&self, w: &RunWrites<'a>, f: &'a Expr, args: &'a [Expr], scope: EId, locals: &RwLocals<'a>, i: usize) -> RwWhen {
        // the platform's (2026-11-30, the fourth review's N4-4): a listener (later), a promise's reaction (settles)
        if let ExprKind::Member { o, p, .. } = &f.k {
            if p == "addEventListener" {
                // N5-2 (2026-12-01): a listener runs later where what it is added to is one of the platform's targets (the
                // type written or declared for it says so), and nothing in this apply dispatches its event at once
                if i != 1 {
                    return RwWhen::Now;
                }
                let ty = self.rw_written_ty(w, o, scope, locals);
                let ty_ = match args.first().map(|a| &a.k) {
                    Some(ExprKind::Lit(Lit::Str(t))) => Some(t.as_str()),
                    _ => None,
                };
                let by = w.dispatched.get("").or_else(|| match ty_ {
                    Some(t) => w.dispatched.get(t),
                    None => w.dispatched.values().next(),
                });
                let given = format!("the listener given to {}(…)", show(f));
                return match (by, ty) {
                    (Some(by), _) => RwWhen::NowBecause(format!("{given}, which {by} runs at once, in the same apply")),
                    (None, None) => RwWhen::NowBecause(format!("{given}: nothing says {} is one of the platform's EventTargets (a DOM node, the window, a socket, …), whose events come later, and a JavaScript object's own addEventListener may call the listener at once — where it is one, a type written on it says so (`source el: HTMLElement | null`, a declaration's `(): Document`){}", show(o), self.undeclared_root(o, scope, locals))),
                    (None, Some(t)) if !platform_target(&t) => RwWhen::NowBecause(format!("{given}: {} is `{}`, not one of the platform's EventTargets (whose events come later) — its own addEventListener may call the listener at once", show(o), t.trim())),
                    _ => RwWhen::Later,
                };
            }
            return match platform_method(p, i) {
                Some(true) => RwWhen::Later,
                Some(false) => RwWhen::Settles,
                None => RwWhen::Now,
            };
        }
        let ExprKind::Id(n) = &f.k else { return RwWhen::Now };
        if locals.borrow().contains_key(n) {
            return RwWhen::Now;
        }
        let Some(s) = self.lookup(scope, n) else {
            if matches!(self.lang(scope, n), Some(Lang::OnSettled | Lang::OnFlush)) {
                return RwWhen::Settles;
            }
            // a timer, a frame or idle callback, an observer (10 SV-7a): what the table says of each argument
            return match builtin(n, false) {
                Some(b) if b.later.contains(&i) => RwWhen::Later,
                Some(b) if b.settles.contains(&i) => RwWhen::Settles,
                _ => RwWhen::Now,
            };
        };
        let cb = self.syms[s].cbs.get(i).and_then(|c| c.as_ref());
        if cb.is_none() {
            return RwWhen::Now;
        }
        // N6-1 (2026-12-01): a callback a declaration says runs later (`handler`, `listener(…)`) is part of the run where
        // the apply dispatches an event at once — a listener of any target may be what it was given to (the window's, the
        // document's: an event bubbles to them), and the declaration does not say which type, unless `listener(t, type)`
        // names the parameter that does
        let listen = self.syms[s].listens.iter().find(|l| l.0 == i && l.1.is_none()).map(|l| (l.2, l.3));
        let ty_ = listen.and_then(|(_, k)| k).and_then(|k| match args.get(k).map(|a| &a.k) {
            Some(ExprKind::Lit(Lit::Str(t))) => Some(t.as_str()),
            _ => None,
        });
        let by = w.dispatched.get("").or_else(|| match ty_ {
            Some(t) => w.dispatched.get(t),
            None => w.dispatched.values().next(),
        });
        let word = if listen.is_some() { "listener" } else { "handler" };
        let given = format!("the callback given to {}(…), which its declaration says runs later (`{word}`)", show(f));
        if let Some(by) = by {
            return RwWhen::NowBecause(format!("{given}: {by} runs the listeners of its event at once, in the same apply — and it may be one of them"));
        }
        // …and a listener the fn adds to what a parameter is given is later only where that is one of the platform's targets
        if let Some((j, _)) = listen {
            let Some(t) = args.get(j) else { return RwWhen::Now };
            let target = origins::unspread(t);
            match self.rw_written_ty(w, target, scope, locals) {
                None => return RwWhen::NowBecause(format!("{given}, a listener {} adds to {}: nothing says {} is one of the platform's EventTargets (a DOM node, the window, a socket, …), whose events come later, and a JavaScript object's own addEventListener may call the listener at once — where it is one, a type written on it says so (`source el: HTMLElement | null`, a declaration's `(): Document`){}", show(f), show(target), show(target), self.undeclared_root(target, scope, locals))),
                Some(ty) if !platform_target(&ty) => return RwWhen::NowBecause(format!("{given}, a listener {} adds to {}: that is `{}`, not one of the platform's EventTargets (whose events come later) — its own addEventListener may call the listener at once", show(f), show(target), ty.trim())),
                _ => {}
            }
        }
        match cb {
            Some((true, _)) => RwWhen::Later,
            // …a field's listener, where what its target is given is one of the platform's (a field that is not later is
            // part of the run)
            Some((false, fields)) => RwWhen::Fields(
                fields
                    .iter()
                    .filter(|fd| match self.syms[s].listens.iter().find(|l| l.0 == i && l.1.as_deref() == Some(fd.as_str())) {
                        None => true,
                        Some(l) => args.get(l.2).map(origins::unspread).and_then(|t| self.rw_written_ty(w, t, scope, locals)).is_some_and(|ty| platform_target(&ty)),
                    })
                    .cloned()
                    .collect(),
            ),
            None => RwWhen::Now,
        }
    }
    /// N6-8 (2026-12-01, the sixth review's F3): where what a listener is added to comes from a JS module with no `.d.rx`
    /// (`doc().addEventListener(…)`, `doc` typed by a `.d.ts`), the command that drafts one — a `.d.ts` is TypeScript's, and
    /// the checker reads none.
    fn undeclared_root(&self, e: &Expr, scope: EId, locals: &RwLocals<'a>) -> String {
        let mut r = e;
        while let ExprKind::Member { o, .. } | ExprKind::Index { o, .. } | ExprKind::Call { f: o, .. } = &r.k {
            r = o;
        }
        let ExprKind::Id(n) = &r.k else { return String::new() };
        if locals.borrow().contains_key(n) {
            return String::new();
        }
        match self.lookup(scope, n).and_then(|s| self.syms[s].undeclared.clone()) {
            Some(from) => {
                let out = if from.starts_with('.') { format!("{}.d.rx", JS_EXT.replace(&from, "")) } else { format!("rx-types/{from}.d.rx") };
                format!(". {n} is imported from {from}, which has no `.d.rx` — a `.d.ts` beside it is TypeScript's, which the checker does not read: `npx rx-declare {from} --out {out}` drafts one, with the type the module answers")
            }
            None => String::new(),
        }
    }
    /// N6-8 (2026-12-01): the type written for what `e` names in a run — `$n` is the n-th input's (the effect's own
    /// names are read where the apply is declared).
    fn rw_written_ty(&self, w: &RunWrites<'a>, e: &'a Expr, scope: EId, locals: &RwLocals<'a>) -> Option<String> {
        let mut r = e;
        let mut path: Vec<TStep> = vec![];
        loop {
            match &r.k {
                ExprKind::Member { o, p, .. } => {
                    path.push(TStep::Field(p.clone()));
                    r = o;
                }
                ExprKind::Index { o, .. } => {
                    path.push(TStep::Elem);
                    r = o;
                }
                _ => break,
            }
        }
        if let ExprKind::Id(n) = &r.k {
            if let Some(k) = n.strip_prefix('$').and_then(|k| k.parse::<usize>().ok()) {
                if !locals.borrow().contains_key(n) && self.lookup(scope, n).is_none() {
                    let mut t = self.written_ty(w.inputs.get(k)?, w.in_env, 0)?;
                    for st in path.iter().rev() {
                        t = ty_step(&self.opts.types.get(t.trim()).cloned().unwrap_or(t), st)?;
                    }
                    return Some(t);
                }
            }
        }
        self.written_ty(e, scope, 0)
    }
    /// MO-10i: a store's setter writes the store, at the paths its callback writes of the draft.
    #[allow(clippy::too_many_arguments)]
    fn rw_setter(&self, w: &mut RunWrites<'a>, r: SId, drafts: &[(usize, Vec<usize>)], args: &'a [Expr], scope: EId, locals: &RwLocals<'a>, at: &RwAt<'a>, how: &str, call: &str) {
        let resolve = |a: &'a Expr| -> Option<&'a Expr> {
            match &a.k {
                ExprKind::Fn { .. } => Some(a),
                ExprKind::Id(n) => match locals.borrow().get(n) {
                    Some(h) => h.as_ref().and_then(|h| h.f),
                    None => self.lookup(scope, n).and_then(|s| self.syms[s].val).map(|v| v.0).filter(|v| matches!(v.k, ExprKind::Fn { .. })),
                },
                _ => None,
            }
        };
        let may = |n: &str| !locals.borrow().contains_key(n) && self.may_change(self.lookup(scope, n));
        for (path, konst) in self.draft_writes(args, drafts, r, &resolve, &may) {
            Self::rw_push(w, r, path, konst, false, at, Some(Self::rw_via(how, call)));
        }
    }
    /// MO-10i, C-3: a JS fn that may change what it is given — io, or declared with a `draft` parameter; a fn or a closure
    /// of the module. A `pure` import has no draft parameter, and the language's own functions change nothing.
    fn may_change(&self, s: Option<SId>) -> bool {
        s.is_some_and(|s| if self.syms[s].kind == SymKind::Import { self.syms[s].io || !self.syms[s].draft_args.is_empty() } else { true })
    }
    /// C-3 (2026-11-29, N1): what a call of a store's setter writes of the store's state — the paths its callback writes of
    /// the draft it is handed (`draft_writes_of`). The whole of it where the declaration does not say which part the draft
    /// is (`state_part`), or the callback is not one the checker can read.
    fn draft_writes(&self, args: &'a [Expr], drafts: &[(usize, Vec<usize>)], root: SId, resolve: &dyn Fn(&'a Expr) -> Option<&'a Expr>, may_change: &dyn Fn(&str) -> bool) -> Vec<(Vec<String>, Option<String>)> {
        let whole = || vec![(vec![], None)];
        if self.state_part(root).is_none() {
            return whole();
        }
        let mut out: Vec<(Vec<String>, Option<String>)> = vec![];
        for (ai, pps) in drafts {
            let Some(a) = args.get(*ai) else { continue };
            let Some(f) = resolve(a) else { return whole() };
            let ExprKind::Fn { params, .. } = &f.k else { return whole() };
            for pp in pps {
                let Some(d) = params.get(*pp) else { continue };
                match draft_writes_of(f, d, may_change) {
                    Some(ws) => out.extend(ws),
                    None => return whole(),
                }
            }
        }
        // (2026-11-30, R3-2) a path as far as the state is written out where the store is made
        out.into_iter()
            .map(|(path, konst)| {
                let n = path.len();
                let p = self.store_cut(root, path);
                if p.len() == n { (p, konst) } else { (p, None) }
            })
            .collect()
    }
    /// An expression's value is made: every function it mentions runs now, unless it is where a declaration says it runs
    /// later (`at.lazy`: this value itself is handed there — a function it is, is not run; what computing it calls is).
    fn rw_val(&self, w: &mut RunWrites<'a>, e: &'a Expr, scope: EId, locals: &RwLocals<'a>, at: &RwAt<'a>) {
        let now = RwAt { lazy: false, ..at.clone() };
        let kids = |w: &mut RunWrites<'a>| {
            for c in children(Node::E(e), false) {
                if let Node::E(x) = c {
                    self.rw_val(w, x, scope, locals, &now);
                }
            }
        };
        match &e.k {
            ExprKind::ServerFn { .. } | ExprKind::Draft { .. } | ExprKind::Lit(_) | ExprKind::StyleMap { .. } => {}
            ExprKind::Fn { .. } => {
                if !at.lazy {
                    self.rw_run(w, e, scope, locals, at, "a closure it makes there");
                }
            }
            // (R9-2, 2026-12-04: a list handed where it is called later — its callbacks are, and making the list calls none)
            ExprKind::Arr(items) if at.lazy => {
                for x in items {
                    self.rw_val(w, origins::unspread(x), scope, locals, at);
                }
            }
            ExprKind::Id(n) => {
                if !at.lazy {
                    self.rw_named(w, n, scope, locals, at, false);
                }
            }
            ExprKind::If { c, t, f } => {
                self.rw_val(w, c, scope, locals, &now);
                self.rw_val(w, t, scope, locals, at);
                self.rw_val(w, f, scope, locals, at);
            }
            ExprKind::Bin { op, l, r } => {
                if matches!(op.as_str(), "??" | "||" | "&&") {
                    self.rw_val(w, l, scope, locals, if op == "&&" { &now } else { at });
                    self.rw_val(w, r, scope, locals, at);
                } else {
                    self.rw_val(w, l, scope, locals, &now);
                    self.rw_val(w, r, scope, locals, &now);
                }
            }
            ExprKind::Member { .. } | ExprKind::Index { .. } => {
                if let Some((x, h)) = self.rw_reached(e, locals) {
                    if let ExprKind::Index { i, .. } = &e.k {
                        self.rw_val(w, i, scope, locals, &now);
                    }
                    match x {
                        // a key that is not written out: any of them
                        None => {
                            if let Some(l) = h.lit {
                                self.rw_whole(w, l, h.scope, &h.locals, &now);
                            }
                        }
                        Some(x) if matches!(x.k, ExprKind::Fn { .. }) => {
                            if !at.lazy {
                                self.rw_run(w, x, h.scope, &h.locals, at, &format!("{}()", show(e)));
                            }
                        }
                        Some(x) if matches!(x.k, ExprKind::Rec(_) | ExprKind::Arr(_)) => {
                            if !at.lazy {
                                self.rw_whole(w, x, h.scope, &h.locals, at);
                            }
                        }
                        Some(_) => {}
                    }
                    return;
                }
                // a path read and handed on: nothing is called
                if at.lazy && origins::static_root(e).is_some() {
                    let mut x = e;
                    loop {
                        x = match &x.k {
                            ExprKind::Index { o, i, .. } => {
                                self.rw_val(w, i, scope, locals, &now);
                                o
                            }
                            ExprKind::Member { o, .. } => o,
                            _ => break,
                        };
                    }
                    return;
                }
                kids(w);
            }
            ExprKind::Call { f, args, make, .. } => {
                // (the callee as the program writes it: `new Watcher(…)` is a call of its constructor, SV-7a)
                let callee = if *make { format!("new {}", show(f)) } else { show(f) };
                // `f.bind(…)` handed on is `f` handed on
                if at.lazy {
                    if let ExprKind::Member { o, p, .. } = &f.k {
                        if p == "bind" {
                            self.rw_val(w, o, scope, locals, at);
                            for a in args {
                                self.rw_val(w, origins::unspread(a), scope, locals, &now);
                            }
                            return;
                        }
                    }
                }
                let s = match &f.k {
                    ExprKind::Id(n) if !locals.borrow().contains_key(n) => self.lookup(scope, n),
                    _ => None,
                };
                if let Some(s) = s.filter(|&s| !self.syms[s].drafts.is_empty()) {
                    if let Some(r) = self.store_root(Some(s)) {
                        let drafts = self.syms[s].drafts.clone();
                        self.rw_setter(w, r, &drafts, args, scope, locals, &now, &at.how, &format!("{}(…)", self.syms[s].name));
                    }
                } else if let ExprKind::Member { o, p, .. } = &f.k {
                    if let ExprKind::Id(on) = &o.k {
                        if !locals.borrow().contains_key(on) {
                            if let Some(r) = self.store_root(self.lookup(scope, on)) {
                                if let Some((_, drafts)) = self.syms[r].part_drafts.iter().find(|(k, _)| k == p) {
                                    let drafts = drafts.clone();
                                    self.rw_setter(w, r, &drafts, args, scope, locals, &now, &at.how, &format!("{on}.{p}(…)"));
                                }
                            }
                        }
                    }
                }
                // what is called runs: a closure written there, a name, and whatever the callee's expression mentions; what
                // it answers is run too, unless this call's value is what is handed on
                match &f.k {
                    ExprKind::Fn { .. } => self.rw_run(w, f, scope, locals, at, "the closure it calls"),
                    ExprKind::Id(n) => {
                        let h = locals.borrow().get(n).cloned().flatten();
                        match h.as_ref().and_then(|h| h.f.map(|f| (f, h))) {
                            Some((hf, h)) => self.rw_run(w, hf, h.scope, &h.locals, at, &format!("{n}()")),
                            None => self.rw_named(w, n, scope, locals, &now, true),
                        }
                    }
                    _ => self.rw_val(w, f, scope, locals, &now),
                }
                for (i, a) in args.iter().enumerate() {
                    let x = origins::unspread(a);
                    match self.rw_later(w, f, args, scope, locals, i) {
                        RwWhen::Later => self.rw_val(w, x, scope, locals, &RwAt { lazy: true, ..now.clone() }),
                        RwWhen::NowBecause(why) => self.rw_val(w, x, scope, locals, &RwAt { st: at.st, how: Self::rw_via(&at.how, &why), cleanup: at.cleanup, lazy: false, given: at.given.clone(), micro: at.micro.clone() }),
                        // (a microtask of the platform's — a promise's reaction, queueMicrotask, a MutationObserver — not Solid's onSettled)
                        RwWhen::Settles => {
                            let solid = matches!(&f.k, ExprKind::Id(n) if !locals.borrow().contains_key(n) && self.lookup(scope, n).is_none() && matches!(self.lang(scope, n), Some(Lang::OnSettled | Lang::OnFlush)));
                            let micro = at.micro.clone().or_else(|| (!solid).then(|| show(f)));
                            self.rw_val(w, x, scope, locals, &RwAt { st: at.st, how: Self::rw_via(&at.how, &format!("what {}(…) is given", callee)), cleanup: true, lazy: false, given: at.given.clone(), micro })
                        }
                        RwWhen::Fields(fields) if matches!(x.k, ExprKind::Rec(_)) => {
                            let ExprKind::Rec(fs) = &x.k else { unreachable!() };
                            // (N8-2, 2026-12-03: a field the declaration does not mark is named, with the word that would
                            // say it is later, as one of a record whose declaration marks none is — N7-1's)
                            let import = match &f.k {
                                ExprKind::Id(n) if !locals.borrow().contains_key(n) => self.lookup(scope, n).filter(|&s| (self.syms[s].kind == SymKind::Import || (self.syms[s].kind == SymKind::Fn && self.syms[s].foreign.is_some())) && !self.syms[s].standin).map(|s| (n.clone(), s)),
                                _ => None,
                            };
                            for fl in fs {
                                match fl {
                                    Field::Spread(sp) => self.rw_val(w, sp, scope, locals, &now),
                                    Field::Kv { key, v } if crate::parse::field_marked(&fields, key) => self.rw_val(w, v, scope, locals, &RwAt { lazy: true, ..now.clone() }),
                                    Field::Kv { key, v } => {
                                        let named = import.is_some() && matches!(origins::unspread(v).k, ExprKind::Fn { .. } | ExprKind::Id(_));
                                        let how = if named { Self::rw_via(&at.how, &format!("what {}(…) is given at `{key}`", callee)) } else { at.how.clone() };
                                        let given = at.given.clone().or_else(|| import.as_ref().filter(|_| named).map(|(n, s)| (n.clone(), *s, i, Some(key.clone()))));
                                        self.rw_val(w, v, scope, locals, &RwAt { st: at.st, how, cleanup: at.cleanup, lazy: false, given, micro: at.micro.clone() });
                                    }
                                }
                            }
                        }
                        _ => {
                            // a function given to a JS fn no declaration says calls it later counts as called (default-deny):
                            // the import is what the message names as the way through (N4-4)
                            // (R9-2, 2026-12-04: a declared primitive's too — one whose row instantiates — as the record's case reads it)
                            let import = match &f.k {
                                ExprKind::Id(n) if !locals.borrow().contains_key(n) => self.lookup(scope, n).filter(|&s| (self.syms[s].kind == SymKind::Import || (self.syms[s].kind == SymKind::Fn && self.syms[s].foreign.is_some())) && !self.syms[s].standin).map(|s| (n.clone(), s)),
                                _ => None,
                            };
                            // N7-1 (2026-12-02): a callback in a field of an options record written at the call carries the
                            // field's word as a parameter does, and none counts it in the run: the field is named, and the
                            // word that would say it is later is offered for that field
                            if let (ExprKind::Rec(fs), Some((n, s))) = (&x.k, &import) {
                                for fl in fs {
                                    match fl {
                                        Field::Spread(sp) => self.rw_val(w, sp, scope, locals, &now),
                                        Field::Kv { key, v } => {
                                            let named = matches!(origins::unspread(v).k, ExprKind::Fn { .. } | ExprKind::Id(_));
                                            let how = if named { Self::rw_via(&at.how, &format!("what {}(…) is given at `{key}`", callee)) } else { at.how.clone() };
                                            let given = at.given.clone().or_else(|| named.then(|| (n.clone(), *s, i, Some(key.clone()))));
                                            self.rw_val(w, v, scope, locals, &RwAt { st: at.st, how, cleanup: at.cleanup, lazy: false, given, micro: at.micro.clone() });
                                        }
                                    }
                                }
                                continue;
                            }
                            // (R9-2, 2026-12-04: a list of callbacks is the parameter's — its word is the parameter's own, `fns: handler`)
                            let fn_like = matches!(x.k, ExprKind::Fn { .. } | ExprKind::Id(_)) || matches!(&x.k, ExprKind::Arr(items) if items.iter().any(|y| matches!(y.k, ExprKind::Fn { .. } | ExprKind::Id(_))));
                            let how = if fn_like { Self::rw_via(&at.how, &format!("what {}(…) is given", callee)) } else { at.how.clone() };
                            let given = at.given.clone().or_else(|| import.filter(|_| fn_like).map(|(n, s)| (n, s, i, None)));
                            self.rw_val(w, x, scope, locals, &RwAt { st: at.st, how, cleanup: at.cleanup, lazy: false, given, micro: at.micro.clone() });
                        }
                    }
                }
            }
            _ => kids(w),
        }
    }
    /// C-3b (2026-11-29): effects that feed each other — one's apply writes what another's compute reads, and so on back to
    /// the first — are one loop across instants, as an apply feeding its own compute is (C-3), and an error with the same
    /// code. Each cycle is said once, on the write that closes it in the effect declared last, naming every step.
    /// *A write that settles (2026-11-29, N1).* A place every effect of the module writes one primitive constant to (and
    /// nothing else, at that path or one that holds it or is inside it) changes at most once for each change something
    /// else makes: the second write is equal, and an equal write tells no reader (W-3). Such a write carries no loop and is
    /// no step of a cycle — `effect (text) { open := true }` beside `effect (open) { text := "" }` settles in two runs. Two
    /// constants written to one place by turns (`if ($0) { on := false } else { on := true }`) do not settle, and count.
    fn effect_cycles(&mut self) {
        let mut g = std::mem::take(&mut self.effect_graph);
        // C-3 (2026-11-30, R3-2): an apply's write that feeds its own compute half through a second name for the place
        for fi in 0..g.len() {
            let mut k = 0;
            while k < g[fi].writes.len() {
                let w = g[fi].writes[k].clone();
                let Some((r, hit, Some(l))) = self.feeds(&w, &g[fi].read).filter(|_| !(w.cleanup && w.konst.is_some())) else {
                    k += 1;
                    continue;
                };
                g[fi].writes.remove(k);
                self.set_line(if w.st.span.is_none() { g[fi].line } else { self.lines.of(w.st.span) as i64 });
                let name = if self.syms[w.t].kind == SymKind::Source { self.syms[w.t].name.clone() } else { r.via.clone() };
                let (la, lb) = self.link_text(&l);
                let msg = format!(
                    "the apply block writes {name}{}{}, which its compute half reads ({}{}): {la} may hold the very object {lb} holds (it is given it on line {}) — one object under two paths, and a write through either is a change of both: a loop across instants — give the second place a copy (`{{ ...row }}`) or the row's key, derive it as an equation, or write it from the event that changes the inputs",
                    path_text(&w.path),
                    w.how,
                    r.via,
                    path_text(&hit),
                    l.line
                );
                self.err_on(w.st.span, "EFFECT_WRITES_OWN_SOURCE", "C-3", msg);
            }
        }
        let mut done: HashSet<usize> = HashSet::new();
        for i in (0..g.len()).rev() {
            if done.contains(&i) {
                continue;
            }
            // the shortest way back to i, breadth first: (from, the write's index in from's writes), by the effect reached
            let mut prev: HashMap<usize, (usize, usize)> = HashMap::new();
            let mut back: Option<(usize, usize)> = None;
            let mut queue = std::collections::VecDeque::from([i]);
            while let Some(k) = queue.pop_front() {
                for (j, wi) in self.effect_next(&g, k) {
                    if j == i {
                        back = Some((k, wi));
                        break;
                    }
                    if !prev.contains_key(&j) && !done.contains(&j) {
                        prev.insert(j, (k, wi));
                        queue.push_back(j);
                    }
                }
                if back.is_some() {
                    break;
                }
            }
            let Some(mut p) = back else { continue };
            let mut steps: Vec<(usize, usize, usize)> = vec![]; // (from, to, write index)
            let mut to = i;
            loop {
                steps.insert(0, (p.0, to, p.1));
                if p.0 == i {
                    break;
                }
                to = p.0;
                p = prev[&p.0];
            }
            for s in &steps {
                done.insert(s.0);
            }
            // said from the effect declared first
            let k = (0..steps.len()).fold(0, |m, n| if g[steps[n].0].line < g[steps[m].0].line { n } else { m });
            steps.rotate_left(k);
            let say = |&(from, to, wi): &(usize, usize, usize)| {
                let w = &g[from].writes[wi];
                let Some((r, hit, link)) = self.feeds(w, &g[to].read) else { return String::new() };
                let tn = &self.syms[w.t].name;
                if w.refresh {
                    format!("the effect on line {} asks {tn} again{}, which the effect on line {} reads ({})", g[from].line, w.how, g[to].line, r.via)
                } else {
                    let n = if self.syms[w.t].kind == SymKind::Source { tn.clone() } else { r.via.clone() };
                    let alias = match &link {
                        Some(l) => {
                            let (la, lb) = self.link_text(l);
                            format!(", which may be the very object {la} and {lb} hold, line {}", l.line)
                        }
                        None => String::new(),
                    };
                    format!("the effect on line {} writes {n}{}{}, which the effect on line {} reads ({}{}{alias})", g[from].line, path_text(&w.path), w.how, g[to].line, r.via, path_text(&hit))
                }
            };
            let msg = format!(
                "effects that feed each other: {} — a loop across instants, as an apply that writes its own input is (C-3): derive one of them as an equation of the other, or write both from the event that changes the first",
                steps.iter().map(say).collect::<Vec<_>>().join("; ")
            );
            let drop: Vec<&'a Stmt> = steps.iter().map(|&(from, _, wi)| g[from].writes[wi].st).collect();
            let gone: Vec<(i64, String)> = self.relay_advice.iter().filter(|r| drop.iter().any(|d| std::ptr::eq(*d, r.0))).map(|r| (r.1, r.2.clone())).collect();
            self.advice.retain(|a| !(a.code == "EFFECT_RELAY_TEAR" && gone.iter().any(|(l, m)| a.line == *l && a.msg == *m)));
            let last = steps.iter().find(|s| s.0 == i).unwrap();
            let st = g[i].writes[last.2].st;
            self.set_line(if st.span.is_none() { g[i].line } else { self.lines.of(st.span) as i64 });
            self.err_on(st.span, "EFFECT_WRITES_OWN_SOURCE", "C-3b", msg);
        }
        self.effect_graph = g;
    }
    /// C-3b: the effects an effect's writes feed (each with the write's index), but for a write that settles.
    fn effect_next(&self, g: &[EffectRec<'a>], i: usize) -> Vec<(usize, usize)> {
        let settles = |w: &EffWrite<'a>| w.konst.is_some() && g.iter().all(|f| f.all.iter().all(|v| v.t != w.t || !paths_meet(&v.path, &w.path) || (v.konst == w.konst && v.path.len() == w.path.len())));
        let mut out = vec![];
        for (j, f) in g.iter().enumerate() {
            if j == i {
                continue;
            }
            for (k, w) in g[i].writes.iter().enumerate() {
                if self.feeds(w, &f.read).is_some() && !settles(w) {
                    out.push((j, k));
                }
            }
        }
        out
    }

    /// C-3a (2026-11-22): state derived through an effect. An apply block's own write of a source declared beside the
    /// effect (in its block), with a value or a path computed from reactive values — the effect's inputs (`$n`, or an
    /// input read by its name), another source, an equation, a prop — is `EFFECT_RELAY_TEAR`, advice: it is an equation written
    /// the long way, a frame late where the effect names what it reads, and never again where it does not. What is not
    /// derived stays an apply's to write: a constant, the target's own value, what an io call answers (a measurement, a
    /// JS module's state), a reading under `peek(…)`, and every write of a closure the apply creates (a later event).
    /// The same walk gives the advice `SNAPSHOT_IN_EFFECT` (99): an apply's own statement reads a changing value its
    /// effect does not take as an input.
    fn relay_writes(&mut self, inputs: &'a [Expr], body: &'a [Stmt], env: EId, own: &HashSet<SId>) {
        let mut ins: IndexSet<String> = IndexSet::new();
        for i in inputs {
            free_names(i, &HashSet::new(), &mut ins);
        }
        let line0 = self.line;
        let mut advised = false;
        self.relay_walk(inputs, &ins, own, body, env, &HashSet::new(), &HashSet::new(), &mut advised);
        self.set_line(line0);
    }
    fn relay_reactive(&mut self, s: Option<SId>) -> bool {
        match s {
            Some(s) => matches!(self.syms[s].kind, SymKind::Source | SymKind::Eq | SymKind::Props) && !self.constant_eq(s) && !self.made_once(s),
            None => false,
        }
    }
    /// The reactive values `e` is computed from; none when it is not derived (or what it reads came from io).
    fn relay_from(&mut self, e: &Expr, target: Option<SId>, env: EId, locals: &HashSet<String>, derived: &HashSet<String>) -> Vec<String> {
        let (mut names, mut callees) = (IndexSet::new(), IndexSet::new());
        write_reads(e, &HashSet::new(), &mut names, &mut callees);
        for c in &callees {
            if locals.contains(c) {
                continue;
            }
            if let Some(f) = self.lookup(env, c) {
                let k = self.syms[f].kind;
                if (k == SymKind::Import && self.syms[f].io) || k == SymKind::Action || k == SymKind::Server {
                    return vec![];
                }
            }
        }
        let mut out = vec![];
        for n in names {
            if is_effect_param(&n) {
                out.push(n);
                continue;
            }
            if locals.contains(&n) {
                if derived.contains(&n) {
                    out.push(n);
                }
                continue;
            }
            let r = self.lookup(env, &n);
            if r != target && self.relay_reactive(r) {
                out.push(n);
            }
        }
        out
    }
    /// 99, advice: a changing value read by the apply's own statement, which the effect does not take as an input.
    fn relay_snapshot(&mut self, e: &Expr, inputs: &[Expr], ins: &IndexSet<String>, env: EId, locals: &HashSet<String>, advised: &mut bool) {
        if *advised {
            return;
        }
        let (mut names, mut callees) = (IndexSet::new(), IndexSet::new());
        write_reads(e, &HashSet::new(), &mut names, &mut callees);
        let mut hit = None;
        for x in names {
            if !locals.contains(&x) && !ins.contains(&x) {
                let r = self.lookup(env, &x);
                if self.relay_reactive(r) {
                    hit = Some(x);
                    break;
                }
            }
        }
        let Some(n) = hit else { return };
        *advised = true;
        let mut named: Vec<String> = inputs.iter().map(show).collect();
        named.push(n.clone());
        let msg = format!(
            "the apply block reads {n}, which is not one of the effect's inputs: the block runs {}, and sees {n} as it was then — it is not run again when {n} changes. Name it as an input (`effect ({}) {{ … }}`, read as `${}`) to run when it changes; where a reading taken once is meant, say so: `peek({n})`",
            if inputs.is_empty() { "once, when the effect is declared (it has no inputs)" } else { "when its inputs change" },
            named.join(", "),
            inputs.len(),
        );
        self.advice.push(Diagnostic { code: "SNAPSHOT_IN_EFFECT".into(), rule: "EF-1".into(), line: self.line, msg, file: self.opts.file.clone(), at: self.place(self.at) });
    }
    #[allow(clippy::too_many_arguments)]
    fn relay_walk(&mut self, inputs: &'a [Expr], ins: &IndexSet<String>, own: &HashSet<SId>, ss: &'a [Stmt], env: EId, locals0: &HashSet<String>, derived0: &HashSet<String>, advised: &mut bool) {
        let (mut locals, mut derived) = (locals0.clone(), derived0.clone());
        for st in ss {
            // (a statement a pass made has no place: what it says is on the line before it, as ref/ has it)
            if !st.span.is_none() {
                self.set_line(self.lines.of(st.span) as i64);
                self.at = st.span;
            }
            match &st.k {
                StmtKind::Let { name, e, .. } => {
                    locals.insert(name.clone());
                    if !self.relay_from(e, None, env, &locals, &derived).is_empty() {
                        derived.insert(name.clone());
                    } else {
                        derived.remove(name);
                        self.relay_snapshot(e, inputs, ins, env, &locals, advised);
                    }
                }
                StmtKind::Write { target, e } => {
                    if target.is_ctx() || locals.contains(&target.name) {
                        continue;
                    }
                    let Some(t) = self.lookup(env, &target.name) else { continue };
                    // the state and the effect side by side: a source of an outer block has other writers (each instance
                    // of a component registers with it, or reports to it), and no equation written here could stand for it
                    // own: C-3 has refused it already
                    if self.syms[t].kind != SymKind::Source || self.syms[t].region != self.reg(env) || own.contains(&t) {
                        continue;
                    }
                    // ST-1, R10-1: refused, WRITE_TO_NON_SOURCE — no write of the source
                    if !target.path.is_empty() && self.held_whole(t).is_some() {
                        continue;
                    }
                    let mut names: IndexSet<String> = IndexSet::new();
                    for p in &target.path {
                        if let PathSeg::Expr(x) = p {
                            names.extend(self.relay_from(x, Some(t), env, &locals, &derived));
                        }
                    }
                    names.extend(self.relay_from(e, Some(t), env, &locals, &derived));
                    if names.is_empty() {
                        continue;
                    }
                    let tn = self.syms[t].name.clone();
                    let stale = names.iter().find(|n| !is_effect_param(n) && !locals.contains(*n) && !ins.contains(*n)).cloned();
                    let fix = format!(
                        "write the equation, `{tn} = …` (or `source {tn} = …`, ST-5, if it is also written by hand; `pre {tn}` for a value built on its last one), or write {tn} from the event that changes what it is computed from; a reading taken once on purpose — a measurement of the page as it is now — says so: `peek(…)`"
                    );
                    let msg = match stale {
                        Some(n) => format!(
                            "the apply block writes {tn} from {n}, which is not one of the effect's inputs: the block runs {}, so {tn} is computed from {n} as it was then and never follows it — {fix}",
                            if inputs.is_empty() { "once, when the effect is declared (it has no inputs)" } else { "when its inputs change" }
                        ),
                        None => format!(
                            "the apply block writes {tn} from what the effect fired for ({}): state derived through an effect is one instant late — the frame in between shows the new value beside the old {tn}, and the server, which runs no apply block, never computes it — {fix}",
                            names.iter().cloned().collect::<Vec<_>>().join(", ")
                        ),
                    };
                    let n0 = self.advice.len();
                    self.advise("EFFECT_RELAY_TEAR", "C-3a", msg);
                    if self.advice.len() > n0 {
                        self.relay_advice.push((st, self.advice[n0].line, self.advice[n0].msg.clone()));
                    }
                }
                StmtKind::Expr(e) | StmtKind::Throw(e) => self.relay_snapshot(e, inputs, ins, env, &locals, advised),
                StmtKind::Return(e) => {
                    if let Some(e) = e {
                        self.relay_snapshot(e, inputs, ins, env, &locals, advised);
                    }
                }
                StmtKind::Sif { c, t, f } => {
                    self.relay_snapshot(c, inputs, ins, env, &locals, advised);
                    self.relay_walk(inputs, ins, own, t, env, &locals, &derived, advised);
                    self.relay_walk(inputs, ins, own, f, env, &locals, &derived, advised);
                }
                StmtKind::For { name, e, body } => {
                    let (mut l, mut dv) = (locals.clone(), derived.clone());
                    l.insert(name.clone());
                    if !self.relay_from(e, None, env, &locals, &derived).is_empty() {
                        dv.insert(name.clone());
                    } else {
                        dv.remove(name);
                        self.relay_snapshot(e, inputs, ins, env, &locals, advised);
                    }
                    self.relay_walk(inputs, ins, own, body, env, &l, &dv, advised);
                }
                StmtKind::Try { body, catch_name, handler, fin, .. } => {
                    self.relay_walk(inputs, ins, own, body, env, &locals, &derived, advised);
                    if let Some(h) = handler {
                        let mut l = locals.clone();
                        if let Some(n) = catch_name {
                            l.insert(n.clone());
                        }
                        self.relay_walk(inputs, ins, own, h, env, &l, &derived, advised);
                    }
                    if let Some(f) = fin {
                        self.relay_walk(inputs, ins, own, f, env, &locals, &derived, advised);
                    }
                }
                StmtKind::Action(body) => self.relay_walk(inputs, ins, own, body, env, &locals, &derived, advised),
                _ => {}
            }
        }
    }

    /// E-10: a reactive argument for a value parameter of an instantiating fn is snapshotted.
    /// E-10: an equation that never changes — it awaits nothing, reads no context, and every name it reads is a pure import,
    /// a component, an error class or such an equation (`schema = object({ email: string() })`).
    /// RG-6 (2026-12-05): an equation bound to what a declared primitive made, none of whose result is a reader — the one
    /// object the name holds for the component's life. `ref/src/check.ts` `madeOnce`.
    fn made_once(&self, s: SId) -> bool {
        // (no reader in it, and no field that waits or fails: such a part, `a.data`, is read where it is read, MO-10b, MO-10l)
        self.syms[s].kind == SymKind::Eq && !self.syms[s].via_field && self.syms[s].held.is_empty() && self.syms[s].foreign.as_ref().is_some_and(|f| *f != FShape::Comp && !f.has_ref())
    }
    fn constant_eq(&mut self, s: SId) -> bool {
        if self.syms[s].kind != SymKind::Eq {
            return false;
        }
        let Some((e, env)) = self.syms[s].eq_expr else { return false };
        if let Some(m) = self.const_eqs.get(&s) {
            return *m == Some(true); // None: being decided (a cycle is not constant)
        }
        self.const_eqs.insert(s, None);
        let mut ok = !any_node(Node::E(e), &|n| matches!(n, Node::E(Expr { k: ExprKind::Await { .. } | ExprKind::Latest(_) | ExprKind::Use(_) | ExprKind::Pre { .. }, .. })));
        // RFC 14: a field read of an instance tracks (MO-10b), so an equation that reads one, or is bound to one, changes
        if ok && self.syms[s].via_field {
            ok = false;
        }
        if ok {
            let mut rooted = IndexSet::new();
            rooted_reads(e, &mut rooted);
            if rooted.iter().any(|n| self.lookup(env, n).is_some_and(|t| self.syms[t].foreign.is_some())) {
                ok = false;
            }
        }
        if ok {
            let mut reads = IndexSet::new();
            reads_outside_peek(Node::E(e), &mut reads);
            let mut ts: Vec<SId> = reads.iter().filter_map(|n| self.lookup(env, n)).collect();
            // a closure the equation calls reads what its body reads
            ts.extend(self.called_reads(e, env).into_iter().map(|(_, t)| t));
            for t in ts {
                // an .rx fn may read a source: not constant
                let fixed = (self.syms[t].kind == SymKind::Import && !self.syms[t].io) || matches!(self.syms[t].kind, SymKind::Comp | SymKind::ErrClass);
                if !fixed && !self.constant_eq(t) {
                    ok = false;
                    break;
                }
            }
        }
        // E-10 (ruled 2026-11-22): a read through a value that may be an instance
        if ok && self.instance_read(e, env, false).is_some() {
            ok = false;
        }
        self.const_eqs.insert(s, Some(ok));
        ok
    }
    /// E-10, E-5a (ruled 2026-11-22; a closure held in a value, 2026-11-22): the closures a call may call, where the
    /// checker can see them. One written at the call, or the one its callee's name is bound to, is that closure. A callee
    /// read out of a value — `box.read()`, `fs[0]()`, `mk()()` — is the closure in that slot when the value is a literal
    /// the checker can read the slot of (`static_part`: a record's field, an array's index, through the equations and
    /// locals that name it); otherwise it may be any closure the value holds, by mention (`held_closures`). Calling one
    /// reads what its body reads.
    fn called_closures(&self, call: &'a Expr, env: EId) -> Vec<(&'a Expr, EId)> {
        let ExprKind::Call { f, .. } = &call.k else { return vec![] };
        match &f.k {
            ExprKind::Fn { .. } => vec![(&**f, env)],
            ExprKind::Id(n) => {
                let Some(s) = self.lookup(env, n) else { return vec![] };
                let Some((v, venv)) = self.syms[s].val else { return vec![] };
                if matches!(v.k, ExprKind::Fn { .. }) {
                    return vec![(v, venv)];
                }
                self.closures_of(v, venv)
            }
            _ => self.closures_of(f, env),
        }
    }
    /// The closures a callee read out of a value may be. A method of a JS value — an import, the instance a declared
    /// primitive made — is JS's: what it calls is its declaration's to say (CN-3b), and what it answers is the instance
    /// rule's (E-10: a method its declaration does not name may change).
    fn closures_of(&self, f: &'a Expr, env: EId) -> Vec<(&'a Expr, EId)> {
        let js = path_root(f).and_then(|n| self.lookup(env, n)).is_some_and(|t| matches!(self.syms[t].kind, SymKind::Import | SymKind::ErrClass) || self.syms[t].foreign.is_some());
        if js {
            return vec![];
        }
        let (x, xenv) = self.static_part(f, env, 0);
        if matches!(x.k, ExprKind::Fn { .. }) {
            return vec![(x, xenv)];
        }
        let mut out = vec![];
        self.held_closures(f, env, &mut HashSet::new(), &mut out);
        out
    }
    /// E-10, E-5a (2026-11-22, a closure given to a closure): a closure the checker can see, called with arguments,
    /// may call what they hold: `pick = (o) => o.total(); pick(fmt)` calls the closure in `fmt.total`, `apply = (g) =>
    /// g(); apply(total)` calls `total`. For each parameter the closure's body calls through (`param_uses`): the
    /// closure in that slot of the argument where what is written says which (`static_part`), else any closure the
    /// argument holds, by mention; and any closure the argument holds when the parameter is handed on or kept. What
    /// such a call is given (`g(fmt)`, in the callee's scope) may be called in turn by the closure it reaches.
    fn arg_closures(&self, call: &'a Expr, env: EId) -> Vec<(&'a Expr, EId)> {
        let ExprKind::Call { args, .. } = &call.k else { return vec![] };
        let mut out: Vec<(&'a Expr, EId)> = vec![];
        let spread = args.iter().any(|a| matches!(a.k, ExprKind::Spread(_)));
        for (c, cenv) in self.called_closures(call, env) {
            let ExprKind::Fn { params, .. } = &c.k else { continue };
            for (i, p) in params.iter().enumerate() {
                let mut u = ParamUses::default();
                for k in children(Node::E(c), false) {
                    // an expression body is what the closure answers
                    param_uses(k, p, matches!(k, Node::E(_)) && matches!(&c.k, ExprKind::Fn { stmts: None, .. }), false, &mut u);
                }
                if !u.any && u.callees.is_empty() {
                    continue;
                }
                // the argument the parameter is: its position's, or any of them behind a spread
                let given: Vec<&'a Expr> = if spread { args.iter().collect() } else { args.get(i).into_iter().collect() };
                for a in given {
                    let mut whole = u.any || spread;
                    if !whole {
                        for path in &u.callees {
                            let (mut x, mut xenv) = self.static_part(a, env, 0);
                            let mut read = true;
                            for k in path {
                                let hit: Option<&'a Expr> = match &x.k {
                                    ExprKind::Rec(fields) => rec_field(fields, k),
                                    ExprKind::Arr(items) => k.parse::<usize>().ok().filter(|n| !items.iter().take(n + 1).any(|x| matches!(x.k, ExprKind::Spread(_)))).and_then(|n| items.get(n)),
                                    _ => None,
                                };
                                match hit {
                                    Some(v) => (x, xenv) = self.static_part(v, xenv, 0),
                                    None => {
                                        read = false;
                                        break;
                                    }
                                }
                            }
                            if !read {
                                whole = true;
                                break;
                            }
                            if matches!(x.k, ExprKind::Fn { .. }) {
                                if !out.iter().any(|(f, _)| f.id() == x.id()) {
                                    out.push((x, xenv));
                                }
                            } else {
                                self.held_closures(x, xenv, &mut HashSet::new(), &mut out);
                            }
                        }
                    }
                    if whole {
                        self.held_closures(a, env, &mut HashSet::new(), &mut out);
                    }
                }
                // what the body gives the closure it calls, the closure may call
                let passed: Vec<&'a Expr> = u.passed.clone();
                for x in passed {
                    self.held_closures(x, cenv, &mut HashSet::new(), &mut out);
                }
            }
        }
        out
    }
    /// The expression a path denotes, where what is written says so: a name bound by an equation or a local is its
    /// value (neither is ever written), a field of a record literal is that field, an index of an array literal that
    /// item. Anything else is itself.
    fn static_part(&self, e: &'a Expr, env: EId, depth: usize) -> (&'a Expr, EId) {
        if depth > 32 {
            return (e, env);
        }
        match &e.k {
            ExprKind::Id(n) => match self.lookup(env, n).filter(|&s| matches!(self.syms[s].kind, SymKind::Eq | SymKind::Value)).and_then(|s| self.syms[s].val) {
                Some((v, venv)) => self.static_part(v, venv, depth + 1),
                None => (e, env),
            },
            ExprKind::Member { o, p, .. } => {
                let (ro, renv) = self.static_part(o, env, depth + 1);
                match &ro.k {
                    ExprKind::Rec(fields) => match rec_field(fields, p) {
                        Some(v) => self.static_part(v, renv, depth + 1),
                        None => (e, env),
                    },
                    _ => (e, env),
                }
            }
            ExprKind::Index { o, i, .. } => {
                let (ro, renv) = self.static_part(o, env, depth + 1);
                let hit: Option<&'a Expr> = match (&ro.k, lit_key(i)) {
                    (ExprKind::Rec(fields), Some(k)) => rec_field(fields, &k),
                    (ExprKind::Arr(items), Some(k)) if matches!(i.k, ExprKind::Lit(Lit::Num(_))) => k.parse::<usize>().ok().filter(|n| !items.iter().take(n + 1).any(|x| matches!(x.k, ExprKind::Spread(_)))).and_then(|n| items.get(n)),
                    _ => None,
                };
                match hit {
                    Some(v) => self.static_part(v, renv, depth + 1),
                    None => (e, env),
                }
            }
            _ => (e, env),
        }
    }
    /// Every closure a value may hold, by mention: the closures written in its expression (and in the closures those
    /// return), and those of the values its names are bound to.
    fn held_closures(&self, e: &'a Expr, env: EId, seen: &mut HashSet<SId>, out: &mut Vec<(&'a Expr, EId)>) {
        fn walk<'a>(c: &Checker<'a>, n: Node<'a>, env: EId, seen: &mut HashSet<SId>, out: &mut Vec<(&'a Expr, EId)>) {
            if let Node::E(x) = n {
                match &x.k {
                    ExprKind::Fn { .. } => {
                        if !out.iter().any(|(f, _)| f.id() == x.id()) {
                            out.push((x, env));
                        }
                    }
                    ExprKind::Id(name) => {
                        if let Some(s) = c.lookup(env, name) {
                            if seen.insert(s) {
                                if let Some((v, venv)) = c.syms[s].val {
                                    walk(c, Node::E(v), venv, seen, out);
                                }
                            }
                        }
                    }
                    _ => {}
                }
            }
            for k in children(n, false) {
                walk(c, k, env, seen, out);
            }
        }
        walk(self, Node::E(e), env, seen, out);
    }
    /// The names read by the closures an expression calls (outside `peek`), each with the symbol it names there.
    fn called_reads(&self, e: &'a Expr, env: EId) -> Vec<(String, SId)> {
        fn walk<'a>(c: &Checker<'a>, n: Node<'a>, env: EId, seen: &mut IdSet, out: &mut Vec<(String, SId)>) {
            if let Node::E(x) = n {
                match &x.k {
                    ExprKind::Peek(_) | ExprKind::Fn { .. } | ExprKind::ServerFn { .. } => return,
                    ExprKind::Call { .. } => {
                        for (f, fenv) in c.called_closures(x, env).into_iter().chain(c.arg_closures(x, env)) {
                            if seen.insert(f.id()) {
                                for name in names_of(f) {
                                    if let Some(t) = c.lookup(fenv, strip_pre(&name)) {
                                        out.push((strip_pre(&name).to_string(), t));
                                    }
                                }
                                for k in children(Node::E(f), false) {
                                    walk(c, k, fenv, seen, out);
                                }
                            }
                        }
                    }
                    _ => {}
                }
            }
            for k in children(n, false) {
                walk(c, k, env, seen, out);
            }
        }
        let mut out = vec![];
        walk(self, Node::E(e), env, &mut IdSet::default(), &mut out);
        out
    }
    /// E-10, E-5a (ruled 2026-11-22): the first read, in `e`, through a value that may be the instance a primitive made
    /// (MO-10k, by mention) — as written. An instance never changes, so naming it and passing it whole
    /// read nothing that does; a field of it tracks (MO-10b), and
    /// what a method of it answers the declaration does not say. So a field read, an index or a method call on
    /// anything that may be the instance — an alias's record, an array holding it, what a call given it returns, a
    /// parameter of a closure handed it — is a read of what may change, and so is handing it to a function of `.rx`
    /// that the checker cannot see into. A JS fn takes it whole (the exemption). A closure reads when it is called: one
    /// written among a call's arguments, or called by the name it is bound to, is read here. `peeks`: look inside `peek`.
    fn instance_read(&mut self, e: &'a Expr, env: EId, peeks: bool) -> Option<String> {
        self.inst_read(Node::E(e), env, peeks, &HashSet::new(), &mut IdSet::default())
    }
    fn may_be_instance(&mut self, e: &Expr, env: EId, tp: &HashSet<String>) -> bool {
        let names = self.flow_names(e, env);
        names.iter().any(|n| tp.contains(n) || self.lookup(env, n).is_some_and(|t| self.tainted(t, Taint::Instance).is_some()))
    }
    fn inst_read(&mut self, n: Node<'a>, env: EId, peeks: bool, tp: &HashSet<String>, seen: &mut IdSet) -> Option<String> {
        let Node::E(e) = n else {
            return children(n, false).into_iter().find_map(|c| self.inst_read(c, env, peeks, tp, seen));
        };
        match &e.k {
            ExprKind::Peek(_) if !peeks => return None,
            ExprKind::Fn { .. } | ExprKind::ServerFn { .. } => return None,
            // a slot of a literal written here is that slot (`[clock, 5][1]`): no read through the instance
            ExprKind::Member { o, .. } | ExprKind::Index { o, .. } if literal_part(e).is_none() => {
                if self.may_be_instance(o, env, tp) {
                    return Some(show(e));
                }
            }
            ExprKind::Call { f, args, .. } => {
                let own: Option<SId> = None;
                let recv: Option<&'a Expr> = match &f.k {
                    ExprKind::Member { o, .. } | ExprKind::Index { o, .. } => Some(o),
                    _ => None,
                };
                if own.is_none() {
                    if let Some(r) = self.inst_read(Node::E(f), env, peeks, tp, seen) {
                        return Some(if method_callee(f).is_some() { format!("{r}(…)") } else { r });
                    }
                }
                // what the call is given
                let given: Vec<bool> = args.iter().map(|a| self.may_be_instance(a, env, tp)).collect();
                let recv_given = recv.is_some_and(|o| self.may_be_instance(o, env, tp));
                // a JS fn takes an instance whole (E-10); its closures are callbacks, called later
                let is_js = |c: &Self, n: &str| c.lookup(env, n).is_some_and(|t| c.syms[t].kind == SymKind::Import || (c.syms[t].kind == SymKind::Fn && c.syms[t].foreign.is_some()) || c.syms[t].kind == SymKind::ErrClass);
                let js = match &f.k {
                    ExprKind::Id(n) => is_js(self, n),
                    // a method of a JS import is JS too
                    ExprKind::Member { .. } | ExprKind::Index { .. } => {
                        let mut root: &Expr = f;
                        while let ExprKind::Member { o, .. } | ExprKind::Index { o, .. } = &root.k {
                            root = o;
                        }
                        matches!(&root.k, ExprKind::Id(n) if is_js(self, n))
                    }
                    _ => false,
                };
                let builtin = matches!(&f.k, ExprKind::Id(n) if self.lookup(env, n).is_none());
                if !js {
                    // a closure written among the arguments is called with the others, or with what it is called on
                    for (i, a) in args.iter().enumerate() {
                        if let ExprKind::Fn { params, .. } = &a.k {
                            let handed = recv_given || given.iter().enumerate().any(|(j, g)| j != i && *g);
                            let mut tp2 = tp.clone();
                            for p in params {
                                if handed {
                                    tp2.insert(p.clone());
                                } else {
                                    tp2.remove(p);
                                }
                            }
                            if let Some(r) = children(Node::E(a), false).into_iter().find_map(|c| self.inst_read(c, env, peeks, &tp2, seen)) {
                                return Some(r);
                            }
                        }
                    }
                    // a closure the checker can see is called: its body is read, its parameters what it is given
                    let called = self.called_closures(e, env);
                    for &(c, cenv) in &called {
                        if seen.insert(c.id()) {
                            let mut tp2 = HashSet::new();
                            if let ExprKind::Fn { params, .. } = &c.k {
                                for (i, p) in params.iter().enumerate() {
                                    if given.get(i).copied().unwrap_or(false) {
                                        tp2.insert(p.clone());
                                    }
                                }
                            }
                            if let Some(r) = children(Node::E(c), false).into_iter().find_map(|k| self.inst_read(k, cenv, peeks, &tp2, seen)) {
                                return Some(r);
                            }
                        }
                    }
                    // and what it calls through a parameter, of what it is given (a closure given to a closure): called
                    // with what the callee has — its other arguments among them
                    for (c, cenv) in self.arg_closures(e, env) {
                        if seen.insert(c.id()) {
                            let mut tp2 = HashSet::new();
                            if let (ExprKind::Fn { params, .. }, true) = (&c.k, recv_given || given.iter().any(|g| *g)) {
                                tp2.extend(params.iter().cloned());
                            }
                            if let Some(r) = children(Node::E(c), false).into_iter().find_map(|k| self.inst_read(k, cenv, peeks, &tp2, seen)) {
                                return Some(r);
                            }
                        }
                    }
                    if called.is_empty() && !builtin && own.is_none() {
                        // a function of `.rx` the checker cannot see into (an .rx fn, a prop, a parameter, a closure held
                        // in a record: a method of anything that is not the instance or JS), given it
                        if let Some(i) = given.iter().position(|g| *g) {
                            return Some(format!("{}(…), which is given {} and may read through it", show(f), show(&args[i])));
                        }
                    }
                }
                return args.iter().find_map(|a| self.inst_read(Node::E(a), env, peeks, tp, seen));
            }
            _ => {}
        }
        children(n, false).into_iter().find_map(|c| self.inst_read(c, env, peeks, tp, seen))
    }
    fn snapshot_args(&mut self, call: &'a Expr, f: SId, env: EId) {
        let ExprKind::Call { args, .. } = &call.k else { return };
        let params = self.syms[f].params.clone().unwrap_or_default();
        let fname = self.syms[f].name.clone();
        for (i, p) in params.iter().enumerate() {
            let Some(a) = args.get(i) else { continue };
            if p.r#ref {
                continue;
            }
            let mut reads = IndexSet::new();
            reads_outside_peek(Node::E(a), &mut reads);
            let mut rooted = IndexSet::new();
            rooted_reads(a, &mut rooted);
            // E-10: an instance a primitive made (its value result) is made once and never changes, when it is passed
            // whole; a field read through it, or a name bound to one, tracks (RFC 14, MO-10b)
            // a method called on it is a call whose answer may change: what a method gives back the declaration does not
            // say, and may track (RFC 14, bounded 2026-11-21)
            let mut methods = vec![];
            method_calls(a, &mut methods);
            let instance = |s: SId| matches!(self.syms[s].foreign, Some(crate::parse::Shape::Part(crate::parse::Part::Value)) | Some(crate::parse::Shape::Comp) | Some(crate::parse::Shape::Fields(_)));
            let undeclared = |_s: SId, n: &String| methods.iter().find(|(r, _)| r == n).map(|(_, m)| m.clone());
            let constant = |s: SId, n: &String| instance(s) && !self.syms[s].via_field && !rooted.contains(n) && undeclared(s, n).is_none();
            let cands: Vec<(String, SId, Option<String>)> = reads
                .iter()
                .filter_map(|n| self.lookup(env, n).filter(|&s| self.syms[s].kind.reactive() && !constant(s, n)).map(|s| (n.clone(), s, (instance(s) && !self.syms[s].via_field && !rooted.contains(n)).then(|| undeclared(s, n)).flatten())))
                .collect();
            // and an equation that reads nothing that changes
            let mut hit = None;
            for (n, s, m) in cands {
                if !self.constant_eq(s) {
                    hit = Some(match m {
                        Some(m) => format!("{n}.{m}(…), a method of the instance {n}: what a method answers may change (where it is made once, say so: `peek {n}.{m}(…)`)"),
                        None => n,
                    });
                    break;
                }
            }
            // E-10: a field read through a `for` row (`counter(r.x)`): the row is a constant (RG-2b), but its fields are
            // written by path or reconciled by key while it lives (ST-4a), so the argument is a snapshot of something that
            // changes. The row passed whole reads no field; `peek r.x` says the snapshot is meant
            if hit.is_none() {
                hit = rooted.iter().find(|n| self.lookup(env, n).is_some_and(|s| self.syms[s].row_of.is_some())).map(|n| format!("a field of the row {}", n));
            }
            // E-10 (ruled 2026-11-22): a closure the argument calls reads what its body reads
            if hit.is_none() {
                for (n, s) in self.called_reads(a, env) {
                    if self.syms[s].kind.reactive() && !self.constant_eq(s) {
                        hit = Some(format!("{n}, in a closure it calls"));
                        break;
                    }
                }
            }
            // and a read through anything that may be an instance is a read of what may change
            if hit.is_none() {
                hit = self.instance_read(a, env, false).map(|r| format!("{r}, through a value that may be the instance a primitive made: a field of it tracks, and what a method answers may change (read it where it is used, or say it is read once: `peek`)"));
            }
            if let Some(h) = hit {
                self.err_on(
                    a.span, // the argument
                    "SNAPSHOT_ARGUMENT",
                    "E-10",
                    format!("{}(…): the argument for value parameter {} reads {} and would be snapshotted — declare the parameter `ref`, or pass peek(…){}", fname, p.name, h, getter_hint(a, &h, &fname)),
                );
            }
        }
    }

    /// CN-4a: a written row narrower than the inferred one.
    // ---- E-5a: a peek kept where it is read, of a value that changes ----
    /// Expressions whose value is kept and re-read — an equation, a provision, a context's default, what a view reads, a
    /// component's argument, a `ref` argument — that contain a `peek`. A source's seed and a value argument are snapshots by
    /// rule (E-4, E-10), an effect's compute half runs its apply, and a closure reads when it is called: none is kept.
    fn keep(&mut self, e: &'a Expr, env: EId) {
        let mut ps = vec![];
        peeks_in(Node::E(e), &mut ps);
        if !ps.is_empty() {
            self.kept_peeks.push((e, env, self.line));
        }
    }
    /// E-5a: a component named as a value is applied by JS (its props come from there)
    fn escape_comp(&mut self, name: &str, env: EId) {
        if let Some(k) = self.lookup(env, name).filter(|&c| self.syms[c].kind == SymKind::Comp).and_then(|c| self.syms[c].comp_region).and_then(|r| self.regions[r].key.clone()) {
            self.escapes.insert(k);
        }
    }
    /// Whether an expression can change — counting what it reads outside `peek` (`Out`), inside it (`In`), or both (`All`).
    fn ch_of(&mut self, n: Node<'a>, env: EId, mode: ChMode, acc: &mut Ch, in_peek: bool) {
        let counting = mode == ChMode::All || (mode == ChMode::In) == in_peek;
        if let Node::E(e) = n {
            // a closure the checker can see is called (one written at the call, or the one its name is bound to): the
            // call reads what its body reads (ruled 2026-11-22)
            for (c, cenv) in self.called_closures(e, env).into_iter().chain(self.arg_closures(e, env)) {
                if self.ch_fns.insert(c.id()) {
                    for k in children(Node::E(c), false) {
                        self.ch_of(k, cenv, mode, acc, in_peek);
                    }
                    self.ch_fns.remove(&(c.id()));
                }
            }
            match &e.k {
                ExprKind::Peek(x) => {
                    if mode != ChMode::Out {
                        self.ch_of(Node::E(x), env, mode, acc, true);
                    }
                    return;
                }
                ExprKind::Fn { .. } | ExprKind::ServerFn { .. } => return, // a closure reads when it is called
                ExprKind::Id(name) => {
                    if counting {
                        let s = self.lookup(env, name);
                        let c = self.sym_ch(s);
                        add_ch(acc, &c);
                    }
                    return;
                }
                ExprKind::Pre { name, init } => {
                    if counting {
                        let s = self.lookup(env, name);
                        let c = self.sym_ch(s);
                        add_ch(acc, &c);
                    }
                    if let Some(i) = init {
                        self.ch_of(Node::E(i), env, mode, acc, in_peek);
                    }
                    return;
                }
                ExprKind::Use(name) => {
                    if counting {
                        if let Some(c) = self.lookup(env, name).filter(|&c| self.syms[c].kind == SymKind::Context) {
                            let key = self.syms[c].ctx.as_ref().unwrap().key.clone();
                            if key.contains(".d.rx#") {
                                acc.yes = true; // a JS context's provider is JS
                            } else {
                                acc.deps.insert(format!("ctx|{}", key));
                            }
                        }
                    }
                    return;
                }
                // a method called on a name reads no field of it (E-10's exemption): the name, and the arguments
                ExprKind::Call { f, args, .. } if method_callee(f).is_some_and(|(o, _)| matches!(&o.k, ExprKind::Id(on) if !self.lookup(env, on).is_some_and(|s| self.syms[s].kind == SymKind::Props))) => {
                    if let Some((o, p)) = method_callee(f) {
                        let p = &p;
                        if let ExprKind::Id(on) = &o.k {
                            if counting {
                                let s = self.lookup(env, on);
                                // E-10 (bounded): a method of a primitive's instance may answer something that changes
                                let _ = p;
                                if s.is_some_and(|s| self.syms[s].kind == SymKind::Eq && self.syms[s].foreign.is_some()) {
                                    acc.yes = true;
                                }
                                let c = self.sym_ch(s);
                                add_ch(acc, &c);
                            }
                        }
                    }
                    for a in args {
                        self.ch_of(Node::E(a), env, mode, acc, in_peek);
                    }
                    return;
                }
                ExprKind::Member { .. } | ExprKind::Index { .. } => {
                    if let ExprKind::Member { o, p, .. } = &e.k {
                        if let ExprKind::Id(on) = &o.k {
                            if let Some(s) = self.lookup(env, on).filter(|&s| self.syms[s].kind == SymKind::Props) {
                                if counting && self.syms[s].view_of.is_some() {
                                    acc.yes = true; // RG-4c: what the component shows its view with, it can change
                                } else if counting {
                                    let key = self.regions[self.syms[s].region].key.clone().unwrap_or_default();
                                    acc.deps.insert(format!("prop|{}|{}", key, p));
                                }
                                return;
                            }
                        }
                    }
                    // a field read through a primitive's instance tracks (MO-10b); one through a row changes when its list
                    // does: the row is constant (RG-2b), its fields are written by path or reconciled by key (ST-4a)
                    let mut x = e;
                    loop {
                        match &x.k {
                            ExprKind::Member { o, .. } | ExprKind::Index { o, .. } => x = o,
                            _ => break,
                        }
                    }
                    if let (true, ExprKind::Id(rn)) = (counting, &x.k) {
                        if let Some(r) = self.lookup(env, rn) {
                            if self.syms[r].kind == SymKind::Eq && self.syms[r].foreign.is_some() {
                                acc.yes = true;
                            } else if self.syms[r].row_of.is_some() {
                                let c = self.row_ch(r);
                                add_ch(acc, &c);
                            }
                        }
                    }
                }
                ExprKind::Await { .. } => {
                    if counting {
                        acc.yes = true; // it loads: pending, then a value
                    }
                }
                _ => {}
            }
        }
        for c in children(n, false) {
            self.ch_of(c, env, mode, acc, in_peek);
        }
    }
    fn ch_expr(&mut self, e: &'a Expr, env: EId, mode: ChMode) -> Ch {
        let mut acc = Ch::default();
        self.ch_of(Node::E(e), env, mode, &mut acc, false);
        // E-5a (ruled 2026-11-22): a read through a value that may be an instance is a read of what may change
        if !acc.yes && self.instance_read(e, env, mode != ChMode::Out).is_some() {
            acc.yes = true;
        }
        acc
    }
    fn sym_ch(&mut self, s: Option<SId>) -> Ch {
        let Some(s) = s else { return Ch::default() };
        if let Some(m) = self.ch_memo.get(&s) {
            return m.clone();
        }
        self.ch_memo.insert(s, Ch::default()); // a cycle adds nothing
        let r = self.sym_ch_of(s);
        self.ch_memo.insert(s, r.clone());
        r
    }
    /// E-5a: whether a row's fields can change: whether the list it is a row of does.
    fn row_ch(&mut self, row: SId) -> Ch {
        if let Some(m) = self.ch_memo.get(&row) {
            return m.clone();
        }
        self.ch_memo.insert(row, Ch::default());
        let (e, env) = self.syms[row].row_of.unwrap();
        let r = self.ch_expr(e, env, ChMode::Out);
        self.ch_memo.insert(row, r.clone());
        r
    }
    fn sym_ch_of(&mut self, s: SId) -> Ch {
        let one = |yes: bool, dep: Option<String>| Ch { yes, deps: dep.into_iter().collect() };
        if let Some(k) = self.syms[s].export_key.clone() {
            return one(false, Some(format!("exp|{}", k))); // an .rx import: its module knows
        }
        match self.syms[s].kind {
            SymKind::Props if self.syms[s].view_of.is_some() => one(true, None),
            SymKind::Props => one(false, Some(format!("prop|{}|*", self.regions[self.syms[s].region].key.clone().unwrap_or_default()))),
            SymKind::Import => one(self.syms[s].reader || self.syms[s].standin, None), // MO-6g: what a stand-in answers is not known: it may change
            SymKind::Source => {
                if self.changed.contains(&s) {
                    one(true, None)
                } else if self.syms[s].question {
                    match self.syms[s].expr {
                        Some((e, env)) => self.ch_expr(e, env, ChMode::Out),
                        None => one(false, None),
                    }
                } else {
                    one(false, None)
                }
            }
            SymKind::Eq => {
                let sy = &self.syms[s];
                if sy.param || sy.reader || self.changed.contains(&s) {
                    return one(true, None); // a ref parameter: the caller's, reactive
                }
                if let Some(f) = &sy.foreign {
                    return one(sy.via_field || f.has_ref() || !sy.held.is_empty(), None); // MO-10b: a value result is made once; a reader, or a field that holds, changes
                }
                match sy.eq_expr {
                    Some((e, env)) => self.ch_expr(e, env, ChMode::Out),
                    None => one(true, None),
                }
            }
            SymKind::Fn => match self.syms[s].fn_tail {
                Some((e, env)) => self.ch_expr(e, env, ChMode::Out),
                None => one(false, None), // a JS fn is pure (R-io)
            },
            _ => one(false, None),
        }
    }
    /// At the end of the module: a kept peek of what can change. Not when the rest of the expression changes — then the peek is
    /// a sample, read again each time (`a + peek b`). With the whole program (`whole`), what only another module can tell waits.
    fn kept_peek_check(&mut self) {
        for (e, env, line) in std::mem::take(&mut self.kept_peeks) {
            let o = self.ch_expr(e, env, ChMode::Out);
            if o.yes {
                continue;
            }
            // N7-3 (2026-12-02, the seventh review's b09): a peek among the arguments of a drafted io call bound here, which
            // IO_IN_REACTIVE names: the row's word decides what it is — `instantiates` calls it once, where it is made, and
            // `peek` is then the spelling (`createForm({ initialInput: peek(props.initial) })`); the message's two ways
            // were refused once that word was written (the call is said once, by IO_IN_REACTIVE)
            if let ExprKind::Call { f, .. } = &e.k {
                if let ExprKind::Id(n) = &f.k {
                    if self.bound_calls.contains_key(&e.id()) && self.lookup(env, n).is_some_and(|s| self.syms[s].io && self.syms[s].generated.is_some()) {
                        continue;
                    }
                }
            }
            let mut ps = vec![];
            peeks_in(Node::E(e), &mut ps);
            for p in ps {
                let ExprKind::Peek(inner) = &p.k else { continue };
                let pc = self.ch_expr(inner, env, ChMode::All);
                if !pc.yes && pc.deps.is_empty() {
                    continue;
                }
                self.set_line(line);
                self.at = p.span;
                let (peek, what) = (show(p), show(inner));
                // E-9b: a call of a fn that only names values is a part of the equation, so what it is given is kept with it
                let lifted = match &e.k {
                    ExprKind::Call { f, .. } => match &f.k {
                        ExprKind::Id(n) if self.lookup(env, n).and_then(|s| self.syms[s].fn_decl).is_some_and(|d| matches!(d, Decl::Fn { named: true, .. })) => format!(" (an argument of {n}(…), a lifted call: a fn that only names values is a part of the equation that calls it, E-9b)"),
                        _ => String::new(),
                    },
                    _ => String::new(),
                };
                if !self.opts.whole || (pc.yes && o.deps.is_empty()) {
                    self.err("SNAPSHOT_KEPT", "E-5a", kept_msg(&peek, &why_of(&what, &pc)) + &lifted);
                } else {
                    self.deferred.push(Deferred { line, at: self.place(p.span), peek, what, p: pc, o: o.clone() });
                }
            }
        }
    }
    /// E-5a: what the whole-program pass needs from this module.
    pub fn peek_facts(&mut self, p: &'a Program) -> PeekFacts {
        let file = self.opts.file.clone().unwrap_or_else(|| "main.rx".into());
        let mut f = PeekFacts::default();
        let apps: Vec<(String, Vec<(String, &'a Expr, EId)>)> = self.apps.iter().filter_map(|a| self.regions[a.comp].key.clone().map(|k| (k, a.args.clone()))).collect();
        for (k, args) in apps {
            for (field, e, env) in args {
                let c = self.ch_expr(e, env, ChMode::Out);
                f.apps.push((k.clone(), field, c));
            }
        }
        let provs: Vec<(String, &'a Expr, EId)> = self.provisions.iter().map(|x| (x.key.clone(), x.e, x.env)).collect();
        for (k, e, env) in provs {
            let c = self.ch_expr(e, env, ChMode::Out);
            f.provs.push((k, c));
        }
        let root = self.root_env.unwrap();
        for d in &p.decls {
            if !d.exported() {
                continue;
            }
            let Some(name) = d.name() else { continue };
            let Some(&s) = self.envs[root].vars.get(name) else { continue };
            match self.syms[s].kind {
                SymKind::Comp => {
                    if let Some(k) = self.syms[s].comp_region.and_then(|r| self.regions[r].key.clone()) {
                        f.exported.push(k.clone());
                        if matches!(d, Decl::Component { is_default: true, .. }) {
                            f.aliases.push((format!("{}#default", file), k));
                        }
                    }
                }
                SymKind::Source | SymKind::Eq | SymKind::Fn => {
                    let c = self.sym_ch(Some(s));
                    f.exports.push((format!("{}#{}", file, name), c));
                }
                _ => {}
            }
        }
        f.escapes = self.escapes.iter().cloned().collect();
        f.deferred = std::mem::take(&mut self.deferred);
        f
    }

    fn row_check(&mut self, name: &str, ty: Option<&str>, env: EId) {
        let Some(ty) = ty else { return };
        let Some(m) = ROW_WORDS.find(ty) else { return };
        let m0 = js_trim(m.as_str()).to_string();
        let words = split_rows(&m0);
        let written: HashSet<String> = words.iter().map(|w| match w.find('(') { Some(i) => w[..i].to_string(), None => w.clone() }).collect();
        let inferred = match self.envs[env].vars.get(name).copied() {
            Some(s) if self.syms[s].rows.is_some() => self.sym_rows(s),
            _ => IndexSet::new(),
        };
        for r in inferred {
            if !written.contains(&r) {
                self.err("ROW_NARROWER_THAN_INFERRED", "CN-4a", format!("{} is declared `{}` but its value is also `{}`", name, m0, r));
            }
        }
        let fw = words.iter().find(|w| w.starts_with("fails(")).cloned();
        let line = self.line;
        self.later.push(Later::RowFails { name: name.to_string(), env, fw, written: m0, line, at: self.at });
    }
    /// R-f-1: a name in a catch, a boundary or an import's `fails` must be an error class.
    /// `within`: the node that names it (an import's `fails`, a catch, an `errored` region): its anchor is the name there.
    fn err_class(&mut self, n: &str, env: EId, within: Span) {
        if n == "Error" || n == "Panic" {
            return;
        }
        let ok = self.lookup(env, n).is_some_and(|s| matches!(self.syms[s].kind, SymKind::ErrClass | SymKind::Import));
        if !ok {
            self.err_on(self.name_in(within, n), "NOT_AN_ERROR_CLASS", "R-f-1", format!("{} is not an error class (declare it: `error {}(…)`)", n, n));
        }
    }

    // ---- expressions ----
    /// The function of the language a name is, where it is mentioned (`names.rs`).
    fn lang(&self, env: EId, name: &str) -> Option<Lang> {
        language(name, self.lookup(env, name).is_some(), self.opts.conformance)
    }
    /// `map(…)` is the language's only where nothing binds `map`.
    fn maps_into_records(&self, e: &Expr, env: EId) -> bool {
        maps_into_records(e) && !matches!(&e.k, ExprKind::Call { f, .. } if matches!(&f.k, ExprKind::Id(n) if self.lang(env, n).is_none()))
    }
    fn resolve(&mut self, name: &str, env: EId, ctx: Ctx) -> Option<SId> {
        if let Some(s) = self.lookup(env, name) {
            if let Some(c) = self.syms[s].no_props.clone() {
                self.err("UNBOUND", "RG-4b", format!("{} is not declared here: component {} declares no props — declare what it takes, `component {}(props: {{ … }})`, and pass it where it is applied", name, c, c));
            }
            self.sided(s, ctx);
            return Some(s);
        }
        let lang = self.lang(env, name);
        if lang == Some(Lang::Fn) {
            return None;
        }
        if ctx.imperative && (lang == Some(Lang::Log) || DOLLAR_PARAM.is_match(name)) {
            return None;
        }
        let why = if let Some(why) = harness_reason(name) { why } else if name == "as" { ": `as` is not .rx: a value has the type it was made with — give the type where the value is declared (`source s: T := …`, a parameter, a fn's result), or narrow it with a fn, `fn asT(v: string): T => …` (07 §2)" } else if JS_GLOBALS.split(' ').any(|g| g == name) { ": JavaScript's globals are not in scope — export what you use of it from a `.js` module, and import that" } else { " (a component sees its declaration site, not its caller — RG-7a)" };
        self.err("UNBOUND", "SCOPE", format!("{} is not declared here{}", name, why));
        None
    }
    /// 12 SF-3/SF-5: what a name may be on this side.
    fn sided(&mut self, s: SId, ctx: Ctx) {
        let (name, kind, side) = (self.syms[s].name.clone(), self.syms[s].kind, self.syms[s].side);
        if !ctx.server {
            if side == Some(Side::Server) {
                self.err("SERVER_ONLY", "SF-5a", format!("{} is `server` JS: it is not in the client bundle — call it in a `server fn` body", name));
            }
            return;
        }
        if side == Some(Side::Client) {
            self.err("CLIENT_IN_SERVER", "SF-5c", format!("{} is `client` JS and this is a server function's body", name));
            return;
        }
        let what = if kind.reactive() {
            Some(match kind {
                SymKind::Source => "a source",
                SymKind::Eq => "an equation",
                _ => "the component's props",
            })
        } else {
            match kind {
                SymKind::Context => Some("a context"),
                SymKind::Comp => Some("a component"),
                SymKind::Action => Some("a client action"),
                _ => None,
            }
        };
        let via = if what.is_some() { None } else if kind == SymKind::Fn { self.reach(s, &mut HashSet::new()) } else { None };
        if what.is_some() || via.is_some() {
            let w = match what {
                Some(w) => w.to_string(),
                None => format!("a fn that reads {}", via.unwrap()),
            };
            self.err(
                "SERVER_CAPTURE",
                "SF-3",
                format!("a server function's body names {}, {}: it runs in its own request on the server, where that is not the client's — pass what it needs as an argument", name, w),
            );
        }
    }
    /// SF-3: the reactive state a value fn reads, through the fns it calls; `None` if none.
    fn reach(&self, f: SId, seen: &mut HashSet<SId>) -> Option<String> {
        if seen.contains(&f) {
            return None;
        }
        let (Some(d), Some(denv)) = (self.syms[f].fn_decl, self.syms[f].decl_env) else { return None };
        seen.insert(f);
        let Decl::Fn { params, decls, tail, .. } = d else { return None };
        let mut bound: HashSet<String> = params.iter().map(|p| p.name.clone()).collect();
        for x in decls {
            if let Some(n) = x.name() {
                bound.insert(n.to_string());
            }
        }
        let mut names = IndexSet::new();
        for x in decls {
            match x {
                Decl::Eq { e, .. } => free_names(e, &bound, &mut names),
                Decl::Source { init, .. } => free_names(init, &bound, &mut names),
                _ => {}
            }
        }
        free_names(tail, &bound, &mut names);
        let first = decls.iter().map(Node::D).chain(std::iter::once(Node::E(tail))).find_map(first_use);
        if let Some(u) = first {
            return Some(format!("use {u}"));
        }
        for n0 in names {
            let n = strip_pre(&n0);
            let Some(s) = self.lookup(denv, n) else { continue };
            let k = self.syms[s].kind;
            if k.reactive() || k == SymKind::Context {
                return Some(n.to_string());
            }
            if k == SymKind::Fn {
                if let Some(r) = self.reach(s, seen) {
                    return Some(format!("{} → {}", n, r));
                }
            }
        }
        None
    }

    /// `field`: the member read of an identifier (`props.title`), for the model (CP-6).
    fn expr(&mut self, e: &'a Expr, env: EId, ctx: Ctx, field: Option<&str>) {
        if e.span.is_none() {
            return self.expr_in(e, env, ctx, field);
        }
        let was = std::mem::replace(&mut self.at, e.span);
        self.expr_in(e, env, ctx, field);
        self.at = was;
    }
    fn expr_in(&mut self, e: &'a Expr, env: EId, ctx: Ctx, field: Option<&str>) {
        // MO-10i: the closures being walked, innermost last — a library's draft is its callback's alone
        if let ExprKind::Fn { .. } = &e.k {
            // a draft path's updater is applied where it is written: part of the callback, not a closure of its own
            if self.updaters.contains(&(e.id())) {
                return self.expr_k(e, env, ctx, field);
            }
            self.fn_seq += 1;
            let id = self.fn_seq;
            self.fn_stack.push(id);
            let draft_cb = self.draft_fns.contains_key(&(e.id()));
            if draft_cb {
                self.draft_cbs.push(id);
            }
            self.expr_k(e, env, ctx, field);
            if draft_cb {
                self.draft_cbs.pop();
            }
            self.fn_stack.pop();
            return;
        }
        self.expr_k(e, env, ctx, field)
    }
    // ---- MO-10k: values the checker confines, by mention ----
    /// MO-10k: the declared type of a path over a declared JS result — the bound name, a field of it, what a method
    /// of it answers, an element (a `for` row, an index) — where the declaration's text says it (`ty_step`).
    fn decl_ty(&self, e: &Expr, env: EId, depth: usize) -> Option<String> {
        if depth > 32 {
            return None;
        }
        match &e.k {
            ExprKind::Id(n) => {
                let s = self.lookup(env, n)?;
                let sy = &self.syms[s];
                // a component's props are what its props type says (2026-11-22)
                if sy.kind == SymKind::Props {
                    return self.props_ty.get(&sy.region).cloned();
                }
                // MO-8t: a declared value's type says what its function fields answer, as a declared result's does
                if sy.kind == SymKind::Import && sy.const_ty.is_some() {
                    return sy.const_ty.clone();
                }
                if !matches!(sy.kind, SymKind::Eq | SymKind::Value) {
                    return None;
                }
                if let Some(t) = &sy.ret_ty {
                    return Some(t.clone());
                }
                if let Some((list, lenv)) = sy.row_of {
                    return ty_step(&self.decl_ty(list, lenv, depth + 1)?, &TStep::Elem);
                }
                let (v, venv) = sy.val?;
                match v.k {
                    ExprKind::Id(_) | ExprKind::Member { .. } | ExprKind::Index { .. } | ExprKind::Call { .. } | ExprKind::Use(_) => self.decl_ty(v, venv, depth + 1),
                    _ => None,
                }
            }
            // what a context provides is what its declaration types it (2026-11-22)
            ExprKind::Use(n) => self.lookup(env, n).and_then(|s| self.syms[s].ctx.as_ref()).and_then(|c| c.ty.clone()),
            ExprKind::Member { o, p, .. } => ty_step(&self.decl_ty(o, env, depth + 1)?, &TStep::Field(p.clone())),
            ExprKind::Index { o, i, .. } => {
                let t = self.decl_ty(o, env, depth + 1)?;
                if let ExprKind::Lit(Lit::Num(n)) = &i.k {
                    if let Some(item) = ty_item(&t, *n) {
                        return Some(item);
                    }
                }
                match (&i.k, lit_key(i)) {
                    (ExprKind::Lit(Lit::Num(_)), _) | (_, None) => ty_step(&t, &TStep::Elem),
                    (_, Some(k)) => ty_step(&t, &TStep::Field(k)),
                }
            }
            ExprKind::Call { f, .. } if matches!(f.k, ExprKind::Member { .. } | ExprKind::Index { .. }) => ty_step(&self.decl_ty(f, env, depth + 1)?, &TStep::Call),
            // MO-10b: what a declared fn answers, where its row marks a part `io`
            ExprKind::Call { f, .. } => match &f.k {
                ExprKind::Id(n) => self.lookup(env, n).and_then(|s| self.syms[s].ret_io.clone()),
                _ => None,
            },
            _ => None,
        }
    }
    /// MO-10k: a value its declaration says is a primitive (a declared scalar field, what a declared method answers)
    /// holds no part of the value it was read from.
    fn decl_prim(&self, e: &Expr, env: EId) -> bool {
        self.decl_ty(e, env, 0).is_some_and(|t| ty_scalar(&t))
    }
    /// The names `e`'s value may come from (`flows`), read in `env`.
    fn flow_names(&self, e: &Expr, env: EId) -> IndexSet<String> {
        let mut out = IndexSet::new();
        flows(e, &HashSet::new(), &HashMap::new(), &Look { builtin: &|n| self.lookup(env, n).is_none(), prim: &|x| self.decl_prim(x, env) }, &mut out);
        out
    }
    /// MO-10k: whether `e`'s value may be, or hold, a value of kind `k`: the first name it mentions that may, and the
    /// binding that value was made at.
    fn gives(&mut self, e: &Expr, env: EId, k: Taint) -> Option<(String, SId)> {
        for n in self.flow_names(e, env) {
            if let Some(s) = self.lookup(env, &n) {
                if let Some(root) = self.tainted(s, k) {
                    return Some((n, root));
                }
            }
        }
        None
    }
    /// MO-10k: a name may be, or hold, a value of kind `k` when it is bound to one (`taint_root`), or to an expression
    /// that mentions a name that may (`flows`): an equation's or a local's value, the list a row or a loop variable goes
    /// through, the arguments a parameter may be given, what an `.rx` fn or an action of this module returns. A name
    /// whose value comes from where the checker cannot look — a prop, a parameter of a function passed as a value, a
    /// source, an import — is not one. A least fixpoint: a name being decided adds nothing, and an answer found short of one is not kept.
    fn tainted(&mut self, s: SId, k: Taint) -> Option<SId> {
        if let Some(m) = self.taint_memo.get(&(k, s)) {
            return *m;
        }
        if !self.taint_busy.insert((k, s)) {
            self.taint_cut += 1;
            return None;
        }
        let cut = self.taint_cut;
        let r = self.tainted_of(s, k);
        self.taint_busy.remove(&(k, s));
        if r.is_some() || self.taint_cut == cut {
            self.taint_memo.insert((k, s), r);
        }
        r
    }
    fn taint_root(&self, s: SId, k: Taint) -> bool {
        let sy = &self.syms[s];
        match k {
            Taint::Instance => sy.kind == SymKind::Eq && !sy.via_field && matches!(sy.foreign, Some(FShape::Part(Part::Value)) | Some(FShape::Fields(_))),
        }
    }
    fn tainted_of(&mut self, s: SId, k: Taint) -> Option<SId> {
        if self.taint_root(s, k) {
            return Some(s);
        }
        let mut from: Vec<(&'a Expr, EId)> = vec![];
        from.extend(self.syms[s].val);
        from.extend(self.syms[s].row_of);
        from.extend(self.syms[s].srcs.iter().copied());
        for (e, env) in from {
            if let Some((_, r)) = self.gives(e, env, k) {
                return Some(r);
            }
        }
        if let Some((names, env)) = self.syms[s].ret_flows.clone() {
            for n in names {
                if let Some(t) = self.lookup(env, &n) {
                    if let Some(r) = self.tainted(t, k) {
                        return Some(r);
                    }
                }
            }
        }
        None
    }
    /// MO-10i (ruled 2026-11-22): a library's draft is a place, not a value. Its name stands only in the callback it is
    /// the parameter of: a closure made inside may run after the library has taken the draft back, so it may not name
    /// it — except a draft path's updater, which is applied where it is written.
    fn draft_here(&mut self, s: SId, name: &str) {
        if let Some(own) = self.syms[s].draft_fn {
            if self.fn_stack.last() != Some(&own) {
                self.err("DRAFT_ESCAPES", "MO-10i", format!("{name} is a library's draft, its callback's only while that call runs: a closure made inside the callback may run after the library has taken it back — use {name} in the callback itself (a loop is `for (const x of xs) {{ … }}`), or read what the closure needs into a local first (a read of a draft is a copy)"));
            }
        }
    }
    /// MO-10f: the held fields at or below what `e` names — a result with held fields, or a path to a record of them —
    /// by their paths from it. Empty when `e` is neither.
    fn held_under(&self, e: &Expr, env: EId) -> Vec<(String, bool, Vec<String>)> {
        let (root, path): (&str, Vec<Option<String>>) = match &e.k {
            ExprKind::Id(n) => (n.as_str(), vec![]),
            _ => match field_path(e) {
                Some(x) => x,
                None => return vec![],
            },
        };
        if !path.iter().all(|p| p.is_some()) {
            return vec![];
        }
        let Some(t) = self.lookup(env, root) else { return vec![] };
        let pre: String = path.iter().flatten().map(|p| format!("{p}.")).collect();
        self.syms[t].held.iter().filter_map(|h| h.0.strip_prefix(&pre).map(|r| (r.to_string(), h.1, h.2.clone()))).collect()
    }
    /// MO-10f (closed 2026-11-22): the operations of a result with held fields are its declared fields. `e` reads a
    /// member of one, or of a record of held fields below it.
    fn held_member(&mut self, e: &'a Expr, env: EId) {
        let Some((root, path)) = field_path(e) else { return };
        let Some(t) = self.lookup(env, root) else { return };
        if self.syms[t].held.is_empty() {
            return;
        }
        // MO-10f (closed 2026-11-22): what is read from a result with held fields, or from a record of them below it, is
        // a field its declaration names. Anything else — a method every object inherits (`valueOf`, `toJSON`), a field
        // the declaration does not have — is not an operation of the result: what it answers may be the result itself.
        // A key the checker cannot name reads some field, and is not called
        if !path.is_empty() {
            let obj = &path[..path.len() - 1];
            let below = |key: &str| {
                let segs: Vec<&str> = key.split('.').collect();
                segs.len() > obj.len() && segs.iter().zip(obj).all(|(a, b)| b.as_deref().is_none_or(|b| b == *a))
            };
            if obj.iter().all(|x| x.is_some()) && self.syms[t].held.iter().any(|h| below(&h.0)) {
                let mut ty = self.syms[t].ret_ty.clone();
                for seg in obj.iter().flatten() {
                    ty = ty.and_then(|x| ty_step(&x, &TStep::Field(seg.clone())));
                }
                let fields = ty.as_deref().and_then(ty_fields);
                let whole = match &e.k {
                    ExprKind::Member { o, .. } | ExprKind::Index { o, .. } => show(o),
                    _ => root.to_string(),
                };
                match (path.last().unwrap(), fields) {
                    (Some(k), Some(fs)) if !fs.iter().any(|f| &f.0 == k) => {
                        let names = fs.iter().map(|f| f.0.clone()).collect::<Vec<_>>().join(", ");
                        self.err("RESULT_AS_VALUE", "MO-10f", format!("{whole}.{k} is not a field {whole}'s declaration names ({names}): {whole} is a JS result whose fields hold or fail where each is read, so what is read from it is one of those fields — a method every object has (`valueOf`, `toJSON`, `toString`) may answer the result itself, and a field the declaration leaves out has no rows; declare the field in the `.d.rx`"));
                    }
                    (Some(k), None) if OBJECT_MEMBERS.contains(&k.as_str()) => {
                        self.err("RESULT_AS_VALUE", "MO-10f", format!("{whole}.{k} is a member every object has, and may answer the result itself: {whole} is a JS result whose fields hold or fail where each is read, so what is read from it is a field of the result (its declaration names the result's type and the fields that hold or fail, 09 MO-8y)"));
                    }
                    (None, _) if self.callee_ids.contains(&(e.id())) => {
                        self.err("RESULT_AS_VALUE", "MO-10f", format!("{} is called, and its key is not one the checker can name: {whole} is a JS result whose fields hold or fail where each is read, and a method every object has (`valueOf`) may answer the result itself — call a field its declaration names, `{whole}.refetch()`", show(e)));
                    }
                    _ => {}
                }
            }
        }
    }
    /// MO-10f, MO-10i (ruled 2026-11-22): a JS result whose fields hold or fail, or whose parts take drafts, is read a
    /// part at a time: its name, and a path to a record of such fields, stand only where a part is read from them (the
    /// object of `.` or `[…]`), where an equation gives them another name, or where they are compared or tested. So
    /// every read of a held field is a path the checker sees, and every draft callback is written at its setter's call.
    fn whole_use(&mut self, e: &'a Expr, env: EId) {
        if self.whole_ok.contains(&(e.id())) {
            return;
        }
        let (root, path): (&str, Vec<Option<String>>) = match &e.k {
            ExprKind::Id(n) => (n.as_str(), vec![]),
            _ => match field_path(e) {
                Some(x) => x,
                None => return,
            },
        };
        let Some(t) = self.lookup(env, root) else { return };
        let under = |key: &str| {
            let segs: Vec<&str> = key.split('.').collect();
            segs.len() > path.len() && segs.iter().zip(&path).all(|(a, b)| b.as_deref().is_none_or(|b| b == *a))
        };
        if let Some(h) = self.syms[t].held.iter().find(|h| under(&h.0)) {
            let field = h.0.split('.').nth(path.len()).unwrap_or("").to_string();
            let what = show(e);
            self.err("RESULT_AS_VALUE", "MO-10f", format!("{what} is a JS result whose fields hold or fail where each is read ({what}.{field}), so it is read a field at a time: it is not passed, stored, returned, spread or shown whole — read the field here (`{what}.{field}`) and pass that, which carries its rows; another name for it is an equation, `q = {what}`"));
        } else if path.is_empty() && self.syms[t].kind != SymKind::Fn && self.syms[t].kind != SymKind::Import && !self.syms[t].part_drafts.is_empty() {
            let part = self.syms[t].part_drafts[0].0.clone();
            let part = if part.parse::<usize>().is_ok() { format!("{root}[{part}]") } else { format!("{root}.{part}") };
            self.err("DRAFT_ESCAPES", "MO-10i", format!("{root} holds a function that hands its callback a library's draft ({part}): it is called where it is bound from, `{part}((d) => {{ … }})`, and not passed or stored whole — a function that travels would be given a callback the checker cannot see; share the change as an action"));
        }
    }
    /// What every call does for the values the checker confines (MO-10i, MO-10k), whether it is written in an
    /// expression or is the instantiation an equation binds.
    /// MO-8j, W2: a call in reactive scope, of what calls an argument (or a path of it) while it runs, given one that holds
    /// io there — from the expression walk and from an instantiating fn's call bound to a name. `ref/src/check.ts` `ioGiven`.
    fn io_given(&mut self, f: &'a Expr, args: &'a [Expr], env: EId, in_fn: bool) {
        let fs = match &f.k {
            ExprKind::Id(n) => self.lookup(env, n),
            _ => None,
        };
        let method: Option<&str> = match &f.k {
            ExprKind::Member { p, .. } => CALLS_NOW.contains(&p.as_str()).then_some(p.as_str()),
            ExprKind::Id(n) if fs.is_none() && self.lang(env, n) == Some(Lang::Fn) && CALLS_NOW.contains(&n.as_str()) => Some(n.as_str()),
            _ => None,
        };
        let is_fn = fs.is_some_and(|t| self.syms[t].kind == SymKind::Fn);
        // R-io-3d: a callee that is a closure the module writes — by a name, a field or an item of a literal — calls what its body calls
        let own = if method.is_none() && !is_fn { self.callee_closures(f, env) } else { vec![] };
        for (i, a) in args.iter().enumerate() {
            let s = match &a.k {
                ExprKind::Id(n) => self.lookup(env, n),
                _ => None,
            };
            // …a part of a declared result that is io (MO-10b)
            let named = s.is_some_and(|s| self.syms[s].io || self.syms[s].kind == SymKind::Action) || self.void_method(a, env);
            let action = s.is_some_and(|s| self.syms[s].kind == SymKind::Action);
            let over: Option<&'a Expr> = match (method, &f.k) {
                (None, _) => None,
                (Some(_), ExprKind::Member { o, .. }) => Some(o),
                (Some(_), _) if i > 0 => args.first(),
                _ => None,
            };
            let g = match (&a.k, method) {
                (ExprKind::Id(n), Some(_)) => self.lookup(env, n),
                _ => None,
            };
            let by_name = over.is_some() && g.is_some_and(|g| self.syms[g].kind == SymKind::Fn) && !named;
            let (called, held) = if by_name {
                (self.called_of(g, if method == Some("reduce") { 1 } else { 0 }), 1u8)
            } else if method.is_some() {
                // …or carried: a part of a record, a handler the component is given (SC-4b)
                if !named && !matches!(a.k, ExprKind::Id(_) | ExprKind::Member { .. } | ExprKind::Index { .. }) {
                    continue;
                }
                ([String::new()].into_iter().collect(), 0u8)
            } else if is_fn {
                (self.called_of(fs, i), 2u8)
            } else if !own.is_empty() {
                let mut all = IndexSet::new();
                for &c in &own {
                    all.extend(self.own_calls(c, i));
                }
                (all, 2u8)
            } else {
                continue;
            };
            if !called.is_empty() {
                if named && !by_name && called.contains("") {
                    self.say_given(&show(a), "", f, in_fn, named, action);
                } else {
                    self.later.push(Later::Given { a, over, f, env, line: self.line, at: self.at, in_fn, called, held, named, action });
                }
            }
        }
        // R-io-3e (2026-11-27): what a call hands on. A caller an argument holds where the callee calls it — a closure or
        // a fn, by name, in a record or a list, through any form — may be handed any part of the call's arguments, and a
        // caller that one hands on in turn: what they call of what they are given, no argument may hold as io
        if method.is_some() {
            return;
        }
        if is_fn {
            if fs.is_some_and(|t| self.syms[t].foreign.is_none()) {
                self.later.push(Later::Hands { f, args, env, line: self.line, at: self.at, in_fn, own: vec![] });
            }
            return;
        }
        if !own.is_empty() {
            self.later.push(Later::Hands { f, args, env, line: self.line, at: self.at, in_fn, own });
            return;
        }
        // the language's, an action (refused where it is called)
        if matches!(f.k, ExprKind::Id(_)) && fs.is_none_or(|t| self.syms[t].kind == SymKind::Action || self.syms[t].io) {
            return;
        }
        // …and a callee no form says the inside of: the callers it holds call what they call, of what the call gives
        self.later.push(Later::Callee { f, args, env, line: self.line, at: self.at, in_fn });
    }
    /// R-io-3e: `called[i]`: the paths of the i-th argument the callee calls; `loose`: somewhere in it.
    fn hands(&mut self, f: &'a Expr, args: &'a [Expr], env: EId, (line, l_at): (i64, Span), in_fn: bool, called: Vec<IndexSet<String>>, loose: bool) {
        let callers: Vec<Vec<(String, String)>> = args.iter().map(|a| callers_in(self.caller_parts(a, env).iter())).collect();
        let mut active: IndexSet<String> = IndexSet::new();
        let mut who = String::new();
        for (i, a) in args.iter().enumerate() {
            let c = &called[i];
            if c.is_empty() || matches!(a.k, ExprKind::Fn { .. }) {
                continue;   // a closure written there is read with what it may be handed (its parameters)
            }
            for (at, calls) in &callers[i] {
                let one: IndexSet<String> = [at.clone()].into_iter().collect();
                let hit = if loose { calls_held(tails_of(one.iter()).iter(), c) } else { calls_held(one.iter(), c) };
                if hit.is_some() {
                    active.insert(calls.clone());
                    if who.is_empty() {
                        who = format!("{}{}", show(a), if at.is_empty() { String::new() } else { format!(" (at `{at}`)") });
                    }
                }
            }
        }
        if active.is_empty() {
            return;
        }
        let mut grew = true;
        while grew {
            grew = false;
            for ks in &callers {
                for (at, calls) in ks {
                    let one: IndexSet<String> = [at.clone()].into_iter().collect();
                    if !active.contains(calls) && calls_held(tails_of(one.iter()).iter(), &active).is_some() {
                        active.insert(calls.clone());
                        grew = true;
                    }
                }
            }
        }
        for b in args {
            let ps = self.io_parts(b, env);
            let Some(at) = calls_held(tails_of(ps.iter()).iter(), &active) else { continue };
            let was = self.line;
            self.set_line(line);
            self.at = l_at;
            let which = if at.is_empty() { "what it is given".to_string() } else { format!("`{at}` of what it is given") };
            self.tell_given(&format!("{} holds io", show(b)), &format!("{}(…) calls {who}, a function that calls {which} and may be handed it (R-io-3e)", show(f)), "", "ACTION_CALLED_IN_OWNED_SCOPE", in_fn);
            self.set_line(was);
            return;
        }
    }
    /// R-io-3d: the paths of its i-th parameter a closure of an expression calls while it runs.
    fn own_calls(&mut self, c: (&'a Expr, EId), i: usize) -> IndexSet<String> {
        self.closure_called(c, Some(i))
    }
    /// B3 (2026-11-26): a statement closure written as an item or a field is carried freely, and ends only where a handler
    /// goes. Given anywhere else — a plain attribute or prop, a spread's field that is none, a JavaScript argument its
    /// declaration does not mark `handler` — it is the closure of reactive scope SC-3 refuses. `ok`: the paths that may hold
    /// one. A closure written there itself is SC-3's own. `ref/src/check.ts` `closureGiven`.
    fn closure_given(&mut self, e: &'a Expr, env: EId, ok: &dyn Fn(&str) -> bool, place: &str) {
        self.closure_given_or(e, env, ok, place, None);
    }
    /// …with the way through for the part it holds (N7-1's word, where it is written: the callee, its symbol and the
    /// argument's place).
    fn closure_given_or(&mut self, e: &'a Expr, env: EId, ok: &dyn Fn(&str) -> bool, place: &str, word: Option<(&str, SId, usize)>) {
        if matches!(e.k, ExprKind::Fn { .. }) {
            return;
        }
        let Some(p) = self.parts_of(e, env, true).into_iter().find(|p| !ok(p)) else { return };
        let at = if p.is_empty() { String::new() } else { format!(" (`{p}`)") };
        let more = match word {
            // R9-3 (2026-12-04): a closure that answers a closure that writes — read while the library computes, the closure
            // it answers called later — has no word of a row; the way through is the helper that makes it
            Some((name, _, _)) if !p.contains('.') && part_at(e, &p).is_some_and(answers_callback) => callback_answer_hint(name),
            // (a record in the record: no row word reaches it)
            Some((name, s, i)) if !p.contains('.') => {
                // (R9-2, 2026-12-04: an item of a list given there — `[() => { … }]` — is the parameter's: its word is the
                // parameter's own, `source: handler`, which is every item's; `{ 0: handler }` was no row's text)
                let field = Some(p.as_str()).filter(|k| !k.is_empty() && !k.bytes().all(|b| b.is_ascii_digit()));
                let what = if field.is_some() { "that field" } else { "that parameter" };
                format!(". If {name}(…) calls it only later, from an event — a timer, a listener; not while it computes — {what} is `handler` (09 MO-10g){}", self.handler_spelling(name, s, i, field))
            }
            _ => String::new(),
        };
        self.err("REACTIVE_WRITE_IN_OWNED_SCOPE", "W-2", format!("{} holds a statement closure{at}, given {place}: a closure made in reactive scope is a pure function (SC-3) unless it goes where a handler is taken — an `on…` attribute or prop, `ref`, a parameter declared `handler`{more}", show(e)));
    }
    /// MO-10g (2026-11-29): an action — or what holds one: a record of actions, a handler prop handed on — given to a JS
    /// component's prop its declaration types a function without `handler`. The library may call it while it computes,
    /// and an action called in an owned scope is refused by Solid as the write is (`ACTION_CALLED_IN_OWNED_SCOPE`): the
    /// same as a statement closure there, which SC-3 refuses. `ref/src/check.ts` `actionGiven`.
    fn action_given(&mut self, e: &'a Expr, env: EId, tail: &str) {
        if matches!(e.k, ExprKind::Fn { .. }) {
            return;
        }
        let Some(p) = self.parts_of(e, env, false).into_iter().next() else { return };
        let at = if p.is_empty() { String::new() } else { format!(" (`{p}`)") };
        self.err("REACTIVE_WRITE_IN_OWNED_SCOPE", "W-2", format!("{} holds an action{at}, given {tail}", show(e)));
    }
    /// N7-3 (2026-12-02, the seventh review's b06): the spelling that works for a statement closure written where the
    /// component computes and called later, from an event (a library's listener, d3's `.on("zoom", …)`): an action of the
    /// component, given by name — with the closure's own parameters, under a name nothing in scope has.
    /// `ref/src/check.ts` `actionSpelling`.
    fn action_spelling(&self, params: &[String], ptypes: &[Option<String>], env: EId) -> String {
        let mut name = "handle".to_string();
        let mut k = 2;
        while self.lookup(env, &name).is_some() || self.lang(env, &name).is_some() {
            name = format!("handle{k}");
            k += 1;
        }
        let ps: Vec<String> = params.iter().enumerate().map(|(i, p)| match ptypes.get(i).cloned().flatten() {
            Some(t) => format!("{p}: {t}"),
            None => p.clone(),
        }).collect();
        format!(". Where it runs later — called from an event, as a listener a library adds — it is an action of the component, given by name: `action {name}({}) {{ … }}`, with this closure's statements as its body, declared in the component, and `{name}` written where the closure is", ps.join(", "))
    }
    /// B3: a call of JavaScript in reactive scope, given a statement closure where its declaration does not say `handler`.
    fn js_given(&mut self, f: &'a Expr, args: &'a [Expr], s: Option<SId>, env: EId) {
        let (Some(s), ExprKind::Id(name)) = (s, &f.k) else { return };
        if !(self.syms[s].kind == SymKind::Import || (self.syms[s].kind == SymKind::Fn && self.syms[s].foreign.is_some())) || self.syms[s].standin {
            return; // MO-6g: a stand-in takes a closure where a handler is taken
        }
        let cbs = self.syms[s].cbs.clone();
        for (i, a) in args.iter().enumerate() {
            let c = cbs.get(i).cloned().flatten();
            if c.as_ref().is_some_and(|c| c.0) {
                continue;
            }
            let fields: Vec<String> = c.clone().map(|c| c.1).unwrap_or_default();
            // R9-3 (2026-12-04, re-check 9): an expression closure given here that calls an action — `listen(() => bump())` —
            // is ACTION_CALLED_IN_OWNED_SCOPE where the action is called; its way through is this parameter's word (or the
            // field's), or, for one that answers a closure (an undo history's source), the helper that makes that closure
            {
                let put = |x: &'a Expr, field: Option<&str>, this: &mut Self| {
                    let ExprKind::Fn { stmts: None, body, .. } = &x.k else { return };
                    if x.span.is_none() || field.is_some_and(|k| crate::parse::field_marked(&fields, k)) {
                        return;
                    }
                    let tail = if matches!(body.k, ExprKind::Fn { .. }) {
                        callback_answer_hint(name)
                    } else {
                        format!(". If {name}(…) calls the closure only later, from an event — a timer, a listener; not while it computes — {} is `handler` (09 MO-10g){}", if field.is_some() { "that field" } else { "that parameter" }, this.handler_spelling(name, s, i, field))
                    };
                    this.given_act.push((x.span, tail));
                };
                match &a.k {
                    ExprKind::Fn { .. } => put(a, None, self),
                    ExprKind::Arr(items) => items.iter().for_each(|x| put(x, None, self)),
                    ExprKind::Rec(fs) => fs.iter().for_each(|f| if let Field::Kv { key, v } = f { put(v, Some(key.as_str()), self) }),
                    _ => {}
                }
            }
            if matches!(a.k, ExprKind::Fn { stmts: Some(_), .. }) {
                let tail = if answers_callback(a) {
                    format!("to {name}(…), JavaScript that may call it while it computes: a closure made in reactive scope is a pure function (SC-3) unless it goes where a handler is taken{}", callback_answer_hint(name))
                } else {
                    format!("to {name}(…), JavaScript that may call it while it computes: a closure made in reactive scope is a pure function (SC-3) unless it goes where a handler is taken. If {name}(…) calls it only later, from an event — a timer, a listener; not while it computes — that parameter is `handler` (09 MO-10g){}", self.handler_spelling(name, s, i, None))
                };
                self.given_tail.insert(a.id(), tail);
            }
            let ok = |p: &str| !p.is_empty() && crate::parse::field_marked(&fields, p.split('.').next().unwrap_or(""));
            // N7-1 (2026-12-02): the word that says it runs later, for the parameter or the options' field that holds it
            self.closure_given_or(a, env, &ok, &format!("to {name}(…), JavaScript that may call it while it computes"), Some((name, s, i)));
            // MO-10g (2026-11-29): an action there too, as at a JS component's prop — one mistake, one answer (the second
            // review's N6: a closure was refused where the same callback given as an action was accepted)
            // …where the row types the position as a function the library computes with: a record of handlers handed
            // on to JavaScript whose parameter is `object`, or a named type, is as it was (examples/rx-ui-sdk's `create(
            // primitive, options)`, which the first cut of this refused)
            let pure_at = self.syms[s].pure_cbs.get(i).cloned().flatten();
            if let (Some((whole, pure_fields)), false) = (pure_at, matches!(a.k, ExprKind::Fn { .. })) {
                let closures = self.parts_of(a, env, true); // (a statement closure there is said above, once)
                let pure = |p: &str| if p.is_empty() { whole } else { crate::parse::field_marked(&pure_fields, p.split('.').next().unwrap_or("")) };
                if let Some(p) = self.parts_of(a, env, false).into_iter().find(|p| pure(p) && !closures.contains(p)) {
                    let at = if p.is_empty() { String::new() } else { format!(" (`{p}`)") };
                    self.err("REACTIVE_WRITE_IN_OWNED_SCOPE", "W-2", format!("{} holds an action{at}, given to {name}(…), JavaScript that may call it while it computes: an action called in an owned scope is refused as a write there is (Solid's ACTION_CALLED_IN_OWNED_SCOPE) — it goes where a handler is taken: a parameter or a field of its options that its declaration marks `handler` (MO-10g){}", show(a), if p.contains('.') { String::new() } else { self.handler_spelling(name, s, i, p.split('.').next().filter(|k| !k.is_empty())) }));
                }
            }
        }
    }
    fn say_given(&mut self, n: &str, at: &str, f: &Expr, in_fn: bool, named: bool, action: bool) {
        let what = if at.is_empty() {
            format!("{n} is io")
        } else if at.ends_with('?') {
            format!("{n} may hold io{} (R-io-3d)", if at == "?" { String::new() } else { format!(" under `{}`", &at[..at.len() - 2]) })
        } else {
            format!("{n} holds io at `{at}`")
        };
        let code = if named && at.is_empty() && !action { "IO_IN_REACTIVE" } else { "ACTION_CALLED_IN_OWNED_SCOPE" };
        let like = if at.is_empty() { format!(", as `(x) => {n}(x)` would be") } else { String::new() };
        self.tell_given(&what, &format!("{}(…) calls it", show(f)), &like, code, in_fn);
    }
    fn tell_given(&mut self, what: &str, who: &str, like: &str, code: &str, in_fn: bool) {
        if in_fn {
            self.err("IO_IN_FN", "R-io-2", format!("{what}, and {who}; a fn is pure by definition"));
        } else {
            self.err(code, "IO-2", format!("{what}, and {who} while the call runs: it is called in reactive scope (R-io-3){like} — call it from a handler or an action"));
        }
    }
    fn call_marks(&mut self, f: &'a Expr, args: &'a [Expr], env: EId) {
        self.callee_ids.insert(f.id());
        // MO-10i, N7-3 (2026-12-02): a callback written in a field of an options record a JS fn gives its library's draft
        // (`createWSStore(ws, { patch: (draft, msg) => { … } })`): its parameter is the draft, as a callback parameter's is
        let field_drafts = match &f.k {
            ExprKind::Id(n) => self.lookup(env, n).map(|t| self.syms[t].field_drafts.clone()).unwrap_or_default(),
            _ => vec![],
        };
        if let ExprKind::Id(n) = &f.k {
            if let Some(t) = self.lookup(env, n).filter(|&t| self.syms[t].kind == SymKind::Import || self.syms[t].foreign.is_some()) {
                for (i, a) in args.iter().enumerate() {
                    if let ExprKind::Rec(fs) = &a.k {
                        for fl in fs {
                            if let Field::Kv { key, v } = fl {
                                if let ExprKind::Fn { params, .. } = &v.k {
                                    self.field_closures.insert(v.id(), (n.clone(), t, i, key.clone(), params.clone()));
                                }
                            }
                        }
                    }
                }
            }
        }
        for (i, k, ps) in field_drafts {
            let Some(ExprKind::Rec(fs)) = args.get(i).map(|a| &a.k) else { continue };
            for fl in fs {
                if let Field::Kv { key, v } = fl {
                    if *key == k {
                        if matches!(v.k, ExprKind::Fn { .. }) {
                            self.draft_fns.insert(v.id(), ps.clone());
                        } else {
                            self.err("DRAFT_ESCAPES", "MO-10i", format!("{}(…) hands the callback at `{k}` a library's draft: write the callback there, as a closure (`{k}: (d) => {{ … }}`) — a function made elsewhere would be given the draft where the checker cannot see what it does with it", show(f)));
                        }
                    }
                }
            }
        }
        // MO-10i: the callbacks this call hands a library's draft — by the callee's own name, or a part read off
        // a result (`st[1](…)`). Each is a closure written here, so its parameter is known to be the draft
        let drafts = match &f.k {
            ExprKind::Id(n) => self.lookup(env, n).map(|t| self.syms[t].drafts.clone()).unwrap_or_default(),
            _ => self.part_drafts_of(f, env).unwrap_or_default(),
        };
        for (i, ps) in drafts {
            match args.get(i) {
                Some(a) if matches!(a.k, ExprKind::Fn { .. }) => {
                    self.draft_fns.insert(a.id(), ps);
                }
                // …or the name of a closure used for nothing else (`updater_positions`): its parameter is known as well
                Some(a) if matches!(&a.k, ExprKind::Id(n) if self.lookup(env, n).is_some_and(|t| self.syms[t].updater.as_ref() == Some(&ps))) => {
                    self.updater_ok.insert(a.id());
                }
                Some(_) => self.err("DRAFT_ESCAPES", "MO-10i", format!("{}(…) hands this callback a library's draft: write the callback here, as a closure (`(d) => {{ … }}`) — a function made elsewhere would be given the draft where the checker cannot see what it does with it", show(f))),
                None => {}
            }
        }
        // MO-10i (closed 2026-11-22): a method called on a draft, or on what such a method answers, is one of plain
        // data's, by name. One that calls a function it is given takes it as a closure written here: the closure is
        // called now, with places of the draft, so its parameters are the draft's as a loop's variable is
        if let ExprKind::Member { o, .. } | ExprKind::Index { o, .. } = &f.k {
            if self.draft_chain(o, env) {
                let key = match &f.k {
                    ExprKind::Member { p, .. } => Some(p.clone()),
                    ExprKind::Index { i, .. } => lit_key(i),
                    _ => None,
                };
                match key.as_deref() {
                    Some(m) if DRAFT_CALLBACKS.contains(&m) => {
                        for (i, a) in args.iter().enumerate() {
                            if let ExprKind::Fn { params, .. } = &a.k {
                                self.draft_fns.entry(a.id()).or_insert_with(|| (0..params.len()).collect());
                            } else if i == 0 {
                                self.err("DRAFT_ESCAPES", "MO-10i", format!("{}(…) calls the function it is given with parts of a library's draft: write it here, as a closure (`(x) => …`), whose parameters are then places of the draft — a function made elsewhere would be handed them where the checker cannot see what it does with them", show(f)));
                            }
                        }
                    }
                    Some(m) if DRAFT_METHODS.contains(&m) => {}
                    _ => self.err("DRAFT_ESCAPES", "MO-10i", format!("{}(…) is called on a library's draft, and it is not a method of plain data the checker knows (an Array's, a Map's, a Set's, a string's): what it does with the draft, and with what it is given, cannot be seen — read the value first (`let v = {}`, a copy) and call it on that", show(f), show(o))),
                }
            }
        }
        // MO-10k: a closure written among a call's arguments may be handed any of the others, or what it is called
        // on; one called where it is written, its arguments
        {
            let recv: Option<&'a Expr> = match &f.k {
                ExprKind::Member { o, .. } | ExprKind::Index { o, .. } => Some(o),
                _ => None,
            };
            for (i, a) in args.iter().enumerate() {
                if matches!(a.k, ExprKind::Fn { .. }) {
                    let others: Vec<(&'a Expr, EId)> = recv.into_iter().chain(args.iter().enumerate().filter(|(j, _)| *j != i).map(|(_, x)| x)).map(|x| (x, env)).collect();
                    self.fn_srcs.insert(a.id(), others);
                }
            }
            if matches!(f.k, ExprKind::Fn { .. }) {
                self.fn_srcs.insert(f.id(), args.iter().map(|x| (x, env)).collect());
            }
        }
        // W-1a (2026-11-29, N5): a closure given to one of an Array's own methods that call it with the rows (`forEach`, `map`,
        // `find`, … — `reduce`'s second parameter, both of a comparator's) is handed the row itself, as a loop's turn is
        if let ExprKind::Member { o, p, .. } = &f.k {
            if DRAFT_CALLBACKS.contains(&p.as_str()) && !self.draft_chain(o, env) {
                for a in args {
                    if matches!(a.k, ExprKind::Fn { .. }) {
                        let ks: &'static [usize] = match p.as_str() {
                            "reduce" | "reduceRight" => &[1],
                            "sort" | "toSorted" => &[0, 1],
                            _ => &[0],
                        };
                        self.row_fns.insert(a.id(), (ks, o, env));
                    }
                }
            }
        }
        // W-1a (2026-11-30): …`reduce`'s first parameter is what the call starts from and what the closure answers; the
        // function `Array.from` and `Object.groupBy` are given is handed each row; and a closure written among the
        // arguments of any other call the module's own code answers may be handed whatever the call holds (`given_rx`)
        if let ExprKind::Member { o, p, .. } = &f.k {
            if (p == "reduce" || p == "reduceRight") && !self.draft_chain(o, env) {
                if let Some(a0) = args.first().filter(|a| matches!(a.k, ExprKind::Fn { .. })) {
                    self.acc_fns.insert(a0.id(), (args.get(1), o, env));
                }
            }
            if let ExprKind::Id(on) = &o.k {
                if ((on == "Array" && p == "from") || (on == "Object" && p == "groupBy")) && builtin(on, self.lookup(env, on).is_some()).is_some() {
                    if let (Some(a0), Some(a1)) = (args.first(), args.get(1)) {
                        if matches!(a1.k, ExprKind::Fn { .. }) {
                            self.row_fns.insert(a1.id(), (&[0], a0, env));
                        }
                    }
                }
            }
        }
        if !self.outside(f, env, None) && !matches!(&f.k, ExprKind::Id(n) if self.lookup(env, n).is_none()) {
            for a in args {
                if matches!(a.k, ExprKind::Fn { .. }) && !self.row_fns.contains_key(&a.id()) && !self.draft_fns.contains_key(&a.id()) {
                    self.rx_given.insert(a.id());
                }
            }
        }
        // W2 (2026-11-26): a closure given to one of the language's methods that call now is handed an item of what the
        // method runs over (the second parameter of `reduce`'s): its parameter holds what an item holds
        let method: Option<&str> = match &f.k {
            ExprKind::Member { p, .. } => Some(p.as_str()),
            ExprKind::Id(n) if self.lang(env, n) == Some(Lang::Fn) => Some(n.as_str()),
            _ => None,
        };
        if let Some(m) = method.filter(|m| CALLS_NOW.contains(m) && *m != "replace") {
            let (over, cbs): (Option<&'a Expr>, &'a [Expr]) = match &f.k {
                ExprKind::Member { o, .. } => (Some(o), args),
                _ => (args.first(), args.get(1..).unwrap_or(&[])),
            };
            if let Some(over) = over {
                for a in cbs {
                    if matches!(a.k, ExprKind::Fn { .. }) {
                        self.item_of.insert(a.id(), (if m == "reduce" { 1 } else { 0 }, over, env));
                        if m == "reduce" {
                            let srcs: Vec<(&'a Expr, EId)> = std::iter::once(over).chain(args.iter().filter(|x| x.id() != a.id() && x.id() != over.id())).map(|x| (x, env)).collect();
                            self.handed_of.insert(a.id(), (Some(0), srcs));
                        }
                    }
                }
            }
        } else if !self.opaque(f, env, 0) && !matches!(&f.k, ExprKind::Member { p, .. } if plain_method(p)) {
            // R-io-3d (2026-11-27): …and a closure written among the arguments of any other call the module's text can
            // make — a fn of `.rx`, a closure, a part of a value — may be handed the other arguments, or what it is called on
            let recv: Option<&'a Expr> = match &f.k {
                ExprKind::Member { o, .. } | ExprKind::Index { o, .. } => Some(o),
                _ => None,
            };
            for a in args {
                if matches!(a.k, ExprKind::Fn { stmts: None, .. }) {
                    let srcs: Vec<(&'a Expr, EId)> = recv.into_iter().chain(args.iter().filter(|x| x.id() != a.id())).map(|x| (x, env)).collect();
                    self.handed_of.insert(a.id(), (None, srcs));
                }
            }
        }
    }
    /// MO-10i: the draft callbacks of a function part read off a result, `st[1]` or `st.set`.
    fn part_drafts_of(&self, f: &Expr, env: EId) -> Option<Vec<(usize, Vec<usize>)>> {
        let (o, key) = match &f.k {
            ExprKind::Member { o, p, .. } => (o, Some(p.clone())),
            ExprKind::Index { o, i, .. } => (o, lit_key(i)),
            _ => return None,
        };
        let (ExprKind::Id(on), Some(key)) = (&o.k, key) else { return None };
        let t = self.lookup(env, on)?;
        self.syms[t].part_drafts.iter().find(|(k, _)| *k == key).map(|(_, d)| d.clone())
    }
    /// MO-10i: such a part is called where it is read, or given a name by an equation; it is not a value that travels.
    fn part_use(&mut self, e: &'a Expr, env: EId) {
        if self.part_drafts_of(e, env).is_some() && !self.callee_ids.contains(&(e.id())) && !self.whole_ok.contains(&(e.id())) {
            let what = show(e);
            self.err("DRAFT_ESCAPES", "MO-10i", format!("{what} hands its callback a library's draft: it is called here, with the callback written in the call (`{what}((d) => {{ … }})`), and not passed or stored — a function that travels would be given a callback the checker cannot see; share the change as an action"));
        }
    }
    /// MO-10i (2026-11-22): a closure bound to `name` — an equation's or a local's — is a draft callback when the name
    /// is written, somewhere in its scope, as the argument of a call that hands that position a draft (`setTodos(up)`):
    /// its body is then checked as that callback's, its parameters at those positions the draft's. Read from what is
    /// written (`scope_facts`), before the body is walked; the walk holds the name to it — `call_marks` takes the name at
    /// such a position, and any other use of it is refused where it is written.
    fn updater_positions(&mut self, name: &str, at: u32, e: &'a Expr, env: EId) -> Option<Vec<usize>> {
        let ExprKind::Fn { params, .. } = &e.k else { return None };
        if params.is_empty() {
            return None;
        }
        let mut found: Option<Vec<usize>> = None;
        for (callee, i) in self.scope.arg_calls.get(&format!("{name}@{at}")).cloned().unwrap_or_default() {
            // a name's drafts, or a field's of a result whose function parts take them (`thing.set(up)`)
            let drafts = match callee.split_once('.') {
                None => self.lookup(env, &callee).map(|t| self.syms[t].drafts.clone()),
                Some((o, p)) => self.lookup(env, o).and_then(|t| self.syms[t].part_drafts.iter().find(|(k, _)| k == p).map(|(_, d)| d.clone())),
            };
            let Some(ps) = drafts.and_then(|ds| ds.iter().find(|(j, _)| *j == i).map(|(_, ps)| ps.clone())) else { continue };
            match &found {
                None => found = Some(ps),
                Some(f) if *f == ps => {}
                Some(_) => return None, // two kinds of callback: neither is assumed
            }
        }
        let ps = found?;
        self.draft_fns.insert(e.id(), ps.clone());
        self.callback_fns.insert(e.id());
        Some(ps)
    }
    /// W-1a: what `e` reads its value from, when that is reactive state of `.rx` — a source, an equation, a prop, a
    /// provision, a row of one, the value a functional write is given, or a local that names a path of one. A JS
    /// instance (a declared result) is the library's; what a call answers, a literal, and a local bound to either are
    /// the program's own to change.
    /// MO-10i: `e` reads a JS result one of whose function parts hands out drafts — a store, read beside its setter
    /// (`[board, setBoard] = createStore(…)`, then `board.columns`): what a change in place would change outside it.
    fn store_of_drafts(&self, e: &Expr, env: EId) -> Option<String> {
        let mut r = e;
        while let ExprKind::Member { o, .. } | ExprKind::Index { o, .. } = &r.k {
            r = o;
        }
        let ExprKind::Id(n) = &r.k else { return None };
        let s = &self.syms[self.lookup(env, n)?];
        if matches!(s.kind, SymKind::Fn | SymKind::Import) {
            return None;
        }
        if !s.part_drafts.is_empty() {
            return Some(format!("the store {n}"));
        }
        let (x, xe) = s.expr?;
        if let ExprKind::Member { o, .. } | ExprKind::Index { o, .. } = &x.k {
            if let ExprKind::Id(on) = &o.k {
                let o = &self.syms[self.lookup(xe, on)?];
                if !matches!(o.kind, SymKind::Fn | SymKind::Import) && !o.part_drafts.is_empty() {
                    return Some(format!("the store {n}"));
                }
            }
        }
        None
    }
    /// W-1a: whether `e`, read down `steps`, is an array by what the program writes: a type (`string[]`), a list, or a
    /// call that answers one. A record's own `push` (`router.push("/a")`) is a method of its own, and what nothing says
    /// is an array is let be.
    fn is_list(&self, e: &Expr, env: EId, steps: &[TStep], depth: usize) -> bool {
        if depth > 32 {
            return false;
        }
        // a step through a type alias (2026-11-29): `gs: G[]`, `type G = { items: string[] }`
        let al = |t: String| self.opts.types.get(t.trim()).cloned().unwrap_or(t);
        let typed = |t: Option<String>| steps.iter().fold(t, |t, s| ty_step(&al(t?), s)).is_some_and(|t| ty_list(&al(t)));
        let named = |n: &str, en: EId| self.is_list(&Expr::made(ExprKind::Id(n.to_string())), en, steps, depth + 1);
        let go = |x: &Expr| self.is_list(x, env, steps, depth + 1);
        let down = |x: &Expr, en: EId, s: TStep| self.is_list(x, en, &[&[s][..], steps].concat(), depth + 1);
        if typed(self.decl_ty(e, env, 0)) {
            return true;
        }
        match &e.k {
            ExprKind::Arr(items) => {
                steps.is_empty()
                    || (matches!(steps[0], TStep::Elem)
                        && !items.is_empty()
                        && items.iter().all(|x| match &x.k {
                            ExprKind::Spread(s) => go(s),
                            _ => self.is_list(x, env, &steps[1..], depth + 1),
                        }))
            }
            ExprKind::Rec(fields) => match steps.first() {
                Some(TStep::Field(k)) => fields.iter().rev().find_map(|f| match f {
                    Field::Kv { key, v } if key == k => Some(v),
                    _ => None,
                }).is_some_and(|v| self.is_list(v, env, &steps[1..], depth + 1)),
                // N5: a record read by a computed key, or through `Object.values`: a field of it
                Some(TStep::Elem) => fields.iter().any(|f| matches!(f, Field::Kv { v, .. } if self.is_list(v, env, &steps[1..], depth + 1))),
                _ => false,
            },
            ExprKind::Member { o, p, .. } => down(o, env, TStep::Field(p.clone())),
            ExprKind::Index { o, i, .. } => match (&i.k, lit_key(i)) {
                (ExprKind::Lit(Lit::Num(_)), _) | (_, None) => down(o, env, TStep::Elem),
                (_, Some(k)) => down(o, env, TStep::Field(k)),
            },
            ExprKind::If { t, f, .. } => go(t) && go(f),
            ExprKind::Bin { op, l, r } => (op == "??" || op == "||") && go(l) && go(r),
            ExprKind::Peek(x) | ExprKind::Latest(x) => go(x),
            ExprKind::Pre { name, .. } => named(name, env),
            ExprKind::Call { f, args, .. } => match &f.k {
                ExprKind::Id(n) => match crate::names::list_of(n, self.lookup(env, n).is_some()) {
                    Some(own) => steps.is_empty() || (own && args.first().is_some_and(go)),
                    None => false,
                },
                ExprKind::Member { o, p, .. } => {
                    // N5: `Array.from(xs)`, `Object.values(o)`: a list, of what they were given
                    if let ExprKind::Id(on) = &o.k {
                        if crate::names::builtin(on, self.lookup(env, on).is_some()).is_some() {
                            return args.first().is_some_and(|a| !matches!(a.k, ExprKind::Spread(_)) && ((on == "Array" && p == "from" && args.len() == 1) || (on == "Object" && p == "values")) && (steps.is_empty() || go(a)));
                        }
                    }
                    // N5: the row itself
                    if ROW_PICKS.contains(&p.as_str()) {
                        return down(o, env, TStep::Elem);
                    }
                    // N5: an item of what `map` answers, where its callback answers a path of the row, or a record spread from it
                    if p == "map" && matches!(steps.first(), Some(TStep::Elem)) {
                        if let Some(ExprKind::Fn { params, body, stmts: None, .. }) = args.first().map(|a| &a.k) {
                            if let Some(p0) = params.first() {
                                if let Some((cn, cp)) = static_chain(body) {
                                    if cn == p0 {
                                        let ss: Vec<TStep> = std::iter::once(TStep::Elem).chain(cp.into_iter().map(TStep::Field)).chain(steps[1..].iter().cloned()).collect();
                                        return self.is_list(o, env, &ss, depth + 1);
                                    }
                                }
                                return match (&body.k, steps.get(1)) {
                                    (ExprKind::Rec(fields), Some(TStep::Field(s1))) => {
                                        fields.iter().any(|x| matches!(x, Field::Spread(s) if matches!(&s.k, ExprKind::Id(n) if n == p0)))
                                            && !fields.iter().any(|x| matches!(x, Field::Kv { key, .. } if key == s1))
                                            && self.is_list(o, env, &[&[TStep::Elem][..], &steps[1..]].concat(), depth + 1)
                                    }
                                    _ => false,
                                };
                            }
                        }
                    }
                    match p.as_str() {
                    "filter" | "slice" | "concat" | "toSorted" | "toReversed" | "toSpliced" => go(o),
                    "map" | "flatMap" => steps.is_empty() && go(o),
                    _ => false,
                    }
                }
                _ => false,
            },
            ExprKind::Id(n) => {
                let Some(s) = self.lookup(env, n) else { return false };
                let sy = &self.syms[s];
                if let Some((list, lenv)) = sy.row_of.or(sy.turn_of) {
                    return down(list, lenv, TStep::Elem);
                }
                if let Some((n, en)) = sy.of_fn.and_then(|f| self.write_fns.get(&f)) {
                    return named(n, *en);
                }
                if let Some((x, en, ty)) = sy.made {
                    return typed(ty.map(String::from)) || self.is_list(x, en, steps, depth + 1);
                }
                sy.val.is_some_and(|(x, en)| self.is_list(x, en, steps, depth + 1))
            }
            _ => false,
        }
    }
    /// W-1a (2026-11-29): a Map, a Set or a Date (a WeakMap, a WeakSet) by the type written on it or on what it is made from.
    fn builtin_of(&self, e: &Expr, env: EId, depth: usize) -> Option<&'static str> {
        if depth > 32 {
            return None;
        }
        if let Some(b) = self.decl_ty(e, env, 0).and_then(|t| ty_builtin(&t)) {
            return Some(b);
        }
        match &e.k {
            // N3: `new Date(…)`, the one the language makes (10 SV-7a)
            ExprKind::Call { f, make: true, .. } => match &f.k {
                ExprKind::Id(n) if n == "Date" && crate::names::builtin("Date", self.lookup(env, "Date").is_some()).is_some() => Some("Date"),
                _ => None,
            },
            // N3: a field of a record written out (`ev.at`, of `source ev := { at: new Date(0) }`)
            ExprKind::Member { .. } | ExprKind::Index { .. } => self.made_part(e, env, 0).and_then(|(x, en)| self.builtin_of(x, en, depth + 1)),
            ExprKind::Peek(x) | ExprKind::Latest(x) => self.builtin_of(x, env, depth + 1),
            // (2026-11-30) an arm of a choice
            ExprKind::If { t, f, .. } => self.builtin_of(t, env, depth + 1).or_else(|| self.builtin_of(f, env, depth + 1)),
            ExprKind::Bin { op, l, r } if matches!(op.as_str(), "??" | "||" | "&&") => self.builtin_of(r, env, depth + 1).or_else(|| if op == "&&" { None } else { self.builtin_of(l, env, depth + 1) }),
            ExprKind::Id(n) => {
                let sy = &self.syms[self.lookup(env, n)?];
                if let Some((x, en, ty)) = sy.made {
                    return ty.and_then(ty_builtin).or_else(|| self.builtin_of(x, en, depth + 1));
                }
                // a turn of a loop over a list of them
                if let Some((x, en)) = sy.turn_of {
                    let al = |t: String| self.opts.types.get(t.trim()).cloned().unwrap_or(t);
                    return self.written_ty(x, en, 0).and_then(|t| ty_step(&al(t), &TStep::Elem)).and_then(|t| ty_builtin(&al(t)));
                }
                sy.val.and_then(|(x, en)| self.builtin_of(x, en, depth + 1))
            }
            _ => None,
        }
    }
    /// W-1a: the type written for what `e` reads — a declared JS value's (`decl_ty`), or the type written on a source or an
    /// equation of the program, stepped down `e`'s path (through type aliases); a turn's row is an item of its list's.
    fn written_ty(&self, e: &Expr, env: EId, depth: usize) -> Option<String> {
        if depth > 32 {
            return None;
        }
        if let Some(d) = self.decl_ty(e, env, 0) {
            return Some(d);
        }
        let step = |t: Option<String>, s: TStep| t.and_then(|t| ty_step(&self.opts.types.get(t.trim()).cloned().unwrap_or(t), &s));
        match &e.k {
            ExprKind::Member { o, p, .. } => step(self.written_ty(o, env, depth + 1), TStep::Field(p.clone())),
            ExprKind::Index { o, .. } => step(self.written_ty(o, env, depth + 1), TStep::Elem),
            ExprKind::Id(n) => {
                let sy = &self.syms[self.lookup(env, n)?];
                if let Some(t) = sy.made.and_then(|m| m.2) {
                    return Some(t.to_string());
                }
                let (x, en) = sy.row_of.or(sy.turn_of)?;
                step(self.written_ty(x, en, depth + 1), TStep::Elem)
            }
            _ => None,
        }
    }
    /// W-1a (2026-11-29, N3): what a path denotes in what its root was first made from, where that is written out — a field
    /// of a record, an item of a list — through the locals and equations that name it. A root with a type is its type's.
    fn made_part<'e>(&'e self, e: &'e Expr, env: EId, depth: usize) -> Option<(&'e Expr, EId)> {
        if depth > 32 {
            return None;
        }
        let path = |x: &Expr| matches!(x.k, ExprKind::Id(_) | ExprKind::Member { .. } | ExprKind::Index { .. });
        let part = |v: &'e Expr, en: EId| if path(v) { self.made_part(v, en, depth + 1) } else { Some((v, en)) };
        match &e.k {
            ExprKind::Id(n) => {
                let sy = &self.syms[self.lookup(env, n)?];
                let (m, men): (&'e Expr, EId) = match sy.made {
                    Some((x, en, None)) => (x, en),
                    Some(_) => return None,
                    None => sy.val?,
                };
                part(m, men)
            }
            ExprKind::Member { o, .. } | ExprKind::Index { o, .. } => {
                let (r, renv) = self.made_part(o, env, depth + 1)?;
                let k = match &e.k {
                    ExprKind::Member { p, .. } => p.clone(),
                    ExprKind::Index { i, .. } => lit_key(i)?,
                    _ => return None,
                };
                let v = match &r.k {
                    ExprKind::Rec(fields) => rec_field(fields, &k)?,
                    ExprKind::Arr(items) if !k.is_empty() && k.bytes().all(|c| c.is_ascii_digit()) => {
                        let n: usize = k.parse().ok()?;
                        if items.iter().take(n + 1).any(|x| matches!(x.k, ExprKind::Spread(_))) {
                            return None;
                        }
                        items.get(n)?
                    }
                    _ => return None,
                };
                part(v, renv)
            }
            _ => None,
        }
    }
    /// W-1a (2026-11-29): `e` is a path of a turn of a loop over a path of a source (`for (const t of todos) { t.tags… }`):
    /// the turn's name, the list as written, and the path below the row (`.tags`) — the place a write of it names.
    fn turn_place(&self, e: &Expr, env: EId) -> Option<(String, String, String)> {
        let (mut r, mut rest) = (e, String::new());
        loop {
            match &r.k {
                ExprKind::Member { o, p, .. } => {
                    rest = format!(".{p}{rest}");
                    r = o;
                }
                ExprKind::Index { o, i, .. } => {
                    rest = format!("[{}]{rest}", show(i));
                    r = o;
                }
                _ => break,
            }
        }
        let ExprKind::Id(n) = &r.k else { return None };
        self.turn_place_of(n, env).map(|(name, list)| (name, list, rest))
    }
    fn turn_place_of(&self, n: &str, env: EId) -> Option<(String, String)> {
        let (list, lenv) = self.syms[self.lookup(env, n)?].turn_of?;
        let mut l = list;
        while let ExprKind::Member { o, .. } | ExprKind::Index { o, .. } = &l.k {
            l = o;
        }
        let ExprKind::Id(ln) = &l.k else { return None };
        (self.lookup(lenv, ln).map(|t| self.syms[t].kind) == Some(SymKind::Source)).then(|| (n.to_string(), show(list)))
    }
    /// W-1a (2026-11-29, N5): nothing says what `e` is, and it is a path of a source — its type is not written, or is
    /// `any` or `unknown` there, and its first value is not written out there (what a JS call answered: `JSON.parse(…)`,
    /// an `await`). An Array's mutating method (or a Date's) called on it is refused as on a list: a source holds data,
    /// which only a write changes, and a JS object with a method of that name is an equation's to name.
    fn unsaid(&self, e: &Expr, env: EId, steps: &[TStep], depth: usize) -> bool {
        if depth > 32 {
            return false;
        }
        let down = |x: &Expr, en: EId, s: TStep| self.unsaid(x, en, &[&[s][..], steps].concat(), depth + 1);
        let any = |t: &str| matches!(ty_clean(t), "any" | "unknown");
        match &e.k {
            ExprKind::Member { o, p, .. } => down(o, env, TStep::Field(p.clone())),
            ExprKind::Index { o, i, .. } => match (&i.k, lit_key(i)) {
                (ExprKind::Lit(Lit::Num(_)), _) | (_, None) => down(o, env, TStep::Elem),
                (_, Some(k)) => down(o, env, TStep::Field(k)),
            },
            ExprKind::Peek(x) | ExprKind::Latest(x) => self.unsaid(x, env, steps, depth + 1),
            ExprKind::Call { f, .. } => match &f.k {
                ExprKind::Member { o, p, .. } if ROW_PICKS.contains(&p.as_str()) => down(o, env, TStep::Elem),
                ExprKind::Member { o, p, .. } if ROW_COPIES.contains(&p.as_str()) => self.unsaid(o, env, steps, depth + 1),
                _ => false,
            },
            ExprKind::Id(n) => {
                let Some(s) = self.lookup(env, n) else { return false };
                let sy = &self.syms[s];
                if sy.foreign.is_some() || sy.ret_ty.is_some() || sy.js_draft {
                    return false;
                }
                if let Some((list, lenv)) = sy.row_of.or(sy.turn_of) {
                    return down(list, lenv, TStep::Elem);
                }
                if sy.kind == SymKind::Value {
                    return sy.val.is_some_and(|(x, en)| self.unsaid(x, en, steps, depth + 1));
                }
                if sy.kind != SymKind::Source {
                    return false;
                }
                let Some((mx, _, ty)) = sy.made else { return false };
                let al = |t: String| self.opts.types.get(t.trim()).cloned().unwrap_or(t);
                if let Some(ty) = ty {
                    let mut t = ty.to_string();
                    for st in steps {
                        t = al(t);
                        if any(&t) {
                            return true;
                        }
                        match ty_step(&t, st) {
                            Some(n) => t = n,
                            None => return false,
                        }
                    }
                    return any(&al(t));
                }
                let mut x = mx;
                for st in steps {
                    match (&x.k, st) {
                        (ExprKind::Rec(fields), TStep::Field(k)) => match rec_field(fields, k) {
                            Some(v) => x = v,
                            None => return false,
                        },
                        (ExprKind::Arr(items), TStep::Elem) => {
                            if items.is_empty() {
                                return true;
                            }
                            if items.iter().any(|i| matches!(i.k, ExprKind::Spread(_))) {
                                return false;
                            }
                            x = &items[0];
                        }
                        _ => break,
                    }
                }
                matches!(x.k, ExprKind::Call { make: false, .. } | ExprKind::Await { .. } | ExprKind::Catch { .. })
            }
            _ => false,
        }
    }
    /// MO-10b: a function field whose declared type answers nothing — `() => void`, or a promise of nothing — read off
    /// a declared JS result, a component's props or what a context provides: it is called for what it does.
    /// N8-3 (2026-12-03, re-check 8's R8-1, R8-2): the way through an io call of a JS import, as the message prints it to be
    /// pasted: the import as the program writes it with `pure` (a default import, a renamed one), the row by its export's
    /// name and its kind (`fn`, `class`), in the file that holds it — a generated draft is said over in an `extend` row, a
    /// declaration of the app's own is its row to change (`pure` on the import cannot lower a declared row, MO-8b), and a
    /// package's own is said over by the project's (MO-8y). `ref/src/check.ts`'s `ioFix` the same.
    fn io_fix(&self, s: SId, made: bool, call: crate::ast::NodeId) -> String {
        let y = &self.syms[s];
        let Some((name, alias, from)) = y.import_as.clone() else { return String::new() };
        let kind = if y.ctor_row || made { "class" } else { "fn" };
        // R9-2 (2026-12-04, the corpus property, compiler/test/corpus.mjs): a fn that changes what it is given (its row's
        // `draft` parameter) is no value to compute, and no row of it is `pure` (MO-10i: `pure` there is a PARSE) — it is
        // called where a write is; and a row is printed in its own form, its side with it (`export server pure fn`)
        if !y.draft_args.is_empty() {
            return format!(" — {name} changes what it is given in place (its row's `draft` parameter, MO-10i), so it is no value to compute and no row of it is `pure`: call it from a handler or an action, or in a store's setter (`setX((d) => {{ {alias}(d.items) }})`)");
        }
        let side = match y.side {
            Some(Side::Server) => "server ",
            Some(Side::Client) => "client ",
            None => "",
        };
        // R10-4: a method's row is pure at the import of its object (`import pure i18next from "i18next"`)
        let o_name = name.split('.').next().unwrap_or(&name).to_string();
        let o_alias = alias.split('.').next().unwrap_or(&alias).to_string();
        let imp = if o_name == "default" {
            format!("import pure {o_alias} from {}", serde_json::to_string(&from).unwrap_or_default())
        } else if o_name == o_alias {
            format!("import pure {{ {o_name} }} from {}", serde_json::to_string(&from).unwrap_or_default())
        } else {
            format!("import pure {{ {o_name} as {o_alias} }} from {}", serde_json::to_string(&from).unwrap_or_default())
        };
        let at_import = if o_name == "default" { format!("`{imp}`, in place of its import") } else { format!("`{imp}`, with {o_alias} taken out of the import that names it") };
        let bound = self.bound_calls.get(&call);
        if let Some(g) = &y.generated {
            return match bound {
                // N7-3 (2026-12-02, the seventh review's b09): what is bound and then only read is a value the call computes —
                // `import pure` first; `instantiates` calls it once, and what it answers is never computed again
                Some(n) if !self.handed.contains(n) => format!(" — its declaration is a draft generated from {g}'s types, which says no word the code does not prove. What it answers is bound to {n}, which is only read, not called or handed on: if the call computes a value from what it is given, say so at the import, {at_import}, or over the draft, in rx-types/{g}.d.rx, `extend pure {kind} {name}` — it is then computed again when what it reads changes. `extend {kind} {name} instantiates` (in rx-types/{g}.d.rx) is for a call that makes what lives with the component, state or an effect: it is called once, where it is bound, and what it answers is not computed again (MO-8l, MO-8y)"),
                // (2026-11-30, the third review's R3-5: `import pure` was the one word offered, and for a form or a store made
                // here it gives up INSTANTIATION_NOT_BOUND)
                Some(_) => format!(" — its declaration is a draft generated from {g}'s types, which says no word the code does not prove. Here what it answers is bound to a name where the block is made, as what a hook makes is: if it makes what lives with the component (state, an effect, a form), say so in rx-types/{g}.d.rx, `extend {kind} {name} instantiates` — it is then called once, where it is bound, and what it answers is not computed again; if it only computes a value, say that at the import, {at_import}, or over the draft, `extend pure {kind} {name}`, which gives that check up (MO-8l, MO-8y)"),
                None => format!(" — its declaration is a draft generated from {g}'s types, which never guesses `pure`: if calling it writes nothing, say so at the import, {at_import}, or over the draft, in rx-types/{g}.d.rx, `extend pure {kind} {name}` (MO-8l, MO-8y)"),
            };
        }
        // N7-3 (2026-12-02, the seventh review's b11): `import pure` alone reads every answer as a value; the row says what a
        // part is (a signal's reading is `ref`), and the command drafts it from the types
        if let Some(u) = &y.undeclared {
            let out = if u.starts_with('.') { format!("{}.d.rx", JS_EXT.replace(u, "")) } else { format!("rx-types/{u}.d.rx") };
            // (2026-12-01, MO-15c: called where the component is made, an io row is enough — the word the message offered
            // first was `pure`, which review 7's b11 and b11m wrote of a primitive that makes a signal, falsely)
            let word = if bound.is_some() {
                format!("called where the component is made, as here, the row needs no word: `export {kind} {name}` is io, and it is called once — `pure` is false of a primitive that makes a signal or an effect (guide/libraries.md, *A few lines of your own JavaScript*), and is for a {kind} that only computes")
            } else {
                format!("the row is `export pure {kind} {name}` if calling it writes nothing (guide/libraries.md, *A few lines of your own JavaScript*)")
            };
            return format!(" — {u} has no declaration, and JavaScript nothing vouches for is io (R-io-4). Its row says what the call is: `npx rx-declare {u} --out {out}` drafts it from its types (a `.d.ts` beside it is TypeScript's, which the checker does not read); there, a part of what it answers that reads a signal is `ref` (`[ref T, (v: T) => void]`, as `createSignal`'s reading — `() => T` says only that it is a function) and {word}. Where what it answers is a plain value (a loader, a formatter), {at_import} says the same");
        }
        // N8-3: a row the project's declaration extends: the word goes in that `extend` row, which states no type (MO-8y)
        if let Some(g) = &y.extended {
            let inst = if bound.is_some() { format!(", or `instantiates` at its end where what it answers lives with the component (state, an effect), `extend {kind} {name}(…) instantiates`") } else { String::new() };
            return format!(" — its row is the draft's, said over by its `extend` row in rx-types/{g}.d.rx: where calling it only computes, that row says so, `extend pure {kind} {name}`{inst} (MO-8y)");
        }
        // N8-3: a declaration's own row says io — the row is changed where it is, or said over by the project's (MO-8y)
        let Some(file) = &y.declared_in else { return String::new() };
        let make = if bound.is_some() { format!("; where what it answers lives with the component (state, an effect), the row ends `instantiates` instead, `export {side}{kind} {name}(…) … instantiates`") } else { String::new() };
        if file.contains("node_modules/") {
            let shown = file.rsplit("node_modules/").next().unwrap_or(file);
            let over = if bound.is_some() { format!(", or `extend {kind} {name} instantiates` for one that makes what lives with the component") } else { String::new() };
            return format!(" — its row in {shown} (the package's own declaration) says it is io: where calling it only computes, say so over it, in rx-types/{from}.d.rx, `extend pure {kind} {name}`{over} (MO-8y)");
        }
        // (the file as the import names its folder: `./lib/x.d.rx` for `./lib/x.js`)
        let base = file.rsplit('/').next().unwrap_or(file);
        let shown = match from.rfind('/') {
            Some(i) if from.starts_with('.') => format!("{}/{base}", &from[..i]),
            _ => file.rsplit_once("rx-types/").map_or(base.to_string(), |(_, r)| format!("rx-types/{r}")),
        };
        format!(" — its row in {shown} says it is io (`export {side}{kind} {name}`, as a draft writes a row nothing proves `pure`): where calling it only computes, the row is `export {side}pure {kind} {name}` — written in {shown}, since `pure` on the import cannot lower a declared row (IMPORT_ROW_MISMATCH, MO-8b){make}")
    }
    /// SV-7a (2026-12-03): `new C(…)` where `C` is a JavaScript import, or a member of one (`new L.Map(…)`): its
    /// constructor, called — checked as the call `C(…)` is, by the row's words (io where none is written, R-io-4)
    fn js_made(&self, f: &Expr, env: EId) -> bool {
        let mut r = f;
        while let ExprKind::Member { o, .. } = &r.k {
            r = o;
        }
        matches!(&r.k, ExprKind::Id(n) if self.lookup(env, n).is_some_and(|s| self.js_imports.contains(&s)))
    }
    /// MO-8t (2026-11-25): a method, one step from an import that is io — an undeclared one (R-io-4), or a declared `fn` —
    /// with no row of its own: it is io as its object is. (A declared value's method is read by its type; a `pure`
    /// import's is pure; one with a row is that row's fn, by the name the loader gave it.) Through another name of the
    /// import it is the same method, and its row is read (2026-11-24): `t = toast`, `{ success } = t`, a field of a
    /// record written here.
    fn io_member(&self, f: &Expr, env: EId, depth: usize) -> Option<String> {
        if depth > 32 {
            return None;
        }
        match &f.k {
            ExprKind::Id(n) => {
                let sy = &self.syms[self.lookup(env, n)?];
                if !matches!(sy.kind, SymKind::Eq | SymKind::Value) || sy.io || sy.row_of.is_some() {
                    return None;
                }
                let (v, venv) = sy.val?;
                self.io_member(v, venv, depth + 1)
            }
            ExprKind::Member { o, p, .. } => {
                let (s, senv) = self.import_of(o, env, 0)?;
                let sy = &self.syms[s];
                let io = self.lookup(senv, &format!("{}.{p}", sy.name)).map(|r| self.syms[r].io).unwrap_or(sy.io);
                io.then(|| sy.name.clone())
            }
            _ => None,
        }
    }
    /// The import `e` is, as far as the names and the records written here say.
    /// M-1 (re-check 11): how IO_IN_REACTIVE's MO-8t message says an io import's method only reads, written so it pastes —
    /// over a draft, or with no declaration, the import with `pure` (a class's static, `DateTime.fromISO`, has no row of its
    /// own to write), and over a draft's class row `extend pure class X` too; a project's own class row, `export pure
    /// class`; otherwise a row of the object's method. `ref/src/check.ts` `memberFix`.
    fn member_fix(&self, f: &Expr, env: EId, of: &str) -> String {
        let template = || format!("its declaration says so, `export pure fn {of}.<method>(…)`");
        let ExprKind::Member { o, .. } = &f.k else { return template() };
        let Some((s, _)) = self.import_of(o, env, 0) else { return template() };
        let y = &self.syms[s];
        let Some((name, alias, from)) = y.import_as.clone() else { return template() };
        if name.contains('.') {
            return template();
        }
        let q = serde_json::to_string(&from).unwrap_or_default();
        let imp = if name == "default" { format!("import pure {alias} from {q}") } else if name == alias { format!("import pure {{ {name} }} from {q}") } else { format!("import pure {{ {name} as {alias} }} from {q}") };
        let at = if name == "default" { format!("`{imp}`, in place of its import") } else { format!("`{imp}`, with {alias} taken out of the import that names it") };
        if let Some(g) = &y.generated {
            return format!("say so at the import, {at}{}", if y.ctor_row { format!(", or over the draft, in rx-types/{g}.d.rx, `extend pure class {name}`") } else { String::new() });
        }
        if y.undeclared.is_some() {
            return format!("say so at the import, {at}");
        }
        if y.ctor_row { format!("its row says so, `export pure class {name}(…)`") } else { template() }
    }
    fn import_of(&self, e: &Expr, env: EId, depth: usize) -> Option<(SId, EId)> {
        if depth > 32 {
            return None;
        }
        match &e.k {
            ExprKind::Peek(x) => self.import_of(x, env, depth + 1),
            ExprKind::Id(n) => {
                let s = self.lookup(env, n)?;
                let sy = &self.syms[s];
                match sy.kind {
                    SymKind::Import => Some((s, env)),
                    SymKind::Eq | SymKind::Value if sy.row_of.is_none() => {
                        let (v, venv) = sy.val?;
                        self.import_of(v, venv, depth + 1)
                    }
                    _ => None,
                }
            }
            ExprKind::Member { o, p, .. } => {
                let ExprKind::Id(n) = &o.k else { return None };
                let sy = &self.syms[self.lookup(env, n)?];
                if !matches!(sy.kind, SymKind::Eq | SymKind::Value) {
                    return None;
                }
                let (v, venv) = sy.val?;
                let ExprKind::Rec(fields) = &v.k else { return None };
                match fields.iter().rev().find(|f| match f { Field::Spread(_) => true, Field::Kv { key, .. } => key == p })? {
                    Field::Kv { v, .. } => self.import_of(v, venv, depth + 1),
                    Field::Spread(_) => None,
                }
            }
            _ => None,
        }
    }
    /// MO-10b (2026-11-26): what is called is a field or an item — or a name bound to one (`{ write } = makeClipboard()`),
    /// not one that is io by its own binding already.
    fn declared_callee(&self, f: &Expr, env: EId) -> bool {
        match &f.k {
            ExprKind::Member { .. } | ExprKind::Index { .. } => true,
            ExprKind::Id(n) => self.lookup(env, n).is_some_and(|s| !self.syms[s].io && matches!(self.syms[s].kind, SymKind::Eq | SymKind::Value)),
            _ => false,
        }
    }
    /// MO-8y, MO-10f (2026-11-29): a member called on a JS result whose fields hold or fail and whose type the row names and
    /// does not write out (an `extend` row's words on a drafted row): the result's name, and the member's.
    fn unwritten_method(&self, f: &Expr, env: EId) -> Option<(String, String)> {
        let ExprKind::Member { o, p, .. } = &f.k else { return None };
        let ExprKind::Id(n) = &o.k else { return None };
        let s = &self.syms[self.lookup(env, n)?];
        // (a member every object has is said as what it is, RESULT_AS_VALUE)
        (s.foreign.is_some() && s.kind != SymKind::Fn && !OBJECT_MEMBERS.contains(&p.as_str()) && (s.unwritten || s.io_fields.contains(p))).then(|| (n.clone(), p.clone()))
    }
    fn void_method(&self, f: &Expr, env: EId) -> bool {
        if !self.declared_callee(f, env) {
            return false;
        }
        let Some(t) = self.decl_ty(f, env, 0) else { return false };
        ty_io(&t) || ty_step(&t, &TStep::Call).is_some_and(|r| matches!(ty_clean(&r), "void" | "Promise<void>"))
    }
    /// (2026-12-01, the sixth review's N6-10, a04) a function part that is io because a generated draft marks it so — the
    /// package and the fn whose call answered it (`t = translator(…)`, `t(…)`), where its type answers a value.
    fn drafted_io(&self, f: &Expr, env: EId) -> Option<(String, String)> {
        let t = self.decl_ty(f, env, 0)?;
        if !ty_io(&t) || ty_step(&t, &TStep::Call).is_some_and(|r| matches!(ty_clean(&r), "void" | "Promise<void>")) {
            return None;
        }
        let (mut r, xe) = self.static_part_of(f, env);
        while let ExprKind::Call { f: o, .. } | ExprKind::Member { o, .. } | ExprKind::Index { o, .. } = &r.k {
            r = o;
        }
        let ExprKind::Id(n) = &r.k else { return None };
        let s = self.lookup(xe, n)?;
        self.syms[s].generated.clone().map(|g| (g, n.clone()))
    }
    /// (a08) the components of this module named in what a call is given: as a value, in a record, a list, another call.
    fn comps_given(&self, e: &Expr, env: EId, out: &mut Vec<String>) {
        match &e.k {
            ExprKind::Id(n) => {
                if self.lookup(env, n).is_some_and(|s| self.syms[s].kind == SymKind::Comp) && !out.contains(n) {
                    out.push(n.clone());
                }
            }
            ExprKind::Rec(fs) => {
                for f in fs {
                    match f {
                        Field::Kv { v, .. } => self.comps_given(v, env, out),
                        Field::Spread(x) => self.comps_given(x, env, out),
                    }
                }
            }
            ExprKind::Arr(items) => items.iter().for_each(|x| self.comps_given(x, env, out)),
            ExprKind::Call { args, .. } => args.iter().for_each(|x| self.comps_given(x, env, out)),
            ExprKind::Spread(x) => self.comps_given(x, env, out),
            _ => {}
        }
    }
    fn promise_method(&self, f: &Expr, env: EId) -> bool {
        self.declared_callee(f, env) && self.decl_ty(f, env, 0).and_then(|t| ty_step(&t, &TStep::Call)).is_some_and(|r| ty_clean(&r).starts_with("Promise<"))
    }
    /// R-io-3, CN-1b: whether what a void function field names is an action, as far as this module says: the field of a
    /// context every provision of which, in this module, gives it a name declared by `action`. Solid's runtime names
    /// that call `ACTION_CALLED_IN_OWNED_SCOPE`; any other io is `IO_IN_REACTIVE`.
    fn provided_action(&self, f: &Expr, env: EId) -> bool {
        let (ExprKind::Member { o, .. } | ExprKind::Index { o, .. }) = &f.k else { return false };
        let Some(field) = (match &f.k {
            ExprKind::Member { p, .. } => Some(p.clone()),
            ExprKind::Index { i, .. } => lit_key(i),
            _ => None,
        }) else {
            return false;
        };
        let (x, _) = self.static_part_of(o, env);
        let ExprKind::Use(ctx) = &x.k else { return false };
        match self.provided.get(ctx) {
            Some(ps) if !ps.is_empty() => ps.iter().all(|e| matches!(&e.k, ExprKind::Rec(fields) if rec_field(fields, &field).is_some_and(|v| matches!(&v.k, ExprKind::Id(n) if self.action_names.contains(n))))),
            _ => false,
        }
    }
    /// A name's expression, through the equations and locals that name it (`c = use cart`).
    fn static_part_of<'e>(&'e self, e: &'e Expr, env: EId) -> (&'e Expr, EId) {
        let mut cur = (e, env);
        for _ in 0..32 {
            let ExprKind::Id(n) = &cur.0.k else { break };
            match self.lookup(cur.1, n).filter(|&s| matches!(self.syms[s].kind, SymKind::Eq | SymKind::Value)).and_then(|s| self.syms[s].val) {
                Some((v, venv)) => cur = (v, venv),
                None => break,
            }
        }
        cur
    }
    /// R-io-3 (2026-11-24): the parts of a value that are actions, as paths ("": the value itself) — carrying an action is
    /// not a call, and the value's type carries the row: through the names and the fns it goes by, as far as their literals
    /// say.
    /// SC-4b (2026-11-26): a handler the component is given — `props.onPick`, `props.ref`, the same read off a rest or a
    /// copy of its props. Its closure was written in imperative scope where the component is applied (SC-4), so inside the
    /// component it is io: given on to what takes a handler, or called from imperative scope.
    fn handler_prop(&self, e: &Expr, env: EId) -> bool {
        let (o, k) = match &e.k {
            ExprKind::Member { o, p, .. } => (o, Some(p.clone())),
            ExprKind::Index { o, i, .. } => (o, lit_key(i)),
            _ => return false,
        };
        // typed as a function called for what it answers: pure, no handler
        k.filter(|k| is_handler(k)).is_some_and(|k| !ty_answers_value(self.decl_ty(e, env, 0).as_deref()) && self.handler_of(o, env, &k, 0))
    }
    fn handler_of(&self, o: &Expr, env: EId, k: &str, depth: usize) -> bool {
        if depth > 16 {
            return false;
        }
        match &o.k {
            ExprKind::Id(n) => self.lookup(env, n).is_some_and(|s| {
                let y = &self.syms[s];
                y.kind == SymKind::Props || (matches!(y.kind, SymKind::Eq | SymKind::Value) && y.row_of.is_none() && y.val.is_some_and(|(e, en)| self.handler_of(e, en, k, depth + 1)))
            }),
            ExprKind::Omit { e, keys } => !keys.iter().any(|x| x == k) && self.handler_of(e, env, k, depth + 1),
            ExprKind::Peek(e) => self.handler_of(e, env, k, depth + 1),
            ExprKind::If { t, f, .. } => self.handler_of(t, env, k, depth + 1) || self.handler_of(f, env, k, depth + 1),
            ExprKind::Bin { op, l, r } if matches!(op.as_str(), "??" | "||" | "&&") => (op != "&&" && self.handler_of(l, env, k, depth + 1)) || self.handler_of(r, env, k, depth + 1),
            ExprKind::Rec(fields) => match fields.iter().rev().find(|f| match f {
                Field::Spread(_) => true,
                Field::Kv { key, .. } => key == k,
            }) {
                Some(Field::Spread(x)) => self.handler_of(x, env, k, depth + 1),
                _ => false,
            },
            _ => false,
        }
    }
    fn action_parts(&mut self, e: &'a Expr, env: EId) -> IndexSet<String> {
        self.parts_of(e, env, false)
    }
    /// …`cl`: the parts that are a statement closure written as an item or a field (B3), and nothing else (step 4).
    /// R-io-3d (2026-11-27): the fact follows the value through every form. A form the checker reads gives the paths (a
    /// name, a field, an item, a literal, a choice, `??`, a list's methods that answer its items, a closure's answer
    /// `()`); any other form — a call of a fn with what it was given, a method that is in no list, a closure handed
    /// arguments — gives `?`: the value holds, somewhere, whatever it was made from. Only what the module's text does not
    /// make is left to its declaration (`opaque`). `ref/src/check.ts` `actionParts`.
    fn parts_of(&mut self, e: &'a Expr, env: EId, cl: bool) -> IndexSet<String> {
        fn add(out: &mut IndexSet<String>, ps: impl IntoIterator<Item = String>, pre: &str) {
            for p in ps {
                out.insert(join_path(pre, &p));
            }
        }
        let one = |p: &str| -> IndexSet<String> { [p.to_string()].into_iter().collect() };
        // a form that is not read: the value holds, somewhere, what these hold (a caller keeps what it calls)
        fn deep(out: &mut IndexSet<String>, m2: bool, ps: &IndexSet<String>) {
            for q in ps {
                if !m2 {
                    out.insert("?".to_string());
                } else if let Some(t) = caller_tail(q) {
                    out.insert(deep_cut(format!("?.{t}")));
                }
            }
        }
        let m2 = self.m2;
        let mut out = IndexSet::new();
        match &e.k {
            ExprKind::Id(n) => {
                let Some(s) = self.lookup(env, n) else { return out };
                if m2 {
                    // R-io-3e: a fn that calls what it is given, by its name
                    if self.syms[s].kind == SymKind::Fn {
                        for q in self.fn_called(s) {
                            out.insert(deep_cut(caller_path(&q)));
                        }
                        return out;
                    }
                    if !self.syms[s].call_parts.is_empty() {
                        return self.syms[s].call_parts.iter().cloned().collect();
                    }
                } else {
                    if !cl && self.syms[s].kind == SymKind::Action {
                        return one("");
                    }
                    if !cl && !self.syms[s].action_parts.is_empty() {
                        return self.syms[s].action_parts.iter().cloned().collect();
                    }
                    if cl && !self.syms[s].cl_parts.is_empty() {
                        return self.syms[s].cl_parts.iter().cloned().collect();
                    }
                }
                // W2: a row, or the parameter of a closure a calling method runs, holds what an item holds
                if !cl {
                    if let Some((x, en)) = self.syms[s].item_src.or(self.syms[s].row_of) {
                        if let Some(m) = self.memo_of(cl).get(&s) {
                            return m.clone();
                        }
                        self.memo_of(cl).insert(s, IndexSet::new());
                        let r = parts_at(&self.parts_of(x, en, cl), Some("*"));
                        self.memo_of(cl).insert(s, r.clone());
                        return r;
                    }
                }
                if matches!(self.syms[s].kind, SymKind::Eq | SymKind::Value) && self.syms[s].val.is_some() {
                    return self.named_parts_cl(s, self.syms[s].val, cl);
                }
                // R-io-3f: an action's parameter: what the module's calls of the action give it
                if self.syms[s].given_at.is_some() {
                    if let Some(m) = self.memo_of(cl).get(&s) {
                        return m.clone();
                    }
                    self.memo_of(cl).insert(s, IndexSet::new());
                    let srcs = self.syms[s].given_at.and_then(|k| self.action_args.get(&k).cloned()).unwrap_or_default();
                    let mut r = IndexSet::new();
                    for (x, en) in srcs {
                        let ps = self.parts_of(x, en, cl);
                        add(&mut r, ps, "");
                    }
                    self.memo_of(cl).insert(s, r.clone());
                    return r;
                }
                // a closure's parameter: what the call beside it gives
                if self.syms[s].kind == SymKind::Value && self.syms[s].may_get.is_some() {
                    if let Some(m) = self.memo_of(cl).get(&s) {
                        return m.clone();
                    }
                    self.memo_of(cl).insert(s, IndexSet::new());
                    let srcs = self.syms[s].may_get.clone().unwrap_or_default();
                    let mut r = IndexSet::new();
                    for (x, en) in srcs {
                        let ps = self.parts_of(x, en, cl);
                        deep(&mut r, m2, &ps);
                    }
                    self.memo_of(cl).insert(s, r.clone());
                    return r;
                }
                // R-io-3f: a source holds what it is given
                if self.syms[s].kind == SymKind::Source && self.syms[s].imported.is_none() {
                    if let Some(m) = self.memo_of(cl).get(&s) {
                        return m.clone();
                    }
                    self.memo_of(cl).insert(s, IndexSet::new());
                    let r = self.source_parts(s, cl);
                    self.memo_of(cl).insert(s, r.clone());
                    return r;
                }
                out
            }
            // SC-4b: a handler the component is given is io, as an action is
            ExprKind::Member { .. } | ExprKind::Index { .. } if !cl && !m2 && self.handler_prop(e, env) => one(""),
            ExprKind::Member { o, p, .. } => parts_at(&self.parts_of(o, env, cl), Some(p)),
            ExprKind::Index { o, i, .. } => parts_at(&self.parts_of(o, env, cl), lit_key(i).as_deref()),
            ExprKind::Rec(fields) => {
                for f in fields {
                    match f {
                        Field::Spread(x) => {
                            let ps = self.parts_of(x, env, cl);
                            add(&mut out, ps, "");
                        }
                        Field::Kv { key, v } => {
                            let k = key.as_str();
                            out.retain(|p| p != k && !p.strip_prefix(k).is_some_and(|r| r.starts_with('.')));
                            let ps = self.parts_of(v, env, cl);
                            if k.is_empty() || k.contains('.') || k.contains('!') || k == "?" || k == "*" || k == "()" {
                                deep(&mut out, m2, &ps);
                            } else {
                                add(&mut out, ps, k);
                            }
                        }
                    }
                }
                out
            }
            ExprKind::Arr(items) => {
                let mut rest = false;
                for (i, x) in items.iter().enumerate() {
                    if let ExprKind::Spread(y) = &x.k {
                        rest = true;
                        let ps = parts_at(&self.parts_of(y, env, cl), Some("*"));
                        add(&mut out, ps, "*");
                    } else {
                        let ps = self.parts_of(x, env, cl);
                        add(&mut out, ps, &if rest { "*".to_string() } else { i.to_string() });
                    }
                }
                out
            }
            ExprKind::If { t, f, .. } => {
                let ps = self.parts_of(t, env, cl);
                add(&mut out, ps, "");
                let ps = self.parts_of(f, env, cl);
                add(&mut out, ps, "");
                out
            }
            // `h = props.onPick ?? other`
            ExprKind::Bin { op, l, r } => {
                if matches!(op.as_str(), "??" | "||" | "&&") {
                    if op != "&&" {
                        let ps = self.parts_of(l, env, cl);
                        add(&mut out, ps, "");
                    }
                    let ps = self.parts_of(r, env, cl);
                    add(&mut out, ps, "");
                }
                out
            }
            ExprKind::Peek(x) | ExprKind::Latest(x) | ExprKind::Spread(x) => self.parts_of(x, env, cl),
            ExprKind::Await { e: x, init, .. } => {
                let ps = self.parts_of(x, env, cl);
                add(&mut out, ps, "");
                if let Some(i) = init {
                    let ps = self.parts_of(i, env, cl);
                    add(&mut out, ps, "");
                }
                out
            }
            ExprKind::Catch { e: x, alt, .. } => {
                let ps = self.parts_of(x, env, cl);
                add(&mut out, ps, "");
                let ps = self.parts_of(alt, env, cl);
                add(&mut out, ps, "");
                out
            }
            ExprKind::Omit { e: x, keys } => self.parts_of(x, env, cl).into_iter().filter(|p| !keys.iter().any(|k| k == p.split('.').next().unwrap_or(""))).collect(),
            // R-io-3f: and what its body writes into it
            ExprKind::Draft { seed, body } => {
                let ps = self.parts_of(seed, env, cl);
                deep(&mut out, m2, &ps);
                let mut ws = vec![];
                written_in(body, &mut ws);
                for x in ws {
                    let ps = self.parts_of(x, env, cl);
                    deep(&mut out, m2, &ps);
                }
                out
            }
            ExprKind::Fn { stmts: Some(_), .. } if m2 => out,
            // B3: a statement closure is io, as an action is; a closure of an expression answers what its body holds
            ExprKind::Fn { stmts: Some(_), .. } => one(""),
            ExprKind::Fn { body, .. } => {
                if m2 {
                    for q in self.closure_called((e, env), None) {
                        out.insert(deep_cut(caller_path(&q)));
                    }
                }
                let inner = self.closure_env(e, env, vec![], cl);
                let ps = self.parts_of(body, inner, cl);
                add(&mut out, ps, "()");
                out
            }
            ExprKind::Call { f, args, .. } => {
                let fs = match &f.k {
                    ExprKind::Id(n) => self.lookup(env, n),
                    _ => None,
                };
                // a fn: what its result holds, and — a fn of `.rx` — what it was given, where its body can reach it
                if let Some(t) = fs.filter(|&t| self.syms[t].kind == SymKind::Fn) {
                    let base: IndexSet<String> = if m2 {
                        if self.syms[t].fn_tail.is_some() {
                            self.named_parts_cl(t, self.syms[t].fn_tail, cl)
                        } else {
                            self.syms[t].call_parts.iter().cloned().collect()
                        }
                    } else if !cl && !self.syms[t].action_parts.is_empty() {
                        self.syms[t].action_parts.iter().cloned().collect()
                    } else if self.syms[t].fn_tail.is_some() {
                        self.named_parts_cl(t, self.syms[t].fn_tail, cl)
                    } else {
                        IndexSet::new()
                    };
                    add(&mut out, base, "");
                    let gives: Vec<usize> = if self.syms[t].foreign.is_some() {
                        vec![]
                    } else if let Some(d) = self.syms[t].fn_decl {
                        self.fn_gives(d)
                    } else {
                        (0..args.len()).collect()
                    };
                    for i in gives {
                        if let Some(a) = args.get(i) {
                            let ps = self.parts_of(a, env, cl);
                            deep(&mut out, m2, &ps);
                        }
                    }
                    return out;
                }
                let member = matches!(f.k, ExprKind::Member { .. });
                let m: Option<&str> = match &f.k {
                    ExprKind::Member { p, .. } => Some(p.as_str()),
                    ExprKind::Id(n) if fs.is_none() && self.lang(env, n) == Some(Lang::Fn) => Some(n.as_str()),
                    _ => None,
                };
                let (o, rest): (Option<&'a Expr>, &'a [Expr]) = match &f.k {
                    ExprKind::Member { o, .. } => (Some(o), args),
                    _ => (args.first(), args.get(1..).unwrap_or(&[])),
                };
                if let (Some(m), Some(o)) = (m, o) {
                    let po = self.parts_of(o, env, cl);
                    if !(member && parts_at(&po, Some(m)).iter().any(|q| q.is_empty() || q == "!" || q.starts_with("!."))) {
                        let items = parts_at(&po, Some("*"));
                        if ITEM_OF.contains(&m) {
                            return items;
                        }
                        if SAME_ITEMS.contains(&m) {
                            if m == "flat" {
                                let inner = parts_at(&items, Some("*"));
                                add(&mut out, items, "*");
                                add(&mut out, inner, "*");
                            } else {
                                add(&mut out, items, "*");
                            }
                            if GIVEN_ITEMS.contains(&m) {
                                for a in rest {
                                    let ps = self.parts_of(a, env, cl);
                                    let its = parts_at(&ps, Some("*"));
                                    add(&mut out, ps, "*");
                                    add(&mut out, its, "*");
                                }
                            }
                            return out;
                        }
                        if m == "map" || m == "flatMap" {
                            let Some(cb) = rest.first() else { return out };
                            if let ExprKind::Fn { body, stmts: None, .. } = &cb.k {
                                let inner = self.closure_env(cb, env, vec![items.into_iter().collect()], cl);
                                let b = self.parts_of(body, inner, cl);
                                let its = parts_at(&b, Some("*"));
                                add(&mut out, b, "*");
                                if m == "flatMap" {
                                    add(&mut out, its, "*");
                                }
                                return out;
                            }
                            let ps = parts_at(&self.parts_of(cb, env, cl), Some("()"));
                            add(&mut out, ps, "*");
                            deep(&mut out, m2, &items);
                            return out;
                        }
                        if answers_plain(m) || (!member && scalar(m, false)) {
                            return out;
                        }
                    }
                }
                // the language's, JavaScript's, an action's: its declaration says
                let opaque = self.opaque(f, env, 0);
                if matches!(f.k, ExprKind::Id(_)) && (fs.is_none() || opaque) {
                    return out;
                }
                let pf = self.parts_of(f, env, cl);
                add(&mut out, parts_at(&pf, Some("()")), "");
                if !opaque {
                    for a in args {
                        let ps = self.parts_of(a, env, cl);
                        deep(&mut out, m2, &ps);
                    }
                    let somewhere: IndexSet<String> = pf.iter().filter(|q| *q == "?" || q.starts_with("?.")).cloned().collect();
                    deep(&mut out, m2, &somewhere);
                    if let ExprKind::Member { o, .. } = &f.k {
                        let ps = self.parts_of(o, env, cl);
                        deep(&mut out, m2, &ps);
                    }
                }
                out
            }
            // lit, tpl, un, pre, pending, throw, use, stylemap, serverfn: a primitive, or its declaration's
            _ => out,
        }
    }
    /// A closure's body is read in a scope of its own: its parameters, with what they are given where that is known.
    fn closure_env(&mut self, e: &'a Expr, env: EId, bind: Vec<Vec<String>>, cl: bool) -> EId {
        let region = self.reg(env);
        let inner = self.env(Some(env), region);
        if let ExprKind::Fn { params, .. } = &e.k {
            for (j, p) in params.iter().enumerate() {
                self.set_value(inner, p, self.line);
                if let Some(b) = bind.get(j).filter(|b| !b.is_empty()) {
                    let s = self.envs[inner].vars[p.as_str()];
                    if self.m2 {
                        self.syms[s].call_parts = b.clone();
                    } else if cl {
                        self.syms[s].cl_parts = b.clone();
                    } else {
                        self.syms[s].action_parts = b.clone();
                    }
                }
            }
        }
        inner
    }
    /// R-io-3d: the parameters of a fn its result can reach — those its body names (a local's expression is its body's).
    fn fn_gives(&mut self, d: &'a Decl) -> Vec<usize> {
        if let Some(r) = self.gives_memo.get(&(d.id())) {
            return r.clone();
        }
        let Decl::Fn { params, decls, tail, .. } = d else { return vec![] };
        let mut free = IndexSet::new();
        free_names(tail, &HashSet::new(), &mut free);
        for x in decls {
            if let Decl::Eq { e, .. } = x {
                free_names(e, &HashSet::new(), &mut free);
            }
        }
        let r: Vec<usize> = params.iter().enumerate().filter(|(_, q)| free.contains(&q.name)).map(|(i, _)| i).collect();
        self.gives_memo.insert(d.id(), r.clone());
        r
    }
    /// R-io-3d: a value the module's text does not make — JavaScript's, a prop's, a context's, a source's, the
    /// language's: what it holds is its declaration's to say (R-io-3, MO-10b), and what is not declared is open (03 RG-4c).
    fn opaque(&self, e: &Expr, env: EId, depth: usize) -> bool {
        if depth > 16 {
            return true;
        }
        match &e.k {
            ExprKind::Id(n) => {
                let Some(s) = self.lookup(env, n) else { return true };
                let y = &self.syms[s];
                if matches!(y.kind, SymKind::Eq | SymKind::Value) {
                    return y.foreign.is_some()
                        || match (y.val, y.row_of) {
                            (Some((v, ve)), _) => self.opaque(v, ve, depth + 1),
                            (None, Some((v, ve))) => self.opaque(v, ve, depth + 1),
                            _ => false,
                        };
                }
                // R-io-3f: a source is what the module gives it, where every value it is given is the module's; one
                // imported, what its signature says
                if y.kind == SymKind::Source && y.imported.is_some() {
                    return false;
                }
                if y.kind == SymKind::Source {
                    if let Some((m, me, _)) = y.made {
                        if self.opaque_seen.borrow().contains(&s) {
                            return false;
                        }
                        self.opaque_seen.borrow_mut().push(s);
                        let r = self.opaque(m, me, depth + 1)
                            || self.src_writes.get(&s).is_some_and(|ws| {
                                ws.iter().any(|&(_, w, we, _)| match &w.k {
                                    ExprKind::Fn { body, stmts: None, .. } => self.opaque(body, we, depth + 1),
                                    _ => self.opaque(w, we, depth + 1),
                                })
                            });
                        self.opaque_seen.borrow_mut().pop();
                        return r;
                    }
                }
                y.kind != SymKind::Fn || y.foreign.is_some()
            }
            ExprKind::Member { o, .. } | ExprKind::Index { o, .. } => self.opaque(o, env, depth + 1),
            ExprKind::Call { f, .. } => self.opaque(f, env, depth + 1),
            ExprKind::Peek(x) | ExprKind::Latest(x) | ExprKind::Await { e: x, .. } => self.opaque(x, env, depth + 1),
            ExprKind::Use(_) => true,
            _ => false,
        }
    }
    /// R-io-3d: the literals a value is, through the names, fields, items, rows and choices it goes by; None where one of
    /// them is not a literal the module writes.
    fn literals_of(&self, e: &'a Expr, env: EId, depth: usize) -> Option<Vec<(&'a Expr, EId)>> {
        if depth > 16 {
            return None;
        }
        let items_of = |c: &Self, l: (&'a Expr, EId)| -> Option<Vec<(&'a Expr, EId)>> {
            let ExprKind::Arr(items) = &l.0.k else { return None };
            if items.iter().any(|x| matches!(x.k, ExprKind::Spread(_))) {
                return None;
            }
            let mut all = vec![];
            for x in items {
                all.extend(c.literals_of(x, l.1, depth + 1)?);
            }
            Some(all)
        };
        match &e.k {
            ExprKind::Rec(_) | ExprKind::Arr(_) | ExprKind::Fn { .. } => Some(vec![(e, env)]),
            ExprKind::Id(n) => {
                let s = self.lookup(env, n)?;
                let y = &self.syms[s];
                if !matches!(y.kind, SymKind::Eq | SymKind::Value) {
                    return None;
                }
                if let Some((r, re)) = y.row_of {
                    let mut all = vec![];
                    for l in self.literals_of(r, re, depth + 1)? {
                        all.extend(items_of(self, l)?);
                    }
                    return Some(all);
                }
                let (v, ve) = y.val?;
                self.literals_of(v, ve, depth + 1)
            }
            ExprKind::Peek(x) => self.literals_of(x, env, depth + 1),
            ExprKind::If { t, f, .. } => {
                let mut a = self.literals_of(t, env, depth + 1)?;
                a.extend(self.literals_of(f, env, depth + 1)?);
                Some(a)
            }
            ExprKind::Member { o, .. } | ExprKind::Index { o, .. } => {
                let k: Option<String> = match &e.k {
                    ExprKind::Member { p, .. } => Some(p.clone()),
                    ExprKind::Index { i, .. } => lit_key(i),
                    _ => None,
                };
                let mut all = vec![];
                for l in self.literals_of(o, env, depth + 1)? {
                    match (&l.0.k, &k) {
                        (ExprKind::Rec(fields), Some(k)) => {
                            if fields.iter().any(|f| matches!(f, Field::Spread(_))) {
                                return None;
                            }
                            let v = fields.iter().rev().find_map(|f| match f {
                                Field::Kv { key, v } if key == k => Some(v),
                                _ => None,
                            })?;
                            all.extend(self.literals_of(v, l.1, depth + 1)?);
                        }
                        (ExprKind::Arr(items), None) => {
                            let _ = items;
                            all.extend(items_of(self, l)?);
                        }
                        (ExprKind::Arr(items), Some(k)) => {
                            if items.iter().any(|x| matches!(x.k, ExprKind::Spread(_))) || !is_index(k) {
                                return None;
                            }
                            let x = items.get(k.parse::<usize>().ok()?)?;
                            all.extend(self.literals_of(x, l.1, depth + 1)?);
                        }
                        _ => return None,
                    }
                }
                Some(all)
            }
            _ => None,
        }
    }
    /// …the closures of an expression a callee is, where every one is known.
    fn callee_closures(&self, e: &'a Expr, env: EId) -> Vec<(&'a Expr, EId)> {
        match self.literals_of(e, env, 0) {
            Some(ls) if ls.iter().all(|l| matches!(l.0.k, ExprKind::Fn { stmts: None, .. })) => ls,
            _ => vec![],
        }
    }
    /// W2 (2026-11-26): the io parts of an item of a list — what a closure given to one of `CALLS_NOW` over it, or a
    /// `for`'s row, is handed.
    fn item_parts(&mut self, e: &'a Expr, env: EId, _depth: usize) -> IndexSet<String> {
        parts_at(&self.action_parts(e, env), Some("*"))
    }
    /// MO-8j, W2: the paths of a fn's i-th parameter it calls while it runs (`called_paths`): of a fn of the module from
    /// its body, through the fns it calls (the cycle cut where it closes); of one imported, from its row's `calls(…)`.
    fn called_of(&mut self, f: Option<SId>, i: usize) -> IndexSet<String> {
        let Some(f) = f.filter(|&f| self.syms[f].kind == SymKind::Fn) else { return IndexSet::new() };
        let Some(d) = self.syms[f].fn_decl else { return self.syms[f].calls.get(i).map(|c| c.iter().cloned().collect()).unwrap_or_default() };
        if let Some(m) = self.called_memo.get(&(f, i)) {
            return m.clone();
        }
        if self.called_stack.contains(&f) {
            return IndexSet::new();
        }
        let Some(env) = self.syms[f].decl_env else { return IndexSet::new() };
        self.called_stack.insert(f);
        let at = self.syms[f].fn_tail.map(|t| t.1);
        let r = called_paths(d, i, &mut CalledAt { c: self, env, at });
        self.called_stack.shift_remove(&f);
        if self.called_stack.is_empty() {
            self.called_memo.insert((f, i), r.clone());
        }
        r
    }
    fn memo_of(&mut self, cl: bool) -> &mut HashMap<SId, IndexSet<String>> {
        if self.m2 {
            &mut self.caller_memo
        } else if cl {
            &mut self.closure_memo
        } else {
            &mut self.parts_memo
        }
    }
    /// R-io-3e (2026-11-27): a second fact follows a value as io does — where it holds a *caller*, a function that calls
    /// what it is given: an expression closure or a fn whose body calls a path of a parameter, read through every form
    /// `parts_of` reads (`m2`). `!` in a path: before it where the caller is, after it what it calls.
    fn caller_parts(&mut self, e: &'a Expr, env: EId) -> IndexSet<String> {
        let was = std::mem::replace(&mut self.m2, true);
        let r = self.parts_of(e, env, false);
        self.m2 = was;
        r
    }
    fn io_parts(&mut self, e: &'a Expr, env: EId) -> IndexSet<String> {
        let was = std::mem::replace(&mut self.m2, false);
        let r = self.parts_of(e, env, false);
        self.m2 = was;
        r
    }
    /// …both facts, as a signature says them: the io parts, and the callers (`!`).
    fn held_parts(&mut self, e: &'a Expr, env: EId) -> Vec<String> {
        let mut all = self.io_parts(e, env);
        all.extend(self.caller_parts(e, env));
        let mut ps: Vec<String> = all.into_iter().collect();
        ps.sort();
        ps
    }
    /// …what the callers a callee holds — the value itself, or somewhere in a value no form says the inside of — call.
    fn callee_calls(&mut self, f: &'a Expr, env: EId) -> IndexSet<String> {
        let mut out = IndexSet::new();
        if self.opaque(f, env, 0) {
            return out;
        }
        let plain = matches!(&f.k, ExprKind::Member { p, .. } if plain_method(p));
        let ps = self.caller_parts(f, env);
        for (at, calls) in callers_in(ps.iter()) {
            if at.is_empty() || (at == "?" && !plain) {
                out.insert(calls);
            }
        }
        out
    }
    /// …every path of any parameter a fn calls.
    fn fn_called(&mut self, g: SId) -> IndexSet<String> {
        let mut out = IndexSet::new();
        if self.syms[g].kind != SymKind::Fn || self.syms[g].foreign.is_some() {
            return out;
        }
        let n = match self.syms[g].fn_decl {
            Some(Decl::Fn { params, .. }) => params.len(),
            _ => self.syms[g].params.as_ref().map_or(0, |p| p.len()),
        };
        for j in 0..n {
            out.extend(self.called_of(Some(g), j));
        }
        out
    }
    /// …and an expression closure: the paths its body calls, and those it gives to a caller of the scope around it.
    fn closure_called(&mut self, c: (&'a Expr, EId), i: Option<usize>) -> IndexSet<String> {
        let key = c.0.id();
        if i.is_none() {
            if let Some(m) = self.closure_calls.get(&key) {
                return m.clone();
            }
        }
        let mut out = IndexSet::new();
        let ExprKind::Fn { params, body, stmts: None, .. } = &c.0.k else { return out };
        if self.closure_stack.contains(&key) {
            return out;
        }
        self.closure_stack.insert(key);
        let js: Vec<usize> = match i {
            None => (0..params.len()).collect(),
            Some(i) => vec![i],
        };
        for j in js {
            out.extend(called_paths_of(params, &[], body, j, &mut CalledAt { c: self, env: c.1, at: None }));
        }
        self.closure_stack.remove(&key);
        if i.is_none() && self.closure_stack.is_empty() {
            self.closure_calls.insert(key, out.clone());
        }
        out
    }
    /// R-io-3f (2026-11-27): a source holds what it is given — its initializer, and every value written to it (W-5: only
    /// its own block writes it, so the module shows them all). A write of a function is applied (W-6): what it answers.
    fn source_parts(&mut self, s: SId, cl: bool) -> IndexSet<String> {
        let m2 = self.m2;
        let some = |out: &mut IndexSet<String>, ps: &IndexSet<String>| {
            for q in ps {
                if !m2 {
                    out.insert("?".to_string());
                } else if let Some(t) = caller_tail(q) {
                    out.insert(deep_cut(format!("?.{t}")));
                }
            }
        };
        let mut out: IndexSet<String> = IndexSet::new();
        if let Some((e, env, _)) = self.syms[s].made {
            for q in self.parts_of(e, env, cl) {
                out.insert(join_path("", &q));
            }
        }
        let writes = self.src_writes.get(&s).cloned().unwrap_or_default();
        for round in 0..3 {
            let before = out.len();
            for &(path, e, env, _) in &writes {
                let keys: Vec<Option<String>> = path.iter().map(|k| match k {
                    PathSeg::Name(k) => Some(k.clone()),
                    PathSeg::Expr(x) => lit_key(x),
                }).collect();
                let known = keys.iter().all(|k| k.as_ref().is_some_and(|k| !k.is_empty() && !k.contains(['.', '!', '?', '*', '(', ')'])));
                let at = |k: &str| if is_index(k) { "*".to_string() } else { k.to_string() };
                let ps: IndexSet<String> = match &e.k {
                    // an updater (W-6): what it answers of the value it is given; a statement one writes its draft
                    ExprKind::Fn { stmts: Some(ss), .. } => {
                        let mut ws = vec![];
                        written_in(ss, &mut ws);
                        let mut all = IndexSet::new();
                        for x in ws {
                            all.extend(self.parts_of(x, env, cl));
                        }
                        some(&mut out, &all);
                        continue;
                    }
                    ExprKind::Fn { body, .. } => {
                        let was: Vec<String> = if known {
                            let mut w = out.clone();
                            for k in keys.iter().flatten() {
                                w = parts_at(&w, Some(&at(k)));
                            }
                            w.into_iter().collect()
                        } else if out.is_empty() {
                            vec![]
                        } else {
                            vec!["?".to_string()]
                        };
                        let inner = self.closure_env(e, env, vec![was], cl);
                        self.parts_of(body, inner, cl)
                    }
                    _ => {
                        let v = self.parts_of(e, env, cl);
                        let ans = parts_at(&v, Some("()"));
                        v.into_iter().chain(ans).collect()
                    }
                };
                if known {
                    let pre = keys.iter().flatten().map(|k| at(k)).collect::<Vec<_>>().join(".");
                    for q in ps {
                        out.insert(join_path(&pre, &q));
                    }
                } else {
                    some(&mut out, &ps);
                }
            }
            if out.len() == before {
                break;
            }
            // it still grows: somewhere in it
            if round == 2 {
                let all = out.clone();
                some(&mut out, &all);
            }
        }
        out
    }
    fn asks_itself(&self, n: Node, env: EId) -> bool {
        self.asks_in(n, env, &HashSet::new(), &mut vec![])
    }
    /// `local`: a fn body's parameters and locals — what they are, the body does not show; `seen`: the fns entered
    fn asks_in(&self, n: Node, env: EId, local: &HashSet<String>, seen: &mut Vec<SId>) -> bool {
        if let Node::E(e) = n {
            match &e.k {
                ExprKind::Await { .. } | ExprKind::Use(_) | ExprKind::ServerFn { .. } => return true,
                ExprKind::Call { f, .. } => match &f.k {
                    ExprKind::Id(n) if local.contains(n) => return true,
                    ExprKind::Id(n) => {
                        if let Some(t) = self.lookup(env, n) {
                            // AC-4 (2026-11-27, the claims hunt): a fn of this module asks where its body does
                            if let (SymKind::Fn, Some(Decl::Fn { params, decls, tail, .. }), Some(de)) = (self.syms[t].kind, self.syms[t].fn_decl, self.syms[t].decl_env) {
                                if !seen.contains(&t) {
                                    seen.push(t);
                                    let mut loc: HashSet<String> = params.iter().map(|p| p.name.clone()).collect();
                                    for d in decls {
                                        if let Some(n) = d.name() {
                                            loc.insert(n.to_string());
                                        }
                                    }
                                    let body = decls.iter().filter_map(|d| if let Decl::Eq { e, .. } = d { Some(e) } else { None }).chain(std::iter::once(tail));
                                    for x in body {
                                        if self.asks_in(Node::E(x), de, &loc, seen) {
                                            return true;
                                        }
                                    }
                                }
                            } else {
                                return true;
                            }
                        }
                    }
                    _ => {
                        if self.opaque(f, env, 0) {
                            return true;
                        }
                    }
                },
                _ => {}
            }
        }
        children(n, true).into_iter().any(|c| self.asks_in(c, env, local, seen))
    }
    /// …the questions an equation that asks nothing is computed from: the sources with a question and the equations that
    /// ask, through the equations between.
    fn questions_of(&self, t: SId, seen: &mut Vec<SId>) -> Vec<String> {
        let mut out: Vec<String> = vec![];
        let Some((e, env)) = self.syms[t].expr else { return out };
        if seen.contains(&t) {
            return out;
        }
        seen.push(t);
        let mut names = IndexSet::new();
        free_names(e, &HashSet::new(), &mut names);
        for n in names {
            let Some(q) = self.lookup(env, &n).filter(|&q| q != t) else { continue };
            let y = &self.syms[q];
            let asks = match y.kind {
                SymKind::Source => y.question,
                SymKind::Eq => y.imported.is_some() || y.foreign.is_some() || y.factory.is_some() || y.expr.is_none_or(|(x, xe)| self.asks_itself(Node::E(x), xe)),
                _ => false,
            };
            if asks {
                if !out.contains(&n) {
                    out.push(n);
                }
            } else if y.kind == SymKind::Eq {
                for m in self.questions_of(q, seen) {
                    if !out.contains(&m) {
                        out.push(m);
                    }
                }
            }
        }
        out
    }
    /// AC-3a (2026-11-27): the handler tests the verdict where the click starts — its whole body is
    /// `if (!(pending? t)) { … }`; a handler reads it as it stands (R-12).
    fn tested_in(&self, h: &Expr, env: EId, t: SId) -> bool {
        let ExprKind::Fn { stmts: Some(ss), .. } = &h.k else { return false };
        let [Stmt { k: StmtKind::Sif { c, f, .. }, .. }] = &ss[..] else { return false };
        if !f.is_empty() {
            return false;
        }
        let ExprKind::Un { op, e } = &c.k else { return false };
        let ExprKind::Pending(x) = &e.k else { return false };
        let ExprKind::Id(n) = &x.k else { return false };
        op == "!" && self.lookup(env, n) == Some(t)
    }
    /// R-io-3e: the parameter a callee is a part of, where nothing says what it is given — a fn's, or a closure's that no
    /// call beside it binds.
    fn unbound_param(&self, f: &Expr, env: EId) -> Option<String> {
        let root = root_of(f)?;
        let s = self.lookup(env, root)?;
        let y = &self.syms[s];
        (y.kind == SymKind::Value && (y.param || y.of_fn.is_some()) && y.val.is_none() && y.row_of.is_none() && y.item_src.is_none() && y.may_get.is_none() && y.given_at.is_none() && y.action_parts.is_empty() && y.call_parts.is_empty() && !y.js_draft).then(|| root.to_string())
    }
    fn named_parts_cl(&mut self, s: SId, v: Option<(&'a Expr, EId)>, cl: bool) -> IndexSet<String> {
        if let Some(m) = self.memo_of(cl).get(&s) {
            return m.clone();
        }
        self.memo_of(cl).insert(s, IndexSet::new());
        let Some((e, env)) = v else { return IndexSet::new() };
        let r = self.parts_of(e, env, cl);
        self.memo_of(cl).insert(s, r.clone());
        r
    }
    /// MO-13i: the parts of what an instantiating fn answers, as far as the names its own body declares and the fns it calls
    /// say: a literal's fields and items, an action, a value made once, and for everything else one reader.
    fn fn_result(&mut self, f: SId) -> Option<std::rc::Rc<Plan>> {
        if self.syms[f].kind != SymKind::Fn {
            return None;
        }
        let Some((tail, env)) = self.syms[f].fn_tail else { return self.syms[f].result.clone().map(|r| std::rc::Rc::new(Plan::Inst(String::new(), vec![], r))) };
        let own = self.syms[f].fn_decls.clone()?;
        if let Some(r) = self.results.get(&f) {
            return r.clone();
        }
        self.results.insert(f, None); // a fn that answers its own result is one reader
        let r = if asks_or_keeps(Node::E(tail)) { self.plan_leaf(tail, env, true) } else { self.plan(tail, env, &own, &mut vec![]) };
        let r = Some(std::rc::Rc::new(r));
        self.results.insert(f, r.clone());
        r
    }
    fn plan_leaf(&mut self, e: &'a Expr, env: EId, one: bool) -> Plan {
        let reader = one || !self.plain(e, env);
        let (rows, fails) = if reader { (self.rows_of(e, env), self.fails_of(e, env, false, &HashMap::new()).cls) } else { Default::default() };
        let actions = self.sorted_parts(Some((e, env)));
        Plan::Leaf(e.id(), crate::signature::Res::Leaf { reader, rows: rows.into_iter().collect(), fails: fails.into_iter().collect(), actions })
    }
    fn plan(&mut self, e: &'a Expr, env: EId, own: &HashSet<&'a str>, seen: &mut Vec<&'a str>) -> Plan {
        let (o, key) = match &e.k {
            ExprKind::Id(n) => {
                let s = self.lookup(env, n);
                if s.is_some_and(|s| self.syms[s].kind == SymKind::Action) {
                    return Plan::Io(e.id());
                }
                let v = if own.contains(n.as_str()) && !seen.contains(&n.as_str()) { s.and_then(|s| self.syms[s].val) } else { None };
                let Some((ve, venv)) = v else { return self.plan_leaf(e, env, false) };
                let called = match &ve.k {
                    ExprKind::Call { f, args, .. } => match &f.k {
                        ExprKind::Id(f) => self.lookup(env, f).filter(|&f| self.syms[f].kind == SymKind::Fn && self.syms[f].instantiating).map(|f| (f, args)),
                        _ => None,
                    },
                    _ => None,
                };
                let r = match called {
                    Some((f, args)) => {
                        let refs: Vec<&'a Expr> = args.iter().enumerate().filter(|(i, _)| self.syms[f].params.as_ref().and_then(|p| p.get(*i)).is_some_and(|p| p.r#ref)).map(|(_, a)| a).collect();
                        let r = self.fn_result(f).map(|p| p.res());
                        r.map(|r| Plan::Inst(n.clone(), vec![], self.read_with(r, &refs, env)))
                    }
                    None => {
                        seen.push(n);
                        let r = self.plan(ve, venv, own, seen);
                        seen.pop();
                        Some(r)
                    }
                };
                return match r {
                    Some(r) if !r.res().is_reader() => r,
                    _ => self.plan_leaf(e, env, false),
                };
            }
            ExprKind::Rec(fields) => {
                let mut out = vec![];
                for f in fields {
                    match f {
                        Field::Kv { key, v } if !key.is_empty() && key != "__proto__" && key.chars().all(|c| c.is_ascii_alphanumeric() || "_$-".contains(c)) && !fields.iter().any(|g| matches!(g, Field::Kv { key: k, v: w } if k == key && v.id() != w.id())) => out.push((key, v)),
                        _ => return self.plan_leaf(e, env, false),
                    }
                }
                if out.is_empty() {
                    return self.plan_leaf(e, env, false);
                }
                return Plan::Rec(out.into_iter().map(|(k, v)| (k.clone(), self.plan(v, env, own, seen))).collect());
            }
            ExprKind::Arr(items) if !items.is_empty() && !items.iter().any(|x| matches!(x.k, ExprKind::Spread(_))) => return Plan::Arr(items.iter().map(|x| self.plan(x, env, own, seen)).collect()),
            ExprKind::Member { o, p, opt: false } => (o, Some(p.clone())),
            ExprKind::Index { o, i, opt: false } => (o, lit_key(i)),
            _ => return self.plan_leaf(e, env, false),
        };
        let at = match key {
            None => None,
            Some(k) => match self.plan(o, env, own, seen) {
                Plan::Rec(fs) => fs.into_iter().find(|f| f.0 == k).map(|f| f.1),
                Plan::Arr(xs) => k.parse::<usize>().ok().and_then(|i| xs.into_iter().nth(i)),
                Plan::Inst(n, mut path, r) => r.at(&k).cloned().map(|r| {
                    path.push(k);
                    Plan::Inst(n, path, r)
                }),
                _ => None,
            },
        };
        match at {
            Some(p) => p,
            None => self.plan_leaf(e, env, false),
        }
    }
    /// A fn's result where it is called: what its `ref` arguments wait for and fail with, its readers may.
    fn read_with(&mut self, r: crate::signature::Res, args: &[&'a Expr], env: EId) -> crate::signature::Res {
        use crate::signature::Res;
        let (mut rows, mut fails) = (IndexSet::new(), IndexSet::new());
        for a in args {
            rows.extend(self.rows_of(a, env));
            fails.extend(self.fails_of(a, env, false, &HashMap::new()).cls);
        }
        fn go(r: Res, rs: &IndexSet<String>, fs: &IndexSet<String>) -> Res {
            match r {
                Res::Leaf { reader: true, rows, fails, actions } => Res::Leaf { reader: true, rows: rows.into_iter().chain(rs.iter().cloned()).collect::<IndexSet<_>>().into_iter().collect(), fails: fails.into_iter().chain(fs.iter().cloned()).collect::<IndexSet<_>>().into_iter().collect(), actions },
                Res::Rec(xs) => Res::Rec(xs.into_iter().map(|(k, r)| (k, go(r, rs, fs))).collect()),
                Res::Arr(xs) => Res::Arr(xs.into_iter().map(|r| go(r, rs, fs)).collect()),
                r => r,
            }
        }
        go(r, &rows, &fails)
    }
    /// MO-13i: a value made once: a literal, a closure, a value parameter, a JS name, and what operators make of them.
    fn plain(&mut self, e: &'a Expr, env: EId) -> bool {
        match &e.k {
            ExprKind::Lit(_) | ExprKind::Fn { .. } => true,
            ExprKind::Id(n) => {
                let Some(s) = self.lookup(env, n) else { return false };
                let y = &self.syms[s];
                match y.kind {
                    SymKind::Eq => matches!(y.foreign, Some(crate::parse::Shape::Part(crate::parse::Part::Value | crate::parse::Part::Fn))) && !y.via_field || y.val.is_some_and(|(v, _)| matches!(v.k, ExprKind::Fn { .. })) || self.constant_eq(s),
                    SymKind::Value => y.param,
                    SymKind::Import | SymKind::ErrClass => true,
                    SymKind::Fn => !y.instantiating,
                    _ => false,
                }
            }
            ExprKind::Bin { l, r, .. } => self.plain(l, env) && self.plain(r, env),
            ExprKind::Un { e, .. } => self.plain(e, env),
            ExprKind::If { c, t, f } => self.plain(c, env) && self.plain(t, env) && self.plain(f, env),
            ExprKind::Tpl(parts) => parts.iter().all(|p| match p { TplPart::Expr(e) => self.plain(e, env), _ => true }),
            ExprKind::Arr(items) => items.iter().all(|x| self.plain(x, env)),
            ExprKind::Rec(fields) => fields.iter().all(|f| match f { Field::Kv { v, .. } => self.plain(v, env), Field::Spread(_) => false }),
            _ => false,
        }
    }
    fn sorted_parts(&mut self, v: Option<(&'a Expr, EId)>) -> Vec<String> {
        v.map(|(e, env)| self.held_parts(e, env)).unwrap_or_default()
    }
    /// R-io-3: a call of an action that a value carries, in reactive scope — judged once every fn's result is known.
    /// `attr`: SC-4, a handler attribute's value.
    fn carried_action(&mut self, e: &'a Expr, env: EId, attr: Option<&str>, in_fn: bool) {
        let ExprKind::Call { f, .. } = &e.k else { return };
        let skip = match &f.k {
            ExprKind::Id(n) => self.lookup(env, n).is_some_and(|s| self.syms[s].kind == SymKind::Action || self.syms[s].io),
            _ => false,
        };
        if !skip {
            self.later.push(Later::Carried { e, env, line: self.line, at: self.at, attr: attr.map(String::from), in_fn });
        }
    }
    fn called_handler(&mut self, code: &str, e: &Expr, attr: &str) {
        let ExprKind::Call { f, .. } = &e.k else { return };
        self.err(code, "SC-4", format!("{attr}={{{}}} calls {}(…) while the view computes, and gives the handler what it answers: a handler is a function, called when its event happens — `{attr}={{() => {{ {} }}}}`", show(e), show(f), show(e)));
    }
    /// SC-4 (2026-11-22): a handler is a function, called when its event happens. An attribute that takes one, given a
    /// call of something that is io — an action, an io import, a setter, a method declared to answer nothing — would make
    /// that call while the view computes, and hand the handler its result: `onClick={save()}` for `onClick={() => {
    /// save() }}`. The arms of a condition are read the same way.
    fn handler_called(&mut self, e: &'a Expr, env: EId, attr: &str) {
        match &e.k {
            ExprKind::Call { f, .. } => {
                let code = match &f.k {
                    ExprKind::Id(n) => match self.lookup(env, n) {
                        Some(s) if self.syms[s].kind == SymKind::Action => Some("ACTION_CALLED_IN_OWNED_SCOPE"),
                        Some(s) if self.syms[s].io || self.io_member(f, env, 0).is_some() || self.void_method(f, env) || self.promise_method(f, env) => Some("IO_IN_REACTIVE"),
                        None if self.lang(env, n) == Some(Lang::Log) => Some("IO_IN_REACTIVE"),
                        _ => None,
                    },
                    _ if self.void_method(f, env) => Some(if self.provided_action(f, env) { "ACTION_CALLED_IN_OWNED_SCOPE" } else { "IO_IN_REACTIVE" }),
                    _ if self.promise_method(f, env) => Some("IO_IN_REACTIVE"),
                    _ if self.io_member(f, env, 0).is_some() => Some("IO_IN_REACTIVE"),
                    _ if self.unwritten_method(f, env).is_some() => Some("IO_IN_REACTIVE"),
                    _ => None,
                };
                match code {
                    Some(code) => self.called_handler(code, e, attr),
                    None => self.carried_action(e, env, Some(attr), false),
                }
            }
            ExprKind::If { t, f, .. } => {
                self.handler_called(t, env, attr);
                self.handler_called(f, env, attr);
            }
            ExprKind::Bin { op, l, r } if matches!(op.as_str(), "&&" | "||" | "??") => {
                if op != "&&" {
                    self.handler_called(l, env, attr);
                }
                self.handler_called(r, env, attr);
            }
            _ => {}
        }
    }
    /// MO-10i: a read through a draft: its name, a path below it, or what a method called on one answers.
    fn draft_chain(&self, e: &Expr, env: EId) -> bool {
        match &e.k {
            ExprKind::Id(n) => self.lookup(env, n).is_some_and(|t| self.syms[t].js_draft),
            ExprKind::Member { o, .. } | ExprKind::Index { o, .. } => self.draft_chain(o, env),
            ExprKind::Call { f, .. } => matches!(&f.k, ExprKind::Member { o, .. } | ExprKind::Index { o, .. } if self.draft_chain(o, env)),
            _ => false,
        }
    }
    /// MO-10i: the draft a place belongs to: the draft's name, or a path below it.
    fn draft_place(&self, e: &Expr, env: EId) -> Option<SId> {
        match &e.k {
            ExprKind::Id(n) => self.lookup(env, n).filter(|&t| self.syms[t].js_draft),
            ExprKind::Member { o, .. } | ExprKind::Index { o, .. } => self.draft_place(o, env),
            _ => None,
        }
    }
    /// W-1c (2026-11-29): `n := e` where `n` is a `let` of imperative scope — a local written again, no state. It is written
    /// by its own block's statements, not from a closure made in it; it holds a primitive, by its type or its first value,
    /// which TypeScript then holds every write to; and it is written its new value, not an updater (W-6 is a source's).
    /// `ref/src/check.ts` `localWrite`.
    fn local_write(&mut self, n: &str, e: &'a Expr, env: EId, ctx: Ctx) {
        let t = self.lookup(env, n).expect("a local");
        let (f, scalar) = self.syms[t].let_of.expect("a let");
        if f != self.fn_stack.last().copied().unwrap_or(0) {
            self.err("WRITE_TO_NON_SOURCE", "W-1c", format!("{n} is a local of the block around this closure: a local is written by its own block's statements — a loop's body, an `if`'s arm — and not from a closure made there, which may run after the block has ended (`for (const x of xs) {{ {n} := … }}` in the block writes it)"));
        } else if !scalar {
            self.err("WRITE_TO_NON_SOURCE", "W-1c", format!("{n} is written again, so it holds a primitive — a number, a string, a boolean — as its type or its first value says (`let {n} = 0`, `let {n}: string | null = null`): a list or a record a local holds may be a source's own, and writing the local another one would hide what changes it — make a new one where it is needed (`let next = [...xs, x]`), or keep it in a source"));
        } else if matches!(e.k, ExprKind::Fn { .. }) {
            self.err("WRITE_TO_NON_SOURCE", "W-1c", format!("{n} := (…) => …: a local is written its new value (`{n} := {n} + 1`) — the updater form is a source's (W-6)"));
        }
        self.expr(e, env, ctx, None);
    }
    /// W-1c (2026-11-29): a `let`'s first value is a primitive, as TypeScript types it: a literal (not `null`), a template, an
    /// operator that answers one (not `&&`, `||`, `??`), a function of the language that answers one, or a built-in that
    /// does. `ref/src/check.ts` `scalarInit`.
    /// ST-1, R10-1 (2026-12-05, the tenth re-check): a source the runtime holds whole — a signal, not a store, whose path
    /// writer throws: its written type names an element, another object of the platform's, a value JavaScript makes with
    /// methods of its own or a class a row declares (`whole_object`); or, for `source x := e`, its first value is no record
    /// and no list — `null`, a number, a string, `new C(…)`. `ref/src/check.ts` `heldWhole`.
    /// AC-1f, R10-3 (2026-12-05, re-check 10): a spread argument gives as many arguments as its list holds, at places the
    /// checker does not see: refused where a place has a rule of its own — a fn of the language, an action, a server
    /// function, a function of the language, a call that makes something where it is written (RG-6), a row whose
    /// parameters from the spread's place on carry a word. `ref/src/check.ts` `spreadArgs`.
    fn spread_args(&mut self, e: &Expr, s: Option<SId>, env: EId) {
        let ExprKind::Call { f, args, make, .. } = &e.k else { return };
        let Some(at) = args.iter().position(|a| matches!(a.k, ExprKind::Spread(_))) else { return };
        let name = match &f.k {
            ExprKind::Id(n) => n.clone(),
            _ => show(f),
        };
        let why = match s.map(|s| &self.syms[s]) {
            Some(y) if y.kind == SymKind::Fn && y.fn_decl.is_some() => Some(format!("{name} is a fn of the language, whose parameters are its own")),
            Some(y) if y.kind == SymKind::Action => Some(format!("{name} is an action, whose arguments are counted")),
            Some(y) if y.kind == SymKind::Server => Some(format!("{name} is a server function, whose arguments are sent one by one")),
            None if matches!(&f.k, ExprKind::Id(n) if self.lang(env, n).is_some()) => Some(format!("{name} is a function of the language")),
            Some(y) if y.instantiating => Some(format!("{name}(…) makes something where it is called (RG-6), and its row says how each argument is given")),
            Some(y) if y.params.as_ref().is_some_and(|ps| ps.iter().enumerate().any(|(i, p)| i >= at && p.r#ref)) || y.cbs.iter().enumerate().any(|(i, c)| i >= at && c.is_some()) || y.draft_args.iter().any(|&i| i >= at) => {
                Some(format!("{name}'s row gives a parameter from the spread's place on a word of its own (a callback, `ref`, `draft`), which is checked argument by argument"))
            }
            _ => None,
        };
        let Some(why) = why else { return };
        let ExprKind::Spread(inner) = &args[at].k else { return };
        let list = self.src_of(inner);
        let mut shown: Vec<String> = args[..at].iter().map(|a| self.src_of(a)).collect();
        shown.push(format!("{list}[0]"));
        shown.push(format!("{list}[1]"));
        let new = if *make { "new " } else { "" };
        self.err("ARGUMENT_COUNT", "AC-1f", format!("{new}{name}({}...{list}): a spread gives as many arguments as the list holds, at places this call cannot check — {why}: write the arguments out, `{new}{name}({})`, or give the list itself to a parameter that takes one", if at > 0 { "…, " } else { "" }, shown.join(", ")));
    }
    /// The text an expression is written as, in the module's source (`show` where it has no place there): what a message
    /// prints to be pasted. `ref/src/check.ts` `srcOf`.
    fn src_of(&self, x: &Expr) -> String {
        if x.span.is_none() || self.opts.src.is_empty() {
            show(x)
        } else {
            x.span.text(self.opts.src).to_string()
        }
    }
    fn held_whole(&self, t: SId) -> Option<Whole> {
        let y = &self.syms[t];
        if y.kind != SymKind::Source || y.js_draft || y.imported.is_some() {
            return None;
        }
        let (e, env, ty) = y.made?;
        let cls = |n: &str| self.lookup(env, n).is_some_and(|s| self.js_imports.contains(&s) && self.syms[s].ctor_row);
        let cls_from = |n: &str| match self.lookup(env, n).and_then(|s| self.syms[s].import_as.clone()) {
            Some((name, _, from)) => format!("import(\"{from}\").{name}"),
            None => n.to_string(),
        };
        let bare = ty.map(|t| ty_members(t, true).join(" | "));
        if let Some(obj) = ty.and_then(|t| whole_object(t, &cls)) {
            let b = bare.unwrap_or_default();
            let ty = if cls(&obj) { replace_word(&b, &obj, &cls_from(&obj)) } else { b };
            return Some(Whole { obj: Some(obj), first: None, record: false, ty: Some(ty) });
        }
        if y.question {
            return None;
        }
        if let ExprKind::Call { make: true, f, .. } = &e.k {
            if let ExprKind::Id(n) = &f.k {
                return Some(Whole { obj: Some(n.clone()), first: None, record: false, ty: Some(if cls(n) { cls_from(n) } else { n.clone() }) });
            }
        }
        let first = match &e.k {
            ExprKind::Lit(Lit::Null) => "null",
            ExprKind::Lit(Lit::Undefined) => "undefined",
            ExprKind::Lit(Lit::Str(_)) => "a string",
            ExprKind::Lit(Lit::Num(_) | Lit::BigInt(_)) => "a number",
            ExprKind::Lit(Lit::Bool(_)) => "a boolean",
            ExprKind::Lit(Lit::Regex(..)) => "a regular expression",
            ExprKind::Id(n) if n == "undefined" => "undefined",
            ExprKind::Tpl(_) => "a string",
            ExprKind::Un { .. } => "a number or a boolean",
            ExprKind::Bin { op, .. } if !matches!(op.as_str(), "&&" | "||" | "??") => "a number or a boolean",
            _ => return None,
        };
        let ms: Vec<String> = bare.as_deref().map(|b| split_top(b, "|").into_iter().map(|x| x.trim().to_string()).collect()).unwrap_or_default();
        let ident = |m: &str| !m.is_empty() && m.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '$') && !m.chars().next().unwrap().is_ascii_digit();
        let recordish = |m: &str| {
            m.starts_with('{')
                || m.ends_with("[]")
                || m.starts_with("Array<")
                || m.starts_with("ReadonlyArray<")
                || ["Record<", "Partial<", "Required<", "Readonly<", "Pick<", "Omit<"].iter().any(|p| m.starts_with(p))
                || (ident(m) && self.opts.types.get(m).is_some_and(|t| { let t = t.trim(); t.starts_with('{') || t.ends_with("[]") }))
        };
        Some(Whole { obj: None, first: Some(first.into()), record: !ms.is_empty() && ms.iter().all(|m| recordish(m)), ty: bare })
    }
    fn scalar_init(&self, e: &Expr, env: EId) -> bool {
        match &e.k {
            ExprKind::Lit(l) => !matches!(l, Lit::Null | Lit::Undefined | Lit::Regex(..)),
            ExprKind::Tpl(_) | ExprKind::Un { .. } => true,
            ExprKind::Bin { op, .. } => !matches!(op.as_str(), "&&" | "||" | "??"),
            ExprKind::Call { make: true, .. } => false,
            ExprKind::Call { f, .. } => match &f.k {
                ExprKind::Id(g) => {
                    let bound = self.lookup(env, g).is_some();
                    scalar(g, bound) || (matches!(g.as_str(), "Number" | "String" | "Boolean" | "parseInt" | "parseFloat" | "isNaN" | "isFinite") && builtin(g, bound).is_some())
                }
                ExprKind::Member { o, p, .. } => match &o.k {
                    ExprKind::Id(g) if builtin(g, self.lookup(env, g).is_some()).is_some() => matches!(g.as_str(), "Math" | "Number" | "String") || ["Date.now", "Date.parse", "Date.UTC", "JSON.stringify", "Array.isArray", "Object.is", "Object.hasOwn", "Object.isFrozen", "Object.isSealed", "Object.isExtensible"].contains(&format!("{g}.{p}").as_str()),
                    _ => false,
                },
                _ => false,
            },
            _ => false,
        }
    }
    /// 10 SV-7a (revised 2026-11-29): a built-in where nothing binds its name — `Math.round(x)`, `Number(s)`, `Date.now()`.
    /// A member not on the list is UNBOUND; an io one is called from imperative scope only (IO-2), and a namespace is read
    /// only through its members. True where `e` was one. `ref/src/check.ts` `builtinUse`.
    fn builtin_use(&mut self, e: &'a Expr, env: EId, ctx: Ctx) -> bool {
        let io = |c: &mut Self, what: String| {
            if ctx.imperative {
                return;
            }
            if ctx.in_fn {
                c.err("IO_IN_FN", "R-io-2", format!("{what} is io ({IO_WHY}); a fn is pure by definition"));
            } else {
                c.err("IO_IN_REACTIVE", "IO-2", format!("{what} is io ({IO_WHY}) and is in reactive scope (R-io-3): its value would differ between the server and the client and from one computation to the next — call it from a handler, an action or an effect's apply block, and keep what it answers in a source"));
            }
        };
        match &e.k {
            ExprKind::Member { o, p, .. } => {
                let ExprKind::Id(g) = &o.k else { return false };
                let Some(b) = builtin(g, self.lookup(env, g).is_some()) else { return false };
                match b.members.iter().find(|m| m.0 == p.as_str()) {
                    None => self.err("UNBOUND", "SV-7a", builtin_member_missing(g, p)),
                    Some((_, true)) => io(self, format!("{g}.{p}")),
                    Some(_) => {}
                }
                true
            }
            ExprKind::Id(g) => {
                let Some(b) = builtin(g, self.lookup(env, g).is_some()) else { return false };
                if self.builtin_callees.contains(&e.id()) {
                    match self.builtin_made.get(&e.id()) {
                        Some(false) => io(self, format!("new {g}()")),
                        Some(true) => {}
                        None if b.call == Some(true) => io(self, format!("{g}()")),
                        None if b.call.is_none() && b.make_io => self.err("UNBOUND", "SV-7a", format!("{g} is made, `new {g}(…)` (10 SV-7a)")),
                        None if b.call.is_none() => {
                            let first: Vec<&str> = b.members.iter().take(6).map(|m| m.0).collect();
                            self.err("UNBOUND", "SV-7a", format!("{g} is a built-in namespace, not a function: call one of its members — {}… (10 SV-7a)", first.join(", ")));
                        }
                        None => {}
                    }
                } else if !b.value && b.members.is_empty() {
                    self.err("UNBOUND", "SV-7a", format!("{g} is a built-in {}, not a value of its own (10 SV-7a)", if b.make { format!("made, `new {g}(…)`") } else { format!("called, `{g}(…)`") }));
                } else if !b.value {
                    self.err("UNBOUND", "SV-7a", format!("{g} is a built-in read through its members (`{g}.{}`), not a value of its own (10 SV-7a)", b.members.first().map(|m| m.0).unwrap_or_default()));
                }
                true
            }
            _ => false,
        }
    }
    fn expr_k(&mut self, e: &'a Expr, env: EId, ctx: Ctx, field: Option<&str>) {
        if matches!(e.k, ExprKind::Member { .. } | ExprKind::Id(_)) && self.builtin_use(e, env, ctx) {
            return;
        }
        match &e.k {
            ExprKind::Lit(_) => {}
            ExprKind::Id(name) if self.value_ids.contains(&(e.id())) => self.escape_comp(name, env),
            ExprKind::Id(name) => {
                self.escape_comp(name, env);
                let s = self.resolve(name, env, ctx);
                if let Some(s) = s {
                    self.draft_here(s, name);
                    // MO-10i: a named draft callback is given to what hands it a draft, and used for nothing else
                    if self.syms[s].updater.is_some() && !self.updater_ok.contains(&(e.id())) {
                        self.err("DRAFT_ESCAPES", "MO-10i", format!("{name} is a draft callback (it is given to a function that hands its parameter a library's draft, and writes it): it is used only there, `setStore({name})` — called by hand, passed elsewhere or stored, it would be given something that is no draft, or keep one"));
                    }
                    // MO-10i: a function that hands its callback a draft is called by its own name, where the callback is written
                    if !self.syms[s].drafts.is_empty() && !self.callee_ids.contains(&(e.id())) {
                        self.err("DRAFT_ESCAPES", "MO-10i", format!("{name} hands its callback a library's draft: it is called by this name, with the callback written in the call (`{name}((d) => {{ … }})`), and not passed, stored or given another name — a function that travels would be given a callback the checker cannot see; share the change as an action"));
                    }
                    self.whole_use(e, env);
                    self.read(s, ctx, false, field);
                    match self.syms[s].kind {
                        // MO-11m: a made component's properties (`Router.paths`) are values
                        SymKind::Comp if field.is_some() && self.syms[s].factory.is_some() => {}
                        SymKind::Comp => self.err("COMPONENT_AS_VALUE", "RG-4a", format!("component {} used as a value: apply it in a view, or pass it where JS takes one: a JS component's prop typed `Component` or `View` (or, where its type holds components, the record or the array written there), or a JS fn's arguments (MO-11c, MO-11t, MO-11f, MO-11s)", name)),
                        SymKind::Context => self.err("CONTEXT_AS_VALUE", "RG-7", format!("context {} used as a value: read the nearest provision with `use {}`", name, name)),
                        _ => {}
                    }
                }
            }
            ExprKind::Pre { name, init } => {
                let s = self.resolve(name, env, ctx);
                if let Some(s) = s {
                    self.read(s, ctx, true, None);
                    if self.syms[s].kind == SymKind::Props {
                        self.err("PRE_OF_NON_REACTIVE", "C-2", format!("pre of {0}: props are not a value of their own — name the field, `x = {0}.x`, and read `pre x`", name));
                    } else if !self.syms[s].kind.reactive() {
                        self.err("PRE_OF_NON_REACTIVE", "C-2", format!("pre of {}, which is not reactive", name));
                    }
                }
                if let Some(i) = init {
                    self.expr(i, env, ctx, None);
                }
            }
            ExprKind::Use(name) => {
                if ctx.server {
                    self.err("SERVER_CAPTURE", "SF-3", format!("a server function's body reads `use {}`: a provision is the client's — pass it as an argument", name));
                }
                let c = self.ctx_of(name, env);
                if let Some((is_fn, _)) = c.and_then(|c| self.syms[c].ctx.as_ref()).and_then(|i| i.view.clone()) {
                    if is_fn || self.shown_use != Some(e.id()) {
                        let how = if is_fn { format!("`<use.{name} … />`") } else { format!("`{{use {name}}}`") };
                        self.err("VIEW_NOT_SHOWN", "RG-4c", format!("context {name} holds a view, and a view is only shown: {how} in a view, where it is made and owned — it is not read as a value, asked, kept, given on or provided again"));
                    }
                }
                if let Some(c) = c {
                    self.read(c, ctx, false, None);
                    let info = self.syms[c].ctx.clone().unwrap();
                    if !info.dflt {
                        let region = self.reg(env);
                        let above = self.own_ctx.contains(name);
                        self.uses.push(UseRec { region, name: info.key, line: self.line, at: self.at, display: name.clone(), above });
                    }
                }
            }
            ExprKind::Peek(x) => {
                self.model.snap += 1;
                self.expr(x, env, ctx, None);
                self.model.snap -= 1;
            }
            ExprKind::Latest(x) | ExprKind::Pending(x) => {
                let save = self.model.probe;
                self.model.probe = Some(if matches!(&e.k, ExprKind::Latest(_)) { "latest" } else { "pending" });
                self.expr(x, env, ctx, None);
                self.model.probe = save;
            }
            ExprKind::Un { e: x, .. } => {
                self.whole_ok.insert(x.id()); // `!q`, `typeof q`: no field of it is read
                self.expr(x, env, ctx, None)
            }
            ExprKind::Spread(x) => self.expr(x, env, ctx, None),
            ExprKind::Omit { e: x, keys } => {
                // MO-10f: the rest of a result is a value: every field that holds or fails is named beside it
                let named = match &x.k {
                    ExprKind::Id(n) => self.lookup(env, n).is_some_and(|t| self.syms[t].held.iter().all(|h| keys.iter().any(|k| h.0 == *k || h.0.starts_with(&format!("{k}."))))),
                    _ => false,
                };
                if named {
                    self.whole_ok.insert(x.id());
                }
                self.expr(x, env, ctx, None)
            }
            ExprKind::Await { e: inner, init, .. } => {
                self.awaited.insert(inner.id());
                if ctx.imperative && !self.stmt_awaits.contains(&(e.id())) {
                    let sh = show(e);
                    self.err(
                        "AWAIT_IN_EXPRESSION",
                        "AC-1",
                        format!("`{}` inside an expression of imperative scope: a run suspends only at a statement — bind it first, `let v = {}` (a `catch (e) => alt` may follow it)", sh, sh),
                    );
                } else if let Some((n, _)) = self.seed.as_ref().filter(|s| !ctx.imperative && self.fn_stack.len() == s.1) {
                    // ST-5a (bug 42): a seed is taken once, and a source written `:=` has no question to wait on
                    let msg = format!("`{}` in the seed of `source {n} := …`: a seed is a snapshot, taken once, with nothing to wait on — write `source {n} = …`, a source whose question waits and is asked again when what it reads changes, and which a write overrides", show(e));
                    self.err("AWAIT_IN_EXPRESSION", "ST-5a", msg);
                } else if !ctx.imperative && (ctx.lifted || !self.fn_stack.is_empty()) {
                    // R-1, 07 §3: an `await` is a flight of the expression it is written in; a closure's and a lifted fn's
                    // (E-9) body is computed wherever it is called
                    let (sh, p) = (show(e), show(inner));
                    let msg = if ctx.lifted && self.fn_stack.is_empty() {
                        format!("`{sh}` in a fn that declares nothing: its call is a part of the expression that calls it (E-9), and has no flight of its own — answer the promise and await it at the call (`fn f(…) => {p}`, `x = await f(…)`), or name the answer in the block, `r = {sh}` then `r`, with each parameter it follows declared `ref`")
                    } else {
                        format!("`{sh}` in a closure of reactive scope: a closure is called where it is called, and has no flight of its own — await in an equation, and use its name")
                    };
                    self.err("AWAIT_IN_EXPRESSION", "R-1", msg);
                }
                // MO-10i: the draft is the callback's only while the library's call of it runs
                if self.draft_cbs.last().is_some() && self.draft_cbs.last() == self.fn_stack.last() {
                    self.err("DRAFT_ESCAPES", "MO-10i", "an `await` in a callback that is handed a library's draft: the callback ends when the library's call of it does, and what runs after the `await` would write a draft the library has taken back — await first, then call the setter with what was answered".into());
                }
                self.awaited_calls.insert(inner.id());
                self.expr(inner, env, ctx, None);
                if let Some(i) = init {
                    self.expr(i, env, ctx, None);
                }
            }
            ExprKind::ServerFn { params, body, .. } => {
                let region = self.reg(env);
                let inner = self.env(Some(env), region);
                for p in params {
                    self.set_value(inner, p, self.line);
                }
                self.comp("server", env, None, None, |c| c.stmts(body, inner, Ctx { server: true, ..Ctx::imperative() }));
                if let Some(&sym) = self.server_exprs.get(&(e.id())) {
                    self.syms[sym].server_rejects = Some(ServerRejects::Body { body, env: inner, cache: None });
                }
            }
            ExprKind::Throw(x) => {
                self.expr(x, env, ctx, None)
            }
            ExprKind::Catch { e: inner, name, classes, alt } => {
                if !matches!(&inner.k, ExprKind::Await { .. }) {
                    self.err(
                        "CATCH_NOT_ON_AWAIT",
                        "R-f-4",
                        format!("`{} catch …`: a catch follows an `await` — its rejection becomes an answer. A failure read from a value belongs to its own section: show it under `errored fallback(e) {{ … }} {{ … }}` where it is read", show(inner)),
                    );
                }
                self.expr(inner, env, ctx, None);
                if let Some(cs) = classes {
                    for n in cs {
                        self.err_class(n, env, e.span);
                    }
                }
                let region = self.reg(env);
                let ienv = self.env(Some(env), region);
                if let Some(n) = name {
                    self.set_value(ienv, n, self.line);
                }
                self.expr(alt, ienv, ctx, None);
            }
            ExprKind::Bin { op, l, r } => {
                // MO-10f: comparing a result, or testing it, reads no field of it
                if matches!(op.as_str(), "==" | "!=" | "===" | "!==") {
                    self.whole_ok.insert(l.id());
                    self.whole_ok.insert(r.id());
                } else if op == "&&" {
                    self.whole_ok.insert(l.id());
                }
                self.expr(l, env, ctx, None);
                self.expr(r, env, ctx, None);
            }
            ExprKind::If { c, t, f } => {
                self.whole_ok.insert(c.id());
                self.expr(c, env, ctx, None);
                self.expr(t, env, ctx, None);
                self.expr(f, env, ctx, None);
            }
            ExprKind::Tpl(parts) => {
                for p in parts {
                    if let TplPart::Expr(x) = p {
                        self.expr(x, env, ctx, None);
                    }
                }
            }
            ExprKind::Member { o, p, .. } => {
                let _ = p;
                self.whole_ok.insert(o.id());
                self.held_member(e, env);
                self.whole_use(e, env);
                self.part_use(e, env);
                if let ExprKind::Id(_) = &o.k {
                    self.expr(o, env, ctx, Some(p));
                } else {
                    self.expr(o, env, ctx, None);
                }
            }
            ExprKind::Index { o, i, .. } => {
                self.whole_ok.insert(o.id());
                self.held_member(e, env);
                self.whole_use(e, env);
                self.part_use(e, env);
                self.expr(o, env, ctx, None);
                self.expr(i, env, ctx, None);
            }
            // B3 (2026-11-26): a statement closure written as an item of a list or a field of a record is an io value, as an
            // action named there is: carried freely, its body an io scope, and refused where it is called while the view
            // computes (R-io-3)
            ExprKind::Arr(items) => {
                for x in items {
                    if matches!(x.k, ExprKind::Fn { stmts: Some(_), .. }) {
                        self.callback_fns.insert(x.id());
                    }
                }
                for x in items {
                    self.expr(x, env, ctx, None);
                }
            }
            ExprKind::Rec(fields) => {
                for f in fields {
                    if let Field::Kv { v, .. } = f {
                        if matches!(v.k, ExprKind::Fn { stmts: Some(_), .. }) {
                            self.callback_fns.insert(v.id());
                        }
                    }
                }
                for f in fields {
                    match f {
                        Field::Kv { v, .. } => self.expr(v, env, ctx, None),
                        Field::Spread(x) => self.expr(x, env, ctx, None),
                    }
                }
            }
            ExprKind::Call { f, args, make, .. } => {
                // 10 SV-7a
                if let ExprKind::Id(g) = &f.k {
                    if builtin(g, self.lookup(env, g).is_some()).is_some() {
                        self.builtin_callees.insert(f.id());
                        if *make {
                            let io = builtin(g, false).is_some_and(|b| b.make_io);
                            self.builtin_made.insert(f.id(), !args.is_empty() && !io);
                        }
                    }
                }
                if *make && !matches!(&f.k, ExprKind::Id(g) if builtin(g, self.lookup(env, g).is_some()).is_some_and(|b| b.make)) && !self.js_made(f, env) {
                    self.err("UNBOUND", "SV-7a", made_msg(&show(f)));
                }
                self.ref_called(f, env);
                self.call_marks(f, args, env);
                // C-3: a store's setter called — read for aliases once every write is known
                {
                    let named = match &f.k {
                        ExprKind::Id(n) => self.lookup(env, n).filter(|&t| !self.syms[t].drafts.is_empty()),
                        _ => None,
                    };
                    let found: Option<(SId, Vec<(usize, Vec<usize>)>)> = match (named, &f.k) {
                        (Some(t), _) => self.store_root(Some(t)).map(|r| (r, self.syms[t].drafts.clone())),
                        (None, ExprKind::Member { o, p, .. }) => match &o.k {
                            ExprKind::Id(on) => self.store_root(self.lookup(env, on)).and_then(|r| self.syms[r].part_drafts.iter().find(|(k, _)| k == p).map(|(_, d)| (r, d.clone()))),
                            _ => None,
                        },
                        _ => None,
                    };
                    if let Some((r, ds)) = found {
                        self.store_calls.push((r, ds, args, env, self.line));
                    }
                }
                // MO-8j (2026-11-26): an action or an io value given by name to what calls it while the call runs is called
                // here, as its closure `(x) => name(x)` is: the language's own methods and functions that call what they are
                // given, and a fn of the module whose body calls that parameter. What may keep it is as it was.
                if !ctx.imperative {
                    self.io_given(f, args, env, ctx.in_fn);
                }
                // W-1a (2026-11-22): the value of a source, an equation or a prop is changed by a write, never in place:
                // `rows.push(x)` changes the array every reader holds and tells none of them
                if let ExprKind::Member { o, p, .. } = &f.k {
                    if ARRAY_MUTATORS.contains(&p.as_str()) && !self.draft_chain(o, env) {
                        let place = self.in_place(o, &[], env);
                        let list = place.as_ref().is_some_and(|p| !p.1);
                        let what = place.map(|p| p.0);
                        let upd = match p.as_str() {
                            "push" => "[...v, x]",
                            "unshift" => "[x, ...v]",
                            "pop" => "v.slice(0, -1)",
                            "shift" => "v.slice(1)",
                            "sort" => "v.toSorted(…)",
                            "reverse" => "v.toReversed()",
                            "splice" => "v.toSpliced(…)",
                            _ => "…",
                        };
                        if let Some(what) = what.as_ref().filter(|_| !list) {
                            self.err("MUTATION_IN_PLACE", "W-1a", format!("{}(…) would change {what} in place: nothing says what {} is (no type is written for it, or `any`, and its first value is what JavaScript answered), and `{p}` is the Array method that changes a list where it stands — a source holds data, which a write (`:=`) changes and tells its readers of: write the new value, `{} := v => {upd}`, in the block that declares the source (and type the source: `source x: T := …`). A JavaScript object with a method of this name is named by an equation (`x = make()`), not held in a source", show(f), show(o), show(o)));
                        } else if let Some(what) = what {
                            let turn = self.turn_place(o, env);
                            let fix = match p.as_str() {
                                _ if turn.is_some() => {
                                    let (name, list, rest) = turn.unwrap();
                                    format!("{name} is a turn of a loop over {list}: the row itself, not a copy — write it at the row's place, `let i = {list}.findIndex(…); {list}[i]{rest} := v => {upd}`, in the block that declares the source (or through an action it exports)")
                                }
                                _ if what.starts_with("a row of ") => format!("{} is the row itself (what `find` and `at` answer, what a method's callback is handed, and what a copy of the list — a spread, `filter`, `slice`, `Array.from`, `Object.values` — still holds), not a copy: write it at the row's place, `let i = xs.findIndex(…); xs[i].field := v => {upd}` (W-6: an updater of a path), in the block that declares the source (or through an action it exports)", show(o)),
                                "sort" => format!("`{}.toSorted(…)` gives a sorted copy", show(o)),
                                "reverse" => format!("`{}.toReversed()` gives a reversed copy", show(o)),
                                "splice" => format!("`{}.toSpliced(…)` gives a changed copy", show(o)),
                                // (2026-12-01, the sixth review's N6-10: it named `xs` whatever the source was)
                                _ => format!("write the new value, `{} := v => {upd}`, in the block that declares the source (or through an action it exports)", show(o)),
                            };
                            self.err("MUTATION_IN_PLACE", "W-1a", format!("{}(…) changes {what} in place: the value of a source, an equation or a prop is changed by a write (`:=`), which tells its readers — a change in place tells none, and changes what every other reader of it holds; {fix}", show(f)));
                        }
                    }
                }
                // W-1a (2026-11-29): a Map, a Set or a Date by its declared type (the language has no `new`: such a value comes
                // from JavaScript, typed) is changed by its methods behind every reader — Solid's store wraps records and
                // arrays, not them (`isWrappable`). A draft's path has no type the checker reads (a library's draft is its T)
                if let ExprKind::Member { o, p, .. } = &f.k {
                    if let Some(b) = self.builtin_of(o, env, 0).or_else(|| (builtin_mutators("Date").contains(&p.as_str()) && self.unsaid(o, env, &[], 0)).then_some("Date")).filter(|b| builtin_mutators(b).contains(&p.as_str())) {
                        if let Some(what) = self.reactive_place(o, env) {
                            self.err("MUTATION_IN_PLACE", "W-1a", format!("{}(…) changes {what} in place: a {b} is changed by its methods, which tell no reader — Solid tracks a store's records and arrays, not what is inside a {b} — write a new value (`x := copied(x, …)`, from a JS fn that answers a new {b}), or hold it as a list or a record", show(f)));
                        }
                    }
                }
                // W-1a (2026-11-27, the apps hunt): a fn of the module whose body changes a parameter in place (`ys.sort(…)`,
                // through a name for it or another fn that does) changes what it is given: given the value of a source, an
                // equation or a prop, that is the change in place a write would have told
                if let ExprKind::Id(fname) = &f.k {
                    if let Some(t) = self.lookup(env, fname).filter(|&t| self.syms[t].kind == SymKind::Fn && self.syms[t].fn_decl.is_some() && self.syms[t].decl_env.is_some()) {
                        for (i, how, below) in self.mutated_params(t, &mut vec![]) {
                            let Some(a) = args.get(i) else { continue };
                            if matches!(a.k, ExprKind::Spread(_)) || self.draft_chain(a, env) {
                                continue;
                            }
                            if let Some((what, _)) = self.in_place(a, &below, env) {
                                self.err("MUTATION_IN_PLACE", "W-1a", format!("{fname}(…) changes {what} in place: its body calls `{how}` on what it is given — the value of a source, an equation or a prop is changed by a write (`:=`), which tells its readers; a change in place tells none, and changes what every other reader holds: take a copy in the fn (`toSorted`, `toReversed`, `toSpliced`, `[...xs]`)"));
                            }
                        }
                    }
                }
                // W-1a (2026-11-30): …and a closure of the module, under whatever names it (a local, a field of a record written
                // out, an arm of a choice): `let add = (xs) => { xs.push(1) }; add(todos)` was accepted, and the push lost
                if !matches!(&f.k, ExprKind::Id(n) if self.lookup(env, n).is_some_and(|t| self.syms[t].kind == SymKind::Fn)) {
                    for c in self.callees_of(f, env, None, 0).unwrap_or_default() {
                        let Some(cf) = c.fn_.filter(|_| c.ov.is_none()) else { continue };
                        for (i, how, below) in self.closure_mutates(cf, c.env, &mut vec![]) {
                            let Some(a) = args.get(i + c.skip.max(0) as usize) else { continue };
                            if matches!(a.k, ExprKind::Spread(_)) || c.skip == -1 || self.draft_chain(a, env) {
                                continue;
                            }
                            if let Some((what, _)) = self.in_place(a, &below, env) {
                                self.err("MUTATION_IN_PLACE", "W-1a", format!("{}(…) changes {what} in place: the closure it calls does `{how}` on what it is given — the value of a source, an equation or a prop is changed by a write (`:=`), which tells its readers; a change in place tells none, and changes what every other reader holds: give it a copy (`[...xs]`) and write what it made, or take a copy in the closure (`toSorted`, `toReversed`, `toSpliced`, `[...xs]`)", show(f)));
                            }
                        }
                    }
                }
                // MO-10i (2026-11-22): a JS fn whose declaration says it changes a parameter in place (`draft list`) is
                // given a draft as it is; anything else it would change behind its writes — the value of a source, an
                // equation or a prop, a store outside its setter — is refused, as a mutating method called on it is
                if let ExprKind::Id(fname) = &f.k {
                    let das = self.lookup(env, fname).map(|t| self.syms[t].draft_args.clone()).unwrap_or_default();
                    for i in das {
                        let Some(a) = args.get(i) else { continue };
                        if self.draft_chain(a, env) {
                            continue;
                        }
                        if let Some(what) = self.reactive_place(a, env).or_else(|| self.store_of_drafts(a, env)) {
                            self.err("MUTATION_IN_PLACE", "W-1a", format!("{fname}(…) changes {what} in place (its declaration marks that parameter `draft`): a store is changed inside its setter, on the draft the library hands it — `set((d) => {{ {fname}(d.…) }})` — and the value of a source, an equation or a prop by a write (`:=`), which tells its readers; a change in place tells none"));
                        }
                    }
                }
                // MO-10b (2026-11-22): a function part of a declared result that answers nothing (`nextPage: () => void`)
                // is called for what it does: it is io, called from imperative scope
                if !ctx.imperative && self.void_method(f, env) {
                    if ctx.in_fn {
                        self.err("IO_IN_FN", "R-io-2", format!("{}(…) is io (its declaration says it answers nothing: it is called for what it does); a fn is pure by definition", show(f)));
                    } else if self.provided_action(f, env) {
                        self.err("ACTION_CALLED_IN_OWNED_SCOPE", "IO-2", format!("{}(…) is an action (what the context provides there), called in reactive scope (R-io-3): it would run, and write, while the view computes — call it from a handler or an action", show(f)));
                    } else {
                        let why = match self.drafted_io(f, env) {
                            Some((g, n)) => format!("its declaration is a draft generated from {g}'s types, which marks a function a call answers `io` unless the code shows it only computes (MO-8v) — where it only computes, write {n}'s row in rx-types/{g}.d.rx with that `io` taken out, which is read over the draft (MO-8y); otherwise call it from a handler or an action"),
                            None => "its declaration says it answers nothing (`() => void`, or marks it `io`), so it is called for what it does — from a handler or an action".to_string(),
                        };
                        self.err("IO_IN_REACTIVE", "IO-2", format!("{}(…) is io and is called in reactive scope (R-io-3): {why}", show(f)));
                    }
                }
                // MO-8y (2026-11-29): a function of a result whose type the row names and does not write out is JavaScript
                // nothing vouches for, as any undeclared one is (R-io-4)
                if !ctx.imperative && !self.awaited.contains(&(e.id())) && !self.void_method(f, env) && !self.promise_method(f, env) {
                    if let Some((of, p)) = self.unwritten_method(f, env) {
                        if ctx.in_fn {
                            self.err("IO_IN_FN", "R-io-2", format!("{}(…) is io (a function of {of}, a JS result whose declaration marks it `io`, or names the result's type and not what its functions do, 09 MO-8y); a fn is pure by definition", show(f)));
                        } else {
                            self.err("IO_IN_REACTIVE", "IO-2", format!("{0}(…) is io and is called in reactive scope (R-io-3): it is a function of {1}, a JS result whose declaration marks it `io`, or names the result's type and the fields that hold or fail and not what its functions do (09 MO-8y, R-io-4) — call it from a handler or an action; one that only computes is declared in the row, written whole (`export fn …: {{ …; {2}: () => T }}`)", show(f), of, p));
                        }
                    }
                }
                // …and one that answers a promise starts work: not awaited, nothing waits for it and the view reads a promise
                if !ctx.imperative && !self.awaited.contains(&(e.id())) && !self.void_method(f, env) && self.promise_method(f, env) {
                    if ctx.in_fn {
                        self.err("IO_IN_FN", "R-io-2", format!("{}(…) is io (its declaration says it answers a promise: calling it starts work); a fn is pure by definition", show(f)));
                    } else {
                        self.err("IO_IN_REACTIVE", "IO-2", format!("{}(…) is io and is called in reactive scope (R-io-3): its declaration says it answers a promise, so calling it starts work, here on every computation, with nothing waiting for it — call it from a handler or an action; if it only asks, `await` it", show(f)));
                    }
                }
                // SC-4b: a handler the component is given (`props.onPick`, `props.ref`) is called when its event happens
                let given = !ctx.imperative && !self.void_method(f, env) && self.handler_prop(f, env);
                if given {
                    let (code, rule) = if ctx.in_fn { ("IO_IN_FN", "R-io-2") } else { ("IO_IN_REACTIVE", "IO-2") };
                    self.err(code, rule, format!("{0}(…) is a handler the component is given (SC-4b), called in reactive scope (R-io-3): where the component is applied its closure may write, so it would write while the view computes — call it from a handler or an action, or give it on to an element (`onClick={{{0}}}`)", show(f)));
                }
                // R-io-3: …and an action that a value carries (a fn's result, a record of this module's) is one wherever it is called
                if !ctx.imperative && !given && !self.void_method(f, env) {
                    self.carried_action(e, env, None, ctx.in_fn);
                }
                // MO-8t: a method of an io import, with no row of its own, is io as its object is
                if !ctx.imperative && !self.void_method(f, env) && !self.promise_method(f, env) {
                    if let Some(of) = self.io_member(f, env, 0) {
                        if ctx.in_fn {
                            self.err("IO_IN_FN", "R-io-2", format!("{}(…) is io (a method of {of}, which no row says is `pure`); a fn is pure by definition", show(f)));
                        } else {
                            self.err("IO_IN_REACTIVE", "IO-2", format!("{0}(…) is io and is called in reactive scope (R-io-3): it is a method of {of}, which is io (an import with no declaration, or a declared `fn`), and no row says it is `pure` — call it from a handler or an action; if it only reads, {1} (MO-8t)", show(f), self.member_fix(f, env, &of)));
                        }
                    }
                }
                if let ExprKind::Id(fname) = &f.k {
                    if self.lang(env, fname) == Some(Lang::Until) {
                        if !ctx.imperative {
                            self.err("IO_IN_REACTIVE", "AC-6", "until(…) waits for the world to confirm a condition: it is called from imperative scope (an action or a handler), and awaited".into());
                        }
                        let ok = args.len() == 1 && matches!(&args[0].k, ExprKind::Fn { params, .. } if params.is_empty());
                        if !ok {
                            self.err("UNTIL_PREDICATE", "AC-6", "until takes a predicate, `until(() => e)`: a value would be read once and never change".into());
                            for a in args {
                                self.expr(a, env, ctx, None);
                            }
                            return;
                        }
                        self.expr(&args[0], env, Ctx { server: ctx.server, ..Ctx::reactive() }, None);
                        return;
                    }
                    // EF-7, EF-8: Solid's onSettled / onFlush, functions of the language
                    if let Some(hook @ (Lang::OnSettled | Lang::OnFlush)) = self.lang(env, fname) {
                        let settled = hook == Lang::OnSettled;
                        let rule = if settled { "EF-7" } else { "EF-8" };
                        if !ctx.imperative {
                            self.err("IO_IN_REACTIVE", rule, if settled { "onSettled(…) schedules work from imperative scope (a handler, an apply block, an action); in a component body the mount hook is `effect () { … }` (EF-4)".into() } else { "onFlush(…) is called from imperative scope (a handler, an apply block, an action): it starts a run of its own after this flush".into() });
                        }
                        let ok = args.len() == 1 && matches!(&args[0].k, ExprKind::Fn { params, .. } if params.is_empty());
                        if !ok {
                            self.err("HOOK_CALLBACK", rule, format!("{} takes a closure, `{}(() => {{ … }})`: its body is the run it schedules", fname, fname));
                            for a in args {
                                self.expr(a, env, ctx, None);
                            }
                            return;
                        }
                        if settled && returns_closure(&args[0]) {
                            self.err("SETTLED_CLEANUP_UNOWNED", "EF-7", "an onSettled callback returns a cleanup, but it has no region to bind it to: setup with teardown is `effect () { … }` (EF-4, EF-5)".into());
                        }
                        // the callback is imperative scope
                        self.expr(&args[0], env, Ctx { server: ctx.server, ..Ctx::imperative() }, None);
                        return;
                    }
                    let s = self.lookup(env, fname);
                    let arity_min = s.and_then(|s| self.syms[s].arity_min);
                    let (io, kind, side, io_via, instantiating, arity) = match s {
                        Some(s) => (self.syms[s].io, Some(self.syms[s].kind), self.syms[s].side, self.syms[s].io_via.clone(), self.syms[s].instantiating, self.syms[s].arity),
                        None => (false, None, None, None, false, None),
                    };
                    if !ctx.imperative && (io || self.lang(env, fname) == Some(Lang::Log)) {
                        if ctx.in_fn {
                            // (R10-4's B, 2026-12-05: a method's row, `toaster.show`, is the import's too)
                            let gen = s.filter(|&s| self.js_imports.contains(&s) || self.syms[s].import_as.is_some()).map(|s| self.io_fix(s, *make, e.id())).unwrap_or_default();
                            self.err("IO_IN_FN", "R-io-2", format!("{}{}(…) is io; a fn is pure by definition{gen}", if *make { "new " } else { "" }, fname));
                        } else {
                            let code = if kind == Some(SymKind::Action) { "ACTION_CALLED_IN_OWNED_SCOPE" } else { "IO_IN_REACTIVE" };
                            // (2026-11-30, the third review's R3-5: `import pure` was the one word offered, and for a form or a store
                            // made here it gives up INSTANTIATION_NOT_BOUND)
                            let mut gen = s.map(|s| self.io_fix(s, *make, e.id())).unwrap_or_default();
                            if code == "ACTION_CALLED_IN_OWNED_SCOPE" && gen.is_empty() && !e.span.is_none() {
                                // R9-3: inside a closure given to a JS fn, the innermost one's way through
                                if let Some((_, t)) = self.given_act.iter().filter(|(sp, _)| sp.start <= e.span.start && e.span.end <= sp.end).min_by_key(|(sp, _)| sp.end - sp.start) {
                                    gen = t.clone();
                                }
                            }
                            self.err(code, "IO-2", format!("{}{}(…) is io and is called in reactive scope (R-io-3){}{}", if *make { "new " } else { "" }, fname, io_via.map(|v| format!(" — its server body calls {}", v)).unwrap_or_default(), gen));
                            if code == "IO_IN_REACTIVE" {
                                let mut comps = vec![];
                                for a in args {
                                    self.comps_given(a, env, &mut comps);
                                }
                                let line = self.line;
                                for c in comps {
                                    self.io_given.entry(c).or_insert_with(|| (fname.to_string(), line));
                                }
                            }
                        }
                    }
                    if side == Some(Side::Client) && !ctx.imperative && !ctx.server && !self.awaited_calls.contains(&(e.id())) {
                        self.err(
                            "CLIENT_NOT_AWAITED",
                            "SF-5b",
                            format!("{}(…) is `client` JS: in reactive scope it is awaited — a client question, asked once the browser has the page (SV-7b) — never called for its value now", fname),
                        );
                    }
                    // MO-8l: of a draft, where nothing owns the call, for what the row itself says the call makes
                    let refused = match s.filter(|&s| self.syms[s].generated.is_some() && ctx.imperative) {
                        Some(s) => self.syms[s].makes && !self.ref_calls.contains(&(e.id())),
                        None => kind == Some(SymKind::Fn) && instantiating,
                    };
                    if refused {
                        let why = match s.and_then(|s| self.syms[s].fn_decl) {
                            Some(Decl::Fn { params, decls, .. }) if kind == Some(SymKind::Fn) => crate::ast::instantiates_why(params, decls),
                            _ => "declares state or reads a context".into(),
                        };
                        self.err("INSTANTIATION_NOT_BOUND", "E-9", format!("{}(…) {}: bind it, `x = {}{}(…)` (RG-6)", fname, why, if *make { "new " } else { "" }, fname));
                    }
                    if kind == Some(SymKind::Comp) {
                        self.err("COMPONENT_AS_VALUE", "RG-4a", format!("component {} called as a function: apply it in a view", fname));
                    }
                    // R-io-3f
                    if let Some(t) = s.filter(|&s| self.syms[s].kind == SymKind::Action) {
                        for (i, a) in args.iter().enumerate() {
                            self.action_args.entry((t, i)).or_default().push((a, env));
                        }
                    }
                    if let Some(s) = s {
                        self.mark_callbacks(args, s);
                    }
                    if !ctx.imperative {
                        self.js_given(f, args, s, env); // B3
                    }
                    self.spread_args(e, s, env); // AC-1f, R10-3
                    if let (Some(SymKind::Action), Some(n)) = (kind, arity) {
                        if args.len() > n || args.len() < arity_min.unwrap_or(n) {
                            let takes = match (arity_min, n) {
                                (Some(m), n) => format!("{m} to {n} arguments"),
                                (_, 0) => "no arguments".to_string(),
                                (_, 1) => "1 argument".to_string(),
                                (_, n) => format!("{} arguments", n),
                            };
                            self.err("ARGUMENT_COUNT", "AC-1f", format!("{} takes {} and is called with {}: an action's parameters are its whole input — pass each one, and nothing it does not declare", fname, takes, args.len()));
                        }
                    }
                    self.model.call(s, kind.map(|k| k.as_str()).unwrap_or(""));
                    if let Some(s) = s.filter(|&s| self.unplaced_fn(s)) {
                        self.unplaced(e, args, env, Some(s)); // MO-11s, MO-11u
                    }
                }
                self.expr(f, env, ctx, None);
                for a in args {
                    self.expr(a, env, ctx, None);
                }
            }
            ExprKind::Fn { params, body, stmts, ptypes } => {
                let region = self.reg(env);
                let inner = self.env(Some(env), region);
                let drafts = self.draft_fns.get(&(e.id())).cloned().unwrap_or_default();
                let srcs = self.fn_srcs.get(&(e.id())).cloned().unwrap_or_default();
                let rows = if self.draft_fns.contains_key(&(e.id())) { None } else { self.row_fns.get(&(e.id())).copied() };
                for (j, p) in params.iter().enumerate() {
                    self.set_value(inner, p, self.line);
                    let s = self.envs[inner].vars[p.as_str()];
                    if let Some((_, over, oenv)) = rows.filter(|r| r.0.contains(&j)) {
                        self.syms[s].turn_of = Some((over, oenv)); // W-1a (N5): a row of what the method runs over
                    }
                    // MO-10k: what the parameter may be given
                    self.syms[s].srcs = srcs.clone();
                    self.syms[s].of_fn = Some(e.id());
                    // W-1a (2026-11-30): `reduce`'s first; a closure given to the module's own code
                    if !self.draft_fns.contains_key(&e.id()) {
                        match self.acc_fns.get(&e.id()).copied().filter(|_| j == 0) {
                            Some((init, recv, aenv)) => self.syms[s].acc_of = Some((init, recv, aenv, e)),
                            None if !rows.is_some_and(|r| r.0.contains(&j)) && self.rx_given.contains(&e.id()) => self.syms[s].given_rx = true,
                            None => {}
                        }
                    }
                    if drafts.contains(&j) {
                        // MO-10i
                        self.syms[s].js_draft = true;
                        self.syms[s].draft_fn = self.fn_stack.last().copied();
                    }
                }
                // W2: an item of what a calling method runs over
                let item = self.item_of.get(&(e.id())).copied();
                if let Some((k, over, oenv)) = item {
                    // (it holds what an item of the list holds: read once every write is known)
                    if let Some(p) = params.get(k) {
                        let s = self.envs[inner].vars[p.as_str()];
                        self.syms[s].item_src = Some((over, oenv));
                    }
                }
                // R-io-3d: …and what the call it is written in may hand its other parameters
                if let Some((only, srcs)) = self.handed_of.get(&(e.id())).cloned() {
                    for (j, q) in params.iter().enumerate() {
                        if !item.is_some_and(|(k, _, _)| k == j) && only.is_none_or(|o| o == j) {
                            let s = self.envs[inner].vars[q.as_str()];
                            self.syms[s].may_get = Some(srcs.clone());
                        }
                    }
                }
                if let Some(ss) = stmts {
                    if !ctx.imperative && !self.callback_fns.contains(&(e.id())) {
                        let msg = match &self.js_prop {
                            Some((id, tail)) if *id == e.id() => format!("a statement-bodied closure given {tail}"),
                            _ if self.given_tail.contains_key(&(e.id())) => format!("a statement-bodied closure given {}", self.given_tail[&(e.id())]),
                            _ => format!("a statement-bodied closure in reactive scope (SC-3: a closure created here is a pure function){}", self.action_spelling(params, ptypes, env)),
                        };
                        self.err("REACTIVE_WRITE_IN_OWNED_SCOPE", "W-2", msg);
                        return;
                    }
                    // AC-1b: an arrow that guesses, or writes and awaits, is an action
                    let why = if ctx.server { None } else { inferred_action(ss) };
                    self.stmts(ss, inner, Ctx { server: ctx.server, in_action: why.is_some(), ..Ctx::imperative() });
                    if let Some(w) = why {
                        self.actions.push(ActionRec { name: format!("inferred here (AC-1b: {})", trigger_text(w)), body: ss, env: inner, line: self.line, at: self.at });
                    }
                    if !ctx.server {
                        self.run_checks_with(ss, inner, why.is_some(), params, why.is_some(), vec![], false, Some(inner));
                    }
                    return;
                }
                // MO-10g (R9-3, 2026-12-04): an expression closure where a handler is taken (`listen(() => bump())`, `cb:
                // handler`) is imperative scope, as a statement-bodied one there is: the action it calls was refused
                // (ACTION_CALLED_IN_OWNED_SCOPE). `ref/src/check.ts` the same
                let imperative = ctx.imperative || self.callback_fns.contains(&(e.id()));
                self.expr(body, inner, Ctx { imperative, in_fn: ctx.in_fn, server: ctx.server, in_action: false, lifted: false }, None);
            }
            ExprKind::Draft { seed, body } => {
                self.expr(seed, env, ctx, None);
                let region = self.reg(env);
                let inner = self.env(Some(env), region);
                self.set_value(inner, "d", self.line);
                for s in body {
                    match &s.k {
                        StmtKind::Let { name, e, .. } => {
                            self.expr(e, inner, ctx, None);
                            self.set_value(inner, name, self.line);
                        }
                        StmtKind::Expr(x) => self.expr(x, inner, ctx, None),
                        StmtKind::Write { target, e } => {
                            if target.name != "d" || target.is_ctx() {
                                self.err("DRAFT_WRITE_OUTSIDE_DRAFT", "ST-3a", format!("a draft block writes only its draft, not {}{}", if target.is_ctx() { "use " } else { "" }, target.name));
                            }
                            for p in &target.path {
                                if let PathSeg::Expr(x) = p {
                                    self.expr(x, inner, ctx, None);
                                }
                            }
                            self.expr(e, inner, ctx, None);
                        }
                        other => self.err("ASYNC_STORE_SETTER", "ST-3b", format!("{} in a draft block: it is reactive scope (only let, expressions and writes to d)", other.kind())),
                    }
                }
            }
            ExprKind::StyleMap { .. } => {}
        }
    }

    // ---- imperative scope (SC-2) ----
    /// AC-1c, AC-1d, AC-1e over one imperative run (`crate::infer`).
    fn run_checks(&mut self, stmts: &[Stmt], env: EId, action: bool, bound: &[String], inferred: bool) {
        self.run_checks_with(stmts, env, action, bound, inferred, vec![], false, None);
    }
    /// AC-1h, AC-1d: what a run of `env` asks of its names — the actions that outlast a call, what one that settles writes,
    /// and what an equation is computed from (`runScope` in `ref/src/check.ts`)
    #[allow(clippy::type_complexity)]
    fn run_scope(&self, env: EId) -> (impl Fn(&str) -> bool + use<'_, 'a>, impl Fn(&str) -> Option<Vec<String>> + use<'_, 'a>, impl Fn(&str) -> Option<Vec<(String, Vec<String>)>> + use<'_, 'a>) {
        let is_action = move |n: &str| self.lookup(env, n).map_or(false, |t| self.syms[t].kind == SymKind::Action && self.syms[t].outlasts != Some(false));
        let stale_of = move |n: &str| self.lookup(env, n).filter(|t| self.syms[*t].kind == SymKind::Action && self.syms[*t].outlasts == Some(false)).map(|t| self.syms[t].stale_writes.clone()).filter(|w| !w.is_empty());
        let eq_deps = move |n: &str| self.lookup(env, n).filter(|t| self.syms[*t].kind == SymKind::Eq).map(|t| self.eq_deps_of(t, &mut HashSet::new()));
        (is_action, stale_of, eq_deps)
    }
    /// AC-1h, AC-1d (2026-11-27): the sources an equation is computed from, at their paths, through the equations it reads
    fn eq_deps_of(&self, t: usize, seen: &mut HashSet<usize>) -> Vec<(String, Vec<String>)> {
        let Some((e, at)) = self.syms[t].eq_expr else { return vec![] };
        if !seen.insert(t) {
            return vec![];
        }
        let mut ds = vec![];
        crate::infer::expr_deps(e, &mut ds);
        let mut out: Vec<(String, Vec<String>)> = vec![];
        for (k, path) in ds {
            let Some(u) = self.lookup(at, &k) else { continue };
            match self.syms[u].kind {
                SymKind::Source => {
                    if !out.iter().any(|(ok, op)| *ok == k && *op == path) {
                        out.push((k, path));
                    }
                }
                SymKind::Eq => {
                    for o in self.eq_deps_of(u, seen) {
                        if !out.contains(&o) {
                            out.push(o);
                        }
                    }
                }
                _ => {}
            }
        }
        out
    }
    /// `declared`: a declared action, in whose scope AC-1g asks which names are sources with a question.
    /// `actions_in`: an arrow's scope, where AC-1h asks which names are actions whose change can outlast the call.
    #[allow(clippy::too_many_arguments)]
    fn run_checks_with(&mut self, stmts: &[Stmt], env: EId, action: bool, bound: &[String], inferred: bool, ptypes: Vec<Option<String>>, declared: bool, actions_in: Option<EId>) {
        let answers_in = declared.then_some(env);
        let answered = |n: &str| answers_in.and_then(|env| self.lookup(env, n)).map_or(false, |t| self.syms[t].kind == SymKind::Source && self.syms[t].question);
        let stateful = |n: &str| answers_in.and_then(|env| self.lookup(env, n)).map_or(false, |t| self.syms[t].kind == SymKind::Source || self.syms[t].kind == SymKind::Eq);
        let found = {
            let (is_action, stale_of, eq_deps) = self.run_scope(actions_in.unwrap_or(env));
            let scoped = actions_in.is_some();
            // (ST-1, R10-1: a path into what a source holds whole is no write of it)
            let whole = |n: &str| self.lookup(env, n).is_some_and(|t| self.held_whole(t).is_some());
            run_findings(stmts, action, bound, inferred, &RunOpts { ptypes, answered: if answers_in.is_some() { Some(&answered) } else { None }, stateful: if answers_in.is_some() { Some(&stateful) } else { None }, is_action: if scoped { Some(&is_action) } else { None }, stale_of: if scoped { Some(&stale_of) } else { None }, eq_deps: if scoped { Some(&eq_deps) } else { None }, whole: Some(&whole) })
        };
        let (line0, at0) = (self.line, self.at);
        for f in found {
            let n = &f.name;
            self.on_node(f.span, line0, at0); // spec/99 *Where a diagnostic is* (2026-11-29): on the read, the write or the call it is about, on its line
            match f.code {
                Code::StaleCapture => {
                    let v = f.via.clone().unwrap_or_default();
                    self.err("STALE_CAPTURE", "AC-1g", format!("{n} := … after an `await` writes {v}, which is not the server's: {n} is the server's answer, and after the `await` it takes only what the server answered, plain arguments (an id, a title, an index) and its own value at the write (`{n} := rs => …`, finding rows there by id). A row passed in, or read from a source before the `await` or after it, is what the screen showed, and may be stale by now (a rename accepted, a reload, an earlier write declined, a write another action holds) — when the answer alone doesn't say where a row is now, re-ask the answers it left and joined (`refresh`)"))
                }
                Code::HeldWrite => self.err("HELD_WRITE", "AC-1c", format!("{n} := … comes before an `await` in a body that is an action because it writes and awaits (AC-1b), so it is held until the body ends (AC-1): for state that shows while the work runs, `guess {n} := …` (a source with a question, ST-5c); for a reset that lands now, `onFlush(() => {{ {n} := … }})` (EF-8); to hold it on purpose, declare the action (`action name() {{ … }}`); or write it after the `await`")),
                Code::StaleOwnRead => self.err("STALE_OWN_READ", "AC-1d", format!("{} is read after this change wrote {}: the read sees the committed value, not the write (W-4) — keep the value you wrote in a local (`let v = …; {n} := v`) and read that, or write functionally (`{n} := v => …`, W-6)", match &f.at { Some(a) => format!("{a} is computed from {n}, and it"), None => n.clone() }, if f.at.is_some() { n.as_str() } else { "it" })),
                Code::StaleNextRead => {
                    let held = match &f.via {
                        Some(v) => format!("this run calls {v}, so its writes join that action's change"),
                        None => "an action holds its writes".into(),
                    };
                    let at = f.at.as_ref().map(|a| format!("({a}) ")).unwrap_or_default();
                    self.err("STALE_NEXT_READ", "AC-1h", format!("{n} := … {at}is computed from {n}, and it is held: {held} until the change settles (AC-1). Until then the next run reads the committed {n}, not this write, and computes the same value again (a counter mints one id twice). For the next run to build on the held value while the screen waits, read it with `latest {n}` (R-9), or write functionally (`{n} := v => …`, W-6) when this run doesn't need the value; for the write to show now, give it its own instant, `onFlush(() => {{ {n} := … }})` (EF-8)"))
                }
                Code::StaleWriteBack => self.err("STALE_WRITE_BACK", "AC-1e", format!("{n} := … after an `await` is computed from {n} as it was read before that `await`: whatever changed {n} in between (another action, a reload) is overwritten — write functionally (`{n} := v => …`, W-6), which applies to {n} as it stands at the write, or guess it (`guess`, AC-3) and let the answer replace the guess")),
            }
        }
        self.line = line0;
        self.at = at0;
        // AC-3 (2026-11-22): a guess lives over the hold of what its action waits for
        if action {
            let g = crate::infer::guess_facts(stmts, &|n| matches!(self.lang(env, n), Some(Lang::Log | Lang::OnSettled | Lang::OnFlush)), &self.lines);
            let line0 = self.line;
            if let Some((n, line)) = g.holdless {
                self.set_line(line as i64);
                self.at = g.at;
                self.err("GUESS_OUTSIDE_HOLD", "AC-3", format!("guess {n} := … in a run that starts nothing to wait for (no `await`, no `refresh` or `affects`, no write, no call that could): the hold it would live over ends with the run, so the guess is taken back in the instant it is made and nothing shows — a guess is for what the run is about to await (`guess {n} := …; await save(…)`); if this is {n}'s new value, write it (`{n} := …`)"));
            }
            if let Some((n, line, q)) = g.late {
                let msg = format!("guess {n} := … is written after `await {q}`: nothing shows until that answers — a guess is what the run shows while it waits, so write it before the `await` it is a guess about");
                let was = std::mem::replace(&mut self.line, line as i64);
                let at = self.place(g.at);
                self.line = was;
                self.advice.push(Diagnostic { code: "GUESS_AFTER_AWAIT".into(), rule: "AC-3".into(), line: line as i64, msg, file: self.opts.file.clone(), at });
            }
            self.set_line(line0);
        }
    }

    fn stmts(&mut self, ss: &'a [Stmt], env0: EId, ctx: Ctx) {
        let region = self.reg(env0);
        let env = self.env(Some(env0), region);
        // 99, advice (ASYNC_WATERFALL): the questions this run awaited and was not advised to move, each with the
        // locals bound since and whether its fn is io
        let mut asked: Vec<(String, HashSet<String>, bool)> = vec![];
        // a statement's diagnostics are placed on its own line; what follows the block, where it was
        let line0 = self.line;
        let at0 = self.at;
        for (at, s) in ss.iter().enumerate() {
            if !s.span.is_none() {
                self.set_line(self.lines.of(s.span) as i64);
                self.at = s.span;
            }
            if let StmtKind::Let { e, .. } | StmtKind::Expr(e) = &s.k {
                let t = if let ExprKind::Catch { e: inner, .. } = &e.k { &**inner } else { e };
                if let ExprKind::Await { e: q, .. } = &t.k {
                    // a question: a declared JS fn awaited for what it answers — a `pure` one, or an io one whose
                    // answer the statement binds. An io call awaited for nothing (`await save(a)`) is a command, and
                    // so is anything else awaited: what follows may need what it did, and the order is the run's
                    let io = match &q.k {
                        ExprKind::Call { f, .. } => match &f.k {
                            ExprKind::Id(n) => self.lookup(env, n).filter(|&t| self.syms[t].kind == SymKind::Import).map(|t| self.syms[t].io),
                            _ => None,
                        },
                        _ => None,
                    };
                    match io.filter(|io| !io || matches!(s.k, StmtKind::Let { .. })) {
                        Some(io) => {
                            let mut names = IndexSet::new();
                            free_names(q, &HashSet::new(), &mut names);
                            // once for a question: the first one before it whose answer it does not read; told to
                            // move, it holds up none of those after it
                            match asked.iter().find(|(_, bound, _)| !names.iter().any(|n| bound.contains(strip_pre(n)))) {
                                Some((first, _, first_io)) => {
                                    let unless = if io || *first_io { " (they are declared io: unless one needs what the other did, which only a `pure` declaration rules out)" } else { "" };
                                    let msg = format!("`await {}` reads nothing that `await {first}` answered: asked one after the other, the second waits for the first for nothing{unless} — ask both first and await them together (a JS helper over `Promise.all`: `let [a, b] = await all([f(…), g(…)])`), or make each an equation (`a = await f(…)`), which Solid asks side by side", show(q));
                                    self.advice.push(Diagnostic { code: "ASYNC_WATERFALL".into(), rule: "R-pending".into(), line: self.line, msg, file: self.opts.file.clone(), at: self.place(t.span) });
                                }
                                None => asked.push((show(q), HashSet::new(), io)),
                            }
                        }
                        None => asked.clear(),
                    }
                }
            }
            if let StmtKind::Let { name, .. } = &s.k {
                for (_, bound, _) in asked.iter_mut() {
                    bound.insert(name.clone());
                }
            }
            // EF-5a (2026-11-22): a call that answers what undoes it (`onShortcut(…): () => void`), with that dropped —
            // the statement's value, or a local that some path through the rest of the block never names
            if let StmtKind::Let { e, .. } | StmtKind::Expr(e) = &s.k {
                if let ExprKind::Call { f, .. } = &e.k {
                    if let ExprKind::Id(n) = &f.k {
                        if let Some(decl) = self.lookup(env, n).and_then(|t| self.syms[t].disposer.clone()) {
                            let dropped = match &s.k {
                                StmtKind::Let { name, .. } => {
                                    let mut used = IndexSet::new();
                                    free_names_stmts(&ss[at + 1..], &HashSet::new(), &mut used);
                                    let paths = disposer_paths(&ss[at + 1..], name, false);
                                    if !used.contains(name) {
                                        Some(format!("`{name}` is never used after it is bound"))
                                    } else if paths.left || (paths.ends && !paths.named) {
                                        Some(format!("`{name}` is not used on every path after it is bound (a branch that is not taken, an early `return`, another name for it that is never used: the run ends there without it)"))
                                    } else {
                                        None
                                    }
                                }
                                _ => Some("the call is a statement, and what it answers is dropped".to_string()),
                            };
                            if let Some(why) = dropped {
                                self.advise("DISPOSER_DROPPED", "EF-5a", format!("{n}(…) answers what undoes it (its declaration: `{decl}`), and {why}: what it set up — a listener, a subscription, a timer — then outlives the component — keep it and call it when the region ends: in `effect () {{ let stop = {n}(…); return () => {{ stop() }} }}`, or from the handler that ends it"));
                            }
                        }
                    }
                }
            }
            if let StmtKind::Let { e, .. } | StmtKind::Expr(e) = &s.k {
                let t = if let ExprKind::Catch { e: inner, .. } = &e.k { &**inner } else { e };
                if let ExprKind::Await { .. } = &t.k {
                    self.stmt_awaits.insert(t.id());
                }
            }
            match &s.k {
                StmtKind::Let { name, e, ty } => {
                    let updater = self.updater_positions(name, s.span.start, e, env); // MO-10i: a named draft callback
                    self.expr(e, env, ctx, None);
                    if self.envs[env].vars.contains_key(name) {
                        // JavaScript's `let` is one name per block (ref/mutants F10: both emitters wrote two `let v$x`)
                        self.err("DUPLICATE_DECLARATION", "E-7", format!("{name} is declared twice in one block: a `let` names one value — give the second another name"));
                    }
                    let captures = self.stored(e, env, &mut HashSet::new(), false);
                    let ret = self.stored(e, env, &mut HashSet::new(), true);
                    let mut sym = Sym::new(SymKind::Value, name, region, self.line);
                    sym.updater = updater;
                    sym.captures = captures;
                    sym.ret_captures = Some(ret);
                    sym.val = Some((e, env)); // MO-10k
                    // W-1c
                    let scalar = match ty {
                        Some(t) => ty_scalar(t),
                        None => self.scalar_init(e, env),
                    };
                    sym.let_of = Some((self.fn_stack.last().copied().unwrap_or(0), scalar));
                    // W-1a: what the rest of the block puts into it
                    if !matches!(e.k, ExprKind::Lit(_) | ExprKind::Fn { .. } | ExprKind::Tpl(_)) {
                        let mark = self.ovs.borrow().len();
                        let mut adds: IndexMap<String, Vec<OvAdd<'a>>> = IndexMap::new();
                        self.collect_adds(&ss[at + 1..], env, None, &mut adds, &mut |_, _| {});
                        match adds.swap_remove(name) {
                            Some(a) => sym.adds = a,
                            None => self.ovs.borrow_mut().truncate(mark),
                        }
                    }
                    let id = self.new_sym(sym);
                    self.envs[env].vars.insert(name.clone(), id);
                }
                StmtKind::Expr(e) => self.expr(e, env, ctx, None),
                StmtKind::Throw(e) => {
                    self.expr(e, env, ctx, None)
                }
                StmtKind::Return(e) => {
                    if let Some(e) = e {
                        self.expr(e, env, ctx, None);
                    }
                }
                // 07 §5: a loop over what `e` holds now; its variable is a constant of each turn
                StmtKind::For { name, e, body } => {
                    self.expr(e, env, ctx, None);
                    let lenv = self.env(Some(env), region);
                    let mut v = Sym::new(SymKind::Value, name, region, self.line);
                    v.srcs.push((e, env)); // MO-10k
                    // MO-10i: a turn of a loop over a path of a draft is a place of that draft
                    if let Some(d) = self.draft_place(e, env) {
                        v.js_draft = true;
                        v.draft_fn = self.syms[d].draft_fn;
                    } else {
                        v.turn_of = Some((e, env)); // W-1a: a turn is a row of what it loops over, not a copy
                    }
                    let v = self.new_sym(v);
                    self.envs[lenv].vars.insert(name.clone(), v);
                    self.stmts(body, lenv, ctx);
                }
                // W-1c: a local written again
                StmtKind::Write { target, e } if target.path.is_empty() && !target.is_ctx() && self.lookup(env, &target.name).is_some_and(|t| self.syms[t].let_of.is_some()) => {
                    self.local_write(&target.name, e, env, ctx);
                }
                StmtKind::Write { target, e } | StmtKind::Optimistic { target, e } => {
                    // ST-4d (2026-11-22): rows written out with two alike keys, where a keyed list is written or guessed —
                    // the new value, or what an updater answers (`rows := rs => [{ id: 9 }, { id: 9 }, ...rs]`)
                    if target.path.is_empty() && !target.is_ctx() {
                        if let Some(t) = self.lookup(env, &target.name) {
                            if let Some(k) = self.syms[t].row_key.clone() {
                                let val = match &e.k {
                                    ExprKind::Fn { body, stmts: None, .. } => &**body,
                                    _ => e,
                                };
                                if let Some(v) = duplicate_key(val, &k) {
                                    let name = self.syms[t].name.clone();
                                    self.err("DUPLICATE_KEY", "ST-4d", format!("{name} is keyed by {k}, and two of the rows written here have {k}: {v} — a key names one row: rows with one key share one identity, so one's state shows for both, or one is dropped. Give each row its own {k}"));
                                }
                            }
                        }
                    }
                    // W-1a: a functional write's function is given the slot's value: it answers the next one, and does
                    // not change the one it is given
                    if matches!(e.k, ExprKind::Fn { .. }) && target.path.is_empty() && self.lookup(env, &target.name).is_some_and(|t| self.syms[t].kind == SymKind::Source) {
                        self.write_fns.insert(e.id(), (target.name.clone(), env));
                    }
                    let op = if matches!(&s.k, StmtKind::Optimistic { .. }) { "optimistic" } else { "write" };
                    if ctx.server {
                        self.err(
                            "SERVER_WRITE",
                            "SF-4",
                            format!(
                                "a server function writes {}{}: return the value, and write it in the action that awaited the call (`let r = await f(…); {} := r`)",
                                if target.is_ctx() { "use " } else { "" },
                                target.name,
                                target.name
                            ),
                        );
                        for p in &target.path {
                            if let PathSeg::Expr(x) = p {
                                self.expr(x, env, ctx, None);
                            }
                        }
                        self.expr(e, env, ctx, None);
                        continue;
                    }
                    let mut tsym = None;
                    if target.is_ctx() {
                        if let Some(c) = self.ctx_of(&target.name, env) {
                            self.model.write(Some(c), op, !target.path.is_empty());
                            let info = self.syms[c].ctx.clone().unwrap();
                        self.uses.push(UseRec { region, name: info.key.clone(), line: self.line, at: self.at, display: target.name.clone(), above: false });
                            if !info.source {
                                self.err("WRITE_TO_NON_SOURCE", "O-4", format!("context {} is read beneath its provision: call an action it provides that writes it", target.name));
                            }
                        }
                    } else {
                        tsym = self.resolve(&target.name, env, ctx);
                        if tsym.is_none() && matches!(self.lang(env, &target.name), Some(Lang::Fn | Lang::Log)) {
                            // ref/mutants F11: the compilers refused it (`len is not a source`), the checker said nothing
                            self.err("WRITE_TO_NON_SOURCE", "W-1", format!("{} is a function of the language: only sources are written — declare a source of another name, `source {}2 := …`", target.name, target.name));
                        }
                        // ST-1, R10-1 (2026-12-05): a path into what the runtime holds whole is no write of the source
                        if let Some(w) = tsym.filter(|_| !target.path.is_empty()).and_then(|t| self.held_whole(t)) {
                            let msg = whole_write_msg(&target.name, &target.path, e, &w, &|x| self.src_of(x));
                            self.err("WRITE_TO_NON_SOURCE", "ST-1", msg);
                            for p in &target.path {
                                if let PathSeg::Expr(x) = p {
                                    self.expr(x, env, ctx, None);
                                }
                            }
                            self.expr(e, env, ctx, None);
                            continue;
                        }
                        // R-io-3f
                        if let Some(t) = tsym.filter(|&t| self.syms[t].kind == SymKind::Source) {
                            self.src_writes.entry(t).or_default().push((&target.path[..], e, env, self.line));
                        }
                        // R-11: an action holds its writes until its body returns
                        if ctx.in_action && op == "write" {
                            if let Some(t) = tsym.filter(|&t| self.syms[t].kind == SymKind::Source) {
                                self.action_written.insert(t);
                            }
                        }
                        if op == "write" && !target.path.is_empty() && tsym.is_some_and(|t| self.syms[t].js_draft) {
                            // MO-10i: a path of a library's draft: the library's write, not a source's
                            self.draft_here(tsym.unwrap(), &target.name);
                            // W-6: an updater is applied in place, as this statement
                            if matches!(&e.k, ExprKind::Fn { params, stmts: None, .. } if params.len() == 1) {
                                self.updaters.insert(e.id());
                            }
                            for p in &target.path {
                                if let PathSeg::Expr(x) = p {
                                    self.expr(x, env, ctx, None);
                                }
                            }
                            self.expr(e, env, ctx, None);
                            continue;
                        }
                        self.model.write(tsym, op, !target.path.is_empty());
                        if let Some(t) = tsym {
                            self.changed.insert(t); // E-5a
                            let k = self.syms[t].kind;
                            // AC-3: a guess may sit over an equation (Solid's createOptimistic(fn)); it is not a write of the truth
                            let guessable = op == "optimistic" && k == SymKind::Eq && self.syms[t].eq_decl.is_some() && !self.syms[t].param && self.syms[t].imported.is_none();
                            if guessable && self.syms[t].eq_decl == Some(true) {
                                self.err(
                                    "GUESS_ON_DEFERRED",
                                    "AC-3",
                                    format!("{} is deferred: its value is a lagging copy (V-16), so nothing would confirm a guess on it — guess the equation it lags", target.name),
                                );
                            } else if guessable {
                            } else if k != SymKind::Source {
                                let what = match k {
                                    SymKind::Eq => "an equation".to_string(),
                                    SymKind::Props => "props".to_string(),
                                    k => format!("a {}", k.as_str()),
                                };
                                let hint = if self.syms[t].js_draft {
                                    format!(" — a library's draft is written along its paths (`{}.field := …`), or the callback returns the new value (MO-10i)", target.name)
                                } else if let Some((v, _)) = self.syms[t].val.filter(|&(v, venv)| k == SymKind::Value && self.draft_chain(v, venv)) {
                                    // MO-10i: a draft's read that has a name of its own is a copy (a row found in it)
                                    format!(" — {} is a copy of what `{}` read from the draft (a read of a draft that is kept is a copy, MO-10i), so a write to it would change nothing: write the place — `let i = ….findIndex(…); ….[i].field := …` — or the row in a loop, `for (const row of …) {{ if (…) {{ row.field := … }} }}`", target.name, show(v))
                                } else if let Some((name, list)) = (k == SymKind::Value && !target.path.is_empty()).then(|| self.turn_place_of(&target.name, env)).flatten() {
                                    let path: String = target.path.iter().map(|p| match p {
                                        PathSeg::Expr(x) => format!("[{}]", show(x)),
                                        PathSeg::Name(f) => format!(".{f}"),
                                    }).collect();
                                    format!(" — {name} is a turn of a loop over {list}, the row as the loop reads it: write it at the row's place, `let i = {list}.findIndex(…); {list}[i]{path} := …`, in the block that declares the source (or through an action it exports)")
                                } else if k == SymKind::Value && !target.path.is_empty() && target.name.starts_with('$') {
                                    // (2026-12-01, the sixth review's N6-7, a06: `$0.playbackRate := $1`)
                                    format!(" — {} is the value of the effect's input, and a property of an element or of a JavaScript object (a media element's `currentTime`, `scrollTop`, an input's `value`) is no state of the program's: it is {}", target.name, setter_text(&target.name, &target.path, e, "any", &|x| self.src_of(x)))
                                } else if let Some(h) = (k == SymKind::Value && !target.path.is_empty()).then(|| self.draft_field_hint(t, &target.name)).flatten() {
                                    h
                                } else if k == SymKind::Value && !target.path.is_empty() {
                                    format!(" — a field of a callback's parameter is written only when the library declares it a draft, `(draft state: T) => void` (MO-10i); a property of an element or of a JavaScript object (a media element's `currentTime`, `scrollTop`, an input's `value`) is no state of the program's: it is {}", setter_text(&target.name, &target.path, e, "any", &|x| self.src_of(x)))
                                } else if k == SymKind::Props || k == SymKind::Value || self.syms[t].param {
                                    " — a source is written only in the region that declares it: have its owner pass an action that writes it (O-4)".to_string()
                                } else {
                                    String::new()
                                };
                                self.err("WRITE_TO_NON_SOURCE", "W-1", format!("{} is {}: only sources are written{}", target.name, what, hint));
                            } else if let Some(imp) = self.syms[t].imported.clone() {
                                self.err(
                                    "WRITE_TO_NON_SOURCE",
                                    "MO-2",
                                    format!("{} is a source of {}: a module boundary is a value boundary — write it through an action {} exports", target.name, imp, imp),
                                );
                            }
                        }
                    }
                    if op == "optimistic" {
                        if !ctx.in_action {
                            self.err("GUESS_OUTSIDE_HOLD", "AC-3", "a guess outside an action: it needs a hold to live in — an apply block is never an action (its return is the cleanup, EF-5): declare one, `action save(v) { guess … }`, and call it from the block".into());
                        }
                    }
                    for p in &target.path {
                        if let PathSeg::Expr(x) = p {
                            self.expr(x, env, ctx, None);
                        }
                    }
                    self.expr(e, env, ctx, None);
                    self.later.push(Later::Escape { target, e, tsym, env, line: self.line, at: self.at }); // O-3: after every fn's result is known
                }
                StmtKind::Refresh(name) | StmtKind::Affects(name) => {
                    let is_refresh = matches!(&s.k, StmtKind::Refresh(_));
                    if ctx.server {
                        self.err(
                            "SERVER_CAPTURE",
                            "SF-3",
                            format!("`{} {}` in a server function's body: it is the client's (do it in the action that awaited the call)", if is_refresh { "refresh" } else { "affects" }, name),
                        );
                        continue;
                    }
                    let t = self.resolve(name, env, ctx);
                    if let Some(t) = t {
                        self.changed.insert(t); // E-5a
                    }
                    if is_refresh {
                        self.model.write(t, "refresh", false);
                        if let Some(t) = t {
                            let k = self.syms[t].kind;
                            if !(k == SymKind::Eq || (k == SymKind::Source && self.syms[t].question)) {
                                self.err("INVALID_REFRESH_TARGET", "AC-4", format!("{} has no question to re-ask", name));
                            } else if (k == SymKind::Eq || k == SymKind::Source) && self.syms[t].imported.is_none() && self.syms[t].foreign.is_none() && self.syms[t].factory.is_none() {
                                // a source with a question too (2026-11-27, the claims hunt: `source issues = ans == null ? [] : ans`) — where
                                // nothing writes or guesses it: a refresh also drops a write's override, and over a written one that is what it does
                                // AC-4 (2026-11-27): an equation that asks nothing itself re-asks nothing — the question is the one it reads
                                if let Some((x, xe)) = self.syms[t].expr.filter(|&(x, xe)| !self.asks_itself(Node::E(x), xe)) {
                                    let _ = (x, xe);
                                    let mut seen = vec![];
                                    let from = self.questions_of(t, &mut seen);
                                    let msg = if from.is_empty() {
                                        format!("{name} has no question to re-ask: it awaits nothing, and reads nothing that does")
                                    } else {
                                        format!("{name} asks nothing itself: it is computed from {}, which {} — `refresh {}` re-asks it, and {name} follows", from.join(", "), if from.len() > 1 { "ask" } else { "asks" }, from[0])
                                    };
                                    if k == SymKind::Source {
                                        self.later.push(Later::RefreshSource { t, msg, line: self.line, at: self.at });
                                    } else {
                                        self.err("INVALID_REFRESH_TARGET", "AC-4", msg);
                                    }
                                }
                            }
                        }
                    } else {
                        self.model.write(t, "affects", false);
                        if let Some(t) = t {
                            if !self.syms[t].kind.reactive() {
                                self.err("INVALID_AFFECTS_TARGET", "AC-5", format!("{} is not reactive", name));
                            }
                        }
                    }
                }
                StmtKind::Action(body) => {
                    if ctx.server {
                        self.err("SERVER_CAPTURE", "SF-3", "`action { … }` in a server function's body: it is the client's (do it in the action that awaited the call)".into());
                        continue;
                    }
                    self.comp("action", env, Some("(inline)".into()), None, |c| c.stmts(body, env, Ctx { in_action: true, ..Ctx::imperative() }));
                    self.actions.push(ActionRec { name: "(inline)".into(), body, env, line: self.line, at: self.at });
                    self.run_checks(body, env, true, &[], false);
                }
                StmtKind::Sif { c, t, f } => {
                    self.whole_ok.insert(c.id()); // MO-10f: a condition reads no field
                    self.expr(c, env, ctx, None);
                    self.stmts(t, env, ctx);
                    self.stmts(f, env, ctx);
                }
                StmtKind::Try { body, catch_name, catch_classes, handler, fin, .. } => {
                    self.stmts(body, env, ctx);
                    if let Some(cs) = catch_classes {
                        for n in cs {
                            self.err_class(n, env, s.span);
                        }
                    }
                    if let Some(h) = handler {
                        let henv = self.env(Some(env), region);
                        if let Some(n) = catch_name {
                            self.set_value(henv, n, self.line);
                            let s = self.envs[henv].vars[n.as_str()];
                            self.syms[s].thrown = Some((thrown_in(body, vec![]), env));
                        }
                        self.stmts(h, henv, ctx);
                    }
                    if let Some(f) = fin {
                        self.stmts(f, env, ctx);
                    }
                }
            }
        }
        self.set_line(line0);
        self.at = at0;
    }

    /// The reactive names captured by closures that a value stores (O-3). A functional write's own function is applied, not
    /// stored, and so is a closure handed to a prelude function (`map(xs, x => …)`). Through a name: a `let`'s captures, an
    /// equation's expression; through a call: what the fn's result captures — for an instantiation (RG-6), a name of the
    /// instance stands for the instance, which lives as long as the region of the call. A prop is marked (`prop_of`): what it
    /// captures is the caller's.
    fn stored(&mut self, e: &'a Expr, env: EId, seen: &mut HashSet<SId>, result: bool) -> Vec<SId> {
        let mut out = vec![];
        self.stored_walk(Node::E(e), env, seen, result, &mut out);
        out
    }
    fn prop_mark(&mut self, s: SId, name: String, field: &str) -> SId {
        let (region, line) = (self.syms[s].region, self.syms[s].line);
        let mut m = Sym::new(SymKind::Props, &name, region, line);
        m.prop_of = Some((region, field.to_string()));
        m.view_of = self.syms[s].view_of.clone();
        self.new_sym(m)
    }
    /// `res`: the value is called, and only what the call returns is stored — a closure stores nothing then unless its body
    /// makes one.
    fn stored_walk(&mut self, x: Node<'a>, env: EId, seen: &mut HashSet<SId>, res: bool, out: &mut Vec<SId>) {
        match x {
            Node::E(f @ Expr { k: ExprKind::Fn { .. }, .. }) => {
                if res && !contains_fn(f) {
                    return;
                }
                for n in names_of(f) {
                    if let Some(s) = self.lookup(env, strip_pre(&n)) {
                        if self.syms[s].kind.reactive() {
                            out.push(s);
                        }
                        out.extend(self.syms[s].captures.iter().copied());
                    }
                }
            }
            Node::E(Expr { k: ExprKind::Id(n), .. }) => {
                let Some(s) = self.lookup(env, n) else { return };
                let caps = match (&self.syms[s].ret_captures, res) {
                    (Some(r), true) => r.clone(),
                    _ => self.syms[s].captures.clone(),
                };
                out.extend(caps);
                if self.syms[s].kind == SymKind::Props {
                    let m = self.prop_mark(s, self.syms[s].name.clone(), "*");
                    out.push(m);
                }
                if self.syms[s].kind == SymKind::Eq && !seen.contains(&s) {
                    if let Some((xe, xenv)) = self.syms[s].expr {
                        seen.insert(s);
                        let c = self.stored(xe, xenv, seen, res);
                        out.extend(c);
                    }
                }
            }
            Node::E(Expr { k: ExprKind::Member { o, p, .. }, .. }) if matches!(&o.k, ExprKind::Id(n) if self.lookup(env, n).is_some_and(|s| self.syms[s].kind == SymKind::Props)) => {
                let ExprKind::Id(n) = &o.k else { unreachable!() };
                let s = self.lookup(env, n).unwrap();
                let m = self.prop_mark(s, format!("{}.{}", self.syms[s].name, p), p);
                out.push(m);
            }
            Node::E(Expr { k: ExprKind::Call { f, args, .. }, .. }) => {
                let fs = match &f.k {
                    ExprKind::Id(name) => self.lookup(env, name),
                    _ => None,
                };
                if let ExprKind::Id(name) = &f.k {
                    if self.lang(env, name) == Some(Lang::Fn) {
                        // a prelude function applies the closures it is given
                        for a in args {
                            let r = res || matches!(a.k, ExprKind::Fn { .. });
                            self.stored_walk(Node::E(a), env, seen, r, out);
                        }
                        return;
                    }
                }
                if let Some(fs) = fs {
                    if self.syms[fs].kind == SymKind::Fn && !seen.contains(&fs) {
                        if let Some((tail, fenv)) = self.syms[fs].fn_tail {
                            seen.insert(fs);
                            let r = self.reg(fenv);
                            let mut inst: Option<SId> = None;
                            for c in self.stored(tail, fenv, seen, res) {
                                let mut q = Some(self.syms[c].region);
                                while let Some(qi) = q {
                                    if qi == r {
                                        break;
                                    }
                                    q = self.regions[qi].parent;
                                }
                                if self.syms[fs].instantiating && q.is_some() && self.syms[c].prop_of.is_none() {
                                    let i = match inst {
                                        Some(i) => i,
                                        None => {
                                            let i = self.new_sym(Sym::new(SymKind::Eq, &format!("an instance of {}", self.syms[fs].name), self.reg(env), self.line));
                                            inst = Some(i);
                                            i
                                        }
                                    };
                                    out.push(i);
                                } else {
                                    out.push(c);
                                }
                            }
                            seen.remove(&fs);
                        }
                    }
                }
                // the callee is applied; what it returns may be an argument
                self.stored_walk(Node::E(f), env, seen, true, out);
                for a in args {
                    self.stored_walk(Node::E(a), env, seen, false, out);
                }
            }
            _ => {
                for c in children(x, false) {
                    self.stored_walk(c, env, seen, res, out);
                }
            }
        }
    }
    fn escape(&mut self, target: &Target, e: &'a Expr, tsym: Option<SId>, env: EId) {
        let value = match &e.k {
            ExprKind::Fn { body, stmts: None, .. } => &**body,
            _ => e,
        };
        let captured = self.stored(value, env, &mut HashSet::new(), false);
        if captured.is_empty() {
            return;
        }
        let mut prov: Option<String> = None;
        let t_depth = match tsym {
            Some(t) => self.regions[self.syms[t].region].depth,
            None => {
                let key = self.lookup(env, &target.name).and_then(|s| self.syms[s].ctx.as_ref().map(|c| c.key.clone())).unwrap_or_else(|| target.name.clone());
                let mut r = Some(self.reg(env));
                let mut found = None;
                while let Some(ri) = r {
                    if self.regions[ri].provides.contains(&key) {
                        found = Some(ri);
                        break;
                    }
                    if self.regions[ri].is_component_root {
                        break;
                    }
                    r = self.regions[ri].parent;
                }
                if found.is_none() {
                    prov = Some(key);
                }
                match found {
                    Some(f) => self.regions[f].depth,
                    None => match self.regions[self.reg(env)].component {
                        Some(c) => self.regions[c].depth - 1,
                        None => 0,
                    },
                }
            }
        };
        if let Some(&leak) = captured.iter().find(|&&c| self.syms[c].prop_of.is_none() && self.regions[self.syms[c].region].depth > t_depth) {
            let ln = self.syms[leak].name.clone();
            self.err(
                "REGION_ESCAPE",
                "O-3",
                format!("a closure capturing {} (declared in a region that ends sooner) is stored into {}{}, which outlives it", ln, if target.is_ctx() { "use " } else { "" }, target.name),
            );
        }
        for c in captured {
            if let Some((comp, field)) = self.syms[c].prop_of.clone() {
                if t_depth < self.regions[comp].depth {
                    if let Some(v) = self.syms[c].view_of.clone() {
                        self.view_stores.push((v, field, self.line, self.at));
                        continue;
                    }
                    let t = match &prov {
                        Some(k) => format!("p:{}", k),
                        None => format!("d:{}", t_depth),
                    };
                    self.retain(comp, &field, t); // checked where the component is applied
                }
            }
        }
    }
    fn retain(&mut self, comp: RId, field: &str, t: String) -> bool {
        self.retains.entry(comp).or_default().entry(field.to_string()).or_default().insert(t)
    }
    /// O-3 at an application: a closure passed for a prop the component stores must not capture a name that ends before where
    /// it is stored. A provision's place is found from the site; a prop passed on (`x={props.y}`) is stored by this component too.
    fn retained(&mut self) {
        let targets = |this: &Self, c: RId, field: &str| -> Vec<String> {
            if let Some(sig) = &this.regions[c].sig {
                // a spread ("*") goes wherever any field goes
                let mut v: Vec<String> = if field == "*" { sig.stored.values().flatten().cloned().collect() } else { sig.stored.get(field).cloned().unwrap_or_default() };
                if field != "*" {
                    v.extend(sig.stored.get("*").cloned().unwrap_or_default());
                }
                return v.into_iter().map(|t| if t == "module" { "d:0".to_string() } else { format!("p:{}", t) }).collect();
            }
            let Some(m) = this.retains.get(&c) else { return vec![] };
            let mut v: Vec<String> = if field == "*" { m.values().flatten().cloned().collect() } else { m.get(field).map(|x| x.iter().cloned().collect()).unwrap_or_default() };
            if field != "*" {
                v.extend(m.get("*").map(|x| x.iter().cloned().collect::<Vec<_>>()).unwrap_or_default());
            }
            v
        };
        let mut changed = true;
        while changed {
            changed = false;
            for ai in 0..self.apps.len() {
                let (acomp, asite, aline, atag) = (self.apps[ai].comp, self.apps[ai].site, self.apps[ai].line, self.apps[ai].tag.clone());
                for xi in 0..self.apps[ai].passed.len() {
                    let (field, xe, xenv) = self.apps[ai].passed[xi].clone();
                    let ts = targets(self, acomp, &field);
                    if ts.is_empty() {
                        continue;
                    }
                    let cap = self.stored(xe, xenv, &mut HashSet::new(), false);
                    for t in ts {
                        let limit = match t.strip_prefix("d:") {
                            Some(d) => d.parse::<i64>().unwrap_or(0),
                            None => self.prov_anchor(asite, &t[2..]),
                        };
                        if let Some(&leak) = cap.iter().find(|&&c| self.syms[c].prop_of.is_none() && self.regions[self.syms[c].region].depth > limit) {
                            self.set_line(aline);
                            self.at = xe.span;
                            let ln = self.syms[leak].name.clone();
                            self.err(
                                "REGION_ESCAPE",
                                "O-3",
                                format!(
                                    "<{} {}>: the closure passed captures {} (declared in a region that ends sooner), and {} stores {} (itself, or through a component it passes it to) where it outlives it",
                                    atag, arg_show(&field), ln, atag, if field == "*" { "a field of it" } else { field.as_str() }
                                ),
                            );
                        }
                        for &c in &cap {
                            if let Some((comp, f)) = self.syms[c].prop_of.clone() {
                                if limit >= self.regions[comp].depth {
                                    continue;
                                }
                                if let Some(v) = self.syms[c].view_of.clone() {
                                    let at = (v, f, aline, xe.span);
                                    if !self.view_stores.iter().any(|x| x.0 == at.0 && x.1 == at.1 && x.2 == at.2) {
                                        self.view_stores.push(at);
                                    }
                                } else if self.retain(comp, &f, t.clone()) {
                                    changed = true;
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    /// O-3: what a view stores of what it is shown with. A closure there is the component's, which ends before where it is stored.
    fn views_stored(&mut self) {
        for ((comp, view), field, line, at) in self.view_stores.clone() {
            if field != "*" && self.view_value(comp, &view, &field, &mut HashSet::new()) {
                continue;
            }
            self.set_line(line);
            self.at = at;
            let n = self.syms[comp].name.clone();
            let what = if field == "*" { String::new() } else { format!(" ({field})") };
            self.err("REGION_ESCAPE", "O-3", format!("what {n} shows its view with{what} may hold a closure of {n}'s, and is stored where it outlives it: store a value made of it, or let {n} store it"));
        }
    }
    /// O-3: whether a field a component shows its view with holds no closure of the component's, in every place it does.
    fn view_value(&mut self, c: SId, view: &str, field: &str, seen: &mut HashSet<(RId, String, String)>) -> bool {
        let Some(r) = self.syms[c].comp_region else { return false };
        if let Some(sig) = &self.regions[r].sig {
            return sig.props.get(view).and_then(|p| p.view.as_ref()).is_some_and(|v| v.values.iter().any(|f| f == field || f == "*"));
        }
        if !seen.insert((r, view.to_string(), field.to_string())) {
            return true;
        }
        let given: Vec<(&'a Expr, EId)> = self.placed.get(&(r, view.to_string())).into_iter().flatten().flatten().filter(|x| x.0 == field || x.0 == "*").map(|x| (x.1, x.2)).collect();
        if given.is_empty() {
            return false;
        }
        for (e, env) in given {
            for k in self.stored(e, env, &mut HashSet::new(), false) {
                let ok = match self.syms[k].prop_of.clone() {
                    None => self.regions[self.syms[k].region].depth == 0,
                    Some((_, f)) if f == "*" => false,
                    Some((comp, f)) => match self.syms[k].view_of.clone() {
                        Some((v, at)) => self.view_value(v, &at, &f, seen),
                        None => self.props_ty.get(&comp).and_then(|t| ty_step(t, &TStep::Field(f))).is_some_and(|t| ty_scalar(&t)),
                    },
                };
                if !ok {
                    return false;
                }
            }
        }
        true
    }
    /// The views a component shows, by field; empty: none.
    fn shown_by(&mut self, s: SId) -> IndexMap<String, Shown> {
        let sy = &self.syms[s];
        if let Some(sig) = sy.comp_region.and_then(|r| self.regions[r].sig.as_ref()) {
            return sig.props.iter().filter_map(|(f, p)| p.view.as_ref().map(|v| (f.clone(), Shown { optional: v.optional, mixed: v.mixed, param: v.ty.clone() }))).collect();
        }
        let Some(Decl::Component { props, props_type, decls, view, tparams, .. }) = sy.comp else { return IndexMap::new() };
        if let Some(r) = self.shown_memo.get(&s) {
            return r.clone();
        }
        let r = shown(props, props_type.as_deref(), decls, view, &self.opts.types, tparams.as_deref());
        self.shown_memo.insert(s, r.clone());
        r
    }
    /// The component a tag shows a view of, `<props.f … />` in its own view, and which.
    fn shows(&mut self, tag: &str, env: EId) -> Option<(SId, String)> {
        let (n, f) = shown_in(tag)?;
        let p = self.lookup(env, n)?;
        if self.syms[p].kind != SymKind::Props || self.syms[p].view_of.is_some() {
            return None;
        }
        let c = *self.comp_syms.get(&self.syms[p].region)?;
        self.shown_by(c).contains_key(f).then(|| (c, f.to_string()))
    }
    /// RG-4c: `<props.f a={e} />`, the component's view shown there. The arguments are read there, as far as what they wait on
    /// and fail with goes (nothing of it is in a signature); the view's own readers go up from there, as
    /// `{props.children}`'s.
    fn show_view(&mut self, tag: &'a str, attrs: &'a [Attr], children: &'a [Markup], c: SId, view: String, env: EId) {
        let region = self.reg(env);
        let r = self.syms[c].comp_region.unwrap();
        let name = self.syms[c].name.clone();
        let how = self.shown_by(c)[&view].clone();
        let bad = |t: &mut Self, msg: String| t.err("VIEW_FN_MISPLACED", "RG-4c", msg);
        if self.regions[region].component != Some(r) {
            bad(self, format!("<{tag}> is shown in {name}'s own view, not in a component declared inside it: give that one a view of its own, `{{view (s) {{ <{tag} … /> }}}}`"));
        }
        if children.iter().any(|x| !matches!(&x.kind, MarkupKind::Text(t) if js_trim(t).is_empty())) {
            bad(self, format!("<{tag}> is given nothing between its tags: what the view shows is what it was written with"));
        }
        if how.optional && !how.mixed {
            let mut at = Some(region);
            while let Some(q) = at.filter(|q| self.asked.get(q) != Some(&view)) {
                at = if q == r { None } else { self.regions[q].parent };
            }
            if at.is_none() {
                bad(self, format!("{name}'s {view} is optional: show it where it is there, `{{if {tag} {{ <{tag} … /> }}}}`"));
            }
        }
        let handles = |n: &str| n != "ref" && is_handler(n);
        self.component_values(tag, attrs, env);
        for a in attrs {
            if a.name == "children" {
                bad(self, format!("<{tag} children={{…}}>: a view is shown with fields of another name"));
                continue;
            }
            let h = handles(&a.name);
            if h {
                self.handler_called(&a.e, env, &a.name);
            }
            self.comp(if h { "handler" } else { "prop" }, env, None, Some(format!("{} {}", tag, a.name)), |c| c.expr(&a.e, env, if h { Ctx::imperative() } else { Ctx::reactive() }, None));
            if !h {
                self.keep(&a.e, env);
                self.readers.push(ReaderRec { region, e: &a.e, env, line: self.line });
            }
        }
        self.shown_at.push((region, r, view.clone(), None));
        self.placed.entry((r, view)).or_default().push(attrs.iter().map(|a| (field_of(&a.name).to_string(), &a.e, env)).collect());
    }
    /// RG-4c: `<use.item a={e} />`, the view a context holds, shown there with what the context's type says. Its
    /// arguments are read there; the view's own readers go up from there, then from the block that provides it.
    fn show_carried(&mut self, tag: &'a str, attrs: &'a [Attr], children: &'a [Markup], name: &str, env: EId) {
        let region = self.reg(env);
        let bad = |t: &mut Self, msg: String| t.err("VIEW_FN_MISPLACED", "RG-4c", msg);
        let c = self.ctx_of(name, env);
        let info = c.and_then(|c| self.syms[c].ctx.clone());
        let Some(info) = info.filter(|i| matches!(i.view, Some((true, _)))) else {
            let what = match c.and_then(|c| self.syms[c].ctx.clone()) {
                Some(i) => format!("declared {}", i.ty.unwrap_or_else(|| "with no type".into())),
                None => "no context".into(),
            };
            bad(self, format!("<{tag} … /> shows the view a context holds: {name} is {what} — a context that holds a view with a parameter is `context {name}: (row: T) => View` (one of no parameter is shown `{{use {name}}}`)"));
            return;
        };
        if children.iter().any(|x| !matches!(&x.kind, MarkupKind::Text(t) if js_trim(t).is_empty())) {
            bad(self, format!("<{tag}> is given nothing between its tags: what the view shows is what it was written with"));
        }
        self.read(c.unwrap(), Ctx::reactive(), false, None);
        if !info.dflt {
            self.uses.push(UseRec { region, name: info.key.clone(), line: self.line, at: self.at, display: name.to_string(), above: false });
        }
        let handles = |n: &str| n != "ref" && is_handler(n);
        for a in attrs {
            if a.name == "children" {
                bad(self, format!("<{tag} children={{…}}>: a view is shown with fields of another name"));
                continue;
            }
            let h = handles(&a.name);
            if h {
                self.handler_called(&a.e, env, &a.name);
            }
            self.comp(if h { "handler" } else { "prop" }, env, None, Some(format!("{} {}", tag, a.name)), |c| c.expr(&a.e, env, if h { Ctx::imperative() } else { Ctx::reactive() }, None));
            if !h {
                self.keep(&a.e, env);
                self.readers.push(ReaderRec { region, e: &a.e, env, line: self.line });
            }
        }
        self.later.push(Later::ShownCarried { key: info.key, region, attrs: attrs.iter().map(|a| (field_of(&a.name).to_string(), &a.e, env)).collect() });
    }
    /// The depth, in the site's lexical tree, of the region a provision written from beneath `site` lives as long as.
    fn prov_anchor(&self, site: RId, key: &str) -> i64 {
        let mut r = Some(site);
        while let Some(ri) = r {
            let reg = &self.regions[ri];
            if reg.provides.contains(key) {
                return reg.depth;
            }
            if let Some((comp, ksite)) = reg.kids {
                // RG-4c: children see the component's provisions, then the site's
                if self.regions[comp].provides.contains(key) {
                    return self.regions[ksite].depth;
                }
                r = Some(ksite);
                continue;
            }
            if reg.is_component_root {
                return reg.depth - 1; // above the component: it outlives every name in it
            }
            r = reg.parent;
        }
        0
    }

    // ---- views ----
    fn markup(&mut self, ms: &'a [Markup], env: EId, view_root: bool) {
        let mut styles = 0;
        for m in ms {
            if let Some(l) = m.line(&self.lines) {
                self.set_line(l as i64);
                self.at = self.tag_at(m);
            }
            let region = self.reg(env);
            match &m.kind {
                MarkupKind::Text(_) => {}
                MarkupKind::Style(_) => {
                    if !view_root {
                        self.err("STYLE_PLACEMENT", "CSS-1", "a <style> is written at the top level of a component's view (or the program's): it scopes that whole view, branches and loops included — move it there".into());
                    } else {
                        styles += 1;
                        if styles > 1 {
                            self.err("STYLE_PLACEMENT", "CSS-1", "a second <style> in one view: a view has one stylesheet".into());
                        }
                    }
                }
                MarkupKind::Read(e) => {
                    self.read_env.insert(m.id(), env);
                    if let ExprKind::Id(n) = &e.k {
                        // RG-4e: a function shown is called by Solid as an accessor, with no argument (ref/mutants F13)
                        let shown_fn = match self.lookup(env, n) {
                            Some(s) => self.syms[s].fn_decl.is_some(),
                            None => self.lang(env, n) == Some(Lang::Fn),
                        };
                        if shown_fn {
                            self.err("FN_SHOWN", "RG-4e", fn_shown(n));
                        }
                    }
                    let was = std::mem::replace(&mut self.shown_use, matches!(e.k, ExprKind::Use(_)).then_some(e.id()));
                    self.comp("reader", env, None, Some("{…}".into()), |c| c.expr(e, env, Ctx::reactive(), None));
                    self.shown_use = was;
                    self.keep(e, env);
                    self.readers.push(ReaderRec { region, e, env, line: self.line });
                }
                MarkupKind::El { tag, attrs, children } => {
                    for a in attrs.iter().filter(|a| a.name == "ref") {
                        let made = if let ExprKind::Arr(xs) = &a.e.k { &xs[..] } else { std::slice::from_ref(&a.e) };
                        self.ref_calls.extend(made.iter().map(|e| e.id()));
                    }
                    if is_upper_tag(tag) {
                        let s = self.lookup(env, tag);
                        let is_comp = s.is_some_and(|s| self.syms[s].kind == SymKind::Comp);
                        // MO-6g: a stand-in is a component of any props, and so is a member of one (`<Thing.Part>`)
                        let standin = self.lookup(env, tag.split('.').next().unwrap_or(tag)).is_some_and(|s| self.made_of_standin(s, 0));
                        if !is_comp && !standin {
                            if let Some(s) = s.filter(|s| self.syms[*s].kind == SymKind::Import) {
                                let msg = unknown_js_component(tag, self.syms[s].undeclared.as_deref(), self.syms[s].no_row);
                                self.err("UNKNOWN_COMPONENT", "RG-4a", msg);
                            } else {
                                self.err("UNKNOWN_COMPONENT", "RG-4a", format!("<{}> is not a component declared here", tag));
                            }
                        }
                        // MO-10f (2026-11-22): a result with held fields, or a record of them, is given whole to a prop whose
                        // type says those fields hold or fail (at least as the result's do): the component reads them as
                        // such, each read checked where it is
                        if let Some(ph) = self.lookup(env, tag).and_then(|s| self.syms[s].comp_region).and_then(|r| self.prop_held.get(&r).cloned()) {
                            for a in attrs.iter() {
                                let given = self.held_under(&a.e, env);
                                if given.is_empty() {
                                    continue;
                                }
                                let covered = given.iter().all(|(p, holds, fails)| {
                                    ph.iter().any(|(q, qh, qf)| *q == format!("{}.{p}", a.name) && (*qh || !holds) && fails.iter().all(|c| qf.contains(c) || qf.iter().any(|x| x == "Error")))
                                });
                                if covered {
                                    self.whole_ok.insert(a.e.id());
                                }
                            }
                        }
                        let values = self.component_values(tag, attrs, env);
                        if let Some(sig) = self.lookup(env, tag).and_then(|s| self.syms[s].comp_region).and_then(|r| self.regions[r].sig.as_ref()) {
                            let held: Vec<&'a Attr> = attrs.iter().filter(|a| sig.props.get(&a.name).is_some_and(|p| p.components)).collect();
                            for a in held {
                                if let Some(t) = self.named_lit_at(&a.e, env) {
                                    self.named_lits[&t].sites.insert(a.e.id());
                                }
                            }
                        }
                        for (i, v, at) in &values {
                            self.escape_comp(&v.tag, env); // E-5a: a JS component applies it
                            if i.is_none() {
                                self.value_ids.insert(*at); // MO-11c: a component inside a record or an array given to the prop
                            }
                        }
                        let args: Vec<&'a Attr> = attrs.iter().enumerate().filter(|(i, _)| !values.iter().any(|(j, _, _)| *j == Some(*i))).map(|(_, a)| a).collect();
                        // MO-10g: a JS component's prop typed as a function is what its declaration says (`handler`, or pure),
                        // whatever its name; an untyped `on…` prop keeps SC-4. `ref` is a handler on an element (07 §4: the DOM
                        // calls it once, with the node), not on a component, which calls its props when it likes: there it is
                        // a prop as any other, a handler only when the declaration says so (MO-10g, 13 revised 2026-11-21)
                        let cbs = s.and_then(|s| self.syms[s].comp_region).and_then(|r| self.callback_props.get(&r).cloned()).unwrap_or_default();
                        let pures = s.and_then(|s| self.syms[s].comp_region).and_then(|r| self.pure_props.get(&r).cloned()).unwrap_or_default();
                        // SC-4b (2026-11-26): a component written in `.rx` is given `ref` as it is given `on…`, a handler —
                        // inside it the prop is io (it reaches an element, or is called from imperative scope)
                        let rx = s.and_then(|s| self.syms[s].comp_region).is_some_and(|r| !self.regions[r].js);
                        // …and a prop typed to answer a value is no handler: by the component's props type, or its summary
                        let own_ty = s.filter(|&s| self.syms[s].comp_region.is_some_and(|r| self.regions[r].sig.is_none())).and_then(|s| match self.syms[s].comp {
                            Some(Decl::Component { props_type: Some(t), .. }) => Some(field_rows(t).0),
                            _ => None,
                        });
                        let sig_pure: HashSet<String> = s.and_then(|s| self.syms[s].comp_region).and_then(|r| self.regions[r].sig.as_ref()).map(|g| g.props.iter().filter(|(_, v)| v.pure).map(|(k, _)| k.clone()).collect()).unwrap_or_default();
                        let answers = |n: &str| sig_pure.contains(n) || ty_answers_value(own_ty.as_deref().and_then(|t| ty_step(t, &TStep::Field(n.to_string()))).as_deref());
                        let handles = |n: &str| cbs.contains(n) || (!pures.contains(n) && !answers(n) && is_handler(n) && (n != "ref" || rx));
                        let js_decl = s.and_then(|s| self.syms[s].comp_region).and_then(|r| self.js_decl.get(&r).cloned());
                        for a in &args {
                            let h = handles(&a.name);
                            // MO-10g (2026-11-29): a prop its declaration types a function without `handler` — said so, with the word
                            let unmarked = match &js_decl {
                                Some((file, drafted)) if !h && a.name != "..." && pures.contains(&a.name) => {
                                    let over = s.and_then(|s| self.syms[s].import_as.as_ref().filter(|(n, _, _)| !n.contains('.')).filter(|_| *drafted || self.syms[s].declared_in.as_deref().is_some_and(|f| f.contains("node_modules/"))).map(|(n, _, from)| (n.clone(), from.clone())));
                                    // (a project's own row: the word is written in it, after the prop's name, MO-10g)
                                    let own = s.and_then(|s| {
                                        let (n, _, from) = self.syms[s].import_as.clone()?;
                                        let at = self.syms[s].declared_in.clone()?;
                                        if n.contains('.') || *drafted || at.contains("node_modules/") {
                                            return None;
                                        }
                                        let p = self.opts.declarations.get(&at)?.iter().find_map(|y| match y {
                                            JsDecl::Comp { name, props, .. } if *name == n => props.iter().find(|q| q.name == a.name).cloned(),
                                            _ => None,
                                        })?;
                                        Some((n, row_file(&at, &from), format!("{}{}:", a.name, if p.optional { "?" } else { "" })))
                                    });
                                    Some(handler_missing(tag, &a.name, file, *drafted, over.as_ref().map(|(n, f)| (n.as_str(), f.as_str())), own))
                                }
                                _ => None,
                            };
                            if !h {
                                // B3: a statement closure ends where a handler goes
                                let spread = a.name == "...";
                                let ok = |p: &str| !p.is_empty() && (!spread || handles(p.split('.').next().unwrap_or("")));
                                let place = if spread { format!("in a spread on <{}>", tag) } else { format!("to <{} {}>", tag, a.name) };
                                self.closure_given(&a.e, env, &ok, &place);
                                // MO-10g: an action, or what holds one, given there is called where it may compute, as the closure is
                                if let Some(tail) = &unmarked {
                                    self.action_given(&a.e, env, tail);
                                }
                            }
                            if h {
                                self.handler_called(&a.e, env, &a.name);
                            }
                            let c2 = if h { Ctx::imperative() } else { Ctx::reactive() };
                            let was = std::mem::replace(&mut self.js_prop, unmarked.map(|t| (a.e.id(), t)));
                            self.comp(if h { "handler" } else { "prop" }, env, None, Some(format!("{} {}", tag, a.name)), |c| c.expr(&a.e, env, c2, None));
                            self.js_prop = was;
                            if !h {
                                self.keep(&a.e, env);
                            }
                        }
                        if is_comp {
                            let cr = self.syms[s.unwrap()].comp_region.unwrap();
                            self.apps.push(AppRec { comp: cr, site: region, line: self.line, at: self.tag_at(m), tag: tag.clone(), args: args.iter().filter(|a| !handles(&a.name)).map(|a| (field_of(&a.name), &a.e, env)).collect(), passed: args.iter().map(|a| (field_of(&a.name), &a.e, env)).collect() });
                            for a in args.iter().filter(|a| handles(&a.name) && matches!(a.e.k, ExprKind::Fn { .. })) {
                                self.comp_handlers.push(HandlerRec { attrs, kids: children, h: &a.e, env, region, line: self.line, what: format!("<{}> {}", tag, a.name), comp: Some(cr) });
                            }
                            let kids = self.region(Some(region), "children", false, Some(tag.clone()));
                            self.regions[kids].kids = Some((cr, region));
        self.note_host_site(cr, kids); // MO-11u
                            let kenv = self.env(Some(env), kids);
                            let renders = self.render_props.get(&cr).cloned().unwrap_or_default();
                            for x in children.iter() {
                                // MO-11k: a named render prop
                                if let MarkupKind::Mview { prop: Some(p), .. } = &x.kind {
                                    // (one its props type declares, and does not show, is refused where it is given on: said there)
                                    let declared = s.and_then(|s| self.syms[s].comp).is_some_and(|c| match c {
                                        Decl::Component { props_type, tparams, .. } => crate::modules::declares_view_fn(props_type.as_deref(), &self.opts.types, p, tparams.as_deref()),
                                        _ => false,
                                    });
                                    if !renders.contains(p) && !self.shown_by(s.unwrap()).contains_key(p) && !declared {
                                        self.err("VIEW_FN_MISPLACED", "MO-11k", format!("<{}> declares no render prop {} (a prop typed as a function giving a View)", tag, p));
                                    }
                                    // reported once; its body is still checked
                                    self.view_fns.insert(x.id());
                                }
                            }
                            if renders.contains("children") {
                                // MO-11k: children are one view lambda
                                let real: Vec<&Markup> = children.iter().filter(|x| !matches!(&x.kind, MarkupKind::Text(t) if js_trim(t).is_empty()) && !matches!(&x.kind, MarkupKind::Mview { prop: Some(_), .. })).collect();
                                // an optional render prop left out is the component's own rendering (`<Select.Listbox />`)
                                let left_out = real.is_empty() && self.render_optional.get(&cr).is_some_and(|o| o.contains("children"));
                                if !left_out && (real.len() != 1 || !matches!(real[0].kind, MarkupKind::Mview { .. })) {
                                    self.err("VIEW_FN_EXPECTED", "MO-11k", format!("<{}>'s children are a function of what it renders: write them as `{{view (item) {{ … }}}}`", tag));
                                }
                                for x in real {
                                    if matches!(x.kind, MarkupKind::Mview { .. }) {
                                        self.view_fns.insert(x.id());
                                    }
                                }
                            }
                            // RG-4c: an .rx component that shows views it is given
                            let s0 = s.unwrap();
                            let takes = self.shown_by(s0);
                            if let Some(ch) = takes.get("children") {
                                let real: Vec<&'a Markup> = children.iter().filter(|x| !matches!(&x.kind, MarkupKind::Text(t) if js_trim(t).is_empty()) && !matches!(&x.kind, MarkupKind::Mview { prop: Some(_), .. })).collect();
                                let one = match &real[..] {
                                    [x @ Markup { kind: MarkupKind::Mview { params, .. }, .. }] => Some((*x, params.len())),
                                    _ => None,
                                };
                                if attrs.iter().any(|a| a.name == "children") || (!ch.mixed && one.is_none() && (!real.is_empty() || !ch.optional)) {
                                    self.expects_view(tag, None);
                                }
                                if let Some((x, n)) = one {
                                    self.view_fns.insert(x.id());
                                    self.view_for.insert(x.id(), (s0, "children".into()));
                                    if n > 1 {
                                        self.expects_view(tag, None);
                                    }
                                }
                            }
                            for x in children.iter() {
                                let MarkupKind::Mview { prop: Some(p), params, .. } = &x.kind else { continue };
                                if !takes.contains_key(p) {
                                    continue;
                                }
                                if p == "children" {
                                    self.expects_view(tag, None);
                                    continue;
                                }
                                if params.len() > 1 {
                                    self.expects_view(tag, Some(p));
                                }
                                self.view_for.insert(x.id(), (s0, p.clone()));
                                let at = self.region(Some(region), "children", false, Some(tag.clone()));
                                self.regions[at].kids = Some((cr, region));
                                self.regions[at].kids_view = Some(p.clone());
                                let aenv = self.env(Some(env), at);
                                self.markup(std::slice::from_ref(x), aenv, false);
                            }
                            for (f, v) in takes.iter().filter(|(f, v)| *f != "children" && !v.mixed) {
                                let n = children.iter().filter(|x| matches!(&x.kind, MarkupKind::Mview { prop: Some(p), .. } if p == f)).count();
                                if attrs.iter().any(|a| a.name == *f) || n > 1 || (n == 0 && (!v.optional || attrs.iter().any(|a| a.name == "..." && self.may_give(&a.e, &[], f, env, 0)))) {
                                    self.expects_view(tag, Some(f));
                                }
                            }
                            if takes.is_empty() {
                                self.markup(children, kenv, false);
                            } else {
                                for x in children.iter().filter(|x| !matches!(&x.kind, MarkupKind::Mview { prop: Some(p), .. } if takes.contains_key(p))) {
                                    self.markup(std::slice::from_ref(x), kenv, false);
                                }
                            }
                            // MO-14f: the host renders this component's children through the one applied here
                            if self.is_through(s.unwrap()) {
                                if let Some(c) = self.regions[region].component {
                                    self.through_reads.push((kids, c));
                                }
                            }
                            for (_, v, _) in &values {
                                self.apply_tree(v, m.line(&self.lines), None, kenv); // spec/99: a value on its name where it is given
                            }
                            let app = self.tag_at(m);
                            self.apply_factory(s.unwrap(), kids, m.line(&self.lines), app);
                        } else if !standin && self.lookup(env, tag.split('.').next().unwrap_or(tag)).is_some_and(|h| self.syms[h].kind == SymKind::Import) {
                            // an undeclared JS component: the program means it, its declaration is missing — its children
                            // are checked as under a component that provides nothing, as a draft declaration with no word says
                            self.markup(children, env, false);
                        } else {
                            // MO-6g (ref/mutants M2): what a component that is not known — a stand-in, or a tag bound to no
                            // component — provides and catches is not known either: its children are checked in a region
                            // that discharges every failure and provides every context, so the mistake is said once
                            let at = self.region(Some(region), "children", false, Some(tag.clone()));
                            self.regions[at].opaque = true;
                            if let Some(c) = self.regions[region].component {
                                self.opaque_kids.push((at, c));
                            }
                            let aenv = self.env(Some(env), at);
                            self.markup(children, aenv, false);
                        }
                        continue;
                    }
                    if let Some((c, view)) = self.shows(tag, env) {
                        self.show_view(tag, attrs, children, c, view, env);
                        continue;
                    }
                    if let Some(u) = crate::modules::used_in(tag) {
                        self.show_carried(tag, attrs, children, u, env);
                        continue;
                    }
                    // MO-11q, 07 §4: `<wardic.div>`, where wardic is bound, is no member component by its small letter: it was
                    // compiled as an element of that name, silently. Where the head is no name, it is an element (07 §4)
                    if let Some(dot) = tag.find('.').filter(|d| *d > 0) {
                        let head = self.lookup(env, &tag[..dot]);
                        if let Some(h) = head {
                            // N7-3 (2026-12-02, the seventh review's b02): a value the component made (`ctx = createDragContext(…)`,
                            // `<ctx.Provider>`, a library's README) cannot be imported under a capital: the member is handed
                            // back by a JS module of the app's own, and applied through that name
                            let local = self.syms[h].kind != SymKind::Import && !tag[dot + 1..].contains('.');
                            let msg = if local { member_tag_local(tag, &|n| self.lookup(env, n).is_some()) } else { member_tag_lowercase(tag) };
                            self.err("UNKNOWN_COMPONENT", "MO-11q", msg);
                        }
                    }
                    for a in attrs {
                        let h = is_handler(&a.name);
                        if !h {
                            // B3: a statement closure ends where a handler goes
                            let spread = a.name == "...";
                            let ok = |p: &str| !p.is_empty() && (!spread || is_handler(p.split('.').next().unwrap_or("")));
                            let place = if spread { format!("in a spread on <{}>", tag) } else { format!("to <{} {}>", tag, a.name) };
                            self.closure_given(&a.e, env, &ok, &place);
                        }
                        if h && a.name != "ref" {
                            self.handler_called(&a.e, env, &a.name);
                        }
                        let c2 = if h { Ctx::imperative() } else { Ctx::reactive() };
                        self.comp(if h { "handler" } else { "reader" }, env, None, Some(format!("{} {}", tag, a.name)), |c| c.expr(&a.e, env, c2, None));
                        if !h {
                            self.keep(&a.e, env);
                        }
                        if !h {
                            self.readers.push(ReaderRec { region, e: &a.e, env, line: self.line });
                        } else {
                            self.handlers.push(HandlerRec { attrs, kids: children, h: &a.e, env, region, line: self.line, what: format!("<{}> {}", tag, a.name), comp: None });
                        }
                    }
                    self.markup(children, env, false);
                }
                MarkupKind::Mif { c, t, t_decls, f, f_decls } => {
                    self.whole_ok.insert(c.id()); // MO-10f: a condition reads no field
                    self.comp("reader", env, None, Some("if".into()), |cc| cc.expr(c, env, Ctx::reactive(), None));
                    self.keep(c, env);
                    self.readers.push(ReaderRec { region, e: c, env, line: self.line });
                    let r = self.region(Some(region), "then", false, None);
                    if let ExprKind::Member { o, p, .. } = &c.k {
                        if let ExprKind::Id(n) = &o.k {
                            if self.shows(&format!("{n}.{p}"), env).is_some() {
                                self.asked.insert(r, p.clone());
                            }
                        }
                    }
                    let e1 = self.env(Some(env), r);
                    self.block(t_decls, t, e1, Ctx::reactive());
                    let r = self.region(Some(region), "else", false, None);
                    let e2 = self.env(Some(env), r);
                    self.block(f_decls, f, e2, Ctx::reactive());
                }
                MarkupKind::Mview { params, decls, body, .. } => {
                    // MO-11k: a render prop's body, owned where the component calls it
                    if !self.view_fns.contains(&(m.id())) {
                        self.err("VIEW_FN_MISPLACED", "MO-11k", "a `view (…) { … }` is the only child of a component that takes one: a JS component whose declaration types `children` as a function giving a View, or an .rx component that shows its `children`, typed so, as `<props.children … />` (a named one, `view cell (s) { … }`, its `cell`)".into());
                        continue;
                    }
                    let r = self.region(Some(region), "for", false, None);
                    let inner = self.env(Some(env), r);
                    if let Some(t) = self.view_for.get(&(m.id())).cloned().and_then(|(s, f)| self.shown_by(s).get(&f).and_then(|x| x.param.clone())) {
                        self.props_ty.insert(r, field_rows(&t).0);
                    }
                    for p in params {
                        // what the component passes: a value per call, or the view's props (RG-4c)
                        let host = self.view_for.get(&(m.id())).cloned();
                        let mut vp = Sym::new(if host.is_some() { SymKind::Props } else { SymKind::Value }, p, r, self.line);
                        vp.handed = host.is_none();
                        vp.view_of = host;
                        let s = self.new_sym(vp);
                        self.envs[inner].vars.insert(p.clone(), s);
                    }
                    self.block(decls, body, inner, Ctx::reactive());
                }
                MarkupKind::Mfor { name, index, xs, decls, body } => {
                    self.comp("reader", env, None, Some("for".into()), |c| c.expr(xs, env, Ctx::reactive(), None));
                    self.keep(xs, env);
                    self.readers.push(ReaderRec { region, e: xs, env, line: self.line });
                    let src = if let ExprKind::Id(n) = &xs.k { self.lookup(env, n) } else { None };
                    if src.is_some_and(|s| self.syms[s].maps_records && self.syms[s].eq_expr.is_some_and(|(e, at)| self.maps_into_records(e, at))) || self.maps_into_records(xs, env) {
                        self.err("UNSTABLE_LIST_IDENTITY", "ST-4b", format!("for {} in …: the rows are rebuilt as fresh records on every change — declare a key (`x key id = …`)", name));
                    }
                    let r = self.region(Some(region), "for", false, None);
                    let inner = self.env(Some(env), r);
                    let mut row = Sym::new(SymKind::Value, name, r, self.line);
                    row.row_of = Some((xs, env));
                    let s = self.new_sym(row);
                    self.envs[inner].vars.insert(name.clone(), s);
                    // RG-2b: the row's index is an equation the row reads; nothing writes it
                    if let Some(i) = index {
                        let ix = self.new_sym(Sym::new(SymKind::Value, i, r, self.line));
                        self.envs[inner].vars.insert(i.clone(), ix);
                    }
                    self.block(decls, body, inner, Ctx::reactive());
                }
                MarkupKind::Loading { on, fallback, decls, body } => {
                    if let Some(on) = on {
                        self.comp("reader", env, None, Some("loading on".into()), |c| c.expr(on, env, Ctx::reactive(), None));
                        self.readers.push(ReaderRec { region, e: on, env, line: self.line });
                    }
                    self.markup(fallback, env, false);
                    let b = self.region(Some(region), "loading", false, None);
                    self.regions[b].provides.insert(HOLD.into());
                    if let Some(on) = on {
                        self.load_ons.push(ReaderRec { region: b, e: on, env, line: self.line });
                    }
                    let be = self.env(Some(env), b);
                    self.block(decls, body, be, Ctx::reactive());
                }
                MarkupKind::Portal { to, decls, body } => {
                    if let Some(to) = to {
                        self.comp("reader", env, None, Some("portal to".into()), |c| c.expr(to, env, Ctx::reactive(), None));
                        self.readers.push(ReaderRec { region, e: to, env, line: self.line });
                    }
                    let b = self.region(Some(region), "portal", false, None);
                    self.regions[b].provides.insert(HOLD.into());
                    let be = self.env(Some(env), b);
                    self.block(decls, body, be, Ctx::reactive());
                    self.later.push(Later::Content { ms: body, env, anc: vec!["body".into()] });
                }
                MarkupKind::Errored { fallback, decls, body, err_name, classes } => {
                    let fe = self.env(Some(env), region);
                    if let Some(n) = err_name {
                        self.set_value(fe, n, self.line);
                    }
                    self.markup(fallback, fe, false);
                    if let Some(cs) = classes {
                        for n in cs {
                            self.err_class(n, env, m.span);
                        }
                    }
                    let b = self.region(Some(region), "errored", false, None);
                    self.regions[b].catches = Some(Catch::of(classes));
                    let be = self.env(Some(env), b);
                    self.block(decls, body, be, Ctx::reactive());
                    // R-f-4a: DEAD_TYPED_BOUNDARY
                    if let Some(cs) = classes.as_ref().filter(|cs| !cs.is_empty() && !cs.iter().any(|c| c == "Panic") && decls.is_empty()) {
                        if let Some(inner) = covering_catch_all(body, &self.lines) {
                            if let Some(l) = m.line(&self.lines) {
                                self.set_line(l as i64);
                            }
                            self.at = self.name_in(m.span, &cs[0]); // its first class, `fallback(e: NotFound)`
                            let at = if inner > 0 { format!(" (line {inner})") } else { String::new() };
                            self.err("DEAD_TYPED_BOUNDARY", "R-f-4a", format!("errored fallback(e: {}) can show nothing: the catch-all boundary inside it{at} takes every failure of its content first, and its fallback cannot fail — put the typed boundary inside the catch-all, or give the catch-all the classes it is for", cs.join(" | ")));
                        }
                    }
                }
            }
        }
    }

    // ---- SV-7d: the content model across templates ----
    /// What a component contributes where it is applied: from its signature, or its body.
    fn shape(&mut self, c: SId) -> Shape {
        if let Some(r) = self.syms[c].comp_region {
            if let Some(sig) = &self.regions[r].sig {
                return sig.shape.clone().unwrap_or_default();
            }
        }
        if let Some(s) = self.shapes.get(&c) {
            return s.clone().unwrap_or_default();
        }
        if let (Some(m), Some(cenv)) = (self.syms[c].wraps, self.syms[c].comp_env) {
            // MO-11j: a wrapper's view is the made component, applied at its root
            let tag = self.syms[m].name.clone();
            self.shapes.insert(c, None);
            let mut sh = Shape::default();
            let mut roots: IndexSet<String> = IndexSet::new();
            self.shape_app(&tag, &[], &[], &[], cenv, &[], false, &mut sh, &mut roots);
            sh.roots = roots.into_iter().collect();
            self.shapes.insert(c, Some(sh.clone()));
            return sh;
        }
        let (Some(d), Some(cenv)) = (self.syms[c].comp, self.syms[c].comp_env) else { return Shape::default() };
        let Decl::Component { view, props, props_type, decls, tparams, kids_value, .. } = d else { return Shape::default() };
        if self.view_placed.insert(c) {
            // RG-4c: a view is placed where it is shown, under whatever name, and where the component it is given on to shows it
            let skip: Vec<String> = self.shown_by(c).keys().cloned().collect();
            let vu = view_uses(props, props_type.as_deref(), tparams.as_deref(), decls, view, &self.opts.types, &skip, &|_, _| None, &|n| self.lookup(cenv, n).and_then(|s| self.syms[s].ctx.as_ref()).is_some_and(|i| i.view.is_some()), *kids_value, &self.lines);
            self.view_places.extend(vu.at);
            self.view_only.extend(vu.only);
            self.view_carried.insert(c, vu.carried);
        }
        self.shapes.insert(c, None);
        let mut sh = Shape::default();
        let mut roots: IndexSet<String> = IndexSet::new();
        // RG-4c: a view of this component provided to a context: shown wherever that context is, beneath
        let saved = (std::mem::take(&mut self.sh_carried), std::mem::take(&mut self.sh_depth));
        let walked = std::mem::take(&mut self.sh_walked);
        for (name, fs) in self.view_carried.get(&c).cloned().unwrap_or_default() {
            let Some(key) = self.lookup(cenv, &name).and_then(|s| self.syms[s].ctx.as_ref()).map(|i| i.key.clone()) else { continue };
            for f in fs {
                put_at(&mut sh, &f, vec![format!("{USE}{key}")]);
                self.sh_carried.push(Carrier { key: key.clone(), own: Some(f), content: None, text: false });
            }
        }
        for (key, cs, f, _) in self.carried_fns.clone() {
            if cs == c {
                put_at(&mut sh, &f, vec![format!("{USE}{key}")]);
                self.sh_carried.push(Carrier { key, own: Some(f), content: None, text: false });
            }
        }
        self.shape_walk(view, &[], false, cenv, &mut sh, &mut roots);
        (self.sh_carried, self.sh_depth) = saved;
        self.sh_walked = walked;
        sh.roots = roots.into_iter().collect();
        self.shapes.insert(c, Some(sh.clone()));
        sh
    }
    fn shape_walk(&mut self, ms: &'a [Markup], anc: &[String], scoped: bool, env: EId, sh: &mut Shape, roots: &mut IndexSet<String>) {
        for m in ms {
            match &m.kind {
                MarkupKind::Text(_) => {
                    if anc.is_empty() {
                        roots.insert("#text".into());
                    }
                }
                MarkupKind::Read(e) => {
                    if let Some(fs) = self.view_places.get(&(m.id())) {
                        for f in fs {
                            if f == "children" {
                                sh.children_at.push(anc.to_vec());
                            } else {
                                sh.views_at.entry(f.clone()).or_default().push(anc.to_vec());
                            }
                        }
                    } else if self.reads_children(e, env) {
                        sh.children_at.push(anc.to_vec());
                    } else if let Some((key, dflt)) = self.view_shown(e, env) {
                        self.shape_shown(&key, anc, scoped, dflt, sh, roots);
                    } else if anc.is_empty() && self.shows_text(m, e, env) {
                        roots.insert("#text".into()); // a value shown is its text
                    }
                }
                MarkupKind::El { tag, attrs, children } => {
                    if tag.is_empty() {
                        self.shape_walk(children, anc, scoped, env, sh, roots);
                        continue;
                    }
                    if is_upper_tag(tag) {
                        self.cur_el = Some(m.id());
                        self.shape_app(tag, attrs, children, &[], env, anc, scoped, sh, roots);
                        continue;
                    }
                    if let Some((_, f)) = self.shows(tag, env) {
                        if f == "children" {
                            sh.children_at.push(anc.to_vec());
                        } else {
                            sh.views_at.entry(f).or_default().push(anc.to_vec());
                        }
                        continue;
                    }
                    if let Some(u) = crate::modules::used_in(tag) {
                        if let Some(key) = self.lookup(env, u).and_then(|s| self.syms[s].ctx.as_ref()).filter(|i| i.view.is_some()).map(|i| i.key.clone()) {
                            self.shape_shown(&key, anc, scoped, false, sh, roots);
                        }
                        continue;
                    }
                    if anc.is_empty() {
                        roots.insert(tag.clone());
                    }
                    if P_CLOSERS.contains(tag.as_str()) && !scoped {
                        sh.closes_p = true;
                    }
                    if tag == "a" {
                        sh.a = true;
                    }
                    if tag == "form" {
                        sh.form = true;
                    }
                    let mut a2 = anc.to_vec();
                    a2.push(tag.clone());
                    self.shape_walk(children, &a2, scoped || P_SCOPE.contains(tag.as_str()), env, sh, roots);
                }
                MarkupKind::Mif { t, f, .. } => {
                    self.shape_walk(t, anc, scoped, env, sh, roots);
                    self.shape_walk(f, anc, scoped, env, sh, roots);
                }
                MarkupKind::Mfor { body, .. } | MarkupKind::Mview { body, .. } => self.shape_walk(body, anc, scoped, env, sh, roots),
                MarkupKind::Loading { fallback, body, .. } | MarkupKind::Errored { fallback, body, .. } => {
                    self.shape_walk(fallback, anc, scoped, env, sh, roots);
                    self.shape_walk(body, anc, scoped, env, sh, roots);
                }
                MarkupKind::Portal { body, .. } => self.shape_links(body, &["body".to_string()], env, sh, roots),
                _ => {}
            }
        }
    }
    /// MO-10f: each component's prop interfaces, found before any view is walked.
    fn prop_interfaces(&mut self, decls: &'a [Decl], env: EId) {
        for d in decls {
            let Decl::Component { name, props_type: Some(t), .. } = d else { continue };
            let Some(r) = self.lookup(env, name).and_then(|s| self.syms[s].comp_region) else { continue };
            let held: Vec<(String, bool, Vec<String>)> = field_rows(t).1.into_iter().filter(|h| h.0.contains('.')).collect();
            if !held.is_empty() {
                self.prop_held.insert(r, held);
            }
        }
    }
    /// SV-7d: a read that shows a value, which is its text: not a view the component was given (under whatever name), nor
    /// one a context holds, nor a field of the props or of a view's parameter that is declared a view or whose type is
    /// not read. `ref/src/check.ts` `showsText`.
    fn shows_text(&mut self, m: &Markup, e: &Expr, env: EId) -> bool {
        let env = self.read_env.get(&(m.id())).copied().unwrap_or(env);
        self.ensure_places(env);
        if self.view_places.contains_key(&(m.id())) || self.reads_children(e, env) || self.view_shown(e, env).is_some() {
            return false;
        }
        // L7 (2026-11-26): a call of JavaScript its declaration says answers a view is no text, as a JS component is not
        if let ExprKind::Call { f, .. } = &e.k {
            if let ExprKind::Id(n) = &f.k {
                if let Some(s) = self.lookup(env, n) {
                    if self.syms[s].kind == SymKind::Import && self.syms[s].ret_io.as_deref().is_some_and(|t| crate::parse::is_view_type(t.js_trim())) {
                        return false;
                    }
                }
            }
        }
        let (root, field) = match &e.k {
            ExprKind::Member { o, p, .. } => match &o.k {
                ExprKind::Id(n) => (n.as_str(), Some(p.as_str())),
                _ => return true,
            },
            ExprKind::Id(n) => (n.as_str(), None),
            _ => return true,
        };
        let Some(ps) = self.lookup(env, root).filter(|&s| self.syms[s].kind == SymKind::Props) else { return true };
        let Some(field) = field else { return false };
        if let Some((c, view)) = self.syms[ps].view_of.clone() {
            let t = self.shown_by(c).get(&view).and_then(|v| v.param.clone());
            return takes_view(t.as_deref(), &self.opts.types, field, None) == Some(false);
        }
        match self.comp_syms.get(&self.syms[ps].region).and_then(|&c| self.syms[c].comp) {
            Some(Decl::Component { props_type, tparams, .. }) => takes_view(props_type.as_deref(), &self.opts.types, field, tparams.as_deref()) == Some(false),
            _ => false,
        }
    }
    fn reads_children(&self, e: &Expr, env: EId) -> bool {
        match &e.k {
            ExprKind::Member { o, p, .. } if p == "children" => match &o.k {
                ExprKind::Id(n) => self.lookup(env, n).is_some_and(|s| self.syms[s].kind == SymKind::Props),
                _ => false,
            },
            _ => false,
        }
    }
    /// SV-7d: every element, text and component root of a view against the elements open above it.
    /// MO-11c: the components passed to a JS component's `Component` props (by attribute index) — each checked as applied,
    /// with no arguments, among the application's children (DV-24).
    fn component_values(&self, tag: &str, attrs: &'a [Attr], env: EId) -> Vec<(Option<usize>, VTree, NodeId)> {
        let Some(sig) = self.lookup(env, tag).and_then(|s| self.syms[s].comp_region).and_then(|r| self.regions[r].sig.as_ref()) else { return vec![] };
        // MO-11t: and the components given by name to its props typed `View`, each applied there with no arguments
        let views = self.lookup(env, tag).and_then(|s| self.syms[s].comp_region).and_then(|r| self.view_props.get(&r));
        let is_comp = |e: &Expr| matches!(&e.k, ExprKind::Id(n) if is_upper_tag(n) && self.lookup(env, n).is_some_and(|s| self.syms[s].kind == SymKind::Comp));
        let mut out = vec![];
        for (i, a) in attrs.iter().enumerate() {
            let prop = sig.props.get(&a.name);
            if (prop.is_some_and(|p| p.component) || views.is_some_and(|v| v.contains(&a.name))) && is_comp(&a.e) {
                if let ExprKind::Id(n) = &a.e.k {
                    out.push((Some(i), VTree { tag: n.clone(), at: 0, sp: a.e.span, kids: vec![] }, a.e.id()));
                }
                continue;
            }
            // MO-11c (2026-11-24): a prop whose type holds a `Component` in a record or an array (`builtins={{ Heading }}`,
            // `tabs={[First, Second]}`) — each component in the literal is a value there, applied as a direct one is
            if !prop.is_some_and(|p| p.components) {
                continue;
            }
            // MO-11c (2026-11-25): … or the name of an equation bound to such a literal, read as the literal
            if let Some(t) = self.named_lit_at(&a.e, env) {
                for (at, n) in &self.named_lits[&t].ids {
                    out.push((None, VTree { tag: n.clone(), at: 0, sp: a.e.span, kids: vec![] }, *at));
                }
                continue;
            }
            if !matches!(a.e.k, ExprKind::Rec(_) | ExprKind::Arr(_)) {
                continue;
            }
            fn walk(e: &Expr, is_comp: &dyn Fn(&Expr) -> bool, out: &mut Vec<(Option<usize>, VTree, NodeId)>) {
                match &e.k {
                    ExprKind::Id(n) if is_comp(e) => out.push((None, VTree { tag: n.clone(), at: 0, sp: e.span, kids: vec![] }, e.id())),
                    ExprKind::Rec(fields) => {
                        for f in fields {
                            if let Field::Kv { v, .. } = f {
                                walk(v, is_comp, out);
                            }
                        }
                    }
                    ExprKind::Arr(items) => {
                        for x in items {
                            if !matches!(x.k, ExprKind::Spread(_)) {
                                walk(x, is_comp, out);
                            }
                        }
                    }
                    _ => {}
                }
            }
            walk(&a.e, &is_comp, &mut out);
        }
        out
    }
    /// MO-11s: components given to a JS fn that says nothing of where it renders them (no factory, or no declaration
    /// at all) — as values in its arguments, their record and array literals and
    /// the JS calls among them — are checked as the most cautious placement allows: applied under a root of their own, at
    /// any time, so nothing above the call (errored, loading, provide) is credited to them.
    fn unplaced(&mut self, call: &'a Expr, args: &'a [Expr], env: EId, f: Option<SId>) {
        let mut out = self.given(args, env, true);
        // MO-14h: a component the host's view places is rendered where the view says (MO-14d). The fn's row says beneath
        // an application of H; where the declaration says the host renders through H, the view says where beneath it —
        // the component is checked there, in the host's view, and not side by side with the others here
        if let Some((key, _, _)) = f.and_then(|f| self.syms[f].renders_in.as_ref()) {
            if self.opts.under.contains(key) {
                out.retain(|(n, _)| !self.lookup(env, n).and_then(|s| self.syms[s].comp_region).and_then(|r| self.regions[r].key.as_ref()).is_some_and(|k| self.opts.placed.contains(k)));
            }
        }
        if out.is_empty() {
            return;
        }
        let line = self.line as usize;
        let Some((key, name, credit)) = f.and_then(|f| self.syms[f].renders_in.clone()) else {
            let r = self.region(None, "root", false, None);
            // MO-6g (ref/mutants M1): where a stand-in renders what it is given is not known — nothing escapes that root
            self.regions[r].opaque = f.is_some_and(|f| self.made_of_standin(f, 0));
            let at = self.env(Some(env), r);
            // spec/99: each value is applied on its name in the call (its line)
            for (n, sp) in out {
                self.apply_tree(&VTree { tag: n, at: 0, sp, kids: vec![] }, Some(line), None, at);
            }
            self.set_line(line as i64);
            return;
        };
        // MO-11u: `renders(H)` — the components are rendered later, beneath an application of H. They are applied under a
        // root that stands for H's children; what they let out of it is judged at every application of H in the program
        let root = self.region(None, "root", true, Some(name.clone()));
        let at = self.env(Some(env), root);
        for (n, sp) in out {
            self.apply_tree(&VTree { tag: n, at: 0, sp, kids: vec![] }, Some(line), None, at);
        }
        self.set_line(line as i64);
        let fname = self.syms[f.unwrap()].name.clone();
        let place = self.place(call.span); // spec/99: a renders(H) call's finding is the call's
        self.hosted_calls.push((key, name, fname, root, line as i64, credit, place));
    }
    /// MO-11u: an application of a component a fn `renders(…)` beneath — its children's region is where that fn's
    /// components render
    fn note_host_site(&mut self, cr: RId, kids: RId) {
        if let Some(k) = self.regions[cr].host_key.clone() {
            self.host_sites.push((k, cr, kids));
        }
    }
    /// MO-11s: a JS fn with no word for where it renders what it is given
    fn unplaced_fn(&self, s: SId) -> bool {
        let y = &self.syms[s];
        (y.kind == SymKind::Import || (y.kind == SymKind::Fn && y.foreign.is_some())) && y.foreign != Some(FShape::Comp)
    }
    /// MO-11r: the components among a call's arguments, each a value there — anywhere inside their record and array
    /// literals, and the arguments of the JS calls among them: for a factory (MO-11f) those that hand on what they are
    /// given (MO-11g); for a fn that renders them itself (MO-11s, MO-11u) any, but a component a call inside has taken.
    fn given(&mut self, args: &'a [Expr], env: EId, any: bool) -> Vec<(String, Span)> {
        fn walk<'a>(c: &mut Checker<'a>, e: &'a Expr, env: EId, any: bool, out: &mut Vec<(String, Span)>) {
            match &e.k {
                ExprKind::Id(n) => {
                    // a value is applied by its tag, so it is capitalised as one
                    if is_upper_tag(n) && c.lookup(env, n).is_some_and(|t| c.syms[t].kind == SymKind::Comp) && !(any && c.value_ids.contains(&(e.id()))) {
                        c.value_ids.insert(e.id());
                        out.push((n.clone(), e.span));
                    }
                }
                ExprKind::Rec(fields) => fields.iter().for_each(|f| {
                    if let Field::Kv { v, .. } = f {
                        walk(c, v, env, any, out)
                    }
                }),
                ExprKind::Arr(items) => items.iter().filter(|x| !matches!(x.k, ExprKind::Spread(_))).for_each(|x| walk(c, x, env, any, out)),
                ExprKind::Call { f, args, .. } => {
                    if let ExprKind::Id(g) = &f.k {
                        let on = |y: &Sym| if any { y.kind == SymKind::Import || (y.kind == SymKind::Fn && y.foreign.is_some()) } else { y.kind == SymKind::Import && y.pure_fn };
                        if c.lookup(env, g).is_some_and(|t| on(&c.syms[t])) {
                            args.iter().for_each(|a| walk(c, a, env, any, out));
                        }
                    }
                }
                _ => {}
            }
        }
        let mut out = vec![];
        args.iter().for_each(|a| walk(self, a, env, any, &mut out));
        out
    }
    /// MO-11f: the components in a factory call's arguments — anywhere inside its record and array literals, and the
    /// arguments of JS calls among them (MO-11g).
    fn factory_values(&mut self, s: SId) -> Vec<String> {
        if let Some(v) = self.factory_values.get(&s) {
            return v.clone();
        }
        let (args, fenv) = self.syms[s].factory.unwrap();
        let out: Vec<String> = self.given(args, fenv, false).into_iter().map(|(n, _)| n).collect();
        self.factory_values.insert(s, out.clone());
        out
    }
    /// MO-11c: `<C />` for a component value, as `markup` applies a component with no attributes and no children.
    /// `at`: what it is placed on (spec/99 *Where a diagnostic is*).
    fn apply_value(&mut self, tag: &str, line: Option<usize>, at: Span, env: EId) {
        if let Some(l) = line {
            self.set_line(l as i64);
            self.at = at;
        }
        let region = self.reg(env);
        let Some(s) = self.lookup(env, tag) else { return };
        let Some(cr) = self.syms[s].comp_region else { return };
        self.apps.push(AppRec { comp: cr, site: region, line: self.line, at, tag: tag.to_string(), args: vec![], passed: vec![] });
        let kids = self.region(Some(region), "children", false, Some(tag.to_string()));
        self.regions[kids].kids = Some((cr, region));
        self.note_host_site(cr, kids); // MO-11u
        for (f, v) in self.shown_by(s) {
            if !v.mixed && !v.optional {
                self.expects_view(tag, (f != "children").then_some(&f));
            }
        }
        self.apply_factory(s, kids, line, at);
    }
    /// Whether a spread may give that field: a value there is no view, and is shown as one. Where neither the record as it is
    /// written nor a type says it does not, it may. `path`: what of `e` is spread, the last step first.
    fn may_give(&self, e: &Expr, path: &[TStep], f: &str, env: EId, depth: usize) -> bool {
        if depth > 16 {
            return true;
        }
        let of = |x: &Expr, path: &[TStep]| self.may_give(x, path, f, env, depth + 1);
        let typed = |t: String| {
            let t = path.iter().rev().try_fold(t, |t, s| ty_step(&t, s))?;
            Some(ty_fields(&t)?.iter().any(|(k, _)| k == f || k.starts_with('[')))
        };
        let on = |s: TStep| { let mut p = path.to_vec(); p.push(s); p };
        match (&e.k, path) {
            (ExprKind::Rec(fields), []) => return fields.iter().any(|x| match x {
                Field::Spread(v) => of(v, path),
                Field::Kv { key, .. } => key == f,
            }),
            (ExprKind::Rec(fields), [rest @ .., TStep::Field(k)]) => return fields.iter().rev().find_map(|x| match x {
                Field::Spread(_) => Some(true),
                Field::Kv { key, v } => (key == k).then(|| of(v, rest)),
            }).unwrap_or(false),
            (ExprKind::Arr(items), [rest @ .., TStep::Elem]) => return items.iter().any(|x| matches!(x.k, ExprKind::Spread(_)) || of(x, rest)),
            (ExprKind::Omit { e, keys }, []) => return !keys.iter().any(|k| k == f) && of(e, path),
            (ExprKind::If { t, f, .. }, _) => return of(t, path) || of(f, path),
            (ExprKind::Bin { op, l, r }, _) if matches!(op.as_str(), "??" | "||" | "&&") => return of(l, path) || of(r, path),
            (ExprKind::Peek(x) | ExprKind::Latest(x), _) => return of(x, path),
            (ExprKind::Lit(_), _) => return false,
            (ExprKind::Member { o, p, .. }, _) => return of(o, &on(TStep::Field(p.clone()))),
            (ExprKind::Index { o, .. }, _) => return of(o, &on(TStep::Elem)),
            (ExprKind::Id(n), _) => {
                let Some(sy) = self.lookup(env, n).map(|s| &self.syms[s]) else { return true };
                if sy.kind == SymKind::Props {
                    return self.props_ty.get(&sy.region).and_then(|t| typed(crate::modules::expand_type(t, &self.opts.types, 0))).unwrap_or(true);
                }
                if let Some((list, at)) = sy.row_of {
                    return self.may_give(list, &on(TStep::Elem), f, at, depth + 1);
                }
                if let Some((x, at, ty)) = sy.made {
                    return match ty {
                        Some(t) => typed(crate::modules::expand_type(t, &self.opts.types, 0)).unwrap_or(true),
                        None => self.may_give(x, path, f, at, depth + 1),
                    };
                }
            }
            _ => {}
        }
        self.decl_ty(e, env, 0).and_then(typed).unwrap_or(true)
    }
    /// RG-4c
    fn expects_view(&mut self, tag: &str, view: Option<&String>) {
        let (what, it, name) = match view {
            None => ("children", "them", String::new()),
            Some(v) => (v.as_str(), "it", format!("{v} ")),
        };
        self.err("VIEW_FN_EXPECTED", "RG-4c", format!("<{tag}> shows its {what} with what it knows, as one view with one parameter: write {it} as `{{view {name}(s) {{ … }}}}`, `s.x` for what it passes as `x`"));
    }
    /// MO-11f: what a factory was given, applied among the children of its component's application, named where it was called.
    /// `app`: the application's tag — a factory's value is rendered where its component is applied; in a host's view,
    /// applied by no text, on its name in the declaration's tree (spec/99 *Where a diagnostic is*).
    fn apply_factory(&mut self, s: SId, kids: RId, line: Option<usize>, app: Span) {
        let Some((_, fenv)) = self.syms[s].factory else { return };
        if !self.expanding[0].insert(s) {
            return;
        }
        let trees = self.factory_tree(s);
        let fe = self.env(Some(fenv), kids);
        let word = std::mem::replace(&mut self.nesting_word, self.syms[s].nests.as_ref().map(|n| n.0.clone()));
        let place = if self.opts.file.as_deref().is_some_and(|f| f.ends_with(".host.rx")) { None } else { Some(app) };
        for t in &trees {
            self.apply_tree(t, line, place, fe);
        }
        self.nesting_word = word;
        self.expanding[0].remove(&s);
    }
    /// MO-11j: an exported factory's component, summarised as a component whose view applies it — what its values let out
    /// and need from above, and its content shape, are what an importer's `<Router />` gets (MO-3).
    fn export_made(&mut self, made: SId, name: &str, line: i64) {
        let region = self.syms[made].region;
        let w = self.region(Some(region), "component", true, Some(name.to_string()));
        let wenv = self.env(self.root_env, w);
        let mut wrap = Sym::new(SymKind::Comp, name, region, line);
        wrap.comp_region = Some(w);
        wrap.comp_env = Some(wenv);
        wrap.wraps = Some(made);
        let ws = self.new_sym(wrap);
        self.comp_syms.insert(w, ws);
        self.syms[made].exported_as = Some(ws);
        // its view is `<Router />`: the made component applied, with no arguments and no children
        self.apply_value(name, Some(line as usize), Span::NONE, wenv);
    }
    /// MO-11i: `apply_value` for a component value with the values nested in it, applied among its children.
    /// `app`: what the value is placed on — `Some`, that (a factory's application's tag) on `line`; `None`, its own name
    /// where it is given, on that name's line (spec/99 *Where a diagnostic is*).
    fn apply_tree(&mut self, t: &VTree, line: Option<usize>, app: Option<Span>, env: EId) {
        let (pl, at) = match app {
            Some(sp) => (line, sp),
            None if !t.sp.is_none() => (Some(self.lines.of(self.trimmed(t.sp))), t.sp),
            None => (line, Span::NONE),
        };
        if t.kids.is_empty() {
            return self.apply_value(&t.tag, pl, at, env);
        }
        if let Some(l) = pl {
            self.set_line(l as i64);
            self.at = at;
        }
        let region = self.reg(env);
        let Some(s) = self.lookup(env, &t.tag) else { return };
        let Some(cr) = self.syms[s].comp_region else { return };
        self.apps.push(AppRec { comp: cr, site: region, line: self.line, at, tag: t.tag.clone(), args: vec![], passed: vec![] });
        let kids = self.region(Some(region), "children", false, Some(t.tag.clone()));
        self.regions[kids].kids = Some((cr, region));
        self.note_host_site(cr, kids); // MO-11u
        for (f, v) in self.shown_by(s) {
            if !v.mixed && (!v.optional || f == "children") {
                self.expects_view(&t.tag, (f != "children").then_some(&f));
            }
        }
        let kenv = self.env(Some(env), kids);
        if let Some(w) = self.nesting_word.clone() {
            let n = self.nested.entry((t.tag.clone(), self.line)).or_insert((cr, w, t.at, at));
            n.2 = n.2.min(t.at);
        }
        for k in &t.kids {
            self.apply_tree(k, line, app, kenv);
        }
        self.apply_factory(s, kids, pl, at);
    }
    /// MO-11f, MO-11i: what a factory was given, as a tree: each component value, and with `nests(kids in inside)`, a
    /// record's `kids` entries nested under its `inside` component.
    fn factory_tree(&mut self, s: SId) -> Vec<VTree> {
        self.factory_values(s);
        let (args, fenv) = self.syms[s].factory.unwrap();
        let nests = self.syms[s].nests.clone();
        fn walk<'a>(c: &Checker<'a>, e: &'a Expr, fenv: EId, nests: &Option<(String, String)>) -> Vec<VTree> {
            let value = |e: &Expr| -> Option<(String, usize, Span)> {
                match &e.k {
                    ExprKind::Id(n) if c.value_ids.contains(&(e.id())) => Some((n.clone(), e.span.start as usize, e.span)),
                    _ => None,
                }
            };
            if let Some((tag, at, sp)) = value(e) {
                return vec![VTree { tag, at, sp, kids: vec![] }];
            }
            match &e.k {
                ExprKind::Arr(items) => items.iter().filter(|x| !matches!(x.k, ExprKind::Spread(_))).flat_map(|x| walk(c, x, fenv, nests)).collect(),
                ExprKind::Call { f, args, .. } => match &f.k {
                    ExprKind::Id(g) if c.lookup(fenv, g).is_some_and(|t| c.syms[t].kind == SymKind::Import && c.syms[t].pure_fn) => args.iter().flat_map(|a| walk(c, a, fenv, nests)).collect(),
                    _ => vec![],
                },
                ExprKind::Rec(fields) => {
                    let kv = |name: &str| fields.iter().position(|x| matches!(x, Field::Kv { key, .. } if key == name));
                    let (host, kids) = match nests {
                        Some((k, i)) => (kv(i), kv(k)),
                        None => (None, None),
                    };
                    let host_tag = host.and_then(|h| if let Field::Kv { v, .. } = &fields[h] { value(v) } else { None });
                    let Some((tag, at, sp)) = host_tag else {
                        return fields.iter().flat_map(|x| if let Field::Kv { v, .. } = x { walk(c, v, fenv, nests) } else { vec![] }).collect();
                    };
                    let nested = match kids {
                        Some(k) => if let Field::Kv { v, .. } = &fields[k] { walk(c, v, fenv, nests) } else { vec![] },
                        None => vec![],
                    };
                    let mut out = vec![VTree { tag, at, sp, kids: nested }];
                    for (i, x) in fields.iter().enumerate() {
                        if Some(i) == host || Some(i) == kids {
                            continue;
                        }
                        if let Field::Kv { v, .. } = x {
                            out.extend(walk(c, v, fenv, nests));
                        }
                    }
                    out
                }
                _ => vec![],
            }
        }
        args.iter().flat_map(|a| walk(self, a, fenv, &nests)).collect()
    }
    /// SV-7d at a component's application: its roots against the elements open above it, then the children it is given (and
    /// its component values, MO-11c/f) where it places them.
    #[allow(clippy::too_many_arguments)]
    fn content_app(&mut self, tag: &str, attrs: &'a [Attr], children: &'a [Markup], vkids: &[VTree], line: Option<usize>, env: EId, anc: &[String]) {
        if let Some(l) = line {
            self.set_line(l as i64);
        }
        let Some(s) = self.lookup(env, tag) else { return };
        if self.syms[s].kind != SymKind::Comp {
            return;
        }
        let ss = self.shape(s);
        let takes = self.shown_by(s); // RG-4c: a view of another name is where the component shows it
        for r in &ss.roots {
            let what = if r == "#text" { format!("<{}>'s text", tag) } else { format!("<{}>, the root of <{}>,", r, tag) };
            let why = misnested(anc, r);
            self.report_content(anc, what, why);
        }
        let why = misnested_inside(anc, &ss);
        self.report_content(anc, format!("<{}>", tag), why);
        let el = std::mem::take(&mut self.cur_el);
        let cs = self.carriers_of(el, attrs, children, s, &ss, env);
        let kept = self.cc_carried.len();
        self.cc_carried.extend(cs);
        for (k, chains) in &ss.views_at {
            let Some(key) = k.strip_prefix(USE) else { continue };
            for at in chains {
                let a2: Vec<String> = anc.iter().chain(at.iter()).cloned().collect();
                self.shown_check(key, &a2);
            }
        }
        for ch in &ss.children_at {
            if carried_by(ch).is_some() {
                continue;
            }
            let mut a2 = anc.to_vec();
            a2.extend(ch.iter().cloned());
            for x in children.iter().filter(|x| !matches!(&x.kind, MarkupKind::Mview { prop: Some(p), .. } if takes.contains_key(p))) {
                self.content_check(std::slice::from_ref(x), env, &a2);
            }
            for k in vkids {
                self.content_app(&k.tag, &[], &[], &k.kids, line, env, &a2);
            }
            for (_, v, _) in self.component_values(tag, attrs, env) {
                self.content_app(&v.tag, &[], &[], &v.kids, line, env, &a2);
            }
            if let Some((_, fenv)) = self.syms[s].factory {
                if self.expanding[1].insert(s) {
                    for t in self.factory_tree(s) {
                        self.content_app(&t.tag, &[], &[], &t.kids, line, fenv, &a2);
                    }
                    self.expanding[1].remove(&s);
                }
            }
        }
        for x in children.iter() {
            let MarkupKind::Mview { prop: Some(p), .. } = &x.kind else { continue };
            for at in ss.views_at.get(p).filter(|_| takes.contains_key(p)).into_iter().flatten() {
                if carried_by(at).is_some() {
                    continue;
                }
                let mut a2 = anc.to_vec();
                a2.extend(at.iter().cloned());
                self.content_check(std::slice::from_ref(x), env, &a2);
            }
        }
        self.cc_carried.truncate(kept);
    }
    /// SV-7d's summary of a component application inside a view (`shape`): its roots and flags, then its children and
    /// component values where it places them.
    #[allow(clippy::too_many_arguments)]
    fn shape_app(&mut self, tag: &str, attrs: &'a [Attr], children: &'a [Markup], vkids: &[VTree], env: EId, anc: &[String], scoped: bool, sh: &mut Shape, roots: &mut IndexSet<String>) {
        let Some(s) = self.lookup(env, tag) else { return };
        if self.syms[s].kind != SymKind::Comp {
            return;
        }
        let ss = self.shape(s);
        let takes = self.shown_by(s); // RG-4c: a view of another name is where the component shows it
        // MO-14f: the component's children, rendered where it applies the host's own
        // … or, through an `.rx` component that does, where that one places its own
        if self.is_through(s) && self.regions[self.reg(env)].component.is_some() {
            if self.syms[s].comp_region.is_some_and(|r| self.regions[r].js) {
                sh.children_at.push(anc.to_vec());
            } else {
                for at in &ss.children_at {
                    sh.children_at.push(anc.iter().chain(at.iter()).cloned().collect());
                }
            }
        }
        if anc.is_empty() {
            for r in &ss.roots {
                roots.insert(r.clone());
            }
        }
        if ss.closes_p && !scoped {
            sh.closes_p = true;
        }
        if ss.a {
            sh.a = true;
        }
        if ss.form {
            sh.form = true;
        }
        // RG-4c: what this application gives to a context that holds a view: shown wherever that context is, beneath it
        let el = std::mem::take(&mut self.cur_el);
        let cs = self.carriers_of(el, attrs, children, s, &ss, env);
        let kept = self.sh_carried.len();
        self.sh_carried.extend(cs);
        for (k, chains) in &ss.views_at {
            let Some(key) = k.strip_prefix(USE) else { continue };
            for at in chains {
                let a2: Vec<String> = anc.iter().chain(at.iter()).cloned().collect();
                self.shape_shown(key, &a2, scoped || at.iter().any(|t| P_SCOPE.contains(t.as_str())), false, sh, roots);
            }
        }
        for ch in &ss.children_at {
            if carried_by(ch).is_some() {
                continue;
            }
            let mut a2 = anc.to_vec();
            a2.extend(ch.iter().cloned());
            let sc = scoped || ch.iter().any(|t| P_SCOPE.contains(t.as_str()));
            for x in children.iter().filter(|x| !matches!(&x.kind, MarkupKind::Mview { prop: Some(p), .. } if takes.contains_key(p))) {
                self.shape_walk(std::slice::from_ref(x), &a2, sc, env, sh, roots);
            }
            for k in vkids {
                self.shape_app(&k.tag, &[], &[], &k.kids, env, &a2, sc, sh, roots);
            }
            for (_, v, _) in self.component_values(tag, attrs, env) {
                self.shape_app(&v.tag, &[], &[], &v.kids, env, &a2, sc, sh, roots);
            }
            if let Some((_, fenv)) = self.syms[s].factory {
                if self.expanding[2].insert(s) {
                    for t in self.factory_tree(s) {
                        self.shape_app(&t.tag, &[], &[], &t.kids, fenv, &a2, sc, sh, roots);
                    }
                    self.expanding[2].remove(&s);
                }
            }
        }
        for x in children.iter() {
            let MarkupKind::Mview { prop: Some(p), .. } = &x.kind else { continue };
            for at in ss.views_at.get(p).filter(|_| takes.contains_key(p)).into_iter().flatten() {
                if carried_by(at).is_some() {
                    continue;
                }
                let mut a2 = anc.to_vec();
                a2.extend(at.iter().cloned());
                self.shape_walk(std::slice::from_ref(x), &a2, scoped || at.iter().any(|t| P_SCOPE.contains(t.as_str())), env, sh, roots);
            }
        }
        // a view given on as an argument: where that component shows it
        for a in attrs {
            let Some(fs) = self.view_places.get(&(a.id())).cloned() else { continue };
            for f in &fs {
                // … or by a spread, under its own name
                let to = if a.name == "..." { f.as_str() } else { a.name.as_str() };
                if to == "children" && children.iter().any(|x| !matches!(&x.kind, MarkupKind::Text(t) if t.trim().is_empty())) {
                    continue;
                }
                let ats: Vec<Vec<String>> = if to == "children" { ss.children_at.clone() } else { ss.views_at.get(to).cloned().unwrap_or_default() };
                for at in &ats {
                    let a2: Vec<String> = anc.iter().chain(at.iter()).cloned().collect();
                    if f == "children" {
                        sh.children_at.push(a2);
                    } else {
                        sh.views_at.entry(f.clone()).or_default().push(a2);
                    }
                }
            }
        }
        // … or as content, to a component that provides it to a context
        if let Some(fs) = el.and_then(|el| self.view_places.get(&el)).cloned() {
            for f in &fs {
                for at in &ss.children_at {
                    if carried_by(at).is_some() {
                        put_at(sh, f, anc.iter().chain(at.iter()).cloned().collect());
                    }
                }
            }
        }
        self.sh_carried.truncate(kept);
    }
    /// RG-4c: `use item` of a context that holds a view, shown: its key, and whether it has a default.
    fn view_shown(&self, e: &Expr, env: EId) -> Option<(String, bool)> {
        let ExprKind::Use(n) = &e.k else { return None };
        // dflt: it may hold text (its default, or a value it is given)
        self.lookup(env, n).and_then(|s| self.syms[s].ctx.as_ref()).filter(|i| i.view.is_some()).map(|i| (i.key.clone(), i.dflt || self.text_given.contains(&i.key)))
    }
    /// RG-4c: a context that holds a view is shown here. Whatever provides it above this component shows its view at this
    /// place (`use:<key>-at …`); what is given to a provider written around it in this view is shown here: a view of
    /// this component given on is placed here, markup written here is part of this component's tree.
    #[allow(clippy::too_many_arguments)]
    fn shape_shown(&mut self, key: &str, at: &[String], scoped: bool, dflt: bool, sh: &mut Shape, roots: &mut IndexSet<String>) {
        sh.views_at.entry(format!("{USE}{key}")).or_default().push(at.to_vec());
        if dflt && at.is_empty() {
            roots.insert("#text".into()); // its default is a value: text
        }
        let cs: Vec<Carrier<'a>> = self.sh_carried.iter().filter(|c| c.key == key).cloned().collect();
        for c in cs {
            if let Some(f) = &c.own {
                put_at(sh, f, at.to_vec());
            } else if let Some((ms, env)) = &c.content {
                let id = ms.first().map(|m| m.id());
                let d = self.sh_depth.get(&id).copied().unwrap_or(0);
                if d < 2 {
                    // what was placed here once in this state (these ancestors, these providers around, these views under way) is placed
                    let state = format!("{}|{}|{}|{}", carrier_id(&c), at.join(">"), scoped, self.sh_carried.iter().map(|x| format!("{}={}", x.key, carrier_id(x))).collect::<Vec<_>>().join(","));
                    if !self.sh_walked.insert(state) {
                        continue;
                    }
                    self.sh_depth.insert(id, d + 1);
                    let sc = scoped || at.iter().any(|t| P_SCOPE.contains(t.as_str()));
                    for m in ms {
                        if at.iter().any(|t| t == "body") {
                            self.shape_links(std::slice::from_ref(*m), at, *env, sh, roots);
                        } else {
                            self.shape_walk(std::slice::from_ref(*m), at, sc, *env, sh, roots);
                        }
                    }
                    self.sh_depth.insert(id, d);
                }
            } else if c.text && at.is_empty() {
                roots.insert("#text".into());
            }
        }
    }
    /// … in a portal: its body is not at this component's place (nothing of it is in the component's roots or flags), but
    /// a context shown there is shown there: `<Portal><Listbox /></Portal>`.
    fn shape_links(&mut self, ms: &'a [Markup], anc: &[String], env: EId, sh: &mut Shape, roots: &mut IndexSet<String>) {
        for m in ms {
            match &m.kind {
                MarkupKind::Read(e) => {
                    if let Some((key, dflt)) = self.view_shown(e, env) {
                        self.shape_shown(&key, anc, true, dflt, sh, roots);
                    }
                }
                MarkupKind::El { tag, attrs, children } => {
                    if tag.is_empty() {
                        self.shape_links(children, anc, env, sh, roots);
                        continue;
                    }
                    if is_upper_tag(tag) {
                        let Some(s) = self.lookup(env, tag).filter(|s| self.syms[*s].kind == SymKind::Comp) else { continue };
                        let ss = self.shape(s);
                        let takes = self.shown_by(s);
                        let cs = self.carriers_of(Some(m.id()), attrs, children, s, &ss, env);
                        let kept = self.sh_carried.len();
                        self.sh_carried.extend(cs);
                        for (k, chains) in &ss.views_at {
                            let Some(key) = k.strip_prefix(USE) else { continue };
                            for at in chains {
                                let a2: Vec<String> = anc.iter().chain(at.iter()).cloned().collect();
                                self.shape_shown(key, &a2, true, false, sh, roots);
                            }
                        }
                        for ch in &ss.children_at {
                            if carried_by(ch).is_some() {
                                continue;
                            }
                            let a2: Vec<String> = anc.iter().chain(ch.iter()).cloned().collect();
                            for x in children.iter().filter(|x| !matches!(&x.kind, MarkupKind::Mview { prop: Some(p), .. } if takes.contains_key(p))) {
                                self.shape_links(std::slice::from_ref(x), &a2, env, sh, roots);
                            }
                        }
                        for x in children.iter() {
                            let MarkupKind::Mview { prop: Some(p), .. } = &x.kind else { continue };
                            for at in ss.views_at.get(p).filter(|_| takes.contains_key(p)).into_iter().flatten() {
                                if carried_by(at).is_some() {
                                    continue;
                                }
                                let a2: Vec<String> = anc.iter().chain(at.iter()).cloned().collect();
                                self.shape_links(std::slice::from_ref(x), &a2, env, sh, roots);
                            }
                        }
                        self.sh_carried.truncate(kept);
                        continue;
                    }
                    if self.shows(tag, env).is_some() {
                        continue;
                    }
                    if let Some(u) = crate::modules::used_in(tag) {
                        if let Some(key) = self.lookup(env, u).and_then(|s| self.syms[s].ctx.as_ref()).filter(|i| i.view.is_some()).map(|i| i.key.clone()) {
                            self.shape_shown(&key, anc, true, false, sh, roots);
                        }
                        continue;
                    }
                    let mut a2 = anc.to_vec();
                    a2.push(tag.clone());
                    self.shape_links(children, &a2, env, sh, roots);
                }
                MarkupKind::Mif { t, f, .. } => {
                    self.shape_links(t, anc, env, sh, roots);
                    self.shape_links(f, anc, env, sh, roots);
                }
                MarkupKind::Mfor { body, .. } | MarkupKind::Mview { body, .. } => self.shape_links(body, anc, env, sh, roots),
                MarkupKind::Portal { body, .. } => self.shape_links(body, &["body".to_string()], env, sh, roots),
                MarkupKind::Loading { fallback, body, .. } | MarkupKind::Errored { fallback, body, .. } => {
                    self.shape_links(fallback, anc, env, sh, roots);
                    self.shape_links(body, anc, env, sh, roots);
                }
                _ => {}
            }
        }
    }
    /// … and, where a view is checked: markup given to a provider around this place is placed here.
    fn shown_check(&mut self, key: &str, anc: &[String]) {
        let cs: Vec<Carrier<'a>> = self.cc_carried.iter().filter(|c| c.key == key).cloned().collect();
        let quiet = std::mem::take(&mut self.cc_quiet);
        self.shown_check0(cs, anc, quiet as usize);
        self.cc_quiet = quiet;
    }
    fn shown_check0(&mut self, cs: Vec<Carrier<'a>>, anc: &[String], quiet: usize) {
        for c in cs {
            if c.text {
                let why = misnested(anc, "#text");
                self.report_content(anc, "the text a context is given".into(), why);
            } else if let Some((ms, env)) = &c.content {
                let id = ms.first().map(|m| m.id());
                let d = self.cc_depth.get(&id).copied().unwrap_or(0);
                if d < 2 {
                    // what was placed here once, under these ancestors and these providers, is placed: nested providers of
                    // one context, each of whose views shows the context again, were walked once for every path through them
                    let seen = format!("{}|{}|{}|{}", carrier_id(&c), anc.join(">"), self.cc_carried.iter().map(|x| format!("{}={}", x.key, carrier_id(x))).collect::<Vec<_>>().join(","), quiet);
                    if !self.cc_seen.insert(seen) {
                        continue;
                    }
                    let line = self.line;
                    self.cc_depth.insert(id, d + 1);
                    for m in ms {
                        self.content_check(std::slice::from_ref(*m), *env, anc);
                    }
                    self.cc_depth.insert(id, d);
                    self.set_line(line);
                }
            }
        }
    }
    /// The places of the views of the component a scope is in (`view_places`), computed.
    fn ensure_places(&mut self, env: EId) {
        let Some(c) = self.regions[self.reg(env)].component.and_then(|r| self.comp_syms.get(&r).copied()) else { return };
        let (Some(Decl::Component { view, props, props_type, decls, tparams, kids_value, .. }), Some(cenv)) = (self.syms[c].comp, self.syms[c].comp_env) else { return };
        if self.view_placed.insert(c) {
            let skip: Vec<String> = self.shown_by(c).keys().cloned().collect();
            let vu = view_uses(props, props_type.as_deref(), tparams.as_deref(), decls, view, &self.opts.types, &skip, &|_, _| None, &|n| self.lookup(cenv, n).and_then(|s| self.syms[s].ctx.as_ref()).is_some_and(|i| i.view.is_some()), *kids_value, &self.lines);
            self.view_places.extend(vu.at);
            self.view_only.extend(vu.only);
            self.view_carried.insert(c, vu.carried);
        }
    }
    /// RG-4c: what an application gives to the props its component provides to a context that holds a view (the
    /// component's shape says `f-at … use:<key>`): each is shown wherever that context is shown beneath. `own`: a view of
    /// the component being walked, given on (`view_places`); `content`: markup written here; `text`: a value.
    fn carriers_of(&mut self, el: Option<NodeId>, attrs: &'a [Attr], children: &'a [Markup], s: SId, ss: &Shape, env: EId) -> Vec<Carrier<'a>> {
        let mut todo: Vec<(String, String)> = vec![];
        for ch in &ss.children_at {
            if let Some(k) = carried_by(ch) {
                todo.push(("children".into(), k.to_string()));
            }
        }
        for (f, chains) in &ss.views_at {
            if f.starts_with(USE) {
                continue;
            }
            for ch in chains {
                if let Some(k) = carried_by(ch) {
                    todo.push((f.clone(), k.to_string()));
                }
            }
        }
        if todo.is_empty() {
            return vec![];
        }
        self.ensure_places(env);
        let takes = self.shown_by(s);
        let mut out: Vec<Carrier<'a>> = vec![];
        for (f, key) in todo {
            let own = |g: &str| Carrier { key: key.clone(), own: Some(g.to_string()), content: None, text: false };
            let given = |fs: Option<&Vec<String>>, out: &mut Vec<Carrier<'a>>| -> bool {
                for g in fs.into_iter().flatten() {
                    out.push(own(g));
                }
                fs.is_some_and(|v| !v.is_empty())
            };
            if f == "children" {
                let content: Vec<&'a Markup> = children.iter().filter(|x| !matches!(&x.kind, MarkupKind::Mview { prop: Some(p), .. } if takes.contains_key(p)) && !matches!(&x.kind, MarkupKind::Text(t) if js_trim(t).is_empty())).collect();
                if !content.is_empty() {
                    if !given(el.and_then(|el| self.view_places.get(&el)), &mut out) {
                        out.push(Carrier { key: key.clone(), own: None, content: Some((content, env)), text: false });
                    }
                    continue;
                }
            } else {
                if let Some(x) = children.iter().find(|x| matches!(&x.kind, MarkupKind::Mview { prop: Some(p), .. } if *p == f && takes.contains_key(p))) {
                    out.push(Carrier { key: key.clone(), own: None, content: Some((vec![x], env)), text: false });
                    continue;
                }
                if let Some(a) = attrs.iter().rev().find(|a| a.name == f || a.name == "...").filter(|a| a.name == f) {
                    if !given(self.view_places.get(&(a.id())), &mut out) {
                        out.push(Carrier { key: key.clone(), own: None, content: None, text: true });
                    }
                    continue;
                }
            }
            // a spread gives it on under its own name
            for a in attrs {
                if a.name == "..." && self.view_places.get(&(a.id())).is_some_and(|fs| fs.iter().any(|x| *x == f)) {
                    out.push(own(&f));
                }
            }
        }
        out
    }
    fn content_check(&mut self, ms: &'a [Markup], env: EId, anc: &[String]) {
        let cc0 = self.cc_at;
        for m in ms {
            if let Some(l) = m.line(&self.lines) {
                self.set_line(l as i64);
                self.at = self.tag_at(m);
            }
            // (markup a factory's tree makes has no place: what it holds is placed where the factory's view is applied)
            if !m.span.is_none() {
                self.cc_at = self.tag_at(m);
            }
            match &m.kind {
                MarkupKind::Text(s) => {
                    if !js_trim(s).is_empty() {
                        let why = misnested(anc, "#text");
                        self.report_content(anc, "text".into(), why);
                    }
                }
                // RG-4c: a context that holds a view, shown: what is given to a provider around this place
                MarkupKind::Read(e) => {
                    if let Some((key, dflt)) = self.view_shown(e, env) {
                        if dflt {
                            let ExprKind::Use(n) = &e.k else { unreachable!() };
                            let why = misnested(anc, "#text");
                            self.report_content(anc, format!("the text {n} may hold (its default, or a value it is given)"), why);
                        }
                        self.shown_check(&key, anc);
                    } else if self.shows_text(m, e, env) {
                        let why = misnested(anc, "#text");
                        self.report_content(anc, "the text of the value shown here, `{…}`,".into(), why);
                    }
                }
                MarkupKind::El { tag, attrs, children } => {
                    if tag.is_empty() {
                        self.content_check(children, env, anc);
                        continue;
                    }
                    if is_upper_tag(tag) {
                        self.cur_el = Some(m.id());
                        self.content_app(tag, attrs, children, &[], m.line(&self.lines), env, anc);
                        continue;
                    }
                    if self.shows(tag, env).is_some() {
                        continue;
                    }
                    if let Some(u) = crate::modules::used_in(tag) {
                        if let Some(key) = self.lookup(env, u).and_then(|s| self.syms[s].ctx.as_ref()).filter(|i| i.view.is_some()).map(|i| i.key.clone()) {
                            self.shown_check(&key, anc);
                        }
                        continue;
                    }
                    let why = misnested(anc, tag);
                    self.report_content(anc, format!("<{}>", tag), why);
                    let mut a2 = anc.to_vec();
                    a2.push(tag.clone());
                    self.content_check(children, env, &a2);
                }
                MarkupKind::Mif { t, f, .. } => {
                    self.content_check(t, env, anc);
                    self.content_check(f, env, anc);
                }
                // RG-4c: its own check is made once, apart (RG-8); here, only what a context shows in it of what is given around this place
                MarkupKind::Portal { body, .. } => {
                    if !self.cc_carried.is_empty() {
                        self.cc_quiet += 1;
                        self.content_check(body, env, &["body".to_string()]);
                        self.cc_quiet -= 1;
                    }
                }
                MarkupKind::Mfor { body, .. } | MarkupKind::Mview { body, .. } => self.content_check(body, env, anc),
                MarkupKind::Loading { fallback, body, .. } | MarkupKind::Errored { fallback, body, .. } => {
                    self.content_check(fallback, env, anc);
                    self.content_check(body, env, anc);
                }
                _ => {}
            }
        }
        self.cc_at = cc0;
    }
    fn report_content(&mut self, anc: &[String], what: String, why: Option<String>) {
        if self.cc_quiet > 0 {
            return;
        }
        if let Some(why) = why {
            let at = self.cc_at;
            self.err_on(at, "CONTENT_MODEL", "SV-7d", format!("{} inside <{}>: the browser's HTML parser {}, so the served page is not the tree the client builds", what, anc.last().map(|s| s.as_str()).unwrap_or("undefined"), why));
        }
    }

    // ---- R-8: a handler's snapshot of a value that may be absent or failing ----
    /// R-8: every element handler's snapshot reads of an equation that can have no value yet (a first load with no `-> v`)
    /// or can fail, unless handled (`-> v`; a `try` or `catch` for the failure) or covered (the element's `disabled` reads
    /// it, or the element sits in a `loading` / `errored` region whose content reads it).
    fn snapshot_guards(&mut self) {
        let mut hs: Vec<(&'a [Attr], &'a Expr, EId, RId, i64, String, Option<RId>)> = self.handlers.iter().map(|h| (h.attrs, h.h, h.env, h.region, h.line, h.what.clone(), None)).collect();
        hs.extend(self.comp_handlers.iter().map(|h| (h.attrs, h.h, h.env, h.region, h.line, h.what.clone(), h.comp)));
        let mut absent_memo: HashMap<SId, bool> = HashMap::new();
        let mut done = IdSet::default();
        // values that can be absent or fail: what a value another reads takes its absence or failure from
        let risky: Vec<SId> = (0..self.syms.len()).filter(|&t| matches!(self.syms[t].kind, SymKind::Eq | SymKind::Source)).collect();
        let risky: Vec<SId> = risky.into_iter().filter(|&t| self.absent(t, &mut HashMap::new(), &mut HashSet::new()) || (self.syms[t].fails_t.is_some() && !self.sym_fails_none(t))).collect();
        self.snap_failing = None;
        for (attrs, h, env, region, line, what, comp) in hs {
            if !done.insert(h.id()) {
                continue;
            }
            if comp.is_none() {
                self.prop_snapshot_guards(attrs, h, env, region, line, &what);
            }
            self.held_snapshot_guards(attrs, h, env, region, line, &what);
            let mut locals: HashSet<String> = HashSet::new();
            let mut reads: Vec<(String, bool)> = vec![];
            snapshot_reads(Node::E(h), false, &mut locals, &mut reads);
            let mut seen: HashSet<SId> = HashSet::new();
            for (n, caught) in reads {
                if locals.contains(&n) {
                    continue;
                }
                let Some(s) = self.lookup(env, &n) else { continue };
                if !matches!(self.syms[s].kind, SymKind::Eq | SymKind::Source) || seen.contains(&s) {
                    continue;
                }
                let absent = self.absent(s, &mut absent_memo, &mut HashSet::new());
                let failing = !caught && self.syms[s].fails_t.is_some() && !self.sym_fails_none(s);
                if !absent && !failing {
                    continue;
                }
                seen.insert(s);
                // a `disabled` that reads `s` covers the handler; for a failure it must read the value, since
                // `pending? s` of a failed `s` is false and leaves the element enabled
                // a callback prop is covered as well when the element hands the component the value by another prop
                // (the child shows it, and guards its own click)
                // (the child shows it, and guards its own click): the value, or a value it takes its failure from
                let from: Vec<SId> = if comp.is_some() { self.syms[s].expr.map(|(te, tenv)| risky.iter().copied().filter(|&u| u != s && self.depends_in(te, tenv, u, &mut HashSet::new(), false)).collect()).unwrap_or_default() } else { vec![] };
                let site_args: Vec<(String, &'a Expr, EId)> = attrs.iter().filter(|a| !is_handler(&a.name)).map(|a| (field_of(&a.name), &a.e, env)).collect();
                let disabled_by = |probes: bool| attrs.iter().any(|a| (a.name == "disabled" && self.sure_depends(&a.e, env, s, probes)) || (comp.is_some_and(|g| !is_handler(&a.name) && self.child_shows(g, &field_of(&a.name), probes, &site_args)) && (self.depends_in(&a.e, env, s, &mut HashSet::new(), probes) || from.iter().any(|&u| self.depends_in(&a.e, env, u, &mut HashSet::new(), probes)))));
                let mut need_hold = absent && !disabled_by(true) && !self.region_reads(region, s, |r| r.provides.contains(HOLD));
                let mut need_catch = failing && !disabled_by(false) && !self.region_reads_in(region, s, |r| r.catches.is_some(), false);
                if need_hold {
                    need_hold = !self.component_covered(region, s, true, |q| !esc_p(q, HOLD));
                }
                if need_catch {
                    let cls = self.sym_fails(s).cls;
                    need_catch = !self.component_covered(region, s, false, |q| cls.iter().all(|c| !esc_f(q, c)));
                }
                if !need_hold && !need_catch {
                    continue;
                }
                let why = match (need_hold, need_catch) {
                    (true, true) => "can have no value yet (a first load) and can fail",
                    (true, false) => "can have no value yet (a first load)",
                    _ => "can fail",
                };
                self.set_line(line);
                self.at = h.span;
                self.err(
                    "UNGUARDED_SNAPSHOT",
                    "R-8",
                    format!(
                        "{} reads {} as a snapshot, and {} {}: the click then {} — move the element inside a `loading` / `errored` region whose content reads {} (with `disabled={{pending? {}}}` for a new question){}",
                        what,
                        n,
                        n,
                        why,
                        if need_hold { "sees no value" } else { "throws its error" },
                        n,
                        n,
                        if need_catch { format!(", or read it inside `try {{ … }} catch (e) {{ … }}`") } else { String::new() }
                    ),
                );
            }
        }
    }

    /// R-8 over a JS result (2026-11-29; the second review's N8): a handler that reads, as a snapshot, a field of a declared
    /// result that waits or fails where it is read (MO-10m), or a `ref` part that does (MO-10l) — `todos.data` in a click
    /// — is held to what a snapshot of an awaited equation is: handled (a `try` or a `catch` for the failure), or covered
    /// (the element's `disabled` reads the field, or the element sits in a `loading` / `errored` region whose content reads
    /// it, in the component or above every place it is applied). It was accepted with neither.
    fn held_snapshot_guards(&mut self, attrs: &'a [Attr], h: &'a Expr, env: EId, region: RId, line: i64, what: &str) {
        let mut locals: HashSet<String> = HashSet::new();
        let mut reads: Vec<(String, String, bool)> = vec![];
        prop_snapshot_reads(Node::E(h), false, &mut locals, &mut reads);
        let mut seen: HashSet<(String, String)> = HashSet::new();
        for (root, f, caught) in reads {
            if locals.contains(&root) || !seen.insert((root.clone(), f.clone())) {
                continue;
            }
            let Some(s) = self.lookup(env, &root) else { continue };
            if self.syms[s].foreign.is_none() {
                continue;
            }
            let Some((_, holds, fails)) = self.syms[s].held.iter().find(|x| x.0 == f).cloned() else { continue };
            let failing = !caught && !fails.is_empty();
            if !holds && !failing {
                continue;
            }
            let disabled = attrs.iter().any(|a| a.name == "disabled" && reads_member_sure(&a.e, &root, &f, None));
            // the regions around the element, up to its component's root, whose content reads the field
            let around = |c: &Self, kind: &dyn Fn(&Region) -> bool| -> bool {
                let mut cur = Some(region);
                while let Some(r) = cur {
                    if kind(&c.regions[r]) && c.readers.iter().any(|rd| c.inside(rd.region, r) && c.depends_member_sure(rd.e, rd.env, &root, &f, None)) {
                        return true;
                    }
                    if c.regions[r].is_component_root {
                        break;
                    }
                    cur = c.regions[r].parent;
                }
                false
            };
            let mut need_hold = holds && !disabled && !around(self, &|r| r.provides.contains(HOLD));
            let mut need_catch = failing && !disabled && !around(self, &|r| r.catches.is_some());
            // …or the component's own content reads the field outside any such region of its own, and every place the
            // component is applied is inside one
            if need_hold || need_catch {
                if let Some(c) = self.regions[region].component {
                    let own: Vec<RId> = self.readers.iter().filter(|rd| self.regions[rd.region].component == Some(c) && self.depends_member_sure(rd.e, rd.env, &root, &f, None)).map(|rd| rd.region).collect();
                    if need_hold {
                        let held = |q: &[Step]| !esc_p(q, HOLD);
                        need_hold = !(own.iter().any(|&r| self.routes(r).iter().any(|q| !held(q))) && self.sites_held(c, held, &mut HashSet::new()));
                    }
                    if need_catch {
                        let held = |q: &[Step]| fails.iter().all(|cl| !esc_f(q, cl));
                        need_catch = !(own.iter().any(|&r| self.routes(r).iter().any(|q| !held(q))) && self.sites_held(c, held, &mut HashSet::new()));
                    }
                }
            }
            if !need_hold && !need_catch {
                continue;
            }
            let why = match (need_hold, need_catch) {
                (true, true) => "can have no value yet (a first load) and can fail",
                (true, false) => "can have no value yet (a first load)",
                _ => "can fail",
            };
            self.set_line(line);
            self.at = h.span;
            self.err(
                "UNGUARDED_SNAPSHOT",
                "R-8",
                format!(
                    "{what} reads {root}.{f} as a snapshot, and {root}.{f} {why} (its declaration says so of the field, 09 MO-10m, MO-10l): the click then {} — move the element inside a `loading` / `errored` region whose content reads {root}.{f}{}",
                    if need_hold { "sees no value" } else { "throws its error" },
                    if need_catch { ", or read it inside `try { … } catch (e) { … }`" } else { "" }
                ),
            );
        }
    }

    /// R-8 through props: an element handler that reads `props.f` as a snapshot, where some site gives the component a
    /// value for `f` that can fail, and neither the child (an `errored` region whose content reads `props.f`, or a
    /// `disabled` that reads it) nor the site (an `errored` region whose content reads the value) covers it.
    fn prop_snapshot_guards(&mut self, attrs: &'a [Attr], h: &'a Expr, env: EId, region: RId, line: i64, what: &str) {
        let mut locals: HashSet<String> = HashSet::new();
        let mut reads: Vec<(String, String, bool)> = vec![];
        prop_snapshot_reads(Node::E(h), false, &mut locals, &mut reads);
        let mut seen: HashSet<(String, String)> = HashSet::new();
        for (root, f, caught) in reads {
            if caught || locals.contains(&root) || !seen.insert((root.clone(), f.clone())) {
                continue;
            }
            let Some(ps) = self.lookup(env, &root) else { continue };
            if self.syms[ps].kind != SymKind::Props {
                continue;
            }
            let g = self.syms[ps].region;
            if self.snap_failing.is_none() {
                let failing: Vec<SId> = (0..self.syms.len()).filter(|&t| matches!(self.syms[t].kind, SymKind::Eq | SymKind::Source) && self.syms[t].fails_t.is_some()).collect();
                self.snap_failing = Some(failing.into_iter().filter(|&t| !self.sym_fails_none(t)).collect());
            }
            let failing = self.snap_failing.clone().unwrap_or_default();
            let sites: Vec<(RId, i64, String, &'a Expr, EId, Vec<(String, &'a Expr, EId)>)> = self.apps.iter().filter(|a| a.comp == g).flat_map(|a| a.args.iter().filter(|(n, _, _)| *n == f).map(move |(_, e, aenv)| (a.site, a.line, a.tag.clone(), *e, *aenv, a.args.clone()))).collect();
            'site: for (site, sline, tag, e, aenv, args) in sites {
                for &t in &failing {
                    if !self.depends_in(e, aenv, t, &mut HashSet::new(), false) || self.region_reads_in(site, t, |r| r.catches.is_some(), false) {
                        continue;
                    }
                    // a failure `t` takes from another failing value `u` is shown wherever `u` is
                    let from = |u: SId| u != t && self.syms[t].expr.is_some_and(|(te, tenv)| self.depends_in(te, tenv, u, &mut HashSet::new(), false));
                    if failing.iter().any(|&u| from(u) && self.region_reads_in(site, u, |r| r.catches.is_some(), false)) {
                        continue;
                    }
                    // the child covers it when its `disabled`, or the content of an `errored` region around the element,
                    // reads a prop this site binds to a value that reads `t` (it then fails with it, and the region shows it)
                    let covered = args.iter().any(|(gf, ge, genv)| {
                        self.depends_in(ge, *genv, t, &mut HashSet::new(), false)
                            && (attrs.iter().any(|a| a.name == "disabled" && reads_member_sure(&a.e, &root, gf, Some((root.as_str(), &args)))) || self.region_reads_member(region, &root, gf, Some((root.as_str(), &args))))
                    });
                    if !covered {
                        let tn = self.syms[t].name.clone();
                        self.set_line(line);
                        self.at = h.span;
                        self.err(
                            "UNGUARDED_SNAPSHOT",
                            "R-8",
                            format!(
                                "{} reads {}.{} as a snapshot, and <{}> (line {}) gives it a value that reads {}, which can fail: the click then throws its error — read in the handler only what its region shows, or move the element inside an `errored` region whose content reads {}.{}, or read it inside `try {{ … }} catch (e) {{ … }}`",
                                what, root, f, tag, sline, tn, root, f
                            ),
                        );
                        break 'site;
                    }
                }
            }
        }
    }
    /// `depends_member` over the parts of `e` that every evaluation reads (`sure_parts`)
    fn depends_member_sure(&self, e: &Expr, env: EId, root: &str, f: &str, site: SiteArgs) -> bool {
        let mut ps = vec![];
        sure_parts(e, site, &mut ps);
        ps.iter().any(|p| match &p.k {
            ExprKind::Bin { l, r, .. } => self.depends_member_sure(l, env, root, f, site) || self.depends_member_sure(r, env, root, f, site),
            ExprKind::Un { e, .. } => self.depends_member_sure(e, env, root, f, site),
            _ => self.depends_member(p, env, root, f, &mut HashSet::new()),
        })
    }
    /// `depends_in` over the parts of `e` that every evaluation reads (`sure_parts`); an equation read is followed whole
    fn sure_depends(&self, e: &Expr, env: EId, s: SId, probes: bool) -> bool {
        let mut ps = vec![];
        sure_parts(e, None, &mut ps);
        ps.iter().any(|p| match &p.k {
            ExprKind::Bin { l, r, .. } => self.sure_depends(l, env, s, probes) || self.sure_depends(r, env, s, probes),
            ExprKind::Un { e, .. } => self.sure_depends(e, env, s, probes),
            _ => self.depends_in(p, env, s, &mut HashSet::new(), probes),
        })
    }
    /// whether component `g` reads `props.f` in an `errored` region's content (`probes`: or in a `disabled`), so a value
    /// bound to `f` that fails takes the elements there down with it
    fn child_shows(&self, g: RId, f: &str, probes: bool, site: &[(String, &'a Expr, EId)]) -> bool {
        // a component from another module (its body isn't here): trust that it shows what it is handed
        let Some(ps) = (0..self.syms.len()).find(|&t| self.syms[t].kind == SymKind::Props && self.syms[t].region == g) else { return true };
        let root = self.syms[ps].name.clone();
        let site: SiteArgs = Some((root.as_str(), site));
        let comp_of_r = |mut r: RId| loop {
            if self.regions[r].is_component_root || self.regions[r].parent.is_none() {
                return r;
            }
            r = self.regions[r].parent.unwrap();
        };
        let in_g = |r: RId| comp_of_r(r) == g;
        self.readers.iter().any(|rd| in_g(rd.region) && self.depends_member_sure(rd.e, rd.env, &root, f, site) && {
            let mut cur = Some(rd.region);
            let mut hit = false;
            while let Some(c) = cur {
                if self.regions[c].catches.is_some() || (probes && self.regions[c].provides.contains(HOLD)) {
                    hit = true;
                    break;
                }
                if self.regions[c].is_component_root {
                    break;
                }
                cur = self.regions[c].parent;
            }
            hit
        }) || self.handlers.iter().any(|h| in_g(h.region) && h.attrs.iter().any(|a| a.name == "disabled" && reads_member_sure(&a.e, &root, f, site)))
    }
    fn region_reads_member(&self, r: RId, root: &str, f: &str, site: SiteArgs) -> bool {
        let mut cur = Some(r);
        while let Some(c) = cur {
            if self.regions[c].catches.is_some() && self.readers.iter().any(|rd| self.inside(rd.region, c) && self.depends_member_sure(rd.e, rd.env, root, f, site)) {
                return true;
            }
            if self.regions[c].is_component_root {
                break;
            }
            cur = self.regions[c].parent;
        }
        false
    }

    // ---- AC-3a: a guess a click can make while its target loads a new question ----
    /// AC-3a (D-34, Solid's `OPTIMISTIC_WRITE_WHILE_LOADING`): a handler starts a guess (in its own body, an inferred
    /// or inline action, or a named action it calls) on an equation or source that awaits, whose question reads what
    /// the click reads (a selection, a row), from an element that is not covered (R-8: inside a `loading` region whose
    /// content reads the target, or `disabled` reading it). While that question is out the guess composes on the
    /// previous answer, and the new answer replaces it: the user's change disappears while its action is out.
    fn guess_while_loading(&mut self) {
        let hs: Vec<(&'a [Attr], &'a [Markup], &'a Expr, EId, RId, i64, String)> = self.handlers.iter().map(|h| (h.attrs, h.kids, h.h, h.env, h.region, h.line, h.what.clone())).collect();
        let acts: Vec<(String, i64, &'a [Stmt], EId)> = self.actions.iter().map(|a| (a.name.clone(), a.line, a.body, a.env)).collect();
        let mut done = IdSet::default();
        for (attrs, kids, h, env, region, line, what) in hs {
            if !done.insert(h.id()) {
                continue;
            }
            // a form submits only through its buttons: disabled submit buttons block it (HTML implicit submission)
            let mut submits: Vec<&'a [Attr]> = vec![];
            if what == "<form> onSubmit" {
                submit_buttons(kids, &mut submits);
            }
            // the bodies the click runs: the handler, and the actions it calls by name
            // — and the actions those call, which the click launches too (2026-11-27, the claims hunt: `rename2(t) { rename(t) }`)
            let mut bodies: Vec<(Node<'a>, EId, Option<String>)> = vec![(Node::E(h), env, None)];
            let mut stack: Vec<(Node<'a>, EId, Option<String>)> = vec![(Node::E(h), env, None)];
            let mut entered: Vec<usize> = vec![];
            while let Some((n, at, via)) = stack.pop() {
                if let Node::E(Expr { k: ExprKind::Call { f, .. }, .. }) = n {
                    if let ExprKind::Id(name) = &f.k {
                        if let Some(a) = self.lookup(at, name) {
                            if self.syms[a].kind == SymKind::Action {
                                let l = self.syms[a].line;
                                for (ai, (an, al, body, aenv)) in acts.iter().enumerate() {
                                    if an == name && *al == l && !entered.contains(&ai) {
                                        entered.push(ai);
                                        let v = via.clone().unwrap_or_else(|| name.clone());
                                        bodies.extend(body.iter().map(|st| (Node::S(st), *aenv, Some(v.clone()))));
                                        stack.extend(body.iter().map(|st| (Node::S(st), *aenv, Some(v.clone()))));
                                    }
                                }
                            }
                        }
                    }
                }
                stack.extend(children(n, false).into_iter().map(|k| (k, at, via.clone())));
            }
            // what the click is about: the names those bodies read, outside their own writes and guesses
            let mut inputs: Vec<SId> = vec![];
            for (root, benv, _) in &bodies {
                let mut st = vec![*root];
                while let Some(n) = st.pop() {
                    match n {
                        Node::S(x) if matches!(x.k, StmtKind::Optimistic { .. } | StmtKind::Write { .. }) => continue,
                        Node::E(x) => {
                            if let ExprKind::Id(name) = &x.k {
                                if let Some(v) = self.lookup(*benv, name) {
                                    if matches!(self.syms[v].kind, SymKind::Source | SymKind::Eq | SymKind::Value | SymKind::Props) && !inputs.contains(&v) {
                                        inputs.push(v);
                                    }
                                }
                            }
                        }
                        _ => {}
                    }
                    st.extend(children(n, false));
                }
            }
            let mut seen: HashSet<SId> = HashSet::new();
            for (root, benv, via) in bodies {
                let mut st = vec![root];
                while let Some(n) = st.pop() {
                    if let Node::S(x) = n {
                        if let StmtKind::Optimistic { target, .. } = &x.k {
                            if let Some(t) = self.lookup(benv, &target.name) {
                                if seen.insert(t)
                                    && self.awaits(t, &mut HashSet::new())
                                    && self.asks_about(t, &inputs)
                                    && !attrs.iter().any(|a| a.name == "disabled" && self.depends(&a.e, env, t, &mut HashSet::new()))
                                    && !self.tested_in(h, env, t)
                                    && !(!submits.is_empty() && submits.iter().all(|b| b.iter().any(|a| a.name == "disabled" && self.depends(&a.e, env, t, &mut HashSet::new()))))
                                    && !self.region_reads(region, t, |r| r.provides.contains(HOLD))
                                {
                                    let n = &target.name;
                                    self.set_line(line);
                                    self.at = h.span;
                                    self.err(
                                        "GUESS_WHILE_LOADING",
                                        "AC-3a",
                                        format!(
                                            "{what} {} `guess {n}` while {n} is loading a new question (its question reads what the click reads): the guess composes on the previous answer, and the new answer replaces it, so the change disappears while it is out (D-34) — put the element inside the `loading` region whose content reads {n}, or give it `disabled={{pending? {n}}}`, or test it where the click starts, `onClick={{() => {{ if (!(pending? {n})) {{ … }} }}}}` (a handler reads the verdict as it stands, R-12), or keep the pending change in a source of its own until it lands",
                                            match &via { Some(a) => format!("starts `{a}`, which can run"), None => "can run".into() }
                                        ),
                                    );
                                }
                            }
                        }
                    }
                    st.extend(children(n, false));
                }
            }
        }
    }
    /// AC-3a: `t`'s value comes from an `await` (with or without a first paint), here or in what it reads.
    fn awaits(&self, t: SId, busy: &mut HashSet<SId>) -> bool {
        let Some((e, env)) = self.syms[t].expr else { return false };
        if !busy.insert(t) {
            return false;
        }
        let mut stack = vec![Node::E(e)];
        while let Some(n) = stack.pop() {
            if let Node::E(x) = n {
                match &x.k {
                    ExprKind::Fn { .. } | ExprKind::ServerFn { .. } | ExprKind::Peek(_) => continue,
                    ExprKind::Await { .. } => return true,
                    ExprKind::Id(name) => {
                        if let Some(u) = self.lookup(env, name) {
                            if u != t && matches!(self.syms[u].kind, SymKind::Eq | SymKind::Source) && self.awaits(u, busy) {
                                return true;
                            }
                        }
                        continue;
                    }
                    _ => {}
                }
            }
            stack.extend(children(n, false));
        }
        false
    }
    /// AC-3a: `t`'s question reads one of `inputs` (what a click reads) that does not itself follow `t`.
    fn asks_about(&self, t: SId, inputs: &[SId]) -> bool {
        let Some((e, env)) = self.syms[t].expr else { return false };
        inputs.iter().any(|&i| i != t && !self.syms[i].expr.is_some_and(|(ie, ienv)| self.depends(ie, ienv, t, &mut HashSet::new())) && self.depends(e, env, i, &mut HashSet::new()))
    }
    /// R-8: `s` can be read before its first answer: an `await` with no first paint (`-> v`, R-7) in it or what it reads.
    fn absent(&self, s: SId, memo: &mut HashMap<SId, bool>, busy: &mut HashSet<SId>) -> bool {
        self.sym_absent(s, false, memo, busy)
    }
    /// `first`: on the first load (CN-3d) rather than at any time (R-8). `memo` is per mode.
    fn sym_absent(&self, s: SId, first: bool, memo: &mut HashMap<SId, bool>, busy: &mut HashSet<SId>) -> bool {
        if let Some(&b) = memo.get(&s) {
            return b;
        }
        if self.holds_mode.get() {
            // MO-10: a reader may hold; a primitive's other parts are bound as they are
            if self.syms[s].reader {
                return true;
            }
            if matches!(self.syms[s].foreign, Some(FShape::Part(Part::Fn | Part::Value))) {
                return false;
            }
        }
        let Some((e, env)) = self.syms[s].expr else { return false };
        if !busy.insert(s) {
            return false;
        }
        let out = self.expr_absent(e, env, Some(s), first, memo, busy);
        busy.remove(&s);
        memo.insert(s, out);
        out
    }
    /// `e` can have no value yet: it awaits without a first paint (`-> v`), here or in an equation it reads (a probe
    /// too: R-9, no verdict before a first answer). R-8 (a handler's snapshot, at any time): `peek` is the snapshot's own read, and
    /// every branch counts. CN-3d (`first`): only what the first load surely asks: a question behind a condition
    /// (`c ? null : await f()`, `c && await f()`, a `catch`'s alternative) waits only if `c` lets it, which the
    /// checker cannot know.
    fn expr_absent(&self, e: &Expr, env: EId, own: Option<SId>, first: bool, memo: &mut HashMap<SId, bool>, busy: &mut HashSet<SId>) -> bool {
        let mut stack = vec![Node::E(e)];
        while let Some(n) = stack.pop() {
            if let Node::E(x) = n {
                match &x.k {
                    ExprKind::Fn { .. } | ExprKind::ServerFn { .. } => continue,
                    ExprKind::Peek(_) if !first => continue,
                    ExprKind::Await { init: None, .. } => return true,
                    ExprKind::Await { init: Some(_), .. } => continue,
                    ExprKind::Member { .. } | ExprKind::Index { .. } | ExprKind::Call { .. } if self.held_field(x, env).is_some_and(|h| h.1) => return true, // MO-10l, MO-10f: a part that holds
                    ExprKind::If { c, .. } if first => {
                        stack.push(Node::E(c));
                        continue;
                    }
                    ExprKind::Bin { op, l, .. } if first && matches!(op.as_str(), "&&" | "||" | "??") => {
                        stack.push(Node::E(l));
                        continue;
                    }
                    ExprKind::Catch { e: inner, .. } if first => {
                        stack.push(Node::E(inner));
                        continue;
                    }
                    ExprKind::Id(name) => {
                        if let Some(t) = self.lookup(env, name) {
                            if Some(t) != own && matches!(self.syms[t].kind, SymKind::Eq | SymKind::Source) && self.sym_absent(t, first, memo, busy) {
                                return true;
                            }
                        }
                        continue;
                    }
                    _ => {}
                }
            }
            stack.extend(children(n, false));
        }
        false
    }
    /// CN-3e: a `loading on(k)` region re-arms when `k` changes, to show its fallback while what it waits on loads again.
    /// A reader outside the region of an equation that region waits on, and that `k` re-asks, holds the same change
    /// (nothing above it shows a fallback), so the region's fallback can never show: the change waits silently. Solid's
    /// dev build warns this at run time (LOADING_ON_OUTSIDE_HOLD); the checker sees it when both reads are in one
    /// component. `latest`, `pending?` and `peek` reads hold nothing.
    fn loading_on_outside(&mut self) {
        let mut found: Vec<(i64, String, String, Span)> = vec![];
        let all_keys: Vec<Vec<(SId, Option<&str>)>> = self.load_ons.iter().map(|lo| self.on_keys(lo)).collect();
        for (li, lo) in self.load_ons.iter().enumerate() {
            let keys = &all_keys[li];
            // a reader in another region that re-arms on the same change shows that region's fallback: it holds nothing
            let rearmed = |r: RId| self.load_ons.iter().enumerate().any(|(oi, o)| oi != li && self.inside(r, o.region) && all_keys[oi].iter().any(|k| keys.contains(k)));
            // what the region waits on: questions read inside it that a key re-asks
            let mut waits: Vec<SId> = vec![];
            for rd in &self.readers {
                if !self.inside(rd.region, lo.region) {
                    continue;
                }
                for t in self.held_reads(rd.e, rd.env) {
                    if !waits.contains(&t) && keys.iter().any(|&(k, f)| t == k || self.syms[t].expr.is_some_and(|(e, env)| self.reads_key(e, env, k, f, &mut HashSet::new()))) {
                        waits.push(t);
                    }
                }
            }
            for rd in self.readers.iter().chain(self.effect_ins.iter()) {
                if self.inside(rd.region, lo.region) || rd.e.id() == lo.e.id() || self.regions[rd.region].component != self.regions[lo.region].component || rearmed(rd.region) {
                    continue;
                }
                // 2026-11-27 (the apps hunt): a sibling region's own `on` over the same key re-arms it with the same change
                if self.load_ons.iter().enumerate().any(|(oi, o)| oi != li && rd.e.id() == o.e.id() && all_keys[oi].iter().any(|k| keys.contains(k))) {
                    continue;
                }
                let held = self.held_reads(rd.e, rd.env);
                if let Some(&t) = waits.iter().find(|&&t| held.contains(&t)) {
                    found.push((rd.line, self.syms[t].name.clone(), show(lo.e), rd.e.span));
                }
            }
        }
        for (line, name, on, at) in found {
            self.set_line(line);
            self.at = at;
            self.err(
                "LOADING_ON_OUTSIDE_HOLD",
                "CN-3e",
                format!(
                    "`{}` is read here, outside the `loading on({})` region that waits on it: when `{}` changes this read holds the change, so the region's fallback never shows and the old content stays up with no sign of the wait — move the read under the region, or read `latest {}` here",
                    name, on, on, name
                ),
            );
        }
    }
    /// R-11 (99): `PROBE_BESIDE_HELD_READ`, advice (DV-21 closed 2026-11-27: Solid's posture, followed). Solid makes a pass
    /// that reads ahead anywhere — a `latest`, a `pending?`, or a read of an equation that does — a reader ahead for every
    /// held read in it, and the next pass too. A computation (an equation, or a reader) that reads ahead and also reads
    /// plainly a value an open change can hold — a source an action writes, a value that waits on a question, or one
    /// computed from either — shows that value as the screen has it and waits for none of its changes. Not advised: a plain
    /// read of a name the same computation probes where it is always evaluated, a value computed from a probe, reads
    /// inside a closure or `peek`, and a read under `pending? x ? … : e` or `pending? x || e` that can be held only
    /// through what `x` is held through. `ref/src/check.ts` `probeBesideHeld`, alike.
    fn probe_beside_held(&mut self) {
        let mut hold: HashMap<SId, Option<String>> = HashMap::new();
        let mut bases: HashMap<SId, Vec<SId>> = HashMap::new();
        let mut sites: Vec<(Option<String>, &'a Expr, EId, i64)> = self.eq_sites.iter().map(|(n, e, env, l)| (Some(n.clone()), *e, *env, *l)).collect();
        sites.extend(self.readers.iter().map(|r| (None, r.e, r.env, r.line)));
        for (name, e, env, line) in sites {
            let (mut ahead, mut always, mut plain) = (None, HashSet::new(), vec![]);
            self.ahead_walk(Node::E(e), env, false, &[], &mut ahead, &mut always, &mut plain, &mut bases);
            let Some(ahead) = ahead else { continue };
            let mut found = None;
            for (t, sp) in plain {
                if always.contains(&t) {
                    continue;
                }
                if let Some(why) = self.hold_of(t, &mut hold) {
                    found = Some((t, why, sp));
                    break;
                }
            }
            let Some((t, why, sp)) = found else { continue };
            let n = self.syms[t].name.clone();
            let (subj, short) = match &name {
                Some(q) => (format!("the equation {q}"), q.clone()),
                None => ("this reader".to_string(), "it".to_string()),
            };
            self.on_node(sp, line, Span::NONE); // spec/99 *Where a diagnostic is* (2026-11-29): on the plain read
            self.advise(
                "PROBE_BESIDE_HELD_READ",
                "R-11",
                format!(
                    "{subj} reads ahead ({ahead}) and reads {n} plainly, which can be held ({why}): Solid reads ahead with the whole of a computation that reads ahead anywhere — with the pass after it too, and with what reads it — so {n} is read as the screen shows it, and {short} does not wait for {n}'s held change. That is right where it is meant; for {n} to wait for its change while the probe shows ahead, read it in a computation of its own that reads no probe and nothing computed from one — its own `{{…}}` or equation, apart from this one up to the screen"
                ),
            );
        }
    }
    /// R-11: what a computation reads ahead (the first probe, or an equation computed from one), the names it probes where
    /// it is always evaluated, and the equations and sources it reads plainly, in the order of the walk.
    #[allow(clippy::too_many_arguments)]
    fn ahead_walk(&mut self, n: Node<'a>, env: EId, cond: bool, guards: &[SId], ahead: &mut Option<String>, always: &mut HashSet<SId>, plain: &mut Vec<(SId, Span)>, bases: &mut HashMap<SId, Vec<SId>>) {
        if let Node::E(x) = n {
            match &x.k {
                ExprKind::Fn { .. } | ExprKind::ServerFn { .. } | ExprKind::Peek(_) => return,
                ExprKind::Latest(inner) | ExprKind::Pending(inner) => {
                    let r = probe_root(inner);
                    let t = r.and_then(|r| self.lookup(env, r));
                    if ahead.is_none() {
                        *ahead = Some(format!("`{}{}`", if matches!(x.k, ExprKind::Latest(_)) { "latest" } else { "pending?" }, r.map(|r| format!(" {r}")).unwrap_or_default()));
                    }
                    if let Some(t) = t {
                        if !cond {
                            always.insert(t);
                        }
                    }
                    return;
                }
                ExprKind::Id(name) => {
                    let Some(t) = self.lookup(env, name) else { return };
                    if !matches!(self.syms[t].kind, SymKind::Eq | SymKind::Source) {
                        return;
                    }
                    if self.sym_rows(t).contains("lane") {
                        if ahead.is_none() {
                            *ahead = Some(format!("through {}, which is computed from a probe", self.syms[t].name));
                        }
                        return;
                    }
                    if !plain.iter().any(|p| p.0 == t) && !(!guards.is_empty() && self.guarded(t, guards, bases)) {
                        plain.push((t, x.span));
                    }
                    return;
                }
                ExprKind::If { c, t, f } => {
                    let g = self.guard_of(c, env);
                    let mut gs = guards.to_vec();
                    gs.extend(g);
                    self.ahead_walk(Node::E(c), env, cond, guards, ahead, always, plain, bases);
                    self.ahead_walk(Node::E(t), env, true, guards, ahead, always, plain, bases);
                    self.ahead_walk(Node::E(f), env, true, &gs, ahead, always, plain, bases);
                    return;
                }
                ExprKind::Bin { op, l, r } => {
                    let g = if op == "||" { self.guard_of(l, env) } else { None };
                    let mut gs = guards.to_vec();
                    gs.extend(g);
                    self.ahead_walk(Node::E(l), env, cond, guards, ahead, always, plain, bases);
                    self.ahead_walk(Node::E(r), env, cond || op == "&&" || op == "||" || op == "??", &gs, ahead, always, plain, bases);
                    return;
                }
                ExprKind::Catch { e, alt, .. } => {
                    self.ahead_walk(Node::E(e), env, cond, guards, ahead, always, plain, bases);
                    self.ahead_walk(Node::E(alt), env, true, guards, ahead, always, plain, bases);
                    return;
                }
                _ => {}
            }
        }
        for c in children(n, false) {
            self.ahead_walk(c, env, cond, guards, ahead, always, plain, bases);
        }
    }
    /// R-11: `pending? x ? … : e`, `pending? x || e`: the name `x` whose `false` answer `e` is read under.
    fn guard_of(&self, c: &Expr, env: EId) -> Option<SId> {
        let ExprKind::Pending(inner) = &c.k else { return None };
        probe_root(inner).and_then(|r| self.lookup(env, r))
    }
    /// R-11: a read under such guards that can be held only through what they probe is not held when it is read.
    fn guarded(&mut self, t: SId, guards: &[SId], memo: &mut HashMap<SId, Vec<SId>>) -> bool {
        let bs = self.bases_of(t, memo);
        if bs.is_empty() {
            return false;
        }
        let mut by: HashSet<SId> = HashSet::new();
        for &g in guards {
            by.insert(g);
            by.extend(self.bases_of(g, memo));
        }
        bs.iter().all(|b| by.contains(b))
    }
    /// R-11: an expression that waits itself, not through a name it reads: an `await`, or a part of a JS result that holds.
    fn waits_here(&self, n: Node<'a>, env: EId) -> bool {
        if let Node::E(x) = n {
            match &x.k {
                ExprKind::Fn { .. } | ExprKind::ServerFn { .. } | ExprKind::Peek(_) | ExprKind::Latest(_) | ExprKind::Pending(_) => return false,
                ExprKind::Await { .. } => return true,
                ExprKind::Member { .. } | ExprKind::Index { .. } | ExprKind::Call { .. } if self.held_field(x, env).is_some_and(|h| h.1) => return true,
                _ => {}
            }
        }
        children(n, false).into_iter().any(|c| self.waits_here(c, env))
    }
    /// R-11: the values `t` can be held through: the sources an action writes and the values that wait on a question,
    /// that it is or reads plainly.
    fn bases_of(&mut self, t: SId, memo: &mut HashMap<SId, Vec<SId>>) -> Vec<SId> {
        if let Some(m) = memo.get(&t) {
            return m.clone();
        }
        memo.insert(t, vec![]);
        let mut out = vec![];
        let own = if self.syms[t].kind == SymKind::Source {
            self.action_written.contains(&t) || self.sym_rows(t).contains("pending")
        } else {
            self.syms[t].expr.is_some_and(|(e, env)| self.waits_here(Node::E(e), env))
        };
        if own {
            out.push(t);
        }
        if self.syms[t].kind == SymKind::Eq {
            if let Some((e, env)) = self.syms[t].expr {
                for u in self.plain_syms(e, env) {
                    for b in self.bases_of(u, memo) {
                        if !out.contains(&b) {
                            out.push(b);
                        }
                    }
                }
            }
        }
        memo.insert(t, out.clone());
        out
    }
    /// R-11: why `t`'s value can be held, or `None`.
    fn hold_of(&mut self, t: SId, memo: &mut HashMap<SId, Option<String>>) -> Option<String> {
        if let Some(r) = memo.get(&t) {
            return r.clone();
        }
        memo.insert(t, None);
        let mut r = None;
        if self.syms[t].kind == SymKind::Source && self.action_written.contains(&t) {
            r = Some("an action writes it".to_string());
        } else if self.sym_rows(t).contains("pending") {
            r = Some("it waits on a question".to_string());
        } else if self.syms[t].kind == SymKind::Eq {
            if let Some((e, env)) = self.syms[t].expr {
                for u in self.plain_syms(e, env) {
                    if self.hold_of(u, memo).is_some() {
                        r = Some(format!("it is computed from {}, which can be held", self.syms[u].name));
                        break;
                    }
                }
            }
        }
        memo.insert(t, r.clone());
        r
    }
    /// R-11: the equations and sources `e` reads plainly (outside closures, `peek` and probes), in the order of the walk.
    fn plain_syms(&self, e: &'a Expr, env: EId) -> Vec<SId> {
        let mut out = vec![];
        self.plain_syms_walk(Node::E(e), env, &mut out);
        out
    }
    fn plain_syms_walk(&self, n: Node<'a>, env: EId, out: &mut Vec<SId>) {
        if let Node::E(x) = n {
            match &x.k {
                ExprKind::Fn { .. } | ExprKind::ServerFn { .. } | ExprKind::Peek(_) | ExprKind::Latest(_) | ExprKind::Pending(_) => return,
                ExprKind::Id(name) => {
                    if let Some(t) = self.lookup(env, name).filter(|&t| matches!(self.syms[t].kind, SymKind::Eq | SymKind::Source)) {
                        if !out.contains(&t) {
                            out.push(t);
                        }
                    }
                    return;
                }
                _ => {}
            }
        }
        for c in children(n, false) {
            self.plain_syms_walk(c, env, out);
        }
    }
    /// CN-3e: the keys of a `loading on(…)`: the names its `on` reads, and for props the field read (`on(props.selected)`
    /// keys on `selected` alone).
    fn on_keys(&self, lo: &ReaderRec<'a>) -> Vec<(SId, Option<&'a str>)> {
        let mut keys = vec![];
        let mut stack = vec![Node::E(lo.e)];
        while let Some(n) = stack.pop() {
            if let Node::E(x) = n {
                if let ExprKind::Member { o, p, .. } = &x.k {
                    if let ExprKind::Id(name) = &o.k {
                        if let Some(t) = self.lookup(lo.env, name).filter(|&t| self.syms[t].kind == SymKind::Props) {
                            keys.push((t, Some(p.as_str())));
                            continue;
                        }
                    }
                }
                if let ExprKind::Id(name) = &x.k {
                    if let Some(t) = self.lookup(lo.env, name) {
                        keys.push((t, None));
                    }
                    continue;
                }
            }
            stack.extend(children(n, false));
        }
        keys
    }
    /// CN-3e: `e` reads `k` (with `f`, only the prop field `k.f`), directly or through the equations it reads.
    fn reads_key(&self, e: &Expr, env: EId, k: SId, f: Option<&str>, busy: &mut HashSet<SId>) -> bool {
        let Some(f) = f else { return self.depends(e, env, k, busy) };
        let mut stack = vec![Node::E(e)];
        while let Some(n) = stack.pop() {
            if let Node::E(x) = n {
                match &x.k {
                    ExprKind::Fn { .. } | ExprKind::ServerFn { .. } => continue,
                    ExprKind::Member { o, p, .. } if p == f && matches!(&o.k, ExprKind::Id(name) if self.lookup(env, name) == Some(k)) => return true,
                    ExprKind::Id(name) => {
                        if let Some(t) = self.lookup(env, name) {
                            if let Some((te, tenv)) = self.syms[t].expr {
                                if busy.insert(t) && self.reads_key(te, tenv, k, Some(f), busy) {
                                    return true;
                                }
                            }
                        }
                        continue;
                    }
                    _ => {}
                }
            }
            stack.extend(children(n, false));
        }
        false
    }
    /// CN-3e: the questions (async equations and sources) `e` holds on: what it reads, directly or through the equations it
    /// reads, outside `latest`, `pending?` and `peek`.
    fn held_reads(&self, e: &Expr, env: EId) -> Vec<SId> {
        let mut out = vec![];
        let mut busy = HashSet::new();
        let mut stack = vec![(e, env)];
        while let Some((e, env)) = stack.pop() {
            let mut nodes = vec![Node::E(e)];
            while let Some(n) = nodes.pop() {
                if let Node::E(x) = n {
                    match &x.k {
                        ExprKind::Fn { .. } | ExprKind::ServerFn { .. } | ExprKind::Peek(_) | ExprKind::Latest(_) | ExprKind::Pending(_) => continue,
                        ExprKind::Id(name) => {
                            if let Some(t) = self.lookup(env, name) {
                                if matches!(self.syms[t].kind, SymKind::Eq | SymKind::Source) && busy.insert(t) {
                                    self.holds_mode.set(true);
                                    let held = self.absent(t, &mut HashMap::new(), &mut HashSet::new());
                                    self.holds_mode.set(false);
                                    if held {
                                        out.push(t);
                                    }
                                    if let Some((te, tenv)) = self.syms[t].expr {
                                        stack.push((te, tenv));
                                    }
                                }
                            }
                            continue;
                        }
                        _ => {}
                    }
                }
                nodes.extend(children(n, false));
            }
        }
        out
    }
    /// R-8: `e` reads `s`, directly or through the equations it reads.
    fn depends(&self, e: &Expr, env: EId, s: SId, busy: &mut HashSet<SId>) -> bool {
        self.depends_in(e, env, s, busy, true)
    }
    /// `probes: false`: only reads of `s`'s value count, not of its verdict (`pending? s`), which takes no failure
    /// (R-8, ruled 2026-11-13).
    fn depends_in(&self, e: &Expr, env: EId, s: SId, busy: &mut HashSet<SId>, probes: bool) -> bool {
        let mut stack = vec![Node::E(e)];
        while let Some(n) = stack.pop() {
            if let Node::E(x) = n {
                match &x.k {
                    ExprKind::Fn { .. } | ExprKind::ServerFn { .. } => continue,
                    ExprKind::Pending(_) if !probes => continue,
                    ExprKind::Id(name) => {
                        if let Some(t) = self.lookup(env, name) {
                            if t == s {
                                return true;
                            }
                            if let Some((te, tenv)) = self.syms[t].expr {
                                if busy.insert(t) && self.depends_in(te, tenv, s, busy, probes) {
                                    return true;
                                }
                            }
                        }
                        continue;
                    }
                    _ => {}
                }
            }
            stack.extend(children(n, false));
        }
        false
    }
    /// R-8 through props: whether `e` reads `root.f` (or all of `root`), itself or through the equations it reads.
    fn depends_member(&self, e: &Expr, env: EId, root: &str, f: &str, busy: &mut HashSet<SId>) -> bool {
        let mut stack = vec![Node::E(e)];
        while let Some(n) = stack.pop() {
            if let Node::E(x) = n {
                match &x.k {
                    ExprKind::Fn { .. } | ExprKind::ServerFn { .. } | ExprKind::Pending(_) => continue,
                    ExprKind::Member { o, p, .. } => {
                        if let ExprKind::Id(r) = &o.k {
                            if r == root {
                                if p == f {
                                    return true;
                                }
                                continue;
                            }
                        }
                    }
                    ExprKind::Id(name) => {
                        if name == root {
                            return true;
                        }
                        if let Some(t) = self.lookup(env, name) {
                            if let Some((te, tenv)) = self.syms[t].expr {
                                if busy.insert(t) && self.depends_member(te, tenv, root, f, busy) {
                                    return true;
                                }
                            }
                        }
                        continue;
                    }
                    _ => {}
                }
            }
            stack.extend(children(n, false));
        }
        false
    }
    /// R-8: some region around `r` that is `kind` has a reader of `s` in it.
    fn region_reads(&self, r: RId, s: SId, kind: impl Fn(&Region) -> bool) -> bool {
        self.region_reads_in(r, s, kind, true)
    }
    /// `probes`: whether a read under `pending?` counts. For the failure half it does not: the region catches only
    /// what its content reads (ruled 2026-11-13, found by the desk9 reference's fuzz seed 11).
    fn region_reads_in(&self, r: RId, s: SId, kind: impl Fn(&Region) -> bool, probes: bool) -> bool {
        let mut cur = Some(r);
        while let Some(c) = cur {
            if kind(&self.regions[c]) {
                for rd in &self.readers {
                    if self.inside(rd.region, c) && self.depends_in(rd.e, rd.env, s, &mut HashSet::new(), probes) {
                        return true;
                    }
                }
            }
            if self.regions[c].is_component_root {
                break;
            }
            cur = self.regions[c].parent;
        }
        false
    }
    /// R-8: the component the element is in is applied inside a region that covers it, at every place it is applied — its
    /// own content reads `s`, outside any such region of its own, so the region above holds the element with that read. A
    /// place of another module is not seen: what the read needs there is checked where it is applied (R-f-5), or is the
    /// page's (H-5).
    fn component_covered(&mut self, r: RId, s: SId, probes: bool, held: impl Fn(&[Step]) -> bool + Copy) -> bool {
        let Some(c) = self.regions[r].component else { return false };
        let readers: Vec<(RId, &'a Expr, EId)> = self.readers.iter().filter(|rd| self.regions[rd.region].component == Some(c)).map(|rd| (rd.region, rd.e, rd.env)).collect();
        let reads = readers.into_iter().any(|(region, e, env)| self.depends_in(e, env, s, &mut HashSet::new(), probes) && self.routes(region).iter().any(|q| !held(q)));
        reads && self.sites_held(c, held, &mut HashSet::new())
    }
    fn sites_held(&mut self, c: RId, held: impl Fn(&[Step]) -> bool + Copy, seen: &mut HashSet<RId>) -> bool {
        if !seen.insert(c) {
            return true;
        }
        let sites: Vec<RId> = self.apps.iter().filter(|a| a.comp == c).map(|a| a.site).collect();
        sites.into_iter().all(|site| {
            self.routes(site).iter().all(|q| held(q)) || self.regions[site].component.is_some_and(|up| self.sites_held(up, held, seen))
        })
    }
    fn inside(&self, r: RId, anc: RId) -> bool {
        let mut cur = Some(r);
        while let Some(c) = cur {
            if c == anc {
                return true;
            }
            cur = self.regions[c].parent;
        }
        false
    }

    // ---- R-f: failures ----
    fn sym_fails(&mut self, s: SId) -> Fails {
        let (e, env) = match &mut self.syms[s].fails_t {
            None => return Fails::default(),
            Some(FailsT::Fixed(x)) => return Fails { cls: x.clone(), props: vec![] },
            Some(FailsT::Expr { cache: Some(c), .. }) => return c.clone(),
            Some(FailsT::Expr { busy: true, .. }) => return Fails::default(),
            Some(FailsT::Expr { e, env, busy, .. }) => {
                *busy = true;
                (*e, *env)
            }
        };
        // what is kept of a name is never cut short by who asked first
        let from = std::mem::take(&mut self.use_busy);
        let f = self.fails_of(e, env, false, &HashMap::new());
        self.use_busy = from;
        if let Some(FailsT::Expr { e: e2, cache, busy, .. }) = &mut self.syms[s].fails_t {
            if e2.id() == e.id() {
                *busy = false;
                *cache = Some(f.clone());
            }
        }
        f
    }
    /// Whether `sym_fails(s)` has no class, without a copy of what it holds.
    fn sym_fails_none(&mut self, s: SId) -> bool {
        match &self.syms[s].fails_t {
            None => true,
            Some(FailsT::Fixed(x)) => x.is_empty(),
            Some(FailsT::Expr { cache: Some(c), .. }) => c.cls.is_empty(),
            Some(FailsT::Expr { busy: true, .. }) => true,
            Some(FailsT::Expr { .. }) => self.sym_fails(s).cls.is_empty(),
        }
    }
    fn sym_server_rejects(&mut self, s: SId) -> IndexSet<String> {
        let (body, env) = match &self.syms[s].server_rejects {
            None => return ["Error".to_string()].into_iter().collect(),
            Some(ServerRejects::Fixed(x)) => return x.clone(),
            Some(ServerRejects::Body { cache: Some(c), .. }) => return c.clone(),
            Some(ServerRejects::Body { body, env, .. }) => (*body, *env),
        };
        let mut out = self.stmts_fails(body, env, &HashMap::new()).cls;
        out.insert("Error".into());
        if let Some(ServerRejects::Body { cache, .. }) = &mut self.syms[s].server_rejects {
            *cache = Some(out.clone());
        }
        out
    }
    /// R-f-2/3/4: the failures an expression's evaluation can produce. `imp`: imperative scope, where closures are not run
    /// now. `bound`: catch bindings in scope and what they caught (for a rethrow).
    fn fails_of(&mut self, e: &'a Expr, env: EId, imp: bool, bound: &HashMap<String, IndexSet<String>>) -> Fails {
        self.fails_node(Node::E(e), env, imp, bound)
    }
    fn fails_node(&mut self, n: Node<'a>, env: EId, imp: bool, bound: &HashMap<String, IndexSet<String>>) -> Fails {
        let mut out = Fails::default();
        let e = match n {
            Node::E(e) => e,
            Node::S(Stmt { k: StmtKind::Throw(x), .. }) => {
                // a statement walked as an expression shares the expression's `throw` case
                let f = self.fails_of(x, env, imp, bound);
                out.add(f);
                out.cls.insert(self.class_of(x, env, bound));
                return out;
            }
            Node::S(_) | Node::D(_) | Node::M(_) => {
                for c in children(n, false) {
                    let f = self.fails_node(c, env, imp, bound);
                    out.add(f);
                }
                return out;
            }
        };
        match &e.k {
            ExprKind::Lit(_) | ExprKind::Pending(_) | ExprKind::Pre { .. } | ExprKind::ServerFn { .. } => out,
            ExprKind::Id(name) => {
                if bound.contains_key(name) {
                    return out;
                }
                let Some(s) = self.lookup(env, name) else { return out };
                match self.syms[s].kind {
                    SymKind::Props => {
                        out.props.push(PropRef { comp: self.syms[s].region, field: "*".into(), pre: vec![], from: None });
                        out
                    }
                    SymKind::Eq | SymKind::Source if self.syms[s].fails_t.is_some() => {
                        let f = self.sym_fails(s);
                        out.add(f);
                        out
                    }
                    _ => out,
                }
            }
            ExprKind::Member { o, p, .. } => {
                if let ExprKind::Id(on) = &o.k {
                    if !bound.contains_key(on) {
                        if let Some(s) = self.lookup(env, on) {
                            if self.syms[s].kind == SymKind::Props {
                                out.props.push(PropRef { comp: self.syms[s].region, field: p.clone(), pre: vec![], from: None });
                                return out;
                            }
                        }
                    }
                }
                self.held_fails(e, env, bound, &mut out);
                let f = self.fails_of(o, env, imp, bound);
                out.add(f);
                out
            }
            ExprKind::Index { o, i, .. } => {
                if let ExprKind::Id(on) = &o.k {
                    if !bound.contains_key(on) {
                        if let Some(s) = self.lookup(env, on) {
                            if self.syms[s].kind == SymKind::Props {
                                // `props["x"]` is `props.x`; `props[k]` may be any of them
                                out.props.push(PropRef { comp: self.syms[s].region, field: lit_key(i).unwrap_or_else(|| "*".into()), pre: vec![], from: None });
                                let f = self.fails_of(i, env, imp, bound);
                                out.add(f);
                                return out;
                            }
                        }
                    }
                }
                self.held_fails(e, env, bound, &mut out);
                let f = self.fails_of(o, env, imp, bound);
                out.add(f);
                let f = self.fails_of(i, env, imp, bound);
                out.add(f);
                out
            }
            ExprKind::Use(name) => {
                let Some(c) = self.lookup(env, name).and_then(|s| self.syms[s].ctx.clone()) else { return out };
                if let Some((_, fails)) = &c.contract {
                    out.cls.extend(fails.iter().cloned());
                    return out;
                }
                // `provide c = use c`: a provision that reads its own context adds nothing to it
                if !self.use_busy.insert(c.key.clone()) {
                    return out;
                }
                let mut i = 0;
                while i < self.provisions.len() {
                    let (pk, pe, penv) = (self.provisions[i].key.clone(), self.provisions[i].e, self.provisions[i].env);
                    if pk == c.key {
                        let mut f = self.fails_of(pe, penv, false, &HashMap::new());
                        if let Some(b) = self.provisions[i].block {
                            for pr in &mut f.props {
                                pr.from.get_or_insert(b);
                            }
                        }
                        out.add(f);
                    }
                    i += 1;
                }
                self.use_busy.remove(&c.key);
                out
            }
            ExprKind::Await { e: inner, init, .. } => {
                let f = self.fails_of(inner, env, imp, bound);
                out.add(f);
                if let Some(i) = init {
                    let f = self.fails_of(i, env, imp, bound);
                    out.add(f);
                }
                for c in self.rejects(inner, env, &mut HashSet::new()) {
                    out.cls.insert(c);
                }
                out
            }
            ExprKind::Throw(x) => {
                let f = self.fails_of(x, env, imp, bound);
                out.add(f);
                out.cls.insert(self.class_of(x, env, bound));
                out
            }
            ExprKind::Catch { e: inner, name, classes, alt } => {
                let inn = self.fails_of(inner, env, imp, bound);
                let c = Catch::of(classes);
                let got: IndexSet<String> = inn.cls.iter().filter(|x| c.caught(x)).cloned().collect();
                for x in &inn.cls {
                    if !c.caught(x) {
                        out.cls.insert(x.clone());
                    }
                }
                for pr in &inn.props {
                    let mut pre = pr.pre.clone();
                    pre.push(c.clone());
                    out.props.push(PropRef { comp: pr.comp, field: pr.field.clone(), pre, from: pr.from });
                }
                let mut b2 = bound.clone();
                if let Some(n) = name {
                    b2.insert(n.clone(), if c == Catch::All { inn.cls.clone() } else { got });
                }
                let f = self.fails_of(alt, env, imp, &b2);
                out.add(f);
                out
            }
            ExprKind::Fn { params, body, stmts, .. } => {
                if imp || stmts.is_some() {
                    return out;
                }
                let mut b2 = bound.clone();
                for p in params {
                    b2.insert(p.clone(), IndexSet::new());
                }
                let region = self.reg(env);
                let inner = self.env(Some(env), region);
                for p in params {
                    self.set_value(inner, p, 0);
                }
                let f = self.fails_of(body, inner, imp, &b2);
                out.add(f);
                out
            }
            ExprKind::Call { f, args, .. } => {
                self.held_fails(e, env, bound, &mut out); // MO-10l: the call that makes an accessor that fails
                match &f.k {
                    ExprKind::Id(fname) if !bound.contains_key(fname) => {
                        if let Some(s) = self.lookup(env, fname) {
                            let k = self.syms[s].kind;
                            if k == SymKind::Fn && self.syms[s].fails_t.is_some() {
                                let x = self.sym_fails(s);
                                out.add(x);
                            } else if !matches!(k, SymKind::ErrClass | SymKind::Import | SymKind::Action | SymKind::Server) {
                                let x = self.fails_of(f, env, imp, bound);
                                out.add(x);
                            }
                        }
                    }
                    _ => {
                        let x = self.fails_of(f, env, imp, bound);
                        out.add(x);
                    }
                }
                for a in args {
                    let x = self.fails_of(a, env, imp, bound);
                    out.add(x);
                }
                out
            }
            ExprKind::Draft { seed, body } => {
                let x = self.fails_of(seed, env, imp, bound);
                out.add(x);
                for st in body {
                    if let StmtKind::Let { e, .. } | StmtKind::Expr(e) | StmtKind::Write { e, .. } = &st.k {
                        let x = self.fails_of(e, env, imp, bound);
                        out.add(x);
                    }
                }
                out
            }
            _ => {
                for c in children(Node::E(e), false) {
                    let x = self.fails_node(c, env, imp, bound);
                    out.add(x);
                }
                out
            }
        }
    }
    /// R-f-8: what an awaited value's promise may reject with.
    fn rejects(&mut self, e: &'a Expr, env: EId, seen: &mut HashSet<SId>) -> IndexSet<String> {
        fn root(x: &Expr) -> &Expr {
            match &x.k {
                ExprKind::Member { o, .. } | ExprKind::Index { o, .. } => root(o),
                _ => x,
            }
        }
        let error = || -> IndexSet<String> { ["Error".to_string()].into_iter().collect() };
        match &e.k {
            ExprKind::Lit(_) | ExprKind::Tpl(_) | ExprKind::Arr(_) | ExprKind::Rec(_) | ExprKind::Bin { .. } | ExprKind::Un { .. } => IndexSet::new(),
            ExprKind::If { t, f, .. } => {
                let mut a = self.rejects(t, env, seen);
                a.extend(self.rejects(f, env, seen));
                a
            }
            ExprKind::Call { f, args, .. } => {
                let r = root(f);
                if let ExprKind::Id(fname) = &f.k {
                    if self.lang(env, fname) == Some(Lang::Until) {
                        return match args.first() {
                            Some(Expr { k: ExprKind::Fn { body, stmts: None, .. }, .. }) => self.fails_of(body, env, false, &HashMap::new()).cls,
                            _ => IndexSet::new(),
                        };
                    }
                }
                if let ExprKind::Id(rn) = &r.k {
                    if let Some(s) = self.lookup(env, rn) {
                        let k = self.syms[s].kind;
                        if self.made_of_standin(s, 0) {
                            return IndexSet::new(); // MO-6g: a stand-in fails nothing, nor does what is made of one
                        }
                        if k == SymKind::Import {
                            return self.syms[s].rejects.clone().unwrap_or_else(error);
                        }
                        if k == SymKind::Server {
                            return if self.syms[s].server_rejects.is_some() { self.sym_server_rejects(s) } else { error() };
                        }
                        if k == SymKind::Fn {
                            if let Some((t, te)) = self.syms[s].fn_tail {
                                if matches!(&f.k, ExprKind::Id(_)) && !seen.contains(&s) {
                                    seen.insert(s);
                                    return self.rejects(t, te, seen);
                                }
                            }
                            if let Some(rj) = &self.syms[s].rejects {
                                return rj.clone();
                            }
                        }
                        if k == SymKind::Action {
                            return IndexSet::new();
                        }
                    }
                }
                error()
            }
            ExprKind::Id(name) => {
                if let Some(s) = self.lookup(env, name) {
                    if let Some((x, xe)) = self.syms[s].expr {
                        if !seen.contains(&s) {
                            seen.insert(s);
                            return self.rejects(x, xe, seen);
                        }
                    }
                }
                error()
            }
            _ => error(),
        }
    }
    /// R-f-3: the class a `throw` fails with — a declared class's construction, a rethrown catch binding, else Error.
    fn class_of(&self, e: &Expr, env: EId, bound: &HashMap<String, IndexSet<String>>) -> String {
        if let ExprKind::Call { f, .. } = &e.k {
            if let ExprKind::Id(n) = &f.k {
                if self.lookup(env, n).is_some_and(|s| matches!(self.syms[s].kind, SymKind::ErrClass | SymKind::Import)) {
                    return n.clone();
                }
            }
        }
        if let ExprKind::Id(n) = &e.k {
            if let Some(b) = bound.get(n) {
                return if b.len() == 1 {
                    b[0].clone()
                } else if !b.is_empty() {
                    b.iter().cloned().collect::<Vec<_>>().join("|")
                } else {
                    "Error".into()
                };
            }
        }
        "Error".into()
    }
    /// R-f-6: the failures an action body lets out.
    fn stmts_fails(&mut self, ss: &'a [Stmt], env0: EId, bound: &HashMap<String, IndexSet<String>>) -> Fails {
        let mut out = Fails::default();
        let region = self.reg(env0);
        let env = self.env(Some(env0), region);
        for s in ss {
            match &s.k {
                StmtKind::Let { name, e, .. } => {
                    let f = self.fails_of(e, env, true, bound);
                    out.add(f);
                    self.set_value(env, name, 0);
                }
                StmtKind::Expr(e) => {
                    let f = self.fails_of(e, env, true, bound);
                    out.add(f);
                }
                StmtKind::Return(e) => {
                    if let Some(e) = e {
                        let f = self.fails_of(e, env, true, bound);
                        out.add(f);
                    }
                }
                StmtKind::Write { target, e } | StmtKind::Optimistic { target, e } => {
                    for p in &target.path {
                        if let PathSeg::Expr(x) = p {
                            let f = self.fails_of(x, env, true, bound);
                            out.add(f);
                        }
                    }
                    let f = self.fails_of(e, env, true, bound);
                    out.add(f);
                }
                StmtKind::Throw(e) => {
                    let f = self.fails_of(e, env, true, bound);
                    out.add(f);
                    for c in self.class_of(e, env, bound).split('|') {
                        out.cls.insert(c.to_string());
                    }
                }
                StmtKind::Sif { c, t, f } => {
                    let x = self.fails_of(c, env, true, bound);
                    out.add(x);
                    let x = self.stmts_fails(t, env, bound);
                    out.add(x);
                    let x = self.stmts_fails(f, env, bound);
                    out.add(x);
                }
                StmtKind::For { name, e, body } => {
                    let x = self.fails_of(e, env, true, bound);
                    out.add(x);
                    let lenv = self.env(Some(env), region);
                    self.set_value(lenv, name, 0);
                    let x = self.stmts_fails(body, lenv, bound);
                    out.add(x);
                }
                StmtKind::Try { body, catch_name, catch_classes, handler, fin, .. } => {
                    let b = self.stmts_fails(body, env, bound);
                    if let Some(h) = handler {
                        let c = Catch::of(catch_classes);
                        for x in &b.cls {
                            if !c.caught(x) {
                                out.cls.insert(x.clone());
                            }
                        }
                        for pr in &b.props {
                            let mut pre = pr.pre.clone();
                            pre.push(c.clone());
                            out.props.push(PropRef { comp: pr.comp, field: pr.field.clone(), pre, from: pr.from });
                        }
                        let mut b2 = bound.clone();
                        if let Some(n) = catch_name {
                            b2.insert(n.clone(), b.cls.iter().filter(|x| c.caught(x)).cloned().collect());
                        }
                        let henv = self.env(Some(env), region);
                        if let Some(n) = catch_name {
                            self.set_value(henv, n, 0);
                        }
                        let x = self.stmts_fails(h, henv, &b2);
                        out.add(x);
                    } else {
                        out.add(b);
                    }
                    if let Some(f) = fin {
                        let x = self.stmts_fails(f, env, bound);
                        out.add(x);
                    }
                }
                StmtKind::Action(_) | StmtKind::Refresh(_) | StmtKind::Affects(_) => {}
            }
        }
        out
    }

    /// RG-6a: a fn's `use` reads above the region of each call of it, so what it needs is a `use` there (MO-12b for a JS
    /// hook) — in another fn, that fn's own need; in a component or a view, one like any.
    fn hook_uses(&mut self) {
        let own = std::mem::take(&mut self.uses);
        let mut asked: IndexMap<SId, IndexSet<String>> = IndexMap::new();
        for u in own {
            self.ask_use(u, &mut asked);
        }
        let calls = self.hook_calls.clone();
        loop {
            let mut more = false;
            for (region, f, line, display, at) in &calls {
                let keys: Vec<String> = self.syms[*f].needs.iter().cloned().chain(asked.get(f).into_iter().flatten().cloned()).collect();
                for k in keys {
                    let shown = if k == HOLD { display.clone() } else { format!("{} (in {})", key_name(&k), display) };
                    more |= self.ask_use(UseRec { region: *region, name: k, line: *line, at: *at, display: shown, above: false }, &mut asked);
                }
            }
            if !more {
                break;
            }
        }
        for (f, ks) in asked {
            self.syms[f].needs = ks.into_iter().collect();
            self.syms[f].needs.sort();
        }
    }
    /// A use in its region: whether it is a new need of the fn it is in.
    fn ask_use(&mut self, u: UseRec, asked: &mut IndexMap<SId, IndexSet<String>>) -> bool {
        let mut r = Some(u.region);
        let mut provided = false;
        while let Some(i) = r {
            provided |= self.regions[i].provides.contains(&u.name);
            if let Some(f) = self.regions[i].fn_sym {
                return !provided && asked.entry(f).or_default().insert(u.name);
            }
            if self.regions[i].is_component_root {
                break;
            }
            r = self.regions[i].parent;
        }
        if !self.uses.iter().any(|x| x.region == u.region && x.name == u.name && x.line == u.line) {
            self.uses.push(u);
        }
        false
    }

    // ---- R-f-5/6 and RG-7b over the static application tree ----
    fn resolve_tree(&mut self) {
        let readers: Vec<(RId, &'a Expr, EId, i64)> = self.readers.iter().map(|r| (r.region, r.e, r.env, r.line)).collect();
        let mut reader_f = vec![];
        for &(region, e, env, line) in &readers {
            let f = self.fails_of(e, env, false, &HashMap::new());
            reader_f.push((region, e, line, f));
        }
        let mut memo = HashMap::new();
        for &(region, e, env, line) in &readers {
            if self.rows_of(e, env).contains("client") || (self.opts.spa && self.expr_absent(e, env, None, true, &mut memo, &mut HashSet::new())) {
                self.uses.push(UseRec { region, name: HOLD.into(), line, at: e.span, display: show(e), above: false });
            }
        }
        self.hook_uses();
        let apps: Vec<(usize, Vec<(String, &'a Expr, EId)>)> = self.apps.iter().enumerate().map(|(i, a)| (i, a.args.clone())).collect();
        let mut arg_r = vec![];
        for (i, args) in &apps {
            for (field, e, env) in args {
                if self.rows_of(e, *env).contains("client") || (self.opts.spa && self.expr_absent(e, *env, None, true, &mut memo, &mut HashSet::new())) {
                    arg_r.push((*i, field.clone()));
                }
            }
        }
        let mut arg_f = vec![];
        for (i, args) in &apps {
            for (field, e, env) in args {
                let f = self.fails_of(e, *env, false, &HashMap::new());
                arg_f.push((*i, field.clone(), f));
            }
        }
        let actions: Vec<(String, &'a [Stmt], EId, i64, Span)> = self.actions.iter().map(|a| (a.name.clone(), a.body, a.env, a.line, a.at)).collect();
        let mut act_f = vec![];
        for (name, body, env, line, at) in &actions {
            let f = self.stmts_fails(body, *env, &HashMap::new());
            act_f.push((name.clone(), *line, f, *at));
        }
        let pre = |cs: &[Catch]| -> Vec<Step> { cs.iter().map(|f| Step { f: Some(f.clone()), p: None }).collect() };
        let mut occ = vec![];
        for (region, _, _, f) in &reader_f {
            for pr in &f.props {
                occ.push(Occ { comp: pr.comp, field: pr.field.clone(), pre: pre(&pr.pre), via: match pr.from { Some(b) => Via::ReaderFrom(*region, b), None => Via::Reader(*region) } });
            }
        }
        // MO-14f: a component's children, read where it applies a component the host renders through
        for (kids, comp) in &self.through_reads {
            occ.push(Occ { comp: *comp, field: "children".into(), pre: vec![], via: Via::Reader(*kids) });
        }
        // MO-6g (ref/mutants M1): a component that is not known may render the children of the one that applies it
        for (kids, comp) in &self.opaque_kids {
            occ.push(Occ { comp: *comp, field: "children".into(), pre: vec![], via: Via::Reader(*kids) });
        }
        // RG-4c: a view, where it is shown
        for (at, comp, f, from) in &self.shown_at {
            occ.push(Occ { comp: *comp, field: f.clone(), pre: vec![], via: match from { Some(b) => Via::ReaderFrom(*at, *b), None => Via::Reader(*at) } });
        }
        for (i, field, f) in &arg_f {
            for pr in &f.props {
                let a = &self.apps[*i];
                occ.push(Occ { comp: pr.comp, field: pr.field.clone(), pre: pre(&pr.pre), via: Via::Arg { comp: a.comp, field: field.clone(), site: a.site, whole: pr.field == "*" && field == "*" } });
            }
        }
        for (name, line, f, _) in &act_f {
            for pr in &f.props {
                occ.push(Occ { comp: pr.comp, field: pr.field.clone(), pre: pre(&pr.pre), via: Via::Action { line: *line, name: name.clone() } });
            }
        }
        self.occ = occ;
        self.reader_f = reader_f;
        self.arg_r = arg_r;
        self.arg_f = arg_f;

        let top = self.esc(None);
        // MO-11i: a record's children are nested in its component — which renders them among its own children, or nowhere
        let hosted_view = self.opts.file.as_deref().is_some_and(|f| f.ends_with(".host.rx"));
        // (by line, then where it is written: a tree is met in whatever order it is asked for)
        let mut nested: Vec<_> = self.nested.clone().into_iter().collect();
        nested.sort_by_key(|n| (n.0 .1, n.1 .2));
        for ((name, line), (c, word, _, at)) in nested {
            if self.pf(c, "children").iter().any(|p| p.term.is_none()) {
                continue;
            }
            self.set_line(line);
            self.at = at;
            let hint = if hosted_view { " (or, where the layout applies a component of the host's own that renders them — a router's outlet — import that component in the host's declaration, MO-14f)" } else { "" };
            self.err("NESTED_NOT_RENDERED", "MO-11i", format!("{name} is given the components under its record's `{word}`, to render among its own children, and renders none: they would never show, and nothing above them is checked — render them where they go, `{{props.children}}` in {name}'s view{hint}"));
        }
        for it in top.fails {
            self.set_line(it.line);
            self.at = it.at;
            let suffix = if it.cls == "Error" { String::new() } else { format!(": {}", it.cls) };
            self.err(
                "UNHANDLED_FAILURE",
                "R-f-5",
                format!(
                    "a reader of {} can fail with {} and no catch or errored boundary above it discharges {} — show it where it is read: `errored fallback(e{}) {{ … }} {{ … }}` around the reader (or `await … catch (e) => …` at the await, to make the rejection an answer)",
                    it.what, it.cls, it.cls, suffix
                ),
            );
        }
        for it in top.reqs {
            self.set_line(it.line);
            self.at = it.at;
            if it.name == HOLD && self.opts.spa {
                self.err(
                    "ASYNC_OUTSIDE_LOADING_BOUNDARY",
                    "CN-3d",
                    format!(
                        "{} can have no value yet, and no `loading` region above it holds it on some path that renders it: in a client-only build the first load would show nothing until it answers — put it under `loading fallback {{ … }} {{ … }}`, or give the await a first paint (`await f() -> v`). Later answers are transitions and need no region",
                        it.what
                    ),
                );
                continue;
            }
            if it.name == HOLD {
                self.err(
                    "CLIENT_QUESTION_UNHELD",
                    "SV-7b",
                    format!(
                        "{} awaits `client` JS, and no `loading` region above it holds it on any path that renders it: the server never asks a client question, so it could never finish this page — put the reader under `loading fallback {{ … }} {{ … }}`, or give the await a first paint (`await f() -> v`)",
                        it.what
                    ),
                );
                continue;
            }
            let file = it.name.split('#').next().unwrap_or("").split('/').last().unwrap_or("").to_string();
            let given = it.what.split_once("(in <").and_then(|(_, r)| r.split_once(">)")).and_then(|(c, _)| self.io_given.get(c).map(|(f, l)| (c.to_string(), f.clone(), *l)));
            let tail = match given {
                Some((c, f, l)) => format!(" — <{c}> is given to {f}(…) (line {l}), which is io here: a component a call is given is followed to where what it answers is rendered only through a call known to be pure — if {f} only builds what it is given (a table of routes), `import pure {{ {f} }}`, the fix of its IO_IN_REACTIVE, lets the checker see what is above <{c}>"),
                None => if self.opts.hosted { String::new() } else { UNHOSTED.to_string() },
            };
            self.err("CONTEXT_NOT_FOUND", "RG-7b", format!("{}: no provision of {} (declared in {}) above this region on any path that renders it{tail}", it.what, key_name(&it.name), file));
        }
        for (name, line, f, at) in act_f {
            if !f.cls.is_empty() {
                self.set_line(line);
                self.at = at;
                self.err(
                    "UNCAUGHT_ACTION_FAILURE",
                    "R-f-6",
                    format!(
                        "action {} can fail with {} and does not catch it: a handler cannot (it does not await the action) — `try {{ … }} catch (e) {{ … }}` in the body. Where a caller is to show the failure (a sign-in that shows its error), an awaited action fails with nothing (R-f-6): the step that can fail goes in the caller's own `try`, and the action is given what it answered (`try {{ let v = await load(…); {}(v) }} catch (e) {{ error := e.message }}`) — or the action catches and writes the failure into a source the caller shows",
                        name,
                        f.cls.iter().cloned().collect::<Vec<_>>().join(", "),
                        name
                    ),
                );
            }
        }
        // MO-11u: where the components a fn `renders(H)` is given are rendered, and what they let out of H's children
        self.hosts = self.sites_record(None);
        for (host, name, fname, root, line, credit, at) in self.hosted_calls.clone() {
            let e = self.esc(Some(root));
            let mut fails: Vec<String> = e.fails.iter().map(|i| i.cls.clone()).collect::<IndexSet<_>>().into_iter().collect();
            fails.sort();
            let mut requires: Vec<String> = e.reqs.iter().map(|r| r.name.clone()).collect::<IndexSet<_>>().into_iter().filter(|k| !credit.contains(k)).collect();
            requires.sort();
            // the hosts those components apply themselves, seen from their root: what H itself uses and provides is
            // above them too
            let inner: IndexMap<String, Vec<HostSite>> = self
                .sites_of(Some(root))
                .into_iter()
                .map(|(k, xs)| {
                    let xs = xs
                        .into_iter()
                        .map(|x| HostSite {
                            f: x.f,
                            p: match x.p {
                                Catch::All => Catch::All,
                                Catch::Set(mut p) => {
                                    p.extend(credit.iter().cloned());
                                    Catch::Set(p)
                                }
                            },
                        })
                        .collect();
                    (k, xs)
                })
                .collect();
            let inner = sort_sites(inner);
            self.hosted.push(Hosted { host, name, r#fn: fname, line: line as usize, fails, requires, inner, at });
        }
    }
    /// MO-11u: every application of a component a fn `renders(…)` beneath, as seen from the root of the component it is
    /// written in (`None`: the program's) — through the components that component is applied in, by their own lists.
    fn sites_of(&mut self, c: Option<RId>) -> IndexMap<String, Vec<HostSite>> {
        if let Some(sig) = c.and_then(|ci| self.regions[ci].sig.as_ref()) {
            return sig.hosts.clone();
        }
        if let Some(m) = self.s_memo.get(&c) {
            return m.clone();
        }
        if !self.s_busy.insert(c) {
            return IndexMap::new();
        }
        let mut out: IndexMap<String, Vec<HostSite>> = IndexMap::new();
        fn add(out: &mut IndexMap<String, Vec<HostSite>>, k: &str, chain: &[Step]) {
            let x = HostSite { f: along(chain, true), p: along(chain, false) };
            let xs = out.entry(k.to_string()).or_default();
            if !xs.iter().any(|y| site_key(y) == site_key(&x)) {
                xs.push(x);
            }
        }
        for (key, comp, region) in self.host_sites.clone() {
            if self.regions[region].component != c {
                continue;
            }
            // what H itself uses is above what it renders
            let uses: IndexSet<String> = self.regions[comp].sig.as_ref().map(|s| s.requires.iter().cloned().collect()).unwrap_or_default();
            for q in self.routes(region) {
                let mut chain = vec![Step { f: None, p: Some(Catch::Set(uses.clone())) }];
                chain.extend(q);
                add(&mut out, &key, &chain);
            }
        }
        let apps: Vec<(RId, RId)> = self.apps.iter().map(|a| (a.comp, a.site)).collect();
        for (comp, site) in apps {
            if self.regions[site].component != c {
                continue;
            }
            for (k, xs) in self.sites_of(Some(comp)) {
                for x in xs {
                    for q in self.routes(site) {
                        let mut chain = vec![Step { f: Some(x.f.clone()), p: Some(x.p.clone()) }];
                        chain.extend(q);
                        add(&mut out, &k, &chain);
                    }
                }
            }
        }
        self.s_busy.remove(&c);
        self.s_memo.insert(c, out.clone());
        out
    }
    /// MO-11u: `sites_of`, in the order a signature prints (by key, then by what each site discharges and provides).
    fn sites_record(&mut self, c: Option<RId>) -> IndexMap<String, Vec<HostSite>> {
        sort_sites(self.sites_of(c))
    }
    /// The steps from a region up to its component's root (or the program's), through children's reads.
    fn routes(&mut self, r0: RId) -> Vec<Vec<Step>> {
        if let Some(m) = self.r_memo.get(&r0) {
            return m.clone();
        }
        if self.r_busy.contains(&r0) {
            return vec![];
        }
        self.r_busy.insert(r0);
        let mut local: Vec<Step> = vec![];
        let mut out: Vec<Vec<Step>> = vec![];
        let mut r = Some(r0);
        while let Some(ri) = r {
            let (catches, provides, kids, root, opaque) = {
                let reg = &self.regions[ri];
                (reg.catches.clone(), reg.provides.clone(), reg.kids.map(|k| (k, reg.kids_view.clone().unwrap_or_else(|| "children".into()))), reg.is_component_root || reg.parent.is_none(), reg.opaque)
            };
            if opaque {
                local.push(Step { f: Some(Catch::All), p: Some(Catch::All) });
            } else if catches.is_some() || !provides.is_empty() {
                local.push(Step { f: catches, p: if provides.is_empty() { None } else { Some(Catch::Set(provides)) } });
            }
            if let Some(((comp, site), view)) = kids {
                for p in self.pf(comp, &view) {
                    if p.term.is_none() {
                        for q in self.routes(site) {
                            let mut c = local.clone();
                            c.extend(p.chain.iter().cloned());
                            c.extend(q);
                            out.push(c);
                        }
                    }
                }
                break;
            }
            if root {
                out = vec![local.clone()];
                break;
            }
            r = self.regions[ri].parent;
        }
        let out = dedupe_chains(out);
        self.r_busy.remove(&r0);
        self.r_memo.insert(r0, out.clone());
        out
    }
    fn via(&mut self, v: &Via, want: Option<&str>) -> Vec<PFEntry> {
        match v {
            Via::Reader(region) => self.routes(*region).into_iter().map(|q| PFEntry { chain: q, term: None }).collect(),
            Via::ReaderFrom(region, from) => {
                let (a, b) = (self.routes(*region), self.routes(*from));
                a.iter().flat_map(|q| b.iter().map(move |q2| PFEntry { chain: q.iter().chain(q2.iter()).cloned().collect(), term: None })).collect()
            }
            Via::Arg { comp, field, site, whole } => {
                let mut out = vec![];
                let field = match want {
                    Some(w) if *whole => w,
                    _ => field.as_str(),
                };
                for p in self.pf(*comp, field) {
                    if p.term.is_some() {
                        out.push(p);
                    } else {
                        for q in self.routes(*site) {
                            let mut c = p.chain.clone();
                            c.extend(q);
                            out.push(PFEntry { chain: c, term: None });
                        }
                    }
                }
                out
            }
            Via::Action { line, name } => vec![PFEntry { chain: vec![], term: Some((*line, name.clone())) }],
        }
    }
    /// Where a component's prop field goes once read — up to its root, or out of an action.
    fn pf(&mut self, g: RId, field: &str) -> Vec<PFEntry> {
        if let Some(sig) = &self.regions[g].sig {
            // a spread ("*") goes wherever any field goes
            let ss: Vec<_> = if field == "*" { sig.props.values().collect() } else { sig.props.get(field).or_else(|| sig.props.get("*")).into_iter().collect() };
            let mut out = vec![];
            for s in ss {
                out.push(PFEntry { chain: vec![Step { f: Some(s.f.clone()), p: Some(s.p.clone()) }], term: None });
                if let Some((af, an)) = &s.action {
                    out.push(PFEntry { chain: vec![Step { f: Some(af.clone()), p: None }], term: Some((-1, an.clone())) });
                }
            }
            return out;
        }
        let k = (self.regions[g].id, field.to_string());
        if let Some(m) = self.pf_memo.get(&k) {
            return m.clone();
        }
        if self.pf_busy.contains(&k) {
            return vec![];
        }
        self.pf_busy.insert(k.clone());
        let mut out = vec![];
        let occ = self.occ.clone();
        for o in &occ {
            if o.comp == g && (o.field == field || o.field == "*" || field == "*") {
                for v in self.via(&o.via, (o.field == "*").then_some(field)) {
                    let mut c = o.pre.clone();
                    c.extend(v.chain);
                    out.push(PFEntry { chain: c, term: v.term });
                }
            }
        }
        let res = dedupe_entries(out);
        self.pf_busy.remove(&k);
        self.pf_memo.insert(k, res.clone());
        res
    }
    /// What escapes each component's root (and the program's): failures and provisions.
    fn esc(&mut self, c: Option<RId>) -> Esc {
        if let Some(ci) = c {
            if let Some(sig) = &self.regions[ci].sig {
                return Esc {
                    fails: sig.own.iter().map(|o| Item { cls: o.cls.clone(), line: -1, at: Span::NONE, what: match &o.at { Some(at) => format!("{} at {}", o.what, at), None => o.what.clone() } }).collect(),
                    reqs: sig.requires.iter().map(|n| Req { name: n.clone(), line: -1, at: Span::NONE, what: if n == HOLD { "a reader of a client question".into() } else { format!("use {}", key_name(n)) } }).collect(),
                };
            }
        }
        if let Some(m) = self.esc_memo.get(&c) {
            return m.clone();
        }
        if self.esc_busy.contains(&c) {
            return Esc::default();
        }
        self.esc_busy.insert(c);
        let mut res = Esc::default();
        let mut seen: HashSet<String> = HashSet::new();
        let push_f = |res: &mut Esc, seen: &mut HashSet<String>, it: Item| {
            if seen.insert(format!("F{}@{}:{}", it.cls, it.line, it.what)) {
                res.fails.push(it);
            }
        };
        let push_r = |res: &mut Esc, seen: &mut HashSet<String>, it: Req| {
            if seen.insert(format!("R{}@{}:{}", it.name, it.line, it.what)) {
                res.reqs.push(it);
            }
        };
        let comp_of = |s: &Self, r: RId| s.regions[r].component;
        if self.esc_groups.is_none() {
            let mut g: HashMap<Option<RId>, [Vec<usize>; 5]> = HashMap::new();
            for (i, x) in self.reader_f.iter().enumerate() {
                g.entry(comp_of(self, x.0)).or_default()[0].push(i);
            }
            for (i, u) in self.uses.iter().enumerate() {
                g.entry(comp_of(self, u.region)).or_default()[1].push(i);
            }
            for (i, (ai, _)) in self.arg_r.iter().enumerate() {
                g.entry(comp_of(self, self.apps[*ai].site)).or_default()[2].push(i);
            }
            for (ai, a) in self.apps.iter().enumerate() {
                g.entry(comp_of(self, a.site)).or_default()[3].push(ai);
            }
            for (i, (ai, _, _)) in self.arg_f.iter().enumerate() {
                g.entry(comp_of(self, self.apps[*ai].site)).or_default()[4].push(i);
            }
            self.esc_groups = Some(g);
        }
        let [g_readers, g_uses, g_arg_r, g_apps, g_arg_f] = self.esc_groups.as_ref().and_then(|g| g.get(&c)).cloned().unwrap_or_default();
        for i in g_readers {
            let (region, e, line) = (self.reader_f[i].0, self.reader_f[i].1, self.reader_f[i].2);
            let cls = self.reader_f[i].3.cls.clone();
            for cl in cls {
                if self.routes(region).iter().any(|q| esc_f(q, &cl)) {
                    push_f(&mut res, &mut seen, Item { cls: cl, line, at: e.span, what: show(e) });
                }
            }
        }
        for i in g_uses {
            let u = &self.uses[i];
            let (region, name, line, display, above, uat) = (u.region, u.name.clone(), u.line, u.display.clone(), u.above, u.at);
            if self.routes(region).iter().any(|q| if above { esc_above(q, &name) } else { esc_p(q, &name) }) {
                let what = if name == HOLD { format!("a reader of {}", display) } else { format!("use {}", display) };
                push_r(&mut res, &mut seen, Req { name, line, at: uat, what });
            }
        }
        for i in g_arg_r {
            let (ai, field) = self.arg_r[i].clone();
            let (acomp, asite, aline, atag, aat) = (self.apps[ai].comp, self.apps[ai].site, self.apps[ai].line, self.apps[ai].tag.clone(), self.apps[ai].at);
            for p in self.pf(acomp, &field) {
                if p.term.is_none()
                    && self.routes(asite).iter().any(|q| {
                        let mut ch = p.chain.clone();
                        ch.extend(q.iter().cloned());
                        esc_p(&ch, HOLD)
                    })
                {
                    push_r(&mut res, &mut seen, Req { name: HOLD.into(), line: aline, at: aat, what: format!("<{} {}>, read in {},", atag, arg_show(&field), atag) });
                    break;
                }
            }
        }
        for ai in g_apps {
            let (acomp, asite, aline, atag, aat) = (self.apps[ai].comp, self.apps[ai].site, self.apps[ai].line, self.apps[ai].tag.clone(), self.apps[ai].at);
            let e = self.esc(Some(acomp));
            for it in e.fails {
                if self.routes(asite).iter().any(|q| esc_f(q, &it.cls)) {
                    let (line, at) = if it.line < 0 { (aline, aat) } else { (it.line, it.at) };
                    push_f(&mut res, &mut seen, Item { cls: it.cls, line, at, what: format!("{} (in <{}>)", it.what, atag) });
                }
            }
            for it in e.reqs {
                if self.routes(asite).iter().any(|q| esc_p(q, &it.name)) {
                    let (line, at) = if it.line < 0 { (aline, aat) } else { (it.line, it.at) };
                    push_r(&mut res, &mut seen, Req { name: it.name, line, at, what: format!("{} (in <{}>)", it.what, atag) });
                }
            }
        }
        for i in g_arg_f {
            let (ai, field, f) = self.arg_f[i].clone();
            let (acomp, asite, aline, atag, aat) = (self.apps[ai].comp, self.apps[ai].site, self.apps[ai].line, self.apps[ai].tag.clone(), self.apps[ai].at);
            for cl in &f.cls {
                for p in self.pf(acomp, &field) {
                    if let Some((_, tname)) = &p.term {
                        if esc_f(&p.chain, cl) {
                            self.set_line(aline);
                            self.at = aat;
                            self.err(
                                "UNCAUGHT_ACTION_FAILURE",
                                "R-f-6",
                                format!("action {} in <{}> reads props.{}, which can fail with {} here (line {}), and does not catch it", tname, atag, field, cl, aline),
                            );
                        }
                        continue;
                    }
                    if self.routes(asite).iter().any(|q| {
                        let mut ch = p.chain.clone();
                        ch.extend(q.iter().cloned());
                        esc_f(&ch, cl)
                    }) {
                        push_f(&mut res, &mut seen, Item { cls: cl.clone(), line: aline, at: aat, what: format!("<{} {}>", atag, arg_show(&field)) });
                        break;
                    }
                }
            }
        }
        self.esc_busy.remove(&c);
        self.esc_memo.insert(c, res.clone());
        res
    }
    /// MO-3: the summary an importing module checks a component against.
    /// The fields a component's summary names: those it reads, and those of a component its whole props are spread on.
    fn fields_of(&self, g: RId, seen: &mut HashSet<RId>) -> IndexSet<String> {
        if let Some(sig) = &self.regions[g].sig {
            return sig.props.keys().cloned().collect();
        }
        let mut out = IndexSet::new();
        if !seen.insert(g) {
            return out;
        }
        for o in self.occ.iter().filter(|o| o.comp == g) {
            out.insert(o.field.clone());
            if let Via::Arg { comp, whole: true, .. } = &o.via {
                out.extend(self.fields_of(*comp, seen));
            }
        }
        out
    }
    fn comp_sig(&mut self, g: RId) -> CompSig {
        let own: IndexSet<String> = self.occ.iter().filter(|o| o.comp == g).map(|o| o.field.clone()).collect();
        let fields = self.fields_of(g, &mut HashSet::new());
        let mut props = IndexMap::new();
        for f in fields.clone() {
            let es = self.pf(g, &f);
            let mut df = Catch::All;
            let mut dp = Catch::All;
            let mut da: Option<Catch> = None;
            let mut an = String::new();
            let mut rendered = false;
            for e in &es {
                if let Some((_, tname)) = &e.term {
                    let a = along(&e.chain, true);
                    da = Some(match da {
                        None => a,
                        Some(d) => meet(d, &a),
                    });
                    an = tname.clone();
                } else {
                    rendered = true;
                    df = meet(df, &along(&e.chain, true));
                    dp = meet(dp, &along(&e.chain, false));
                }
            }
            let takes = self.prop_held.get(&g).map(|hs| hs.iter().filter_map(|(p, h, c)| p.strip_prefix(&format!("{f}.")).map(|r| (r.to_string(), *h, c.clone()))).collect()).unwrap_or_default();
            let view = self.comp_syms.get(&g).copied().and_then(|c| self.shown_by(c).get(&f).cloned().map(|v| (c, v))).map(|(c, v)| {
                let mut fields: Vec<String> = self.placed.get(&(g, f.clone())).into_iter().flatten().flatten().map(|x| x.0.clone()).collect();
                fields.sort();
                fields.dedup();
                let mut values: Vec<String> = fields.iter().filter(|x| self.view_value(c, &f, x, &mut HashSet::new())).cloned().collect();
                if fields.iter().any(|x| x == "*") {
                    values = if values.len() == fields.len() { vec!["*".into()] } else { values.into_iter().filter(|x| x != "*").collect() };
                }
                let ty = v.param.map(|t| one_line(&t)).and_then(|t| printed_type(&t));
                ViewSig { optional: v.optional, mixed: v.mixed, ty, values }
            });
            // SC-4b
            let pure = is_handler(&f) && ty_answers_value(self.props_ty.get(&g).and_then(|t| ty_step(t, &TStep::Field(f.clone()))).as_deref());
            props.insert(f, PropSig { f: df, p: dp, rendered, pure, action: da.map(|d| (d, an)), component: false, components: false, takes, view });
        }
        // a field that came with a spread is named where it goes somewhere the spread as a whole does not
        if let Some(all) = props.get("*").cloned() {
            let k = |x: &PropSig| format!("{}~{}~{}~{}~{}", ck(&Some(x.f.clone())), ck(&Some(x.p.clone())), x.rendered, x.pure, x.action.as_ref().map(|(c, n)| format!("{}{n}", ck(&Some(c.clone())))).unwrap_or_default());
            for f in &fields {
                if !own.contains(f) && props.get(f).is_some_and(|x| k(x) == k(&all) && x.view.is_none() && x.takes.is_empty()) {
                    props.shift_remove(f);
                }
            }
        }
        let e = self.esc(Some(g));
        let file = self.opts.file.clone().unwrap_or_else(|| "main.rx".into()).split('/').last().unwrap_or("").to_string();
        let shape = match self.comp_syms.get(&g).copied() {
            Some(cs) => self.shape(cs),
            None => Shape::default(),
        };
        let requires: IndexSet<String> = e.reqs.iter().map(|r| r.name.clone()).collect();
        let mut stored: IndexMap<String, Vec<String>> = IndexMap::new();
        if let Some(st) = self.retains.get(&g) {
            for (f, ts) in st {
                // an exported component's outside is its module
                let mut v: Vec<String> = ts.iter().map(|t| if t.starts_with("d:") { "module".to_string() } else { t[2..].to_string() }).collect::<IndexSet<_>>().into_iter().collect();
                v.sort();
                stored.insert(f.clone(), v);
            }
        }
        let hosts = self.sites_record(Some(g));
        CompSig { tparams: None, made: false, own: e.fails.iter().map(|i| Own { cls: i.cls.clone(), what: i.what.clone(), at: Some(format!("{}:{}", file, i.line)) }).collect(), requires: requires.into_iter().collect(), props, shape: Some(shape), stored, hosts, through: false }
    }
}

/// RG-7e: a context's written rows — the row words before its type.
fn contract_of(ty: Option<&str>) -> (IndexSet<String>, IndexSet<String>) {
    let mut rows = IndexSet::new();
    let mut fails = IndexSet::new();
    if let Some(m) = ty.and_then(|t| ROW_WORDS.find(t)) {
        for w in split_rows(js_trim(m.as_str())) {
            if let Some(inner) = w.strip_prefix("fails(") {
                let inner = &inner[..inner.len().saturating_sub(1)];
                for x in inner.split('|').map(js_trim).filter(|x| !x.is_empty()) {
                    fails.insert(x.to_string());
                }
            } else {
                rows.insert(w);
            }
        }
    }
    (rows, fails)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::modules::load_modules;

    /// MO-11i (proposals/bugs/39): a line's, where each is written — not by name, nor as a tree is met (ref/units.ts).
    #[test]
    fn nested_components_of_a_line_are_reported_as_written() {
        let src = "import { createRouter } from \"./r.js\"\ncomponent Z() { <b>z</b> }\ncomponent A() { <b>a</b> }\ncomponent M() { <b>m</b> }\ncomponent End() { <b>end</b> }\nQ = createRouter({ routes: [{ component: M, children: [{ component: End }] }] })\nR = createRouter({ routes: [{ component: Z, children: [{ component: M, children: [{ component: End }] }] }, { children: [{ component: End }], component: A }] })\nexport default component App() { <main><Q /><R /></main> }";
        let read = |p: &str| match p {
            "/main.rx" => Some(src.to_string()),
            "/r.d.rx" => Some("export pure fn createRouter(config: { routes: any[] }): Component nests(children in component)".to_string()),
            _ => None,
        };
        let set = load_modules("/main.rx", &read).unwrap();
        let got: Vec<_> = check_modules(&set, false).diags.iter().map(|d| (d.line, d.code.clone(), d.msg.split(' ').next().unwrap().to_string())).collect();
        assert_eq!(got, ["M", "Z", "A"].map(|n| (8, "NESTED_NOT_RENDERED".to_string(), n.to_string())));
    }

    fn codes(src: &str, spa: bool) -> Vec<(i64, String)> {
        let read = |p: &str| if p == "/app.rx" { Some(src.to_string()) } else { None };
        let set = crate::modules::load_conformance("/app.rx", &read).unwrap();
        check_modules(&set, spa).diags.iter().map(|d| (d.line, d.code.clone())).collect()
    }

    // ---- MO-10k (ruled 2026-11-22): the guarantees, over every way a value is handed on ----
    // Not a list of cases: each confined value is put through every wrapper below and every pair of them (one inside
    // the other), and each result into every way out. The reference runs the same matrix (`ref/units.ts`).
    const LIB: &str = "export fn stashJs(x: any): void\nexport pure fn createClock(): any instantiates\nexport pure fn createLabel(width: number): any instantiates\nexport pure fn createStore<T>(init: T): [T, (update: (draft state: T) => T | void) => void]\nexport fn later(f: handler () => void): void\n";
    /// The ways an expression hands a value on: `X` is the value.
    const WRAPS: &[&str] = &[
        "X", "[X]", "[X][0]", "({ a: X })", "({ a: X }).a", "keep(X)", "keep(keep(X))", "id(id(X))", "o.f(X)", "[(y) => y][0](X)", "(true ? keep : keep)(X)", "mk(X)()",
        "(() => X)()", "[].concat([X])", "[].concat([X])[0]", "(true ? X : null)", "(X ?? null)", "(X || null)", "map([X], (y) => y)", "map([X], (y) => y)[0]",
        "filter([X], (y) => true)", "[X, 1].filter((y) => true)", "[...[X]]", "({ ...({ a: X }) })", "X.part", "X[\"part\"]", "X[k]", "(peek X)",
    ];
    fn wrapped(of: &str) -> Vec<String> {
        let one: Vec<String> = WRAPS.iter().map(|w| w.replace('X', of)).collect();
        let mut out = one.clone();
        for w in WRAPS {
            for inner in &one[1..] {
                out.push(w.replace('X', inner));
            }
        }
        out
    }
    fn codes_of(main: &str) -> Vec<String> {
        let main = format!("import {{ stashJs, createClock, createLabel, createStore, later }} from \"./lib.js\"\nfn keep(x) {{ x }}\nfn mk(x) {{ () => x }}\nsource held: any := null\ncontext ctx: any\ncomponent Cell() {{ <b>c</b> }}\ncomponent Grid(props: {{ t: any }}) {{ <button onClick={{() => {{ held := props.t }}}}>ok</button> }}\n{main}");
        let read = |p: &str| match p {
            "/app.rx" => Some(main.clone()),
            "/lib.d.rx" => Some(LIB.to_string()),
            _ => None,
        };
        let set = load_modules("/app.rx", &read).unwrap_or_else(|e| panic!("{}\n{main}", e.0));
        check_modules(&set, false).diags.iter().map(|d| d.code.clone()).collect()
    }
    const LOCALS: &str = "  o = { f: (x) => x }\n  id = (x) => x\n  k = \"part\"\n";

    /// 06 AC-3 (2026-11-22): a guess in a run that starts nothing to wait for has no hold, and the first guess written
    /// after an `await` is advised. `ref/units.ts` holds the same cases.
    #[test]
    fn an_optional_parameter_is_the_last_and_is_printed() {
        // E-9a, MO-9b; `ref/units.ts` holds the same cases
        let says = |ps: &str| match crate::parse::parse_program(&format!("export fn f({ps}) => 1\n")) {
            Ok(p) => match &p.decls[0] {
                Decl::Fn { params, .. } => params.iter().map(|q| format!("{} {} {} {}", if q.r#ref { "ref" } else { "" }, q.name, if q.opt { "?" } else { "" }, q.ty.as_deref().unwrap_or(""))).collect::<Vec<_>>().join(","),
                _ => String::new(),
            },
            Err(e) => if e.to_string().contains("E-9a") { "E-9a" } else { "PARSE" }.to_string(),
        };
        assert_eq!(
            ["a: number, b?: number", "a?, b?", "ref a, b?: { x?: number }", "a ? : number", "a? : T", "a?: number, b", "a?: number, ref b", "ref a?: number", "...a"].map(says),
            [" a  number, b ? number", " a ? , b ? ", "ref a  , b ? { x?: number }", "PARSE", " a ? T", "E-9a", "E-9a", "ref a ? number", "PARSE"]
        );
        let src = "export fn f(a: number, b?: { x?: number }, c?) => 1\nexport fn g(ref a: number, b?: () => void) { x = a + 1\n  x }\n";
        let set = load_modules("/a.rx", &|p: &str| (p == "/a.rx").then(|| src.to_string())).unwrap();
        let text = crate::signature::print_signature(&check_modules(&set, false).sigs["/a.rx"]);
        assert_eq!(text.trim().split('\n').skip(1).collect::<Vec<_>>(), ["export pure fn f(a: number, b?: { x?: number }, c?)", "export pure fn g(ref a: number, b?: () => void) instantiates"]);
        let back = crate::signature::parse_signature(&text, "/a.rx").unwrap();
        assert_eq!(crate::signature::print_signature(&back), text);
        let opts: Vec<Vec<(String, bool)>> = back.exports.values().map(|e| if let ExportSig::Fn { params, .. } = e { params.iter().map(|p| (p.name.clone(), p.opt)).collect() } else { vec![] }).collect();
        assert_eq!(opts, [vec![("a".to_string(), false), ("b".to_string(), true), ("c".to_string(), true)], vec![("a".to_string(), false), ("b".to_string(), true)]]);
    }

    #[test]
    fn a_namespace_is_the_named_imports_of_its_members() {
        // MO-6d; `ref/units.ts` holds the same case
        let p = crate::parse::parse_program("import * as Select from \"./select.rx\"\nimport * as M from \"./menu.rx\"\nfn label(o: Select.Opt, xs: Array<Select.Opt | M.Entry>): string => o.label\nexport default component App() {\n  o: Select.Opt = { value: \"Select.Item\" }\n  <Select.Root><Select.Item value={o.value}>Select.Label <M.Item.Sub /></Select.Item></Select.Root>\n}\n").unwrap();
        let imports: Vec<(String, String)> = p.decls.iter().filter_map(|d| if let Decl::Import { ns: Some(ns), names, .. } = d { Some((ns.clone(), names.iter().map(|n| format!("{} as {}", n.name, n.alias)).collect::<Vec<_>>().join(", "))) } else { None }).collect();
        assert_eq!(imports, [("Select".to_string(), "Item as Select$Item, Opt as Select$Opt, Root as Select$Root".to_string()), ("M".to_string(), "Entry as M$Entry, Item as M$Item".to_string())]);
        let text = crate::json::program(&p);
        for t in ["Array<Select$Opt | M$Entry>", r#""tag":"Select$Root""#, r#""tag":"Select$Item""#, r#""tag":"M$Item.Sub""#, "Select.Item", "Select.Label "] {
            assert!(text.contains(t), "{t}");
        }
        for bad in ["import * as select from \"./s.rx\"\n", "import * Select from \"./s.rx\"\n"] {
            assert!(crate::parse::parse_program(bad).is_err());
        }
    }

    #[test]
    fn a_generic_alias_is_read_with_its_arguments() {
        // 07 §2; `ref/units.ts` holds the same cases
        use crate::modules::{apply_alias, expand_type, type_param_names};
        let says = |body: &str, tp: &str, args: &[&str]| apply_alias(body, tp, &args.iter().map(|a| a.to_string()).collect::<Vec<_>>()).unwrap_or_else(|| "-".to_string());
        assert_eq!(
            [
                says("{ children: C; n: A }", "<A, C = View>", &["number"]),
                says("{ children: C; n: A }", "<A, C>", &["number"]),
                says("{ T: T; f: (T: number) => T; g: X.T }", "<T>", &["string"]),
                says("{ v: T }", "<T>", &["a | b"]),
                says("T extends (infer U)[] ? U : never", "<T>", &["number[]"]),
                says("T extends (infer T)[] ? T : never", "<T>", &["x"]),
                says("{ [T in K]: 1 }", "<T, K>", &["a", "b"]),
                says("{ f: <T>(x: T) => T }", "<T>", &["a"]),
                says("{ v: T }", "<T>", &["a", "b"]),
                says("{ a: \"T\"; b: T }", "<T extends string = \"x\">", &[]),
                says("(x: T) => U", "<T, U = (y: T) => void>", &["n"]),
            ],
            ["{ children: View; n: number }", "-", "{ T: string; f: (T: number) => string; g: X.T }", "{ v: (a | b) }", "number[] extends (infer U)[] ? U : never", "-", "-", "-", "-", "{ a: \"T\"; b: \"x\" }", "(x: n) => ((y: T) => void)"]
        );
        assert_eq!(type_param_names("<const T extends readonly string[], in out U = T, V>"), ["T", "U", "V"]);
        let types: crate::modules::Types = [("Slot", "{ children: C }"), ("Slot<", "<C = View>"), ("Render", "(r: { item: T }) => View"), ("Render<", "<T>")].into_iter().map(|(k, v)| (k.to_string(), v.to_string())).collect();
        assert_eq!(
            ["Slot", "Slot<number>[]", "View | Render<Row>", "Other<Row>"].map(|t| expand_type(t, &types, 0)),
            ["{ children: View }", "{ children: number }[]", "View | ((r: { item: Row }) => View)", "Other<Row>"]
        );
        let src = "export type Item<T, U = string> = { v: T; label: U }\nexport type Render<T> = (r: { item: T }) => View\nexport component List<T extends { id: number }>(props: { items: T[]; children: Render<T> }) { <ul>{for x in props.items { <li><props.children item={x} /></li> }}</ul> }\n";
        let set = load_modules("/a.rx", &|p: &str| (p == "/a.rx").then(|| src.to_string())).unwrap();
        let text = crate::signature::print_signature(&check_modules(&set, false).sigs["/a.rx"]);
        assert_eq!(
            text.trim().split('\n').skip(1).collect::<Vec<_>>(),
            ["export type Item<T, U = string> = { v: T; label: U }", "export type Render<T> = (r: { item: T }) => View", "export component List<T extends { id: number }>(props: { items; children: view { item: T } value(item) }) shape(roots ul; closes-p; children-at ul li)"]
        );
        assert_eq!(crate::signature::print_signature(&crate::signature::parse_signature(&text, "/a.rx").unwrap()), text);
    }

    #[test]
    fn a_generic_fns_type_parameters_are_text_and_printed() {
        // 07 §2, MO-9b; `ref/units.ts` holds the same cases
        let says = |s: &str| match crate::parse::parse_program(&format!("fn f{s} => 1\n")) {
            Ok(p) => match &p.decls[0] {
                Decl::Fn { tparams, params, .. } => format!("{} {}", tparams.as_deref().unwrap_or("-"), params.iter().map(|p| p.name.as_str()).collect::<Vec<_>>().join(",")),
                _ => String::new(),
            },
            Err(_) => "PARSE".to_string(),
        };
        assert_eq!(
            ["(a)", "<T>(a: T)", "<T extends (x: number) => string, U = T>(a: T)", "<const T extends { a: Array<Array<number>> }>(a)", "<T>\n  (a)", "<T", "<T>", "(a)<T>"].map(says),
            ["- a", "<T> a", "<T extends (x: number) => string, U = T> a", "<const T extends { a: Array<Array<number>> }> a", "<T> a", "PARSE", "PARSE", "PARSE"]
        );
        let src = "export fn f<T>(xs: T[], by: (x: T) => number) => 1\nexport fn g<\n  T extends (x: Array<Array<number>>) => string,\n  U = T\n>(ref a: T) { x = a == null\n  x }\nexport fn h(a) => 1\n";
        let set = load_modules("/a.rx", &|p: &str| (p == "/a.rx").then(|| src.to_string())).unwrap();
        let text = crate::signature::print_signature(&check_modules(&set, false).sigs["/a.rx"]);
        assert_eq!(
            text.trim().split('\n').skip(1).collect::<Vec<_>>(),
            ["export pure fn f<T>(xs: T[], by: (x: T) => number)", "export pure fn g< T extends (x: Array<Array<number>>) => string, U = T >(ref a: T) instantiates", "export pure fn h(a)"]
        );
        assert_eq!(crate::signature::print_signature(&crate::signature::parse_signature(&text, "/a.rx").unwrap()), text);
    }

    #[test]
    fn a_fn_that_only_names_values_is_lifted() {
        // E-9b; `ref/units.ts` holds the same cases
        const LIB: &str = "import pure { createClock, jsPure, ask } from \"./js.js\"\nimport { lib, libMade } from \"./lib.rx\"\nsource s := 1\ncontext ctx: number = 1\nfn plain(a) => a\nfn named(a) { z = a\n  z }\nfn made(a) { source q := a\n  q }\nfn named2(a) { z = made(a)\n  z }\n";
        const JS: &str = "export pure fn createClock(): { now: ref number } instantiates\nexport pure fn jsPure(a: number): number\nexport pure fn ask(a: number): Promise<number>\n";
        const RX: &str = "export fn lib(a) { z = a\n  z }\nexport fn libMade(a) { source q := a\n  q }\n";
        let set = load_modules("/lib.rx", &|p: &str| (p == "/lib.rx").then(|| RX.to_string())).unwrap();
        let sig = crate::signature::print_signature(&check_modules(&set, false).sigs["/lib.rx"]);
        let cases = [("n + 1", "lifted"), ("x = n + 1; x", "lifted"), ("x = y; y = n; x", "lifted"), ("{ a, b } = r; a + b", "lifted"), ("x: number = n; x", "lifted"), ("x = plain(n); x", "lifted"), ("x = named(n); x", "lifted"), ("x = f(n); x", "lifted"), ("x = lib(n); x", "lifted"), ("x = peek s; x", "lifted"), ("x = latest s; x", "lifted"), ("x = () => n; x", "lifted"), ("x = jsPure(n); x", "lifted"), ("x = len(r); x", "lifted"),
      ("source x := 1; x", "bound"), ("x = made(n); x", "bound"), ("x = libMade(n); x", "bound"), ("x = named2(n); x", "bound"), ("x = createClock(); x.now", "bound"), ("x = await ask(n); x", "bound"), ("x = n; await ask(x)", "bound"), ("x = pre s -> 0; x", "bound"), ("x = n; pre s -> x", "bound"), ("x = use ctx; x", "bound"), ("x = n; use ctx", "bound"), ("deferred x = n; x", "bound"), ("x key id = r; x", "bound"), ("effect (n) { log(n) }; n", "bound"), ("x = n; effect (x) { log(x) }; x", "bound"), ("type T = number; n", "lifted"), ("x = n; type T = number; x", "lifted"), ("provide ctx = n; n", "bound"), ("action a() { s := 1 }; a", "bound"), ("fn g() => n; g()", "bound")];
        for signed in [false, true] {
            for (body, want) in cases {
                let src = format!("{LIB}export fn f(n, r) {{ {} }}\n", body.split("; ").collect::<Vec<_>>().join("\n  "));
                let read = |p: &str| match p {
                    "/app.rx" => Some(src.clone()),
                    "/js.d.rx" => Some(JS.to_string()),
                    "/lib.rx" if !signed => Some(RX.to_string()),
                    "/lib.d.rx" if signed => Some(sig.clone()),
                    _ => None,
                };
                let set = load_modules("/app.rx", &read).unwrap_or_else(|e| panic!("{}\n{src}", e.0));
                let got = match &check_modules(&set, false).sigs["/app.rx"].exports["f"] {
                    ExportSig::Fn { instantiating: true, .. } => "bound",
                    ExportSig::Fn { .. } => "lifted",
                    _ => "",
                };
                assert_eq!((body, got), (body, want));
            }
        }
        let codes = |main: &str| -> Vec<String> { check_modules(&load_modules("/m.rx", &|p: &str| (p == "/m.rx").then(|| main.to_string())).unwrap(), false).diags.iter().map(|d| d.code.clone()).collect() };
        assert_eq!(codes("export default component App() {\n  fn half(n: number) { h = n / 2\n    h }\n  <p>{half(1)}</p>\n}\n"), Vec::<String>::new());
        assert_eq!(codes("fn mk(n) => n\nfn f(n) { x = mk(n)\n  x }\ncomponent Other() {\n  fn mk(n) { source q := n\n    q }\n  v = mk(1)\n  <b>{v}</b>\n}\nexport default component App() { <p>{f(1)} <Other /></p> }\n"), ["INSTANTIATION_NOT_BOUND"]);
        let bound = |a: &str| codes(&format!("fn f(n) {{ x = n + 1\n  x }}\nexport default component App() {{\n  source s := 1\n  v = f({a})\n  <p onClick={{() => {{ s := 2 }}}}>{{v}}</p>\n}}\n"));
        assert_eq!([bound("s"), bound("1"), bound("peek s")], [vec![], vec![], vec!["SNAPSHOT_KEPT".to_string()]]);
    }

    #[test]
    fn the_parts_of_what_a_fn_answers_are_in_its_signature() {
        // MO-13i, MO-9b
        let src = "import pure { ask } from \"./ask.js\"\nexport fn many(ref n: number, first: number, cb: () => void) {\n  source s := first\n  x = n * 2\n  alias = x\n  action set(v: number) { s := v }\n  act = set\n  { x: x, alias: alias, act: act, \"data-x\": s, first: first, sum: first + 1, obj: first.y, cb: cb, f: (k) => k + x, list: [x, 1], cond: x > 1 ? set : null, u: peek x }\n}\nexport fn nested(ref n: number) {\n  m = many(n, 1, () => {})\n  q = await ask(n)\n  y = { m: m.act, r: m.x, deep: m.list[1], far: m.obj.z }\n  { ...y, q: q }\n}\nexport fn handed(ref n: number) {\n  m = many(n, 1, () => {})\n  y = { m: m.act, r: m.x, deep: m.list[1], far: m.obj.z }\n  { y: y, q: [m.cond] }\n}\nexport fn waits(ref n: number) {\n  q = await ask(n)\n  l = many(q, 1, () => {})\n  { q: q, x: l.x, n: n }\n}\nexport fn asks(ref n: number) {\n  { a: await ask(n) }\n}\nexport fn own(ref n: number) {\n  h = { at: n, was: pre h -> null }\n  h\n}\nexport fn nothing(ref n: number) {\n  effect (n) {}\n  null\n}\nexport fn self(ref n: number) {\n  s = self(n)\n  { s: s, n: n }\n}\nexport fn only() {\n  action go() {}\n  go\n}\nexport fn picked(ref n: number) {\n  action go() {}\n  n > 1 ? go : go\n}\nexport fn plain(n: number) => ({ n: n })\n";
        let set = load_modules("/app/many.rx", &|p: &str| (p == "/app/many.rx").then(|| src.to_string())).unwrap();
        let sig = &check_modules(&set, false).sigs["/app/many.rx"];
        let text = crate::signature::print_signature(sig);
        let rows: Vec<&str> = text.js_trim().split('\n').skip(1).map(|l| &l["export pure fn ".len()..]).collect();
        assert_eq!(rows, ["many(ref n: number, first: number, cb: () => void): { x: ref; alias: ref; act: io; data-x: ref; first: value; sum: value; obj: ref; cb: value; f: value; list: [ref, value]; cond: ref io; u: ref } instantiates", "nested(ref n: number): pending fails(Error) { m: io; … } instantiates", "handed(ref n: number): { y: { m: io; r: ref; deep: value; far: ref }; q: [ref io] } instantiates", "waits(ref n: number): pending fails(Error) { q: ref pending fails(Error); x: ref pending fails(Error); n: ref } instantiates", "asks(ref n: number): pending fails(Error) instantiates", "own(ref n: number) instantiates", "nothing(ref n: number): value instantiates", "self(ref n: number): { s: ref; n: ref } instantiates", "only(): io rejects(Error) instantiates", "picked(ref n: number): ref io rejects(Error) instantiates", "plain(n: number)"]);
        // read back, it is what was printed: the parts, and those that are actions
        let back = crate::signature::parse_signature(&text, "/app/many.rx").unwrap();
        assert_eq!(crate::signature::print_signature(&back), text);
        let actions = |x: &ModSig| x.exports.iter().map(|(n, e)| (n.clone(), if let ExportSig::Fn { actions, .. } = e { actions.clone() } else { vec![] })).collect::<Vec<_>>();
        assert_eq!(actions(&back), actions(sig));
        for bad in ["export pure fn f(): { a }", "export pure fn f(): { a: ref", "export pure fn f(): { a: io, b: ref }", "export pure fn f(): [ref number]", "export pure fn f(): { a.b: ref }", "export pure fn f(): value pending", "export pure fn f("] {
            assert!(crate::signature::parse_signature(bad, "x.rx").is_err(), "{bad}");
        }
    }

    #[test]
    fn a_guess_needs_something_to_wait_for() {
        const API: &str = "export fn save(k: string): Promise<void>\nexport fn track(k: string): void\n";
        let run = |body: &str| -> Vec<String> {
            let lines: Vec<String> = body.split("; ").map(|l| format!("    {l}")).collect();
            let src = format!("import {{ save, track }} from \"./api.js\"\nexport default component App() {{\n  source n := \"\"\n  source shown = n\n  action other() {{ n := \"x\" }}\n  <button onClick={{() => {{\n{}\n  }}}}>{{shown}}</button>\n}}\n", lines.join("\n"));
            let read = |p: &str| match p {
                "/app.rx" => Some(src.clone()),
                "/api.d.rx" => Some(API.to_string()),
                _ => None,
            };
            let set = load_modules("/app.rx", &read).unwrap_or_else(|e| panic!("{}\n{src}", e.0));
            let c = check_modules(&set, false);
            c.diags.iter().map(|d| format!("{}@{}", d.code, d.line - 6)).chain(c.advice.iter().map(|a| format!("advice {}@{}", a.code, a.line - 6))).collect()
        };
        assert_eq!(run("guess shown := \"a\""), ["GUESS_OUTSIDE_HOLD@1"]);
        assert_eq!(run("let v = \"a\"; onFlush(() => { n := \"\" }); guess shown := v"), ["GUESS_OUTSIDE_HOLD@3"]);
        assert_eq!(run("let f = () => { track(\"k\") }; if (n == \"\") { guess shown := \"a\" }"), ["GUESS_OUTSIDE_HOLD@2"]);
        for more in ["try { await save(\"a\") } catch (e) { n := \"\" }", "refresh shown", "affects shown", "n := \"b\"", "other()", "track(\"k\")", "let g = () => { track(\"k\") }; g()"] {
            assert_eq!(run(&format!("guess shown := \"a\"; {more}")), Vec::<String>::new(), "{more}");
        }
        assert_eq!(run("try { await save(\"a\"); guess shown := \"a\" } catch (e) { n := \"\" }"), ["advice GUESS_AFTER_AWAIT@2"]);
        assert_eq!(run("guess shown := \"a\"; try { await save(\"a\"); guess shown := \"b\"; await save(\"b\") } catch (e) { n := \"\" }"), Vec::<String>::new());
    }

    /// 99, the advisory rows (2026-11-22): a waterfall is advised once for each question, on its own statement; an io
    /// fn awaited for its answer is a question, an io call awaited for nothing a point of order. `ref/units.ts` holds
    /// the same cases.
    #[test]
    fn a_waterfall_is_advised_once_for_each_question() {
        const API: &str = "export pure fn ask(k: string): Promise<string>\nexport fn load(k: string): Promise<string>\nexport fn save(k: string): Promise<void>\n";
        let advice = |body: &str| -> Vec<String> {
            let lines: Vec<String> = body.split("; ").map(|l| format!("      {l}")).collect();
            let src = format!("import {{ ask, load, save }} from \"./api.js\"\nexport default component App() {{\n  source n := \"\"\n  action go() {{\n    try {{\n{}\n    }} catch (e) {{ n := \"\" }}\n  }}\n  <button onClick={{() => {{ go() }}}}>{{n}}</button>\n}}\n", lines.join("\n"));
            let read = |p: &str| match p {
                "/app.rx" => Some(src.clone()),
                "/api.d.rx" => Some(API.to_string()),
                _ => None,
            };
            let set = load_modules("/app.rx", &read).unwrap_or_else(|e| panic!("{}\n{src}", e.0));
            let c = check_modules(&set, false);
            assert!(c.diags.is_empty(), "{:?}\n{src}", c.diags.iter().map(|d| &d.code).collect::<Vec<_>>());
            c.advice.iter().map(|a| format!("{}@{}{}", a.code, a.line - 5, if a.msg.contains("declared io") { " io" } else { "" })).collect()
        };
        assert_eq!(advice("let a = await ask(\"a\"); let b = await ask(\"b\"); n := a + b"), ["ASYNC_WATERFALL@2"]);
        assert_eq!(advice("let a = await ask(\"a\"); let b = await ask(\"b\"); let c = await ask(a); n := b + c"), ["ASYNC_WATERFALL@2"]);
        assert_eq!(advice("let a = await ask(\"a\"); let b = await ask(a); let c = await ask(\"c\"); n := b + c"), ["ASYNC_WATERFALL@3"]);
        assert_eq!(advice("let a = await load(\"a\"); let b = await load(\"b\"); n := a + b"), ["ASYNC_WATERFALL@2 io"]);
        assert_eq!(advice("let a = await ask(\"a\"); let b = await load(\"b\"); n := a + b"), ["ASYNC_WATERFALL@2 io"]);
        assert_eq!(advice("await save(\"a\"); await save(\"b\"); n := \"\""), Vec::<String>::new());
        assert_eq!(advice("let a = await ask(\"a\"); await save(a); let b = await ask(\"b\"); n := a + b"), Vec::<String>::new());
        assert_eq!(advice("let a = await load(\"a\"); let b = await load(a); n := b"), Vec::<String>::new());
    }

    /// MO-10k (closed 2026-11-22): each confined value has a closed set of operations; a method call outside it is
    /// refused, whatever the syntax around it — an inherited method, a record that mentions the value, a closure kept
    /// in a value. The safe forms beside each are accepted.
    #[test]
    fn each_confined_value_has_a_closed_set_of_operations() {
        const LIB2: &str = "export pure fn createStore<T>(init: T): [T, (update: (draft state: T) => T | void) => void]\nexport pure fn createClock(): any instantiates\nexport pure fn createLabel(width: any): any instantiates\nexport fn later(f: handler () => void): void\nexport fn stashJs(x: any): void\n";
        let run = |main: &str| -> Vec<String> {
            let main = format!("import {{ createStore, createClock, createLabel, later, stashJs }} from \"./lib.js\"\nsource held: any := null\nsource n := 0\ncomponent Cell() {{ <b>c</b> }}\ncomponent Grid(props: {{ t: any; onF: (x: any) => void }}) {{ <button onClick={{() => {{ held := props.t }}}}>ok</button> }}\n{main}");
            let read = |p: &str| match p {
                "/app.rx" => Some(main.clone()),
                "/lib.d.rx" => Some(LIB2.to_string()),
                _ => None,
            };
            let set = load_modules("/app.rx", &read).unwrap();
            check_modules(&set, false).diags.iter().map(|d| d.code.clone()).collect()
        };
        // MO-10i: what is called on a draft is a method of plain data, by name; a function it calls is a closure written there
        let store = "  [todos, setTodos] = createStore<{ items: { n: number }[] }>({ items: [] })\n";
        for body in ["d.items.forEach(keep)", "d.items.map(keep)", "d.items.sort(keep)", "d.items.each((x) => x)", "d.items.push.bind(d.items)", "d.valueOf.call(d)", "d.items[\"forEach\"](keep)", "d.items[m]((x) => x)", "d.items.forEach((row) => { later(() => { held := row }) })", "d.items.slice(0).forEach(keep)"] {
            let src = format!("export default component App() {{\n{store}  <button onClick={{() => {{ let keep = (x) => {{ held := x }}; let m = \"forEach\"; setTodos((d) => {{ {body} }}) }}}}>x</button>\n}}\n");
            assert!(run(&src).iter().any(|c| c == "DRAFT_ESCAPES"), "accepted:\n{src}");
        }
        let src = format!("export default component App() {{\n{store}  <button onClick={{() => {{ setTodos((d) => {{ d.items.forEach((row) => {{ held := row; row.n := 1 }}); held := d.items.values(); held := d.items.map((row) => row).filter((row) => row.n > 0); d.items.push({{ n: 1 }}); d.items.sort((a, b) => a.n - b.n); held := d.items.valueOf() }}) }}}}>x</button>\n}}\n");
        assert_eq!(run(&src), Vec::<String>::new(), "{src}");
        // E-10, E-5a: a closure kept in a value reads, when it is called, what its body reads
        for holder in ["box.read()", "fs[0]()", "mk()()", "again.read()", "({ read: () => n }).read()", "[() => n][0]()", "pick.any()", "boxes[0].read()"] {
            for (read, code) in [("createLabel(E)", "SNAPSHOT_ARGUMENT"), ("peek E", "SNAPSHOT_KEPT")] {
                let src = format!("export default component App() {{\n  box = {{ read: () => n }}\n  fs = [() => n]\n  mk = () => () => n\n  again = box\n  pick = true ? box : {{ any: () => 1 }}\n  boxes = [box]\n  label = {}\n  <p onClick={{() => {{ n := n + 1 }}}}>{{label}}</p>\n}}\n", read.replace('E', holder));
                assert!(run(&src).iter().any(|c| c == code), "accepted ({code}):\n{src}");
            }
        }
        // …and a slot the expression itself names is that slot: another field, a literal's own item
        let src = "export default component App() {\n  clock = createClock()\n  box = { read: () => n, unit: () => \"u\" }\n  a = createLabel(box.unit())\n  b = createLabel([clock, 5][1])\n  c = createLabel({ a: clock, b: 5 }.b)\n  d = peek [() => n, () => 1][1]()\n  <p onClick={() => { n := n + 1 }}>{a} {b} {c} {d} {box.read()}</p>\n}\n";
        assert_eq!(run(src), Vec::<String>::new(), "{src}");
    }
    #[test]
    fn a_declared_type_is_read_a_step_at_a_time() {
        let t = "{ label: string; count: () => number; rows: { id: string; cells: any[] }[]; state?: { page: number } | undefined; get: (k: string) => readonly (\"a\" | \"b\")[] }";
        let f = |k: &str| TStep::Field(k.to_string());
        assert_eq!(ty_step(t, &f("label")).as_deref(), Some("string"));
        assert!(ty_scalar(&ty_step(t, &f("label")).unwrap()));
        assert_eq!(ty_step(&ty_step(t, &f("count")).unwrap(), &TStep::Call).as_deref(), Some("number"));
        let row = ty_step(&ty_step(t, &f("rows")).unwrap(), &TStep::Elem).unwrap();
        assert_eq!(ty_step(&row, &f("id")).as_deref(), Some("string"));
        assert!(!ty_scalar(&ty_step(&row, &f("cells")).unwrap()));
        assert_eq!(ty_step(&ty_step(t, &f("state")).unwrap(), &f("page")).as_deref(), Some("number"));
        let got = ty_step(&ty_step(&ty_step(t, &f("get")).unwrap(), &TStep::Call).unwrap(), &TStep::Elem).unwrap();
        assert!(ty_scalar(&got), "{got}");
        assert_eq!(ty_step(t, &f("valueOf")), None);
        for no in ["any", "Row", "string | Row", "{ a: string }", "() => string", "string[]"] {
            assert!(!ty_scalar(no), "{no}");
        }
        for yes in ["string", "number | undefined", "\"a\" | \"b\"", "boolean | null", "(string)", "1 | 2"] {
            assert!(ty_scalar(yes), "{yes}");
        }
    }
    /// E-10, E-5a: a method the declaration does not name, or a field, read through anything made of an instance is a read
    /// of what may change.
    #[test]
    fn a_read_through_what_may_be_an_instance_changes() {
        for e in wrapped("clock") {
            for (read, code) in [("createLabel(E.now())", "SNAPSHOT_ARGUMENT"), ("createLabel(E.size)", "SNAPSHOT_ARGUMENT"), ("peek E.now()", "SNAPSHOT_KEPT")] {
                let src = format!("export default component App() {{\n  clock = createClock()\n{LOCALS}  label = {}\n  <p>{{label}}</p>\n}}\n", read.replace('E', &e));
                assert!(codes_of(&src).iter().any(|c| c == code), "accepted ({code}):\n{src}");
            }
        }
        // and the instance itself stays one: named, passed whole, its declared method called
        let src = format!("export default component App() {{\n  clock = createClock()\n  c = clock\n{LOCALS}  a = createLabel(peek clock.format())\n  b = createLabel(peek c.format())\n  d = createLabel(clock)\n  <p>{{a}} {{b}} {{d}}</p>\n}}\n");
        assert_eq!(codes_of(&src), Vec::<String>::new(), "{src}");
    }
    /// MO-10i: a draft is named only in its own callback, and there every read of it is accepted (it is a copy).
    #[test]
    fn a_draft_is_named_only_in_its_callback() {
        let store = "  [todos, setTodos] = createStore<{ done: number }>({ done: 0 })\n";
        for e in wrapped("d") {
            let src = format!("export default component App() {{\n{store}{LOCALS}  <button onClick={{() => {{ setTodos((d) => {{ later(() => {{ held := {e} }}) }}) }}}}>x</button>\n}}\n");
            assert!(codes_of(&src).iter().any(|c| c == "DRAFT_ESCAPES"), "accepted:\n{src}");
            let closure = e.contains("(() =>");
            let src = format!("export default component App() {{\n{store}{LOCALS}  <button onClick={{() => {{ setTodos((d) => {{ held := {e}; let v = {e}; later(() => {{ held := v }}) }}) }}}}>x</button>\n}}\n");
            assert_eq!(codes_of(&src).iter().any(|c| c == "DRAFT_ESCAPES"), closure, "{src}");
        }
    }

    /// 04 R-8: an element is inside the regions its component is applied in.
    #[test]
    fn a_region_around_the_application_covers() {
        let comp = "component Saved() {\n  source v = await fetch(\"v\")\n  <b onClick={() => { log(v) }}>{v}</b>\n}\n";
        let fnc = "fn mk() {\n  source v = await fetch(\"v\")\n  action set(n: number) { v := n }\n  { v: v, set: set }\n}\ncomponent Saved() {\n  t = mk()\n  <b onClick={() => { t.set(2) }}>{t.v}</b>\n}\n";
        let probe = "component Saved() {\n  source v = await fetch(\"v\")\n  <b disabled={pending? v} onClick={() => { log(v) }}>x</b>\n}\n";
        let own = "component Saved() {\n  source v = await fetch(\"v\")\n  <p><b onClick={() => { log(v) }}>x</b>{errored fallback(e) { <i>e</i> } { {loading fallback { <i>w</i> } { {v} }} }}</p>\n}\n";
        let both = |x: &str| format!("errored fallback(e) {{ <p>x</p> }} {{ loading fallback {{ <p>w</p> }} {{ {x} }} }}");
        let app = |body: &str| format!("export default component App() {{\n  {body}\n}}\n");
        let wrap = "component Wrap() { <Saved /> }\n";
        let panel = format!("component Panel(props: {{ children: any }}) {{ {} }}\n", both("<div>{props.children}</div>"));
        for (src, n) in [
            (format!("{comp}{}", app(&both("<Saved />"))), 0),
            (format!("{fnc}{}", app(&both("<Saved />"))), 0),
            (format!("{comp}{wrap}{}", app(&both("<Wrap />"))), 0),
            (format!("{comp}{panel}{}", app("<Panel><Saved /></Panel>")), 0),
            // one place of two is not inside; no `loading`; only a probe is read; its own region takes the failure
            (format!("{comp}{}", app(&format!("<div>{{{}}}<Saved /></div>", both("<Saved />")))), 1),
            (format!("{comp}{}", app("errored fallback(e) { <p>x</p> } { <Saved /> }")), 1),
            (format!("{probe}{}", app(&both("<Saved />"))), 1),
            (format!("{own}{}", app(&both("<Saved />"))), 1),
        ] {
            let got = codes(&src, false).iter().filter(|(_, c)| c == "UNGUARDED_SNAPSHOT").count();
            assert_eq!(got, n, "{src}\n{:?}", codes(&src, false));
        }
    }
    /// 04 R-8 (ruled 2026-11-13): an `errored` region covers a handler's read of a failing value only when its content
    /// reads the value; `pending? x` takes no failure (the desk9 reference's fuzz seed 11).
    #[test]
    fn errored_region_covers_only_a_value_read() {
        let src = r#"export default component App() {
  source id := 1
  labels = await fetch("labels:" + id)
  errored fallback(e) { <p>failed</p> } {
    loading fallback { <p>loading</p> } {
      <button disabled={pending? labels} onClick={() => { log(labels.length) }}>probe</button>
    }
  }
  errored fallback(e) { <p>failed</p> } {
    loading fallback { <p>loading</p> } {
      <p>{labels.length}</p>
      <button disabled={pending? labels} onClick={() => { log(labels.length) }}>read</button>
    }
  }
  loading fallback { <p>loading</p> } {
    <button disabled={labels.length > 9} onClick={() => { log(labels.length) }}>disabled</button>
  }
}
"#;
        let got: Vec<i64> = codes(src, false).iter().filter(|(_, c)| c == "UNGUARDED_SNAPSHOT").map(|(l, _)| *l).collect();
        // `probe`: its region reads only `pending? labels`, so a failure leaves it live; `read` sits beside a value
        // read; `disabled` reads the value, so a failure disables it
        assert_eq!(got, vec![6], "{:?}", codes(src, false));
    }

    /// 04 R-8 through components (taken by default 2026-11-25; r17 board apps 1 and 6): a callback prop runs on the
    /// child's click, so its reads are covered at the site, or by a prop the site hands the child that reads the same
    /// value; a child's handler that reads `props.f` is covered when its region (or its `disabled`) reads a prop the
    /// site binds to the same value, or the site's region reads it.
    #[test]
    fn snapshot_through_components() {
        let src = r#"component Lane(props: { cards: string; other: string; full: boolean; onGo: () => void }) {
  errored fallback(e) { <p>failed</p> } {
    loading fallback { <p>loading</p> } {
      <p>{props.cards}</p>
      <button onClick={() => { log(props.other) }}>other</button>
      <button disabled={props.full} onClick={() => { log(props.other) }}>full</button>
      <button onClick={() => { log(props.cards) }}>cards</button>
      <button onClick={() => { props.onGo() }}>go</button>
    }
  }
}
export default component App() {
  source id := 1
  rows = await fetch("u:" + id)
  other = await fetch("o:" + id)
  full = other.length > 2
  <Lane cards={rows} other={other} full={false} onGo={() => { log(other) }} />
  <Lane cards={rows} other={other} full={full} onGo={() => { log(rows) }} />
}
"#;
        let got: Vec<i64> = codes(src, false).iter().filter(|(_, c)| c == "UNGUARDED_SNAPSHOT").map(|(l, _)| *l).collect();
        // line 5: `props.other` is read by nothing its region shows (the first site's `full` is `false`); line 6: the
        // second site's `full` reads `other`, but the first site's doesn't; line 17: `onGo` reads `other`, which the
        // first site hands the child only through a prop it never shows. Line 18's `onGo` reads `rows`, shown as `cards`.
        assert_eq!(got, vec![5, 6, 17], "{:?}", codes(src, false));
    }

    /// 04 R-8: a `disabled` covers a read only if it makes it: the right of `&&` / `||` and the arms of `?:` count where
    /// the site's props decide them (r17 board app 6: `props.column == "done" && props.lens.doing >= 3`).
    #[test]
    fn snapshot_guard_behind_and() {
        let src = r#"component Lane(props: { column: string; lens: number }) {
  errored fallback(e) { <p>failed</p> } {
    <button disabled={props.column == "done" && props.lens > 2} onClick={() => { log(props.lens) }}>go</button>
  }
}
export default component App() {
  source id := 1
  n = await fetch("n:" + id) -> 0
  <Lane column="done" lens={n} />
  <Lane column="doing" lens={n} />
}
"#;
        let got: Vec<i64> = codes(src, false).iter().filter(|(_, c)| c == "UNGUARDED_SNAPSHOT").map(|(l, _)| *l).collect();
        // the done lane's `disabled` reads `props.lens`; the doing lane's skips it, so its click throws n's failure
        assert_eq!(got, vec![3], "{:?}", codes(src, false));
        let msgs: Vec<String> = { let read = |p: &str| if p == "/app.rx" { Some(src.to_string()) } else { None }; let set = load_modules("/app.rx", &read).unwrap(); check_modules(&set, false).diags.iter().map(|d| d.msg.clone()).collect() };
        assert!(msgs.iter().any(|m| m.contains("line 10")), "{:?}", msgs);
    }

    /// 06 AC-3a: a guess a click can make while its value loads a new question, unless the element is covered.
    #[test]
    fn guess_while_loading() {
        let src = r#"export default component App() {
  source sel := 1
  source filter := "open"
  source detail = await fetch("issue:" + sel)
  source rows = await fetch("rows:" + filter)
  source note := ""
  action rename(t: string) {
    try {
      guess detail := d => d == null ? d : { ...d, title: t }
      guess rows := rs => rs
      await fetch("rename:" + sel + "," + t)
      refresh detail
    } catch (e) {
      note := e.message
    }
  }
  errored fallback(e) { <p>failed</p> } {
    loading on(sel) fallback { <p>loading</p> } {
      <h2>{detail.title}</h2>
      <button onClick={() => { rename("in") }}>in</button>
    }
    loading on(filter) fallback { <p>loading</p> } {
      <p>{rows.length}</p>
    }
  }
  <button onClick={() => { sel := sel + 1 }}>next</button>
  <button onClick={() => { rename("out") }}>out</button>
  <button disabled={pending? detail} onClick={() => { rename("off") }}>off</button>
  <form onSubmit={() => { rename("form") }}>
    <button disabled={pending? detail}>go</button>
  </form>
  <form onSubmit={() => { rename("form2") }}>
    <button>go</button>
  </form>
}
"#;
        let got: Vec<i64> = codes(src, false).iter().filter(|(_, c)| c == "GUESS_WHILE_LOADING").map(|(l, _)| *l).collect();
        // `out` and the second form: `detail` asks about `sel`, which `rename` reads; `rows` asks about `filter`,
        // which the click never reads; `in` sits in detail's region, `off` and the first form are disabled on it
        assert_eq!(got, vec![27, 32], "{:?}", codes(src, false));
    }

    /// 08 CN-3d: in a client-only build, a reader the first load surely waits on needs a `loading` above it.
    #[test]
    fn first_load_unheld_in_client_only_builds() {
        let src = r#"import pure { get } from "./api"
source q: string := ""
users = await get(1)
found = q == "" ? null : await get(2)
shown = await get(3) -> []
component Panel() {
  <p>{users}</p>
}
export default component App() {
  errored fallback(e) { <p>failed</p> } {
    <p>{users}</p>
    <p>{pending? users}</p>
    <p>{found}</p>
    <p>{shown}</p>
    <Panel />
    loading fallback { <p>…</p> } {
      <p>{users}</p>
      <Panel />
    }
  }
}
"#;
        assert_eq!(codes(src, false), vec![]);
        let spa = codes(src, true);
        let mut lines: Vec<i64> = spa.iter().filter(|(_, c)| c == "ASYNC_OUTSIDE_LOADING_BOUNDARY").map(|(l, _)| *l).collect();
        lines.sort();
        assert_eq!(lines, vec![7, 11, 12], "{spa:?}");
        assert_eq!(spa.len(), 3, "{spa:?}");
    }

    #[test]
    fn outside_read_holds_a_loading_on() {
        let src = r#"import pure { get } from "./api"
export default component App() {
  source filter := "open"
  source sel := 1
  issues = await get(filter)
  detail = await get(sel)
  count = issues.length
  effect (filter == "open" ? count : -1) {
    log($0)
  }
  errored fallback(e) { <p>failed</p> } {
    <p>{latest issues}</p>
    <p>{pending? issues}</p>
    loading on(filter) fallback { <p>loading</p> } {
      <p>{count}</p>
    }
    loading on(sel) fallback { <p>…</p> } {
      <h2>{detail}</h2>
      loading on(sel) fallback { <p>…</p> } {
        <p>{detail}</p>
      }
    }
    loading fallback { <p>…</p> } {
      <p>{detail}</p>
    }
  }
}
"#;
        let mut got: Vec<i64> = codes(src, false).iter().filter(|(_, c)| c == "LOADING_ON_OUTSIDE_HOLD").map(|(l, _)| *l).collect();
        got.sort();
        // the effect (line 8) and the detail read under a plain `loading` (line 24); not `latest`/`pending?`, not the
        // outer `on(sel)` region's own read of `detail` beside the inner one
        assert_eq!(got, vec![8, 24]);
    }

    /// 06 AC-1f: a call of a declared action passes one argument per parameter; 03 RG-4b: `component C()` has no
    /// `props` (the eval board's check-accepts-arity-and-missing-props.rx).
    #[test]
    fn argument_count_and_missing_props() {
        let src = r#"component Lane() { <h3>{props.col}</h3> }
component Card(props: { col: string }) { <p>{props.col}</p> }
export default component App() {
  source n := 0
  action go() { n := 1 }
  action by(k: number, m: number) { n := k + m }
  <div>
    <Lane col="todo" />
    <Card col="done" />
    <button onClick={() => { go(1, 2) }}>a</button>
    <button onClick={() => { go() }}>b</button>
    <button onClick={() => { by(1) }}>c</button>
    <button onClick={() => { by(1, 2) }}>d</button>
  </div>
}
"#;
        let got: Vec<(i64, String)> = codes(src, false).into_iter().filter(|(_, c)| c == "ARGUMENT_COUNT" || c == "UNBOUND").collect();
        assert_eq!(got, vec![(1, "UNBOUND".to_string()), (10, "ARGUMENT_COUNT".to_string()), (12, "ARGUMENT_COUNT".to_string())], "{:?}", codes(src, false));
    }
}

/// MO-10f: the field path of a read from a bound name — `q.a`, `q["a"]`, `q[0]` name a field; `q[k]` is any field (None).
pub(crate) fn field_path(e: &Expr) -> Option<(&str, Vec<Option<String>>)> {
    let mut path: Vec<Option<String>> = vec![];
    let mut x = e;
    loop {
        match &x.k {
            ExprKind::Member { o, p, .. } => {
                path.insert(0, Some(p.clone()));
                x = o;
            }
            ExprKind::Index { o, i, .. } => {
                path.insert(0, lit_key(i));
                x = o;
            }
            _ => break,
        }
    }
    if path.is_empty() {
        return None;
    }
    let ExprKind::Id(on) = &x.k else { return None };
    Some((on.as_str(), path))
}
/// a key an index names for certain: a string, or a whole number
pub(crate) fn lit_key(i: &Expr) -> Option<String> {
    match &i.k {
        ExprKind::Lit(Lit::Str(v)) => Some(v.clone()),
        ExprKind::Lit(Lit::Num(v)) if *v >= 0.0 && v.fract() == 0.0 => Some((*v as usize).to_string()),
        ExprKind::Tpl(parts) if parts.len() == 1 => match &parts[0] {
            crate::ast::TplPart::Str(v) => Some(v.clone()),
            _ => None,
        },
        _ => None,
    }
}
/// the declared rows of every held field a path can name: a dynamic segment matches any field there
fn held_match(held: &[(String, bool, Vec<String>)], path: &[Option<String>]) -> Option<(String, bool, Vec<String>)> {
    if path.iter().all(|s| s.is_some()) {
        let p = path.iter().map(|s| s.as_deref().unwrap()).collect::<Vec<_>>().join(".");
        return held.iter().find(|h| h.0 == p).cloned();
    }
    let mut out: Option<(String, bool, Vec<String>)> = None;
    for h in held {
        let segs: Vec<&str> = h.0.split('.').collect();
        if segs.len() != path.len() || !segs.iter().zip(path).all(|(a, b)| b.as_deref().is_none_or(|b| b == *a)) {
            continue;
        }
        let o = out.get_or_insert_with(|| (h.0.clone(), false, vec![]));
        o.1 |= h.1;
        for c in &h.2 {
            if !o.2.contains(c) {
                o.2.push(c.clone());
            }
        }
    }
    out
}

// ---- MO-10k: a declared result's type, read as the closed set of what its value answers ----
/// One step down a declared type: a field, what a call of it answers, an element of it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TStep {
    Field(String),
    Call,
    Elem,
}
/// SC-4b: a function type that, as written, answers a value — one a component calls for what it answers. A prop of
/// that type is no handler, whatever its name (`onSettled: (x: number) => string`): pure, as any closure made in reactive
/// scope is. A type that does not say (`any`, a named type) leaves the name to say.
pub fn ty_answers_value(t: Option<&str>) -> bool {
    let Some(t) = t else { return false };
    // what the function type answers, as it is written: all that follows its `=>` (a union there is the result's —
    // `(v) => string | number` was read as answering nothing, 2026-11-29), and of a union of function types
    // (`((v) => void) | undefined`), what each answers
    let rs = ty_fn_results(t);
    if !rs.is_empty() {
        return rs.iter().any(|r| !ty_nothing(r));
    }
    let Some(r) = ty_step(t, &TStep::Call) else { return false };
    !ty_nothing(ty_clean(&r))
}
fn ty_fn_results(t: &str) -> Vec<String> {
    let t = js_trim(t);
    if !t.starts_with('(') {
        return vec![];
    }
    let Some(end) = crate::parse::closes(t, 0) else { return vec![] };
    let rest = js_trim(&t[end..]);
    if let Some(r) = rest.strip_prefix("=>") {
        return vec![js_trim(r).to_string()];
    }
    // `(…)` is a member in parentheses: each member of the union, by itself
    let ms = split_top(t, "|");
    if ms.len() == 1 {
        return if rest.is_empty() { ty_fn_results(&t[1..end - 1]) } else { vec![] };
    }
    ms.iter().flat_map(|m| ty_fn_results(m)).collect()
}
/// MO-10g (2026-11-29): a result that is nothing to compute with — `void`, `undefined`, `unknown`, `any`, `never`, a
/// promise of one (a handler that may be async: what is awaited is that it is done), a union of those, or a union with
/// `void` (`boolean | void`: the function may answer nothing). `ref/src/check.ts` `tyNothing`.
fn ty_nothing(r: &str) -> bool {
    let r = js_trim(r);
    let r = if r.starts_with('(') && crate::parse::closes(r, 0) == Some(r.len()) { js_trim(&r[1..r.len() - 1]) } else { r };
    if ["void", "any", "unknown", "undefined", "never"].contains(&r) {
        return true;
    }
    let members = split_top(r, "|");
    if members.len() > 1 {
        // (`T | undefined` is a value that may be absent — a validator's message; `T | void` says the function may answer nothing)
        return members.iter().all(|m| ty_nothing(m)) || members.iter().any(|m| matches!(js_trim(m), "void" | "Promise<void>"));
    }
    ["Promise<", "PromiseLike<"].iter().any(|p| r.strip_prefix(p).and_then(|x| x.strip_suffix('>')).is_some_and(ty_nothing))
}
/// MO-10g (2026-11-29; 2026-12-02, the seventh review's N7-1): where a declared fn's row types a callback the library
/// may call while it computes, by parameter: the parameter itself a function with no `handler`, and the fields of an
/// options record it writes that are functions with no `handler` — a field carries its word exactly as a parameter does
/// (until 2026-12-02 a field typed to answer nothing was a handler with no word, as a JS component's prop is, and an
/// effect that wrote its own input through `watch({ onChange })` was accepted and hung the tab). What an action may not be given to; a position the row does not type as a function (`options:
/// object`, a named type's field) says nothing, and takes what it is given. `ref/src/check.ts` `pureCallbacks`.
fn pure_callbacks(ptypes: &[Option<String>], cbs: &[Option<(bool, Vec<String>)>]) -> Vec<Option<(bool, Vec<String>)>> {
    ptypes
        .iter()
        .enumerate()
        .map(|(i, t)| {
            let t = js_trim(t.as_deref()?);
            let marked = cbs.get(i).cloned().flatten();
            let whole = crate::parse::is_fn_type(t) && !marked.as_ref().is_some_and(|m| m.0);
            let mut fields: Vec<String> = vec![];
            for seg in split_top(t, "&") {
                let seg = js_trim(&seg);
                if !(seg.len() >= 2 && seg.starts_with('{') && seg.ends_with('}')) {
                    continue;
                }
                for f in crate::parse::members(&seg[1..seg.len() - 1]) {
                    let Some((k, ty)) = crate::parse::member_split(&f) else { continue };
                    let name = crate::parse::member_key(k);
                    let ty = js_trim(ty);
                    if (!k.contains('(') || js_trim(k).starts_with('[')) && crate::parse::is_fn_type(ty) && !marked.as_ref().is_some_and(|m| crate::parse::field_marked(&m.1, &name)) {
                        fields.push(name);
                    }
                }
                // N8-2: an index signature's reading is every field's the record does not name
                if fields.iter().any(|k| k == crate::parse::EVERY_FIELD) {
                    for f in crate::parse::members(&seg[1..seg.len() - 1]) {
                        if let Some((k, _)) = crate::parse::member_split(&f).filter(|(k, _)| !js_trim(k).starts_with('[')) {
                            let n = crate::parse::field_name(k);
                            if !fields.contains(&n) {
                                fields.push(format!("!{n}"));
                            }
                        }
                    }
                }
            }
            (whole || !fields.is_empty()).then_some((whole, fields))
        })
        .collect()
}
/// N7-1: the type a record type, as a row writes it, gives a field (`{ onChange: (v: number) => void }` at `onChange`).
fn field_ty(t: &str, k: &str) -> Option<String> {
    for seg in split_top(t, "&") {
        let seg = js_trim(&seg);
        if !(seg.len() >= 2 && seg.starts_with('{') && seg.ends_with('}')) {
            continue;
        }
        for f in crate::parse::members(&seg[1..seg.len() - 1]) {
            let Some(at) = f.find(':') else { continue };
            if !f[..at].contains('(') && crate::parse::field_name(&f[..at]) == k {
                return Some(js_trim(&f[at + 1..]).to_string());
            }
        }
    }
    None
}
/// R9-3 (2026-12-04, re-check 9's d06): a statement closure that writes nothing itself and answers a closure (`() => { let t =
/// title; return () => { title := t } }`, an undo history's source): the library calls it while it computes, and keeps what
/// it answers to call later. `ref/src/check.ts` `answersCallback` the same.
fn answers_callback(e: &Expr) -> bool {
    fn writes(ss: &[Stmt]) -> bool {
        ss.iter().any(|s| match &s.k {
            StmtKind::Write { .. } | StmtKind::Optimistic { .. } | StmtKind::Refresh(_) | StmtKind::Affects(_) | StmtKind::Action(_) => true,
            StmtKind::Sif { t, f, .. } => writes(t) || writes(f),
            StmtKind::For { body, .. } => writes(body),
            StmtKind::Try { body, handler, fin, .. } => writes(body) || handler.as_deref().is_some_and(writes) || fin.as_deref().is_some_and(writes),
            _ => false,
        })
    }
    let ExprKind::Fn { stmts: Some(ss), .. } = &e.k else { return false };
    matches!(ss.last().map(|s| &s.k), Some(StmtKind::Return(Some(Expr { k: ExprKind::Fn { .. }, .. })))) && !writes(ss)
}
/// The item or field of a list or a record written at `p` (one step: `0`, `onChange`).
fn part_at<'e>(e: &'e Expr, p: &str) -> Option<&'e Expr> {
    match &e.k {
        ExprKind::Arr(items) => items.get(p.parse::<usize>().ok()?),
        ExprKind::Rec(fields) => fields.iter().find_map(|f| match f {
            Field::Kv { key, v } if key == p => Some(v),
            _ => None,
        }),
        _ => None,
    }
}
/// R9-3: the way through for a closure that answers a closure that writes (`answers_callback`): no row word says that of what
/// a callback answers, and `handler` would read its values once, untracked (the review's d06: accepted, and the history
/// recorded nothing) — the closure it answers is made in JavaScript, by a helper the program binds. `ref/src/check.ts`
/// `callbackAnswerHint` the same.
fn callback_answer_hint(name: &str) -> String {
    format!(". {name}(…) calls it while it computes and keeps the closure it answers, which writes, to call later (an undo history's restore): no word of a row says that of what a callback answers — `handler` on the parameter would have it read its values once, untracked, and {name}(…) would follow nothing (09 MO-10g). The closure it answers is JavaScript's to make: a helper, `export const restoring = (get, set) => () => {{ const v = get(); return () => set(v) }}` in ./restoring.js, declared `export pure fn restoring<T>(ref get: T, set: handler (v: T) => void): () => () => void` in ./restoring.d.rx and `export declare const restoring: <T>(get: () => T, set: (v: T) => void) => () => () => void` in ./restoring.d.ts, imported `import {{ restoring }} from \"./restoring.js\"`, bound in the component for each value the closure reads, `undo = restoring(x, (v) => {{ x := v }})`, and `undo` written where the closure is")
}
/// R9-2 (2026-12-04): the head of a field of a record type as the row writes it — its name, and `?` where it may be left out.
fn field_head(t: &str, k: &str) -> Option<String> {
    for seg in split_top(t, "&") {
        let seg = js_trim(&seg);
        if !(seg.len() >= 2 && seg.starts_with('{') && seg.ends_with('}')) {
            continue;
        }
        for f in crate::parse::members(&seg[1..seg.len() - 1]) {
            let Some(at) = f.find(':') else { continue };
            if !f[..at].contains('(') && crate::parse::field_name(&f[..at]) == k {
                return Some(js_trim(&f[..at]).trim_start_matches("readonly ").to_string());
            }
        }
    }
    None
}
/// N8-2 (2026-12-03): a record type's index signature, as the row writes it: its key (`[keybinding: string]`) and its type.
fn index_sig(t: &str) -> Option<(String, String)> {
    for seg in split_top(t, "&") {
        let seg = js_trim(&seg);
        if !(seg.len() >= 2 && seg.starts_with('{') && seg.ends_with('}')) {
            continue;
        }
        for f in crate::parse::members(&seg[1..seg.len() - 1]) {
            if let Some((k, ty)) = crate::parse::member_split(&f).filter(|(k, _)| js_trim(k).starts_with('[')) {
                return Some((js_trim(k).to_string(), js_trim(ty).to_string()));
            }
        }
    }
    None
}
/// MO-10b: a function type its row marks `io`.
fn ty_io(t: &str) -> bool {
    js_trim(t).strip_prefix("io").is_some_and(|r| r.starts_with(|c: char| c.is_whitespace()) && r.trim_start().starts_with('('))
}
/// MO-10b: an item of a tuple type, as written: `[A, b: B]` at 1 is `B`.
fn ty_item(t: &str, k: f64) -> Option<String> {
    if k < 0.0 || k.fract() != 0.0 {
        return None;
    }
    let ms = ty_members(t, true);
    let [x] = &ms[..] else { return None };
    let x = x.strip_prefix("readonly").map(js_trim).filter(|r| r.starts_with('[')).unwrap_or(x);
    if !(x.starts_with('[') && x.ends_with(']')) || x.len() < 2 {
        return None;
    }
    let items = split_top(&x[1..x.len() - 1], ",");
    let it = items.get(k as usize)?;
    if it.starts_with("...") {
        return None;
    }
    Some(js_trim(&TUPLE_LABEL.replace(it, "")).to_string())
}
static TUPLE_LABEL: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^[A-Za-z_$][\w$]*\??\s*:\s*").unwrap());
/// The type text without what does not change what it answers: outer parentheses, `readonly`, the function words.
fn ty_clean(t: &str) -> &str {
    let mut t = js_trim(t);
    loop {
        let before = t;
        if ty_io(t) {
            t = js_trim(&t[2..]);
        }
        for w in ["readonly ", "handler "] {
            if let Some(r) = t.strip_prefix(w) {
                t = js_trim(r);
            }
        }
        if t.starts_with('(') && t.ends_with(')') && closes(t, 0) == Some(t.len()) {
            t = js_trim(&t[1..t.len() - 1]);
        }
        if t == before {
            return t;
        }
    }
}
/// A union's members; `null` and `undefined` dropped when `present` (a read through `?.`, or of a field that is there).
fn ty_members(t: &str, present: bool) -> Vec<String> {
    split_top(ty_clean(t), "|").into_iter().map(|m| ty_clean(&m).to_string()).filter(|m| !(present && (m == "null" || m == "undefined"))).collect()
}
/// A record type's fields, as written: `{ a: T; b?: (x: U) => V }`.
/// MO-8t (2026-11-25): a member of a record type written as a method, `navigate(to: string): Promise<void>` — the field
/// it is, `navigate: (to: string) => Promise<void>`. It was read as a field named `navigate(to` and told nothing.
fn ty_method(f: &str) -> Option<(String, String)> {
    let b = f.as_bytes();
    let mut i = 0;
    while i < b.len() && b[i].is_ascii_whitespace() {
        i += 1;
    }
    if f[i..].starts_with("readonly") && b.get(i + 8).is_some_and(|c| c.is_ascii_whitespace()) {
        i += 8;
        while i < b.len() && b[i].is_ascii_whitespace() {
            i += 1;
        }
    }
    let start = i;
    let name = if i < b.len() && (b[i] == b'"' || b[i] == b'\'') {
        let q = b[i];
        i += 1;
        while i < b.len() && b[i] != q {
            i += 1;
        }
        if i >= b.len() {
            return None;
        }
        i += 1;
        f[start + 1..i - 1].to_string()
    } else {
        if !(i < b.len() && (b[i].is_ascii_alphabetic() || b[i] == b'_' || b[i] == b'$')) {
            return None;
        }
        while i < b.len() && (b[i].is_ascii_alphanumeric() || b[i] == b'_' || b[i] == b'$') {
            i += 1;
        }
        f[start..i].to_string()
    };
    if i < b.len() && b[i] == b'?' {
        i += 1;
    }
    while i < b.len() && b[i].is_ascii_whitespace() {
        i += 1;
    }
    if !(i < b.len() && (b[i] == b'(' || b[i] == b'<')) {
        return None;
    }
    if b[i] == b'<' {
        let mut depth = 0;
        while i < b.len() {
            if b[i] == b'<' {
                depth += 1;
            } else if b[i] == b'>' && b[i - 1] != b'=' {
                depth -= 1;
                if depth == 0 {
                    i += 1;
                    break;
                }
            }
            i += 1;
        }
        while i < b.len() && b[i] == b' ' {
            i += 1;
        }
    }
    if !(i < b.len() && b[i] == b'(') {
        return None;
    }
    let end = closes(f, i)?;
    let rest = js_trim(&f[end..]);
    let rest = rest.strip_prefix(':')?;
    Some((name, format!("{} => {}", &f[i..end], js_trim(rest))))
}
pub fn ty_fields(t: &str) -> Option<Vec<(String, String)>> {
    let ms = ty_members(t, true);
    let [t] = ms.as_slice() else { return None };
    if !(t.starts_with('{') && t.ends_with('}') && t.len() >= 2) {
        return None;
    }
    Some(
        crate::parse::members(&t[1..t.len() - 1])
            .iter()
            .filter_map(|f| {
                if let Some(m) = ty_method(f) {
                    return Some(m);
                }
                let i = f.find(':')?;
                let k = js_trim(&f[..i]);
                let k = k.strip_prefix("readonly ").map(js_trim).unwrap_or(k);
                let k = k.strip_suffix('?').unwrap_or(k).trim_matches(|c| c == '"' || c == '\'');
                Some((k.to_string(), js_trim(&f[i + 1..]).to_string()))
            })
            .collect(),
    )
}
/// RG-4c: a type in a printed signature, a string's literal as `string`; `None`: not a record written out.
fn printed_type(t: &str) -> Option<String> {
    let mut out = String::new();
    let mut cs = t.chars();
    while let Some(c) = cs.next() {
        if matches!(c, '"' | '\'' | '`') {
            while let Some(d) = cs.next() {
                if d == '\\' {
                    cs.next();
                } else if d == c {
                    break;
                }
            }
            out.push_str("string");
        } else {
            out.push(c);
        }
    }
    // a record; a view's type (RG-4c: `(r: T) => View`, which an importer's props may name)
    let view = crate::modules::fn_text(&out) && out.trim_end().strip_suffix("View").is_some_and(|r| r.trim_end().ends_with("=>"));
    if !((out.starts_with('{') && closes(&out, 0) == Some(out.len())) || view) || out.contains('/') {
        return None;
    }
    Some(out)
}
/// The declared type one step down, where the text says it: a field of a record type, the result of a function type,
/// the element of an array type. `None`: the declaration does not say (`any`, a named type, a union of several).
pub fn ty_step(t: &str, s: &TStep) -> Option<String> {
    let ms = ty_members(t, true);
    let [t] = ms.as_slice() else { return None };
    match s {
        TStep::Field(k) => ty_fields(t)?.into_iter().find(|f| &f.0 == k).map(|f| f.1),
        TStep::Call => {
            if !t.starts_with('(') {
                return None;
            }
            let end = closes(t, 0)?;
            let rest = js_trim(&t[end..]);
            rest.strip_prefix("=>").map(|r| js_trim(r).to_string())
        }
        TStep::Elem => {
            if let Some(r) = t.strip_suffix("[]") {
                return Some(js_trim(r).to_string());
            }
            for w in ["Array<", "ReadonlyArray<"] {
                if let Some(r) = t.strip_prefix(w) {
                    return r.strip_suffix('>').map(|x| js_trim(x).to_string());
                }
            }
            None
        }
    }
}
/// Whether a type, as written, is an array's: `T[]`, `Array<T>`, a tuple.
/// W-1a: `Map<…>`, `Set<…>`, `WeakMap<…>`, `WeakSet<…>` or `Date`, alone (with `null`/`undefined`): its name.
fn ty_builtin(t: &str) -> Option<&'static str> {
    let ms = ty_members(t, true);
    let [t] = ms.as_slice() else { return None };
    ["Map", "Set", "WeakMap", "WeakSet"].into_iter().find(|k| t.starts_with(&format!("{k}<"))).or((t == "Date").then_some("Date"))
}
fn ty_list(t: &str) -> bool {
    let ms = ty_members(t, true);
    let [t] = ms.as_slice() else { return false };
    t.ends_with("[]") || t.starts_with("Array<") || t.starts_with("ReadonlyArray<") || (t.starts_with('[') && t.ends_with(']'))
}
/// Whether a declared type is a primitive's — `string`, `number`, `boolean`, `bigint`, `null`, `undefined`, `void`, a
/// literal, or a union of those: a value of it holds nothing.
pub fn ty_scalar(t: &str) -> bool {
    let ms = ty_members(t, false);
    !ms.is_empty()
        && ms.iter().all(|m| {
            matches!(m.as_str(), "string" | "number" | "boolean" | "bigint" | "null" | "undefined" | "void" | "never" | "true" | "false")
                || (!m.is_empty() && m.trim_start_matches('-').chars().all(|c| c.is_ascii_digit() || c == '.') && m.chars().any(|c| c.is_ascii_digit()))
                || (m.len() >= 2 && ((m.starts_with('"') && m.ends_with('"')) || (m.starts_with('\'') && m.ends_with('\''))) && !m[1..m.len() - 1].contains(['"', '\'']))
        })
}
/// Whether a declared result is a function that takes nothing and answers nothing, `() => void`: what undoes a call.
pub fn ty_disposer(t: &str) -> bool {
    let t = ty_clean(t);
    t.starts_with("()") && ty_step(t, &TStep::Call).is_some_and(|r| ty_clean(&r) == "void")
}
/// The names under which a record result holds what ends it (`{ unsubscribe: () => void }`): an observable's
/// subscription, a disposable, an observer, a timer.
pub const ENDINGS: [&str; 7] = ["unsubscribe", "dispose", "destroy", "disconnect", "stop", "cancel", "close"];
/// EF-5a: what a declared result says of undoing the call, as the type to quote: `() => void` — written out, behind
/// a type alias its declaration file declares (`alias`: `export type Unsub = () => void`), or TypeScript's own
/// `VoidFunction` — or a record with such a function under a name of an ending (`{ unsubscribe: () => void }`).
pub fn ty_undoes(t: &str, alias: &dyn Fn(&str) -> Option<String>) -> Option<String> {
    fn named(t: &str, alias: &dyn Fn(&str) -> Option<String>) -> String {
        let mut t = ty_clean(t).to_string();
        for _ in 0..8 {
            if t.is_empty() || !t.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '$') {
                break;
            }
            match if t == "VoidFunction" { Some("() => void".to_string()) } else { alias(&t) } {
                Some(x) => t = ty_clean(&x).to_string(),
                None => break,
            }
        }
        t
    }
    let t = named(t, alias);
    if ty_disposer(&t) {
        return Some("() => void".into());
    }
    ty_fields(&t)?.into_iter().find(|(k, v)| ENDINGS.contains(&k.as_str()) && ty_disposer(&named(v, alias))).map(|(k, _)| format!("{{ {k}: () => void }}"))
}
/// What a declared alias stands for, from its text (`type Unsub = () => void`, `interface Sub { unsubscribe(): void }`
/// is not read: a method signature is not a field's type); `None` for one that takes type parameters.
pub fn alias_text(text: &str) -> Option<String> {
    let t = js_trim(text);
    let r = t.strip_prefix("type")?;
    let i = r.find('=')?;
    let head = js_trim(&r[..i]);
    if head.is_empty() || !head.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '$') {
        return None;
    }
    Some(js_trim(&r[i + 1..]).to_string())
}
/// EF-5a: the paths through the rest of a block a disposer was bound in. `left`: a `return` reached without `name`
/// having been named; `named`: it has been named on every path that reaches the end; `ends`: the end is reachable. A
/// statement names it when one of its own expressions does (a closure that calls it later keeps it); another name
/// for it (`let t = stop`) names it when that name is kept the same way; a failure's path is not one the block chose.
struct DisposerPaths {
    left: bool,
    named: bool,
    ends: bool,
}
/// MO-10f: a native prop's field rows, `{ data: pending fails(Error) T }` — the type as TypeScript reads it, and the
/// rows by field path.
fn field_rows(t: &str) -> (String, Vec<(String, bool, Vec<String>)>) {
    let w = type_words(t, Words::Props).expect("a prop's type has no refused word");
    (w.text, w.held)
}
fn disposer_paths(ss: &[Stmt], name: &str, mut named: bool) -> DisposerPaths {
    let m = |e: &Expr| {
        let mut o = IndexSet::new();
        free_names(e, &HashSet::new(), &mut o);
        o.contains(name)
    };
    let mut left = false;
    for (i, s) in ss.iter().enumerate() {
        match &s.k {
            StmtKind::Let { name: t, e, .. } => {
                if matches!(&e.k, ExprKind::Id(n) if n == name) {
                    let r = disposer_paths(&ss[i + 1..], t, false);
                    if !r.left && (r.named || !r.ends) {
                        named = true;
                    }
                } else if m(e) {
                    named = true;
                }
            }
            StmtKind::Write { target, e } | StmtKind::Optimistic { target, e } => {
                if m(e) || target.path.iter().any(|p| matches!(p, PathSeg::Expr(x) if m(x))) {
                    named = true;
                }
            }
            StmtKind::Expr(e) => {
                if m(e) {
                    named = true;
                }
            }
            StmtKind::Throw(_) => return DisposerPaths { left, named: true, ends: false },
            StmtKind::Return(e) => {
                if e.as_ref().is_some_and(&m) {
                    named = true;
                }
                return DisposerPaths { left: left || !named, named, ends: false };
            }
            StmtKind::Refresh(_) | StmtKind::Affects(_) => {}
            StmtKind::Action(body) => {
                let r = disposer_paths(body, name, named);
                left |= r.left;
                if !r.ends {
                    return DisposerPaths { left, named: true, ends: false };
                }
                named = r.named;
            }
            StmtKind::Sif { c, t, f } => {
                if m(c) {
                    named = true;
                }
                let (a, b) = (disposer_paths(t, name, named), disposer_paths(f, name, named));
                left |= a.left || b.left;
                named = match (a.ends, b.ends) {
                    (false, false) => return DisposerPaths { left, named: true, ends: false },
                    (true, false) => a.named,
                    (false, true) => b.named,
                    _ => a.named && b.named,
                };
            }
            StmtKind::For { e, body, .. } => {
                if m(e) {
                    named = true;
                }
                left |= disposer_paths(body, name, named).left; // the body may not run
            }
            StmtKind::Try { body, handler, fin, .. } => {
                // a `finally` runs on every path; a failure may come before anything in the body
                let fin_names = fin.as_ref().is_some_and(|f| {
                    let mut o = IndexSet::new();
                    free_names_stmts(f, &HashSet::new(), &mut o);
                    o.contains(name)
                });
                let start = named || fin_names;
                let a = disposer_paths(body, name, start);
                left |= a.left;
                let (ends, n) = match handler.as_ref().map(|h| disposer_paths(h, name, start)) {
                    Some(b) => {
                        left |= b.left;
                        match (a.ends, b.ends) {
                            (false, false) => (false, true),
                            (true, false) => (true, a.named),
                            (false, true) => (true, b.named),
                            _ => (true, a.named && b.named),
                        }
                    }
                    None => (a.ends, a.named),
                };
                if !ends {
                    return DisposerPaths { left, named: true, ends: false };
                }
                named = n || fin_names;
            }
        }
    }
    DisposerPaths { left, named, ends: true }
}
/// Whether a declared type is a function's.
pub fn ty_fn(t: &str) -> bool {
    ty_step(t, &TStep::Call).is_some()
}

/// 07 CSS-2a, STYLE_SCOPE: the classes (`.x`) and element types (`td`) a stylesheet's selectors name, outside `:global(…)` —
/// each rule's prelude (the text before its `{`, after a nested rule's `;`), an at-rule's left out. `ref/src/style.ts`.
pub fn selector_names(css: &str) -> (std::collections::BTreeSet<String>, std::collections::BTreeSet<String>) {
    static COMMENT: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| crate::parse::js_regex(r"/\*[\s\S]*?\*/"));
    static GLOBAL: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| crate::parse::js_regex(r":global\([^)]*\)"));
    static CLASS: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| crate::parse::js_regex(r"\.(-?[A-Za-z_][\w-]*)"));
    static TAG: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| crate::parse::js_regex(r"(?:^|[\s>+~,(])([A-Za-z][A-Za-z0-9-]*)"));
    let (mut classes, mut tags) = (std::collections::BTreeSet::new(), std::collections::BTreeSet::new());
    let src = COMMENT.replace_all(css, "");
    let src = GLOBAL.replace_all(&src, " ");
    let mut start = 0;
    for (i, ch) in src.char_indices() {
        if ch != '{' && ch != '}' {
            continue;
        }
        let pre = crate::parse::js_trim(src[start..i].rsplit(';').next().unwrap_or("")).to_string();
        start = i + 1;
        if ch != '{' || pre.is_empty() || pre.starts_with('@') {
            continue;
        }
        classes.extend(CLASS.captures_iter(&pre).map(|m| m[1].to_string()));
        tags.extend(TAG.captures_iter(&pre).map(|m| m[1].to_lowercase()));
    }
    (classes, tags)
}

/// 07 CSS-2a, STYLE_SCOPE: what a component's own markup holds, anywhere in it — the element types written in lowercase,
/// the classes their `class` attributes give, and whether those are every class an element of it can have.
fn view_names(d: &Decl) -> (HashSet<String>, HashSet<String>, bool) {
    fn words(s: &str) -> Vec<String> {
        s.split(crate::parse::js_ws).filter(|w| !w.is_empty()).map(String::from).collect()
    }
    /// the classes an attribute's value gives, where every one is written: a string, a template of text, an arm of `?:`,
    /// `&&` / `||` / `??` over them, an array of them, a record's keys
    fn lits(e: &Expr) -> Option<Vec<String>> {
        match &e.k {
            ExprKind::Lit(Lit::Str(s)) => Some(words(s)),
            ExprKind::Lit(Lit::Bool(_) | Lit::Null | Lit::Undefined) => Some(vec![]),
            ExprKind::Lit(_) => None,
            ExprKind::Tpl(ps) => ps.iter().map(|p| if let TplPart::Str(s) = p { Some(s.as_str()) } else { None }).collect::<Option<Vec<&str>>>().map(|v| words(&v.concat())),
            ExprKind::If { t, f, .. } => Some([lits(t)?, lits(f)?].concat()),
            ExprKind::Bin { op, l, r } if matches!(op.as_str(), "&&" | "||" | "??") => {
                let r = lits(r)?;
                if op == "&&" {
                    return Some(r);
                }
                Some([lits(l)?, r].concat())
            }
            ExprKind::Arr(items) => items.iter().map(lits).collect::<Option<Vec<_>>>().map(|v| v.concat()),
            ExprKind::Rec(fields) => fields.iter().map(|f| if let Field::Kv { key, .. } = f { Some(words(key)) } else { None }).collect::<Option<Vec<_>>>().map(|v| v.concat()),
            _ => None,
        }
    }
    fn walk(n: Node, tags: &mut HashSet<String>, classes: &mut HashSet<String>, known: &mut bool) {
        if let Node::M(Markup { kind: MarkupKind::El { tag, attrs, .. }, .. }) = n {
            if tag.starts_with(|c: char| c.is_ascii_lowercase()) && !tag.contains('.') {
                tags.insert(tag.to_lowercase());
                for a in attrs {
                    if a.name == "..." {
                        *known = false;
                    }
                    if a.name == "class" {
                        match lits(&a.e) {
                            Some(l) => classes.extend(l),
                            None => *known = false,
                        }
                    }
                }
            }
        }
        children(n, true).into_iter().for_each(|c| walk(c, tags, classes, known));
    }
    let (mut tags, mut classes, mut known) = (HashSet::new(), HashSet::new(), true);
    walk(Node::D(d), &mut tags, &mut classes, &mut known);
    (tags, classes, known)
}

/// 07 CSS-2a, STYLE_SCOPE: a component's stylesheet that names a class or an element type its own markup does not have,
/// and another component of the module does — a rule that styles nothing, since that component is its own view (CSS-2).
/// Each as `(line, message, the word `style` of its <style>)`, in the module's order. `ref/src/style.ts` `styleScope`.
fn style_scope(decls: &[Decl], lines: &LineIndex) -> Vec<(i64, String, Span)> {
    struct C {
        name: String,
        line: i64,
        at: Span,
        css: Option<String>,
        tags: HashSet<String>,
        classes: HashSet<String>,
        known: bool,
    }
    fn collect(ds: &[Decl], lines: &LineIndex, out: &mut Vec<C>) {
        for d in ds {
            if let Decl::Component { name, view, .. } = d {
                let st = view.iter().find_map(|m| if let MarkupKind::Style(css) = &m.kind { Some((m, css)) } else { None });
                let (tags, classes, known) = view_names(d);
                let line = st.and_then(|(m, _)| m.line(lines)).unwrap_or(d.line(lines)) as i64;
                let at = st.filter(|(m, _)| !m.span.is_none()).map_or(Span::NONE, |(m, _)| Span::new(m.span.start as usize + 1, m.span.start as usize + 6));
                out.push(C { name: name.clone(), line, at, css: st.map(|(_, css)| css.clone()), tags, classes, known });
            }
            if let Decl::Component { decls, .. } | Decl::Fn { decls, .. } = d {
                collect(decls, lines, out);
            }
        }
    }
    let mut comps = vec![];
    collect(decls, lines, &mut comps);
    let mut out = vec![];
    for (i, c) in comps.iter().enumerate() {
        let Some(css) = &c.css else { continue };
        let (sc, st) = selector_names(css);
        let others: Vec<&C> = comps.iter().enumerate().filter(|(j, _)| *j != i).map(|(_, o)| o).collect();
        let cls: Vec<&String> = if c.known { sc.iter().filter(|x| !c.classes.contains(*x) && others.iter().any(|o| o.classes.contains(*x))).collect() } else { vec![] };
        let tgs: Vec<&String> = st.iter().filter(|x| !c.tags.contains(*x) && others.iter().any(|o| o.tags.contains(*x))).collect();
        if cls.is_empty() && tgs.is_empty() {
            continue;
        }
        let who: Vec<&str> = others.iter().filter(|o| cls.iter().any(|x| o.classes.contains(*x)) || tgs.iter().any(|x| o.tags.contains(*x))).map(|o| o.name.as_str()).collect();
        let names: Vec<String> = cls.iter().map(|x| format!("`.{x}`")).chain(tgs.iter().map(|x| format!("`{x}`"))).collect();
        let many = cls.len() + tgs.len() > 1;
        out.push((c.line, format!(
            "{} in {}'s <style> {} only what {} {}, and a component is its own view (CSS-2): {} nothing — move {} into {} own <style>, or give {} a class map (CSS-5)",
            names.join(", "),
            c.name,
            if many { "name" } else { "names" },
            who.join(" and "),
            if who.len() > 1 { "render" } else { "renders" },
            if many { "these rules style" } else { "the rule styles" },
            if many { "them" } else { "it" },
            if who.len() > 1 { "those components'".to_string() } else { format!("{}'s", who[0]) },
            if who.len() > 1 { "them" } else { "it" },
        ), c.at));
    }
    out
}

/// R-f-4a: whether a boundary's content is wholly taken by a catch-all inside it — untyped `errored`s whose fallback cannot
/// fail, markup that cannot fail, and plain elements with literal attributes around them: the line of the first such
/// catch-all (0 where it has none), or None where there is none, or anything else stands in the content.
/// `ref/src/check.ts` `coveringCatchAll`.
fn covering_catch_all(ms: &[Markup], lines: &LineIndex) -> Option<usize> {
    let mut inner = None;
    for m in ms {
        if static_markup(std::slice::from_ref(m)) {
            continue;
        }
        match &m.kind {
            MarkupKind::Errored { classes: None, fallback, .. } if static_markup(fallback) => inner = inner.or(Some(m.line(lines).unwrap_or(0))),
            MarkupKind::El { tag, attrs, children } if plain_tag(tag) && attrs.iter().all(|a| matches!(a.e.k, ExprKind::Lit(_))) => inner = inner.or(Some(covering_catch_all(children, lines)?)),
            _ => return None,
        }
    }
    inner
}
/// R-f-4a: markup that cannot fail — text, a literal read, plain elements with literal attributes around more of it.
fn static_markup(ms: &[Markup]) -> bool {
    ms.iter().all(|m| match &m.kind {
        MarkupKind::Text(_) | MarkupKind::Style(_) => true,
        MarkupKind::Read(e) => matches!(e.k, ExprKind::Lit(_)),
        MarkupKind::El { tag, attrs, children } => plain_tag(tag) && attrs.iter().all(|a| matches!(a.e.k, ExprKind::Lit(_))) && static_markup(children),
        _ => false,
    })
}
fn plain_tag(t: &str) -> bool {
    t.starts_with(|c: char| c.is_ascii_lowercase()) && t.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

/// 10 SV-7a: why an io built-in is one.
const IO_WHY: &str = "it reads the clock, chance or the console, or schedules work on the page: 10 SV-7a";
/// MO-10f, MO-8y: what every object has, which may answer the object itself — no field of a result whose type is named,
/// not written out. `ref/src/check.ts` `OBJECT_MEMBERS`.
const OBJECT_MEMBERS: [&str; 9] = ["valueOf", "toJSON", "toString", "toLocaleString", "constructor", "hasOwnProperty", "isPrototypeOf", "propertyIsEnumerable", "__proto__"];
/// MO-10g (2026-11-29): a declared JS component's function-typed prop is a handler — the library's to call, outside the
/// static graph (08 CN-3b) — unless its declaration says `pure`, or types it to answer a value (SC-4b: a function called
/// for what it answers). `handler` says it outright. `ref/src/check.ts` `jsPropHandles`.
fn js_prop_handles(p: &crate::parse::JsProp) -> bool {
    p.callback || (p.pure && !p.pure_word && !ty_answers_value(p.ty.as_deref()))
}
/// MO-10g (2026-11-29): what a write or an action given to a JS component's prop the library calls while it computes is
/// told: why the prop is one, and the word that says otherwise. `ref/src/check.ts` `handlerMissing`.
fn handler_missing(tag: &str, prop: &str, file: &str, drafted: bool, over: Option<(&str, &str)>, own: Option<(String, String, String)>) -> String {
    // (re-check 10's B, 2026-12-05: over a draft or a package's own declaration, the word is said in the project's `extend`
    // row — a component's props' words, MO-8y — printed whole; it said "a copy of the row", which no one could paste)
    let copy = match over {
        Some((name, from)) => format!(", over its declaration in rx-types/{from}.d.rx: `extend component {name}(props: {{ {prop}: handler }})` (MO-8y: the row below keeps its types; `rx-verify` holds the word where it runs)"),
        None if own.is_some() => {
            let (name, file, head) = own.unwrap();
            format!(" — write `handler` after `{head}` in the record of props, in {name}'s row, in {file}")
        }
        None if drafted => ", in a copy of the row in the project's rx-types/ (a drafted declaration under node_modules/.rx-types is written again; `rx-verify` holds the word where it runs)".to_string(),
        None => String::new(),
    };
    format!("to <{tag} {prop}>, which {file} marks `pure` or types as a function that answers a value: one the library calls while it computes, where a write or an action is refused (SC-3, SC-4b; Solid's REACTIVE_WRITE_IN_OWNED_SCOPE, ACTION_CALLED_IN_OWNED_SCOPE). If it calls `{prop}` only from an event or after one, as the DOM calls a handler, say so in the declaration — `{prop}: handler (…) => …`{copy} (MO-10g)")
}

/// RG-7b, MO-14 (2026-11-29): what CONTEXT_NOT_FOUND adds where no host declaration is above the module — a page a router
/// renders is applied by no `.rx` module, so nothing says what is above it until `host.d.rx` does (newcomer test 2, entry
/// 6: the provision was there, around `<Router />`). `ref/src/check.ts` `UNHOSTED`.
const UNHOSTED: &str = " — if JavaScript renders this component (a router's page), nothing here says what is above it: a host declaration does, `host.d.rx` beside the routes (09 MO-14), derived by `npx rx-declare --host --routes <routes folder> <root .rx>` once the router's own module has a declaration (`npx rx-declare ./src/router.ts --out src/router.d.rx`)";

/// E-10 (2026-12-01, the sixth review's N6-6, a11): a record written at the call whose field is the state read —
/// `useFloating({ open: open, … })` — where the library reads that field each time it needs it, the getter that reads
/// it live is JavaScript's to write: the helper, its row and the call. `ref/src/check.ts` `getterHint`.
fn getter_hint(a: &Expr, read: &str, fname: &str) -> String {
    let ExprKind::Rec(fields) = &a.k else { return String::new() };
    let Some(k) = fields.iter().find_map(|f| match f {
        Field::Kv { key, v } if matches!(&v.k, ExprKind::Id(n) if n == read) => Some(key.clone()),
        _ => None,
    }) else {
        return String::new();
    };
    let cap: String = k.chars().take(1).flat_map(|c| c.to_uppercase()).chain(k.chars().skip(1)).collect();
    format!(" — where the library reads the field {k} each time it needs it (an options record read lazily, as a getter is), the getter is JavaScript's to write: a helper in a `.js` module, `export const with{cap} = ({k}, rest) => ({{ get {k}() {{ return {k}() }}, ...rest }})`, declared `export pure fn with{cap}(ref {k}: T, rest: …): …`, and `{fname}(with{cap}({read}, {{ … }}))`")
}
