//! Per-worker editor state. Resolution runs on every load, even when the
//! parsed text is unchanged. The loader mutates a copy of the unlinked AST.
//! A module consumes only direct signatures and JS declarations (MO-3).
use crate::ast::{Decl, Program};
use crate::check::{Checker, Opts};
use crate::diag::Diagnostic;
use crate::modules::ModuleSet;
use crate::parse::parse_program_recovering;
use crate::scan::ParseError;
use crate::signature::{ExportSig, ModSig, TypeViews};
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
    drafts_advice: Option<String>,
    inputs: Vec<Input>,
    lines: Vec<usize>,
    signature: ModSig,
    diagnostics: Vec<Diagnostic>,
    advice: Vec<Diagnostic>,
    symbols: Vec<Value>,
    fixes: Vec<Value>,
}

#[derive(PartialEq)]
enum Input {
    /// an `.rx` module, what this one uses of it, and whether it was refused at the analysis limit (CP-9b)
    Native(String, Option<Vec<Imported>>, bool),
    // A shared declaration can stay byte-identical while its import starts
    // naming a different installation's error class or context.
    Declaration(String, Option<String>, Option<String>),
    Unresolved,
}

#[derive(PartialEq)]
struct Imported {
    export: Option<ExportSig>,
    // A type can share a name with a runtime binding. Forwarding that
    // binding forwards the type too, even on a value-only edge.
    ty: Option<TypeViews>,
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
    ) -> Result<ModuleSet, (ParseError, crate::ast::Span)> {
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
    ) -> (Vec<Diagnostic>, Vec<Diagnostic>) {
        let mut sigs = crate::check::type_signatures(&set);
        let mut diagnostics = set.diags.clone();
        let mut advice = vec![];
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
                                        ty: sig.types.get(&n.name).cloned(),
                                        origin: origin.map(|(key, _)| key.clone()),
                                    }
                                })
                                .collect()
                        });
                        Some(Input::Native(p.clone(), used, sigs.get(p).is_some_and(|s| s.cut)))
                    }
                    Decl::Import {
                        declared: Some(p), declared_key, ..
                    } => Some(Input::Declaration(p.clone(), declared_key.clone(), crate::ts::texts(p, &set.declarations, read))),
                    Decl::Import { .. } => Some(Input::Unresolved),
                    _ => None,
                })
                .collect::<Vec<_>>();
            let source = &set.sources[path];
            let hit = self.checked.get(path).is_some_and(|e| {
                e.spa == spa
                    && e.drafts_advice == set.drafts_advice
                    && e.source == *source
                    && e.inputs == inputs
                    && (e.diagnostics.is_empty() || e.lines == lines)
            });
            if !hit {
                let mut checker = Checker::new(Opts {
                    file: Some(path.clone()),
                    sigs: &sigs,
                    declarations: &set.declarations,
                    generated: Some(&set.generated),
                    drafts_advice: set.drafts_advice.as_deref(),
                    spa,
                    whole: false,
                });
                checker.capture_sites();
                let signature = checker.checked(program, |checker| checker.signature(program));
                checker.refuse_deep();
                let signature = ModSig { cut: checker.is_cut(), ..signature };
                let (diagnostics, advice) = checker.said();
                let (symbols, fixes) = checker.editor_facts(source, program, &diagnostics);
                self.checked.insert(
                    path.clone(),
                    Entry {
                        source: source.clone(),
                        spa,
                        drafts_advice: set.drafts_advice.clone(),
                        inputs,
                        lines,
                        signature,
                        diagnostics,
                        advice,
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
            advice.extend(entry.advice.iter().cloned());
        }
        if let Some(entry) = self
            .checked
            .get(&set.entry)
            .filter(|_| set.programs.contains_key(&set.entry))
        {
            let mut symbols = entry.symbols.clone();
            let mut published = HashMap::new();
            for s in &mut symbols {
                if s["imported"] == true {
                    s["trace"] = json!(trace(
                        &mut published,
                        set,
                        read,
                        s["name"].as_str().unwrap(),
                        s["line"].as_u64().unwrap_or(0) as usize
                    ));
                }
            }
            out["symbols"] = Value::Array(symbols);
            let mut fixes = entry.fixes.clone();
            import_fixes(set, &sigs, &diagnostics, &mut fixes);
            out["fixes"] = Value::Array(fixes);
        }
        out["stats"]["checked"] = json!(checked);
        (diagnostics, advice)
    }
}

