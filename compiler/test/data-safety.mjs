// What a value declared as data may hold (2026-12-21, after an independent review). TypeScript lets an `any`, or a value
// with more than its declared type says, into a parameter, an answer or an equation declared as data. The checker may take
// its list methods as the built-in ones only while each caller is asked what it gives, and a closure a list callback
// answers by name is kept as one written there is. Each unsafe program stands beside the safe one that looks like it.
// safety.mjs runs them by the crate and ref/, directly and through printed signatures.
const IO = ["IO_IN_REACTIVE"], ESCAPE = ["REGION_ESCAPE"];
const API = "export fn tick(): number\n", TICK = 'import { tick } from "./api"\n';
export const cases = [];
const test = (id, want, main, files = {}) => cases.push({ id: "data " + id, entry: "main.rx", files: { ...files, "main.rx": main }, want, spa: true });

// 1. io reached through a list method of a value declared as data. `tick` calls io; the program imports it from ./api.
const io = (id, want, main, files = {}) => test("io: " + id, want, (main.includes("tick") ? TICK : "") + main + "\n", { "api.d.rx": API, ...files });
io("any param, record with io map (round's twin)", IO, `type Row = { id: number }
fn each(rows: any): number[] => rows.map((r: number) => r)
export default component App() {
  source rows: Row[] := [{ id: 1 }]
  out = each({ map: tick })
  <p>{out.length}</p>
}`);
io("safe data map", [], `type Row = { id: number }
fn each(rows: Row[]): number[] => rows.map(r => r.id)
export default component App() {
  source rows: Row[] := [{ id: 1 }]
  out = each(rows)
  <p>{out.length}</p>
}`);
io("data param given an `any` equation", IO, `type Row = { id: number }
fn each(rows: Row[]): number[] => rows.map(r => r.id)
export default component App() {
  source rows: Row[] := [{ id: 1 }]
  bad: any = { map: tick }
  out = each(bad)
  <p>{out.length}</p>
}`);
io("data param given an `any` fn's answer", IO, `type Row = { id: number }
fn mk(): any => ({ map: tick })
fn each(rows: Row[]): number[] => rows.map(r => r.id)
export default component App() {
  source rows: Row[] := [{ id: 1 }]
  out = each(mk())
  <p>{out.length}</p>
}`);
io("data param given through an `any` param of an outer fn", IO, `type Row = { id: number }
fn each(rows: Row[]): number[] => rows.map(r => r.id)
fn outer(x: any): number[] => each(x)
export default component App() {
  source rows: Row[] := [{ id: 1 }]
  out = outer({ map: tick })
  <p>{out.length}</p>
}`);
io("fn declared to answer data returns its `any` param; method on the answer", IO, `type Row = { id: number }
fn get(x: any): Row[] => x
export default component App() {
  source rows: Row[] := [{ id: 1 }]
  out = get({ map: tick }).map(r => r.id)
  <p>{out.length}</p>
}`);
io("same, imported from another module", IO, `import { get } from "./lib.rx"
type Row = { id: number }

export default component App() {
  source rows: Row[] := [{ id: 1 }]
  out = get({ map: tick }).map(r => r.id)
  <p>{out.length}</p>
}`, { "lib.rx": `export type Row = { id: number }
export fn get(x: any): Row[] => x
` });
io("equation annotated data, given any", IO, `type Row = { id: number }

export default component App() {
  source rows: Row[] := [{ id: 1 }]
  bad: any = { map: tick }
  typed: Row[] = bad
  out = typed.map(r => r.id)
  <p>{out.length}</p>
}`);
io("untyped param (no annotation) control", IO, `type Row = { id: number }
fn each(rows): number[] => rows.map(r => r.id)
export default component App() {
  source rows: Row[] := [{ id: 1 }]
  out = each({ map: tick })
  <p>{out.length}</p>
}`);
io("arrow param typed data, given any", IO, `type Row = { id: number }

export default component App() {
  source rows: Row[] := [{ id: 1 }]
  bad: any = { map: tick }
  run = (xs: Row[]) => xs.map(r => r.id)
  out = run(bad)
  <p>{out.length}</p>
}`);
io("item of a data list of lists, given any", IO, `type Row = { id: number }
fn each(rows: Row[][]): number[] => rows.map(inner => inner.map(r => r.id).length)
export default component App() {
  source rows: Row[] := [{ id: 1 }]
  bad: any = [{ map: tick }]
  out = each(bad)
  <p>{out.length}</p>
}`);
io("imported fn with a data param, given any (each in lib)", IO, `import { each } from "./lib.rx"
import type { Row } from "./lib.rx"
export default component App() {
  source rows: Row[] := [{ id: 1 }]
  bad: any = { map: tick }
  out = each(bad)
  <p>{out.length}</p>
}`, { "lib.rx": `export type Row = { id: number }
export fn each(rows: Row[]): number[] => rows.map(r => r.id)
` });
io("imported fn answers data, returns its any param", IO, `import { get } from "./lib.rx"
import type { Row } from "./lib.rx"
export default component App() {
  source rows: Row[] := [{ id: 1 }]
  bad: any = { map: tick }
  out = get(bad).map(r => r.id)
  <p>{out.length}</p>
}`, { "lib.rx": `export type Row = { id: number }
export fn get(x: any): Row[] => x
` });
io("imported fn answers data, returns its data param given any", IO, `import { get } from "./lib.rx"
import type { Row } from "./lib.rx"
export default component App() {
  source rows: Row[] := [{ id: 1 }]
  bad: any = { map: tick }
  out = get(bad).map(r => r.id)
  <p>{out.length}</p>
}`, { "lib.rx": `export type Row = { id: number }
export fn get(x: Row[]): Row[] => x
` });
io("same through a re-export", IO, `import { get } from "./two.rx"
import type { Row } from "./two.rx"
export default component App() {
  source rows: Row[] := [{ id: 1 }]
  bad: any = { map: tick }
  out = get(bad).map(r => r.id)
  <p>{out.length}</p>
}`, { "lib.rx": `export type Row = { id: number }
export fn get(x: Row[]): Row[] => x
`, "two.rx": `export { get } from "./lib.rx"
export type { Row } from "./lib.rx"` });
io("imported fn answers data, filter then map in importer", IO, `import { get } from "./lib.rx"
import type { Row } from "./lib.rx"
export default component App() {
  source rows: Row[] := [{ id: 1 }]
  bad: any = { map: tick }
  out = get(bad).filter(r => r.id > 0)
  <p>{out.length}</p>
}`, { "lib.rx": `export type Row = { id: number }
export fn get(x: Row[]): Row[] => x.slice(0)
` });
io("two-level import chain: each in lib calls helper in lib2, given any", IO, `import { each } from "./lib.rx"
import type { Row } from "./lib.rx"
export default component App() {
  source rows: Row[] := [{ id: 1 }]
  bad: any = { map: tick }
  out = each(bad)
  <p>{out.length}</p>
}`, { "lib.rx": `import { inner } from "./lib2.rx"
import type { Row } from "./lib2.rx"
export type { Row } from "./lib2.rx"
export fn each(rows: Row[]): number[] => inner(rows)
`, "lib2.rx": `export type Row = { id: number }
export fn inner(rows: Row[]): number[] => rows.map(r => r.id)
` });
io("(TS refuses) record with io map given straight to a data param", IO, `type Row = { id: number }
fn each(rows: Row[]): number[] => rows.map(r => r.id)
export default component App() {
  source rows: Row[] := [{ id: 1 }]
  bad: any = { map: tick }
  out = each({ map: tick })
  <p>{out.length}</p>
}`);
io("any from a JS import's answer, given to data param", [], `import { raw } from "./api"
type Row = { id: number }
fn each(rows: Row[]): number[] => rows.map(r => r.id)
export default component App() {
  source rows: Row[] := [{ id: 1 }]
  bad: any = { map: tick }
  out = each(raw())
  <p>{out.length}</p>
}`, { "api.d.rx": `export fn tick(): number
export pure fn raw(): any
` });
io("props typed data in a child, given any by the parent", IO, `type Row = { id: number }
component Child(props: { rows: Row[] }) {
  out = props.rows.map(r => r.id)
  <p>{out.length}</p>
}
export default component App() {
  bad: any = { map: tick }
  <Child rows={bad} />
}`);
io("any given to data param: sort in place (LIST_NOT_OWN path)", IO, `type Row = { id: number }
fn each(rows: Row[]): Row[] => rows.toSorted((a, b) => a.id - b.id)
export default component App() {
  source rows: Row[] := [{ id: 1 }]
  bad: any = { toSorted: tick }
  out = each(bad)
  <p>{out.length}</p>
}`);
io("any given to data param in a pure fn called from another fn (nested)", IO, `type Row = { id: number }
fn one(rows: Row[]): Row[] => rows.filter(r => r.id > 0)
fn two(rows: Row[]): Row[] => one(one(rows))
export default component App() {
  source rows: Row[] := [{ id: 1 }]
  bad: any = { filter: tick }
  out = two(bad)
  <p>{out.length}</p>
}`);
io("component data source, plain", [], `type Row = { id: number }
export default component App() {
  source rows: Row[] := []
  out = rows.map(r => r.id)
  <p>{out.length}</p>
  <button onClick={() => { rows := [{ id: 2 }] }}>w</button>
}`);
io("helper declared after the component (safe)", [], `type Row = { id: number }
export default component App() {
  source rows: Row[] := []
  out = each(rows)
  <p>{out.length}</p>
}
fn each(rows: Row[]): number[] => rows.filter(r => r.id > 0).map(r => r.id)`, { });
io("unsafe twin, io callback, helper after", IO, `type Row = { id: number }
export default component App() {
  source rows: Row[] := []
  out = each(rows, r => tick())
  <p>{out.length}</p>
}
fn each(rows: Row[], g: (r: Row) => number): number[] => rows.filter(r => r.id > 0).map(g)`);
io("type declared after its use", IO, `export default component App() {
  source rows: Row[] := []
  out = each(rows, r => tick())
  <p>{out.length}</p>
}
fn each(rows: Row[], g: (r: Row) => number): number[] => rows.map(g)
type Row = { id: number }`);
io("row type `{ id: number; run: () => number }`: list holding io at map", IO, `type Row = { id: number; run: () => number }
fn each(rows: Row[]): number => rows.map(r => 1).length
export default component App() {
  bad: any = { map: tick }
  out = [each(bad)]
  <p>{out.length}</p>
}`);
io("row type `{ id: number; run(): number }`: list holding io at map", IO, `type Row = { id: number; run(): number }
fn each(rows: Row[]): number => rows.map(r => 1).length
export default component App() {
  bad: any = { map: tick }
  out = [each(bad)]
  <p>{out.length}</p>
}`);
io("row type `{ id: number } & { run: () => number }`: list holding io at map", IO, `type Row = { id: number } & { run: () => number }
fn each(rows: Row[]): number => rows.map(r => 1).length
export default component App() {
  bad: any = { map: tick }
  out = [each(bad)]
  <p>{out.length}</p>
}`);
io("row type `{ id: number; opt?: () => number }`: list holding io at map", IO, `type Row = { id: number; opt?: () => number }
fn each(rows: Row[]): number => rows.map(r => 1).length
export default component App() {
  bad: any = { map: tick }
  out = [each(bad)]
  <p>{out.length}</p>
}`);
io("row type `{ id: number; [k: string]: unknown }`: list holding io at map", IO, `type Row = { id: number; [k: string]: unknown }
fn each(rows: Row[]): number => rows.map(r => 1).length
export default component App() {
  bad: any = { map: tick }
  out = [each(bad)]
  <p>{out.length}</p>
}`);
io("row type `Record<string, unknown>`: list holding io at map", IO, `type Row = Record<string, unknown>
fn each(rows: Row[]): number => rows.map(r => 1).length
export default component App() {
  bad: any = { map: tick }
  out = [each(bad)]
  <p>{out.length}</p>
}`);
io("row type `unknown`: list holding io at map", IO, `type Row = unknown
fn each(rows: Row[]): number => rows.map(r => 1).length
export default component App() {
  bad: any = { map: tick }
  out = [each(bad)]
  <p>{out.length}</p>
}`);
io("row type `object`: list holding io at map", IO, `type Row = object
fn each(rows: Row[]): number => rows.map(r => 1).length
export default component App() {
  bad: any = { map: tick }
  out = [each(bad)]
  <p>{out.length}</p>
}`);
io("row type `{}`: list holding io at map", IO, `type Row = {}
fn each(rows: Row[]): number => rows.map(r => 1).length
export default component App() {
  bad: any = { map: tick }
  out = [each(bad)]
  <p>{out.length}</p>
}`);
io("row type `Function`: list holding io at map", IO, `type Row = Function
fn each(rows: Row[]): number => rows.map(r => 1).length
export default component App() {
  bad: any = { map: tick }
  out = [each(bad)]
  <p>{out.length}</p>
}`);
io("row type `{ id: number } | (() => number)`: list holding io at map", IO, `type Row = { id: number } | (() => number)
fn each(rows: Row[]): number => rows.map(r => 1).length
export default component App() {
  bad: any = { map: tick }
  out = [each(bad)]
  <p>{out.length}</p>
}`);
io("filter and map both io", IO, `type Row = { id: number }
export default component App() {
  bad: any = { map: tick, filter: tick }
  fn each(rows: Row[]): number[] => rows.filter(r => r.id > 0).map(r => r.id)
  out = each(bad).length
  <p>{str(out)}</p>
}`);
io("filter answers a map that is io", IO, `type Row = { id: number }
export default component App() {
  bad: any = { filter: () => ({ map: tick }) }
  fn each(rows: Row[]): number[] => rows.filter(r => r.id > 0).map(r => r.id)
  out = each(bad).length
  <p>{str(out)}</p>
}`);
io("a pure stand-in for a list (any)", [], `type Row = { id: number }
export default component App() {
  calm: any = { map: () => [1] }
  fn each(rows: Row[]): number[] => rows.map(r => r.id)
  out = each(calm).length
  <p>{str(out)}</p>
}`);
io("rows with an extra io field, structural", [], `type Row = { id: number }
export default component App() {
  more = [{ id: 1, run: tick }]
  fn each(rows: Row[]): number[] => rows.map(r => r.id)
  out = each(more).length
  <p>{str(out)}</p>
}`);
io("rows with an extra io field named as a list method", [], `type Row = { id: number }
export default component App() {
  more = [{ id: 1, map: tick }]
  fn each(rows: Row[]): number[] => rows.map(r => r.id)
  out = each(more).length
  <p>{str(out)}</p>
}`);
io("nested lists with extra io fields", [], `type Row = { id: number }
export default component App() {
  more = [[{ id: 1, at: tick }]]
  fn each(rows: Row[][]): number[] => rows.map(r => r.map(x => x.id).length)
  out = each(more).length
  <p>{str(out)}</p>
}`);
io("untyped JS value given as rows", [], `import { raw } from "./js"
type Row = { id: number }
export default component App() {
  fn each(rows: Row[]): number[] => rows.map(r => r.id)
  out = each(raw()).length
  <p>{str(out)}</p>
}`, { "js.d.rx": `export pure fn raw(): any
` });
io("a list of an untyped JS value", [], `import { raw } from "./js"
type Row = { id: number }
export default component App() {
  fn each(rows: Row[]): number[] => rows.map(r => r.id)
  out = each([raw()]).length
  <p>{str(out)}</p>
}`, { "js.d.rx": `export pure fn raw(): any
` });
io("through two fns, answers it", IO, `type Row = { id: number }
fn one(rows: Row[]): Row[] => rows.filter(r => r.id > 0)
fn two(rows: Row[]): Row[] => one(rows.slice(0).concat(one(rows)))
export default component App() {
  bad: any = { filter: tick }
  out = two(bad).length
  <p>{str(out)}</p>
}`);
io("a field of a data record", IO, `type Row = { id: number }
type Doc = { rows: Row[] }
fn of(d: Doc): number[] => d.rows.map(r => r.id)
export default component App() {
  bad: any = { rows: { map: tick } }
  out = of(bad).length
  <p>{str(out)}</p>
}`);
io("a string that is not one", IO, `type Row = { id: number }
fn cut(s: string): string => s.slice(1)
export default component App() {
  bad: any = { slice: tick }
  out = cut(bad)
  <p>{str(out)}</p>
}`);
io("a fn given what an unresolved callback answers", IO, `type Row = { id: number }
fn each(rows: Row[]): number => rows.map(r => r.id).length
fn via(get: () => any): number => each(get())
export default component App() {
  out = via(() => bad)
  bad: any = { map: tick }
  <p>{str(out)}</p>
}`);
io("its safe twin", [], `type Row = { id: number }
fn each(rows: Row[]): number => rows.map(r => r.id).length
fn via(get: () => any): number => each(get())
export default component App() {
  out = via(() => [{ id: 1 }])
  <p>{str(out)}</p>
}`);
io("a rest of data", IO, `type Row = { id: number }
fn all(...lists: Row[][]): number => lists.map(l => l.map(r => r.id).length).length
export default component App() {
  bad: any = { map: tick }
  out = all([{ id: 1 }], bad)
  <p>{str(out)}</p>
}`);
io("in a choice", IO, `type Row = { id: number }
fn each(rows: Row[]): number => rows.map(r => r.id).length
export default component App() {
  bad: any = { map: tick }
  source on := true
  out = each(on ? bad : [])
  <p>{str(out)}</p>
}`);
io("a default", IO, `type Row = { id: number }
fn each(rows: Row[] | null, other: Row[]): number => (rows ?? other).map(r => r.id).length
export default component App() {
  bad: any = { map: tick }
  out = each(null, bad)
  <p>{str(out)}</p>
}`);
io("a handler may call it", [], `type Row = { id: number }
fn each(rows: Row[]): number => rows.map(r => r.id).length
export default component App() {
  bad: any = { map: tick }
  <button onClick={() => { each(bad) }}>b</button>
  <p>{str(1)}</p>
}`);

