//! Reading `.rx` and `.d.rx` text (07): where the cursor is, names and words, a type skipped to its end, and what an error
//! says. `parse.rs` reads a module with it, `declare.rs` a declaration file.

use crate::ast::*;
use crate::text::{js_trim, quoted_end};
use crate::ty;
use regex::Regex;
use std::collections::HashSet;
use std::sync::LazyLock;

/// A pattern compiled once.
macro_rules! re {
    ($vis:vis $name:ident, $pat:expr) => {
        $vis static $name: LazyLock<Regex> = LazyLock::new(|| Regex::new($pat).unwrap());
    };
}
pub(crate) use re;
re!(pub(crate) JS_APIS, r"\b(useState|useReducer|useMemo|useCallback|useEffect|useRef|createSignal|createMemo|createEffect|createStore|createResource|createAsync)\s*\(");
re!(JS_FUNCTION, r"^(export\s+)?(default\s+)?(async\s+)?function\b");
re!(JS_LOCAL, r"^(let|var)\b");
re!(JS_RETURN, r"^return\b");
// JSX as a value (2026-12-22): what stands before the tag says which form of the view was meant
re!(MARKUP_AT, r"^<(>|[A-Za-z][A-Za-z0-9_$.-]*([\s/>]|$))");
re!(MAP_BEFORE, r"([A-Za-z_$][A-Za-z0-9_$.]*)\??\.(?:map|flatMap)\(\s*\(?\s*([A-Za-z_$][A-Za-z0-9_$]*)[^()]*\)?\s*=>(?:\s*\{\s*(?:return)?)?$");
re!(TEST_BEFORE, r"\{\s*([^{}\n]{1,40}?)\s*(&&|\|\||\?\?|\?)$");
re!(FIELD_BEFORE, r"[{,]\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*:$");
re!(TAG_AT, r"^<([A-Z][A-Za-z0-9_$.]*)");
re!(NEW_BEFORE, r"(?:^|[^A-Za-z0-9_$.])new\s+$");
re!(NEW_AT, r"^new\s+([A-Za-z_$][A-Za-z0-9_$.]*)");
re!(CLASS_AT, r"^([A-Za-z_$][A-Za-z0-9_$.]*)");
re!(KEY_FIRST, r"^key\s+[A-Za-z_$][A-Za-z0-9_$]*\s*:");
re!(NAME_BEFORE, r"([A-Za-z_$][A-Za-z0-9_$.]*)\s*$");
re!(ARROW_BEFORE, r"=>\s*[A-Za-z_$][A-Za-z0-9_$.]*\s*$");
re!(OP_ASSIGN, r"^(\+\+|--|(\*\*|\|\||&&|\?\?|[-+*/%])=)");

