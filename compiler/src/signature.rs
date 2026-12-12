//! MO-3 / MO-9: a module's signature — what an importer is checked against — and its `.d.rx` text, printed and read back
//! (`ref/src/signature.ts`). One export per line:
//!
//!   export source products: pending fails(Error) = …        a question (ST-5); `:= …` a plain source
//!   export discount: pending fails(Error)                   an equation; `io` when bound to an io value
//!   export pure fn qtyOf(id) rejects(Offline) instantiates  a fn (`ref` params; RG-6); `rejects(…)` absent: none
//!   export server fn add(id) rejects(Error)                 12 SF-1 (`server pure fn` when no io)
//!   export action setCoupon
//!   export error NotFound(id)
//!   export type Product
//!   export context theme: source pending Theme = …          rows, then the written type; `= …` a default
//!   export component Panel(props: { title; children: catches(Error) provides(./theme.rx#theme) }) fails(Error) uses(…) shape(…)

use crate::content::Shape;
use crate::value::Value;
use indexmap::{IndexMap, IndexSet};
use regex::Regex;
use std::sync::LazyLock;

pub const HOLD: &str = "$hold";

/// What a catch or a boundary discharges: named classes, or every failure.
#[derive(Debug, Clone, PartialEq)]
pub enum Catch {
    All,
    Set(IndexSet<String>),
}
impl Catch {
    pub fn of(classes: &Option<Vec<String>>) -> Catch {
        match classes {
            Some(c) => Catch::Set(c.iter().cloned().collect()),
            None => Catch::All,
        }
    }
    pub fn caught(&self, cls: &str) -> bool {
        match self {
            Catch::All => true,
            Catch::Set(s) => cls != "Error" && s.contains(cls),
        }
    }
    pub fn is_empty_set(&self) -> bool {
        matches!(self, Catch::Set(s) if s.is_empty())
    }
}

/// MO-11k: an explicitly typed slot. `plain` also admits static JSX.
#[derive(Debug, Clone, Copy, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct RenderProp {
    pub optional: bool,
    pub plain: bool,
}

/// Type-only imports need just the declared views, including when the
/// exported name is itself a function type used in another props type.
#[derive(Debug, Default, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct TypeViews {
    pub render: bool,
    pub plain: bool,
    pub slots: Vec<(String, RenderProp)>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct PropSig {
    pub view: Option<RenderProp>,
    pub f: Catch,
    pub p: Catch,
    pub rendered: bool,
    pub action: Option<(Catch, String)>,
    /// MO-11c: a JS component's prop that takes a component value
    pub component: bool,
    /// MO-11o: the component renders what this prop's value carries (`f` and `p` are then what is above that)
    pub renders: bool,
    /// MO-10f: the fields of this prop its type says hold or fail where they are read (path, holds, classes): a JS
    /// result with such fields may be given whole
    pub takes: Vec<(String, bool, Vec<String>)>,
}
#[derive(Debug, Clone, PartialEq)]
pub struct Own {
    pub cls: String,
    pub what: String,
    pub at: Option<String>,
}
/// MO-3: an exported component as an importer sees it.
#[derive(Debug, Clone, PartialEq)]
pub struct CompSig {
    pub borrows: Vec<Vec<String>>,
    /// First segment is the context identity or the empty string for props.
    pub calls: Vec<Vec<String>>,
    pub provided_actions: Vec<Vec<String>>,
    pub provided_io: Vec<Vec<String>>,
    /// MO-11j: a JS factory's component, exported from the module that made it (applied as JSX's `<X />`)
    pub made: bool,
    pub own: Vec<Own>,
    pub requires: Vec<String>,
    pub props: IndexMap<String, PropSig>,
    pub shape: Option<Shape>,
    /// O-3: the props it stores where they outlive it — "module", or a provision's key.
    pub stored: IndexMap<String, Vec<String>>,
}
pub type SigParam = crate::ast::Param;
#[derive(Debug, Clone, PartialEq)]
pub enum ExportSig {
    Source { value: Box<Value>, question: bool, rows: Vec<String>, fails: Vec<String> },
    Eq { rows: Vec<String>, fails: Vec<String>, io: bool, value: Box<Value> },
    Fn { tparams: Option<String>, needs: Vec<String>, borrows: Vec<Vec<String>>, value: Box<Value>, params: Vec<SigParam>, instantiating: bool, rows: Vec<String>, fails: Vec<String>, rejects: Vec<String> },
    Action { params: Option<Vec<String>> },
    Server { io: bool, params: Vec<String>, rejects: Vec<String> },
    ErrClass { params: Vec<String> },
    Comp { sig: CompSig },
    Context { value: Box<Value>, key: String, source: bool, dflt: bool, rows: Vec<String>, fails: Vec<String>, ty: Option<String> },
    Type { views: TypeViews },
}
#[derive(Debug, Clone)]
pub struct ModSig {
    /// Installed declaration paths and the chain of package exports used to reach them.
    pub links: Vec<(String, Vec<String>)>,
    pub origins: IndexMap<String, (String, usize)>,
    pub file: String,
    pub exports: IndexMap<String, ExportSig>,
}

