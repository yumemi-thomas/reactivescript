//! A written type as a tree: TypeScript's type grammar, with the words `.rx` and `.d.rx` put before a type (`ref`,
//! `pending`, `fails(…)`, `io`, `key`, `keyed`, `tracked`, `handler`) or a callback's parameter (`draft`). What a type
//! says is asked of the tree; only the lexer here reads its text. A word is a word by where it stands: what a string
//! literal holds, and a field or a type of that name, are TypeScript's.

use crate::text::{closes_at, js_trim, quoted_end, split_top};

/// A type parameter list's names, constraints and defaults: `<K, const T extends string = "a">` gives `[("K", None, None),
/// ("T", Some("string"), Some("\"a\""))]`.
pub(crate) fn type_param_list(t: &str) -> Vec<(String, Option<String>, Option<String>)> {
    let t = t.trim();
    let inner = t.strip_prefix('<').and_then(|s| s.strip_suffix('>')).unwrap_or(t);
    split_top(inner, ",").into_iter().filter_map(|p| {
        let mut p = p.trim();
        for m in ["const ", "in ", "out "] { if let Some(r) = p.strip_prefix(m) { p = r.trim_start(); } }
        let n = p.bytes().take_while(|c| c.is_ascii_alphanumeric() || *c == b'_' || *c == b'$').count();
        if n == 0 { return None; }
        // the first `=` outside a bracket that is no `=>`
        let (rest, mut depth) = (p[n..].trim(), 0i64);
        let eq = rest.bytes().enumerate().position(|(i, c)| {
            let arrow = rest[i..].starts_with("=>") || c == b'>' && i > 0 && rest.as_bytes()[i - 1] == b'=';
            depth += (!arrow && matches!(c, b'(' | b'[' | b'{' | b'<')) as i64 - (!arrow && matches!(c, b')' | b']' | b'}' | b'>')) as i64;
            c == b'=' && depth == 0 && !arrow
        });
        let some = |s: &str| Some(s.trim().to_string()).filter(|s| !s.is_empty());
        Some((p[..n].to_string(), rest[..eq.unwrap_or(rest.len())].strip_prefix("extends").and_then(some), eq.and_then(|i| some(&rest[i + 1..]))))
    }).collect()
}

/// The row words a declared type may start with (R-13), with the space after each.
pub static ROW_WORDS: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| regex::Regex::new(r"^((?:io|pending|lane|fails\([^)]*\))\s+)+").unwrap());
const WORDS: [&str; 10] = ["cleanup", "io", "draft", "ref", "pending", "fails", "key", "keyed", "tracked", "handler"];
const ROWS: [&str; 2] = ["pending", "fails"];
pub const MARKS: [&str; 4] = ["key", "keyed", "tracked", "handler"];

#[derive(Debug, Clone, Copy)]
pub(crate) struct Tok<'a> {
    pub(crate) s: &'a str,
    at: usize,
    /// a line break before it: it may end an object type's member
    pub(crate) nl: bool,
    /// first of an object type's member, where a name stands and no type
    member: bool,
}
impl Tok<'_> {
    fn end(&self) -> usize {
        self.at + self.s.len()
    }
    pub(crate) fn word(&self) -> bool {
        self.s.starts_with(|c: char| c.is_alphabetic() || c == '_' || c == '$' || !c.is_ascii())
    }
    pub(crate) fn quoted(&self) -> bool {
        self.s.starts_with(['"', '\'', '`'])
    }
    pub(crate) fn number(&self) -> bool {
        self.s.starts_with(|c: char| c.is_ascii_digit())
    }
    /// Whether a type may start here, after a word that marks it.
    fn starts(&self) -> bool {
        (self.word() && !matches!(self.s, "extends" | "is" | "in" | "as")) || self.quoted() || self.number() || matches!(self.s, "(" | "[" | "{" | "<")
    }
}
/// Every token of `s`. Comments are space; a character no type has, and a literal left open, are tokens `parse` refuses, so
/// a word beside one is still found.
pub(crate) fn tokens(s: &str) -> Vec<Tok<'_>> {
    const PUNCT: [&str; 22] = ["...", "=>", "-?", "+?", "<", ">", "(", ")", "[", "]", "{", "}", ",", ";", ":", "?", "|", "&", ".", "=", "-", "+"];
    let b = s.as_bytes();
    let word = |c: u8| c.is_ascii_alphanumeric() || c == b'_' || c == b'$' || c >= 0x80;
    let (mut out, mut nl, mut j): (Vec<Tok>, _, _) = (vec![], false, 0);
    let mut open = vec![];
    while j < b.len() {
        if b[j].is_ascii_whitespace() {
            nl |= matches!(b[j], b'\r' | b'\n');
            j += 1;
            continue;
        }
        if let Some(close) = [("//", "\n"), ("/*", "*/")].iter().find(|c| s[j..].starts_with(c.0)).map(|c| c.1) {
            let end = s[j + 2..].find(close).map_or(b.len(), |n| j + 2 + n + if close == "*/" { 2 } else { 0 });
            nl |= s[j..end].contains('\n');
            j = end;
            continue;
        }
        let at = j;
        j = match b[j] {
            b'"' | b'\'' | b'`' => quoted_end(b, j, &mut vec![]).unwrap_or(b.len()),
            c if c.is_ascii_digit() => {
                let end = j + b[j..].iter().take_while(|c| c.is_ascii_alphanumeric() || matches!(c, b'.' | b'_')).count();
                if matches!(b[end - 1], b'e' | b'E') && matches!(b.get(end), Some(b'+' | b'-')) && b.get(end + 1).is_some_and(u8::is_ascii_digit) {
                    end + 1 + b[end + 1..].iter().take_while(|c| c.is_ascii_digit()).count()
                } else { end }
            },
            c if word(c) => j + b[j..].iter().take_while(|c| word(**c)).count(),
            _ => j + PUNCT.iter().find(|p| s[j..].starts_with(**p)).map_or(1, |p| p.len()),
        };
        let (t, before, line) = (&s[at..j], out.last().map_or("", |t| t.s), std::mem::take(&mut nl));
        let member = open.last() == Some(&"{") && (matches!(before, "{" | ";" | ",") || line && !matches!(before, ":" | "|" | "&" | "=>" | "=" | "?") && !WORDS.contains(&before));
        match t { "(" | "[" | "{" | "<" => open.push(t), ")" | "]" | "}" | ">" => { open.pop(); } _ => {} }
        out.push(Tok { s: t, at, nl: line, member });
    }
    out
}
/// A literal that ends, whose substitutions are types (07 §3: `${c+1}` makes a call's `<…>` a comparison).
fn literal(s: &str) -> bool {
    let mut subs = vec![];
    quoted_end(s.as_bytes(), 0, &mut subs) == Some(s.len()) && subs.iter().all(|&(a, z)| parse(&s[a..z]).is_some())
}

