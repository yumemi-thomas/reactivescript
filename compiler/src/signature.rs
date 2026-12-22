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

use crate::content::content_shape_of;
use crate::content::Shape;
use crate::text::{closes_at, js_trim, quoted_end, split_top};
use crate::value::{At, Relay, Value};
use indexmap::{IndexMap, IndexSet};

pub const FIRST: &str = "$first";
pub const HOLD: &str = "$hold";

/// What a catch or a boundary discharges: named classes, or every failure.
#[derive(Debug, Clone, PartialEq)]
pub enum Catch {
    All,
    Set(IndexSet<String>),
}
impl Catch {
    pub fn of(classes: &Option<Vec<String>>, key: impl Fn(&String) -> String) -> Catch {
        match classes {
            Some(c) => Catch::Set(c.iter().map(key).collect()),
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

/// RG-4e: a prop typed `Component` has two entries: `icon`, reading which component it is, and `<icon>`, applying it: what
/// the given component lets out goes where the prop is applied, which is not everywhere it is read.
pub fn component_slot(field: &str) -> String { format!("<{field}>") }
/// Type-only imports need just the declared views, including when the
/// exported name is itself a function type used in another props type.
#[derive(Debug, Default, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct TypeViews {
    pub render: bool,
    pub plain: bool,
    pub slots: Vec<(String, RenderProp)>,
    /// RG-4e: a value of it is a component; its fields that are one are slots named `<icon>` (`component_slot`).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub component: bool,
    /// C-3, O-4b (2026-12-18, follow-ups 3): a value of this type holds no function (`TypeScope::data`), so an importer
    /// that declares a parameter or a source with it reads it as data; 2026-12-19: with a record's fields (`id`, `due?`) or
    /// the literals it is (`=a`), for `Partial`, `Omit`, `Record` … of it. Absent: not known to be data.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub data: Option<Vec<String>>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct PropSig {
    /// The view displays the callback result directly.
    pub sync_result: bool,
    pub view: Option<RenderProp>,
    pub f: Catch,
    pub p: Catch,
    pub rendered: bool,
    /// R-f-6: the last, whether each reads it only as a click runs it, before it waits (2026-12-22)
    pub action: Option<(Catch, String, bool)>,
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
/// RG-2e: a draft a component keeps while its props move on: the source, what of the props it starts from (empty: what is
/// typed in it), each read of the props it is used beside with the props that comes from (none: not known which), and the
/// component it is in where that is not the one the row is of.
#[derive(Debug, Clone, PartialEq)]
pub struct Draft {
    pub name: String,
    pub seed: String,
    pub uses: Vec<Vec<String>>,
    pub inner: Option<String>,
}
impl Draft {
    fn json(&self) -> serde_json::Value {
        let mut row = vec![serde_json::json!(self.name), serde_json::json!(self.seed), serde_json::json!(self.uses)];
        row.extend(self.inner.as_ref().map(|i| serde_json::json!(i)));
        row.into()
    }
    fn read(v: &serde_json::Value) -> Option<Draft> {
        let row = v.as_array().filter(|r| matches!(r.len(), 3 | 4))?;
        let text = |v: &serde_json::Value| v.as_str().filter(|s| !s.is_empty()).map(String::from);
        let uses = row[2].as_array()?.iter().map(|u| u.as_array().filter(|u| !u.is_empty())?.iter().map(text).collect()).collect::<Option<Vec<Vec<String>>>>().filter(|u| !u.is_empty())?;
        Some(Draft { name: text(&row[0])?, seed: row[1].as_str()?.into(), uses, inner: match row.get(3) { Some(i) => Some(text(i)?), None => None } })
    }
}
/// AC-4b (2026-12-23): what one run of a component does with what it is given: the props it calls, the declared questions it
/// puts out of date (each with the command that does), those it asks again (`*`: something not read), and whether it uses what
/// a command answered.
#[derive(Clone, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PropRun {
    pub calls: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty", deserialize_with = "some")]
    pub updates: Vec<(String, String)>,
    #[serde(default, skip_serializing_if = "Vec::is_empty", deserialize_with = "some")]
    pub asks: Vec<String>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not", deserialize_with = "yes")]
    pub used: bool,
}
impl PropRun {
    fn sound(&self) -> bool {
        !self.calls.is_empty() && self.calls.iter().all(|p| !p.is_empty()) && self.updates.iter().all(|(k, by)| k.contains('#') && !by.is_empty()) && self.asks.iter().all(|k| k == "*" || k.contains('#'))
    }
}
/// A list that is written where it has something to say.
fn some<'de, D: serde::Deserializer<'de>, T: serde::Deserialize<'de>>(d: D) -> Result<Vec<T>, D::Error> {
    let xs = <Vec<T> as serde::Deserialize>::deserialize(d)?;
    if xs.is_empty() { Err(serde::de::Error::custom("empty")) } else { Ok(xs) }
}
fn yes<'de, D: serde::Deserializer<'de>>(d: D) -> Result<bool, D::Error> {
    if <bool as serde::Deserialize>::deserialize(d)? { Ok(true) } else { Err(serde::de::Error::custom("false")) }
}
/// MO-3: an exported component as an importer sees it.
#[derive(Debug, Clone, PartialEq)]
pub struct CompSig {
    /// RG-2e: the drafts it keeps
    pub drafts: Vec<Draft>,
    /// AC-1d, AC-1h (2026-12-23): what it does in one change with what it is given (`props` is its own), to be settled where it
    /// is given
    pub changes: Vec<crate::places::Crossing>,
    /// AC-4b: what its runs do with what it is given
    pub runs: Vec<PropRun>,
    /// what each context it provides is, in its module's state
    pub gives: Vec<(String, crate::places::State)>,
    pub borrows: Vec<Vec<String>>,
    /// First segment is the context identity or the empty string for props.
    pub calls: Vec<Vec<String>>,
    pub provided_actions: Vec<Vec<String>>,
    pub provided_io: Vec<Vec<String>>,
    /// AC-1h: the inputs it calls where its writes may be held — what is given there may not be an action that awaits
    pub nowait: Vec<Vec<String>>,
    /// AC-1h: [prop, equation, ...static path]. A two-part entry reads the whole prop.
    pub pends: Vec<Vec<String>>,
    /// G7: the props it calls where what the call answers is dropped (a handler, a statement): no rejecting action there
    pub drops: Vec<String>,
    /// AC-1h: the members it provides (key first) that are actions that await
    pub provided_awaits: Vec<Vec<String>>,
    /// AC-1h: a member it provides (key first) that is what it was given: a prop (`""` first) or a context it reads
    pub forwards: Vec<(Vec<String>, Vec<String>)>,
    /// MO-11j: a JS factory's component, exported from the module that made it (applied as JSX's `<X />`)
    pub made: bool,
    /// MO-11p: its view applies an outlet, so what nests under the component that applies it renders there
    pub outlet: bool,
    pub own: Vec<Own>,
    pub requires: Vec<String>,
    /// Where each of `requires` is first read (`a reader of answer at list.rx:12`), for the importer's message. Not printed.
    pub readers: IndexMap<String, String>,
    pub props: IndexMap<String, PropSig>,
    pub shape: Option<Shape>,
    /// O-3: the props it stores where they outlive it — "module", or a provision's key.
    pub stored: IndexMap<String, Vec<String>>,
    /// O-4a: the function props it calls with a closure over its own names, by argument position.
    pub lends: IndexMap<String, Vec<usize>>,
}
pub type SigParam = crate::ast::Param;
/// W-1b: a new list returned by the function, or a parameter the caller
/// may lend for the duration of the call. Neither is assumed by default.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub enum ListUse {
    #[serde(rename = "return")]
    Return,
    #[serde(untagged)]
    Param(usize),
}

