//! C-3, O-4b (2026-12-19): the types a relative TypeScript file declares at its top level, each with its text, and the names
//! it imports and exports under another — for `import type { Todo } from './api.ts'`, whose shape the checker reads
//! (`check/shapes.rs`). What it cannot read (a namespace, a package's types) is not known there.

use crate::declare::JsDecl;
use crate::text::{member_break, quoted_end, split_top};

/// The files an import from TypeScript's side names, in the order TypeScript tries them.
pub(crate) fn candidates(from: &str) -> Vec<String> {
    const SOURCES: [(&str, &[&str]); 8] = [(".js", &[".ts", ".tsx", ".d.ts"]), (".jsx", &[".tsx", ".d.ts"]), (".mjs", &[".mts", ".d.mts"]), (".cjs", &[".cts", ".d.cts"]),
        (".ts", &[".ts"]), (".tsx", &[".tsx"]), (".mts", &[".mts"]), (".cts", &[".cts"])];
    if let Some((stem, to)) = SOURCES.iter().find_map(|(ext, to)| from.strip_suffix(ext).map(|s| (s, to))) { return to.iter().map(|e| format!("{stem}{e}")).collect(); }
    [".ts", ".tsx", ".d.ts", "/index.ts", "/index.tsx", "/index.d.ts"].iter().map(|e| format!("{}{e}", from.trim_end_matches('/'))).collect()
}

/// `src` with its comments, literals' text and regular expressions blank, at the same places.
fn code(src: &str) -> Vec<u8> {
    let (b, mut out, mut j) = (src.as_bytes(), src.as_bytes().to_vec(), 0);
    let word = |c: u8| c.is_ascii_alphanumeric() || c == b'_' || c == b'$' || c >= 0x80;
    while j < b.len() {
        let before = out[..j].iter().rposition(|c| !c.is_ascii_whitespace());
        let end = match b[j] {
            b'/' if b[j..].starts_with(b"//") => b[j..].iter().position(|c| *c == b'\n').map_or(b.len(), |n| j + n),
            b'/' if b[j..].starts_with(b"/*") => src[j + 2..].find("*/").map_or(b.len(), |n| j + n + 4),
            // a regular expression where an expression starts, not a division
            b'/' if before.is_none_or(|k| b"(,=:[!&|?{};+-*%~^<>".contains(&out[k]) || {
                let from = out[..=k].iter().rposition(|c| !word(*c)).map_or(0, |n| n + 1);
                matches!(&out[from..=k], b"return" | b"typeof" | b"case" | b"in" | b"of" | b"delete" | b"void" | b"throw" | b"else" | b"do")
            }) => {
                let (mut k, mut class) = (j + 1, false);
                while k < b.len() && b[k] != b'\n' && (class || b[k] != b'/') {
                    match b[k] { b'\\' => k += 1, b'[' => class = true, b']' => class = false, _ => {} }
                    k += 1;
                }
                if b.get(k) == Some(&b'/') { k + 1 } else { j + 1 }
            }
            // a literal's quotes stay
            b'`' => quoted_end(b, j, &mut vec![]).unwrap_or(b.len()),
            b'"' | b'\'' => quoted_end(b, j, &mut vec![]).filter(|e| !b[j..*e].contains(&b'\n')).unwrap_or(j + 1),
            _ => { j += 1; continue; }
        };
        let end = end.min(b.len());
        let quote = matches!(b[j], b'"' | b'\'' | b'`') && end > j + 1;
        for (k, c) in out.iter_mut().enumerate().take(end).skip(j) { if *c != b'\n' && !(quote && (k == j || k + 1 == end)) { *c = if quote { b'_' } else { b' ' }; } }
        j = end;
    }
    out
}

