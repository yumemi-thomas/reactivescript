//! 09-modules: a program is a set of `.rx` modules (`ref/src/modules.ts`). The loader resolves each `.rx` import to a path,
//! parses every module once, and orders them dependencies first (MO-1). A cycle is refused (MO-5).

use crate::ast::{Decl, Program};
use crate::check::Diagnostic;
use crate::parse::{parse_declarations, parse_program, JsDecl, ParseError};
use crate::signature::{parse_signature, ModSig};
use indexmap::IndexMap;
use std::collections::HashMap;

pub struct ModuleSet {
    pub entry: String,
    pub programs: HashMap<String, Program>,
    pub order: Vec<String>,
    pub diags: Vec<Diagnostic>,
    /// MO-8, by `.d.rx` path
    pub declarations: IndexMap<String, Vec<JsDecl>>,
    /// MO-8, TY-6: each declaration the program consumed, with the module that imported it and the import's own text:
    /// what a version pin, strict mode and the boundary check apply to, resolved as the importer resolves it
    pub declaration_uses: Vec<DeclarationUse>,
    /// SV-5a: each declaration's identity, the same in every checkout and on every machine (`package_relative`): after
    /// the nearest named package's name (`shop/src/err.d.rx`), else its path below the project root (`err.d.rx`)
    pub declaration_ids: HashMap<String, String>,
    /// MO-9, by `.rx` path
    pub signatures: IndexMap<String, ModSig>,
    /// each program's text, which its spans index
    pub sources: HashMap<String, String>,
    /// an editor's load (CP-8e): what the parse recovered from, each with its file
    pub parse_errors: Vec<ParseError>,
}

