//! A program compiled for a bundler (spec/11 CP-4b): every module of the program `entry` starts, through Solid's
//! compiler for `target`, each importing its dependencies by `.rx` path, with the program's stylesheet. What `rxc app`
//! prints and the Node-API build (`src/node.rs`) returns to `@reactivescript/compiler/vite`.
use crate::check::check_modules;
use crate::emit::{lower_view, Target};
use crate::modules::load_modules;
use crate::json::Json;
use std::path::Path;

/// MO-13g: the modules that hold nothing between two calls of their exports: no source, equation, effect, provision or error class
/// (its identity is the app's) of their own, nor of a module they import.
fn stateless(set: &crate::modules::ModuleSet) -> Vec<String> {
    use crate::ast::Decl;
    let mut out: Vec<String> = vec![];
    for p in &set.order {
        // dependencies come first
        let holds = |d: &Decl| match d {
            Decl::Import { resolved: Some(r), .. } => !out.contains(r),
            Decl::Import { .. } | Decl::Fn { .. } | Decl::Component { .. } | Decl::Action { .. } | Decl::TypeDecl { .. } | Decl::Context { .. } => false,
            _ => true,
        };
        if !set.programs[p].decls.iter().any(holds) {
            out.push(p.clone());
        }
    }
    out
}

pub fn read_disk(p: &str) -> Option<String> {
    if Path::new(p).is_file() {
        std::fs::read_to_string(p).ok()
    } else {
        None
    }
}

pub fn target(name: &str) -> Target {
    match name {
        "ssr" => Target::Ssr,
        "universal" => Target::Universal,
        _ => Target::Dom,
    }
}

/// `{entry, css, modules: {path: {code, map, css}}}` (the program's stylesheet, and each module's own; for a library,
/// `components`: its exported components' names), or `{diagnostics: [...]}` / `{error}`; each with `asked`, the files the
/// program was read from or looked for. `entry` is an absolute path.
/// `spa`: a client-only build, checked under 08 CN-3d.
pub fn app(entry: &str, target: Target, module_name: &str, spa: bool) -> String {
    app_as(entry, target, module_name, spa, false)
}
/// CP-4d: `library`, the entry's exports for a JS host (`compile_linked_as`).
pub fn app_as(entry: &str, target: Target, module_name: &str, spa: bool, library: bool) -> String {
    app_whole(entry, target, module_name, spa, library, false, &[])
}
/// E-5a: `whole`, the program's modules checked as the whole program, with `hosts` the modules a JS host imports with
/// `?rx-lib` (their exported components are applied by JS).
pub fn app_whole(entry: &str, target: Target, module_name: &str, spa: bool, library: bool, whole: bool, hosts: &[String]) -> String {
    app_with(entry, target, module_name, spa, library, whole, hosts, false)
}
/// MO-14g: `unchecked`, the program compiled whatever the checkers say of it (a parse error still refuses) — for the
/// tool that runs a router's module to ask it for its routes (`rx-declare --host --routes <module.rx>`): the
/// declaration it writes is what the program is checked by, so it cannot wait for the check. Never a build's.
#[allow(clippy::too_many_arguments)]
pub fn app_with(entry: &str, target: Target, module_name: &str, spa: bool, library: bool, whole: bool, hosts: &[String], unchecked: bool) -> String {
    app_dev(entry, target, module_name, spa, library, whole, hosts, unchecked, None)
}
/// 14 DEV-1a: `app_with`, as a development build when `dev` is the project root the keys' modules are relative to.
#[allow(clippy::too_many_arguments)]
pub fn app_dev(entry: &str, target: Target, module_name: &str, spa: bool, library: bool, whole: bool, hosts: &[String], unchecked: bool, dev: Option<&str>) -> String {
    app_full(entry, target, module_name, spa, library, whole, hosts, unchecked, dev, &[])
}

