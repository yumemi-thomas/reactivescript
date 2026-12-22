// Every place that hands a value on (2026-12-21, the second independent review): a prop, a context, a source, an answer, a
// parameter, a callback's argument. A type declared there does not show all of a value: TypeScript lets an `any` through,
// and does not look at the extra fields of a value that is not written in place (`wide` below, with no `any` at all). Each
// unsafe program stands beside the safe one that looks like it. safety.mjs runs them by the crate and ref/, directly and
// through printed signatures.
const IO = ["IO_IN_REACTIVE"], ESCAPE = ["REGION_ESCAPE"];
export const cases = [];
const test = (id, want, main, files = {}) => cases.push({ id: "place " + id, entry: "main.rx", files: { "api.d.rx": "export fn tick(): number\n", ...files, "main.rx": (main.includes("tick") ? 'import { tick } from "./api"\n' : "") + main + "\n" }, want, spa: true });

// 1. A list method runs in a helper; the list comes from a prop or a context. BAD holds `map: tick`, and `tick` calls io.
const ROW = "type Row = { id: number }\n", EACH = "fn each(rows: Row[]): number[] => rows.map(r => r.id)\n";
const BAD = "{ map: tick, filter: tick }", GOOD = "[{ id: 1 }]";
const both = (id, program, bad = BAD, good = GOOD) => { test(id, IO, ...program(bad)); test(id + ", safe", [], ...program(good)); };
const child = (body, { type = "Row[]", top = "", wrap = x => x, more = "" } = {}) => given => [`${ROW}${EACH}${top}component Child(props: { rows: ${type} }) {
  ${body}
}
export default component App() {
  given: any = ${wrap(given)}
  ${more}
  <main><Child rows={${more ? "held" : "given"}} />{tick == null ? 1 : 0}</main>
}`];
both("a prop, its own method", child("out = props.rows.map(r => r.id)\n  <p>{out.length}</p>"));
both("a prop given to a helper", child("out = each(props.rows)\n  <p>{out.length}</p>"));
both("a prop given to a helper, in the view", child("<p>{each(props.rows).length}</p>"));
both("a prop through an equation", child("mine = props.rows\n  out = each(mine)\n  <p>{out.length}</p>"));
both("a prop given to a closure", child("run = (xs: Row[]) => xs.map(r => r.id)\n  out = run(props.rows)\n  <p>{out.length}</p>"));
both("a prop passed down, then given to a helper", child("<Inner rows={props.rows} />", { top: "component Inner(props: { rows: Row[] }) {\n  out = each(props.rows)\n  <p>{out.length}</p>\n}\n" }));
both("a prop's field", child("out = each(props.rows.list)\n  <p>{out.length}</p>", { type: "{ list: Row[] }", wrap: x => `{ list: ${x} }` }));
both("a prop in a record given to a helper", child("out = ofDoc({ rows: props.rows })\n  <p>{out.length}</p>", { top: "fn ofDoc(d: { rows: Row[] }): number[] => d.rows.map(r => r.id)\n" }));
both("an item of a prop, in a loop", child("<ul>{for g in props.rows { <li>{each(g).length}</li> }}</ul>", { type: "Row[][]", wrap: x => `[${x}]` }));
both("a source of the parent, given as a prop", child("out = each(props.rows)\n  <p>{out.length}</p>", { more: "source held: Row[] := []\n  action arm() { held := given }\n  <button onClick={arm}>a</button>" }));
test("a prop given to a helper from a handler", [], child("<button onClick={() => { each(props.rows) }}>go</button>")(BAD)[0]);
both("a context given to a helper", given => [`${ROW}${EACH}context rows: Row[]
component Reader() {
  out = each(use rows)
  <p>{out.length}</p>
}
export default component App() {
  given: any = ${given}
  provide rows = given
  <main><Reader />{tick == null ? 1 : 0}</main>
}`]);
const CHILD = `export type Row = { id: number }
fn each(rows: Row[]): number[] => rows.map(r => r.id)
export component Child(props: { rows: Row[] }) {
  out = each(props.rows)
  <p>{out.length}</p>
}
`;
for (const [id, files] of [["an imported component", { "lib.rx": CHILD }], ["a re-exported component", { "two.rx": CHILD, "lib.rx": 'export { Child } from "./two.rx"\n' }]]) both(id + " that gives its prop to a helper", given => [`import { Child } from "./lib.rx"
export default component App() {
  given: any = ${given}
  <main><Child rows={given} />{tick == null ? 1 : 0}</main>
}`, files]);

