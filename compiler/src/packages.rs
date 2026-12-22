//! Native packages are checked against the resolved installation, including
//! edges that carried no type, context, failure or other named origin.
use crate::paths::{canonical, Manifests, Want};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

/// CP-4f: the package loader and emitted modules both check this against
/// the loaded runtime. The version history is in ref/compile/abi.ts.
pub const RUNTIME_ABI: u32 = 5;

type Rows = BTreeMap<String, String>;

/// The contract rows' version, in `.rx.json` as `rows`. 2: an export's row also holds the TypeScript declarations it
/// reaches (`.d.ts` beside the signature), so a used type's body or a component's props are part of what an importer
/// was built against (MO-9). 3 (2026-12-17): a target also lists, by specifier, the rows of each installed JS module's
/// declaration (`.d.rx`) its modules were checked against (`declarations`), so a dependency whose declaration now says
/// otherwise — a callback no longer called outside computations (`handler`), a fn no longer `pure`, an export gone —
/// makes the package stale, as a changed native signature does.
pub const CONTRACT_ROWS: u32 = 3;

/// One `.d.ts`, as its top-level statements by the name each declares (comments dropped, white space collapsed).
#[derive(Default)]
struct TsFile {
    decls: HashMap<String, Vec<String>>,
    exported: HashSet<String>,
    stars: Vec<String>,
}

fn ident(c: char) -> bool {
    c.is_alphanumeric() || matches!(c, '_' | '$')
}

/// The top-level statements of a declaration file. A statement ends at `;` outside brackets, or at a line end after a
/// closing `}` (an interface, a class, a namespace).
fn ts_statements(src: &str) -> Vec<String> {
    let cs: Vec<char> = src.chars().collect();
    let (mut out, mut cur, mut depth, mut i) = (vec![], String::new(), 0i32, 0);
    let end = |cur: &mut String, out: &mut Vec<String>| {
        let t = cur.split_whitespace().collect::<Vec<_>>().join(" ");
        if !t.is_empty() && t != ";" { out.push(t); }
        cur.clear();
    };
    while i < cs.len() {
        let c = cs[i];
        if c == '/' && cs.get(i + 1) == Some(&'/') {
            while i < cs.len() && cs[i] != '\n' { i += 1; }
            continue;
        }
        if c == '/' && cs.get(i + 1) == Some(&'*') {
            i += 2;
            while i < cs.len() && !(cs[i] == '*' && cs.get(i + 1) == Some(&'/')) { i += 1; }
            i += 2;
            cur.push(' ');
            continue;
        }
        if matches!(c, '"' | '\'' | '`') {
            cur.push(c);
            i += 1;
            while i < cs.len() && cs[i] != c {
                if cs[i] == '\\' && i + 1 < cs.len() { cur.push(cs[i]); i += 1; }
                cur.push(cs[i]);
                i += 1;
            }
            if i < cs.len() { cur.push(c); }
            i += 1;
            continue;
        }
        match c {
            '{' | '(' | '[' => depth += 1,
            '}' | ')' | ']' => depth -= 1,
            _ => {}
        }
        if depth <= 0 && c == ';' {
            cur.push(c);
            end(&mut cur, &mut out);
        } else if depth <= 0 && c == '\n' && cur.trim_end().ends_with('}') {
            end(&mut cur, &mut out);
        } else {
            cur.push(c);
        }
        i += 1;
    }
    end(&mut cur, &mut out);
    out
}

/// A statement as its row holds it: white space only where two words would otherwise run together, strings as written.
fn squeeze(s: &str) -> String {
    let cs: Vec<char> = s.chars().collect();
    let (mut out, mut i, mut quote) = (String::new(), 0, None::<char>);
    while i < cs.len() {
        let c = cs[i];
        if let Some(q) = quote {
            out.push(c);
            if c == '\\' && i + 1 < cs.len() { out.push(cs[i + 1]); i += 2; continue; }
            if c == q { quote = None; }
        } else if c.is_whitespace() {
            let next = cs[i..].iter().find(|c| !c.is_whitespace());
            if out.chars().last().is_some_and(ident) && next.is_some_and(|c| ident(*c)) { out.push(' '); }
            while i + 1 < cs.len() && cs[i + 1].is_whitespace() { i += 1; }
        } else {
            if matches!(c, '"' | '\'' | '`') { quote = Some(c); }
            out.push(c);
        }
        i += 1;
    }
    out
}

