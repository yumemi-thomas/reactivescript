//! The abstract syntax (spec/02-core.md §1), as `ref/src/ast.ts` has it. Operators are spelled as in JS; types are TS's,
//! kept as text (07 §2). `to_json` writes a node the way `JSON.stringify` writes the reference's, so the two parsers are
//! diffed node for node (`ref/crate.ts`).

use std::collections::{HashMap, HashSet};

#[derive(Debug, Clone, PartialEq)]
pub enum Lit {
    Undefined,
    Null,
    Bool(bool),
    Num(f64),
    Str(String),
    /// 07 §3b: a BigInt, its value in decimal digits
    BigInt(String),
    /// 07 §3b: a regular expression literal, its pattern and flags as written (a new object each time it is evaluated)
    Regex(String, String),
}

#[derive(Debug, Clone, PartialEq)]
pub enum TplPart {
    Str(String),
    Expr(Expr),
}

#[derive(Debug, Clone, PartialEq)]
pub enum Field {
    Kv { key: String, v: Expr },
    Spread(Expr),
}

/// A byte range of the `.rx` source (`start..end`). `Span::NONE` marks a node the compiler made, not the parser: it is no
/// range of any text (`u32::MAX..u32::MAX`, past every source a `u32` offset can hold), so an empty span at offset 0 is
/// a position and `NONE` is not (rsvelte keeps "no position" apart the same way). A span's `Default` is `NONE`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Span {
    pub start: u32,
    pub end: u32,
}
impl Default for Span {
    fn default() -> Self {
        Span::NONE
    }
}
impl Span {
    pub const NONE: Span = Span { start: u32::MAX, end: u32::MAX };
    pub fn new(start: usize, end: usize) -> Self {
        Span { start: start as u32, end: end as u32 }
    }
    pub fn is_none(&self) -> bool {
        self.start == u32::MAX
    }
    /// The 1-based line `start` is on, its lines ended as a position counts them (`\r\n`, `\r`, `\n`: 11 CP-8h).
    pub fn line(&self, src: &str) -> usize {
        line_end_bytes(src.as_bytes()).take_while(|&i| i < self.start as usize).count() + 1
    }
    pub fn text<'a>(&self, src: &'a str) -> &'a str {
        src.get(self.start as usize..self.end as usize).unwrap_or("")
    }
}

/// Where a text's lines end, read once (rsvelte P4: a position is a byte offset, a `Span`; its line is computed from this
/// when something is printed or compared, never stored beside it). Built by the parser for each program (`Program::lines`);
/// owns no text: what a column needs of it (the characters of several bytes, a leading byte-order mark, which lines end
/// in `\r\n`) is read once with the line ends.
#[derive(Debug, Clone, Default)]
pub struct LineIndex {
    /// each line end's last byte (`line_end_bytes`)
    ends: Vec<u32>,
    /// each character of several bytes: where it starts, and how many bytes it has beyond the UTF-16 units it counts as
    wide: Vec<(u32, u32)>,
    /// a leading byte-order mark's bytes (no column: an editor holds the text without it)
    bom: u32,
    /// the line ends that are `\r\n` (by the index of their `\n` in `ends`): the `\r` is no column of the line's text
    crlf: Vec<u32>,
}
impl LineIndex {
    pub fn new(src: &str) -> Self {
        let b = src.as_bytes();
        let ends: Vec<u32> = line_end_bytes(b).map(|i| i as u32).collect();
        let wide = src.char_indices().filter(|(_, ch)| ch.len_utf8() > 1).map(|(i, ch)| (i as u32, (ch.len_utf8() - ch.len_utf16()) as u32)).collect();
        let crlf = ends.iter().enumerate().filter(|&(_, &e)| e > 0 && b[e as usize] == b'\n' && b[e as usize - 1] == b'\r').map(|(k, _)| k as u32).collect();
        LineIndex { ends, wide, bom: if src.starts_with('\u{feff}') { 3 } else { 0 }, crlf }
    }
    /// The 1-based line a byte offset is on.
    pub fn line(&self, at: u32) -> usize {
        self.ends.partition_point(|&e| e < at) + 1
    }
    /// The 1-based line a span starts on.
    pub fn of(&self, s: Span) -> usize {
        self.line(s.start)
    }
    /// A byte offset as a 1-based line and a 1-based column in UTF-16 code units — what `rxc check` prints after the line
    /// (`file:line:col`, as TypeScript and rustc print one) and LSP counts (0-based there). A leading byte-order mark is no
    /// column, and an offset past a line's text (on its `\r\n`) is the column just past it: `spans::Lines::line_col`'s.
    pub fn line_col(&self, at: u32) -> (usize, u32) {
        let line = self.line(at);
        let mut ls = if line < 2 { 0 } else { self.ends[line - 2] + 1 };
        if line == 1 {
            ls = ls.max(self.bom);
        }
        let mut le = self.ends.get(line - 1).copied().unwrap_or(u32::MAX);
        if self.crlf.binary_search(&((line - 1) as u32)).is_ok() {
            le -= 1;
        }
        let at = at.min(le).max(ls);
        let i = self.wide.partition_point(|&(o, _)| o < ls);
        let extra: u32 = self.wide[i..].iter().take_while(|&&(o, _)| o < at).map(|&(_, x)| x).sum();
        (line, at - ls - extra + 1)
    }
    /// How many line ends the text has.
    pub fn count(&self) -> usize {
        self.ends.len()
    }
    /// Each line end's last byte.
    pub fn ends(&self) -> &[u32] {
        &self.ends
    }
}

