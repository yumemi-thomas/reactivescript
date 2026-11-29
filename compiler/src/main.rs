//! `rxc`: the crate's command line.
//!
//!   rxc check file.rx...   diagnostics, as `ref/check.ts` prints them (`--spa`, `--whole-program`: see below)
//!   rxc check --json file.rx...
//!                          the same as `{diagnostics: [{file, line, range, code, rule, message}], advice: […]}`, ranges per CP-8;
//!                          `advice` (99, the advisory rows) is about a correct program and never fails the check
//!   rxc project app.rx     TY-1c: the program's TSX projection, each file with its mappings onto the `.rx`
//!                          (`[generated offset, source offset, length]`, CP-8), and the prelude it imports; with no
//!                          file, reads `[{id, entry, files}]` on stdin, as `conform` does (`ref/crate.ts --project`)
//!   rxc project --store [--prelude path] a.rx…
//!                          CP-8g: each module's projection as a TypeScript content mapper's store, `{files: {path:
//!                          {source, text, extension, mappings}}}`, segments flattened, in UTF-8 bytes (mapper.rs)
//!   rxc mapper             CP-8g: the content mapper a checker starts, answering `transform` from that store
//!   rxc serve              for a language server: one JSON request a line on stdin, `{id, method: "analyze", params:
//!                          {file, overlays, prelude}}`, answered a line each with the file's projection (mappings in
//!                          UTF-16 offsets; `ranges`, `[generated, length, source, length]`) and its diagnostics, the parse recovering (CP-8e); `method: "prelude"` too (`serve.rs`; `wasm.rs` answers the
//!                          same requests as WebAssembly)
//!   rxc model file.rx...   the resolved model (CP-6) of each module, as JSON
//!   rxc conform            reads `[{id, entry, files: {path: source}}]` on stdin and prints, per program, every module's
//!                          AST, the diagnostics, the printed signatures and the models: what `ref/crate.ts` compares.
//!                          `conformance: true` in a request (here, `lower`, `project`): a scenario's program, where
//!                          `fetch` and `fail` are the scenario prelude's (11 CP-4c)
//!   rxc lower              reads `[{id, entry, files, extra: [statements], renderer}]` on stdin and prints, per program,
//!                          each compiled module through Solid's compiler for the universal (over `renderer`), dom and ssr
//!                          targets, and the stylesheet: what `ref/crate.ts --lower` compares and `ref/compile/run.ts`
//!                          runs with `RX_CRATE=1`. With `maps: true`, also each module's source maps onto its `.rx`.
//!   rxc compile app.rx --out dir [--target dom|ssr|universal] [--module-name name] [--spa]
//!                          checks the program and writes each module's JavaScript for `target` (default dom) with its
//!                          source map, and the stylesheet (`style.css`), into `dir`.
//!   rxc app app.rx [--target dom|ssr|universal] [--module-name name] [--spa]
//!                          for a bundler plugin: prints `{entry, css, modules: {path: {code, map}}}`, each module importing
//!                          its dependencies by `.rx` path, or `{diagnostics: [...]}` / `{error}`.
//!   --dev [--root dir]     (compile, app) a development build (spec/14 DEV-1): each source created under its key, its
//!                          module relative to `dir` (the cwd by default); `lower` takes `dev: "<root>"`.
//!   --spa                  (check, compile, app) a client-only build: a reader with no `loading` above it that can
//!                          have no value yet is an error, as its first load would show nothing (08 CN-3d).
//!   --whole-program        (check) the modules loaded are the whole program: a kept `peek` of a prop or a provision is
//!                          decided by every application and provision in them (E-5a); `conform` takes `whole: true`.
//!   --host m.rx            (with --whole-program) a module a JS host imports with ?rx-lib (CP-4d): JS applies its
//!                          exported components with props the program cannot see; `conform` takes `hosts`.

use reactivescript::app::{self, read_disk};
use reactivescript::check::{check_modules, check_modules_hosts};
use reactivescript::emit::{lower_view, Target};
use reactivescript::parse::parse_stmts;
use reactivescript::project::{names_misplaced, project_modules, unverified, PRELUDE};
use reactivescript::modules::{load_conformance, load_modules};
use reactivescript::serve;
use reactivescript::signature::print_signature;
use reactivescript::json::Json;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::Read;
use std::path::Path;