fn quoted(s: &str) -> Option<String> {
    let s = s.trim().trim_end_matches(';').trim();
    let q = s.chars().next().filter(|c| matches!(c, '"' | '\''))?;
    s.strip_prefix(q)?.strip_suffix(q).map(str::to_owned)
}

/// `{ A, type B as C }` as `(imported, local)` pairs.
fn name_list(s: &str) -> Vec<(String, String)> {
    s.split(',').filter_map(|x| {
        let x = x.trim();
        let x = x.strip_prefix("type ").unwrap_or(x).trim();
        if x.is_empty() { return None; }
        Some(match x.split_once(" as ") { Some((a, b)) => (a.trim().to_owned(), b.trim().to_owned()), None => (x.to_owned(), x.to_owned()) })
    }).collect()
}

impl TsFile {
    fn parse(src: &str) -> TsFile {
        let mut f = TsFile::default();
        for st in ts_statements(src) {
            let mut add = |name: &str, text: String, exported: bool| {
                if name.starts_with("__rx") { return; }
                if exported { f.exported.insert(name.to_owned()); }
                f.decls.entry(name.to_owned()).or_default().push(text);
            };
            if let Some(rest) = st.strip_prefix("import ") {
                let rest = rest.strip_prefix("type ").unwrap_or(rest);
                let Some((what, from)) = rest.rsplit_once(" from ") else { continue };
                let Some(spec) = quoted(from) else { continue };
                let (head, list) = match (what.find('{'), what.rfind('}')) { (Some(a), Some(b)) if a < b => (&what[..a], &what[a + 1..b]), _ => (what, "") };
                for (a, b) in name_list(list) { add(&b, format!("@import {spec}#{a}"), false); }
                for part in head.split(',').map(str::trim).filter(|p| !p.is_empty()) {
                    match part.strip_prefix("* as ") { Some(n) => add(n.trim(), format!("@import {spec}#*"), false), None => add(part, format!("@import {spec}#default"), false) }
                }
                continue;
            }
            let (exported, rest) = match st.strip_prefix("export ") { Some(r) => (true, r), None => (false, st.as_str()) };
            if exported {
                let r = rest.strip_prefix("type ").filter(|r| r.starts_with('{')).unwrap_or(rest);
                if let Some(r) = r.strip_prefix('{') {
                    let Some((list, tail)) = r.split_once('}') else { continue };
                    let spec = tail.trim().strip_prefix("from ").and_then(quoted);
                    for (a, b) in name_list(list) {
                        add(&b, match &spec { Some(s) => format!("@export {s}#{a}"), None => format!("@export {a}") }, true);
                    }
                    continue;
                }
                if let Some(r) = rest.strip_prefix("* ") {
                    let Some((what, from)) = r.rsplit_once("from ") else { continue };
                    let Some(spec) = quoted(from) else { continue };
                    match what.trim().strip_prefix("as ") { Some(n) => add(n.trim(), format!("@export {spec}#*"), true), None => f.stars.push(spec) }
                    continue;
                }
                if rest.starts_with("default ") || rest.starts_with("= ") { continue; }
            }
            let mut words = rest.split(' ').peekable();
            while let Some(w) = words.peek() {
                if matches!(*w, "declare" | "abstract" | "async") { words.next(); } else { break; }
            }
            let mut kw = words.next().unwrap_or("");
            if kw == "const" && words.peek() == Some(&"enum") { kw = words.next().unwrap(); }
            if !matches!(kw, "type" | "interface" | "function" | "const" | "let" | "var" | "class" | "enum" | "namespace" | "module") { continue; }
            let Some(name) = words.next().map(|w| w.split(|c: char| !ident(c)).next().unwrap_or("")) else { continue };
            if name.is_empty() { continue; }
            add(name, squeeze(&st), exported);
        }
        f
    }
}

/// What an importer of a native package depends on, export by export: its signature row, the `.d.ts` statements that
/// declare it, and the rows those name, followed through the package's own declaration files (a type, a context, an
/// error class, a re-export). Keys: an entry export's name, else `<file relative to the entry>#<name>`.
pub struct ContractRows<'r> {
    read: &'r dyn Fn(&str) -> Option<String>,
    sig: indexmap::IndexMap<String, String>,
    entry: String,
    files: std::cell::RefCell<HashMap<String, Option<std::rc::Rc<TsFile>>>>,
}

