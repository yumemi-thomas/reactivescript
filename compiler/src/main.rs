//! `rxc`: the crate's command line.
//!
//!   rxc check file.rx...   diagnostics, as `ref/check.ts` prints them (`--spa`, `--whole-program`: see below)
//!   rxc check --json file.rx...
//!                          the same as `{diagnostics: [{file, line, range, code, rule, message}], advice: […]}`, ranges per CP-8;
//!                          `advice` (99, the advisory rows) is about a correct program and never fails the check
//!   rxc project app.rx     TY-1c: the program's TSX projection, each file with its mappings onto the `.rx`
//!                          (`[generated offset, source offset, length]`, CP-8), and the prelude it imports; with no
//!                          file, reads `[{id, entry, files}]` on stdin, as `conform` does (`ref/crate.ts --project`)
//!   rxc serve              for a language server: one JSON request a line on stdin, `{id, method: "analyze", params:
//!                          {file, overlays, prelude}}`, answered a line each with the file's projection (mappings in
//!                          UTF-16 offsets; `ranges`, `[generated, length, source, length]`) and its diagnostics, the parse recovering (CP-8e); `method: "prelude"` too (`serve.rs`; `wasm.rs` answers the
//!                          same requests as WebAssembly)
//!   rxc model file.rx...   the resolved model (CP-6) of each module, as JSON
//!   rxc conform            reads `[{id, entry, files: {path: source}}]` on stdin and prints, per program, every module's
//!                          AST, the diagnostics, the printed signatures and the models: what `ref/crate.ts` compares.
//!   rxc lower              reads `[{id, entry, files, extra: [statements], renderer}]` on stdin and prints, per program,
//!                          each compiled module through Solid's compiler for the universal (over `renderer`), dom and ssr
//!                          targets, and the stylesheet: what `ref/crate.ts --lower` compares and `ref/compile/run.ts`
//!                          runs with `RX_CRATE=1`. With `maps: true`, also each module's source maps onto its `.rx`.
//!   rxc build --lib [directory]  build a native npm library from its package.json exports
//!   rxc compile app.rx --out dir [--target dom|ssr|universal] [--module-name name] [--spa]
//!                          checks the program and writes each module's JavaScript for `target` (default dom) with its
//!                          source map, and the stylesheet (`style.css`), into `dir`.
//!   rxc app app.rx [--target dom|ssr|universal] [--module-name name] [--spa]
//!                          for a bundler plugin: prints `{entry, css, modules: {path: {code, map}}}`, each module importing
//!                          its dependencies by `.rx` path, or `{diagnostics: [...]}` / `{error}`.
//!   --spa                  (check, compile, app) a client-only build: a reader with no `loading` above it that can
//!                          have no value yet is an error, as its first load would show nothing (08 CN-3d).
//!   --whole-program        (check) the modules loaded are the whole program: a kept `peek` of a prop or a provision is
//!                          decided by every application and provision in them (E-5a); `conform` takes `whole: true`.
//!   --drafts=advice|refuse (check) MO-8l: whether a refusal that rests only on a generated draft's undecided default is
//!                          accepted as DRAFT_UNDECIDED advice; overrides `"reactivescript": { "drafts": … }` in package.json
//!                          (default: refused). Each accepted refusal is printed, and counted (`drafts` in --json).
//!   --host m.rx            (with --whole-program) a module a JS host imports with ?rx-lib (CP-4d): JS applies its
//!                          exported components with props the program cannot see; `conform` takes `hosts`.

use reactivescript::app::{self, read_disk};
use reactivescript::check::{check_modules, check_modules_hosts};
use reactivescript::emit::{compile_checked, lower_view, Target};
use reactivescript::parse::parse_stmts;
use reactivescript::project::{project_modules, unverified, PRELUDE};
use reactivescript::modules::load_modules;
use reactivescript::serve;
use reactivescript::signature::print_signature;
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::io::Read;
use std::path::Path;


fn abs(f: &str) -> String {
    // module keys are POSIX paths (`modules::join_path`), on Windows too
    std::path::absolute(f).map(|p| p.to_string_lossy().into_owned()).unwrap_or_else(|_| f.to_string()).replace('\\', "/")
}