/// CP-4d (2026-11-29): a route-only module of a page — what a file-based router asks for a route's record apart from its
/// page (`x.rx?rx-page&pick=route`, SolidStart's `?pick=route`), so that the route tree, which every page's record is in,
/// does not bring each page's components into the entry. The entry keeps the exported records `pick` names, the fns and
/// types they name, and the names of its imports they name (read off their text: a written type names an import too);
/// nothing else of it is compiled, and its components are left to the page's own module; a name it does not declare is
/// none (the Vite plugin exports it `undefined`, a route with no record). A record that names anything
/// else of the module — a source, an equation, a server fn, an error class, a context, a component — is refused: the
/// route-only module is a JavaScript module of its own, with an instance of its own, and that is the page's.
fn pick_records(set: &mut crate::modules::ModuleSet, pick: &[String]) -> Result<(), String> {
    use crate::ast::{Decl, ExprKind, Field};
    use std::collections::HashSet;
    let entry = set.entry.clone();
    let text = set.sources.get(&entry).cloned().unwrap_or_default();
    let words = |d: &Decl| -> HashSet<String> {
        let sp = d.span();
        let t = text.get(sp.start as usize..sp.end as usize).unwrap_or("");
        t.split(|c: char| !(c.is_alphanumeric() || c == '_' || c == '$')).filter(|w| !w.is_empty()).map(String::from).collect()
    };
    let p = set.programs.get_mut(&entry).ok_or_else(|| format!("{entry}: not loaded"))?;
    let mut keep: HashSet<String> = HashSet::new();
    let mut named: HashSet<String> = HashSet::new();
    for name in pick {
        let record = p.decls.iter().find(|d| matches!(d, Decl::Eq { name: n, exported: true, e, .. } if n == name && matches!(&e.k, ExprKind::Rec(fs) if !fs.is_empty() && fs.iter().all(|f| matches!(f, Field::Kv { v, .. } if matches!(v.k, ExprKind::Fn { .. }))))));
        let Some(d) = record else {
            // (a page with no record: the router reads none, as the route-only module answers `undefined` for it)
            if p.decls.iter().any(|d| d.name() == Some(name.as_str()) && !matches!(d, Decl::Import { .. })) {
                return Err(format!("{name} is picked (`?pick={name}`), and the module's {name} is no exported record of functions: `export {name} = {{ preload: (args) => … }}` (11 CP-4d)"));
            }
            continue;
        };
        keep.insert(name.clone());
        named.extend(words(d));
    }
    loop {
        let mut more = false;
        for d in &p.decls {
            let Some(n) = d.name() else { continue };
            if matches!(d, Decl::Import { .. }) || keep.contains(n) || !named.contains(n) {
                continue;
            }
            match d {
                Decl::Fn { .. } | Decl::TypeDecl { .. } => {}
                _ => return Err(format!("the record {} names {n}, which is the page's (its instance holds it): a route-only module (`?pick=…`) takes the record's own fns and imports alone — import {n} from a module of its own, or import the page whole (`?rx-page`) (11 CP-4d)", pick.join(", "))),
            }
            keep.insert(n.to_string());
            named.extend(words(d));
            more = true;
        }
        if !more {
            break;
        }
    }
    p.decls.retain_mut(|d| match d {
        Decl::Import { names, ns, .. } => {
            names.retain(|x| named.contains(&x.alias));
            !names.is_empty() || ns.as_ref().is_some_and(|n| named.contains(n))
        }
        d => d.name().is_some_and(|n| keep.contains(n)),
    });
    p.view.clear();
    // MO-14: the host's view places the page's components, which the page's own module is checked under
    set.host = None;
    Ok(())
}

