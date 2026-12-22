//! Text of types and declarations: where a literal or a bracket ends, and what stands at the top level.

pub fn js_trim(s: &str) -> &str {
    s.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
}
// Delimiters in a literal type or comment are data. Use byte offsets throughout so
// slicing preserves non-ASCII type names and strings.
pub(crate) fn type_chars(s: &str) -> impl Iterator<Item = (usize, char)> + '_ {
    let mut skip = 0;
    s.char_indices().filter(move |&(i, ch)| {
        if i < skip { return false; }
        if ch == '/' && s[i..].starts_with("//") {
            skip = s[i..].find('\n').map_or(s.len(), |n| i + n);
            return false;
        }
        if ch == '/' && s[i..].starts_with("/*") {
            skip = s[i + 2..].find("*/").map_or(s.len(), |n| i + n + 4);
            return false;
        }
        if matches!(ch, '"' | '\'' | '`') {
            skip = quoted_end(s.as_bytes(), i, &mut vec![]).unwrap_or(s.len());
            return false;
        }
        !(ch == '>' && i > 0 && s.as_bytes()[i - 1] == b'=')
    })
}
pub(crate) fn closes_at(t: &str, at: usize) -> Option<usize> {
    let mut depth = 0i64;
    for (i, ch) in type_chars(&t[at..]) {
        if "([{<".contains(ch) {
            depth += 1;
        } else if ")]}>".contains(ch) {
            depth -= 1;
            if depth == 0 { return Some(at + i); }
        }
    }
    None
}
/// R-g (2026-12-14): a record type's members may be separated by line breaks alone, as TypeScript allows
/// (`{\n  push: (path: string) => void\n  href: string\n}`). Members were split at `;` and `,` only, so such a type was
/// one unreadable member and its commands were dropped. A top-level break separates members unless the type goes on
/// across it: the line ends with an operator or an opening bracket, or the next begins with `|`, `&`, `=>`, `?`, `.` or
/// a closing bracket.
pub(crate) fn member_break(s: &str, at: usize) -> bool {
    let before = s[..at].trim_end();
    let after = s[at + 1..].trim_start();
    !(before.is_empty() || after.is_empty() || before.ends_with(['|', '&', ',', ';', ':', '(', '[', '{', '<', '=', '?']) || before.ends_with("=>")
        || after.starts_with(['|', '&', '=', ')', ']', '}', '>', '?', '.']))
}
pub(crate) fn split_top(s: &str, seps: &str) -> Vec<String> {
    let mut out = vec![];
    let mut depth = 0i64;
    let mut from = 0;
    // G5 (2026-12-13): a function type's result runs to the end of its member, `() => A | B` is one function returning
    // `A | B` (TypeScript), so a `|` or `&` after a top-level `=>` does not split (a `,` or `;` still does)
    let mut arrow = false;
    for (i, ch) in type_chars(s) {
        if "([{<".contains(ch) {
            depth += 1;
        } else if ")]}>".contains(ch) {
            depth -= 1;
        } else if depth == 0 && ch == '=' && s.as_bytes().get(i + 1) == Some(&b'>') {
            arrow = true;
        } else if depth == 0 && ((seps.contains(ch) && !(arrow && (ch == '|' || ch == '&'))) || (ch == '\n' && seps.contains(';') && member_break(s, i))) {
            let item = js_trim(&s[from..i]);
            if !item.is_empty() { out.push(item.to_string()); }
            from = i + ch.len_utf8();
            arrow = false;
        }
    }
    let tail = js_trim(&s[from..]);
    if !tail.is_empty() { out.push(tail.to_string()); }
    out
}
/// R4 (RFC 11): the index just past the string or template literal opening at `b[j]`, with the spans of a template's own
/// substitutions in `subs`. A substitution is scanned as code: braces nest, and a string or template inside it is skipped
/// whole, so `${"}"}` does not end it. None when the literal is not closed.
pub(crate) fn quoted_end(b: &[u8], j: usize, subs: &mut Vec<(usize, usize)>) -> Option<usize> {
    let q = b[j];
    let mut j = j + 1;
    while j < b.len() {
        match b[j] {
            b'\\' => j += 2,
            c if c == q => return Some(j + 1),
            b'$' if q == b'`' && b.get(j + 1) == Some(&b'{') => {
                let start = j + 2;
                let mut depth = 1;
                j = start;
                while depth > 0 {
                    match *b.get(j)? {
                        b'{' => {
                            depth += 1;
                            j += 1;
                        }
                        b'}' => {
                            depth -= 1;
                            if depth == 0 {
                                subs.push((start, j));
                            }
                            j += 1;
                        }
                        b'"' | b'\'' | b'`' => j = quoted_end(b, j, &mut vec![])?,
                        _ => j += 1,
                    }
                }
            }
            _ => j += 1,
        }
    }
    None
}
/// A declaration line without its `// comment` (not a `//` inside a string literal type).
/// `t` with every byte inside a string literal, or inside brackets (`()`, `[]`, `{}`, `<>`), replaced by `_`: the same
/// byte offsets, with only the row's top level left to search for row words.
pub(crate) fn masked(t: &str) -> String {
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
pub(crate) fn code_of(line: &str) -> &str {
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

/// UTF-16 offsets of a text's byte offsets (what JavaScript strings, tsrs mappings and LSP index by).
pub fn utf16_index(s: &str) -> Vec<u32> {
    let mut idx = vec![0u32; s.len() + 1];
    let mut u = 0u32;
    for (b, ch) in s.char_indices() {
        for k in 0..ch.len_utf8() {
            idx[b + k] = u;
        }
        u += ch.len_utf16() as u32;
    }
    idx[s.len()] = u;
    idx
}