fn sorted(xs: impl IntoIterator<Item = String>) -> Vec<String> {
    let mut v: Vec<String> = xs.into_iter().collect();
    v.sort();
    v
}
fn cls(c: &Catch) -> String {
    match c {
        Catch::All => "*".into(),
        Catch::Set(s) if s.is_empty() => "nothing".into(),
        Catch::Set(s) => sorted(s.iter().cloned()).join(" | "),
    }
}
fn rows(r: &[String], fails: &[String]) -> String {
    let mut out: Vec<String> = ["io", "pending", "lane"].iter().filter(|x| r.iter().any(|y| y == *x)).map(|x| x.to_string()).collect();
    if !fails.is_empty() {
        out.push(format!("fails({})", sorted(fails.iter().cloned()).join(" | ")));
    }
    out.join(" ")
}
fn dir(p: &str) -> String {
    let parts: Vec<&str> = p.split('/').collect();
    parts[..parts.len() - 1].join("/")
}
/// `[path, name]` at the last `#` (`slice(0, -1)` and the whole key when there is none, as the reference has it).
fn split_hash(key: &str) -> (String, String) {
    match key.rfind('#') {
        Some(i) => (key[..i].to_string(), key[i + 1..].to_string()),
        None => {
            let mut p: Vec<char> = key.chars().collect();
            p.pop();
            (p.into_iter().collect(), key.to_string())
        }
    }
}
/// A context key relative to the module whose signature names it (`./theme.rx#theme`).
/// O-3: the props a component stores where they outlive it, and where.
fn retains_text(relative: &dyn Fn(&str) -> String, st: &IndexMap<String, Vec<String>>) -> String {
    let mut fs: Vec<&String> = st.keys().collect();
    fs.sort();
    let xs: Vec<String> = fs.into_iter().flat_map(|f| st[f].iter().map(move |t| format!("{}: {}", if f == "*" { "...props" } else { f }, if t == "module" { t.clone() } else { relative(t) }))).collect();
    if xs.is_empty() { String::new() } else { format!(" retains({})", xs.join(", ")) }
}
fn rel_key(from: &str, key: &str) -> String {
    if key == HOLD {
        return "loading".into();
    }
    let (path, name) = split_hash(key);
    let d = dir(from);
    let a: Vec<&str> = d.split('/').filter(|x| !x.is_empty()).collect();
    let b: Vec<&str> = path.split('/').filter(|x| !x.is_empty()).collect();
    let mut i = 0;
    while i < a.len() && (i as i64) < b.len() as i64 - 1 && a[i] == b[i] {
        i += 1;
    }
    let up = a.len() - i;
    let rel = format!("{}{}", if up > 0 { "../".repeat(up) } else { "./".into() }, b[i.min(b.len())..].join("/"));
    format!("{}#{}", if path.starts_with('/') == from.starts_with('/') { rel } else { path }, name)
}
fn abs_key(from: &str, rel: &str) -> String {
    if rel == "loading" {
        return HOLD.into();
    }
    let (path, name) = split_hash(rel);
    if !path.starts_with('.') {
        return rel.into();
    }
    let lead = if from.starts_with('/') { "/" } else { "" };
    let d = dir(from);
    let mut out: Vec<String> = d.split('/').filter(|x| !x.is_empty()).map(String::from).collect();
    for seg in path.split('/') {
        if seg == "." || seg.is_empty() {
            continue;
        }
        if seg == ".." {
            out.pop();
        } else {
            out.push(seg.into());
        }
    }
    format!("{}{}#{}", lead, out.join("/"), name)
}
fn shape_text(s: &Option<Shape>) -> String {
    let Some(s) = s else { return String::new() };
    let mut parts = vec![];
    if !s.roots.is_empty() {
        parts.push(format!("roots {}", s.roots.join(" ")));
    }
    if s.closes_p {
        parts.push("closes-p".into());
    }
    if s.a {
        parts.push("a".into());
    }
    if s.form {
        parts.push("form".into());
    }
    for c in &s.children_at {
        parts.push(format!("children-at {}", c.join(" ")));
    }
    if parts.is_empty() { String::new() } else { format!(" shape({})", parts.join("; ")) }
}
fn with_rows(head: String, r: String) -> String {
    if r.is_empty() { head } else { format!("{}: {}", head, r) }
}

