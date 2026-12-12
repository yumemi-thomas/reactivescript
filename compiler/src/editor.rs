//! Per-worker editor state. Resolution runs on every load, even when the
//! parsed text is unchanged. The loader mutates a copy of the unlinked AST.
//! A module consumes only direct signatures and JS declarations (MO-3).
use crate::ast::{Decl, Program};
use crate::check::{Checker, Diagnostic, Opts};
use crate::modules::ModuleSet;
use crate::parse::{parse_program_recovering, ParseError};
use crate::signature::{ExportSig, ModSig};
use serde_json::{json, Value};
use std::cell::RefCell;
use std::collections::HashMap;

type Parsed = (Program, Vec<ParseError>);
type Disk<'a> = &'a dyn Fn(&str) -> Option<String>;

#[derive(Default)]
pub(crate) struct Workspace {
    parsed: HashMap<String, (String, Parsed)>,
    checked: HashMap<String, Entry>,
}

struct Entry {
    source: String,
    spa: bool,
    inputs: Vec<Input>,
    lines: Vec<usize>,
    signature: ModSig,
    diagnostics: Vec<Diagnostic>,
    symbols: Vec<Value>,
    fixes: Vec<Value>,
}

#[derive(PartialEq)]
enum Input {
    Native(String, Option<Vec<Imported>>),
    Declaration(String, Option<String>),
    Unresolved,
}

#[derive(PartialEq)]
struct Imported {
    export: Option<ExportSig>,
    origin: Option<String>,
}

thread_local! {
    static WORKSPACE: RefCell<Workspace> = RefCell::default();
}

pub(crate) fn session<T>(incremental: bool, run: impl FnOnce(&mut Workspace) -> T) -> T {
    if !incremental {
        return run(&mut Workspace::default());
    }
    WORKSPACE.with(|cache| {
        let mut state = cache.borrow_mut();
        // Bound retention across closed projects and evict both halves together.
        if state.parsed.len() > 4096 {
            *state = Workspace::default();
        }
        run(&mut state)
    })
}

impl Workspace {
    pub fn load(
        &mut self,
        file: &str,
        read: Disk,
        parsed: &mut Vec<String>,
    ) -> Result<ModuleSet, ParseError> {
        let cache = RefCell::new((&mut self.parsed, parsed));
        let parse = |path: &str, text: &str| {
            let mut cache = cache.borrow_mut();
            if let Some((old, ast)) = cache.0.get(path) {
                if old == text {
                    return ast.clone();
                }
            }
            let ast = parse_program_recovering(text);
            cache.0.insert(path.into(), (text.into(), ast.clone()));
            cache.1.push(path.into());
            ast
        };
        crate::modules::load(file, read, Some(&parse), false)
    }