fn abs(f: &str) -> String {
    // module keys are POSIX paths (`modules::join_path`), on Windows too
    std::path::absolute(f).map(|p| p.to_string_lossy().into_owned()).unwrap_or_else(|_| f.to_string()).replace('\\', "/")
}

/// A request's program: a conformance build's (CP-4c) where the request says so.
fn load_request(r: &Value, entry: &str, read: &dyn Fn(&str) -> Option<String>) -> Result<reactivescript::modules::ModuleSet, reactivescript::parse::ParseError> {
    if r["conformance"] == json!(true) { load_conformance(entry, read) } else { load_modules(entry, read) }
}

fn conform_one(r: &Value, entry: &str, files: &HashMap<String, String>, spa: bool, whole: bool, hosts: &[String]) -> String {
    let read = |p: &str| files.get(p).cloned();
    let set = match load_request(r, entry, &read) {
        Ok(s) => s,
        Err(e) => return error_json("error", &e.0),
    };
    let asts: Vec<String> = set.order.iter().map(|p| reactivescript::json::program(&set.programs[p])).collect();
    let checked = check_modules_hosts(&set, spa, whole, hosts); // 08 CN-3d: a client-only build where the request says so; E-5a: the whole program
    let mut j = Json::new();
    j.obj();
    j.key("spans");
    j.obj();
    for p in &set.order {
        let mut bad = reactivescript::spans::check_spans(&set.sources[p], &set.programs[p]);
        // CP-8e: on a program that parses, the editor's parse is the same parse, with nothing to recover from
        let (rp, errs) = reactivescript::parse::parse_program_recovering(&set.sources[p]);
        if !errs.is_empty() {
            bad.push(format!("the editor's parse recovered from {} error(s) in a program that parses: {}", errs.len(), errs[0].0));
        } else if reactivescript::parse::parse_program(&set.sources[p]).ok().is_none_or(|x| reactivescript::json::program(&x) != reactivescript::json::program(&rp)) {
            bad.push("the editor's parse gives another tree".into());
        }
        if !bad.is_empty() {
            j.f_strs(p, &bad);
        }
    }
    j.end();
    j.f_strs("order", &set.order);
    j.key("asts");
    j.obj();
    for (p, ast) in set.order.iter().zip(&asts) {
        j.key(p);
        j.raw(ast);
    }
    j.end();
    j.key("diags");
    j.arr();
    checked.diags.iter().for_each(|d| d.write(&mut j, None));
    j.end();
    j.key("advice");
    j.arr();
    checked.advice.iter().for_each(|d| d.write(&mut j, None));
    j.end();
    j.key("sigs");
    j.obj();
    for p in &set.order {
        j.f_str(p, &print_signature(&checked.sigs[p]));
    }
    j.end();
    j.key("models");
    j.obj();
    for (p, m) in &checked.models {
        j.key(p);
        m.write(&mut j, None);
    }
    j.end();
    j.end();
    j.finish()
}
/// `{ "<key>": "<msg>" }`.
fn error_json(key: &str, msg: &str) -> String {
    let mut j = Json::new();
    j.obj();
    j.f_str(key, msg);
    j.end();
    j.finish()
}
/// A request's answer (an object's text) with the request's `id` after what it holds, as `v["id"] = r["id"]` put it.
fn with_id(answer: &str, r: &Value) -> String {
    let id = serde_json::to_string(&r["id"]).expect("an id is JSON");
    let body = answer.strip_suffix('}').expect("an answer is an object");
    if body == "{" { format!("{{\"id\":{id}}}") } else { format!("{body},\"id\":{id}}}") }
}
/// Each request's answer (with its `id`) written to stdout as it is made, between `open` and `close`, a comma between two,
/// and a line end: the JSON the whole array printed at once was.
fn answers(open: &str, req: &[Value], close: &str, one: impl Fn(&Value) -> String) {
    use std::io::Write;
    let mut o = std::io::BufWriter::new(std::io::stdout().lock());
    let _ = o.write_all(open.as_bytes());
    for (i, r) in req.iter().enumerate() {
        if i > 0 {
            let _ = o.write_all(b",");
        }
        let _ = o.write_all(with_id(&one(r), r).as_bytes());
    }
    let _ = writeln!(o, "{close}");
}
fn panic_text(e: &(dyn std::any::Any + Send)) -> String {
    e.downcast_ref::<String>().cloned().or_else(|| e.downcast_ref::<&str>().map(|s| s.to_string())).unwrap_or_default()
}

