//! A program compiled for a bundler (spec/11 CP-4b): every module of the program `entry` starts, through Solid's
//! compiler for `target`, each importing its dependencies by `.rx` path, with the program's stylesheet. What `rxc app`
//! prints and the Node-API build (`src/node.rs`) returns to `@reactivescript/compiler/vite`.
use crate::check::check_modules;
use crate::emit::{compile_checked, lower_view, Target};
use crate::modules::load_target;
use serde_json::{json, Map, Value};
use std::path::Path;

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
pub fn app(entry: &str, target: Target, module_name: &str, spa: bool) -> Value {
    app_as(entry, target, module_name, spa, false)
}
/// CP-4d: `library`, the entry's exports for a JS host (`compile_linked_as`).
pub fn app_as(entry: &str, target: Target, module_name: &str, spa: bool, library: bool) -> Value {
    app_whole(entry, target, module_name, spa, library, false, &[])
}
/// E-5a: `whole`, the program's modules checked as the whole program, with `hosts` the modules a JS host imports with
/// `?rx-lib` (their exported components are applied by JS).
pub fn app_whole(entry: &str, target: Target, module_name: &str, spa: bool, library: bool, whole: bool, hosts: &[String]) -> Value {
    app_with_reader(entry, target, module_name, spa, library, whole, hosts, &read_disk)
}