#[derive(Debug, Clone, PartialEq)]
/// What failed to parse; where (a byte offset), and in which file, when known; and its code: the habit `hint` recognised
/// (guide/diagnostics.md), else `PARSE`.
pub struct ParseError(pub String, pub Option<usize>, pub Option<String>, pub &'static str);
impl std::fmt::Display for ParseError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}
pub(crate) type R<T> = Result<T, ParseError>;
pub(crate) static KEYWORDS: LazyLock<HashSet<&'static str>> = LazyLock::new(|| {
    [
        "source", "effect", "component", "ref", "await", "latest", "loading", "errored", "deferred", "action", "guess", "refresh", "affects", "if", "else", "pre", "peek", "fn", "let", "for", "in", "true", "false", "undefined",
        "null", "provide", "context", "use", "import", "export", "pure", "return", "type", "interface", "try", "catch", "finally", "throw", "portal",
    ]
    .into_iter()
    .collect()
});
pub(crate) fn is_kw(s: &str) -> bool {
    KEYWORDS.contains(s)
}
pub(crate) fn is_ident_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || c == '_' || c == '$'
}
/// A position in the source, in bytes, always on a char boundary. `peek` at the end is `'\0'` (the reference's `""`).
pub struct Cursor<'a> {
    pub src: &'a str,
    pub i: usize,
    /// an editor's parse (CP-8e): a missing member name or expression is an error recorded in `errors`, and the parse goes
    /// on with an empty one, so that what is being typed still projects
    pub recover: bool,
    pub errors: Vec<ParseError>,
    /// a destructuring `let` (07 §5) is several statements: the rest of them, after the first
    pub pending: Vec<Stmt>,
    /// MO-8j: the lines of a declaration file where a row says `trusted` (as the parser read it, not a text search)
    pub trusted: Vec<usize>,
    /// `$$n`: the bound value of a destructuring whose right side is not a name (RG-4b)
    pub temps: usize,
    /// the names this module imports so far (a hook's pair is a habit only when it is not one of them)
    pub imported: std::collections::HashSet<String>,
    /// RG-2d: a row list's row fn, declared before the equation just parsed (`parse_decls1` takes it)
    pub row_fn: Option<Decl>,
    /// (2026-12-18) how many brackets, operators, blocks and markup levels the parse is inside (`enter`)
    pub depth: usize,
    /// 07 §5b: the parse is where a closure's block may stand for the value it computes (a fn, an equation), not in a
    /// handler or an action
    pub values: bool,
    /// the first arm of `c ? a : b`: `(x): T => e` is an arrow there only if the `:` of the conditional still follows
    pub arm: bool,
    /// the names bound around the cursor, the innermost last: `x = e` in an arrow never means one of them
    pub scope: Vec<String>,
    /// every `source` of the module, and each name an arrow's block bound with `x = e` (where): never the same one
    pub sources: std::collections::HashSet<String>,
    pub steps: Vec<(String, usize)>,
    /// 07 §5a: where each `const` statement starts, and where the `=` of each `x = e` statement is, by where it starts
    pub consts: std::collections::HashSet<usize>,
    pub assigns: std::collections::HashMap<usize, usize>,
    /// (2026-12-18, CP-9 cost) the line `line()` last answered, and where: the next is counted from there, not from the
    /// file's start (n declarations were n²/2 characters counted: 10,000 fns, 1 s)
    line_at: std::cell::Cell<(usize, usize)>,
}
/// (2026-12-18, CP-9a) the deepest a parse may nest: the checkers walk what it builds by recursion, and their cost
/// grows with it. Real modules stay under a third of it (eval/results/callback-followups-2026-12-18). The reference's.
pub const NEST_LIMIT: usize = 256;
impl<'a> Cursor<'a> {
    pub fn new(src: &'a str) -> Self {
        Cursor { src, i: 0, recover: false, errors: vec![], pending: vec![], trusted: vec![], temps: 0, imported: std::collections::HashSet::new(), row_fn: None, depth: 0, values: false, arm: false, scope: vec![], sources: Default::default(), steps: vec![], consts: Default::default(), assigns: Default::default(), line_at: std::cell::Cell::new((0, 1)) }
    }
    /// What `fail` would return, recorded instead (`recover`).
    pub(crate) fn note(&mut self, msg: &str) {
        if let Err(e) = self.fail::<()>(msg) {
            self.errors.push(e);
        }
    }
    /// A member's name; in an editor's parse, `x.` with none yet is `x.` with an empty one.
    pub(crate) fn member(&mut self) -> R<String> {
        if self.recover && self.peek_ident().is_none() {
            self.note("member");
            return Ok(String::new());
        }
        self.ident_or("member")
    }
    pub fn line(&self) -> usize { self.line_at(self.i) }
    pub(crate) fn line_at(&self, pos: usize) -> usize {
        let newlines = |s: &str| s.bytes().filter(|b| *b == b'\n').count();
        let (at, line) = self.line_at.get();
        let i = pos.min(self.src.len());
        let n = if i >= at { line + newlines(&self.src[at..i]) } else { line - newlines(&self.src[i..at]) };
        self.line_at.set((i, n));
        n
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
        self.i += self.rest().chars().next().map_or(0, char::len_utf8);
    }
    pub fn ws(&mut self, newlines: bool) {
        loop {
            let c = self.peek();
            if c == ' ' || c == '\t' || c == '\r' || (newlines && c == '\n') {
                self.bump();
            } else if c == '/' && self.peek_at(1) == '/' {
                while !self.eof() && self.peek() != '\n' {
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
    pub fn fail<T>(&self, msg: &str) -> R<T> {
        let near: String = self.rest().chars().take(20).collect();
        let near = near.split('\n').next().unwrap_or("");
        let near = if near.trim().is_empty() { "at the end of the line".to_string() } else { format!("near '{}'", near) };
        let h = hint(self.src, self.i, msg);
        let tail = h.as_ref().map(|(_, t)| format!(" — {}", t)).unwrap_or_default();
        Err(ParseError(format!("line {}: {} {}{}", self.line(), msg, near, tail), Some(self.i), None, h.map(|(c, _)| c).unwrap_or("PARSE")))
    }
    /// `fail`, under a code of its own: the text reads, and says something no contract keeps.
    pub fn refuse<T>(&self, code: &'static str, msg: &str) -> R<T> {
        Err(ParseError(format!("line {}: {}", self.line(), msg), Some(self.i), None, code))
    }
    /// (2026-12-18, CP-9a) one level deeper; past `NEST_LIMIT` the text is refused (NESTING_TOO_DEEP), never read
    /// partly. The caller takes the level back (`nested`, or a chain's own `depth = base`).
    pub fn enter(&mut self) -> R<()> {
        if self.depth >= NEST_LIMIT {
            return self.refuse("NESTING_TOO_DEEP", &format!("this code nests more than {NEST_LIMIT} levels deep (brackets, operators, closures, blocks and markup counted together), more than RX reads — name an inner part (`let part = …`, or an equation) and use the name"));
        }
        self.depth += 1;
        Ok(())
    }
    // Identifiers and tag names are ASCII. Look ahead without allocating
    // a string or consuming and then rewinding the cursor at each keyword.
    fn name(&self, tag: bool) -> Option<&'a str> {
        let s = self.rest();
        let first = s.as_bytes().first()?;
        if !matches!(first, b'a'..=b'z' | b'A'..=b'Z' | b'_' | b'$') { return None; }
        let n = s.bytes().take_while(|&b| is_ident_char(char::from(b)) || tag && matches!(b, b':' | b'.' | b'-')).count();
        Some(&s[..n])
    }
    pub fn ident(&mut self) -> Option<String> {
        let s = self.name(false)?;
        self.i += s.len();
        Some(s.to_string())
    }
    pub(crate) fn tag_name(&mut self) -> Option<String> {
        let s = self.name(true)?;
        self.i += s.len();
        Some(s.to_string())
    }
    pub fn peek_ident(&self) -> Option<String> {
        self.name(false).map(str::to_string)
    }
    pub fn keyword(&mut self, k: &str) -> bool {
        if !self.starts_with(k) || self.name(false) != Some(k) { return false; }
        self.i += k.len();
        true
    }
    pub(crate) fn ident_or(&mut self, what: &str) -> R<String> {
        match self.ident() {
            Some(s) => Ok(s),
            None => self.fail(what),
        }
    }
}
/// A TypeScript type, kept as text: balanced up to a depth-0 stop (`=`, `:=`, `,`, `)`, `=>`, `{` when `brace_stops`). 07 §2.
/// A type's text, up to where the declaration goes on. `=>` inside brackets is a function type, as it is anywhere in
/// a type alias (`arrows`); elsewhere at the top it starts a body (`fn f(): T => …`), unless what stands before it can only
/// be a function type's parameters (`fn f(): (x: number) => number => …`, 2026-12-21: `(x: number)` was the type).
pub(crate) fn parse_type(c: &mut Cursor, brace_stops: bool, arrows: bool) -> R<String> {
    let start = c.i;
    let mut member = start;
    let mut depth: i64 = 0;
    while !c.eof() {
        if c.starts_with("=>") && (depth > 0 || arrows || only_parameters(&c.src[member..c.i])) {
            c.bump();
            c.bump();
            if depth == 0 { member = c.i; }
            continue;
        }
        let ch = c.peek();
        if depth == 0 && matches!(ch, '|' | '&') { member = c.i + 1; }
        // 07 §3: a union or an intersection goes on over a line break, before its `|` or after it
        if depth == 0 && ch == '\n' && goes_on(c, start) {
            c.ws(true);
            continue;
        }
        // a record type: up to its brace, where something that can follow a type comes next (the body, `=>`, `[]`, `|`)
        if brace_stops && ch == '{' && depth == 0 && (c.src[start..c.i].trim_end().chars().last().is_none_or(|x| matches!(x, '|' | '&')) || c.src[member..c.i].trim().is_empty()) {
            if let Some(end) = crate::text::closes_at(c.src, c.i) {
                let after = c.src[end + 1..].trim_start();
                if ["{", "=>", "[", "|", "&"].iter().any(|x| after.starts_with(x)) {
                    c.i = end + 1;
                    continue;
                }
            }
        }
        if depth == 0 && (c.starts_with("//") || c.starts_with("=>") || c.starts_with(":=") || ch == '=' || ch == ',' || ch == ')' || (c.recover && matches!(ch, ']' | '}')) || ch == ';' || ch == '\n' || (brace_stops && ch == '{')) {
            break;
        }
        if ch == '"' || ch == '\'' || ch == '`' {
            // a string literal type is one token: a `//`, `,` or `)` inside it does not end the type
            c.bump();
            while !c.eof() && c.peek() != ch && c.peek() != '\n' {
                if c.peek() == '\\' {
                    c.bump();
                }
                c.bump();
            }
            if !c.eof() && c.peek() == ch {
                c.bump();
            }
            continue;
        }
        if "([{<".contains(ch) {
            depth += 1;
        } else if ")]}>".contains(ch) {
            depth -= 1;
        }
        c.bump();
    }
    let t = js_trim(&strip_type_comments(&c.src[start..c.i])).to_string();
    if t.is_empty() {
        if brace_stops && c.peek() == '{' {
            return c.fail("a record type given to a fn's answer is named first (`type Counts = { … }`, then `): Counts =>`), as `{` here starts the body");
        }
        return c.fail("type");
    }
    Ok(t)
}
/// Whether a type's text can only be the parameters of a function type: `()`, `(x: T)`, `(x?)`, `(a, b)`, `(...xs)`; `(T)` is a type.
fn only_parameters(t: &str) -> bool {
    let t = strip_type_comments(t);
    let t = t.trim();
    if !t.starts_with('(') || crate::text::closes_at(t, 0) != Some(t.len() - 1) { return false; }
    let t = t[1..t.len() - 1].trim();
    let rest = match t.chars().next() {
        None => return true,
        Some('{' | '[') => crate::text::closes_at(t, 0).map_or("", |end| &t[end + 1..]),
        _ => t.trim_start_matches(|c: char| c.is_alphanumeric() || matches!(c, '_' | '$')),
    };
    t.starts_with("...") || rest.len() < t.len() && rest.trim_start().starts_with([':', '?', ','])
}
/// Whether the type that started at `start` goes on after the line break at the cursor.
fn goes_on(c: &mut Cursor, start: usize) -> bool {
    let sofar = strip_type_comments(&c.src[start..c.i]);
    match sofar.trim_end().chars().last() { None => return false, Some('|' | '&') => return true, _ => {} }
    let at = c.i;
    c.ws(true);
    let next = c.peek();
    c.i = at;
    matches!(next, '|' | '&')
}
/// (2026-12-14, after review) A type's text without its comments (`// …` to the end of the line, `/* … */`), its lines
/// kept: a comment in a record type that spans lines is not part of the type, and a quote in one (`history's`) read as a
/// string by a later pass over the text (the words stripped for TypeScript, TY-6) swallowed the rest of the line.
/// Quotes are line-bounded string literal types, as `parse_type` reads them.
pub fn strip_type_comments(s: &str) -> String {
    let b: Vec<char> = s.chars().collect();
    let mut out = String::with_capacity(s.len());
    let mut i = 0;
    while i < b.len() {
        let ch = b[i];
        if ch == '"' || ch == '\'' || ch == '`' {
            out.push(ch);
            i += 1;
            while i < b.len() && b[i] != ch && b[i] != '\n' {
                if b[i] == '\\' && i + 1 < b.len() {
                    out.push(b[i]);
                    i += 1;
                }
                out.push(b[i]);
                i += 1;
            }
            if i < b.len() && b[i] == ch {
                out.push(ch);
                i += 1;
            }
            continue;
        }
        if ch == '/' && b.get(i + 1) == Some(&'/') {
            while i < b.len() && b[i] != '\n' {
                i += 1;
            }
            continue;
        }
        if ch == '/' && b.get(i + 1) == Some(&'*') {
            i += 2;
            while i < b.len() && !(b[i] == '*' && b.get(i + 1) == Some(&'/')) {
                if b[i] == '\n' {
                    out.push('\n');
                }
                i += 1;
            }
            i = (i + 2).min(b.len());
            continue;
        }
        out.push(ch);
        i += 1;
    }
    out
}
pub(crate) fn opt_type(c: &mut Cursor, brace_stops: bool) -> R<Option<String>> {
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
fn markup_hint(before: &str, tag: &str) -> String {
    let before = before.trim_end_matches(|c: char| c.is_whitespace() || c == '(');
    let say = |form: String| format!("markup is not a value in .rx, and has no place inside an expression: {form}");
    if let Some(m) = MAP_BEFORE.captures(before) {
        return say(format!("a list is shown with `{{for {} in {} {{ … }}}}`", &m[2], &m[1]));
    }
    let test = TEST_BEFORE.captures(before).map(|m| m[1].to_string()).filter(|t| !t.contains('?'));
    let c = test.as_deref().unwrap_or("c");
    if before.ends_with("&&") { return say(format!("what shows under a condition is written `{{if {c} {{ … }}}}`")); }
    if before.ends_with("||") { return say(format!("what shows otherwise is written `{{if {c} {{ … }} else {{ … }}}}`")); }
    if before.ends_with("??") { return say(format!("what shows when there is none is written `{{if {c} == null {{ … }} else {{ … }}}}`")); }
    if let Some(m) = FIELD_BEFORE.captures(before) {
        return say(match TAG_AT.captures(tag) {
            Some(t) => format!("a field is given the component itself, `{}: {}`", &m[1], &t[1]),
            None => format!("a field is given a component that shows it, `{}: Shown` with `component Shown() {{ … }}`", &m[1]),
        });
    }
    if before.ends_with(['?', ':']) { return say(format!("one view or another is written `{{if {c} {{ … }} else {{ … }}}}`")); }
    say("what renders is a component, `component Row(props) { <li>…</li> }`, shown with `<Row />`".into())
}
/// What a parse failure at `i` most likely meant, when the line reads like JavaScript, React or Solid: its code and the
/// text appended to the message. `ref/src/parse.ts` `hint` is the same function.
pub fn hint(src: &str, i: usize, msg: &str) -> Option<(&'static str, String)> {
    let i = i.min(src.len());
    // `n++` and `n--` read as an operator with nothing after it
    let done = src[..i].trim_end();
    if msg == "expression" && (done.ends_with("--") || done.len() == i && done.ends_with('+') && src[i..].starts_with('+')) {
        return hint(src, done.len() - if done.ends_with('+') { 1 } else { 2 }, "");
    }
    let rest = &src[i..];
    if msg == "expected ')'" && rest.strip_prefix("in").is_some_and(|s| s.starts_with(char::is_whitespace)) {
        return Some(("PARSE", "RX has no `in` operator here. Give both alternatives a field such as `ok` and branch on `answer.ok`, or import a pure JS predicate.".into()));
    }
    if matches!(msg, "expression" | "expected '}'") && MARKUP_AT.is_match(rest) {
        return Some(("JS_MARKUP", markup_hint(&src[..i], rest)));
    }
    let made = if NEW_BEFORE.is_match(&src[..i]) { CLASS_AT.captures(rest) } else { NEW_AT.captures(rest) };
    if let Some(m) = made {
        let class = &m[1];
        let how = match class {
            "Set" | "WeakSet" => "a set of values is a list, asked with `xs.includes(x)`, or a record of flags, `seen[id]`".to_string(),
            "Map" | "WeakMap" => "a map is a record, `byId[id]`".to_string(),
            _ => format!("make it in JavaScript, in a function the module imports, `export fn make{}(): …` in its `.d.rx`", class.rsplit('.').next().unwrap_or(class)),
        };
        return Some(("JS_NEW", format!("`new` is not .rx: {how}")));
    }
    if msg == "expected '='" && KEY_FIRST.is_match(rest) {
        return Some(("PARSE", "the type goes before the key: `source rows: Row[] key id := []`".into()));
    }
    // At the end of a line the hint belongs to the preceding character.
    // Subtracting one byte can split the final UTF-8 character while typing.
    let p = if rest.split('\n').next().unwrap_or("").trim().is_empty() {
        src[..i].trim_end().char_indices().next_back().map_or(0, |(offset, _)| offset)
    } else {
        i
    };
    let start = if p == 0 { 0 } else { src[..p].rfind('\n').map(|j| j + 1).unwrap_or(0) };
    let end = src[p..].find('\n').map(|j| p + j).unwrap_or(src.len());
    let line = src[start..end].trim();
    let before = &src[src[..i].rfind('\n').map(|j| j + 1).unwrap_or(0)..i];
    let name = NAME_BEFORE.captures(before).map(|c| c[1].to_string()).unwrap_or_else(|| "x".into());
    if rest.starts_with(":=") && matches!(name.as_str(), "latest" | "peek" | "pre" | "await" | "use" | "throw") {
        return Some(("PARSE", format!("`{name}` starts an expression here. Rename the source and its uses, for example to `{name}Value`")));
    }
    if msg.starts_with("W-2") && rest.starts_with(":=") && ARROW_BEFORE.is_match(before) {
        return Some(("REACTIVE_WRITE_IN_OWNED_SCOPE", format!("an arrow that writes takes a braced body, `() => {{ {} := … }}`: an expression-bodied arrow is a pure function (SC-3)", name)));
    }
    if OP_ASSIGN.is_match(rest) || (rest.starts_with('=') && !rest[1..].starts_with('=') && !rest[1..].starts_with('>')) {
        return Some(("ASSIGNMENT", format!("a source is written with `:=`, as a statement in a handler or action: `{n} := {n} + 1`, or `{n} := v => v + 1` (W-1, W-6); .rx has no `=`, `+=` or `++` on state{local}", n = name, local = if name.contains(['.', '[']) { String::new() } else { format!(". A local (`let {name} = …` in the same body) takes `{name} = {name} + 1`, written out") })));
    }
    if JS_FUNCTION.is_match(line) {
        return Some(("JS_FUNCTION", "`function` is not .rx: a pure function is `fn f(x) => …`, one that writes or awaits is `action f(x) { … }`, one that renders is `component F(props) { … }`".into()));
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
    None
}
pub(crate) fn type_args_at(s: &str) -> Option<(String, usize)> {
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
            j = quoted_end(b, j, &mut vec![])?;
            continue;
        }
        if b"<([{".contains(&ch) {
            depth += 1;
        } else if b")]}".contains(&ch) || (ch == b'>' && (j == 0 || b[j - 1] != b'=')) {
            depth -= 1;
            if depth == 0 {
                let text = s[1..j].trim();
                return if ch == b'>' && b.get(j + 1) == Some(&b'(') && ty::type_args(text) { Some((text.to_string(), j + 1)) } else { None };
            }
        }
        j += 1;
    }
    None
}
/// MO-8d: a declaration's type parameters, `<const S extends string>`, as text (TypeScript's: the checker reads none of it).
pub(crate) fn type_params(c: &mut Cursor) -> Option<String> {
    if c.peek() != '<' {
        return None;
    }
    let t0 = c.i;
    c.i = crate::text::closes_at(c.src, t0).map_or(c.src.len(), |i| i + 1);
    Some(c.src[t0..c.i].to_string())
}
pub(crate) fn params_typed(c: &mut Cursor) -> R<(Vec<String>, Vec<Option<String>>)> {
    let mut params = vec![];
    let mut ptypes = vec![];
    while !c.starts_with(")") {
        params.push(c.ident_or("param")?);
        ptypes.push(opt_type(c, false)?);
        c.ws(true);
        if !c.eat(",") {
            break;
        }
        c.ws(true);
    }
    Ok((params, ptypes))
}