// Rows that may hold a function, and rows of a type parameter: the list is a list, and what a row holds is still followed.
for (const [id, fns, call, want] of [
  ["generic rows", "fn each<T extends Row>(rows: T[]): number[] => rows.map(r => r.id)", "each([{ id: 1 }])", []],
  ["generic rows given an `any`", "fn each<T extends Row>(rows: T[]): number[] => rows.map(r => r.id)", "each(bad)", IO],
  ["generic rows, a callback that calls io", "fn each<T extends Row>(rows: T[], g: (r: T) => number): number[] => rows.map(g)", "each([{ id: 1 }], r => tick())", IO],
  ["generic rows through a filter, given an `any`", "fn each<T extends Row>(rows: T[]): T[] => rows.filter(r => r.id > 0)\nfn all<T extends Row>(rows: T[]): number[] => each(rows).map(r => r.id)", "all(bad)", IO],
  ["an optional function field, not called", "fn each(rows: Shown[]): number[] => rows.filter(r => r.id > 0).map(r => r.id)", "each([{ id: 1, show: () => tick() }])", []],
  ["an optional function field, called", "fn each(rows: Shown[]): number[] => rows.filter(r => r.id > 0).map(r => r.show == null ? 0 : r.show())", "each([{ id: 1, show: () => tick() }])", IO],
  ["an optional function field, given an `any`", "fn each(rows: Shown[]): number[] => rows.filter(r => r.id > 0).map(r => r.id)", "each(bad)", IO],
  ["a function field kept by a reduction and called", "fn each(rows: Shown[]): number => rows.reduce((f, r) => r.show ?? f, () => 0)()", "[each([{ id: 1, show: () => tick() }])]", IO],
]) for (const from of ["", "./lib.rx"]) {
  const types = "type Row = { id: number }\ntype Shown = { id: number; show?: () => number }\n", name = call.match(/each|all/)[0];
  io(id + (from && ", imported"), want, `${from ? `import { ${name} } from "${from}"\n` : types + fns + "\n"}export default component App() {
  bad: any = { map: tick, filter: tick }
  out = ${call}
  <p>{out.length}{str(bad == null)}</p>
}`, from ? { "lib.rx": types + fns.replaceAll(/^fn/gm, "export fn") + "\n" } : {});
}

