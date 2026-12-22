use super::*;
use crate::modules::load_modules;

fn codes(src: &str, spa: bool) -> Vec<(i64, String)> {
    let read = |p: &str| if p == "/app.rx" { Some(src.to_string()) } else { None };
    let set = load_modules("/app.rx", &read).unwrap();
    check_modules(&set, spa).diags.iter().map(|d| (d.line, d.code.clone())).collect()
}

#[test]
fn catching_only_the_first_rejection_does_not_pass() {
    let load = |clauses: &str| load_modules("main.rx", &|p| match p {
        "main.rx" => Some(r#"import { f } from "./m.rx"
import { Late, Big } from "./e.rx"
source s := 1
export action go() {
  try { await f(1) } catch (e: Late) { s := 2 }
}
export default component App() {
  <button onClick={() => { go() }}>x</button>
}
"#.into()),
        "e.rx" => Some("export error Late()\nexport error Big()\n".into()),
        "m.d.rx" => Some(format!("export pure fn f(a) {clauses}\n")),
        _ => None,
    });
    let bad = load("rejects(./e.rx#Late) rejects(./e.rx#Big)").err().unwrap();
    assert!(bad.0.contains("a fn's rows near 'rejects(./e.rx#Big)'"), "{}", bad.0);
    let both = load("rejects(./e.rx#Late | ./e.rx#Big)").unwrap();
    let checked = check_modules(&both, false);
    assert!(checked.diags.iter().any(|d| d.code == "UNCAUGHT_ACTION_FAILURE" && d.msg.contains("Big")));
    assert!(check_modules(&load("rejects(./e.rx#Late)").unwrap(), false).diags.is_empty());
}

#[test]
fn index_signature_is_every_other_key() {
    // R-d (2026-12-14): read at its first `:`, `[key: string]: T` was a field named `[key` of type `string]: T`
    let fs = ty_fields("{ getParentRoute: () => any; [key: string]: () => void; readonly [k: number]?: any; [\"a-b\"]: string; [Symbol.iterator](): Iterator<any> }").unwrap();
    assert_eq!(fs, [("getParentRoute", "() => any"), ("*", "() => void"), ("*", "any"), ("a-b", "string")].map(|(k, t)| (k.to_string(), t.to_string())));
    assert_eq!(ty_fields("{ [K in Keys]-?: (x: K) => void }").unwrap(), [("*".to_string(), "(x: K) => void".to_string())]);
    // a key the record does not name is its index signature's; a named key is its own
    assert_eq!(ty_step("{ onX: () => number; [key: string]: () => void }", &TStep::Field("loader".into())).as_deref(), Some("() => void"));
    assert_eq!(ty_step("{ onX: () => number; [key: string]: () => void }", &TStep::Field("onX".into())).as_deref(), Some("() => number"));
    assert_eq!(ty_step("{ onX: () => number }", &TStep::Field("loader".into())), None);
    // Astra P1: `Record<K, T>` is `{ [P in K]: T }`, a quoted key union naming its keys
    assert_eq!(ty_fields("Record<string, () => void>").unwrap(), [("*".to_string(), "() => void".to_string())]);
    assert_eq!(ty_fields("Record<\"a\" | 'b', Cb>").unwrap(), [("a", "Cb"), ("b", "Cb")].map(|(k, t)| (k.to_string(), t.to_string())));
    assert_eq!(ty_step("Record<string, Listener>", &TStep::Field("loader".into())).as_deref(), Some("Listener"));
}

// ---- MO-10k (ruled 2026-11-22): the guarantees, over every way a value is handed on ----
// Not a list of cases: each confined value is put through every wrapper below and every pair of them (one inside
// the other), and each result into every way out. The reference runs the same matrix (`ref/units.ts`).
const LIB: &str = "export pure fn createTable(ref options: { columns: { cell: Component }[] }): any renders\nexport pure fn flexRender(comp: any, props: any): any\nexport fn stashJs(x: any): void\nexport pure fn createClock(): any instantiates methods(format)\nexport pure fn createLabel(width: number): any instantiates\nexport pure fn useQ(): { data: pending fails(Error) any; isFetching: boolean }\nexport pure fn createStore<T>(init: T): [T, (update: (draft state: T) => T | void) => void]\nexport fn later(f: handler () => void): void\n";
/// The ways an expression hands a value on: `X` is the value.
const WRAPS: &[&str] = &[
    "X", "[X]", "[X][0]", "({ a: X })", "({ a: X }).a", "keep(X)", "keep(keep(X))", "id(id(X))", "o.f(X)", "[(y) => y][0](X)", "(true ? keep : keep)(X)", "mk(X)()",
    "(() => X)()", "[].concat([X])", "[].concat([X])[0]", "(true ? X : null)", "(X ?? null)", "(X || null)", "map([X], (y) => y)", "map([X], (y) => y)[0]",
    "filter([X], (y) => true)", "[X, 1].filter((y) => true)", "[...[X]]", "({ ...({ a: X }) })", "X.part", "X[\"part\"]", "X[k]", "(peek X)",
];
fn wrapped(of: &str) -> Vec<String> {
    let one: Vec<String> = WRAPS.iter().map(|w| w.replace('X', of)).collect();
    let mut out = one.clone();
    for w in WRAPS {
        for inner in &one[1..] {
            out.push(w.replace('X', inner));
        }
    }
    out
}
fn codes_of(main: &str) -> Vec<String> {
    let main = format!("import {{ createTable, flexRender, stashJs, createClock, createLabel, useQ, createStore, later }} from \"./lib.js\"\nfn keep(x) {{ x }}\nfn mk(x) {{ () => x }}\nsource held: any := null\ncontext ctx: any\ncomponent Cell() {{ <b>c</b> }}\ncomponent Grid(props: {{ t: any }}) {{ <p>ok</p> }}\n{main}");
    let read = |p: &str| match p {
        "/app.rx" => Some(main.clone()),
        "/lib.d.rx" => Some(LIB.to_string()),
        _ => None,
    };
    let set = load_modules("/app.rx", &read).unwrap_or_else(|e| panic!("{}\n{main}", e.0));
    check_modules(&set, false).diags.iter().map(|d| d.code.clone()).collect()
}
const LOCALS: &str = "  o = { f: (x) => x }\n  id = (x) => x\n  k = \"part\"\n";

/// MO-10k (closed 2026-11-22): each confined value has a closed set of operations; a method call outside it is
/// refused, whatever the syntax around it — an inherited method, a record that mentions the value, a closure kept
/// in a value. The safe forms beside each are accepted.
#[test]
fn each_confined_value_has_a_closed_set_of_operations() {
    const LIB2: &str = "export pure fn useQ(): { data: pending fails(Error) any; isFetching: boolean; refetch: () => void; inner: { more: pending any; n: number } }\nexport pure fn createStore<T>(init: T): [T, (update: (draft state: T) => T | void) => void]\nexport pure fn createTable(ref options: { columns: { cell: Component }[] }): { label: string; count: () => number; rows: { id: string; cells: any[] }[]; setPage: (n: any) => void; meta: any } renders methods(setPage)\nexport pure fn createClock(): any instantiates methods(format)\nexport pure fn createLabel(width: any): any instantiates\nexport fn later(f: handler () => void): void\nexport fn stashJs(x: any): void\n";
    let run = |main: &str| -> Vec<String> {
        let main = format!("import {{ useQ, createStore, createTable, createClock, createLabel, later, stashJs }} from \"./lib.js\"\nsource held: any := null\nsource n := 0\ncomponent Cell() {{ <b>c</b> }}\ncomponent Grid(props: {{ t: any; onF: (x: any) => void }}) {{ <p>ok</p> }}\n{main}");
        let read = |p: &str| match p {
            "/app.rx" => Some(main.clone()),
            "/lib.d.rx" => Some(LIB2.to_string()),
            _ => None,
        };
        let set = load_modules("/app.rx", &read).unwrap();
        check_modules(&set, false).diags.iter().map(|d| d.code.clone()).collect()
    };
    // MO-10f: what is read from a result with held fields is a field its declaration names
    for m in ["valueOf", "toJSON", "toString", "hasOwnProperty", "constructor", "part"] {
        for read in ["orig.M()", "orig[\"M\"]()", "orig.M", "q.M()", "orig.inner.M()", "orig.inner.M"] {
            let src = format!("export default component App() {{\n  orig = useQ()\n  q = orig\n  k = \"valueOf\"\n  <Grid t={{{}}} onF={{(x) => {{}}}} />\n}}\n", read.replace('M', m));
            assert!(run(&src).iter().any(|c| c == "RESULT_AS_VALUE"), "accepted:\n{src}");
        }
    }
    let src = "export default component App() {\n  orig = useQ()\n  k = \"valueOf\"\n  <Grid t={orig[k]()} onF={(x) => {}} />\n}\n";
    assert!(run(src).iter().any(|c| c == "RESULT_AS_VALUE"), "accepted:\n{src}");
    let src = "export default component App() {\n  orig = useQ()\n  <Grid t={orig.isFetching} onF={(x) => { orig.refetch() }} />\n  <p>{orig.inner.n}</p>\n}\n";
    assert_eq!(run(src), Vec::<String>::new(), "{src}");
    // MO-10i: what is called on a draft is a method of plain data, by name; a function it calls is a closure written there
    let store = "  [todos, setTodos] = createStore<{ items: { n: number }[] }>({ items: [] })\n";
    for body in ["d.items.forEach(keep)", "d.items.map(keep)", "d.items.sort(keep)", "d.items.each((x) => x)", "d.items.push.bind(d.items)", "d.valueOf.call(d)", "d.items[\"forEach\"](keep)", "d.items[m]((x) => x)", "d.items.forEach((row) => { later(() => { held := row }) })", "d.items.slice(0).forEach(keep)"] {
        let src = format!("export default component App() {{\n{store}  <button onClick={{() => {{ let keep = (x) => {{ held := x }}; let m = \"forEach\"; setTodos((d) => {{ {body} }}) }}}}>x</button>\n}}\n");
        assert!(run(&src).iter().any(|c| c == "DRAFT_ESCAPES"), "accepted:\n{src}");
    }
    let src = format!("export default component App() {{\n{store}  <button onClick={{() => {{ setTodos((d) => {{ d.items.forEach((row) => {{ held := row; row.n := 1 }}); held := d.items.values(); held := d.items.map((row) => row).filter((row) => row.n > 0); d.items.push({{ n: 1 }}); d.items.sort((a, b) => a.n - b.n); held := d.items.valueOf() }}) }}}}>x</button>\n}}\n");
    assert_eq!(run(&src), Vec::<String>::new(), "{src}");
    // MO-11l: a method keeps nothing only when the declaration names it and it is called on the value's own name
    for call in ["({ f: props.onF, t: table }).f(table)", "[props.onF, table][0](table)", "box.f(table)", "table.meta.f(table)", "table.rows.push(table)", "table.other(table.rows)", "alias.f(table.rows[0])"] {
        let src = format!("component Host(props: {{ onF: (x: any) => void }}) {{\n  table = createTable({{ columns: [{{ cell: Cell }}] }})\n  box = {{ f: props.onF, t: table }}\n  alias = box\n  <button onClick={{() => {{ {call} }}}}>x</button>\n}}\nexport default component App() {{\n  <Host onF={{(x) => {{ held := x }}}} />\n}}\n");
        assert!(run(&src).iter().any(|c| c == "RENDERS_ESCAPES"), "accepted:\n{src}");
    }
    // …and a declared method on its own name, a declared scalar, a primitive made of a part are free
    let src = "component Host(props: { onF: (x: any) => void }) {\n  table = createTable({ columns: [{ cell: Cell }] })\n  <button onClick={() => { table.setPage(table.rows); props.onF(table.label); props.onF(table.count()); props.onF(table.rows[0].id); props.onF(len(table.rows)) }}>x</button>\n  <Grid t={table.label} onF={(x) => {}} />\n  {for row in table.rows { <Grid t={row.id} onF={(x) => {}} /> }}\n}\nexport default component App() {\n  <Host onF={(x) => { held := x }} />\n}\n";
    assert_eq!(run(src), Vec::<String>::new(), "{src}");
    // …but an undeclared field of it, or a part whose type is not a primitive's, is the value's
    for arg in ["table.meta", "table.rows[0]", "table.rows[0].cells", "table.rows", "table.other"] {
        let src = format!("component Host(props: {{ onF: (x: any) => void }}) {{\n  table = createTable({{ columns: [{{ cell: Cell }}] }})\n  <Grid t={{{arg}}} onF={{(x) => {{}}}} />\n}}\nexport default component App() {{\n  <Host onF={{(x) => {{}}}} />\n}}\n");
        assert!(run(&src).iter().any(|c| c == "RENDERS_ESCAPES"), "accepted:\n{src}");
    }
    // E-10, E-5a: a closure kept in a value reads, when it is called, what its body reads
    for holder in ["box.read()", "fs[0]()", "mk()()", "again.read()", "({ read: () => n }).read()", "[() => n][0]()", "pick.any()", "boxes[0].read()"] {
        for (read, code) in [("createLabel(E)", "SNAPSHOT_ARGUMENT"), ("peek E", "SNAPSHOT_KEPT")] {
            let src = format!("export default component App() {{\n  box = {{ read: () => n }}\n  fs = [() => n]\n  mk = () => () => n\n  again = box\n  pick = true ? box : {{ any: () => 1 }}\n  boxes = [box]\n  label = {}\n  <p onClick={{() => {{ n := n + 1 }}}}>{{label}}</p>\n}}\n", read.replace('E', holder));
            assert!(run(&src).iter().any(|c| c == code), "accepted ({code}):\n{src}");
        }
    }
    // …and a slot the expression itself names is that slot: another field, a literal's own item
    let src = "export default component App() {\n  clock = createClock()\n  box = { read: () => n, unit: () => \"u\" }\n  a = createLabel(box.unit())\n  b = createLabel([clock, 5][1])\n  c = createLabel({ a: clock, b: 5 }.b)\n  d = peek [() => n, () => 1][1]()\n  <p onClick={() => { n := n + 1 }}>{a} {b} {c} {d} {box.read()}</p>\n}\n";
    assert_eq!(run(src), Vec::<String>::new(), "{src}");
}
#[test]
fn a_declared_type_is_read_a_step_at_a_time() {
    let t = "{ label: string; count: () => number; rows: { id: string; cells: any[] }[]; state?: { page: number } | undefined; get: (k: string) => readonly (\"a\" | \"b\")[] }";
    let f = |k: &str| TStep::Field(k.to_string());
    assert_eq!(ty_step(t, &f("label")).as_deref(), Some("string"));
    assert!(ty_scalar(&ty_step(t, &f("label")).unwrap()));
    assert_eq!(ty_step(&ty_step(t, &f("count")).unwrap(), &TStep::Call).as_deref(), Some("number"));
    let row = ty_step(&ty_step(t, &f("rows")).unwrap(), &TStep::Elem).unwrap();
    assert_eq!(ty_step(&row, &f("id")).as_deref(), Some("string"));
    assert!(!ty_scalar(&ty_step(&row, &f("cells")).unwrap()));
    assert_eq!(ty_step(&ty_step(t, &f("state")).unwrap(), &f("page")).as_deref(), Some("number"));
    let got = ty_step(&ty_step(&ty_step(t, &f("get")).unwrap(), &TStep::Call).unwrap(), &TStep::Elem).unwrap();
    assert!(ty_scalar(&got), "{got}");
    assert_eq!(ty_step(t, &f("valueOf")), None);
    for no in ["any", "Row", "string | Row", "{ a: string }", "() => string", "string[]"] {
        assert!(!ty_scalar(no), "{no}");
    }
    for yes in ["string", "number | undefined", "\"a\" | \"b\"", "boolean | null", "(string)", "1 | 2"] {
        assert!(ty_scalar(yes), "{yes}");
    }
}
/// MO-11l: whatever is made of a `renders` value by handing it on, it leaves through no way out.
#[test]
fn a_renders_value_leaves_through_no_way_out() {
    let outs = ["  <Grid t={E} />", "  <Grid t={() => E} />", "  provide ctx = E\n  <p>x</p>", "  <button onClick={() => { held := E }}>x</button>", "  <button onClick={() => { stashJs(E) }}>x</button>", "  v = true ? throw E : 1\n  <p>x</p>"];
    for e in wrapped("table") {
        for out in outs {
            let src = format!("export default component App() {{\n  table = createTable({{ columns: [{{ cell: Cell }}] }})\n{LOCALS}{}\n}}\n", out.replace('E', &e));
            assert!(codes_of(&src).iter().any(|c| c == "RENDERS_ESCAPES"), "accepted:\n{src}");
        }
        let src = format!("table = createTable({{ columns: [{{ cell: Cell }}] }})\no = {{ f: (x) => x }}\nid = (x) => x\nk = \"part\"\nexport out = {e}\nexport default component App() {{\n  <p>x</p>\n}}\n");
        assert!(codes_of(&src).iter().any(|c| c == "RENDERS_ESCAPES"), "accepted:\n{src}");
    }
}
/// MO-11l: and what makes a primitive of it is free to leave — the rule refuses values, not mentions.
#[test]
fn a_primitive_made_of_a_renders_value_leaves() {
    let prims = ["len(E)", "str(E)", "E == null", "!E", "`${E}`", "(E ? 1 : 2)", "len(E) + 1"];
    // (a call of a function the checker cannot name is refused itself, whatever is made of its result)
    for e in wrapped("table").into_iter().take(WRAPS.len()).filter(|e| !["o.f(", "[0](", "? keep", "concat"].iter().any(|u| e.contains(u))) {
        for p in prims {
            let v = p.replace('E', &e);
            let src = format!("export default component App() {{\n  table = createTable({{ columns: [{{ cell: Cell }}] }})\n{LOCALS}  provide ctx = {v}\n  <Grid t={{{v}}} />\n  <Grid t={{() => {{ table.next() }}}} />\n}}\n");
            assert!(!codes_of(&src).iter().any(|c| c == "RENDERS_ESCAPES"), "refused:\n{src}");
        }
    }
}
/// E-10, E-5a: a method the declaration does not name, or a field, read through anything made of an instance is a read
/// of what may change.
#[test]
fn a_read_through_what_may_be_an_instance_changes() {
    for e in wrapped("clock") {
        for (read, code) in [("createLabel(E.now())", "SNAPSHOT_ARGUMENT"), ("createLabel(E.size)", "SNAPSHOT_ARGUMENT"), ("peek E.now()", "SNAPSHOT_KEPT")] {
            let src = format!("export default component App() {{\n  clock = createClock()\n{LOCALS}  label = {}\n  <p>{{label}}</p>\n}}\n", read.replace('E', &e));
            assert!(codes_of(&src).iter().any(|c| c == code), "accepted ({code}):\n{src}");
        }
    }
    // and the instance itself stays one: named, passed whole, its declared method called
    let src = format!("export default component App() {{\n  clock = createClock()\n  c = clock\n{LOCALS}  a = createLabel(clock.format())\n  b = createLabel(c.format())\n  d = peek clock.format()\n  <p>{{a}} {{b}} {{d}}</p>\n}}\n");
    assert_eq!(codes_of(&src), Vec::<String>::new(), "{src}");
}
/// MO-10f: a result whose fields hold or fail is never a value: however it is handed on, it is refused, so a held
/// field is only ever read by a path.
#[test]
fn a_result_with_held_fields_is_never_a_value() {
    // a field read out of it by a path (`orig.part`) is a value like any other: every other way of handing it on
    for e in wrapped("orig").into_iter().filter(|e| !["orig.part", "orig[\"part\"]", "orig[k]"].iter().any(|p| e.contains(p))) {
        for out in ["  <Grid t={E} />", "  y = [E]\n  <p>x</p>", "  <button onClick={() => { held := E }}>x</button>", "  provide ctx = E\n  <p>x</p>"] {
            let src = format!("export default component App() {{\n  orig = useQ()\n{LOCALS}{}\n}}\n", out.replace('E', &e));
            assert!(codes_of(&src).iter().any(|c| c == "RESULT_AS_VALUE"), "accepted:\n{src}");
        }
    }
    let src = format!("export default component App() {{\n  orig = useQ()\n  q = orig\n  <p>{{q.isFetching ? 1 : 2}} {{orig == null}} {{!orig}}</p>\n  <Grid t={{orig.isFetching}} />\n}}\n");
    assert_eq!(codes_of(&src), Vec::<String>::new(), "{src}");
}
/// MO-10i: a draft is named only in its own callback, and there every read of it is accepted (it is a copy).
#[test]
fn a_draft_is_named_only_in_its_callback() {
    let store = "  [todos, setTodos] = createStore<{ done: number }>({ done: 0 })\n";
    for e in wrapped("d") {
        let src = format!("export default component App() {{\n{store}{LOCALS}  <button onClick={{() => {{ setTodos((d) => {{ later(() => {{ held := {e} }}) }}) }}}}>x</button>\n}}\n");
        assert!(codes_of(&src).iter().any(|c| c == "DRAFT_ESCAPES"), "accepted:\n{src}");
        let closure = e.contains("(() =>");
        let src = format!("export default component App() {{\n{store}{LOCALS}  <button onClick={{() => {{ setTodos((d) => {{ held := {e}; let v = {e}; later(() => {{ held := v }}) }}) }}}}>x</button>\n}}\n");
        assert_eq!(codes_of(&src).iter().any(|c| c == "DRAFT_ESCAPES"), closure, "{src}");
    }
}

/// B2 (2026-12-12): two identical calls on one line are two diagnostics, each with its own span, so an editor pairs
/// each with its own fix; one site reported twice is still one diagnostic.
#[test]
fn identical_calls_on_one_line_are_two_diagnostics() {
    let src = "action save() {}\nexport default component App() {\n  <button onClick={save()} /><button onClick={save()} />\n}\n";
    let read = |p: &str| if p == "/app.rx" { Some(src.to_string()) } else { None };
    let set = load_modules("/app.rx", &read).unwrap();
    let diags = check_modules(&set, false).diags;
    let spans: Vec<(u32, u32)> = diags.iter().filter(|d| d.code == "ACTION_CALLED_IN_OWNED_SCOPE").map(|d| (d.span.start, d.span.end)).collect();
    assert_eq!(spans.len(), 2, "{:?}", diags);
    assert_ne!(spans[0], spans[1]);
    for (a, b) in spans { assert_eq!(&src[a as usize..b as usize], "save()"); }
}

/// 04 R-8 (ruled 2026-11-13): an `errored` region covers a handler's read of a failing value only when its content
/// reads the value; `pending? x` takes no failure (the desk9 reference's fuzz seed 11).
#[test]
fn errored_region_covers_only_a_value_read() {
    let src = r#"export default component App() {
  source id := 1
  labels = await fetch("labels:" + id)
  errored fallback(e) { <p>failed</p> } {
    loading fallback { <p>loading</p> } {
      <button disabled={pending? labels} onClick={() => { log(labels.length) }}>probe</button>
    }
  }
  errored fallback(e) { <p>failed</p> } {
    loading fallback { <p>loading</p> } {
      <p>{labels.length}</p>
      <button disabled={pending? labels} onClick={() => { log(labels.length) }}>read</button>
    }
  }
  loading fallback { <p>loading</p> } {
    <button disabled={labels.length > 9} onClick={() => { log(labels.length) }}>disabled</button>
  }
}
"#;
    let got: Vec<i64> = codes(src, false).iter().filter(|(_, c)| c == "UNGUARDED_SNAPSHOT").map(|(l, _)| *l).collect();
    // `probe`: its region reads only `pending? labels`, so a failure leaves it live; `read` sits beside a value
    // read; `disabled` reads the value, so a failure disables it
    assert_eq!(got, vec![6], "{:?}", codes(src, false));
}