/// Disk commands can prepare generated declarations before the first lookup.
#[allow(clippy::too_many_arguments)]
pub fn app_with_reader(entry: &str, target: Target, module_name: &str, spa: bool, library: bool, whole: bool, hosts: &[String], read: &dyn Fn(&str) -> Option<String>) -> Value {
    // module keys are POSIX paths (`modules::join_path`); Windows takes `D:/a/b.rx` as it takes `D:\a\b.rx`
    let entry = &entry.replace('\\', "/");
    // every file the program was read from or looked for (its modules, each declaration and package.json, and where a
    // declaration would be, MO-8k): what the result depends on, so a bundler knows when it is stale (`asked`)
    let asked = std::cell::RefCell::new(indexmap::IndexSet::<String>::new());
    let read_noting = |p: &str| {
        asked.borrow_mut().insert(p.to_string());
        read(p)
    };
    let mut result = (|| {
        if read(entry).is_none() {
            return Err(json!({ "error": format!("{entry}: no such file") }));
        }
        let set = load_target(entry, &read_noting, target == Target::Ssr).map_err(|e| {
            // a parse error is a diagnostic like the checker's, with its code (PARSE, or the habit it names)
            let file = e.2.clone().unwrap_or_else(|| entry.to_string());
            let mut d = crate::serve::parse_error_in(&file, &e, read(&file).as_deref());
            d["msg"] = json!(crate::serve::parse_message(&e));
            json!({ "diagnostics": [d] })
        })?;
        let hosts: Vec<String> = hosts.iter().map(|h| h.replace('\\', "/")).collect();
        let hosts = crate::modules::hosts_as_keys(&set, &hosts); // E-5a: a host is the module whose real path is its own
        let checked = if whole { crate::check::check_modules_hosts(&set, spa, true, &hosts) } else { check_modules(&set, spa) };
        if !checked.diags.is_empty() {
            let diagnostics: Vec<_> = checked.diags.iter().map(|d| crate::serve::diagnostic_with_key(&set, d, "msg")).collect();
            return Err(json!({ "diagnostics": diagnostics }));
        }
        let out = compile_checked(&set, &[], true, library, &checked).map_err(|e| json!({ "error": format!("{entry}: not compiled: {}", e.0) }))?;
        let mut modules = Map::new();
        for (name, module) in &out.files {
            let path = &out.paths[name];
            let text = read(path).unwrap_or_default();
            let l = lower_view(module, path, target, module_name, Some((path, &text))).map_err(|e| json!({ "error": e }))?;
            modules.insert(path.clone(), json!({ "code": l.code, "map": l.map, "css": out.module_css[name] }));
        }
        let mut result = json!({ "entry": set.entry, "css": out.css, "modules": modules, "packageTrust": set.package_trust });
        // MO-8l: the refusals a project accepted as advice (`drafts: "advice"`) travel with the build, for the bundler to
        // print: permissive checking is never silent
        if let Some(by) = &set.drafts_advice {
            let accepted: Vec<_> = checked.advice.iter().filter(|d| d.code == "DRAFT_UNDECIDED").map(|d| crate::serve::diagnostic_with_key(&set, d, "msg")).collect();
            result["drafts"] = json!({ "by": by, "accepted": accepted });
        }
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
            result["components"] = json!(names);
            if matches!(target, Target::Dom | Target::Ssr) {
                let mut interfaces = Map::new();
                let mut deps = vec![];
                let mut contracts: std::collections::BTreeMap<String, (String, std::collections::BTreeSet<String>)> = Default::default();
                for path in &set.order {
                    for d in &set.programs[path].decls {
                        let crate::ast::Decl::Import { from, names, resolved: Some(r), .. } = d else { continue };
                        if let Some(dep) = set.signatures.get(r) {
                            // Include imports with no named origin in the exported rows,
                            // e.g. a re-export of an action or a private register.
                            let file = format!("{}.d.rx", r.strip_suffix(".rx").unwrap());
                            contracts.entry(from.clone()).or_insert_with(|| (file, Default::default())).1.extend(names.iter().map(|n| n.name.clone()));
                            deps.push((r.clone(), vec![from.clone()]));
                            for (target, via) in &dep.links {
                                let mut chain = vec![from.clone()];
                                chain.extend_from_slice(via);
                                deps.push((target.clone(), chain));
                            }
                        }
                    }
                }
                result["abi"] = json!(crate::emit::RUNTIME_ABI);
                result["rows"] = json!(crate::packages::CONTRACT_ROWS);
                let mut dependencies = Map::new();
                for (from, (file, names)) in contracts {
                    let text = read_noting(&file).ok_or_else(|| json!({"error": format!("missing {file}")}))?;
                    dependencies.insert(from, json!(crate::packages::ContractRows::new(&file, &text, &read_noting).used(&names)));
                }
                result["dependencies"] = json!(dependencies);
                // contract rows 3 (MO-9): the installed JS declarations a module was checked against (a package's own, a
                // shared `@rx-types` one, a generated draft), by specifier, with the rows of the names it imports. The
                // project's own `rx-types/` and a declaration beside the package's own JS are its author's words, part of
                // what it ships: not an installation that can change under it.
                let mut declared: std::collections::BTreeMap<String, (String, std::collections::BTreeSet<String>)> = Default::default();
                for path in &set.order {
                    for d in &set.programs[path].decls {
                        let crate::ast::Decl::Import { from, names, declared: Some(dts), declared_key, .. } = d else { continue };
                        // Even shared declarations can describe distinct installations.
                        if let Some(key) = declared_key { deps.push((key.clone(), vec![from.clone()])); }
                        if from.starts_with('.') || from.starts_with('/') || !dts.contains("/node_modules/") { continue; }
                        declared.entry(from.clone()).or_insert_with(|| (dts.clone(), Default::default())).1.extend(names.iter().map(|n| n.name.clone()));
                    }
                }
                let mut declarations = Map::new();
                for (from, (file, names)) in declared {
                    let text = read_noting(&file).ok_or_else(|| json!({"error": format!("missing {file}")}))?;
                    let rows = crate::packages::DeclarationRows::new(&text).ok_or_else(|| json!({"error": format!("{file} is no declaration file")}))?;
                    let mut entry = json!({ "rows": rows.used(&names) });
                    if set.generated.contains(&file) { entry["generated"] = json!(true); }
                    declarations.insert(from, entry);
                }
                result["declarations"] = json!(declarations);
                let identities = crate::packages::identities(&deps);
                if !identities.is_empty() { result["identities"] = json!(identities); }
                deps.sort_by_key(|(_, via)| via.len());
                // The server only needs signatures for the target comparison.
                // Do not project the whole TypeScript graph twice per entry.
                if target == Target::Ssr {
                    for path in &set.order {
                        let signature = crate::signature::print_package_signature(&checked.sigs[path], &deps);
                        interfaces.insert(path.clone(), json!({ "signature": signature }));
                    }
                    result["interfaces"] = json!(interfaces);
                    return Ok(result);
                }
                for p in crate::project::project_modules_with(&set, Some("__rx_prelude")) {
                    let Some(program) = set.programs.get(&p.rx) else { continue };
                    let sig = &checked.sigs[&p.rx];
                    let signature = crate::signature::print_package_signature(sig, &deps);
                    crate::signature::parse_signature(&signature, &p.rx).map_err(|e| json!({ "error": e.0 }))?;
                    let imports: Vec<_> = program.decls.iter().filter_map(|d| match d {
                        crate::ast::Decl::Import { from, .. } => Some(from),
                        _ => None,
                    }).collect();
                    let runtime_imports: Vec<_> = program.decls.iter().filter_map(|d| match d {
                        crate::ast::Decl::Import { from, type_only: false, resolved: None, .. } if from.starts_with('.') && from != "./prelude" => Some(from),
                        _ => None,
                    }).collect();
                    let type_map = p.diagnostic_map(&set.sources[&p.rx]);
                    interfaces.insert(p.rx, json!({ "signature": signature, "projection": p.code, "typeMap": type_map, "imports": imports, "helpers": runtime_imports, "exports": sig.exports.len() }));
                }
                result["interfaces"] = json!(interfaces);
                result["prelude"] = json!(crate::project::PRELUDE);
            }
        }
        Ok(result)
    })()
    .unwrap_or_else(|e| e);
    result["asked"] = json!(asked.into_inner().into_iter().collect::<Vec<_>>());
    result
}