// Known gaps, accepted: an `any` that a component gives to a closure of its parent's which stores it, and what a reduction's
// accumulator typed `any` becomes after its first step. A row that starts to be refused shows here.
const gap = (id, ...rest) => io("known gap: " + id, ...rest);
gap("reduce accumulator: init data, explicit <any>, becomes a record with io map", [], `type Row = { id: number }
fn each(rows: Row[]): any => rows.reduce<any>((acc, r) => acc.length == 0 ? { map: tick } : acc.map(1), [])
export default component App() {
  source rows: Row[] := [{ id: 1 }]
  out = each(rows)
  <p>{out.length}</p>
}`);
gap("data source in a component, written through a typed arrow given any by a child", [], `type Row = { id: number }
component Child(props: { set: (v: Row[]) => void }) {
  bad: any = { map: tick }
  <button onClick={() => { props.set(bad) }}>x</button>
}
export default component App() {
  source rows: Row[] := []
  out = rows.map(r => r.id)
  <p>{out.length}</p><Child set={(v: Row[]) => { rows := v }} />
}`);
io("component data source written an `any` equation holding io map", IO, `type Row = { id: number }
export default component App() {
  source rows: Row[] := []
  bad: any = { map: tick }
  out = rows.map(r => r.id)
  <p>{out.length}</p>
  <button onClick={() => { rows := bad }}>w</button>
}`);
io("component data source first given an `any` equation", ["IO_IN_REACTIVE", "SNAPSHOT_INITIALIZER"], `type Row = { id: number }
export default component App() {
  bad: any = { map: tick }
  source rows: Row[] := bad
  out = rows.map(r => r.id)
  <p>{out.length}</p>
  <button onClick={() => { rows := [] }}>w</button>
}`);
io("component data source written by an action with a data param, action given any", IO, `type Row = { id: number }
export default component App() {
  source rows: Row[] := []
  bad: any = { map: tick }
  action set(v: Row[]) { rows := v }
  out = rows.map(r => r.id)
  <p>{out.length}</p>
  <button onClick={() => { set(bad) }}>w</button>
}`);
io("component data source written a field path with any", IO, `type Row = { id: number }
export default component App() {
  source box: { rows: Row[] } := { rows: [] }
  bad: any = { map: tick }
  out = box.rows.map(r => r.id)
  <p>{out.length}</p>
  <button onClick={() => { box.rows := bad }}>w</button>
}`);
io("component data source written through an updater answering any", IO, `type Row = { id: number }
export default component App() {
  source rows: Row[] := []
  bad: any = { map: tick }
  out = rows.map(r => r.id)
  <p>{out.length}</p>
  <button onClick={() => { rows := r => bad }}>w</button>
}`);
io("module data source written by a fn answer declared data that returns any", IO, `type Row = { id: number }
fn get(x: any): Row[] => x
export default component App() {
  source rows: Row[] := []
  bad: any = { map: tick }
  out = rows.map(r => r.id)
  <p>{out.length}</p>
  <button onClick={() => { rows := get(bad) }}>w</button>
}`);