fn words(text: &str) -> impl Iterator<Item = &str> {
    text.split(|c: char| !ident(c)).filter(|w| !w.is_empty())
}

impl<'r> ContractRows<'r> {
    /// `signature` is the `.d.rx` text at `file`; its `.d.ts` is read beside it.
    pub fn new(file: &str, signature: &str, read: &'r dyn Fn(&str) -> Option<String>) -> Self {
        let entry = format!("{}.d.ts", file.strip_suffix(".d.rx").unwrap_or(file));
        ContractRows { read, sig: crate::signature::export_rows(signature), entry, files: Default::default() }
    }
    fn file(&self, path: &str) -> Option<std::rc::Rc<TsFile>> {
        if let Some(f) = self.files.borrow().get(path) { return f.clone(); }
        let f = (self.read)(path).map(|s| std::rc::Rc::new(TsFile::parse(&s)));
        self.files.borrow_mut().insert(path.to_owned(), f.clone());
        f
    }
    /// A relative specifier's declaration file, from the declaration file `from`.
    fn resolve(&self, from: &str, spec: &str) -> Option<String> {
        if !spec.starts_with("./") && !spec.starts_with("../") { return None; }
        let base = crate::paths::join_path(from, spec);
        let stem = [".d.ts", ".js", ".mjs", ".cjs", ".jsx", ".ts", ".rx"].iter().find_map(|x| base.strip_suffix(x)).unwrap_or(&base);
        [format!("{stem}.d.ts"), format!("{stem}/index.d.ts")].into_iter().find(|c| (self.read)(c).is_some())
    }
    fn key(&self, file: &str, name: &str) -> String {
        if file == self.entry && (self.sig.contains_key(name) || self.file(file).is_some_and(|f| f.exported.contains(name))) { return name.to_owned(); }
        let dir = self.entry.rsplit_once('/').map_or("", |(d, _)| d);
        let (mut a, b): (Vec<&str>, Vec<&str>) = (dir.split('/').collect(), file.split('/').collect());
        let common = a.iter().zip(&b).take_while(|(x, y)| x == y).count();
        a.drain(..common);
        let rel: Vec<&str> = a.iter().map(|_| "..").chain(b[common..].iter().copied()).collect();
        format!("{}#{name}", if file == self.entry { String::new() } else { rel.join("/") })
    }
    /// The statements that declare `name` in `file`, through `export *`.
    fn pieces(&self, file: &str, name: &str, seen: &mut HashSet<String>) -> Vec<(String, String)> {
        if !seen.insert(file.to_owned()) { return vec![]; }
        let Some(f) = self.file(file) else { return vec![] };
        if let Some(d) = f.decls.get(name) { return d.iter().map(|s| (file.to_owned(), s.clone())).collect(); }
        let mut out = vec![];
        for spec in &f.stars {
            match self.resolve(file, spec) {
                Some(next) => out.extend(self.pieces(&next, name, seen)),
                None => out.push((file.to_owned(), format!("@export * from {spec}"))),
            }
        }
        out
    }
    /// A key's text and the keys it names.
    pub fn row(&self, key: &str) -> Option<(String, Vec<String>)> {
        let (file, name, sig) = match key.split_once('#') {
            Some((rel, name)) => {
                let dir = self.entry.rsplit_once('/').map_or("", |(d, _)| d);
                let file = if rel.is_empty() { self.entry.clone() } else { crate::paths::join_path(&format!("{dir}/_"), rel) };
                (file, name, None)
            }
            None => (self.entry.clone(), key, self.sig.get(key)),
        };
        let pieces = self.pieces(&file, name, &mut HashSet::new());
        if sig.is_none() && pieces.is_empty() { return None; }
        let mut text = sig.cloned().unwrap_or_default();
        let mut next: Vec<String> = sig.map_or(vec![], |s| words(s).filter(|w| self.sig.contains_key(*w)).map(str::to_owned).collect());
        if !pieces.is_empty() {
            text.push_str("ts\n");
            for (from, st) in &pieces {
                text.push_str(st);
                text.push('\n');
                let f = self.file(from);
                if let Some(link) = st.strip_prefix("@import ").or_else(|| st.strip_prefix("@export ")) {
                    if let Some((spec, a)) = link.rsplit_once('#').filter(|_| !link.starts_with("* from ")) {
                        if let Some(target) = self.resolve(from, spec) { if a != "*" && a != "default" { next.push(self.key(&target, a)); } }
                        continue;
                    }
                }
                for w in words(st) {
                    if w != name && f.as_ref().is_some_and(|f| f.decls.contains_key(w)) { next.push(self.key(from, w)); }
                }
            }
        }
        Some((text, next))
    }
    /// The rows a package built against this one depends on, by name, closed over the rows they name.
    pub fn used(&self, names: &BTreeSet<String>) -> Rows {
        let mut todo: Vec<String> = names.iter().cloned().collect();
        let mut out = Rows::new();
        while let Some(key) = todo.pop() {
            if out.contains_key(&key) { continue; }
            let Some((text, next)) = self.row(&key) else { continue };
            out.insert(key, digest(&text));
            todo.extend(next.into_iter().filter(|k| !out.contains_key(k)));
        }
        out
    }
}