/// `app_dev`, with `pick`: a route-only module of the entry (`pick_records`).
#[allow(clippy::too_many_arguments)]
/// CP-8f, MO-6g: a program checked past the modules that do not parse — `rxc check`'s, and a build's that stops at one: each
/// broken module's parse error (the one a strict parse stops at, or the editor's parse's first), then the checker's
/// diagnostics of the modules that import none of them, even through others (what a broken module declares is not known).
pub struct PastBroken {
    pub set: crate::modules::ModuleSet,
    pub broken: Vec<crate::parse::ParseError>,
    pub checked: crate::check::Checked,
}
pub fn check_past_broken(entry: &str, read: &dyn Fn(&str) -> Option<String>, spa: bool, whole: bool, hosts: &[String]) -> Result<PastBroken, crate::parse::ParseError> {
    let set = crate::modules::load_modules_recovering(entry, read)?;
    // a module is broken where the strict parse refuses it (some refusals, a form's word bound as a name, are made after the
    // parse an editor's makes) or where the editor's parse noted an error
    // (the loader parsed each module strictly first: its refusal is kept)
    let strict: Vec<(&String, Option<crate::parse::ParseError>)> = set.order.iter().map(|p| (p, set.strict_errors.get(p).cloned())).collect();
    let paths: Vec<&String> = strict.iter().filter(|(p, e)| e.is_some() || set.parse_errors.iter().any(|x| x.2.as_deref() == Some(p.as_str()))).map(|(p, _)| *p).collect();
    let broken = strict
        .iter()
        .filter(|(p, _)| paths.contains(p))
        .map(|(p, e)| match e {
            Some(e) => crate::parse::ParseError(format!("{}: {}", p, e.0), e.1, Some(p.to_string()), e.3),
            None => set.parse_errors.iter().find(|e| e.2.as_deref() == Some(p.as_str())).cloned().unwrap(),
        })
        .collect();
    let tainted = crate::modules::importing(&set, &paths);
    let mut checked = crate::check::check_modules_hosts(&set, spa, whole, &crate::modules::hosts_as_keys(&set, hosts));
    if !paths.is_empty() {
        // only the program's own modules that import no broken one: a host's view (MO-14), which renders the program's
        // components, would report what the broken module was to declare
        let kept = |f: &Option<String>| f.as_ref().is_some_and(|x| set.programs.contains_key(x) && !tainted.contains(x));
        checked.diags.retain(|d| kept(&d.file));
        checked.advice.retain(|d| kept(&d.file));
    }
    Ok(PastBroken { set, broken, checked })
}
pub fn app_full(entry: &str, target: Target, module_name: &str, spa: bool, library: bool, whole: bool, hosts: &[String], unchecked: bool, dev: Option<&str>, pick: &[String]) -> String {
    // module keys are POSIX paths (`modules::join_path`); Windows takes `D:/a/b.rx` as it takes `D:\a\b.rx`
    let entry = &entry.replace('\\', "/");
    // every file the program was read from or looked for (its modules, each declaration and package.json, and where a
    // declaration would be, MO-8k): what the result depends on, so a bundler knows when it is stale (`asked`)
    let asked = std::cell::RefCell::new(indexmap::IndexSet::<String>::new());
    let read_noting = |p: &str| {
        asked.borrow_mut().insert(p.to_string());
        read_disk(p)
    };
    let mut j = Json::new();
    j.obj();
    let error = |j: &mut Json, msg: String| j.f_str("error", &msg);
    (|| {
        if read_disk(entry).is_none() {
            return error(&mut j, format!("{entry}: no such file"));
        }
        let mut set = match load_modules(entry, &read_noting) {
            Ok(s) => s,
            Err(e) => {
                // a parse error is a diagnostic like the checker's, with its code (PARSE, or the habit it names) — each broken
                // module's, and what the checker says of the modules that import none of them, as `rxc check` reports them
                // (MO-6g: the build stopped at the first, and a sibling's own error was not said with it)
                let past = check_past_broken(entry, &read_noting, spa, whole, hosts).ok().filter(|p| !p.broken.is_empty());
                let parse_errors = past.as_ref().map_or_else(|| vec![e], |p| p.broken.clone());
                j.key("diagnostics");
                j.arr();
                for e in &parse_errors {
                    let file = e.2.clone().unwrap_or_else(|| entry.to_string());
                    let mut d = crate::serve::parse_error_in(&file, e, read_disk(&file).as_deref());
                    d.msg = Some(crate::serve::parse_message(e).to_string());
                    d.write(&mut j);
                }
                if let Some(p) = &past {
                    p.checked.diags.iter().for_each(|d| d.write(&mut j, Some(&p.set.entry)));
                }
                return j.end();
            }
        };
        if !pick.is_empty() {
            if let Err(e) = pick_records(&mut set, pick) {
                return error(&mut j, format!("{entry}: {e}"));
            }
        }
        let set = set;
        let hosts: Vec<String> = hosts.iter().map(|h| h.replace('\\', "/")).collect();
        let hosts = crate::modules::hosts_as_keys(&set, &hosts); // E-5a: a host is the module whose real path is its own
        let checked = if whole { crate::check::check_modules_hosts(&set, spa, true, &hosts) } else { check_modules(&set, spa) };
        if !checked.diags.is_empty() && !unchecked {
            j.key("diagnostics");
            j.arr();
            checked.diags.iter().for_each(|d| d.write(&mut j, Some(&set.entry)));
            return j.end();
        }
        let out = match crate::emit::compile_dev(&set, &[], true, library, &checked.plans, dev) {
            Ok(o) => o,
            Err(e) => return error(&mut j, format!("{entry}: not compiled: {}", e.0)),
        };
        let mut modules = Json::new();
        modules.obj();
        for (name, module) in &out.files {
            let path = &out.paths[name];
            let text = read_disk(path).unwrap_or_default();
            let l = match lower_view(module, path, target, !spa, module_name, Some((path, &text)), &out.lines[name]) {
                Ok(l) => l,
                Err(e) => return error(&mut j, e),
            };
            modules.key(path);
            modules.obj();
            modules.f_str("code", &l.code);
            modules.key("map");
            match &l.map {
                Some(m) => modules.str(m),
                None => modules.null(),
            }
            modules.f_str("css", &out.module_css[name]);
            modules.end();
        }
        modules.end();
        j.f_str("entry", &set.entry);
        j.f_str("css", &out.css);
        j.key("modules");
        j.raw(&modules.finish());
        if library {
            // CP-4d: the components a JS host may import by name (`import { PersonCard } from "./pages.rx?rx-lib"`)
            let names: Vec<&str> = set.programs[&set.entry]
                .decls
                .iter()
                .filter_map(|d| match d {
                    crate::ast::Decl::Component { name, exported: true, .. } => Some(name.as_str()),
                    _ => None,
                })
                .collect();
            j.f_strs("components", &names);
            // CP-4d: the module's default component, which a file-based router takes as a route file's page
            // (`import Page from "./routes/people.rx?rx-page"`)
            if let Some(page) = set.programs[&set.entry].decls.iter().find_map(|d| match d {
                crate::ast::Decl::Component { name, is_default: true, .. } => Some(name.as_str()),
                _ => None,
            }) {
                j.f_str("page", page);
            }
            // CP-4d (2026-11-25): the entry's exported records of functions — `export route = { loader: …, validateSearch:
            // … }` — each with its keys: what a JS host is handed as a plain record (a file-based router's route options)
            let mut records: indexmap::IndexMap<&str, Vec<&str>> = indexmap::IndexMap::new();
            for d in &set.programs[&set.entry].decls {
                if let crate::ast::Decl::Eq { name, e, exported: true, .. } = d {
                    if let crate::ast::ExprKind::Rec(fields) = &e.k {
                        let keys: Option<Vec<&str>> = fields.iter().map(|f| match f { crate::ast::Field::Kv { key, v } if matches!(v.k, crate::ast::ExprKind::Fn { .. }) => Some(key.as_str()), _ => None }).collect();
                        if let Some(keys) = keys.filter(|k| !k.is_empty()) {
                            records.insert(name, keys);
                        }
                    }
                }
            }
            j.key("records");
            j.obj();
            for (n, keys) in records {
                j.f_strs(n, &keys);
            }
            j.end();
            // MO-13e: every module's signature as the compiler prints it (`//@ signature …`): what a package ships as its
            // `.d.rx`, beside the module's compiled JavaScript
            j.key("signatures");
            j.obj();
            for p in &set.order {
                j.f_str(p, &crate::signature::print_signature(&checked.sigs[p]));
            }
            j.end();
            // MO-13i: the fns whose result is handed to JavaScript in parts; and the modules that hold no state (MO-13g)
            j.key("results");
            j.obj();
            for p in &set.order {
                j.key(p);
                j.obj();
                for (n, x) in &checked.sigs[p].exports {
                    if let crate::signature::ExportSig::Fn { result: Some(r), instantiating: true, .. } = x {
                        j.key(n);
                        r.write(&mut j);
                    }
                }
                j.end();
            }
            j.end();
            j.f_strs("stateless", &stateless(&set));
        }
    })();
    j.f_strs("asked", &asked.into_inner().into_iter().collect::<Vec<_>>());
    j.end();
    j.finish()
}