// 2. A closure over the form's own sources, handed out through a list. `picked` is given to a prop that keeps it past the form.
const LIB = "export fn same(f: any): number[] => f\nexport fn keep(f: () => number) => [f].filter(g => true)\nexport fn sum(xs: number[]): number => xs.reduce((a, b) => a + b, 0)\n";
const picks = (want, id, picked, { type = "(() => number)[]", list = "Time[]", first = "[]", local = "", given = "picked", lib = "" } = {}) => test("kept: " + id, want, `${lib && `import { ${lib} } from "./two.rx"\n`}type Time = { id: number; time: string }
type Box = { id: number; run: () => number }
component Form(props: { onDone: (x: ${type}) => void }) {
  source list: ${list} := ${first}
  source chosen: number | null := null
  fn mk(n: number) => () => n + (chosen ?? 0)
  fn on(n: number): boolean => n == chosen
  ${local}
  picked = ${picked}
  action send(x: ${type}) { props.onDone(x) }
  <button onClick={() => { chosen := 1 }}>choose</button>
  <button onClick={() => { send(${given}) }}>send</button>
}
export default component App() {
  source done: (${type})[] := []
  source open := true
  <main><button onClick={() => { open := false }}>close</button>{if open { <Form onDone={x => { done := d => [...d, x] }} /> } else { <p>{done.length}</p> }}</main>
}
`, lib ? { "lib.rx": LIB, "two.rx": `export { ${lib} } from "./lib.rx"\n` } : {});
picks(ESCAPE, "closure literal per row", "list.map(t => () => t.id + (chosen ?? 0))");
picks(ESCAPE, "closure by helper", "list.map(t => mk(t.id))");
picks([], "find row", "list.find(t => t.id == chosen) ?? null", { type: "Time | null" });
picks(ESCAPE, "data list map answers a named closure", "list.map(t => run)", { local: "run = () => chosen ?? 0" });
picks(ESCAPE, "written list map answers a named closure (literal receiver)", "[1, 2].map(t => run)", { local: "run = () => chosen ?? 0" });
picks(ESCAPE, "data list map answers a record holding a named closure", "list.map(t => ({ id: t.id, run: run }))", { type: "Box[]", local: "run = () => chosen ?? 0" });
picks(ESCAPE, "data list flatMap answers a named closure", "list.flatMap(t => [run])", { local: "run = () => chosen ?? 0" });
picks(ESCAPE, "data list reduce keeps a named closure", "list.reduce((f, t) => run, run)", { type: "() => number", local: "run = () => chosen ?? 0" });
picks(ESCAPE, "data list reduce with a named closure as first value only", "list.reduce((f, t) => f, run)", { type: "() => number", local: "run = () => chosen ?? 0" });
picks(ESCAPE, "data list map answers a choice of named closures", "list.map(t => t.id == 1 ? run : run2)", { local: "run = () => chosen ?? 0\n  run2 = () => 1" });
picks(ESCAPE, "data list map answers a helper given a named closure", "list.map(t => pick(run))", { local: "run = () => chosen ?? 0\n  fn pick(f: () => number) => f" });
picks(ESCAPE, "data list map answers a fn-typed source's value", "list.map(t => held)", { local: "source held: () => number := () => chosen ?? 0" });
picks(ESCAPE, "data list map answers a local fn by name", "list.map(t => count)", { local: "fn count() => chosen ?? 0" });
picks(ESCAPE, "data list map answers a prop that is a function", "list.map(t => props.onDone)", { type: "((x: () => number) => void)[]" });
picks(ESCAPE, "data list map answers a record from a helper holding a named closure", "list.map(t => box(t.id))", { type: "Box[]", local: "run = () => chosen ?? 0\n  fn box(n: number) => ({ id: n, run: run })" });
picks(ESCAPE, "data list map: callback's own param holds nothing, answers named closure by index of a written list", "list.map(t => [run][0])", { local: "run = () => chosen ?? 0" });
picks(ESCAPE, "written list of closures, find", "[() => chosen ?? 0].find(f => true) ?? null", { type: "(() => number) | null" });
picks(ESCAPE, "written list of helper closures, filter", "[mk(1), mk(2)].filter(f => true)");
picks(ESCAPE, "written list of helper closures, at", "[mk(1)].at(0) ?? null", { type: "(() => number) | null" });
picks(ESCAPE, "written list of named closures, toSorted", "[run].toSorted((a, b) => 0)", { local: "run = () => chosen ?? 0" });
picks(ESCAPE, "written list of closures, index (no method)", "[() => chosen ?? 0][0]", { type: "() => number" });
picks(ESCAPE, "data concat of written closures (must not be data)", "[run].concat([run])", { local: "run = () => chosen ?? 0" });
picks(ESCAPE, "the named closure given straight", "run", { type: "() => number", local: "run = () => chosen ?? 0" });
picks(ESCAPE, "a written list of the named closure", "[run]", { local: "run = () => chosen ?? 0" });
picks([], "a field of the row found", "list.find(t => t.id == chosen) ?? null", { type: "string", given: "picked == null ? \"\" : picked.time" });
picks([], "of a list that may be missing", "(list ?? []).find(t => t.id == chosen) ?? null", { type: "Time | null", list: "Time[] | null", first: "null" });
picks([], "written in a template", "list.find(t => t.id == chosen) ?? null", { type: "string", given: "`at ${picked == null ? 0 : picked.time}, ${chosen}`" });
picks([], "rows filtered, sorted and cut", "list.filter(t => t.id != chosen).toSorted((a, b) => a.id == chosen ? -1 : b.id - a.id).slice(0, 2)", { type: "Time[]" });
picks([], "rows found through a helper that reads", "list.filter(t => on(t.id))", { type: "Time[]" });
picks([], "rows mapped to data", "list.map(t => ({ id: t.id, on: t.id == chosen }))", { type: "{ id: number; on: boolean }[]" });
picks([], "rows mapped to data through a helper that reads", "list.map(t => ({ id: t.id, on: on(t.id) }))", { type: "{ id: number; on: boolean }[]" });
picks([], "a count", "list.reduce((n, t) => t.id == chosen ? n + 1 : n, 0)", { type: "number" });
picks(ESCAPE, "closure in a record by helper", "list.map(t => ({ run: mk(t.id) }))", { type: "{ run: () => number }[]" });
picks(ESCAPE, "kept by a reduction", "list.reduce((f, t) => mk(t.id), () => 0)", { type: "() => number" });
picks(ESCAPE, "found again in the mapped list", "list.map(t => ({ id: t.id, run: mk(t.id) })).find(b => b.id == 1) ?? null", { type: "Box | null" });
picks(ESCAPE, "a row that holds a closure", "list.find(b => b.id == chosen) ?? null", { type: "Box | null", list: "Box[]", first: "[{ id: 1, run: () => chosen ?? 0 }]" });
picks(ESCAPE, "a method of its own called find", "api.find(() => chosen ?? 0)", { type: "() => number", local: "api = { find: (f: () => number) => f }" });
picks([], "map answers a source's data value", "list.map(t => chosen)", { type: "(number | null)[]" });
picks([], "map answers a data equation", "list.map(t => base)", { type: "number[]", local: "base = (chosen ?? 0) + 1" });
picks([], "flatMap of data", "list.flatMap(t => [t.id, chosen ?? 0])", { type: "number[]" });
picks(ESCAPE, "item answered by map", "[run].map(f => f)", { local: "run = () => chosen ?? 0" });
picks([], "item called by map", "[run].map(f => f())", { type: "number[]", local: "run = () => chosen ?? 0" });
picks(ESCAPE, "field of an item", "[{ run: run, id: 1 }].map(b => b.run)", { local: "run = () => chosen ?? 0" });
picks([], "other field of an item", "[{ run: run, id: 1 }].map(b => b.id)", { type: "number[]", local: "run = () => chosen ?? 0" });
picks(ESCAPE, "reduce answers an item", "[run, run].reduce((a, b) => b)", { type: "() => number", local: "run = () => chosen ?? 0" });
picks(ESCAPE, "reduce answers the first", "[1].reduce((a, b) => a, run)", { type: "() => number", local: "run = () => chosen ?? 0" });
picks([], "reduce over data by a helper", "list.reduce((n, t) => on(t.id) ? n + 1 : n, 0)", { type: "number" });
picks([], "statement callback, data", "list.map(t => { return t.id == chosen ? 1 : 0 })", { type: "number[]" });
picks([], "statement callback, helper", "list.map(t => { if (on(t.id)) { return 1 }\n    return 0 })", { type: "number[]" });
picks(ESCAPE, "statement callback answers run", "list.map(t => { return run })", { local: "run = () => chosen ?? 0" });
picks(ESCAPE, "statement callback, run through a let", "list.map(t => { let f = run\n    return f })", { local: "run = () => chosen ?? 0" });
picks(ESCAPE, "statement callback, run pushed", "list.map(t => { let fs = [run]\n    return fs[0] })", { local: "run = () => chosen ?? 0" });
picks(ESCAPE, "a list bound to a name, sorted", "all.toSorted((a, b) => 0)", { local: "run = () => chosen ?? 0\n  all = [run]" });
picks(ESCAPE, "a list bound to a name, filtered", "all.filter(f => true)", { local: "run = () => chosen ?? 0\n  all = [run]" });
picks([], "a list bound to a name, found and called", "(all.find(f => true) ?? run)()", { type: "number", local: "run = () => chosen ?? 0\n  all = [run]" });
picks(ESCAPE, "nested map", "list.map(t => list.map(u => run))", { type: "(() => number)[][]", local: "run = () => chosen ?? 0" });
picks([], "nested filter in a mapped record", "list.map(t => ({ id: t.id, n: list.filter(u => u.id == chosen).length }))", { type: "{ id: number; n: number }[]" });
picks(ESCAPE, "a named fn as the callback", "list.map(mk2)", { local: "fn mk2(t: Time) => () => t.id + (chosen ?? 0)" });
picks([], "a named fn as the callback, data", "list.map(two)", { type: "number[]", local: "fn two(t: Time): number => t.id + (chosen ?? 0)" });
picks([], "a closure given to a data fn", "list.map(t => count(() => chosen ?? 0))", { type: "number[]", local: "fn count(f: () => number): number => f()" });
picks(ESCAPE, "declared data, answers any", "list.map(t => get(run))", { type: "Time[][]", local: "run = () => chosen ?? 0\n  fn get(x: any): Time[] => x" });
picks(ESCAPE, "declared data, given any", "list.map(t => get(bad))", { type: "Time[][]", local: "run = () => chosen ?? 0\n  bad: any = { f: run }\n  fn get(x: Time[]): Time[] => x" });
picks(ESCAPE, "declared data, maps to any", "get(list, run)", { type: "Time[]", local: "run = () => chosen ?? 0\n  fn get(xs: Time[], x: any): Time[] => xs.map(t => x)" });
picks([], "declared data, direct", "get(list)", { type: "Time[]", local: "fn get(xs: Time[]): Time[] => xs.filter(t => t.id == chosen)" });
picks(ESCAPE, "find over a list any holds", "get(bad).find(() => (chosen ?? 0) > 0)", { type: "Time | null", local: "bad: any = { find: (f: () => boolean) => f }\n  fn get(x: Time[]): Time[] => x" });
picks(ESCAPE, "concat of data and a closure", "[1].concat([2]).map(n => run)", { local: "run = () => chosen ?? 0" });
picks(ESCAPE, "flat", "[[run]].flat()", { local: "run = () => chosen ?? 0" });
picks([], "with", "[1, 2].with(0, 3).map(n => n + (chosen ?? 0))", { type: "number[]" });
picks(ESCAPE, "spread sorted", "[...all].toSorted((a, b) => 0)", { local: "run = () => chosen ?? 0\n  all = [run]" });
picks([], "spread data sorted", "[...list].toSorted((a, b) => a.id == chosen ? -1 : 1)", { type: "Time[]" });
picks([], "rows with a function field, filtered by a reading", "list.filter(b => b.id == chosen).map(b => b.id)", { type: "number[]", list: "Box[]" });
picks([], "rows with a function field, kept, none given", "list.filter(b => b.id == chosen)", { type: "Box[]", list: "Box[]" });
picks(ESCAPE, "rows with a function field, kept", "list.filter(b => b.id == chosen)", { type: "Box[]", list: "Box[]", first: "[{ id: 1, run: () => chosen ?? 0 }]" });
picks(ESCAPE, "rows with a function field, found, row holds a closure", "list.find(b => b.id == 1) ?? null", { type: "Box | null", list: "Box[]", first: "[{ id: 1, run: () => chosen ?? 0 }]" });
picks(ESCAPE, "imported, declared data, answers any", "list.map(t => same(run))", { type: "number[][]", local: "run = () => chosen ?? 0", lib: "same" });
picks(ESCAPE, "imported, keeps its argument in a list", "keep(run)", { local: "run = () => chosen ?? 0", lib: "keep" });
picks([], "imported, data", "list.map(t => sum([t.id, chosen ?? 0]))", { type: "number[]", lib: "sum" });
picks([], "a source of functions, searched, none given", "held.find(f => f() == chosen) ?? null", { type: "(() => number) | null", local: "source held: (() => number)[] := []" });
picks(ESCAPE, "a source of functions, searched", "held.find(f => f() == chosen) ?? null", { type: "(() => number) | null", local: "source held: (() => number)[] := [() => chosen ?? 0]" });

// 3. A long literal written to a source declared as data: the function in it is found wherever it stands. Past 256 parts the
// value used to be taken to hold none.
for (const [id, items, read, want] of [
  ["300 numbers", a => a, "$1[300]()", []],
  ["an action, then 300 numbers", a => ["bump", ...a], "$1[0]()", ["EFFECT_WRITES_OWN_SOURCE"]],
  ["300 numbers, then an action", a => [...a, "bump"], "$1[300]()", ["EFFECT_WRITES_OWN_SOURCE"]],
  ["300 lists, then one of an action", a => [...a.map(n => `[${n}]`), "[bump]"], "$1[300][0]()", ["EFFECT_WRITES_OWN_SOURCE"]],
]) test("long literal: " + id, want, `source count := 0
source f: number[] := []
action bump() { count := count + 1 }
action install() { f := [${items(Array.from({ length: 300 }, (_, i) => i)).join(", ")}] }
export default component App() {
  effect (count, f) { if ($0 < 4) { ${read} } }
  <p>{count}</p><button onClick={install}>b</button>
}
`);
