// Item 2 (2026-12-18, follow-ups 2): an action that answers a callback taken from part of its parameter, and the caller
// that calls or hands on what it answers. Paired unsafe (refused) and safe (accepted) rows, locally and through a
// two-module barrel (the action's signature).
const leaf = `export source count := 0
export action bump() { count := count + 1 }
export fn defer(f: () => void) => () => f()
export action pick(o: any) { return o.k }
export action pickW(o: any) { return { cb: o.k } }
export action alias(o: any) { let g = o.k; return g }
export action wrapA(f: () => void) { return () => f() }
export action viaFn(o: any) { return defer(o.k) }
export action twice(o: any) { return pick(o) }
export action either(o: any, flag: boolean) { if (flag) { return o.a } return o.b }
export action runP(o: any) { let c = await pick(o); c() }
export action invoke(f: () => number) { f() }
export source kept: (() => number)[] := []
export action register(read: () => number) { kept := [...kept, read] }
export action keeper(o: any) { return o.reg }
`;
const names = ["count", "bump", "defer", "pick", "pickW", "alias", "wrapA", "viaFn", "twice", "either", "runP", "invoke", "kept", "register", "keeper"];
const W = ["EFFECT_WRITES_OWN_SOURCE"], K = ["REGION_ESCAPE"];
const loop = s => `effect (count) { if ($0 < 4) { ${s} } }\n<p>{count}</p>`;
const region = s => `source show := true\nsource answer := 0\n<div>{if show { source n := 7\n<button onClick={() => { ${s} }}>keep</button> }}<button onClick={() => { show := false }}>close</button><button onClick={() => { answer := kept[0]() }}>read</button><b>{answer}</b></div>`;
const out = [];
const add = (id, body, want) => out.push({ id, leaf, body, want, names });
const pairs = [
  ["pick({ k: bump, o: () => 0 })()", "pick({ k: () => 0, o: bump })()"],
  ["pickW({ k: bump }).cb()", "pickW({ k: () => 0, o: bump }).cb()"],
  ["alias({ k: bump })()", "alias({ k: () => 0, o: bump })()"],
  ["let c = pick({ k: bump }); c()", "let c = pick({ k: () => 0, o: bump }); c()"],
  ["let c = pick({ k: bump }); let d = c; d()", "let c = pick({ k: () => 0, o: bump }); let d = c; d()"],
  ["wrapA(bump)()", "wrapA(() => 0)()"],
  ["viaFn({ k: bump })()", "viaFn({ k: () => 0, o: bump })()"],
  ["twice({ k: bump })()", "twice({ k: () => 0, o: bump })()"],
  ["either({ a: bump, b: () => 0 }, true)()", "either({ a: () => 0, b: () => 0, c: bump }, true)()"],
  ["invoke(pick({ k: bump }))", "invoke(pick({ k: () => 0, o: bump }))"],
  ["runP({ k: bump })", "runP({ k: () => 0, o: bump })"],
];
for (const [u, s] of pairs) { add("unsafe " + u, loop(u), W); add("safe " + s, loop(s), []); }
add("safe pick({ k: bump }) not called", loop("let c = pick({ k: bump })"), []);
// O-4b: the callback answered keeps what it is given
add("unsafe keeper({ reg: register })(() => n)", region("keeper({ reg: register, o: invoke })(() => n)"), K);
add("safe keeper({ reg: invoke })(() => n)", region("keeper({ reg: invoke, o: register })(() => n)"), []);
add("unsafe let r = keeper({ reg: register }); r(() => n)", region("let r = keeper({ reg: register }); r(() => n)"), K);
export default out;