/// A word before a type: its text to the start of what it marks (`fails(A | B) ` whole), and its first and last token.
#[derive(Debug, Clone)]
pub struct Word<'a> {
    pub name: &'a str,
    pub at: usize,
    pub end: usize,
    /// `fails(…)`: the classes
    pub classes: Vec<String>,
    toks: usize,
    /// what it marks starts with `(`
    paren: bool,
}
fn word_at<'a>(src: &'a str, t: &[Tok<'a>], i: usize) -> Option<Word<'a>> {
    let w = t.get(i).filter(|w| WORDS.contains(&w.s))?;
    let before = i.checked_sub(1).map(|k| t[k].s);
    if before == Some(".") || w.s == "io" && before == Some(")") { return None; }
    let mut n = 1;
    if w.s == "fails" {
        if !src[w.end()..].starts_with('(') { return None; }
        n += t[i + 1..].iter().position(|x| x.s == ")")? + 1;
    }
    let next = t.get(i + n).filter(|x| x.starts())?;
    // `key(x: T): void` and `key<T>` are names; before a member's name stands `io` alone, `io save(x: T): void`
    if !ROWS.contains(&w.s) && next.at == w.end() || next.s == "<" && next.at == t[i + n - 1].end() || w.member && (w.s != "io" || !next.word()) { return None; }
    let classes = if n > 1 { src[t[i + 1].end()..t[i + n - 1].at].split('|').map(|y| y.trim().to_string()).filter(|y| !y.is_empty()).collect() } else { vec![] };
    Some(Word { name: w.s, at: w.at, end: next.at, classes, toks: n, paren: next.s == "(" })
}
/// Every word in `src`, a type or a type's declaration (`type T = …`).
pub fn words(src: &str) -> Vec<Word<'_>> {
    let t = tokens(src);
    (0..t.len()).filter_map(|i| word_at(src, &t, i)).collect()
}
/// The names a type's text may mention as types: not a field's own name, nor what follows a dot.
pub(crate) fn names(src: &str) -> Vec<&str> {
    let t = tokens(src);
    (0..t.len()).filter(|&i| t[i].word() && !t[i].member && (i == 0 || t[i - 1].s != ".")).map(|i| t[i].s).collect()
}
/// The byte ranges of the words `names` in `src`, adjacent ones as one.
pub fn ranges(src: &str, names: &[&str]) -> Vec<(usize, usize)> {
    let mut out: Vec<(usize, usize)> = vec![];
    for w in words(src).iter().filter(|w| names.contains(&w.name)) {
        match out.last_mut() { Some(l) if l.1 == w.at => l.1 = w.end, _ => out.push((w.at, w.end)) }
    }
    out
}
pub fn strip(src: &str, names: &[&str]) -> String {
    let (mut out, mut last) = (String::new(), 0);
    for (a, b) in ranges(src, names) {
        out.push_str(&src[last..a]);
        last = b;
    }
    out + &src[last..]
}
/// A `word` that marks no function type.
pub fn misplaced(src: &str, word: &str) -> bool {
    words(src).iter().any(|w| w.name == word && !w.paren)
}