/// MO-9, contract rows 3 (2026-12-17): a JS module's declaration as a package was checked against, row by row: each
/// export's text up to the next row (comments dropped, white space collapsed as for a `.d.ts` statement), closed over
/// the declared names it mentions (a type its parameters name, a context in its `uses(…)`, an error in `rejects(…)`).
/// The JS behind it stays trusted (MO-8j, the contract's `trust`): what is checked is that the claims the package was
/// built on — `handler`, `pure`, `instantiates`, `cleanup`, a callback's type — are still the ones made for that JS.
pub struct DeclarationRows {
    rows: BTreeMap<String, String>,
}

impl DeclarationRows {
    /// `None` when the text is no declaration file.
    pub fn new(text: &str) -> Option<Self> {
        let (decls, starts, _) = crate::declare::parse_declaration_rows(text).ok()?;
        let lines: Vec<&str> = text.lines().collect();
        let mut rows: BTreeMap<String, String> = BTreeMap::new();
        for (i, d) in decls.iter().enumerate() {
            let from = starts[i].saturating_sub(1).min(lines.len());
            let to = starts.get(i + 1).map_or(lines.len(), |n| n.saturating_sub(1)).clamp(from, lines.len());
            let row = ts_statements(&lines[from..to].join("\n")).iter().map(|st| squeeze(st)).collect::<Vec<_>>().join("\n");
            let text = rows.entry(d.name().to_string()).or_default();
            if !text.is_empty() { text.push('\n'); }
            text.push_str(&row);
        }
        Some(DeclarationRows { rows })
    }
    fn row(&self, name: &str) -> Option<(&String, Vec<String>)> {
        let text = self.rows.get(name)?;
        Some((text, words(text).filter(|w| *w != name && self.rows.contains_key(*w)).map(str::to_owned).collect()))
    }
    /// The rows a package checked against this declaration depends on, by name, closed over the rows they name.
    pub fn used(&self, names: &BTreeSet<String>) -> Rows {
        let mut todo: Vec<String> = names.iter().cloned().collect();
        let mut out = Rows::new();
        while let Some(name) = todo.pop() {
            if out.contains_key(&name) { continue; }
            let Some((text, next)) = self.row(&name) else { continue };
            out.insert(name, digest(text));
            todo.extend(next.into_iter().filter(|k| !out.contains_key(k)));
        }
        out
    }
    pub fn digest(&self, name: &str) -> Option<String> {
        self.rows.get(name).map(|t| digest(t))
    }
}

pub fn digest(text: &str) -> String {
    format!("{:x}", Sha256::digest(text.as_bytes()))
}