/// TY-1c: each module's projection with its mappings onto the `.rx` (CP-8), and how many of them fail to hold (none).
fn project_one(r: &Value, entry: &str, files: &HashMap<String, String>) -> String {
    let read = |p: &str| files.get(p).cloned();
    let set = match load_request(r, entry, &read) {
        Ok(s) => s,
        Err(e) => return error_json("error", &e.0),
    };
    let mut j = Json::new();
    projection_json(&mut j, &set, false);
    j.finish()
}
/// `prelude`: the prelude's text after the files.
fn projection_json(j: &mut Json, set: &reactivescript::modules::ModuleSet, prelude: bool) {
    let triples = |j: &mut Json, k: &str, xs: &mut dyn Iterator<Item = [u32; 3]>| {
        j.key(k);
        j.arr();
        for x in xs {
            j.arr();
            x.iter().for_each(|n| j.int(n));
            j.end();
        }
        j.end();
    };
    j.obj();
    j.key("files");
    j.arr();
    for p in project_modules(set).iter() {
        let bad = set.sources.get(&p.rx).map(|src| unverified(p, src).len()).unwrap_or(0);
        // CP-8: each name the occurrence the syntax tree says it is
        let names = match (set.sources.get(&p.rx), set.programs.get(&p.rx)) {
            (Some(src), Some(prog)) => Some(names_misplaced(p, prog, src)),
            _ => None,
        };
        let (n, amb, own, mis) = names.map(|c| (c.names, c.ambiguous, c.own_ambiguous, c.misplaced.iter().map(|m| [m.gen, m.src, m.len]).collect::<Vec<_>>())).unwrap_or_default();
        j.obj();
        j.f_str("path", &p.path);
        j.f_str("rx", &p.rx);
        j.f_str("code", &p.code);
        j.key("lines");
        j.arr();
        p.lines.iter().for_each(|l| j.int(l));
        j.end();
        triples(j, "mappings", &mut p.mappings.iter().map(|m| [m.gen, m.src, m.len]));
        j.key("ranges");
        j.arr();
        for r in &p.ranges {
            j.arr();
            [r.gen, r.glen, r.src, r.len].iter().for_each(|n| j.int(n));
            j.end();
        }
        j.end();
        j.f_int("unverified", bad);
        j.f_int("names", n);
        j.f_int("ambiguous", amb);
        j.f_int("own_ambiguous", own);
        triples(j, "misplaced", &mut mis.into_iter());
        j.end();
    }
    j.end();
    if prelude {
        j.f_str("prelude", PRELUDE);
    }
    j.end();
}

