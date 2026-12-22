//! What the parser's spans promise (spec/11 CP-8), checked on a parsed program: each span is inside the source and inside
//! its parent's, a declaration's and a markup item's span starts on the line the node records, and a leaf's span is the
//! text it was parsed from (a name is its name, a member ends with its property). `ref/crate.ts` runs this on every
//! program; an editor's positions are only as good as these.

use crate::ast::*;
use crate::visit::Node;

struct Spans<'a> {
    src: &'a str,
    out: Vec<String>,
    /// (2026-12-18, CP-9 cost) where each line break is: a span's line is found there, not counted from the file's start
    /// at each declaration (10,000 of them were 2 s)
    breaks: Vec<usize>,
}

impl Spans<'_> {
    /// `Span::line`, from the line breaks found once
    fn line(&self, at: Span) -> usize {
        self.breaks.partition_point(|&b| b < (at.start as usize).min(self.src.len())) + 1
    }
    fn bad(&mut self, at: Span, what: String) {
        self.out.push(format!("{}..{} (line {}): {}", at.start, at.end, self.line(at), what));
    }
    /// `at` is a real span, inside the source and inside `parent`.
    fn inside(&mut self, at: Span, parent: Span, what: &str) -> bool {
        if at.is_none() {
            return false;
        }
        let (s, e) = (at.start as usize, at.end as usize);
        if s > e || e > self.src.len() || !self.src.is_char_boundary(s) || !self.src.is_char_boundary(e) {
            self.bad(at, format!("{what}: not a range of the source"));
            return false;
        }
        if !parent.is_none() && (at.start < parent.start || at.end > parent.end) {
            self.bad(at, format!("{what}: outside its parent {}..{}", parent.start, parent.end));
        }
        true
    }
    fn word_in(&mut self, at: Span, name: &str, what: &str) {
        if name.starts_with("$$") {
            return; // a destructuring's temp (RG-4b): the parser's own name for its right side
        }
        // RG-2d: a row list's row fn is written in the list's declaration, under the list's name
        let name = name.strip_suffix("·row").unwrap_or(name);
        let t = at.text(self.src);
        let found = t.match_indices(name).any(|(i, _)| {
            let before = t[..i].chars().next_back();
            let after = t[i + name.len()..].chars().next();
            !before.is_some_and(is_word) && !after.is_some_and(is_word)
        });
        if !found {
            self.bad(at, format!("{what} `{name}` is not in its text"));
        }
    }

    /// Its own promises, then those of every node it holds.
    fn node(&mut self, n: Node, parent: Span) {
        let at = n.span();
        let what = match n { Node::E(e) => e.kind(), Node::S(_) => "statement", Node::D(_) => "declaration", Node::M(_) => "markup" };
        if !self.inside(at, parent, what) {
            match n {
                // the expressions the parser makes: a statement-bodied arrow's `body`, and a destructured name's projection
                // (RG-4b: `.field`, `[i]`, the default's `=== undefined ? d : v`, the right side's temp or `props`, a rest's `omit`, `.slice(n)` or `{ ...omit }`)
                Node::E(e) if matches!(e.k, ExprKind::Lit(Lit::Undefined) | ExprKind::Lit(Lit::Num(_)) | ExprKind::Member { .. } | ExprKind::Index { .. } | ExprKind::If { .. } | ExprKind::Bin { .. } | ExprKind::Id(_) | ExprKind::Omit { .. } | ExprKind::Call { .. } | ExprKind::Rec(_)) => {}
                // the space between two texts, and a module's view of its default component (MO-1c)
                Node::M(m) if m.line.is_none() || matches!(m.kind, MarkupKind::El { .. }) => {}
                Node::E(e) => self.bad(parent, format!("a {} expression has no span", e.kind())),
                Node::S(s) => self.bad(parent, format!("a {} statement has no span", s.kind())),
                Node::D(d) => self.bad(at, format!("the declaration of {} has no span", d.name().unwrap_or("nothing"))),
                Node::M(_) => self.bad(parent, "a markup item has no span".into()),
            }
            return;
        }
        match n {
            Node::E(e) => self.expr(e),
            Node::S(s) => self.stmt(s),
            Node::D(d) => self.decl(d),
            Node::M(m) => self.markup(m),
        }
        // 07 §5a: what a local is given later is read where its `let` stands, and written elsewhere
        if let Node::E(e) = n {
            let start = crate::locals::first(e);
            if !std::ptr::eq(start, e) { return self.node(Node::E(start), at); }
        }
        n.parts(&mut |p, _| p.nodes(&mut |n| self.node(n, at)));
    }
    fn decl(&mut self, d: &Decl) {
        let at = d.span();
        if self.line(at) != d.line() {
            self.bad(at, format!("declaration on line {}, its span starts on line {}", d.line(), self.line(at)));
        }
        if let Some(n) = d.name() { self.word_in(at, n, "the declared name"); }
        let Decl::Import { names, .. } = d else { return };
        for n in names {
            if !self.inside(n.alias_span, at, "import binding") || n.alias_span.text(self.src) != n.alias {
                self.bad(n.alias_span, "incorrect import binding span".into());
            }
            if n.name != "default" && (!self.inside(n.name_span, at, "import name") || n.name_span.text(self.src) != n.name) {
                self.bad(n.name_span, "incorrect import name span".into());
            }
        }
    }
    fn stmt(&mut self, s: &Stmt) {
        match &s.k {
            StmtKind::Write { target, .. } | StmtKind::Optimistic { target, .. } => self.word_in(s.span, &target.name, "the written name"),
            StmtKind::Let { name, .. } | StmtKind::For { name, .. } => self.word_in(s.span, name, "the bound name"),
            StmtKind::Refresh(n) | StmtKind::Affects(n) => self.word_in(s.span, n, "the name"),
            _ => {}
        }
    }
    fn expr(&mut self, e: &Expr) {
        let (at, text) = (e.span, e.span.text(self.src));
        match &e.k {
            ExprKind::Id(n) if text != n => self.bad(at, format!("the name `{n}` spans `{text}`")),
            ExprKind::Member { p, .. } if !text.ends_with(p.as_str()) => self.bad(at, format!("the member `.{p}` spans `{text}`")),
            ExprKind::Use(n) | ExprKind::Pre { name: n, .. } => self.word_in(at, n, "the name"),
            ExprKind::Lit(Lit::Str(_)) if !(text.starts_with('"') || text.starts_with('\'')) => self.bad(at, format!("a string spans `{text}`")),
            ExprKind::Lit(Lit::Num(_)) if !text.starts_with(|c: char| c.is_ascii_digit()) => self.bad(at, format!("a number spans `{text}`")),
            _ => {}
        }
    }
    fn markup(&mut self, m: &Markup) {
        let (at, text) = (m.span, m.span.text(self.src));
        if let Some(l) = m.line.filter(|l| self.line(at) != *l) {
            self.bad(at, format!("markup on line {l}, its span starts on line {}", self.line(at)));
        }
        match &m.kind {
            MarkupKind::El { tag, attrs, .. } => {
                if !tag.is_empty() && !text[1..].starts_with(tag.as_str()) { self.bad(at, format!("the element <{tag}> spans `{text}`")); }
                for a in attrs {
                    if self.inside(a.span, at, "attribute") && a.span.text(self.src) != a.name {
                        self.bad(a.span, format!("the attribute `{}` spans `{}`", a.name, a.span.text(self.src)));
                    }
                }
            }
            MarkupKind::Text(t) if text != t => self.bad(at, format!("the text {t:?} spans {text:?}")),
            MarkupKind::Mview { prop, params, .. } => {
                if let Some(p) = prop { self.word_in(at, p, "the render prop"); }
                for p in params { self.word_in(at, p, "the bound name"); }
            }
            MarkupKind::Mfor { name, .. } if name != crate::ast::KEY_ROW => self.word_in(at, name, "the bound name"),
            _ => {}
        }
    }
}