/// A diagnostic's anchor (spec/99 *Where a diagnostic is*): its span, and where it starts and ends as lines and 1-based
/// UTF-16 columns (`line` is the diagnostic's own).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct At {
    pub span: Span,
    pub col: u32,
    pub end_line: i64,
    pub end_col: u32,
}
impl At {
    pub fn of(lines: &LineIndex, span: Span) -> Option<At> {
        if span.is_none() {
            return None;
        }
        let (_, col) = lines.line_col(span.start);
        let (end_line, end_col) = lines.line_col(span.end);
        Some(At { span, col, end_line: end_line as i64, end_col })
    }
}
/// The last byte of each line end of a text, as a position counts them (11 CP-8h, LSP's): `\n`, `\r\n` (its `\n`), and a
/// `\r` alone. U+2028 and U+2029 are not line ends here (LSP does not count them; TypeScript does).
pub fn line_end_bytes(b: &[u8]) -> impl Iterator<Item = usize> + '_ {
    (0..b.len()).filter(move |&i| b[i] == b'\n' || (b[i] == b'\r' && b.get(i + 1) != Some(&b'\n')))
}

/// A node's identity (rsvelte P6, oxc's `NodeId`): what a fact about one node is keyed by in a side table, in place of its
/// address. Every node the parser, the loader or a pass makes is given a new one from one counter for the process, so two
/// live nodes never share one, whichever tree they are in; a clone keeps its node's (a copy of the tree keys the same
/// facts). The counter wraps after 2^32 nodes, long after the trees that held the first ones are gone.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct NodeId(u32);
static NEXT_ID: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(1);
impl NodeId {
    pub fn fresh() -> Self {
        NodeId(NEXT_ID.fetch_add(1, std::sync::atomic::Ordering::Relaxed))
    }
    pub fn index(self) -> u32 {
        self.0
    }
}
/// A node's own id. A clone of a node is another node and is given a new one, as it had another address: a pass that copies
/// a subtree to change it (emit's lowered copy of a fn, the loader's rewritten attribute) makes nodes no fact is about yet
/// (oxc's `clone_in`; nothing here needs a copy that keeps them).
#[derive(Debug)]
pub struct OwnId(NodeId);
impl OwnId {
    pub fn new() -> Self {
        OwnId(NodeId::fresh())
    }
}
impl Default for OwnId {
    fn default() -> Self {
        OwnId::new()
    }
}
impl Clone for OwnId {
    fn clone(&self) -> Self {
        OwnId::new()
    }
}
/// Side tables keyed by node.
pub type IdSet = rustc_hash::FxHashSet<NodeId>;
pub type IdMap<V> = rustc_hash::FxHashMap<NodeId, V>;

/// An expression and where it was written.
#[derive(Debug, Clone)]
pub struct Expr {
    pub k: ExprKind,
    pub span: Span,
    pub nid: OwnId,
    /// 07 §2 (2026-11-29): `e as T`, TypeScript's, written in imperative code — the type (several `as`, in order), read by
    /// the projection alone; everything else reads `e`
    pub cast: Option<String>,
}
/// Two expressions are the same when they are written the same, wherever: the span is left out (as the printed tree
/// leaves it out, `json::expr`), a statement's line in them is not (as it keeps it).
impl PartialEq for Expr {
    fn eq(&self, other: &Self) -> bool {
        self.k == other.k
    }
}
impl Expr {
    pub fn id(&self) -> NodeId {
        self.nid.0
    }
    pub fn new(k: ExprKind, span: Span) -> Self {
        Expr { k, span, nid: OwnId::new(), cast: None }
    }
    /// An expression the compiler made: no source.
    pub fn made(k: ExprKind) -> Self {
        Expr { k, span: Span::NONE, nid: OwnId::new(), cast: None }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub enum ExprKind {
    Lit(Lit),
    Id(String),
    Bin { op: String, l: Box<Expr>, r: Box<Expr> },
    Un { op: String, e: Box<Expr> },
    Pre { name: String, init: Option<Box<Expr>> },
    Peek(Box<Expr>),
    /// R-1, R-7; `stream`: `await*` (ST-6b)
    Await { e: Box<Expr>, init: Option<Box<Expr>>, stream: bool },
    Latest(Box<Expr>),
    Pending(Box<Expr>),
    If { c: Box<Expr>, t: Box<Expr>, f: Box<Expr> },
    Tpl(Vec<TplPart>),
    Member { o: Box<Expr>, p: String, opt: bool },
    Index { o: Box<Expr>, i: Box<Expr>, opt: bool },
    /// targs: TypeScript type arguments written at the call (`makeStore<Todos>(…)`, 07 §3), types only
    /// `make`: `new Date(…)` (10 SV-7a), a built-in that says it is made
    Call { f: Box<Expr>, args: Vec<Expr>, targs: Option<String>, make: bool },
    Arr(Vec<Expr>),
    Rec(Vec<Field>),
    /// `stmts`: a statement-bodied arrow (imperative scope, 07 §5)
    /// ptypes: a parameter's TypeScript type (07 §3), types only
    Fn { params: Vec<String>, body: Box<Expr>, stmts: Option<Vec<Stmt>>, ptypes: Vec<Option<String>> },
    /// ST-3
    Draft { seed: Box<Expr>, body: Vec<Stmt> },
    /// RG-7b
    Use(String),
    Spread(Box<Expr>),
    /// RG-4b: an object rest, `{ a, ...rest } = e` (the parser's own; Solid's `omit`)
    Omit { e: Box<Expr>, keys: Vec<String> },
    /// R-f-3
    Throw(Box<Expr>),
    /// R-f-4: `e catch (x: A | B) => alt`; classes absent: every failure
    Catch { e: Box<Expr>, name: Option<String>, classes: Option<Vec<String>>, alt: Box<Expr> },
    /// 07 CSS-5
    StyleMap { css: String },
    /// 12 SF-1d
    ServerFn { params: Vec<String>, ptypes: Vec<Option<String>>, ret: Option<String>, body: Vec<Stmt> },
}

#[derive(Debug, Clone, PartialEq)]
pub enum PathSeg {
    Name(String),
    Expr(Expr),
}

#[derive(Debug, Clone, PartialEq)]
pub struct Target {
    pub name: String,
    pub path: Vec<PathSeg>,
    /// `use name := …` (RG-7, O-4). `None`: not written by this form (a `guess` target).
    pub ctx: Option<bool>,
}
impl Target {
    pub fn is_ctx(&self) -> bool {
        self.ctx == Some(true)
    }
}

/// A statement and where it was written.
#[derive(Debug, Clone)]
pub struct Stmt {
    pub k: StmtKind,
    /// Where it was written; the line it starts on (`LineIndex::of`) is what a diagnostic about one statement of a long
    /// body is placed on.
    pub span: Span,
}

#[derive(Debug, Clone, PartialEq)]
pub enum StmtKind {
    Write { target: Target, e: Expr },
    Let { name: String, e: Expr, ty: Option<String> },
    Expr(Expr),
    Optimistic { target: Target, e: Expr },
    Refresh(String),
    Affects(String),
    Action(Vec<Stmt>),
    Sif { c: Expr, t: Vec<Stmt>, f: Vec<Stmt> },
    /// 07 §5: `for (const x of e) { … }`, a loop of imperative scope
    For { name: String, e: Expr, body: Vec<Stmt> },
    Return(Option<Expr>),
    /// `catch_at`: where the caught error's name is written (0: none)
    Try { body: Vec<Stmt>, catch_name: Option<String>, catch_classes: Option<Vec<String>>, handler: Option<Vec<Stmt>>, fin: Option<Vec<Stmt>>, catch_at: u32 },
    Throw(Expr),
}
impl PartialEq for Stmt {
    fn eq(&self, other: &Self) -> bool {
        self.k == other.k && self.span.start == other.span.start
    }
}
impl Stmt {
    pub fn kind(&self) -> &'static str {
        self.k.kind()
    }
}
impl StmtKind {
    pub fn kind(&self) -> &'static str {
        match self {
            StmtKind::Write { .. } => "write",
            StmtKind::Let { .. } => "let",
            StmtKind::Expr(_) => "expr",
            StmtKind::Optimistic { .. } => "optimistic",
            StmtKind::Refresh(_) => "refresh",
            StmtKind::Affects(_) => "affects",
            StmtKind::Action(_) => "action",
            StmtKind::Sif { .. } => "sif",
            StmtKind::For { .. } => "for",
            StmtKind::Return(_) => "return",
            StmtKind::Try { .. } => "try",
            StmtKind::Throw(_) => "throw",
        }
    }
}