#[derive(Debug, Clone, PartialEq)]
pub enum ExportSig {
    Source { records: Vec<Vec<String>>, value: Box<Value>, question: bool, rows: Vec<String>, fails: Vec<String> },
    /// `fixed` (E-5a, 2026-12-14): its value never changes (it reads nothing that does)
    /// `page` (SF-3b): its name, where it is `fixed` and no constant
    Eq { records: Vec<Vec<String>>, rows: Vec<String>, fails: Vec<String>, io: bool, fixed: bool, page: Vec<String>, value: Box<Value> },
    Fn { records: Vec<Vec<String>>, tparams: Option<String>, lists: Vec<ListUse>, needs: Vec<String>, borrows: Vec<Vec<String>>, value: Box<Value>, params: Vec<SigParam>, instantiating: bool, rows: Vec<String>, fails: Vec<String>, rejects: Vec<String>, keeps: Vec<At>, relays: Vec<Relay>, invokes: Vec<At>, mutates: Vec<At>, accepts: Vec<(usize, Vec<String>)>, answers: Vec<(usize, Vec<String>)>, data: Vec<usize>, asks: Vec<String>, updates: Vec<String>,
        /// SF-3 (2026-12-23): what of its page a call of it reaches that `state` does not say (a constant), so no server body may call it
        page: Vec<String>,
        /// (2026-12-21) its declared answer is data (`Checker::data_expr`). Never printed: a package's importer reads none,
        /// and calls on what it answers are deferred as before.
        answers_data: bool },
    /// O-4a: `keeps`, the argument positions kept beyond the call (stored, or handed to what stores them); `relays` (O-4b),
    /// `[r, p, a]`: it calls its parameter `r` with its parameter `a` at position `p`; `invokes` (C-3, 2026-12-17), the
    /// argument positions it calls before its call ends
    /// `value`: what a call of it answers that undoes something (EF-5a)
    Action { params: Option<Vec<String>>, mutates: Vec<At>, lists: Vec<ListUse>, value: Box<Value>, writes: Vec<String>, stores: Vec<(At, Vec<String>)>, keeps: Vec<At>, relays: Vec<Relay>, invokes: Vec<At>, awaits: bool, joins: Vec<String>, strays: bool, nowait: Vec<usize>, rejects: Vec<String>, accepts: Vec<(usize, Vec<String>)>, answers: Vec<(usize, Vec<String>)>, data: Vec<usize> },
    /// `asks` (AC-4b, 2026-12-23): the declared JS questions a call of it asks, `*` what its module does not read; `updates`:
    /// those it may put out of date
    Server { io: bool, params: Vec<String>, rejects: Vec<String>, asks: Vec<String>, updates: Vec<String> },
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
    // Type exports can share a spelling with a runtime binding.
    pub types: IndexMap<String, TypeViews>,
    /// AC-1d (2026-12-23): where an equation, a function or an action stands in the module's state, and what a call of it writes
    /// and reads there in its caller's change
    pub states: IndexMap<String, crate::places::State>,
    /// (2026-12-18, CP-9b) the module was refused at the analysis limit, itself or through what it imports: its exports
    /// claim nothing, and an importer is refused at the import. Never printed: a refused module is never built.
    pub cut: bool,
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
    let mut out: Vec<String> = ["io", "fixed", "pending", "lane", "first", "absent", "client", "seeded"].iter().filter(|x| r.iter().any(|y| y == *x)).map(|x| x.to_string()).collect();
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
/// A prop as a row names it: `...props` for a spread, and in quotes where its characters are the rows' own (`"a;b"`).
fn prop_text(f: &str) -> String {
    if f == "*" { return "...props".into(); }
    if !f.is_empty() && f.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '$' | '-' | '.') || !c.is_ascii() && !c.is_whitespace()) && !f.starts_with("...") { return f.into(); }
    serde_json::to_string(f).unwrap()
}
/// O-3: the props a component stores where they outlive it, and where.
fn retains_text(relative: &dyn Fn(&str) -> String, st: &IndexMap<String, Vec<String>>) -> String {
    let mut fs: Vec<&String> = st.keys().collect();
    fs.sort();
    let xs: Vec<String> = fs.into_iter().flat_map(|f| st[f].iter().map(move |t| format!("{}: {}", prop_text(f), if t == "module" { t.clone() } else { relative(t) }))).collect();
    if xs.is_empty() { String::new() } else { format!(" retains({})", xs.join(", ")) }
}
/// A context key relative to the module whose signature names it (`./theme.rx#theme`).
fn rel_key(from: &str, key: &str) -> String {
    if key == FIRST { return "first".into(); }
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
    if rel == "first" { return FIRST.into(); }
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
        ExportSig::Eq { rows: r, fails, io, fixed, .. } => {
            let mut rr = r.clone();
            if *fixed {
                rr.insert(0, "fixed".into());
            }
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
                if needs.is_empty() { String::new() } else { format!(" uses({})", needs.iter().map(|k| { let (key, unless) = crate::declare::need_parts(k); format!("{}{}", relative(key), unless.map(|p| format!("{}{p}", crate::declare::UNLESS)).unwrap_or_default()) }).collect::<Vec<_>>().join(", ")) }
            )
        }
        ExportSig::Server { io, params, rejects, .. } => format!(
            "export server {}fn {}({}){}",
            if *io { "" } else { "pure " },
            name,
            params.join(", "),
            if rejects.is_empty() { String::new() } else { format!(" rejects({})", sorted(rejects.iter().cloned()).join(" | ")) }
        ),
        ExportSig::Action { params, rejects, .. } => {
            let head = match params {
                None => format!("export action {name}"),
                Some(ps) => format!("export action {name}({})", ps.join(", ")),
            };
            // G7: what it hands to its caller's promise
            if rejects.is_empty() { head } else { format!("{head} rejects({})", sorted(rejects.iter().cloned()).join(" | ")) }
        }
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
                    if v.sync_result { parts.push("syncResult".to_string()); }
                    if v.renders {
                        parts.push("renders".to_string()); // MO-11o: it renders what the prop's value carries
                    }
                    if !v.takes.is_empty() {
                        // MO-10f: the fields it reads as ones that hold or fail
                        let ts: Vec<String> = v.takes.iter().map(|(p, holds, fails)| format!("{}{}{}", prop_text(p), if *holds { " pending" } else { "" }, if fails.is_empty() { String::new() } else { format!(" fails({})", fails.join(" | ")) })).collect();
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
                    if let Some((af, an, clicked)) = &v.action {
                        parts.push(format!("action {} catches({}){}", an, cls(af), if *clicked { " clicked" } else { "" }));
                    }
                    format!("{}{}", prop_text(f), if parts.is_empty() { String::new() } else { format!(": {}", parts.join(" ")) })
                })
                .collect();
            let own: IndexSet<String> = s.own.iter().map(|o| o.cls.clone()).collect();
            format!(
                "export component {}(props: {}){}{}{}{}{}{}{}{}{}{}{}{}{}{}{}",
                name,
                if props.is_empty() { "{}".to_string() } else { format!("{{ {} }}", props.join("; ")) },
                format!("{}{}", if s.made { " made" } else { "" }, if s.outlet { " outlet" } else { "" }),
                if own.is_empty() { String::new() } else { format!(" fails({})", sorted(own).join(" | ")) },
                if s.requires.is_empty() { String::new() } else { format!(" uses({})", s.requires.iter().map(|k| relative(k)).collect::<Vec<_>>().join(", ")) },
                retains_text(relative, &s.stored),
                shape_text(&s.shape),
                if s.calls.is_empty() && s.provided_actions.is_empty() && s.provided_io.is_empty() { String::new() } else {
                    let mut calls = vec![s.calls.clone(), s.provided_actions.clone()];
                    if !s.provided_io.is_empty() { calls.push(s.provided_io.clone()); }
                    for p in calls.iter_mut().flatten() { if !p[0].is_empty() { p[0] = relative(&p[0]); } }
                    format!(" calls({})", serde_json::json!(calls))
                },
                if s.provided_awaits.is_empty() { String::new() } else {
                    let ps: Vec<Vec<String>> = s.provided_awaits.iter().map(|p| { let mut p = p.clone(); if !p[0].is_empty() { p[0] = relative(&p[0]); } p }).collect();
                    format!(" awaits({})", serde_json::json!(ps))
                },
                if s.forwards.is_empty() { String::new() } else {
                    let rel = |p: &Vec<String>| { let mut p = p.clone(); if !p[0].is_empty() { p[0] = relative(&p[0]); } p };
                    let ps: Vec<[Vec<String>; 2]> = s.forwards.iter().map(|(f, t)| [rel(f), rel(t)]).collect();
                    format!(" forwards({})", serde_json::json!(ps))
                },
                if s.changes.is_empty() { String::new() } else { format!(" changes({})", serde_json::to_string(&s.changes).unwrap()) },
                if s.runs.is_empty() { String::new() } else { format!(" runs({})", serde_json::to_string(&s.runs).unwrap()) },
                if s.gives.is_empty() { String::new() } else { format!(" gives({})", serde_json::to_string(&s.gives).unwrap()) },
                if s.nowait.is_empty() { String::new() } else {
                    let ps: Vec<Vec<String>> = s.nowait.iter().map(|p| { let mut p = p.clone(); if !p[0].is_empty() { p[0] = relative(&p[0]); } p }).collect();
                    format!(" nowait({})", serde_json::json!(ps))
                },
                if s.pends.is_empty() { String::new() } else { format!(" pends({})", serde_json::json!(s.pends)) },
                if s.drops.is_empty() { String::new() } else { format!(" drops({})", serde_json::json!(s.drops)) },
                if s.drafts.is_empty() { String::new() } else { format!(" drafts({})", s.drafts.iter().map(Draft::json).collect::<serde_json::Value>()) }
            )
        }
    }
}

