//! Where an import's module, its package's declaration and its signature are (MO-1, MO-8, MO-10c).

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
/// MO-10c: the file a package import resolves to, as a bundler finds it — `node_modules` up from the importer, the
/// package's `exports` (a subpath, then the first of its conditions that a Solid build sets, in the package's order; `*`
/// patterns), else `module` or `main`. Its declaration is beside it: the same name, `.d.rx`.
pub fn package_declaration(from_file: &str, spec: &str, read: &dyn Fn(&str) -> Option<String>) -> Option<String> {
    Manifests::default().resolve(from_file, spec, read, Want::Runtime, false)
}
#[derive(Clone, Copy, PartialEq)]
pub(crate) enum Want {
    Native,
    Runtime,
    Artifact,
    Types,
}
/// Native packages select their own public interface first. For JS packages,
/// MO-8k: where a package import's declaration is found, first match wins: the project's `rx-types/<spec>.d.rx` (in the
/// importer's directory or one above it), the package's own beside the file it resolves to (MO-10c), a shared
/// `node_modules/@rx-types/<scope>__<name>/<subpath or index>.d.rx`, then a generated `node_modules/.rx-types/<spec>.d.rx`
/// (MO-8l). `None` when none exists.
pub fn declaration_for(from_file: &str, spec: &str, read: &dyn Fn(&str) -> Option<String>) -> Option<String> {
    declaration_lookup(from_file, spec, read).ok().flatten()
}
/// An unavailable native target must never trigger a generated JS declaration.
pub(crate) fn declaration_lookup(from_file: &str, spec: &str, read: &dyn Fn(&str) -> Option<String>) -> Result<Option<String>, String> {
    let mut manifests = Manifests::default();
    match manifests.resolve(from_file, spec, read, Want::Native, false) {
        Some(target) if target.is_empty() => Err(format!("no ReactiveScript export {spec} for this target")),
        Some(target) if read(&target).is_none() => Err(format!("missing ReactiveScript export {spec} at {target}")),
        Some(target) => Ok(Some(target)),
        None => Ok(manifests.js_declaration(from_file, spec, read, false)),
    }
}