#[derive(Debug, Clone)]
pub struct Param {
    pub name: String,
    pub r#ref: bool,
    pub ty: Option<String>,
    /// `b?: T`, a trailing value parameter a call may leave out (E-9a)
    pub opt: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Side {
    Server,
    Client,
}
impl Side {
    pub fn as_str(self) -> &'static str {
        match self {
            Side::Server => "server",
            Side::Client => "client",
        }
    }
}

#[derive(Debug, Clone)]
pub struct ImportName {
    pub name: String,
    pub alias: String,
}

/// MO-6e: the module an import's code reaches its names through (`resolved`), and each alias's name there.
#[derive(Debug, Clone)]
pub struct Through {
    pub resolved: String,
    pub names: Vec<(String, String)>,
}

#[derive(Debug, Clone)]
pub enum Decl {
    Source { name: String, init: Expr, span: Span, nid: OwnId, question: bool, ty: Option<String>, exported: bool, key: Option<String> },
    Eq { name: String, e: Expr, span: Span, nid: OwnId, deferred: bool, key: Option<String>, ty: Option<String>, exported: bool },
    Import {
        /// MO-6d: `import * as Select from "m"` — the namespace's name; `names` are then the members the module names,
        /// `Select.Item`, each bound as `Select$Item`
        ns: Option<String>,
        names: Vec<ImportName>,
        from: String,
        pure: bool,
        /// MO-15f: `import reads { … }` — the calls write nothing (R-io-5)
        reads: bool,
        side: Option<Side>,
        span: Span, nid: OwnId,
        fails: Option<Vec<String>>,
        /// an `.rx` import's module key (MO-1, set by the loader)
        resolved: Option<String>,
        /// the scenario prelude's own module (`names.rs`)
        prelude: bool,
        /// a JS import's declaration file (MO-8)
        declared: Option<String>,
        declared_errors: Option<Vec<String>>,
        /// SV-5a: the declared error classes' sent fields, by class (only those that list some)
        declared_error_fields: Option<Vec<(String, Vec<String>)>>,
        declared_pure: Option<Vec<String>>,
        declared_side: Option<Vec<(String, Side)>>,
        /// MO-6e: `export { … } from "m.rx"`, a re-export: its names are imports of the module too
        reexport: bool,
        /// MO-6e, a package (2026-11-26): an import a signature's re-export sent to the module that declares its names — the
        /// module its code reaches them through, and each alias's name there (set by the loader)
        through: Option<Through>,
    },
    Error { name: String, params: Vec<String>, ptypes: Vec<Option<String>>, msg: Option<Expr>, span: Span, nid: OwnId, exported: bool },
    TypeDecl { name: String, span: Span, nid: OwnId, text: String, exported: bool },
    Effect { inputs: Vec<Expr>, body: Vec<Stmt>, span: Span, nid: OwnId },
    /// `tparams`: `<T>`, as text (07 §2); `named`: it declares only names for values (E-9b, set by the loader)
    Fn { name: String, params: Vec<Param>, decls: Vec<Decl>, tail: Expr, span: Span, nid: OwnId, ret: Option<String>, exported: bool, tparams: Option<String>, named: bool },
    /// `tparams`: `<T>`, as text (07 §2)
    Component { name: String, props: String, decls: Vec<Decl>, view: Vec<Markup>, span: Span, nid: OwnId, props_type: Option<String>, no_props: bool, exported: bool, is_default: bool, tparams: Option<String>, /** RG-4c: children nobody declares, used as a value and given one by every caller (set by the loader) */ kids_value: bool },
    Action { name: String, params: Vec<String>, ptypes: Vec<Option<String>>, /** AC-1f: how many of them a call must pass, where the last ones may be left out (`by?`) */ required: Option<usize>, /** AC-1i (B10): the value it answers at the call, declared */ ret: Option<String>, body: Vec<Stmt>, span: Span, nid: OwnId, exported: bool },
    Server { name: String, params: Vec<String>, ptypes: Vec<Option<String>>, ret: Option<String>, body: Vec<Stmt>, span: Span, nid: OwnId, exported: bool },
    Provide { name: String, e: Expr, span: Span, nid: OwnId },
    Context { name: String, ty: Option<String>, source: bool, dflt: Option<Expr>, span: Span, nid: OwnId, exported: bool },
}
impl Decl {
    /// The 1-based line it starts on, in the program `lines` indexes.
    pub fn line(&self, lines: &LineIndex) -> usize {
        lines.of(self.span())
    }
    /// Where the declaration was written, from its first keyword (`export` included) to its end.
    pub fn span(&self) -> Span {
        match self {
            Decl::Source { span, .. }
            | Decl::Eq { span, .. }
            | Decl::Import { span, .. }
            | Decl::Error { span, .. }
            | Decl::TypeDecl { span, .. }
            | Decl::Effect { span, .. }
            | Decl::Fn { span, .. }
            | Decl::Component { span, .. }
            | Decl::Action { span, .. }
            | Decl::Server { span, .. }
            | Decl::Provide { span, .. }
            | Decl::Context { span, .. } => *span,
        }
    }
    pub fn id(&self) -> NodeId {
        match self {
            Decl::Source { nid, .. }
            | Decl::Eq { nid, .. }
            | Decl::Import { nid, .. }
            | Decl::Error { nid, .. }
            | Decl::TypeDecl { nid, .. }
            | Decl::Effect { nid, .. }
            | Decl::Fn { nid, .. }
            | Decl::Component { nid, .. }
            | Decl::Action { nid, .. }
            | Decl::Server { nid, .. }
            | Decl::Provide { nid, .. }
            | Decl::Context { nid, .. } => nid.0,
        }
    }
    pub fn set_span(&mut self, to: Span) {
        match self {
            Decl::Source { span, .. }
            | Decl::Eq { span, .. }
            | Decl::Import { span, .. }
            | Decl::Error { span, .. }
            | Decl::TypeDecl { span, .. }
            | Decl::Effect { span, .. }
            | Decl::Fn { span, .. }
            | Decl::Component { span, .. }
            | Decl::Action { span, .. }
            | Decl::Server { span, .. }
            | Decl::Provide { span, .. }
            | Decl::Context { span, .. } => *span = to,
        }
    }
    /// Its `k`, as `to_json` writes it.
    pub fn kind(&self) -> &'static str {
        match self {
            Decl::Source { .. } => "source",
            Decl::Eq { .. } => "eq",
            Decl::Import { .. } => "import",
            Decl::Error { .. } => "error",
            Decl::TypeDecl { .. } => "typedecl",
            Decl::Effect { .. } => "effect",
            Decl::Fn { .. } => "fn",
            Decl::Component { .. } => "component",
            Decl::Action { .. } => "action",
            Decl::Server { .. } => "server",
            Decl::Provide { .. } => "provide",
            Decl::Context { .. } => "context",
        }
    }
    /// The name a declaration binds (`"name" in d`): every kind but `import` and `effect`.
    pub fn name(&self) -> Option<&str> {
        match self {
            Decl::Source { name, .. }
            | Decl::Eq { name, .. }
            | Decl::Error { name, .. }
            | Decl::TypeDecl { name, .. }
            | Decl::Fn { name, .. }
            | Decl::Component { name, .. }
            | Decl::Action { name, .. }
            | Decl::Server { name, .. }
            | Decl::Provide { name, .. }
            | Decl::Context { name, .. } => Some(name),
            Decl::Import { .. } | Decl::Effect { .. } => None,
        }
    }
    pub fn exported(&self) -> bool {
        match self {
            Decl::Source { exported, .. }
            | Decl::Eq { exported, .. }
            | Decl::Error { exported, .. }
            | Decl::TypeDecl { exported, .. }
            | Decl::Fn { exported, .. }
            | Decl::Component { exported, .. }
            | Decl::Action { exported, .. }
            | Decl::Server { exported, .. }
            | Decl::Context { exported, .. } => *exported,
            _ => false,
        }
    }
    pub fn set_exported(&mut self) {
        match self {
            Decl::Source { exported, .. }
            | Decl::Eq { exported, .. }
            | Decl::Error { exported, .. }
            | Decl::TypeDecl { exported, .. }
            | Decl::Fn { exported, .. }
            | Decl::Component { exported, .. }
            | Decl::Action { exported, .. }
            | Decl::Server { exported, .. }
            | Decl::Context { exported, .. } => *exported = true,
            _ => {}
        }
    }
}