fn is_word(c: char) -> bool {
    c.is_alphanumeric() || c == '_' || c == '$'
}

/// Every way `p`'s spans break their promise, against `src`, the text it was parsed from; empty when they keep it.
pub fn check_spans(src: &str, p: &Program) -> Vec<String> {
    let mut s = Spans { src, out: vec![], breaks: src.bytes().enumerate().filter(|(_, b)| *b == b'\n').map(|(i, _)| i).collect() };
    p.parts().into_iter().for_each(|part| part.nodes(&mut |n| s.node(n, Span::NONE)));
    s.out
}

/// The range a diagnostic on `line` covers (the checker is line-precise, CN-1a): from where the first node that starts on
/// that line starts, to the furthest any such node reaches on it; the line's text when no node starts there.
pub fn line_range(src: &str, p: &Program, line: usize) -> Option<Span> {
    let (mut ls, mut n) = (0usize, 1usize);
    while n < line {
        ls = ls + src[ls..].find('\n')? + 1;
        n += 1;
    }
    let le = src[ls..].find('\n').map(|j| ls + j).unwrap_or(src.len());
    let mut r: Option<(u32, u32)> = None;
    let mut take = |at: Span| {
        if !at.is_none() && (at.start as usize) >= ls && (at.start as usize) <= le {
            let end = at.end.min(le as u32);
            r = Some(r.map_or((at.start, end), |(a, b)| (a.min(at.start), b.max(end))));
        }
    };
    walk(p, &mut take);
    if let Some((a, b)) = r {
        let t = src[a as usize..b as usize].trim_end();
        return Some(Span::new(a as usize, a as usize + t.len()));
    }
    let text = &src[ls..le];
    let t = text.trim_start();
    let a = ls + (text.len() - t.len());
    Some(Span::new(a, a + t.trim_end().len()))
}