// Error identities in failure rows move with a signature, like context keys.
/// A place's key, or a context's (`use …`).
fn place_key(k: &mut String, key: &dyn Fn(&mut String)) {
    if let Some(c) = k.strip_prefix(crate::places::USE) { let mut c = c.to_string(); key(&mut c); *k = format!("{}{c}", crate::places::USE); } else { key(k); }
}
fn map_state(s: &mut crate::places::State, map: &dyn Fn(&str) -> String) {
    s.map_keys(&|k| place_key(k, &|s| if s.contains('#') { *s = map(s); }));
}
fn map_errors(x: &mut ExportSig, map: impl Fn(&str) -> String) {
    let key = |s: &mut String| { if s.contains('#') { *s = map(s); } };
    if let ExportSig::Source { value, .. } | ExportSig::Eq { value, .. } | ExportSig::Fn { value, .. } | ExportSig::Action { value, .. } | ExportSig::Context { value, .. } = x {
        value.map_keys(&key);
    }
    if let ExportSig::Fn { asks, updates, .. } | ExportSig::Server { asks, updates, .. } = x { asks.iter_mut().chain(updates).for_each(key); }
    if let ExportSig::Action { writes, stores, .. } = x {
        writes.iter_mut().for_each(key);
        stores.iter_mut().for_each(|(_, p)| key(&mut p[0]));
    }
    let catches = |c: &mut Catch| {
        if let Catch::Set(names) = c {
            *names = std::mem::take(names).into_iter().map(|mut n| { key(&mut n); n }).collect();
        }
    };
    match x {
        ExportSig::Source { fails, .. } | ExportSig::Eq { fails, .. } | ExportSig::Context { fails, .. } => fails.iter_mut().for_each(key),
        ExportSig::Fn { fails, rejects, .. } => fails.iter_mut().chain(rejects).for_each(key),
        ExportSig::Server { rejects, .. } | ExportSig::Action { rejects, .. } => rejects.iter_mut().for_each(key),
        ExportSig::Comp { sig } => {
            for c in &mut sig.changes { c.map_keys(&|k| place_key(k, &key)); }
            for r in &mut sig.runs { r.updates.iter_mut().map(|(k, _)| k).chain(r.asks.iter_mut().filter(|k| *k != "*")).for_each(&key); }
            for (k, s) in &mut sig.gives { key(k); s.map_keys(&|k| place_key(k, &key)); }
            for o in &mut sig.own { key(&mut o.cls); }
            for p in sig.props.values_mut() {
                catches(&mut p.f);
                if let Some((c, ..)) = &mut p.action { catches(c); }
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
        // A JS dependency names the declaration itself. The file beside
        // its JS or types can move without changing the declared contract.
        if let Some((file, name)) = key.rsplit_once('#').filter(|(f, _)| f.ends_with(".d.rx")) {
            if let Some(i) = deps.iter().position(|(f, _)| f == file) {
                used.borrow_mut().insert(i);
                return format!("rxdep{i}/#{name}");
            }
        }
        for (i, (file, _)) in deps.iter().enumerate() {
            if file.ends_with(".d.rx") { continue; }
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

/// Version 4 retains first load, forwarding, cleanup and write contracts; 5 (2026-12-17) the arguments an action calls
/// before its call ends (`invokes`), and relays through a parameter's field: an older signature is silent on both; 6
/// (2026-12-18) `invokes` on a closure in a value row (`export apply = (f) => f()`, a record's field, a fn's result): a
/// version 5 signature is silent on it, and would read as calling nothing; 7 (2026-12-18) the field path a parameter is
/// called at (`invokes([[0,["k"]]])`, a relay's `[r,p,a,["send"]]`); a version 6 signature, which calls the whole
/// parameter there, is rebuilt (STALE_PACKAGE) like any other version; 8 (2026-12-18, follow-ups 2) what an action
/// answers, as far as calling it goes (`value({"result":…})`, `return o.k`), and what an exported source may hold there
/// (its writes' callables, opaque where given from elsewhere): a version 7 signature is silent on both; 9 (2026-12-18)
/// the parameters declared as data (`data`); 10 (2026-12-19) `invokes` says all a call runs of what it is given, with what
/// calling that answers (`"**"`) and each argument of a rest parameter (`"..."`), in place of `passes` and `hands`, and
/// `keeps` and a relay's argument may be a part of a parameter (`keeps([[0,["()"]]])`, what calling it answers); a value
/// says which sources of an instance it reads (`reads`) and whether TypeScript's type of it may hold `any` (`any`), and a
/// data type its fields or literals. Version 11 carries source reads through
/// parameters and callbacks, receiver paths on actions, list and record
/// proofs and the identities of error classes declared by JS modules.
/// Version 12 requires the complete cyclic source summaries for C-3 and O-4.
/// Version 13 says which list methods were taken as the built-in ones (`"list"` runs): a version 12 signature is silent on them, and
/// an importer giving an `any` whose `map` calls io was accepted.
/// Version 14 says where an action stores its arguments (`stores`) and which sources a value was read from (`sources`): a version 13
/// signature is silent on both, and a function that calls a command, given to an installed action, was called while rendering.
/// Version 15 has no new word: it says `stores`, `sources` and `calls` where a source or a prop is declared as a record or a list
/// (a value there may be wider than its type), on which version 14 is silent. A call may be one that may happen (`"may"`): what a
/// JS function's answer may call, and a call an action makes with its own parameters, with what such a call `stores`.
/// A path may hold `At::GIVEN`: any part of the value there, for an answer whose type does not say which.
/// Version 16 says which sources an action writes or guesses in its
/// caller's change (`joins`): a version 15 signature is silent, and a
/// call of it in a held change lost an update. `strays` says that one that awaits also starts work it does not
/// wait for. `state` says where in its module's sources an export stands, what it reads there and what a call writes there in
/// its caller's change, and `changes` and `gives` what a component does with what it is given and what it provides of them.
pub(crate) const VERSION: &str = "16";

// Version 12. A branching cycle repeats identical subtrees many times.
// Intern complete nodes in postorder, including the ordered field names.
// This is only a wire representation: expand before resolving module
// keys, so one use can never rewrite another. The plain form still
// handles all values, including ones outside the compact form's limits.
type NodeRow = (Box<Value>, Vec<(String, usize)>, Option<usize>);

fn value_text(v: &Value) -> String {
    fn intern(v: &Value, rows: &mut IndexMap<String, usize>, left: &mut usize, depth: usize) -> Option<usize> {
        if depth > 32 || *left == 0 { return None; }
        *left -= 1;
        let mut own = v.clone();
        own.fields.clear();
        own.result = None;
        let mut fields = vec![];
        for (key, child) in &v.fields { fields.push((key, intern(child, rows, left, depth + 1)?)); }
        let result = match &v.result { Some(r) => Some(intern(r, rows, left, depth + 1)?), None => None };
        let row = serde_json::to_string(&(own, fields, result)).unwrap();
        let id = rows.len();
        Some(*rows.entry(row).or_insert(id))
    }
    let plain = serde_json::to_string(v).unwrap();
    if !(512..=524288).contains(&plain.len()) || !plain.contains("\"cycles\"") { return plain; }
    let mut rows = IndexMap::new();
    let mut left = crate::value::CALL_LIMIT;
    if intern(v, &mut rows, &mut left, 0).is_none() { return plain; }
    let compact = format!("[{}]", rows.keys().map(String::as_str).collect::<Vec<_>>().join(","));
    if compact.len() < plain.len() { compact } else { plain }
}

fn expand_value(rows: Vec<NodeRow>) -> Result<Box<Value>, ()> {
    // Validate before cloning. Backward edges alone do not prevent
    // exponential expansion. Charge every occurrence, including shared
    // payloads and field names, and reject unused rows.
    fn expand(i: usize, rows: &[NodeRow], costs: &[usize], seen: &mut [bool], left: &mut usize, bytes: &mut usize, depth: usize) -> Result<Box<Value>, ()> {
        if depth > 32 || *left == 0 { return Err(()); }
        *left -= 1;
        *bytes = bytes.checked_sub(costs[i]).ok_or(())?;
        seen[i] = true;
        let (own, fields, result) = &rows[i];
        let mut v = own.clone();
        let mut child = |j| if j < i { expand(j, rows, costs, seen, left, bytes, depth + 1) } else { Err(()) };
        for (key, j) in fields { v.fields.push((key.clone(), *child(*j)?)); }
        v.result = result.map(child).transpose()?;
        Ok(v)
    }
    if rows.is_empty() || rows.len() > crate::value::CALL_LIMIT { return Err(()); }
    let mut costs = vec![];
    for row in &rows {
        if !row.0.fields.is_empty() || row.0.result.is_some() { return Err(()); }
        costs.push(serde_json::to_vec(row).map_err(|_| ())?.len());
    }
    let mut seen = vec![false; rows.len()];
    let (mut left, mut bytes) = (crate::value::CALL_LIMIT, 1 << 20);
    let v = expand(rows.len() - 1, &rows, &costs, &mut seen, &mut left, &mut bytes, 0)?;
    if seen.contains(&false) { return Err(()); }
    Ok(v)
}

fn print_with(sig: &ModSig, relative: &dyn Fn(&str) -> String) -> String {
    let mut out = vec![format!("// {} — signature (09-modules MO-3). Sources are read-only to importers (MO-2). rx-signature={VERSION}", sig.file.split('/').last().unwrap_or(""))];
    for (n, x) in &sig.exports {
        if !matches!(x, ExportSig::Type { .. }) {
            if let Some(views) = sig.types.get(n) {
                out.push(line(relative, n, &ExportSig::Type { views: views.clone() }));
            }
        }
        let mut printed = x.clone();
        let written = |k: &str| relative(k).replace('%', "%25").replace(' ', "%20").replace('(', "%28").replace(')', "%29").replace('|', "%7C");
        map_errors(&mut printed, written);
        let mut text = line(relative, n, &printed);
        if let ExportSig::Source { value, .. } | ExportSig::Eq { value, .. } | ExportSig::Fn { value, .. } | ExportSig::Action { value, .. } | ExportSig::Context { value, .. } = &printed {
            if !value.empty() {
                text.push_str(&format!(" value({})", value_text(value)));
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
        match x {
            ExportSig::Fn { keeps, .. } | ExportSig::Action { keeps, .. } if !keeps.is_empty() => text.push_str(&format!(" keeps({})", serde_json::json!(keeps))),
            ExportSig::Comp { sig } if !sig.lends.is_empty() => text.push_str(&format!(" lends({})", serde_json::json!(sig.lends.iter().collect::<std::collections::BTreeMap<_, _>>()))),
            _ => {}
        }
        // C-3, O-4b (2026-12-18, follow-ups 3): the parameters declared as data (`Value::data`)
        if let ExportSig::Fn { data, .. } | ExportSig::Action { data, .. } = x {
            if !data.is_empty() { text.push_str(&format!(" data({})", serde_json::json!(data))); }
        }
        // O-4b
        if let ExportSig::Fn { relays, .. } | ExportSig::Action { relays, .. } = x {
            if !relays.is_empty() {
                text.push_str(&format!(" relays({})", serde_json::json!(relays)));
            }
        }
        // C-3 (2026-12-17)
        if let ExportSig::Action { invokes, .. } | ExportSig::Fn { invokes, .. } = x {
            if !invokes.is_empty() { text.push_str(&format!(" invokes({})", serde_json::json!(invokes))); }
        }
        if let ExportSig::Action { writes, .. } = &printed {
            if !writes.is_empty() { text.push_str(&format!(" writes({})", serde_json::json!(writes))); }
        }
        // IO-2 (2026-12-21)
        if let ExportSig::Action { stores, .. } = &printed {
            if !stores.is_empty() { text.push_str(&format!(" stores({})", serde_json::json!(stores))); }
        }
        // AC-1h
        if let ExportSig::Action { awaits, joins, strays, nowait, .. } = x {
            if *awaits { text.push_str(" awaits"); }
            if *strays { text.push_str(" strays"); }
            if !joins.is_empty() { text.push_str(&format!(" joins({})", serde_json::json!(joins))); }
            if !nowait.is_empty() { text.push_str(&format!(" nowait({})", serde_json::json!(nowait))); }
        }
        // W-1a
        if let ExportSig::Fn { mutates, .. } | ExportSig::Action { mutates, .. } = x {
            if !mutates.is_empty() { text.push_str(&format!(" mutates({})", serde_json::json!(mutates))); }
        }
        if let ExportSig::Fn { lists, .. } | ExportSig::Action { lists, .. } = x {
            if !lists.is_empty() { text.push_str(&format!(" lists({})", serde_json::json!(lists))); }
        }
        if let ExportSig::Fn { records, .. } | ExportSig::Eq { records, .. } | ExportSig::Source { records, .. } = x {
            if !records.is_empty() { text.push_str(&format!(" records({})", serde_json::json!(records))); }
        }
        // R-f-6a
        if let ExportSig::Fn { accepts, answers, .. } | ExportSig::Action { accepts, answers, .. } = x {
            let paths = |xs: &[(usize, Vec<String>)]| serde_json::json!(xs.iter().map(|(i, p)| std::iter::once(i.to_string()).chain(p.iter().cloned()).collect::<Vec<_>>().join(".")).collect::<Vec<_>>());
            if !accepts.is_empty() { text.push_str(&format!(" accepts({})", paths(accepts))); }
            if !answers.is_empty() { text.push_str(&format!(" answers({})", paths(answers))); }
        }
        // AC-1d (2026-12-23)
        if let Some(s) = sig.states.get(n) {
            let mut s = s.clone();
            map_state(&mut s, &written);
            text.push_str(&format!(" state({})", serde_json::to_string(&s).unwrap()));
        }
        // AC-4b (2026-12-23)
        if let ExportSig::Fn { page, .. } | ExportSig::Eq { page, .. } = &printed { if !page.is_empty() { text.push_str(&format!(" page({})", serde_json::json!(page))); } }
        if let ExportSig::Fn { asks, updates, .. } | ExportSig::Server { asks, updates, .. } = &printed {
            for (word, ks) in [("asks", asks), ("updates", updates)] { if !ks.is_empty() { text.push_str(&format!(" {word}({})", serde_json::json!(ks))); } }
        }
        // Keep a physical row per export for MO-9 and declaration locations.
        // A newline may separate TS fields, so flattening it loses information.
        if text.contains(['\n', '\r']) || text.match_indices("//").any(|(i, _)| text[..i].ends_with(char::is_whitespace)) {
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

/// A printed relative path is opaque up to its identity separator, even in `rxdep0/./a)1/t.rx#k`.
/// Never span two clauses (`uses(./bad) uses(./t.rx#k)`): after an unmatched close, a new open
/// belongs to the next clause. Other spellings still use ordinary balanced groups.
fn path_end(s: &str) -> Option<usize> {
    if !s.starts_with("./") && !s.starts_with("../") { return None; }
    let (path, _) = s.split_once('#')?;
    if !path.ends_with(".rx") { return None; }
    let mut depth = 0;
    for c in path.bytes() {
        match c {
            b'(' if depth < 0 => return None,
            b'(' => depth += 1,
            b')' => depth -= 1,
            _ => {}
        }
    }
    Some(path.len() + 1)
}
/// Past a literal or a printed path, if one opens at `i`.
fn literal(s: &str, i: usize) -> Option<usize> {
    if s.as_bytes()[i] == b'.' && s[..i].trim_end().ends_with(['(', ',', ':', '|', '/']) {
        return path_end(&s[i..]).map(|end| i + end);
    }
    let opens = matches!(s.as_bytes()[i], b'"' | b'\'' | b'`') && !s[..i].ends_with(|c: char| c.is_alphanumeric() || matches!(c, '_' | '$' | '/' | '.' | '-'));
    opens.then(|| quoted_end(s.as_bytes(), i, &mut vec![])).flatten()
}
fn classes_of(s: &str) -> Vec<String> {
    s.split('|').map(|x| js_trim(x).to_string()).filter(|x| !x.is_empty() && x != "nothing").collect()
}
fn catch_of(s: &str) -> Catch {
    if js_trim(s) == "*" { Catch::All } else { Catch::Set(classes_of(s).into_iter().collect()) }
}

/// What is left to read of one export. Nothing is searched for: each part is read where it stands, and what is left over
/// is an error.
#[derive(Clone, Copy)]
struct Reader<'a>(&'a str);
type Read<T> = Result<T, &'static str>;
impl<'a> Reader<'a> {
    fn ws(&mut self) {
        self.0 = self.0.trim_start_matches(|c: char| c.is_whitespace() || c == '\u{feff}');
    }
    /// `n` bytes of it.
    fn take(&mut self, n: usize) -> &'a str {
        let (a, b) = self.0.split_at(n);
        self.0 = b;
        a
    }
    fn eat(&mut self, t: &str) -> bool {
        self.ws();
        let yes = self.0.starts_with(t);
        self.take(if yes { t.len() } else { 0 });
        yes
    }
    fn name(&mut self) -> Option<&'a str> {
        self.ws();
        let n = self.0.bytes().take_while(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'$')).count();
        (n > 0 && !self.0.as_bytes()[0].is_ascii_digit()).then(|| self.take(n))
    }
    /// The whole word `w`.
    fn word(&mut self, w: &str) -> bool {
        let at = *self;
        let yes = self.name() == Some(w);
        if !yes { *self = at; }
        yes
    }
    /// What stands between the bracket that opens here and the one that closes it.
    fn group(&mut self, open: char, close: char) -> Option<&'a str> {
        self.ws();
        let (s, mut i, mut depth) = (self.0, 0, 0);
        if !s.starts_with(open) { return None; }
        while let Some(c) = s[i..].chars().next() {
            if let Some(end) = literal(s, i) { i = end; continue; }
            depth += (c == open) as i32 - (c == close) as i32;
            if depth == 0 { return Some(&self.take(i + 1)[1..i]); }
            i += c.len_utf8();
        }
        None
    }
    /// The TypeScript between the brackets here, where `<` is one.
    fn typed(&mut self) -> Option<&'a str> {
        self.ws();
        closes_at(self.0, 0).filter(|_| self.0.starts_with(['(', '<'])).map(|end| self.take(end + 1))
    }
    /// `word(…)`: what it holds.
    fn row(&mut self, w: &str) -> Option<&'a str> {
        let at = *self;
        let held = if self.word(w) { self.group('(', ')') } else { None };
        if held.is_none() { *self = at; }
        held
    }
    /// The rows a type starts with, R-13: `fails(…)` once.
    fn rows(&mut self) -> (Vec<String>, Vec<String>) {
        let (mut rows, mut fails) = (vec![], None);
        loop {
            let at = *self;
            match self.name() {
                Some(w @ ("io" | "fixed" | "pending" | "lane" | "first" | "absent" | "client" | "seeded")) if self.0.is_empty() || self.0.starts_with(char::is_whitespace) || self.0.starts_with(['=', ':']) => rows.push(w.to_string()),
                _ => {
                    *self = at;
                    let Some(f) = (if fails.is_none() { self.row("fails") } else { None }) else { return (rows, fails.unwrap_or_default()) };
                    fails = Some(classes_of(f));
                }
            }
        }
    }
    /// A prop, or a path of fields below one (`prop_text`).
    fn prop(&mut self) -> Read<String> {
        self.ws();
        if self.0.starts_with('"') {
            let end = quoted_end(self.0.as_bytes(), 0, &mut vec![]).ok_or("a prop's name")?;
            return serde_json::from_str(self.take(end)).map_err(|_| "a prop's name");
        }
        let n = self.0.find(|c: char| c.is_whitespace() || ":;,(){}".contains(c)).unwrap_or(self.0.len());
        match self.take(n) { "" => Err("a prop's name"), "...props" => Ok("*".into()), name => Ok(name.into()) }
    }
    /// A context's key (`./theme.rx#theme`, `loading`) or a list's other word (`module`), up to a comma: a path goes on to
    /// its `#name`, whatever the folders in it are called.
    fn key(&mut self) -> Read<&'a str> {
        let first = self.0.split([',', '#']).next().unwrap_or("");
        let from = if first.contains('/') { self.0.find('#').ok_or("a context's key")? } else { 0 };
        let n = self.0[from..].find(',').map_or(self.0.len(), |i| from + i);
        let key = js_trim(self.take(n));
        if key.contains('#') || matches!(key, "loading" | "first" | "module") { Ok(key) } else { Err("a context's key") }
    }
    fn done(&mut self) -> bool {
        self.ws();
        self.0.is_empty()
    }
    /// Reads one thing between commas, to the end.
    fn each<T>(text: &'a str, mut one: impl FnMut(&mut Reader<'a>) -> Read<T>) -> Read<Vec<T>> {
        let (mut r, mut out) = (Reader(text), vec![]);
        while !r.done() {
            out.push(one(&mut r)?);
            if !r.eat(",") { break; }
        }
        if r.done() { Ok(out) } else { Err("a list") }
    }
    /// The names of an action's, an error's or a server fn's parameters, with the `?` of one that may be left out.
    fn names(text: &'a str) -> Read<Vec<String>> {
        Self::each(text, |r| { let name = r.name().ok_or("a list")?; Ok(format!("{name}{}", if r.eat("?") { "?" } else { "" })) })
    }
    /// Where reading stopped, for a message.
    fn near(&mut self) -> String {
        if self.done() { "at the end".into() } else { format!("near '{}'", self.0.chars().take(20).collect::<String>()) }
    }
}
/// What an export is, its name, and where the name ends. A value may have a kind's name (`export source: pending`), and
/// one that has rows a word's (`export source value({…})`).
#[derive(Debug, Clone, Copy, PartialEq)]
enum Kind { Type, Action, Error, Source, Server { pure: bool }, Fn, Context, Comp, Eq }
impl Kind {
    fn of(self) -> &'static str {
        match self { Kind::Type => "a type's", Kind::Action => "an action's", Kind::Error => "an error's", Kind::Source => "a source's", Kind::Server { .. } => "a server fn's", Kind::Fn => "a fn's", Kind::Context => "a context's", Kind::Comp => "a component's", Kind::Eq => "an equation's" }
    }
}
fn kind_of(s: &str) -> Option<(Kind, &str, usize)> {
    let mut r = Reader(s);
    let first = r.name()?;
    let eq = Some((Kind::Eq, first, s.len() - r.0.len()));
    let kind = match first {
        "type" => Kind::Type,
        "action" => Kind::Action,
        "error" => Kind::Error,
        "source" => Kind::Source,
        "context" => Kind::Context,
        "component" => Kind::Comp,
        "pure" if r.word("fn") => Kind::Fn,
        "server" => { let pure = r.word("pure"); if !r.word("fn") { return eq; } Kind::Server { pure } }
        _ => return eq,
    };
    let Some(name) = r.name() else { return eq };
    if r.0.starts_with("({") || r.0.starts_with("([") { return eq; }
    Some((kind, name, s.len() - r.0.len()))
}

