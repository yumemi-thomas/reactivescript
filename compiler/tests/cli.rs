// The rxc command line: what a script or CI sees.
use std::process::Command;

#[test]
fn checking_a_file_that_is_not_there_fails() {
    let rxc = env!("CARGO_BIN_EXE_rxc");
    let out = Command::new(rxc).args(["check", "no/such/file.rx"]).output().unwrap();
    assert_eq!(out.status.code(), Some(1));
    let stdout = String::from_utf8_lossy(&out.stdout);
    let stderr = String::from_utf8_lossy(&out.stderr);
    assert!(!stdout.contains("ok"), "{stdout}");
    assert!(stderr.contains("MODULE_NOT_FOUND"), "{stderr}");
    let out = Command::new(rxc).args(["check", "--json", "no/such/file.rx"]).output().unwrap();
    assert_eq!(out.status.code(), Some(1));
    assert!(String::from_utf8_lossy(&out.stdout).contains("\"MODULE_NOT_FOUND\""));
    let out = Command::new(rxc).args(["compile", "no/such/file.rx", "--out", "/nonexistent-rxc-out"]).output().unwrap();
    assert_eq!(out.status.code(), Some(1));
}

/// MO-6: a folder named as a module is no module (the reference's command line says the same, `ref/units.ts`
/// `a_folder_named_as_a_module_is_no_module`): as the entry, and as an import.
#[test]
fn a_folder_named_as_a_module_is_no_module() {
    let rxc = env!("CARGO_BIN_EXE_rxc");
    let dir = std::env::temp_dir().join(format!("rxc-dir-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(dir.join("x.rx")).unwrap();
    std::fs::write(dir.join("main.rx"), "import { a } from \"./x.rx\"\nexport default component App() {\n  <p>{a}</p>\n}\n").unwrap();
    for f in ["x.rx", "main.rx"] {
        let out = Command::new(rxc).current_dir(&dir).args(["check", f]).output().unwrap();
        let all = format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
        assert_eq!(out.status.code(), Some(1), "{all}");
        assert!(all.contains("MODULE_NOT_FOUND") && !all.contains("Is a directory") && !all.contains("EISDIR"), "{f}: {all}");
    }
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn a_name_after_an_emoji_has_the_same_position_in_check_and_app() {
    let rxc = env!("CARGO_BIN_EXE_rxc");
    let file = std::env::temp_dir().join(format!("rxc-position-{}.rx", std::process::id()));
    let text = "answer = \"🌱\" + missing\r\n";
    std::fs::write(&file, text).unwrap();
    let check = Command::new(rxc).args(["check", "--json"]).arg(&file).output().unwrap();
    let app = Command::new(rxc).arg("app").arg(&file).output().unwrap();
    let display = Command::new(rxc).arg("check").arg(&file).output().unwrap();
    std::fs::remove_file(file).unwrap();
    let check: serde_json::Value = serde_json::from_slice(&check.stdout).unwrap();
    let app: serde_json::Value = serde_json::from_slice(&app.stdout).unwrap();
    let diagnostic = &check["diagnostics"][0];
    assert_eq!(diagnostic["range"], app["diagnostics"][0]["range"]);
    assert_eq!(diagnostic["message"], app["diagnostics"][0]["msg"]);
    assert_eq!(diagnostic["range"]["start"]["column"], 16);
    assert_eq!(diagnostic["range"]["offsets"], serde_json::json!([18, 25]));
    assert!(String::from_utf8_lossy(&display.stderr).contains(":1:17: error UNBOUND"));
}

/// AC-1c (2026-12-16): advice is printed and listed, and never fails a check.
#[test]
fn a_write_held_before_the_await_is_advice_and_passes() {
    let rxc = env!("CARGO_BIN_EXE_rxc");
    let file = std::env::temp_dir().join(format!("rxc-held-{}.rx", std::process::id()));
    let program = |write: &str| format!("export default component App() {{\n  source error := \"\"\n  action save() {{\n    {write}\n    try {{ await fetch(\"save\") }} catch {{}}\n  }}\n  <button onClick={{() => {{ save() }}}}>{{error}}</button>\n}}\n");
    let run = |json: bool| {
        let mut c = Command::new(rxc);
        c.arg("check");
        if json { c.arg("--json"); }
        c.arg(&file).output().unwrap()
    };
    std::fs::write(&file, program("error := \"\"")).unwrap();
    let (text, json) = (run(false), run(true));
    std::fs::write(&file, program("onFlush(() => { error := \"\" })")).unwrap();
    let quiet = run(false);
    std::fs::remove_file(&file).unwrap();
    let all = |o: &std::process::Output| format!("{}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr));
    assert_eq!(text.status.code(), Some(0), "{}", all(&text));
    assert!(all(&text).contains(":4:5: advice WRITE_BEFORE_AWAIT [AC-1c]"), "{}", all(&text));
    let json: serde_json::Value = serde_json::from_slice(&json.stdout).unwrap();
    assert_eq!(json["diagnostics"], serde_json::json!([]));
    assert_eq!(json["advice"][0]["code"], "WRITE_BEFORE_AWAIT");
    assert!(!all(&quiet).contains("advice"), "{}", all(&quiet));
}

/// EF-7b: an expression-bodied closure passed to a declared JS callback parameter typed to answer `void` is emitted with
/// a block body, so the value (an action's promise) never reaches a host that forwards the callback to Solid's
/// onSettled (SETTLED_CLEANUP_UNOWNED) or an effect; a callback typed to answer a cleanup, a promise or a value keeps it.
/// The reference emitter does the same (`ref/units.ts` `void_callbacks_discard_their_value`).
#[test]
fn a_closure_for_a_declared_void_callback_discards_its_value() {
    let rxc = env!("CARGO_BIN_EXE_rxc");
    let dir = std::env::temp_dir().join(format!("rxc-void-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("host.d.rx"), [
        "export fn afterSettle(callback: handler () => void): void",
        "export fn keepsCleanup(callback: handler () => VoidFunction): void",
        "export fn keepsPromise(callback: handler () => Promise<void>): void",
        "export fn generic<T>(callback: handler (x: T) => void, x: T): void",
        "export fn optional(callback?: (() => void) | undefined): void",
        "export fn named(callback: VoidFunction): void",
        "export fn mapper(callback: (x: number) => number): number",
        "",
    ].join("\n")).unwrap();
    std::fs::write(dir.join("host.js"), "export const afterSettle = f => f(), keepsCleanup = f => f(), keepsPromise = f => f(), generic = (f, x) => f(x), optional = f => f?.(), named = f => f(), mapper = f => f(1);\n").unwrap();
    std::fs::write(dir.join("main.rx"), [
        "import { afterSettle, keepsCleanup, keepsPromise, generic, optional, named, mapper } from \"./host.js\"",
        "source m := 0",
        "action bump() { m := m + 1 }",
        "export default component App() {",
        "  <button onClick={() => {",
        "    afterSettle(() => bump())",
        "    keepsCleanup(() => () => bump())",
        "    keepsPromise(() => bump())",
        "    generic((x) => bump(), 1)",
        "    optional(() => bump())",
        "    named(() => bump())",
        "    m := mapper((x) => x + 1)",
        "    let later = () => bump()",
        "    afterSettle(later)",
        "    afterSettle(bump)",
        "    named(bump)",
        "    generic(later, 1)",
        "    keepsPromise(bump)",
        "    keepsPromise(later)",
        "  }}>{m}</button>",
        "}",
        "",
    ].join("\n")).unwrap();
    let out = Command::new(rxc).arg("app").arg(dir.join("main.rx")).output().unwrap();
    let _ = std::fs::remove_dir_all(&dir);
    let json: serde_json::Value = serde_json::from_slice(&out.stdout).unwrap();
    let code: String = json["modules"].as_object().unwrap().values().map(|m| m["code"].as_str().unwrap().to_string()).collect();
    let flat: String = code.split_whitespace().collect::<Vec<_>>().join(" ");
    for discarded in ["v$afterSettle(() => { v$bump(); })", "v$generic((v$x) => { v$bump(); }", "v$optional(() => { v$bump(); })", "v$named(() => { v$bump(); })"] {
        assert!(flat.contains(discarded), "{discarded} in {flat}");
    }
    for kept in ["v$keepsCleanup(() => () => v$bump())", "v$keepsPromise(() => v$bump())", "v$mapper((v$x) => v$x + 1)"] {
        assert!(flat.contains(kept), "{kept} in {flat}");
    }
    // EF-7c: a function handed by name (a bound closure, an action) goes as its void twin there, and as written elsewhere
    for twin in ["v$afterSettle(__rt.voided(v$later))", "v$afterSettle(__rt.voided(v$bump))", "v$named(__rt.voided(v$bump))", "v$generic(__rt.voided(v$later), 1)"] {
        assert!(flat.contains(twin), "{twin} in {flat}");
    }
    for kept in ["v$keepsPromise(v$bump)", "v$keepsPromise(v$later)", "let v$later = () => v$bump()"] {
        assert!(flat.contains(kept), "{kept} in {flat}");
    }
}

/// EF-7b/7c (2026-12-14): the lowerings read the checker's callback positions (`callback_positions`), not the parameter's
/// text: a callback typed through an alias, a method of a declared JS result (direct, aliased, or an `.rx` hook's answer),
/// an aliased receiver, a field of a record literal, and a setup (`instantiates`) call all discard the callback's answer,
/// so a host that forwards it as an effect's cleanup is not handed an action's promise (Solid's development build halts:
/// "effect callback returned an invalid cleanup value"). A callback typed to answer a cleanup keeps it (the unmarked
/// control). The reference emitter does the same (`ref/units.ts` `void_positions_follow_the_checker`).
#[test]
fn void_callbacks_follow_the_checker_positions() {
    let rxc = env!("CARGO_BIN_EXE_rxc");
    let dir = std::env::temp_dir().join(format!("rxc-void-pos-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("host.d.rx"), [
        "export type Listener = handler (v: number) => void",
        "export type Watcher = { on(cb: handler (v: number) => void): void instantiates, onAlias(cb: Listener): void instantiates }",
        "export fn watchAlias(src: () => number, cb: Listener): void instantiates",
        "export fn makeWatcher(src: () => number): Watcher instantiates",
        "export fn watchOpts(opts: { src: () => number, onChange: handler (v: number) => void }): void instantiates",
        "export fn keepsCleanup(src: () => number, cb: handler (v: number) => VoidFunction): void instantiates",
        "export fn settle(cb: handler () => void): void",
        "export fn settleOpts(opts: { onDone: handler () => void, keep: handler () => VoidFunction }): void",
        "",
    ].join("\n")).unwrap();
    std::fs::write(dir.join("host.js"), "export const watchAlias = (s, f) => f(s()), makeWatcher = s => ({ on: f => f(s()), onAlias: f => f(s()) }), watchOpts = o => o.onChange(o.src()), keepsCleanup = watchAlias, settle = f => f(), settleOpts = o => o.onDone();\n").unwrap();
    std::fs::write(dir.join("hooks.rx"), "import { makeWatcher } from \"./host.js\"\nexport fn useWatcher(src: () => number) {\n  x = makeWatcher(src)\n  x\n}\n").unwrap();
    std::fs::write(dir.join("main.rx"), [
        "import { settle, watchAlias, makeWatcher, watchOpts, keepsCleanup, settleOpts } from \"./host.js\"",
        "import { useWatcher } from \"./hooks\"",
        "source n := 0",
        "source hits := 0",
        "action bump(v: number) { hits := hits + 1 }",
        "action go() { hits := hits + 1 }",
        "export default component App() {",
        "  w = settle",
        "  a2 = watchAlias(() => n, bump)",
        "  m = makeWatcher(() => n)",
        "  a3 = m.on(bump)",
        "  a4 = m.onAlias(bump)",
        "  h = useWatcher(() => n)",
        "  a5 = h.on(bump)",
        "  a6 = watchOpts({ src: () => n, onChange: bump })",
        "  a7 = keepsCleanup(() => n, (v) => () => {})",
        "  a8 = keepsCleanup(() => n, bump)",
        "  <button onClick={() => {",
        "    w(go)",
        "    settleOpts({ onDone: go, keep: go })",
        "    settleOpts({ onDone: () => go(), keep: () => go })",
        "  }}>{hits}</button>",
        "}",
        "",
    ].join("\n")).unwrap();
    let out = Command::new(rxc).arg("app").arg(dir.join("main.rx")).output().unwrap();
    let _ = std::fs::remove_dir_all(&dir);
    let json: serde_json::Value = serde_json::from_slice(&out.stdout).unwrap();
    assert!(json["diagnostics"].is_null(), "{}", json["diagnostics"]);
    let code: String = json["modules"].as_object().unwrap().values().map(|m| m["code"].as_str().unwrap().to_string()).collect();
    let flat: String = code.split_whitespace().collect::<Vec<_>>().join(" ");
    for twin in [
        "v$watchAlias(__rt.untrack(() => () => v$n()), __rt.untrack(() => __rt.voided(v$bump)))",
        "?.on(__rt.voided(v$bump))",
        "?.onAlias(__rt.voided(v$bump))",
        "v$h()?.on(__rt.voided(v$bump))",
        "\"onChange\": __rt.voided(v$bump)",
        "(v$w)(__rt.voided(v$go))",
        "\"onDone\": __rt.voided(v$go), \"keep\": v$go",
        "\"onDone\": () => { v$go(); }, \"keep\": () => v$go",
    ] {
        assert!(flat.contains(twin), "{twin} in {flat}");
    }
    for kept in ["v$keepsCleanup(__rt.untrack(() => () => v$n()), __rt.untrack(() => (v$v) => () => ({})))", "v$keepsCleanup(__rt.untrack(() => () => v$n()), __rt.untrack(() => v$bump))"] {
        assert!(flat.contains(kept), "{kept} in {flat}");
    }
}

/// Review P1 (2026-12-14): a callback's answer is erased only where every callee the position may be discards it. A union
/// member (`{ kind: "read", cb: () => number }` beside a discarding one), a choice of callees (`choose ? read : drop`) and
/// an intersection part (`(() => void) & (() => number)`) read it, and `() => 42` reached them as `() => { 42; }`. A possible
/// drop is still a drop: a rejecting action there is `REJECTION_DROPPED`. A handler's permission likewise needs every
/// member and callee to call later: `handler` on one union member, or one branch of a choice, no longer lets a closure
/// write in reactive scope. A definite void still discards (the control). The reference does the same
/// (`ref/units.ts` `possible_void_positions_keep_the_answer`).
#[test]
fn possible_void_positions_keep_the_answer() {
    let rxc = env!("CARGO_BIN_EXE_rxc");
    let dir = std::env::temp_dir().join(format!("rxc-void-maybe-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("host.d.rx"), [
        "export fn pick(spec: { kind: \"discard\", cb: () => void } | { kind: \"read\", cb: () => number }): number",
        "export fn read(cb: () => number): number",
        "export fn drop(cb: () => void): void",
        "export fn both(cb: (() => void) & (() => number)): number",
        "export fn settle(cb: () => void): void",
        "export fn later(cb: handler () => void): void instantiates",
        "export fn now(cb: () => void): void instantiates",
        "export fn mixed(spec: { kind: \"a\", cb: handler () => void } | { kind: \"b\", cb: () => void }): void instantiates",
        "export fn load(): Promise<number>",
        "",
    ].join("\n")).unwrap();
    std::fs::write(dir.join("host.js"), "export const pick = s => s.cb(), read = f => f(), drop = f => { f() }, both = f => f(), settle = f => f(), later = f => f(), now = f => f(), mixed = s => s.cb(), load = async () => 1;\n").unwrap();
    std::fs::write(dir.join("main.rx"), [
        "import { pick, read, drop, both, settle } from \"./host.js\"",
        "source choose := true",
        "source got := 0",
        "export default component App() {",
        "  <button onClick={() => {",
        "    let selected = choose ? read : drop",
        "    got := pick({ kind: \"read\", cb: () => 41 })",
        "    selected(() => 42)",
        "    got := both(() => 43)",
        "    settle(() => 44)",
        "  }}>{got}</button>",
        "}",
        "",
    ].join("\n")).unwrap();
    std::fs::write(dir.join("mixed.rx"), [
        "import { later, now, mixed } from \"./host.js\"",
        "source choose := true",
        "source got := 0",
        "export default component App() {",
        "  f = choose ? later : now",
        "  a1 = f(() => { got := 1 })",
        "  a2 = mixed({ kind: \"b\", cb: () => { got := 2 } })",
        "  a3 = later(() => { got := 3 })",
        "  <p>{got}</p>",
        "}",
        "",
    ].join("\n")).unwrap();
    for (i, call) in ["selected(go)", "pick({ kind: \"read\", cb: go })", "both(go)"].iter().enumerate() {
        std::fs::write(dir.join(format!("rej{i}.rx")), [
            "import { pick, read, drop, both, load } from \"./host.js\"",
            "source choose := true",
            "export default component App() {",
            "  action go() rejects(Error) { await load() }",
            "  <button onClick={() => {",
            "    let selected = choose ? read : drop",
            &format!("    {call}"),
            "  }}>x</button>",
            "}",
            "",
        ].join("\n")).unwrap();
    }
    let run = |f: &str| -> serde_json::Value { serde_json::from_slice(&Command::new(rxc).arg("app").arg(dir.join(f)).output().unwrap().stdout).unwrap() };
    let codes = |j: &serde_json::Value| -> Vec<(String, i64)> { j["diagnostics"].as_array().map(|a| a.iter().map(|d| (d["code"].as_str().unwrap().to_string(), d["line"].as_i64().unwrap())).collect()).unwrap_or_default() };
    let main = run("main.rx");
    let mixed = run("mixed.rx");
    let rejected: Vec<Vec<(String, i64)>> = (0..3).map(|i| codes(&run(&format!("rej{i}.rx")))).collect();
    let _ = std::fs::remove_dir_all(&dir);
    assert!(main["diagnostics"].is_null(), "{}", main["diagnostics"]);
    let code: String = main["modules"].as_object().unwrap().values().map(|m| m["code"].as_str().unwrap().to_string()).collect();
    let flat: String = code.split_whitespace().collect::<Vec<_>>().join(" ");
    for kept in ["\"cb\": () => 41 }", "v$selected(() => 42)", "v$both(() => 43)"] {
        assert!(flat.contains(kept), "{kept} in {flat}");
    }
    assert!(flat.contains("v$settle(() => { 44; })"), "the definite void still discards: {flat}");
    let m = codes(&mixed);
    for line in [6, 7] {
        assert!(m.contains(&("REACTIVE_WRITE_IN_OWNED_SCOPE".to_string(), line)), "line {line}: {m:?}");
    }
    assert!(!m.iter().any(|(_, l)| *l == 8), "a handler on every path may write: {m:?}");
    for r in &rejected {
        assert_eq!(r, &vec![("REJECTION_DROPPED".to_string(), 7)]);
    }
}

/// 2026-12-14: a callee's "*" covers a field another callee it may be names — compared at the field given, not at the
/// position's spelling: `(choose ? setter : reader)({ loader: () => 41 })` erased reader's answer (`() => { 41; }`).
/// Within one object a named field still overrides "*" (S-module-70 routeMix). (`ref/units.ts`, the test of this name.)
#[test]
fn wildcard_void_beside_named_reader() {
    let rxc = env!("CARGO_BIN_EXE_rxc");
    let dir = std::env::temp_dir().join(format!("rxc-void-star-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("host.d.rx"), [
        "export type Listener = handler () => void",
        "export fn setter(spec: { [k: string]: () => void }): number",
        "export fn reader(spec: { loader: () => number }): number",
        "export fn later(spec: { [k: string]: Listener }): void instantiates",
        "export fn now(spec: { loader: () => number }): void instantiates",
        "",
    ].join("\n")).unwrap();
    std::fs::write(dir.join("host.js"), "export const setter = s => { s.loader(); return 0 }, reader = s => s.loader(), later = s => s.loader(), now = s => s.loader();\n").unwrap();
    std::fs::write(dir.join("main.rx"), [
        "import { setter, reader } from \"./host.js\"",
        "source choose := true",
        "source got := 0",
        "export default component App() {",
        "  <button onClick={() => {",
        "    let f = choose ? setter : reader",
        "    got := f({ loader: () => 41 })",
        "    got := setter({ other: () => 42 })",
        "  }}>{got}</button>",
        "}",
        "",
    ].join("\n")).unwrap();
    std::fs::write(dir.join("mixed.rx"), [
        "import { later, now } from \"./host.js\"",
        "source choose := true",
        "source got := 0",
        "export default component App() {",
        "  g = choose ? later : now",
        "  a1 = g({ loader: () => { got := 1 } })",
        "  a2 = later({ loader: () => { got := 2 } })",
        "  <p>{got}</p>",
        "}",
        "",
    ].join("\n")).unwrap();
    let run = |f: &str| -> serde_json::Value { serde_json::from_slice(&Command::new(rxc).arg("app").arg(dir.join(f)).output().unwrap().stdout).unwrap() };
    let main = run("main.rx");
    let mixed = run("mixed.rx");
    let _ = std::fs::remove_dir_all(&dir);
    assert!(main["diagnostics"].is_null(), "{}", main["diagnostics"]);
    let code: String = main["modules"].as_object().unwrap().values().map(|m| m["code"].as_str().unwrap().to_string()).collect();
    let flat: String = code.split_whitespace().collect::<Vec<_>>().join(" ");
    assert!(flat.contains("\"loader\": () => 41"), "reader's answer kept: {flat}");
    assert!(flat.contains("() => { 42; }"), "the definite void still discards: {flat}");
    let m: Vec<(String, i64)> = mixed["diagnostics"].as_array().map(|a| a.iter().map(|d| (d["code"].as_str().unwrap().to_string(), d["line"].as_i64().unwrap())).collect()).unwrap_or_default();
    assert!(m.contains(&("REACTIVE_WRITE_IN_OWNED_SCOPE".to_string(), 6)), "now runs it: {m:?}");
    assert!(!m.iter().any(|(_, l)| *l == 7), "a handler on every path may write: {m:?}");
}

/// review P1 (2026-12-14): an array element is compared at its index, so `(c ? each : tup)([() => 43])` keeps tup's answer
/// (`[() => number]` reads "0", the walk recorded "*"); a handler alias that answers (`type Later = handler () => number`)
/// still reads it, so the read branch of a union keeps `() => 45`. Controls: a definite void array and a definite void
/// still discard. (`ref/units.ts`, the test of this name.)
#[test]
fn indexed_and_handler_answers_are_kept() {
    let rxc = env!("CARGO_BIN_EXE_rxc");
    let dir = std::env::temp_dir().join(format!("rxc-void-index-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("host.d.rx"), [
        "export type Later = handler () => number",
        "export fn each(cbs: Array<() => void>): number",
        "export fn tup(cbs: [() => number]): number",
        "export fn pick(spec: { kind: \"d\", cb: () => void } | { kind: \"r\", cb: Later }): number",
        "export fn drop(cb: () => void): void",
        "",
    ].join("\n")).unwrap();
    std::fs::write(dir.join("host.js"), "export const each = a => { a.forEach(f => f()); return 0 }, tup = a => a[0](), pick = s => s.cb(), drop = f => { f() };\n").unwrap();
    std::fs::write(dir.join("main.rx"), [
        "import { each, tup, pick, drop } from \"./host.js\"",
        "source choose := true",
        "source got := 0",
        "export default component App() {",
        "  <button onClick={() => {",
        "    let f = choose ? each : tup",
        "    got := f([() => 43])",
        "    got := pick({ kind: \"r\", cb: () => 45 })",
        "    got := each([() => 46])",
        "    drop(() => 47)",
        "  }}>{got}</button>",
        "}",
        "",
    ].join("\n")).unwrap();
    let out: serde_json::Value = serde_json::from_slice(&Command::new(rxc).arg("app").arg(dir.join("main.rx")).output().unwrap().stdout).unwrap();
    let _ = std::fs::remove_dir_all(&dir);
    assert!(out["diagnostics"].is_null(), "{}", out["diagnostics"]);
    let code: String = out["modules"].as_object().unwrap().values().map(|m| m["code"].as_str().unwrap().to_string()).collect();
    let flat: String = code.split_whitespace().collect::<Vec<_>>().join(" ");
    for kept in ["[() => 43]", "\"cb\": () => 45"] { assert!(flat.contains(kept), "{kept} kept: {flat}"); }
    for erased in ["() => { 46; }", "() => { 47; }"] { assert!(flat.contains(erased), "{erased} (control) in {flat}"); }
}

/// 10 SV-5a: every error class a JS module's declaration declares is sent as itself, whether or not the program names
/// it: an unnamed class is registered through the module's namespace (a class the module does not export is then no
/// class, not a link error). Before, only a named class was registered, and a rejection the program awaited with an
/// untyped boundary was sent as Solid's `Internal Server Error` while a fresh client showed its message. The reference
/// emitter does the same (`ref/units.ts`, the test of this name).
#[test]
fn every_declared_error_class_is_registered_named_or_not() {
    let rxc = env!("CARGO_BIN_EXE_rxc");
    let dir = std::env::temp_dir().join(format!("rxc-errs-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(dir.join("node_modules/peoplelib")).unwrap();
    std::fs::create_dir_all(dir.join("rx-types")).unwrap();
    std::fs::write(dir.join("node_modules/peoplelib/package.json"), r#"{"name":"peoplelib","type":"module","exports":{".":"./index.js"}}"#).unwrap();
    std::fs::write(dir.join("node_modules/peoplelib/index.js"), "export class NotFound extends Error {}\nexport const fetchPerson = async id => id;\n").unwrap();
    std::fs::write(dir.join("rx-types/peoplelib.d.rx"), "export error NotFound(id: string)\nexport error Gone\nexport pure fn fetchPerson(id: string): Promise<string> rejects(NotFound)\n").unwrap();
    let flat = |main: &str| {
        std::fs::write(dir.join("main.rx"), main).unwrap();
        let out = Command::new(rxc).arg("app").arg(dir.join("main.rx")).output().unwrap();
        let json: serde_json::Value = serde_json::from_slice(&out.stdout).unwrap();
        let code: String = json["modules"].as_object().unwrap_or_else(|| panic!("{json}")).values().map(|m| m["code"].as_str().unwrap().to_string()).collect();
        code.split_whitespace().collect::<Vec<_>>().join(" ")
    };
    let unnamed = flat("import { fetchPerson } from \"peoplelib\"\nexport default component App() {\n  p = await fetchPerson(\"9\")\n  {errored fallback(e) { <p>{e.message}</p> } { <p>{p}</p> }}\n}\n");
    let named = flat("import { fetchPerson, NotFound } from \"peoplelib\"\nexport default component App() {\n  p = await fetchPerson(\"9\")\n  {errored fallback(e: NotFound) { <p>{e.message}</p> } { <p>{p}</p> }}\n}\n");
    let _ = std::fs::remove_dir_all(&dir);
    for want in [r#"import * as w$$errors$peoplelib from "peoplelib";"#, r#"__rt.jsClass(w$$errors$peoplelib.NotFound, "peoplelib#NotFound", ["id"]);"#, r#"__rt.jsClass(w$$errors$peoplelib.Gone, "peoplelib#Gone");"#] {
        assert!(unnamed.contains(want), "{want} in {unnamed}");
    }
    for want in [r#"__rt.jsClass(w$NotFound, "peoplelib#NotFound", ["id"])"#, r#"__rt.jsClass(w$$errors$peoplelib.Gone, "peoplelib#Gone");"#] {
        assert!(named.contains(want), "{want} in {named}");
    }
    assert!(!named.contains("w$$errors$peoplelib.NotFound"), "{named}");
}

/// 02 E-13, RG-6d: a computed key is its import's value, read once where the record is made. An instantiating fn's record
/// result keeps it among the instance's live fields (`__rt.lazy` with the key's value in its key lists); an ordinary record
/// is a JS object literal with a computed property. The reference emitter does the same (`ref/units.ts`
/// `computed_keys_are_emitted_as_computed_properties`).
#[test]
fn computed_keys_are_emitted_as_computed_properties() {
    let rxc = env!("CARGO_BIN_EXE_rxc");
    let dir = std::env::temp_dir().join(format!("rxc-keys-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("store.d.rx"), "export const INTERNAL: unique symbol\nexport const keys: { readonly TAG: unique symbol }\nexport pure fn createStore(initial: number): { count: number } instantiates\nexport pure fn countOf(store: { count: number }): number\n").unwrap();
    std::fs::write(dir.join("store.js"), "export const INTERNAL = Symbol(), keys = { TAG: Symbol() }, createStore = n => ({ count: n }), countOf = s => s.count;\n").unwrap();
    std::fs::write(dir.join("main.rx"), [
        "import { INTERNAL, keys, createStore, countOf } from \"./store.js\"",
        "export fn createCounter(initial: number) {",
        "  store = createStore(initial)",
        "  count = countOf(store)",
        "  { [INTERNAL]: store, count }",
        "}",
        "export fn tagged(n: number) {",
        "  { [keys.TAG]: n, label: \"x\" }",
        "}",
        "",
    ].join("\n")).unwrap();
    let out = Command::new(rxc).arg("app").arg(dir.join("main.rx")).arg("--lib").output().unwrap();
    let _ = std::fs::remove_dir_all(&dir);
    let json: serde_json::Value = serde_json::from_slice(&out.stdout).unwrap();
    assert!(json["diagnostics"].is_null(), "{json}");
    let code: String = json["modules"].as_object().unwrap().values().map(|m| m["code"].as_str().unwrap().to_string()).collect();
    let flat: String = code.split_whitespace().collect::<Vec<_>>().join(" ");
    for want in ["__rt.lazy({ [v$INTERNAL]: v$store, \"count\": v$count }, [v$INTERNAL, \"count\"], [v$INTERNAL, \"count\"])", "[v$keys?.TAG]: v$n, \"label\": \"x\""] {
        assert!(flat.contains(want), "{want} in {flat}");
    }
}

#[test]
fn factories_read_ref_arguments_and_path_fields_live() {
    // 02 E-9b: a `ref` argument is read through `__rt.refArg` (a JS caller may pass a value); 03 RG-6d: a field that
    // only reads a path is a getter, any other field expression a memo. As ref/units.ts (the test of this name).
    let rxc = env!("CARGO_BIN_EXE_rxc");
    let dir = std::env::temp_dir().join(format!("rxc-refarg-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("store.d.rx"), "export pure fn createStore(initial: number): { items: { value: string[] } } instantiates\n").unwrap();
    std::fs::write(dir.join("store.js"), "export const createStore = n => ({ items: { value: [] } });\n").unwrap();
    std::fs::write(dir.join("main.rx"), [
        "import { createStore } from \"./store.js\"",
        "export fn list(ref config: { size: number }) {",
        "  store = createStore(peek(config.size))",
        "  { items: store.items.value, size: config.size, count: store.items.value.length + 1 }",
        "}",
        "export fn sized(ref config: { size: number }): number => config.size",
        "",
    ].join("\n")).unwrap();
    let out = Command::new(rxc).arg("app").arg(dir.join("main.rx")).arg("--lib").output().unwrap();
    let _ = std::fs::remove_dir_all(&dir);
    let json: serde_json::Value = serde_json::from_slice(&out.stdout).unwrap();
    assert!(json["diagnostics"].is_null(), "{json}");
    let code: String = json["modules"].as_object().unwrap().values().map(|m| m["code"].as_str().unwrap().to_string()).collect();
    let flat: String = code.split_whitespace().collect::<Vec<_>>().join(" ");
    for want in [
        "function v$list(v$config) { v$config = __rt.refArg(v$config);",
        "function v$sized(v$config) { v$config = __rt.refArg(v$config);",
        "\"items\": () => v$store()?.items?.value",
        "\"size\": () => v$config()?.size",
        "\"count\": __rt.memo(null, () =>",
    ] {
        assert!(flat.contains(want), "{want} in {flat}");
    }
}

/// E-4 (2026-12-14, the misuse benchmark's f22): a setup call whose value argument peeks reads its arguments in a memo
/// of their own and is made by its first reader (`__rt.instance`); one that peeks nothing is made in place as before.
#[test]
fn a_setup_call_whose_argument_peeks_is_made_by_its_first_reader() {
    let rxc = env!("CARGO_BIN_EXE_rxc");
    let dir = std::env::temp_dir().join(format!("rxc-instance-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("box.d.rx"), "export pure fn makeBox(init: unknown): unknown instantiates\n").unwrap();
    std::fs::write(dir.join("box.js"), "export const makeBox = init => ({ value: init });\n").unwrap();
    std::fs::write(dir.join("main.rx"), [
        "import { makeBox } from \"./box.js\"",
        "component Editor(props: { name: string }) {",
        "  box = makeBox(peek(props.name))",
        "  plain = makeBox(\"x\")",
        "  <p>{box.value}{plain.value}</p>",
        "}",
        "export default component App() {",
        "  <Editor name=\"Ann\" />",
        "}",
        "",
    ].join("\n")).unwrap();
    let out = Command::new(rxc).arg("app").arg(dir.join("main.rx")).output().unwrap();
    let _ = std::fs::remove_dir_all(&dir);
    let json: serde_json::Value = serde_json::from_slice(&out.stdout).unwrap();
    assert!(json["diagnostics"].is_null(), "{json}");
    let code: String = json["modules"].as_object().unwrap().values().map(|m| m["code"].as_str().unwrap().to_string()).collect();
    let flat: String = code.split_whitespace().collect::<Vec<_>>().join(" ");
    let flat = flat.replace("(__a) =>", "__a =>");
    // (2026-12-15) no list of reads beside it: the arguments are read once, tracked (a `peek` in them too, while they are
    // read for the call: `setupFirst`, ref/compile/setup-first.ts), until they answer; then never again
    assert!(flat.contains("const __inst$v$box = __rt.instance(() => [__rt.untrack(() => __rt.untrack(() => v$props?.name))], __a => v$makeBox(...__a));"), "{flat}");
    assert!(flat.contains("const v$box = __inst$v$box;"), "{flat}");
    assert!(flat.contains("const r$plain = v$makeBox(__rt.untrack(() => \"x\"));"), "{flat}");
    // the view below waits for it, in a computation of its own
    assert!(flat.contains("return __rt.after([__inst$v$box], () =>"), "{flat}");
}

/// E-4 (2026-12-14, after review): what may be pending as a component is set up is followed through the block — an alias
/// of a prop, an instance made from another, an RX setup fn, a result with `ref` parts — and the call waits for it.
/// (2026-12-15) The arguments themselves are read tracked until they answer (`setupFirst`), not a list of reads beside
/// them, which read a closure's call or a branch not taken (`false ? a() : "safe"`).
#[test]
fn a_setup_call_given_an_alias_or_another_instance_waits_too() {
    let rxc = env!("CARGO_BIN_EXE_rxc");
    let dir = std::env::temp_dir().join(format!("rxc-instance-alias-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("box.d.rx"), "export pure fn makeBox(init: unknown): unknown instantiates\nexport pure fn makeCell(init: string): { current: ref string; label: () => string } instantiates\n").unwrap();
    std::fs::write(dir.join("box.js"), "export const makeBox = init => ({ value: init });\nexport const makeCell = init => ({ current: () => init, label: () => init });\n").unwrap();
    std::fs::write(dir.join("main.rx"), [
        "import { makeBox, makeCell } from \"./box.js\"",
        "fn counter(start: string) {",
        "  source n := start",
        "  { get: () => n }",
        "}",
        "component Editor(props: { name: string }) {",
        "  a = props.name",
        "  inner = makeBox(peek(a))",
        "  outer = makeBox(inner)",
        "  c = counter(peek(a))",
        "  cell = makeCell(peek(a))",
        "  k = \"x\"",
        "  plain = makeBox(k)",
        "  <p>{outer.value.value}{c.get()}{cell.current}{plain.value}</p>",
        "}",
        "export default component App() {",
        "  <Editor name=\"Ann\" />",
        "}",
        "",
    ].join("\n")).unwrap();
    let out = Command::new(rxc).arg("app").arg(dir.join("main.rx")).output().unwrap();
    let _ = std::fs::remove_dir_all(&dir);
    let json: serde_json::Value = serde_json::from_slice(&out.stdout).unwrap();
    assert!(json["diagnostics"].is_null(), "{json}");
    let code: String = json["modules"].as_object().unwrap().values().map(|m| m["code"].as_str().unwrap().to_string()).collect();
    let flat: String = code.split_whitespace().collect::<Vec<_>>().join(" ").replace("(__a) =>", "__a =>");
    for want in [
        // a peek of an alias of a prop: its accessor read tracked first
        "const __inst$v$inner = __rt.instance(() => [__rt.untrack(() => __rt.untrack(() => v$a()))], __a => v$makeBox(...__a));",
        // an instance made from another waits for it
        "const __inst$v$outer = __rt.instance(() => [__rt.untrack(() => v$inner())], __a => v$makeBox(...__a));",
        // an RX setup fn: its accessor read through the instance
        "const __inst$v$c = __rt.instance(() => [__rt.untrack(() => __rt.untrack(() => v$a()))], __a => v$counter(...__a));",
        "const v$c = __rt.made(__inst$v$c);",
        // a result with `ref` parts: each part read through the instance
        "const __inst$v$cell = __rt.instance(",
        "\"current\": () => __inst$v$cell()[\"current\"]()",
        "\"label\": () => __inst$v$cell()[\"label\"]",
        "return __rt.after([ __inst$v$outer, __inst$v$c, __inst$v$cell ], () =>",
    ] {
        assert!(flat.contains(want), "{want} in {flat}");
    }
    // a constant is not pending: made in place
    assert!(flat.contains("const r$plain = v$makeBox(__rt.untrack(() => v$k()));") || flat.contains("const r$plain = v$makeBox(__rt.untrack(() => v$k));"), "{flat}");
}

/// `rxc parse` (the parser alone, which tooling/tree-sitter-rx's `parse:all` compares its grammar with): what each file
/// reads as, and where one stops, at a 0-based line and a byte column after a multi-byte character.
#[test]
fn parse_says_what_each_file_reads_as_and_where_one_stops() {
    let rxc = env!("CARGO_BIN_EXE_rxc");
    let dir = std::env::temp_dir().join(format!("rxc-parse-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("m.rx"), "export default component App() {\n  <p>hi</p>\n}\n").unwrap();
    std::fs::write(dir.join("api.d.rx"), "export pure fn load(id: number): Promise<string>\n").unwrap();
    std::fs::write(dir.join("lib.d.rx"), "// lib.rx — signature (09-modules MO-3). Sources are read-only to importers (MO-2). rx-signature=15\nexport action setCoupon(code, message?)\n").unwrap();
    std::fs::write(dir.join("bad.rx"), "// é\ncomponent A() {\n  <p>{</p>\n}\n").unwrap();
    let paths = ["m.rx", "api.d.rx", "lib.d.rx", "bad.rx"];
    let out = Command::new(rxc).current_dir(&dir).arg("parse").args(paths).output().unwrap();
    let stdout = String::from_utf8_lossy(&out.stdout);
    assert_eq!(out.status.code(), Some(1), "{stdout}");
    let rows: Vec<Vec<&str>> = stdout.lines().map(|l| l.split('\t').collect()).collect();
    assert_eq!(rows[0], ["m.rx", "ok", "module"]);
    assert_eq!(rows[1], ["api.d.rx", "ok", "declarations"]);
    assert_eq!(rows[2], ["lib.d.rx", "ok", "signature"]);
    assert_eq!(&rows[3][..2], ["bad.rx", "error"], "{stdout}");
    assert!(rows[3][2].starts_with("[2, "), "{stdout}");
    let piped = Command::new(rxc).current_dir(&dir).args(["parse", "--stdin"]).stdin(std::process::Stdio::piped()).stdout(std::process::Stdio::piped()).spawn().unwrap();
    use std::io::Write;
    piped.stdin.as_ref().unwrap().write_all(b"m.rx\napi.d.rx\n").unwrap();
    let out = piped.wait_with_output().unwrap();
    assert_eq!(out.status.code(), Some(0));
    assert_eq!(String::from_utf8_lossy(&out.stdout).lines().count(), 2);
    let _ = std::fs::remove_dir_all(&dir);
}