/// Every span `p` holds: declarations, statements, expressions, markup and attributes.
pub fn walk(p: &Program, f: &mut dyn FnMut(Span)) {
    p.visit(&mut |n| {
        f(n.span());
        if let Node::M(Markup { kind: MarkupKind::El { attrs, .. }, .. }) = n { attrs.iter().for_each(|a| f(a.span)); }
        true
    });
}

/// A byte offset as a 1-based line and 0-based column in UTF-16 code units (what LSP and TypeScript count).
pub fn line_col(src: &str, at: u32) -> (usize, usize) {
    let at = (at as usize).min(src.len());
    let ls = src[..at].rfind('\n').map(|i| i + 1).unwrap_or(0);
    (src[..ls].matches('\n').count() + 1, src[ls..at].encode_utf16().count())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::parse::parse_program;

    #[test]
    fn spans_hold_and_a_broken_one_is_caught() {
        let src = "source count := 0\ndoubled = count * 2\naction inc() {\n  count := count + 1\n}\nexport default component App() {\n  <button onClick={inc}>{doubled} {user?.name}</button>\n}\n";
        let mut p = parse_program(src).unwrap();
        assert_eq!(check_spans(src, &p), Vec::<String>::new());
        let Decl::Eq { e, span, .. } = &p.decls[1] else { panic!() };
        assert_eq!(span.text(src), "doubled = count * 2");
        assert_eq!(e.span.text(src), "count * 2");
        let Decl::Action { body, .. } = &p.decls[2] else { panic!() };
        assert_eq!(body[0].span.text(src), "count := count + 1");
        if let Decl::Eq { e, .. } = &mut p.decls[1] {
            e.span = Span::new(e.span.start as usize + 1, e.span.end as usize);
            if let ExprKind::Bin { l, .. } = &mut e.k {
                l.span = Span::new(l.span.start as usize, l.span.end as usize + 1);
            }
        }
        assert_eq!(check_spans(src, &p).len(), 2);
        let r = line_range(src, &p, 4).unwrap();
        assert_eq!(r.text(src), "count := count + 1");
        assert_eq!(line_col(src, r.start), (4, 2));
    }
}