fn line(relative: &dyn Fn(&str) -> String, name: &str, x: &ExportSig) -> String {
    match x {
        ExportSig::Source { question, rows: r, fails, .. } => format!("{} {} …", with_rows(format!("export source {}", name), rows(r, fails)), if *question { "=" } else { ":=" }),
        ExportSig::Eq { rows: r, fails, io, .. } => {
            let mut rr = r.clone();
            if *io {
                rr.insert(0, "io".into());
            }
            with_rows(format!("export {}", name), rows(&rr, fails))
        }
        ExportSig::Fn { tparams, params, instantiating, needs, rows: r, fails, rejects, .. } => {
            let ps: Vec<String> = params.iter().map(|p| format!("{}{}{}{}", if p.r#ref { "ref " } else if p.rest { "..." } else { "" }, p.name, if p.optional { "?" } else { "" }, p.ty.as_ref().map(|t| format!(": {}", t)).unwrap_or_default())).collect();
            format!(
                "{}{}{}{}",
                with_rows(format!("export pure fn {}{}({})", name, tparams.as_deref().unwrap_or(""), ps.join(", ")), rows(r, fails)),
                if rejects.is_empty() { String::new() } else { format!(" rejects({})", rejects.join(" | ")) },
                if *instantiating { " instantiates" } else { "" },
                if needs.is_empty() { String::new() } else { format!(" uses({})", needs.iter().map(|k| relative(k)).collect::<Vec<_>>().join(", ")) }
            )
        }
        ExportSig::Server { io, params, rejects } => format!(
            "export server {}fn {}({}){}",
            if *io { "" } else { "pure " },
            name,
            params.join(", "),
            if rejects.is_empty() { String::new() } else { format!(" rejects({})", sorted(rejects.iter().cloned()).join(" | ")) }
        ),
        ExportSig::Action { params } => match params {
            None => format!("export action {name}"),
            Some(ps) => format!("export action {name}({})", ps.join(", ")),
        },
        ExportSig::ErrClass { params } => format!("export error {}({})", name, params.join(", ")),
        ExportSig::Type { views } => {
            let mut line = format!("export type {name}");
            if views != &TypeViews::default() {
                line.push_str(&format!(" views({})", serde_json::to_string(views).unwrap()));
            }
            line
        }
        ExportSig::Context { source, dflt, rows: r, fails, ty, .. } => {
            let t: Vec<String> = [if *source { "source".to_string() } else { String::new() }, rows(r, fails), ty.clone().unwrap_or_default()].into_iter().filter(|x| !x.is_empty()).collect();
            let t = t.join(" ");
            format!("export context {}{}{}", name, if t.is_empty() { String::new() } else { format!(": {}", t) }, if *dflt { " = …" } else { "" })
        }
        ExportSig::Comp { sig: s } => {
            let props: Vec<String> = s
                .props
                .iter()
                .map(|(f, v)| {
                    let mut parts = vec![];
                    if let Some(view) = v.view {
                        parts.push(format!("view{}{}", if view.optional { "?" } else { "" }, if view.plain { "|static" } else { "" }));
                    }
                    if v.renders {
                        parts.push("renders".to_string()); // MO-11o: it renders what the prop's value carries
                    }
                    if !v.takes.is_empty() {
                        // MO-10f: the fields it reads as ones that hold or fail
                        let ts: Vec<String> = v.takes.iter().map(|(p, holds, fails)| format!("{p}{}{}", if *holds { " pending" } else { "" }, if fails.is_empty() { String::new() } else { format!(" fails({})", fails.join(" | ")) })).collect();
                        parts.push(format!("takes({})", ts.join(", ")));
                    }
                    if !v.rendered {
                        parts.push("unrendered".to_string());
                    } else {
                        if !v.f.is_empty_set() {
                            parts.push(format!("catches({})", cls(&v.f)));
                        }
                        if !v.p.is_empty_set() {
                            parts.push(format!(
                                "provides({})",
                                match &v.p {
                                    Catch::All => "*".to_string(),
                                    Catch::Set(ks) => ks.iter().map(|k| relative(k)).collect::<Vec<_>>().join(", "),
                                }
                            ));
                        }
                    }
                    if let Some((af, an)) = &v.action {
                        parts.push(format!("action {} catches({})", an, cls(af)));
                    }
                    format!("{}{}", if f == "*" { "...props" } else { f }, if parts.is_empty() { String::new() } else { format!(": {}", parts.join(" ")) })
                })
                .collect();
            let own: IndexSet<String> = s.own.iter().map(|o| o.cls.clone()).collect();
            format!(
                "export component {}(props: {}){}{}{}{}{}{}",
                name,
                if props.is_empty() { "{}".to_string() } else { format!("{{ {} }}", props.join("; ")) },
                if s.made { " made" } else { "" },
                if own.is_empty() { String::new() } else { format!(" fails({})", sorted(own).join(" | ")) },
                if s.requires.is_empty() { String::new() } else { format!(" uses({})", s.requires.iter().map(|k| relative(k)).collect::<Vec<_>>().join(", ")) },
                retains_text(relative, &s.stored),
                shape_text(&s.shape),
                if s.calls.is_empty() && s.provided_actions.is_empty() && s.provided_io.is_empty() { String::new() } else {
                    let mut calls = vec![s.calls.clone(), s.provided_actions.clone()];
                    if !s.provided_io.is_empty() { calls.push(s.provided_io.clone()); }
                    for p in calls.iter_mut().flatten() { if !p[0].is_empty() { p[0] = relative(&p[0]); } }
                    format!(" calls({})", serde_json::json!(calls))
                }
            )
        }
    }
}

// Error identities in failure rows move with a signature, like context keys.
fn map_errors(x: &mut ExportSig, map: impl Fn(&str) -> String) {
    let key = |s: &mut String| { if s.contains('#') { *s = map(s); } };
    if let ExportSig::Source { value, .. } | ExportSig::Eq { value, .. } | ExportSig::Fn { value, .. } | ExportSig::Context { value, .. } = x {
        value.map_contexts(&key);
    }
    let catches = |c: &mut Catch| {
        if let Catch::Set(names) = c {
            *names = std::mem::take(names).into_iter().map(|mut n| { key(&mut n); n }).collect();
        }
    };
    match x {
        ExportSig::Source { fails, .. } | ExportSig::Eq { fails, .. } | ExportSig::Context { fails, .. } => fails.iter_mut().for_each(key),
        ExportSig::Fn { fails, rejects, .. } => fails.iter_mut().chain(rejects).for_each(key),
        ExportSig::Server { rejects, .. } => rejects.iter_mut().for_each(key),
        ExportSig::Comp { sig } => {
            for o in &mut sig.own { key(&mut o.cls); }
            for p in sig.props.values_mut() {
                catches(&mut p.f);
                if let Some((c, _)) = &mut p.action { catches(c); }
                for (_, _, fails) in &mut p.takes { fails.iter_mut().for_each(key); }
            }
        }
        _ => {}
    }
}

pub fn print_signature(sig: &ModSig) -> String {
    print_with(sig, &|k| rel_key(&sig.file, k))
}

/// Only key fields are relocated. A string literal in a type must never be rewritten.
pub fn print_package_signature(sig: &ModSig, deps: &[(String, Vec<String>)]) -> String {
    let used = std::cell::RefCell::new(indexmap::IndexSet::new());
    let mut text = print_with(sig, &|key| {
        for (i, (file, _)) in deps.iter().enumerate() {
            let base = file.rsplit_once("/dist/").map_or_else(|| dir(file), |(root, _)| format!("{root}/dist"));
            if key.starts_with(&format!("{base}/")) {
                used.borrow_mut().insert(i);
                return format!("rxdep{i}/{}", rel_key(file, key));
            }
        }
        rel_key(&sig.file, key)
    });
    for i in used.into_inner() {
        let link = (format!("rxdep{i}/"), &deps[i].1);
        text.push_str(&format!("// rx-link {}\n", serde_json::to_string(&link).unwrap()));
    }
    text
}

fn print_with(sig: &ModSig, relative: &dyn Fn(&str) -> String) -> String {
    let mut out = vec![format!("// {} — signature (09-modules MO-3). Sources are read-only to importers (MO-2).", sig.file.split('/').last().unwrap_or(""))];
    for (n, x) in &sig.exports {
        let mut printed = x.clone();
        map_errors(&mut printed, |k| relative(k).replace('%', "%25").replace(' ', "%20").replace('(', "%28").replace(')', "%29").replace('|', "%7C"));
        let mut text = line(relative, n, &printed);
        if let ExportSig::Source { value, .. } | ExportSig::Eq { value, .. } | ExportSig::Fn { value, .. } | ExportSig::Context { value, .. } = &printed {
            if !value.empty() {
                text.push_str(&format!(" value({})", serde_json::to_string(value).unwrap()));
            }
        }
        let ops = match x {
            ExportSig::Comp { sig } => Some(&sig.borrows),
            ExportSig::Fn { borrows, .. } => Some(borrows),
            _ => None,
        };
        if let Some(paths) = ops.filter(|p| !p.is_empty()) {
            text.push_str(&format!(" borrows({})", serde_json::json!(paths)));
        }
        // Keep a physical row per export for MO-9 and declaration locations.
        // A newline may separate TS fields, so flattening it loses information.
        if text.contains(['\n', '\r']) || TRAIL_COMMENT.is_match(&text) {
            text = format!("export {}", serde_json::to_string(&text[7..]).unwrap().replace('/', "\\/"));
        }
        out.push(text);
        if let Some((key, line)) = sig.origins.get(n) {
            if matches!(x, ExportSig::ErrClass { .. }) || *key != format!("{}#{n}", sig.file) {
                out.push(format!("origin {}", serde_json::to_string(&(n, relative(key), line)).unwrap()));
            }
        }
    }
    out.join("\n") + "\n"
}

// ---------------------------------------------------------------- reading it back (MO-9)
#[derive(Debug)]
pub struct SignatureError(pub String);

macro_rules! re {
    ($name:ident, $pat:expr) => {
        static $name: LazyLock<Regex> = LazyLock::new(|| Regex::new($pat).unwrap());
    };
}
re!(ROW, r"^(io|pending|lane|fails\(([^)]*)\))$");
re!(TRAIL_COMMENT, r"\s//.*$");
re!(LEAD_COMMENT, r"^//.*$");
re!(T_TYPE, r"^type\s+([A-Za-z_$][A-Za-z0-9_$]*)");
re!(T_ACTION, r"^action\s+([A-Za-z_$][A-Za-z0-9_$]*)(?:\(([^)]*)\))?$");
re!(T_ACTION_PARAM, r"^[A-Za-z_$][A-Za-z0-9_$]*\??$");
re!(T_ERROR, r"^error\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*(?:\(([^)]*)\))?$");
re!(T_SOURCE, r"^source\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*(?::([^=].*?)?)??\s*(:?=)\s*…$");
re!(T_SERVER, r"^server\s+(pure\s+)?fn\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*\(([^)]*)\)\s*(?:rejects\(([^)]*)\))?$");
re!(T_FN, r"(?s)^pure\s+fn\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*(<.*?>)?\s*\((.*?)\)\s*(?::\s*((?:(?:io|pending|lane|fails\([^)]*\))\s*)*))?\s*(?:rejects\(([^)]*)\))?\s*(instantiates)?(?:\s+uses\(([^)]*)\))?$");
re!(T_CONTEXT, r"(?s)^context\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*(?::\s*(.*?))?\s*(=\s*…)?(?: actions\((.*)\))?$");
re!(T_COMP, r"^component\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*\(props:\s*(\{.*?\}|\{\})\)(.*)$");
re!(T_EQ, r"^([A-Za-z_$][A-Za-z0-9_$]*)\s*(?::\s*(.*))?$");
re!(P_ACTION, r"(^|[^A-Za-z0-9_])action\s+([A-Za-z_$][A-Za-z0-9_$]*)\s+catches\(([^)]*)\)");
re!(P_UNRENDERED, r"(^|[^A-Za-z0-9_])unrendered([^A-Za-z0-9_]|$)");
re!(P_RENDERS, r"(^|[^A-Za-z0-9_])renders([^A-Za-z0-9_]|$)");
re!(P_PARENS, r"\([^)]*\)");
re!(P_TAKES, r"(^|[^A-Za-z0-9_])takes\(((?:[^()]|\([^()]*\))*)\)");
re!(P_PENDING, r"(^|\s)pending(\s|$)");
re!(P_FAILS, r"fails\(([^)]*)\)");
re!(P_CATCHES, r"(^|[^A-Za-z0-9_])catches\(([^)]*)\)");
re!(P_PROVIDES, r"(^|[^A-Za-z0-9_])provides\(([^)]*)\)");
re!(C_FAILS, r"(^|[^A-Za-z0-9_])fails\(([^)]*)\)");
re!(C_USES, r"(^|[^A-Za-z0-9_])uses\(([^)]*)\)");
re!(C_MADE, r"^\s*made\b");
re!(C_RETAINS, r"(^|[^A-Za-z0-9_])retains\(([^)]*)\)");
re!(C_SHAPE, r"(^|[^A-Za-z0-9_])shape\(([^)]*)\)");
re!(SOURCE_WORD, r"^source([^A-Za-z0-9_]|$)");
re!(REF_PARAM, r"^ref\s");

fn classes_of(s: &str) -> Vec<String> {
    s.split('|').map(|x| crate::parse::js_trim(x).to_string()).filter(|x| !x.is_empty() && x != "nothing").collect()
}
fn catch_of(s: &str) -> Catch {
    if crate::parse::js_trim(s) == "*" { Catch::All } else { Catch::Set(classes_of(s).into_iter().collect()) }
}
/// Split on `sep` outside parentheses and braces.
fn split(s: &str, sep: char) -> Vec<String> {
    let mut out = vec![];
    let mut depth = 0i64;
    let mut cur = String::new();
    for ch in s.chars() {
        if "({[<".contains(ch) {
            depth += 1;
        }
        if ")}]>".contains(ch) && !(ch == '>' && cur.ends_with('=')) {
            depth -= 1;
        }
        if ch == sep && depth == 0 {
            out.push(std::mem::take(&mut cur));
        } else {
            cur.push(ch);
        }
    }
    if !crate::parse::js_trim(&cur).is_empty() {
        out.push(cur);
    }
    out.iter().map(|x| crate::parse::js_trim(x).to_string()).filter(|x| !x.is_empty()).collect()
}
struct RowWords {
    rows: Vec<String>,
    fails: Vec<String>,
    rest: String,
}
fn row_words(s: &str) -> RowWords {
    let words = split(s, ' ');
    let mut rows = vec![];
    let mut fails = vec![];
    let mut i = 0;
    while i < words.len() {
        let Some(m) = ROW.captures(&words[i]) else { break };
        if let Some(f) = m.get(2) {
            fails = classes_of(f.as_str());
        } else {
            rows.push(m[1].to_string());
        }
        i += 1;
    }
    RowWords { rows, fails, rest: words[i..].join(" ") }
}
/// SV-7d's words (MO-9b; a JS component's, MO-11a).
pub fn content_shape_of(s: Option<&str>) -> Result<Shape, String> {
    let mut sh = Shape::default();
    let Some(s) = s else { return Ok(sh) };
    for p in s.split(';').map(crate::parse::js_trim).filter(|x| !x.is_empty()) {
        let ws: Vec<String> = p.split(char::is_whitespace).filter(|x| !x.is_empty()).map(String::from).collect();
        let (w, rest) = (ws[0].as_str(), ws[1..].to_vec());
        match w {
            "roots" => sh.roots = rest,
            "closes-p" => sh.closes_p = true,
            "a" => sh.a = true,
            "form" => sh.form = true,
            "children-at" => sh.children_at.push(rest),
            _ => return Err(format!("shape: {}", p)),
        }
    }
    Ok(sh)
}

/// A `.d.rx` printed for (or written as) an `.rx` module's signature, read in place of the module. `file` is the `.rx`
/// module's path: context keys are its, and relative keys resolve against it.
pub fn parse_signature(src: &str, file: &str) -> Result<ModSig, SignatureError> {
    parse_linked(src, file, &[])
}

/// Resolve external declaration identities from the installed package, including nested dependencies.
pub fn parse_package_signature(src: &str, file: &str, read: &dyn Fn(&str) -> Option<String>, server: bool) -> Result<ModSig, SignatureError> {
    let mut links = vec![];
    let mut deps = vec![];
    for line in src.lines().filter_map(|l| l.strip_prefix("// rx-link ")) {
        let invalid = || SignatureError(format!("{file}: malformed package link"));
        let (prefix, specs): (String, Vec<String>) = serde_json::from_str(line).map_err(|_| invalid())?;
        if specs.is_empty() || !prefix.starts_with("rxdep") || !prefix.ends_with('/') { return Err(invalid()); }
        let mut target = file.to_string();
        for spec in &specs {
            let next = crate::modules::package_target(&target, spec, read, true, server)
                .filter(|p| !p.is_empty() && read(p).is_some())
                .ok_or_else(|| SignatureError(format!("{file}: missing ReactiveScript dependency {spec}")))?;
            target = crate::modules::canonical(&next, read);
        }
        links.push((prefix, dir(&target)));
        deps.push((target, specs));
    }
    let mut sig = parse_linked(src, file, &links)?;
    sig.links = deps;
    Ok(sig)
}
// A signature has one export per row, in insertion order. Skip comments
// and origin records exactly as the parser does when locating that export.
pub(crate) fn export_line(src: &str, sig: &ModSig, name: &str) -> Option<usize> {
    let index = sig.exports.get_index_of(name)?;
    src.lines().enumerate().filter(|(_, raw)| signature_row(raw).starts_with("export ")).nth(index).map(|(i, _)| i + 1)
}

fn signature_row(raw: &str) -> String {
    let t = TRAIL_COMMENT.replace(raw, "");
    let t = LEAD_COMMENT.replace(&t, "");
    crate::parse::js_trim(&t).to_string()
}

fn parse_linked(src: &str, file: &str, links: &[(String, String)]) -> Result<ModSig, SignatureError> {
    let abs_key = |from: &str, key: &str| {
        for (prefix, base) in links {
            if let Some(rest) = key.strip_prefix(prefix) {
                return crate::modules::join_path(&format!("{base}/index.rx"), rest);
            }
        }
        abs_key(from, key)
    };
    let mut origins = IndexMap::new();
    let mut exports = IndexMap::new();
    for (i, raw) in src.split('\n').enumerate() {
        let t = signature_row(raw);
        if t.is_empty() {
            continue;
        }
        let fail = |msg: &str| SignatureError(format!("{}:{}: {}: {}", file.strip_suffix(".rx").map(|f| format!("{}.d.rx", f)).unwrap_or_else(|| file.to_string()), i + 1, msg, t));
        if let Some(data) = t.strip_prefix("origin ") {
            let (name, rel, line): (String, String, usize) = serde_json::from_str(data).map_err(|_| fail("invalid origin"))?;
            if !rel.contains('#') || !exports.contains_key(&name) || origins.contains_key(&name) { return Err(fail("invalid origin")); }
            let key = abs_key(file, &rel);
            if let Some(ExportSig::Context { key: k, .. }) = exports.get_mut(&name) { *k = key.clone(); }
            origins.insert(name, (key, line));
            continue;
        }
        if !t.starts_with("export ") {
            return Err(fail("a signature declares exports"));
        }
        let mut s = crate::parse::js_trim(&t[7..]).to_string();
        if s.starts_with('"') {
            s = serde_json::from_str(&s).map_err(|_| fail("invalid quoted export"))?;
        }
        let mut borrows: Vec<Vec<String>> = vec![];
        if let Some(pos) = s.find(" borrows([").filter(|_| (s.starts_with("component ") || s.starts_with("pure fn ")) && s.ends_with("])")) {
            borrows = serde_json::from_str(&s[pos + 9..s.len()-1]).map_err(|_| fail("borrow operations"))?;
            for p in &borrows {
                if p.len() < 2 || p[0].is_empty() || (!p[1].starts_with('.') && !(s.starts_with("pure fn ") && p[1] == "()")) || p.iter().enumerate().skip(2).any(|(i, k)| !k.starts_with('.') && k != "()" && !(k == "!" && i == p.len() - 1)) {
                    return Err(fail("borrow operations"));
                }
            }
            s.truncate(pos);
        }
        let mut value = Box::<Value>::default();
        if let Some(pos) = s.find(" value({").filter(|_| s.ends_with("})")) {
            value = serde_json::from_str(&s[pos + 7..s.len()-1]).map_err(|_| fail("value signature"))?;
            s.truncate(pos);
        }
        if let Some(m) = T_TYPE.captures(&s) {
            let tail = s[m[0].len()..].trim();
            let views = if let Some(v) = tail.strip_prefix("views(") {
                serde_json::from_str(v.strip_suffix(')').ok_or_else(|| fail("type views"))?).map_err(|_| fail("type views"))?
            } else { TypeViews::default() };
            exports.insert(m[1].to_string(), ExportSig::Type { views });
            continue;
        }
        if let Some(m) = T_ACTION.captures(&s) {
            let params = m.get(2).map(|p| if p.as_str().is_empty() { vec![] } else { p.as_str().split(',').map(|n| n.trim().to_string()).collect::<Vec<_>>() });
            if let Some(ps) = &params {
                if ps.iter().any(|p| !T_ACTION_PARAM.is_match(p)) || ps.windows(2).any(|pair| pair[0].ends_with('?') && !pair[1].ends_with('?')) {
                    return Err(fail("action parameters"));
                }
            }
            exports.insert(m[1].to_string(), ExportSig::Action { params });
            continue;
        }
        if let Some(m) = T_ERROR.captures(&s) {
            let params = m.get(2).map(|x| x.as_str()).unwrap_or("").split(',').map(|x| crate::parse::js_trim(x).to_string()).filter(|x| !x.is_empty()).collect();
            exports.insert(m[1].to_string(), ExportSig::ErrClass { params });
            continue;
        }
        if let Some(m) = T_SOURCE.captures(&s) {
            let r = row_words(m.get(2).map(|x| x.as_str()).unwrap_or(""));
            if !r.rest.is_empty() {
                return Err(fail("a source's rows"));
            }
            exports.insert(m[1].to_string(), ExportSig::Source { value, question: &m[3] == "=", rows: r.rows, fails: r.fails });
            continue;
        }
        if let Some(m) = T_SERVER.captures(&s) {
            let params = m[3].split(',').map(|x| crate::parse::js_trim(x).to_string()).filter(|x| !x.is_empty()).collect();
            exports.insert(m[2].to_string(), ExportSig::Server { io: m.get(1).is_none(), params, rejects: classes_of(m.get(4).map(|x| x.as_str()).unwrap_or("")) });
            continue;
        }
        if let Some(m) = T_FN.captures(&s) {
            let params: Vec<_> = split(&m[3], ',')
                .into_iter()
                .map(|p0| {
                    let r = REF_PARAM.is_match(&p0);
                    let p = if r { crate::parse::js_trim(&p0[4..]).to_string() } else { p0.clone() };
                    let (name, ty) = match p.split_once(':') {
                        None => (p.as_str(), None),
                        Some((n, t)) => (n, Some(crate::parse::js_trim(t).to_string())),
                    };
                    let name = crate::parse::js_trim(name);
                    let rest = name.starts_with("...");
                    let name = crate::parse::js_trim(name.strip_prefix("...").unwrap_or(name));
                    SigParam { name: name.strip_suffix('?').unwrap_or(name).to_string(), rest, optional: name.ends_with('?'), r#ref: r, ty }
                })
                .collect();
            if params.iter().enumerate().any(|(i, p)| p.rest && (p.r#ref || p.optional || i + 1 != params.len())) {
                return Err(fail("a final value rest parameter"));
            }
            let r = row_words(m.get(4).map(|x| x.as_str()).unwrap_or(""));
            if !r.rest.is_empty() {
                return Err(fail("a fn's rows"));
            }
            let needs = m.get(7).map(|v| v.as_str().split(',').map(|k| abs_key(file, crate::parse::js_trim(k))).collect()).unwrap_or_default();
            exports.insert(m[1].to_string(), ExportSig::Fn { needs, tparams: m.get(2).map(|x| x.as_str().to_string()), borrows, value, params, instantiating: m.get(6).is_some(), rows: r.rows, fails: r.fails, rejects: classes_of(m.get(5).map(|x| x.as_str()).unwrap_or("")) });
            continue;
        }
        if let Some(m) = T_CONTEXT.captures(&s) {
            let mut body = crate::parse::js_trim(m.get(2).map(|x| x.as_str()).unwrap_or("")).to_string();
            let source = SOURCE_WORD.is_match(&body);
            if source {
                body = crate::parse::js_trim(&body[6..]).to_string();
            }
            let r = row_words(&body);
            exports.insert(
                m[1].to_string(),
                ExportSig::Context { value: if let Some(x) = m.get(4) { Box::new(Value::legacy(serde_json::from_str(x.as_str()).map_err(|_| fail("action paths"))?)) } else { value }, key: format!("{}#{}", file, &m[1]), source, dflt: m.get(3).is_some(), rows: r.rows, fails: r.fails, ty: if r.rest.is_empty() { None } else { Some(r.rest) } },
            );
            continue;
        }
        if let Some(m) = T_COMP.captures(&s) {
            let mut sig = CompSig { borrows, provided_actions: vec![], provided_io: vec![], calls: vec![], made: false, own: vec![], requires: vec![], props: IndexMap::new(), shape: None, stored: IndexMap::new() };
            let inner = &m[2][1..m[2].len() - 1];
            for f in split(inner, ';') {
                let (fname0, spec) = match f.find(':') {
                    Some(c) => (crate::parse::js_trim(&f[..c]).to_string(), crate::parse::js_trim(&f[c + 1..]).to_string()),
                    None => (crate::parse::js_trim(&f).to_string(), String::new()),
                };
                let fname = if fname0 == "...props" { "*".to_string() } else { fname0 };
                let view = match spec.split_whitespace().next() {
                    Some(word @ ("view" | "view?" | "view|static" | "view?|static")) => Some(RenderProp { optional: word.contains('?'), plain: word.ends_with("|static") }),
                    _ => None,
                };
                let mut v = PropSig { view, f: Catch::Set(IndexSet::new()), p: Catch::Set(IndexSet::new()), rendered: true, action: None, component: false, renders: false, takes: vec![] };
                let a = P_ACTION.captures(&spec);
                let rest = match &a {
                    Some(a) => {
                        v.action = Some((catch_of(&a[3]), a[2].to_string()));
                        let whole = a.get(0).unwrap();
                        let start = whole.end() - (whole.as_str().len() - a.get(1).unwrap().as_str().len());
                        let matched = &spec[start..whole.end()];
                        spec.replacen(matched, "", 1)
                    }
                    None => spec.clone(),
                };
                if let Some(t) = P_TAKES.captures(&rest) {
                    // `takes(data pending fails(Error), result.more pending)`
                    for part in split(&t[2], ',') {
                        let part = crate::parse::js_trim(&part);
                        let path = part.split_whitespace().next().unwrap_or("").to_string();
                        let holds = P_PENDING.is_match(part);
                        let fails = P_FAILS.captures(part).map(|f| f[1].split('|').map(|c| c.trim().to_string()).filter(|c| !c.is_empty()).collect()).unwrap_or_default();
                        if !path.is_empty() {
                            v.takes.push((path, holds, fails));
                        }
                    }
                }
                let rest = P_TAKES.replace(&rest, "$1").to_string();
                if P_RENDERS.is_match(&P_PARENS.replace_all(&rest, "")) {
                    v.renders = true;
                }
                if P_UNRENDERED.is_match(&rest) {
                    v.rendered = false;
                    v.f = Catch::All;
                    v.p = Catch::All;
                }
                if let Some(c) = P_CATCHES.captures(&rest) {
                    v.f = catch_of(&c[2]);
                }
                if let Some(p) = P_PROVIDES.captures(&rest) {
                    v.p = if crate::parse::js_trim(&p[2]) == "*" {
                        Catch::All
                    } else {
                        Catch::Set(p[2].split(',').map(|k| abs_key(file, crate::parse::js_trim(k))).filter(|x| !x.is_empty()).collect())
                    };
                }
                sig.props.insert(fname, v);
            }
            let mut tail = &m[3];
            if let Some((body, raw)) = tail.split_once(" calls(") {
                tail = body;
                let mut lists: Vec<Vec<Vec<String>>> = serde_json::from_str(raw.strip_suffix(')').ok_or_else(|| fail("call paths"))?).map_err(|_| fail("call paths"))?;
                if lists.len() == 3 { sig.provided_io = lists.pop().unwrap(); }
                [sig.calls, sig.provided_actions] = lists.try_into().map_err(|_| fail("call paths"))?;
                for p in sig.calls.iter_mut().chain(&mut sig.provided_actions).chain(&mut sig.provided_io) {
                    let key = p.first_mut().ok_or_else(|| fail("call paths"))?;
                    if !key.is_empty() { *key = abs_key(file, key); }
                }
            }
            if let Some(fl) = C_FAILS.captures(tail) {
                let at = file.split('/').last().map(String::from);
                sig.own = classes_of(&fl[2]).into_iter().map(|c| Own { cls: c, what: format!("{}'s root", &m[1]), at: at.clone() }).collect();
            }
            if C_MADE.is_match(tail) {
                sig.made = true; // MO-11j
            }
            if let Some(us) = C_USES.captures(tail) {
                sig.requires = us[2].split(',').map(|k| abs_key(file, crate::parse::js_trim(k))).collect();
            }
            if let Some(so) = C_RETAINS.captures(tail) {
                for x in split(&so[2], ',') {
                    let i = x.find(':').unwrap_or(x.len());
                    let f0 = crate::parse::js_trim(&x[..i]).to_string();
                    let f = if f0 == "...props" { "*".to_string() } else { f0 };
                    let t = crate::parse::js_trim(x.get(i + 1..).unwrap_or("")).to_string();
                    sig.stored.entry(f).or_default().push(if t == "module" { t } else { abs_key(file, &t) });
                }
            }
            sig.shape = Some(content_shape_of(C_SHAPE.captures(tail).map(|x| x.get(2).unwrap().as_str())).map_err(|e| fail(&e))?);
            exports.insert(m[1].to_string(), ExportSig::Comp { sig });
            continue;
        }
        if let Some(m) = T_EQ.captures(&s) {
            let text = m.get(2).map(|x| x.as_str()).unwrap_or("");
            let (body, actions) = if let Some((body, paths)) = text.split_once("actions(") {
                let raw = paths.strip_suffix(')').ok_or_else(|| fail("action paths"))?;
                (body.trim_end(), serde_json::from_str(raw).map_err(|_| fail("action paths"))?)
            } else { (text, vec![]) };
            let r = row_words(body);
            if !r.rest.is_empty() {
                return Err(fail("an equation's rows"));
            }
            let io = r.rows.iter().any(|x| x == "io");
            exports.insert(m[1].to_string(), ExportSig::Eq { value: if actions.is_empty() { value } else { Box::new(Value::legacy(actions)) }, rows: r.rows.into_iter().filter(|x| x != "io").collect(), fails: r.fails, io });
            continue;
        }
        return Err(fail("not an export"));
    }
    for x in exports.values_mut() {
        map_errors(x, |k| abs_key(file, &k.replace("%7C", "|").replace("%29", ")").replace("%28", "(").replace("%20", " ").replace("%25", "%")));
    }
    Ok(ModSig { file: file.into(), exports, origins, links: vec![] })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn borrow_operations_round_trip_with_other_semantics() {
        let src = r#"export pure fn pages(input) value({"fields":[["data",{"fails":["Error"]}]]}) borrows([["input",".count","()"]])
export component Pager(props: { table }) borrows([["table",".state","()",".page"],["table",".first","!"]])"#;
        let printed = print_signature(&parse_signature(src, "pager.rx").unwrap());
        assert!(printed.contains(src), "{printed}");
        assert_eq!(print_signature(&parse_signature(&printed, "pager.rx").unwrap()), printed);
    }

    #[test]
    fn a_borrow_needs_a_field_and_a_command_must_end_the_path() {
        for path in [r#"["t"]"#, r#"["t","*"]"#, r#"["t",".run","!",".page"]"#] {
            let src = format!("export pure fn pages(t) borrows([{path}])");
            assert!(parse_signature(&src, "pager.rx").is_err());
        }
    }
}