#[derive(Debug, Clone)]
pub struct Attr {
    pub name: String,
    pub e: Expr,
    /// the attribute's name
    pub span: Span,
    pub nid: OwnId,
}
impl Attr {
    pub fn id(&self) -> NodeId {
        self.nid.0
    }
    pub fn new(name: String, e: Expr, span: Span) -> Self {
        Attr { name, e, span, nid: OwnId::new() }
    }
}

#[derive(Debug, Clone)]
pub enum MarkupKind {
    El { tag: String, attrs: Vec<Attr>, children: Vec<Markup> },
    Read(Expr),
    Text(String),
    /// 07 §6b CSS-1
    Style(String),
    Mif { c: Expr, t: Vec<Markup>, t_decls: Vec<Decl>, f: Vec<Markup>, f_decls: Vec<Decl> },
    /// RG-2b: `for x in xs`, or `for (x, i) in xs` with the row's index, an equation (2026-11-29)
    Mfor { name: String, index: Option<String>, xs: Expr, decls: Vec<Decl>, body: Vec<Markup> },
    /// MO-11k: `view (a, b) { … }`, a JS component's render prop
    Mview { prop: Option<String>, params: Vec<String>, decls: Vec<Decl>, body: Vec<Markup> },
    /// H-5/H-6
    Loading { on: Option<Expr>, fallback: Vec<Markup>, decls: Vec<Decl>, body: Vec<Markup> },
    /// H-12, R-f-4
    Errored { fallback: Vec<Markup>, decls: Vec<Decl>, body: Vec<Markup>, err_name: Option<String>, classes: Option<Vec<String>> },
    /// RG-8
    Portal { to: Option<Expr>, decls: Vec<Decl>, body: Vec<Markup> },
}