impl ModuleSet {
    /// The entry finishes the first value DFS. Later roots are checked only for type dependencies.
    pub fn runtime_order(&self) -> &[String] {
        let end = self.order.iter().position(|p| p == &self.entry).map_or(0, |i| i + 1);
        &self.order[..end]
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DeclarationUse {
    /// the `.d.rx`
    pub declaration: String,
    /// the `.rx` module whose import it declares
    pub importer: String,
    /// the import's text, `./sub/lib.js` or `@scope/pkg/sub`
    pub spec: String,
}

pub fn is_rx(from: &str) -> bool {
    from.ends_with(".rx")
}

/// POSIX-style join and normalisation, for module keys (no file system involved).
pub fn join_path(from_file: &str, rel: &str) -> String {
    let segs: Vec<&str> = from_file.split('/').collect();
    let base = &segs[..segs.len() - 1];
    let mut parts: Vec<String> = if rel.starts_with('/') { vec![] } else { base.iter().map(|s| s.to_string()).collect() };
    for seg in rel.split('/') {
        if seg.is_empty() || seg == "." {
            continue;
        }
        if seg == ".." {
            if !parts.is_empty() && parts.last().unwrap() != ".." {
                parts.pop();
            } else {
                parts.push("..".into());
            }
        } else {
            parts.push(seg.into());
        }
    }
    format!("{}{}", if rel.starts_with('/') { "/" } else { "" }, parts.join("/"))
}

#[derive(PartialEq, Clone, Copy)]
enum State {
    Busy,
    Done,
}

type Recover<'a> = &'a dyn Fn(&str, &str) -> (Program, Vec<ParseError>);

struct Loader<'r> {
    read: &'r dyn Fn(&str) -> Option<String>,
    programs: HashMap<String, Program>,
    order: Vec<String>,
    diags: Vec<Diagnostic>,
    declarations: IndexMap<String, Vec<JsDecl>>,
    declaration_uses: Vec<DeclarationUse>,
    declaration_ids: HashMap<String, String>,
    /// SV-5a: each declared error class's wire id (`id#Name`), and the declaration it is
    wire_ids: HashMap<String, String>,
    signatures: IndexMap<String, ModSig>,
    sources: HashMap<String, String>,
    type_deps: Vec<String>,
    state: HashMap<String, State>,
    server: bool,
    recover: Option<Recover<'r>>,
    parse_errors: Vec<ParseError>,
}

/// MO-10c: the file a package import resolves to, as a bundler finds it — `node_modules` up from the importer, the
/// package's `exports` (a subpath, then the first of its conditions that a Solid build sets, in the package's order; `*`
/// patterns), else `module` or `main`. Its declaration is beside it: the same name, `.d.rx`.
pub fn package_declaration(from_file: &str, spec: &str, read: &dyn Fn(&str) -> Option<String>) -> Option<String> {
    package_target(from_file, spec, read, false, false)
}

pub(crate) fn package_target(from_file: &str, spec: &str, read: &dyn Fn(&str) -> Option<String>, native: bool, server: bool) -> Option<String> {
    use serde_json::Value;
    let seg: Vec<&str> = spec.split('/').collect();
    let n = if spec.starts_with('@') { 2 } else { 1 };
    if seg.len() < n || seg.iter().any(|x| matches!(*x, "" | "." | "..") || x.contains('\\')) {
        return None;
    }
    let pkg = seg[..n].join("/");
    let sub = if seg.len() > n { format!("./{}", seg[n..].join("/")) } else { ".".to_string() };
    let all: Vec<&str> = from_file.split('/').collect();
    let dirs = &all[..all.len() - 1];
    let min = if from_file.starts_with('/') { 1 } else { 0 };
    fn pick_target(t: &Value, native: bool, server: bool) -> Option<String> {
        match t {
            Value::String(s) if !native => Some(s.clone()),
            Value::Array(xs) => xs.iter().find_map(|v| pick_target(v, native, server)),
            Value::Object(m) => {
                if native {
                    if let Some(v) = m.get("reactivescript") { return pick_target(v, false, server); }
                }
                let platform = if server { "node" } else { "browser" };
                m.iter().filter(|(k, _)| matches!(k.as_str(), "solid" | "import" | "default") || *k == platform)
                    .find_map(|(_, v)| pick_target(v, native, server))
            }
            _ => None,
        }
    }
    let pick = |t: &Value| pick_target(t, native, server);
    let mut i = dirs.len() as i64;
    while i >= min {
        let mut parts: Vec<&str> = dirs[..i as usize].to_vec();
        parts.push("node_modules");
        parts.push(&pkg);
        let root = parts.join("/");
        i -= 1;
        let Some(pj) = read(&format!("{root}/package.json")) else { continue };
        let Ok(json) = serde_json::from_str::<Value>(&pj) else { return None };
        let exports = json.get("exports");
        fn advertised(v: &Value) -> bool {
            match v {
                Value::Object(m) => m.contains_key("reactivescript") || m.values().any(advertised),
                Value::Array(xs) => xs.iter().any(advertised),
                _ => false,
            }
        }
        if native && !exports.is_some_and(advertised) { return None; }
        let target: Option<String> = match exports {
            Some(ex) => {
                let map = match ex {
                    Value::Object(m) if m.keys().any(|k| k.starts_with('.')) => Some(m),
                    _ => None,
                };
                match map {
                    None => (sub == ".").then(|| pick(ex)).flatten(),
                    Some(m) => match m.get(&sub) {
                        Some(v) => pick(v),
                        // Node's PATTERN_KEY_COMPARE: the longest part before `*` wins, then the longest key
                        None => {
                            let mut best: Option<(&String, usize)> = None;
                            for k in m.keys() {
                                let Some(star) = k.find('*') else { continue };
                                if k.rfind('*') != Some(star) {
                                    continue;
                                }
                                let (pre, post) = (&k[..star], &k[star + 1..]);
                                if sub.starts_with(pre) && sub.ends_with(post) && sub.len() >= k.len() && best.is_none_or(|(b, bs)| star > bs || (star == bs && k.len() > b.len())) {
                                    best = Some((k, star));
                                }
                            }
                            best.and_then(|(k, star)| {
                                let post = k.len() - star - 1;
                                pick(&m[k]).map(|t| t.replace('*', &sub[star..sub.len() - post]))
                            })
                        }
                    },
                }
            }
            None => {
                if sub == "." {
                    Some(json.get("module").and_then(|v| v.as_str()).or_else(|| json.get("main").and_then(|v| v.as_str())).unwrap_or("./index.js").to_string())
                } else {
                    Some(sub.clone())
                }
            }
        };
        // A private subpath must never silently become untyped JS.
        if native {
            let Some(t) = target.filter(|t| t.starts_with("./") && t.ends_with(".rx") &&
                !t[2..].split('/').any(|s| matches!(s, "" | "." | ".." | "node_modules") || s.contains('\\'))) else { return Some(String::new()) };
            return Some(join_path(&format!("{root}/package.json"), &t));
        }
        let target = target?;
        let file = join_path(&format!("{root}/package.json"), &target);
        let stem = PKG_EXT.replace(&file, "").to_string();
        return Some(stem + ".d.rx");
    }
    None
}
/// Native packages select their own public interface first. For JS packages,
/// MO-8k: where a package import's declaration is found, first match wins: the project's `rx-types/<spec>.d.rx` (in the
/// importer's directory or one above it), the package's own beside the file it resolves to (MO-10c), a shared
/// `node_modules/@rx-types/<scope>__<name>/<subpath or index>.d.rx`, then a generated `node_modules/.rx-types/<spec>.d.rx`
/// (MO-8l). `None` when none exists.
pub fn declaration_for(from_file: &str, spec: &str, read: &dyn Fn(&str) -> Option<String>) -> Option<String> {
    package_target(from_file, spec, read, true, false).filter(|s| !s.is_empty())
        .or_else(|| js_declaration(from_file, spec, read, false))
}
fn js_declaration(from_file: &str, spec: &str, read: &dyn Fn(&str) -> Option<String>, server: bool) -> Option<String> {
    let seg: Vec<&str> = spec.split('/').collect();
    let n = if spec.starts_with('@') { 2 } else { 1 };
    if seg.len() < n || seg.iter().any(|x| x.is_empty() || *x == "." || *x == "..") {
        return None;
    }
    let all: Vec<&str> = from_file.split('/').collect();
    let dirs = &all[..all.len() - 1];
    let lo = if from_file.starts_with('/') { 1 } else { 0 };
    let up = |rel: &str| -> Option<String> {
        let mut i = dirs.len() as i64;
        while i >= lo {
            let mut parts: Vec<&str> = dirs[..i as usize].to_vec();
            parts.push(rel);
            let f = parts.join("/");
            if read(&f).is_some() {
                return Some(f);
            }
            i -= 1;
        }
        None
    };
    let shared = seg[..n].join("/").trim_start_matches('@').replacen('/', "__", 1);
    let sub = if seg.len() > n { seg[n..].join("/") } else { "index".to_string() };
    up(&format!("rx-types/{spec}.d.rx"))
        .or_else(|| package_target(from_file, spec, read, false, server).filter(|f| read(f).is_some()))
        .or_else(|| up(&format!("node_modules/@rx-types/{shared}/{sub}.d.rx")))
        .or_else(|| up(&format!("node_modules/.rx-types/{spec}.d.rx")))
}
/// SV-5a (ruled 2026-11-22): what a declared error class is identified by. It is read from the declaration's own place
/// and nothing else — not the entry, not the checkout — so a server and a client name it alike whatever each was built
/// from, wherever. First match wins:
/// 1. the nearest folder above `file` whose package.json has a name: that name, then the path below it
///    (`shop/src/err.d.rx`); a package.json with no name (a `{"type":"module"}` scope) is passed over;
/// 2. the nearest folder above `file` with a package.json: the path below it (`err.d.rx`, `lib/err.d.rx`);
/// 3. with none above: the file's own name.
///
/// A folder's own name, or any folder above the package, is never part of it, so it holds no machine path. An unnamed
/// package has nothing to tell its classes from another unnamed one's: two declarations that would name a class alike
/// in one program are refused where they are loaded (`Loader::visit`), not told apart by where the build started.
pub fn package_relative(file: &str, read: &dyn Fn(&str) -> Option<String>) -> String {
    let pj = |dir: &str| if dir.is_empty() { "package.json".to_string() } else { format!("{dir}/package.json") };
    // the folders above the file, nearest first, with whether each has a package.json and its name
    let segs: Vec<&str> = file.split('/').collect();
    let lo = if file.starts_with('/') { 1 } else { 0 };
    let mut mine: Vec<(String, Option<Option<String>>)> = vec![];
    let mut i = segs.len() as i64 - 1;
    while i >= lo {
        let dir = segs[..i as usize].join("/");
        let found = read(&pj(&dir)).map(|text| serde_json::from_str::<serde_json::Value>(&text).ok().and_then(|v| v.get("name").and_then(|n| n.as_str()).map(str::to_string)).filter(|n| !n.is_empty()));
        mine.push((dir, found));
        i -= 1;
    }
    let below = |dir: &str| -> Option<String> {
        if dir.is_empty() {
            return (!file.starts_with('/')).then(|| file.to_string());
        }
        file.strip_prefix(dir).and_then(|r| r.strip_prefix('/')).map(str::to_string)
    };
    if let Some((dir, Some(Some(name)))) = mine.iter().find(|(_, f)| matches!(f, Some(Some(_)))) {
        if let Some(r) = below(dir) {
            return format!("{name}/{r}");
        }
    }
    if let Some(r) = mine.iter().find(|(_, f)| f.is_some()).and_then(|(d, _)| below(d)) {
        return r;
    }
    file.rsplit('/').next().unwrap_or(file).to_string()
}
static PKG_EXT: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| regex::Regex::new(r"\.(m?js|cjs|jsx|ts|tsx)$").unwrap());

