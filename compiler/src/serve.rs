//! `rxc serve`'s requests (spec/11 CP-8e), for a language server: the native binary answers them a line at a time, the
//! WebAssembly build (`wasm.rs`) a call at a time, the same way. `disk` reads a file the editor does not have open.
use crate::text::utf16_index;
use serde_json::{json, Value};
use std::collections::HashMap;

/// One request: `analyze` (`{file, overlays, prelude}`) or `prelude`.
pub fn request(method: &str, params: &Value, disk: &dyn Fn(&str) -> Option<String>) -> Value {
    match method {
        "analyze" => analyze(params, disk),
        "prelude" => json!(crate::project::PRELUDE),
        "boundary" => boundary(params, disk),
        "declaration" => declaration(params, disk),
        // MO-8k: where a package import's declaration is found from `file` (null: none of the four places has one)
        "rows" => rows(params, disk),
        "lookup" => match crate::paths::declaration_lookup(params["file"].as_str().unwrap_or(""), params["spec"].as_str().unwrap_or(""), disk) {
            Ok(file) => json!(file),
            Err(reason) if params["forDraft"] == true => json!({ "unavailable": reason }),
            Err(_) => Value::Null,
        },
        _ => json!({ "error": "unknown method" }),
    }
}

/// `rxc check --json`: a diagnostic with its range (CP-8), for an editor or an agent. Lines are 1-based, columns 0-based in
/// UTF-16 code units, as LSP counts; `start`/`end` are byte offsets; `rule` names the spec rule (spec/99).
pub fn diagnostic_json(set: &crate::modules::ModuleSet, d: &crate::diag::Diagnostic) -> Value {
    diagnostic_with_key(set, d, "message")
}

fn range(src: &str, span: crate::ast::Span) -> Value {
    let (l0, c0) = crate::spans::line_col(src, span.start);
    let (l1, c1) = crate::spans::line_col(src, span.end);
    json!({ "start": { "line": l0, "column": c0 }, "end": { "line": l1, "column": c1 }, "offsets": [span.start, span.end] })
}

// The bundler API predates the editor protocol and uses "msg".
pub(crate) fn diagnostic_with_key(set: &crate::modules::ModuleSet, d: &crate::diag::Diagnostic, key: &str) -> Value {
    let file = d.file.clone().unwrap_or_else(|| set.entry.clone());
    let mut v = json!({ "file": file, "line": d.line, "code": d.code, "rule": d.rule, (key): d.msg });
    if let (Some(src), Some(p)) = (set.sources.get(&file), set.programs.get(&file)) {
        let exact = (!d.span.is_none() && src.get(d.span.start as usize..d.span.end as usize).is_some()).then_some(d.span);
        if let Some(r) = exact.or_else(|| crate::spans::line_range(src, p, d.line.max(1) as usize)) {
            v["range"] = range(src, r);
        }
    }
    v
}

/// A parse error's message without the `file: line n:` it carries (the diagnostic's own fields say where).
pub fn parse_message(e: &crate::scan::ParseError) -> &str {
    e.0.split_once("line ").filter(|(pre, _)| pre.is_empty() || pre.ends_with(": ")).and_then(|(_, r)| r.split_once(": ")).map(|(_, m)| m).unwrap_or(&e.0)
}

pub fn parse_error_in(file: &str, e: &crate::scan::ParseError, src: Option<&str>) -> Value {
    static RULE: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| regex::Regex::new(r"\b([A-Z]+-\d+[a-z]?)\b").unwrap());
    let rule = if e.3 == "STALE_PACKAGE" { "MO-9b".into() } else {
        RULE.captures(&e.0).map(|c| c[1].to_string()).unwrap_or_else(|| "07".into())
    };
    let mut v = json!({ "file": file, "code": e.3, "rule": rule, "message": parse_message(e) });
    if let (Some(at), Some(src)) = (e.1, src) {
        let at = at.min(src.len());
        let end = src[at..].find('\n').map(|j| at + j).unwrap_or(src.len());
        let end = at + src[at..end].trim_end().len();
        let span = crate::ast::Span { start: at as u32, end: end as u32 };
        v["range"] = range(src, span);
        v["line"] = v["range"]["start"]["line"].clone();
    }
    v
}

