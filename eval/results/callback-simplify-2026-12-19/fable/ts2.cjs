const lib = `export source count := 0
export action bump() { count := count + 1 }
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
const searched = (h, give) => `h = ${h}
cur = pick([], h.kept[0].op)
<div>{if count > 0 { source sel := ""
  found = cur.find(i => i.id == sel)
  <button onClick={() => { sel := "a"; ${give} }}>{found?.id}</button> }}</div>`;
const app = (h, give = "") => ({ "main.rx": lib + "export default component App() {\n" + searched(h, give) + "\n}\n" });
module.exports = [
  { id: "K0 control holder() (T unknown): TS must report at pick", files: app("holder()") },
  { id: "K1 control holder<any>(): checker must report", files: app("holder<any>()") },
  { id: "K2 holderS(anyOf()): T inferred any", files: app("holderS(anyOf())", "h.run({ keep: false, items: { find: keep } })") },
  { id: "K5 holder<Evil>() Evil<T = any>", files: { "main.rx": lib + "type Evil<T = any> = { keep: boolean; items: T }\nexport default component App() {\n" + searched("holder<Evil>()", "h.run({ keep: false, items: { find: keep } })") + "\n}\n" } },
];