// 2. A source declared as data, given an `any` through a name, a parameter, an answer or another module.
const held = (write, top = "") => given => [`${ROW}${EACH}${top}export default component App() {
  source rows: Row[] := []
  given: any = ${given}
  out = rows.map(r => r.id)
  ${write}
  <p>{out.length}{tick == null ? 1 : 0}</p>
}`];
const button = body => `<button onClick={() => { ${body} }}>w</button>`;
for (const [id, write, top] of [
  ["written in a handler", button("rows := given")],
  ["written by an action's typed parameter", `action set(v: Row[]) { rows := v }\n  ${button("set(given)")}`],
  ["written what a fn declared as data answers", button("rows := get(given)"), "fn get(x: any): Row[] => x\n"],
  ["written what an updater answers", button("rows := r => given")],
]) both("a source " + id, held(write, top));
both("a source of another module, written and read there", given => [`import { set, ids } from "./lib.rx"
export default component App() {
  given: any = ${given}
  out = ids()
  <p>{out.length}{tick == null ? 1 : 0}</p>
  ${button("set(given)")}
}`, { "lib.rx": `export type Row = { id: number }
source rows: Row[] := []
export action set(v: Row[]) { rows := v }
export fn ids(): number[] => rows.map(r => r.id)
` }]);

// 3. No `any`: a command in a field the declared type does not name, called through a type that has it as an option.
const wider = (id, local, use, from = "") => { for (const [w, want] of [["wide", IO], ["plain", []]]) test(`a wider row: ${id}${want.length ? "" : ", safe"}`, want, `${from ? 'import { put, read } from "./lib.rx"\n' : ""}type Row = { id: number }
type Open = { id: number; go?: () => number }
fn wide(id: number) => ({ id: id, go: () => tick() })
fn plain(id: number) => ({ id: id, n: id + 1 })
fn use1(r: Open): number => r.go?.() ?? 0
export default component App() {
  ${local.replaceAll("WIDE", w)}
  <p>{${use.replaceAll("WIDE", w)}}</p>
}`, from ? { "lib.rx": from } : {}); };
wider("an equation", "row: Row = WIDE(1)", "use1(row)");
wider("a source's first value", "source row: Row := WIDE(1)", "use1(row)");
wider("a source written", `source row: Row := { id: 0 }\n  ${button("row := WIDE(1)")}`, "use1(row)");
wider("a source written by an action", `source row: Row := { id: 0 }\n  action put(r: Row) { row := r }\n  ${button("put(WIDE(1))")}`, "use1(row)");
wider("a source's items", `source rows: Row[] := []\n  ${button("rows := [WIDE(1)]")}`, "rows.map(r => use1(r)).length");
wider("a fn's parameter", "fn id1(r: Row): number => use1(r)", "id1(WIDE(1))");
wider("a fn's answer", "fn mk(n: number): Row => WIDE(n)", "use1(mk(1))");
wider("another module's source", button("put(WIDE(1))"), "read()", `type Row = { id: number }
type Open = { id: number; go?: () => number }
source row: Row := { id: 0 }
export action put(r: Row) { row := r }
fn use1(r: Open): number => r.go?.() ?? 0
export fn read(): number => use1(row)
`);

