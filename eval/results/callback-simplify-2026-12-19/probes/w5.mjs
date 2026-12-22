// Wave 5: IIFEs, and realistic valid programs (controls) with types from TypeScript/JS modules.
const lib = `export source count := 0
export action bump() { count := count + 1 }
export action invoke(f: any) { f() }
export action ignore(f: any) { }
export action hofW(o: any) { o(bump) }
`;
const names = ["count", "bump", "invoke", "ignore", "hofW"];
const W = ["EFFECT_WRITES_OWN_SOURCE"], R = ["REGION_ESCAPE"];
const fx = s => `effect (count) { if ($0 < 4) { ${s} } }\n<p>{count}</p>`;
const out = [];
const add = (id, body, want, extra = {}) => out.push({ id, lib, names, body, want, ...extra });
add("F1 unsafe IIFE calling bump", fx("(() => { bump() })()"), W);
add("F2 unsafe IIFE given bump", fx("((f) => f())(bump)"), W);
add("F3 unsafe IIFE given invoke, hands bump", fx("((o) => o(bump))(invoke)"), W);
add("F4 safe IIFE given ignore", fx("((o) => o(bump))(ignore)"), []);
add("F5 unsafe IIFE returning a closure, called", fx("(() => () => bump())()()"), W);
add("F6 unsafe IIFE with an any local", fx("(() => { let c: any = bump; c() })()"), W);
add("F7 unsafe let c: any = bump; c()", fx("let c: any = bump; c()"), W);
add("F8 unsafe IIFE any param", fx("((c: any) => { c() })(bump)"), W);
add("F9 unsafe hofW(IIFE answer)", fx("hofW((() => invoke)())"), W);
add("F10 unsafe IIFE in an action body", fx("viaIife(bump)"), W, { top: "action viaIife(f: any) { (() => { f() })() }" });
add("F11 unsafe let any holding a record", fx("let c: any = { k: bump }; c.k()"), W);
add("F12 unsafe any alias then given to invoke", fx("let c: any = bump; invoke(c)"), W);
// ---- realistic valid programs: a data type that comes from a TypeScript module (no .d.rx type row), as apps write them
const ts = { "api.ts": "export interface Todo { id: string; title: string; tags: string[] }\n", "api.js": "export {}\n" };
const top = (imp) => `${imp}\nsource todos: Todo[] := []\nexport action add(t: Todo) { todos := ts => [...ts, t] }\nsource current: Todo | null := null\nexport action pick(t: Todo) { current := () => t }`;
const nested = `<div>{if count >= 0 { source sel := ""\n  hit = todos.find(t => t.id == sel)\n  tagged = current?.tags.find(x => x == sel)\n  <button onClick={() => { sel := "a" }}>{hit?.title}{tagged}</button> }}</div>`;
const eff = `effect (count, current) { let title = $1?.title.trim() }\n<p>{count}</p>`;
add("V1 control: local data type, nested region search", nested, [], { top: top("type Todo = { id: string; title: string; tags: string[] }") });
add("V2 valid: the type imported from a .ts module", nested, [], { top: top('import type { Todo } from "./api.ts"'), files: ts });
add("V3 valid: the type imported from an .rx module", nested, [], { top: top('import type { Todo } from "./types.rx"'), files: { "types.rx": "export type Todo = { id: string; title: string; tags: string[] }\n" } });
add("V4 control: local data type, an effect reads a field's method", eff, [], { top: top("type Todo = { id: string; title: string; tags: string[] }") });
add("V5 valid: the same, type from a .ts module", eff, [], { top: top('import type { Todo } from "./api.ts"'), files: ts });
add("V6 valid: the same, type from a JS module with a .d.rx that declares it", eff, [], { top: top('import type { Todo } from "./api2.js"'), files: { "api2.js": "export const x = 1\n", "api2.d.rx": "export type Todo = { id: string; title: string; tags: string[] }\nexport pure fn x(): number\n" } });
add("V7 valid: a mapped data type", eff, [], { top: top("type Keys = 'id' | 'title'\ntype Todo = { [K in Keys]: string } & { tags: string[] }") });
add("V8 valid: a type with a Date and a nested optional", eff, [], { top: top("type Todo = { id: string; title: string; tags: string[]; due?: Date; meta?: { by: string } }") });
add("V9 valid: an enum-like union and tuple", eff, [], { top: top("type Todo = { id: string; title: string; tags: string[]; state: 'open' | 'done'; at: [number, number] }") });
add("V10 valid: typeof a data constant", eff, [], { top: "let seed = { id: '', title: '', tags: [''] }\ntype Todo = typeof seed\nsource todos: Todo[] := []\nsource current: Todo | null := null\nexport action pick(t: Todo) { current := () => t }" });
add("V11 valid: generic data type Paged<Todo>", `effect (count, page) { let n = $1?.items.length }\n<p>{count}</p>`, [], { top: "type Todo = { id: string }\ntype Paged<T> = { items: T[]; next: string | null }\nsource page: Paged<Todo> | null := null\nexport action setPage(p: Paged<Todo>) { page := () => p }" });
add("V12 valid: unknown JSON payload stored, shown as text", `effect (count, payload) { let s = String($1) }\n<p>{count}</p>`, [], { top: "source payload: unknown := null\nexport action setPayload(p: unknown) { payload := () => p }" });
export default out;