fn conform_one(entry: &str, files: &HashMap<String, String>, spa: bool, whole: bool, hosts: &[String]) -> Value {
    let read = |p: &str| files.get(p).cloned();
    let set = match load_modules(entry, &read) {
        Ok(s) => s,
        Err(e) => return json!({ "error": e.0, "code": e.3 }),
    };
    let mut asts = Map::new();
    for p in &set.order {
        asts.insert(p.clone(), set.programs[p].to_json());
    }
    let checked = check_modules_hosts(&set, spa, whole, hosts); // 08 CN-3d: a client-only build where the request says so; E-5a: the whole program
    let mut sigs = Map::new();
    for p in &set.order {
        sigs.insert(p.clone(), json!(print_signature(&checked.sigs[p])));
    }
    let mut models = Map::new();
    for (p, m) in &checked.models {
        models.insert(p.clone(), m.clone());
    }
    let mut spans = Map::new();
    for p in &set.order {
        let mut bad = reactivescript::spans::check_spans(&set.sources[p], &set.programs[p]);
        // CP-8e: on a program that parses, the editor's parse is the same parse, with nothing to recover from
        let (rp, errs) = reactivescript::parse::parse_program_recovering(&set.sources[p]);
        if !errs.is_empty() {
            bad.push(format!("the editor's parse recovered from {} error(s) in a program that parses: {}", errs.len(), errs[0].0));
        } else if Some(rp.to_json()) != reactivescript::parse::parse_program(&set.sources[p]).ok().map(|x| x.to_json()) {
            bad.push("the editor's parse gives another tree".into());
        }
        if !bad.is_empty() {
            spans.insert(p.clone(), json!(bad));
        }
    }
    json!({
        "spans": spans,
        "order": set.order,
        "asts": asts,
        "diags": checked.diags.iter().map(|d| d.to_json()).collect::<Vec<_>>(),
        "advice": checked.advice.iter().map(|d| d.to_json()).collect::<Vec<_>>(),
        "sigs": sigs,
        "models": models,
    })
}

/// TY-1c: each module's projection with its mappings onto the `.rx` (CP-8), and how many of them fail to hold (none).
fn project_one(entry: &str, files: &HashMap<String, String>) -> Value {
    let read = |p: &str| files.get(p).cloned();
    let set = match load_modules(entry, &read) {
        Ok(s) => s,
        Err(e) => return json!({ "error": e.0, "code": e.3 }),
    };
    projection_json(&set)
}
fn projection_json(set: &reactivescript::modules::ModuleSet) -> Value {
    let files: Vec<Value> = project_modules(set)
        .iter()
        .map(|p| {
            let bad = set.sources.get(&p.rx).map(|src| unverified(p, src).len()).unwrap_or(0);
            json!({ "path": p.path, "rx": p.rx, "code": p.code, "lines": p.lines, "mappings": p.mappings.iter().map(|m| [m.gen, m.src, m.len]).collect::<Vec<_>>(), "ranges": p.ranges.iter().map(|r| [r.gen, r.glen, r.src, r.len]).collect::<Vec<_>>(), "unverified": bad })
        })
        .collect();
    json!({ "files": files })
}

fn lower_one(r: &Value) -> Value {
    let files: HashMap<String, String> = r["files"].as_object().unwrap().iter().map(|(k, v)| (k.clone(), v.as_str().unwrap().to_string())).collect();
    let entry = r["entry"].as_str().unwrap();
    let read = |p: &str| files.get(p).cloned();
    let set = match load_modules(entry, &read) {
        Ok(s) => s,
        Err(e) => return json!({ "error": e.0, "code": e.3 }),
    };
    let checked = check_modules(&set, false);
    if !checked.diags.is_empty() {
        return json!({ "refused": true });
    }
    // a handler row that does not parse runs nothing (ref/compile/run.ts)
    let extra: Vec<_> = r["extra"].as_array().map(|xs| xs.iter().map(|x| parse_stmts(x.as_str().unwrap()).unwrap_or_default()).collect()).unwrap_or_default();
    let out = match compile_checked(&set, &extra, false, false, &checked) {
        Ok(o) => o,
        Err(e) => return json!({ "compileError": e.0 }),
    };
    let renderer = r["renderer"].as_str().unwrap_or("@solidjs/web");
    let with_maps = r["maps"].as_bool().unwrap_or(false);
    let (mut mods, mut maps) = (Map::new(), Map::new());
    for (name, module) in &out.files {
        let path = &out.paths[name];
        let rx = with_maps.then(|| (path.as_str(), files.get(path).map(|s| s.as_str()).unwrap_or("")));
        let (mut t, mut m) = (Map::new(), Map::new());
        for (k, target, module_name) in [("universal", Target::Universal, renderer), ("dom", Target::Dom, "@solidjs/web"), ("ssr", Target::Ssr, "@solidjs/web")] {
            t.insert(k.into(), match lower_view(module, name, target, module_name, rx) {
                Ok(l) => {
                    if let Some(map) = l.map {
                        m.insert(k.into(), json!(map));
                    }
                    json!(l.code)
                }
                Err(e) => json!({ "error": e }),
            });
        }
        mods.insert(name.clone(), Value::Object(t));
        maps.insert(name.clone(), Value::Object(m));
    }
    let mut v = json!({ "entry": out.entry, "css": out.css, "files": mods });
    if with_maps {
        v["maps"] = Value::Object(maps);
    }
    v
}