// An entry can have checked away a failure by catching a class reached
// through a second import. Conversely, two imports of separate stores can
// become a feedback loop if an install merges them. Keep the partition of
// its dependency paths, never a build path, version or content hash.
fn installation(file: &str) -> &str {
    file.rsplit_once("/dist/").map_or(file, |(root, _)| root)
}
pub(crate) fn identities(deps: &[(String, Vec<String>)]) -> Vec<Vec<&[String]>> {
    // A single dependency has already checked its own paths, including
    // diamonds. Its contract is validated transitively at installation.
    if deps.first().is_none_or(|(_, first)| deps.iter().all(|(_, p)| p.first() == first.first())) { return vec![]; }
    let mut groups = HashMap::<_, BTreeSet<_>>::new();
    for (file, path) in deps {
        groups.entry(installation(file)).or_default().insert(path.as_slice());
    }
    let mut result: Vec<Vec<_>> = groups.into_values().map(|group| group.into_iter().collect()).collect();
    result.sort();
    result
}

#[derive(Deserialize)]
struct Contract {
    abi: u32,
    #[serde(default)]
    rows: u32,
    signature: String,
    browser: Target,
    server: Target,
    trust: Vec<String>,
}
#[derive(Deserialize)]
struct Target {
    files: Vec<String>,
    /// by specifier, the exports it was built against and the digest of each one's rows
    dependencies: BTreeMap<String, Rows>,
    /// contract rows 3: by specifier, the installed JS declarations it was checked against
    #[serde(default)]
    declarations: BTreeMap<String, Declared>,
    #[serde(default)]
    identities: Vec<Vec<Vec<String>>>,
}
#[derive(Deserialize)]
struct Declared {
    /// the names it imports, and the declared names they mention, with the digest of each one's row
    rows: Rows,
    /// a generated draft (MO-8l): an installation that has none of its own (no draft yet, nor a declaration) is not stale
    #[serde(default)]
    generated: bool,
}

#[derive(Default)]
pub struct Validated {
    pub(crate) manifests: Manifests,
    done: HashSet<String>,
    hashes: HashMap<String, String>,
    pub trust: BTreeSet<String>,
}

