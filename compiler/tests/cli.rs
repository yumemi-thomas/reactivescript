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
    assert!(stderr.contains("other.rx:2: error UNBOUND") && stderr.contains("undefinedName"), "{stderr}");
    assert!(!stderr.contains("nope") && !stderr.contains("alsoUnbound"), "a module that imports a broken one is not checked: {stderr}");
    let out = Command::new(rxc).current_dir(&dir).args(["check", "--json", "main.rx"]).output().unwrap();
    let v: serde_json::Value = serde_json::from_slice(&out.stdout).unwrap();
    let codes: Vec<&str> = v["diagnostics"].as_array().unwrap().iter().map(|d| d["code"].as_str().unwrap()).collect();
    assert_eq!(codes, ["PARSE", "PARSE", "UNBOUND"], "{v}");
    let out = Command::new(rxc).current_dir(&dir).args(["check", "other.rx"]).output().unwrap();
    assert!(String::from_utf8_lossy(&out.stderr).contains("UNBOUND"));
    let _ = std::fs::remove_dir_all(&dir);
}