/// `rxc serve`, one request: `{file, overlays: {path: text}, prelude}` — the file loaded (and its imports) as an editor
/// has them, recovering (CP-8e); its projection with mappings in UTF-16 offsets, and its diagnostics: the parse's, else
/// the checker's.
pub fn analyze(params: &Value, disk: &dyn Fn(&str) -> Option<String>) -> Value {
    let file = params["file"].as_str().unwrap_or_default().to_string();
    let overlays: HashMap<String, String> = params["overlays"].as_object().map(|o| o.iter().filter_map(|(k, v)| Some((k.clone(), v.as_str()?.to_string()))).collect()).unwrap_or_default();
    let inputs = std::cell::RefCell::new(HashMap::<String, Option<String>>::new());
    let read = |p: &str| inputs.borrow_mut().entry(p.into()).or_insert_with(|| overlays.get(p).cloned().or_else(|| disk(p))).clone();
    let editor = params["editor"] == true && params["whole"] != true;
    let mut result = crate::editor::session(editor && params["incremental"] == true, |cache| {
        analyze_loaded(params, file, &read, editor.then_some(cache))
    });
    if editor {
        let mut paths = inputs.into_inner().into_keys().collect::<Vec<_>>();
        paths.sort_unstable();
        result["inputs"] = json!(paths);
    }
    result
}

