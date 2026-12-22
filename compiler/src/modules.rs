//! 09-modules: a program is a set of `.rx` modules (`ref/src/modules.ts`). The loader resolves each `.rx` import to a path,
//! parses every module once, and orders them dependencies first (MO-1). A cycle is refused (MO-5).

use crate::paths::*;
use crate::ast::{Decl, Program, Span};
use crate::diag::Diagnostic;
use crate::declare::{parse_declarations, JsDecl};
use crate::parse::parse_program;
use crate::scan::ParseError;
use crate::signature::{parse_signature, ModSig};
use indexmap::IndexMap;
use std::collections::HashMap;

/// A draft is visible by its cache location or the generator header.
pub(crate) fn is_draft(path: &str, marked: bool) -> bool {
    marked || path.starts_with("node_modules/.rx-types/") || path.contains("/node_modules/.rx-types/")
}

/// MO-8l: an import can supply a draft's missing purity decision. Installed
/// package and shared declarations are contracts, even with a generator header.
pub(crate) fn draft_io(path: &str, generated: bool, row: &JsDecl) -> bool {
    let installed = path.rsplit_once("/node_modules/").map(|(_, p)| p).or_else(|| path.strip_prefix("node_modules/"));
    generated && installed.is_none_or(|p| p.starts_with(".rx-types/"))
        && matches!(row, JsDecl::Fn { pure: false, trusted: false, cleanup: false, .. })
}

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
    /// MO-8l: declarations marked `//@ generated` on their first line. The cache location
    /// alone also counts for draft diagnostics, but cannot supersede an authored IO row.
    pub generated: std::collections::HashSet<String>,
    /// MO-8l (revised 2026-12-14, after review): where a refusal that rests only on a draft's undecided default is
    /// accepted as advice instead — the package.json that says `"reactivescript": { "drafts": "advice" }`, or the
    /// command-line flag. `None` (the default): refused, as a declaration a person wrote would be.
    pub drafts_advice: Option<String>,
    /// MO-9, by `.rx` path
    pub signatures: IndexMap<String, ModSig>,
    pub package_trust: Vec<String>,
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
    generated: std::collections::HashSet<String>,
    /// SV-5a: each declared error class's wire id (`id#Name`), and the declaration it is
    wire_ids: HashMap<String, String>,
    signatures: IndexMap<String, ModSig>,
    packages: crate::packages::Validated,
    sources: HashMap<String, String>,
    type_deps: Vec<(String, Span)>,
    state: HashMap<String, State>,
    server: bool,
    recover: Option<Recover<'r>>,
    parse_errors: Vec<ParseError>,
}