/// MO-8 (revised 2026-11-22): the `.d.rx` that declares a relative JS import, first that exists wins: `./x.js` and
/// `./x.ts` by `x.d.rx`; every other JS or TypeScript module — `./x.mjs`, `./x.cjs`, `./x.jsx`, `./x.tsx`, `./x.mts`,
/// `./x.cts` — by the file's whole name, `x.tsx.d.rx`, then by `x.d.rx`; anything else by its name and `.d.rx`. The
/// tooling (rx-tsc's declarations, the boundary check, verify: `beside.js`) reads the same names in the same order.
/// When none exists, the last.
pub fn beside_declaration(importer: &str, from: &str, read: &dyn Fn(&str) -> Option<String>) -> String {
    let names = declaration_names(from);
    let paths: Vec<String> = names.iter().map(|n| join_path(importer, n)).collect();
    paths.iter().find(|p| read(p).is_some()).cloned().unwrap_or_else(|| paths.last().unwrap().clone())
}
pub fn declaration_names(from: &str) -> Vec<String> {
    for ext in [".mjs", ".cjs", ".jsx", ".tsx", ".mts", ".cts"] {
        if let Some(s) = from.strip_suffix(ext) {
            return vec![format!("{from}.d.rx"), format!("{s}.d.rx")];
        }
    }
    for ext in [".js", ".ts"] {
        if let Some(s) = from.strip_suffix(ext) {
            return vec![format!("{s}.d.rx")];
        }
    }
    vec![format!("{from}.d.rx")]
}

