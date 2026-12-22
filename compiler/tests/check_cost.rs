// What a check costs (2026-12-21). Nested pure list fns used to copy the calls a parameter's methods might make into
// each other's arguments, about ×5 a level: four levels were refused (ANALYSIS_TOO_DEEP), and a Board module of an
// authoring benchmark took 37–60 s and 2.5 GB to check. A list method called on a value declared as data is now the
// built-in (`data_expr`), so the work grows with the program, not with the nesting.
//
// The verdicts are exact and machine-independent; the time bounds are loose backstops (the old cost was 100–1000×
// over them), and of processor time, so a busy machine does not fail them.
use std::process::Command;
use std::time::{Duration, Instant};

fn bound() -> Duration {
    // a debug build checks about 10× slower than the release build CI tests
    if cfg!(debug_assertions) { Duration::from_secs(60) } else { Duration::from_secs(8) }
}

/// What the shell's `times` says of its children, its last line: `0m1.23s 0m0.04s`, user and system.
fn cpu(text: &str) -> Option<Duration> {
    let secs = |s: &str| { let (m, s) = s.strip_suffix('s')?.split_once('m')?; Some(m.parse::<f64>().ok()? * 60.0 + s.replace(',', ".").parse::<f64>().ok()?) };
    text.lines().last()?.split_whitespace().map(secs).sum::<Option<f64>>().map(Duration::from_secs_f64)
}

/// Checks `entry` in `dir` and gives the error codes printed, the exit code and the processor time it took. A wall clock says
/// how busy the machine is (2026-12-22: 12 s for a check of 3 s, at a load of 25); without a shell, it is what there is.
fn check(dir: &std::path::Path, entry: &str) -> (Vec<String>, Option<i32>, Duration) {
    let rxc = env!("CARGO_BIN_EXE_rxc");
    let t = Instant::now();
    let mut run = if cfg!(unix) { let mut sh = Command::new("sh"); sh.args(["-c", "\"$0\" \"$@\"; c=$?; times >&2; exit $c", rxc]); sh } else { Command::new(rxc) };
    let out = run.current_dir(dir).args(["check", "--json", entry]).output().unwrap();
    let took = cpu(&String::from_utf8_lossy(&out.stderr)).unwrap_or_else(|| t.elapsed());
    let json: serde_json::Value = serde_json::from_slice(&out.stdout).unwrap_or_else(|_| panic!("{}", String::from_utf8_lossy(&out.stderr)));
    let codes = json["diagnostics"].as_array().unwrap().iter()
        .filter(|d| d["severity"] != "warning" && d["severity"] != "info")
        .map(|d| format!("{}:{} {}", d["file"].as_str().unwrap_or(entry).rsplit('/').next().unwrap(), d["line"], d["code"].as_str().unwrap_or("")))
        .collect();
    (codes, out.status.code(), took)
}

fn scratch(name: &str, files: &[(&str, String)]) -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!("rxc-cost-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    for (f, text) in files { std::fs::write(dir.join(f), text).unwrap(); }
    dir
}

const TYPES: &str = "export type Row = { id: number; a: number }\nexport type Edit = { id: number; a: number }\n";
const APP: &str = "import { top } from \"./lib.rx\"\nimport type { Row, Edit } from \"./lib.rx\"\nexport default component App() {\n  source rows: Row[] := []\n  source es: Edit[] := []\n  out = top(rows, es)\n  <p>{out.length}</p>\n}\n";

/// Forty fns, each calling the one before inside a list method's callback, in a module of their own: checked, and
/// quickly. Each shape was refused past four or five levels before.
#[test]
fn nested_list_fns_check_in_time_that_grows_with_the_program() {
    let shapes = [
        ("map", "PREV(rows.map(x => ({ ...x, a: x.a + 1 })), es.filter(e => e.a > 0))"),
        ("reduce", "es.reduce((r, e) => PREV(r.map(x => ({ ...x, a: x.a + e.a })), [e]), rows.slice(0))"),
        ("reduce-first-item", "[rows].reduce((r, x) => PREV(r.filter(y => y.id !== x.length), es))"),
        ("find", "PREV((es.find(e => e.id > 0) == null ? rows : rows.filter(x => x.a > 0)).map(x => x), es)"),
    ];
    for (name, body) in shapes {
        let mut lib = TYPES.to_string() + "export fn c0(rows: Row[], es: Edit[]): Row[] => rows.filter(x => es.some(e => e.id === x.id))\n";
        for i in 1..40 { lib += &format!("export fn c{i}(rows: Row[], es: Edit[]): Row[] => {}\n", body.replace("PREV", &format!("c{}", i - 1))); }
        lib += "export fn top(rows: Row[], es: Edit[]): Row[] => c39(rows, es)\n";
        let dir = scratch(name, &[("lib.rx", lib), ("main.rx", APP.to_string())]);
        let (codes, status, took) = check(&dir, "main.rx");
        let _ = std::fs::remove_dir_all(&dir);
        assert!(codes.is_empty() && status == Some(0), "{name}: {codes:?}");
        assert!(took < bound(), "{name}: {took:?}");
    }
}

/// A Board module an author wrote in the 2026-12-20 benchmark (session d557, its sixth check, kept as it was, with
/// the API files every desk was given). It was refused as ANALYSIS_TOO_DEEP after 37–60 s and 2.5 GB. Its
/// `<style>{`…`}</style>` is read as the sheet between the backquotes (CSS-5): the module checks.
#[test]
fn a_recorded_board_attempt_checks_in_time() {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/check-cost/board-d557-06");
    let (codes, status, took) = check(&dir, "main.rx");
    assert!(codes.is_empty(), "{codes:?}");
    assert_eq!(status, Some(0));
    assert!(took < bound(), "{took:?}");
}