impl Loader<'_> {
    // Keep the first edge, including across deferred type imports. The
    // editor displays diagnostics in the open document, not in dist/.
    fn visit(&mut self, path: &str, stack: &[String], first: Span) -> Result<(), (ParseError, Span)> {
        if self.state.get(path) == Some(&State::Done) {
            return Ok(());
        }
        let Some(src) = (self.read)(path) else { return Ok(()) };
        let mut p = if let Some(parse) = self.recover {
            let (p, errs) = parse(path, &src);
            self.parse_errors.extend(errs.into_iter().map(|e| ParseError(e.0, e.1, Some(path.to_string()), e.3)));
            p
        } else {
            parse_program(&src).map_err(|e| (ParseError(format!("{}: {}", path, e.0), e.1, Some(path.to_string()), e.3), first))?
        };
        self.state.insert(path.to_string(), State::Busy);
        for d in p.decls.iter_mut() {
            let Decl::Import { names, reexport, type_only, from, line, span, resolved, declared, declared_key, declared_errors, declared_error_fields, declared_pure, declared_side, .. } = d else { continue };
            let site = if first.is_none() { *span } else { first };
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
            let native = if bare { self.packages.manifests.resolve(path, from, self.read, Want::Native, self.server) } else { None };
            let mut source = None;
            if let Some(file) = native {
                let Some(text) = (!file.is_empty()).then(|| (self.read)(&file)).flatten() else {
                    // Keep a missing native import out of the unchecked JS fallback.
                    *resolved = Some(if file.is_empty() { from.clone() } else { file });
                    self.diags.push(Diagnostic { span: crate::ast::Span::NONE, code: "MODULE_NOT_FOUND".into(), rule: "MO-6".into(), file: Some(path.into()), line: *line as i64, msg: format!("no ReactiveScript export {from} for this target") });
                    continue;
                };
                let file = canonical(&file, self.read);
                if let Some(stem) = file.strip_suffix(".d.rx") {
                    let key = format!("{stem}.rx");
                    let stale = |why| (ParseError(why, None, Some(file.clone()), "STALE_PACKAGE"), site);
                    if !self.signatures.contains_key(&key) {
                        // A broken installed contract needs a rebuild. Source
                        // and hand-written declaration syntax still use PARSE.
                        let sig = crate::signature::parse_package_signature(&text, &key, self.read, self.server)
                            .map_err(|e| stale(e.0))?;
                        self.signatures.insert(key.clone(), sig);
                    }
                    self.packages.validate(path, from, self.read, self.server)
                        .map_err(stale)?;
                    *resolved = Some(key);
                    continue;
                }
                source = Some(file);
            }
            if *reexport && !*type_only && source.is_none() && !is_rx(from) {
                self.diags.push(Diagnostic { span: crate::ast::Span::NONE, code: "MODULE_NOT_FOUND".into(), rule: "MO-6".into(), file: Some(path.into()), line: *line as i64, msg: format!("a re-export requires an .rx module: {from}") });
                continue;
            }
            // MO-10c: a package's declaration, beside the file it resolves to
            let pkg_dts = if source.is_none() && !is_rx(from) && bare { self.packages.manifests.js_declaration(path, from, self.read, self.server) } else { None };
            if !is_rx(from) && (from.starts_with('.') || pkg_dts.is_some()) {
                // MO-8: a JS module with a declaration file beside it
                let dts = pkg_dts.unwrap_or_else(|| beside_declaration(path, from, &*self.read));
                if !self.declarations.contains_key(&dts) {
                    if let Some(src) = (self.read)(&dts) {
                        let ds = parse_declarations(&src).map_err(|e| (ParseError(format!("{}: {}", dts, e.0), e.1, Some(dts.clone()), e.3), site))?;
                        let ds = with_types(&dts, ds, self.read, bare, &mut vec![]).map_err(|(e, line)| (ParseError(format!("{dts}: line {line}: {e}"), None, Some(dts.clone()), "PARSE"), site))?;
                        // SV-5a: the declaration's identity; two that would name an error class alike are not told apart
                        let id = package_relative(&dts, &*self.read);
                        if from.starts_with('.') {
                            for x in &ds {
                                let JsDecl::Error { name, .. } = x else { continue };
                                let key = format!("{id}#{name}");
                                if let Some(other) = self.wire_ids.get(&key) {
                                    return Err((ParseError(format!("{dts}: the error class {name} would be sent to the client as \"{key}\", and so would the one {other} declares: neither is in a package with a name, so nothing tells them apart — give the package.json above one of them a \"name\" (SV-5a)"), None, Some(dts.clone()), "DUPLICATE_WIRE_ID"), site));
                                }
                                self.wire_ids.insert(key, dts.clone());
                            }
                        }
                        if src.starts_with("//@ generated ") { self.generated.insert(dts.clone()); } // MO-8l
                        self.declarations.insert(dts.clone(), ds);
                        self.declaration_ids.insert(dts.clone(), id);
                    }
                }
                if let Some(ds) = self.declarations.get(&dts) {
                    if *type_only {
                        for n in names.iter() {
                            if !ds.iter().any(|x| matches!(x, JsDecl::Type { name, .. } if name == &n.name)) {
                                self.diags.push(Diagnostic { span: n.name_span, code: "NOT_EXPORTED".into(), rule: "MO-6".into(), file: Some(path.into()), line: *line as i64, msg: format!("{from} does not export type {}", n.name) });
                            }
                        }
                    }
                    let u = DeclarationUse { declaration: dts.clone(), importer: path.to_string(), spec: from.clone() };
                    if !self.declaration_uses.contains(&u) {
                        self.declaration_uses.push(u);
                    }
                    *declared = Some(dts.clone());
                    if bare && ds.iter().any(|d| matches!(d, JsDecl::Error { .. } | JsDecl::Context { .. })) {
                        *declared_key = self.packages.manifests.js_key(path, from, self.read, self.server);
                    }
                    *declared_errors = Some(ds.iter().filter_map(|x| if let JsDecl::Error { name, .. } = x { Some(name.clone()) } else { None }).collect());
                    let ef: Vec<(String, Vec<String>)> = ds.iter().filter_map(|x| if let JsDecl::Error { name, fields, .. } = x { (!fields.is_empty()).then(|| (name.clone(), fields.clone())) } else { None }).collect();
                    if !ef.is_empty() {
                        *declared_error_fields = Some(ef);
                    }
                    *declared_pure = Some(ds.iter().filter_map(|x| if let JsDecl::Fn { name, pure: true, .. } = x { Some(name.clone()) } else { None }).collect());
                    *declared_side = Some(ds.iter().filter_map(|x| if let JsDecl::Fn { name, side: Some(s), .. } = x { Some((name.clone(), *s)) } else { None }).collect());
                } else if *type_only && from.starts_with('.') {
                    // C-3, O-4b (2026-12-19): the TypeScript file its types are declared in
                    *declared = self.typescript(path, from);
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
                    span: crate::ast::Span::NONE,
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
                    let s = parse_signature(&sig, &to).map_err(|e| (ParseError(e.0, None, Some(dts.clone()), "PARSE"), site))?;
                    self.signatures.insert(to.clone(), s);
                    continue;
                }
            }
            if self.signatures.contains_key(&to) {
                continue;
            }
            if self.state.get(&to) != Some(&State::Done) && (self.read)(&to).is_none() {
                self.diags.push(Diagnostic { span: crate::ast::Span::NONE, code: "MODULE_NOT_FOUND".into(), rule: "MO-6".into(), line: *line as i64, file: Some(path.to_string()), msg: format!("no module {} (from {})", from, path) });
                continue;
            }
            if *type_only { self.type_deps.push((to, site)); continue; }
            let mut st = stack.to_vec();
            st.push(path.to_string());
            self.visit(&to, &st, site)?;
        }
        self.programs.insert(path.to_string(), p);
        self.sources.insert(path.to_string(), src);
        self.state.insert(path.to_string(), State::Done);
        self.order.push(path.to_string());
        Ok(())
    }
}