#[derive(Debug, Clone)]
pub struct Ty<'a> {
    pub words: Vec<Word<'a>>,
    /// as written, its words apart
    pub text: &'a str,
    /// with them
    pub full: &'a str,
    pub k: Kind<'a>,
}
#[derive(Debug, Clone)]
pub enum Kind<'a> {
    Fn(Vec<Slot<'a>>, Box<Ty<'a>>),
    Rec(Vec<Slot<'a>>),
    Tuple(Vec<Slot<'a>>),
    Array(Box<Ty<'a>>),
    Union(Vec<Ty<'a>>),
    Inter(Vec<Ty<'a>>),
    Name(&'a str, Vec<Ty<'a>>),
    /// `(T)`, `readonly T`
    Group(Box<Ty<'a>>),
    Other,
}
/// A parameter, a tuple's element or a record's member.
#[derive(Debug, Clone)]
pub struct Slot<'a> {
    /// a member's key (an index signature's: "*"); none for an unnamed element, a call signature or a computed key
    pub name: Option<&'a str>,
    /// what is written before the type's `:`
    pub head: &'a str,
    pub text: &'a str,
    pub optional: bool,
    pub draft: bool,
    /// `name(…): T`
    pub method: bool,
    pub ty: Option<Ty<'a>>,
}
impl<'a> Slot<'a> {
    /// Its type's text; a method's as the function type it is.
    pub fn shown(&self) -> Option<String> {
        let t = self.ty.as_ref()?;
        let Kind::Fn(_, ret) = &t.k else { return Some(t.full.into()) };
        if !self.method { return Some(t.full.into()); }
        // Methods and setters may omit the result entirely. There is then no return span in the source.
        let ps = t.text.strip_suffix(ret.full)?.trim_end().trim_end_matches(':').trim_end();
        let result = if ret.full.is_empty() { "any" } else { ret.full };
        Some(format!("{}{ps} => {result}", if t.has("io") { "io " } else { "" }))
    }
}
impl<'a> Ty<'a> {
    pub fn has(&self, word: &str) -> bool {
        self.words.iter().any(|w| w.name == word)
    }
    /// Without the parentheses and `readonly` around it.
    pub fn bare(&self) -> &Ty<'a> {
        if let Kind::Group(t) = &self.k { t.bare() } else { self }
    }
    pub fn members(&self) -> Vec<&Ty<'a>> {
        match &self.bare().k { Kind::Union(ts) => ts.iter().map(|t| t.bare()).collect(), _ => vec![self.bare()] }
    }
    /// The one member that is not `null` or `undefined`.
    pub fn present(&self) -> Option<&Ty<'a>> {
        let t = self.bare();
        let Kind::Union(ts) = &t.k else { return (!t.empty()).then_some(t); };
        let mut ms = ts.iter().map(Ty::bare).filter(|m| !m.empty());
        ms.next().filter(|_| ms.next().is_none())
    }
    pub fn empty(&self) -> bool {
        matches!(self.text, "null" | "undefined")
    }
    pub fn slots(&self) -> &[Slot<'a>] {
        match &self.bare().k { Kind::Rec(xs) | Kind::Tuple(xs) => xs, _ => &[] }
    }
    pub fn func(&self) -> bool {
        matches!(self.bare().k, Kind::Fn(..))
    }
}

/// A whole type.
pub fn parse(src: &str) -> Option<Ty<'_>> {
    let t = tokens(src);
    let mut p = P { src, t: &t, i: 0, rx: true };
    // A name by itself cannot have modifiers, type arguments or
    // operators. Use the same primary parser, including reserved words.
    if let [token] = &t[..] {
        if token.word() {
            return Some(Ty { words: vec![], text: token.s, full: token.s, k: p.primary()? });
        }
    }
    let ty = p.ty()?;
    (p.i == t.len()).then_some(ty)
}
/// 07 §3: whether `src`, between a call's `<` and `>`, is type arguments rather than comparisons.
pub fn type_args(src: &str) -> bool {
    let t = tokens(src);
    let mut p = P { src, t: &t, i: 0, rx: false };
    loop {
        if p.ty().is_none() { return false; }
        if !p.eat(",") || p.i == t.len() { return p.i == t.len(); }
    }
}
struct P<'a, 't> {
    src: &'a str,
    t: &'t [Tok<'a>],
    i: usize,
    rx: bool,
}
impl<'a> P<'a, '_> {
    fn s(&self, k: usize) -> &'a str {
        self.t.get(self.i + k).map_or("", |t| t.s)
    }
    fn eat(&mut self, s: &str) -> bool {
        let yes = self.s(0) == s;
        self.i += yes as usize;
        yes
    }
    fn need(&mut self, s: &str) -> Option<()> {
        self.eat(s).then_some(())
    }
    fn name(&mut self) -> Option<&'a str> {
        let t = self.t.get(self.i).filter(|t| t.word())?;
        self.i += 1;
        Some(t.s)
    }
    fn text(&self, from: usize) -> &'a str {
        if self.i <= from { return ""; }
        &self.src[self.t[from].at..self.t[self.i - 1].end()]
    }
    /// Items up to `close`, between separators.
    fn until<T>(&mut self, close: &str, mut item: impl FnMut(&mut Self) -> Option<T>, sep: impl Fn(&mut Self) -> bool) -> Option<Vec<T>> {
        let mut out = vec![];
        while !self.eat(close) {
            out.push(item(self)?);
            if !sep(self) { self.need(close)?; break; }
        }
        Some(out)
    }
    fn words(&mut self) -> Vec<Word<'a>> {
        let mut out = vec![];
        while let Some(w) = self.rx.then(|| word_at(self.src, self.t, self.i)).flatten() {
            self.i += w.toks;
            out.push(w);
        }
        out
    }
    fn node(&mut self, k: impl FnOnce(&mut Self) -> Option<Kind<'a>>) -> Option<Ty<'a>> {
        let from = self.i;
        let words = self.words();
        let at = self.i;
        let k = k(self)?;
        Some(Ty { words, text: self.text(at), full: self.text(from), k })
    }
    fn ty(&mut self) -> Option<Ty<'a>> {
        self.node(|p| {
            if let Some(f) = p.function() { return f; }
            let t = p.among("|", |p| p.among("&", Self::operator))?;
            if !p.eat("extends") { return Some(t.k); }
            // a conditional type: `A extends B ? C : D`
            p.among("|", |p| p.among("&", Self::operator))?;
            p.need("?")?;
            p.ty()?;
            p.need(":")?;
            p.ty()?;
            Some(Kind::Other)
        })
    }
    /// `A | B`, `A & B`: the one member alone.
    fn among(&mut self, op: &str, mut item: impl FnMut(&mut Self) -> Option<Ty<'a>>) -> Option<Ty<'a>> {
        let from = self.i;
        self.eat(op);
        let first = item(self)?;
        if !self.eat(op) { return Some(first); }
        let mut ts = vec![first, item(self)?];
        while self.eat(op) { ts.push(item(self)?); }
        let text = self.text(from);
        Some(Ty { words: vec![], text, full: text, k: if op == "|" { Kind::Union(ts) } else { Kind::Inter(ts) } })
    }
    /// `(…) => T`, `<T>(…) => T`, `new (…) => T`, `abstract new (…) => T`: the function type here, if there is one (and
    /// whether it reads); a parenthesized type is not.
    fn function(&mut self) -> Option<Option<Kind<'a>>> {
        if !matches!(self.s(0), "(" | "<" | "new" | "abstract") { return None; }
        let start = self.i;
        self.eat("abstract");
        let ctor = self.eat("new");
        let generic = !self.eat("<") || self.generics().is_some();
        let mut depth = 0;
        let close = self.t[self.i..].iter().position(|t| { depth += matches!(t.s, "(" | "[" | "{") as i32 - matches!(t.s, ")" | "]" | "}") as i32; depth == 0 });
        if !generic || self.s(0) != "(" || close.is_none_or(|k| self.s(k + 1) != "=>") {
            self.i = start;
            return ctor.then_some(None);
        }
        // a constructor is not a function: calling it without `new` throws
        Some(self.signature("=>").map(|k| if ctor { Kind::Other } else { k }))
    }
    /// `(…) => T`, or a method's `(…): T`
    fn signature(&mut self, to: &str) -> Option<Kind<'a>> {
        self.need("(")?;
        // parentheses around a parameter list, `((a: T)) => U`: TypeScript refuses them, a row may have them (MO-10i)
        let from = self.i;
        while self.eat("(") {}
        let more = self.i - from;
        let ps = self.until(")", Self::param, |p| p.eat(","))?;
        for _ in 0..more { self.need(")")?; }
        let ret = if self.eat(to) { self.ret()? } else if to == ":" { Ty { words: vec![], text: "", full: "", k: Kind::Other } } else { return None };
        Some(Kind::Fn(ps, Box::new(ret)))
    }
    /// a return type: a type, or a predicate `x is T` / `asserts x [is T]`
    fn ret(&mut self) -> Option<Ty<'a>> {
        let asserts = self.s(0) == "asserts" && self.t.get(self.i + 1).is_some_and(|t| t.word() && t.s != "is");
        if !asserts && self.s(1) != "is" {
            let (from, t) = (self.i, self.ty()?);
            if !self.rx || !self.eat("instantiates") { return Some(t); }
            // MO-12b on a method, `on(cb: …): void instantiates`: what it answers is not a plain `void`, so calling it is no command
            let text = self.text(from);
            return Some(Ty { words: t.words, text, full: text, k: Kind::Other });
        }
        self.node(|p| {
            p.i += asserts as usize;
            p.name()?;
            if p.eat("is") { p.ty()?; }
            Some(Kind::Other)
        })
    }
    /// `T extends U = V, …>` after the `<`
    fn generics(&mut self) -> Option<()> {
        self.until(">", |p| {
            for w in ["const", "in", "out"] { p.eat(w); }
            p.name()?;
            for w in ["extends", "="] { if p.eat(w) { p.ty()?; } }
            Some(())
        }, |p| p.eat(",")).map(|_| ())
    }
    fn slot(&mut self, from: usize, name: Option<&'a str>, optional: bool, draft: bool) -> Option<Slot<'a>> {
        let head = self.text(from);
        let ty = if self.eat(":") { Some(self.ty()?) } else { None };
        Some(Slot { name, head, text: self.text(from), optional, draft, method: false, ty })
    }
    /// `...name?: T`, a binding pattern, `this: T`, `draft name: T`, `ref name: T`
    fn param(&mut self) -> Option<Slot<'a>> {
        let from = self.i;
        let mark = self.rx.then(|| word_at(self.src, self.t, self.i)).flatten().map(|w| w.name).filter(|w| matches!(*w, "draft" | "ref"));
        self.i += mark.is_some() as usize;
        let draft = mark == Some("draft");
        self.eat("...");
        let name = if matches!(self.s(0), "{" | "[") { self.skip()?; None } else { Some(self.name()?) };
        let optional = self.eat("?");
        self.slot(from, name, optional, draft)
    }
    fn skip(&mut self) -> Option<()> {
        let mut depth = 0;
        while let Some(t) = self.t.get(self.i) {
            self.i += 1;
            depth += matches!(t.s, "(" | "[" | "{") as i32 - matches!(t.s, ")" | "]" | "}") as i32;
            if depth == 0 { return Some(()); }
        }
        None
    }
    fn operator(&mut self) -> Option<Ty<'a>> {
        self.node(|p| {
            // `A | (x: B) => C`: TypeScript asks for parentheses, a row is read as if it had them
            if let Some(f) = p.rx.then(|| p.function()).flatten() { return f; }
            if p.eat("readonly") { return Some(Kind::Group(Box::new(p.operator()?))); }
            if p.eat("keyof") || p.s(1) == "symbol" && p.eat("unique") { p.operator()?; return Some(Kind::Other); }
            if p.s(0) == "infer" && p.t.get(p.i + 1).is_some_and(|t| t.word() && t.s != "extends") {
                p.i += 2;
                // In `T extends infer U extends C ? …`, the question mark belongs to T's conditional.
                if p.eat("extends") { p.among("|", |p| p.among("&", Self::operator))?; }
                return Some(Kind::Other);
            }
            let from = p.i;
            let mut k = p.primary()?;
            while p.s(0) == "[" && !p.t[p.i].nl {
                let text = p.text(from);
                p.i += 1;
                k = if p.eat("]") { Kind::Array(Box::new(Ty { words: vec![], text, full: text, k })) } else { p.ty()?; p.need("]")?; Kind::Other };
            }
            Some(k)
        })
    }
    fn primary(&mut self) -> Option<Kind<'a>> {
        const RESERVED: [&str; 7] = ["extends", "keyof", "readonly", "new", "is", "in", "as"];
        let at = self.i;
        let t = *self.t.get(at)?;
        self.i += 1;
        match t.s {
            "(" => { let t = self.ty()?; self.need(")")?; Some(Kind::Group(Box::new(t))) }
            "[" => self.until("]", Self::element, |p| p.eat(",")).map(Kind::Tuple),
            "{" => self.until("}", Self::member, |p| p.eat(",") || p.eat(";") || p.t.get(p.i).is_some_and(|t| t.nl)).map(Kind::Rec),
            "-" => { let n = self.t.get(self.i)?.number(); self.i += 1; n.then_some(Kind::Other) }
            _ if t.quoted() => literal(t.s).then_some(Kind::Other),
            _ if t.number() => Some(Kind::Other),
            _ if !t.word() || RESERVED.contains(&t.s) => None,
            _ => {
                let mut import = t.s == "import";
                if t.s == "typeof" { import = self.s(0) == "import"; self.name()?; }
                if import && self.s(0) == "(" {
                    self.i += 1;
                    if !self.t.get(self.i)?.quoted() { return None; }
                    self.i += 1;
                    if self.eat(",") && self.s(0) == "{" { self.skip()?; self.eat(","); }
                    self.need(")")?;
                } else if import && t.s == "import" { return None; }
                while self.eat(".") { self.name()?; }
                let name = self.text(at);
                let mut args = vec![];
                if self.s(0) == "<" && !self.t[self.i].nl {
                    self.i += 1;
                    loop { args.push(self.ty()?); if self.eat(">") { break; } self.need(",")?; if self.eat(">") { break; } }
                }
                Some(if t.s == "typeof" || import { Kind::Other } else { Kind::Name(name, args) })
            }
        }
    }
    /// `...T`, `name?: T`, `T?`
    fn element(&mut self) -> Option<Slot<'a>> {
        let from = self.i;
        self.eat("...");
        let labelled = self.t.get(self.i).is_some_and(|t| t.word()) && (self.s(1) == ":" || self.s(1) == "?" && self.s(2) == ":");
        if labelled {
            let name = self.name();
            let optional = self.eat("?");
            return self.slot(from, name, optional, false);
        }
        let ty = self.ty()?;
        Some(Slot { name: None, head: "", text: self.text(from), optional: self.eat("?"), draft: false, method: false, ty: Some(ty) })
    }
    fn member(&mut self) -> Option<Slot<'a>> {
        let from = self.i;
        let io = self.rx.then(|| word_at(self.src, self.t, self.i)).flatten().filter(|w| w.name == "io");
        self.i += io.is_some() as usize;
        // a call or construct signature: `(…): T`, `<T>(…): T`, `new (…): T`
        let ctor = self.s(0) == "new" && matches!(self.s(1), "(" | "<");
        self.i += ctor as usize;
        let mut name = None;
        let call = ctor || matches!(self.s(0), "(" | "<");
        if !call {
            // modifiers: `readonly`, `+readonly`, `-readonly`, `get`/`set` accessors
            self.i += (matches!(self.s(0), "-" | "+") && self.s(1) == "readonly") as usize;
            self.i += (self.s(0) == "readonly" && !matches!(self.s(1), ":" | "?" | "(" | "," | ";" | "}" | "" | "<" | "-?" | "+?")) as usize;
            self.i += (matches!(self.s(0), "get" | "set") && self.t.get(self.i + 1).is_some_and(|t| t.word() || t.quoted() || t.number() || t.s == "[")) as usize;
            if self.eat("[") {
                // an index signature `[k: string]: T`, a mapped type `[K in T as U]-?: V`, or a computed name `[Symbol.iterator]`
                if self.t.get(self.i)?.quoted() || self.t[self.i].number() { name = Some(self.s(0).trim_matches(['"', '\''])); self.i += 1; } else { self.name()?; }
                if self.eat(":") || self.eat("in") {
                    name = Some("*");
                    self.ty()?;
                    if self.eat("as") { self.ty()?; }
                }
                while self.eat(".") { self.name()?; }
                self.need("]")?;
            } else {
                let t = self.t.get(self.i).filter(|t| t.word() || t.quoted() || t.number())?;
                name = Some(t.s.trim_matches(['"', '\'']));
                self.i += 1;
            }
        }
        let optional = self.eat("?") || self.eat("-?") || self.eat("+?");
        if matches!(self.s(0), "(" | "<") {
            let head = self.text(from);
            let at = self.i;
            if self.eat("<") { self.generics()?; }
            let k = self.signature(":")?;
            let text = self.text(at);
            return Some(Slot { name, head, text: self.text(from), optional, draft: false, method: true, ty: Some(Ty { words: io.into_iter().collect(), text, full: text, k }) });
        }
        // a member with no type is `any` in a declaration but not in an object type literal
        self.slot(from, name, optional, false).filter(|s| self.rx || s.ty.is_some())
    }
}