pub(crate) fn canonical(path: &str, read: &dyn Fn(&str) -> Option<String>) -> String {
    #[cfg(target_arch = "wasm32")]
    let real = read(&format!("\0realpath:{path}"));
    #[cfg(not(target_arch = "wasm32"))]
    let real = std::fs::canonicalize(path).ok().map(|p| p.to_string_lossy().replace('\\', "/"));
    // A virtual project may use the same path as a disk file without sharing its symlinks.
    real.filter(|p| p == path || read(p).is_some()).unwrap_or_else(|| path.into())
}

impl Loader<'_> {
    fn visit(&mut self, path: &str, stack: &[String]) -> Result<(), ParseError> {
        if self.state.get(path) == Some(&State::Done) {
            return Ok(());
        }
        let Some(src) = (self.read)(path) else { return Ok(()) };
        let mut p = if let Some(parse) = self.recover {
            let (p, errs) = parse(path, &src);
            self.parse_errors.extend(errs.into_iter().map(|e| ParseError(e.0, e.1, Some(path.to_string()), e.3)));
            p
        } else {
            parse_program(&src).map_err(|e| ParseError(format!("{}: {}", path, e.0), e.1, Some(path.to_string()), e.3))?
        };
        self.state.insert(path.to_string(), State::Busy);
        for d in p.decls.iter_mut() {
            let Decl::Import { names, reexport, type_only, from, line, resolved, declared, declared_errors, declared_error_fields, declared_pure, declared_side, .. } = d else { continue };
            if !names.is_empty() && matches!(from.split('/').next(), Some("." | "..")) {
                let base = from.trim_end_matches('/');
                let leaf = base.rsplit('/').next().unwrap();
                let candidates = if matches!(leaf, "." | "..") || base != from {
                    vec![format!("{base}/index")]
                } else if leaf.contains('.') { vec![] } else { vec![base.to_string(), format!("{base}/index")] };
                for candidate in candidates {
                    let key = join_path(path, &candidate);
                    if (self.read)(&format!("{key}.rx")).is_some() || (self.read)(&format!("{key}.d.rx")).is_some_and(|s| s.lines().next().is_some_and(|l| l.contains("signature (09-modules MO-3)"))) {
                        *from = format!("{candidate}.rx");
                        break;
                    }
                }
            }
            let bare = !from.starts_with('.') && !from.starts_with('/');
            let native = if bare { package_target(path, from, self.read, true, self.server) } else { None };
            let mut source = None;
            if let Some(file) = native {
                let Some(text) = (!file.is_empty()).then(|| (self.read)(&file)).flatten() else {
                    self.diags.push(Diagnostic { code: "MODULE_NOT_FOUND".into(), rule: "MO-6".into(), file: Some(path.into()), line: *line as i64, msg: format!("no ReactiveScript export {from} for this target") });
                    continue;
                };
                let file = canonical(&file, self.read);
                if let Some(stem) = file.strip_suffix(".d.rx") {
                    let key = format!("{stem}.rx");
                    if !self.signatures.contains_key(&key) {
                        let sig = crate::signature::parse_package_signature(&text, &key, self.read, self.server)
                            .map_err(|e| ParseError(e.0, None, Some(file.clone()), "PARSE"))?;
                        self.signatures.insert(key.clone(), sig);
                    }
                    *resolved = Some(key);
                    continue;
                }
                source = Some(file);
            }
            if *reexport && !*type_only && source.is_none() && !is_rx(from) {
                self.diags.push(Diagnostic { code: "MODULE_NOT_FOUND".into(), rule: "MO-6".into(), file: Some(path.into()), line: *line as i64, msg: format!("a re-export requires an .rx module: {from}") });
                continue;
            }
            // MO-10c: a package's declaration, beside the file it resolves to
            let pkg_dts = if source.is_none() && !is_rx(from) && bare { js_declaration(path, from, self.read, self.server) } else { None };
            if !is_rx(from) && (from.starts_with('.') || pkg_dts.is_some()) {
                // MO-8: a JS module with a declaration file beside it
                let dts = pkg_dts.unwrap_or_else(|| beside_declaration(path, from, &*self.read));
                if !self.declarations.contains_key(&dts) {
                    if let Some(src) = (self.read)(&dts) {
                        let ds = parse_declarations(&src).map_err(|e| ParseError(format!("{}: {}", dts, e.0), e.1, Some(dts.clone()), e.3))?;
                        // SV-5a: the declaration's identity; two that would name an error class alike are not told apart
                        let id = package_relative(&dts, &*self.read);
                        if from.starts_with('.') {
                            for x in &ds {
                                let JsDecl::Error { name, .. } = x else { continue };
                                let key = format!("{id}#{name}");
                                if let Some(other) = self.wire_ids.get(&key) {
                                    return Err(ParseError(format!("{dts}: the error class {name} would be sent to the client as \"{key}\", and so would the one {other} declares: neither is in a package with a name, so nothing tells them apart — give the package.json above one of them a \"name\" (SV-5a)"), None, Some(dts.clone()), "DUPLICATE_WIRE_ID"));
                                }
                                self.wire_ids.insert(key, dts.clone());
                            }
                        }
                        self.declarations.insert(dts.clone(), ds);
                        self.declaration_ids.insert(dts.clone(), id);
                    }
                }
                if let Some(ds) = self.declarations.get(&dts) {
                    if *type_only {
                        for n in names.iter() {
                            if !ds.iter().any(|x| matches!(x, JsDecl::Type { name, .. } if name == &n.name)) {
                                self.diags.push(Diagnostic { code: "NOT_EXPORTED".into(), rule: "MO-6".into(), file: Some(path.into()), line: *line as i64, msg: format!("{from} does not export type {}", n.name) });
                            }
                        }
                    }
                    let u = DeclarationUse { declaration: dts.clone(), importer: path.to_string(), spec: from.clone() };
                    if !self.declaration_uses.contains(&u) {
                        self.declaration_uses.push(u);
                    }
                    *declared = Some(dts.clone());
                    *declared_errors = Some(ds.iter().filter_map(|x| if let JsDecl::Error { name, .. } = x { Some(name.clone()) } else { None }).collect());
                    let ef: Vec<(String, Vec<String>)> = ds.iter().filter_map(|x| if let JsDecl::Error { name, fields, .. } = x { (!fields.is_empty()).then(|| (name.clone(), fields.clone())) } else { None }).collect();
                    if !ef.is_empty() {
                        *declared_error_fields = Some(ef);
                    }
                    *declared_pure = Some(ds.iter().filter_map(|x| if let JsDecl::Fn { name, pure: true, .. } = x { Some(name.clone()) } else { None }).collect());
                    *declared_side = Some(ds.iter().filter_map(|x| if let JsDecl::Fn { name, side: Some(s), .. } = x { Some((name.clone(), *s)) } else { None }).collect());
                }
                continue;
            }
            if source.is_none() && !is_rx(from) {
                continue;
            }
            let to = source.unwrap_or_else(|| join_path(path, from));
            *resolved = Some(to.clone());
            if !*type_only && self.state.get(&to) == Some(&State::Busy) {
                let mut chain: Vec<String> = stack.to_vec();
                chain.push(path.to_string());
                let at = stack.iter().position(|s| *s == to).unwrap_or(0);
                let mut cyc: Vec<String> = chain[at..].to_vec();
                cyc.push(to.clone());
                self.diags.push(Diagnostic {
                    code: "MODULE_CYCLE".into(),
                    rule: "MO-5".into(),
                    line: *line as i64,
                    file: Some(path.to_string()),
                    msg: format!("{}: modules may not import each other in a cycle (signatures are computed dependencies first)", cyc.join(" → ")),
                });
                continue;
            }
            if self.state.get(&to) != Some(&State::Done) && !self.signatures.contains_key(&to) && (self.read)(&to).is_none() {
                // MO-9: no body — its signature, read in place
                let dts = to.strip_suffix(".rx").map(|s| format!("{}.d.rx", s)).unwrap_or_else(|| to.clone());
                if let Some(sig) = (self.read)(&dts) {
                    let s = parse_signature(&sig, &to).map_err(|e| ParseError(e.0, None, Some(dts.clone()), "PARSE"))?;
                    self.signatures.insert(to.clone(), s);
                    continue;
                }
            }
            if self.signatures.contains_key(&to) {
                continue;
            }
            if self.state.get(&to) != Some(&State::Done) && (self.read)(&to).is_none() {
                self.diags.push(Diagnostic { code: "MODULE_NOT_FOUND".into(), rule: "MO-6".into(), line: *line as i64, file: Some(path.to_string()), msg: format!("no module {} (from {})", from, path) });
                continue;
            }
            if *type_only { self.type_deps.push(to); continue; }
            let mut st = stack.to_vec();
            st.push(path.to_string());
            self.visit(&to, &st)?;
        }
        self.programs.insert(path.to_string(), p);
        self.sources.insert(path.to_string(), src);
        self.state.insert(path.to_string(), State::Done);
        self.order.push(path.to_string());
        Ok(())
    }
}