/// MO-8 (2026-12-21): a declaration file's rows with the types it imports, and the ones those are made of, written among
/// them as if the author had copied them: every rule that reads a declared type then reads these. The error comes with its line.
fn with_types(file: &str, rows: Vec<JsDecl>, read: &dyn Fn(&str) -> Option<String>, package: bool, busy: &mut Vec<String>) -> Result<Vec<JsDecl>, (String, usize)> {
    if !rows.iter().any(|d| matches!(d, JsDecl::From { .. })) { return Ok(rows); }
    let types = |rows: &[JsDecl]| rows.iter().filter_map(|d| if let JsDecl::Type { name, text, .. } = d { Some((name.clone(), text.clone())) } else { None }).collect::<IndexMap<String, String>>();
    let same = |a: &str, b: &str| a.split_whitespace().eq(b.split_whitespace());
    let own: Vec<String> = rows.iter().filter(|d| !matches!(d, JsDecl::From { .. })).map(|d| d.name().to_string()).collect();
    let mut all = types(&rows);
    busy.push(file.to_string());
    let mut out = vec![];
    for row in rows {
        let JsDecl::From { name, path: Some(from), line, .. } = &row else { out.push(row); continue };
        let line = *line;
        if package { return Err((format!("a package's declaration holds its own types: write {name} here"), line)); }
        let at = beside_declaration(file, from, read);
        let Some(src) = read(&at) else { return Err((format!("{from} has no declaration beside it to import {name} from"), line)) };
        if busy.contains(&at) { return Err((format!("{} is a cycle of type imports: declare {name} in one of them, or in a third", [&busy[..], &[at]].concat().iter().map(|p| p.rsplit('/').next().unwrap_or(p)).collect::<Vec<_>>().join(" → ")), line)); }
        let there = parse_declarations(&src).map_err(|e| (format!("{from}: {}", e.0), line))?;
        let there = types(&with_types(&at, there, read, false, busy).map_err(|e| (format!("{from}: line {}: {}", e.1, e.0), line))?);
        if !there.contains_key(name) { return Err((format!("{from} declares no type {name}"), line)); }
        let mut work = vec![name.clone()];
        while let Some(n) = work.pop() {
            let Some(text) = there.get(&n) else {
                if own.contains(&n) { return Err((format!("{from}'s {name} is made of a {n} it does not declare, and this file declares one"), line)); }
                continue;
            };
            if text.split_whitespace().eq(["type", n.as_str()]) { return Err((format!("{from} takes {n} from its TypeScript module: write the type here"), line)); }
            match all.get(&n) {
                Some(t) if same(t, text) => continue,
                Some(_) => return Err((format!("{from}'s {n}, which {name} is made of, is not this file's {n}: rename one"), line)),
                None if own.contains(&n) => return Err((format!("this file declares {n}, and {from} a type {n}: rename one"), line)),
                None => {}
            }
            all.insert(n.clone(), text.clone());
            work.extend(crate::ty::names(text).into_iter().filter(|w| *w != n).map(str::to_string));
            out.push(JsDecl::Type { name: n, line, text: text.clone() });
        }
    }
    busy.pop();
    Ok(out)
}