    pub fn check(
        &mut self,
        set: &ModuleSet,
        spa: bool,
        read: Disk,
        out: &mut Value,
    ) -> Vec<Diagnostic> {
        let mut sigs = crate::check::type_signatures(&set);
        let mut diagnostics = set.diags.clone();
        let mut checked = vec![];
        for path in &set.order {
            let program = &set.programs[path];
            // The checker only consults the named imports. Keep origin identity,
            // but a line move affects existing diagnostic text, not semantics.
            let mut lines = Vec::new();
            let inputs = program
                .decls
                .iter()
                .filter_map(|d| match d {
                    Decl::Import {
                        resolved: Some(p),
                        names,
                        ..
                    } => {
                        let used = sigs.get(p).map(|sig| {
                            names
                                .iter()
                                .map(|n| {
                                    let origin = sig.origins.get(&n.name);
                                    lines.push(origin.map_or(0, |(_, l)| *l));
                                    Imported {
                                        export: sig.exports.get(&n.name).cloned(),
                                        origin: origin.map(|(key, _)| key.clone()),
                                    }
                                })
                                .collect()
                        });
                        Some(Input::Native(p.clone(), used))
                    }
                    Decl::Import {
                        declared: Some(p), ..
                    } => Some(Input::Declaration(p.clone(), read(p))),
                    Decl::Import { .. } => Some(Input::Unresolved),
                    _ => None,
                })
                .collect::<Vec<_>>();
            let source = &set.sources[path];
            let hit = self.checked.get(path).is_some_and(|e| {
                e.spa == spa
                    && e.source == *source
                    && e.inputs == inputs
                    && (e.diagnostics.is_empty() || e.lines == lines)
            });
            if !hit {
                let mut checker = Checker::new(Opts {
                    file: Some(path.clone()),
                    sigs: &sigs,
                    declarations: &set.declarations,
                    spa,
                    whole: false,
                });
                checker.capture_sites();
                checker.run(program);
                let signature = checker.signature(program);
                let diagnostics = std::mem::take(&mut checker.diags);
                let (symbols, fixes) = checker.editor_facts(source);
                self.checked.insert(
                    path.clone(),
                    Entry {
                        source: source.clone(),
                        spa,
                        inputs,
                        lines,
                        signature,
                        diagnostics,
                        symbols,
                        fixes,
                    },
                );
                checked.push(path);
            }
            let entry = &self.checked[path];
            let mut signature = entry.signature.clone();
            if hit {
                // Forward current coordinates through a cached barrel as well.
                for d in &program.decls {
                    if let Decl::Import {
                        reexport: true,
                        type_only: false,
                        names,
                        resolved: Some(p),
                        ..
                    } = d
                    {
                        for n in names {
                            if let (Some(origin), Some(current)) = (
                                signature.origins.get_mut(&n.alias),
                                sigs.get(p).and_then(|s| s.origins.get(&n.name)),
                            ) {
                                *origin = current.clone();
                            }
                        }
                    }
                }
            }
            sigs.insert(path.clone(), signature);
            diagnostics.extend(entry.diagnostics.iter().cloned());
        }
        if let Some(entry) = self
            .checked
            .get(&set.entry)
            .filter(|_| set.programs.contains_key(&set.entry))
        {
            let mut symbols = entry.symbols.clone();
            for s in &mut symbols {
                if s["imported"] == true {
                    s["trace"] = json!(trace(
                        set,
                        read,
                        s["name"].as_str().unwrap(),
                        s["line"].as_u64().unwrap_or(0) as usize
                    ));
                }
            }
            out["symbols"] = Value::Array(symbols);
            out["fixes"] = json!(entry.fixes);
        }
        out["stats"]["checked"] = json!(checked);
        diagnostics
    }
}

// Trace the current graph, not cached coordinates. An unchanged export may
// now be reached through a different barrel, or a relocated package copy.
fn trace(set: &ModuleSet, read: Disk, alias: &str, line: usize) -> Vec<Value> {
    let mut result = vec![];
    let mut path = set.entry.clone();
    let mut name = alias.to_owned();
    let mut seen = std::collections::HashSet::new();
    while seen.insert((path.clone(), name.clone())) {
        if let Some(p) = set.programs.get(&path) {
            let root = path == set.entry;
            if !root {
                if let Some(d) = p
                    .decls
                    .iter()
                    .find(|d| d.exported() && d.name() == Some(&name))
                {
                    result.push(json!({"file":path,"line":d.line(),"name":name}));
                    break;
                }
            }
            let edge = p.decls.iter().find_map(|d| {
                let Decl::Import {
                    names,
                    resolved,
                    declared,
                    reexport,
                    ..
                } = d
                else {
                    return None;
                };
                if root && d.line() != line || !root && !reexport {
                    return None;
                }
                let n = names.iter().find(|n| n.alias == name)?;
                Some((
                    resolved.as_ref().or(declared.as_ref())?.clone(),
                    n.name.clone(),
                    d.line(),
                ))
            });
            let Some((to, next, at)) = edge else { break };
            if !root {
                result.push(json!({"file":path,"line":at,"name":name}));
            }
            path = to;
            name = next;
            continue;
        }
        if let Some(rows) = set.declarations.get(&path) {
            if let Some(row) = rows.iter().find(|d| d.name() == name) {
                result.push(json!({"file":path,"line":row.line(),"name":name}));
            }
            break;
        }
        // A package signature can point to a second installed declaration
        // which the loader didn't have to open to check this module.
        let Some(stem) = path.strip_suffix(".rx") else {
            break;
        };
        let file = format!("{stem}.d.rx");
        let Some(src) = read(&file) else { break };
        let parsed;
        let sig = if let Some(sig) = set.signatures.get(&path) {
            sig
        } else {
            let Ok(sig) = crate::signature::parse_package_signature(&src, &path, read, false)
            else {
                break;
            };
            parsed = sig;
            &parsed
        };
        if let Some(line) = crate::signature::export_line(&src, sig, &name) {
            result.push(json!({"file":file,"line":line,"name":name}));
        }
        let Some((key, _)) = sig.origins.get(&name) else {
            break;
        };
        let Some((origin, original)) = key.rsplit_once('#') else {
            break;
        };
        path = origin.to_string();
        name = original.to_string();
    }
    result
}