/// Load `entry` and everything it imports from `.rx`. `read` returns a module's source, or `None` when there is none.
pub fn load_modules(entry: &str, read: &dyn Fn(&str) -> Option<String>) -> Result<ModuleSet, ParseError> {
    load(entry, read, None, false)
}
/// CP-8e: an editor's load. Each module is parsed recovering (`parse_program_recovering`), its errors in `parse_errors`;
/// a declaration file that does not parse is still an error.
pub fn load_modules_recovering(entry: &str, read: &dyn Fn(&str) -> Option<String>) -> Result<ModuleSet, ParseError> {
    load(entry, read, Some(&|_, src| crate::parse::parse_program_recovering(src)), false)
}
pub fn load_target(entry: &str, read: &dyn Fn(&str) -> Option<String>, server: bool) -> Result<ModuleSet, ParseError> {
    load(entry, read, None, server)
}
pub(crate) fn load(entry: &str, read: &dyn Fn(&str) -> Option<String>, recover: Option<Recover<'_>>, server: bool) -> Result<ModuleSet, ParseError> {
    let mut l = Loader { server, read, type_deps: vec![], programs: HashMap::new(), order: vec![], diags: vec![], declarations: IndexMap::new(), declaration_uses: vec![], declaration_ids: HashMap::new(), wire_ids: HashMap::new(), signatures: IndexMap::new(), sources: HashMap::new(), state: HashMap::new(), recover, parse_errors: vec![] };
    l.visit(entry, &[])?;
    // Finish value DFS first. A type edge can break a cycle in either direction.
    let mut i = 0;
    while let Some(path) = l.type_deps.get(i).cloned() {
        i += 1;
        l.visit(&path, &[])?;
    }
    fn has_type(l: &Loader, path: &str, name: &str, seen: &mut std::collections::HashSet<String>) -> bool {
        if !seen.insert(format!("{path}#{name}")) { return false; }
        if matches!(l.signatures.get(path).and_then(|s| s.exports.get(name)), Some(crate::signature::ExportSig::Type { .. })) { return true; }
        l.programs.get(path).is_some_and(|p| p.decls.iter().any(|d| match d {
            Decl::TypeDecl { name: n, exported: true, .. } => n == name,
            Decl::Import { reexport: true, type_only: true, names, resolved, .. } =>
                names.iter().any(|n| n.alias == name && resolved.as_ref().is_none_or(|r| has_type(l, r, &n.name, seen))),
            _ => false,
        }))
    }
    for file in &l.order {
        for d in &l.programs[file].decls {
            let Decl::Import { type_only: true, names, line, from, resolved: Some(r), .. } = d else { continue };
            if !l.programs.contains_key(r) && !l.signatures.contains_key(r) { continue; }
            for n in names {
                if !has_type(&l, r, &n.name, &mut Default::default()) {
                    l.diags.push(Diagnostic { code: "NOT_EXPORTED".into(), rule: "MO-6".into(), file: Some(file.clone()), line: *line as i64, msg: format!("{from} does not export type {}", n.name) });
                }
            }
        }
    }
    Ok(ModuleSet { entry: entry.to_string(), programs: l.programs, order: l.order, diags: l.diags, declarations: l.declarations, declaration_uses: l.declaration_uses, declaration_ids: l.declaration_ids, signatures: l.signatures, sources: l.sources, parse_errors: l.parse_errors })
}