fn analyze_loaded(params: &Value, file: String, read: &dyn Fn(&str) -> Option<String>, mut editor: Option<&mut crate::editor::Workspace>) -> Value {
    let mut parsed = vec![];
    let loaded = match editor.as_mut() {
        Some(cache) => cache.load(&file, read, &mut parsed),
        None => crate::modules::load_modules_recovering(&file, read),
    };
    let set = match loaded {
        Ok(s) => s,
        Err((e, via)) => {
            let origin = e.2.as_deref().unwrap_or(&file);
            let mut d = parse_error_in(origin, &e, read(origin).as_deref());
            if !via.is_none() && params["all"] != true {
                // An editor publishes ranges in this document. Preserve the
                // failing declaration as a related location on its import.
                let src = read(&file).unwrap_or_default();
                d["origin"] = json!({ "file": origin, "range": d.get("range") });
                d["file"] = json!(file);
                d["range"] = range(&src, via);
                d["line"] = d["range"]["start"]["line"].clone();
            }
            return json!({ "diagnostics": [d] });
        }
    };
    let src = set.sources.get(&file).cloned().unwrap_or_default();
    let prelude = params["prelude"].as_str();
    let mut out = json!({ "code": null, "mappings": [] });
    if let Some(p) = crate::project::project_entry(&set, prelude) {
        let (gi, si) = (utf16_index(&p.code), utf16_index(&src));
        let maps: Vec<[u32; 3]> = p.mappings.iter().map(|m| [gi[m.gen as usize], si[m.src as usize], si[(m.src + m.len) as usize] - si[m.src as usize]]).collect();
        let u = |i: &[u32], a: u32, n: u32| [i[a as usize], i[(a + n) as usize] - i[a as usize]];
        let ranges: Vec<[u32; 4]> = p.ranges.iter().map(|r| { let (g, s) = (u(&gi, r.gen, r.glen), u(&si, r.src, r.len)); [g[0], g[1], s[0], s[1]] }).collect();
        out = json!({ "code": p.code, "mappings": maps, "ranges": ranges });
    }
    // `whole` (E-5a): the loaded modules checked as the whole program, `hosts` the modules a JS host imports with ?rx-lib
    // (as a build is checked, `app.rs`); `all`: every loaded module's diagnostics, not only the file's (`rx-tsc
    // --rx-whole-program`, which checks from each program's entry)
    let all = params["all"].as_bool().unwrap_or(false);
    let hosts: Vec<String> = params["hosts"].as_array().map(|a| a.iter().filter_map(|h| h.as_str().map(|h| h.replace('\\', "/"))).collect()).unwrap_or_default();
    let hosts = crate::modules::hosts_as_keys(&set, &hosts);
    if editor.is_some() { out["stats"] = json!({ "parsed": parsed, "checked": [] }); }
    out["advice"] = json!([]);
    let own: Vec<Value> = if set.parse_errors.iter().any(|e| all || e.2.as_deref() == Some(file.as_str())) {
        set.parse_errors.iter().filter(|e| all || e.2.as_deref() == Some(file.as_str())).map(|e| { let f = e.2.clone().unwrap_or_else(|| file.clone()); let src = set.sources.get(&f).cloned(); parse_error_in(&f, e, src.as_deref()) }).collect()
    } else {
        let spa = params["spa"].as_bool().unwrap_or(false);
        let (diagnostics, advice) = match editor {
            Some(cache) => cache.check(&set, spa, read, &mut out),
            None => {
                let result = crate::check::check_modules_hosts(&set, spa, params["whole"] == true, &hosts);
                (result.diags, result.advice)
            }
        };
        let in_scope = |items: &[crate::diag::Diagnostic]| items.iter()
            .filter(|d| all || d.file.as_ref().unwrap_or(&set.entry) == &file)
            .map(|d| diagnostic_json(&set, d)).collect::<Vec<_>>();
        out["advice"] = Value::Array(in_scope(&advice));
        in_scope(&diagnostics)
    };
    // MO-5, per module: a cycle is found where it closes, so its diagnostic sits on the import that closes it — in another
    // module than the one an editor (or per-module rx-tsc) analyses, which then passed in silence. Each module on the
    // cycle has it, at its own import that goes on around it.
    let mut own = own;
    if !all && !own.iter().any(|d| d["code"] == json!("MODULE_CYCLE")) {
        for d in set.diags.iter().filter(|d| d.code == "MODULE_CYCLE" && d.file.as_deref() != Some(file.as_str())) {
            let chain: Vec<&str> = d.msg.split(": modules may not").next().unwrap_or_default().split(" → ").collect();
            let Some(i) = chain.iter().position(|m| *m == file) else { continue };
            let Some(next) = chain.get(i + 1) else { continue };
            let line = set.programs.get(&file).and_then(|p| p.decls.iter().find_map(|x| match x {
                crate::ast::Decl::Import { resolved: Some(r), line, .. } if r == next => Some(*line as i64),
                _ => None,
            }));
            let Some(line) = line else { continue };
            let mine = crate::diag::Diagnostic { span: crate::ast::Span::NONE, code: d.code.clone(), rule: d.rule.clone(), line, msg: d.msg.clone(), file: Some(file.clone()) };
            own.push(diagnostic_json(&set, &mine));
            break;
        }
    }
    out["diagnostics"] = json!(own);
    // MO-8l: the file that chose `drafts: "advice"` (null: refused), so a tool can say why advice stands for a refusal
    out["drafts"] = json!(set.drafts_advice);
    // TY-6: the `.d.rx` files this load read as module signatures (MO-3, MO-9) — the loader's own provenance, so a
    // boundary check never takes one for a JS declaration, and never skips a JS declaration for what its comment says
    out["signatures"] = json!(set.signatures.keys().map(|k| k.strip_suffix(".rx").map(|s| format!("{s}.d.rx")).unwrap_or_else(|| k.clone())).collect::<Vec<_>>());
    out["modules"] = json!(set.order);
    // MO-8f, MO-8j, TY-6: the declarations this load consumed, each with its importer and the import's text
    out["packageTrust"] = json!(set.package_trust);
    // Record assertions where they were made, even in a transitive .rx dependency.
    let mut unchecked = vec![];
    for file in &set.order {
        for d in &set.programs[file].decls {
            if let crate::ast::Decl::Import { pure: true, type_only: false, resolved: None, declared, names, from, line, .. } = d {
                // Keep the binding, including any rename. A single import
                // can mix declared pure functions and undecided draft rows.
                let bindings: Vec<_> = names.iter().filter(|n| declared.as_ref().is_none_or(|path| {
                    set.declarations.get(path).and_then(|rows| rows.iter().find(|r| r.name() == n.name))
                        .is_some_and(|row| crate::modules::draft_io(path, set.generated.contains(path), row))
                })).map(|n| json!({ "name": n.name, "alias": n.alias })).collect();
                if !bindings.is_empty() || declared.is_none() {
                    unchecked.push(json!({ "file": file, "line": line, "spec": from, "bindings": bindings }));
                }
            }
        }
    }
    out["uncheckedImports"] = json!(unchecked);
    out["declarations"] = json!(set.declaration_uses.iter().map(|u| json!({ "file": u.declaration, "importer": u.importer, "spec": u.spec })).collect::<Vec<_>>());
    out
}