// ---------------------------------------------------------------- what a declaration's row says

/// The record types a parameter's type is made of (`Options & { … }`): for each, the fields of each member that may be given.
fn records<'t, 'a>(t: &'t Ty<'a>) -> impl Iterator<Item = Vec<&'t [Slot<'a>]>> {
    let parts = if let Kind::Inter(ts) = &t.k { ts.as_slice() } else { std::slice::from_ref(t) };
    parts.iter().map(|p| {
        let ms = if let Kind::Union(ts) = &p.k { ts.as_slice() } else { std::slice::from_ref(p) };
        ms.iter().filter(|m| !m.empty()).map(|m| if let Kind::Rec(fs) = &m.k { fs.as_slice() } else { &[] }).collect()
    })
}
/// A field's own words; an index signature names no field.
fn field_words<'t, 'a>(f: &'t Slot<'a>) -> &'t [Word<'a>] {
    f.ty.as_ref().filter(|_| f.name != Some("*") && !f.method).map_or(&[], |t| &t.words)
}
/// Where a fn's parameters carry a word: the whole parameter (`(true, [])`), or the fields of its record members
/// (`Options & { onDone?: handler … }`), a union's when every member that may be given carries it; `keyed`, which asks
/// rather than allows, when any does. Empty when none does.
pub fn marked(ptypes: &[Option<String>], word: &str) -> Vec<Option<(bool, Vec<String>)>> {
    let one = |t: &Option<String>| {
        let t = parse(t.as_deref()?)?;
        if t.has(word) { return Some((true, vec![])); }
        let mut out: Vec<String> = vec![];
        for ms in records(&t) {
            let each: Vec<Vec<&str>> = ms.iter().map(|fs| fs.iter().filter(|f| field_words(f).iter().any(|w| w.name == word)).filter_map(|f| f.name).collect()).collect();
            let mut names = each.concat();
            if word == "keyed" { names.sort(); names.dedup(); } else { names = each.first().into_iter().flatten().copied().filter(|n| each.iter().all(|m| m.contains(n))).collect(); }
            out.extend(names.into_iter().map(String::from));
        }
        (!out.is_empty()).then_some((false, out))
    };
    let out: Vec<_> = ptypes.iter().map(one).collect();
    if out.iter().any(|x| x.is_some()) { out } else { vec![] }
}
/// MO-10m: the words a native parameter type carries elsewhere than before the type, or before a field's of a record in it
/// (a union's are refused, whatever its members say).
pub fn stray(src: &str) -> Vec<String> {
    let t = parse(src);
    let fields = t.iter().flat_map(|t| if let Kind::Inter(ts) = &t.k { ts.as_slice() } else { std::slice::from_ref(t) }).flat_map(|p| if let Kind::Rec(fs) = &p.k { fs.as_slice() } else { &[] });
    let read: Vec<usize> = t.iter().flat_map(|t| &t.words).chain(fields.flat_map(field_words)).map(|w| w.at).collect();
    ranges(src, &MARKS).into_iter().filter(|r| !read.contains(&r.0)).map(|(a, b)| src[a..b].trim().to_string()).collect()
}
fn part(t: &Ty) -> Part {
    let first = match &t.members()[0].k { Kind::Inter(ts) => ts[0].func(), _ => t.members()[0].func() };
    // an `io` function was read as a value: kept, to change nothing here
    if t.has("ref") { Part::Ref } else if first && !t.has("io") { Part::Fn } else { Part::Value }
}
pub fn part_of(src: &str) -> Part {
    parse(src).map_or(Part::Value, |t| part(&t))
}
pub fn shape_of(src: &str) -> Shape {
    let Some(t) = parse(src) else { return Shape::Part(Part::Value) };
    let slot = |s: &Slot| s.ty.as_ref().map_or(Part::Value, part);
    match &t.bare().k {
        _ if t.has("ref") => Shape::Part(Part::Ref),
        Kind::Tuple(xs) => Shape::Items(xs.iter().map(slot).collect()),
        Kind::Rec(fs) => Shape::Fields(fs.iter().filter_map(|f| Some((f.name?.to_string(), slot(f)))).collect()),
        _ if component(&t) => Shape::Comp,
        _ => Shape::Part(part(&t)),
    }
}
/// MO-11: `Component` or `Component<P>`, a union with one, or one with properties; nothing that only contains one.
pub fn component(t: &Ty) -> bool {
    match &t.k {
        Kind::Union(ts) => ts.iter().any(component),
        Kind::Inter(ts) => component(&ts[0]),
        Kind::Name(n, _) => *n == "Component",
        _ => false,
    }
}
/// MO-10i: the positions of a callback's parameters written `draft`.
pub fn draft_params(t: &Ty) -> Vec<usize> {
    if let Kind::Fn(ps, _) = &t.bare().k { return ps.iter().enumerate().filter(|(_, p)| p.draft).map(|(i, _)| i).collect(); }
    let mut out: Vec<usize> = if let Kind::Union(ts) = &t.bare().k { ts.iter().flat_map(draft_params).collect() } else { vec![] };
    out.sort();
    out.dedup();
    out
}
/// MO-10i: a result's function parts that take draft callbacks, by tuple index or field name.
pub fn draft_parts(ret: Option<&str>) -> Vec<(String, Vec<(usize, Vec<usize>)>)> {
    let Some(t) = ret.and_then(parse) else { return vec![] };
    let tuple = matches!(t.bare().k, Kind::Tuple(_));
    t.slots().iter().enumerate().filter_map(|(i, s)| {
        let Kind::Fn(ps, _) = &s.ty.as_ref()?.bare().k else { return None };
        let d: Vec<_> = ps.iter().enumerate().map(|(i, p)| (i, p.ty.as_ref().map(draft_params).unwrap_or_default())).filter(|(_, d)| !d.is_empty()).collect();
        (!d.is_empty()).then(|| (if tuple { i.to_string() } else { s.name.unwrap_or("").to_string() }, d))
    }).collect()
}
/// MO-10f: a record's field rows, `{ data: pending fails(Error) T }`, by path (`result.data`), and the type without them.
pub fn field_rows(src: &str) -> (String, Vec<(String, bool, Vec<String>)>) {
    fn walk(t: &Ty, prefix: &str, held: &mut Vec<(String, bool, Vec<String>)>) -> String {
        let Kind::Rec(fs) = &t.k else { return t.full.to_string() };
        let fs: Vec<String> = fs.iter().map(|f| {
            let (Some(t), Some(name), false) = (&f.ty, f.name, f.method) else { return f.text.to_string() };
            let path = format!("{prefix}{name}");
            let rows: Vec<&Word> = t.words.iter().take_while(|w| ROWS.contains(&w.name)).collect();
            if !rows.is_empty() { held.push((path.clone(), rows.iter().any(|w| w.name == "pending"), rows.iter().rev().find(|w| w.name == "fails").map(|w| w.classes.clone()).unwrap_or_default())); }
            let rest = Ty { full: &t.full[rows.last().map_or(0, |w| w.end - rows[0].at)..], ..t.clone() };
            format!("{}: {}", f.head, walk(&rest, &format!("{path}."), held))
        }).collect();
        format!("{{ {} }}", fs.join("; "))
    }
    let mut held = vec![];
    let text = if words(src).iter().any(|w| ROWS.contains(&w.name)) { parse(src).map(|t| walk(&t, "", &mut held)) } else { None };
    (text.filter(|_| !held.is_empty()).unwrap_or_else(|| src.to_string()), held)
}
pub fn stray_rows(src: &str) -> bool {
    words(src).iter().any(|w| ROWS.contains(&w.name))
}

