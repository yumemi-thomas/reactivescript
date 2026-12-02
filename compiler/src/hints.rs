//! Round E (re-check 15, 2026-12-02): what the checker's messages print from a program's own text — an `extend` row
//! merged with the word it lacks (MO-8y), a reader wrapped in its boundary (R-f-5), one action from two (AC-1m), the
//! awaited form of a callback's write (AC-1n). ref/src/check.ts has each beside its message.
use crate::ast::{children, Expr, ExprKind, Field, Node, Span};

/// `{ }` where a block's text is only space (ref's `.replace(/\{\s+\}/g, "{ }")`).
pub fn collapse_empty_braces(t: &str) -> String {
    let mut out = String::new();
    let b = t.as_bytes();
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'{' {
            let mut j = i + 1;
            while j < b.len() && (b[j] as char).is_whitespace() {
                j += 1;
            }
            if j > i + 1 && j < b.len() && b[j] == b'}' {
                out.push_str("{ }");
                i = j + 1;
                continue;
            }
        }
        out.push(b[i] as char);
        i += 1;
    }
    out
}
/// AC-1n: the type of a callback row's first parameter, `handler (v: T) => void` or `(v: T) => void` → `T` (ref's regex).
pub fn late_first_param_type(t: &str) -> Option<String> {
    let t = t.trim_start();
    let t = t.strip_prefix("handler").map(|r| r.trim_start()).unwrap_or(t);
    let t = t.strip_prefix('(')?.trim_start();
    let n = t.find(|c: char| !(c.is_alphanumeric() || c == '_' || c == '$')).unwrap_or(t.len());
    if n == 0 {
        return None;
    }
    let t = t[n..].strip_prefix('?').unwrap_or(&t[n..]).trim_start();
    let t = t.strip_prefix(':')?.trim_start();
    let end = t.find([',', ')'])?;
    let ty = t[..end].trim_end();
    if ty.is_empty() { None } else { Some(ty.to_string()) }
}

/// AC-1n: whether `e` reads one of `names` (a callback's parameters).
pub fn late_reads(e: &Expr, names: &[String]) -> bool {
    match &e.k {
        ExprKind::Id(n) => names.contains(n),
        _ => children(Node::E(e), false).into_iter().any(|c| matches!(c, Node::E(x) if late_reads(x, names))),
    }
}