/// 06 AC-3a: a guess a click can make while its value loads a new question, unless the element is covered.
#[test]
fn guess_while_loading() {
    let src = r#"export default component App() {
  source sel := 1
  source filter := "open"
  source detail = await fetch("issue:" + sel)
  source rows = await fetch("rows:" + filter) -> []
  source note := ""
  action rename(t: string) {
    try {
      guess detail := d => d == null ? d : { ...d, title: t }
      guess rows := rs => rs
      await fetch("rename:" + sel + "," + t)
      refresh detail
    } catch (e) {
      note := e.message
    }
  }
  errored fallback(e) { <p>failed</p> } {
    loading on(sel) fallback { <p>loading</p> } {
      <h2>{detail.title}</h2>
      <button onClick={() => { rename("in") }}>in</button>
    }
    loading on(filter) fallback { <p>loading</p> } {
      <p>{rows.length}</p>
    }
  }
  <button onClick={() => { sel := sel + 1 }}>next</button>
  <button onClick={() => { rename("out") }}>out</button>
  <button disabled={pending? detail} onClick={() => { rename("off") }}>off</button>
  <form onSubmit={() => { rename("form") }}>
    <button disabled={pending? detail}>go</button>
  </form>
  <form onSubmit={() => { rename("form2") }}>
    <button>go</button>
  </form>
}
"#;
    let got: Vec<i64> = codes(src, false).iter().filter(|(_, c)| c == "GUESS_WHILE_LOADING").map(|(l, _)| *l).collect();
    // `out` and the second form: `detail` asks about `sel`, which `rename` reads; `rows` asks about `filter`,
    // which the click never reads, and has a first paint; `in` sits in detail's region, `off` and the first form are disabled on it
    assert_eq!(got, vec![27, 32], "{:?}", codes(src, false));
}