// ---------------------------------------------------------------- one step down a declared type (MO-10k)

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TStep {
    Field(String),
    Call,
    Elem,
}
/// The type text without what does not change what it answers: outer parentheses, `readonly`, the function words.
pub fn ty_clean(t: &str) -> &str {
    parse(t).map_or(js_trim(t), |t| t.bare().text)
}
pub fn ty_io(t: &str) -> bool {
    parse(t).is_some_and(|t| t.has("io"))
}
pub fn ty_members(t: &str, present: bool) -> Vec<String> {
    parse(t).map_or_else(|| vec![js_trim(t).to_string()], |t| t.members().iter().filter(|m| !(present && m.empty())).map(|m| m.text.to_string()).collect())
}
/// A record type's fields: `{ a: T; b?: (x: U) => V }`, and `Record<K, V>`, the mapped type `{ [P in K]: V }`.
pub fn ty_fields(t: &str) -> Option<Vec<(String, String)>> { parse(t)?.fields() }
/// MO-12e: a declared type with a member `undefined`, `null` or `void`, as written
pub fn ty_admits_nothing(t: &str) -> bool {
    ty_members(t, false).iter().any(|m| matches!(m.as_str(), "undefined" | "null" | "void"))
}
/// MO-12e: a record type's field `k`: whether it is optional (`k?:`), and its type as written.
pub fn ty_field_opt(t: &str, k: &str) -> Option<(bool, String)> {
    let t = parse(t)?;
    let f = t.present()?.slots().iter().find(|f| f.name == Some(k))?;
    Some((f.optional, f.shown()?))
}
/// The declared type one step down, where the text says it: a field of a record type, the result of a function type,
/// the element of an array type. `None`: the declaration does not say (`any`, a named type, a union of several).
impl Ty<'_> {
    pub fn fields(&self) -> Option<Vec<(String, String)>> {
        match &self.present()?.k {
            Kind::Name("Record", args) => {
                let [k, v] = args.as_slice() else { return None };
                let keys: Vec<&str> = k.members().iter().map(|m| m.text).collect();
                let one = |k: &str| (k.to_string(), v.full.to_string());
                Some(if keys.iter().all(|k| k.starts_with(['"', '\''])) { keys.iter().map(|k| one(&k[1..k.len() - 1])).collect() } else { vec![one("*")] })
            }
            Kind::Rec(fs) => Some(fs.iter().filter_map(|f| Some((f.name?.to_string(), f.shown()?))).collect()),
            _ => None,
        }
    }
    pub fn step(&self, s: &TStep) -> Option<String> {
        if let TStep::Field(k) = s {
            let fs = self.fields()?;
            return fs.iter().find(|f| &f.0 == k).or_else(|| fs.iter().find(|f| f.0 == "*")).map(|f| f.1.clone());
        }
        match (s, &self.present()?.k) {
            (TStep::Call, Kind::Fn(_, r)) => Some(r.full.into()),
            (TStep::Elem, Kind::Array(e)) => Some(e.full.into()),
            (TStep::Elem, Kind::Name("Array" | "ReadonlyArray", args)) => args.first().map(|e| e.full.into()),
            _ => None,
        }
    }
}
pub fn ty_step(t: &str, s: &TStep) -> Option<String> { parse(t)?.step(s) }
/// EF-1b: the declared type one key down: a record's field, or a tuple's element.
pub fn ty_key(t: &str, k: &str) -> Option<String> {
    let (p, n) = (parse(t)?, k.parse::<usize>().ok());
    if let (Some(n), Kind::Tuple(xs)) = (n, &p.present()?.k) { return Some(xs.get(n)?.ty.as_ref()?.full.to_string()); }
    p.step(&TStep::Field(k.to_string()))
}
/// EF-1b: a declared type that is a function (every member that can be present): `(x: T) => void`, `Function`.
pub fn ty_callable(t: &str) -> bool {
    // a type marked `keyed` was read as no function: kept, to change nothing here
    parse(t).filter(|t| !t.has("keyed") && !t.has("key")).is_some_and(|t| { let ms: Vec<_> = t.members().into_iter().filter(|m| !m.empty()).collect(); !ms.is_empty() && ms.iter().all(|m| m.func() || matches!(m.text, "Function" | "VoidFunction")) })
}
/// R-g: a declared type's text as TypeScript reads it.
pub fn plain(src: &str) -> String {
    strip(src, &["key", "keyed", "tracked", "handler", "io", "cleanup"])
}