fn lower_one(r: &Value) -> String {
    let files: HashMap<String, String> = r["files"].as_object().unwrap().iter().map(|(k, v)| (k.clone(), v.as_str().unwrap().to_string())).collect();
    let entry = r["entry"].as_str().unwrap();
    let read = |p: &str| files.get(p).cloned();
    let set = match load_request(r, entry, &read) {
        Ok(s) => s,
        Err(e) => return error_json("error", &e.0),
    };
    if !check_modules(&set, false).diags.is_empty() {
        return "{\"refused\":true}".into();
    }
    // a handler row that does not parse runs nothing (ref/compile/run.ts)
    let extra: Vec<_> = r["extra"].as_array().map(|xs| xs.iter().map(|x| parse_stmts(x.as_str().unwrap()).unwrap_or_default()).collect()).unwrap_or_default();
    // 14 DEV-1a: `dev`, a development build's project root ("": module paths as they are)
    let out = match reactivescript::emit::compile_dev(&set, &extra, false, false, &Default::default(), r["dev"].as_str()) {
        Ok(o) => o,
        Err(e) => return error_json("compileError", &e.0),
    };
    let renderer = r["renderer"].as_str().unwrap_or("@solidjs/web");
    let with_maps = r["maps"].as_bool().unwrap_or(false);
    let mut maps: Vec<(&String, Vec<(&str, String)>)> = vec![];
    let mut j = Json::new();
    j.obj();
    j.f_str("entry", &out.entry);
    j.f_str("css", &out.css);
    j.key("files");
    j.obj();
    for (name, module) in &out.files {
        let path = &out.paths[name];
        let rx = with_maps.then(|| (path.as_str(), files.get(path).map(|s| s.as_str()).unwrap_or("")));
        let mut m = vec![];
        j.key(name);
        j.obj();
        for (k, target, module_name) in [("universal", Target::Universal, renderer), ("dom", Target::Dom, "@solidjs/web"), ("ssr", Target::Ssr, "@solidjs/web")] {
            j.key(k);
            match lower_view(module, name, target, module_name, rx) {
                Ok(l) => {
                    if let Some(map) = l.map {
                        m.push((k, map));
                    }
                    j.str(&l.code);
                }
                Err(e) => {
                    j.obj();
                    j.f_str("error", &e);
                    j.end();
                }
            }
        }
        j.end();
        maps.push((name, m));
    }
    j.end();
    if with_maps {
        j.key("maps");
        j.obj();
        for (name, m) in maps {
            j.key(name);
            j.obj();
            for (k, map) in m {
                j.f_str(k, &map);
            }
            j.end();
        }
        j.end();
    }
    j.end();
    j.finish()
}