/// `boundary` (`{file, text?, module}`): a TypeScript file that checks a `.d.rx` against the JS module it declares
/// (TY-6): each export's declared row as a type, then the module's real export assigned to it. `checks` maps each
/// assignment's line in `code` (1-based) to the declaration's line and name, so a type error lands on the `.d.rx`.
pub fn boundary(params: &Value, disk: &dyn Fn(&str) -> Option<String>) -> Value {
    let file = params["file"].as_str().unwrap_or_default();
    let module = params["module"].as_str().unwrap_or_default();
    let Some(text) = params["text"].as_str().map(str::to_string).or_else(|| disk(file)) else { return json!({ "error": format!("cannot read {}", file) }) };
    match crate::declare::parse_declarations(&text) {
        Ok(decls) => {
            let (code, checks) = crate::project::boundary_file(&decls, module);
            let overlays: Vec<_> = decls.iter().filter(|d| d.overlay()).map(|d| match d {
                crate::declare::JsDecl::Fn { name, refs, sigs, params, line, ret, rejects, tparams, .. } => {
                    let aliases = crate::contract::js_aliases(&decls, tparams.as_deref());
                    let resolved = ret.as_deref().map(|ty| crate::contract::js_return_type(ty, &aliases));
                    let ret = resolved.as_deref();
                    json!({ "kind": "fn", "name": name, "line": line, "refs": refs, "signals": sigs, "params": params,
                        "promise": rejects.is_some() || ret.and_then(crate::contract::promise_payload).is_some(),
                        "disposer": ret.is_some_and(crate::contract::ty_disposer) })
                }
                crate::declare::JsDecl::Type { name, line, .. } => json!({ "kind": "type", "name": name, "line": line }),
                _ => unreachable!(),
            }).collect();
            json!({ "code": code, "overlays": overlays, "checks": checks.iter().map(|(at, line, name)| json!({ "at": at, "line": line, "name": name })).collect::<Vec<_>>() })
        }
        Err(e) => json!({ "error": e.0 }),
    }
}

