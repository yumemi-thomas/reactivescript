// Item 1 (2026-12-18, follow-ups 3): a callback stored through a parameter whose declared type is not written in this
// module — an imported type, a type parameter — then called (C-3) or kept (O-4b). Before this round a name this module
// did not declare was taken as data for a parameter given from elsewhere, so every unsafe row here was accepted. Each
// layout is paired with a data control that must stay accepted.
const leaf = `export source count := 0
export action bump() { count := count + 1 }
export action reach(o: any) { o.k() }
`;
const names = ["count", "bump", "reach"];
const W = ["EFFECT_WRITES_OWN_SOURCE"];
const R = ["REGION_ESCAPE"];
const out = [];
const add = (id, top, body, want, files) => out.push({ id, leaf, top, body, want, names, files });
const run = call => `effect (count, f) { if ($0 < 4) { ${call} } }\n<p>{count}</p>`;
// O-4b: a closure of the component given to what the source holds, which keeps it past the component
const keep = call => `source local := 0\neffect (count, f) { ${call} }\n<p>{count}{local}</p>`;
const given = (types, t) => `${types}\nsource f := () => 0\nexport action install(h: ${t}) { f := () => h }`;
const givenK = (types, t) => `${types}\nsource f := (g: () => void) => 0\nexport action install(h: ${t}) { f := () => h }`;

// ---- the type in another .rx module: imported as a type, imported plainly, re-exported through one and two barrels
const fnType = { "types.rx": "export type H = () => void\n" };
const dataType = { "types.rx": "export type H = { id: string; n: number }\n" };
const keeperType = { "types.rx": "export type H = (g: () => void) => void\n" };
const barrels = t => ({ ...t, "tb1.rx": 'export type { H } from "./types.rx"\n', "tb2.rx": 'export type { H } from "./tb1.rx"\n' });
add("unsafe rx type import", given('import type { H } from "./types.rx"', "H"), run("$1()"), W, fnType);
add("unsafe rx plain import", given('import { H } from "./types.rx"', "H"), run("$1()"), W, fnType);
add("unsafe rx type renamed", given('import type { H as Handler } from "./types.rx"', "Handler"), run("$1()"), W, fnType);
add("unsafe rx through two barrels", given('import type { H } from "./tb2.rx"', "H"), run("$1()"), W, barrels(fnType));
// in an effect, an opaque function may also write what the effect reads (C-3); in a handler only the keeping counts
add("unsafe rx keeper import, in an effect", givenK('import type { H } from "./types.rx"', "H"), keep("$1(() => { local := 1 })"), [...W, ...R], keeperType);
add("unsafe rx keeper through two barrels, in an effect", givenK('import type { H } from "./tb2.rx"', "H"), keep("$1(() => { local := 1 })"), [...W, ...R], barrels(keeperType));
const handler = "source local := 0\n<button onClick={() => { f(() => { local := 1 }) }}>{local}</button>";
add("unsafe rx keeper import, in a handler (O-4b)", givenK('import type { H } from "./types.rx"', "H"), handler, R, keeperType);
add("unsafe rx keeper through two barrels, in a handler (O-4b)", givenK('import type { H } from "./tb2.rx"', "H"), handler, R, barrels(keeperType));
add("safe rx data import, in a handler (O-4b)", givenK('import type { H } from "./types.rx"', "H"), handler, [], dataType);
add("safe rx data import", given('import type { H } from "./types.rx"', "H"), run("$1()"), [], dataType);
add("safe rx data through two barrels", given('import type { H } from "./tb2.rx"', "H"), run("$1()"), [], barrels(dataType));
// an imported alias of an alias, a record with a function field, an interface with a method, a generic wrapper
add("unsafe rx alias of an imported alias", given('import type { H } from "./types2.rx"', "H"), run("$1()"), W, { ...fnType, "types2.rx": 'import type { H as G } from "./types.rx"\nexport type H = G | null\n' });
add("unsafe rx record with a function field", given('import type { H } from "./types.rx"', "H"), run("$1.k()"), W, { "types.rx": "export type H = { k: () => void }\n" });
add("unsafe rx interface with a method", given('import type { H } from "./types.rx"', "H"), run("$1.k()"), W, { "types.rx": "export interface H { k(): void }\n" });
add("unsafe rx generic wrapper of a function", given('import type { Box, F } from "./types.rx"', "Box<F>"), run("$1.v()"), W, { "types.rx": "export type Box<T> = { v: T }\nexport type F = () => void\n" });
add("unsafe local generic wrapper of an imported function", given('import type { F } from "./types.rx"\ntype Box<T> = { v: T }', "Box<F>"), run("$1.v()"), W, { "types.rx": "export type F = () => void\n" });
add("safe rx generic wrapper of data", given('import type { Box, D } from "./types.rx"', "Box<D>"), run("$1.v()"), [], { "types.rx": "export type Box<T> = { v: T }\nexport type D = { id: string }\n" });
add("safe local generic wrapper of data", given("type Box<T> = { v: T }", "Box<string>"), run("$1.v()"), [], {});
add("safe rx record of data fields", given('import type { H } from "./types.rx"', "H"), run("$1()"), [], { "types.rx": 'export type H = { kind: "a" | "b"; ids: string[]; at: Record<string, number> }\n' });

// ---- the type declared for a JS module (.d.rx beside it)
const js = (t, more = "") => ({ "api.js": "export const x = 1\n", "api.d.rx": `export type H = ${t}\n${more}export pure fn x(): number\n` });
add("unsafe .d.rx function type", given('import type { H } from "./api.js"', "H"), run("$1()"), W, js("() => void"));
add("unsafe .d.rx alias of a function type", given('import type { H } from "./api.js"', "H"), run("$1()"), W, js("G | null", "export type G = () => void\n"));
add("safe .d.rx data type", given('import type { H } from "./api.js"', "H"), run("$1()"), [], js("{ id: string }"));