/// What `merge_extend` adds to a row: `handler` at a parameter (or a field of it, `at.1`), a word before `fn`, a word at
/// its end.
#[derive(Default)]
pub struct MergeAdd {
    pub at: Option<(String, Option<String>)>,
    pub prefix: Option<String>,
    pub tail: Option<String>,
}
/// Re-check 15 (C2, 2026-12-02): an export has one `extend` row (MO-8y), so a word it lacks is printed merged into it.
/// ref's `mergeExtend`.
pub fn merge_extend(row: &str, add: &MergeAdd) -> String {
    // `extend` + its modifiers + `fn|class|component name`
    let lead = row.len() - row.trim_start().len();
    let t = &row[lead..];
    let Some(r0) = t.strip_prefix("extend") else { return row.to_string() };
    if !r0.starts_with(char::is_whitespace) {
        return row.to_string();
    }
    let ws1 = r0.len() - r0.trim_start().len();
    let mut i = lead + "extend".len() + ws1;
    let head1 = &row[..i];
    let mods_at = i;
    loop {
        let w = &row[i..];
        let word: String = w.chars().take_while(|c| c.is_ascii_alphabetic()).collect();
        if matches!(word.as_str(), "pure" | "reads" | "server") && w[word.len()..].starts_with(char::is_whitespace) {
            let rest = &w[word.len()..];
            i += word.len() + (rest.len() - rest.trim_start().len());
        } else {
            break;
        }
    }
    let mods = &row[mods_at..i];
    let w = &row[i..];
    let kw: String = w.chars().take_while(|c| c.is_ascii_alphabetic()).collect();
    if !matches!(kw.as_str(), "fn" | "class" | "component") {
        return row.to_string();
    }
    let after_kw = &w[kw.len()..];
    let sp = after_kw.len() - after_kw.trim_start().len();
    if sp == 0 {
        return row.to_string();
    }
    let name_part = &after_kw[sp..];
    let nl = name_part.find(|c: char| !(c.is_alphanumeric() || c == '_' || c == '$' || c == '.')).unwrap_or(name_part.len());
    if nl == 0 {
        return row.to_string();
    }
    let kind_name = &row[i..i + kw.len() + sp + nl];
    let mut rest = row[i + kw.len() + sp + nl..].to_string();
    let head = match &add.prefix {
        Some(p) => format!("{head1}{p} {kind_name}"),
        None => format!("{head1}{mods}{kind_name}"),
    };
    if let Some((pname, key)) = &add.at {
        let word = match key {
            Some(k) => format!("{pname}: {{ {k}: handler }}"),
            None => format!("{pname}: handler"),
        };
        if !rest.starts_with('(') {
            rest = format!("({word}){rest}");
        } else {
            let b = rest.as_bytes();
            let (mut d, mut end) = (0i32, None);
            for (j, &c) in b.iter().enumerate() {
                match c {
                    b'(' | b'{' | b'[' => d += 1,
                    b')' | b'}' | b']' => {
                        d -= 1;
                        if d == 0 {
                            end = Some(j);
                            break;
                        }
                    }
                    _ => {}
                }
            }
            let Some(end) = end else { return row.to_string() };
            let ps = rest[1..end].to_string();
            let tail = rest[end..].to_string();
            let mut merged = None;
            if let Some(k) = key {
                // `pname: {` at the start of the list or after `,` / `(`
                let pb = ps.as_bytes();
                let mut at = None;
                let mut j = 0;
                while let Some(off) = ps[j..].find(pname.as_str()) {
                    let st = j + off;
                    let before_ok = ps[..st].trim_end().is_empty() || ps[..st].trim_end().ends_with(',') || ps[..st].trim_end().ends_with('(');
                    let after = ps[st + pname.len()..].trim_start();
                    if before_ok && after.starts_with(':') && after[1..].trim_start().starts_with('{') {
                        let open = ps.len() - after[1..].trim_start().len();
                        at = Some(open);
                        break;
                    }
                    j = st + pname.len();
                }
                if let Some(open) = at {
                    let (mut d, mut e) = (0i32, None);
                    for (q, &c) in pb.iter().enumerate().skip(open) {
                        match c {
                            b'{' | b'(' | b'[' => d += 1,
                            b'}' | b')' | b']' => {
                                d -= 1;
                                if d == 0 {
                                    e = Some(q);
                                    break;
                                }
                            }
                            _ => {}
                        }
                    }
                    if let Some(e) = e {
                        let inner = ps[open + 1..e].trim();
                        let inner = inner.strip_suffix(';').unwrap_or(inner);
                        merged = Some(format!("{}{{ {}{k}: handler }}{}", &ps[..open], if inner.is_empty() { String::new() } else { format!("{inner}; ") }, &ps[e + 1..]));
                    }
                }
            }
            let ps2 = merged.unwrap_or_else(|| if ps.trim().is_empty() { word.clone() } else { format!("{}, {word}", ps.trim()) });
            rest = format!("({ps2}{tail}");
        }
    }
    let out = format!("{head}{rest}");
    match &add.tail {
        Some(w) if !out.trim_end().ends_with(&format!(" {w}")) => format!("{} {w}", out.trim_end()),
        _ => out,
    }
}

/// Re-check 15's c05 (2026-12-02): where the reader that can fail is a hole of the view (`{book.title}`), the boundary
/// printed around it, from its own text — `(hole, wrapped)`; elsewhere (an attribute, a control) none. ref's `holeWrap`.
pub fn hole_wrap(src: &str, at: Span, cls: &str) -> Option<(String, String)> {
    if src.is_empty() || at.is_none() {
        return None;
    }
    let b = src.as_bytes();
    let (s0, e0) = (at.start as usize, at.end as usize);
    if e0 > b.len() || s0 == 0 {
        return None;
    }
    let mut a = s0 as isize - 1;
    while a >= 0 && (b[a as usize] as char).is_whitespace() {
        a -= 1;
    }
    let mut z = e0;
    while z < b.len() && (b[z] as char).is_whitespace() {
        z += 1;
    }
    if a < 0 || b[a as usize] != b'{' || z >= b.len() || b[z] != b'}' {
        return None;
    }
    let mut p = a - 1;
    while p >= 0 && (b[p as usize] as char).is_whitespace() {
        p -= 1;
    }
    if p >= 0 && b[p as usize] == b'=' {
        return None;
    }
    let hole = &src[a as usize..=z];
    let expr = &src[s0..e0];
    let suffix = if cls == "Error" { String::new() } else { format!(": {cls}") };
    Some((hole.to_string(), format!("{{errored fallback(e{suffix}) {{ <span>{{e.message}}</span> }} {{ {{{expr}}} }}}}")))
}