/// `declaration` (`{file, text?}`): the `.d.ts` a `.d.rx` stands for (TY-4b), for a JS module that has no TypeScript types
/// of its own: what `rx-tsc` gives TypeScript in its place.
/// MO-8j, TY-7: a declaration file's rows as the parser reads them, for strict declarations: each row's name and kind,
/// the lines it spans (to the next row), whether it says `trusted`, and what running must show for it to be verified
/// (`obligations`, `parse::obligations`): rx-verify reads the same rows, and a record needs a result for each.
pub fn rows(params: &Value, disk: &dyn Fn(&str) -> Option<String>) -> Value {
    use crate::declare::JsDecl;
    let file = params["file"].as_str().unwrap_or_default();
    let Some(text) = params["text"].as_str().map(str::to_string).or_else(|| disk(file)) else { return json!({ "error": format!("cannot read {}", file) }) };
    match crate::declare::parse_declaration_rows(&text) {
        Ok((decls, starts, trusted)) => {
            let last = text.lines().count().max(1);
            let rows: Vec<Value> = decls
                .iter()
                .enumerate()
                .map(|(i, d)| {
                    let line = starts[i];
                    let end = starts.get(i + 1).map(|n| n - 1).unwrap_or(last);
                    let kind = match d {
                        JsDecl::Fn { .. } => "fn",
                        JsDecl::Comp { .. } => "component",
                        JsDecl::Error { .. } => "error",
                        JsDecl::Value { .. } => "const",
                        JsDecl::Type { .. } | JsDecl::From { .. } => "type",
                        JsDecl::Context { .. } => "context",
                    };
                    let mut obligations = crate::declare::obligations(d);
                    let mut inferred = vec![];
                    let mut promise_result = false;
                    let mut cleanup_result = false;
                    if let JsDecl::Fn { params, ptypes, tparams, refs, ret, rejects, .. } = d {
                        let aliases = crate::contract::js_aliases(&decls, tparams.as_deref());
                        let result = ret.as_deref().map(|t| crate::contract::js_return_type(t, &aliases));
                        promise_result = rejects.is_some() || result.as_deref().and_then(crate::contract::promise_payload).is_some();
                        cleanup_result = result.as_deref().is_some_and(|t| t == "VoidFunction" || crate::contract::ty_disposer(t));
                        for (index, path) in crate::contract::js_callback_paths(ptypes, &aliases) {
                            let Some(param) = params.get(index) else { continue };
                            let mut name = param.trim_start_matches("...").to_string();
                            for field in &path { name.push('.'); name.push_str(field); }
                            let claim = format!("callbacks:{name}");
                            if obligations.contains(&claim) { continue; }
                            obligations.push(claim);
                            inferred.push(json!({ "index": index, "path": path, "name": name, "ref": refs.get(index).copied().unwrap_or(false) }));
                        }
                    }
                    let mut row = json!({ "name": d.name(), "kind": kind, "overlay": d.overlay(), "line": line, "end": end, "trusted": trusted.iter().any(|t| *t >= line && *t <= end), "obligations": obligations });
                    if promise_result { row["promiseResult"] = json!(true); }
                    if cleanup_result { row["cleanupResult"] = json!(true); }
                    if !inferred.is_empty() { row["inferredCallbacks"] = json!(inferred); }
                    // MO-11t: what rx-verify runs for each `controls:<value>` claim
                    if let JsDecl::Comp { controls, .. } = d {
                        if !controls.is_empty() { row["controls"] = json!(controls.iter().map(|k| json!({ "value": k.value, "by": k.by, "default": k.default })).collect::<Vec<_>>()); }
                    }
                    row
                })
                .collect();
            json!({ "rows": rows })
        }
        // TY-6: what the file is, by its grammar and not by a comment: one that does not read as a declaration but reads
        // as a module signature (MO-3, `rxc build --lib`'s dist/*.d.rx) is a signature, which the crate reads itself
        Err(e) => {
            if crate::signature::is_signature(&text, &file.replace(".d.rx", ".rx")) { json!({ "error": e.0, "signature": true }) } else { json!({ "error": e.0 }) }
        }
    }
}

pub fn declaration(params: &Value, disk: &dyn Fn(&str) -> Option<String>) -> Value {
    let file = params["file"].as_str().unwrap_or_default();
    let Some(text) = params["text"].as_str().map(str::to_string).or_else(|| disk(file)) else { return json!({ "error": format!("cannot read {}", file) }) };
    match crate::declare::parse_declarations(&text) {
        Ok(decls) if decls.iter().any(crate::declare::JsDecl::overlay) => json!({ "overlay": true }),
        Ok(decls) => json!({ "code": crate::project::declaration_file(&decls) }),
        Err(e) => json!({ "error": e.0 }),
    }
}
