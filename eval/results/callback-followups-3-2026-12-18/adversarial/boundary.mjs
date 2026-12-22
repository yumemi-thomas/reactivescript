// Item 1's trusted boundary (2026-12-18, follow-ups 3). A parameter declared as data (`fn pick(…, change: Change)`) makes
// an argument there data (`Value::data`, `data_part`) only where TypeScript checks the argument against that type: a value
// typed by a bare type parameter (`checked`). A value of `any` or of an untyped parameter is not checked (rx-tsc runs
// with noImplicitAny off), nor is a type parameter given `any` at the call (`holder<any>()`); a function written straight
// at a data parameter is a TypeScript error (TS2345) and still counts here. The intermediate reading of this round
// stripped every argument at a data position, and accepted the rows marked (*).
const leaf = `export source count := 0
export action bump() { count := count + 1 }
export source kept: ((s: string) => boolean)[] := []
export action keep(cb: (s: string) => boolean) { kept := [...kept, cb] }
export type D = { id: string }
export fn show(d: D) => ({ d })
export type Item = { id: string }
export type Change = { keep: boolean; items: Item[] }
export fn pick(items: Item[], change: Change): Item[] => change.keep ? items : change.items
export fn via(items, change) => pick(items, change)
export fn holder<T>() {
  source kept: { op: T }[] := []
  action run(op: T) { kept := ks => [...ks, { op }] }
  { run, kept }
}
export fn anyHolder() {
  source kept: { op: any }[] := []
  action run(op) { kept := ks => [...ks, { op }] }
  { run, kept }
}
`;
const names = ["count", "bump", "kept", "keep", "show", "pick", "via", "holder", "anyHolder"], types = ["D", "Item", "Change"];
const W = ["EFFECT_WRITES_OWN_SOURCE"], K = ["REGION_ESCAPE"];
const out = [];
const add = (id, top, body, want) => out.push({ id, leaf, top, body, want, names, types });
const fx = call => `effect (count, f) { if ($0 < 4) { ${call} } }\n<p>{count}</p>`;
// ---- a source write: what an action's parameter may be is read where the source is (held), never stripped
add("unsafe untyped parameter through a data parameter, written", "source f := () => 0\nexport action install(h) { f := () => show(h).d }", fx("$1()"), W);
add("unsafe any parameter through a data parameter, written", "source f := () => 0\nexport action install(h: any) { f := () => show(h).d }", fx("$1()"), W);
add("refused, a TypeScript error: a type parameter at a data parameter, written", "export fn holder2<T>() {\n source f := () => 0\n action install(h: T) { f := () => show(h).d }\n effect (count, f) { if ($0 < 4) { $1() } }\n { install }\n}", "h = holder2()\n<p>{count}</p>", W);
add("refused, a TypeScript error (TS2345): a known function at a data parameter (*)", "", "effect (count) { if ($0 < 4) { show(bump).d() } }\n<p>{count}</p>", W);
// ---- an answer searched with a region's closure (packages/edits' shape)
const searched = (h, f) => `h = ${h}()
cur = ${f}([], h.kept[0].op)
<div>{if count > 0 { source sel := ""
  found = cur.find(i => i.id == sel)
  <button onClick={() => { sel := "a" }}>{found?.id}</button> }}</div>`;
add("safe a type parameter's value through a data parameter", "", searched("holder", "pick"), []);
add("safe the same, the type argument written as data", "", searched("holder<Change>", "pick"), []);
add("unsafe the type argument written any (*)", "", searched("holder<any>", "pick"), K);
add("unsafe the type argument written a function (*)", "", searched("holder<() => void>", "pick"), K);
add("unsafe an any item through a data parameter (*)", "", searched("anyHolder", "pick"), K);
add("unsafe a type parameter's value through an untyped fn, then a data parameter", "", searched("holder", "via"), K);
const handed = arg => `<div>{if count > 0 { source sel := ""
  <button onClick={() => { let cur = ${arg}; cur.find(i => i.id == sel) }}>{sel}</button> }}</div>`;
add("unsafe a keeper through an untyped fn, then a data parameter", "", handed("via([], { keep: false, items: { find: keep } })"), K);
add("refused, a TypeScript error (TS2345): a keeper straight at a data parameter (*)", "", handed("pick([], { keep: false, items: { find: keep } })"), K);
add("safe a plain list through a data parameter", "", handed("pick([], { keep: false, items: [] })"), []);
export default out;