#[derive(Debug, Clone)]
pub struct Markup {
    pub kind: MarkupKind,
    /// Where it was written. Text has a span and no line (as the reference's AST has none for it); markup a pass makes
    /// has neither (`Span::NONE`).
    pub span: Span,
    pub nid: OwnId,
}
impl Markup {
    pub fn id(&self) -> NodeId {
        self.nid.0
    }
    pub fn new(kind: MarkupKind, span: Span) -> Self {
        Markup { kind, span, nid: OwnId::new() }
    }
    /// The line it starts on, where it has one: not text, not markup a pass made.
    pub fn line(&self, lines: &LineIndex) -> Option<usize> {
        (!matches!(self.kind, MarkupKind::Text(_)) && !self.span.is_none()).then(|| lines.of(self.span))
    }
}

#[derive(Debug, Clone)]
pub struct Program {
    pub decls: Vec<Decl>,
    pub view: Vec<Markup>,
    /// markup written at the top level (refused, TOP_LEVEL_MARKUP); `None` when the view is the default component's (MO-1c)
    pub legacy_view: Option<bool>,
    /// CP-8a: where each leaf the tree keeps as text was written — a declared name, a parameter, a written type, a write's
    /// target, an import's names and path, a record's key — sorted by start; the projection maps them from here
    pub names: Vec<Span>,
    /// Where the source's lines end: every line of the program is computed from a span through it (rsvelte P4)
    pub lines: std::sync::Arc<LineIndex>,
}
impl Program {
    /// The 1-based line a span of this program starts on.
    pub fn line(&self, s: Span) -> usize {
        self.lines.of(s)
    }
}