/// The rows; none where the file's brackets do not match (it is not read as TypeScript reads it).
pub(crate) fn types(src: &str) -> Vec<JsDecl> {
    let code = code(src);
    let Ok(code) = String::from_utf8(code) else { return vec![] };
    let b = code.as_bytes();
    let word = |c: u8| c.is_ascii_alphanumeric() || c == b'_' || c == b'$' || c >= 0x80;
    let space = |mut i: usize| { while i < b.len() && b[i].is_ascii_whitespace() { i += 1; } i };
    let name_at = |i: usize| { let n = b[i.min(b.len())..].iter().take_while(|c| word(**c)).count(); &code[i.min(b.len())..i + n] };
    // past a bracket
    let closes = |i: usize| { let mut d = 0; (i..b.len()).find(|&k| { if b"({[".contains(&b[k]) { d += 1 } else if b")}]".contains(&b[k]) { d -= 1 } d == 0 }) };
    let line = |i: usize| b[..i].iter().filter(|c| **c == b'\n').count() + 1;
    let ty = |name: &str, i: usize, text: String| JsDecl::Type { name: name.to_string(), line: line(i), text };
    let (mut out, mut i) = (vec![], 0);
    while i < b.len() {
        if b"({[".contains(&b[i]) { match closes(i) { Some(k) => { i = k + 1; continue; } None => return vec![] } }
        if b")}]".contains(&b[i]) { return vec![]; }
        if !word(b[i]) { i += 1; continue; }
        let w = name_at(i);
        let member = code[..i].trim_end().ends_with('.');
        let (at, next) = (i, space(i + w.len()));
        i += w.len();
        if member { continue; }
        let name = name_at(next);
        let after = space(next + name.len());
        match w {
            "type" if !name.is_empty() && matches!(b.get(after), Some(b'=' | b'<')) => {
                let Some(end) = alias_end(&code, after) else { return vec![] };
                out.push(ty(name, at, src[at..end].to_string()));
                i = end;
            }
            "interface" if !name.is_empty() => {
                let Some(end) = code[after..].find('{').and_then(|k| body(&code, after, after + k)).and_then(closes) else { return vec![] };
                out.push(ty(name, at, src[at..=end].to_string()));
                i = end + 1;
            }
            "enum" if !name.is_empty() => out.push(ty(name, at, format!("type {name} = boolean"))),
            "class" | "namespace" | "module" if !name.is_empty() => out.push(ty(name, at, format!("type {name} = unknown"))),
            "import" | "export" => {
                // `import D, * as N, { A as B } from "x"`, `export { A as B } from "x"`, `export * from "x"`
                let mut k = next;
                if name == "type" && (b.get(after).is_some_and(|c| matches!(c, b'{' | b'*')) || w == "import" && b.get(after).is_some_and(|c| word(*c)) && name_at(after) != "from") { k = after; }
                let exported = w == "export";
                if exported && !matches!(b.get(k), Some(b'{' | b'*')) { continue; }
                let (mut names, start): (Vec<(String, String)>, usize) = (vec![], k);
                while k < b.len() {
                    match b[k] {
                        b'{' => {
                            let Some(end) = closes(k) else { return vec![] };
                            for p in split_top(&src[k + 1..end], ",") {
                                let ws: Vec<&str> = p.split_whitespace().filter(|w| *w != "as").collect();
                                let ws = if ws.len() > 1 && ws[0] == "type" { &ws[1..] } else { &ws[..] };
                                if let (Some(n), Some(a)) = (ws.first(), ws.last()) { names.push((a.to_string(), n.to_string())); }
                            }
                            k = end + 1;
                        }
                        b'*' => {
                            let a = space(k + 1);
                            if name_at(a) == "as" { let n = name_at(space(a + 2)); names.push((n.to_string(), "default".into())); k = space(a + 2) + n.len(); }
                            else { names.push(("*".into(), "*".into())); k += 1; }
                        }
                        b',' => k += 1,
                        c if c.is_ascii_whitespace() => k += 1,
                        c if word(c) && !exported && name_at(k) != "from" => { let n = name_at(k); names.push((n.to_string(), "default".into())); k += n.len(); }
                        _ => break,
                    }
                }
                let mut path = None;
                if name_at(k) == "from" {
                    let q = space(k + 4);
                    if let Some(end) = b.get(q).filter(|c| matches!(c, b'"' | b'\'')).and_then(|c| b[q + 1..].iter().position(|x| x == c)) { path = Some(src[q + 1..q + 1 + end].to_string()); k = q + end + 2; }
                } else if !exported { path = Some(String::new()); }
                if k > start { i = k; }
                for (alias, name) in names { out.push(JsDecl::From { alias, name, path: path.clone(), exported, line: line(at) }); }
            }
            _ => {}
        }
    }
    out
}
/// An interface's `{`: past the `{ … }` of a type it extends (`extends Box<{ a: string }> {`).
fn body(code: &str, from: usize, at: usize) -> Option<usize> {
    let depth = |s: &str| s.matches('<').count() as i64 - (s.matches('>').count() - s.matches("=>").count()) as i64;
    let mut at = at;
    while depth(&code[from..at]) > 0 { at += 1 + code[at + 1..].find('{')?; }
    Some(at)
}
/// Where a type alias's text ends: at its `;`, or at the line break that ends it.
fn alias_end(code: &str, from: usize) -> Option<usize> {
    let b = code.as_bytes();
    let mut depth = 0i64;
    for k in from..b.len() {
        match b[k] {
            b'(' | b'[' | b'{' | b'<' => depth += 1,
            b'>' if b[k - 1] == b'=' => {}
            b')' | b']' | b'}' | b'>' => { depth -= 1; if depth < 0 { return None; } }
            b';' if depth == 0 => return Some(k),
            b'\n' if depth == 0 && member_break(&code[from..], k - from) => {
                let (before, after) = (code[from..k].trim_end(), code[k..].trim_start());
                let ends = |w: &str| before.strip_suffix(w).is_some_and(|s| s.ends_with(|c: char| !c.is_alphanumeric() && c != '_' && c != '$'));
                if !after.starts_with("extends") && !["extends", "keyof", "readonly", "infer", "is", "typeof", "unique"].iter().any(|w| ends(w)) { return Some(k); }
            }
            _ => {}
        }
    }
    (depth == 0).then_some(b.len())
}