/// A parse error as `rxc check` prints a diagnostic: `file:line:column: error CODE [rule] message`, the message without the
/// `file: line n:` it carries.
fn parse_error_text(f: &str, e: &reactivescript::parse::ParseError) -> String {
    let d = parse_error_json(f, e);
    let msg = serve::parse_message(e);
    let at = match &d.range {
        Some(r) => format!("{}:{}", r.start.0, r.start.1 + 1),
        None => "1".into(),
    };
    format!("{}:{}: error {} [{}] {}", d.file, at, e.3, d.rule, msg)
}
/// A parse error as `serve::Diagnostics` writes a diagnostic: from where the parser stopped to the end of that line.
fn parse_error_json(f: &str, e: &reactivescript::parse::ParseError) -> serve::Diag {
    let file = e.2.clone().unwrap_or_else(|| abs(f));
    let src = read_disk(&file);
    serve::parse_error_in(&file, e, src.as_deref())
}
/// 14 DEV-1a: `--dev [--root dir]`, a development build whose keys' modules are relative to `dir` (the cwd by default).
fn dev_root(args: &[String]) -> Option<String> {
    if !args.iter().any(|a| a == "--dev") {
        return None;
    }
    let root = args.iter().position(|a| a == "--root").and_then(|i| args.get(i + 1)).map(|r| abs(r)).unwrap_or_else(|| abs("."));
    Some(root.trim_end_matches("/.").to_string())
}
fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    // 08 CN-3d: a client-only build (dom, not hydratable)
    let spa = args.iter().any(|a| a == "--spa");
    let whole = args.iter().any(|a| a == "--whole-program"); // E-5a
    // E-5a, whole program: `--host m.rx` names a module a JS host imports with ?rx-lib (CP-4d): JS applies its components
    let hosts: Vec<String> = args.windows(2).filter(|w| w[0] == "--host").map(|w| abs(&w[1])).collect();
    let Some(cmd) = args.first() else {
        eprintln!("usage: rxc check|model file.rx... | rxc conform < request.json");
        std::process::exit(2);
    };
    match cmd.as_str() {
        "conform" => {
            let mut input = String::new();
            std::io::stdin().read_to_string(&mut input).expect("stdin");
            let req: Vec<Value> = serde_json::from_str(&input).expect("request: [{id, entry, files}]");
            answers("[", &req, "]", |r| {
                let files: HashMap<String, String> = r["files"].as_object().unwrap().iter().map(|(k, v)| (k.clone(), v.as_str().unwrap().to_string())).collect();
                let entry = r["entry"].as_str().unwrap();
                let spa = r["spa"].as_bool().unwrap_or(false);
                let whole = r["whole"].as_bool().unwrap_or(false);
                let hosts: Vec<String> = r["hosts"].as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect()).unwrap_or_default();
                std::panic::catch_unwind(|| conform_one(r, entry, &files, spa, whole, &hosts)).unwrap_or_else(|e| error_json("panic", &panic_text(&*e)))
            });
        }
        // CP-8g: the content mapper's store, and the mapper itself (mapper.rs)
        "project" if args.get(1).map(String::as_str) == Some("--store") => {
            let (mut files, mut prelude) = (vec![], None);
            let mut rest = args[2..].iter();
            while let Some(a) = rest.next() {
                if a == "--prelude" { prelude = rest.next().cloned() } else { files.push(abs(a)) }
            }
            println!("{}", reactivescript::mapper::store(&files, &read_disk, prelude.as_deref()));
        }
        "mapper" => reactivescript::mapper::serve(&mut std::io::stdin().lock(), &mut std::io::stdout().lock()),
        "project" if args.len() == 1 => {
            let mut input = String::new();
            std::io::stdin().read_to_string(&mut input).expect("stdin");
            let req: Vec<Value> = serde_json::from_str(&input).expect("request: [{id, entry, files}]");
            answers(&format!("{{\"prelude\":{},\"programs\":[", reactivescript::json::quote(PRELUDE)), &req, "]}", |r| {
                let files: HashMap<String, String> = r["files"].as_object().unwrap().iter().map(|(k, v)| (k.clone(), v.as_str().unwrap().to_string())).collect();
                std::panic::catch_unwind(|| project_one(r, r["entry"].as_str().unwrap(), &files)).unwrap_or_else(|_| "{\"panic\":true}".into())
            });
        }
        "project" => {
            let set = match load_modules(&abs(&args[1]), &read_disk) {
                Ok(s) => s,
                Err(e) => {
                    println!("{}", json!({ "error": e.0 }));
                    std::process::exit(1);
                }
            };
            let mut j = Json::pretty();
            projection_json(&mut j, &set, true);
            println!("{}", j.finish());
        }
        "serve" => {
            // one JSON request a line on stdin, `{id, method, params}`; one response a line, `{id, result}`
            use std::io::{BufRead, Write};
            let stdout = std::io::stdout();
            for line in std::io::stdin().lock().lines() {
                let Ok(line) = line else { break };
                let Ok(req) = serde_json::from_str::<Value>(&line) else { continue };
                let method = req["method"].as_str().unwrap_or_default();
                let result = std::panic::catch_unwind(|| serve::request(method, &req["params"], &read_disk)).unwrap_or_else(|_| "{\"error\":\"panic\"}".into());
                let mut o = stdout.lock();
                let _ = writeln!(o, "{{\"id\":{},\"result\":{result}}}", req["id"]);
                let _ = o.flush();
            }
        }
        "lower" => {
            let mut input = String::new();
            std::io::stdin().read_to_string(&mut input).expect("stdin");
            let req: Vec<Value> = serde_json::from_str(&input).expect("request: [{id, entry, files, extra, renderer}]");
            answers("[", &req, "]", |r| std::panic::catch_unwind(|| lower_one(r)).unwrap_or_else(|e| error_json("panic", &panic_text(&*e))));
        }
        "compile" => {
            let opt = |name: &str| args.iter().position(|a| a == name).and_then(|i| args.get(i + 1)).cloned();
            let (Some(file), Some(dir)) = (args[1..].iter().find(|a| !a.starts_with("--") && Some(*a) != opt("--out").as_ref() && Some(*a) != opt("--target").as_ref() && Some(*a) != opt("--module-name").as_ref()), opt("--out")) else {
                eprintln!("usage: rxc compile app.rx --out dir [--target dom|ssr|universal] [--module-name name]");
                std::process::exit(2);
            };
            let target = match opt("--target").as_deref().unwrap_or("dom") {
                "dom" => Target::Dom,
                "ssr" => Target::Ssr,
                "universal" => Target::Universal,
                t => {
                    eprintln!("unknown target {t}");
                    std::process::exit(2);
                }
            };
            let module_name = opt("--module-name").unwrap_or_else(|| "@solidjs/web".into());
            if read_disk(&abs(file)).is_none() {
                eprintln!("{file}: error MODULE_NOT_FOUND [MO-6] no module {file}: the file does not exist or cannot be read");
                std::process::exit(1);
            }
            let set = match load_modules(&abs(file), &read_disk) {
                Ok(s) => s,
                Err(e) => {
                    eprintln!("{}", parse_error_text(file, &e));
                    std::process::exit(1);
                }
            };
            let checked = check_modules(&set, spa);
            for d in &checked.diags {
                eprintln!("{}:{}: error {} [{}] {}", d.file.as_deref().unwrap_or(file), d.line, d.code, d.rule, d.msg);
            }
            if !checked.diags.is_empty() {
                std::process::exit(1);
            }
            let out = reactivescript::emit::compile_dev(&set, &[], false, false, &Default::default(), dev_root(&args).as_deref()).unwrap_or_else(|e| {
                eprintln!("{}: not compiled: {}", file, e.0);
                std::process::exit(1);
            });
            std::fs::create_dir_all(&dir).expect("--out");
            let dir = Path::new(&dir);
            for (name, module) in &out.files {
                let path = &out.paths[name];
                let text = read_disk(path).unwrap_or_default();
                let l = lower_view(module, name, target, &module_name, Some((path, &text))).unwrap_or_else(|e| {
                    eprintln!("{path}: {e}");
                    std::process::exit(1);
                });
                std::fs::write(dir.join(name), format!("{}\n//# sourceMappingURL={name}.map\n", l.code.trim_end())).expect("write");
                std::fs::write(dir.join(format!("{name}.map")), l.map.unwrap_or_default()).expect("write");
            }
            if !out.css.is_empty() {
                std::fs::write(dir.join("style.css"), &out.css).expect("write");
            }
            println!("{}: {} module(s) → {} (entry {})", file, out.files.len(), dir.display(), out.entry);
        }
        "app" => {
            let opt = |name: &str| args.iter().position(|a| a == name).and_then(|i| args.get(i + 1)).cloned();
            let Some(file) = args.get(1) else {
                eprintln!("usage: rxc app app.rx [--target dom|ssr|universal] [--module-name name] [--lib] [--pick record,…]");
                std::process::exit(2);
            };
            let target = app::target(opt("--target").as_deref().unwrap_or("dom"));
            let module_name = opt("--module-name").unwrap_or_else(|| "@solidjs/web".into());
            let library = args.iter().any(|a| a == "--lib");   // CP-4d: the entry's exports, for a JS host
            let unchecked = args.iter().any(|a| a == "--unchecked");   // MO-14g: for the tool that asks a router's module for its routes
            // CP-4d: a route-only module of the entry, its records named (`--pick route`)
            let pick: Vec<String> = opt("--pick").map(|p| p.split(',').map(String::from).collect()).unwrap_or_default();
            println!("{}", app::app_full(&abs(file), target, &module_name, spa, library || !pick.is_empty(), false, &[], unchecked, dev_root(&args).as_deref(), &pick));
        }
        "check" | "model" => {
            let mut bad = 0;
            let as_json = cmd == "check" && args.iter().any(|a| a == "--json");
            let mut found: Vec<serve::Diag> = vec![];
            let mut advice: Vec<serve::Diag> = vec![];
            for f in args[1..].iter().enumerate().filter(|(i, a)| !a.starts_with("--") && args[*i] != "--host").map(|(_, a)| a) {
                // a file that is not there is an error, not an empty program that checks
                if read_disk(&abs(f)).is_none() {
                    bad += 1;
                    let msg = format!("no module {f}: the file does not exist or cannot be read");
                    if as_json {
                        found.push(serve::Diag::not_found(abs(f), "MODULE_NOT_FOUND", "MO-6", msg));
                    } else {
                        eprintln!("{f}: error MODULE_NOT_FOUND [MO-6] {msg}");
                    }
                    continue;
                }
                // CP-8f: `check` loads the program recovering, so that a module that does not parse hides no other's errors:
                // each such module's parse error (the one a strict parse stops at), then the checker's diagnostics of the
                // modules that import none of them, even through others (what a broken module declares is not known)
                let loaded = if cmd == "check" { reactivescript::modules::load_modules_recovering(&abs(f), &read_disk) } else { load_modules(&abs(f), &read_disk) };
                let set = match loaded {
                    Ok(s) => s,
                    Err(e) => {
                        bad += 1;
                        if as_json {
                            found.push(parse_error_json(f, &e));
                        } else {
                            eprintln!("{}", parse_error_text(f, &e));
                        }
                        continue;
                    }
                };
                // a module is broken where the strict parse refuses it (some refusals, a form's word bound as a name, are made
                // after the parse an editor's makes) or where the editor's parse noted an error
                let strict: Vec<(&String, Option<reactivescript::parse::ParseError>)> = set.order.iter().map(|p| (p, set.sources.get(p).and_then(|src| reactivescript::parse::parse_program(src).err()))).collect();
                let broken: Vec<&String> = strict.iter().filter(|(p, e)| e.is_some() || set.parse_errors.iter().any(|x| x.2.as_deref() == Some(p.as_str()))).map(|(p, _)| *p).collect();
                for (p, strict) in strict.iter().filter(|(p, _)| broken.contains(p)) {
                    bad += 1;
                    let e = match strict {
                        Some(e) => reactivescript::parse::ParseError(format!("{}: {}", p, e.0), e.1, Some(p.to_string()), e.3),
                        None => set.parse_errors.iter().find(|e| e.2.as_deref() == Some(p.as_str())).cloned().unwrap(),
                    };
                    if as_json {
                        found.push(parse_error_json(f, &e));
                    } else {
                        eprintln!("{}", parse_error_text(f, &e));
                    }
                }
                let tainted = reactivescript::modules::importing(&set, &broken);
                let mut ranges = serve::Diagnostics::new(&set);
                let mut checked = check_modules_hosts(&set, spa, whole, &reactivescript::modules::hosts_as_keys(&set, &hosts));
                if !broken.is_empty() {
                    // only the program's own modules that import no broken one: a host's view (MO-14), which renders the
                    // program's components, would report what the broken module was to declare
                    let kept = |f: &Option<String>| f.as_ref().is_some_and(|x| set.programs.contains_key(x) && !tainted.contains(x));
                    checked.diags.retain(|d| kept(&d.file));
                    checked.advice.retain(|d| kept(&d.file));
                }
                for d in &checked.diags {
                    bad += 1;
                    if as_json {
                        found.push(ranges.json(d));
                    } else {
                        eprintln!("{}:{}: error {} [{}] {}", d.file.as_deref().unwrap_or(f), d.line, d.code, d.rule, d.msg);
                    }
                }
                // 99, the advisory rows: advice about a correct program — printed, never counted
                for d in &checked.advice {
                    if as_json {
                        advice.push(ranges.json(d));
                    } else {
                        eprintln!("{}:{}: advice {} [{}] {}", d.file.as_deref().unwrap_or(f), d.line, d.code, d.rule, d.msg);
                    }
                }
                if cmd == "model" {
                    let cwd = std::env::current_dir().map(|p| p.to_string_lossy().into_owned() + "/").unwrap_or_default();
                    let mut j = Json::pretty();
                    j.arr();
                    for p in &set.order {
                        checked.models[p].write(&mut j, Some(&p.replacen(&cwd, "", 1)));
                    }
                    j.end();
                    println!("{}", j.finish());
                } else if checked.diags.is_empty() && broken.is_empty() && !as_json {
                    println!("{}: ok", f);
                }
            }
            if as_json {
                let mut j = Json::pretty();
                j.obj();
                for (k, ds) in [("diagnostics", &found), ("advice", &advice)] {
                    j.key(k);
                    j.arr();
                    ds.iter().for_each(|d| d.write(&mut j));
                    j.end();
                }
                j.end();
                println!("{}", j.finish());
            }
            std::process::exit(if bad > 0 { 1 } else { 0 });
        }
        _ => {
            eprintln!("unknown command {}", cmd);
            std::process::exit(2);
        }
    }
}