impl Loader<'_> {
    /// The TypeScript file a relative import names, its types and those of the files they come from among `declarations`.
    fn typescript(&mut self, importer: &str, from: &str) -> Option<String> {
        let find = |importer: &str, from: &str, read: &dyn Fn(&str) -> Option<String>| crate::ts::candidates(from).iter().map(|c| join_path(importer, c)).find_map(|p| read(&p).map(|src| (p, src)));
        let (first, src) = find(importer, from, self.read)?;
        let mut work = vec![(first.clone(), src)];
        while let Some((file, src)) = work.pop() {
            if self.declarations.contains_key(&file) { continue; }
            let mut rows = crate::ts::types(&src);
            for row in &mut rows {
                let JsDecl::From { path: Some(spec), .. } = row else { continue };
                let found = spec.starts_with('.').then(|| find(&file, spec, self.read)).flatten();
                *spec = found.as_ref().map(|f| f.0.clone()).unwrap_or_default();
                work.extend(found);
            }
            self.declarations.insert(file, rows);
        }
        Some(first)
    }
}

/// Load `entry` and everything it imports from `.rx`. `read` returns a module's source, or `None` when there is none.
pub fn load_modules(entry: &str, read: &dyn Fn(&str) -> Option<String>) -> Result<ModuleSet, ParseError> {
    load(entry, read, None, false).map_err(|(e, _)| e)
}
/// CP-8e: an editor's load. Each module is parsed recovering (`parse_program_recovering`), its errors in `parse_errors`;
/// a failed dependency carries the import span in the requesting document.
pub fn load_modules_recovering(entry: &str, read: &dyn Fn(&str) -> Option<String>) -> Result<ModuleSet, (ParseError, Span)> {
    load(entry, read, Some(&|_, src| crate::parse::parse_program_recovering(src)), false)
}
pub fn load_target(entry: &str, read: &dyn Fn(&str) -> Option<String>, server: bool) -> Result<ModuleSet, ParseError> {
    load(entry, read, None, server).map_err(|(e, _)| e)
}
pub(crate) fn load(entry: &str, read: &dyn Fn(&str) -> Option<String>, recover: Option<Recover<'_>>, server: bool) -> Result<ModuleSet, (ParseError, Span)> {
    let mut l = Loader { server, read, type_deps: vec![], programs: HashMap::new(), order: vec![], diags: vec![], declarations: IndexMap::new(), declaration_uses: vec![], declaration_ids: HashMap::new(), generated: Default::default(), wire_ids: HashMap::new(), signatures: IndexMap::new(), packages: Default::default(), sources: HashMap::new(), state: HashMap::new(), recover, parse_errors: vec![] };
    l.visit(entry, &[], Span::NONE)?;
    // Finish value DFS first. A type edge can break a cycle in either direction.
    let mut i = 0;
    while let Some((path, site)) = l.type_deps.get(i).cloned() {
        i += 1;
        l.visit(&path, &[], site)?;
    }
    fn has_type(l: &Loader, path: &str, name: &str, seen: &mut std::collections::HashSet<String>) -> bool {
        if !seen.insert(format!("{path}#{name}")) { return false; }
        if l.signatures.get(path).is_some_and(|s| s.types.contains_key(name)) { return true; }
        l.programs.get(path).is_some_and(|p| p.decls.iter().any(|d| match d {
            Decl::TypeDecl { name: n, exported: true, .. } => n == name,
            Decl::Import { reexport: true, names, resolved, type_only, .. } =>
                names.iter().any(|n| n.alias == name && resolved.as_ref().map_or(*type_only, |r| has_type(l, r, &n.name, seen))),
            _ => false,
        }))
    }
    for file in &l.order {
        for d in &l.programs[file].decls {
            let Decl::Import { type_only: true, names, line, from, resolved: Some(r), .. } = d else { continue };
            if !l.programs.contains_key(r) && !l.signatures.contains_key(r) { continue; }
            for n in names {
                if !has_type(&l, r, &n.name, &mut Default::default()) {
                    l.diags.push(Diagnostic { span: n.name_span, code: "NOT_EXPORTED".into(), rule: "MO-6".into(), file: Some(file.clone()), line: *line as i64, msg: format!("{from} does not export type {}", n.name) });
                }
            }
        }
    }
    Ok(ModuleSet { entry: entry.to_string(), programs: l.programs, order: l.order, diags: l.diags, declarations: l.declarations, declaration_uses: l.declaration_uses, declaration_ids: l.declaration_ids, generated: l.generated, drafts_advice: drafts_policy(entry, read), signatures: l.signatures, package_trust: l.packages.trust.into_iter().collect(), sources: l.sources, parse_errors: l.parse_errors })
}

