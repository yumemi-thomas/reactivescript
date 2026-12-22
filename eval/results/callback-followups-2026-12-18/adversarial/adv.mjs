// item 2 adversarial controls: the narrowing must never drop what is called
const leaf = `export source count := 0
export action bump() { count := count + 1 }
export source kept: (() => number)[] := []
export action register(read: () => number) { kept := [...kept, read] }
export action invoke(f: () => void) { f() }
export action reach(o: any) { o.k() }
export action reachAll(o: any) { o() }
export action wrapped(o: any) { let p = { inner: o }; p.inner.k() }
export action via(o: any) { reachAll(o.k) }
export action got(o: any) { let g = o.get(); g() }
export action nested(o: any) { let c = o.a; let d = c.b; d.k() }
export action lit(o: any) { o["k"]() }
export action deep(o: any) { o.a.b.c.d.e.f.g.h.i.j() }
export action twice(o: any) { reach(o.a); reach(o.b) }
export fn pick(o: any) => o.k
export action viaPick(o: any) { pick(o)() }
export action relay(o: any, read: () => number) { o.send(read) }
export action relayVia(o: any, read: () => number) { relay(o.inner, read) }
export action relayGot(o: any, read: () => number) { let s = o.get(); s(read) }
`;
const names = ["count", "bump", "kept", "register", "invoke", "reach", "reachAll", "wrapped", "via", "got", "nested", "lit", "deep", "twice", "pick", "viaPick", "relay", "relayVia", "relayGot"];
const loop = (s, pre = "", post = "") => `${pre}effect (count) { if ($0 < 4) { ${s} } }\n<p>{count}</p>${post}`;
const region = s => `source show := true\nsource answer := 0\n<div>{if show { source n := 7\n<button onClick={() => { ${s} }}>keep</button> }}<button onClick={() => { show := false }}>close</button><button onClick={() => { answer := kept[0]() }}>read</button><b>{answer}</b></div>`;
const loopIn = (x, s, pre = "", post = "") => `${pre}effect (count, ${x}) { if ($0 < 4) { ${s} } }\n<p>{count}</p>${post}`;
const W = ["EFFECT_WRITES_OWN_SOURCE"], K = ["REGION_ESCAPE"];
const out = [];
const add = (id, body, want) => out.push({ id, leaf, body, want, names });
// unsafe: each must stay refused
add("wrapped p.inner.k", loop("wrapped({ k: bump })"), W);
add("via reachAll(o.k)", loop("via({ k: bump, o: () => 0 })"), W);
add("got o.get()()", loop("got({ get: () => bump })"), W);
add("nested let c = o.a; d.k", loop("nested({ a: { b: { k: bump } } })"), W);
add("lit o[\"k\"]", loop("lit({ k: bump })"), W);
add("deep 10 fields", loop("deep({ a: { b: { c: { d: { e: { f: { g: { h: { i: { j: bump } } } } } } } } } })"), W);
add("twice b", loop("twice({ a: { k: () => 0 }, b: { k: bump } })"), W);
add("viaPick pick(o)()", loop("viaPick({ k: bump })"), W);
add("list item", loop("reach([{ k: bump }][0])"), W);
add("field of a call", loop("reach(mk())", "fn mk() => { k: bump }\n"), W);
add("field of an arg record", loop("reach({ k: () => bump() })"), W);
add("relayVia o.inner.send", region("relayVia({ inner: { send: register } }, () => n)"), K);
add("relayGot o.get()", region("relayGot({ get: () => register }, () => n)"), K);
// safe controls (narrowing should accept)
add("safe twice", loop("twice({ a: { k: () => 0 }, b: { k: () => 0 }, c: bump })"), []);
add("safe deep", loop("deep({ a: { b: { c: { d: { e: { f: { g: { h: { i: { j: () => 0 } } } } } } } } }, z: bump })"), []);
export default out;