/// A `.d.rx` printed for (or written as) an `.rx` module's signature, read in place of the module. `file` is the `.rx`
/// module's path: context keys are its, and relative keys resolve against it.
pub fn parse_signature(src: &str, file: &str) -> Result<ModSig, SignatureError> {
    parse_linked(src, file, &[], false, true)
}

/// Tooling classification checks the complete grammar. Only importing the
/// signature requires enough information to check its mutation contract.
pub fn is_signature(src: &str, file: &str) -> bool {
    parse_linked(src, file, &[], false, false).is_ok()
}

/// Resolve relative to each importer. Only the last step can be a JS module.
pub(crate) fn resolve_link<'a>(file: &str, specs: &'a [String], read: &dyn Fn(&str) -> Option<String>, server: bool) -> Result<String, &'a str> {
    let mut target = file.to_string();
    let mut manifests = crate::paths::Manifests::default();
    for (i, spec) in specs.iter().enumerate() {
        let native = manifests.resolve(&target, spec, read, crate::paths::Want::Native, server);
        if native.is_none() && i + 1 == specs.len() {
            return manifests.js_key(&target, spec, read, server).ok_or(spec.as_str());
        }
        let next = native.filter(|p| !p.is_empty() && read(p).is_some()).ok_or(spec.as_str())?;
        target = crate::paths::canonical(&next, read);
        // Module keys name the logical .rx, even when only its .d.rx is installed.
        if let Some(stem) = target.strip_suffix(".d.rx") { target = format!("{stem}.rx"); }
    }
    Ok(target)
}

