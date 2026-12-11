//! The parser: `ref/src/parse.ts`, a hand-rolled scanner and recursive descent over `.rx` text (07). It produces the same
//! tree, and fails with the same messages, as the reference; `ref/crate.ts` diffs the two on every scenario program.

use crate::ast::*;
use regex::Regex;
use std::collections::HashSet;
use std::sync::LazyLock;

#[derive(Debug, Clone, PartialEq)]
/// What failed to parse; where (a byte offset), and in which file, when known; and its code: the habit `hint` recognised
/// (guide/diagnostics.md), else `PARSE`.
pub struct ParseError(pub String, pub Option<usize>, pub Option<String>, pub &'static str);
impl std::fmt::Display for ParseError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}
type R<T> = Result<T, ParseError>;

macro_rules! re {
    ($name:ident, $pat:expr) => {
        static $name: LazyLock<Regex> = LazyLock::new(|| js_regex($pat));
    };
}
/// A pattern as JavaScript reads it without its `u` flag, so that the reference's regular expressions and these say one
/// thing of one text: `\s` is JavaScript's white space (U+FEFF is, U+0085 is not), `\w`, `\d` and `\b` are ASCII's, and `.`
/// stops at each of JavaScript's line ends.
pub fn js_regex(pat: &str) -> Regex {
    let (mut out, mut cs, mut class) = (String::with_capacity(pat.len()), pat.chars(), false);
    while let Some(c) = cs.next() {
        match (c, if c == '\\' { cs.next() } else { None }) {
            (_, Some('s')) => out.push_str(r"[\t-\r \u{a0}\u{1680}\u{2000}-\u{200a}\u{2028}\u{2029}\u{202f}\u{205f}\u{3000}\u{feff}]"),
            (_, Some('S')) => out.push_str(r"[^\t-\r \u{a0}\u{1680}\u{2000}-\u{200a}\u{2028}\u{2029}\u{202f}\u{205f}\u{3000}\u{feff}]"),
            (_, Some('w')) => out.push_str("[A-Za-z0-9_]"),
            (_, Some('d')) => out.push_str("[0-9]"),
            (_, Some('b')) => out.push_str(r"(?-u:\b)"),
            (_, Some(x)) => out.extend(['\\', x]),
            ('.', _) if !class => out.push_str(r"[^\n\r\u{2028}\u{2029}]"),
            _ => {
                class = c == '[' || (class && c != ']');
                out.push(c)
            }
        }
    }
    Regex::new(&out).unwrap()
}
re!(IDENT, r"^[A-Za-z_$][A-Za-z0-9_$]*");
re!(TAG, r"^[A-Za-z_$][A-Za-z0-9_$:.\-]*");
re!(IN_PARAMS, r"\b(fn|action)\s+[A-Za-z_$][A-Za-z0-9_$]*\s*\([^)]*$");
re!(TYPE_BEGINS, r"(^|[|&]|=>)\s*$");
re!(ARROW, r"^[ \t]*=>[ \t]*");
re!(FN_PARAMS, r"^\s*($|(\.\.\.\s*)?[A-Za-z_$][A-Za-z0-9_$]*\s*\??\s*:)");
re!(SPLIT_KEY, r"^([\s\S]*?)\s+key\s+([A-Za-z_$][A-Za-z0-9_$]*)$");
re!(SOURCE_KEY, r"^key\s+[A-Za-z_$][A-Za-z0-9_$]*\s*(=|:=)[^=>]");
re!(FOR_OF, r"^for\s*\(\s*(const|let)\b");
re!(UNTYPED_ARROW, r"\(([\w$\s,]*)\)\s*=>");
re!(EQ_KEY, r"^key\s+[A-Za-z_$][A-Za-z0-9_$]*\s*=[^=>]");
re!(IMPORT_SIDE, r"^(server|client)\s+(pure[^A-Za-z0-9_]|pure$|\{)");
re!(ERROR_DECL, r"^error\s+[A-Z]");
re!(TYPE_DECL, r"^(type|interface)([^A-Za-z0-9_]|$)");
re!(SERVER_DECL, r"^server\s+(fn|action)([^A-Za-z0-9_]|$)");
re!(WRITE_AHEAD, r"^[A-Za-z_$][A-Za-z0-9_$.\[\]]*\s*:=");
re!(DRAFT, r"^draft\s*\(");
re!(BRACE_AHEAD, r"^\s*\{");
re!(STYLE, r"^<style([^A-Za-z0-9_]|$)");
re!(SERVER_FN_EXPR, r"^server\s+fn\s*\(");
re!(REJECTS, r"(^|[^A-Za-z0-9_])rejects\(");
re!(MARKUP_AHEAD, r"^<[A-Za-z>]");
re!(JSX_SLOT_BEFORE, r"(=>|[?:({=,]|&&|\|\|)$");
re!(TEXT_BEFORE, r"[^\s{}<>/=:(,][ \t]*$");
re!(CALL_LINE, r"^[A-Za-z_$][A-Za-z0-9_$.]*\s*\(");
re!(NAMES_BODY, r"^\{[\s,]*([A-Za-z_$][A-Za-z0-9_$]*[\s,]*)*\}");

static KEYWORDS: LazyLock<HashSet<&'static str>> = LazyLock::new(|| {
    [
        "source", "effect", "component", "ref", "await", "latest", "loading", "errored", "fallback", "deferred", "action", "guess", "refresh", "affects", "if", "else", "pre", "peek", "fn", "let", "for", "in", "true", "false", "undefined",
        "null", "provide", "context", "use", "import", "export", "pure", "return", "type", "interface", "try", "catch", "finally", "throw", "portal",
    ]
    .into_iter()
    .collect()
});
fn is_kw(s: &str) -> bool {
    KEYWORDS.contains(s)
}
fn is_ident_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || c == '_' || c == '$'
}

/// The text as the parser reads it (11 CP-8h): each lone `\r` is a line end, read as `\n` — one byte for one, so an offset
/// into it is an offset into the text as given, and a file with lone `\r` line ends parses as the same file with `\n`
/// ones. `\r\n` is kept (`\r` is white space before the `\n`). `ref/src/parse.ts` `lineEnds`.
pub fn line_ends(src: &str) -> std::borrow::Cow<'_, str> {
    let b = src.as_bytes();
    let lone = |i: usize| b[i] == b'\r' && b.get(i + 1) != Some(&b'\n');
    if !(0..b.len()).any(lone) {
        return std::borrow::Cow::Borrowed(src);
    }
    let out: Vec<u8> = (0..b.len()).map(|i| if lone(i) { b'\n' } else { b[i] }).collect();
    std::borrow::Cow::Owned(String::from_utf8(out).expect("one ASCII byte for another"))
}
/// The bytes of a leading byte-order mark (U+FEFF), 0 when there is none (11 CP-8h): the parser starts after it, no node
/// starts in it and no column counts it, while every offset is still into the text as given.
pub fn bom_len(src: &str) -> usize {
    if src.starts_with('\u{feff}') {
        3
    } else {
        0
    }
}
/// A line terminator as JavaScript has them (where a `//` comment ends): `\n`, `\r`, U+2028, U+2029.
fn js_line_end(c: char) -> bool {
    matches!(c, '\n' | '\r' | '\u{2028}' | '\u{2029}')
}

/// The leaves a parse read (`Program::names`): sorted, each once.
fn leaves(c: &Cursor) -> Vec<Span> {
    let mut v: Vec<Span> = c.leaves.iter().copied().filter(|s| !s.is_none()).collect();
    v.sort_by_key(|s| (s.start, s.end));
    v.dedup();
    v
}
/// A string the tree keeps as text (an import's path, a quoted key), its span recorded as a leaf's (CP-8a).
fn leaf(c: &mut Cursor) -> R<Expr> {
    let e = parse_primary(c)?;
    c.leaf(e.span);
    Ok(e)
}
/// An expression from `start` to where the cursor is.
fn ex(start: usize, k: ExprKind, c: &Cursor) -> Expr {
    Expr::new(k, Span::new(start, c.i))
}
re!(SWITCH_AHEAD, r"^switch\s*\(");
re!(CASE_LABEL, r"^(case\b|default\s*:)");
re!(BREAK_AHEAD, r"^break\b");
/// 07 §5: a `switch`'s clauses, after its `{`: each run of labels with the statements after them. `ref/src/parse.ts`'s loop.
fn switch_groups(c: &mut Cursor) -> R<Vec<(Vec<Expr>, bool, Vec<Stmt>)>> {
    let mut groups = vec![];
    let (mut tests, mut dflt, mut dflts) = (vec![], false, 0);
    while !c.starts_with("}") {
        if c.keyword("case") {
            c.ws(true);
            tests.push(parse_expr(c)?);
            c.ws(true);
        } else if c.keyword("default") {
            dflts += 1;
            if dflts > 1 {
                return c.fail("a `switch` has one `default` (07 §5)");
            }
            dflt = true;
            c.ws(true);
        } else {
            return c.fail("`case …:` or `default:` — the clauses of a `switch` (07 §5)");
        }
        c.expect(":")?;
        c.ws(true);
        let mut body = vec![];
        let mut broke = false;
        fn read(c: &mut Cursor, body: &mut Vec<Stmt>, broke: &mut bool, braced: bool) -> R<()> {
            let ends = |c: &Cursor| c.starts_with("}") || (!braced && CASE_LABEL.is_match(c.rest()));
            while !ends(c) {
                if BREAK_AHEAD.is_match(c.rest()) {
                    c.keyword("break");
                    c.ws(false);
                    c.eat(";");
                    c.ws(true);
                    if !ends(c) {
                        return c.fail("`break` ends a case, as its last statement: a `switch` of .rx has no other jump (07 §5)");
                    }
                    *broke = true;
                    return Ok(());
                }
                let at = c.i;
                body.push(parse_stmt(c)?);
                body.append(&mut c.pending);
                c.ws(true);
                c.eat(";");
                c.ws(true);
                c.progress(at, "expression")?;
            }
            Ok(())
        }
        // a case's statements in braces, `case "a": { … }`
        if c.peek() == '{' {
            c.i += 1;
            c.ws(true);
            read(c, &mut body, &mut broke, true)?;
            c.expect("}")?;
            c.ws(true);
            c.eat(";");
            c.ws(true);
        }
        if !broke {
            read(c, &mut body, &mut broke, false)?;
        }
        if !body.is_empty() && !broke && !matches!(body.last().map(|b| &b.k), Some(StmtKind::Return(_) | StmtKind::Throw(_))) && !c.starts_with("}") {
            return c.fail("this case runs on into the next, as JavaScript's does: end it with `break` (or `return`, `throw`) — a `switch` of .rx goes on only from an empty case (`case \"a\": case \"b\": …`) (07 §5)");
        }
        if !body.is_empty() || broke || c.starts_with("}") {
            groups.push((std::mem::take(&mut tests), dflt, body));
            dflt = false;
        }
    }
    Ok(groups)
}
/// 07 §5 (2026-11-29): a `switch`, as the statements it is — what it compares (a path as it is, anything else bound once to
/// `$$n`, as a destructuring's value is), then `if (d == a || d == b) { … } else if … else { default }`: `==` is `===`, as a
/// case's comparison is (E-6), the first case that matches runs, and `default` is the `else`, wherever it is written.
/// `ref/src/parse.ts` `switchStmts`, step for step.
fn switch_stmts(c: &mut Cursor, start: usize, e: Expr, groups: Vec<(Vec<Expr>, bool, Vec<Stmt>)>) -> R<Stmt> {
    let mut out = vec![];
    let base = if is_path(&e) {
        e
    } else {
        c.temps += 1;
        let t = format!("$${}", c.temps);
        out.push(st(start, StmtKind::Let { name: t.clone(), e, ty: None }, c));
        Expr::new(ExprKind::Id(t), Span::NONE)
    };
    // the comparisons are the compiler's, with no span of their own (CP-8a: what it compares is at the head, each case's
    // value at its label)
    let cond = |ts: Vec<Expr>| -> Expr {
        let mut it = ts.into_iter().map(|t| Expr::new(ExprKind::Bin { op: "==".into(), l: Box::new(base.clone()), r: Box::new(t) }, Span::NONE));
        let first = it.next().expect("a group has a test");
        it.fold(first, |l, r| Expr::new(ExprKind::Bin { op: "||".into(), l: Box::new(l), r: Box::new(r) }, Span::NONE))
    };
    let mut groups = groups;
    let d = groups.iter().position(|g| g.1);
    let mut tail: Vec<Stmt> = match d {
        Some(i) => std::mem::take(&mut groups[i].2),
        None => vec![],
    };
    for (tests, dflt, body) in groups.into_iter().rev() {
        if dflt || tests.is_empty() {
            continue;
        }
        tail = vec![st(start, StmtKind::Sif { c: cond(tests), t: body, f: tail }, c)];
    }
    out.extend(tail);
    if out.is_empty() {
        // a `switch` with no case: what it compares, read
        out.push(st(start, StmtKind::Expr(base), c));
    }
    let first = out.remove(0);
    c.pending.extend(out);
    Ok(first)
}
/// A statement from `start` to where the cursor is.
fn st(start: usize, k: StmtKind, c: &Cursor) -> Stmt {
    Stmt { k, span: Span::new(start, c.i) }
}

/// A position in the source, in bytes, always on a char boundary. `peek` at the end is `'\0'` (the reference's `""`).
pub struct Cursor<'a> {
    pub src: &'a str,
    pub i: usize,
    lines: crate::spans::Lines<'a>,
    /// an editor's parse (CP-8e): a missing member name or expression is an error recorded in `errors`, and the parse goes
    /// on with an empty one, so that what is being typed still projects
    pub recover: bool,
    pub errors: Vec<ParseError>,
    /// a destructuring `let` (07 §5) is several statements: the rest of them, after the first
    pub pending: Vec<Stmt>,
    /// `$$n`: the bound value of a destructuring whose right side is not a name (RG-4b)
    pub temps: usize,
    /// the names this module imports so far (a hook's pair is a habit only when it is not one of them)
    pub imported: std::collections::HashSet<String>,
    /// the names bound so far, in any scope (`binds`)
    names: std::collections::HashSet<String>,
    /// 07 §3: what `f<a>(b)` is — on the first parse a call, where the list can be types; then by the names the module binds
    known: Known,
    /// a call was read with type arguments
    type_args: bool,
    /// `peek(`, `latest(`, …: a form's word, written as a call
    form_calls: Vec<(String, usize, bool)>,
    /// MO-8x: the type parameters of the row being read, which no alias of the file is
    pub type_scope: std::collections::HashSet<String>,
    /// CP-8a: where each name, written type, import path and record key was read (`Program::names`)
    pub leaves: Vec<Span>,
    /// 07 §3: the spans of the expressions written in parentheses — `(a || b) ?? c` and `(-a) ** b` are JavaScript's,
    /// `a || b ?? c` and `-a ** b` are refused as it refuses them
    parened: std::collections::HashSet<(u32, u32)>,
    /// a declaration file's rows: a type's text there holds the row's words (`Promise<T> rejects(E)`), which are read off it
    /// after, so it is not held to `type_text_error`
    pub(crate) rows: bool,
    /// 07 §2 (2026-11-29): inside a statement block of imperative scope (> 0), where `e as T` is written
    stmt_depth: i32,
}
enum Known {
    /// not yet read
    No,
    Names(std::collections::HashSet<String>),
    /// the scope is not in sight (a scenario's statements): a comparison
    All,
}
impl<'a> Cursor<'a> {
    pub fn new(src: &'a str) -> Self {
        Cursor { src, i: bom_len(src), lines: crate::spans::Lines::new(src), recover: false, errors: vec![], pending: vec![], temps: 0, imported: std::collections::HashSet::new(), names: ["props", "true", "false", "null", "undefined"].into_iter().chain(crate::names::NAMES.iter().map(|(n, _)| *n)).map(String::from).collect(), known: Known::No, type_args: false, form_calls: vec![], type_scope: std::collections::HashSet::new(), leaves: vec![], parened: std::collections::HashSet::new(), rows: false, stmt_depth: 0 }
    }
    /// What `fail` would return, recorded instead (`recover`).
    fn note(&mut self, msg: &str) {
        if let Err(e) = self.fail::<()>(msg) {
            self.errors.push(e);
        }
    }
    /// A member's name; in an editor's parse, `x.` with none yet is `x.` with an empty one.
    fn member(&mut self) -> R<String> {
        if self.recover && self.peek_ident().is_none() {
            self.note("member");
            return Ok(String::new());
        }
        self.ident_or("member")
    }
    pub fn line(&self) -> usize {
        self.lines.line(self.i)
    }
    /// The source's line index, for the program parsed from it.
    fn index(&self) -> std::sync::Arc<crate::ast::LineIndex> {
        self.lines.index()
    }
    pub fn eof(&self) -> bool {
        self.i >= self.src.len()
    }
    pub fn rest(&self) -> &'a str {
        &self.src[self.i.min(self.src.len())..]
    }
    pub fn peek(&self) -> char {
        self.rest().chars().next().unwrap_or('\0')
    }
    pub fn peek_at(&self, n: usize) -> char {
        self.rest().chars().nth(n).unwrap_or('\0')
    }
    /// One character on (the reference's `c.i++`).
    pub fn bump(&mut self) {
        if let Some(c) = self.rest().chars().next() {
            self.i += c.len_utf8();
        } else {
            self.i += 1;
        }
    }
    pub fn ws(&mut self, newlines: bool) {
        loop {
            let c = self.peek();
            // U+2028 and U+2029 end a line comment as JavaScript's line ends do, and are passed over as `\n` is; a position
            // does not count them as lines (LSP's), CP-8h
            if c == ' ' || c == '\t' || c == '\r' || (newlines && matches!(c, '\n' | '\u{2028}' | '\u{2029}')) {
                self.bump();
            } else if c == '/' && self.peek_at(1) == '/' {
                while !self.eof() && !js_line_end(self.peek()) {
                    self.bump();
                }
            } else if c == '/' && self.peek_at(1) == '*' {
                match self.src[self.i + 2..].find("*/") {
                    Some(j) => self.i = self.i + 2 + j + 2,
                    None => self.i = self.src.len(),
                }
            } else {
                break;
            }
        }
    }
    pub fn starts_with(&self, s: &str) -> bool {
        self.rest().starts_with(s)
    }
    pub fn eat(&mut self, s: &str) -> bool {
        if self.starts_with(s) {
            self.i += s.len();
            true
        } else {
            false
        }
    }
    pub fn expect(&mut self, s: &str) -> R<()> {
        if !self.eat(s) {
            return self.fail(&format!("expected '{}'", s));
        }
        Ok(())
    }
    /// Every loop of the parser that reads parts one after another (statements, declarations, a case's statements, a
    /// record's fields) reads something on each turn, or stops: a turn that read nothing is a parse error where it stands
    /// (the fourth review's N4-2: an editor's parse reads a missing expression as an empty one, and `switch (n) { case 2: n
    /// = 3 }` read the empty statement before `=` for ever — `rxc check` never answered, the WebAssembly build ran out of
    /// memory). `what` is the failure's text, as the loop's own would say it. `ref/src/parse.ts` `Cursor.progress`.
    pub fn progress(&self, at: usize, what: &str) -> R<()> {
        if self.i == at {
            return self.fail(what);
        }
        Ok(())
    }
    pub fn fail<T>(&self, msg: &str) -> R<T> {
        let near: String = self.rest().chars().take(20).collect();
        let near = near.split('\n').next().unwrap_or("");
        let near = if js_trim(near).is_empty() { "at the end of the line".to_string() } else { format!("near '{}'", near) };
        let h = hint(self.src, self.i, msg);
        let tail = h.as_ref().map(|(_, t)| format!(" — {}", t)).unwrap_or_default();
        Err(ParseError(format!("line {}: {} {}{}", self.line(), msg, near, tail), Some(self.i), None, h.map(|(c, _)| c).unwrap_or("PARSE")))
    }
    /// A leaf read (CP-8a). One recorded before it that starts at or after it and is not inside it was read by a parse the
    /// cursor went back from (a word tried as an expression, then read as a keyword): it is dropped.
    fn leaf(&mut self, s: Span) {
        while self.leaves.last().is_some_and(|l| l.start >= s.start && (l.end > s.end || *l == s)) {
            self.leaves.pop();
        }
        self.leaves.push(s);
    }
    pub fn ident(&mut self) -> Option<String> {
        let m = IDENT.find(self.rest())?;
        let s = m.as_str().to_string();
        self.leaf(Span::new(self.i, self.i + s.len()));
        self.i += s.len();
        Some(s)
    }
    fn tag_name(&mut self) -> Option<String> {
        let m = TAG.find(self.rest())?;
        let s = m.as_str().to_string();
        self.i += s.len();
        Some(s)
    }
    pub fn peek_ident(&self) -> Option<String> {
        IDENT.find(self.rest()).map(|m| m.as_str().to_string())
    }
    pub fn keyword(&mut self, k: &str) -> bool {
        let save = self.i;
        let word = self.ident();
        if word.is_some() {
            self.leaves.pop(); // a keyword is no name, nor is a word looked at as one
        }
        let is = word.as_deref() == Some(k) && !is_ident_char(self.peek());
        if !is {
            self.i = save;
        }
        is
    }
    /// A name that is bound.
    fn bound(&mut self, what: &str) -> R<String> {
        let n = self.ident_or(what)?;
        Ok(self.binds(n))
    }
    fn binds(&mut self, n: String) -> String {
        self.names.insert(n.clone());
        n
    }
    fn form(&mut self, w: &str) -> bool {
        let is = self.keyword(w);
        if is {
            self.form_calls.push((w.to_string(), self.i - w.len(), self.peek() == '('));
        }
        is
    }
    fn ident_or(&mut self, what: &str) -> R<String> {
        match self.ident() {
            Some(s) => Ok(s),
            None => self.fail(what),
        }
    }
}

/// The index past the token at `i` of a type's text: a string or a template literal (to the end of its line when it is not
/// closed there), a comment, `=>`, or one character. Every reader of a type's text steps by it.
#[inline]
pub(crate) fn token_end(s: &str, i: usize) -> usize {
    let b = s.as_bytes();
    let line = || s[i..].find('\n').map_or(b.len(), |j| i + j);
    match b[i] {
        b'"' | b'\'' | b'`' => quoted_end(b, i, true, &mut vec![]).unwrap_or_else(line),
        b'/' if b.get(i + 1) == Some(&b'/') => s[i..].find(js_line_end).map_or(b.len(), |j| i + j),
        b'/' if b.get(i + 1) == Some(&b'*') => s[i + 2..].find("*/").map_or(b.len(), |j| i + j + 4),
        b'=' if b.get(i + 1) == Some(&b'>') => i + 2,
        c if c < 0x80 => i + 1,
        _ => i + s[i..].chars().next().map_or(1, char::len_utf8),
    }
}
/// How the token at `i` changes the depth.
#[inline]
pub(crate) fn nests(s: &str, i: usize) -> i64 {
    match s.as_bytes()[i] {
        b'(' | b'[' | b'{' | b'<' => 1,
        b')' | b']' | b'}' | b'>' => -1,
        _ => 0,
    }
}
/// The index past the bracket that closes the one at `i`, in a type's text.
pub(crate) fn closes(src: &str, mut i: usize) -> Option<usize> {
    let mut depth = 0;
    while i < src.len() {
        depth += nests(src, i);
        i = token_end(src, i);
        if depth == 0 {
            return Some(i);
        }
    }
    None
}
/// A TypeScript type, kept as text: balanced up to a depth-0 stop (`=`, `:=`, `,`, `)`, `=>`, `{` when `brace_stops`). 07 §2.
/// A type's text, up to where the declaration goes on. `=>` inside brackets is a function type, as it is anywhere in
/// a type alias (`arrows`); elsewhere at the top it starts a body (`fn f(): T => …`).
fn parse_type(c: &mut Cursor, brace_stops: bool, arrows: bool) -> R<String> {
    let start = c.i;
    let mut depth: i64 = 0;
    while !c.eof() {
        // a result's own record or function type, where a type begins: `fn f(): { a: number } { … }`, `fn f(): (x: T) => U => …`
        if brace_stops && depth == 0 && (c.peek() == '{' || c.peek() == '(') && TYPE_BEGINS.is_match(&c.src[start..c.i]) {
            if let Some(end) = closes(&c.src, c.i) {
                if c.peek() == '{' {
                    c.i = end;
                    continue;
                }
                let arrow = ARROW.find(&c.src[end..]).map(|m| m.end());
                if let Some(n) = arrow.filter(|_| FN_PARAMS.is_match(&c.src[c.i + 1..end - 1])) {
                    c.i = end + n;
                    continue;
                }
            }
        }
        let ch = c.peek();
        if depth == 0 && (c.starts_with("//") || (c.starts_with("=>") && !arrows) || c.starts_with(":=") || (ch == '=' && !c.starts_with("=>")) || ch == ',' || ch == ')' || ch == ';' || ch == '\n' || (brace_stops && ch == '{')) {
            break;
        }
        depth += nests(c.src, c.i);
        c.i = token_end(c.src, c.i);
    }
    let t = js_trim(&c.src[start..c.i]).to_string();
    if t.is_empty() {
        return c.fail("type");
    }
    let lead = c.src[start..c.i].len() - c.src[start..c.i].js_trim_start().len();
    if let Some((at, msg)) = type_text_error(&t).filter(|_| !c.rows) {
        c.i = start + lead + at;
        return c.fail(&msg);
    }
    c.leaf(Span::new(start + lead, start + lead + t.len()));
    Ok(t)
}
/// 07 §2 (2026-11-29): a type is TypeScript's text, checked by TypeScript — but what no type can hold is refused where it is
/// written, as the expression's parse refuses what no expression holds: an operator of values (`??`, `&&`, `||`, `==`, `!`,
/// `+`, `*`, …: `type T = "a" ?? "b"` was accepted by both checkers and compiled), and a `:` at the type's top level that no
/// `?` began (`(id: number n: number)`, a parameter list missing its comma, read as one parameter of type `number n:
/// number`). Not a parse of types: brackets, members, generics and the words a type holds (`ref T`, `pending fails(E) T`,
/// `handler (e: T) => void`, TypeScript's `keyof`, `extends`, …) are taken as written. The offset of the token refused, and
/// why. The same in `ref/src/parse.ts`.
pub(crate) fn type_text_error(t: &str) -> Option<(usize, String)> {
    let b = t.as_bytes();
    let word = |c: u8| c.is_ascii_alphanumeric() || c == b'_' || c == b'$' || c >= 0x80;
    let (mut i, mut depth, mut asked) = (0usize, 0i64, 0usize);
    let mut last_word: Option<usize> = None; // where the last word at the top began
    while i < b.len() {
        let ch = b[i];
        if (ch as char).is_ascii_whitespace() {
            i += 1;
            continue;
        }
        if ch == b'/' && matches!(b.get(i + 1), Some(b'/' | b'*')) {
            i = token_end(t, i);
            continue;
        }
        if word(ch) {
            let w0 = i;
            while i < b.len() && word(b[i]) {
                i += 1;
            }
            if depth == 0 {
                last_word = Some(w0);
            }
            continue;
        }
        if !matches!(ch, b'"' | b'\'' | b'`') {
            let op = ["===", "!==", "??", "&&", "||", "==", "!=", "<<", "**"].iter().find(|o| t[i..].starts_with(**o)).copied();
            let next = t[i + 1..].trim_start();
            let signed = matches!(ch, b'+' | b'-') && (next.starts_with(|c: char| c.is_ascii_digit()) || next.starts_with("readonly") || next.starts_with('?'));
            if let Some(op) = op.or_else(|| (matches!(ch, b'!' | b'*' | b'/' | b'%' | b'^' | b'~' | b'@' | b'#') || (matches!(ch, b'+' | b'-') && !signed)).then(|| &t[i..i + 1])) {
                return Some((i, format!("type: `{op}` is an operator of values, and no part of a type — a union is `A | B`, an intersection `A & B`, a choice `T extends U ? A : B` (types are TypeScript's, 07 §2)")));
            }
            match ch {
                b'(' | b'[' | b'{' | b'<' => depth += 1,
                b')' | b']' | b'}' | b'>' => depth -= 1,
                b'?' if depth == 0 => asked += 1,
                b':' if depth == 0 && asked > 0 => asked -= 1,
                b':' if depth == 0 => {
                    let at = last_word.unwrap_or(i);
                    return Some((at, format!("type: `{}` — a `:` outside braces, as a parameter or a field is written: a `,` missing before `{}`?", js_trim(&t[..i]), js_trim(&t[at..i]))));
                }
                _ => {}
            }
        }
        i = token_end(t, i);
    }
    None
}
/// JavaScript's `trim`, `trimStart`, `trimEnd`.
pub trait JsTrim {
    fn js_trim(&self) -> &str;
    fn js_trim_start(&self) -> &str;
    fn js_trim_end(&self) -> &str;
}
impl JsTrim for str {
    fn js_trim(&self) -> &str {
        self.trim_matches(js_ws)
    }
    fn js_trim_start(&self) -> &str {
        self.trim_start_matches(js_ws)
    }
    fn js_trim_end(&self) -> &str {
        self.trim_end_matches(js_ws)
    }
}
pub fn js_trim(s: &str) -> &str {
    s.trim_matches(js_ws)
}
pub fn js_ws(c: char) -> bool {
    (c.is_whitespace() && c != '\u{85}') || c == '\u{feff}'
}
/// `x: T key k = …` (ST-4): the type ends where the key begins.
fn split_key(ty: Option<String>) -> (Option<String>, Option<String>) {
    if let Some(t) = &ty {
        if let Some(m) = SPLIT_KEY.captures(t) {
            return (Some(m[1].to_string()), Some(m[2].to_string()));
        }
    }
    (ty, None)
}
fn opt_type(c: &mut Cursor, brace_stops: bool) -> R<Option<String>> {
    c.ws(false);
    if c.peek() == ':' && c.peek_at(1) != '=' {
        c.bump();
        c.ws(true);
        return Ok(Some(parse_type(c, brace_stops, !brace_stops)?));
    }
    Ok(None)
}
/// R-f: `A | B` — error class names. `Error` (or TS's `unknown`/`any`) is every failure: `None`.
pub(crate) fn parse_classes(c: &mut Cursor) -> R<Option<Vec<String>>> {
    let mut out = vec![];
    loop {
        c.ws(true);
        out.push(c.ident_or("error class")?);
        c.ws(false);
        if c.peek() == '|' && c.peek_at(1) != '|' {
            c.bump();
            continue;
        }
        break;
    }
    if out.iter().any(|n| n == "Error" || n == "unknown" || n == "any") {
        return Ok(None);
    }
    Ok(Some(out))
}