// 4. No `any`: a closure over the form's own source, in such a field, given to a prop that keeps it past the form.
const form = (id, want, local, given, type = "Time[]") => test("kept: " + id, want, `type Time = { id: number; time: string }
type Run = Time & { run: () => number }
component Form(props: { onDone: (x: ${type}) => void }) {
  source chosen: number | null := null
  times: Time[] = [{ id: 1, time: "9" }]
  fn on(n: number): boolean => n == chosen
  fn wide(t: Time) => ({ id: t.id, time: t.time, run: () => chosen ?? 0 })
  fn plain(t: Time) => ({ id: t.id, time: t.time, on: on(t.id) })
  run = () => chosen ?? 0
  ${local}
  <button onClick={() => { chosen := 1 }}>choose</button>
  <button onClick={() => { props.onDone(${given}) }}>send</button>
}
export default component App() {
  source done: (${type})[] := []
  source open := true
  <main><button onClick={() => { open := false }}>close</button>{if open { <Form onDone={x => { done := d => [...d, x] }} /> } else { <p>{done.length}</p> }}</main>
}`);
const pair = (id, local, given, type) => { for (const [w, want] of [["wide", ESCAPE], ["plain", []]]) form(id + (want.length ? "" : ", safe"), want, local.replaceAll("WIDE", w), given.replaceAll("WIDE", w), type); };
pair("a fn declared as data, over a helper", "fn narrow(t: Time): Time => t\n  picked = times.map(t => narrow(WIDE(t)))", "picked");
pair("a fn declared as data, its answer a helper's", "fn narrow(t: Time): Time => WIDE(t)\n  picked = times.map(t => narrow(t))", "picked");
pair("through two fns declared as data", "fn a(t: Time): Time => WIDE(t)\n  fn b(t: Time): Time => a(t)\n  picked = [b(times[0])]", "picked");
pair("a choice", "fn a(t: Time): Time => on(t.id) ? WIDE(t) : t\n  picked = [a(times[0])]", "picked");
pair("a spread", "fn a(t: Time): Time => ({ ...WIDE(t) })\n  picked = [a(times[0])]", "picked");
pair("a record that holds a list", "fn doc(t: Time): { rows: Time[] } => ({ rows: [WIDE(t)] })\n  picked = doc(times[0])", "picked", "{ rows: Time[] }");
pair("a let", `action send() { let x: Time = WIDE(times[0])\n    props.onDone([x]) }\n  ${button("send()")}`, "[]");
pair("an action's parameter", `action send(x: Time) { props.onDone([x]) }\n  ${button("send(WIDE(times[0]))")}`, "[]");
pair("a source's first value", "source kept: Time[] := peek(times.map(t => WIDE(t)))", "kept");
pair("a source written", `source kept: Time[] := []\n  ${button("kept := times.map(t => WIDE(t))")}`, "kept");
pair("a source written by an action", `source kept: Time[] := []\n  action put(x: Time) { kept := [x] }\n  ${button("put(WIDE(times[0]))")}`, "kept");
pair("a source, by an updater", `source kept: Time[] := []\n  ${button("kept := k => [...k, WIDE(times[0])]")}`, "kept");
form("a source of closures, typed as such", ESCAPE, `source kept: () => number := () => 0\n  ${button("kept := () => () => chosen ?? 0")}`, "kept", "() => number");
form("a source of closures that read nothing here", [], `source kept: () => number := () => 0\n  ${button("kept := () => () => 7")}`, "kept", "() => number");
form("a source of rows typed with their closure", ESCAPE, `source kept: Run[] := []\n  ${button("kept := times.map(t => wide(t))")}`, "kept", "Run[]");
form("a field of a source that holds a closure elsewhere", [], `source kept := { fn: () => 0, n: 0 }\n  ${button("kept.fn := () => () => chosen ?? 0")}`, "[kept.n]", "number[]");
form("that field", ESCAPE, `source kept := { fn: () => 0, n: 0 }\n  ${button("kept.fn := () => () => chosen ?? 0")}`, "[kept.fn]", "(() => number)[]");
// a list with a name, its items answered as they are
for (const [id, picked, want, type] of [
  ["mapped to its items", "all.map(f => f)", ESCAPE], ["mapped by statements", "all.map(f => { return f })", ESCAPE], ["mapped to closures over the items", "all.map(f => () => f())", ESCAPE],
  ["mapped to what the items answer", "all.map(f => f())", [], "number[]"], ["mapped to numbers, then to closures over those", "all.map(f => f()).map(n => () => n)", []],
  ["counted (refused, conservatively)", "[all.length]", ESCAPE, "number[]"],
]) form("a named list, " + id, want, "all = [run]\n  picked = " + picked, "picked", type ?? "(() => number)[]");