// ---------------------------------------------------------------- the tree walker
/// A node of the tree, as the reference walks it generically (`Object.values`): an expression, a statement, a
/// declaration, markup. The one walker of the typed tree: what a pass asks of every node is a `match` on it, and
/// `children` the way down — no copy of the tree as data (rsvelte P5).
#[derive(Clone, Copy)]
pub enum Node<'a> {
    E(&'a Expr),
    S(&'a Stmt),
    D(&'a Decl),
    M(&'a Markup),
}
/// The children of a node in the order `Object.values` gives them over `to_json` (its keys' order); `paths`: also a
/// write's target path (an object without `k`, which only a walk over every value reaches).
pub fn children<'a>(n: Node<'a>, paths: bool) -> Vec<Node<'a>> {
    let mut out = vec![];
    let ss = |out: &mut Vec<Node<'a>>, ss: &'a [Stmt]| out.extend(ss.iter().map(Node::S));
    match n {
        Node::E(e) => match &e.k {
            ExprKind::Lit(_) | ExprKind::Id(_) | ExprKind::Use(_) | ExprKind::StyleMap { .. } => {}
            ExprKind::Bin { l, r, .. } => out.extend([Node::E(l), Node::E(r)]),
            ExprKind::Un { e, .. } | ExprKind::Peek(e) | ExprKind::Latest(e) | ExprKind::Pending(e) | ExprKind::Spread(e) | ExprKind::Omit { e, .. } | ExprKind::Throw(e) => out.push(Node::E(e)),
            ExprKind::Pre { init, .. } => out.extend(init.iter().map(|x| Node::E(x))),
            ExprKind::Await { e, init, .. } => {
                out.push(Node::E(e));
                out.extend(init.iter().map(|x| Node::E(x)));
            }
            ExprKind::If { c, t, f } => out.extend([Node::E(c), Node::E(t), Node::E(f)]),
            ExprKind::Tpl(parts) => out.extend(parts.iter().filter_map(|p| if let TplPart::Expr(e) = p { Some(Node::E(e)) } else { None })),
            ExprKind::Member { o, .. } => out.push(Node::E(o)),
            ExprKind::Index { o, i, .. } => out.extend([Node::E(o), Node::E(i)]),
            ExprKind::Call { f, args, .. } => {
                out.push(Node::E(f));
                out.extend(args.iter().map(Node::E));
            }
            ExprKind::Arr(items) => out.extend(items.iter().map(Node::E)),
            ExprKind::Rec(fields) => out.extend(fields.iter().map(|f| match f {
                Field::Kv { v, .. } => Node::E(v),
                Field::Spread(e) => Node::E(e),
            })),
            ExprKind::Fn { body, stmts, .. } => {
                out.push(Node::E(body));
                if let Some(s) = stmts {
                    ss(&mut out, s);
                }
            }
            ExprKind::Draft { seed, body } => {
                out.push(Node::E(seed));
                ss(&mut out, body);
            }
            ExprKind::Catch { e, alt, .. } => out.extend([Node::E(e), Node::E(alt)]),
            ExprKind::ServerFn { body, .. } => ss(&mut out, body),
        },
        Node::S(s) => match &s.k {
            StmtKind::Write { target, e } | StmtKind::Optimistic { target, e } => {
                if paths {
                    out.extend(target.path.iter().filter_map(|p| if let PathSeg::Expr(x) = p { Some(Node::E(x)) } else { None }));
                }
                out.push(Node::E(e));
            }
            StmtKind::Let { e, .. } | StmtKind::Expr(e) | StmtKind::Throw(e) => out.push(Node::E(e)),
            StmtKind::Refresh(_) | StmtKind::Affects(_) => {}
            StmtKind::Action(body) => ss(&mut out, body),
            StmtKind::Sif { c, t, f } => {
                out.push(Node::E(c));
                ss(&mut out, t);
                ss(&mut out, f);
            }
            StmtKind::For { e, body, .. } => {
                out.push(Node::E(e));
                ss(&mut out, body);
            }
            StmtKind::Return(e) => out.extend(e.iter().map(Node::E)),
            StmtKind::Try { body, handler, fin, .. } => {
                ss(&mut out, body);
                if let Some(h) = handler {
                    ss(&mut out, h);
                }
                if let Some(f) = fin {
                    ss(&mut out, f);
                }
            }
        },
        Node::D(d) => match d {
            Decl::Source { init: e, .. } | Decl::Eq { e, .. } | Decl::Provide { e, .. } => out.push(Node::E(e)),
            Decl::Import { .. } | Decl::TypeDecl { .. } => {}
            Decl::Error { msg, .. } => out.extend(msg.iter().map(Node::E)),
            Decl::Effect { inputs, body, .. } => {
                out.extend(inputs.iter().map(Node::E));
                ss(&mut out, body);
            }
            Decl::Fn { decls, tail, .. } => {
                out.extend(decls.iter().map(Node::D));
                out.push(Node::E(tail));
            }
            Decl::Component { decls, view, .. } => {
                out.extend(decls.iter().map(Node::D));
                out.extend(view.iter().map(Node::M));
            }
            Decl::Action { body, .. } | Decl::Server { body, .. } => ss(&mut out, body),
            Decl::Context { dflt, .. } => out.extend(dflt.iter().map(Node::E)),
        },
        Node::M(m) => {
            let ms = |out: &mut Vec<Node<'a>>, ms: &'a [Markup]| out.extend(ms.iter().map(Node::M));
            let ds = |out: &mut Vec<Node<'a>>, ds: &'a [Decl]| out.extend(ds.iter().map(Node::D));
            match &m.kind {
                MarkupKind::El { attrs, children, .. } => {
                    out.extend(attrs.iter().map(|a| Node::E(&a.e)));
                    ms(&mut out, children);
                }
                MarkupKind::Read(e) => out.push(Node::E(e)),
                MarkupKind::Text(_) | MarkupKind::Style(_) => {}
                MarkupKind::Mif { c, t, t_decls, f, f_decls } => {
                    out.push(Node::E(c));
                    ms(&mut out, t);
                    ds(&mut out, t_decls);
                    ms(&mut out, f);
                    ds(&mut out, f_decls);
                }
                MarkupKind::Mview { decls, body, .. } => {
                    ds(&mut out, decls);
                    ms(&mut out, body);
                }
                MarkupKind::Mfor { xs, decls, body, .. } => {
                    out.push(Node::E(xs));
                    ds(&mut out, decls);
                    ms(&mut out, body);
                }
                MarkupKind::Loading { on, fallback, decls, body } => {
                    out.extend(on.iter().map(Node::E));
                    ms(&mut out, fallback);
                    ds(&mut out, decls);
                    ms(&mut out, body);
                }
                MarkupKind::Errored { fallback, decls, body, .. } => {
                    ms(&mut out, fallback);
                    ds(&mut out, decls);
                    ms(&mut out, body);
                }
                MarkupKind::Portal { to, decls, body } => {
                    out.extend(to.iter().map(Node::E));
                    ds(&mut out, decls);
                    ms(&mut out, body);
                }
            }
        }
    }
    out
}

/// Every declaration in these blocks and the blocks within them (a fn's, a component's, markup's), each before those
/// inside it.
pub fn each_decl<'a>(ds: &'a [Decl], ms: &'a [Markup], f: &mut dyn FnMut(&'a Decl)) {
    for d in ds {
        f(d);
        match d {
            Decl::Fn { decls, .. } => each_decl(decls, &[], f),
            Decl::Component { decls, view, .. } => each_decl(decls, view, f),
            _ => {}
        }
    }
    for m in ms {
        match &m.kind {
            MarkupKind::El { children, .. } => each_decl(&[], children, f),
            MarkupKind::Read(_) | MarkupKind::Text(_) | MarkupKind::Style(_) => {}
            MarkupKind::Mif { t, t_decls, f: fm, f_decls, .. } => {
                each_decl(t_decls, t, f);
                each_decl(f_decls, fm, f);
            }
            MarkupKind::Mfor { decls, body, .. } | MarkupKind::Mview { decls, body, .. } | MarkupKind::Portal { decls, body, .. } => each_decl(decls, body, f),
            MarkupKind::Loading { fallback, decls, body, .. } | MarkupKind::Errored { fallback, decls, body, .. } => {
                each_decl(&[], fallback, f);
                each_decl(decls, body, f);
            }
        }
    }
}
/// The declaration `id` names in `d`, `d` itself included.
pub fn decl_in(d: &Decl, id: NodeId) -> Option<&Decl> {
    let mut out = None;
    each_decl(std::slice::from_ref(d), &[], &mut |x| {
        if out.is_none() && x.id() == id {
            out = Some(x);
        }
    });
    out
}
/// The expressions of `n` (closures, a write's path) whose ids are in `ids`.
pub fn exprs_by_id<'a>(n: Node<'a>, ids: &IdSet, out: &mut IdMap<&'a Expr>) {
    if let Node::E(e) = n {
        if ids.contains(&e.id()) {
            out.insert(e.id(), e);
        }
    }
    for c in children(n, true) {
        exprs_by_id(c, ids, out);
    }
}
/// A program's top nodes, in `to_json`'s order: its declarations, then its view.
pub fn program_nodes(p: &Program) -> impl Iterator<Item = Node<'_>> {
    p.decls.iter().map(Node::D).chain(p.view.iter().map(Node::M))
}
/// Whether `n` or a node anywhere in it (closures, a write's path) is one `f` says: what a search of the printed tree for
/// `"k":"…"` found.
pub fn any_node(n: Node, f: &dyn Fn(Node) -> bool) -> bool {
    f(n) || children(n, true).into_iter().any(|c| any_node(c, f))
}
/// An `await` anywhere in it, closures included (`JSON.stringify(x).includes('"k":"await"')`).
pub fn has_await(n: Node) -> bool {
    any_node(n, &|n| matches!(n, Node::E(Expr { k: ExprKind::Await { .. }, .. })))
}