// Suggestions depend on the whole public name list, including names the
// importer does not use. Recompute them even on an incremental checker hit.
fn import_fixes(set: &ModuleSet, sigs: &indexmap::IndexMap<String, ModSig>, diagnostics: &[Diagnostic], fixes: &mut Vec<Value>) {
    let missing: Vec<_> = diagnostics.iter().filter(|d| d.code == "NOT_EXPORTED" && d.file.as_ref() == Some(&set.entry))
        .map(|d| d.span).collect();
    if missing.is_empty() { return; }
    let offsets = crate::text::utf16_index(&set.sources[&set.entry]);
    for decl in &set.programs[&set.entry].decls {
        let Decl::Import { names, reexport: false, resolved, declared, type_only, .. } = decl else { continue };
        for n in names {
            if !missing.contains(&n.name_span) || n.name == "default" || n.name.chars().count() < 3 { continue; }
            let mut candidates = Vec::new();
            if let Some(sig) = resolved.as_ref().and_then(|p| sigs.get(p)) {
                for (name, export) in &sig.exports {
                    if matches!(export, ExportSig::Type { .. }) == *type_only { candidates.push(name.as_str()); }
                }
            } else if let Some(rows) = declared.as_ref().and_then(|p| set.declarations.get(p)) {
                for row in rows {
                    if matches!(row, crate::declare::JsDecl::Type { .. }) == *type_only { candidates.push(row.name()); }
                }
            }
            let mut near = candidates.into_iter().filter(|name| *name != "default" && one_edit(&n.name, name));
            let Some(name) = near.next() else { continue };
            if near.next().is_some() || names.iter().any(|other| other.name == name) { continue; }
            // A local use still refers to the old binding. Keep it valid.
            let text = if n.alias_span == n.name_span { format!("{name} as {}", n.alias) } else { name.to_string() };
            fixes.push(json!({
                "code": "NOT_EXPORTED", "line": decl.line(), "start": offsets[n.name_span.start as usize],
                "end": offsets[n.name_span.end as usize], "title": format!("Import {name} as {}", n.alias), "text": text
            }));
        }
    }
}

// One insertion, deletion, replacement or adjacent transposition.
fn one_edit(a: &str, b: &str) -> bool {
    let a: Vec<_> = a.chars().collect();
    let b: Vec<_> = b.chars().collect();
    let i = a.iter().zip(&b).take_while(|(x, y)| x == y).count();
    match (&a[i..], &b[i..]) {
        ([x, xs @ ..], [y, ys @ ..]) if xs.len() == ys.len() =>
            xs == ys || (xs.first() == Some(y) && ys.first() == Some(x) && xs[1..] == ys[1..]),
        ([_, xs @ ..], ys) if xs == ys => true,
        (xs, [_, ys @ ..]) => xs == ys,
        _ => false,
    }
}

// Trace the current graph, not cached coordinates. An unchanged export may
// now be reached through a different barrel, or a relocated package copy.
type Declarations = indexmap::IndexMap<String, (usize, Option<String>)>;

fn trace(published: &mut HashMap<String, Option<Declarations>>, set: &ModuleSet, read: Disk, alias: &str, line: usize) -> Vec<Value> {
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
                    .find(|d| d.exported() && d.name() == Some(&name) && !matches!(d, Decl::TypeDecl { .. }))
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
                    type_only: false,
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
                    n.alias_span,
                ))
            });
            let Some((to, next, at)) = edge else { break };
            if !root {
                let (line, column) = crate::spans::line_col(&set.sources[&path], at.start);
                result.push(json!({"file":path,"line":line,"column":column,"name":name}));
            }
            path = to;
            name = next;
            continue;
        }
        if let Some(rows) = set.declarations.get(&path) {
            if let Some(row) = rows.iter().find(|d| d.name() == name) {
                result.push(json!({
                    "file": path, "line": row.line(), "name": name,
                    "draft": crate::modules::is_draft(&path, set.generated.contains(&path)),
                    "value": matches!(row, crate::declare::JsDecl::Value { .. })
                }));
            }
            break;
        }
        // A package signature can point to a second installed declaration
        // which the loader didn't have to open to check this module.
        let Some(stem) = path.strip_suffix(".rx") else {
            break;
        };
        let file = format!("{stem}.d.rx");
        // A forwarded package may have hundreds of imports pointing to
        // the same second signature. Index it once per editor response.
        let rows = published.entry(file.clone()).or_insert_with(|| {
            let src = read(&file)?;
            let parsed;
            let sig = if let Some(sig) = set.signatures.get(&path) {
                sig
            } else {
                parsed = crate::signature::parse_package_signature(&src, &path, read, false).ok()?;
                &parsed
            };
            Some(crate::signature::export_lines(&src, sig))
        });
        let Some((line, next)) = rows.as_ref().and_then(|m| m.get(&name)) else { break };
        result.push(json!({"file":file,"line":line,"name":name}));
        let Some(key) = next else { break };
        let Some((origin, original)) = key.rsplit_once('#') else {
            break;
        };
        path = origin.to_string();
        name = original.to_string();
    }
    result
}