// 5. No `any`: what a component passes to a function prop or a context it calls while computing. Whoever gives it may run it.
const asks = (id, body, given, top = "") => { for (const [arg, want] of [["() => tick()", IO], ["() => 2", []]]) test(`an argument of ${id}${want.length ? "" : ", safe"}`, want, `${top.replaceAll("ARG", arg)}component Child(props: { render: (f: () => number) => number }) {
  ${body.replaceAll("ARG", arg)}
}
export default component App() {
  <main><Child render={${given}} />${button("tick()")}</main>
}`); };
asks("a function prop, in an equation", "out = props.render(ARG)\n  <p>{out}</p>", "f => f()");
asks("a function prop, in the view", "<p>{props.render(ARG)}</p>", "f => f()");
asks("a function prop, whose giver hands it to a helper", "<p>{props.render(ARG)}</p>", "f => run(f)", "fn run(f: () => number): number => f()\n");
asks("a function prop, through a component between", "<Inner render={props.render} />", "f => f()", "component Inner(props: { render: (f: () => number) => number }) {\n  <p>{props.render(ARG)}</p>\n}\n");
test("an argument of a function prop, whose giver does not run it", [], `component Child(props: { render: (f: () => number) => string }) {
  <p>{props.render(() => tick())}</p>
}
export default component App() {
  <main><Child render={f => f == null ? "none" : "one"} /></main>
}`);
test("a row given to a function prop, whose giver maps it", IO, `${ROW}${EACH}component Child(props: { render: (rows: Row[]) => number }) {
  given: any = ${BAD}
  <p>{props.render(given)}</p>
}
export default component App() {
  <Child render={rows => each(rows).length} />
}`);
for (const [arg, want] of [["() => tick()", IO], ["() => 2", []]]) test("an argument of a context's function" + (want.length ? "" : ", safe"), want, `context run: (f: () => number) => number
component Reader() {
  r = use run
  <p>{r(${arg})}</p>
}
export default component App() {
  provide run = f => f()
  <main><Reader />${button("tick()")}</main>
}`);

// 6. What a declared JavaScript object's own function answers is what its declaration says.
for (const write of ['db.filter("x")', '[...db.filter("x")]', "db.all()", "table().all().map(x => x)", "[...table().filter(\"x\").slice(1)]"]) test("a JS object's own answer: " + write, [], `import { table, db } from "./db"
export default component App() {
  source held: string[] := []
  <p>{held.join(",")}</p>${button("held := " + write)}
}`, { "db.d.rx": "export type Table = { filter: (by: string) => string[]; all: () => string[] }\nexport fn table(): Table\nexport const db: Table\n" });

// A parameter whose type is a string or a number, written there, by a name or imported, keeps no function, whatever it is
// given (TypeScript refuses one there). A record or a list may be of a wider type, so what it is given is read.
const kept = (t, pre = "") => `${pre}source count := 0
action bump() { count := count + 1 }
source f := () => 0
action install(h: ${t}) { f := () => h }
export default component App() { effect (count, f) { if ($0 < 4) { $1() } }
 <button onClick={() => { install(bump) }}>{count}</button> }
`;
for (const [t, want] of [["string", []], ["number", []], ['"a" | "b"', []], ["{ id: string }", ["EFFECT_WRITES_OWN_SOURCE"]], ["string[]", ["EFFECT_WRITES_OWN_SOURCE"]]]) {
  const add = (how, files) => cases.push({ id: `a parameter of type ${t}, ${how}`, entry: "main.rx", want, spa: false, files });
  add("written there", { "main.rx": kept(t) });
  add("by a name", { "main.rx": kept("T", `type T = ${t}\n`) });
  add("imported", { "main.rx": kept("T", 'import type { T } from "./lib.rx"\n'), "lib.rx": `export type T = ${t}\n` });
}