/// MO-10b: what a primitive's result is — a reader (`ref T`, an accessor), an io function, a value; or a tuple or record
/// of those (only the result and its parts are declared).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Part {
    Setup,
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
/// EF-7b / R-f-6: a callback with exactly a void result discards the answer.
pub(crate) fn void_callback(t: &str) -> bool {
    let members = split_top(t, "|");
    let mut kept = members.iter().map(|s| s.trim()).filter(|s| !matches!(*s, "" | "undefined" | "null"));
    let Some(mut m) = kept.next() else { return false };
    if kept.next().is_some() { return false; }
    if let Some((kw, rest)) = m.split_once(char::is_whitespace) {
        if matches!(kw, "handler" | "action") { m = rest.trim_start(); }
    }
    while m.starts_with('(') && closes_at(m, 0) == Some(m.len() - 1) { m = m[1..m.len() - 1].trim(); }
    if m == "VoidFunction" { return true; }
    if m.starts_with('<') {
        let Some(end) = closes_at(m, 0) else { return false };
        m = m[end + 1..].trim_start();
    }
    if !m.starts_with('(') { return false; }
    let Some(end) = closes_at(m, 0) else { return false };
    m[end + 1..].trim_start().strip_prefix("=>").is_some_and(|r| r.trim() == "void")
}
/// EF-5a: the answer `cleanup () => void`, also where there may be none: `(cleanup () => void) | undefined`. Its type
/// without the word.
pub fn ty_cleanup(t: &str) -> Option<String> {
    let ty = parse(t)?;
    (ty.present()?.full.starts_with("cleanup") && owned(&ty)).then(|| strip(t, &["cleanup"]))
}
fn owned(t: &Ty) -> bool {
    if t.has("cleanup") { return ty_disposer(t.text); }
    match &t.k {
        Kind::Group(t) => owned(t),
        Kind::Union(ts) => { let mut ms = ts.iter().filter(|m| !m.empty()); ms.next().is_some_and(owned) && ms.next().is_none() }
        _ => false,
    }
}
/// A `cleanup` no call reads: in a promise, a record's field, a list, a parameter, a type argument or an alias. `answer`:
/// the type is what a function answers.
pub fn ty_stray_cleanup(t: &Ty, answer: bool) -> bool {
    let stray = |t: &Ty| ty_stray_cleanup(t, false);
    if t.has("cleanup") && !(answer && owned(t)) { return true; }
    match &t.k {
        Kind::Fn(ps, ret) => ps.iter().any(|p| p.ty.as_ref().is_some_and(stray)) || ty_stray_cleanup(ret, true),
        Kind::Rec(xs) | Kind::Tuple(xs) => xs.iter().any(|x| x.ty.as_ref().is_some_and(stray)),
        Kind::Group(t) => ty_stray_cleanup(t, answer),
        Kind::Union(ts) => ts.iter().any(|m| ty_stray_cleanup(m, answer && owned(t))),
        Kind::Array(t) => stray(t),
        Kind::Inter(ts) | Kind::Name(_, ts) => ts.iter().any(stray),
        Kind::Other => false,
    }
}

/// Whether a declared result is a function that takes nothing and answers nothing, `() => void`: what undoes a call.
pub fn ty_disposer(t: &str) -> bool {
    let t = ty_clean(t);
    t == "VoidFunction" || t.starts_with("()") && ty_step(t, &TStep::Call).is_some_and(|r| ty_clean(&r) == "void")
}