re!(JS_APIS, r"\b(useState|useReducer|useMemo|useCallback|useEffect|useRef|createSignal|createMemo|createEffect|createStore|createResource|createAsync)\s*\(");
re!(JS_FUNCTION, r"^(export\s+)?(default\s+)?(async\s+)?function\b");
re!(JS_LOCAL, r"^(const|let|var)\b");
re!(JS_LOCAL_NAME, r"^(?:const|let|var)\s+([A-Za-z_$][\w$]*)");
re!(FN_HEAD, r"^\s*(export\s+)?fn\s+[A-Za-z_$]");
/// N5-6: whether offset `p` is in a fn's body — the innermost `{` open before it is on a line that begins `fn f…` (or
/// `export fn f…`). `ref/src/parse.ts` `inFnBody`.
fn in_fn_body(src: &str, p: usize) -> bool {
    let b = src.as_bytes();
    let mut depth = 0usize;
    for k in (0..p.min(b.len())).rev() {
        match b[k] {
            b'}' => depth += 1,
            b'{' if depth == 0 => {
                let start = src[..k].rfind('\n').map_or(0, |j| j + 1);
                return FN_HEAD.is_match(&src[start..k]);
            }
            b'{' => depth -= 1,
            _ => {}
        }
    }
    false
}
re!(JS_RETURN, r"^return\b");
re!(NAME_BEFORE, r"([A-Za-z_$][A-Za-z0-9_$.]*)\s*$");
re!(ARROW_BEFORE, r"=>\s*[A-Za-z_$][A-Za-z0-9_$.]*\s*$");
// `e as T`: TypeScript's assertion, which the language does not have (2026-11-27)
re!(AS_LINE, r#"=[^=>].*[\w$)\]"'`]\s+as\s+["'`(\[{A-Za-z_$]"#);
re!(AS_CAST, r#"^as\s+\S|^=[^=>].*[\w$)\]"'`]\s+as\s+["'`(\[{A-Za-z_$]"#);
re!(COMPUTED_KEY, r"[{,]\s*\[[^\]\n]+\]\s*:");
re!(INCR_BEFORE, r"[A-Za-z0-9_$)\]](\+\+|--)\s*$");
re!(NONNULL_BEFORE, r"[A-Za-z0-9_$)\]]!$");
re!(PATTERN_PARAM, r"\(\s*[\[{][^()]*[\]}]\s*\)\s*$");
re!(JUMP_AHEAD, r"^(break|continue)\s*(;|\}|\n|$)");
re!(OP_ASSIGN, r"^(\+\+|--|(\*\*|\|\||&&|\?\?|[-+*/%])=)");

re!(WORD_BEFORE, r"(?:^|[^A-Za-z0-9_$.])(latest|peek|pre|use|loading|errored)\s*$");
/// The forms the words of N4-8's hint begin (`hint`). `ref/src/parse.ts` `WORD_FORMS`.
fn word_form(w: &str) -> &'static str {
    match w {
        "latest" => "`latest x` reads x's newest value (R-12)",
        "peek" => "`peek x` reads x without depending on it (E-5)",
        "pre" => "`pre x` is x's value before its last change (C-2)",
        "use" => "`use c` reads a provision (O-4)",
        "loading" => "`{loading fallback { … } { … }}` is a region (R-7)",
        _ => "`{errored fallback(e) { … } { … }}` is a region (R-f-7)",
    }
}
/// What a parse failure at `i` most likely meant, when the line reads like JavaScript, React or Solid: its code and the
/// text appended to the message. `ref/src/parse.ts` `hint` is the same function.
pub fn hint(src: &str, i: usize, msg: &str) -> Option<(&'static str, String)> {
    let i = i.min(src.len());
    let rest = &src[i..];
    // the failing line, or, where nothing is left of it, the last character before: an offset of a character, not of a byte in it
    let p = if !js_trim(rest.split('\n').next().unwrap_or("")).is_empty() { i } else { src[..i].trim_end_matches(js_ws).char_indices().next_back().map_or(0, |(j, _)| j) };
    let start = if p == 0 { 0 } else { src[..p].rfind('\n').map(|j| j + 1).unwrap_or(0) };
    let end = src[p..].find('\n').map(|j| p + j).unwrap_or(src.len());
    let line = js_trim(&src[start..end]);
    let before = &src[src[..i].rfind('\n').map(|j| j + 1).unwrap_or(0)..i];
    // `n++` read as `n +` and then a `+` that begins nothing: the failure is at the second sign
    // (or `n--` read as `n - -…`, at what follows); the name is the one before the operator
    let incr = matches!((before.chars().last(), rest.chars().next()), (Some('+'), Some('+')) | (Some('-'), Some('-'))) || INCR_BEFORE.is_match(&src[..i]);
    let name = NAME_BEFORE.captures(if incr { &src[..i] } else { before }.trim_end_matches(|ch: char| "+-*/%&|?".contains(ch) || js_ws(ch))).map(|c| c[1].to_string()).unwrap_or_else(|| "x".into());
    if msg.starts_with("W-2") && rest.starts_with(":=") && ARROW_BEFORE.is_match(before) {
        return Some(("REACTIVE_WRITE_IN_OWNED_SCOPE", format!("an arrow that writes takes a braced body, `() => {{ {} := … }}`: an expression-bodied arrow is a pure function (SC-3)", name)));
    }
    // the second review's N9 (2026-11-29): four habits of JavaScript and TypeScript whose parse error said nothing
    // 2026-11-30 (the fourth review's N4-8): a word of the language read where a value is — `let latest = 3` binds, and
    // every read of it is the form, which then has no operand (`(latest)`, `latest > 1`): said at the word
    // rx-remaining (2026-12-02): `onClick={async () => { … }}`, the first thing a Solid user types, and a `while` inside a line
    if ASYNC_BEFORE.is_match(before) && ASYNC_REST.is_match(rest) {
        return Some(("PARSE", "`async` is not written in .rx: a closure that awaits is one already — write it without the word, `() => { … }` (07 §3: a handler that writes and awaits is an action; `await` is a statement, `let v = await f(…)`)".into()));
    }
    if let Some(m) = WHILE_IN.find_iter(before).last() {
        let k = m.start() + m.as_str().find("while").unwrap_or(0);
        if ['"', '\'', '`'].iter().all(|q| before[..k].matches(*q).count() % 2 == 0) {
            let tail: String = rest.chars().take(200).collect();
            return Some(("PARSE", while_fix(&format!("{}{tail}", &before[k..]))));
        }
    }
    if let Some(w) = WORD_BEFORE.captures(before).map(|c| c[1].to_string()) {
        return Some(("PARSE", format!("`{w}` is a word of the language — {} — so it is no name a value can be read by: call the value something else (`{w}Value`), where it is declared and where it is read (07 §2)", word_form(&w))));
    }
    if msg.starts_with("expected '}'") && before.js_trim_end().ends_with("switch") && rest.starts_with('(') {
        return Some(("PARSE", "a `switch` is a statement of imperative code (a handler, an action, an effect's apply block: 07 §5); a fn's body is an expression — write the choice as one, `a.type == \"inc\" ? n + 1 : a.v`, or `if (…) { … } else { … }`".into()));
    }
    if msg == "expression" && NONNULL_BEFORE.is_match(before) && rest.starts_with(['.', '[', '(']) {
        return Some(("PARSE", "TypeScript's non-null `x!` is not written in .rx: narrow it where it is read (`if (x) { … x.f … }`, `x?.f ?? …`), or say its type in imperative code, `(x as T).f` (07 §5)".into()));
    }
    if msg.starts_with("expected ')'") && rest.starts_with("=>") && PATTERN_PARAM.is_match(before) {
        return Some(("PARSE", crate::arrows::pattern_param_msg(line)));
    }
    if msg.starts_with("loop variable") && rest.starts_with(['[', '{']) {
        return Some(("PARSE", "a loop's variable is a name: `for (const t of todos) { … t.tags … }` — a pattern there would name copies of the row's parts, and a write through one would not be the row's (07 §5, 02 W-1a)".into()));
    }
    // 07 §5 (2026-11-29): a C-style loop, whose `i = 0` is no write
    if msg.starts_with("`of`") {
        return Some(("PARSE", "a count is a loop over its steps, `for (const i of Array.from({ length: n }, (_, k) => k)) { … }`, or over what it counts — .rx has no C-style `for (…; …; …)`".into()));
    }
    if rest.starts_with('=') && !rest[1..].starts_with('=') && !rest[1..].starts_with('>') && IN_PARAMS.is_match(before) {
        return Some(("PARSE", format!("a parameter has no default: give every argument at the call, and say what an absent one means in the body, `{} ?? …` (E-9, AC-1f)", name)));
    }
    // R2 (2026-11-27): a computed key is a field no rule can name
    if (msg.starts_with("field") && rest.starts_with('[')) || COMPUTED_KEY.is_match(line) {
        return Some(("PARSE", "a record's keys are names in .rx (07 §2): a key computed while it runs is a field no check can follow (paths, rows, the type) — write the one entry instead, `x[k] := v` or `guess x[k] := v` (a path write, ST-2), or build the record in a JavaScript fn".into()));
    }
    if AS_CAST.is_match(rest.split('\n').next().unwrap_or("")) || (msg.starts_with("expected a declaration or markup") && AS_LINE.is_match(line)) {
        return Some(("PARSE", "`as` is written in imperative code — a handler, an action, an effect's apply block — where TypeScript reads it (`(e.target as HTMLInputElement).value`); in reactive scope a value has the type it was made with — a list, a record or a literal written out takes it there too (`[\"todo\", \"done\"] as Col[]`, `as const`); for any other value give the type where the value is declared (`source s: T := …`, a parameter, a fn's result), or narrow it with a fn, `fn asT(v: string): T => …` (07 §2)".into()));
    }
    // `type` is a word of .rx's, as TypeScript has it at a statement's head (`type T = …`), not a name
    if msg.starts_with("type name") && rest.starts_with('=') && !rest[1..].starts_with('=') {
        return Some(("TYPE_AS_NAME", "`type` begins a type declaration in .rx (`type T = …`), so it is no value's name: call the value something else, `kind = …` (07 §2)".into()));
    }
    // markup where an expression is read: what JSX writes as an expression is a form of .rx's markup
    if msg == "expression" && MARKUP_AHEAD.is_match(rest) && JSX_SLOT_BEFORE.is_match(src[..i].trim_end_matches(js_ws)) {
        return Some(("MARKUP_AS_EXPRESSION", "markup is not an expression in .rx (07 §4): `c ? <b/> : <i/>` and `c && <b/>` are `{if c { <b/> } else { <i/> }}`, `xs.map((x) => <li/>)` and `<For each={xs}>` are `{for x in xs { <li/> }}`, a function a component calls to render is `{view (x) { … }}`, and an element given to a prop is a component given by name, `fallback={Spinner}`".into()));
    }
    // (re-check 13's b06, 2026-12-02: `=` read where `:=` is written is no assignment of JavaScript's — an editor's parse,
    // recovering, met one at a correct `xs := …` and said so there, before the statement that was wrong)
    let walrus = src[..i].ends_with(':');
    if !incr && !walrus && rest.starts_with('=') && !rest[1..].starts_with('=') && !rest[1..].starts_with('>') {
        if let Some(m) = local_write(src, i, before, rest) {
            return Some(("ASSIGNMENT", m));
        }
    }
    if incr || OP_ASSIGN.is_match(rest) || (!walrus && rest.starts_with('=') && !rest[1..].starts_with('=') && !rest[1..].starts_with('>')) {
        // rx-remaining (2026-12-02, B2-6): a property of the page's own objects (`document.title = …`) is no source to write with `:=`
        let root = NAME_ROOT.find(&name).map_or("", |m| m.as_str());
        if let (Some(prop), false) = (PROP_LAST.captures(&name).map(|c| c[1].to_string()), incr) {
            if matches!(root, "window" | "document" | "navigator" | "location" | "history" | "localStorage" | "sessionStorage") {
                let v = assigned_value(rest).unwrap_or_else(|| "v".to_string());
                let set = format!("set{}{}", prop[..1].to_uppercase(), &prop[1..]);
                let ty = if matches!(prop.as_str(), "title" | "cookie" | "hash" | "href" | "search" | "pathname" | "dir" | "lang") { "string" } else { "unknown" };
                return Some(("ASSIGNMENT", format!("{name} is a property of the page's own {root}, no state of the program's, so it is not written with `:=` (W-1): it is set in JavaScript — a helper in a `.js` module of the app's own, `export const {set} = (v) => {{ {name} = v }}` in ./page.js, with its type for TypeScript, `export declare const {set}: (v: {ty}) => void` in ./page.d.ts, imported (`import {{ {set} }} from \"./page.js\"`) and called in a handler or an effect's apply block, `{set}({v})`")));
            }
        }
        // (2026-12-01, the sixth review's N6-7, a06: `$0.playbackRate = $1`) a path may be a property of an element
        let el = if name.contains('.') || name.contains('[') { " — where it is a property of an element or of a JavaScript object (a media element's `currentTime`, `scrollTop`, an input's `value`), it is no state of the program's: it is set in JavaScript — a helper in a `.js` module, called from here (`export const setRate = (el, r) => { el.playbackRate = r }`, then `setRate($0, r)`)".to_string() } else { String::new() };
        return Some(("ASSIGNMENT", format!("a source is written with `:=`, as a statement in a handler or action: `{n} := {n} + 1`, or `{n} := v => v + 1` (W-1, W-6); .rx has no `=`, `+=` or `++` on state{el}", n = name)));
    }
    if JS_FUNCTION.is_match(line) {
        return Some(("JS_FUNCTION", "`function` is not .rx: a pure function is `fn f(x) => …`, one that writes or awaits is `action f(x) { … }`, one that renders is `component F(props) { … }`".into()));
    }
    // (2026-12-01, the fifth review's N5-6) in a fn's body a value computed on the way is named without a word
    if let Some(c) = JS_LOCAL.captures(line).filter(|_| in_fn_body(src, p)) {
        let n = JS_LOCAL_NAME.captures(line).map_or("x".to_string(), |m| m[1].to_string());
        return Some(("JS_LOCAL", format!("`{}` is not written in a fn's body: a value it computes on the way is named without a word, `{n} = …`, as an equation is, and its last line is what it answers", &c[1])));
    }
    if let Some(c) = JS_LOCAL.captures(line) {
        return Some(("JS_LOCAL", format!("`{}` declares a local only in a handler or action body: in a component or at a module's top level, state is `source x := …` and a value computed from others is an equation, `x = …`", &c[1])));
    }
    if JS_RETURN.is_match(line) {
        return Some(("JS_RETURN", "a component has no `return`: its body is declarations, then its markup".into()));
    }
    if let Some(c) = JS_APIS.captures(line) {
        return Some(("JS_API", format!("`{}` is not .rx: state is `source x := …`, a value computed from others is `x = …`, a side effect is `effect (x) {{ … }}`", &c[1])));
    }
    if msg.starts_with("expected a declaration or markup") {
        // text written where a block holds declarations and markup (`{if c { by <a/> }}`)
        if rest.starts_with('<') && TEXT_BEFORE.is_match(before) {
            return Some(("TEXT_AT_TOP", "text is not a declaration: at a block's top level (a component's, `{if …}`'s, `{for …}`'s) text is written inside an element or a fragment, `<>by <a …/></>`, or as `{\"by \"}` (07 §4)".into()));
        }
        // a call standing alone, as a JS component calls `onMount(…)` or `createEffect(…)`
        if CALL_LINE.is_match(line) {
            return Some(("CALL_AT_TOP", call_at_top(src, line)));
        }
    }
    js_form(src, start, line, rest, before, msg, &name)
}
re!(JF_TYPE_IMPORT_1, r#"^import\s+type\s+\{\s*([A-Za-z_$][\w$]*)[^}]*\}\s*from\s*["']([^"']+)["']"#);
re!(JF_TYPE_IMPORT_2, r#"^import\s*\{[^}]*\btype\s+([A-Za-z_$][\w$]*)[^}]*\}\s*from\s*["']([^"']+)["']"#);
re!(JF_TYPE_IMPORT_3, r#"^import\s+type\s+(?:\*\s+as\s+)?([A-Za-z_$][\w$]*)\s+from\s*["']([^"']+)["']"#);
re!(JF_EXPORT_CONST, r"^export\s+(?:const|let|var)\s+([A-Za-z_$][\w$]*)");
re!(JF_EXPORT_DESTRUCTURE, r"^export\s+(?:const|let|var)\s*[{\[]");
re!(JF_EXPORT_DEFAULT, r"^export\s+default\s+([A-Za-z_$][\w$]*)?");
re!(JF_EXPORT_STAR, r"^export\s*\*");
re!(JF_CLASS, r"^(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\b");
re!(JF_ENUM, r"^(?:export\s+)?(?:declare\s+)?(?:const\s+)?enum\b");
re!(JF_INTERFACE_HEAD, r"^(?:export\s+)?(?:declare\s+)?interface\b");
re!(JF_INTERFACE_ANY, r"(?:^|\n)\s*(?:export\s+)?interface\b");
re!(JF_FOR_AWAIT, r"^for\s+await\b");
re!(JF_WHILE, r"^(?:while|do)\b");
re!(JF_WHILE_ONLY, r"^while\b");
re!(NAME_ROOT, r"^[A-Za-z_$][A-Za-z0-9_$]*");
re!(PROP_LAST, r"\.([A-Za-z_$][A-Za-z0-9_$]*)$");
/// Re-check 15's c06 (2026-12-02): the value of `x.p = v` as written — to the `;`, the line's end or the block's `}`, its
/// brackets, strings and template holes kept whole. ref's `assignedValue`.
fn assigned_value(rest: &str) -> Option<String> {
    let b: Vec<char> = rest.chars().collect();
    if b.first() != Some(&'=') {
        return None;
    }
    let mut st: Vec<&str> = vec![];
    let mut i = 1;
    while i < b.len() {
        let c = b[i];
        let top = st.last().copied();
        match top {
            Some("'") | Some("\"") => {
                if c == '\\' {
                    i += 1;
                } else if (c == '\'' && top == Some("'")) || (c == '"' && top == Some("\"")) {
                    st.pop();
                }
            }
            Some("`") => {
                if c == '\\' {
                    i += 1;
                } else if c == '`' {
                    st.pop();
                } else if c == '$' && b.get(i + 1) == Some(&'{') {
                    st.push("${");
                    i += 1;
                }
            }
            _ => match c {
                '\'' => st.push("'"),
                '"' => st.push("\""),
                '`' => st.push("`"),
                '(' | '[' | '{' => st.push("("),
                ')' | ']' | '}' => {
                    if st.is_empty() {
                        break;
                    }
                    st.pop();
                }
                ';' | '\n' if st.is_empty() => break,
                _ => {}
            },
        }
        i += 1;
    }
    let v: String = b[1..i.min(b.len())].iter().collect::<String>().trim().to_string();
    if v.is_empty() { None } else { Some(v) }
}
re!(ASYNC_BEFORE, r"(?:^|[^A-Za-z0-9_$.])async\s*$");
re!(ASYNC_REST, r"^(?:\(|[A-Za-z_$][A-Za-z0-9_$]*\s*=>)");
re!(WHILE_IN, r"(?:^|[^A-Za-z0-9_$.])while\s*\(");
re!(WHILE_LOOP, r"^while\s*\(([^(){}\n]+)\)\s*\{\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*:=\s*([^;{}\n]+?)\s*;?\s*\}");
re!(WHILE_NAME, r"[A-Za-z_$][A-Za-z0-9_$]*");
/// 07 §5 (2026-12-02, rx-remaining B2-3): what `while (c) { x := e }` is in .rx, said from the text at the `while`: a step
/// repeated until a condition holds is a fn that calls itself. Where the loop is one write of one name, and its condition and
/// step read that name alone (and numbers), the fn is printed from the loop's own text. ref's `whileFix`.
fn while_fix(t: &str) -> String {
    let only = |v: &str, x: &str| WHILE_NAME.find_iter(x).filter(|n| !x[..n.start()].chars().next_back().is_some_and(|ch| ch.is_ascii_alphanumeric() || ch == '_' || ch == '$' || ch == '.')).all(|n| n.as_str() == v);
    let (c, v, e) = match WHILE_LOOP.captures(t) {
        Some(m) if only(&m[2], &m[1]) && only(&m[2], &m[3]) && (m[1].contains('<') || m[1].contains('>')) => (js_trim(&m[1]).to_string(), m[2].to_string(), js_trim(&m[3]).to_string()),
        _ => ("n < 3".to_string(), "n".to_string(), "n + 1".to_string()),
    };
    format!("`while` is not .rx (07 §5): a loop goes through what it is over, `for (const x of xs) {{ … }}`, so it ends — and a run reads a source as it was when the run started, so a condition over one would not change. A step repeated until a condition holds is a fn that calls itself, at the module's top, `fn step({v}: number): number => {c} ? step({e}) : {v}`, and its answer written once where the loop was, `{v} := step({v})`")
}
re!(JF_BREAK, r"^(?:break|continue)\b|^[A-Za-z_$][\w$]*\s*:\s*(?:for|while|do)\b");
re!(JF_FUNCTION, r"(?:^|[\s(=,:{])function\b\s*\*?\s*[A-Za-z_$]*\s*\(");
re!(JF_ACCESSOR, r"[{,]\s*(?:get|set|async)\s+[A-Za-z_$][\w$]*\s*\(");
re!(JF_METHOD, r"[{,]\s*([A-Za-z_$][\w$]*)\s*\([^()]*\)\s*\{");
re!(JF_OPT_BEFORE, r"\?\.$");
re!(JF_OPT_CALL, r"\?\.\(");
re!(JF_NONNULL, r"[A-Za-z0-9_$)\]]!$");
re!(JF_NONNULL_AFTER, r"^(\s|;|\)|,|\}|\]|$)");
re!(JF_PATTERN_PARAM, r"\(\s*[\[{][^()]*[\]}]\s*(?:,[^()]*)?\)\s*=>");
re!(JF_REST_PARAM, r"\(\s*(?:[A-Za-z_$][\w$]*\s*,\s*)*\.\.\.[A-Za-z_$][\w$]*\s*\)\s*=>");
re!(JF_LOGICAL_ASSIGN, r"(?:\?\?|\|\||&&)=");
re!(JF_HOLE, r"\[\s*,");
re!(JF_IMPORT_WITH, r"^import\b[^;]*\bwith\s*\{");
re!(JF_TOP_STATEMENT, r"^(?:if|try|for|switch|throw|await)\b");
re!(JF_TOP_ASSIGN, r#"^[A-Za-z_$][\w$.\[\]"']*\s*(?:[-+*/%]|\*\*|\?\?|\|\||&&)?=(?:[^=>]|$)"#);
re!(JF_TOP_NAME, r"^[A-Za-z_$][\w$.]*");
re!(JF_TOP_STATEMENT_ANY, r"(?:^|\n)\s*(?:if|try|for|switch|throw|await)\b");
re!(JF_TOP_VALUE, r#"^(?:[A-Za-z_$][\w$.]*|"[^"]*"|'[^']*')\s*;?$"#);
re!(LOCAL_PATH_BEFORE, r"([A-Za-z_$][\w$]*)((?:\[[^\[\]\n]*\]|\.[A-Za-z_$][\w$]*)+)\s*$");
/// ASSIGNMENT (re-check 13's b06, 2026-12-02): an element or a field of a local (`let a = [...xs]` … `a[i - 1] = a[i]`), which
/// `:=` does not write (a local is no source: WRITE_TO_NON_SOURCE) — the new list or record that has the change, bound to a
/// name the module does not use, pasted as printed. The reference's `localWrite`.
fn local_write(src: &str, i: usize, before: &str, rest: &str) -> Option<String> {
    let c = LOCAL_PATH_BEFORE.captures(before.trim_end_matches(js_ws))?;
    let (base, path) = (c[1].to_string(), c[2].to_string());
    let declared = Regex::new(&format!(r"\blet\s+{}\s*[:=]", regex::escape(&base))).ok()?;
    if !declared.is_match(&src[..i]) || Regex::new(&format!(r"\bsource\s+{}\b", regex::escape(&base))).ok()?.is_match(src) {
        return None;
    }
    // the value written: what follows `=` to the statement's end (`;`, a line's end, or a `}` that closes what it is in)
    let (mut depth, mut end, mut q) = (0i32, rest.len(), None::<char>);
    for (k, ch) in rest.char_indices().skip(1) {
        if let Some(qc) = q { if ch == qc { q = None; } continue; }
        match ch {
            '"' | '\'' | '`' => q = Some(ch),
            '(' | '[' | '{' => depth += 1,
            ')' | ']' | '}' if depth == 0 => { end = k; break; }
            ')' | ']' | '}' => depth -= 1,
            ';' | '\n' if depth == 0 => { end = k; break; }
            _ => {}
        }
    }
    let v = rest[1..end].trim();
    if v.is_empty() {
        return None;
    }
    let mut steps = vec![];
    let mut k = 0;
    let pb = path.as_bytes();
    while k < path.len() {
        if pb[k] == b'[' { let e = path[k..].find(']')? + k; steps.push((true, path[k + 1..e].trim().to_string())); k = e + 1; } else { let e = path[k + 1..].find(['.', '[']).map_or(path.len(), |e| e + k + 1); steps.push((false, path[k + 1..e].to_string())); k = e; }
    }
    fn made(obj: &str, steps: &[(bool, String)], v: &str) -> String {
        let Some(((list, key), more)) = steps.split_first() else { return v.to_string() };
        if *list { let inner = format!("{obj}[{key}]"); format!("{obj}.with({key}, {})", made(&inner, more, v)) } else { let inner = format!("{obj}.{key}"); format!("{{ ...{obj}, {key}: {} }}", made(&inner, more, v)) }
    }
    let fresh = |n: &str| src.match_indices(n).any(|(j, _)| !src[..j].chars().next_back().is_some_and(|c| c.is_ascii_alphanumeric() || c == '_' || c == '$') && !src[j + n.len()..].chars().next().is_some_and(|c| c.is_ascii_alphanumeric() || c == '_' || c == '$'));
    let mut n = 2;
    while fresh(&format!("{base}{n}")) { n += 1; }
    let name = format!("{base}{n}");
    let what = if steps[0].0 { "list" } else { "record" };
    Some(format!("{base} is a local (`let {base}`), and .rx changes no list or record in place: `:=` writes a source, and a local is none (WRITE_TO_NON_SOURCE) — make the {what} that has the change, `let {name} = {}`, and read {name} after it (`xs.with(i, v)` is a list with one element replaced, `{{ ...r, f: v }}` a record with one field; a list made whole, `xs.map((x, k) => …)`, says the same) (W-1, 07 §5)", made(&base, &steps, v)))
}
/// CALL_AT_TOP (re-check 13's b08, 2026-12-02): a call standing alone where a block is made (`createTimer(…)`, as Solid writes
/// a primitive) — bound to a name, as printed, it is made once, where the block is made, whether or not the name is read (a
/// JavaScript call's answer is kept so, `__rt.inst`). The name is the callee's, without `create`/`use`/`make`, and one
/// the module does not use. The reference's `callAtTop`.
fn call_at_top(src: &str, line: &str) -> String {
    let callee: String = line.chars().take_while(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '$' || *c == '.').collect();
    let last = callee.rsplit('.').next().unwrap_or("");
    let base = ["create", "use", "make"].iter().find_map(|p| last.strip_prefix(p).filter(|r| r.chars().next().is_some_and(|c| c.is_ascii_uppercase()))).unwrap_or(last);
    let mut name: String = base.chars().next().map(|c| c.to_ascii_lowercase()).into_iter().chain(base.chars().skip(1)).collect();
    if name.is_empty() || name == last || RESERVED_NAMES.contains(&name.as_str()) {
        name = format!("{name}Made");
    }
    let taken = |n: &str| src.match_indices(n).any(|(i, _)| {
        // (a name, not a word of a module's path: `@solid-primitives/timer`)
        let b = src[..i].chars().next_back();
        let a = src[i + n.len()..].chars().next();
        !b.is_some_and(|c| c.is_ascii_alphanumeric() || "_$/@-".contains(c)) && !a.is_some_and(|c| c.is_ascii_alphanumeric() || "_$/-".contains(c))
    });
    let mut k = 2;
    let stem = name.clone();
    while taken(&name) {
        name = format!("{stem}{k}");
        k += 1;
    }
    format!("a call is not a declaration (07 §2): a call made once, where the component is made — a primitive, as Solid writes `{callee}(…)` — is bound to a name, `{name} = {callee}(…)`: a JavaScript call bound so is made once, there, whether or not {name} is read; what runs when values change is `effect (x) {{ … }}`, and a handler's statements run in `() => {{ … }}`")
}
const RESERVED_NAMES: &[&str] = &["source", "effect", "action", "fn", "component", "view", "let", "if", "for", "await", "new", "type", "import", "export", "true", "false", "null"];
/// ref/syntax/run.mjs (re-check 10's A, 2026-12-05): a form of JavaScript or TypeScript that .rx leaves out, met in the
/// packages' own examples, said with what .rx writes in its place — each was a bare PARSE ("declaration near …").
/// `ref/src/parse.ts` `jsForm`, rule for rule.
fn js_form(src: &str, start: usize, line: &str, rest: &str, before: &str, msg: &str, name: &str) -> Option<(&'static str, String)> {
    let parts: Vec<&str> = src[..start].split('\n').collect();
    let prev = format!("{}{line}", parts[parts.len().saturating_sub(4)..].join("\n"));
    if let Some(m) = JF_TYPE_IMPORT_1.captures(line).or_else(|| JF_TYPE_IMPORT_2.captures(line)).or_else(|| JF_TYPE_IMPORT_3.captures(line)) {
        let (t, spec) = (&m[1], &m[2]);
        return Some(("PARSE", format!("`import type` is TypeScript's: a type is imported by its name, `import {{ {t} }} from \"{spec}\"` — a name written only in types is not imported when the module runs (07 §1b) — or named where it is written, `import(\"{spec}\").{t}`")));
    }
    if let Some(m) = JF_EXPORT_CONST.captures(line) {
        let n = &m[1];
        return Some(("PARSE", format!("a module exports what it declares, written without `const`: `export {n} = …` (an equation), `export source {n} := …`, `export fn {n}(…) => …` (09 MO-1)")));
    }
    if JF_EXPORT_DESTRUCTURE.is_match(line) {
        return Some(("PARSE", "a module exports what it declares, each name an equation of its own: `export a = o.a` (09 MO-1)".into()));
    }
    if JF_EXPORT_DEFAULT.captures(line).is_some_and(|m| m.get(1).map_or(true, |w| w.as_str() != "component")) {
        return Some(("PARSE", "a module's default export is its component, `export default component App() { … }`; a value is exported by its name, `export x = …` (09 MO-1c)".into()));
    }
    if JF_EXPORT_STAR.is_match(line) {
        return Some(("PARSE", "a module re-exports by name, `export { a, b } from \"./m.rx\"` (an .rx module's names); what a JavaScript module exports is imported where it is used, `import { a } from \"m\"` (09 MO-6e)".into()));
    }
    if JF_CLASS.is_match(line) {
        return Some(("PARSE", "`class` is not .rx: a class is JavaScript's, written in a `.js` module and imported, `import { Store } from \"./store.js\"` — `new Store(…)` reads its row (10 SV-7a)".into()));
    }
    if JF_ENUM.is_match(line) {
        return Some(("PARSE", "`enum` is not .rx: a set of values is a union of literals, `type Color = \"red\" | \"green\"` (07 §2)".into()));
    }
    let last2 = { let ls: Vec<&str> = prev.split('\n').collect(); ls[ls.len().saturating_sub(2)..].join("\n") };
    if JF_INTERFACE_HEAD.is_match(&last2) || JF_INTERFACE_ANY.is_match(&prev) {
        return Some(("PARSE", "`interface` is TypeScript's: a record type is written `type Props = { … }` (07 §2)".into()));
    }
    if JF_FOR_AWAIT.is_match(line) {
        return Some(("PARSE", "`for await` is not .rx: what a stream gives is an async question, `x = await* s` (ST-6b), or JavaScript's to run in a `.js` module".into()));
    }
    if JF_WHILE_ONLY.is_match(line) {
        return Some(("PARSE", while_fix(src[start..].js_trim_start())));
    }
    if JF_WHILE.is_match(line) {
        return Some(("PARSE", "`while` is not .rx: a loop goes through what it is over, `for (const x of xs) { … }`, or over its steps, `for (const i of Array.from({ length: n }, (_, k) => k)) { … }` (07 §5)".into()));
    }
    if JF_BREAK.is_match(line) {
        return Some(("PARSE", "`break` and a loop's label are not .rx: a loop goes through its whole list — loop over the part it needs, `xs.slice(0, n)`, `xs.filter(…)`, or leave the handler with `return` (07 §5)".into()));
    }
    if JF_FUNCTION.is_match(&prev) {
        return Some(("JS_FUNCTION", "`function` is not .rx: a pure function is `fn f(x) => …`, one that writes or awaits is `action f(x) { … }`, one that renders is `component F(props) { … }`, and a function given to another is a closure, `(x) => …`".into()));
    }
    if JF_ACCESSOR.is_match(line) || JF_METHOD.captures_iter(line).any(|m| !matches!(&m[1], "if" | "for" | "while" | "switch" | "catch" | "function")) {
        return Some(("PARSE", "a record's fields are values in .rx: a function is a closure in a field, `{ m: () => … }`; a getter is JavaScript's to write (a helper in a `.js` module that makes the record, `({ get size() { … } })`) (07 §2)".into()));
    }
    if msg.starts_with("expression") && rest.starts_with(',') {
        return Some(("PARSE", "`a, b` — the comma operator — is not .rx: write each as a statement of its own, `a(); b()` (07 §5)".into()));
    }
    if (JF_OPT_BEFORE.is_match(before) && rest.starts_with('(')) || rest.starts_with("?.(") || JF_OPT_CALL.is_match(line) {
        return Some(("PARSE", "`f?.()` is not .rx: call it where it is there, `if (f) { f() }` (07 §3)".into()));
    }
    if JF_NONNULL.is_match(before.trim_end_matches(js_ws)) && JF_NONNULL_AFTER.is_match(rest) {
        return Some(("PARSE", "TypeScript's non-null `x!` is not written in .rx: narrow it where it is read (`if (x) { … x.f … }`, `x?.f ?? …`), or say its type in imperative code, `(x as T).f` (07 §5)".into()));
    }
    if JF_PATTERN_PARAM.is_match(line) {
        return Some(("PARSE", crate::arrows::pattern_param_msg(line)));
    }
    if JF_REST_PARAM.is_match(line) {
        return Some(("PARSE", "a closure's parameters are names, one for each argument, `(a, b) => …` — a rest parameter is JavaScript's (07 §3)".into()));
    }
    if JF_LOGICAL_ASSIGN.is_match(line) {
        return Some(("ASSIGNMENT", format!("a source is written with `:=`, as a statement in a handler or action: `{name} := {name} ?? v` (W-1, W-6); .rx has no `??=`, `||=` or `&&=`")));
    }
    if JF_HOLE.is_match(line) {
        return Some(("PARSE", "a list has no holes in .rx: write what is skipped, `[undefined, cleanup]`, or read a part by its index, `xs[1]` (07 §3)".into()));
    }
    if JF_IMPORT_WITH.is_match(line) {
        return Some(("PARSE", "an import has no attributes in .rx: `import data from \"./data.json\"` — the bundler reads a JSON module by its name (07 §1)".into()));
    }
    if msg.starts_with("expected a declaration or markup") || msg.starts_with("declaration") {
        if JF_TOP_ASSIGN.is_match(line) {
            let n = JF_TOP_NAME.find(line).map_or("x", |m| m.as_str());
            return Some(("ASSIGNMENT", format!("a source is written with `:=`, as a statement in a handler or action: `{n} := …` (W-1); a module's top level and a component's body hold declarations, not statements (07 §2)")));
        }
        if JF_TOP_STATEMENT.is_match(line) || (msg.starts_with("declaration after markup") && JF_TOP_STATEMENT_ANY.is_match(&prev)) {
            return Some(("PARSE", "a module's top level and a component's body hold declarations, not statements: a value is an equation, `x = await f()`, what follows values runs in `effect (x) { … }`, and what an event does in a handler, `() => { … }` (07 §2)".into()));
        }
        if line.starts_with('<') && line.ends_with(';') {
            return Some(("PARSE", "markup is written without `;`, as the view of a component — `export default component App() { <… /> }` (09 MO-1c, 07 §4)".into()));
        }
        if JF_TOP_VALUE.is_match(line) {
            return Some(("PARSE", "a value on its own is no declaration: name it, `x = …` (an equation), or show it where the view is, `<p>{…}</p>` (07 §2)".into()));
        }
    }
    None
}

pub fn parse_program(src: &str) -> R<Program> {
    let mut p = parse_program_as_written(&line_ends(src))?;
    crate::scope::namespaces(&mut p); // MO-6d
    Ok(p)
}
fn parse_program_as_written(src: &str) -> R<Program> {
    let mut c = Cursor::new(src);
    let p = program(&mut c);
    if !c.type_args {
        return p;
    }
    // 07 §3: what `f<a>(b)` is depends on what the module binds
    let mut again = Cursor::new(src);
    again.known = Known::Names(c.names);
    program(&mut again)
}
fn program(c: &mut Cursor) -> R<Program> {
    let mut decls = vec![];
    c.ws(true);
    while !c.eof() && looks_like_decl(c) {
        let at = c.i;
        decls.extend(parse_decls1(c)?);
        c.ws(true);
        c.eat(";");
        c.ws(true);
        c.progress(at, "declaration")?;
    }
    let view = parse_markup(c, Close::Top)?;
    c.ws(true);
    if !c.eof() {
        return c.fail("expected a declaration or markup");
    }
    form_calls(c)?;
    let dflt: Vec<&Decl> = decls.iter().filter(|d| matches!(d, Decl::Component { is_default: true, .. })).collect();
    if dflt.len() > 1 {
        return c.fail("two default components: a module has one entry");
    }
    if view.is_empty() && !dflt.is_empty() {
        // MO-1c: the mounted view is the default component, applied — written where the component is
        let (name, span) = match dflt[0] {
            Decl::Component { name, span, .. } => (name.clone(), *span),
            _ => unreachable!(),
        };
        let el = Markup::new(MarkupKind::El { tag: name, attrs: vec![], children: vec![] }, span);
        return Ok(Program { decls, view: vec![el], legacy_view: None, names: leaves(c), lines: c.index() });
    }
    let legacy = !view.is_empty();
    Ok(Program { decls, view, legacy_view: Some(legacy), names: leaves(c), lines: c.index() })
}

/// A word that begins an expression reads as its form wherever it is mentioned — `peek(x)` is `peek e` — and a binding of
/// the name would be passed over without a word.
fn form_calls(c: &mut Cursor) -> R<()> {
    // 09 MO-1d; 2026-11-30 (the fourth review's N4-8): every use of the form, called or not — `let latest = 3; v := latest +
    // 1` was `latest (+1)`, 1, in silence
    if let Some((w, at, call)) = c.form_calls.iter().find(|(w, _, _)| c.names.contains(w)).cloned() {
        c.i = at;
        return c.fail(&if call {
            format!("`{w}(…)` is the form `{w} e`, and not a call of the {w} this module binds: use another name (an import's, `import {{ {w} as … }}`)")
        } else {
            format!("`{w}` is read here as the form `{w} e`, what follows being its operand (`{w} + 1` is `{w} (+1)`), and not as the {w} this module binds: give the binding another name (`{w}Value`; an import's, `import {{ {w} as … }}`) (09 MO-1d)")
        });
    }
    Ok(())
}

/// CP-8e: an editor's parse. A declaration that does not parse is left out (the error recorded, the parse resumed at the
/// next line that starts at column 0), and a missing member name or expression is an empty one, so the rest of the file
/// still projects. Never used to compile: `parse_program` is the language.
pub fn parse_program_recovering(src: &str) -> (Program, Vec<ParseError>) {
    let src = &*line_ends(src);
    let mut first = Cursor::new(src);
    let _ = program(&mut first);
    let mut c = Cursor::new(src);
    c.known = Known::Names(first.names);
    c.recover = true;
    let mut decls = vec![];
    c.ws(true);
    while !c.eof() {
        if !looks_like_decl(&mut c) {
            let (at, n) = (c.i, c.errors.len());
            match parse_markup(&mut c, Close::Top) {
                Ok(view) if !view.is_empty() => {
                    // the strict parse reads it too: the checker refuses it (TOP_LEVEL_MARKUP), not the parse — one verdict
                    // on every surface (ref/mutants F2: `rxc check` said PARSE where `rxc app` and `ref/` said TOP_LEVEL_MARKUP)
                    let (names, lines) = (leaves(&c), c.index());
                    let mut p = Program { decls, view, legacy_view: Some(true), names, lines };
                    crate::scope::namespaces(&mut p); // MO-6d
                    return (p, c.errors);
                }
                Ok(_) => break,
                Err(e) => {
                    let e = first_cause(&mut c, n, e);
                    c.errors.push(e);
                    c.i = at;
                    skip_line(&mut c);
                }
            }
        } else {
            let (at, n) = (c.i, c.errors.len());
            match parse_decls1(&mut c) {
                Ok(d) if c.i > at => decls.extend(d),
                Ok(_) => {
                    // a declaration that read nothing (N4-2's class): the line is left out, as a failed one is
                    if let Err(e) = c.progress(at, "declaration") {
                        c.errors.push(e);
                    }
                    skip_line(&mut c);
                }
                Err(e) => {
                    // what the failed attempt noted on the way is moot: the declaration is out — but for a habit it named
                    // before the failure, which is what the failure followed from (N8-3)
                    let e = first_cause(&mut c, n, e);
                    c.errors.push(e);
                    c.i = at;
                    skip_line(&mut c);
                }
            }
        }
        c.ws(true);
        c.eat(";");
        c.ws(true);
    }
    let (view, legacy_view) = match decls.iter().find(|d| matches!(d, Decl::Component { is_default: true, .. })) {
        Some(Decl::Component { name, span, .. }) => (vec![Markup::new(MarkupKind::El { tag: name.clone(), attrs: vec![], children: vec![] }, *span)], None),
        _ => (vec![], Some(false)),
    };
    let mut p = Program { decls, view, legacy_view, names: leaves(&c), lines: c.index() };
    crate::scope::namespaces(&mut p); // MO-6d
    (p, c.errors)
}
/// N8-3 (2026-12-03): of a declaration the editor's parse could not read, the error it is told: the failure, unless the
/// attempt noted a habit of JavaScript's before it (`xs.map((x) => <li/>)`: markup where an expression is read, noted and
/// read as nothing, after which `</li>` failed as a regular expression) — then that, as the strict parse says (one
/// verdict on every surface: the spelling the habit's message prints was lost in the editor and rx-tsc).
fn first_cause(c: &mut Cursor, n: usize, e: ParseError) -> ParseError {
    let noted = c.errors.drain(n..).filter(|x| x.1.is_some() && x.3 != "PARSE").min_by_key(|x| x.1);
    match noted {
        Some(x) if x.1 < e.1 => x,
        _ => e,
    }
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
        if !js_ws(ch) && ch != '}' && ch != '\0' {
            return;
        }
    }
}

/// MO-10b: what a primitive's result is — a reader (`ref T`, an accessor), an io function, a value; or a tuple or record
/// of those (only the result and its parts are declared).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Part {
    Ref,
    Fn,
    Value,
}
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Shape {
    Part(Part),
    Items(Vec<Part>),
    Fields(Vec<(String, Part)>),
    /// MO-11f: the whole result is a component
    Comp,
}
impl Shape {
    pub fn has_ref(&self) -> bool {
        match self {
            Shape::Part(p) => *p == Part::Ref,
            Shape::Items(xs) => xs.contains(&Part::Ref),
            Shape::Fields(fs) => fs.iter().any(|f| f.1 == Part::Ref),
            Shape::Comp => false,
        }
    }
}
/// The pieces of a type's text between separators written at its top level: not inside brackets, and not inside a
/// string literal (`"a, b"` is one piece). Each as the byte range of the piece, trimmed; empty pieces are left out.
pub(crate) fn top_ranges(s: &str, seps: &str) -> Vec<(usize, usize)> {
    let b = s.as_bytes();
    let mut out = vec![];
    let mut depth: i64 = 0;
    let mut from = 0;
    let mut push = |from: usize, to: usize| {
        let piece = &s[from..to];
        let t = js_trim(piece);
        if !t.is_empty() {
            let a = from + (piece.len() - piece.trim_start_matches(js_ws).len());
            out.push((a, a + t.len()));
        }
    };
    let mut i = 0;
    while i < b.len() {
        if depth == 0 && seps.as_bytes().contains(&b[i]) {
            push(from, i);
            from = i + 1;
        }
        depth += nests(s, i);
        i = token_end(s, i);
    }
    push(from, b.len());
    out
}
pub(crate) fn split_top(s: &str, seps: &str) -> Vec<String> {
    top_ranges(s, seps).into_iter().map(|(a, b)| s[a..b].to_string()).collect()
}
// ---- a record's members, as TypeScript separates them (2026-11-28) ---------------------------------------------------------
// `,` and `;` end a member, and so does a line break, unless the line ends, or the next begins, with a token that goes on
// with the type (`string |` / `| number`, `=>`, a conditional's `?` and `:`, `extends`, an opening bracket). A comment is
// no part of a member. `ref/src/parse.ts` `memberRanges`.
const GOES_ON_AFTER: &[&str] = &["|", "&", "=>", ":", ",", "?", "(", "<", "=", "[", "{", "extends", "keyof", "typeof", "infer", "readonly", "unique", "new", "asserts", "is"];
const GOES_ON_BEFORE: &[&str] = &["|", "&", "=>", "?", ":", "extends", ".", ")", "]", ">", "}"];
fn sig_token(s: &str, mut i: usize, end: usize) -> Option<(usize, usize)> {
    let b = s.as_bytes();
    while i < end {
        let ch = s[i..].chars().next()?;
        if js_ws(ch) {
            i += ch.len_utf8();
            continue;
        }
        if s[i..].starts_with("//") || s[i..].starts_with("/*") {
            i = token_end(s, i);
            continue;
        }
        if word_byte(b[i]) {
            let mut j = i;
            while j < end && word_byte(b[j]) {
                j += 1;
            }
            return Some((i, j));
        }
        return Some((i, token_end(s, i).min(end)));
    }
    None
}
pub(crate) fn member_ranges(s: &str) -> Vec<(usize, usize)> {
    // one pass: the member's first and last token as it goes
    let b = s.as_bytes();
    let (mut out, mut depth, mut first, mut last, mut i): (Vec<(usize, usize)>, i64, Option<usize>, Option<(usize, usize)>, usize) = (vec![], 0, None, None, 0);
    let push = |out: &mut Vec<(usize, usize)>, first: &mut Option<usize>, last: &mut Option<(usize, usize)>| {
        if let (Some(f), Some(l)) = (*first, *last) {
            out.push((f, l.1));
        }
        *first = None;
        *last = None;
    };
    while i < b.len() {
        let ch = b[i];
        if depth == 0 && (ch == b',' || ch == b';') {
            push(&mut out, &mut first, &mut last);
            i += 1;
            continue;
        }
        if depth == 0 && ch == b'\n' {
            if let (Some(l), Some(n)) = (last, sig_token(s, i + 1, b.len())) {
                if !GOES_ON_AFTER.contains(&&s[l.0..l.1]) && !GOES_ON_BEFORE.contains(&&s[n.0..n.1]) {
                    push(&mut out, &mut first, &mut last);
                }
            }
            i += 1;
            continue;
        }
        let c = s[i..].chars().next().unwrap_or(' ');
        if js_ws(c) {
            i += c.len_utf8();
            continue;
        }
        if s[i..].starts_with("//") || s[i..].starts_with("/*") {
            i = token_end(s, i);
            continue;
        }
        let e = if word_byte(ch) {
            let mut e = i;
            while e < b.len() && word_byte(b[e]) {
                e += 1;
            }
            e
        } else {
            token_end(s, i)
        };
        if first.is_none() {
            first = Some(i);
        }
        last = Some((i, e));
        depth += nests(s, i);
        i = e;
    }
    push(&mut out, &mut first, &mut last);
    out
}
pub(crate) fn members(s: &str) -> Vec<String> {
    member_ranges(s).into_iter().map(|(a, b)| s[a..b].to_string()).collect()
}
re!(REF_PART, r"^ref\s");
re!(FN_PART, r"\)\s*=>");
re!(INSTANTIATES, r"(^|[^A-Za-z0-9_$])instantiates([^A-Za-z0-9_$]|$)");
re!(ROW_WORD, r#"^(?:(pending)\s+|fails\(([^)]*)\)\s*)[A-Za-z_$({\["']"#);
re!(READONLY_TUPLE, r"^readonly\s+\[");
re!(REF_AT, r"^ref\s+");
re!(IO_PART, r"^io\s+\(");
re!(IO_AT, r"^io\s+");
re!(ACTS, r"^(void|Promise<[\s\S]*>)$");
// MO-10f: a row word written before a type where no record field took it (a tuple's part, a member of a union, a type argument)
re!(STRAY_ROW_WORD, r#"\bpending\s+[A-Za-z_$({\["']|\bfails\([^)]*\)\s*[A-Za-z_$({\["']"#);
re!(OLD_HOLDS, r#"(^|[:,\[{]\s*)holds\s+[A-Za-z_$({\["']"#);
re!(RENDER_TYPE, r"=>\s*View\s*$");
re!(DRAFT_PARAM, r"^draft\s+[A-Za-z_$]");
re!(TRACKED_WORD, r"\btracked\s+\(");
re!(HANDLER_WORD, r"\bhandler\s+");
re!(LISTENER_WORD, r"^listener\(\s*([A-Za-z_$][\w$]*)\s*(?:,\s*([A-Za-z_$][\w$]*)\s*)?\)\s*");
re!(LISTENER_ANY, r"\blistener\(");
re!(PURE_TYPE_WORD, r"\bpure\s+\(");
re!(DRAFT_WORD, r"\bdraft\s+([A-Za-z_$][\w$]*\s*[?:,)])");
re!(CTX_WORD, r"(^|[^A-Za-z0-9_$])(uses\(|provides\(|nests\(|under\(|joins\(|methods\(|calls\()");
// a word that can be a type's name is a row word after a type alone
re!(GONE_WORD, r#"[\w$)\]}>"'`]\s+((?:renders|carries|trusted|forwards)\b)"#);
/// MO-10b: a part of a declared result. `Fn`: a function called for what it does — one the row marks `io`, or one whose
/// type answers nothing or a promise; it is io, called from imperative scope. A function that answers a value and is not
/// marked is a value like any other: the row's promise is that it only computes (2026-11-26: it was `Fn`, io by a name
/// it was bound to and not as a field — `{ read } = make(); read()` refused where `c.read()` was not).
/// A function type, as written (a prop's, a parameter's): what a part of a result is called for is `part_of`'s.
pub(crate) fn is_fn_type(t: &str) -> bool {
    t.starts_with('(') && FN_PART.is_match(t)
}
fn part_of(t: &str) -> Part {
    if REF_PART.is_match(t) {
        Part::Ref
    } else if IO_PART.is_match(t) {
        Part::Fn
    } else if t.starts_with('(') && FN_PART.is_match(t) {
        match closes(t, 0).map(|end| js_trim(&t[end..])).and_then(|r| r.strip_prefix("=>")).map(js_trim) {
            Some(r) if !ACTS.is_match(r) => Part::Value,
            _ => Part::Fn,
        }
    } else {
        Part::Value
    }
}
/// A declared field's name: `readonly width?` is `width` (the modifier and the `?` are TypeScript's, not the name's).
/// N8-2 (2026-12-03, re-check 8's R8-2): the name a record type's index signature (`[key: string]: T`, `[i: number]: T`) is
/// kept under among its fields — a word written on it is a word of every field the record does not name (a key map, a
/// table of routes, of events). `ref/src/parse.ts` `EVERY_FIELD` the same.
pub const EVERY_FIELD: &str = "[…]";
/// A member of a record type split at the colon that ends its key: `a?: T` → (`a?`, `T`), `[k: string]: T` → (`[k: string]`,
/// `T`) — the colon inside an index signature's brackets is the key's own.
pub fn member_split(f: &str) -> Option<(&str, &str)> {
    let t = js_trim(f);
    if t.starts_with('[') {
        let end = closes(t, 0)?;
        let rest = &t[end..];
        let at = rest.find(':')?;
        return rest[..at].trim().is_empty().then(|| (&t[..end], &rest[at + 1..]));
    }
    let at = f.find(':')?;
    Some((&f[..at], &f[at + 1..]))
}
/// A record member's key as the words are kept by it: a field's name, or `EVERY_FIELD` for an index signature.
pub fn member_key(k: &str) -> String {
    if js_trim(k).starts_with('[') { EVERY_FIELD.to_string() } else { field_name(k) }
}
/// N8-2: whether a record's words mark `field` — named, or not named and covered by the index signature's word (`!f`: a
/// field the record names without it, which an index signature's word does not reach).
pub fn field_marked(fields: &[String], field: &str) -> bool {
    fields.iter().any(|k| k == field) || (fields.iter().any(|k| k == EVERY_FIELD) && !fields.iter().any(|k| k.strip_prefix('!') == Some(field)))
}
pub fn field_name(k: &str) -> String {
    let k = js_trim(k);
    let k = k.strip_prefix("readonly ").map(js_trim).unwrap_or(k);
    k.strip_suffix('?').unwrap_or(k).to_string()
}
fn shape_of(t: &str) -> Shape {
    // MO-10b: a read-only tuple is a tuple (`as const` results)
    if let Some(rest) = t.strip_prefix("readonly ") {
        if rest.js_trim_start().starts_with('[') {
            return shape_of(rest.js_trim_start());
        }
    }
    if t.starts_with('[') && t.ends_with(']') && t.len() >= 2 {
        return Shape::Items(split_top(&t[1..t.len() - 1], ",").iter().map(|x| part_of(x)).collect());
    }
    if t.starts_with('{') && t.ends_with('}') && t.len() >= 2 {
        return Shape::Fields(
            members(&t[1..t.len() - 1])
                .iter()
                .map(|f| {
                    let (k, v) = match f.find(':') {
                        Some(i) => (&f[..i], &f[i + 1..]),
                        None => (&f[..f.len().saturating_sub(1)], &f[..]),
                    };
                    let k = js_trim(k);
                    (field_name(k), part_of(js_trim(v)))
                })
                .collect(),
        );
    }
    if is_component_type(t) {
        return Shape::Comp;
    }
    Shape::Part(part_of(t))
}

/// C-3 (2026-12-01, the sixth review's N6-1): `listener(target[, type])` — the callback's parameter, the field of it where
/// the callback is one, and the indices of `target` and of `type`.
pub type Listens = (usize, Option<String>, usize, Option<usize>);
/// MO-8: a declaration file (`api.d.rx`) for a JS module. `span`: each row's text, from its first word to its end (its
/// line is computed from it, rsvelte P4).
#[derive(Debug, Clone)]
pub enum JsDecl {
    /// ret: the type text with `ref` taken out (for TY); MO-10: refs (ref parameters), shape (what the result is),
    /// instantiates (written, or inferred from a ref on either side)
    Fn { name: String, pure: bool, /** MO-15f: `export reads fn` — writes nothing, reads what may change; and why, where rx-declare said (`//@ reads: …` above the row) */ reads: bool, reads_why: Option<String>, params: Vec<String>, rejects: Option<Vec<String>>, span: Span, side: Option<Side>, ptypes: Vec<Option<String>>, ret: Option<String>, /** MO-10b: `ret` with each `io` before a function part left where it stood */ ret_io: Option<String>, refs: Vec<bool>, shape: Shape, instantiates: bool, /** MO-8l: the row says so itself — the word, or a context read — and not its types alone */ makes: bool, uses: Vec<String>, provides: Vec<String>, tparams: Option<String>, nests: Option<(String, String)>, held: Vec<(String, bool, Vec<String>)>, cbs: Vec<Option<(bool, Vec<String>)>>, /** C-3 (2026-12-01, the sixth review's N6-1): a callback written `listener(target)` or `listener(target, type)` — a listener the fn adds to what `target` is given (for the event `type` names): later only where that argument is one of the platform's EventTargets */ listens: Vec<Listens>, opts: Vec<bool>, waits: Option<(bool, Vec<String>)>, drafts: Vec<(usize, Vec<usize>)>, /** N7-3: the fields of an options record whose callbacks are given a library's draft: (parameter, field, positions) */ field_drafts: Vec<(usize, String, Vec<usize>)>, part_drafts: Vec<(String, Vec<(usize, Vec<usize>)>)>, draft_args: Vec<usize>, /** MO-11u: `renders(H)` — the components the fn is given are rendered beneath an application of H, a component this file declares */ renders: Option<String>, /** MO-8y: the functions of the result an `extend` row marks `io` (`: { mutate: io }`), where the row names the result's type and does not write it out */ io_parts: Vec<String>, /** SV-7a (2026-12-03): a class's row, `export class C(…)` — its constructor's, read by `new C(…)` as a fn's row is by its call */ ctor: bool },
    /// SV-5a: `fields`, what of an instance is sent to the client (`export error HttpError(status, code)`); none, name and message only
    Error { name: String, span: Span, fields: Vec<String> },
    Type { name: String, span: Span, text: String },
    /// MO-11a: a Solid component
    /// `tparams`: MO-8d, a generic component's type parameters (`component Select<Option>(…)`), TypeScript's text
    /// `props_type`: MO-8o, the props are a type the library declares (`props: Kit.SelectProps<Option> & { … }`), and
    /// `props` the fields of the record after `&`, the ones that carry words
    Comp { name: String, span: Span, props: Vec<JsProp>, fails: Vec<String>, content: Option<crate::content::Shape>, uses: Vec<String>, provides: Vec<String>, tparams: Option<String>, props_type: Option<String> },
    /// MO-12a: a JS context (Solid's createContext), named by uses(…) and provides(…)
    /// `from`: MO-12e, the context is another module's (`export context router from "@tanstack/solid-router"`): this
    /// file's rows name the context that module's declaration declares; `resolved`, that declaration's file (the loader's)
    Context { name: String, span: Span, from: Option<String>, resolved: Option<String> },
    /// MO-8g: a value the module exports (`export const pageSearch: Schema`)
    /// `client`: SF-5d, `export client const window: Window` — a value only the browser has, whose every read is io
    Value { name: String, span: Span, ty: Option<String>, client: bool },
    /// MO-14a: a host declaration's import of the `.rx` components the host renders (`(name, alias)`); `span`: the row's text
    Import { names: Vec<(String, String)>, from: String, span: Span },
    /// MO-14b: the view a JS host makes — `export default component provides(c) nests(children in component) = <tree>`;
    /// `tree`: the tree's text
    Host { span: Span, provides: Vec<String>, nests: Option<(String, String)>, tree: Span },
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
    /// MO-11c (2026-11-24): its type holds a `Component` inside a record or an array (`builtins: { Heading?: Component }`):
    /// each component in the literal given to it is applied there
    pub components: bool,
    /// MO-11k: a function giving a View (a render prop)
    pub render: bool,
    /// MO-10g: any other function (a callback, checked as a handler)
    pub callback: bool,
    /// MO-10g: a function type without `handler`, whatever the prop's name: a handler where it answers nothing, pure where
    /// it answers a value or says `pure` (the checker's `js_prop_handles`)
    pub pure: bool,
    /// MO-10g (2026-11-29): marked `pure` — the library calls it while it computes
    pub pure_word: bool,
    /// MO-11t: it takes a view (its type is `View`, and it is not `children`): a component given to it by name is applied
    /// there, with no arguments
    pub view: bool,
}
/// MO-8l: a declaration the tooling drafted.
pub fn is_generated(declaration: &str) -> bool {
    declaration.starts_with("node_modules/.rx-types/") || declaration.contains("/node_modules/.rx-types/")
}
impl JsDecl {
    /// MO-10a: whether an import of this row is a primitive the checker binds (`instantiates`). MO-8l: of a draft, an
    /// import that says `pure` is read as with no declaration, where the row has no part only a primitive has (a `ref`,
    /// a draft, a component it makes) to read.
    pub fn instance(&self, drafted: bool, import_pure: bool) -> bool {
        let JsDecl::Fn { instantiates: true, refs, shape, part_drafts, held, waits, .. } = self else { return false };
        !(import_pure && drafted) || refs.contains(&true) || shape.has_ref() || *shape == Shape::Comp || !part_drafts.is_empty() || !held.is_empty() || waits.is_some()
    }
    pub fn name(&self) -> &str {
        match self {
            JsDecl::Fn { name, .. } | JsDecl::Error { name, .. } | JsDecl::Type { name, .. } | JsDecl::Comp { name, .. } | JsDecl::Context { name, .. } | JsDecl::Value { name, .. } => name,
            JsDecl::Import { from, .. } => from,
            JsDecl::Host { .. } => "default",
        }
    }
}

/// MO-10g: a callback position of a declared fn — a function-typed parameter, or a function-typed field of a record
/// parameter (`ref` too). `name`: `onChange`, `options.onSuccess`; `handler`: the word is written before its type.
pub struct Callback {
    pub index: usize,
    pub name: String,
    pub field: Option<String>,
    pub handler: bool,
}
/// The callback positions of a fn's parameters as the row keeps them (`ptypes`, the `handler` word already taken out;
/// `cbs`, where it stood).
pub fn callbacks_of(params: &[String], ptypes: &[Option<String>], cbs: &[Option<(bool, Vec<String>)>]) -> Vec<Callback> {
    let fn_typed = |t: &str| fn_params_text(js_trim(t)).is_some();
    let mut out = vec![];
    for (index, t) in ptypes.iter().enumerate() {
        let Some(t) = t else { continue };
        let t = js_trim(t);
        let name = params.get(index).map(|n| n.trim_start_matches("...").to_string()).unwrap_or_else(|| index.to_string());
        let marked = cbs.get(index).cloned().flatten();
        let from = out.len();
        if fn_typed(t) {
            out.push(Callback { index, name: name.clone(), field: None, handler: marked.as_ref().is_some_and(|m| m.0) });
        } else {
            // (N8-2: each record of the type, the one after a named type too)
            let recs: Vec<String> = split_top(t, "&").into_iter().map(|x| js_trim(&x).to_string()).filter(|x| x.len() >= 2 && x.starts_with('{') && x.ends_with('}')).collect();
            for f in recs.iter().flat_map(|r| members(&r[1..r.len() - 1])) {
                let Some((k, ty)) = member_split(&f) else { continue };
                if fn_typed(ty) {
                    let field = member_key(k);
                    let handler = marked.as_ref().is_some_and(|m| m.1.contains(&field));
                    out.push(Callback { index, name: format!("{name}.{field}"), field: Some(field), handler });
                }
            }
        }
        // MO-8y: what an `extend` row marks `handler` in a parameter whose type is named, not written out
        if let Some((whole, fields)) = &marked {
            if *whole && !out[from..].iter().any(|c| c.field.is_none()) {
                out.push(Callback { index, name: name.clone(), field: None, handler: true });
            }
            for field in fields {
                if !out[from..].iter().any(|c| c.field.as_ref() == Some(field)) {
                    out.push(Callback { index, name: format!("{name}.{field}"), field: Some(field.clone()), handler: true });
                }
            }
        }
    }
    out
}
/// MO-8j, TY-7: what running must show before a row counts as verified, each a claim the row makes as this parser read
/// it, however it is laid out, under a name of its own: `exists` (the export is there, of its kind), `pure`, `uses:c`
/// and `provides:c` (each context apart: one that is shown says nothing of another), `rejects` (what its promise
/// rejects with), `fields` (a result part that is `ref`, `pending` or `fails(…)`), `fails` (a part, or a component, that
/// fails with a class), `callbacks:p` (a function-typed parameter, record field or prop: handler or pure), `draft`,
/// `placement` (`nests(…)`, a fn that hands back a component, `renders(H)`, a component's prop that takes components),
/// `through:C` (a host's import from JavaScript). rx-verify answers each by its name; a claim with no answer is not
/// verified.
pub fn obligations(d: &JsDecl) -> Vec<String> {
    // MO-14: a host declaration's rows — an import of `.rx` components is no claim of its own; the view claims where each
    // component renders
    match d {
        // MO-14f: an import from JavaScript claims the host renders through each component it names
        JsDecl::Import { from, names, .. } => return if from.ends_with(".rx") { vec![] } else { names.iter().map(|(n, _)| format!("through:{n}")).collect() },
        JsDecl::Host { provides, .. } => return std::iter::once("placement".to_string()).chain(provides.iter().map(|c| format!("provides:{c}"))).collect(),
        _ => {}
    }
    let mut out: Vec<String> = vec!["exists".into()];
    let contexts = |out: &mut Vec<String>, uses: &[String], provides: &[String]| {
        out.extend(uses.iter().map(|c| format!("uses:{c}")));
        out.extend(provides.iter().map(|c| format!("provides:{c}")));
    };
    match d {
        JsDecl::Fn { params, pure, reads, instantiates, uses, provides, held, waits, shape, ptypes, nests, drafts, part_drafts, draft_args, renders, rejects, cbs, .. } => {
            if *pure && !*instantiates {
                out.push("pure".into());
            }
            // MO-15f: refuted by running as `pure` is, by what it writes; and SV-7c's two sides
            if *reads && !*instantiates {
                out.push("reads".into());
            }
            contexts(&mut out, uses, provides);
            if rejects.is_some() {
                out.push("rejects".into());
            }
            if !held.is_empty() || shape.has_ref() {
                out.push("fields".into());
            }
            if held.iter().any(|h| !h.2.is_empty()) || waits.as_ref().is_some_and(|w| !w.1.is_empty()) {
                out.push("fails".into());
            }
            out.extend(callbacks_of(params, ptypes, cbs).into_iter().map(|c| format!("callbacks:{}", c.name)));
            if !drafts.is_empty() || !part_drafts.is_empty() || !draft_args.is_empty() {
                out.push("draft".into());
            }
            if nests.is_some() || matches!(shape, Shape::Comp) || renders.is_some() {
                out.push("placement".into());
            }
        }
        JsDecl::Comp { props, fails, uses, provides, .. } => {
            contexts(&mut out, uses, provides);
            // RFC 29: a function-typed prop (`ref: handler (el) => void`, `onPick: (id) => void`) is a callback claim, each
            // prop its own: that the export is a function says nothing of how it calls them
            for p in props.iter().filter(|p| p.callback || p.pure) {
                out.push(format!("callbacks:{}", p.name));
            }
            if !fails.is_empty() {
                out.push("fails".into());
            }
            // MO-11c, DV-24: a component given to a prop is checked among the application's children — that the component
            // renders it there is a claim, run by a scene
            if props.iter().any(|p| p.component || p.components) {
                out.push("placement".into());
            }
        }
        _ => {} // an error class, a value, a type, a context: that it is exported
    }
    out
}
/// MO-11: `Component` or `Component<P>`, and nothing that only contains one (`Component[]`).
/// MO-10i: a function type's parameter list (`(a: A, b: B) => R` → `a: A, b: B`), or None.
fn fn_params_text(t: &str) -> Option<String> {
    let t = t.js_trim();
    // N7-3 (2026-12-02, the seventh review's b04): `handler (draft state: T) => void` — a callback the library calls later
    // with its draft: the two words compose
    let t = t.strip_prefix("handler").filter(|r| r.starts_with(|c: char| c.is_whitespace())).map(|r| r.js_trim()).unwrap_or(t);
    let end = t.starts_with('(').then(|| closes(t, 0)).flatten()?;
    t[end..].js_trim_start().starts_with("=>").then(|| t[1..end - 1].to_string())
}
/// MO-10i: a function type's parameter list, for the checker's messages.
pub fn fn_params_text_pub(t: &str) -> Option<String> {
    fn_params_text(t)
}
/// MO-10i: the positions of a function type's parameters written `draft` (`(draft state: T) => void` → [0]).
fn draft_params(t: Option<&str>) -> Vec<usize> {
    let Some(ps) = t.and_then(fn_params_text) else { return vec![] };
    split_top(&ps, ",").iter().enumerate().filter(|(_, p)| DRAFT_PARAM.is_match(p)).map(|(i, _)| i).collect()
}
/// MO-10i: for a function type, its callback parameters' draft positions.
fn drafts_of_fn(t: &str) -> Vec<(usize, Vec<usize>)> {
    let Some(ps) = fn_params_text(t) else { return vec![] };
    split_top(&ps, ",")
        .iter()
        .enumerate()
        .filter_map(|(i, p)| {
            let ds = match p.find(':') {
                Some(c) => draft_params(Some(p[c + 1..].js_trim())),
                None => vec![],
            };
            (!ds.is_empty()).then_some((i, ds))
        })
        .collect()
}
/// MO-10i: a result's function parts that take draft callbacks, by tuple index or field name.
fn draft_parts(ret: Option<&str>) -> Vec<(String, Vec<(usize, Vec<usize>)>)> {
    let Some(t) = ret.map(str::trim) else { return vec![] };
    let mut out = vec![];
    if t.starts_with('[') && t.ends_with(']') {
        for (i, x) in split_top(&t[1..t.len() - 1], ",").iter().enumerate() {
            let d = drafts_of_fn(x);
            if !d.is_empty() {
                out.push((i.to_string(), d));
            }
        }
    } else if t.starts_with('{') && t.ends_with('}') {
        for f in members(&t[1..t.len() - 1]) {
            if let Some(c) = f.find(':') {
                let d = drafts_of_fn(f[c + 1..].js_trim());
                if !d.is_empty() {
                    out.push((field_name(&f[..c]), d));
                }
            }
        }
    }
    out
}
/// Where a type begins: a word there is the `.d.rx`'s, and a field or a method of that name is not.
fn type_at(t: &str, at: usize) -> bool {
    let b = t[..at].js_trim_end();
    b.is_empty() || b.ends_with([':', '|', '&', '?', '(', '<', '[']) || b.ends_with("=>")
}
/// MO-10g: `handler` before a type that is no function's.
fn handler_misplaced(t: &str) -> bool {
    let m = masked_strings(t);
    HANDLER_WORD.find_iter(&m).any(|x| type_at(&m, x.start()) && m[x.end()..].starts_with(|c: char| c.is_ascii_alphanumeric() || "_$[{\"'`".contains(c)))
}
fn pending_misplaced(t: &str) -> bool {
    let m = masked_strings(t);
    STRAY_ROW_WORD.find_iter(&m).any(|x| type_at(&m, x.start()))
}
/// MO-10g: the type without the `.d.rx`'s `handler` word.
/// A word of the type's own text — in a string literal (`"handler (x)"`) — is not the `.d.rx`'s.
fn strip_handler(t: &str) -> String {
    let mut out = String::new();
    let mut at = 0;
    let masked = masked_strings(t);
    for m in HANDLER_WORD.find_iter(&masked) {
        if type_at(&masked, m.start()) && t[m.end()..].starts_with('(') {
            out.push_str(&t[at..m.start()]);
            at = m.end();
        }
    }
    out.push_str(&t[at..]);
    out
}
/// MO-10g: a function type marked `handler` (revised 2026-11-21): only such a type is a callback.
fn is_handler(t: &str) -> bool {
    t.strip_prefix("handler").is_some_and(|r| r.starts_with(js_ws) && js_trim(r).starts_with('('))
}
/// MO-10g (2026-11-29): `pure` before a function type is a JS component's prop's word — the library calls it while it
/// computes. Anywhere else in a type (a fn's parameter, deeper in a prop's type) it is refused: a fn's callback is pure
/// unless it says `handler` already.
fn pure_misplaced(t: &str) -> bool {
    let m = masked_strings(t);
    PURE_TYPE_WORD.find_iter(&m).any(|x| type_at(&m, x.start()))
}
/// `tracked` was a word before a function type (a callback the library calls inside a computation of its own). A function
/// type without `handler` is a pure function already (MO-10g), which is all the checker read of it: the word is refused,
/// so that a row written with it is not read by the prop's name instead.
fn tracked_word(t: &str) -> bool {
    let m = masked_strings(t);
    TRACKED_WORD.find_iter(&m).any(|x| type_at(&m, x.start()))
}
const RENDERS_HOST: &str = "renders(H): H is a component this file declares, named as its tag is (`renders(Toaster)`, `renders(Toast.List)`) — the components the fn is given are rendered later, beneath an application of it (MO-11u). `renders(later)` and `renders(root, …)` are not words of a declaration";
/// The words and forms a declaration had and has no more, each with what says it now: a row written with one is
/// refused by that message, not read as a type that ends in a name (09 MO-8i, the pruning of 2026-11-22; MO-8r, the
/// withdrawals of 2026-11-23). One table: a migration message is found here and nowhere else. The first four are plain
/// words, refused wherever a row's words are read (`GONE_WORDS`); the rest are refused where their form is recognised.
const GONE: [(&str, &str); 12] = [
    ("forwards", "`forwards` is not a word of a declaration: a `pure` fn that makes nothing hands what it is given back only as its result, so its call among a factory's arguments already hands its components on (MO-11g) — leave the word out"),
    ("joins", "`joins(…)` is not a word of a declaration: how a router joins a nested path with its parents' is that router's rule (08 CN-8c), and its own types say it — leave the word out"),
    ("methods", "`methods(…)` is not a word of a declaration: a method of an instance is a call whose answer may change (02 E-10); where it is made once, the argument says so with `peek` — leave the word out"),
    ("trusted", "`trusted` is not a word of a declaration (MO-8j): a row is taken on the declaration's word unless the project asks for strict declarations, and then it is shown by `rx-verify --record` — leave the word out"),
    ("renders", "`renders` alone is not a word of a declaration (MO-8r, withdrawn 2026-11-23: one library wrote it): a component given to a fn that says nothing of where it renders it is checked under a root of its own (MO-11s) — leave the word out, and give the component what it needs as its props; where the library renders what the fn is given beneath a component of its own, the row names that component, `renders(Toaster)` (MO-11u)"),
    ("pending", "`pending` there is not a word of a declaration, nor is `fails(…)`: they stand only before a part of a result read where it waits or fails — a `ref` part — the whole result, an item of its tuple or a field of its record, `pending fails(Error) ref T` (MO-10l) — or a field of the result's record, `{ data: pending fails(Error) T }` (MO-10m); not deeper, before a tuple's plain item, or before the whole result when it is no `ref`"),
    ("renders(later)", "`renders(later)` is not a word of a declaration, nor is `renders` before a prop's type (MO-8r, withdrawn 2026-11-23: one library wrote them): a tree of components a library renders later is given to a factory — a fn of the app's own JavaScript that takes the tree as records and hands back the component that renders it, declared `Component provides(…) nests(children in component)` (MO-11f, MO-11i) — or is built in JavaScript, in a module that imports the `.rx` pages (11 CP-4d). With no word, a component given to a fn is checked under a root of its own (MO-11s); where the library renders what the fn is given beneath a component of its own, the row names that component, `renders(RouterProvider)` (MO-11u)"),
    ("nests(under)", "`nests(component under parent)` is not a word of a declaration (MO-8r, withdrawn 2026-11-23: one library wrote it): a tree is written as records, each one's children in a field — `nests(children in component)` on the factory that is given them (MO-11i), which a few lines of the app's own JavaScript make of a library that links a child to its parent"),
    ("outlet", "`outlet` is not a word of a declaration (MO-8r, withdrawn 2026-11-23: one library wrote it): a layout renders its pages as `props.children`, which a factory declared `nests(children in component)` gives it (MO-11i) — the app's own module passes the library's outlet as the layout's children. Leave the word out: the component is then one that renders nothing of the app's"),
    ("tracked", "`tracked` is not a word of a declaration: a fn's parameter typed as a function without `handler` is a pure function already, however the library calls it, and a component's prop the library calls while it computes says `pure` (MO-10g)"),
    ("renders(root)", "`renders(root, …)` is not a word of a declaration: a component given to a fn that says nothing of where it renders it is already checked under a root of its own (MO-11s) — leave the word out"),
    ("holds", "`holds` on a field is now `pending`, the row `.rx` reads it with (MO-8i)"),
];
const GONE_WORDS: &[(&str, &str)] = GONE.split_at(4).0;
fn gone(word: &str) -> &'static str {
    GONE.iter().find(|g| g.0 == word).map(|g| g.1).expect("a retired word of the table")
}
fn strip_draft(t: &str) -> String {
    let mut out = String::new();
    let mut at = 0;
    for m in DRAFT_WORD.captures_iter(&masked_strings(t)) {
        out.push_str(&t[at..m.get(0).unwrap().start()]);
        at = m.get(1).unwrap().start();
    }
    out + &t[at..]
}
/// 07 §3: a balanced `<…>` at the start of `s` followed by `(`: its text and the byte length up to the `(`.
/// 07 §3: whether `text`, between a call's `<` and `>`, is TypeScript type arguments: a comma-separated list of types
/// that a type grammar consumes completely, as TypeScript decides when it tries them and falls back to comparisons.
/// `a<b && c>(d)`, `a<b + c>(d)` and `a<b[c+1]>(d)` are comparisons; `f<{ a: string }[]>(x)`, `f<A | B>(x)`,
/// `f<(x: T) => U>(x)`, `f<K extends keyof T ? T[K] : never>(x)` are calls.
fn looks_like_types(text: &str) -> bool {
    let Some((toks, nl)) = ty_tokens(text) else { return false };
    let mut p = TyP { t: &toks, nl: &nl, i: 0 };
    if !p.list() {
        return false;
    }
    p.i == toks.len()
}
#[derive(Debug, Clone, PartialEq)]
enum TyTok {
    Word(String),
    /// a literal: `true` for a number (`-1` is a type, `-"1"` is not)
    Lit(bool),
    Punct(&'static str),
}
/// the tokens, and whether a line break comes before each (a member of an object type may end at one)
fn ty_tokens(s: &str) -> Option<(Vec<TyTok>, Vec<bool>)> {
    const PUNCT: [&str; 22] = ["...", "=>", "-?", "+?", "<", ">", "(", ")", "[", "]", "{", "}", ",", ";", ":", "?", "|", "&", ".", "=", "-", "+"];
    let b = s.as_bytes();
    let mut out = vec![];
    let mut nl = vec![];
    let mut brk = false;
    let mut j = 0;
    let word_ch = |c: u8| c.is_ascii_alphanumeric() || c == b'_' || c == b'$' || c >= 0x80;
    while j < b.len() {
        let ch = b[j];
        if let Some(w) = s[j..].chars().next().filter(|w| js_ws(*w)) {
            brk |= ch == b'\n';
            j += w.len_utf8();
            continue;
        }
        if s[j..].starts_with("//") || s[j..].starts_with("/*") {
            let end = token_end(s, j);
            brk |= s[j..end].contains('\n');
            j = end;
            continue;
        }
        nl.push(brk);
        brk = false;
        if ch == b'"' || ch == b'\'' || ch == b'`' {
            let mut subs = vec![];
            j = quoted_end(b, j, false, &mut subs)?;
            // a template literal type's substitution is a type: `${c+1}` makes the whole a comparison
            if subs.iter().any(|&(a, z)| !one_type(&s[a..z])) {
                return None;
            }
            out.push(TyTok::Lit(false));
            continue;
        }
        if ch.is_ascii_digit() {
            while j < b.len() && (b[j].is_ascii_alphanumeric() || b[j] == b'.' || b[j] == b'_') {
                j += 1;
            }
            out.push(TyTok::Lit(true));
            continue;
        }
        if word_ch(ch) {
            let k = j;
            while j < b.len() && word_ch(b[j]) {
                j += 1;
            }
            out.push(TyTok::Word(s[k..j].to_string()));
            continue;
        }
        let rest = &s[j..];
        let p = PUNCT.iter().find(|p| rest.starts_with(**p))?;
        // `+`, `-?`, `+?` only as a mapped type's modifiers; elsewhere the grammar refuses them
        out.push(TyTok::Punct(p));
        j += p.len();
    }
    Some((out, nl))
}
/// R4 (RFC 11): the index just past the string or template literal opening at `b[j]`, with the spans of a template's own
/// substitutions in `subs`. A substitution is scanned as code: braces nest, and a string or template inside it is skipped
/// whole, so `${"}"}` does not end it. None when the literal is not closed (`one_line`: on its line).
fn quoted_end(b: &[u8], j: usize, one_line: bool, subs: &mut Vec<(usize, usize)>) -> Option<usize> {
    // the literal `j` is in, with the braces open in its substitution (0: in the literal's own text), and those around it
    let (mut q, mut braces, mut around) = (b[j], 0, vec![]);
    let (mut j, mut start) = (j + 1, 0);
    loop {
        let c = *b.get(j).filter(|&&c| !(one_line && c == b'\n'))?;
        let outer = around.is_empty();
        j += 1;
        match c {
            b'\\' if braces == 0 && !(one_line && b.get(j) == Some(&b'\n')) => j += 1,
            c if braces == 0 && c == q => match around.pop() {
                Some(a) => (q, braces) = a,
                None => return Some(j),
            },
            b'$' if braces == 0 && q == b'`' && b.get(j) == Some(&b'{') => {
                j += 1;
                braces = 1;
                if outer {
                    start = j;
                }
            }
            b'{' if braces > 0 => braces += 1,
            b'}' if braces > 0 => {
                braces -= 1;
                if outer && braces == 0 {
                    subs.push((start, j - 1));
                }
            }
            b'"' | b'\'' | b'`' if braces > 0 => {
                around.push((q, braces));
                (q, braces) = (c, 0);
            }
            _ => {}
        }
    }
}
/// one type, consumed whole (a template literal type's substitution)
fn one_type(text: &str) -> bool {
    let Some((toks, nl)) = ty_tokens(text) else { return false };
    let mut p = TyP { t: &toks, nl: &nl, i: 0 };
    p.ty() && p.i == toks.len()
}
struct TyP<'t> {
    t: &'t [TyTok],
    nl: &'t [bool],
    i: usize,
}
const TY_RESERVED: [&str; 14] = ["extends", "keyof", "typeof", "infer", "readonly", "unique", "new", "abstract", "import", "is", "asserts", "in", "as", "this"];
impl<'t> TyP<'t> {
    fn peek(&self) -> Option<&TyTok> {
        self.t.get(self.i)
    }
    fn at(&self, p: &str) -> bool {
        matches!(self.peek(), Some(TyTok::Punct(q)) if *q == p)
    }
    fn at_word(&self, w: &str) -> bool {
        matches!(self.peek(), Some(TyTok::Word(x)) if x == w)
    }
    fn eat(&mut self, p: &str) -> bool {
        if self.at(p) {
            self.i += 1;
            true
        } else {
            false
        }
    }
    fn eat_word(&mut self, w: &str) -> bool {
        if self.at_word(w) {
            self.i += 1;
            true
        } else {
            false
        }
    }
    fn name(&mut self) -> bool {
        if let Some(TyTok::Word(_)) = self.peek() {
            self.i += 1;
            true
        } else {
            false
        }
    }
    fn list(&mut self) -> bool {
        loop {
            if !self.ty() {
                return false;
            }
            if !self.eat(",") {
                return true;
            }
            if self.i == self.t.len() {
                return true; // a trailing comma
            }
        }
    }
    fn ty(&mut self) -> bool {
        if self.fn_type() {
            return true;
        }
        if !self.union() {
            return false;
        }
        if self.eat_word("extends") {
            // a conditional type: `A extends B ? C : D`
            if !self.union() {
                return false;
            }
            return self.eat("?") && self.ty() && self.eat(":") && self.ty();
        }
        true
    }
    /// `(…) => T`, `<T>(…) => T`, `new (…) => T`, `abstract new (…) => T`; a parenthesized type is not one
    fn fn_type(&mut self) -> bool {
        let start = self.i;
        self.eat_word("abstract");
        let ctor = self.eat_word("new");
        if self.at("<") {
            self.i += 1;
            if !self.type_params() {
                self.i = start;
                return false;
            }
        }
        if !self.at("(") {
            self.i = start;
            return false;
        }
        // a parenthesized type unless the matching `)` is followed by `=>`
        let mut depth = 0;
        let mut k = self.i;
        while k < self.t.len() {
            match &self.t[k] {
                TyTok::Punct("(") | TyTok::Punct("[") | TyTok::Punct("{") => depth += 1,
                TyTok::Punct(")") | TyTok::Punct("]") | TyTok::Punct("}") => {
                    depth -= 1;
                    if depth == 0 {
                        break;
                    }
                }
                _ => {}
            }
            k += 1;
        }
        if !matches!(self.t.get(k + 1), Some(TyTok::Punct("=>"))) {
            if ctor {
                return false;
            }
            self.i = start;
            return false;
        }
        self.i += 1;
        if !self.params(")") {
            return false;
        }
        if !self.eat("=>") {
            return false;
        }
        self.ret()
    }
    /// a return type: a type, or a predicate `x is T` / `asserts x [is T]`
    fn ret(&mut self) -> bool {
        let save = self.i;
        if self.eat_word("asserts") && (self.name()) {
            if self.eat_word("is") {
                return self.ty();
            }
            return true;
        }
        self.i = save;
        if self.name() && self.eat_word("is") {
            return self.ty();
        }
        self.i = save;
        self.ty()
    }
    /// `T extends U = V, …>` after the `<`
    fn type_params(&mut self) -> bool {
        loop {
            self.eat_word("const");
            self.eat_word("in");
            self.eat_word("out");
            if !self.name() {
                return false;
            }
            if self.eat_word("extends") && !self.ty() {
                return false;
            }
            if self.eat("=") && !self.ty() {
                return false;
            }
            if self.eat(">") {
                return true;
            }
            if !self.eat(",") {
                return false;
            }
            if self.eat(">") {
                return true;
            }
        }
    }
    /// parameters up to `close`: `...name?: T`, a binding pattern, `this: T`
    fn params(&mut self, close: &str) -> bool {
        loop {
            if self.eat(close) {
                return true;
            }
            self.eat("...");
            if self.at("{") || self.at("[") {
                if !self.skip_balanced() {
                    return false;
                }
            } else if !self.name() {
                return false;
            }
            self.eat("?");
            if self.eat(":") && !self.ty() {
                return false;
            }
            if self.eat("=") {
                return false; // no initializer in a type
            }
            if self.eat(close) {
                return true;
            }
            if !self.eat(",") {
                return false;
            }
        }
    }
    fn skip_balanced(&mut self) -> bool {
        let mut depth = 0;
        while let Some(t) = self.peek() {
            match t {
                TyTok::Punct("(") | TyTok::Punct("[") | TyTok::Punct("{") => depth += 1,
                TyTok::Punct(")") | TyTok::Punct("]") | TyTok::Punct("}") => {
                    depth -= 1;
                    if depth == 0 {
                        self.i += 1;
                        return true;
                    }
                }
                _ => {}
            }
            self.i += 1;
        }
        false
    }
    fn union(&mut self) -> bool {
        self.eat("|");
        loop {
            if !self.intersection() {
                return false;
            }
            if !self.eat("|") {
                return true;
            }
        }
    }
    fn intersection(&mut self) -> bool {
        self.eat("&");
        loop {
            if !self.operator() {
                return false;
            }
            if !self.eat("&") {
                return true;
            }
        }
    }
    fn operator(&mut self) -> bool {
        if self.eat_word("keyof") || self.eat_word("unique") || self.eat_word("readonly") {
            return self.operator();
        }
        if self.eat_word("infer") {
            if !self.name() {
                return false;
            }
            let save = self.i;
            // `infer U extends T` — the constraint, unless it begins a conditional type's `extends`
            if self.eat_word("extends") {
                if !(self.operator() && !self.at("?")) {
                    self.i = save;
                }
            }
            return true;
        }
        self.postfix()
    }
    fn postfix(&mut self) -> bool {
        if !self.primary() {
            return false;
        }
        while self.at("[") {
            self.i += 1;
            if self.eat("]") {
                continue;
            }
            if !(self.ty() && self.eat("]")) {
                return false;
            }
        }
        true
    }
    fn args(&mut self) -> bool {
        // after a name: `<T, U>`
        if !self.eat("<") {
            return true;
        }
        loop {
            if !self.ty() {
                return false;
            }
            if self.eat(">") {
                return true;
            }
            if !self.eat(",") {
                return false;
            }
        }
    }
    fn primary(&mut self) -> bool {
        match self.peek().cloned() {
            Some(TyTok::Lit(_)) => {
                self.i += 1;
                true
            }
            Some(TyTok::Punct("-")) => {
                self.i += 1;
                if matches!(self.peek(), Some(TyTok::Lit(true))) {
                    self.i += 1;
                    true
                } else {
                    false
                }
            }
            Some(TyTok::Punct("(")) => {
                self.i += 1;
                self.ty() && self.eat(")")
            }
            Some(TyTok::Punct("[")) => {
                self.i += 1;
                self.tuple()
            }
            Some(TyTok::Punct("{")) => {
                self.i += 1;
                self.object()
            }
            Some(TyTok::Word(w)) if w == "typeof" => {
                self.i += 1;
                if !self.eat_word("import") && !self.name() {
                    return false;
                }
                while self.eat(".") {
                    if !self.name() {
                        return false;
                    }
                }
                self.args()
            }
            Some(TyTok::Word(w)) if w == "import" => {
                self.i += 1;
                if !(self.eat("(") && matches!(self.peek(), Some(TyTok::Lit(false)))) {
                    return false;
                }
                self.i += 1;
                if !self.eat(")") {
                    return false;
                }
                while self.eat(".") {
                    if !self.name() {
                        return false;
                    }
                }
                self.args()
            }
            Some(TyTok::Word(w)) if !TY_RESERVED.contains(&w.as_str()) || w == "this" => {
                self.i += 1;
                while self.eat(".") {
                    if !self.name() {
                        return false;
                    }
                }
                self.args()
            }
            _ => false,
        }
    }
    fn tuple(&mut self) -> bool {
        loop {
            if self.eat("]") {
                return true;
            }
            self.eat("...");
            // a labelled element, `name?: T`
            let save = self.i;
            if self.name() {
                self.eat("?");
                if !self.eat(":") {
                    self.i = save;
                }
            }
            if !self.ty() {
                return false;
            }
            self.eat("?");
            if self.eat("]") {
                return true;
            }
            if !self.eat(",") {
                return false;
            }
        }
    }
    fn prop_name(&mut self) -> bool {
        match self.peek() {
            Some(TyTok::Word(_)) | Some(TyTok::Lit(_)) => {
                self.i += 1;
                true
            }
            _ => false,
        }
    }
    fn object(&mut self) -> bool {
        loop {
            if self.eat("}") {
                return true;
            }
            if !self.member() {
                return false;
            }
            if self.eat("}") {
                return true;
            }
            if !(self.eat(",") || self.eat(";") || self.nl.get(self.i) == Some(&true)) {
                return false;
            }
        }
    }
    fn member(&mut self) -> bool {
        // a call or construct signature: `(…): T`, `<T>(…): T`, `new (…): T`
        let save = self.i;
        let ctor = self.at_word("new") && matches!(self.t.get(self.i + 1), Some(TyTok::Punct("(")) | Some(TyTok::Punct("<")));
        if ctor {
            self.i += 1;
        }
        if self.at("(") || self.at("<") {
            if self.eat("<") && !self.type_params() {
                return false;
            }
            return self.eat("(") && self.params(")") && (!self.eat(":") || self.ret());
        }
        self.i = save;
        // modifiers: `readonly`, `+readonly`, `-readonly`, `get`/`set` accessors
        if (self.at("-") || self.at("+")) && matches!(self.t.get(self.i + 1), Some(TyTok::Word(w)) if w == "readonly") {
            self.i += 1;
        }
        if self.at_word("readonly") && !matches!(self.t.get(self.i + 1), Some(TyTok::Punct(":")) | Some(TyTok::Punct("?")) | Some(TyTok::Punct("(")) | Some(TyTok::Punct(",")) | Some(TyTok::Punct(";")) | Some(TyTok::Punct("}"))) {
            self.i += 1;
        }
        if (self.at_word("get") || self.at_word("set")) && matches!(self.t.get(self.i + 1), Some(TyTok::Word(_)) | Some(TyTok::Lit(_)) | Some(TyTok::Punct("["))) {
            self.i += 1;
        }
        if self.eat("[") {
            // an index signature `[k: string]: T`, a mapped type `[K in T as U]-?: V`, or a computed name `[Symbol.iterator]`
            let save = self.i;
            if self.name() && self.eat(":") {
                if !(self.ty() && self.eat("]")) {
                    return false;
                }
            } else {
                self.i = save;
                if self.name() && self.eat_word("in") {
                    if !self.ty() {
                        return false;
                    }
                    if self.eat_word("as") && !self.ty() {
                        return false;
                    }
                    if !self.eat("]") {
                        return false;
                    }
                } else {
                    self.i = save;
                    if !self.name() {
                        return false;
                    }
                    while self.eat(".") {
                        if !self.name() {
                            return false;
                        }
                    }
                    if !self.eat("]") {
                        return false;
                    }
                }
            }
        } else if !self.prop_name() {
            return false;
        }
        let _ = self.eat("?") || self.eat("-?") || self.eat("+?");
        if self.at("(") || self.at("<") {
            // a method
            if self.eat("<") && !self.type_params() {
                return false;
            }
            return self.eat("(") && self.params(")") && (!self.eat(":") || self.ret());
        }
        if self.eat(":") {
            return self.ty();
        }
        // a member with no type is `any` in a declaration but not in an object type literal
        false
    }
}
/// 07 §3: whether `text` holds a name that is no value's: then `f<text>(…)` is no comparison of values, and is a call. A
/// list whose every name is bound in the module (`a<b>(c)`, `f(a<b, c>(d))`), or that has none (`a<1>(c)`), is compared.
/// Field and parameter names are not mentions, nor is a string literal (masked, `___`).
fn names_type(text: &str, values: &std::collections::HashSet<String>) -> bool {
    let t = masked_strings(text);
    let own: Vec<&str> = UNTYPED_ARROW.captures_iter(&t).flat_map(|m| m.get(1).unwrap().as_str().split(',').map(|x| x.js_trim())).collect();
    let b = t.as_bytes();
    let word = |x: u8| x.is_ascii_alphanumeric() || x == b'_' || x == b'$';
    let mut i = 0;
    while i < b.len() {
        if !word(b[i]) {
            i += 1;
            continue;
        }
        let at = i;
        while i < b.len() && word(b[i]) {
            i += 1;
        }
        let w = &t[at..i];
        let after = t[i..].js_trim_start();
        let field = after.strip_prefix('?').map(str::trim_start).unwrap_or(after).starts_with(':');
        let dollar = w.len() > 1 && w.starts_with('$') && w[1..].bytes().all(|x| x.is_ascii_digit());
        if !b[at].is_ascii_digit() && !field && !dollar && w.bytes().any(|x| x != b'_') && !t[..at].js_trim_end().ends_with('.') && !own.contains(&w) && !values.contains(w) {
            return true;
        }
    }
    false
}
fn type_args_at(s: &str) -> Option<(String, usize)> {
    let b = s.as_bytes();
    if b.first() != Some(&b'<') {
        return None;
    }
    let mut depth = 0i64;
    let mut j = 0;
    while j < b.len() {
        let ch = b[j];
        if ch == b'"' || ch == b'\'' || ch == b'`' {
            // R4: a string type argument is skipped whole (`f<"}">(x)`)
            j = quoted_end(b, j, false, &mut vec![])?;
            continue;
        }
        if b[j..].starts_with(b"//") || b[j..].starts_with(b"/*") {
            j = token_end(s, j);
            continue;
        }
        if b"<([{".contains(&ch) {
            depth += 1;
        } else if b")]}".contains(&ch) || (ch == b'>' && (j == 0 || b[j - 1] != b'=')) {
            depth -= 1;
            if depth == 0 {
                let text = s[1..j].js_trim();
                return if ch == b'>' && b.get(j + 1) == Some(&b'(') && looks_like_types(text) { Some((text.to_string(), j + 1)) } else { None };
            }
        }
        j += 1;
    }
    None
}
/// MO-11t: `View`, `View | undefined`, `string | View` — a prop that takes a view where the library reads it. A function
/// giving one is a render prop (MO-11k), and a union with a function in it is not read as either.
pub fn is_view_type(t: &str) -> bool {
    let alts = split_top(t, "|");
    alts.iter().any(|a| js_trim(a) == "View") && !alts.iter().any(|a| a.contains("=>") || is_component_type(a))
}
/// MO-11c (2026-11-24): a type that holds a `Component` inside a record or an array, read from its text — a record's
/// field, an array's element, the last argument of `Array<…>`, `Record<K, …>`, `Partial<…>`, `Readonly<…>`, `Required<…>`.
/// A function type holds none, and a `Component` itself is MO-11c's own case. `ref/src/parse.ts` `holdsComponent`.
pub fn holds_component(t: &str, inside: bool, depth: usize) -> bool {
    let t = js_trim(t);
    let t = t.strip_prefix("readonly").filter(|r| r.starts_with(js_ws)).map(js_trim).unwrap_or(t);
    if t.is_empty() || depth > 8 {
        return false;
    }
    let alts = split_top(t, "|");
    if alts.len() > 1 {
        return alts.iter().any(|a| holds_component(a, inside, depth + 1));
    }
    let parts = split_top(t, "&");
    if parts.len() > 1 {
        return parts.iter().any(|a| holds_component(a, inside, depth + 1));
    }
    if is_fn_type(t) {
        return false;
    }
    if is_component_type(t) {
        return inside;
    }
    if let Some(el) = t.strip_suffix("[]") {
        return holds_component(el, true, depth + 1);
    }
    if t.starts_with('[') && t.ends_with(']') {
        return split_top(&t[1..t.len() - 1], ",").iter().any(|x| holds_component(x, true, depth + 1));
    }
    if t.starts_with('{') && t.ends_with('}') && t.len() >= 2 {
        return split_top(&t[1..t.len() - 1], ",;\n").iter().any(|f| f.find(':').is_some_and(|i| holds_component(&f[i + 1..], true, depth + 1)));
    }
    for w in ["Array", "ReadonlyArray", "Record", "Partial", "Readonly", "Required"] {
        if let Some(r) = t.strip_prefix(w).map(str::trim_start).and_then(|r| r.strip_prefix('<')) {
            if let Some(inner) = r.strip_suffix('>') {
                let args = split_top(inner, ",");
                return args.last().is_some_and(|a| holds_component(a, true, depth + 1));
            }
            return false;
        }
    }
    false
}
fn is_component_type(t: &str) -> bool {
    // MO-11c: `string | Component` (a polymorphic `as`), `Component | undefined`
    let alts = split_top(t, "|");
    if alts.len() > 1 {
        return alts.iter().any(|a| is_component_type(a));
    }
    // MO-11m: `Component & { paths: … }`, a component with properties
    let parts = split_top(t, "&");
    if parts.len() > 1 {
        return is_component_type(&parts[0]);
    }
    match t.strip_prefix("Component") {
        Some(r) => {
            let r = r.js_trim_start();
            if r.is_empty() {
                return true;
            }
            if !r.starts_with('<') {
                return false;
            }
            // the `>` that closes the first `<` ends the type
            let b = r.as_bytes();
            let mut depth = 0;
            for i in 0..b.len() {
                if b[i] == b'<' {
                    depth += 1;
                } else if b[i] == b'>' && (i == 0 || b[i - 1] != b'=') {
                    depth -= 1;
                    if depth == 0 {
                        return i == b.len() - 1;
                    }
                }
            }
            false
        }
        None => false,
    }
}
/// MO-8o: a component's props — a type the library declares, then the record of the fields that carry words (`props:
/// Kit.SelectProps<Option> & { onChange?: handler (v: Option) => void }`), or the record alone. MO-8x: props that are an
/// alias of the file are read as its text is written in their place.
fn props_of(c: &mut Cursor, al: &Aliases, props: &mut Vec<JsProp>) -> R<Option<String>> {
    let mut pt = None;
    if !c.starts_with("{") || !closes_props(c.src, c.i) {
        let t = props_type_of(c)?;
        let x = expanded(c, al, t.clone())?;
        if x != t && c.peek() == ')' {
            let src = format!("{x})");
            let mut s = Cursor::new(&src);
            s.rows = true;
            return props_of(&mut s, al, props).or_else(|e| c.fail(&format!("the props, as the file's types write them out: {}", e.0)));
        }
        pt = Some(x);
    }
    if c.eat("{") {
        prop_fields(c, al, props)?;
    }
    Ok(pt)
}
/// MO-11a: the fields of a component's props record, after its `{`.
fn prop_fields(c: &mut Cursor, al: &Aliases, props: &mut Vec<JsProp>) -> R<()> {
    loop {
        c.ws(true);
        if c.eat("}") {
            break;
        }
        // MO-10b: TypeScript's `readonly` is a modifier of the field, not its name (`readonly id?: string`); a prop
        // may be named `readonly` (an input's)
        let at = c.i;
        if c.keyword("readonly") {
            c.ws(false);
            if c.starts_with("?") || c.starts_with(":") {
                c.i = at;
            }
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
                depth += nests(c.src, c.i) as i32;
                c.i = token_end(c.src, c.i);
            }
            let t = js_trim(&c.src[t0..c.i]);
            ty = if t.is_empty() { None } else { Some(expanded(c, al, t.to_string())?) };
        }
        // MO-11o, withdrawn (MO-8r, 2026-11-23): `router: renders any`
        if ty.as_deref().is_some_and(|t| t.strip_prefix("renders").is_some_and(|r| r.starts_with(js_ws))) {
            return c.fail(gone("renders(later)"));
        }
        if ty.as_deref().is_some_and(tracked_word) {
            return c.fail(gone("tracked"));
        }
        // MO-10g: `valueChange: handler (v: number) => void` — called later, outside any computation: a handler
        let mut handler = false;
        if let Some(t) = ty.clone() {
            if let Some(rest) = t.strip_prefix("handler ") {
                handler = true;
                let rest = js_trim(rest);
                if !is_fn_type(rest) {
                    return c.fail(&format!("`handler` on prop {}: it goes before a function type, one the library calls later, outside any computation (MO-10g)", fname));
                }
                ty = Some(rest.to_string());
            }
        }
        // MO-10g (2026-11-29): `format: pure (v: number) => string` — called while the library computes (a render, a memo)
        let mut pure_word = false;
        if let Some(t) = ty.clone() {
            if let Some(rest) = t.strip_prefix("pure").filter(|r| !handler && r.starts_with(js_ws)) {
                pure_word = true;
                let rest = js_trim(rest);
                if !is_fn_type(rest) {
                    return c.fail(&format!("`pure` on prop {}: it goes before a function type, one the library calls while it computes — a render, a memo — so a closure given there only computes (MO-10g)", fname));
                }
                ty = Some(rest.to_string());
            }
        }
        if ty.as_deref().is_some_and(pure_misplaced) {
            return c.fail(&format!("`pure` on prop {}: it goes first, before the prop's function type (MO-10g)", fname));
        }
        let component = ty.as_deref().is_some_and(is_component_type);
        let render = ty.as_deref().is_some_and(|t| RENDER_TYPE.is_match(t));
        let callback = handler && !render && !component && ty.as_deref().is_some_and(is_fn_type);
        let pure = !callback && !render && !component && ty.as_deref().is_some_and(is_fn_type);
        let view = fname != "children" && ty.as_deref().is_some_and(is_view_type);
        let components = ty.as_deref().is_some_and(|t| holds_component(t, false, 0));
        let pure_word = pure && pure_word;
        props.push(JsProp { name: fname, optional, ty, catches, component, components, render, callback, pure, pure_word, view });
        // a newline separates fields too, as in TypeScript
        c.ws(false);
        if !c.eat(";") && !c.eat(",") && c.peek() != '\n' {
            c.ws(true);
            c.expect("}")?;
            break;
        }
    }
    Ok(())
}
/// MO-11a: `component A(props: { href: string; children?: View }) fails(…) shape(…)`.
fn parse_js_component(c: &mut Cursor, row0: usize, al: &Aliases) -> R<JsDecl> {
    c.ws(true);
    let mut name = c.ident_or("component name")?;
    while c.peek() == '.' {
        // MO-11q: a member component, `component Dialog.Root(…)`
        c.i += 1;
        name.push('.');
        name.push_str(&c.ident_or("a member component's name: `component Dialog.Root(…)`")?);
    }
    c.ws(true);
    let tparams = type_params(c); // MO-8d: `component Select<Option, G = never>(…)`, TypeScript's, for TY
    c.type_scope = tparams.as_deref().map(|t| alias_params(t).into_iter().map(|p| p.0).collect()).unwrap_or_default();
    c.ws(true);
    c.expect("(")?;
    c.ws(true);
    let mut props = vec![];
    let mut props_type = None;
    if !c.starts_with(")") {
        if c.ident().as_deref() != Some("props") {
            return c.fail("a component's props: `(props: { … })`");
        }
        c.ws(true);
        c.expect(":")?;
        c.ws(true);
        props_type = props_of(c, al, &mut props)?;
        c.ws(true);
    }
    c.expect(")")?;
    let mut fails = vec![];
    let mut content = None;
    let (mut uses, mut provides) = (vec![], vec![]);
    loop {
        c.ws(false);
        if c.keyword("outlet") {
            // MO-11p, withdrawn (MO-8r, 2026-11-23)
            return c.fail(gone("outlet"));
        }
        for (w, why) in GONE_WORDS.iter().copied() {
            if c.keyword(w) {
                return c.fail(why);
            }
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
            match crate::signature::content_shape_of(Some(&t), false) {
                Ok(sh) => content = Some(sh),
                Err(e) => return c.fail(&e),
            }
            continue;
        }
        break;
    }
    Ok(JsDecl::Comp { name, span: Span::new(row0, c.i), props, fails, content, uses, provides, tparams, props_type })
}
/// Whether the record that opens at `j` closes a component's props: its `}` is followed by the `)` of the parameter.
fn closes_props(src: &str, j: usize) -> bool {
    closes(src, j).is_some_and(|k| src[k..].js_trim_start().starts_with(')'))
}
/// MO-8o: a component's props as a type the library declares, `props: Kit.SelectProps<Option>`, with the fields that carry
/// words in a record after it, `… & { onChange?: handler (v: Option) => void }`: the type's text, TypeScript's (the checker
/// reads none of it), up to the `&` before a record that closes the props, or to the `)` that does. The cursor is left on
/// that record's `{`, or on the `)`.
fn props_type_of(c: &mut Cursor) -> R<String> {
    let t0 = c.i;
    let b = c.src.as_bytes();
    let mut depth = 0i32;
    while !c.eof() {
        let ch = c.peek();
        let mut end = None;
        if depth == 0 && ch == ')' {
            end = Some((c.i, c.i));
        } else if depth == 0 && ch == '&' {
            let mut j = c.i + 1;
            while j < b.len() && b[j].is_ascii_whitespace() {
                j += 1;
            }
            if j < b.len() && b[j] == b'{' && closes_props(c.src, j) {
                end = Some((c.i, j));
            }
        }
        if let Some((end, to)) = end {
            let t = js_trim(&c.src[t0..end]).to_string();
            if t.is_empty() {
                return c.fail("a component's props: `(props: { … })`, or a type and the fields that carry words, `(props: Kit.Props & { … })`");
            }
            c.i = to;
            return Ok(t);
        }
        depth += nests(c.src, c.i) as i32;
        c.i = token_end(c.src, c.i);
    }
    c.fail("a component's props: the `)` that closes them")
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
pub fn parse_declarations(src: &str) -> R<Vec<JsDecl>> {
    // a declaration file's rows are its text's alone, and a program's modules import the same few: a text that parsed is
    // not parsed again by this thread (an editor, rx-tsc: one request a module, each loading the same declarations) —
    // kept by the whole text, so no change of a file is missed; at most `KEPT` bytes of text, then none
    const KEPT: usize = 16 << 20;
    thread_local!(static ROWS: std::cell::RefCell<(std::collections::HashMap<String, Vec<JsDecl>>, usize)> = Default::default());
    if let Some(ds) = ROWS.with(|c| c.borrow().0.get(src).cloned()) {
        return Ok(ds);
    }
    let ds = parse_declaration_rows(src)?.0;
    ROWS.with(|c| {
        let mut c = c.borrow_mut();
        if c.1 + src.len() > KEPT {
            *c = Default::default();
        }
        c.1 += src.len();
        c.0.insert(src.to_string(), ds.clone());
    });
    Ok(ds)
}

// ---- MO-8x (2026-11-28): the file's own type aliases, followed wherever a row's type is read ----------------------------
// An `export type N<P = D> = body` of a declaration file is a shorter spelling of its body: every row's type text is read
// with each reference to one written out in its place (its type arguments put in for its parameters), before any reader
// sees it — prop kinds, fields, function types and the words before them, result parts, primitives, lists, disposers. A
// row that names an alias reads as the row that writes it out does. `ref/src/parse.ts` `collectAliases`, `expandAliases`.

/// An alias of the file: its type parameters, each with its default, and its body (TypeScript's text).
#[derive(Debug, Clone)]
pub struct Alias {
    pub params: Vec<(String, Option<String>)>,
    pub body: String,
}
#[derive(Debug, Clone, Default)]
pub struct Aliases(pub std::collections::HashMap<String, Alias>);
/// How long an expanded type may grow: aliases that double at each step are refused, not followed until memory runs out.
const ALIAS_LIMIT: usize = 1 << 20;
// a word of a row, in an alias's body: the row's, said where a row names the alias
re!(ALIAS_WORD, r#"(?:^|[^A-Za-z0-9_$.])(?:(?:handler|draft|ref|io|pending)\s+[A-Za-z_$({\["'`]|(?:fails|catches)\([^()]*\)\s*[A-Za-z_$({\["'`])"#); // a word only as a row reads it, `fails(A) T`: not a method, `{ fails(): number }`
fn word_byte(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_' || b == b'$'
}
/// The token before a place in a type's text (it ends `before`): "" at the start, `=>`, a word, or one character.
fn token_before(before: &str) -> &str {
    let t = before.js_trim_end();
    if t.is_empty() {
        return "";
    }
    if t.ends_with("=>") {
        return "=>";
    }
    let b = t.as_bytes();
    let mut k = b.len();
    while k > 0 && word_byte(b[k - 1]) {
        k -= 1;
    }
    if k < b.len() {
        &t[k..]
    } else {
        &t[t.len() - 1..]
    }
}
/// The token a place in a type's text is followed by (`after` starts there): "" at the end, `=>`, a word, or one character.
fn token_after(after: &str) -> &str {
    let t = after.js_trim_start();
    if t.is_empty() {
        return "";
    }
    if t.starts_with("=>") {
        return "=>";
    }
    let b = t.as_bytes();
    let mut k = 0;
    while k < b.len() && word_byte(b[k]) {
        k += 1;
    }
    if k > 0 {
        &t[..k]
    } else {
        &t[..t.chars().next().map_or(1, char::len_utf8)]
    }
}
/// What binds a type's text at its top: a function type, a conditional, a union, an intersection, a prefix operator
/// (`keyof T`), or nothing (a name, a record, a tuple, a literal, `T[]`): how it is put where a reference stood.
#[derive(PartialEq)]
enum Binds {
    Fn,
    Cond,
    Union,
    Inter,
    Prefix,
    Atom,
}
fn binds(t: &str) -> Binds {
    let t = t.js_trim();
    let b = t.as_bytes();
    let (mut i, mut depth) = (0usize, 0i64);
    let (mut arrow, mut cond, mut union, mut inter) = (false, false, false, false);
    while i < b.len() {
        if depth == 0 {
            if t[i..].starts_with("=>") {
                arrow = true;
            } else if b[i] == b'|' {
                union = true;
            } else if b[i] == b'&' {
                inter = true;
            } else if b[i] == b'?' {
                cond = true;
            } else if word_byte(b[i]) && (i == 0 || !word_byte(b[i - 1])) {
                let mut j = i;
                while j < b.len() && word_byte(b[j]) {
                    j += 1;
                }
                if &t[i..j] == "extends" {
                    cond = true;
                }
                i = j;
                continue;
            }
        }
        depth += nests(t, i);
        i = token_end(t, i);
    }
    let first = token_after(t);
    if arrow || first == "new" || first == "abstract" {
        Binds::Fn
    } else if cond {
        Binds::Cond
    } else if union {
        Binds::Union
    } else if inter {
        Binds::Inter
    } else if matches!(first, "keyof" | "typeof" | "unique" | "readonly" | "infer" | "asserts") {
        Binds::Prefix
    } else {
        Binds::Atom
    }
}
/// Whether `x`, put where a reference stood between `before` and `after`, is written in parentheses: only where it would
/// otherwise bind to what is around it. Alone in its place (a field's, a parameter's, a type argument's, after a word),
/// a union among a union's members, an intersection among an intersection's, it is written as it is.
fn needs_parens(x: &str, before: &str, after: &str) -> bool {
    let k = binds(x);
    if k == Binds::Atom {
        return false;
    }
    let (p, n) = (token_before(before), token_after(after));
    let open = matches!(p, "" | ":" | "," | "(" | "<" | "[" | "{" | ";" | "=" | "=>" | "handler" | "pure" | "io" | "ref" | "pending");
    let close = matches!(n, "" | "," | ";" | ")" | ">" | "]" | "}" | "=");
    if open && close {
        return false;
    }
    match k {
        Binds::Union => !((open || p == "|") && (close || n == "|")),
        Binds::Inter | Binds::Prefix => !((open || p == "|" || p == "&") && (close || n == "|" || n == "&")),
        _ => true,
    }
}
/// Whether a name at this place is no reference to a type: a field's or a parameter's name (`x:`, `x?:`), a method's
/// (`x(`), a member of a qualified name (`Kit.X`, `import("…").X`), or what `typeof` and `infer` take.
fn not_a_reference(before: &str, after: &str) -> bool {
    let b = before.js_trim_end();
    let a = after.js_trim_start();
    (b.ends_with('.') && !b.ends_with("...")) || matches!(token_before(before), "typeof" | "infer") || (a.starts_with(':') && !b.ends_with('?')) || a.starts_with("?:") || a.starts_with("?(") || a.starts_with('(')
}
/// Each name at a place it is a reference, as `put` has it (`None`: kept), given the name, the text before it, the text,
/// where the name ends, and whether it is deferred there: inside brackets, or in a conditional type's branch.
fn rewrite_names(t: &str, mut put: impl FnMut(&str, &str, &str, usize, bool) -> Result<Option<(String, usize)>, String>) -> Result<String, String> {
    let b = t.as_bytes();
    let (mut out, mut i, mut kept, mut depth, mut branch) = (String::new(), 0usize, 0usize, 0i64, false);
    while i < b.len() {
        if !(b[i].is_ascii_alphabetic() || b[i] == b'_' || b[i] == b'$') || (i > 0 && word_byte(b[i - 1])) {
            branch |= depth == 0 && b[i] == b'?';
            depth += nests(t, i);
            i = token_end(t, i);
            continue;
        }
        let mut j = i;
        while j < b.len() && word_byte(b[j]) {
            j += 1;
        }
        if !not_a_reference(&t[..i], &t[j..]) {
            if let Some((x, end)) = put(&t[i..j], &t[..i], t, j, depth > 0 || branch)? {
                out.push_str(&t[kept..i]);
                out.push_str(&x);
                if out.len() > ALIAS_LIMIT {
                    return Err("it expands past 1 MB (MO-8x)".to_string());
                }
                kept = end;
                i = end;
                continue;
            }
        }
        i = j;
    }
    out.push_str(&t[kept..]);
    Ok(out)
}
re!(INFER_NAME, r"\binfer\s+([A-Za-z_$][\w$]*)");
re!(MAPPED_KEY, r"\[\s*([A-Za-z_$][\w$]*)\s+in\b");
/// MO-8x (2026-11-28): the type names a type's text binds itself — a generic function's or method's `<T>(…)`, `infer U`, a
/// mapped type's `[K in …]` —, which are no alias's there, nor an alias's parameter. Read for the whole text: a name bound
/// anywhere in it is left as it is everywhere in it. `ref/src/parse.ts` `boundNames`.
fn bound_names(t: &str) -> std::collections::HashSet<String> {
    let mut out: std::collections::HashSet<String> = INFER_NAME.captures_iter(t).chain(MAPPED_KEY.captures_iter(t)).map(|m| m[1].to_string()).collect();
    // one pass: each `<` with the `>` that closes it, and what follows
    let (b, mut open, mut i) = (t.as_bytes(), Vec::new(), 0usize);
    while i < b.len() {
        let e = token_end(t, i);
        if b[i] == b'<' {
            open.push(i);
        } else if b[i] == b'>' {
            let o = open.pop();
            let mut k = e;
            while k < b.len() && matches!(b[k], b' ' | b'\t' | b'\r' | b'\n') {
                k += 1;
            }
            if let (Some(o), Some(b'(')) = (o, b.get(k)) {
                out.extend(alias_params(&t[o..e]).into_iter().map(|p| p.0));
            }
        }
        i = e;
    }
    out
}
/// `body` with each of its parameters given its value — not where the body binds the name itself.
fn put_params(body: &str, vals: &[(String, String)]) -> Result<String, String> {
    let own = bound_names(body);
    rewrite_names(body, |w, before, t, j, _| {
        if own.contains(w) {
            return Ok(None);
        }
        Ok(vals.iter().find(|(p, _)| p == w).map(|(_, v)| (if needs_parens(v, before, &t[j..]) { format!("({v})") } else { v.clone() }, j)))
    })
}
fn expand_in(t: &str, al: &Aliases, stack: &mut Vec<String>, scope: &std::collections::HashSet<String>) -> Result<String, String> {
    let own = bound_names(t);
    rewrite_names(t, |w, before, t, j, inside| {
        if own.contains(w) || scope.contains(w) {
            return Ok(None);
        }
        let Some(a) = al.0.get(w) else { return Ok(None) };
        let gap = t[j..].len() - t[j..].js_trim_start().len();
        let (args, end) = if t[j + gap..].starts_with('<') {
            let e = closes(t, j + gap).ok_or_else(|| format!("{w}<…: its type arguments are not closed (MO-8x)"))?;
            (Some(&t[j + gap + 1..e - 1]), e)
        } else {
            (None, j)
        };
        if t[end..].js_trim_start().starts_with('(') {
            return Ok(None); // a method's name
        }
        if stack.iter().any(|s| s == w) {
            // a reference to an alias being written out, inside a record, a list, a tuple, a function, a type argument or a
            // conditional type's branch (`children?: RouteDefinition[]`): what TypeScript defers — it stays its name
            if inside || token_after(&t[end..]) == "[" {
                return Ok(None);
            }
            return Err(format!("{} names itself: {} → {} with nothing between to defer it (a record's field, a list's element, a function's part, a type argument, a conditional's branch): written out, it has no end (MO-8x)", w, stack.join(" → "), w));
        }
        if stack.len() > 64 {
            return Err(format!("{w}: aliases nested deeper than 64 (MO-8x)"));
        }
        let given: Vec<String> = match args {
            Some(a) => {
                let inner: std::collections::HashSet<String> = scope.iter().chain(own.iter()).cloned().collect();
                split_top(a, ",").iter().map(|x| expand_in(js_trim(x), al, stack, &inner)).collect::<Result<_, _>>()?
            }
            None => vec![],
        };
        if given.len() > a.params.len() {
            return Err(format!("{} takes {} type argument{}, and is given {} (MO-8x)", w, a.params.len(), if a.params.len() == 1 { "" } else { "s" }, given.len()));
        }
        let mut vals: Vec<(String, String)> = vec![];
        for (k, (p, d)) in a.params.iter().enumerate() {
            let v = match (given.get(k), d) {
                (Some(g), _) => g.clone(),
                (None, Some(d)) => put_params(d, &vals)?,
                (None, None) => return Err(format!("{} is given {} type argument{}: its parameter {} has no default (MO-8x)", w, given.len(), if given.len() == 1 { "" } else { "s" }, p)),
            };
            vals.push((p.clone(), v));
        }
        let body = put_params(&a.body, &vals)?;
        stack.push(w.to_string());
        let x = expand_in(&body, al, stack, &std::collections::HashSet::new())?;
        stack.pop();
        Ok(Some((if needs_parens(&x, before, &t[end..]) { format!("({x})") } else { x }, end)))
    })
}
/// A row's type text with every reference to an alias of the file written out.
pub fn expand_aliases(t: &str, al: &Aliases, scope: &std::collections::HashSet<String>) -> Result<String, String> {
    if al.0.is_empty() {
        return Ok(t.to_string());
    }
    expand_in(t, al, &mut vec![], scope)
}
fn expanded(c: &Cursor, al: &Aliases, t: String) -> R<String> {
    if al.0.is_empty() {
        return Ok(t);
    }
    expand_aliases(&t, al, &c.type_scope).or_else(|e| c.fail(&e))
}
/// `<S = {}, const T extends X = Y>`: each parameter's name and its default.
fn alias_params(tp: &str) -> Vec<(String, Option<String>)> {
    let inner = tp.get(1..tp.len().saturating_sub(1)).unwrap_or("");
    split_top(inner, ",")
        .iter()
        .filter_map(|p| {
            let mut rest = js_trim(p);
            while let Some(r) = ["const ", "in ", "out "].iter().find_map(|m| rest.strip_prefix(m)) {
                rest = r.js_trim_start();
            }
            let b = rest.as_bytes();
            let mut k = 0;
            while k < b.len() && word_byte(b[k]) {
                k += 1;
            }
            if k == 0 {
                return None;
            }
            let (mut i, mut depth, mut def) = (k, 0i64, None);
            while i < b.len() {
                if depth == 0 && b[i] == b'=' && !rest[i..].starts_with("=>") {
                    def = Some(js_trim(&rest[i + 1..]).to_string());
                    break;
                }
                depth += nests(rest, i);
                i = token_end(rest, i);
            }
            Some((rest[..k].to_string(), def))
        })
        .collect()
}
/// The aliases a declaration file declares (`export type N<P> = body`, wherever in the file), each checked whole: a word in
/// its body, a cycle, a reference with the wrong number of type arguments is an error at its row, named or not.
pub fn collect_aliases(src: &str) -> R<Aliases> {
    let src = &*line_ends(src);
    let mut al = Aliases::default();
    let mut order: Vec<(String, usize)> = vec![];
    let mut c = Cursor::new(src);
    c.rows = true;
    let b = src.as_bytes();
    let (mut i, mut depth) = (0usize, 0i64);
    while i < b.len() {
        if depth == 0 && src[i..].starts_with("export") && (i == 0 || !word_byte(b[i - 1])) {
            c.i = i;
            if c.keyword("export") {
                c.ws(true);
                if c.keyword("type") {
                    c.ws(true);
                    if let Some(name) = c.ident() {
                        c.ws(true);
                        let tp = type_params(&mut c);
                        c.ws(true);
                        if c.eat("=") {
                            c.ws(true);
                            let body = parse_type(&mut c, false, true)?;
                            let end = c.i;
                            c.i = i;
                            if ALIAS_WORD.is_match(&masked_strings(&body)) {
                                return c.fail(&format!("type {name}: a word (`handler`, `draft`, `ref`, `io`, `pending`, `fails(…)`, `catches(…)`) is a row's, not an alias's — it is written where a row names the alias, `onChange?: handler {name}` (MO-8x)"));
                            }
                            if al.0.contains_key(&name) {
                                return c.fail(&format!("type {name} is declared twice (MO-8x)"));
                            }
                            al.0.insert(name.clone(), Alias { params: tp.as_deref().map(alias_params).unwrap_or_default(), body });
                            order.push((name, i));
                            i = end;
                            continue;
                        }
                    }
                }
            }
            i += "export".len();
            continue;
        }
        depth += nests(src, i);
        i = token_end(src, i);
    }
    for (name, at) in &order {
        if let Err(e) = expand_in(&al.0[name].body, &al, &mut vec![name.clone()], &al.0[name].params.iter().map(|p| p.0.clone()).collect()) {
            c.i = *at;
            return c.fail(&format!("type {name}: {e}"));
        }
    }
    Ok(al)
}
/// MO-8j: a declaration file's rows as the parser reads them — each declaration and the line its row starts on — for
/// strict declarations (TY-7), which hash rows by the parser, not by a text search.
pub fn parse_declaration_rows(src: &str) -> R<(Vec<JsDecl>, Vec<usize>)> {
    let src = &*line_ends(src);
    let mut c = Cursor::new(src);
    c.rows = true;
    let mut out = vec![];
    let mut starts = vec![];
    let mut fns: HashSet<String> = HashSet::new();
    let mut hosts: Vec<(String, String, usize)> = vec![]; // MO-11u: each `renders(H)` — the fn, H, and where the word's `(` is
    let mut members: Vec<(String, usize)> = vec![]; // MO-8t: each fn named as a method (`toaster.show`), and where its name ends
    let al = collect_aliases(src)?; // MO-8x
    loop {
        c.ws(true);
        if c.eof() {
            // MO-11u: H is a component this file declares — the place is said in the library's own rows, and named by no path
            for (f, h, at) in &hosts {
                if !out.iter().any(|d| matches!(d, JsDecl::Comp { name, .. } if name == h)) {
                    c.i = *at;
                    return c.fail(&format!("renders({h}) on fn {f}: this file declares no component {h} — the word names the component beneath which the library renders what the fn is given, declared here as `export component {h}(props: {{ … }})` (MO-11u)"));
                }
            }
            // MO-8t: a method's row is written beside its object's — a `const`, or a fn that has methods of its own
            for (f, at) in &members {
                let base = f.split('.').next().unwrap_or_default();
                if !out.iter().any(|d| matches!(d, JsDecl::Value { name, .. } | JsDecl::Fn { name, .. } if name == base)) {
                    c.i = *at;
                    return c.fail(&format!("fn {f}: this file declares no const or fn {base} — a method's row is written beside its object's, `export const {base}: …` (MO-8t)"));
                }
            }
            // MO-14: an import is read in a host declaration (the view it states) and nowhere else — in a JS module's
            // declaration it was dropped without a word, and the types it named were not found (2026-11-29)
            if !out.iter().any(|d| matches!(d, JsDecl::Host { .. })) {
                if let Some(JsDecl::Import { names, from, span, .. }) = out.iter().find(|d| matches!(d, JsDecl::Import { .. })) {
                    let n = names.first().map(|(n, _)| n.as_str()).unwrap_or("T");
                    let f = serde_json::to_string(from).unwrap_or_default();
                    c.i = span.start as usize;
                    return c.fail(&format!("import … from {f}: only a host declaration imports (its view's components, MO-14); here nothing reads the import and its names are no types — a type of another module is `export type {n} = import({f}).{n}`, or `import({f}).{n}` where it is used (09 MO-8x)"));
                }
            }
            return Ok((out, starts));
        }
        let (line, row0) = (c.line(), c.i);
        starts.push(line);
        // MO-14: a host declaration (`host.d.rx`) — the `.rx` components a JS host renders, imported as an `.rx` module
        // imports them, and the view it makes of them (`export default component … = <tree>`)
        if c.starts_with("import") && c.src[c.i + 6..].chars().next().is_some_and(|ch| js_ws(ch) || ch == '{') {
            let start = c.i;
            c.keyword("import");
            c.ws(true);
            let mut names = vec![];
            if !c.eat("{") {
                return c.fail("a host declaration imports the components the host renders by their names, `import { Layout, Person } from \"./pages.rx\"` (MO-14a)");
            }
            c.ws(true);
            while !c.starts_with("}") {
                let name = c.ident_or("import name")?;
                c.ws(true);
                let mut alias = name.clone();
                if c.keyword("as") {
                    c.ws(true);
                    alias = c.ident_or("alias")?;
                    c.ws(true);
                }
                names.push((name, alias));
                if !c.eat(",") {
                    break;
                }
                c.ws(true);
            }
            c.expect("}")?;
            c.ws(true);
            if !c.keyword("from") {
                return c.fail("from");
            }
            c.ws(true);
            let from = match parse_primary(&mut c)?.k {
                ExprKind::Lit(Lit::Str(m)) => m,
                _ => return c.fail("module path"),
            };
            // MO-14f: any other module is JavaScript — a component of the host's own, which an `.rx` component applies and
            // the host renders through
            if from.ends_with(".rx") && !(from.starts_with("./") || from.starts_with("../")) {
                return c.fail(&format!("import … from {}: a host declaration imports the `.rx` modules whose components the host renders by a relative path (MO-14a)", serde_json::to_string(&from).unwrap_or_default()));
            }
            out.push(JsDecl::Import { names, from, span: Span::new(start, c.i) });
            continue;
        }
        let row_start = c.i;
        if !c.keyword("export") {
            return c.fail("a declaration file declares exports: `export pure fn …`, `export fn …`, `export component …`, `export error …`, `export type …`");
        }
        c.ws(true);
        if c.keyword("default") {
            // MO-14b
            c.ws(true);
            if !c.keyword("component") {
                return c.fail("export default component … = <tree>: the view a JS host makes of the `.rx` components it renders (MO-14b)");
            }
            if out.iter().any(|d| matches!(d, JsDecl::Host { .. })) {
                return c.fail("a host declaration states one view: `export default component … = …` is written once (MO-14b)");
            }
            let mut provides: Vec<String> = vec![];
            let mut nests = None;
            loop {
                c.ws(false);
                if c.keyword("provides") {
                    c.ws(false);
                    provides.extend(context_names(&mut c)?);
                    continue;
                }
                if c.keyword("nests") {
                    c.ws(false);
                    c.expect("(")?;
                    c.ws(true);
                    let kids = c.ident_or("nests(children in component): a field of the record (MO-11i)")?;
                    c.ws(true);
                    if !c.keyword("in") {
                        return c.fail("nests(children in component) (MO-11i)");
                    }
                    c.ws(true);
                    let inside = c.ident_or("nests(children in component): the field that holds the component")?;
                    c.ws(true);
                    c.expect(")")?;
                    nests = Some((kids, inside));
                    continue;
                }
                break;
            }
            c.ws(false);
            if !c.eat("=") {
                return c.fail("export default component provides(…) nests(children in component) = <tree>: the words a factory's row has, then the records the host renders (MO-14b)");
            }
            c.ws(true);
            if c.peek() != '{' && c.peek() != '[' {
                return c.fail("the host's tree is a record or a list of records, `{ component: Layout, children: [{ component: Person }] }` (MO-14b)");
            }
            let tree_start = c.i;
            parse_primary(&mut c)?;
            out.push(JsDecl::Host { span: Span::new(row_start, c.i), provides, nests, tree: Span::new(tree_start, c.i) });
            continue;
        }
        if c.starts_with("type") || c.starts_with("interface") {
            let t0 = c.i;
            let _ = c.keyword("type") || c.keyword("interface");
            c.ws(true);
            let name = c.ident_or("type name")?;
            c.ws(true);
            type_params(&mut c);
            c.ws(true);
            if c.eat("=") {
                c.ws(true);
                parse_type(&mut c, false, true)?;
            } else if c.starts_with("{") {
                c.i = closes(c.src, c.i).unwrap_or(c.src.len());
            }
            out.push(JsDecl::Type { name, span: Span::new(row0, c.i), text: c.src[t0..c.i].to_string() });
            continue;
        }
        if c.keyword("error") {
            c.ws(true);
            let name = c.ident_or("error class name")?;
            c.ws(false);
            let mut fields = vec![];
            if c.eat("(") {
                let t0 = c.i;
                let shut = closes(c.src, t0 - 1);
                c.i = shut.unwrap_or(c.src.len());
                // SV-5a: an optional field keeps its `?` (`code?`): an instance may come without it
                fields = split_top(&c.src[t0..shut.map_or(c.i, |e| e - 1)], ",").iter().map(|f| f.split(':').next().unwrap_or("").chars().filter(|ch| !js_ws(*ch)).collect::<String>()).filter(|f| !f.is_empty() && f != "?").collect();
            }
            out.push(JsDecl::Error { name, span: Span::new(row0, c.i), fields });
            continue;
        }
        if c.keyword("const") {
            // MO-8g
            c.type_scope.clear();
            c.ws(true);
            let name = c.ident_or("const name")?;
            c.ws(false);
            let ty = if c.eat(":") {
                c.ws(true);
                let t = parse_type(&mut c, false, true)?;
                Some(expanded(&c, &al, t)?)
            } else {
                None
            };
            out.push(JsDecl::Value { name, span: Span::new(row0, c.i), ty, client: false });
            continue;
        }
        if c.keyword("context") {
            // MO-12a
            c.ws(true);
            let name = c.ident_or("context name")?;
            // MO-12e: `export context router from "@tanstack/solid-router"` — the context another module's declaration declares
            let save = c.i;
            c.ws(false);
            let mut from = None;
            if c.keyword("from") {
                c.ws(false);
                from = match parse_primary(&mut c)?.k {
                    ExprKind::Lit(Lit::Str(m)) => Some(m),
                    _ => return c.fail("export context c from \"<module>\": the module whose declaration declares the context (MO-12e)"),
                };
            } else {
                c.i = save;
            }
            out.push(JsDecl::Context { name, span: Span::new(row0, c.i), from, resolved: None });
            continue;
        }
        if c.keyword("component") {
            out.push(parse_js_component(&mut c, row0, &al)?);
            continue;
        }
        let side = if c.keyword("server") {
            Some(Side::Server)
        } else if c.keyword("client") {
            Some(Side::Client)
        } else {
            None
        };
        // 12 SF-5d (2026-12-02): `export client const window: Window` — a value only the browser has, whose every read is io
        if side == Some(Side::Client) && {
            c.ws(true);
            c.keyword("const")
        } {
            c.type_scope.clear();
            c.ws(true);
            let name = c.ident_or("const name")?;
            c.ws(false);
            let ty = if c.eat(":") {
                c.ws(true);
                let t = parse_type(&mut c, false, true)?;
                Some(expanded(&c, &al, t)?)
            } else {
                None
            };
            out.push(JsDecl::Value { name, span: Span::new(row0, c.i), ty, client: true });
            continue;
        }
        if side == Some(Side::Server) && {
            c.ws(true);
            c.rest().starts_with("const")
        } {
            return c.fail("a value's row has one side, `client` (12 SF-5d): a value only the server has is read in a `server fn` through a `server fn` row");
        }
        c.ws(true);
        let pure = c.keyword("pure");
        c.ws(true);
        // MO-15f (2026-12-01): `export reads fn f(…)` — a call that writes nothing and reads what may change (the clock, a stored
        // value, configuration): accepted where a call is made once, refused where an answer is kept (R-io-5). A word only before
        // `fn` or `class`, so `reads` stays a name
        let reads = !pure && reads_word(c.rest(), true) && c.keyword("reads");
        if reads {
            c.ws(true);
        }
        // SV-7a (2026-12-03): `export class C(…)` — a class's constructor, with a fn's words: `new C(…)` reads it as a call reads a fn's
        let is_fn = c.keyword("fn");
        let ctor = !is_fn && c.keyword("class");
        if !is_fn && !ctor {
            return c.fail("fn");
        }
        if ctor && side.is_some() {
            return c.fail("a class's row has no side: `server` and `client` are a fn's (12 SF-5) — `export class C(…)`");
        }
        c.ws(true);
        let mut name = c.ident_or(if ctor { "class name" } else { "fn name" })?;
        // MO-8t (2026-11-25): a method of a value this file declares — `export fn toaster.show(…)`, `export fn toast.success(…)`
        {
            let at = c.i;
            while c.peek() == '.' {
                c.i += 1;
                name.push('.');
                name.push_str(&c.ident_or("a method's name: `fn toaster.show(…)` (MO-8t)")?);
            }
            if name.matches('.').count() > 1 {
                return c.fail("a method is named by one step from the value this file declares: `fn toaster.show(…)` (MO-8t)");
            }
            if name.contains('.') {
                members.push((name.clone(), at));
            }
        }
        c.ws(true);
        let tparams = type_params(&mut c); // MO-8d: `fn f<const S extends string>(…)`, TypeScript's, for TY
        c.type_scope = tparams.as_deref().map(|t| alias_params(t).into_iter().map(|p| p.0).collect()).unwrap_or_default();
        c.ws(true);
        c.expect("(")?;
        c.ws(true);
        let mut params = vec![];
        let mut ptypes = vec![];
        let mut refs = vec![];
        let mut opts = vec![];
        let mut draft_args: Vec<usize> = vec![];
        while !c.starts_with(")") {
            let r = c.keyword("ref"); // MO-10a: a ref parameter takes an accessor
            if r {
                c.ws(true);
            }
            refs.push(r);
            // MO-10i (2026-11-22): `draft list: T[]` — a parameter the fn changes in place, now, and does not keep: a draft
            // is given to it as it is (a parameter named draft stays a name)
            if !r {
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
            let rest = !r && c.eat("..."); // MO-8h: a rest parameter, `...items: T[]`
            let n = c.ident_or("param")?;
            params.push(if rest { format!("...{}", n) } else { n });
            c.ws(false);
            opts.push(c.eat("?")); // MO-8e: a caller may leave it out
            c.ws(false);
            ptypes.push(if c.peek() == ':' {
                c.bump();
                c.ws(true);
                let t = parse_type(&mut c, false, true)?;
                Some(expanded(&c, &al, t)?)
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
        if (pure || reads) && !draft_args.is_empty() {
            return c.fail(&format!("{}: a fn that changes what it is given (`draft {}`) is not `{}` (MO-10i{})", name, params[draft_args[0]], if pure { "pure" } else { "reads" }, if reads { ", MO-15f: a `reads` call writes nothing" } else { "" }));
        }
        let save = c.i;
        c.ws(false);
        let mut ret = None;
        let mut ret_io: Option<String> = None;
        let mut shape = None;
        let mut held = vec![];
        let mut waits = None;
        if c.peek() == ':' {
            c.bump();
            c.ws(true);
            let line0 = c.rest().split('\n').next().unwrap_or("").to_string();
            let t = code_of(&line0).to_string(); // words in a `// comment` are not rows
            let m = masked(&t); // nor words in a string literal or inside brackets (`: "renders"`, `: { renders: boolean }`)
            let r1 = REJECTS.find(&m).map(|x| x.end() - "rejects(".len());
            let r2 = INSTANTIATES.captures(&m).map(|x| x.get(1).unwrap().end());
            let r3 = CTX_WORD.captures(&m).map(|x| x.get(2).unwrap().start()); // MO-12
            let r4 = GONE_WORD.captures(&m).map(|x| x.get(1).unwrap().start());
            let r = [r1, r2, r3, r4].into_iter().flatten().min();
            let head = match r {
                Some(at) => &t[..at],
                None => &t[..],
            };
            if OLD_HOLDS.is_match(head) {
                return c.fail(gone("holds"));
            }
            let head = expanded(&c, &al, js_trim(head).to_string())?; // MO-8x
            // MO-10l: `pending` and `fails(…)` before a `ref` part; MO-10m: before a field of the result's record; anywhere
            // else in the result they are refused by name
            let Some(w) = type_words(&head, Words::Result) else { return c.fail(gone("pending")) };
            held = w.held;
            waits = w.whole;
            if !w.parts.is_empty() {
                shape = Some(shape_of(&w.parts)); // MO-10b: `ref T` is an accessor, read as T
            }
            ret_io = w.marked;
            ret = if w.text.is_empty() { None } else { Some(w.text) };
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
        let (mut written, mut uses, mut provides, mut nests) = (false, vec![], vec![], None);
        let mut renders: Option<String> = None;
        loop {
            // MO-12b: `instantiates`, `uses(…)`, `provides(…)`, in any order
            c.ws(false);
            if c.keyword("instantiates") {
                written = true;
                continue;
            }
            for (w, why) in GONE_WORDS.iter().copied() {
                if c.keyword(w) {
                    return c.fail(why);
                }
            }
            // MO-11r: the placement vocabulary is `nests(children in component)` on a factory, and no word (MO-11s). The
            // rest is withdrawn (MO-8r), each refused by name with what is written instead
            if c.keyword("carries") {
                return c.fail(gone("renders(later)"));
            }
            if c.keyword("under") {
                return c.fail(gone("nests(under)"));
            }
            if c.keyword("renders") {
                c.ws(false);
                if c.peek() != '(' {
                    // MO-11l, withdrawn (MO-8r, 2026-11-23): "here, where its result is bound"
                    return c.fail(gone("renders"));
                }
                let paren = c.i;
                c.i += 1;
                c.ws(true);
                if c.keyword("root") {
                    return c.fail(gone("renders(root)"));
                }
                if c.keyword("later") {
                    // MO-11o, withdrawn (MO-8r, 2026-11-23): "later, where a prop declared `renders` renders the result"
                    return c.fail(gone("renders(later)"));
                }
                // MO-11u (2026-11-24): `renders(H)` — the components the fn is given are rendered later, beneath an
                // application of H, a component this file declares
                let mut h = match c.ident() {
                    Some(h) if h.starts_with(|ch: char| ch.is_ascii_uppercase()) => h,
                    _ => return c.fail(RENDERS_HOST),
                };
                while c.peek() == '.' {
                    c.i += 1;
                    match c.ident() {
                        Some(m) => { h.push('.'); h.push_str(&m); }
                        None => return c.fail(RENDERS_HOST),
                    }
                }
                c.ws(true);
                if !c.eat(")") {
                    return c.fail(RENDERS_HOST);
                }
                if renders.is_some() {
                    return c.fail(&format!("fn {} says `renders(…)` twice: the components it is given are rendered beneath one component (MO-11u)", name));
                }
                hosts.push((name.clone(), h.clone(), paren));
                renders = Some(h);
                continue;
            }
            if c.keyword("calls") {
                // W2 (2026-11-26): a printed signature's mark, derived from an .rx fn's body (MO-9b) — no word of a JS declaration
                return c.fail(&format!("`calls(…)` on fn {name}: it is printed in an .rx module's signature, read off the fn's body (MO-9b), and is no word a JavaScript declaration says — a JS fn that runs a function it is given is declared without `pure` (MO-8j)"));
            }
            if c.keyword("uses") {
                c.ws(false);
                uses.extend(context_names(&mut c)?);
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
                let first = c.ident_or("nests(children in component): a field of the record (MO-11i)")?;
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
                    // MO-11p, withdrawn (MO-8r, 2026-11-23): a parent link
                    return c.fail(gone("nests(under)"));
                }
                return c.fail("nests(children in component) (MO-11i)");
            }
            break;
        }
        // MO-10i (2026-11-22): a result with a function part that hands out drafts is state the call made: a primitive
        let makes_drafts = !draft_parts(ret.as_deref()).is_empty();
        let instantiates = written || refs.iter().any(|x| *x) || shape.as_ref().is_some_and(|s| s.has_ref() || *s == Shape::Comp) || !uses.is_empty() || !held.is_empty() || makes_drafts || (pure && renders.is_some()); // MO-11u: a `pure` fn that keeps the components it is given, for H to render, made something to keep them in // MO-10a; MO-11f: a component handed back; MO-12b: a context read needs the caller's owner
        if nests.is_some() && shape != Some(Shape::Comp) {
            return c.fail(&format!("nests(…) on fn {}: only a fn that hands back a Component renders what it is given (MO-11i)", name));
        }
        if !provides.is_empty() && shape != Some(Shape::Comp) {
            return c.fail(&format!("provides(…) on fn {}: only a fn that hands back a Component provides a context, to what it renders (MO-12c)", name));
        }
        if let Some(h) = &renders {
            if shape == Some(Shape::Comp) {
                return c.fail(&format!("renders({h}) on fn {name}: a fn that hands back a Component renders what it is given inside the component it makes (MO-11f) — leave the word out"));
            }
        }
        let shape = shape.unwrap_or(Shape::Part(Part::Value));
        for t in ptypes.iter().flatten().chain(ret.iter()) {
            if tracked_word(t) {
                return c.fail(gone("tracked"));
            }
        }
        // C-3 (2026-12-01, the sixth review's N6-1): `listener(target)` / `listener(target, type)` before a callback
        // parameter's function type — `handler`, on the condition that what `target` is given is one of the platform's
        // EventTargets (rx-declare writes it where the only proof is the parameter's addEventListener)
        let mut listens: Vec<Listens> = vec![];
        for i in 0..ptypes.len() {
            let Some(t) = ptypes[i].clone() else { continue };
            let at = |n: &str| params.iter().position(|p| p.trim_start_matches("...") == n);
            // the parameter's own function type, or a field's of a record it is
            let mut sites: Vec<(Option<String>, String)> = vec![(None, t.clone())];
            if t.starts_with('{') && t.ends_with('}') && t.len() >= 2 {
                for f in crate::parse::members(&t[1..t.len() - 1]) {
                    if let Some(c) = f.find(':') {
                        sites.push((Some(field_name(&f[..c])), js_trim(&f[c + 1..]).to_string()));
                    }
                }
            }
            let mut text = t.clone();
            for (field, ft) in sites {
                let Some(m) = LISTENER_WORD.captures(&ft) else { continue };
                let whole = m.get(0).unwrap().as_str();
                let rest = &ft[whole.len()..];
                let (on, ty) = (m.get(1).unwrap().as_str(), m.get(2).map(|x| x.as_str()));
                let Some(j) = at(on).filter(|j| *j != i) else {
                    return c.fail(&format!("`listener({on})` on fn {name}: {on} names no other parameter of the fn — it names the parameter whose argument the listener is added to (C-3)"));
                };
                let k = match ty {
                    Some(n) => match at(n).filter(|k| *k != i && *k != j) {
                        Some(k) => Some(k),
                        None => return c.fail(&format!("`listener({on}, {n})` on fn {name}: {n} names no other parameter of the fn — it names the parameter that says the event's type (C-3)")),
                    },
                    None => None,
                };
                if !rest.starts_with('(') {
                    return c.fail(&format!("`listener({on})` on fn {name}: it goes before a function type, the listener's (C-3)"));
                }
                text = text.replacen(whole, "handler ", 1);
                listens.push((i, field, j, k));
            }
            ptypes[i] = Some(text);
        }
        for t in ptypes.iter().flatten().chain(ret.iter()) {
            if LISTENER_ANY.is_match(&masked_strings(t)) {
                return c.fail(&format!("`listener(…)` on fn {name}: it goes before the function type of a fn's parameter or of a field of a record parameter, `f: listener(target) (e: Event) => void` — not in a result or a deeper type (C-3)"));
            }
        }
        for t in ptypes.iter().flatten().chain(ret.iter()) {
            if handler_misplaced(t) {
                return c.fail(&format!("`handler` on fn {}: it goes before a function type, one the library calls later, outside any computation (MO-10g)", name));
            }
        }
        for t in ptypes.iter().flatten().chain(ret.iter()) {
            if pure_misplaced(t) {
                return c.fail(&format!("`pure` on fn {}: a fn's callback is a pure function already unless it says `handler` — `pure` before a function type is a JS component's prop's word (MO-10g)", name));
            }
        }
        if ptypes.iter().flatten().any(|t| pending_misplaced(t)) {
            return c.fail(&format!("`pending` and `fails(…)` on fn {}: they go before a `ref` part of the result, and say how it is read (MO-10l)", name));
        }
        let cbs = callbacks(&ptypes);
        // MO-10i: callbacks whose parameters are a library's drafts, by position; the word is the .d.rx's, not TypeScript's
        let drafts: Vec<(usize, Vec<usize>)> = ptypes.iter().enumerate().filter_map(|(i, t)| { let ds = draft_params(t.as_deref()); (!ds.is_empty()).then_some((i, ds)) }).collect();
        let part_drafts = draft_parts(ret.as_deref());
        // N7-3 (2026-12-02, the seventh review's b04): a field of an options record whose callback is given the library's
        // draft (`createWSStore(ws, { patch: handler (draft state: S, msg: T) => void })`), by parameter and field
        let field_drafts: Vec<(usize, String, Vec<usize>)> = ptypes
            .iter()
            .enumerate()
            .flat_map(|(i, t)| {
                let t = t.as_deref().map(|t| t.js_trim()).unwrap_or("");
                let fields = if t.len() >= 2 && t.starts_with('{') && t.ends_with('}') { crate::parse::members(&t[1..t.len() - 1]) } else { vec![] };
                fields
                    .into_iter()
                    .filter_map(|f| {
                        let c = f.find(':')?;
                        if f[..c].contains('(') {
                            return None;
                        }
                        let ds = draft_params(Some(f[c + 1..].js_trim()));
                        (!ds.is_empty()).then(|| (i, field_name(&f[..c]), ds))
                    })
                    .collect::<Vec<_>>()
            })
            .collect();
        let ptypes: Vec<Option<String>> = ptypes.into_iter().map(|t| t.map(|t| strip_handler(&strip_draft(&t)))).collect();
        let ret = ret.map(|t| strip_handler(&strip_draft(&t)));
        let makes = written || !uses.is_empty();
        // (MO-15f: why it is not `pure`, as rx-declare writes it on the line above, `//@ reads: …`)
        let reads_why = if reads { reads_why_above(c.src, row0) } else { None };
        let row = JsDecl::Fn { name, pure, reads, reads_why, params, rejects, span: Span::new(row0, c.i), side, ptypes, ret, ret_io, refs, shape, instantiates, makes, uses, provides, tparams, nests, held, cbs, listens, opts, waits, drafts, field_drafts, part_drafts, draft_args, renders, io_parts: vec![], ctor };
        // one row an export: a fn with several signatures (TypeScript's overloads) is declared by one of them, and the
        // library's own types say the rest (13 TY-4b)
        if !fns.insert(row.name().to_string()) {
            return c.fail(&format!("fn {} is declared again: an export has one row. A fn with several signatures is declared by one of them (its words are the fn's), and TypeScript reads the others from the library's own types (MO-8b)", row.name()));
        }
        out.push(row);
    }
}
/// 07 §3a: the escape at the cursor (a `\`) of a quoted string or a template, cooked as JavaScript's strict mode (an
/// ES module) cooks it, onto `out`; the cursor is left past it. What JavaScript refuses is refused, at the backslash: a
/// legacy octal escape (`\01`, `\7`), `\8` and `\9`, an `\x` or `\u` without its hex digits, a code point past
/// U+10FFFF — and a lone surrogate (`"\uD800"`), which no string of the compiler holds (a pair is one code point).
fn cook_escape(c: &mut Cursor, out: &mut String) -> R<()> {
    let at = c.i;
    c.bump();
    let bad = |c: &mut Cursor, msg: &str| -> R<()> {
        c.i = at;
        c.fail(&format!("{msg} (07 §3a)"))
    };
    let hex = |c: &mut Cursor, n: usize| -> Option<u32> {
        let t: String = c.rest().chars().take(n).collect();
        if t.len() != n || !t.chars().all(|d| d.is_ascii_hexdigit()) {
            return None;
        }
        c.i += n;
        Some(t.chars().fold(0u32, |v, d| v.saturating_mul(16).saturating_add(d.to_digit(16).unwrap_or(0))))
    };
    if c.eof() {
        return bad(c, "an escape: a character after the backslash");
    }
    let ch = c.peek();
    c.bump();
    let cooked = match ch {
        'n' => '\n',
        't' => '\t',
        'r' => '\r',
        'b' => '\u{8}',
        'f' => '\u{c}',
        'v' => '\u{b}',
        '0' if !c.peek().is_ascii_digit() => '\0',
        '0'..='9' => return bad(c, "an escape: `\\0` is the only digit escape — a character by its code is `\\xHH` or `\\u{…}`"),
        '\r' => {
            c.eat("\n");
            return Ok(());
        }
        '\n' | '\u{2028}' | '\u{2029}' => return Ok(()),
        'x' => match hex(c, 2).and_then(char::from_u32) {
            Some(x) => x,
            None => return bad(c, "an escape: `\\x` takes two hex digits"),
        },
        'u' => {
            let unit = |c: &mut Cursor| -> Option<u32> {
                if c.eat("{") {
                    let n = c.rest().chars().take_while(|d| d.is_ascii_hexdigit()).count();
                    let v = hex(c, n).filter(|_| n > 0)?;
                    (c.eat("}") && v <= 0x10FFFF).then_some(v)
                } else {
                    hex(c, 4)
                }
            };
            let Some(mut v) = unit(c) else { return bad(c, "an escape: `\\u` takes four hex digits, or a code point up to 10FFFF in braces") };
            if (0xD800..0xDC00).contains(&v) {
                let save = c.i;
                match c.eat("\\u").then(|| hex(c, 4)).flatten() {
                    Some(lo) if (0xDC00..0xE000).contains(&lo) => v = 0x10000 + ((v - 0xD800) << 10) + (lo - 0xDC00),
                    _ => c.i = save,
                }
            }
            match char::from_u32(v) {
                Some(x) => x,
                None => return bad(c, "an escape: a lone surrogate is no character — write the pair, or the code point in braces (`\\u{1F30D}`)"),
            }
        }
        x => x,
    };
    out.push(cooked);
    Ok(())
}
/// A declaration line without its `// comment` (not a `//` inside a string literal type).
/// `t` with every byte inside a string literal, or inside brackets (`()`, `[]`, `{}`, `<>`), replaced by `_`: the same
/// byte offsets, with only the row's top level left to search for row words.
fn masked(t: &str) -> String {
    let b = t.as_bytes();
    let mut out = b.to_vec();
    let (mut q, mut depth) = (0u8, 0i32);
    let mut i = 0;
    while i < b.len() {
        let ch = b[i];
        if q != 0 {
            out[i] = b'_';
            if ch == b'\\' && i + 1 < b.len() {
                out[i + 1] = b'_';
                i += 1;
            } else if ch == q {
                q = 0;
            }
        } else if ch == b'"' || ch == b'\'' || ch == b'`' {
            q = ch;
            out[i] = b'_';
        } else if matches!(ch, b'(' | b'[' | b'{' | b'<') {
            if depth > 0 {
                out[i] = b'_';
            }
            depth += 1;
        } else if matches!(ch, b')' | b']' | b'}') || (ch == b'>' && (i == 0 || b[i - 1] != b'=')) {
            depth = (depth - 1).max(0);
            if depth > 0 {
                out[i] = b'_';
            }
        } else if depth > 0 {
            out[i] = b'_';
        }
        i += 1;
    }
    String::from_utf8(out).unwrap_or_else(|_| t.to_string())
}

/// A type text with its string literals and its comments blanked, so a word inside one is not read as a row.
fn masked_strings(t: &str) -> String {
    let (mut out, mut i, mut kept) = (String::with_capacity(t.len()), 0, 0);
    while i < t.len() {
        let end = token_end(t, i);
        let blank = match t.as_bytes()[i] {
            b'"' | b'\'' | b'`' => "_",
            b'/' if end > i + 1 => " ",
            _ => "",
        };
        if !blank.is_empty() {
            out += &t[kept..i];
            out += &blank.repeat(end - i);
            kept = end;
        }
        i = end;
    }
    out + &t[kept..]
}
fn code_of(line: &str) -> &str {
    let b = line.as_bytes();
    let mut q = 0u8;
    let mut i = 0;
    while i < b.len() {
        let ch = b[i];
        if q != 0 {
            if ch == b'\\' {
                i += 1;
            } else if ch == q {
                q = 0;
            }
        } else if ch == b'"' || ch == b'\'' || ch == b'`' {
            q = ch;
        } else if ch == b'/' && b.get(i + 1) == Some(&b'/') {
            return &line[..i];
        }
        i += 1;
    }
    line
}
/// MO-10g: where a declared fn takes callbacks, by parameter: the whole parameter (`(true, [])`), or the fields of a record
/// parameter whose types are functions (`(false, ["onSuccess"])`); `None` where it takes none. Empty when it takes none at all.
fn callbacks(ptypes: &[Option<String>]) -> Vec<Option<(bool, Vec<String>)>> {
    let out: Vec<Option<(bool, Vec<String>)>> = ptypes
        .iter()
        .map(|t| {
            let t = t.as_deref()?;
            if is_handler(t) {
                return Some((true, vec![]));
            }
            // (N8-2, 2026-12-03: and the record after a named type, `KeyBindingMap & { [key: string]: handler … }`, which
            // rx-declare writes for the callbacks of a type the library names)
            let recs: Vec<String> = split_top(t, "&").into_iter().map(|x| js_trim(&x).to_string()).filter(|x| x.len() >= 2 && x.starts_with('{') && x.ends_with('}')).collect();
            if !recs.is_empty() {
                let ms: Vec<String> = recs.iter().flat_map(|r| members(&r[1..r.len() - 1])).collect();
                let mut fs: Vec<String> = ms.iter().filter_map(|f| member_split(f).filter(|(_, ty)| is_handler(js_trim(ty))).map(|(k, _)| member_key(js_trim(k)))).collect();
                // N8-2: an index signature's `handler` is every field's the record does not name; a field it names without
                // the word keeps its own (`!name`)
                if fs.iter().any(|k| k == EVERY_FIELD) {
                    for f in &ms {
                        if let Some((k, _)) = member_split(f).filter(|(k, ty)| !js_trim(k).starts_with('[') && !is_handler(js_trim(ty))) {
                            fs.push(format!("!{}", field_name(k)));
                        }
                    }
                }
                return if fs.is_empty() { None } else { Some((false, fs)) };
            }
            None
        })
        .collect();
    if out.iter().any(|x| x.is_some()) {
        out
    } else {
        vec![]
    }
}
/// Where a type's text is read for the words `.rx` writes before a type (`type_words`).
#[derive(Clone, Copy, PartialEq)]
pub(crate) enum Words {
    /// MO-10b, MO-10l: a declared result — `ref T` at the whole result, an item of its tuple or a field of its record,
    /// with `pending` and `fails(…)` before a `ref` and nowhere else
    Result,
    /// MO-10f: a native prop's type — `pending` and `fails(…)` before a field's type, in a record at any depth
    Props,
}
/// What `type_words` read: `text`, the type as TypeScript reads it (the words taken out, the rest as written);
/// `parts`, the same with each `ref` left where it stood (what MO-10b reads a result's shape off); `held`, the rows by
/// tuple index or field path (`data`, `result.data`); `whole`, the rows of a result that is itself a `ref`.
pub(crate) struct TypeWords {
    pub text: String,
    pub parts: String,
    /// MO-10b: `text` with each `io` left where it stood, where one is written
    pub marked: Option<String>,
    pub held: Vec<(String, bool, Vec<String>)>,
    pub whole: Option<(bool, Vec<String>)>,
}
/// The one reader of the words written before a type — `pending`, `fails(E)`, `ref` — by the type's structure: the
/// whole type, the items of a tuple, the fields of a record. A word is one only at the head of such a part: inside a
/// string literal (`"ref label"`), a type argument or a parameter list it is the type's own text. `None` (a result):
/// a row word that stands before no `ref` part.
pub(crate) fn type_words(t: &str, at: Words) -> Option<TypeWords> {
    struct W<'t> {
        t: &'t str,
        at: Words,
        rows: Vec<(usize, usize)>,
        refs: Vec<(usize, usize)>,
        ios: Vec<(usize, usize)>,
        held: Vec<(String, bool, Vec<String>)>,
        whole: Option<(bool, Vec<String>)>,
        bad: bool,
    }
    impl W<'_> {
        fn fields(&mut self, a: usize, b: usize, prefix: &str, depth: usize) {
            for (x, y) in member_ranges(&self.t[a + 1..b - 1]).into_iter().map(|(x, y)| (x + a + 1, y + a + 1)) {
                let Some(i) = self.t[x..y].find(':') else { continue };
                let path = format!("{}{}", prefix, field_name(&self.t[x..x + i]));
                let v = &self.t[x + i + 1..y];
                let va = y - v.trim_start_matches(js_ws).len();
                self.part(va, y, Some(path), depth + 1);
            }
        }
        fn part(&mut self, a: usize, b: usize, path: Option<String>, depth: usize) {
            let (mut i, mut holds, mut fails, mut any) = (a, false, vec![], false);
            if self.at == Words::Result || depth > 0 {
                while let Some(m) = ROW_WORD.captures(&self.t[i..b]) {
                    any = true;
                    if m.get(1).is_some() {
                        holds = true;
                    } else {
                        fails = m[2].split('|').map(|y| y.js_trim().to_string()).filter(|y| !y.is_empty()).collect();
                    }
                    i += m[0].len() - 1; // the character after the word is the type's
                }
            }
            if any {
                self.rows.push((a, i));
            }
            let rest = &self.t[i..b];
            let record = rest.len() >= 2 && rest.starts_with('{') && rest.ends_with('}');
            match self.at {
                Words::Props => {
                    if any {
                        self.held.push((path.clone().unwrap_or_default(), holds, fails));
                    }
                    if record {
                        self.fields(i, b, &path.map(|p| format!("{p}.")).unwrap_or_default(), depth);
                    }
                }
                Words::Result => {
                    // MO-10b (2026-11-26): `io` before a function type — a function of the result that does something,
                    // whatever it answers
                    if let Some(m) = IO_AT.find(rest).filter(|m| rest[m.end()..].starts_with('(')) {
                        if any {
                            self.bad = true;
                        }
                        self.ios.push((i, i + m.end()));
                    } else if let Some(m) = REF_AT.find(rest) {
                        self.refs.push((i, i + m.end()));
                        match path {
                            _ if !any => {}
                            None => self.whole = Some((holds, fails)),
                            Some(p) => self.held.push((p, holds, fails)),
                        }
                    } else if any && depth == 1 && path.as_deref().is_some_and(|p| !p.is_empty() && !p.bytes().all(|b| b.is_ascii_digit())) {
                        // MO-10m (2026-11-29, restoring what MO-8r withdrew on 2026-11-23): a field of the result's record
                        // that waits or fails where it is read — Solid 2's store and projection fields over an async
                        // computation (a getter that reads one)
                        self.held.push((path.unwrap(), holds, fails));
                    } else if any {
                        self.bad = true;
                    } else if depth == 0 {
                        let ro = READONLY_TUPLE.find(rest).map(|m| m.end() - 1).unwrap_or(0);
                        let body = &rest[ro..];
                        if body.len() >= 2 && body.starts_with('[') && body.ends_with(']') {
                            for (k, (x, y)) in top_ranges(&body[1..body.len() - 1], ",").into_iter().enumerate() {
                                self.part(i + ro + 1 + x, i + ro + 1 + y, Some(k.to_string()), 1);
                            }
                        } else if ro == 0 && record {
                            self.fields(i, b, "", 0);
                        }
                    }
                }
            }
        }
        fn without(&self, cuts: &[&[(usize, usize)]]) -> String {
            let mut cs: Vec<(usize, usize)> = cuts.iter().flat_map(|c| c.iter().copied()).collect();
            cs.sort();
            let (mut out, mut from) = (String::new(), 0);
            for (a, b) in cs {
                out.push_str(&self.t[from..a]);
                from = b;
            }
            out + &self.t[from..]
        }
    }
    let t = js_trim(t);
    let mut w = W { t, at, rows: vec![], refs: vec![], ios: vec![], held: vec![], whole: None, bad: false };
    w.part(0, t.len(), None, 0);
    let parts = w.without(&[&w.rows]);
    if at == Words::Result && (w.bad || STRAY_ROW_WORD.is_match(&masked_strings(&parts))) {
        return None;
    }
    let marked = (!w.ios.is_empty()).then(|| w.without(&[&w.rows, &w.refs]));
    Some(TypeWords { text: w.without(&[&w.rows, &w.refs, &w.ios]), parts, marked, held: w.held, whole: w.whole })
}
/// MO-8d: a declaration's type parameters, `<const S extends string>`, as text (TypeScript's: the checker reads none of it).
fn type_params(c: &mut Cursor) -> Option<String> {
    if c.peek() != '<' {
        return None;
    }
    let t0 = c.i;
    c.i = closes(c.src, t0).unwrap_or(c.src.len());
    c.leaf(Span::new(t0, c.i));
    Some(c.src[t0..c.i].to_string())
}

fn params_typed(c: &mut Cursor) -> R<(Vec<String>, Vec<Option<String>>)> {
    let mut params = vec![];
    let mut ptypes = vec![];
    while !c.starts_with(")") {
        params.push(c.bound("param")?);
        ptypes.push(opt_type(c, false)?);
        c.ws(true);
        if !c.eat(",") {
            break;
        }
        c.ws(true);
    }
    Ok((params, ptypes))
}

/// RG-4b, 07 §5: a destructuring pattern, `{ a, b: c, d = 1, e: { f }, ...rest }` or `[a, , b, ...rest]`.
enum Pat {
    Name { name: String, span: Span },
    Obj(Vec<(String, Pat, Option<Expr>)>, Option<Box<Pat>>),
    Arr(Vec<Option<(Pat, Option<Expr>)>>, Option<Box<Pat>>),
}
/// `...name`, the last element of a pattern closed by `close`.
fn parse_rest(c: &mut Cursor, close: &str) -> R<Pat> {
    c.i += 3;
    c.ws(true);
    let start = c.i;
    let name = match c.ident() {
        Some(n) if !is_kw(&n) => c.binds(n),
        _ => return c.fail("a name for the rest"),
    };
    let span = Span::new(start, c.i);
    c.ws(true);
    if !c.starts_with(close) {
        return c.fail(&format!("a rest element is last, with no default: `...{name}{close}`"));
    }
    Ok(Pat::Name { name, span })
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
            let kstart = c.i;
            // RG-4b (2026-11-26): a key that is no name is written as a string, and bound to a name: `{ "aria-label": label }`
            let quoted = matches!(c.peek(), '"' | '\'');
            let key = if quoted {
                match leaf(c)?.k {
                    ExprKind::Lit(Lit::Str(v)) => v,
                    _ => return c.fail("a field name"),
                }
            } else {
                c.ident_or("a field name")?
            };
            let kspan = Span::new(kstart, c.i);
            c.ws(true);
            if quoted && !c.starts_with(":") {
                return c.fail(&format!("a name for the field: `{{ {}: name }}`", serde_json::to_string(&key).unwrap_or_default()));
            }
            let pat = if c.eat(":") {
                parse_pattern(c)?
            } else {
                c.binds(key.clone());
                Pat::Name { name: key.clone(), span: kspan }
            };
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
    let start = c.i;
    let name = c.ident();
    match name {
        Some(n) if !is_kw(&n) => Ok(Pat::Name { name: c.binds(n), span: Span::new(start, c.i) }),
        _ => c.fail("a name to bind"),
    }
}
/// Each name a pattern binds, with its projection of `base` (a default applies when the field is `undefined`, as in JS).
/// The projections are the parser's own: they have no span (CP-8). An object rest is `omit` of the named keys: Solid's
/// live view in reactive scope, a copy of it when `snap` (a `let`).
fn expand_pattern(pat: &Pat, base: Expr, out: &mut Vec<(String, Expr, Span)>, snap: bool) {
    let syn = |k: ExprKind| Expr::new(k, Span::NONE);
    let dfl = |v: Expr, d: &Option<Expr>| match d {
        Some(d) => syn(ExprKind::If {
            c: Box::new(syn(ExprKind::Bin { op: "==".into(), l: Box::new(v.clone()), r: Box::new(syn(ExprKind::Lit(Lit::Undefined))) })),
            t: Box::new(d.clone()),
            f: Box::new(v),
        }),
        None => v,
    };
    match pat {
        Pat::Name { name, span } => out.push((name.clone(), base, *span)),
        Pat::Obj(props, rest) => {
            for (key, p, d) in props {
                let named = key.chars().next().is_some_and(|c| c.is_ascii_alphabetic() || c == '_' || c == '$') && key.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '$');
                let v = if named {
                    syn(ExprKind::Member { o: Box::new(base.clone()), p: key.clone(), opt: false })
                } else {
                    syn(ExprKind::Index { o: Box::new(base.clone()), i: Box::new(syn(ExprKind::Lit(Lit::Str(key.clone())))), opt: false })
                };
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
                expand_pattern(r, syn(ExprKind::Call { f: Box::new(f), args: vec![syn(ExprKind::Lit(Lit::Num(items.len() as f64)))], targs: None, make: false }), out, snap);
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
        } else if ch == b'\n' || ch == b'<' || ch == b'`' {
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
    let start = c.i;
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
        out.push(Decl::Eq { name: t.clone(), e: base, span: Span::new(start, c.i), nid: crate::ast::OwnId::new(), deferred: false, key: None, ty: None, exported: false });
        base = Expr::new(ExprKind::Id(t), Span::NONE);
    }
    let mut names = vec![];
    expand_pattern(&pat, base, &mut names, false);
    for (name, e, span) in names {
        out.push(Decl::Eq { name, e, span, nid: crate::ast::OwnId::new(), deferred: false, key: None, ty: None, exported: false });
    }
    Ok(out)
}
/// One declaration, or the several a destructuring declares.
fn parse_decls1(c: &mut Cursor) -> R<Vec<Decl>> {
    c.ws(true);
    if destructuring_ahead(c) {
        return parse_destructuring_decl(c);
    }
    Ok(vec![parse_decl(c)?])
}

fn parse_decl(c: &mut Cursor) -> R<Decl> {
    c.ws(true);
    let start = c.i;
    let mut d = parse_decl_at(c)?;
    d.set_span(Span::new(start, c.i));
    Ok(d)
}
/// An argument of a call or of `new`: an expression, or a spread of one (R10-3, 2026-12-05: `Math.max(...xs)`,
/// `new SortAll(...lists)`; which calls take one is the checker's, AC-1f).
fn parse_arg(c: &mut Cursor) -> R<Expr> {
    let s0 = c.i;
    if c.eat("...") {
        c.ws(true);
        let x = parse_expr(c)?;
        return Ok(ex(s0, ExprKind::Spread(Box::new(x)), c));
    }
    parse_expr(c)
}
/// `{ a, b as c }` of an import, after its `{`: each name, bound.
fn import_braced(c: &mut Cursor, names: &mut Vec<ImportName>) -> R<()> {
    c.ws(true);
    while !c.starts_with("}") {
        let name = c.ident_or("import name")?;
        c.ws(true);
        let mut alias = name.clone();
        if c.keyword("as") {
            c.ws(true);
            alias = c.bound("alias")?;
            c.ws(true);
        }
        c.binds(alias.clone());
        c.imported.insert(alias.clone());
        names.push(ImportName { name, alias });
        if !c.eat(",") {
            break;
        }
        c.ws(true);
    }
    c.expect("}")?;
    Ok(())
}
fn parse_decl_at(c: &mut Cursor) -> R<Decl> {
    if c.keyword("export") {
        c.ws(true);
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
        if c.eat("{") {
            // MO-6e (2026-11-26): `export { a, b as c } from "./m.rx"`, a re-export: what the module names is the declaring module's
            c.ws(true);
            let mut names = vec![];
            while !c.starts_with("}") {
                let name = c.ident_or("export name")?;
                c.ws(true);
                let mut alias = name.clone();
                if c.keyword("as") {
                    c.ws(true);
                    alias = c.bound("alias")?;
                    c.ws(true);
                }
                c.binds(alias.clone());
                names.push(ImportName { name, alias: alias.clone() });
                c.imported.insert(alias);
                if !c.eat(",") {
                    break;
                }
                c.ws(true);
            }
            c.expect("}")?;
            c.ws(true);
            if !c.keyword("from") {
                return c.fail("export { … } from \"./m.rx\": a module re-exports what another declares (a name of its own is exported where it is declared, `export fn f`)");
            }
            c.ws(true);
            let from = match leaf(c)?.k {
                ExprKind::Lit(Lit::Str(s)) => s,
                _ => return c.fail("module path"),
            };
            if !from.ends_with(".rx") {
                // (re-check 10's A: it printed no spelling)
                let list = names.iter().map(|n| if n.name == n.alias { n.name.clone() } else { format!("{} as {}", n.name, n.alias) }).collect::<Vec<_>>().join(", ");
                let f = serde_json::to_string(&from).unwrap_or_default();
                return c.fail(&format!("export {{ … }} from {f}: a re-export names an .rx module — what a JavaScript module exports is declared by a declaration file, and imported where it is used, `import {{ {list} }} from {f}`"));
            }
            return Ok(Decl::Import { ns: None, names, from, pure: false, reads: false, side: None, span: Span::NONE, nid: crate::ast::OwnId::new(), fails: None, resolved: None, prelude: false, declared: None, declared_errors: None, declared_error_fields: None, declared_pure: None, declared_side: None, reexport: true, through: None });
        }
        let mut d = parse_decl(c)?;
        if matches!(d, Decl::Import { .. } | Decl::Effect { .. } | Decl::Provide { .. }) {
            return c.fail("export of a non-declaration");
        }
        d.set_exported();
        return Ok(d);
    }
    if c.keyword("import") {
        c.ws(true);
        if c.peek() == '"' || c.peek() == '\'' {
            // 07 §1a: `import "./styles.css"`, for its effect (a stylesheet, a polyfill)
            let from = match leaf(c)?.k {
                ExprKind::Lit(Lit::Str(s)) => s,
                _ => return c.fail("module path"),
            };
            if from.ends_with(".rx") {
                return c.fail(&format!("import \"{}\": an .rx module is imported for what it exports, `import {{ … }} from \"{}\"`", from, from));
            }
            return Ok(Decl::Import { ns: None, names: vec![], from, pure: false, reads: false, side: None, span: Span::NONE, nid: crate::ast::OwnId::new(), fails: None, resolved: None, prelude: false, declared: None, declared_errors: None, declared_error_fields: None, declared_pure: None, declared_side: None, reexport: false, through: None });
        }
        let side = if IMPORT_SIDE.is_match(c.rest()) {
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
        // MO-15f (2026-12-01): `import reads { f } from "m"` — what the import calls writes nothing (R-io-5); a word only before
        // the braces or a default import's name, so `import reads from "m"` is a default import named reads
        let reads = !pure && reads_word(c.rest(), false) && c.keyword("reads");
        if reads {
            c.ws(true);
        }
        let mut names = vec![];
        let mut ns = None;
        if c.eat("*") {
            // MO-6d: `import * as Select from "m"`: a namespace, named only as the first part of a tag or of a type
            c.ws(true);
            if !c.keyword("as") {
                return c.fail("import * as Name");
            }
            c.ws(true);
            let n = c.bound("namespace name")?;
            if !n.starts_with(|ch: char| ch.is_ascii_uppercase()) {
                let cap: String = n.chars().take(1).flat_map(|ch| ch.to_uppercase()).chain(n.chars().skip(1)).collect();
                // (2026-12-01, the sixth review's a01: `import * as v from "valibot"`, `v.object(…)`) a namespace names a
                // module's components and types, not its values: the named import to write, of what this module calls
                let from = regex::Regex::new(r#"^\s*from\s*["']([^"']+)["']"#).unwrap().captures(&c.src[c.i..]).map(|m| m[1].to_string()).unwrap_or_else(|| "…".into());
                let mut used: Vec<String> = vec![];
                for m in regex::Regex::new(&format!(r"(?:^|[^A-Za-z0-9_$.]){}\.([A-Za-z_$][A-Za-z0-9_$]*)", regex::escape(&n))).unwrap().captures_iter(c.src) {
                    if !used.contains(&m[1].to_string()) {
                        used.push(m[1].to_string());
                    }
                }
                // (2026-12-02, the cold start's U1: valibot's `email` beside the program's `source email`) a name the module
                // declares too is imported under the namespace's prefix, so the import pasted as printed binds nothing twice
                let taken = |x: &str| {
                    let e = regex::escape(x);
                    regex::Regex::new(&format!(r"(?m)(?:^|[^A-Za-z0-9_$.])(?:source|let|const|fn|action|component)\s+(?:draft\s+)?{e}(?:[^A-Za-z0-9_$]|$)|^[ \t]*{e}[ \t]*(?::[^=\n]*)?=[^=]")).unwrap().is_match(c.src)
                };
                let renamed: Vec<(String, String)> = used.iter().filter(|x| taken(x)).map(|x| (x.clone(), format!("{n}{}{}", x[..1].to_uppercase(), &x[1..]))).collect();
                let list = if used.is_empty() {
                    "…".to_string()
                } else {
                    used.iter().map(|x| match renamed.iter().find(|r| &r.0 == x) { Some(r) => format!("{x} as {}", r.1), None => x.clone() }).collect::<Vec<_>>().join(", ")
                };
                let also = if renamed.is_empty() {
                    String::new()
                } else {
                    let many = renamed.len() > 1;
                    format!(" — {} {} this module declares too, so {} imported as {}, and called so", renamed.iter().map(|r| r.0.as_str()).collect::<Vec<_>>().join(", "), if many { "are names" } else { "is a name" }, if many { "they are" } else { "it is" }, renamed.iter().map(|r| r.1.as_str()).collect::<Vec<_>>().join(", "))
                };
                return c.fail(&format!("import * as {n}: a namespace names a module's components and types, applied as <{cap}.Item> and written {cap}.Opt (with a capital, as the components it holds are) — not the values it exports: import what this module calls by name, and call it so, `import {{ {list} }} from \"{from}\"`{also} (`import pure {{ … }}` for what only computes: the word is said name by name, 09 MO-6d)"));
            }
            c.binds(n.clone());
            c.imported.insert(n.clone());
            ns = Some(n);
        } else if c.eat("{") {
            import_braced(c, &mut names)?;
        } else {
            let name = c.bound("import name")?;
            c.imported.insert(name.clone());
            names.push(ImportName { name: "default".into(), alias: name.clone() });
            // R10-3 (2026-12-05, re-check 10): `import dayjs, { Dayjs } from "dayjs"` — a default and named exports in one
            // import, as JavaScript writes it: the same import as `import { default as dayjs, Dayjs }`
            c.ws(true);
            if c.eat(",") {
                c.ws(true);
                if c.eat("{") {
                    import_braced(c, &mut names)?;
                } else if c.starts_with("*") {
                    let m = regex::Regex::new(r#"^\*\s*as\s+([A-Za-z_$][\w$]*)\s*from\s*(["'][^"']*["'])"#).unwrap().captures(&c.src[c.i..]).map(|m| (m[1].to_string(), m[2].to_string()));
                    let (nsn, from) = m.unwrap_or_else(|| ("Ns".into(), "\"…\"".into()));
                    return c.fail(&format!("import {name}, * as …: a default and a namespace are imported apart, on two lines — `import {name} from {from}` and `import * as {nsn} from {from}` (09 MO-6d)"));
                } else {
                    return c.fail(&format!("import {name}, …: after a default import's name comes the record of the module's other names, `import {name}, {{ a, b }} from \"m\"`"));
                }
            }
        }
        c.ws(true);
        if !c.keyword("from") {
            return c.fail("from");
        }
        c.ws(true);
        let from = match leaf(c)?.k {
            ExprKind::Lit(Lit::Str(s)) => s,
            _ => return c.fail("module path"),
        };
        let save = c.i;
        c.ws(false);
        let prelude = crate::names::is_prelude(&from);
        if reads && from.ends_with(".rx") {
            // (the name as JSON writes it, as ref does: `{:?}` wrote a no-break space as an escape)
            return c.fail(&format!("import reads … from \"{}\": `reads` is said of JavaScript; an .rx module's signature says what each export does (MO-4)", from.replace('\\', "\\\\").replace('"', "\\\"")));
        }
        let mk = |fails| Decl::Import { ns, names, from, pure, reads, side, span: Span::NONE, nid: crate::ast::OwnId::new(), fails, resolved: None, prelude, declared: None, declared_errors: None, declared_error_fields: None, declared_pure: None, declared_side: None, reexport: false, through: None };
        if c.keyword("fails") {
            c.ws(true);
            let fails = parse_classes(c)?.unwrap_or_else(|| vec!["Error".to_string()]);
            return Ok(mk(Some(fails)));
        }
        c.i = save;
        return Ok(mk(None));
    }
    if ERROR_DECL.is_match(c.rest()) {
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
            return Ok(Decl::Error { name, params, ptypes, msg: Some(msg), span: Span::NONE, nid: crate::ast::OwnId::new(), exported: false });
        }
        c.i = save;
        return Ok(Decl::Error { name, params, ptypes, msg: None, span: Span::NONE, nid: crate::ast::OwnId::new(), exported: false });
    }
    if TYPE_DECL.is_match(c.rest()) {
        let t0 = c.i;
        let _ = c.keyword("type") || c.keyword("interface");
        c.ws(true);
        let name = c.ident_or("type name")?;
        c.ws(true);
        type_params(c); // 07 §2: `type Item<T> = …`, TypeScript's text
        c.ws(true);
        if c.eat("=") {
            c.ws(true);
            parse_type(c, false, true)?;
        } else {
            c.expect("{")?;
            c.i = closes(c.src, c.i - 1).unwrap_or(c.src.len());
        }
        c.leaf(Span::new(t0, c.i)); // (the projection copies it whole)
        return Ok(Decl::TypeDecl { name, span: Span::NONE, nid: crate::ast::OwnId::new(), text: c.src[t0..c.i].to_string(), exported: false });
    }
    if c.keyword("source") {
        c.ws(true);
        let name = c.bound("source name")?;
        let (ty, mut key) = split_key(opt_type(c, false)?);
        c.ws(true);
        if SOURCE_KEY.is_match(c.rest()) {
            c.keyword("key");
            c.ws(true);
            key = Some(c.ident_or("key name")?);
            c.ws(true);
        }
        if c.eat(":=") {
            c.ws(true);
            let init = parse_expr(c)?;
            return Ok(Decl::Source { name, init, span: Span::NONE, nid: crate::ast::OwnId::new(), question: false, ty, exported: false, key });
        }
        c.expect("=")?;
        c.ws(true);
        let init = parse_expr(c)?;
        return Ok(Decl::Source { name, init, span: Span::NONE, nid: crate::ast::OwnId::new(), question: true, ty, exported: false, key });
    }
    if c.keyword("effect") {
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
        let body = parse_block(c)?;
        return Ok(Decl::Effect { inputs, body, span: Span::NONE, nid: crate::ast::OwnId::new() });
    }
    if c.keyword("deferred") {
        c.ws(true);
        let name = c.bound("deferred name")?;
        let ty = opt_type(c, false)?;
        c.ws(true);
        c.expect("=")?;
        c.ws(true);
        let e = parse_expr(c)?;
        return Ok(Decl::Eq { name, e, span: Span::NONE, nid: crate::ast::OwnId::new(), deferred: true, key: None, ty, exported: false });
    }
    if c.keyword("action") {
        c.ws(true);
        let name = c.bound("action name")?;
        c.ws(true);
        c.expect("(")?;
        c.ws(true);
        // AC-1f (2026-11-26): a parameter may be left out, `by?: number`, the last ones (as a fn's, E-9a): it is `undefined` then
        let (mut params, mut ptypes, mut required) = (vec![], vec![], None);
        while !c.starts_with(")") {
            params.push(c.bound("param")?);
            if c.peek() == '?' && c.eat("?") {
                required.get_or_insert(params.len() - 1);
            } else if required.is_some() {
                return c.fail("an optional parameter is the last (E-9a): a required one follows");
            }
            ptypes.push(opt_type(c, false)?);
            c.ws(true);
            if !c.eat(",") {
                break;
            }
            c.ws(true);
        }
        c.expect(")")?;
        let ret = opt_type(c, true)?; // AC-1i: `action add(t: string): number { … }` answers at the call
        c.ws(true);
        let body = parse_block(c)?;
        return Ok(Decl::Action { name, params, ptypes, required, ret, body, span: Span::NONE, nid: crate::ast::OwnId::new(), exported: false });
    }
    if SERVER_DECL.is_match(c.rest()) {
        c.keyword("server");
        c.ws(true);
        if c.keyword("action") {
            return c.fail("`server fn` (SF-1: one form — it is io when its body is; there is no `server action`)");
        }
        c.keyword("fn");
        c.ws(true);
        let name = c.bound("server function name")?;
        c.ws(true);
        c.expect("(")?;
        c.ws(true);
        let (params, ptypes) = params_typed(c)?;
        c.expect(")")?;
        let ret = opt_type(c, true)?;
        c.ws(true);
        let body = parse_block(c)?;
        return Ok(Decl::Server { name, params, ptypes, ret, body, span: Span::NONE, nid: crate::ast::OwnId::new(), exported: false });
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
            ty = Some(parse_type(c, false, true)?); // a function's type is one: `context item: (row: T) => View`
        }
        let save = c.i;
        c.ws(false);
        if c.peek() == '=' && c.peek_at(1) != '=' && c.peek_at(1) != '>' {
            c.bump();
            c.ws(true);
            let dflt = parse_expr(c)?;
            return Ok(Decl::Context { name, ty, source, dflt: Some(dflt), span: Span::NONE, nid: crate::ast::OwnId::new(), exported: false });
        }
        c.i = save;
        return Ok(Decl::Context { name, ty, source, dflt: None, span: Span::NONE, nid: crate::ast::OwnId::new(), exported: false });
    }
    if c.keyword("provide") {
        c.ws(true);
        let name = c.ident_or("provide name")?;
        c.ws(true);
        c.expect("=")?;
        c.ws(true);
        let e = parse_expr(c)?;
        return Ok(Decl::Provide { name, e, span: Span::NONE, nid: crate::ast::OwnId::new() });
    }
    if c.keyword("fn") {
        c.ws(true);
        let name = c.bound("fn name")?;
        c.ws(true);
        let tparams = type_params(c); // 07 §2
        c.ws(true);
        c.expect("(")?;
        c.ws(true);
        let mut params = vec![];
        // RG-4b (2026-12-02, rx-remaining B2-1): `fn len({ x, y }: P)` — a parameter destructured, as a component's props are:
        // the parameter is bound to a name of its own (`$$n`), and each name of the pattern is an equation of the body over it
        let mut pats: Vec<(Pat, String)> = vec![];
        while !c.starts_with(")") {
            let r = c.keyword("ref");
            c.ws(true);
            let pname = if !r && (c.peek() == '{' || c.peek() == '[') {
                let pat = parse_pattern(c)?;
                c.temps += 1;
                let t = format!("$${}", c.temps);
                pats.push((pat, t.clone()));
                t
            } else {
                c.bound("param")?
            };
            let opt = c.peek() == '?' && c.eat("?");
            // (E-9a, 2026-11-26: a `ref` parameter may be left out too: it reads `undefined`)
            if !opt && params.iter().any(|p: &Param| p.opt) {
                return c.fail("an optional parameter is the last (E-9a): a required one follows");
            }
            let ty = opt_type(c, false)?;
            params.push(Param { name: pname, r#ref: r, ty, opt });
            c.ws(true);
            if !c.eat(",") {
                break;
            }
            c.ws(true);
        }
        c.expect(")")?;
        let ret = opt_type(c, true)?;
        c.ws(true);
        // (`ref` before a result's type is a declaration's word, of a JavaScript fn's row and of a printed signature: a fn
        // written here answers a value, and what it reads through a `ref` parameter its caller reads)
        if ret.as_deref().is_some_and(|t| REF_PART.is_match(t)) {
            return c.fail("a fn's result is written as its type, `: number`: `ref` before it is a declaration's word (a `.d.rx` row, a printed signature)");
        }
        let destructured = |pats: &[(Pat, String)]| -> Vec<Decl> {
            let mut names = vec![];
            for (pat, pname) in pats {
                expand_pattern(pat, Expr::new(ExprKind::Id(pname.clone()), Span::NONE), &mut names, false);
            }
            names.into_iter().map(|(name, e, span)| Decl::Eq { name, e, span, nid: crate::ast::OwnId::new(), deferred: false, key: None, ty: None, exported: false }).collect()
        };
        if c.eat("=>") {
            c.ws(true);
            let tail = parse_expr(c)?;
            return Ok(Decl::Fn { name, params, decls: destructured(&pats), tail, span: Span::NONE, nid: crate::ast::OwnId::new(), ret, exported: false, tparams, named: false });
        }
        c.expect("{")?;
        let mut decls = destructured(&pats);
        loop {
            c.ws(true);
            if !looks_like_decl(c) {
                break;
            }
            if c.starts_with("import ") {
                return c.fail(IMPORT_IN_BLOCK);
            }
            let at = c.i;
            decls.extend(parse_decls1(c)?);
            c.ws(true);
            c.eat(";");
            c.progress(at, "declaration")?;
        }
        c.ws(true);
        let tail = parse_expr(c)?;
        c.ws(true);
        c.expect("}")?;
        return Ok(Decl::Fn { name, params, decls, tail, span: Span::NONE, nid: crate::ast::OwnId::new(), ret, exported: false, tparams, named: false });
    }
    if c.keyword("component") {
        c.ws(true);
        let n0 = c.i;
        let name = c.ident_or("component name")?;
        if !name.starts_with(|ch: char| ch.is_ascii_uppercase()) {
            // RG-4a: a tag that begins with a small letter is an element — `<this>`, `<foo>` rendered one in silence (ref/mutants F9)
            c.i = n0;
            return c.fail(&lower_component(&name));
        }
        c.ws(true);
        let tparams = type_params(c); // 07 §2: `component List<T>(…)`
        c.ws(true);
        c.expect("(")?;
        c.ws(true);
        // RG-4b: `component C({ a, b })` — each name a projection of props
        let sig = if c.peek() == '{' { Some(parse_pattern(c)?) } else { None };
        let no_props = sig.is_none() && c.peek() == ')'; // `component C()`: no props (RG-4b)
        let props = if sig.is_some() || c.peek() == ')' { "props".to_string() } else { c.bound("props name")? };
        let props_type = opt_type(c, false)?;
        c.ws(true);
        c.expect(")")?;
        c.ws(true);
        c.expect("{")?;
        let (mut decls, view) = parse_block_body(c)?;
        if let Some(sig) = &sig {
            let mut names = vec![];
            expand_pattern(sig, Expr::new(ExprKind::Id(props.clone()), Span::NONE), &mut names, false);
            let pre: Vec<Decl> = names.into_iter().map(|(name, e, span)| Decl::Eq { name, e, span, nid: crate::ast::OwnId::new(), deferred: false, key: None, ty: None, exported: false }).collect();
            decls.splice(0..0, pre);
        }
        return Ok(Decl::Component { name, props, decls, view, span: Span::NONE, nid: crate::ast::OwnId::new(), props_type, no_props, exported: false, is_default: false, tparams, kids_value: false });
    }
    let save = c.i;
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
    if plain && EQ_KEY.is_match(c.rest()) {
        c.keyword("key");
        c.ws(true);
        key = Some(c.ident_or("key name")?);
        c.ws(false);
    }
    if plain && c.peek() == '=' && c.peek_at(1) != '=' && c.peek_at(1) != '>' {
        c.bump();
        c.ws(true);
        let e = parse_seq(c)?;
        return Ok(Decl::Eq { name: c.binds(name.unwrap()), e, span: Span::NONE, nid: crate::ast::OwnId::new(), deferred: false, key, ty, exported: false });
    }
    c.i = save;
    if c.peek_ident().is_some() && WRITE_AHEAD.is_match(c.rest()) {
        return c.fail("W-2: write in reactive scope (no statement position)");
    }
    c.fail("declaration")
}

pub fn parse_block(c: &mut Cursor) -> R<Vec<Stmt>> {
    c.ws(true);
    c.expect("{")?;
    c.ws(true);
    c.stmt_depth += 1;
    let r = parse_block_stmts(c);
    c.stmt_depth -= 1;
    let out = r?;
    c.expect("}")?;
    Ok(out)
}
fn parse_block_stmts(c: &mut Cursor) -> R<Vec<Stmt>> {
    let mut out = vec![];
    while !c.starts_with("}") {
        let at = c.i;
        out.push(parse_stmt(c)?);
        out.append(&mut c.pending);
        c.ws(true);
        c.eat(";");
        c.ws(true);
        c.progress(at, "expression")?; // an editor's parse reads a missing expression as an empty one: no statement is there
    }
    Ok(out)
}

pub fn parse_stmts(src: &str) -> R<Vec<Stmt>> {
    let src = &*line_ends(src);
    let mut c = Cursor::new(src);
    c.known = Known::All;
    c.stmt_depth = 1; // a handler's statements
    let mut out = vec![];
    c.ws(true);
    while !c.eof() {
        let at = c.i;
        out.push(parse_stmt(&mut c)?);
        out.append(&mut c.pending);
        c.ws(true);
        c.eat(";");
        c.ws(true);
        c.progress(at, "expression")?;
    }
    Ok(out)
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
    c.ws(true);
    let start = c.i;
    // 07 §5 (2026-11-29; the second review's N9): `break` and `continue` standing alone were read as names, and refused
    // as ones that are not declared
    if let Some(m) = JUMP_AHEAD.captures(c.rest()) {
        return c.fail(if &m[1] == "break" { "`break` leaves a loop, and a loop of .rx runs each of its turns (07 §5: `break` is the last statement of a `switch`'s case, and no other jump): put what the rest of the turns do under a condition (`let done = false`, then `if (!done) { … done := true }`), or ask the list for what the loop looks for (`xs.find(…)`, `xs.some(…)`, `xs.findIndex(…)`)" } else { "`continue` skips the rest of a turn, and .rx has no jump in a loop (07 §5): put the rest of the turn under the condition, `if (…) { … }`" });
    }
    // a word of the language that a declaration took as a name (`source on := false`) is written as any name is: no
    // statement has `:=` right after its word
    if let Some(name) = c.ident() {
        if is_kw(&name) && !matches!(name.as_str(), "true" | "false" | "undefined" | "null") {
            c.ws(false);
            if c.eat(":=") {
                c.ws(true);
                let e = parse_expr(c)?;
                return Ok(st(start, StmtKind::Write { target: Target { name, path: vec![], ctx: Some(false) }, e }, c));
            }
        }
        c.i = start;
    }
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
        return Ok(st(start, StmtKind::Action(parse_block(c)?), c));
    }
    if c.keyword("let") || c.keyword("const") {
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
            // each name's statement is where the name is written (its line is the name's, as a destructuring
            // declaration's equations are, 2026-11-29)
            for (name, e, span) in names {
                out.push(Stmt { k: StmtKind::Let { name, e, ty: None }, span });
            }
            if out.is_empty() {
                return c.fail("a destructuring that binds nothing");
            }
            let first = out.remove(0);
            c.pending.extend(out);
            return Ok(first);
        }
        let name = c.bound("let name")?;
        let ty = opt_type(c, false)?;
        c.ws(true);
        c.expect("=")?;
        c.ws(true);
        let e = parse_expr(c)?;
        return Ok(st(start, StmtKind::Let { name, e, ty }, c));
    }
    let try_line = c.line();
    if c.keyword("try") {
        c.ws(true);
        let body = parse_block(c)?;
        c.ws(true);
        let mut catch_name = None;
        let mut handler = None;
        let mut fin = None;
        let mut catch_classes = None;
        let mut catch_at = 0;
        if c.keyword("catch") {
            c.ws(true);
            if c.eat("(") {
                c.ws(true);
                catch_at = c.i as u32;
                catch_name = Some(c.bound("catch name")?);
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
            // (round H, re-check 18's c08: a second `catch` read on as the body went on, and failed inside it with no fix)
            if c.rest().starts_with("catch") && !c.rest()[5..].starts_with(|ch: char| ch.is_alphanumeric() || ch == '_' || ch == '$') {
                return c.fail(&second_catch(try_line, c.line()));
            }
        }
        if c.keyword("finally") {
            c.ws(true);
            fin = Some(parse_block(c)?);
        }
        if handler.is_none() && fin.is_none() {
            return c.fail("catch or finally");
        }
        return Ok(st(start, StmtKind::Try { body, catch_name, catch_classes, handler, fin, catch_at }, c));
    }
    if c.form("throw") {
        c.ws(true);
        return Ok(st(start, StmtKind::Throw(parse_expr(c)?), c));
    }
    if c.keyword("return") {
        c.ws(false);
        if c.peek() == '}' || c.peek() == ';' || c.peek() == '\n' || c.eof() {
            return Ok(st(start, StmtKind::Return(None), c));
        }
        return Ok(st(start, StmtKind::Return(Some(parse_expr(c)?)), c));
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
    if FOR_OF.is_match(c.rest()) && c.keyword("for") {
        c.ws(true);
        c.expect("(")?;
        c.ws(true);
        let _ = c.keyword("const") || c.keyword("let");
        c.ws(true);
        let name = c.bound("loop variable")?;
        c.ws(true);
        if !c.keyword("of") {
            return c.fail("`of`: the loop of imperative scope is `for (const x of e) { … }`");
        }
        c.ws(true);
        let e = parse_expr(c)?;
        c.ws(true);
        c.expect(")")?;
        c.ws(true);
        let body = parse_block(c)?;
        return Ok(st(start, StmtKind::For { name, e, body }, c));
    }
    // 07 §5 (2026-11-29): JavaScript's `switch`, read as the `if … else if …` it is
    if SWITCH_AHEAD.is_match(c.rest()) && c.keyword("switch") {
        c.ws(true);
        c.expect("(")?;
        c.ws(true);
        let e = parse_expr(c)?;
        c.ws(true);
        c.expect(")")?;
        c.ws(true);
        c.expect("{")?;
        c.ws(true);
        c.stmt_depth += 1;
        let groups = switch_groups(c);
        c.stmt_depth -= 1;
        let groups = groups?;
        c.expect("}")?;
        return switch_stmts(c, start, e, groups);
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
        if !is_kw(&n) || ctx || c.peek() == '.' {
            let path = parse_path(c)?;
            c.ws(false);
            if c.eat(":=") {
                c.ws(true);
                let e = parse_expr(c)?;
                return Ok(st(start, StmtKind::Write { target: Target { name: n, path, ctx: Some(ctx) }, e }, c));
            }
        }
    }
    c.i = save;
    Ok(st(start, StmtKind::Expr(parse_expr(c)?), c))
}

// ---- expressions ----
/// An expression, with any trailing `catch (x: A | B) => alt` (R-f-4).
pub fn parse_expr(c: &mut Cursor) -> R<Expr> {
    let mut e = parse_expr_no_catch(c)?;
    let start = e.span.start as usize;
    loop {
        let save = c.i;
        c.ws(true);
        if !c.keyword("catch") {
            c.i = save;
            return Ok(e);
        }
        c.ws(true);
        let mut name = None;
        let mut classes = None;
        if c.eat("(") {
            c.ws(true);
            name = Some(c.bound("catch name")?);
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
        e = Expr::new(ExprKind::Catch { e: Box::new(e), name, classes, alt: Box::new(alt) }, Span::new(start, c.i));
    }
}

/// 07 §3: JavaScript's comma operator, `a, b` — where a comma separates nothing else: in parentheses, an index and an
/// equation's whole right side. Both are evaluated, in order; the value is the last.
pub fn parse_seq(c: &mut Cursor) -> R<Expr> {
    let mut e = parse_expr(c)?;
    let start = e.span.start as usize;
    loop {
        let save = c.i;
        c.ws(false);
        if !c.eat(",") {
            c.i = save;
            return Ok(e);
        }
        c.ws(true);
        let r = parse_expr(c)?;
        e = Expr::new(ExprKind::Bin { op: ",".into(), l: Box::new(e), r: Box::new(r) }, Span::new(start, c.i));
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
        // a draft block is reactive scope: no `as` (07 §2)
        let was = std::mem::replace(&mut c.stmt_depth, -1);
        let body = parse_block(c);
        c.stmt_depth = was;
        let body = body?;
        return Ok(ex(start, ExprKind::Draft { seed: Box::new(seed), body }, c));
    }
    {
        // 07 §3: TS arrow functions, verbatim — `x => e`, `(a, b) => e`
        let save = c.i;
        let mut params = vec![];
        let mut ptypes: Vec<Option<String>> = vec![];
        let mut ok = false;
        if c.peek() == '(' {
            c.bump();
            c.ws(true);
            ok = true;
            while !c.starts_with(")") {
                match c.ident() {
                    Some(id) => params.push(id),
                    None => {
                        ok = false;
                        break;
                    }
                }
                c.ws(true);
                // 07 §3: `(v: string) => …`, the type is TypeScript's
                if c.starts_with(":") && !c.starts_with(":=") {
                    // `:=` is a write, not a type; a type that does not parse is not an arrow's parameter. A `=>` in
                    // it is a function type's (`(g: () => string) => g()`): the arrow's own follows the list's `)`
                    c.bump();
                    c.ws(true);
                    match parse_type(c, false, true) {
                        Ok(t) if !t.js_trim().is_empty() => ptypes.push(Some(t.js_trim().to_string())),
                        _ => {
                            ok = false;
                            break;
                        }
                    }
                    c.ws(true);
                } else {
                    ptypes.push(None);
                }
                if !c.eat(",") {
                    break;
                }
                c.ws(true);
            }
            if ok && c.eat(")") {
                c.ws(false);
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
            if let Some(d) = params.iter().enumerate().find(|(i, p)| params[..*i].contains(p)).map(|(_, p)| p.clone()) {
                c.i = save;
                return c.fail(&format!("`{d}` names two parameters of one arrow: JavaScript refuses it (07 §3)"));
            }
            for p in &params {
                c.binds(p.clone());
            }
            c.expect("=>")?;
            c.ws(true);
            // 07 §3: braces after `=>` are a block, as in JavaScript: `() => {}` does nothing and answers undefined (in
            // either scope: no statement in it); braces that hold only names are a block that answers nothing there and a
            // record to a reader who meant `({ a })` — refused, with both spellings
            if let Some(m) = NAMES_BODY.find(c.rest()) {
                let words: Vec<&str> = m.as_str().trim_matches(|ch| ch == '{' || ch == '}').split(|ch: char| ch == ',' || js_ws(ch)).filter(|w| !w.is_empty()).collect(); // JavaScript's white space (U+FEFF among it), as the reference's `\s`
                if words.is_empty() {
                    c.i += m.as_str().len();
                    return Ok(ex(start, ExprKind::Fn { params, body: Box::new(Expr::made(ExprKind::Lit(Lit::Undefined))), stmts: None, ptypes }, c));
                }
                if !words.iter().any(|w| is_kw(w)) {
                    let names = words.join(", ");
                    return c.fail(&format!("`{{ {names} }}` after `=>` is a block in JavaScript, which answers nothing: a record is written in parentheses, `=> ({{ {names} }})` (07 §3)"));
                }
            }
            if c.peek() == '{' {
                // (an editor's parse notes what it skips: what this attempt noted is moot when the body is a record — C8,
                // 2026-11-27: `its => { ...its, name: n }` was a record to the compiler and four PARSE errors to rx-tsc)
                let (at, noted) = (c.i, c.errors.len());
                let mut block_err = None;
                match parse_block(c) {
                    Ok(stmts) => {
                        if stmts.iter().any(|st| !matches!(&st.k, StmtKind::Expr(Expr { k: ExprKind::Id(_), .. }))) {
                            return Ok(ex(start, ExprKind::Fn { params, body: Box::new(Expr::made(ExprKind::Lit(Lit::Undefined))), stmts: Some(stmts), ptypes: ptypes.clone() }, c));
                        }
                    }
                    Err(e) => block_err = Some(e),
                }
                c.i = at;
                c.errors.truncate(noted);
                // 07 §3: a body that is neither a block nor a record is refused by the reading that went further — a
                // handler's `let k = 1` then `n++` is the block's `++`, not the record's `let` (solidjs/reactivescript#98)
                if let Some(be) = block_err {
                    return match parse_expr(c) {
                        Ok(body) => Ok(ex(start, ExprKind::Fn { params, body: Box::new(body), stmts: None, ptypes }, c)),
                        Err(re) if re.1.unwrap_or(0) > be.1.unwrap_or(0) => Err(re),
                        Err(_) => Err(be),
                    };
                }
            }
            let body = parse_expr(c)?;
            return Ok(ex(start, ExprKind::Fn { params, body: Box::new(body), stmts: None, ptypes }, c));
        }
        c.i = save;
    }
    if c.keyword("fn") {
        c.ws(true);
        c.expect("(")?;
        c.ws(true);
        let mut params = vec![];
        while !c.starts_with(")") {
            params.push(c.bound("param")?);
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
        return Ok(ex(start, ExprKind::Fn { ptypes: vec![None; params.len()], params, body: Box::new(body), stmts: None }, c));
    }
    let cond = parse_coalesce(c)?;
    c.ws(false);
    if c.starts_with(":=") {
        return c.fail("W-2: write in reactive scope (no statement position)");
    }
    ternary_continues(c);
    if c.peek() == '?' && c.peek_at(1) != '.' {
        c.bump();
        c.ws(true);
        let t = parse_expr_no_catch(c)?;
        c.ws(true);
        c.expect(":")?;
        c.ws(true);
        let f = parse_expr_no_catch(c)?;
        return Ok(ex(cond.span.start as usize, ExprKind::If { c: Box::new(cond), t: Box::new(t), f: Box::new(f) }, c));
    }
    Ok(cond)
}

/// 07 §3: JavaScript's binary operators, loosest first (`??` is read apart: it does not mix with `||` and `&&`). An
/// operator is not read where a longer one is written (`<` in `<<`, `&` in `&&`, `*` in `**`).
const LEVELS: &[&[&str]] = &[&["||"], &["&&"], &["|"], &["^"], &["&"], &["===", "!==", "==", "!="], &["<=", ">=", "<", ">"], &[">>>", "<<", ">>"], &["+", "-"], &["*", "/", "%"]];
const BITOR: usize = 2;
fn is_parened(c: &Cursor, e: &Expr) -> bool {
    c.parened.contains(&(e.span.start, e.span.end))
}
/// `??` and the operators below it: `a ?? b` mixed with `||` or `&&` is refused unless one side is in parentheses, as
/// JavaScript refuses it (`a || b ?? c` has no meaning there either).
fn parse_coalesce(c: &mut Cursor) -> R<Expr> {
    let mut l = parse_bin(c, 0)?;
    let start = l.span.start as usize;
    let mixed = |c: &Cursor, e: &Expr| matches!(&e.k, ExprKind::Bin { op, .. } if op == "||" || op == "&&") && !is_parened(c, e);
    loop {
        c.ws(false);
        if !(c.starts_with("??") && !c.starts_with("??=")) {
            return Ok(l);
        }
        if mixed(c, &l) {
            return c.fail("`??` beside `||` or `&&` needs parentheses, as in JavaScript: `(a || b) ?? c` or `a || (b ?? c)` (07 §3)");
        }
        c.i += 2;
        c.ws(true);
        let r = parse_bin(c, BITOR)?;
        c.ws(false);
        if (c.starts_with("||") || c.starts_with("&&")) && !c.starts_with("||=") && !c.starts_with("&&=") {
            return c.fail("`??` beside `||` or `&&` needs parentheses, as in JavaScript: `(a ?? b) || c` or `a ?? (b || c)` (07 §3)");
        }
        l = Expr::new(ExprKind::Bin { op: "??".into(), l: Box::new(l), r: Box::new(r) }, Span::new(start, c.i));
    }
}
fn parse_bin(c: &mut Cursor, lvl: usize) -> R<Expr> {
    if lvl >= LEVELS.len() {
        return parse_exp(c);
    }
    let mut l = parse_bin(c, lvl + 1)?;
    let start = l.span.start as usize;
    loop {
        c.ws(false);
        let op = LEVELS[lvl].iter().find(|o| {
            c.starts_with(o)
                && !(**o == "-" && c.peek_at(1) == '>')
                && !(o.len() == 1 && matches!(**o, "|" | "&" | "*") && c.peek_at(1) == o.chars().next().unwrap())
                && !(**o == "<" && c.peek_at(1) == '<')
                && !(**o == ">" && c.peek_at(1) == '>')
        });
        // 07 §2 (2026-11-29): `e as T` in imperative scope — TypeScript's, read by the projection alone: the tree holds `e`
        // (re-check 16, app c01: …and on a list, a record or a literal written out, wherever it is written)
        if op.is_none() && LEVELS[lvl][0] == "<=" && (c.stmt_depth > 0 || matches!(l.k, ExprKind::Arr(_) | ExprKind::Rec(_) | ExprKind::Lit(_))) && c.starts_with("as") && c.peek_at(2).is_whitespace() && !c.rest()[2..].trim_start().starts_with('=') {
            c.i += 2;
            c.ws(false);
            let t = parse_as_type(c)?;
            l.cast = Some(match l.cast.take() {
                Some(was) => format!("{was} as {t}"),
                None => t,
            });
            continue;
        }
        // `in` and `instanceof`, words, beside the comparisons
        let op = match op {
            Some(o) => *o,
            None if LEVELS[lvl][0] == "<=" => match ["instanceof", "in"].into_iter().find(|w| c.starts_with(w) && !is_ident_char(c.peek_at(w.len()))) {
                Some(w) => w,
                None => return Ok(l),
            },
            None => return Ok(l),
        };
        let op = &op;
        if matches!(*op, "+" | "-") && c.peek_at(1) == op.chars().next().unwrap() {
            return c.fail(&format!("`{op}{op}` after an operand is the update operator, which .rx removes (07 §3) — not two signs, which are `a {op} {op}b`"));
        }
        c.i += op.len();
        c.ws(true);
        let r = parse_bin(c, lvl + 1)?;
        let op = match *op {
            "===" => "==",
            "!==" => "!=",
            o => o,
        };
        l = Expr::new(ExprKind::Bin { op: op.to_string(), l: Box::new(l), r: Box::new(r) }, Span::new(start, c.i));
    }
}
/// 07 §2 (2026-11-29): the type after `as` — names with their dots and type arguments, `[]`, unions and intersections of
/// them, literal types, `const`, a parenthesized type: what TypeScript reads there, up to the first token that is not a
/// type's. One leaf, as a written type is (CP-8a). `ref/src/parse.ts` `parseAsType`.
fn parse_as_type(c: &mut Cursor) -> R<String> {
    let start = c.i;
    fn fail<T>(c: &Cursor) -> R<T> {
        c.fail("the type after `as`: a name, `T[]`, `A | B`, a literal type, `const` (07 §2)")
    }
    fn word(c: &mut Cursor) -> Option<String> {
        let m = IDENT.find(c.rest())?;
        let w = m.as_str().to_string();
        c.i += w.len();
        Some(w)
    }
    fn atom(c: &mut Cursor) -> R<()> {
        c.ws(false);
        let ch = c.peek();
        if ch == '(' {
            let Some(end) = closes(c.src, c.i) else { return fail(c) };
            c.i = end;
        } else if matches!(ch, '\'' | '"' | '`') {
            c.i = token_end(c.src, c.i);
        } else if ch.is_ascii_digit() || ch == '-' {
            c.i += 1;
            while c.peek().is_ascii_digit() || c.peek() == '.' {
                c.i += 1;
            }
        } else {
            let Some(w) = word(c) else { return fail(c) };
            if matches!(w.as_str(), "keyof" | "typeof" | "readonly") {
                return atom(c);
            }
            while c.peek() == '.' {
                c.i += 1;
                if word(c).is_none() {
                    return fail(c);
                }
            }
        }
        loop {
            if c.peek() == '<' {
                let Some(end) = closes(c.src, c.i) else { return fail(c) };
                c.i = end;
                continue;
            }
            if c.starts_with("[]") {
                c.i += 2;
                continue;
            }
            return Ok(());
        }
    }
    atom(c)?;
    loop {
        let save = c.i;
        c.ws(false);
        if (c.peek() == '|' && c.peek_at(1) != '|') || (c.peek() == '&' && c.peek_at(1) != '&') {
            c.i += 1;
            atom(c)?;
            continue;
        }
        c.i = save;
        break;
    }
    let raw = &c.src[start..c.i];
    let t = js_trim(raw).to_string();
    let lead = raw.len() - raw.trim_start_matches(js_ws).len();
    c.leaf(Span::new(start + lead, start + lead + t.len()));
    Ok(t)
}
/// `**`, right to left; JavaScript refuses a unary operator written before its left side without parentheses
/// (`-a ** b`), and so does .rx.
fn parse_exp(c: &mut Cursor) -> R<Expr> {
    c.ws(true);
    let at = c.i;
    let l = parse_unary(c)?;
    c.ws(false);
    if !c.starts_with("**") || c.starts_with("**=") {
        return Ok(l);
    }
    let prefixed = c.src[at..].starts_with(|ch: char| matches!(ch, '!' | '-' | '+' | '~')) || matches!(&l.k, ExprKind::Un { .. } | ExprKind::Await { .. } | ExprKind::Latest(_) | ExprKind::Pending(_) | ExprKind::Peek(_) | ExprKind::Pre { .. } | ExprKind::Throw(_) | ExprKind::Use(_)) && !is_parened(c, &l);
    if prefixed {
        return c.fail("a unary operator before the left side of `**` needs parentheses, as in JavaScript: `(-a) ** b` or `-(a ** b)` (07 §3)");
    }
    c.i += 2;
    c.ws(true);
    let r = parse_exp(c)?;
    Ok(Expr::new(ExprKind::Bin { op: "**".into(), l: Box::new(l), r: Box::new(r) }, Span::new(at, c.i)))
}
fn parse_unary(c: &mut Cursor) -> R<Expr> {
    c.ws(true);
    let start = c.i;
    if c.eat("!") {
        return Ok(ex(start, ExprKind::Un { op: "!".into(), e: Box::new(parse_unary(c)?) }, c));
    }
    if (c.starts_with("--") || c.starts_with("++")) && c.peek_at(2) != '>' {
        return c.fail(&format!("`{}` is the update operator, which .rx removes (07 §3) — not two signs, which are `{}({}x)`", &c.rest()[..2], &c.rest()[..1], &c.rest()[..1]));
    }
    for (sym, op) in [("-", "-"), ("+", "+"), ("~", "~")] {
        if c.starts_with(sym) && c.peek_at(1) != '>' {
            c.bump();
            return Ok(ex(start, ExprKind::Un { op: op.into(), e: Box::new(parse_unary(c)?) }, c));
        }
    }
    for op in ["typeof", "void"] {
        if c.keyword(op) {
            c.ws(true);
            return Ok(ex(start, ExprKind::Un { op: op.into(), e: Box::new(parse_unary(c)?) }, c));
        }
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
    if c.form("peek") {
        c.ws(true);
        return Ok(ex(start, ExprKind::Peek(Box::new(parse_unary(c)?)), c));
    }
    if c.form("await") {
        let stream = c.eat("*");
        c.ws(true);
        let e = parse_unary(c)?;
        c.ws(false);
        if c.eat("->") {
            c.ws(true);
            let init = parse_unary(c)?;
            return Ok(ex(start, ExprKind::Await { e: Box::new(e), init: Some(Box::new(init)), stream }, c));
        }
        return Ok(ex(start, ExprKind::Await { e: Box::new(e), init: None, stream }, c));
    }
    if c.form("latest") {
        c.ws(true);
        return Ok(ex(start, ExprKind::Latest(Box::new(parse_unary(c)?)), c));
    }
    if c.form("throw") {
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
/// 07 §3 (2026-11-30, the fourth review's N4-7): a template right after an expression on its line is JavaScript's tagged
/// template, which `.rx` does not write — read as two statements before, the template's string had `.tags.push(…)` applied.
/// `ref/src/parse.ts` `TAGGED`.
const TAGGED: &str = "a tagged template, `f`…``, is a call of `f` with the template's pieces, which .rx does not write: call the function with the value it needs, `f(x)`, or give it the text a template makes, `f(`…${x}…`)` (07 §3)";
re!(TAGGED_AHEAD, r"^[ \t]*`");
fn parse_postfix(c: &mut Cursor) -> R<Expr> {
    let mut e = parse_primary(c)?;
    let start = e.span.start as usize;
    let mut targs: Option<String> = None;
    loop {
        chain_continues(c);
        if c.eat("?.") {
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
                Some((text, _)) if match &c.known { Known::No => false, Known::Names(n) => !names_type(&text, n), Known::All => true } => return Ok(e),
                Some((text, len)) => {
                    c.type_args = true;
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
                args.push(parse_arg(c)?);
                c.ws(true);
                if !c.eat(",") {
                    break;
                }
                c.ws(true);
            }
            c.expect(")")?;
            e = Expr::new(ExprKind::Call { f: Box::new(e), args, targs: targs.take(), make: false }, Span::new(start, c.i));
        } else if TAGGED_AHEAD.is_match(c.rest()) {
            // the fourth review's N4-7: read as two statements, it was mis-compiled
            c.ws(false);
            return c.fail(TAGGED);
        } else {
            return Ok(e);
        }
    }
}
/// 07 §3: a member chain may go on on the next line, a line that begins with `.name` or `?.` (a formatter's way to break
/// a long chain): the cursor is moved there. Elsewhere, and where the next line begins otherwise, it stays.
fn chain_continues(c: &mut Cursor) {
    let save = c.i;
    c.ws(true);
    let r = c.rest();
    let next = |n: usize| r[n..].chars().next().unwrap_or('\0');
    let on = c.src[save..c.i].contains('\n') && ((r.starts_with('.') && (next(1).is_ascii_alphabetic() || next(1) == '_' || next(1) == '$')) || (r.starts_with("?.") && !next(2).is_ascii_digit()));
    if !on {
        c.i = save;
    }
}
/// 07 §3 (2026-12-02, the seventh review's b02): a choice may go on on the next line, a line that begins with `?` (not
/// `?.`, `??`): Prettier's layout of a long one (`cond\n  ? a\n  : b`). No line of .rx could begin so before.
fn ternary_continues(c: &mut Cursor) {
    let save = c.i;
    c.ws(true);
    let on = c.src[save..c.i].contains('\n') && c.peek() == '?' && c.peek_at(1) != '.' && c.peek_at(1) != '?';
    if !on {
        c.i = save;
    }
}
fn parse_primary(c: &mut Cursor) -> R<Expr> {
    c.ws(true);
    let start = c.i;
    if STYLE.is_match(c.rest()) {
        c.i += "<style".len();
        c.ws(true);
        if !c.eat(">") {
            return c.fail("CSS-5: a class map is `<style>…</style>`, with no attributes");
        }
        let Some(end) = c.rest().find("</style>") else { return c.fail("expected </style>") };
        let css = c.rest()[..end].to_string();
        c.i += end + "</style>".len();
        return Ok(ex(start, ExprKind::StyleMap { css }, c));
    }
    if SERVER_FN_EXPR.is_match(c.rest()) {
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
        let body = parse_block(c)?;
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
                cook_escape(c, &mut s)?;
                continue;
            }
            if c.peek() == '\r' {
                // 07 §3a: a template's line end is a line feed, as JavaScript cooks it (`\r\n` and `\r` alike)
                c.bump();
                c.eat("\n");
                s.push('\n');
                continue;
            }
            if !c.eof() {
                s.push(c.peek());
            }
            c.bump();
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
                cook_escape(c, &mut s)?;
                continue;
            }
            if c.peek() == '\n' || c.peek() == '\r' {
                return c.fail("a quoted string ends on its line: a line break in it is `\\n`, or the string is a template (07 §3a)");
            }
            s.push(c.peek());
            c.bump();
        }
        c.expect(&ch.to_string())?;
        return Ok(ex(start, ExprKind::Lit(Lit::Str(s)), c));
    }
    if ch.is_ascii_digit() || (ch == '.' && c.peek_at(1).is_ascii_digit()) {
        return match crate::lex::read_number(c.rest()) {
            Ok((len, lit)) => {
                c.i += len;
                Ok(ex(start, ExprKind::Lit(lit), c))
            }
            Err((off, msg)) => {
                c.i += off;
                c.fail(&msg)
            }
        };
    }
    if ch == '/' {
        return match crate::lex::read_regex(c.rest()) {
            Ok((len, lit)) => {
                c.i += len;
                Ok(ex(start, ExprKind::Lit(lit), c))
            }
            Err((off, msg)) => {
                c.i += off;
                c.fail(&msg)
            }
        };
    }
    if c.eat("(") {
        c.ws(true);
        let e = parse_seq(c)?;
        c.ws(true);
        c.expect(")")?;
        c.parened.insert((e.span.start, e.span.end));
        return Ok(e);
    }
    // 10 SV-7a (2026-11-29): `new Date(…)`, a built-in that says it is made so
    if c.keyword("new") {
        c.ws(true);
        let ns = c.i;
        let Some(name) = c.ident() else { return c.fail("`new Name(…)`: a built-in that is made, `new Date(…)` (10 SV-7a)") };
        let f = ex(ns, ExprKind::Id(name.clone()), c);
        c.ws(false);
        if c.starts_with("<") {
            // (2026-11-30, the third review's R3-8: the line this gave for a Set, `source seen: Set<…> := new Set()`, did
            // not compile — `new` makes a Date alone, 10 SV-7a)
            return c.fail(&if name == "Date" {
                format!("`new {name}<…>`: a type argument is not written at `new` — the value's type is said where it is declared, `source at: {name} := new {name}(…)` (07 §2, 10 SV-7a)")
            } else {
                // (R9-4, 2026-12-04: since SV-7a's class rows, `new` makes a class a JavaScript import gives — what this
                // said of a `.js` module's factory was stale)
                format!("`new {name}<…>`: a type argument is not written at `new` — the value's type is said where it is held, `x: {name}<…> = new {name}(…)` (an equation) or `source x: {name}<…> := …` (07 §2, 10 SV-7a)")
            });
        }
        if c.starts_with(".") {
            return c.fail(&format!("`new {name}.…`: `new` makes a built-in .rx binds by its own name (`new Date(…)`, 10 SV-7a); a member of a namespace (`Intl.NumberFormat`) is made in a JavaScript module the program imports, or the value's own method does it (`n.toLocaleString(…)`)"));
        }
        if !c.starts_with("(") {
            return c.fail(&format!("`new {name}` is written with its arguments, `new {name}(…)` (10 SV-7a)"));
        }
        c.bump();
        c.ws(true);
        let mut args = vec![];
        while !c.starts_with(")") {
            args.push(parse_arg(c)?);
            c.ws(true);
            if !c.eat(",") {
                break;
            }
            c.ws(true);
        }
        c.expect(")")?;
        return Ok(ex(start, ExprKind::Call { f: Box::new(f), args, targs: None, make: true }, c));
    }
    if c.eat("[") {
        c.ws(true);
        let mut items = vec![];
        while !c.starts_with("]") {
            let s0 = c.i;
            if c.eat("...") {
                c.ws(true);
                items.push(ex(s0, ExprKind::Spread(Box::new(parse_expr(c)?)), c));
            } else {
                items.push(parse_expr(c)?);
            }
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
            let k0 = c.i;
            let key = match c.ident() {
                Some(k) => k,
                None => {
                    if c.peek() == '"' || c.peek() == '\'' {
                        match leaf(c)?.k {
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
                let v = parse_expr(c)?;
                fields.push(Field::Kv { key, v });
            } else {
                fields.push(Field::Kv { v: Expr::new(ExprKind::Id(key.clone()), Span::new(k0, k0 + key.len())), key });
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
    if (c.i == 0 || c.src.as_bytes()[c.i - 1] == b'\n') && looks_like_decl(c) {
        // 07 §3: a line break ends a declaration, so the expression it needs is not there — the next line is a declaration
        // of its own (`export error E(id) =>` at the end of its line). Said where it is missing, by every parse (ref/mutants
        // F3: the strict parse read `export` as a name, the editor's refused the next line)
        let at = c.i;
        c.i = c.src[..at].trim_end_matches(js_ws).len();
        let msg = "expression (a line break ends a declaration, 07 §3: the next line is a declaration of its own)";
        if !c.recover {
            return c.fail(msg);
        }
        c.note(msg);
        c.i = at;
        return Ok(ex(start, ExprKind::Id(String::new()), c));
    }
    if let Some(id) = c.ident() {
        return Ok(ex(start, ExprKind::Id(id), c));
    }
    if c.recover {
        // a missing expression; what follows (on its own line) is the next declaration's
        c.note("expression");
        return Ok(ex(start, ExprKind::Id(String::new()), c));
    }
    c.fail("expression")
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
    let mut out: Vec<Markup> = vec![];
    let in_element = matches!(close, Close::Tag(_));
    let close_text = match &close {
        Close::Top => None,
        Close::Brace => Some("}".to_string()),
        Close::Tag(t) => Some(t.clone()),
    };
    let mut text0 = 0;
    loop {
        if in_element {
            // 07 §4: the text up to the next node, as Solid's JSX reads it (`jsx_text`)
            let s0 = c.i;
            text0 = s0;
            while !c.eof() && !"<{}".contains(c.peek()) {
                c.bump();
            }
            let t = jsx_text(&c.src[s0..c.i]);
            if !t.is_empty() {
                out.push(Markup::new(MarkupKind::Text(t), Span::new(s0, c.i)));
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
        let m0 = c.i;
        if c.starts_with("<") {
            let mut m = parse_element(c)?;
            m.span = Span::new(m0, c.i);
            out.push(m);
            continue;
        }
        if c.starts_with("{") {
            let child = (|| -> R<Markup> {
                c.bump();
                c.ws(true);
                if let Some(mut ctl) = parse_control(c)? {
                    c.ws(true);
                    c.expect("}")?;
                    ctl.span = Span::new(m0, c.i);
                    return Ok(ctl);
                }
                let e = parse_expr(c)?;
                c.ws(true);
                c.expect("}")?;
                Ok(Markup::new(MarkupKind::Read(e), Span::new(m0, c.i)))
            })();
            match child {
                Ok(m) => out.push(m),
                Err(err) => return if in_element { braceless_control(c, text0, m0, err) } else { Err(err) },
            }
            continue;
        }
        if !in_element {
            if let Some(mut ctl) = parse_control(c)? {
                ctl.span = Span::new(m0, c.i);
                out.push(ctl);
                continue;
            }
        }
        if matches!(close, Close::Top) && looks_like_decl(c) {
            return c.fail("declaration after markup: a block is declarations, then its view");
        }
        let mut s = String::new();
        while !c.eof() && !"<{}\n".contains(c.peek()) {
            s.push(c.peek());
            c.bump();
        }
        if c.peek() == '\n' || c.eof() {
            s = s.trim_end_matches([' ', '\t', '\r']).to_string();
        }
        if !in_element {
            if js_trim(&s).is_empty() {
                if c.peek() == '}' {
                    return c.fail("expected a declaration or markup");
                }
                if c.peek() == '\n' {
                    c.bump();
                }
                continue;
            }
            if s.contains(":=") {
                return c.fail("W-2: write in reactive scope (no statement position)");
            }
            return c.fail("expected a declaration or markup");
        }
        // in an element, what is left here is a stray `}`: the text before it was read above
        return c.fail("expected a declaration or markup");
    }
}
/// 07 §4: a run of JSX text as Solid's compiler reads it (its `trim_jsx_text`, Babel's `trimWhitespace`): `\r` dropped;
/// where the run holds a line break, each line after the first loses its leading white space, the lines that are only
/// white space go, and the rest are joined by a space; then every run of white space is one space. So `<span> · note`
/// keeps its space, and the indentation between elements is nothing.
pub fn jsx_text(raw: &str) -> String {
    let text = raw.replace('\r', "");
    let text = if text.contains('\n') {
        text.split('\n').enumerate().map(|(i, l)| if i > 0 { l.trim_start_matches(js_ws) } else { l }).filter(|l| !l.chars().all(js_ws)).collect::<Vec<_>>().join(" ")
    } else {
        text
    };
    let (mut out, mut ws) = (String::with_capacity(text.len()), false);
    for ch in text.chars() {
        if js_ws(ch) {
            if !ws {
                out.push(' ');
            }
            ws = true;
        } else {
            out.push(ch);
            ws = false;
        }
    }
    out
}

/// Control forms of a view: `if c { … } else if d { … } else { … }`, `for x in e { … }`, `loading … { … }`, `errored …`, `portal …`.
/// 07 §4: a control form written inside an element without the braces it needs there (`<main> errored fallback(e) { … }
/// { … } </main>`): its words are read as the element's text, and the block after them as an expression child, which
/// fails inside the block (`expected '}' near 'class="error">…'`). Where the child does not parse and the text before
/// it ends with a control form's word that, read from there, is a whole control form, the failure says so, at the word;
/// anything else keeps the expression's failure. Only a failure is changed: no program parses otherwise than before.
fn braceless_control<T>(c: &mut Cursor, text0: usize, brace: usize, err: ParseError) -> R<T> {
    let raw = &c.src[text0.min(brace)..brace];
    let line = raw.rfind('\n').map_or(raw, |n| &raw[n + 1..]);
    let lead = line.len() - line.trim_start().len();
    let kw: String = line[lead..].chars().take_while(|ch| ch.is_ascii_alphabetic()).collect();
    if !matches!(kw.as_str(), "if" | "for" | "loading" | "errored") {
        return Err(err);
    }
    let (at, was) = (brace - line.len() + lead, c.i);
    c.i = at;
    if !matches!(parse_control(c), Ok(Some(_))) {
        c.i = was; // a recovering parse goes on from where the failure left it
        return Err(err);
    }
    c.i = at;
    c.fail(&format!("`{kw} …` inside an element is a child, written in braces: `{{{kw} … {{ … }}}}` — without them its words are the element's text and the block after them an expression (07 §4)"))
}

fn parse_control(c: &mut Cursor) -> R<Option<Markup>> {
    let save = c.i;
    let mk = |kind| Some(Markup::new(kind, Span::NONE));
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
            err_name = Some(c.bound("error name")?);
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
                    Some(n) if !KEYWORDS.contains(n.as_str()) => params.push(c.binds(n)),
                    _ => {
                        ok = false;
                        break;
                    }
                }
                c.ws(true);
                // (2026-12-01, the sixth review's N6-10: `view (r: Row)` was a bare "expected '}'")
                if c.starts_with(":") {
                    let n = params.last().cloned().unwrap_or_default();
                    return c.fail(&format!("view ({n}: …): a render prop's parameters are names alone — what each holds is what the component's prop declares (`children: ({n}: Row) => View`), and TypeScript reads it there: write `view ({n}) {{ … }}` (09 MO-11k)"));
                }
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
        // RG-2b (2026-11-29): `for (x, i) in xs` names the row's index as well, an equation (Solid's `<For>` index accessor)
        let paren = c.eat("(");
        if paren {
            c.ws(true);
        }
        let name = c.bound("for name")?;
        c.ws(true);
        let mut index = None;
        if paren {
            c.expect(",")?;
            c.ws(true);
            index = Some(c.bound("for index")?);
            c.ws(true);
            c.expect(")")?;
            c.ws(true);
        }
        if !c.keyword("in") {
            return c.fail("in");
        }
        c.ws(true);
        let xs = parse_expr(c)?;
        c.ws(true);
        c.expect("{")?;
        let (decls, body) = parse_block_body(c)?;
        return Ok(mk(MarkupKind::Mfor { name, index, xs, decls, body }));
    }
    Ok(None)
}
/// MO-1: an import is the module's — in a block it was read as a declaration no loader resolves, bound as a JS import with
/// no declaration, and each use of its names was refused instead (ref/mutants F6). The same words in `ref/src/parse.ts`.
const IMPORT_IN_BLOCK: &str = "an import is the module's: it is written at the top level, with the module's other imports, and not in a block (09 MO-1) — move it above";
/// A reactive block body: declarations, then markup, up to the closing `}` (03).
fn parse_block_body(c: &mut Cursor) -> R<(Vec<Decl>, Vec<Markup>)> {
    let mut decls = vec![];
    loop {
        c.ws(true);
        if !looks_like_decl(c) {
            break;
        }
        if c.starts_with("import ") {
            return c.fail(IMPORT_IN_BLOCK);
        }
        let at = c.i;
        decls.extend(parse_decls1(c)?);
        c.ws(true);
        c.eat(";");
        c.progress(at, "declaration")?;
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
        || c.starts_with("deferred ")
        || c.starts_with("action ")
        || c.starts_with("provide ")
        || c.starts_with("context ")
        || c.starts_with("import ")
        || c.starts_with("export ")
        || c.starts_with("type ")
        || c.starts_with("interface ")
        || ERROR_DECL.is_match(c.rest())
        || SERVER_DECL.is_match(c.rest())
        || {
            let id = c.ident();
            c.ws(false);
            match id {
                Some(id) if !is_kw(&id) => {
                    if c.peek() == ':' && c.peek_at(1) != '=' {
                        true
                    } else {
                        (c.peek() == '=' && c.peek_at(1) != '=') || EQ_KEY.is_match(c.rest())
                    }
                }
                _ => false,
            }
        };
    c.i = save;
    r
}
/// A component declared with a small letter (the same words in `ref/src/parse.ts`).
fn lower_component(name: &str) -> String {
    let mut cap = name.chars();
    let cap: String = cap.next().map(|f| f.to_uppercase().chain(cap).collect()).unwrap_or_default();
    format!("component name: a component's name begins with a capital, `component {cap}(…)` — a tag that begins with a small letter is an element (RG-4a), so `<{name}>` would not apply it")
}
/// An attribute's name that ends at its `:`, and what to write instead (the same words in `ref/src/parse.ts`).
fn attr_namespace(name: &str, then_eq: bool) -> String {
    let bare = name.trim_end_matches(':');
    if then_eq && name.ends_with(':') {
        format!("attr: an attribute is given its value with `=`, not `:=` — `{bare}=…` (`{name}` names no attribute: a namespaced one is `on:click`, `prop:value`)")
    } else {
        format!("attr: `{name}` names no attribute — a namespaced one has a name after its `:`, `on:click`, `prop:value`")
    }
}
fn parse_element(c: &mut Cursor) -> R<Markup> {
    c.expect("<")?;
    let mk = |kind| Markup::new(kind, Span::NONE);
    if c.eat(">") {
        let children = parse_markup(c, Close::Tag(String::new()))?;
        return Ok(mk(MarkupKind::El { tag: String::new(), attrs: vec![], children }));
    }
    let Some(tag) = c.tag_name() else { return c.fail("tag") };
    if tag == "style" {
        c.ws(true);
        if !c.eat(">") {
            return c.fail(if c.rest().starts_with("ref") {
                "CSS-5: a class map is a declaration, `styles = <style>…</style>` — TSRX's `<style ref={styles}>` assigns into a variable, and a name here is bound once, by its declaration"
            } else {
                "CSS-1: a <style> takes no attributes: `<style>…</style>`"
            });
        }
        let Some(end) = c.rest().find("</style>") else { return c.fail("expected </style>") };
        let css = c.rest()[..end].to_string();
        c.i += end + "</style>".len();
        return Ok(mk(MarkupKind::Style(css)));
    }
    let mut attrs = vec![];
    loop {
        c.ws(true);
        if c.eat("/>") {
            return Ok(mk(MarkupKind::El { tag, attrs, children: vec![] }));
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
            attrs.push(Attr::new("...".into(), e, span));
            c.ws(true);
            c.expect("}")?;
            continue;
        }
        let Some(name) = c.tag_name() else { return c.fail("attr") };
        if name.ends_with(':') || name.contains("::") {
            // JSX's namespaced name has a part after its `:` (ref/mutants F1: `class:="x"` was read as an attribute `class:`)
            c.i = a0;
            return c.fail(&attr_namespace(&name, c.src[a0 + name.len()..].starts_with('=')));
        }
        let span = Span::new(a0, c.i);
        c.ws(false);
        if !c.eat("=") {
            attrs.push(Attr::new(name, Expr::new(ExprKind::Lit(Lit::Bool(true)), span), span));
            continue;
        }
        c.ws(true);
        if c.eat("{") {
            c.ws(true);
            let e = parse_expr(c)?;
            attrs.push(Attr::new(name, e, span));
            c.ws(true);
            c.expect("}")?;
        } else if let q @ ('"' | '\'') = c.peek() {
            // 07 §3a: an attribute's quoted value is JSX's, its text as written — no escape is cooked (`pattern="\d+"`)
            let s0 = c.i;
            c.bump();
            let Some(end) = c.rest().find(q) else { return c.fail(&format!("expected '{q}'")) };
            let v = c.rest()[..end].to_string();
            c.i += end + 1;
            attrs.push(Attr::new(name, ex(s0, ExprKind::Lit(Lit::Str(v)), c), span));
        } else {
            let e = parse_primary(c)?;
            attrs.push(Attr::new(name, e, span));
        }
    }
    let children = parse_markup(c, Close::Tag(tag.clone()))?;
    Ok(mk(MarkupKind::El { tag, attrs, children }))
}

#[cfg(test)]
mod text {
    use super::*;

    /// A parse error beside a character of several bytes: an offset is a character's (`hint` read the last byte of the
    /// text before; a declaration's words were looked for one byte on).
    #[test]
    fn a_failure_beside_a_wide_character_is_a_parse_error() {
        for ch in ["é", "漢", "😀", "e\u{301}", "\u{feff}", "\u{2028}", "\u{85}"] {
            for src in [format!("x = \"{ch}"), format!("x = \"{ch}\n"), format!("{ch}"), format!("<p>{ch}"), format!("x = 1 + /* {ch}"), format!("x = `{ch}"), format!("{ch}=")] {
                let refused = parse_program(&src).is_err();
                let (_, errors) = parse_program_recovering(&src);
                assert!((refused && !errors.is_empty()) || ch.chars().all(js_ws), "{src:?}"); // (white space is a program)
            }
            for word in ["uses(c)", "instantiates", "provides(c)", "rejects(E)", "renders(H)"] {
                let _ = parse_declarations(&format!("export context c from \"./c.js\"\nexport fn f(): number {ch}{word}\n"));
            }
        }
    }
    /// Newcomer test 2, entry 5: a control form inside an element without its braces (`expected '}' near
    /// 'class="error">App er'`) says so, at its word; braced it parses; prose that only starts like one keeps its own
    /// failure. ref/units.ts has the same unit.
    #[test]
    fn a_control_form_inside_an_element_without_braces_says_so() {
        let said = |kids: &str| match parse_program(&format!("export default component App() {{\n  <main>\n    {kids}\n  </main>\n}}\n")) {
            Ok(_) => "ok".to_string(),
            Err(e) => e.0,
        };
        let errored = said("errored fallback(e) { <p class=\"error\">App error: {e.message}</p> } {\n      <p>ok</p>\n    }");
        assert!(errored.contains("line 3: `errored …` inside an element is a child, written in braces: `{errored … { … }}`") && errored.contains("07 §4"), "{errored}");
        assert!(said("loading fallback { <p>…</p> } { <p>ok</p> }").contains("`loading …` inside an element"));
        assert!(said("for x in [1, 2] { <b>{x}</b> }").contains("`for …` inside an element"));
        assert_eq!(said("{errored fallback(e) { <p>{e.message}</p> } { <p>ok</p> }}"), "ok");
        assert_eq!(said("if you can {\"read\"} this"), "ok");
        assert!(!said("loading { a b }").contains("inside an element"));
    }
    /// An editor's parse of a block that is not closed ends: a missing expression is an empty one, and no statement.
    #[test]
    fn an_open_block_ends() {
        for src in ["action a() {", "effect () {", "action a() { if (x) {", "export default component App() { <p onClick={() => {", "x = draft(1) {", "action a() { try {", "action a() { for (const x of xs) {", "server fn f() {"] {
            for tail in ["", "\n", "é", " let", " let x =", " n :=", " x.", " ;"] {
                let (_, errors) = parse_program_recovering(&format!("{src}{tail}"));
                assert!(!errors.is_empty(), "{src}{tail}");
            }
        }
    }
}
#[cfg(test)]
mod recovering {
    use super::*;

    fn names(p: &Program) -> Vec<String> {
        p.decls.iter().filter_map(|d| d.name().map(|n| n.to_string())).collect()
    }

    #[test]
    fn an_arrow_whose_braces_are_a_record_notes_nothing() {
        // C8 (2026-11-27): the block attempt's notes were kept when the body was read as a record, so rx-tsc said PARSE
        let src = "export default component App() {\n  source items := { name: \"a\" }\n  <button onClick={() => { items := its => { ...its, name: \"b\" } }}>{items.name}</button>\n}\n";
        let (_, errs) = parse_program_recovering(src);
        assert!(errs.is_empty(), "{errs:?}");
        assert!(parse_program(src).is_ok());
    }

    /// A declaration file's rows are kept by its whole text: a text that differs anywhere is parsed, and what is kept is
    /// what the parser answers.
    #[test]
    fn declarations_are_kept_by_their_whole_text() {
        let kept = |s: &str| format!("{:?}", parse_declarations(s).unwrap());
        let parsed = |s: &str| format!("{:?}", parse_declaration_rows(s).unwrap().0);
        let a = "export pure fn load(id: string): Promise<string>\nexport error Gone\n";
        let b = a.replace("id: string", "id: number"); // as long, the same first words and the same last row
        assert_eq!(a.len(), b.len());
        for s in [a, &b, a, &b] {
            assert_eq!(kept(s), parsed(s), "{s}");
        }
        assert_ne!(kept(a), kept(&b));
    }

    /// The fourth review's N4-2: `=` in a `switch`'s case was read, by the editor's parse, as an empty statement before it,
    /// for ever (`rxc check` never answered; the WebAssembly build ran out of memory). Every loop that reads parts one
    /// after another reads something on each turn or stops (`Cursor::progress`): each form answers ASSIGNMENT, as
    /// `ref/` does, in both parses.
    #[test]
    fn a_turn_that_reads_nothing_is_a_parse_error() {
        for body in ["switch (n) { case 2: n = 3 }", "switch (n) { case 2: { n = 3; break } }", "switch (n) { case 2: n = 3; break }", "switch (n) { default: n += 1 }", "if (n == 2) { n = 3 }", "n = 3", "let r = 1; r = 2"] {
            let src = format!("export default component App() {{\n  source n := 0\n  <button onClick={{() => {{ {body} }}}}>{{n}}</button>\n}}\n");
            let strict = parse_program(&src).expect_err(&src);
            assert_eq!(strict.3, "ASSIGNMENT", "{body}: {}", strict.0);
            let (_, errs) = parse_program_recovering(&src);
            assert!(errs.iter().any(|e| e.3 == "ASSIGNMENT"), "{body}: {errs:?}");
        }
        assert_eq!(parse_stmts("switch (n) { case 2: n = 3 }").expect_err("a statement").3, "ASSIGNMENT");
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
    fn a_broken_declaration_is_left_out_and_the_rest_parse() {
        let src = "source a := 1\nfn f(x => x\nb = a + 1\ncomponent Item(props) {\n  <li>{props.x</li>\n}\nexport default component App() {\n  <Item x={b} />\n}\n";
        let (p, errs) = parse_program_recovering(src);
        assert_eq!(names(&p), ["a", "b", "App"]);
        assert_eq!(errs.len(), 2);
        assert!(parse_program(src).is_err());
    }

    /// MO-8d: `component Picker<Option>(…)`, on a member component too; the parameters are the row's text, carried to
    /// its `.d.ts` and to the boundary check, and the props are read as they were
    #[test]
    fn a_component_row_may_have_type_parameters() {
        let src = "export component Picker<Option, G = never>(props: { value?: Option; options: Option[]; onPick?: handler (v: Option) => void }) uses(kit)\nexport component Kit.Row<T extends { id: string }>(props: { row: T })\nexport component Plain(props: { id: string })\n";
        let decls = parse_declarations(src).expect("parses");
        let tps: Vec<Option<&str>> = decls.iter().map(|d| match d { JsDecl::Comp { tparams, .. } => tparams.as_deref(), _ => None }).collect();
        assert_eq!(tps, [Some("<Option, G = never>"), Some("<T extends { id: string }>"), None]);
        let JsDecl::Comp { props, uses, .. } = &decls[0] else { panic!("a component") };
        assert_eq!(props.iter().map(|p| p.name.as_str()).collect::<Vec<_>>(), ["value", "options", "onPick"]);
        assert_eq!(uses, &["kit".to_string()]);
        let dts = crate::dts::declaration_file(&decls);
        assert!(dts.contains("export declare function Picker<Option, G = never>(props: {"), "{dts}");
        assert!(dts.contains("Row: <T extends { id: string }>(props: { row: T; }) => View;"), "{dts}");
        let (check, _) = crate::dts::boundary_file(&decls, "./kit.js");
        assert!(check.contains("type __decl_Picker = <Option, G = never>(props: {"), "{check}");
    }

    /// TY-6: a row that writes a conditional over its type parameters is held as an instance of its type (TypeScript 7.1's
    /// relation of a conditional that distributes, microsoft/TypeScript#64673); every other row as it is written
    #[test]
    fn a_row_with_a_conditional_is_held_as_an_instance() {
        let src = "export pure fn asArray<T>(value: T): (T extends any[] ? T[number] : NonNullable<T>)[]\nexport pure fn pick<const K extends string | number = string>(k: K, f: (x: K extends number ? string : K) => void): void\nexport pure fn same<T extends { id?: string }>(value?: T): T\n";
        let decls = parse_declarations(src).expect("parses");
        let (check, _) = crate::dts::boundary_file(&decls, "./kit.js");
        assert!(check.contains("type __decl_asArray<__Any = unknown> = <T extends __Any>(value: T) => (T extends any[] ? T[number] : NonNullable<T>)[];"), "{check}");
        assert!(check.contains("type __decl_pick<__Any = unknown> = <const K extends (string | number) & __Any>(k: K, f: (x: K extends number ? string : K) => void) => void;"), "{check}");
        assert!(check.contains("type __decl_same = <T extends { id?: string }>(value?: T) => T;"), "{check}");
        assert!(check.contains("const __check_asArray: __decl_asArray = __real.asArray;"), "{check}");
    }

    /// MO-10g (2026-11-29): `pure` before a component prop's function type — the library calls it while it computes; on a
    /// fn's parameter, or deeper in a prop's type, it is refused (`ref/units.ts` a_pure_prop_is_a_component_word)
    #[test]
    fn a_pure_prop_is_a_component_word() {
        let decls = parse_declarations("export component G(props: { measure?: pure (w: number) => void; commit?: (v: number) => void })\n").expect("parses");
        let JsDecl::Comp { props, .. } = &decls[0] else { panic!("a component") };
        assert_eq!(props.iter().map(|p| (p.name.as_str(), p.callback, p.pure, p.pure_word, p.ty.as_deref())).collect::<Vec<_>>(), [("measure", false, true, true, Some("(w: number) => void")), ("commit", false, true, false, Some("(v: number) => void"))]);
        for bad in ["export fn f(cmp: pure (a: number) => number): number\n", "export component H(props: { o: { f: pure () => void } })\n", "export component K(props: { n: pure number })\n"] {
            assert!(parse_declarations(bad).is_err_and(|e| e.0.contains("`pure`")), "{bad}");
        }
    }
    /// MO-8o: `props: Kit.SelectProps<Option> & { … }` — the props are the type the library declares, TypeScript's
    /// text, and the record after `&` its fields that carry words; a record alone is read as it was
    #[test]
    fn a_component_row_may_name_its_props_type() {
        let src = "export type PickerProps<O> = { value?: O; options: O[]; onPick?: (v: O) => void; label?: string }\nexport component Picker<Option>(props: PickerProps<Option> & { onPick?: handler (v: Option) => void; item?: Component }) uses(kit)\nexport component Kit.Row(props: import(\"./kit.js\").RowProps<{ a: \")\" } & { b: 1 }>)\nexport component Plain(props: { id: string })\nexport context kit\n";
        let decls = parse_declarations(src).expect("parses");
        let types: Vec<Option<&str>> = decls.iter().filter_map(|d| match d { JsDecl::Comp { props_type, .. } => Some(props_type.as_deref()), _ => None }).collect();
        // MO-8x: the file's own alias is read written out, its argument in place of its parameter
        assert_eq!(types, [Some("{ value?: Option; options: Option[]; onPick?: (v: Option) => void; label?: string }"), Some("import(\"./kit.js\").RowProps<{ a: \")\" } & { b: 1 }>"), None]);
        let JsDecl::Comp { props, uses, .. } = &decls[1] else { panic!("a component") };
        assert_eq!(props.iter().map(|p| (p.name.as_str(), p.callback, p.component)).collect::<Vec<_>>(), [("onPick", true, false), ("item", false, true)]);
        assert_eq!(uses, &["kit".to_string()]);
        let JsDecl::Comp { props, .. } = &decls[2] else { panic!("a component") };
        assert!(props.is_empty());
        let dts = crate::dts::declaration_file(&decls);
        assert!(dts.contains("export declare function Picker<Option>(props: { value?: Option; options: Option[]; onPick?: (v: Option) => void; label?: string } & { onPick?: (v: Option) => void; item?: Component; }): View;"), "{dts}");
        assert!(dts.contains("Row: (props: import(\"./kit.js\").RowProps<{ a: \")\" } & { b: 1 }>) => View;"), "{dts}");
        let (check, _) = crate::dts::boundary_file(&decls, "./kit.js");
        assert!(check.contains("type __decl_Picker = <Option>(props: { value?: Option; options: Option[]; onPick?: (v: Option) => void; label?: string } & NoInfer<{ onPick?: (v: Option) => void; item?: Component; }>) => any;"), "{check}");
        assert!(parse_declarations("export component A(props: & { a: string })\n").is_err());
        // a type that begins with a record is a type all the same: the record that closes the props is the last
        let decls = parse_declarations("export component B(props: { id: string } & Extra & { onPick?: handler () => void })\nexport component C(props: { id: string } & Extra)\n").expect("parses");
        let got: Vec<(Option<&str>, usize)> = decls.iter().map(|d| match d { JsDecl::Comp { props_type, props, .. } => (props_type.as_deref(), props.len()), _ => (None, 0) }).collect();
        assert_eq!(got, [(Some("{ id: string } & Extra"), 1), (Some("{ id: string } & Extra"), 0)]);
    }

    /// MO-11a, MO-10b: TypeScript's `readonly` before a declared prop is a modifier, not part of its name — a library's
    /// props are often an interface of `readonly` fields, and a draft writes them as declared — and a prop may itself be
    /// named `readonly` (an input's).
    #[test]
    fn a_declared_prop_may_be_readonly() {
        let decls = parse_declarations("export component Group(props: { readonly children?: View; readonly id?: string | undefined; readonly onPick?: handler (v: string) => void; readonly?: boolean; readonly readonly: boolean })\n").expect("parses");
        let JsDecl::Comp { props, .. } = &decls[0] else { panic!("a component") };
        assert_eq!(props.iter().map(|p| (p.name.as_str(), p.optional, p.callback)).collect::<Vec<_>>(), [("children", true, false), ("id", true, false), ("onPick", true, true), ("readonly", true, false), ("readonly", false, false)]);
        let dts = crate::dts::declaration_file(&decls);
        assert!(dts.contains("id?: string | undefined;") && dts.contains("onPick?: (v: string) => void;"), "{dts}");
    }

    /// MO-11t: a prop that takes a view is one typed `View` (alone, optional, or beside a string), other than `children`:
    /// a component given to it by name is applied there. A function giving a view is a render prop, a `Component` a
    /// component value, and neither is read as a view.
    #[test]
    fn a_prop_typed_view_takes_a_component_by_name() {
        let decls = parse_declarations("export component Rows(props: KitProps & { fallback?: View; icon: View | undefined; label?: string | View; children?: View; item: (n: number) => View; as?: Component; either?: View | (() => View); title?: string })\n").expect("parses");
        let JsDecl::Comp { props, .. } = &decls[0] else { panic!("a component") };
        assert_eq!(props.iter().filter(|p| p.view).map(|p| p.name.as_str()).collect::<Vec<_>>(), ["fallback", "icon", "label"]);
        assert_eq!(props.iter().filter(|p| p.render).map(|p| p.name.as_str()).collect::<Vec<_>>(), ["item"]);
    }

    /// MO-8o, TY-6f: each field of the record after a props' type is held against the library's type for that prop —
    /// the prop exists, and the field's type is one the library's takes — with the row's type parameters as types of the
    /// check (a default, else a bound, else a type of its own; `any` where a bound comes back to itself)
    #[test]
    fn a_props_record_is_held_to_the_props_type() {
        let src = "export component Picker<const Option, G = never, T extends Tag = \"div\", K extends keyof K = any, F extends (a: Option) => void = (a: Option) => void, R extends R[]>(props: import(\"./kit.js\").PickerProps<Option, G, T> & { onPick?: handler (v: Option) => void; item?: Component; slot?: any })\nexport component Plain(props: PlainProps)\nexport component Rec(props: { onPick?: handler () => void })\n";
        let decls = parse_declarations(src).expect("parses");
        let (check, checks, overlay) = crate::dts::boundary_checks(&decls, "./kit.js", &[]);
        let held = "interface Option { readonly __rx_type_parameter: \"Option\"; } type G = never; type T = \"div\"; type K = any; type F = (a: Option) => void; type R = any; ";
        let p = "import(\"./kit.js\").PickerProps<Option, G, T>";
        let lines: Vec<&str> = check.lines().collect();
        let ix = crate::ast::LineIndex::new(src);
        assert!(lines.contains(&format!("{{ {held}const __has: __rx_has<{p}, \"onPick\"> = true; }}").as_str()), "{check}");
        assert!(lines.contains(&format!("{{ {held}const __is: __rx_prop<{p}, \"onPick\"> | undefined = undefined as unknown as ((v: Option) => void); }}").as_str()), "{check}");
        assert!(lines.contains(&format!("{{ {held}const __is: __rx_prop<{p}, \"item\"> | undefined = undefined as unknown as (Component); }}").as_str()), "{check}");
        assert!(check.contains("type __rx_prop<P, K extends PropertyKey> = ") && check.contains("type __rx_has<P, K extends PropertyKey> = "), "{check}");
        // a check for each field's name, and for each field's type that is written; every one is the row's
        assert_eq!(overlay.iter().map(|o| (o.prop.as_str(), o.has, ix.of(o.row), o.name.as_str())).collect::<Vec<_>>(), [("onPick", true, 1, "Picker"), ("onPick", false, 1, "Picker"), ("item", true, 1, "Picker"), ("item", false, 1, "Picker"), ("slot", true, 1, "Picker"), ("slot", false, 1, "Picker")]);
        for o in &overlay {
            assert!(lines[o.at - 1].starts_with("{ interface Option") && lines[o.at - 1].contains(&format!("\"{}\"", o.prop)), "{}", lines[o.at - 1]);
            assert!(o.says.contains(&format!("`{}`", o.prop)) && o.says.contains("MO-8o"), "{}", o.says);
        }
        assert!(overlay[1].says.contains("`(v: Option) => void`"), "{}", overlay[1].says);
        // the rows' own checks are as they were: props that are a type alone, or a record alone, have no such line
        assert_eq!(checks.iter().map(|c| (ix.of(c.1), c.2.as_str())).collect::<Vec<_>>(), [(1, "Picker"), (2, "Plain"), (3, "Rec")]);
        let (plain, _, none) = crate::dts::boundary_checks(&parse_declarations("export component Plain(props: PlainProps)\nexport component Rec(props: { onPick?: handler () => void })\n").expect("parses"), "./kit.js", &[]);
        assert!(none.is_empty() && !plain.contains("__rx_prop"), "{plain}");
    }

    /// MO-8b: a fn with several signatures is declared by one row; a second row of its name is refused (it was MO-8p's
    /// overload). The declaration's `.d.ts` and the boundary check hold one row an export.
    #[test]
    fn an_export_has_one_row() {
        for bad in [
            "export pure fn on(ref target: Window, type_: string): () => void\nexport pure fn on(ref target: Document, type_: string, options?: boolean): () => void\n",
            "export fn on(a: number): void\nexport fn on(a: string): void\n",
        ] {
            let e = parse_declarations(bad).expect_err(bad);
            assert!(e.0.contains("declared again: an export has one row"), "{}", e.0);
        }
        let two = "export fn on(a: number | string): void\nexport fn other(): void\n";
        let decls = parse_declarations(two).expect("parses");
        assert_eq!(decls.iter().map(|d| d.name()).collect::<Vec<_>>(), ["on", "other"]);
        let dts = crate::dts::declaration_file(&decls);
        assert_eq!(dts.matches("export declare function on(").count(), 1, "{dts}");
        let (check, checks) = crate::dts::boundary_file(&decls, "./kit.js");
        assert!(check.contains("const __check_on: __decl_on = __real.on;"), "{check}");
        assert_eq!(checks.iter().map(|c| crate::ast::LineIndex::new(two).of(c.1)).collect::<Vec<_>>(), [1, 2]);
        assert_eq!(checks.iter().map(|c| c.1.text(two)).collect::<Vec<_>>(), ["export fn on(a: number | string): void", "export fn other(): void"]);
    }
    /// MO-8i (pruned 2026-11-22): a word no longer in the vocabulary is refused by name, with what says it now — never
    /// read as type text.
    #[test]
    fn a_word_no_longer_in_the_vocabulary_is_refused() {
        for (bad, word) in [
            ("export pure fn f(route: any): any forwards\n", "`forwards`"),
            ("export pure fn f(config: any): Component nests(children in component) joins(path)\n", "`joins("),
            ("export pure fn f(): any instantiates methods(format)\n", "`methods("),
            ("export fn f(): void trusted\n", "`trusted`"),
            ("export component C(props: {}) trusted\n", "`trusted`"),
            ("export pure fn f(options: { template: Component }): any renders(root)\n", "`renders(root"),
            ("export pure fn f(options: { template: Component }): any renders(root, theme)\n", "`renders(root"),
            ("export pure fn f(ref options: { queryFn: tracked () => Promise<any> }): any\n", "`tracked`"),
            ("export component C(props: { onCompare: tracked (v: number) => number })\n", "`tracked`"),
            // a plain part's rows below the result's record or on a tuple's item (a field of the record is MO-10m's,
            // restored 2026-11-29; before a `ref` part they are MO-10l's); `renders` alone
            ("export pure fn useQ(): { inner: { data: fails(Error) any } }\n", "`pending`"),
            ("export pure fn useQ(): { inner: { data: pending ref any } }\n", "`pending`"), // a `ref` below the first level is no part (MO-10b)
            ("export pure fn useQ(): [pending string, () => void]\n", "`pending`"),
            ("export pure fn useQ(): pending fails(Error) string[]\n", "`pending`"),
            ("export pure fn useQ(): { load: () => pending ref string }\n", "`pending`"),
            ("export pure fn createTable(options: { cell: Component }): any renders\n", "`renders` alone"),
            ("export pure fn createTable(options: { cell: Component }): { rows: any[] } renders uses(kit)\n", "`renders` alone"),
            // withdrawn 2026-11-23 (MO-8r, Settled, the third): components that travel in values, and the tree they nest in
            ("export pure fn createRoute(options: { component?: Component }): any renders(later)\n", "`renders(later)`"),
            ("export pure fn createRoute(options: { getParentRoute: () => any; component?: Component }): any renders(later) nests(component under getParentRoute)\n", "`renders(later)`"),
            ("export pure fn createRoute(options: any): any carries\n", "`renders(later)`"),
            ("export component RouterProvider(props: { router: renders any }) provides(router)\nexport context router\n", "`renders(later)`"),
            ("export pure fn createRoute(options: any): Component nests(component under getParentRoute)\n", "`nests(component under parent)`"),
            ("export pure fn createRoute(options: any): any under(getParentRoute in component)\n", "`nests(component under parent)`"),
            ("export component Outlet(props: {}) outlet\n", "`outlet`"),
        ] {
            let e = parse_declarations(bad).expect_err(bad);
            assert!(e.0.contains(word) && e.0.contains("is not a word of a declaration"), "{bad} → {}", e.0);
        }
        // `signal init: T` is no parameter word: the row does not parse
        assert!(parse_declarations("export pure fn makePersisted(signal init: string): [ref string, (v: string) => void]\n").is_err());
        // and a name that is one of them is still a name where a name goes
        let decls = parse_declarations("export pure fn f(signal: string, tracked: boolean, methods?: string[]): { trusted: boolean; forwards: string }\n").expect("parses");
        assert!(matches!(&decls[0], JsDecl::Fn { params, .. } if params == &["signal", "tracked", "methods"]));
        assert!(parse_declarations("export pure fn f(): { pending: ref boolean; fails: number; renders: string; outlet: boolean }\nexport pure fn g(outlet: any, nests: any, later: any): any\n").is_ok());
    }
    /// MO-10l: `pending` and `fails(…)` before a `ref` part of a declared result — the whole result, an item of its tuple,
    /// a field of its record — and nowhere else; the words are taken out of the type text.
    #[test]
    fn an_accessor_that_waits_or_fails_says_so_before_ref() {
        let one = |src: &str| match parse_declarations(src).expect(src).remove(0) {
            JsDecl::Fn { waits, held, ret, shape, instantiates, .. } => (waits, held, ret, shape, instantiates),
            _ => panic!("a fn"),
        };
        let s = |xs: &[&str]| xs.iter().map(|x| x.to_string()).collect::<Vec<_>>();
        let (waits, held, ret, shape, instantiates) = one("export pure fn createJson(url: string): pending fails(HttpError | Error) ref { name: string } uses(http)\nexport context http\n");
        assert_eq!((waits, held.len(), ret.as_deref(), shape == Shape::Part(Part::Ref), instantiates), (Some((true, s(&["HttpError", "Error"]))), 0, Some("{ name: string }"), true, true));
        let (waits, held, ret, ..) = one("export pure fn createStream(want: any): [pending fails(Error) ref MediaStream | undefined, { stop: () => void }]\n");
        assert_eq!((waits, held, ret.as_deref()), (None, vec![("0".to_string(), true, s(&["Error"]))], Some("[MediaStream | undefined, { stop: () => void }]")));
        let (waits, held, ret, ..) = one("export pure fn useQuery(): { data: pending fails(Error) ref string[]; error: fails(Error) ref unknown; readonly isFetching?: pending ref boolean; refetch: () => void }\n");
        assert_eq!((waits, held), (None, vec![("data".to_string(), true, s(&["Error"])), ("error".to_string(), false, s(&["Error"])), ("isFetching".to_string(), true, vec![])]));
        assert_eq!(ret.as_deref(), Some("{ data: string[]; error: unknown; readonly isFetching?: boolean; refetch: () => void }"));
        // MO-10m (2026-11-29): a field of the result's record that waits or fails, no accessor
        let (waits, held, ret, ..) = one("export pure fn useQuery(): { data: pending fails(Error) string[]; status: string; refetch: () => void }\n");
        assert_eq!((waits, held), (None, vec![("data".to_string(), true, s(&["Error"]))]));
        assert_eq!(ret.as_deref(), Some("{ data: string[]; status: string; refetch: () => void }"));
        let (waits, held, ret, ..) = one("export pure fn createSignal(): [ref number, (v: number) => void]\n");
        assert_eq!((waits, held.len(), ret.as_deref()), (None, 0, Some("[number, (v: number) => void]")));
        // a word is one only at the head of a part (2026-11-26; `ref ` was taken out of the text wherever it stood): a string
        // literal, a type argument and a parameter keep theirs
        let (_, _, ret, shape, _) = one("export pure fn label(): \"ref label\"\n");
        assert_eq!((ret.as_deref(), shape == Shape::Part(Part::Value)), (Some("\"ref label\""), true));
        let (_, _, ret, shape, _) = one("export pure fn kinds(): [ref \"ref a\" | \"pending ref b\", \"a, ref b\", Map<\"ref k\", number>]\n");
        assert_eq!((ret.as_deref(), shape == Shape::Items(vec![Part::Ref, Part::Value, Part::Value])), (Some("[\"ref a\" | \"pending ref b\", \"a, ref b\", Map<\"ref k\", number>]"), true));
        let (_, held, ret, ..) = one("export pure fn useQ(): { data: pending ref string, n: number }\n");
        assert_eq!((ret.as_deref(), held), (Some("{ data: string, n: number }"), vec![("data".to_string(), true, vec![])]));
        // … and so do `handler` and `draft`, the words before a function type and before a callback's parameter
        match &parse_declarations("export fn on(kind: \"handler (x)\" | \"draft s: T\", run: handler (e: \"handler (y)\") => void, set: (draft s: { n: number }) => void): void\n").unwrap()[0] {
            JsDecl::Fn { ptypes, cbs, .. } => assert_eq!((ptypes.clone(), cbs.clone()), (vec![Some("\"handler (x)\" | \"draft s: T\"".to_string()), Some("(e: \"handler (y)\") => void".to_string()), Some("(s: { n: number }) => void".to_string())], vec![None, Some((true, vec![])), None])),
            _ => panic!("a fn"),
        }
        assert!(parse_declarations("export fn on(kind: \"handler x\"): void\n").is_ok());
        let w = type_words("{ q: { data: pending fails(E) string; note: \"pending x\" }; n: number }", Words::Props).unwrap();
        assert_eq!((w.text.as_str(), w.held), ("{ q: { data: string; note: \"pending x\" }; n: number }", vec![("q.data".to_string(), true, s(&["E"]))]));
    }

    #[test]
    fn function_types_in_props_and_type_aliases() {
        let src = "type Pick = (id: number) => void\ncomponent Row(props: { id: number; onPick: (id: number) => void; onDrop: Pick }) {\n  source n: number := peek(props.id())\n  <li onClick={() => { props.onPick(n) }}>{n}</li>\n}\nfn twice(x: number): number => x * 2\nexport default component App() {\n  <Row id={twice(1)} onPick={id => { log(id) }} onDrop={id => { log(id) }} />\n}\n";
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
            assert!(looks_like_types(t), "{t} is a type list");
        }
        for t in ["b[c+1]", "b && c", "b ? c : d", "b + c", "b - c", "b * c", "b(c)", "b = c", "b, c + 1", "!b", "b.c(d)", "b[c]()", "b[0] + 1", "{ a }", "b c", "", "typeof f(x)", "(b, c)", "b == c", "{ a: 1 b: 2 }", "`x${c+1}`", "`x${c(1)}`", "-\"1\"", "-'1'", "-`1`", "import(1)", "`x${\"}\" + 1}`", "`x${\"}\"`"] {
            assert!(!looks_like_types(t), "{t} is not");
        }
    }
    #[test]
    fn a_brace_in_a_string_type_argument_keeps_the_call() {
        // R4 (RFC 11): `}` inside a string, in a template literal type or as a type argument, is not a closer
        for (src, targs) in [("x = f<`k${\"}\"}` | T>(1)\n", "`k${\"}\"}` | T"), ("x = f<\"}\", T>(1)\n", "\"}\", T"), ("x = f<{ a: `${'}'}`; b: T }>(1)\n", "{ a: `${'}'}`; b: T }")] {
            let p = parse_program(src).expect("parses");
            let json = crate::json::program(&p);
            assert!(json.contains(&format!("\"targs\":{}", serde_json::to_string(targs).unwrap())), "{src}: {json}");
        }
    }
    /// 07 §2: a type's text is read by tokens: a bracket or a quote in a string, a template or a comment is no bracket.
    #[test]
    fn a_type_is_read_by_tokens() {
        let said = |src: &str| {
            let one = |d: JsDecl| match d {
                JsDecl::Error { name, fields, .. } if !fields.is_empty() => format!("{name}({})", fields.join(",")),
                JsDecl::Fn { name, params, ptypes, cbs, .. } if cbs.iter().any(|c| c.is_some()) => format!("{name}[{}]", callbacks_of(&params, &ptypes, &cbs).into_iter().map(|c| c.name).collect::<Vec<_>>().join(",")),
                JsDecl::Comp { name, props, .. } => format!("{name}{{{}}}", props.into_iter().map(|p| p.name).collect::<Vec<_>>().join(",")),
                d => d.name().to_string(),
            };
            parse_declarations(src).expect(src).into_iter().map(one).collect::<Vec<_>>().join(" ")
        };
        for (src, want) in [
            ("export type T = { // {\n  a: string\n}\nexport pure fn g(): number\n", "T g"),
            ("export type T = { // don't (\r\n  a: string }\r\nexport pure fn g(): number // it's\r\n", "T g"),
            ("export pure fn g(a: string /* ) */): number\n", "g"),
            ("export interface X { a: \"}\" }\nexport pure fn g(): number\n", "X g"),
            ("export pure fn g<T extends \">\">(x: T): T\n", "g"),
            ("export error E(f: () => void, b: string)\nexport pure fn g(): number\n", "E(f,b) g"),
            ("export type T = `a${`}`}b`\nexport pure fn g(): T\n", "T g"),
            ("export fn f(cb: handler (a: \")\") => void): void\n", "f[cb]"),
            ("export component C(props: { a: string /* , b: ( */; c: number /* don't */ })\n", "C{a,c}"),
            ("export pure fn g(): { a: string /* pending x, fails(E) y */ }\n", "g"),
            ("export type T = { é: \"é)\" /* ünï ( */ }\nexport pure fn g(a: \"日本)\" | `é${\"}\"}`): number\n", "T g"),
            ("export type T = `a${b\nexport type U = \"a\nexport type V = 'a\nexport pure fn g(): number\n", "T U V g"),
            ("export pure fn g(): number\nexport error E(", "g E"),
            ("export pure fn g(): number\nexport error E(é", "g E(é)"),
            ("export pure fn g(): number\nexport error E(a: \"é", "g E(a)"),
            ("export pure fn g(): number\nexport type T = \"a\\", "g T"),
            ("export pure fn g(): number\nexport type T = `é${", "g T"),
            ("export pure fn g(): number\nexport type T = a /* é", "g T"),
            ("export pure fn g(): number\nexport interface X { é", "g X"),
        ] {
            assert_eq!(said(src), want, "{src}");
        }
        for src in [
            "type T = { // }\n  a: string }",
            "source x: string /* := */ := \"a\"",
            "interface X { a: \"}\" }",
            "interface X {\n  a: string // }\n}",
            "fn f(x: string /* ) */, y: number): number => y",
            "component A(props: { a: string /* } */ }) { <p>{props.a}</p> }",
            "fn f(x: number): (a: number) => boolean => (a) => a > x",
            "fn f(x: number): { a: boolean } => ({ a: x < 2 })",
            "fn f(x: number): boolean => (x < 1)",
            "x = [1].map((y: Array<number>) => y >= 2)",
        ] {
            assert!(parse_program(&format!("{src}\nexport default component App() {{\n  <p>x</p>\n}}\n")).is_ok(), "{src}");
        }
        for (src, targs) in [("x = f<T /* > */>(1)\n", "T /* > */"), ("x = f<T /* don't */>(1)\n", "T /* don't */"), ("x = f<T // >\n>(1)\n", "T // >")] {
            let json = crate::json::program(&parse_program(src).expect(src));
            assert!(json.contains(&format!("\"targs\":{}", serde_json::to_string(targs).unwrap())), "{src}: {json}");
        }
        // every name is a value's: compared, whatever a comment says
        assert!(!crate::json::program(&parse_program("source a := 1\nsource b := 2\nsource c := 3\nx = a<b /* see Foo */>(c)\ny = a < b && /* it's */ c > (a)\n").expect("parses")).contains("targs"));
    }
    /// Text that nothing closes is read once, and no deeper than the stack: 20,000 lines of each (a second each, were it
    /// quadratic, in an optimized build; the limit is for a slow machine).
    #[test]
    fn what_nothing_closes_is_read_once() {
        for line in ["`a${b", "`a", "`a${'b", "\"a", "{ a: string", "a /* x", "(a", "<a"] {
            let src: String = (0..20_000).map(|i| format!("export type T{i} = {line}\n")).collect();
            let at = std::time::Instant::now();
            let _ = parse_declarations(&src);
            assert!(at.elapsed().as_secs() < 5, "{line}: {:?}", at.elapsed());
        }
        let deep = "`${".repeat(100_000);
        assert!(parse_declarations(&format!("export type T = {deep}\n")).is_ok());
        assert!(type_args_at(&format!("<{deep}")).is_none());
        // a row's methods and siblings are found by name
        let src: String = (0..5_000).map(|i| format!("export const v{i}: number\nexport fn v{i}.go(): void\nexport component K{i}.Row(props: {{}})\n")).collect();
        let (rows, at) = (parse_declarations(&src).expect("parses"), std::time::Instant::now());
        crate::dts::declaration_file(&rows);
        assert!(at.elapsed().as_secs() < 5, "{:?}", at.elapsed());
    }
}

/// MO-15f: whether `reads` is the word here — before `fn`/`class` in a row, before `{` or a default import's name in an import.
fn reads_word(rest: &str, row: bool) -> bool {
    let Some(after) = rest.strip_prefix("reads") else { return false };
    let t = after.trim_start();
    if t.len() == after.len() { return false; }
    let word = |s: &str, w: &str| s.strip_prefix(w).is_some_and(|r| !r.starts_with(|c: char| c.is_alphanumeric() || c == '_' || c == '$'));
    if row { return word(t, "fn") || word(t, "class"); }
    if t.starts_with('{') { return true; }
    let n = t.find(|c: char| !(c.is_alphanumeric() || c == '_' || c == '$')).unwrap_or(t.len());
    if n == 0 { return false; }
    let r = t[n..].trim_start();
    r.starts_with(',') || word(r, "from")
}
/// MO-15f: the reason rx-declare wrote on the line above a `reads` row (`//@ reads: …`).
fn reads_why_above(src: &str, row0: usize) -> Option<String> {
    let start = src[..row0.min(src.len())].rfind('\n')?;
    let prev_start = src[..start].rfind('\n').map_or(0, |i| i + 1);
    src[prev_start..start].trim().strip_prefix("//@ reads: ").map(|s| s.trim_end().to_string())
}

/// 07 ruling 14: one `catch` per `try` — two kinds of failure handled apart nest two (round H, re-check 18's c08: a second
/// `catch` failed inside its own body, `expected '}'`, with no fix). The edits paste round after round: a third `catch`
/// nests once more. ref/src/parse.ts `secondCatch`.
pub fn second_catch(try_line: usize, line: usize) -> String {
    format!("a `try` takes one `catch` (07 ruling 14: a typed `catch (e: A)` rethrows every other failure) — to handle two kinds apart, nest two `try`s: write `try {{ try` in place of `try` (line {try_line}) and `}} catch` in place of `catch` (line {line}); the inner `catch` takes its kind, the outer one the rest")
}