/// MO-8l (revised 2026-12-14, after review): the draft policy a program is checked under. The nearest package.json above
/// the entry (not past a `node_modules` folder) that says `"reactivescript": { "drafts": … }` decides: `"advice"` accepts
/// a refusal that rests only on a generated draft's undecided default as `DRAFT_UNDECIDED` advice, which names that
/// file; anything else, or none, refuses. Permissive checking is a project's explicit, written choice, never a default.
pub fn drafts_policy(entry: &str, read: &dyn Fn(&str) -> Option<String>) -> Option<String> {
    let all: Vec<&str> = entry.split('/').collect();
    let dirs = &all[..all.len().saturating_sub(1)];
    let lo = if entry.starts_with('/') { 1 } else { 0 };
    let mut i = dirs.len() as i64;
    while i >= lo {
        if i > 0 && dirs[i as usize - 1] == "node_modules" { break; }
        let mut parts: Vec<&str> = dirs[..i as usize].to_vec();
        parts.push("package.json");
        let f = parts.join("/");
        if let Some(text) = read(&f) {
            if let Ok(json) = serde_json::from_str::<serde_json::Value>(&text) {
                if let Some(d) = json.get("reactivescript").and_then(|r| r.get("drafts")) {
                    return (d.as_str() == Some("advice")).then_some(f);
                }
            }
        }
        i -= 1;
    }
    None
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
