// types: what TypeScript infers, and TypeScript files
const lib = `export source count := 0
export action bump() { count := count + 1 }
export action call(o: any) { o() }
export source kept: ((s: string) => boolean)[] := []
export action keep(cb: (s: string) => boolean) { kept := [...kept, cb] }
export type Item = { id: string }
export type Change = { keep: boolean; items: Item[] }
export fn pick(items: Item[], change: Change): Item[] => change.keep ? items : change.items
export fn holderS<T>(seed: T) {
  source kept: { op: T }[] := []
  action run(op: T) { kept := ks => [...ks, { op }] }
  { run, kept }
}
`;
const names = ["count", "bump", "call", "kept", "keep", "pick", "holderS"], types = ["Item", "Change"], W = ["EFFECT_WRITES_OWN_SOURCE"], K = ["REGION_ESCAPE"];
const searched = (pre) => `${pre}
cur = pick([], h.kept[0].op)
<div>{if count > 0 { source sel := ""
  found = cur.find(i => i.id == sel)
  <button onClick={() => { sel := "a" }}>{found?.id}</button> }}</div>`;
const run = c => `effect (count, f) { if ($0 < 4) { ${c} } }\n<p>{count}</p>`;
const out = [], s = (id, pre, want, top = "") => out.push({ id, lib, names, types, top, body: searched(pre), want });
const t = (id, imp, ty, c, want, files) => out.push({ id, lib, names, types, top: `${imp}\nsource f := () => 0\nexport action install(h: ${ty}) { f := () => h }`, body: run(c), want, files });
s("A1 unsafe an equation typed any", `c: any = 5\nh = holderS(c)`, K);
s("A2 unsafe a record holding one", `c: any = 5\nh = holderS({ keep: true, items: c })`, K);
s("A3 safe a typed source", `source c: Change := { keep: true, items: [] }\nh = holderS(c)`, []);
s("A4 safe an equation over a literal", `c = { keep: true, items: [] }\nh = holderS(c)`, []);
const ts = `import type { Deep } from './deep'
export type F = () => void
export interface Todo { id: string; title: string; done?: boolean }
export type Patch = Partial<Todo>
export interface Cmd extends Todo { run(): void }
export type Uses = { id: string; deep: Deep }
export class Model { id = 1 }
export enum Status { A, B }
export type { Deep as Renamed } from './deep'
export * from './star.js'
`, deep = `import type { Uses } from './api'\nexport type Deep = { id: string; back?: Uses }\n`, star = `export type Star = { id: string }\nexport type StarF = { k: () => void }\n`, files = { "api.ts": ts, "deep.ts": deep, "star.ts": star };
const I = (n) => `import type { ${n} } from "./api"`;
t("B1 safe interface", I("Todo"), "Todo", "$1.title.trim()", [], files);
t("B2 unsafe function type", I("F"), "F", "$1()", W, files);
t("B3 unsafe interface with a method, extended", I("Cmd"), "Cmd", "$1.run()", W, files);
t("B4 safe optional fields none a function has", I("Patch"), "Patch", "$1.title?.trim()", [], files);
t("B5 safe recursion through two files", I("Uses"), "Uses", "$1.deep.id.trim()", [], files);
t("B6 unsafe a class", I("Model"), "Model", "call($1)", W, files);
t("B7 safe an enum", I("Status"), "Status", "$1.toFixed()", [], files);
t("B8 safe renamed re-export", I("Renamed"), "Renamed", "$1.id.trim()", [], files);
t("B9 safe star re-export", I("Star"), "Star", "$1.id.trim()", [], files);
t("B10 unsafe star re-export", I("StarF"), "StarF", "$1.k()", W, files);
t("B11 unsafe a name the file does not declare", I("Missing"), "Missing", "call($1)", W, files);
t("B12 safe .js specifier", `import type { Todo } from "./api.js"`, "Todo", "$1.title.trim()", [], files);
t("B13 safe Partial of an imported record", I("Todo"), "Partial<Todo>", "$1.title?.trim()", [], files);
t("B14 safe Record by imported literals", `import type { K } from "./k.ts"`, "Record<K, number>", "$1.a.toFixed()", [], { "k.ts": "export type K = 'a' | 'b'\n" });
t("B15 unsafe Record by imported literals a function has", `import type { K } from "./k.ts"`, "Record<K, string>", "call($1)", W, { "k.ts": "export type K = 'name'\n" });
t("C1 unsafe Partial with a name a function has", "type U = { id: string; name: string }", "Partial<U>", "call($1)", W);
t("C2 unsafe Pick<.., 'name'>", "type U = { id: string; name: string }", "Pick<U, 'name'>", "call($1)", W);
t("C3 safe Omit", "type U = { id: string; name: string }", "Omit<U, 'name'>", "$1.id.trim()", []);
t("C4 unsafe a type parameter's constraint", "", "U", "call($1)", W);
t("C5 safe branded string", `type Id = string & { readonly __brand: "id" }`, "Id", "$1.trim()", []);
t("C6 unsafe a list's method's type", "", `string[]["map"]`, "call($1)", W);
t("C7 safe a list's item", "type U = { id: string }", `U[][number]`, "$1.id.trim()", []);
t("C8 unsafe infer in an argument", "type P<T> = T extends (x: infer X) => void ? X : never", "P<(x: () => void) => void>", "$1()", W);
t("C9 safe conditional over data", "type L<T> = T extends (infer X)[] ? X : T", "L<string[]>", "$1.trim()", []);
t("C10 unsafe an ambient-looking event", "", "SaveEvent", "call($1)", W);
t("C11 safe mapped over keyof", "type U = { id: string; n: number }", "{ [K in keyof U]?: U[K] }", "$1.id?.trim()", []);
t("C12 unsafe recursive with name only", "type L = { name: string; next?: L }", "L & { id: string }", "call($1.next)", W);
export default out;