fn diagnostic_position(set: &reactivescript::modules::ModuleSet, d: &reactivescript::diag::Diagnostic) -> String {
    let v = serve::diagnostic_json(set, d);
    let start = &v["range"]["start"];
    match (start["line"].as_u64(), start["column"].as_u64()) {
        (Some(line), Some(col)) => format!("{line}:{}", col + 1),
        _ => d.line.to_string(),
    }
}

/// A parse error as `rxc check` prints a diagnostic: `file:line:column: error CODE [rule] message`, the message without the
/// `file: line n:` it carries.
fn parse_error_text(f: &str, e: &reactivescript::scan::ParseError) -> String {
    let v = parse_error_json(f, e);
    let msg = serve::parse_message(e);
    let at = match (v["range"]["start"]["line"].as_i64(), v["range"]["start"]["column"].as_i64()) {
        (Some(l), Some(c)) => format!("{}:{}", l, c + 1),
        _ => "1".into(),
    };
    format!("{}:{}: error {} [{}] {}", v["file"].as_str().unwrap_or(f), at, e.3, v["rule"].as_str().unwrap_or("07"), msg)
}
/// A parse error as `diagnostic_json` writes a diagnostic: from where the parser stopped to the end of that line.
fn parse_error_json(f: &str, e: &reactivescript::scan::ParseError) -> Value {
    let file = e.2.clone().unwrap_or_else(|| abs(f));
    let src = read_disk(&file);
    serve::parse_error_in(&file, e, src.as_deref())
}

// MO-8l. Only disk commands prepare drafts. Start Node once, when resolution
// first reaches the fallback, before even a cached declaration is read.
// Local programs, handwritten declarations and native packages need no Node.
fn disk_for(entry: &str) -> impl Fn(&str) -> Option<String> {
    let entry = abs(entry);
    let prepared = std::cell::OnceCell::new();
    move |path| {
        if path.contains("/node_modules/.rx-types/") {
            prepared.get_or_init(|| {
                if std::env::var("RX_GENERATE").as_deref() == Ok("0") { return; }
                let script = concat!(include_str!("drafts.cjs"), "\nmodule.exports(process.argv[1], {}, process.argv[2]);");
                let result = std::process::Command::new("node")
                    .args(["--input-type=commonjs", "--eval", script, "--", &entry, env!("CARGO_MANIFEST_DIR")])
                    .env("RXC", std::env::current_exe().unwrap())
                    .stdout(std::process::Stdio::null()).status();
                match result {
                    Ok(s) if s.success() => (),
                    Ok(_) => { eprintln!("rxc: declaration generation failed for {entry}"); std::process::exit(1); }
                    Err(e) => eprintln!("rxc: could not run Node to refresh declarations for {entry}: {e}"),
                }
            });
        }
        read_disk(path)
    }
}