/// 06 AC-3a: a guess made from what is there, before a value's own first answer; through a callback prop too.
#[test]
fn guess_before_first_answer() {
    let src = r#"component Row(props: { cards: string[]; onAdd: (t: string) => void }) {
  loading fallback { <p>loading</p> } {
    <p>{props.cards.length}</p>
    <button onClick={() => { props.onAdd("in") }}>in</button>
  }
  <button onClick={() => { props.onAdd("out") }}>out</button>
  <button onClick={props.onAdd}>by name</button>
  <button disabled={pending? props.cards} onClick={() => { props.onAdd("off") }}>off</button>
}
export default component App() {
  cards = await fetch("cards")
  painted = await fetch("cards") -> []
  size = cards.length
  shown = await fetch("shown")
  action add(t: string) {
    guess cards := cs => [...cs, t]
    await fetch("add:" + t)
    refresh cards
  }
  action more(t: string) {
    guess painted := cs => [...cs, t]
    guess size := n => n + 1
    guess shown := cs => [...cs, t]
    await fetch("add:" + t)
  }
  action replace() {
    guess cards := []
    await fetch("clear")
    refresh cards
  }
  <p>{shown.length}</p>
  <button onClick={() => { add("a") }}>a</button>
  <button disabled={pending? cards} onClick={() => { add("b") }}>b</button>
  <button onClick={() => { more("c") }}>c</button>
  <button onClick={() => { replace() }}>d</button>
  <Row cards={cards} onAdd={add} />
}
"#;
    let got: Vec<i64> = codes(src, false).iter().filter(|(_, c)| c == "GUESS_WHILE_LOADING").map(|(l, _)| *l).collect();
    // `a`, and Row's `out` and `by name`: nothing covers them. `b` and `off` are disabled while `cards` loads, `in` sits in
    // a `loading` that reads what Row is given; `c` guesses a value with a first paint, one that asks nothing itself, and
    // one the page shows with no `loading`, so no button is there before it; `d` replaces the whole value
    assert_eq!(got, vec![6, 7, 32], "{:?}", codes(src, false));
}

