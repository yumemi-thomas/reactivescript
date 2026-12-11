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

/// RG-7b, C-1: a provision given from its own context ends — what a `use` can fail with is what the context's provisions
/// can, and one that uses the context asked itself again without end (`fails_node` overflowed the stack, and the process
/// was aborted: a build, the editor). Each shape that did is read to its end: accepted (what is above it), or a CYCLE.
#[test]
fn a_provision_given_from_its_own_context_ends() {
    let rxc = env!("CARGO_BIN_EXE_rxc");
    let dir = std::env::temp_dir().join(format!("rxc-own-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let tail = "component Leaf() { <i>{use c}</i> }\nexport default component App() { <P><Leaf /></P> }\n";
    let p = |body: &str| format!("component P(props: {{ children: View }}) {{\n{body}\n  <b>{{props.children}}</b>\n}}\n{tail}");
    let cases: Vec<(&str, String, Option<&str>)> = vec![
        ("itself", format!("context c: string = \"out\"\n{}", p("  provide c = use c")), None),
        ("plus", format!("context c: string = \"out\"\n{}", p("  provide c = (use c) + \"!\"")), None),
        ("closure", format!("context c: {{ n: number, twice: () => number }} = {{ n: 1, twice: () => 2 }}\ncomponent P(props: {{ children: View }}) {{\n  provide c = {{ n: 2, twice: () => (use c).n * 2 }}\n  <b>{{props.children}}</b>\n}}\ncomponent Leaf() {{ <i>{{(use c).twice()}}</i> }}\nexport default component App() {{ <P><Leaf /></P> }}\n"), None),
        ("branch", format!("context c: string = \"out\"\ncomponent P(props: {{ children: View }}) {{\n  <b>{{if true {{ provide c = (use c) + \"!\"\n    {{props.children}} }}}}</b>\n}}\n{tail}"), None),
        ("root", format!("context c: string = \"out\"\nprovide c = (use c) + \"!\"\n{}", p("")), None),
        ("two", format!("context c: string = \"out\"\ncontext d: string = \"d\"\n{}", p("  provide c = use d\n  provide d = use c")), Some("CYCLE")),
        ("name", format!("context c: string = \"out\"\n{}", p("  o = use c\n  provide c = o")), Some("CYCLE")),
        ("names", format!("context c: string = \"out\"\n{}", p("  o = use c\n  q = o + \"!\"\n  provide c = q")), Some("CYCLE")),
        ("default", format!("context c: string = (use c) + \"!\"\n{}", p("")), Some("CYCLE")),
        ("defaults", format!("context c: string = use d\ncontext d: string = use c\n{}", p("")), Some("CYCLE")),
        ("none above", format!("context c: string\ncomponent P(props: {{ children: View }}) {{\n  provide c = (use c) + \"!\"\n  <b>{{props.children}}</b>\n}}\nexport default component App() {{ <P>x</P> }}\n"), Some("CONTEXT_NOT_FOUND")),
    ];
    for (name, src, code) in cases {
        std::fs::write(dir.join("main.rx"), &src).unwrap();
        let out = Command::new(rxc).current_dir(&dir).args(["check", "main.rx"]).output().unwrap();
        let all = format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
        match code {
            None => assert_eq!(out.status.code(), Some(0), "{name}: {all}\n{src}"),
            Some(c) => assert!(out.status.code() == Some(1) && all.contains(c), "{name}: expected {c}: {all}\n{src}"),
        }
    }
    let _ = std::fs::remove_dir_all(&dir);
}

/// RG-4c, SV-7d: providers of one context that holds a view, nested, each of whose views shows the context again — what
/// each view holds is placed once where it is shown, not once for every path through the others (six of them took a
/// minute, eight never ended).
#[test]
fn nested_providers_of_one_view_context_are_placed_once() {
    let rxc = env!("CARGO_BIN_EXE_rxc");
    let dir = std::env::temp_dir().join(format!("rxc-nest-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let mut body = String::from("<P />");
    for _ in 0..14 {
        body = format!("<R>{{view c (o) {{ <P /> }}}}{body}</R>");
    }
    let src = format!("context c: (o: {{ v: string }}) => View\ncomponent R(p: {{ c: (o: {{ v: string }}) => View; children?: View }}) {{ provide c = p.c\n  <div>{{p.children}}</div> }}\ncomponent P() {{ <b><use.c v=\"x\" /></b> }}\nexport default component App() {{ {body} }}\n");
    std::fs::write(dir.join("main.rx"), src).unwrap();
    let t = std::time::Instant::now();
    let out = Command::new(rxc).current_dir(&dir).args(["check", "main.rx"]).output().unwrap();
    assert_eq!(out.status.code(), Some(0), "{}", String::from_utf8_lossy(&out.stderr));
    assert!(t.elapsed().as_secs() < 10, "{:?}", t.elapsed());
    let _ = std::fs::remove_dir_all(&dir);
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

/// CP-8f: `check` reports every module of the program: a module that does not parse hides no other's errors. Its parse
/// error is the one a strict parse stops at; a module that imports it, even through another, is not checked (what it
/// declares is not known); the others are (solidjs/reactivescript#98 found that `check` stopped at the first).
#[test]
fn check_reports_every_module_past_a_parse_error() {
    let rxc = env!("CARGO_BIN_EXE_rxc");
    let dir = std::env::temp_dir().join(format!("rxc-recover-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("bad.rx"), "export component Bad() {\n  <p>{</p>\n}\n").unwrap();
    std::fs::write(dir.join("worse.rx"), "export component Worse() {\n  x = (1 +\n  <p>x</p>\n}\n").unwrap();
    std::fs::write(dir.join("via.rx"), "import { Bad } from \"./bad.rx\"\nexport component Via() { <Bad />{nope} }\n").unwrap();
    std::fs::write(dir.join("other.rx"), "export x = 1\nexport other = undefinedName + x\n").unwrap();
    std::fs::write(dir.join("main.rx"), "import { Via } from \"./via.rx\"\nimport { Worse } from \"./worse.rx\"\nimport { other } from \"./other.rx\"\nexport default component App() {\n  <p>{other}{alsoUnbound}<Via /><Worse /></p>\n}\n").unwrap();
    let out = Command::new(rxc).current_dir(&dir).args(["check", "main.rx"]).output().unwrap();
    let (stdout, stderr) = (String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
    assert_eq!(out.status.code(), Some(1), "{stderr}");
    assert!(!stdout.contains("ok"), "{stdout}");
    assert!(stderr.contains("bad.rx:2:7: error PARSE"), "{stderr}");
    assert!(stderr.contains("worse.rx:") && stderr.matches("error PARSE").count() == 2, "{stderr}");
    // spec/99: placed on the name it is about, `file:line:col` (the column of `undefinedName`, UTF-16, 1-based)
    assert!(stderr.contains("other.rx:2:16: error UNBOUND") && stderr.contains("undefinedName"), "{stderr}");
    assert!(!stderr.contains("nope") && !stderr.contains("alsoUnbound"), "a module that imports a broken one is not checked: {stderr}");
    let out = Command::new(rxc).current_dir(&dir).args(["check", "--json", "main.rx"]).output().unwrap();
    let v: serde_json::Value = serde_json::from_slice(&out.stdout).unwrap();
    let codes: Vec<&str> = v["diagnostics"].as_array().unwrap().iter().map(|d| d["code"].as_str().unwrap()).collect();
    assert_eq!(codes, ["PARSE", "PARSE", "UNBOUND"], "{v}");
    // the anchor in `--json`: `col` beside `line`, and the range is the name's (LSP's 0-based UTF-16 columns), not the line's
    let u = &v["diagnostics"][2];
    assert_eq!((u["line"].as_i64(), u["col"].as_i64()), (Some(2), Some(16)), "{u}");
    assert_eq!((u["range"]["start"]["column"].as_i64(), u["range"]["end"]["column"].as_i64()), (Some(15), Some(28)), "{u}");
    let out = Command::new(rxc).current_dir(&dir).args(["check", "other.rx"]).output().unwrap();
    assert!(String::from_utf8_lossy(&out.stderr).contains("UNBOUND"));
    let _ = std::fs::remove_dir_all(&dir);
}

/// 11 CP-4d (2026-11-29): a route-only module of a page (`rxc app page.rx --pick route`, what `?rx-page?pick=route` asks
/// of the Vite plugin): the record and what it names, and nothing of the page's components or the modules only they
/// import; a record that names the page's state is refused, since the route-only module is an instance of its own.
#[test]
fn a_route_only_module_holds_the_record_and_what_it_names() {
    let rxc = env!("CARGO_BIN_EXE_rxc");
    let dir = std::env::temp_dir().join(format!("rxc-pick-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("card.rx"), "export component Card(props: { t: string }) {\n  <p class=\"card-only\">{props.t}</p>\n}\n").unwrap();
    std::fs::write(dir.join("load.rx"), "export fn load(id: string): string => `item ${id}`\n").unwrap();
    let page = |record: &str| format!("import {{ Card }} from \"./card.rx\"\nimport {{ load }} from \"./load.rx\"\ntype Args = {{ params: {{ id?: string }} }}\nfn idOf(a: Args): string => a.params.id ?? \"\"\nsource seen := 0\n{record}\nexport default component Page() {{\n  <Card t=\"page-only\" />\n}}\n");
    std::fs::write(dir.join("page.rx"), page("export route = {\n  preload: (a: Args) => load(idOf(a))\n}")).unwrap();
    let file = dir.join("page.rx");
    let out = Command::new(rxc).args(["app", file.to_str().unwrap(), "--pick", "route"]).output().unwrap();
    let v: serde_json::Value = serde_json::from_slice(&out.stdout).unwrap_or_else(|_| panic!("{}", String::from_utf8_lossy(&out.stdout)));
    let code = v["modules"].as_object().and_then(|m| m.iter().find(|(k, _)| k.ends_with("/page.rx"))).map(|(_, m)| m["code"].as_str().unwrap().to_string()).unwrap_or_else(|| panic!("{v}"));
    assert!(code.contains("\"preload\"") && code.contains("v$idOf") && code.contains("load.rx"), "{code}");
    assert!(!code.contains("card.rx") && !code.contains("page-only") && !code.contains("v$seen") && !code.contains("Page"), "{code}");
    assert_eq!(v["records"], serde_json::json!({ "route": ["preload"] }));
    // the whole page, for the control: its components and their module are there
    let whole = Command::new(rxc).args(["app", file.to_str().unwrap(), "--lib"]).output().unwrap();
    let w = String::from_utf8_lossy(&whole.stdout);
    assert!(w.contains("page-only") && w.contains("card.rx"), "{w}");
    // a record that names the page's state is refused
    std::fs::write(dir.join("page.rx"), page("export route = {\n  preload: (a: Args) => load(`${idOf(a)} ${seen}`)\n}")).unwrap();
    let out = Command::new(rxc).args(["app", file.to_str().unwrap(), "--pick", "route"]).output().unwrap();
    let s = String::from_utf8_lossy(&out.stdout);
    assert!(s.contains("names seen, which is the page's"), "{s}");
    // a name of the page's that is no record is refused; one it does not declare is none (the plugin exports it undefined)
    let out = Command::new(rxc).args(["app", file.to_str().unwrap(), "--pick", "idOf"]).output().unwrap();
    assert!(String::from_utf8_lossy(&out.stdout).contains("idOf is no exported record"), "{}", String::from_utf8_lossy(&out.stdout));
    let out = Command::new(rxc).args(["app", file.to_str().unwrap(), "--pick", "loader"]).output().unwrap();
    let v: serde_json::Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(v["records"], serde_json::json!({}), "{v}");
    let _ = std::fs::remove_dir_all(&dir);
}
