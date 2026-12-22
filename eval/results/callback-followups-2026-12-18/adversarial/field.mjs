// item 2: a record receiver narrowed to the field called — paired unsafe (refused) and safe (accepted) rows
const leaf = `export source count := 0
export action bump() { count := count + 1 }
export source kept: (() => number)[] := []
export action register(read: () => number) { kept := [...kept, read] }
export action invoke(f: () => void) { f() }
export action reach(o: any) { o.k() }
export fn reachF(o: any) => o.k()
export action reach2(o: any) { o.a.b() }
export action reach3(o: any) { let g = o.k; g() }
export action reachDyn(o: any, key: string) { o[key]() }
export action reachAll(o: any) { o() }
export action hand(o: any) { invoke(o.k) }
export fn handF(o: any) => reachF(o.a)
export action relay(o: any, read: () => number) { o.send(read) }
export action relay2(o: any, read: () => number) { let s = o.ch.send; s(read) }
export action relayDyn(o: any, key: string, read: () => number) { o[key](read) }
`;
const names = ["count", "bump", "kept", "register", "invoke", "reach", "reachF", "reach2", "reach3", "reachDyn", "reachAll", "hand", "handF", "relay", "relay2", "relayDyn"];
const loop = s => `source flag := true\neffect (count) { if ($0 < 4) { ${s} } }\n<p>{count}</p>`;
const region = s => `source show := true\nsource answer := 0\nsource flag := true\n<div>{if show { source n := 7\n<button onClick={() => { ${s} }}>keep</button> }}<button onClick={() => { show := false }}>close</button><button onClick={() => { answer := kept[0]() }}>read</button><b>{answer}</b></div>`;
const W = ["EFFECT_WRITES_OWN_SOURCE"], K = ["REGION_ESCAPE"];
const out = [];
const add = (id, body, want) => out.push({ id, leaf, body, want, names });
const pairs = [
  // [unsafe, safe] — C-3: the field the callee calls writes what the effect reads
  ["reach({ k: bump, o: () => 0 })", "reach({ k: () => 0, o: bump })"],
  ["reachF({ k: bump, o: () => 0 })", "reachF({ k: () => 0, o: bump })"],
  ["reach2({ a: { b: bump }, c: () => 0 })", "reach2({ a: { b: () => 0, c: bump }, c: bump })"],
  ["reach3({ k: bump, o: () => 0 })", "reach3({ k: () => 0, o: bump })"],
  ["hand({ k: bump, o: () => 0 })", "hand({ k: () => 0, o: bump })"],
  ["handF({ a: { k: bump }, o: bump })", "handF({ a: { k: () => 0, o: bump }, o: bump })"],
  ["let r = { k: bump, o: () => 0 }; reach(r)", "let r = { k: () => 0, o: bump }; reach(r)"],
  ["let r = { k: bump }; let q = r; reach(q)", "let r = { k: () => 0, o: bump }; let q = r; reach(q)"],
  ["reach($0 > 1 ? { k: bump } : { k: () => 0 })", "reach($0 > 1 ? { k: () => 0, o: bump } : { k: () => 0 })"],
  ["reach({ ...{ k: bump }, o: () => 0 })", "reach({ ...{ o: bump }, k: () => 0 })"],
];
for (const [u, s] of pairs) { add("unsafe " + u, loop(u), W); add("safe " + s, loop(s), []); }
// sound on what cannot be narrowed: a dynamic key, the whole record called, a record of unknown fields
for (const s of ["reachDyn({ k: () => 0, o: bump }, \"k\")", "reachAll(bump)"]) add("unsafe (whole) " + s, loop(s), W);
// O-4b: the field the relay calls keeps its argument
const rpairs = [
  ["relay({ send: register, o: invoke }, () => n)", "relay({ send: invoke, o: register }, () => n)"],
  ["relay2({ ch: { send: register }, o: invoke }, () => n)", "relay2({ ch: { send: invoke, o: register }, o: register }, () => n)"],
  ["let r = { send: register, o: invoke }; relay(r, () => n)", "let r = { send: invoke, o: register }; relay(r, () => n)"],
];
for (const [u, s] of rpairs) { add("unsafe " + u, region(u), K); add("safe " + s, region(s), []); }
add("unsafe (whole) relayDyn({ send: invoke, o: register }, \"send\", () => n)", region("relayDyn({ send: invoke, o: register }, \"send\", () => n)"), K);
// local receivers, no callee in between
add("unsafe let o = { send: register, x: invoke }; o.send(() => n)", region("let o = { send: register, x: invoke }; o.send(() => n)"), K);
add("safe let o = { send: invoke, x: register }; o.send(() => n)", region("let o = { send: invoke, x: register }; o.send(() => n)"), []);
add("unsafe let o = { k: bump, x: () => 0 }; o.k()", loop("let o = { k: bump, x: () => 0 }; o.k()"), W);
add("safe let o = { k: () => 0, x: bump }; o.k()", loop("let o = { k: () => 0, x: bump }; o.k()"), []);
export default out;