/// 06 AC-3a: an element that only a click on the loaded rows brings to the page is after the first answer.
#[test]
fn guess_opened_after_first_answer() {
    let app = |rest: &str| format!(r#"export default component App() {{
  source picked: string := null
  cards = await fetch("cards")
  action add(t: string) {{
    guess cards := cs => [...cs, t]
    await fetch("add:" + t)
    refresh cards
  }}
  loading fallback {{ <p>loading</p> }} {{
    for c in cards {{ <li onClick={{() => {{ picked := c }}}}>{{c}}</li> }}
  }}
  if picked != null {{ <button onClick={{() => {{ add(picked); picked := null }}}}>add</button> }}
  {rest}
}}
"#);
    let hits = |rest: &str| codes(&app(rest), false).iter().filter(|(_, c)| c == "GUESS_WHILE_LOADING").count();
    assert_eq!(hits(""), 0);
    assert_eq!(hits(r#"<button onClick={() => { picked := "x" }}>open</button>"#), 1);
}

/// 08 CN-3d: in a client-only build, a reader the first load surely waits on needs a `loading` above it.
#[test]
fn first_load_unheld_in_client_only_builds() {
    let src = r#"import pure { get } from "./api"
source q: string := ""
users = await get(1)
found = q == "" ? null : await get(2)
shown = await get(3) -> []
component Panel() {
  <p>{users}</p>
}
export default component App() {
  errored fallback(e) { <p>failed</p> } {
    <p>{users}</p>
    <p>{pending? users}</p>
    <p>{found}</p>
    <p>{shown}</p>
    <Panel />
    loading fallback { <p>…</p> } {
      <p>{users}</p>
      <Panel />
    }
  }
}
"#;
    assert_eq!(codes(src, false), vec![]);
    let spa = codes(src, true);
    let mut lines: Vec<i64> = spa.iter().filter(|(_, c)| c == "ASYNC_OUTSIDE_LOADING_BOUNDARY").map(|(l, _)| *l).collect();
    lines.sort();
    assert_eq!(lines, vec![7, 11, 12], "{spa:?}");
    assert_eq!(spa.len(), 3, "{spa:?}");
}

#[test]
fn outside_read_holds_a_loading_on() {
    let src = r#"import pure { get } from "./api"
export default component App() {
  source filter := "open"
  source sel := 1
  issues = await get(filter)
  detail = await get(sel)
  count = issues.length
  effect (filter == "open" ? count : -1) {
    log($0)
  }
  errored fallback(e) { <p>failed</p> } {
    <p>{latest issues}</p>
    <p>{pending? issues}</p>
    loading on(filter) fallback { <p>loading</p> } {
      <p>{count}</p>
    }
    loading on(sel) fallback { <p>…</p> } {
      <h2>{detail}</h2>
      loading on(sel) fallback { <p>…</p> } {
        <p>{detail}</p>
      }
    }
    loading fallback { <p>…</p> } {
      <p>{detail}</p>
    }
  }
}
"#;
    let mut got: Vec<i64> = codes(src, false).iter().filter(|(_, c)| c == "LOADING_ON_OUTSIDE_HOLD").map(|(l, _)| *l).collect();
    got.sort();
    // the effect (line 8) and the detail read under a plain `loading` (line 24); not `latest`/`pending?`, not the
    // outer `on(sel)` region's own read of `detail` beside the inner one
    assert_eq!(got, vec![8, 24]);
}

/// 06 AC-1f: a call of a declared action passes one argument per parameter; 03 RG-4b: `component C()` has no
/// `props` (the eval board's check-accepts-arity-and-missing-props.rx).
#[test]
fn argument_count_and_missing_props() {
    let src = r#"component Lane() { <h3>{props.col}</h3> }
component Card(props: { col: string }) { <p>{props.col}</p> }
export default component App() {
  source n := 0
  action go() { n := 1 }
  action by(k: number, m: number) { n := k + m }
  <div>
    <Lane col="todo" />
    <Card col="done" />
    <button onClick={() => { go(1, 2) }}>a</button>
    <button onClick={() => { go() }}>b</button>
    <button onClick={() => { by(1) }}>c</button>
    <button onClick={() => { by(1, 2) }}>d</button>
  </div>
}
"#;
    let got: Vec<(i64, String)> = codes(src, false).into_iter().filter(|(_, c)| c == "ARGUMENT_COUNT" || c == "UNBOUND").collect();
    assert_eq!(got, vec![(1, "UNBOUND".to_string()), (10, "ARGUMENT_COUNT".to_string()), (12, "ARGUMENT_COUNT".to_string())], "{:?}", codes(src, false));
}

#[test]
fn unsupported_contracts_cannot_erase_a_callback_or_io() {
    for row in [
        "export pure fn on(o: { cb: () => void; n: X @ Y }): number instantiates",
        "export pure fn get(): { load: io () => void; n: X @ Y }",
        "export component B(props: { o: { load: io () => void; n: X @ Y } })",
        "export const v: { load: io () => void; n: X @ Y }",
    ] {
        let err = crate::declare::parse_declarations(row).unwrap_err();
        assert!(err.0.contains("cannot read declaration type"), "{row}: {err}");
    }
}

#[test]
fn adjacent_types_do_not_hide_callback_contracts() {
    let main = "import { on } from \"./m\"\nexport default component A() {\n source s := 1\n action save(x) { s := 2 }\n v = on({ cb: save, n: 1 })\n <p>{s}{v}</p>\n}";
    for field in ["n: number\n [k: string]: any", "n: Foo\n <T>(x: T): T", "n: T extends infer U extends string ? U : never",
        "n: 1e-5", "n: import(\"pkg\", { with: { type: \"json\" } }).T", "[42]: number", "n: abstract | asserts | unique | infer"] {
        let row = format!("export pure fn on<T>(o: {{ cb: (x: string) => void\n {field} }}): number instantiates");
        let set = load_modules("/app.rx", &|p| match p {
            "/app.rx" => Some(main.into()), "/m.d.rx" => Some(row.clone()), _ => None,
        }).unwrap();
        let checked = check_modules(&set, false);
        assert!(checked.diags.iter().any(|d| d.code == "ACTION_CALLED_IN_OWNED_SCOPE"), "{row}");
    }
    assert_eq!(ty_fields("{ a(x: string); set b(x: string) }").unwrap(),
        ["a", "b"].map(|k| (k.to_string(), "(x: string) => any".to_string())));
}

// Test the publication boundary directly. An unrelated later pass may
// otherwise discard the stale answer before a diagnostic can observe it.
#[test]
fn published_facts_expire_a_warm_callable() {
    let p = crate::parse::parse_program("fn echo(x) => x\n").unwrap();
    let sigs = IndexMap::new();
    let declarations = IndexMap::new();
    let mut c = Checker::new(Opts { sigs: &sigs, file: None, declarations: &declarations,
        generated: None, drafts_advice: None, spa: false, whole: false });
    c.run(&p);
    let env = c.syms.root();
    let id = c.lookup(env, "echo").unwrap();
    let f = Expr::made(ExprKind::Id("echo".into()));
    c.sharing.freeze(true);
    let initial = c.value_of(&f, env);
    assert!(initial.escapes.is_empty());
    assert!(!initial.result.as_ref().unwrap().pending);
    c.publish_call_read(id, false, List::default());
    assert!(Rc::ptr_eq(&initial, &c.value_of(&f, env)));
    c.publish_call_read(id, true, List::default());
    assert!(c.value_of(&f, env).result.as_ref().unwrap().pending);
    c.publish_keep(Keeper::S(id), At::whole(0), "d:0".into());
    let kept = c.value_of(&f, env);
    assert!(kept.escapes.contains(&At::whole(0)));
    c.publish_keep(Keeper::S(id), At::whole(0), "d:0".into());
    assert!(Rc::ptr_eq(&kept, &c.value_of(&f, env)));
}

// Count work in the checker itself. No timing threshold or release counters.
thread_local! {
    pub(super) static TAINT: Cell<usize> = const { Cell::new(0) };
    pub(super) static RECHECKS: Cell<usize> = const { Cell::new(0) };
    pub(super) static HELD: Cell<usize> = const { Cell::new(0) };
    pub(super) static TAILS: Cell<usize> = const { Cell::new(0) };
    pub(super) static MARKS: Cell<usize> = const { Cell::new(0) };
    pub(super) static VIEWS: Cell<usize> = const { Cell::new(0) };
    pub(super) static EXPORTS: Cell<usize> = const { Cell::new(0) };
}

#[test]
fn renders_search_prunes_failed_paths_even_in_large_modules() {
    crate::stack::on_big_stack(|| {
        for (n, padding) in [(4, 0), (3, 260)] {
            let mut src = String::from("type Q = { push: (x: number) => number }\n");
            for i in 0..padding { src.push_str(&format!("pad{i} = {i}\n")); }
            for i in 0..n {
                let call = format!("f{}(n - 1, k, a, b)", (i + 1) % n);
                let base = if i + 1 == n { "k(a, a)" } else { "0" };
                src.push_str(&format!("fn f{i}(n: number, k: (a: Q, b: Q) => number, a: Q, b: Q): number => n <= 0 ? {base} : {call} + {call}\n"));
            }
            src.push_str("fn change(a: Q, b): number => a.push(1)\nexport default component App() {
  source rows := [1,2]
  source result := 0
  <button onClick={() => { result := f0(3, change, rows, [...rows]) }}>{result}</button>
}\n");
            TAINT.set(0);
            assert_eq!(codes(&src, false).iter().map(|d| d.1.as_str()).collect::<Vec<_>>(), ["MUTATION_IN_PLACE"]);
            assert!((1..250).contains(&TAINT.get()), "{} requests", TAINT.get());
        }
    });
}

#[test]
fn ordinary_store_diamonds_expand_each_tail_once() {
    crate::stack::on_big_stack(|| {
        // declared to answer data, a call stores no closure: no tail is read
        for (n, ret, tails) in [(7, "", 3), (15, "", 3), (15, ": number", 0)] {
            let mut src = format!("fn f0(x: number){ret} => x\n");
            for i in 1..=n {
                for prefix in ["a", "b"] { src.push_str(&format!("fn {prefix}{i}(x: number){ret} => f{}(x)\n", i - 1)); }
                src.push_str(&format!("fn f{i}(x: number){ret} => x ? a{i}(x) : b{i}(x)\n"));
            }
            src.push_str(&format!("export default component App() {{
  source x := 0
  action set() {{ x := f{n}(1) }}
  <button onClick={{set}}>{{x}}</button>
}}\n"));
            TAILS.set(0);
            MARKS.set(0);
            assert!(codes(&src, false).is_empty());
            assert_eq!(TAILS.get(), tails * n);
            assert!((0..12 * n).contains(&MARKS.get()), "{} markers", MARKS.get());
        }
    });
}

#[test]
fn type_diamonds_share_local_views_and_forwarding() {
    crate::stack::on_big_stack(|| {
        for split in [false, true] {
            let mut src = String::from("type T0 = { render: Component }\n");
            for i in 1..=18 {
                let prev = i - 1;
                if split {
                    src.push_str(&format!("type A{i} = T{prev}\ntype B{i} = T{prev}\ntype T{i} = A{i} | B{i}\n"));
                } else { src.push_str(&format!("type T{i} = T{prev} | T{prev}\n")); }
            }
            let p = crate::parse::parse_program(&src).unwrap();
            let opts = Opts { sigs: &IndexMap::new(), file: None, declarations: &IndexMap::new(),
                generated: None, drafts_advice: None, spa: false, whole: false };
            VIEWS.set(0);
            let views = type_views::type_views("T18", &p.decls, &opts);
            assert_eq!(views.slots[0].0, "<render>");
            assert!((1..100).contains(&VIEWS.get()), "{} visits", VIEWS.get());
        }

        let mut files = HashMap::from([
            ("main.rx".into(), "import type { T } from \"./m17.ts\"\nsource x: T := { id: \"a\" }\nexport fn get(x: T): string => x.id\n".into()),
            ("m0.ts".into(), "export type T = { id: string }\n".into()),
        ]);
        for i in 1..=17 {
            for prefix in ["a", "b"] { files.insert(format!("{prefix}{i}.ts"), format!("export * from './m{}'\n", i - 1)); }
            files.insert(format!("m{i}.ts"), format!("export * from './a{i}'\nexport * from './b{i}'\n"));
        }
        let set = load_modules("main.rx", &|p| files.get(p).cloned()).unwrap();
        EXPORTS.set(0);
        assert!(check_modules(&set, false).diags.is_empty());
        // each type is read twice: whether it is data, and whether it may be `any`
        assert!((1..300).contains(&EXPORTS.get()), "{} export lookups", EXPORTS.get());
    });
}

#[test]
fn renders_failure_bound_excludes_independent_rings() {
    crate::stack::on_big_stack(|| {
        let mut src = String::from("type Q = { push: (x: number) => number }\nfn target(k: (a: Q, b: Q) => number, a: Q, b: Q): number => k(a, a)\n");
        for r in 0..24 {
            for i in 0..4 {
                let call = format!("r{r}f{}(n - 1, k, a, b)", (i + 1) % 4);
                let base = if i == 3 { "target(k, a, b)" } else { "0" };
                src.push_str(&format!("fn r{r}f{i}(n: number, k: (a: Q, b: Q) => number, a: Q, b: Q): number => n <= 0 ? {base} : {call} + {call}\n"));
            }
        }
        src.push_str("fn change(a: Q, b): number => a.push(1)\nexport default component App() {\n source rows := [1,2]\n source result := 0\n");
        for r in 0..24 {
            src.push_str(&format!(" <button onClick={{() => {{ result := r{r}f0(3, change, rows, [...rows]) }}}}>{{result}}</button>\n"));
        }
        src.push_str("}\n");
        TAINT.set(0);
        assert_eq!(codes(&src, false), (103..127).map(|line| (line, "MUTATION_IN_PLACE".into())).collect::<Vec<_>>());
        assert!((1..8000).contains(&TAINT.get()), "{} requests", TAINT.get());
    });
}

#[test]
fn plain_source_cycles_do_not_enumerate_busy_sets() {
    crate::stack::on_big_stack(|| {
        for (ty, list, factory) in [("", false, false), (": number", false, false), (": any", true, false), ("", false, true)] {
            let mut src = String::from(if factory { "fn make() {\n" } else { "export default component App() {\n" });
            for i in 0..12 { src.push_str(&format!(" source v{i}{ty} := 0\n")); }
            for i in 0..12 {
                let (a, b, c) = ((i + 1) % 12, (i + 2) % 12, (i + 3) % 12);
                let value = if list { format!("[v{a}, v{b}]") } else { format!("v{a} + v{b} + v{c}") };
                src.push_str(&format!(" action set{i}() {{ v{i} := {value} }}\n"));
            }
            src.push_str(if factory { " {v0, set0}\n}\nexport app = make()\n" } else { " <button onClick={set0}>{v0}</button>\n}\n" });
            HELD.set(0);
            assert!(codes(&src, false).is_empty());
            assert!(HELD.get() < 400, "{} held expansions", HELD.get());
        }
    });
}

#[test]
fn cyclic_lists_preserve_action_identity_without_enumerating_paths() {
    crate::stack::on_big_stack(|| {
        // Small enough for a broken implementation to fail the work
        // assertion without exhausting the test worker.
        for (n, degree, reverse) in [(9, 2, false), (12, 2, true), (10, 3, true)] {
            let mut src = String::from("export default component App() {\n source count := 0\n action bump() { count := count + 1 }\n");
            for i in 0..n { src.push_str(&format!(" source v{i}: any := 0\n")); }
            for k in 0..n {
                let i = if reverse { n - k - 1 } else { k };
                let items = (1..=degree).map(|j| format!("v{}", (i + j) % n)).collect::<Vec<_>>().join(", ");
                src.push_str(&format!(" action set{i}() {{ v{i} := [{items}] }}\n"));
            }
            src.push_str(" action install() { v1 := () => bump }\n effect (count, v0) { if ($0 < 4) { $1[0]() } }\n <button onClick={install}>{count}</button>\n}");
            HELD.set(0);
            RECHECKS.set(0);
            assert_eq!(codes(&src, false), [(3, "EFFECT_WRITES_OWN_SOURCE".into())]);
            assert!(HELD.get() < 120 * n, "{} transfers", HELD.get());
            assert_eq!(RECHECKS.get(), 0);
        }
    });
}

#[test]
fn cyclic_updaters_settle_without_replay() {
    crate::stack::on_big_stack(|| {
        for (n, reverse) in [(8, false), (9, true)] {
            for (write, call, expected) in [
                ("v1 := prev => [prev, bump]; v1 := prev => [quiet, prev]", "$1[0][0]()", vec![3, 2*n+7]),
                ("v1 := prev => [prev, bump]", "$1[0]()", vec![3, 2*n+7]),
                ("v1[0] := () => bump", "$1[0][0]()", vec![3]),
                ("v1 := () => () => bump", "$1[0]()()", vec![3]),
                ("v1 := [v3, v4]; v1[0] := () => bump", "$1[0][0]()", vec![3]),
            ] {
                let mut src = String::from("export default component App() {\n source count := 0\n action bump() { count := count + 1 }\n source other := 0\n action quiet() { other := 1 }\n");
                for i in 0..n { src.push_str(&format!(" source v{i}: any := 0\n")); }
                let install = format!(" action install() {{ {write} }}\n");
                if reverse { src.push_str(&install); }
                for k in 0..n {
                    let i = if reverse { n - k - 1 } else { k };
                    src.push_str(&format!(" action set{i}() {{ v{i} := [v{}, v{}, v{}] }}\n", (i+1)%n, (i+2)%n, (i+3)%n));
                }
                if !reverse { src.push_str(&install); }
                src.push_str(&format!(" effect (count, v0) {{ if ($0 < 4) {{ {call} }} }}\n <button onClick={{install}}>{{count}}</button>\n}}"));
                HELD.set(0);
                RECHECKS.set(0);
                assert_eq!(codes(&src, false), expected.into_iter().map(|l| (l as _, "EFFECT_WRITES_OWN_SOURCE".into())).collect::<Vec<_>>(), "{write}");
                assert!(HELD.get() < 120 * n, "{write}: {} transfers", HELD.get());
                assert_eq!(RECHECKS.get(), 0);
            }
        }
    });
}

#[test]
fn a_depth_recheck_does_not_resolve_the_cycle_per_deferred_read() {
    crate::stack::on_big_stack(|| {
        let n = 127;
        let mut src = String::from("export default component App() {\n");
        for i in 0..n { src.push_str(&format!(" source v{i}: any := 0\n")); }
        for i in 0..n { src.push_str(&format!(" action set{i}() {{ v{i} := [v{}] }}\n", (i+1)%n)); }
        src.push_str(" source count := 0\n action bump() { count := count + 1 }\n action install() { v1 := () => bump }\n effect (count, v0) { if ($0 < 4) { $1[0]() } }\n <button onClick={install}>{count}</button>\n}");
        HELD.set(0);
        RECHECKS.set(0);
        assert_eq!(codes(&src, false), vec![(255, "ANALYSIS_TOO_DEEP".into())]);
        assert_eq!(RECHECKS.get(), 1);
        assert!(HELD.get() < 32 * n, "{} transfers", HELD.get());
    });
}

#[test]
fn row_write_points_to_the_declared_key() {
    let program = r#"export default component App() {
        source tasks key code := [{ code: 1, done: false }]
        action finish(id: number) {
          tasks := xs => xs.map(x => x.code === id ? { ...x, done: true } : x)
        }
        <main>{for t in tasks { <button onClick={() => { t.done := true }}>Done</button> }}</main>
    }"#;
    let set = load_modules("/app.rx", &|_| Some(program.into())).unwrap();
    let checked = check_modules(&set, false);
    let d = checked.diags.iter().find(|d| d.code == "WRITE_TO_NON_SOURCE").unwrap();
    assert!(d.msg.contains("`t.code`") && d.msg.contains("`tasks`"), "{}", d.msg);
    assert!(codes(&program.replace("t.done := true", "finish(t.code)"), false).is_empty());
}

#[test]
fn borrowed_updates_suggest_a_checked_write_to_the_real_place() {
    let program = |body: &str| format!("export default component App() {{
        source store := {{ users: [1] }}
        <button onClick={{() => {{ {body} }}}}>add</button>
    }}");
    for (body, fix) in [
        ("store.users := us => { let list = us; list.push(2) }", "store.users := current => [...current, 2]"),
        ("store := s => { s.users.pop() }", "store.users := current => current.slice(0, -1)"),
        ("store.users.reverse()", "store.users := current => [...current].reverse()"),
    ] {
        let set = load_modules("/app.rx", &|_| Some(program(body))).unwrap();
        let checked = check_modules(&set, false);
        let d = checked.diags.iter().find(|d| d.code == "MUTATION_IN_PLACE").unwrap();
        assert!(d.msg.contains(fix), "{}", d.msg);
        assert!(codes(&program(fix), false).is_empty());
    }
}
