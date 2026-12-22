const lib = `export source count := 0
export action bump() { count := count + 1 }
export action call(o: any) { o() }
export source kept: ((s: string) => boolean)[] := []
export action keep(cb: (s: string) => boolean) { kept := [...kept, cb] }
export type Item = { id: string }
export type Change = { keep: boolean; items: Item[] }
export fn pick(items: Item[], change: Change): Item[] => change.keep ? items : change.items
export fn anyOf(): any => 0
export fn holder<T>() {
  source kept: { op: T }[] := []
  action run(op: T) { kept := ks => [...ks, { op }] }
  { run, kept }
}
export fn holderS<T>(seed: T) {
  source kept: { op: T }[] := []
  action run(op: T) { kept := ks => [...ks, { op }] }
  { run, kept }
}
`;
const names = ["count", "bump", "call", "kept", "keep", "pick", "anyOf", "holder", "holderS"], types = ["Item", "Change"];
const W = ["EFFECT_WRITES_OWN_SOURCE"], K = ["REGION_ESCAPE"];
const out = [];
const run = c => `effect (count, f) { if ($0 < 4) { ${c} } }\n<p>{count}</p>`;
const given = (ty, t) => `${ty}\nsource f := () => 0\nexport action install(h: ${t}) { f := () => h }`;
const add = (id, ty, t, c, want, files) => out.push({ id, lib, names, types, top: given(ty, t), body: run(c), want, files });
add("S4 {name:string}", "", "{ name: string }", "call($1)", W);
add("S5 {length:number}", "", "{ length: number }", "call($1)", W);
add("T4 generic default", "type Box<T = () => void> = { v: T }", "Box", "$1.v()", W);
add("T4b generic default, imported", 'import type { Box } from "./types.rx"', "Box", "$1.v()", W, { "types.rx": "export type Box<T = () => void> = { v: T }\n" });
add("T4c generic default any", "type Box<T = any> = { v: T }", "Box", "call($1.v)", W);
add("X1 conditional naming a function alias in the true branch", "type F = () => void\ntype Sel<T> = T extends string ? F : number", "Sel<string>", "$1()", W);
add("X2 conditional, imported alias", 'import type { Sel } from "./types.rx"', "Sel<string>", "$1()", W, { "types.rx": "type F = () => void\nexport type Sel<T> = T extends string ? F : number\n" });
add("X3 conditional inline in the parameter type", "type F = () => void", "true extends true ? F : number", "$1()", W);
add("X4 conditional with any in the true branch", "", "true extends true ? any : number", "call($1)", W);
add("X5 control: conditional with the function alias in the false branch", "type F = () => void\ntype Sel<T> = T extends string ? number : F", "Sel<number>", "$1()", W);
// a fn's type parameter that shadows an imported data type / a local data alias
const gen = (pre, tp, t = "T") => `${pre}\nexport fn holder2${tp}() {\n  source f := () => 0\n  action install(h: ${t}) { f := () => h }\n  effect (count, f) { if ($0 < 4) { $1() } }\n  { install }\n}`;
out.push({ id: "H1 fn type parameter shadows an imported data type", lib, names, types, top: gen('import type { D } from "./types.rx"', "<D>", "D"), body: "h = holder2()\n<p>{count}</p>", want: W, files: { "types.rx": "export type D = { id: string }\n" } });
out.push({ id: "H2 fn type parameter shadows a local data alias", lib, names, types, top: gen("type D = { id: string }", "<D>", "D"), body: "h = holder2()\n<p>{count}</p>", want: W });
out.push({ id: "H3 fn type parameter shadows a host word", lib, names, types, top: gen("", "<MouseEvent>", "MouseEvent"), body: "h = holder2()\n<p>{count}</p>", want: W });
out.push({ id: "H4 fn type parameter shadows a data word (Date)", lib, names, types, top: gen("", "<Date>", "Date"), body: "h = holder2()\n<p>{count}</p>", want: W });
out.push({ id: "H5 two fns: T constrained to data in one, free in the other", lib, names, types, top: gen("fn other<T extends string>(x: T) => x", "<T>", "T"), body: "h = holder2()\n<p>{count}</p>", want: W });
out.push({ id: "H6 component-local type shadows a module data type", lib, names, types, top: "type D = { id: string }\nsource f := () => 0", body: "type D = () => void\naction install(h: D) { f := () => h }\n" + run("$1()") + "\n<button onClick={() => { install(bump) }}>x</button>", want: W });
// checked: the type argument
const searched = (h) => `h = ${h}
cur = pick([], h.kept[0].op)
<div>{if count > 0 { source sel := ""
  found = cur.find(i => i.id == sel)
  <button onClick={() => { sel := "a" }}>{found?.id}</button> }}</div>`;
const addS = (id, h, want, top = "", files) => out.push({ id, lib, names, types, top, body: searched(h), want, files });
addS("K0 control safe holder()", "holder()", []);
addS("K1 control unsafe holder<any>()", "holder<any>()", K);
addS("K2 unsafe holderS(anyOf()): T inferred any, TypeScript silent", "holderS(anyOf())", K);
addS("K3 unsafe holderS(JSON.parse)", 'holderS(JSON.parse("0"))', K);
addS("K4 unsafe holder<Evil>() Evil = { keep: boolean; items: any }", "holder<Evil>()", K, "type Evil = { keep: boolean; items: any }");
addS("K5 unsafe holder<Evil>() Evil has a generic default any", "holder<Evil>()", K, "type Evil<T = any> = { keep: boolean; items: T }");
addS("K6 unsafe holder<Evil>() imported, generic default any", "holder<Evil>()", K, 'import type { Evil } from "./types.rx"', { "types.rx": "export type Evil<T = any> = { keep: boolean; items: T }\n" });
addS("K7 safe holderS(data literal)", 'holderS({ keep: true, items: [] })', []);
addS("K8 unsafe holderS({ keep: false, items: { find: keep } }) (TS: error at pick)", 'holderS({ keep: false, items: { find: keep } })', K);
export default out;
