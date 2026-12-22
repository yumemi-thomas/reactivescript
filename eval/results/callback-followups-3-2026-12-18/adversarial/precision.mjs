// Item 1's precision side (2026-12-18, follow-ups 3): a value a type parameter types is given from elsewhere, so it may be
// any function (opaque). Read through a parameter declared as data (`fn show(d: D)`), only its data reaches the answer
// (`Value::data`), so a list of such answers is not an opaque callee: packages/edits' `createEdits` and its app have this
// shape. Each safe row has an unsafe twin where the same value reaches a parameter that is not data, or is called.
const leaf = `export source count := 0
export action bump() { count := count + 1 }
export type D = { id: string }
export fn show(d: D) => ({ id: d.id })
export fn loose(d) => ({ id: d.id })
export fn holder<T>() {
  source kept: { op: T }[] := []
  action run(op: T) { kept := ks => [...ks, { op }] }
  { run, kept }
}
`;
const names = ["count", "bump", "show", "loose", "holder"];
const out = [];
const add = (id, body, want) => out.push({ id, leaf, body, want, names });
const find = through => `h = holder()
labels = h.kept.map(k => ${through}(k.op))
<div>{if count > 0 { source sel := ""
  found = labels.find(l => l.id == sel)
  <button onClick={() => { sel := "a" }}>{found?.id}</button> }}</div>`;
add("safe items read through a data parameter, a closure given to find", find("show"), []);
// a list of { id: <opaque> } handed to the builtin find does not keep the closure: accepted, rightly
add("safe items read through an untyped parameter, a closure given to the builtin find", find("loose"), []);
const call = through => `h = holder()
<div>{if count > 0 { source sel := ""
  <button onClick={() => { ${through}(() => { sel := "a" }) }}>{sel}</button> }}</div>`;
add("unsafe the item itself handed the region's closure", call("h.kept[0].op"), ["REGION_ESCAPE"]);
add("unsafe a field of an untyped answer handed the region's closure", call("loose(h.kept[0].op).id"), ["REGION_ESCAPE"]);
// calling a field of a data answer is a type error rx-tsc reports (the trusted boundary); the checker takes it as data
add("safe a field of a data answer is data", call("show(h.kept[0].op).id"), []);
add("unsafe the item itself called in an effect", "h = holder()\neffect (count, h.kept) { if ($0 < 4) { $1[0].op() } }\n<p>{count}</p>", ["EFFECT_WRITES_OWN_SOURCE"]);
add("safe the item read through a data parameter in an effect", "h = holder()\neffect (count, h.kept) { if ($0 < 4) { let s = show($1[0].op) } }\n<p>{count}</p>", []);
// a typed closure: the same, with the parameter's type written on the closure
add("safe a typed closure's data parameter", find("((d: D) => ({ id: d.id }))").replace("h = holder()", "h = holder()"), []);
// An imported fn's data positions are its signature's: the importer's own type of the same name says nothing about them
// (the reading before this fix took the parameter's type name in the importer's scope).
const shadowLeaf = `export source count := 0
export action bump() { count := count + 1 }
export type D = () => void
export fn pass(d: D) => ({ d })
`;
for (const [id, body, want] of [
  ["unsafe an importer's own data type of the same name", "effect (count, pass(bump)) { if ($0 < 4) { $1.d() } }\n<p>{count}</p>", ["EFFECT_WRITES_OWN_SOURCE"]],
  ["safe the same, the answer not called", "effect (count, pass(bump)) { if ($0 < 4) { let x = $1 } }\n<p>{count}</p>", []],
]) out.push({ id, leaf: shadowLeaf, body, want, names: ["count", "bump", "pass"], top: "type D = string", importOnly: true });
// packages/edits' shape: an answer made from a data parameter (`changed(issues, change: Change)`) given an opaque value, then
// searched with a closure over a region's source. Typed: the answer is data, the closure stays in the builtin. Untyped: the
// answer may be anything, whose `find` may keep the closure.
const editsLeaf = `export source count := 0
export type Item = { id: string }
export type Change = { keep: boolean; items: Item[] }
export fn pick(items: Item[], change: Change): Item[] => change.keep ? items : change.items
export fn pickAny(items: Item[], change): Item[] => change.keep ? items : change.items
export fn holder<T>() {
  source kept: { op: T }[] := []
  action run(op: T) { kept := ks => [...ks, { op }] }
  { run, kept }
}
`;
const searched = f => `h = holder()
cur = ${f}([], h.kept[0].op)
<div>{if count > 0 { source sel := ""
  found = cur.find(i => i.id == sel)
  <button onClick={() => { sel := "a" }}>{found?.id}</button> }}</div>`;
out.push({ id: "safe an answer of a data parameter searched with a region's closure (edits)", leaf: editsLeaf, body: searched("pick"), want: [], names: ["count", "pick", "pickAny", "holder"] });
out.push({ id: "unsafe the same answer from an untyped parameter", leaf: editsLeaf, body: searched("pickAny"), want: ["REGION_ESCAPE"], names: ["count", "pick", "pickAny", "holder"] });
export default out;
