//! R-f-5 (round G, 2026-12-04, re-check 17's c04): what UNHANDLED_FAILURE prints where the reader that can fail is no
//! hole of the view — the boundary around the `{if …}` or the element that holds it, from its own text. ref's
//! `markupWrap` (`ref/src/check.ts`).
use crate::ast::{children, Decl, Markup, MarkupKind, Node, Span};

/// Round G (re-check 17's c04): where the reader that can fail is no hole — an `if`'s condition, an attribute — the
/// boundary printed around what holds it: the `{if …}` (its whole chain) or the element, from their own text. On one line,
/// the whole replacement; over several, what to write before its first line and after its last. ref's `markupWrap`.
pub fn markup_wrap(src: &str, decls: &[Decl], view: &[Markup], at: Span, cls: &str) -> Option<String> {
    if src.is_empty() || at.is_none() {
        return None;
    }
    fn walk(n: Node<'_>, src: &str, at: Span, best: &mut Option<(usize, usize)>) {
        if let Node::M(m) = n {
            let want = match &m.kind {
                MarkupKind::Mif { .. } => Some(b'{'),
                MarkupKind::El { tag, .. } if !tag.is_empty() => Some(b'<'),
                _ => None,
            };
            if let Some(c) = want {
                if !m.span.is_none() {
                    let (s0, s1) = (m.span.start as usize, m.span.end as usize);
                    if s1 <= src.len() && src.as_bytes().get(s0) == Some(&c) && m.span.start <= at.start && at.end <= m.span.end && best.is_none_or(|(a, b)| s1 - s0 < b - a) {
                        *best = Some((s0, s1));
                    }
                }
            }
        }
        for c in children(n, false) {
            walk(c, src, at, best);
        }
    }
    let mut best = None;
    for d in decls {
        walk(Node::D(d), src, at, &mut best);
    }
    for m in view {
        walk(Node::M(m), src, at, &mut best);
    }
    let (s0, s1) = best?;
    let text = &src[s0..s1];
    let open = format!("{{errored fallback(e{}) {{ <span>{{e.message}}</span> }} {{", if cls == "Error" { String::new() } else { format!(": {cls}") });
    if !text.contains('\n') {
        return Some(format!("write `{open} {text} }}}}` in place of `{text}`"));
    }
    let line_of = |i: usize| src[..i].split('\n').count();
    let first = text[..text.find('\n').unwrap_or(text.len())].trim_end();
    let last = text[text.rfind('\n').map_or(0, |i| i + 1)..].trim();
    Some(format!("write `{open}` before `{first}` (line {}), and `}}}}` after its last line, `{last}` (line {})", line_of(s0), line_of(s1)))
}