/// The same nesting where a row may hold a function, or its type is a parameter, or the answer has no type: what the
/// receiver is declared as is a list all the same, and its methods are the built-in ones for the work of a check. What a
/// row holds is still followed (compiler/test/data-safety.mjs has the unsafe twins).
#[test]
fn nested_list_fns_over_rows_that_may_hold_functions_check_in_time() {
    let shapes = [
        ("fn-field", "fmt: (n: number) => string", "(rows: Row[], es: Edit[]): Row[]"),
        ("optional-fn-field", "fmt?: (n: number) => string", "(rows: Row[], es: Edit[]): Row[]"),
        ("generic", "b: number", "<T extends Row>(rows: T[], es: Edit[]): T[]"),
        ("no-answer-type", "b: number", "(rows: Row[], es: Edit[])"),
    ];
    let bodies = [
        "PREV(rows.map(x => ({ ...x, a: x.a + 1 })), es.filter(e => e.a > 0))",
        "es.reduce((r, e) => PREV(r.map(x => ({ ...x, a: x.a + e.a })), [e]), rows.slice(0))",
        "PREV((es.find(e => e.id > 0) == null ? rows : rows.filter(x => x.a > 0)).map(x => x), es)",
    ];
    for (name, field, sig) in shapes {
        for (b, body) in bodies.iter().enumerate() {
            let mut lib = format!("export type Row = {{ id: number; a: number; {field} }}\nexport type Edit = {{ id: number; a: number }}\nexport fn c0{sig} => rows.filter(x => es.some(e => e.id === x.id))\n");
            for i in 1..40 { lib += &format!("export fn c{i}{sig} => {}\n", body.replace("PREV", &format!("c{}", i - 1))); }
            lib += &format!("export fn top{sig} => c39(rows, es)\n");
            let dir = scratch(&format!("{name}-{b}"), &[("lib.rx", lib), ("main.rx", APP.to_string())]);
            let (codes, status, took) = check(&dir, "main.rx");
            let _ = std::fs::remove_dir_all(&dir);
            assert!(codes.is_empty() && status == Some(0), "{name} {body}: {codes:?}");
            assert!(took < bound(), "{name} {body}: {took:?}");
        }
    }
}

/// The recorded Board module once its edits, or the board itself, may carry a function.
#[test]
fn the_recorded_board_with_an_optional_function_field_checks_in_time() {
    let from = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/check-cost/board-d557-06");
    for (name, a, b) in [
        ("op", "export type Op = {", "export type Op = {\n  fmt?: (n: number) => string"),
        ("board", "export type Board = { todo: Col;", "export type Board = { fmt?: (n: number) => string; todo: Col;"),
    ] {
        let files: Vec<(String, String)> = std::fs::read_dir(&from).unwrap().map(|f| f.unwrap())
            .map(|f| (f.file_name().into_string().unwrap(), std::fs::read_to_string(f.path()).unwrap())).collect();
        let edited: Vec<(&str, String)> = files.iter().map(|(f, t)| (f.as_str(), if f == "ops.rx" { assert!(t.contains(a)); t.replacen(a, b, 1) } else { t.clone() })).collect();
        let dir = scratch(&format!("board-{name}"), &edited);
        let (codes, status, took) = check(&dir, "main.rx");
        let _ = std::fs::remove_dir_all(&dir);
        assert!(codes.is_empty() && status == Some(0), "{name}: {codes:?}");
        assert!(took < bound(), "{name}: {took:?}");
    }
}

/// Loops that wait, one inside another, with locals moved on along a chain: each loop is read until its locals hold
/// nothing new, again on each turn of the loop around it. Twelve levels used to take minutes and twenty never ended.
/// The walk stops at a bound now, and the module is refused (CP-9b), never accepted unread.
#[test]
fn nested_loops_that_wait_check_in_time() {
    for (depth, locals, deep) in [(4, 8, false), (4, 22, false), (8, 8, false), (10, 0, false), (14, 8, true), (18, 0, true), (30, 0, true), (30, 22, true)] {
        let mut body = String::new();
        for i in 0..locals { body += &format!("    let v{i} = 0\n"); }
        for i in 0..depth { body += &format!("    for (const r{i} of rows) {{\n"); }
        for i in (1..locals).rev() { body += &format!("      v{i} = v{}\n", i - 1); }
        if locals > 0 { body += "      v0 = n\n"; }
        body += "      try { await save(1) } catch (e) {}\n";
        body += &"    }\n".repeat(depth);
        if locals > 0 { body += &format!("    n := v{}\n", locals - 1); }
        let main = format!("import {{ save }} from \"./api\"\nexport default component App() {{\n  source n := 0\n  source rows: {{ id: number }}[] := []\n  action go() {{\n{body}  }}\n  <button onClick={{() => {{ go() }}}}>{{n}}</button>\n}}\n");
        let dir = scratch(&format!("loops-{depth}-{locals}"), &[("api.d.rx", "export fn save(id: number): Promise<{ id: number }>\n".into()), ("main.rx", main)]);
        let (codes, _, took) = check(&dir, "main.rx");
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(codes.iter().any(|c| c.ends_with("ANALYSIS_TOO_DEEP")), deep, "{depth} loops, {locals} locals: {codes:?}");
        assert!(deep || codes.iter().any(|c| c.ends_with("STALE_WRITE_BACK")) == (locals > 0), "{depth} loops, {locals} locals: {codes:?}");
        assert!(took < bound(), "{depth} loops, {locals} locals: {took:?}");
    }
}