/// One resolution can consult the same package.json for self-reference,
/// native and JS targets, types and multiple public subpaths. Share only
/// the parse of identical contents. Every lookup still observes the host.
#[derive(Default)]
pub(crate) struct Manifests(std::collections::HashMap<String, Option<serde_json::Value>>);
impl Manifests {
    fn parse(&mut self, text: String) -> Option<&serde_json::Value> {
        self.0.entry(text).or_insert_with_key(|s| serde_json::from_str(s).ok()).as_ref()
    }
    pub(crate) fn resolve(&mut self, from_file: &str, spec: &str, read: &dyn Fn(&str) -> Option<String>, want: Want, server: bool) -> Option<String> {
        use serde_json::Value;
        let native = want == Want::Native;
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
        fn pick_target(t: &Value, want: Want, server: bool) -> Option<String> {
            match t {
                Value::String(s) if matches!(want, Want::Runtime | Want::Artifact) => Some(s.clone()),
                // An explicit null blocks later conditions. Arrays may still provide a fallback.
                Value::Null => Some(String::new()),
                Value::Array(xs) => {
                    let mut blocked = None;
                    for x in xs {
                        if let Some(t) = pick_target(x, want, server) {
                            if !t.is_empty() { return Some(t); }
                            blocked = Some(t);
                        }
                    }
                    blocked
                }
                Value::Object(m) => {
                    if want == Want::Native {
                        if let Some(v) = m.get("reactivescript") { return pick_target(v, Want::Runtime, server); }
                    }
                    if want == Want::Types {
                        if let Some(Value::String(s)) = m.get("types") { return Some(s.clone()); }
                    }
                    let platform = if server { "node" } else { "browser" };
                    m.iter().filter(|(k, _)| matches!(k.as_str(), "solid" | "import" | "default") || *k == platform)
                        .find_map(|(_, v)| pick_target(v, want, server))
                }
                _ => None,
            }
        }
        let pick = |t: &Value| pick_target(t, want, server);
        // Resolve a self-reference in the nearest package scope before
        // searching for dependencies, stopping at a node_modules boundary.
        let mut own = None;
        for i in (min..=dirs.len()).rev() {
            if dirs[..i].last() == Some(&"node_modules") { break; }
            let mut parts = dirs[..i].to_vec();
            parts.push("package.json");
            let manifest = parts.join("/");
            let Some(pj) = read(&manifest) else { continue };
            if let Some(scope) = self.parse(pj) {
                if scope.get("name").and_then(Value::as_str) == Some(pkg.as_str()) &&
                    scope.get("exports").is_some_and(|ex| !ex.is_null()) {
                    own = Some(manifest);
                }
            }
            break;
        }
        for i in (min..=dirs.len()).rev() {
            if own.is_none() && dirs[..i].last() == Some(&"node_modules") { continue; }
            let manifest = own.clone().unwrap_or_else(|| {
                let mut parts = dirs[..i].to_vec();
                parts.extend(["node_modules", pkg.as_str(), "package.json"]);
                parts.join("/")
            });
            let Some(pj) = read(&manifest) else { continue };
            let json = self.parse(pj)?;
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
                let unset = target.is_none();
                let Some(t) = target.filter(|t| t.starts_with("./") && t.ends_with(".rx") &&
                    !t[2..].split('/').any(|s| matches!(s, "" | "." | ".." | "node_modules") || s.contains('\\'))) else {
                    // MO-6d: a row that names no native module but a JS file with its declaration beside it (MO-10c) is
                    // that declared JS module; an explicit null, or an undeclared file, stays unavailable
                    if unset && [Want::Runtime, Want::Types].into_iter().any(|w| self.resolve(from_file, spec, read, w, server).is_some_and(|d| read(&d).is_some())) { return None; }
                    return Some(String::new());
                };
                return Some(join_path(&manifest, &t));
            }
            let target = target.filter(|t| !t.is_empty())?;
            let file = join_path(&manifest, &target);
            if want == Want::Artifact { return Some(file); }
            if want == Want::Types {
                let stem = file.strip_suffix(".d.ts").or_else(|| file.strip_suffix(".d.mts")).or_else(|| file.strip_suffix(".d.cts"))?;
                return Some(format!("{stem}.d.rx"));
            }
            let stem = PKG_EXT.replace(&file, "").to_string();
            return Some(stem + ".d.rx");
        }
        None
    }
    // A declaration supplied outside a JS package describes each installation
    // separately. A shipped declaration stays beside the package's JS or types,
    // including a public JS subpath also used by the package's native modules.
    fn shipped_declaration(&mut self, from: &str, spec: &str, read: &dyn Fn(&str) -> Option<String>, server: bool) -> Option<String> {
        self.resolve(from, spec, read, Want::Runtime, server).filter(|f| read(f).is_some())
            .or_else(|| self.resolve(from, spec, read, Want::Types, server).filter(|f| read(f).is_some()))
    }

    pub(crate) fn js_key(&mut self, from: &str, spec: &str, read: &dyn Fn(&str) -> Option<String>, server: bool) -> Option<String> {
        if let Some(dts) = self.shipped_declaration(from, spec, read, server) { return Some(canonical(&dts, read)); }
        if let Some(js) = self.resolve(from, spec, read, Want::Artifact, server).filter(|f| read(f).is_some()) {
            return Some(format!("{}.d.rx", canonical(&js, read)));
        }
        self.js_declaration(from, spec, read, server).map(|dts| canonical(&dts, read))
    }

    pub(crate) fn js_declaration(&mut self, from_file: &str, spec: &str, read: &dyn Fn(&str) -> Option<String>, server: bool) -> Option<String> {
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
            .or_else(|| self.shipped_declaration(from_file, spec, read, server))
            .or_else(|| up(&format!("node_modules/@rx-types/{shared}/{sub}.d.rx")))
            .or_else(|| {
                // Only clients of the same installation share a draft. Without a
                // manifest (e.g. a declarations-only input) retain normal lookup.
                let manifest = format!("{}/package.json", seg[..n].join("/"));
                let Some(installed) = up(&format!("node_modules/{manifest}")) else {
                    return up(&format!("node_modules/.rx-types/{spec}.d.rx"));
                };
                let draft = format!("{}.rx-types/{spec}.d.rx", installed.strip_suffix(&manifest)?);
                read(&draft).map(|_| draft)
            })
    }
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
pub(crate) static PKG_EXT: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| regex::Regex::new(r"\.(m?js|cjs|jsx|ts|tsx)$").unwrap());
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