/// A body's tokens as TWO_ASYNC_WRITERS's one action reads them: `(kind, text, start)` — string and number literals, names,
/// and every other character. ref's `lexLits`.
pub fn lex_lits(t: &str) -> Vec<(&'static str, String, usize)> {
    let b: Vec<(usize, char)> = t.char_indices().collect();
    let end = |j: usize| if j < b.len() { b[j].0 } else { t.len() };
    let mut out = vec![];
    let mut i = 0;
    while i < b.len() {
        let (at, c) = b[i];
        if c.is_whitespace() {
            i += 1;
            continue;
        }
        if c == '"' || c == '\'' {
            let mut j = i + 1;
            while j < b.len() && b[j].1 != c {
                j += if b[j].1 == '\\' { 2 } else { 1 };
            }
            out.push(("str", t[at..end((j + 1).min(b.len()))].to_string(), at));
            i = j + 1;
            continue;
        }
        if c.is_ascii_digit() {
            let mut j = i;
            while j < b.len() && (b[j].1.is_ascii_digit() || b[j].1 == '.' || b[j].1 == '_') {
                j += 1;
            }
            out.push(("num", t[at..end(j)].to_string(), at));
            i = j;
            continue;
        }
        if c.is_ascii_alphabetic() || c == '_' || c == '$' {
            let mut j = i;
            while j < b.len() && (b[j].1.is_ascii_alphanumeric() || b[j].1 == '_' || b[j].1 == '$') {
                j += 1;
            }
            out.push(("id", t[at..end(j)].to_string(), at));
            i = j;
            continue;
        }
        out.push(("op", c.to_string(), at));
        i += 1;
    }
    out
}

/// AC-1n: whether `name` stands in `t` as a name of its own (not part of another, not a field: `.name`).
pub fn word_at(t: &str, name: &str) -> bool {
    t != replace_word_all(t, name, "\u{0}")
}
/// `t` with every `name` standing as a name of its own written `with` (ref's `(?<![\w$.])name(?![\w$])` regex).
pub fn replace_word_all(t: &str, name: &str, with: &str) -> String {
    let is_w = |c: char| c.is_alphanumeric() || c == '_' || c == '$';
    let mut out = String::new();
    let mut i = 0;
    while i < t.len() {
        if t[i..].starts_with(name) {
            let before = t[..i].chars().next_back();
            let after = t[i + name.len()..].chars().next();
            if !before.is_some_and(|c| is_w(c) || c == '.') && !after.is_some_and(is_w) {
                out.push_str(with);
                i += name.len();
                continue;
            }
        }
        let c = t[i..].chars().next().unwrap();
        out.push(c);
        i += c.len_utf8();
    }
    out
}

/// W-1a (re-check 15's F-C): whether a local's first value may hold a source's whole value — the source itself (`is_src`:
/// what a name is bound to; unbound in a scenario's row, `dynamic`), by `peek` or `latest`, an arm of `?:`/`??`/`||`/`&&`,
/// an item or a field written out. ref/compile/emit.ts `holdsRoot`.
pub fn holds_root(e: &Expr, is_src: &dyn Fn(&str) -> Option<bool>, dynamic: bool) -> bool {
    let h = |x: &Expr| holds_root(x, is_src, dynamic);
    match &e.k {
        ExprKind::Id(n) => is_src(n).unwrap_or(dynamic),
        ExprKind::Peek(x) | ExprKind::Latest(x) => h(x),
        ExprKind::If { t, f, .. } => h(t) || h(f),
        ExprKind::Bin { op, l, r } => matches!(op.as_str(), "??" | "||" | "&&") && (h(l) || h(r)),
        ExprKind::Arr(xs) => xs.iter().any(|x| !matches!(x.k, ExprKind::Spread(_)) && h(x)),
        ExprKind::Rec(fs) => fs.iter().any(|f| matches!(f, Field::Kv { v, .. } if h(v))),
        _ => false,
    }
}