impl Validated {
    pub fn validate(&mut self, from: &str, spec: &str, read: &dyn Fn(&str) -> Option<String>, server: bool) -> Result<(), String> {
        let folder = if server { "server" } else { "browser" };
        let mut pending = vec![(from.to_owned(), spec.to_owned(), Rows::new())];
        while let Some((from, spec, expected)) = pending.pop() {
            let stale = |why: &str| format!("{from} imports {spec}: {why}. Rebuild the package and its dependents with rxc build --lib (dependencies first)");
            let file = self.manifests.resolve(&from, &spec, read, Want::Native, server)
                .filter(|s| s.ends_with(".d.rx")).ok_or_else(|| stale("missing native signature"))?;
            let file = canonical(&file, read);
            let (root, name) = file.rsplit_once("/dist/").ok_or_else(|| stale("missing native dist contract"))?;
            let stem = name.strip_suffix(".d.rx").ok_or_else(|| stale("invalid signature path"))?;
            let base = format!("{root}/dist/{folder}");
            let entry = format!("{stem}.js");
            let artifact = self.manifests.resolve(&from, &spec, read, Want::Artifact, server)
                .filter(|f| read(f).is_some()).ok_or_else(|| stale("missing target artifact"))?;
            if canonical(&artifact, read) != format!("{base}/{entry}") { return Err(stale("wrong target artifact")); }
            let signature = self.hashes.entry(file.clone()).or_insert_with(|| digest(&read(&file).unwrap_or_default())).clone();
            if !expected.is_empty() {
                let text = read(&file).unwrap_or_default();
                let rows = ContractRows::new(&file, &text, read);
                for (key, row) in &expected {
                    let now = rows.row(key).map(|(t, _)| digest(&t));
                    if now.as_ref() != Some(row) {
                        let name = key.rsplit_once('#').map_or(key.as_str(), |(_, n)| n);
                        return Err(stale(&format!("{} `{name}`, which it was built against", if now.is_some() || key.contains('#') { "its contract changed for" } else { "it no longer exports" })));
                    }
                }
            }
            if !self.done.insert(file.clone()) { continue; }
            let version = format!("rx-signature={}", crate::signature::VERSION);
            if !read(&file).unwrap_or_default().lines().next().is_some_and(|line| line.split_whitespace().any(|s| s == version)) {
                return Err(stale("missing or incompatible signature version"));
            }
            let metadata = format!("{root}/dist/{stem}.rx.json");
            let contract: Contract = read(&metadata).and_then(|s| serde_json::from_str(&s).ok())
                .ok_or_else(|| stale("missing or invalid native contract"))?;
            if contract.abi != RUNTIME_ABI || signature != contract.signature { return Err(stale("runtime ABI or signature mismatch")); }
            if contract.rows != CONTRACT_ROWS { return Err(stale("its contract was written by an earlier rxc, before the rows held the TypeScript declarations and its JS dependencies' declarations")); }
            let target = if server { contract.server } else { contract.browser };
            if !target.files.contains(&entry) { return Err(stale("unbound entry artifact")); }
            let stamp = format!("// rx-entry {folder} {signature}");
            if !read(&artifact).unwrap_or_default().lines().any(|s| s == stamp) {
                return Err(stale("target entry was built for a different signature or target"));
            }
            for name in target.files {
                if name.contains('\\') || name.split('/').any(|s| matches!(s, "" | "." | ".." | "node_modules")) {
                    return Err(stale("invalid artifact path"));
                }
                if read(&format!("{base}/{name}")).is_none() { return Err(stale(&format!("missing {folder}/{name}"))); }
            }
            // contract rows 3: each installed JS declaration it was checked against, found as its own modules would find it
            // now, says what it said then for every name it imports (and the declared names those mention)
            for (dep, declared) in &target.declarations {
                let Some(found) = self.manifests.js_declaration(&format!("{base}/{entry}"), dep, read, server) else {
                    if declared.generated { continue; }
                    return Err(stale(&format!("it was checked against a declaration of {dep} that is no longer installed")));
                };
                let rows = DeclarationRows::new(&read(&found).unwrap_or_default())
                    .ok_or_else(|| stale(&format!("the declaration of {dep} it was checked against no longer reads as one")))?;
                for (name, row) in &declared.rows {
                    let now = rows.digest(name);
                    if now.as_ref() != Some(row) {
                        return Err(stale(&format!("the declaration of {dep} {} `{name}`, which it was checked against", if now.is_some() { "changed for" } else { "no longer declares" })));
                    }
                }
            }
            let mut installs = HashMap::new();
            for group in &target.identities {
                let Some(first) = group.first() else { return Err(stale("invalid dependency paths")); };
                for path in group {
                    if path.is_empty() { return Err(stale("invalid dependency path")); }
                    let target = crate::signature::resolve_link(&file, path, read, server)
                        .map_err(|name| stale(&format!("missing dependency {name}")))?;
                    let key = installation(&target);
                    if let Some(other) = installs.insert(key.to_owned(), first) {
                        if other != first {
                            return Err(stale(&format!("{} and {} now resolve to one installation", other.join(" → "), path.join(" → "))));
                        }
                    } else if path != first {
                        return Err(stale(&format!("{} and {} now resolve to different installations", first.join(" → "), path.join(" → "))));
                    }
                }
            }
            self.trust.extend(contract.trust.into_iter().map(|js| format!("{spec} → {js}")));
            for (dep, rows) in target.dependencies { pending.push((format!("{base}/{entry}"), dep, rows)); }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn rows(files: &[(&str, &str)], names: &[&str]) -> Rows {
        let files: HashMap<String, String> = files.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect();
        let read = move |p: &str| files.get(p).cloned();
        let sig = read("/p/dist/index.d.rx").unwrap_or_default();
        let r = ContractRows::new("/p/dist/index.d.rx", &sig, &read);
        r.used(&names.iter().map(|s| s.to_string()).collect())
    }
    const SIG: &str = "// x rx-signature=15\nexport type Opts\nexport pure fn f(o: Opts)\nexport component Card(props: { title })\n";
    #[test]
    fn declarations_are_part_of_a_used_row() {
        let base = "/** doc */\nexport type Opts = {\n    a: number;\n};\nexport declare function f(o: Opts): number;\nexport declare function Card(props: { title: string }): Element;\nexport type Unused = { z: number };\ndeclare const __rx_module: (rt: unknown) => { readonly \"f\": number };\nexport default __rx_module;\n";
        let a = rows(&[("/p/dist/index.d.rx", SIG), ("/p/dist/index.d.ts", base)], &["f", "Card"]);
        assert_eq!(a.keys().cloned().collect::<Vec<_>>(), ["Card", "Opts", "f"]);
        // comments, white space and unused declarations are not part of it
        let same = base.replace("/** doc */\n", "// other\n").replace("    a: number;\n", "a: number;").replace("z: number", "z: string");
        assert_eq!(a, rows(&[("/p/dist/index.d.rx", SIG), ("/p/dist/index.d.ts", &same)], &["f", "Card"]));
        // a used type's body, a component's props
        for changed in [base.replace("a: number;", "a: number;\n    b: number;"), base.replace("title: string", "title: string; tone: string")] {
            assert_ne!(a, rows(&[("/p/dist/index.d.rx", SIG), ("/p/dist/index.d.ts", &changed)], &["f", "Card"]));
        }
    }
    #[test]
    fn relative_declaration_files_are_followed() {
        let sig = "// x rx-signature=15\nexport pure fn f(o: Opts)\n";
        let index = "export { f } from \"./f.js\";\nexport * from \"./more.js\";\n";
        let f = |body: &str| format!("import type {{ Opts }} from \"./types.js\";\nexport declare function f(o: Opts): number;\n// {body}\n");
        let files = |t: &str, more: &str| vec![("/p/dist/index.d.rx".to_string(), sig.to_string()), ("/p/dist/index.d.ts".into(), index.into()), ("/p/dist/f.d.ts".into(), f("x")),
            ("/p/dist/types.d.ts".into(), format!("export type Opts = {{ {t} }};\n")), ("/p/dist/more.d.ts".into(), more.to_string())];
        let go = |t: &str, more: &str, names: &[&str]| { let fs = files(t, more); let v: Vec<(&str, &str)> = fs.iter().map(|(a, b)| (a.as_str(), b.as_str())).collect(); rows(&v, names) };
        let a = go("a: number", "export declare const g: number;\n", &["f"]);
        assert!(a.contains_key("f") && a.contains_key("types.d.ts#Opts"), "{a:?}");
        assert_ne!(a, go("a: number; b: number", "export declare const g: number;\n", &["f"]));
        assert_eq!(a, go("a: number", "export declare const g: string;\n", &["f"]));
        // through `export *`
        assert_ne!(go("a: number", "export declare const g: number;\n", &["g"]), go("a: number", "export declare const g: string;\n", &["g"]));
    }
    #[test]
    fn a_js_declaration_is_compared_row_by_row() {
        let base = "// a JS package's declaration\nexport type Job = handler () => void\nexport pure fn later(f: Job): () => void instantiates\nexport fn now(f: () => void): void\nexport fn unused(): number\n";
        let used = |text: &str| DeclarationRows::new(text).unwrap().used(&BTreeSet::from(["later".to_string()]));
        let a = used(base);
        assert_eq!(a.keys().cloned().collect::<Vec<_>>(), ["Job", "later"], "a used row closes over the declared names it mentions");
        // comments, white space, an unused row, a new row and the order of rows are not part of it
        for same in [base.replace("// a JS", "/* other */ // a JS"), base.replace("pure fn later", "pure  fn\n  later"), base.replace("unused(): number", "unused(): string"),
            format!("{base}export fn more(): number\n"), base.replace("export fn now(f: () => void): void\n", "").replace("export type Job", "export fn now(f: () => void): void\nexport type Job")] {
            assert_eq!(a, used(&same), "{same}");
        }
        // when the callback is called (`handler`), through the type a row names, purity, the callback's type, the export itself
        for changed in [base.replace("type Job = handler", "type Job ="), base.replace("export pure fn later", "export fn later"),
            base.replace("later(f: Job)", "later(f: any)"), base.replace("): () => void instantiates", "): () => void")] {
            assert_ne!(a, used(&changed), "{changed}");
        }
        let gone = DeclarationRows::new(&base.replace("export pure fn later(f: Job): () => void instantiates\n", "")).unwrap();
        assert_eq!(gone.digest("later"), None);
        assert!(DeclarationRows::new("export fn broken(").is_none());
    }
    #[test]
    fn an_installed_js_declaration_keeps_its_dependents_valid_only_while_it_says_the_same() {
        // a native package `lib` (one entry, both targets) built against `jsleaf`'s shipped declaration
        let decl = "export pure fn later(f: handler () => void): () => void instantiates\nexport fn unused(): number\n";
        let sig = format!("// lib rx-signature={}\nexport pure fn tick()\n", crate::signature::VERSION);
        let rows = DeclarationRows::new(decl).unwrap().used(&BTreeSet::from(["later".to_string()]));
        let contract = |declarations: serde_json::Value| {
            let target = serde_json::json!({ "files": ["index.js"], "dependencies": {}, "declarations": declarations });
            serde_json::json!({ "abi": RUNTIME_ABI, "rows": CONTRACT_ROWS, "signature": digest(&sig), "trust": ["jsleaf"], "browser": target, "server": target }).to_string()
        };
        let install = |leaf: Option<&str>, shared: Option<&str>, draft: Option<&str>, declarations: serde_json::Value| {
            let mut files: HashMap<String, String> = HashMap::new();
            files.insert("/app/node_modules/lib/package.json".into(), r#"{"name":"lib","exports":{".":{"reactivescript":"./dist/index.d.rx","browser":"./dist/browser/index.js","node":"./dist/server/index.js","default":"./dist/browser/index.js"}}}"#.into());
            files.insert("/app/node_modules/lib/dist/index.d.rx".into(), sig.clone());
            files.insert("/app/node_modules/lib/dist/index.rx.json".into(), contract(declarations));
            for t in ["browser", "server"] { files.insert(format!("/app/node_modules/lib/dist/{t}/index.js"), format!("// rx-entry {t} {}\n", digest(&sig))); }
            files.insert("/app/node_modules/jsleaf/package.json".into(), r#"{"name":"jsleaf","main":"index.js"}"#.into());
            files.insert("/app/node_modules/jsleaf/index.js".into(), "export const later = f => () => f();".into());
            if let Some(d) = leaf { files.insert("/app/node_modules/jsleaf/index.d.rx".into(), d.into()); }
            if let Some(d) = shared { files.insert("/app/node_modules/@rx-types/jsleaf/index.d.rx".into(), d.into()); }
            if let Some(d) = draft { files.insert("/app/node_modules/.rx-types/jsleaf.d.rx".into(), d.into()); }
            move |p: &str| files.get(p).cloned()
        };
        let check = |read: &dyn Fn(&str) -> Option<String>| Validated::default().validate("/app/main.rx", "lib", read, false);
        let shipped = serde_json::json!({ "jsleaf": { "rows": rows } });
        let drafted = serde_json::json!({ "jsleaf": { "rows": rows, "generated": true } });
        assert_eq!(check(&install(Some(decl), None, None, shipped.clone())), Ok(()));
        assert_eq!(check(&install(Some(&format!("// note\n{}", decl.replace("unused(): number", "unused(): string"))), None, None, shipped.clone())), Ok(()));
        assert_eq!(check(&install(None, Some(decl), None, shipped.clone())), Ok(()), "the same rows from a shared @rx-types package");
        let err = check(&install(Some(&decl.replace("handler ", "")), None, None, shipped.clone())).unwrap_err();
        assert!(err.contains("the declaration of jsleaf changed for `later`, which it was checked against"), "{err}");
        let err = check(&install(Some("export fn unused(): number\n"), None, None, shipped.clone())).unwrap_err();
        assert!(err.contains("no longer declares `later`"), "{err}");
        let err = check(&install(None, None, None, shipped.clone())).unwrap_err();
        assert!(err.contains("a declaration of jsleaf that is no longer installed"), "{err}");
        // a generated draft: compared where the installation has a declaration; none (not drafted yet) is not stale
        assert_eq!(check(&install(None, None, None, drafted.clone())), Ok(()));
        assert!(check(&install(None, None, Some(&decl.replace("handler ", "")), drafted.clone())).is_err());
        assert_eq!(check(&install(None, None, Some(&format!("//@ generated jsleaf@1.0.0 (MO-8l, draft 9, types 0)\n{decl}")), drafted)), Ok(()));
        // a contract of rows 2 (before `declarations`) is stale
        let read = install(Some(decl), None, None, shipped);
        let old = |p: &str| if p.ends_with("lib/dist/index.rx.json") { read(p).map(|s| s.replace(&format!("\"rows\":{CONTRACT_ROWS}"), "\"rows\":2")) } else { read(p) };
        assert!(check(&old).unwrap_err().contains("earlier rxc"));
    }
}