/// C-1: the contexts an expression uses where it stands — not in a closure, which runs later, unless a call has it
/// (`ref/src/ast.ts` `usesNow`). `skip`: a context whose uses are not counted (a provision's own).
pub fn uses_now(n: Node, called: bool, skip: Option<&str>, out: &mut indexmap::IndexSet<String>) {
    let k = if let Node::E(e) = n { Some(&e.k) } else { None };
    match k {
        Some(ExprKind::Use(name)) => {
            if skip != Some(name.as_str()) {
                out.insert(name.clone());
            }
            return;
        }
        Some(ExprKind::ServerFn { .. }) => return,
        Some(ExprKind::Fn { .. }) if !called => return,
        _ => {}
    }
    let inner = matches!(k, Some(ExprKind::Call { .. })) || (called && !matches!(k, Some(ExprKind::Fn { .. })));
    for c in children(n, true) {
        uses_now(c, inner, skip, out);
    }
}
/// RG-7b: a `use` of the context `name` written in what its provision is given (`ref/src/ast.ts` `ownUses`; an
/// expression holds no block that could provide it itself).
pub fn own_use(e: &Expr, name: &str) -> bool {
    any_node(Node::E(e), &|n| matches!(n, Node::E(Expr { k: ExprKind::Use(u), .. }) if u == name))
}

/// E-9b: how the names of a fn's body are read from its result: the ones reached, a name after those it reads, each with
/// whether it is read in one place and not in a closure, so that its expression can stand there (E-3: it is then evaluated
/// when that place is, as in the one-line form). The others are shared: evaluated at most once for a call.
pub fn locals_of<'a>(decls: &'a [Decl], tail: &'a Expr) -> Vec<(&'a str, &'a Expr, bool)> {
    struct W<'a> {
        eqs: HashMap<&'a str, &'a Expr>,
        seen: HashMap<&'a str, usize>,
        held: HashSet<&'a str>,
        order: Vec<&'a str>,
    }
    impl<'a> W<'a> {
        fn go(&mut self, n: Node<'a>, inner: bool) {
            let mut inner = inner;
            if let Node::E(e) = n {
                if let ExprKind::Id(x) = &e.k {
                    if let Some((&k, &v)) = self.eqs.get_key_value(x.as_str()) {
                        if inner {
                            self.held.insert(k);
                        }
                        let c = self.seen.entry(k).or_default();
                        *c += 1;
                        if *c == 1 {
                            self.go(Node::E(v), false);
                            self.order.push(k);
                        }
                        return;
                    }
                }
                inner |= matches!(e.k, ExprKind::Fn { .. });
            }
            for c in children(n, true) {
                self.go(c, inner);
            }
        }
    }
    let mut w = W { eqs: decls.iter().filter_map(|d| if let Decl::Eq { name, e, .. } = d { Some((name.as_str(), e)) } else { None }).collect(), seen: HashMap::new(), held: HashSet::new(), order: vec![] };
    w.go(Node::E(tail), false);
    w.order.iter().map(|n| (*n, w.eqs[n], w.seen[n] == 1 && !w.held.contains(n))).collect()
}
impl Expr {
    pub fn kind(&self) -> &'static str {
        match &self.k {
            ExprKind::Lit(_) => "lit",
            ExprKind::Id(_) => "id",
            ExprKind::Bin { .. } => "bin",
            ExprKind::Un { .. } => "un",
            ExprKind::Pre { .. } => "pre",
            ExprKind::Peek(_) => "peek",
            ExprKind::Await { .. } => "await",
            ExprKind::Latest(_) => "latest",
            ExprKind::Pending(_) => "pending",
            ExprKind::If { .. } => "if",
            ExprKind::Tpl(_) => "tpl",
            ExprKind::Member { .. } => "member",
            ExprKind::Index { .. } => "index",
            ExprKind::Call { .. } => "call",
            ExprKind::Arr(_) => "arr",
            ExprKind::Rec(_) => "rec",
            ExprKind::Fn { .. } => "fn",
            ExprKind::Draft { .. } => "draft",
            ExprKind::Use(_) => "use",
            ExprKind::Spread(_) => "spread",
            ExprKind::Omit { .. } => "omit",
            ExprKind::Throw(_) => "throw",
            ExprKind::Catch { .. } => "catch",
            ExprKind::StyleMap { .. } => "stylemap",
            ExprKind::ServerFn { .. } => "serverfn",
        }
    }
}