/// E-5a: the module keys that name the hosts (`?rx-lib` imports, CP-4d). A key is the path the program reached the module
/// by, which may go through a symlink (a linked root, folder or file), while a host is named however its importer was
/// found: the same file is the same module, so each host is matched by its real path. A host that names no module is
/// kept as given.
pub fn hosts_as_keys(set: &ModuleSet, hosts: &[String]) -> Vec<String> {
    let real = |p: &str| std::fs::canonicalize(p).map(|r| r.to_string_lossy().replace('\\', "/")).unwrap_or_else(|_| p.to_string());
    let keys: Vec<(String, String)> = set.order.iter().map(|k| (real(k), k.clone())).collect();
    let mut out = vec![];
    for h in hosts {
        let rh = real(h);
        let mut hit = false;
        for (rk, k) in &keys {
            if *rk == rh || k == h {
                out.push(k.clone());
                hit = true;
            }
        }
        if !hit {
            out.push(h.clone());
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    fn files(fs: &'static [(&'static str, &'static str)]) -> impl Fn(&str) -> Option<String> {
        move |p: &str| fs.iter().find(|(k, _)| *k == p).map(|(_, v)| v.to_string())
    }
    #[test]
    fn a_wire_id_is_the_declarations_own_place() {
        // SV-5a (ruled 2026-11-22): the nearest named package above it, then the path below
        let read = files(&[("/w/app/package.json", r#"{"name":"shop"}"#), ("/w/app/a/package.json", r#"{"type":"module"}"#)]);
        assert_eq!(package_relative("/w/app/a/err.d.rx", &read), "shop/a/err.d.rx");
        assert_eq!(package_relative("/w/app/src/err.d.rx", &read), "shop/src/err.d.rx");
        // no named one: below the nearest package.json, whatever is above that — nested unnamed scopes, a stray one in a
        // home folder — so it is the same from every entry, in every checkout
        let read = files(&[("/w/app/package.json", r#"{"type":"module"}"#), ("/w/app/web/package.json", r#"{"type":"module"}"#), ("/w/app/server/package.json", r#"{"type":"module"}"#)]);
        assert_eq!(package_relative("/w/app/web/err.d.rx", &read), "err.d.rx");
        assert_eq!(package_relative("/w/app/server/err.d.rx", &read), "err.d.rx");
        assert_eq!(package_relative("/w/app/shared/err.d.rx", &read), "shared/err.d.rx");
        let read = files(&[("/home/u/package.json", "{}"), ("/home/u/work/proj/package.json", r#"{"type":"module"}"#)]);
        assert_eq!(package_relative("/home/u/work/proj/err.d.rx", &read), "err.d.rx");
        // no package.json anywhere above: the file's own name
        let read = files(&[]);
        assert_eq!(package_relative("/w/x/err.d.rx", &read), "err.d.rx");
        assert_eq!(package_relative("a/err.d.rx", &read), "err.d.rx");
        let read = files(&[("/w/app/package.json", "{}")]);
        assert_eq!(package_relative("/w/x/err.d.rx", &read), "err.d.rx");
    }
    #[test]
    fn a_wire_id_holds_no_machine_path_and_no_checkout_name() {
        // SV-5a: the only package.json has no name — the id is the same whatever the checkout is called and wherever it is
        for root in ["/private/tmp/x/my-app", "/home/ci/build-101", "/Users/a/dev/proj"] {
            let pj = format!("{root}/package.json");
            let read = move |p: &str| (p == pj).then(|| r#"{"type":"module","private":true}"#.to_string());
            assert_eq!(package_relative(&format!("{root}/err.d.rx"), &read), "err.d.rx");
            assert_eq!(package_relative(&format!("{root}/lib/err.d.rx"), &read), "lib/err.d.rx");
        }
    }
    #[test]
    fn a_wire_id_does_not_depend_on_the_entry_and_two_classes_never_share_one() {
        // SV-5a (ruled 2026-11-22): nested unnamed scopes, each declaring `Gone` in an `err.d.rx`
        const D: &str = "export error Gone\nexport pure fn load(id: string): Promise<string> rejects(Gone)\n";
        const MAIN: &str = "export default component App() {\n  errored fallback(e: Gone) { <p>gone</p> } {\n    loading fallback { <p>…</p> } {\n      v = await load(\"1\")\n      <p>{v}</p>\n    }\n  }\n}\n";
        let fs: Vec<(String, String)> = vec![
            ("/w/app/package.json".into(), r#"{"type":"module"}"#.into()),
            ("/w/app/web/package.json".into(), r#"{"type":"module"}"#.into()),
            ("/w/app/server/package.json".into(), r#"{"type":"module"}"#.into()),
            ("/w/app/web/err.d.rx".into(), D.into()),
            ("/w/app/server/err.d.rx".into(), D.into()),
            ("/w/app/main.rx".into(), format!("import {{ load, Gone }} from \"./web/err.js\"\n{MAIN}")),
            ("/w/app/web/main.rx".into(), format!("import {{ load, Gone }} from \"./err.js\"\n{MAIN}")),
            ("/w/app/server/main.rx".into(), format!("import {{ load, Gone }} from \"../web/err.js\"\n{MAIN}")),
            ("/w/app/server/both.rx".into(), format!("import {{ load, Gone }} from \"../web/err.js\"\nimport {{ Gone as Gone2 }} from \"./err.js\"\n{MAIN}")),
        ];
        let read = |p: &str| fs.iter().find(|(k, _)| k == p).map(|(_, v)| v.clone());
        // the same class, from three entries: one id
        let ids: Vec<String> = ["/w/app/main.rx", "/w/app/web/main.rx", "/w/app/server/main.rx"].iter().map(|e| load_modules(e, &read).unwrap().declaration_ids["/w/app/web/err.d.rx"].clone()).collect();
        assert_eq!(ids, vec!["err.d.rx", "err.d.rx", "err.d.rx"]);
        // two classes that would share it, in one program: refused, with what to do
        let e = load_modules("/w/app/server/both.rx", &read).err().expect("two classes named alike are refused");
        assert_eq!(e.3, "DUPLICATE_WIRE_ID");
        assert!(e.0.contains("\"err.d.rx#Gone\"") && e.0.contains("/w/app/web/err.d.rx") && e.0.contains("\"name\""), "{}", e.0);
        // named, each is its own
        let mut named = fs.clone();
        named[1].1 = r#"{"name":"web"}"#.into();
        let read = |p: &str| named.iter().find(|(k, _)| k == p).map(|(_, v)| v.clone());
        let set = load_modules("/w/app/server/both.rx", &read).unwrap();
        assert_eq!((set.declaration_ids["/w/app/web/err.d.rx"].as_str(), set.declaration_ids["/w/app/server/err.d.rx"].as_str()), ("web/err.d.rx", "err.d.rx"));
    }
    #[test]
    fn a_feature_signature_moves_with_its_origins() {
        let read = files(&[
            ("/src/ui/index.rx", r#"export { read, Missing as Gone, count } from "../model""#),
            ("/src/model.rx", "export error Missing()\nexport fn read() => throw Missing()\nexport source count := 0"),
        ]);
        let set = load_modules("/src/ui/index.rx", &read).unwrap();
        let text = crate::signature::print_signature(&crate::check::check_modules(&set, false).sigs[&set.entry]);
        let app = load_modules("/pkg/app.rx", &|p| match p {
            "/pkg/ui/index.d.rx" => Some(text.clone()),
            "/pkg/app.rx" => Some("import { read, Gone, count } from \"./ui\"\nexport default component App() { errored fallback(e: Gone) { <p /> } { <b>{read()}</b> } }".into()),
            _ => None,
        }).unwrap();
        assert!(crate::check::check_modules(&app, false).diags.is_empty());
        assert_eq!(app.signatures["/pkg/ui/index.rx"].origins["count"], ("/pkg/model.rx#count".into(), 3));
    }
    #[test]
    fn extensionless_imports_prefer_files_and_type_alias_cycles_need_a_declaration() {
        let read = files(&[
            ("main.rx", "import { x } from \"./f\"\nimport type { T } from \"./f/\""),
            ("f.rx", "export x = 1"),
            ("f/index.rx", r#"export type { T } from "./loop""#),
            ("f/loop.rx", r#"export type { T } from "./index""#),
        ]);
        let set = load_modules("main.rx", &read).unwrap();
        assert_eq!(set.runtime_order(), ["f.rx", "main.rx"]);
        assert_eq!(set.diags.iter().map(|d| d.code.as_str()).collect::<Vec<_>>(), ["NOT_EXPORTED"; 3]);
    }
    #[test]
    fn a_relative_js_import_is_declared_by_its_whole_name_then_its_stem() {
        // MO-8a: `./old.cjs` by `old.cjs.d.rx` (the name before RFC 23), then `old.d.rx`; `.jsx` alike; `.js` by `x.d.rx`
        let read = files(&[("/w/old.cjs.d.rx", ""), ("/w/old.d.rx", ""), ("/w/v.d.rx", ""), ("/w/lib.d.rx", "")]);
        assert_eq!(beside_declaration("/w/main.rx", "./old.cjs", &read), "/w/old.cjs.d.rx");
        assert_eq!(beside_declaration("/w/main.rx", "./v.jsx", &read), "/w/v.d.rx");
        assert_eq!(beside_declaration("/w/main.rx", "./lib.mjs", &read), "/w/lib.d.rx");
        assert_eq!(beside_declaration("/w/main.rx", "./lib.js", &read), "/w/lib.d.rx");
        assert_eq!(beside_declaration("/w/main.rx", "./api", &read), "/w/api.d.rx");
        let read = files(&[("/w/v.jsx.d.rx", "")]);
        assert_eq!(beside_declaration("/w/main.rx", "./v.jsx", &read), "/w/v.jsx.d.rx");
        assert_eq!(beside_declaration("/w/main.rx", "./old.cjs", &read), "/w/old.d.rx");
        // TypeScript's are JavaScript's (RFC 23): `./x.tsx` as `./x.jsx`, `./x.mts` and `./x.cts` as `./x.mjs` and `./x.cjs`
        let read = files(&[("/w/x.d.rx", ""), ("/w/y.tsx.d.rx", ""), ("/w/y.d.rx", ""), ("/w/z.d.rx", "")]);
        assert_eq!(beside_declaration("/w/main.rx", "./x.tsx", &read), "/w/x.d.rx");
        assert_eq!(beside_declaration("/w/main.rx", "./y.tsx", &read), "/w/y.tsx.d.rx");
        assert_eq!(beside_declaration("/w/main.rx", "./z.mts", &read), "/w/z.d.rx");
        assert_eq!(beside_declaration("/w/main.rx", "./z.cts", &read), "/w/z.d.rx");
        assert_eq!(declaration_names("./x.tsx"), vec!["./x.tsx.d.rx", "./x.d.rx"]);
    }
}