// ---- a type this module cannot read: unresolved (a missing name, a module without declarations) is not data
add("unsafe unknown global type", given("", "Handler"), run("$1()"), W);
add("unsafe type from a module with no declarations", given('import type { H } from "./bare.js"', "H"), run("$1()"), W, { "bare.js": "export const y = 1\n" });
// a type of the platform's (host objects: their methods are the host's, as before)
add("safe host element type", given("", "HTMLElement"), run("$1()"), []);
add("safe host event type", given("", "MouseEvent"), run("$1()"), []);

// ---- type parameters: a generic fn's action, handed back to its caller (given from elsewhere)
const gen = (tp, t = "T") => `export fn holder${tp}() {
  source f := () => 0
  action install(h: ${t}) { f := () => h }
  effect (count, f) { if ($0 < 4) { $1() } }
  { install }
}`;
add("unsafe unconstrained type parameter", gen("<T>"), "h = holder()\n<p>{count}</p>", W);
add("unsafe type parameter constrained to a function", gen("<T extends () => void>"), "h = holder()\n<p>{count}</p>", W);
add("unsafe type parameter constrained to an imported function type", 'import type { H } from "./types.rx"\n' + gen("<T extends H>"), "h = holder()\n<p>{count}</p>", W, fnType);
add("unsafe wrapper of a type parameter", gen("<T>", "{ v: T }").replace("$1()", "$1.v()"), "h = holder()\n<p>{count}</p>", W);
add("safe type parameter constrained to data", gen("<T extends string>"), "h = holder()\n<p>{count}</p>", []);
add("safe type parameter constrained to imported data", 'import type { H } from "./types.rx"\n' + gen("<T extends H>"), "h = holder()\n<p>{count}</p>", [], dataType);
// a type parameter only read as data (the edits package's shape): kept, handed back, given to a data parameter
add("safe type parameter handed to a data-typed fn", `import type { H as D } from "./types.rx"
fn show(d: D) => d.id
export fn holder<T>() {
  source kept: { op: T }[] := []
  action run(op: T) { kept := ks => [...ks, { op }] }
  { run, kept }
}`, `h = holder()\nlabels = h.kept.map(k => show(k.op))\n<p>{count}{labels.length}</p>`, [], dataType);

// ---- fresh variations (wrappers, defaults, unions, intersections with imported interfaces)
const more = (types, t, call = "$1()") => [given(types, t), run(call)];
const fnT = { "types.rx": "export type F = () => void\nexport type D = { id: string }\nexport interface I { k(): void }\nexport interface J { id: string }\n" };
const rows = [
  ["unsafe Record of an imported function", 'import type { F } from "./types.rx"', "Record<string, F>", "$1.a()", W],
  ["unsafe Promise of an imported function", 'import type { F } from "./types.rx"', "Promise<F>", "$1.then(g => g())", W],
  ["unsafe array of an imported function", 'import type { F } from "./types.rx"', "F[]", "$1[0]()", W],
  ["unsafe Partial of a record with an imported function", 'import type { F } from "./types.rx"', "Partial<{ k: F }>", "$1.k?.()", W],
  ["unsafe union with an imported function", 'import type { D, F } from "./types.rx"', "D | F", "$1()", W],
  ["unsafe intersection with an imported interface", 'import type { I } from "./types.rx"\ntype H = I & { id: string }', "H", "$1.k()", W],
  ["safe Record of imported data", 'import type { D } from "./types.rx"', "Record<string, D>", "$1()", []],
  ["safe intersection with an imported data interface", 'import type { J } from "./types.rx"\ntype H = J & { n: number }', "H", "$1()", []],
  ["safe Partial of imported data", 'import type { D } from "./types.rx"', "Partial<D>", "$1()", []],
];
for (const [id, types, t, call, want] of rows) add(id, given(types, t), run(call), want, fnT);
add("unsafe type parameter with a default only", gen("<T = string>"), "h = holder()\n<p>{count}</p>", W);
add("unsafe type parameter constrained to a union with a function", gen("<T extends string | (() => void)>"), "h = holder()\n<p>{count}</p>", W);
add("unsafe type parameter constrained to another unconstrained one", gen("<U, T extends U>"), "h = holder()\n<p>{count}</p>", W);
add("safe type parameter constrained to a keyof", gen("<T extends keyof { a: 1 }>"), "h = holder()\n<p>{count}</p>", []);

// ---- the declared-data blind spot: a source declared as data that is written a function (a TypeScript error)
const swap = (call, write) => run(call) + `<button onClick={() => { ${write} }}>swap</button>`;
add("unsafe data source written a function updater", "source f: string := \"\"", swap("$1()", "f := () => bump"), W);
add("unsafe data source written a record with a function", "source f: { k: string } := { k: \"\" }", swap("$1.k()", "f := { k: bump }"), W);
add("unsafe data source given a function first", "source f: number := bump", run("$1()"), W);
add("unsafe imported-data source written a function", 'import type { D } from "./types.rx"\nsource f: D := { id: "" }', swap("$1.k()", "f := { id: \"\", k: bump }"), W, fnT);
add("safe data source written data by an updater", "source f: number := 0", swap("$1.toFixed()", "f := n => n + 1"), []);
add("safe data source written through a list callback", "source f: string[] := []", swap("$1.at(0)", "f := xs => xs.filter(x => x != \"\")"), []);
export default out;