/// The text of a declaration file, with those of the TypeScript files its types come from.
pub(crate) fn texts(path: &str, declarations: &indexmap::IndexMap<String, Vec<JsDecl>>, read: &dyn Fn(&str) -> Option<String>) -> Option<String> {
    let mut out = read(path)?;
    let (mut seen, mut work) = (vec![path], vec![path]);
    while let Some(p) = work.pop() {
        for row in declarations.get(p).into_iter().flatten() {
            let JsDecl::From { path: Some(to), .. } = row else { continue };
            if to.is_empty() || seen.contains(&to.as_str()) { continue; }
            seen.push(to);
            work.push(to);
            out.push_str(&format!("\0{to}\0{}", read(to).unwrap_or_default()));
        }
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn names(src: &str) -> Vec<String> {
        types(src).iter().map(|d| match d { JsDecl::Type { text, .. } => text.split_whitespace().collect::<Vec<_>>().join(" "), JsDecl::From { alias, name, path, exported, .. } => format!("{}{alias}={name}@{}", if *exported { "^" } else { "" }, path.as_deref().unwrap_or("-")), _ => String::new() }).collect()
    }
    #[test]
    fn reads_the_types_a_file_declares() {
        let src = "// type No = 1\nimport type { A, B as C } from './b'\nimport D, * as N from \"pkg\"\nexport type T<X = () => void> =\n  | { v: X }\n  | null\nexport interface I extends T<{ a: 1 }>, C { k: string }\nconst re = /[{\"]/, f = () => { type Inner = 1 }\nexport enum E { A }\nclass K {}\nexport { T as U }\nexport * from './c.js'\ntype Last = A\n  extends B ? 1 : 2\nconst type = 1";
        assert_eq!(names(src), ["A=A@./b", "C=B@./b", "D=default@pkg", "N=default@pkg", "type T<X = () => void> = | { v: X } | null", "interface I extends T<{ a: 1 }>, C { k: string }",
            "type E = boolean", "type K = unknown", "^U=T@-", "^*=*@./c.js", "type Last = A extends B ? 1 : 2"]);
        assert!(types("type A = 1\nfunction f( { }").is_empty());
    }
}