pub(crate) fn reads_context(n: Node) -> bool {
    matches!(n, Node::E(Expr { k: ExprKind::Use(_), .. }))
        || matches!(n, Node::S(Stmt { k: StmtKind::Write { target, .. } | StmtKind::Optimistic { target, .. }, .. }) if target.is_ctx())
        || children(n, true).into_iter().any(reads_context)
}
/// E-9, RG-6: a call of a fn happens once, where it is written — it has a `ref` parameter, its body declares, or it reads
/// a context (RG-7b: the provision above the region of the call, as MO-12b's `uses(c)` on a JS fn).
pub fn instantiates(params: &[Param], decls: &[Decl], tail: &Expr, named: bool) -> bool {
    params.iter().any(|p| p.r#ref) || has_region(decls, tail, named)
}
/// RG-6a: its call is a region of its own.
pub fn has_region(decls: &[Decl], tail: &Expr, named: bool) -> bool {
    !named && !decls.is_empty() || reads_context(Node::E(tail))
}
/// E-9: what makes it instantiate, for a message (bug 22): its first `ref` parameter, its first declaration, or a context.
pub fn instantiates_why(params: &[Param], decls: &[Decl]) -> String {
    if let Some(p) = params.iter().find(|p| p.r#ref) {
        return format!("takes a `ref` parameter, `{}`", p.name);
    }
    let named = |what: &str, n: &str| if n.is_empty() { what.to_string() } else { format!("{what}, `{n}`") };
    match decls.first() {
        Some(Decl::Source { name, .. }) => format!("declares {}", named("a source", name)),
        Some(Decl::Eq { name, .. }) => format!("declares {}", named("an equation", name)),
        Some(Decl::TypeDecl { name, .. }) => format!("declares {}", named("a type", name)),
        Some(Decl::Effect { .. }) => "declares an effect".into(),
        Some(Decl::Provide { name, .. }) => format!("provides {}", named("a context", name)),
        Some(Decl::Error { name, .. }) => format!("declares {}", named("an error", name)),
        Some(Decl::Fn { name, .. }) => format!("declares {}", named("a fn", name)),
        Some(Decl::Component { name, .. }) => format!("declares {}", named("a component", name)),
        Some(Decl::Action { name, .. }) => format!("declares {}", named("an action", name)),
        Some(Decl::Server { name, .. }) => format!("declares {}", named("a server", name)),
        Some(Decl::Context { name, .. }) => format!("declares {}", named("a context", name)),
        Some(Decl::Import { .. }) => "declares an import".into(),
        None => "reads a context".into(),
    }
}

fn reads_own(n: Node, me: &str) -> bool {
    matches!(n, Node::E(Expr { k: ExprKind::Pre { name, .. }, .. }) if name == me) || children(n, true).into_iter().any(|c| reads_own(c, me))
}
/// C-2: the places of an equation that builds on its own last value (`pre self`) whose value the result may hold: an item,
/// a field, an arm, an argument, what a draft's write gives. A whole store held there is a copy (`kept`), as a write of its
/// source replaces the root (ST-2a) and what the equation holds is the value it was.
pub fn kept_parts<'a>(e: &'a Expr, me: &str) -> Vec<&'a Expr> {
    fn go<'a>(x: &'a Expr, out: &mut Vec<&'a Expr>) {
        match &x.k {
            ExprKind::Id(_) | ExprKind::Member { .. } | ExprKind::Index { .. } | ExprKind::Use(_) | ExprKind::Peek(_) | ExprKind::Latest(_) => out.push(x),
            ExprKind::Arr(xs) => xs.iter().for_each(|x| go(x, out)),
            ExprKind::Rec(fs) => fs.iter().for_each(|f| {
                if let Field::Kv { v, .. } = f {
                    go(v, out)
                }
            }),
            ExprKind::If { t, f, .. } => {
                go(t, out);
                go(f, out);
            }
            ExprKind::Bin { op, l, r } if matches!(op.as_str(), "&&" | "||" | "??") => {
                go(l, out);
                go(r, out);
            }
            ExprKind::Call { args, .. } => args.iter().for_each(|x| go(x, out)),
            ExprKind::Await { e, .. } => go(e, out),
            ExprKind::Catch { e, alt, .. } => {
                go(e, out);
                go(alt, out);
            }
            ExprKind::Draft { body, .. } => body.iter().for_each(|s| {
                if let StmtKind::Write { e, .. } = &s.k {
                    go(e, out)
                }
            }),
            _ => {}
        }
    }
    let mut out = vec![];
    if reads_own(Node::E(e), me) {
        go(e, &mut out);
    }
    out
}

/// An expression written out as a constant: a literal, or an array, a record, a template or a sign over them.
pub(crate) fn constant(e: &Expr) -> bool {
    match &e.k {
        ExprKind::Lit(_) => true,
        ExprKind::Un { e, .. } => constant(e),
        ExprKind::Tpl(parts) => parts.iter().all(|p| match p {
            TplPart::Str(_) => true,
            TplPart::Expr(e) => constant(e),
        }),
        ExprKind::Arr(items) => items.iter().all(constant),
        ExprKind::Rec(fields) => fields.iter().all(|f| matches!(f, Field::Kv { v, .. } if constant(v))),
        _ => false,
    }
}
