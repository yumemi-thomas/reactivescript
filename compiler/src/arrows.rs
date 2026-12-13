//! 07 §3 (round G, 2026-12-04, re-check 17's c03): a closure's parameter written as a pattern, printed with one name —
//! what `parse`'s hint says for TanStack's `({ pageParam }) => fetchPhotos(pageParam)`. ref's `patternParamMsg`
//! (`ref/src/parse.ts`). A leaf: it reads a line of text.
use regex::Regex;
use std::sync::LazyLock;

static PATTERN_ARROW: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\(\s*([\[{][^()]*?[\]}])\s*(?::\s*([^()=]*?))?\s*\)\s*=>\s*").unwrap());
/// 07 §3 (round G, re-check 17's c03): a closure's parameter is a name — and where the parameter written is a pattern of
/// names whose closure ends on its line (`({ pageParam }) => fetchPhotos(pageParam)`), the message prints that closure
/// with one name, as it pastes: `(ctx) => fetchPhotos(ctx.pageParam)`. ref's `patternParamMsg`.
pub fn pattern_param_msg(line: &str) -> String {
    match pattern_param_fix(line) {
        Some(fix) => format!("a closure's parameter is a name in .rx: take the value whole and read its parts — write {fix} (07 §3)"),
        None => "a closure's parameter is a name in .rx: take the value whole and read its parts, `(kv) => kv[0] + kv[1]`, or `([k, v])` as `(kv) => { let [k, v] = kv; … }` in imperative code (07 §3)".into(),
    }
}
fn pattern_param_fix(line: &str) -> Option<String> {
    let m = PATTERN_ARROW.captures(line)?;
    let whole = m.get(0)?;
    let pat = m.get(1)?.as_str();
    let ty = m.get(2).map(|t| t.as_str().trim().to_string()).filter(|t| !t.is_empty());
    let obj = pat.starts_with('{');
    let pb = pat.as_bytes();
    let mut i = 0usize;
    let mut paths: Vec<(String, String)> = vec![];
    fn ws(pb: &[u8], i: &mut usize) {
        while *i < pb.len() && (pb[*i] as char).is_ascii_whitespace() {
            *i += 1;
        }
    }
    fn ident(pat: &str, i: &mut usize) -> Option<String> {
        let b = pat.as_bytes();
        let s = *i;
        if s >= b.len() || !(b[s].is_ascii_alphabetic() || b[s] == b'_' || b[s] == b'$') {
            return None;
        }
        let mut e = s + 1;
        while e < b.len() && (b[e].is_ascii_alphanumeric() || b[e] == b'_' || b[e] == b'$') {
            e += 1;
        }
        *i = e;
        Some(pat[s..e].to_string())
    }
    fn read(pat: &str, i: &mut usize, at: &str, paths: &mut Vec<(String, String)>) -> bool {
        let pb = pat.as_bytes();
        ws(pb, i);
        if pb.get(*i) == Some(&b'{') {
            *i += 1;
            loop {
                ws(pb, i);
                if pb.get(*i) == Some(&b'}') {
                    *i += 1;
                    return true;
                }
                let Some(k) = ident(pat, i) else { return false };
                ws(pb, i);
                if pb.get(*i) == Some(&b':') {
                    *i += 1;
                    if !read(pat, i, &format!("{at}.{k}"), paths) {
                        return false;
                    }
                } else {
                    paths.push((k.clone(), format!("{at}.{k}")));
                }
                ws(pb, i);
                if pb.get(*i) == Some(&b',') {
                    *i += 1;
                    continue;
                }
                ws(pb, i);
                if pb.get(*i) != Some(&b'}') {
                    return false;
                }
            }
        }
        if pb.get(*i) == Some(&b'[') {
            *i += 1;
            let mut n = 0;
            loop {
                ws(pb, i);
                if pb.get(*i) == Some(&b']') {
                    *i += 1;
                    return true;
                }
                if pb.get(*i) == Some(&b',') {
                    *i += 1;
                    n += 1;
                    continue;
                }
                if !read(pat, i, &format!("{at}[{n}]"), paths) {
                    return false;
                }
                ws(pb, i);
                if pb.get(*i) == Some(&b',') {
                    *i += 1;
                    n += 1;
                    continue;
                }
                ws(pb, i);
                if pb.get(*i) != Some(&b']') {
                    return false;
                }
            }
        }
        let Some(k) = ident(pat, i) else { return false };
        paths.push((k, at.to_string()));
        true
    }
    if !read(pat, &mut i, "\u{0}", &mut paths) {
        return None;
    }
    ws(pb, &mut i);
    if i != pat.len() || paths.is_empty() {
        return None;
    }
    // the body, to where the closure ends on this line
    let lb = line.as_bytes();
    let b0 = whole.end();
    let (mut depth, mut j, mut q) = (0i32, b0, 0u8);
    while j < lb.len() {
        let ch = lb[j];
        if q != 0 {
            if ch == b'\\' {
                j += 1;
            } else if ch == q {
                q = 0;
            }
            j += 1;
            continue;
        }
        match ch {
            b'"' | b'\'' | b'`' => q = ch,
            b'(' | b'[' | b'{' => depth += 1,
            b')' | b']' | b'}' => {
                if depth == 0 {
                    break;
                }
                depth -= 1;
            }
            b',' | b';' if depth == 0 => break,
            _ => {}
        }
        j += 1;
    }
    if depth != 0 || q != 0 {
        return None;
    }
    let j = j.min(lb.len());
    let body = line[b0..j].trim_end();
    if body.is_empty() {
        return None;
    }
    let is_w = |c: u8| c.is_ascii_alphanumeric() || c == b'_' || c == b'$';
    let has_word = |t: &str, n: &str| -> bool { replace_word(t, n, "\u{0}") != t };
    fn replace_word(t: &str, n: &str, with: &str) -> String {
        let tb = t.as_bytes();
        let is_w = |c: u8| c.is_ascii_alphanumeric() || c == b'_' || c == b'$';
        let mut out = String::new();
        let mut i = 0;
        while i < t.len() {
            if t[i..].starts_with(n) && (i == 0 || !(is_w(tb[i - 1]) || tb[i - 1] == b'.')) && (i + n.len() >= t.len() || !is_w(tb[i + n.len()])) {
                out.push_str(with);
                i += n.len();
            } else {
                let c = t[i..].chars().next().unwrap_or(' ');
                out.push(c);
                i += c.len_utf8();
            }
        }
        out
    }
    let _ = is_w;
    let base = if obj { "ctx" } else { "kv" };
    let mut v = base.to_string();
    let mut k = 2;
    while has_word(body, &v) || paths.iter().any(|(n, _)| *n == v) {
        v = format!("{base}{k}");
        k += 1;
    }
    let mut out = body.to_string();
    for (n, p) in &paths {
        let key = Regex::new(&format!(r"[{{,]\s*{}\s*[:,}}]", regex::escape(n))).ok()?;
        if key.is_match(body) {
            return None;
        }
        out = replace_word(&out, n, &p.replace('\u{0}', &v));
    }
    let ty = ty.map(|t| format!(": {t}")).unwrap_or_default();
    Some(format!("`({v}{ty}) => {out}` in place of `{}`", &line[whole.start()..b0 + body.len()]))
}