/// Resolve external declaration identities from the installed package, including nested dependencies.
pub fn parse_package_signature(src: &str, file: &str, read: &dyn Fn(&str) -> Option<String>, server: bool) -> Result<ModSig, SignatureError> {
    let mut links = vec![];
    let mut deps = vec![];
    for line in src.lines().filter_map(|l| l.strip_prefix("// rx-link ")) {
        let invalid = || SignatureError(format!("{file}: malformed package link"));
        let (prefix, specs): (String, Vec<String>) = serde_json::from_str(line).map_err(|_| invalid())?;
        if specs.is_empty() || !prefix.strip_suffix('/').is_some_and(link_id)
            || links.iter().any(|(p, _)| p == &prefix) { return Err(invalid()); }
        let target = resolve_link(file, &specs, read, server)
            .map_err(|spec| SignatureError(format!("{file}: missing ReactiveScript dependency {spec}")))?;
        links.push((prefix, target.clone()));
        deps.push((target, specs));
    }
    let mut sig = parse_linked(src, file, &links, true, true)?;
    sig.links = deps;
    Ok(sig)
}
// The editor follows value symbols. A preceding type row has its own
// line, even when it shares the following value's name. Parse names
// exactly as for contract checking, including quoted rows and comments.
pub(crate) fn export_lines(src: &str, sig: &ModSig) -> IndexMap<String, (usize, Option<String>)> {
    let mut names = IndexMap::new();
    for (i, raw) in src.lines().enumerate() {
        let Some((kind, name, _)) = exported(signature_row(raw)) else { continue };
        if kind != Kind::Type || matches!(sig.exports.get(&name), Some(ExportSig::Type { .. })) {
            let origin = sig.origins.get(&name).map(|(k, _)| k.clone());
            names.insert(name, (i + 1, origin));
        }
    }
    names
}

fn exported(t: &str) -> Option<(Kind, String, std::borrow::Cow<'_, str>)> {
    use std::borrow::Cow;
    let s = js_trim(t.strip_prefix("export ")?);
    let s = if s.starts_with('"') { Cow::Owned(serde_json::from_str(s).ok()?) } else { Cow::Borrowed(s) };
    let (kind, name, _) = kind_of(&s)?;
    Some((kind, name.into(), s))
}

/// Each export's rows as printed, by name: what an importer of it depends on. Where an identity comes from a dependency it
/// is named by its specifiers, not by the order the signature links them in, and an origin's line number is left out.
pub(crate) fn export_rows(src: &str) -> IndexMap<String, String> {
    let links: Vec<(String, String)> = src.lines().filter_map(|l| l.strip_prefix("// rx-link "))
        .filter_map(|l| serde_json::from_str::<(String, Vec<String>)>(l).ok()).map(|(p, specs)| (p, format!("{}:", specs.join(">")))).collect();
    let mut out: IndexMap<String, String> = IndexMap::new();
    for raw in src.split('\n') {
        let t = signature_row(raw);
        let (name, text) = if let Some(data) = t.strip_prefix("origin ") {
            let Ok((name, from, _)) = serde_json::from_str::<(String, String, usize)>(data) else { continue };
            (name, format!("origin {from}"))
        } else if let Some((_, name, text)) = exported(t) {
            (name, text.into_owned())
        } else { continue };
        let text = links.iter().fold(text, |t, (id, path)| t.replace(id, path));
        let row = out.entry(name).or_default();
        row.push_str(&text);
        row.push('\n');
    }
    out
}

/// A line without its comment: ` //` outside a literal, or a line that starts with it.
fn signature_row(raw: &str) -> &str {
    if !raw.contains("//") { return js_trim(raw); }
    let mut i = 0;
    while let Some(c) = raw[i..].chars().next() {
        if raw[i..].starts_with("//") && (i == 0 || raw[..i].ends_with(char::is_whitespace)) { return js_trim(&raw[..i]); }
        if let Some(block) = raw[i..].strip_prefix("/*") {
            if let Some(end) = block.find("*/") { i += end + 4; continue; }
        }
        i = literal(raw, i).unwrap_or(i + c.len_utf8());
    }
    js_trim(raw)
}

fn link_id(s: &str) -> bool {
    s.strip_prefix("rxdep").is_some_and(|n| !n.is_empty() && n.bytes().all(|c| c.is_ascii_digit()))
}