fn main() {
    // CP-9c: what follows a program's length checks on a stack that holds it
    reactivescript::stack::on_big_stack(main_on_stack)
}
fn main_on_stack() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    // 08 CN-3d: a client-only build (dom, not hydratable)
    let spa = args.iter().any(|a| a == "--spa");
    let whole = args.iter().any(|a| a == "--whole-program"); // E-5a
    // E-5a, whole program: `--host m.rx` names a module a JS host imports with ?rx-lib (CP-4d): JS applies its components
    let hosts: Vec<String> = args.windows(2).filter(|w| w[0] == "--host").map(|w| abs(&w[1])).collect();
    let Some(cmd) = args.first() else {
        eprintln!("usage: rxc build --lib [directory] | rxc check|model file.rx... [--target dom|ssr] | rxc conform < request.json");
        std::process::exit(2);
    };
    match cmd.as_str() {
        "build" if args.get(1).is_some_and(|a| a == "--lib") => {
            let status = std::process::Command::new("node")
                .args(["--input-type=module", "--eval", include_str!("../build-lib.mjs"), "--"])
                .args(&args[2..]).env("RX_BUILD_CLI", std::env::current_exe().unwrap())
                .status().expect("rxc build --lib requires Node.js");
            std::process::exit(status.code().unwrap_or(1));
        }
        // the parser alone, for tools that compare another reader of the language with it (tooling/tree-sitter-rx's
        // `parse:all`): `.d.rx` as a declaration file or a signature, any other path as a module; each path on its own
        // line, `ok` and what it read it as, or the error and where it is (0-based line and byte column, as tree-sitter
        // prints them). Paths from the arguments, or one per line on stdin with `--stdin`. Exit 1 when one does not parse.
        "parse" => {
            let mut paths: Vec<String> = args[1..].iter().filter(|a| !a.starts_with("--")).cloned().collect();
            if args.iter().any(|a| a == "--stdin") {
                let mut input = String::new();
                std::io::stdin().read_to_string(&mut input).expect("stdin");
                paths.extend(input.lines().map(str::trim).filter(|l| !l.is_empty()).map(str::to_string));
            }
            let mut bad = 0;
            let mut out = String::new();
            for f in &paths {
                let Some(src) = std::fs::read_to_string(f).ok() else {
                    bad += 1;
                    out.push_str(&format!("{f}\tunreadable\n"));
                    continue;
                };
                // TY-6: a `.d.rx` is a declaration file, or (by its grammar, as `rx-tsc` tells them apart) a module's
                // signature, `rxc build --lib`'s or MO-9's
                let r = if f.ends_with(".d.rx") {
                    reactivescript::declare::parse_declarations(&src).map(|_| "declarations").or_else(|e| {
                        if reactivescript::signature::is_signature(&src, &f.replace(".d.rx", ".rx")) { Ok("signature") } else { Err(e) }
                    })
                } else {
                    reactivescript::parse::parse_program(&src).map(|_| "module")
                };
                match r {
                    Ok(kind) => out.push_str(&format!("{f}\tok\t{kind}\n")),
                    Err(e) => {
                        bad += 1;
                        let mut at = e.1.unwrap_or(0).min(src.len());
                        while !src.is_char_boundary(at) {
                            at -= 1;
                        }
                        let before = &src[..at];
                        let line = before.matches('\n').count();
                        let col = before.len() - before.rfind('\n').map_or(0, |i| i + 1);
                        out.push_str(&format!("{f}\terror\t[{line}, {col}]\t{}\n", e.0.replace(['\n', '\t'], " ")));
                    }
                }
            }
            print!("{out}");
            std::process::exit(if bad > 0 { 1 } else { 0 });
        }
        "conform" => {
            let mut input = String::new();
            std::io::stdin().read_to_string(&mut input).expect("stdin");
            let req: Vec<Value> = serde_json::from_str(&input).expect("request: [{id, entry, files}]");
            let out: Vec<Value> = req
                .iter()
                .map(|r| {
                    let files: HashMap<String, String> = r["files"].as_object().unwrap().iter().map(|(k, v)| (k.clone(), v.as_str().unwrap().to_string())).collect();
                    let entry = r["entry"].as_str().unwrap();
                    let spa = r["spa"].as_bool().unwrap_or(false);
                    let whole = r["whole"].as_bool().unwrap_or(false);
                    let hosts: Vec<String> = r["hosts"].as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect()).unwrap_or_default();
                    let mut v = std::panic::catch_unwind(|| conform_one(entry, &files, spa, whole, &hosts)).unwrap_or_else(|e| {
                        let msg = e.downcast_ref::<String>().cloned().or_else(|| e.downcast_ref::<&str>().map(|s| s.to_string())).unwrap_or_default();
                        json!({ "panic": msg })
                    });
                    v["id"] = r["id"].clone();
                    v
                })
                .collect();
            println!("{}", serde_json::to_string(&out).unwrap());
        }
        "project" if args.len() == 1 => {
            let mut input = String::new();
            std::io::stdin().read_to_string(&mut input).expect("stdin");
            let req: Vec<Value> = serde_json::from_str(&input).expect("request: [{id, entry, files}]");
            let out: Vec<Value> = req
                .iter()
                .map(|r| {
                    let files: HashMap<String, String> = r["files"].as_object().unwrap().iter().map(|(k, v)| (k.clone(), v.as_str().unwrap().to_string())).collect();
                    let mut v = std::panic::catch_unwind(|| project_one(r["entry"].as_str().unwrap(), &files)).unwrap_or_else(|_| json!({ "panic": true }));
                    v["id"] = r["id"].clone();
                    v
                })
                .collect();
            println!("{}", serde_json::to_string(&json!({ "prelude": PRELUDE, "programs": out })).unwrap());
        }
        "project" => {
            let set = match load_modules(&abs(&args[1]), &disk_for(&args[1])) {
                Ok(s) => s,
                Err(e) => {
                    println!("{}", json!({ "error": e.0 }));
                    std::process::exit(1);
                }
            };
            let mut v = projection_json(&set);
            v["prelude"] = json!(PRELUDE);
            println!("{}", serde_json::to_string_pretty(&v).unwrap());
        }
        "serve" => {
            // one JSON request a line on stdin, `{id, method, params}`; one response a line, `{id, result}`
            use std::io::{BufRead, Write};
            let stdout = std::io::stdout();
            for line in std::io::stdin().lock().lines() {
                let Ok(line) = line else { break };
                let Ok(req) = serde_json::from_str::<Value>(&line) else { continue };
                let method = req["method"].as_str().unwrap_or_default();
                let result = std::panic::catch_unwind(|| serve::request(method, &req["params"], &read_disk)).unwrap_or_else(|_| json!({ "error": "panic" }));
                let mut o = stdout.lock();
                let _ = writeln!(o, "{}", json!({ "id": req["id"], "result": result }));
                let _ = o.flush();
            }
        }
        "lower" => {
            let mut input = String::new();
            std::io::stdin().read_to_string(&mut input).expect("stdin");
            let req: Vec<Value> = serde_json::from_str(&input).expect("request: [{id, entry, files, extra, renderer}]");
            let out: Vec<Value> = req
                .iter()
                .map(|r| {
                    let mut v = std::panic::catch_unwind(|| lower_one(r)).unwrap_or_else(|e| {
                        let msg = e.downcast_ref::<String>().cloned().or_else(|| e.downcast_ref::<&str>().map(|s| s.to_string())).unwrap_or_default();
                        json!({ "panic": msg })
                    });
                    v["id"] = r["id"].clone();
                    v
                })
                .collect();
            println!("{}", serde_json::to_string(&out).unwrap());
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
            let set = match reactivescript::modules::load_target(&abs(file), &disk_for(file), target == Target::Ssr) {
                Ok(s) => s,
                Err(e) => {
                    eprintln!("{}", parse_error_text(file, &e));
                    std::process::exit(1);
                }
            };
            let checked = check_modules(&set, spa);
            for d in &checked.diags {
                eprintln!("{}:{}: error {} [{}] {}", d.file.as_deref().unwrap_or(file), diagnostic_position(&set, d), d.code, d.rule, d.msg);
            }
            if !checked.diags.is_empty() {
                std::process::exit(1);
            }
            let out = compile_checked(&set, &[], false, false, &checked).unwrap_or_else(|e| {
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
                eprintln!("usage: rxc app app.rx [--target dom|ssr|universal] [--module-name name]");
                std::process::exit(2);
            };
            let target = app::target(opt("--target").as_deref().unwrap_or("dom"));
            let module_name = opt("--module-name").unwrap_or_else(|| "@solidjs/web".into());
            let library = args.iter().any(|a| a == "--lib");   // CP-4d: the entry's exports, for a JS host
            println!("{}", serde_json::to_string(&app::app_with_reader(&abs(file), target, &module_name, spa, library, false, &[], &disk_for(file))).unwrap());
        }
        "check" | "model" => {
            let mut bad = 0;
            let server = args.windows(2).any(|w| w[0] == "--target" && w[1] == "ssr");
            let as_json = cmd == "check" && args.iter().any(|a| a == "--json");
            let mut found: Vec<Value> = vec![];
            let mut advice: Vec<Value> = vec![];
            let mut package_trust = std::collections::BTreeSet::new();
            let mut drafts: Vec<Value> = vec![];
            let drafts_flag = args.iter().find_map(|a| a.strip_prefix("--drafts=")).map(str::to_string);
            for f in args[1..].iter().enumerate().filter(|(i, a)| !a.starts_with("--") && args[*i] != "--host" && args[*i] != "--target").map(|(_, a)| a) {
                // a file that is not there is an error, not an empty program that checks
                if read_disk(&abs(f)).is_none() {
                    bad += 1;
                    let msg = format!("no module {f}: the file does not exist or cannot be read");
                    if as_json {
                        found.push(json!({ "file": abs(f), "line": 0, "code": "MODULE_NOT_FOUND", "rule": "MO-6", "msg": msg }));
                    } else {
                        eprintln!("{f}: error MODULE_NOT_FOUND [MO-6] {msg}");
                    }
                    continue;
                }
                let mut set = match reactivescript::modules::load_target(&abs(f), &disk_for(f), server) {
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
                package_trust.extend(set.package_trust.iter().cloned());
                // MO-8l: `--drafts=advice` / `--drafts=refuse` overrides the project's package.json for this check
                match drafts_flag.as_deref() {
                    Some("advice") => set.drafts_advice = Some("--drafts=advice".into()),
                    Some(_) => set.drafts_advice = None,
                    None => {}
                }
                let checked = check_modules_hosts(&set, spa, whole, &reactivescript::modules::hosts_as_keys(&set, &hosts));
                // MO-8l: permissive checking is never silent — every refusal it accepted is counted where the result is
                let accepted = checked.advice.iter().filter(|d| d.code == "DRAFT_UNDECIDED").count();
                if let Some(by) = set.drafts_advice.as_deref() {
                    if as_json {
                        drafts.push(json!({ "file": abs(f), "policy": "advice", "by": by, "accepted": accepted }));
                    } else if accepted > 0 {
                        eprintln!("{f}: warning {accepted} refusal(s) resting on generated drafts accepted as DRAFT_UNDECIDED advice, because {by} chooses `drafts: \"advice\"` (MO-8l)");
                    }
                }
                for d in &checked.diags {
                    bad += 1;
                    if as_json {
                        found.push(serve::diagnostic_json(&set, d));
                    } else {
                        eprintln!("{}:{}: error {} [{}] {}", d.file.as_deref().unwrap_or(f), diagnostic_position(&set, d), d.code, d.rule, d.msg);
                    }
                }
                // 99, the advisory rows: advice about a correct program — printed, never counted
                for d in &checked.advice {
                    if as_json {
                        advice.push(serve::diagnostic_json(&set, d));
                    } else {
                        eprintln!("{}:{}: advice {} [{}] {}", d.file.as_deref().unwrap_or(f), diagnostic_position(&set, d), d.code, d.rule, d.msg);
                    }
                }
                if cmd == "model" {
                    let cwd = std::env::current_dir().map(|p| p.to_string_lossy().into_owned() + "/").unwrap_or_default();
                    let ms: Vec<Value> = set
                        .order
                        .iter()
                        .map(|p| {
                            let mut m = checked.models[p].clone();
                            m["file"] = json!(p.replacen(&cwd, "", 1));
                            m
                        })
                        .collect();
                    println!("{}", serde_json::to_string_pretty(&ms).unwrap());
                } else if checked.diags.is_empty() && !as_json {
                    if accepted > 0 { println!("{}: ok, with {} draft refusal(s) accepted as advice (MO-8l)", f, accepted); } else { println!("{}: ok", f); }
                }
            }
            if as_json {
                println!("{}", serde_json::to_string_pretty(&json!({ "diagnostics": found, "advice": advice, "drafts": drafts, "packageTrust": package_trust })).unwrap());
            }
            std::process::exit(if bad > 0 { 1 } else { 0 });
        }
        _ => {
            eprintln!("unknown command {}", cmd);
            std::process::exit(2);
        }
    }
}