/// The rows printed after an export's declaration, ` word(<json>)` and an action's bare ` awaits` and ` strays`.
struct Rows(Vec<(&'static str, Option<String>)>);
impl Rows {
    /// `actions`, an older printer's for `value`, is read still (MO-9b).
    const WORDS: [&'static str; 31] = ["runs", "page", "asks", "updates", "records", "state", "changes", "gives", "strays", "joins", "lists", "writes", "stores", "answers", "accepts", "mutates", "nowait", "awaits", "relays", "invokes", "keeps", "lends", "borrows", "value", "actions", "drops", "pends", "drafts", "forwards", "calls", "data"];
    /// Takes them out of `s`, read once from `i`, the end of the export's name: a row stands outside every bracket and quote,
    /// so a literal type that spells one, `" borrows(["`, stays part of its type. `Err`: what is wrong.
    fn take(s: &mut String, mut i: usize, kind: Kind) -> Read<Rows> {
        let (mut out, mut depth): (Vec<(&str, Option<String>)>, _) = (vec![], 0i32);
        let mut before_params = kind == Kind::Fn;
        while let Some(c) = s[i..].chars().next() {
            // Read the fn's TypeScript whole. Even a quote, bracket or row in a comment is inert.
            if before_params && depth == 0 && matches!(c, '<' | '(') {
                before_params = c == '<';
                i = closes_at(s, i).map_or(s.len(), |end| end + 1);
                continue;
            }
            if let Some(end) = literal(s, i) { i = end; continue; }
            match c {
                '(' | '[' | '{' => depth += 1,
                ')' | ']' | '}' => depth -= 1,
                c if depth == 0 && c.is_whitespace() => if let Some(w) = Self::WORDS.iter().find(|w| s[i + c.len_utf8()..].strip_prefix(**w).is_some_and(|r| r.starts_with('(') || matches!(**w, "awaits" | "strays") && (r.is_empty() || r.starts_with(char::is_whitespace)))) {
                    let at = i + c.len_utf8() + w.len();
                    let json = if s[at..].starts_with('(') {
                        let mut read = serde_json::Deserializer::from_str(&s[at + 1..]).into_iter::<serde::de::IgnoredAny>();
                        read.next().and_then(Result::ok).ok_or("a row's value")?;
                        let tail = s[at + 1 + read.byte_offset()..].trim_start_matches([' ', '\t', '\r', '\n']);
                        if !tail.starts_with(')') { return Err("a row's value"); }
                        let end = s.len() - tail.len();
                        Some(s[at + 1..end].to_string())
                    } else { None };
                    if out.iter().any(|(x, _)| x == w) { return Err("a row written twice"); }
                    s.replace_range(i..json.as_ref().map_or(at, |j| at + j.len() + 2), "");
                    out.push((*w, json));
                    continue;
                },
                _ => {}
            }
            i += c.len_utf8();
        }
        Ok(Rows(out))
    }
    /// Those `kind` may not have; an action's `awaits` and `strays` are bare words.
    fn misplaced(&self, kind: Kind) -> bool {
        self.0.iter().any(|(w, json)| !match (*w, kind) {
            ("awaits", _) => kind == if json.is_some() { Kind::Comp } else { Kind::Action },
            ("strays", _) => json.is_none() && kind == Kind::Action,
            ("answers" | "accepts" | "relays" | "keeps", _) => matches!(kind, Kind::Action | Kind::Fn),
            ("asks" | "updates", _) => matches!(kind, Kind::Fn | Kind::Server { .. }),
            ("page", _) => matches!(kind, Kind::Fn | Kind::Eq),
            ("writes" | "stores" | "joins", _) => kind == Kind::Action,
            ("invokes" | "data" | "lists", _) => matches!(kind, Kind::Action | Kind::Fn),
            ("nowait", _) => matches!(kind, Kind::Action | Kind::Comp),
            ("borrows", _) => matches!(kind, Kind::Comp | Kind::Fn),
            ("mutates", _) => matches!(kind, Kind::Fn | Kind::Action),
            ("records", _) => matches!(kind, Kind::Fn | Kind::Eq | Kind::Source),
            ("value", _) => matches!(kind, Kind::Source | Kind::Eq | Kind::Fn | Kind::Action | Kind::Context),
            ("actions", _) => matches!(kind, Kind::Eq | Kind::Context),
            ("state", _) => matches!(kind, Kind::Eq | Kind::Fn | Kind::Action | Kind::Context),
            _ => kind == Kind::Comp,
        })
    }
    fn read<T: serde::de::DeserializeOwned + Default>(&self, word: &str) -> Result<T, ()> {
        let Some((_, json)) = self.0.iter().find(|(w, _)| *w == word) else { return Ok(T::default()) };
        serde_json::from_str(json.as_deref().ok_or(())?).map_err(|_| ())
    }
    /// As it would be printed: no list that is empty, no word that says no.
    fn exact<T: serde::de::DeserializeOwned + serde::Serialize + Default>(&self, word: &str) -> Result<T, ()> {
        let (x, said): (T, serde_json::Value) = (self.read(word)?, self.read(word)?);
        if !said.is_null() && serde_json::from_str::<serde_json::Value>(&serde_json::to_string(&x).map_err(|_| ())?).map_err(|_| ())? != said { return Err(()); }
        Ok(x)
    }
    /// A list that is written only when it holds something.
    fn list<T: serde::de::DeserializeOwned>(&self, word: &str) -> Result<Vec<T>, ()> {
        let xs: Vec<T> = self.read(word)?;
        if xs.is_empty() && self.0.iter().any(|(w, _)| *w == word) { return Err(()); }
        Ok(xs)
    }
}

fn prop_plain() -> PropSig {
    PropSig { sync_result: false, view: None, f: Catch::Set(IndexSet::new()), p: Catch::Set(IndexSet::new()), rendered: true, action: None, component: false, renders: false, takes: vec![] }
}
/// A prop's words, up to the `;` after it.
fn prop_sig(r: &mut Reader, key: &dyn Fn(&str) -> String) -> Read<PropSig> {
    let mut v = prop_plain();
    let (mut catches, mut provides) = (None, None);
    let mut seen = vec![];
    while !r.done() && !r.0.starts_with(';') {
        let (at, n) = (*r, r.0.find(|c: char| c.is_whitespace() || matches!(c, ';' | '(')).unwrap_or(r.0.len()));
        let word = r.take(n);
        let clause = if word.starts_with("view") { "view" } else { word };
        if seen.contains(&clause) { *r = at; return Err("a prop's words"); }
        seen.push(clause);
        match word {
            w @ ("view" | "view?" | "view|static" | "view?|static") => v.view = Some(RenderProp { optional: w.contains('?'), plain: w.ends_with("|static") }),
            "syncResult" => v.sync_result = true,
            "renders" => v.renders = true,
            "unrendered" => v.rendered = false,
            "catches" => catches = Some(catch_of(r.group('(', ')').ok_or("a prop's words")?)),
            "provides" => provides = Some(r.group('(', ')').ok_or("a prop's words")?),
            // `takes(data pending fails(Error), result.more pending)`
            "takes" => v.takes = Reader::each(r.group('(', ')').ok_or("a prop's words")?, |r| {
                let path = r.prop()?;
                let holds = r.word("pending");
                Ok((path, holds, classes_of(r.row("fails").unwrap_or(""))))
            })?,
            // an action with no name of its own is described: `action inferred here (AC-1b: it writes and awaits) catches(…)`
            "action" => {
                let from = r.0;
                let (name, caught) = loop {
                    let name = &from[..from.len() - r.0.len()];
                    if let Some(c) = r.row("catches") { break (name.split_whitespace().collect::<Vec<_>>().join(" "), c); }
                    r.ws();
                    let n = r.0.find(|c: char| c.is_whitespace() || matches!(c, ';' | '(')).unwrap_or(r.0.len());
                    if r.take(n).is_empty() { r.group('(', ')').ok_or("a prop's words")?; }
                };
                if name.is_empty() { return Err("a prop's words"); }
                let clicked = r.word("clicked"); // read as a click runs it; not known where it does not say so
                v.action = Some((catch_of(caught), name, clicked));
            }
            _ => { *r = at; return Err("a prop's words"); }
        }
    }
    if !v.rendered { (v.f, v.p) = (Catch::All, Catch::All); }
    if let Some(c) = catches { v.f = c; }
    if let Some(p) = provides { v.p = if js_trim(p) == "*" { Catch::All } else { Catch::Set(Reader::each(p, Reader::key)?.into_iter().map(key).collect()) }; }
    Ok(v)
}

fn parse_linked(src: &str, file: &str, links: &[(String, String)], installed: bool, consume: bool) -> Result<ModSig, SignatureError> {
    let missing = std::cell::RefCell::new(None);
    let abs_key = |from: &str, key: &str| {
        for (prefix, base) in links {
            if let Some(rest) = key.strip_prefix(prefix) {
                if rest.starts_with('#') { return format!("{base}{rest}"); }
                return crate::paths::join_path(base, rest);
            }
        }
        if installed {
            if let Some((prefix, _)) = key.split_once('/') {
                if link_id(prefix) { *missing.borrow_mut() = Some(prefix.to_owned()); }
            }
        }
        abs_key(from, key)
    };
    // a path's first segment as a context's key, resolved; `open`: it may be the component's own (empty)
    let at_key = |p: &mut Vec<String>, open: bool| {
        let key = p.first_mut().filter(|k| open || !k.is_empty())?;
        if !key.is_empty() { *key = abs_key(file, key); }
        Some(())
    };
    let header = src.lines().next().unwrap_or_default();
    let generated = header.starts_with("// ") && header.contains("signature (09-modules MO-3)");
    let version = header.split_whitespace().find_map(|s| s.strip_prefix("rx-signature="));
    if generated && version.is_some_and(|v| v != VERSION) {
        return Err(SignatureError(format!("{file}: its signature was printed by another version of the compiler (rx-signature={}, this one reads {VERSION}): rebuild the package with rxc build --lib, or install the compiler it was built with", version.unwrap())));
    }
    let mut origins = IndexMap::new();
    let mut exports = IndexMap::new();
    let mut states: IndexMap<String, crate::places::State> = IndexMap::new();
    let mut types = IndexMap::new();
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
        let Some(text) = t.strip_prefix("export ") else { return Err(fail("a signature declares exports")) };
        let mut s = js_trim(text).to_string();
        if s.starts_with('"') {
            s = serde_json::from_str(&s).map_err(|_| fail("invalid quoted export"))?;
        }
        let (kind, name, end) = kind_of(&s).map(|(k, n, end)| (k, n.to_string(), end)).ok_or_else(|| fail("not an export"))?;
        let rows = Rows::take(&mut s, end, kind).map_err(|w| fail(w))?;
        if rows.misplaced(kind) { return Err(fail("not an export")); }
        let paths = |word| {
            let of: Vec<String> = rows.list(word).map_err(|_| fail("accepted arguments"))?;
            of.iter().map(|p| {
                let (i, at) = p.split_once('.').map_or((p.as_str(), vec![]), |(i, at)| (i, at.split('.').map(String::from).collect::<Vec<_>>()));
                if at.iter().any(String::is_empty) { return Err(fail("accepted arguments")); }
                Ok((i.parse::<usize>().map_err(|_| fail("accepted arguments"))?, at))
            }).collect::<Result<Vec<_>, _>>()
        };
        let (pure, action) = (kind == Kind::Fn, kind == Kind::Action);
        let (answers, accepts) = (paths("answers")?, paths("accepts")?);
        let mut mutates: Vec<At> = rows.list("mutates").map_err(|_| fail("changed arguments"))?;
        let records: Vec<Vec<String>> = rows.list("records").map_err(|_| fail("record paths"))?;
        let lists: Vec<ListUse> = rows.list("lists").map_err(|_| fail("list ownership"))?;
        if action && lists.contains(&ListUse::Return) { return Err(fail("list ownership")); }
        let nowait: Vec<usize> = if action { rows.list("nowait").map_err(|_| fail("nowait positions"))? } else { vec![] };
        let bare = |word: &str| action && rows.0.iter().any(|(w, _)| *w == word);
        let (awaits, strays) = (bare("awaits"), bare("strays"));
        let joins: Vec<String> = rows.list("joins").map_err(|_| fail("shared sources"))?;
        let relays: Vec<Relay> = rows.list("relays").map_err(|_| fail("relayed arguments"))?;
        let keeps: Vec<At> = rows.read("keeps").map_err(|_| fail("kept arguments"))?;
        let invokes: Vec<At> = rows.list("invokes").map_err(|_| fail("called arguments"))?;
        let stores: Vec<(At, Vec<String>)> = rows.list("stores").map_err(|_| fail("stored arguments"))?;
        if stores.iter().any(|(_, p)| p.is_empty()) { return Err(fail("stored arguments")); }
        let asks: Vec<String> = rows.list("asks").map_err(|_| fail("declared questions"))?;
        let updates: Vec<String> = rows.list("updates").map_err(|_| fail("declared questions"))?;
        if asks.iter().any(|k| k != "*" && !k.contains('#')) || updates.iter().any(|k| !k.contains('#')) { return Err(fail("declared questions")); }
        let page: Vec<String> = rows.list("page").map_err(|_| fail("what of its page it reaches"))?;
        if page.iter().any(|n| n.is_empty()) { return Err(fail("what of its page it reaches")); }
        let data: Vec<usize> = rows.list("data").map_err(|_| fail("data arguments"))?;
        let lends: std::collections::BTreeMap<String, Vec<usize>> = rows.read("lends").map_err(|_| fail("lent arguments"))?;
        let lends: IndexMap<String, Vec<usize>> = lends.into_iter().collect();
        let borrows: Vec<Vec<String>> = rows.read("borrows").map_err(|_| fail("borrow operations"))?;
        for p in &borrows {
            if p.len() < 2 || p[0].is_empty() || (!p[1].starts_with('.') && !(pure && p[1] == "()")) || p.iter().enumerate().skip(2).any(|(i, k)| !k.starts_with('.') && k != "()" && !(k == "!" && i == p.len() - 1)) {
                return Err(fail("borrow operations"));
            }
        }
        let packed = rows.0.iter().any(|(w, json)| *w == "value" && json.as_ref().is_some_and(|s| s.trim_start().starts_with('[')));
        let value: Box<Value> = if packed { rows.read("value").and_then(expand_value) } else { rows.read("value") }
            .map_err(|_| fail("value signature"))?;
        let value = match rows.read::<Vec<Vec<String>>>("actions").map_err(|_| fail("action paths"))? { old if old.is_empty() => value, old => Box::new(Value::legacy(old)) };
        // the declaration itself, its rows taken out
        let mut r = Reader(&s[end..]);
        let x = match kind {
        Kind::Type => {
            let views = match r.row("views") {
                Some(v) => serde_json::from_str(v).map_err(|_| fail("type views"))?,
                // a type written out is TypeScript's
                None => { r.ws(); if r.0.starts_with(['=', '<']) { r.0 = ""; } TypeViews::default() }
            };
            if types.insert(name.clone(), views.clone()).is_some() { return Err(fail("duplicate type export")); }
            if !r.done() { return Err(fail(&format!("{} rows {}", kind.of(), r.near()))); }
            exports.entry(name).or_insert(ExportSig::Type { views });
            continue;
        }
        Kind::Action => {
            let params = r.group('(', ')').map(Reader::names).transpose().map_err(|_| fail("action parameters"))?;
            if params.iter().any(|ps| ps.windows(2).any(|pair| pair[0].ends_with('?') && !pair[1].ends_with('?'))) { return Err(fail("action parameters")); }
            let rejects = classes_of(r.row("rejects").unwrap_or(""));
            let writes: Vec<String> = rows.list("writes").map_err(|_| fail("written sources"))?;
            // `*`: any source (a function it was given from elsewhere, C-3)
            if writes.iter().any(|k| k != crate::value::ANY_WRITE && !k.contains('#')) { return Err(fail("written sources")); }
            ExportSig::Action { params, value, keeps, relays, invokes, writes, stores, awaits, joins, strays, nowait, rejects, accepts, answers, data, lists, mutates }
        }
        Kind::Error => ExportSig::ErrClass { params: Reader::names(r.group('(', ')').unwrap_or("")).map_err(|_| fail("an error's parameters"))? },
        Kind::Source => {
            r.ws();
            let (rows, fails) = if !r.0.starts_with(":=") && r.eat(":") { r.rows() } else { Default::default() };
            let question = !r.eat(":");
            if !r.eat("=") || !r.eat("…") { return Err(fail(&format!("{} rows {}", kind.of(), r.near()))); }
            ExportSig::Source { records, value, question, rows, fails }
        }
        Kind::Server { pure } => {
            let params = r.group('(', ')').and_then(|ps| Reader::names(ps).ok()).ok_or_else(|| fail("a server fn's parameters"))?;
            ExportSig::Server { io: !pure, params, rejects: classes_of(r.row("rejects").unwrap_or("")), asks, updates }
        }
        Kind::Fn => {
            r.ws();
            let tparams = if r.0.starts_with('<') { Some(r.typed().ok_or_else(|| fail("a fn's type parameters"))?.to_string()) } else { None };
            let params = r.typed().filter(|ps| ps.starts_with('(')).ok_or_else(|| fail("a fn's parameters"))?;
            let params: Vec<SigParam> = split_top(&params[1..params.len() - 1], ",").iter().map(|p| {
                let mut r = Reader(p);
                let marked = r.word("ref");
                r.ws();
                // a parameter may be called `ref`
                let r#ref = marked && !r.0.is_empty() && !r.0.starts_with(['?', ':']);
                if marked && !r#ref { r = Reader(p); }
                let rest = r.eat("...");
                let name = r.name()?.to_string();
                let optional = r.eat("?");
                let ty = if r.eat(":") { Some(js_trim(r.take(r.0.len())).to_string()) } else { None };
                (r.done() && ty.as_deref() != Some("")).then_some(SigParam { name, rest, optional, r#ref, ty })
            }).collect::<Option<_>>().ok_or_else(|| fail("a fn's parameters"))?;
            if params.iter().enumerate().any(|(i, p)| p.rest && (p.r#ref || p.optional || i + 1 != params.len())) {
                return Err(fail("a final value rest parameter"));
            }
            let (rows, fails) = if r.eat(":") { r.rows() } else { Default::default() };
            let (mut rejects, mut instantiating, mut needs) = (None, false, None);
            // in any order, each once
            loop {
                if let Some(x) = rejects.is_none().then(|| r.row("rejects")).flatten() { rejects = Some(classes_of(x)); continue; }
                if let Some(x) = needs.is_none().then(|| r.row("uses")).flatten() {
                    needs = Some(Reader::each(x, Reader::key).map_err(|w| fail(w))?.into_iter().map(|k| { let (key, unless) = crate::declare::need_parts(k); format!("{}{}", abs_key(file, js_trim(key)), unless.map(|p| format!("{}{}", crate::declare::UNLESS, js_trim(p))).unwrap_or_default()) }).collect());
                    continue;
                }
                if !instantiating && r.word("instantiates") { instantiating = true; continue; }
                break;
            }
            if rows.iter().any(|w| w == "fixed") && (version.is_none() || instantiating) || !r.done() { return Err(fail(&format!("{} rows {}", kind.of(), r.near()))); }
            if consume && generated && version.is_none() && mutates.is_empty() {
                let changes = |k: &str| crate::uses::changes(k);
                for op in &borrows {
                    let Some(i) = params.iter().position(|p| p.name == op[0]) else { continue };
                    let ops = &op[1..];
                    for (k, pair) in ops.windows(2).enumerate() {
                        if pair[1] == "()" && changes(pair[0].trim_start_matches('.')) &&
                            (k < 2 || !matches!(ops[k-2].as_str(), ".slice" | ".toSorted" | ".toReversed" | ".toSpliced" | ".concat" | ".map" | ".filter")) { mutates.push(At::whole(i)); }
                    }
                }
                for (target, _, _) in value.runs.iter() {
                    for (d, arg, path) in &target.args {
                        if let (0, crate::value::Argument::One(i)) = (*d, arg) {
                            if path.last().is_some_and(|p| changes(p)) && !path.iter().rev().nth(1).is_some_and(|p| p.starts_with(crate::value::COPY)) { mutates.push(At::whole(*i)); }
                        }
                    }
                }
                if !params.is_empty() && borrows.is_empty() && value.empty() && relays.is_empty() { return Err(fail("legacy signature lacks mutation information, rebuild the package with rxc build --lib")); }
                mutates.sort_unstable(); mutates.dedup();
            }
            ExportSig::Fn { page, asks, updates, records, needs: needs.unwrap_or_default(), tparams, lists, borrows, value, params, instantiating, rows, fails, rejects: rejects.unwrap_or_default(), keeps, relays, invokes, mutates, accepts, answers, data, answers_data: false }
        }
        Kind::Context => {
            // `= …` stands last: no type ends so
            let body = js_trim(r.0);
            let given = body.strip_suffix('…').and_then(|b| js_trim(b).strip_suffix('=')).filter(|b| !b.ends_with(':'));
            r = Reader(given.unwrap_or(body));
            let (mut source, mut rows, mut fails, mut ty) = (false, vec![], vec![], "");
            if r.eat(":") {
                source = r.word("source");
                (rows, fails) = r.rows();
                ty = js_trim(r.take(r.0.len()));
            }
            ExportSig::Context { value, key: format!("{file}#{name}"), source, dflt: given.is_some(), rows, fails, ty: (!ty.is_empty()).then(|| ty.to_string()) }
        }
        Kind::Comp => {
            let mut sig = CompSig { runs: vec![], drafts: vec![], changes: vec![], gives: vec![], borrows, provided_actions: vec![], provided_io: vec![], provided_awaits: vec![], forwards: vec![], calls: vec![], nowait: vec![], pends: vec![], drops: vec![], made: false, outlet: false, own: vec![], requires: vec![], readers: IndexMap::new(), props: IndexMap::new(), shape: None, stored: IndexMap::new(), lends };
            let mut head = Reader(r.group('(', ')').ok_or_else(|| fail("a component's props"))?);
            let fields = if head.word("props") && head.eat(":") { head.group('{', '}') } else { None };
            let mut f = Reader(fields.filter(|_| head.done()).ok_or_else(|| fail("a component's props"))?);
            while !f.done() {
                let mut at = f;
                let name = f.prop().map_err(|w| fail(w))?;
                if sig.props.contains_key(&name) { return Err(fail(&format!("duplicate prop {}", at.near()))); }
                let v = if f.eat(":") { prop_sig(&mut f, &|k| abs_key(file, k)).map_err(|w| fail(&format!("{w} {}", f.near())))? } else { prop_plain() };
                if !f.eat(";") && !f.done() { return Err(fail(&format!("a prop's words {}", f.near()))); }
                sig.props.insert(name, v);
            }
            // the rows whose paths start at a provided or required context's key
            let keyed = |word, what: &str, open: bool| {
                let mut ps: Vec<Vec<String>> = rows.list(word).map_err(|_| fail(what))?;
                ps.iter_mut().try_for_each(|p| at_key(p, open).ok_or_else(|| fail(what)))?;
                Ok::<_, SignatureError>(ps)
            };
            // G7: the props whose answer it drops; G6: the props it leaves pending
            sig.drops = rows.list("drops").map_err(|_| fail("drops props"))?;
            if sig.drops.iter().any(String::is_empty) { return Err(fail("drops props")); }
            sig.pends = rows.list("pends").map_err(|_| fail("pends props"))?;
            if sig.pends.iter().any(|row| row.len() < 2 || row[0].is_empty() || row[1].is_empty()) { return Err(fail("pends props")); }
            sig.drafts = rows.list::<serde_json::Value>("drafts").ok().and_then(|ds| ds.iter().map(Draft::read).collect()).ok_or_else(|| fail("drafts"))?;
            // AC-1h: what it hands on that is awaited by nobody, the provisions it makes that await, and a provided member
            // that is what the component was given
            sig.nowait = keyed("nowait", "nowait paths", true)?;
            sig.provided_awaits = keyed("awaits", "awaits paths", false)?;
            sig.changes = rows.exact("changes").map_err(|_| fail("changes across props"))?;   // AC-1d
            sig.runs = rows.exact("runs").map_err(|_| fail("what its runs call"))?;   // AC-4b
            if sig.runs.is_empty() && rows.0.iter().any(|(w, _)| *w == "runs") || !sig.runs.iter().all(PropRun::sound) { return Err(fail("what its runs call")); }
            sig.gives = rows.exact("gives").map_err(|_| fail("provided places"))?;
            if sig.changes.is_empty() && rows.0.iter().any(|(w, _)| *w == "changes") || !sig.changes.iter().all(crate::places::Crossing::sound) { return Err(fail("changes across props")); }
            if sig.gives.is_empty() && rows.0.iter().any(|(w, _)| *w == "gives") || !sig.gives.iter().all(|(k, s)| k.contains('#') && s.sound()) { return Err(fail("provided places")); }
            sig.forwards = rows.list("forwards").map_err(|_| fail("forwards"))?;
            for (f, t) in &mut sig.forwards { at_key(f, false).and_then(|_| at_key(t, true)).ok_or_else(|| fail("forwards"))?; }
            let mut lists: Vec<Vec<Vec<String>>> = rows.read("calls").map_err(|_| fail("call paths"))?;
            if rows.0.iter().any(|(w, _)| *w == "calls") {
                if lists.len() == 3 { sig.provided_io = lists.pop().unwrap(); }
                [sig.calls, sig.provided_actions] = lists.try_into().map_err(|_| fail("call paths"))?;
                for p in sig.calls.iter_mut().chain(&mut sig.provided_actions).chain(&mut sig.provided_io) { at_key(p, true).ok_or_else(|| fail("call paths"))?; }
            }
            sig.made = r.word("made"); // MO-11j
            sig.outlet = r.word("outlet"); // MO-11p
            let (mut fails, mut uses, mut retains, mut shape) = (None, None, None, None);
            // in any order, each once
            while let Some((held, text)) = [("fails", &mut fails), ("uses", &mut uses), ("retains", &mut retains), ("shape", &mut shape)].into_iter().find_map(|(w, held)| if held.is_none() { r.row(w).map(|x| (held, x)) } else { None }) { *held = Some(text); }
            let at = file.split('/').last().map(String::from);
            sig.own = classes_of(fails.unwrap_or("")).into_iter().map(|c| Own { cls: c, what: format!("{name}'s root"), at: at.clone() }).collect();
            sig.requires = Reader::each(uses.unwrap_or(""), Reader::key).map_err(|w| fail(w))?.into_iter().map(|k| abs_key(file, k)).collect();
            for (f, t) in Reader::each(retains.unwrap_or(""), |r| { let f = r.prop()?; if r.eat(":") { Ok((f, r.key()?)) } else { Err("retained props") } }).map_err(|_| fail("retained props"))? {
                sig.stored.entry(f).or_default().push(if t == "module" { t.into() } else { abs_key(file, t) });
            }
            sig.shape = Some(content_shape_of(shape).map_err(|e| fail(&e))?);
            ExportSig::Comp { sig }
        }
        Kind::Eq => {
            let (rows, fails) = if r.eat(":") { r.rows() } else { Default::default() };
            let has = |w: &str| rows.iter().any(|x| x == w);
            ExportSig::Eq { page, records, value, io: has("io"), fixed: has("fixed"), rows: rows.iter().filter(|x| *x != "io" && *x != "fixed").cloned().collect(), fails }
        }
        };
        if !r.done() { return Err(fail(&format!("{} rows {}", kind.of(), r.near()))); }
        if rows.0.iter().any(|(w, _)| *w == "state") {
            let s: crate::places::State = rows.exact("state").map_err(|_| fail("places in the module's state"))?;
            if !s.sound() { return Err(fail("places in the module's state")); }
            states.insert(name.clone(), s);
        }
        exports.insert(name, x);
    }
    let read = |k: &str| abs_key(file, &k.replace("%7C", "|").replace("%29", ")").replace("%28", "(").replace("%20", " ").replace("%25", "%"));
    for x in exports.values_mut() { map_errors(x, read); }
    for s in states.values_mut() { map_state(s, &read); }
    if let Some(prefix) = missing.into_inner() {
        return Err(SignatureError(format!("{file}: missing package link {prefix}/")));
    }
    Ok(ModSig { file: file.into(), exports, types, origins, states, links: vec![], cut: false })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fn_clauses_are_read_once_even_when_empty_or_interleaved() {
        for (first, second) in [
            ("rejects(A)", "rejects(B)"), ("rejects() uses(loading)", "rejects(Error)"),
            ("rejects(A) instantiates", "rejects(("), ("uses(loading)", "uses(./t.rx#k)"),
            ("uses() rejects(A) instantiates", "uses(junk)"), ("uses(loading)", "uses("),
        ] {
            let src = format!("export pure fn f(a) {first} {second}");
            let err = parse_signature(&src, "m.rx").unwrap_err();
            assert!(err.0.contains(&format!("a fn's rows near '{second}'")), "{}", err.0);
        }
    }

    #[test]
    fn a_generic_comment_cannot_add_or_hide_mutations() {
        for comment in ["/* don't */", "/* :( */", "/* ` */", "/* \" */", "/* > mutates([7]) */", "// don't > (\n"] {
            let src = format!("export pure fn f<T {comment}>(a: number[]) mutates([0])");
            let quoted = format!("export {}", serde_json::to_string(&src[7..]).unwrap());
            let sig = parse_signature(if src.contains('\n') { &quoted } else { &src }, "m.rx").unwrap();
            let printed = print_signature(&sig);
            let back = parse_signature(&printed, "m.rx").unwrap();
            assert_eq!(sig.exports, back.exports);
            let ExportSig::Fn { tparams, mutates, .. } = &back.exports["f"] else { panic!() };
            assert_eq!(tparams.as_ref().unwrap(), &format!("<T {comment}>"));
            assert_eq!(mutates, &[At::whole(0)]);
        }
    }

    #[test]
    fn a_prop_has_one_contract_and_an_actions_catch_is_its_own() {
        for fields in ["a; a", "a; \"a\"", "a: catches(*) catches(A)", "a: provides(*) provides(*)",
            "a: view view?", "a: takes() takes(b)", "a: action f catches(A) action g catches(B)"] {
            let row = format!("export component C(props: {{ {fields} }})");
            assert!(parse_signature(&row, "m.rx").is_err(), "{row}");
        }
        let row = "export component C(props: { a: catches(A) action f catches(B) })";
        assert!(print_signature(&parse_signature(row, "m.rx").unwrap()).contains(row));
    }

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

    /// `ref/signatures.ts` has the whole format, row by row; here the parts only the crate has, a package's links.
    #[test]
    fn a_package_signature_relocates_keys_and_leaves_what_a_literal_says() {
        let files = |p: &str| match p {
            "/app/node_modules/ui/package.json" => Some(r#"{"name":"ui","exports":{".":{"reactivescript":"./dist/index.rx"}}}"#.to_string()),
            "/app/node_modules/ui/dist/index.rx" => Some(String::new()),
            _ => None,
        };
        let theme = "/app/node_modules/ui/dist/(auth)/a,b's.rx#theme";
        let src = format!(r#"export pure fn f<T extends ") uses(../ui/x.rx#y)">(a: "rxdep0/a#b", b: (x: ") : pending fails(") => T): fails(Error) uses({theme}, loading)
export component C(props: {{ "a;b": view; "c) fails(X": catches(Error) provides({theme}) }}) uses({theme}) retains("a;b": {theme})"#);
        let sig = parse_signature(&src, "/app/lib/m.rx").unwrap();
        let printed = print_package_signature(&sig, &[("/app/node_modules/ui/dist/index.rx".into(), vec!["ui".into()])]);
        let (_, rows) = printed.split_once('\n').unwrap();
        assert_eq!(rows, format!("{}\n// rx-link [\"rxdep0/\",[\"ui\"]]\n", src.replace(theme, "rxdep0/./(auth)/a,b's.rx#theme")));
        let read = parse_package_signature(&printed, "/app/lib/m.rx", &files, false).unwrap();
        assert_eq!(print_signature(&read), print_signature(&sig));
        for (what, broken, said) in [
            ("a link that is missing", printed.lines().filter(|l| !l.starts_with("// rx-link")).collect::<Vec<_>>().join("\n"), "missing package link rxdep0/"),
            ("a link cut short", printed.replace("[\"ui\"]]", "[\"ui\""), "malformed package link"),
            ("a package that is not installed", printed.replace("[\"ui\"]", "[\"gone\"]"), "missing ReactiveScript dependency gone"),
            ("a row cut short", printed.replace(" retains(", " retains(("), "a component's rows near 'retains((\"a;b"),
        ] {
            let Err(e) = parse_package_signature(&broken, "/app/lib/m.rx", &files, false) else { panic!("{what} is read") };
            assert!(e.0.contains(said), "{what}: {}", e.0);
        }
    }
}
