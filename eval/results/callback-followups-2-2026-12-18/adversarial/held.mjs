// Item 1 (2026-12-18, follow-ups 2): a source that holds a callable later called or handed on. Paired unsafe (refused)
// and safe (accepted) rows; every unsafe row was accepted by both checkers before (see ../before/).
const leaf = `export source count := 0
export action bump() { count := count + 1 }
export action reach(o: any) { o.k() }
export action reachAll(o: any) { o() }
export source kept: (() => number)[] := []
export action register(read: () => number) { kept := [...kept, read] }
export action invoke(f: () => number) { f() }
`;
const names = ["count", "bump", "reach", "reachAll", "kept", "register", "invoke"];
const W = ["EFFECT_WRITES_OWN_SOURCE"], K = ["REGION_ESCAPE"];
const out = [];
const add = (id, body, want, more = {}) => out.push({ id, leaf, body, want, names, ...more });
// decls, the effect's statement, the button's write
const fx = (decls, call, write, inputs = "count, f") => `${decls}\neffect (${inputs}) { if ($0 < 4) { ${call} } }\n<p>{count}</p><button onClick={() => { ${write} }}>swap</button>`;
const pairs = [
  // [label, decls, call, unsafe write, safe write]
  ["updater answers bump", "source f := () => 0", "$1()", "f := () => bump", "f := () => () => 1"],
  ["record written", "source f := { k: () => 0 }", "$1.k()", "f := { k: bump }", "f := { k: () => 1, o: bump }"],
  ["field updater", "source f := { k: () => 0 }", "$1.k()", "f.k := () => bump", "f.k := () => () => 1"],
  ["record via reach", "source f := { k: () => 0 }", "reach($1)", "f := { k: bump }", "f := { k: () => 1, o: bump }"],
  ["whole via reachAll", "source f := () => 0", "reachAll($1)", "f := () => bump", "f := () => () => 1"],
  ["alias in the effect", "source f := () => 0", "let g = $1; g()", "f := () => bump", "f := () => () => 1"],
  ["selection", "source f := () => 0", "($0 > 1 ? $1 : () => 0)()", "f := () => bump", "f := () => () => 1"],
  ["local action calls it", "source f := () => 0\naction call(h: any) { h() }", "call($1)", "f := () => bump", "f := () => () => 1"],
  ["written by a local action", "source f := () => 0\naction set(h: any) { f := () => h }", "$1()", "set(bump)", "set(() => 1)"],
  ["written by a named closure", "source f := () => 0", "$1()", "let set = (h: any) => { f := () => h }; set(bump)", "let set = (h: any) => { f := () => h }; set(() => 1)"],
  ["written through a let", "source f := () => 0", "$1()", "let h = bump; f := () => h", "let h = () => 1; f := () => h"],
  ["two writes, one unsafe", "source f := () => 0", "$1()", "f := () => () => 1; f := () => bump", "f := () => () => 1; f := () => () => 2"],
];
for (const [label, decls, call, u, s] of pairs) {
  add("unsafe " + label, fx(decls, call, u), W);
  add("safe " + label, fx(decls, call, s), []);
}
// a parameter of a closure bound to no name: what its call passes beside it, and what that holds (MO-10k, by mention)
add("unsafe written by an unnamed closure", fx("source f := () => 0", "$1()", "[bump].forEach(h => { f := () => h })"), W);
add("safe written by an unnamed closure, data", fx("source f := () => 0", "$1()", "[1].forEach(h => { f := () => () => h })"), []);
add("unsafe unnamed closure, record item", fx("source f := { k: () => 0 }", "$1.k()", "[{ k: bump }].forEach(r => { f := r })"), W);
add("safe a ref callback (the element)", `source el: HTMLElement | null := null\neffect (count, el) { if ($0 < 4) { $1?.remove() } }\n<p ref={e => { el := e }}>{count}</p>`, []);
// a parameter of another callable than the one the part is written in: what it may be given, by its declared type
add("unsafe outer action's parameter (any)", fx("source f := () => 0\naction outer(h: any) { let set = (x: number) => { f := () => h }; set(1) }", "$1()", "outer(bump)"), W);
add("safe outer action's parameter (data)", fx("source f := () => 0\naction outer(h: number) { let set = (x: number) => { f := () => () => h + x }; set(1) }", "$1()", "outer(1)"), []);
// read through an equation
add("unsafe equation alias", fx("source f := () => 0\ng = f", "$1()", "f := () => bump", "count, g"), W);
add("safe equation alias", fx("source f := () => 0\ng = f", "$1()", "f := () => () => 1", "count, g"), []);
// a first value that calls bump: the initializer is held as it is (E-4)
add("unsafe first value", `source f := bump\neffect (count, f) { if ($0 < 4) { $1() } }\n<p>{count}</p>`, W);
add("safe first value", `source f := () => 0\neffect (count, f) { if ($0 < 4) { $1() } }\n<p>{count}</p>`, []);
// given from elsewhere: an exported action of the main module writes a parameter into the source, so it may hold anything
const given = (t) => `source f := () => 0\nexport action install(h: ${t}) { f := () => h }`;
add("unsafe given from elsewhere (opaque)", `effect (count, f) { if ($0 < 4) { $1() } }\n<p>{count}</p>`, W, { top: given("any") });
add("safe given from elsewhere, data", `effect (count, f) { if ($0 < 4) { $1() } }\n<p>{count}</p>`, [], { top: given("number") });
// deferred, the call in a handler the effect makes: not a call of the apply
add("safe deferred (made, not called)", fx("source f := () => 0", "let later = () => $1()", "f := () => bump"), []);
// the effect does not read what bump writes
add("safe effect not reading count", `source other := 0\nsource f := () => 0\neffect (other, f) { if ($0 < 4) { $1() } }\n<p>{other}</p><button onClick={() => { f := () => bump }}>swap</button>`, []);
// O-4b: a source that holds a keeper, called with a closure of a nested region
const region = (decls, write, call) => `${decls}\nsource show := true\n<div>{if show { source n := 7\n<button onClick={() => { ${call} }}>keep</button> }}<button onClick={() => { ${write} }}>swap</button><button onClick={() => { show := false }}>close</button></div>`;
add("unsafe source holds a keeper", region("source g := { send: invoke }", "g := { send: register }", "g.send(() => n)"), K);
add("safe source holds no keeper", region("source g := { send: invoke }", "g := { send: invoke, o: register }", "g.send(() => n)"), []);
add("unsafe source holds a keeper (whole)", region("source g := invoke", "g := () => register", "g(() => n)"), K);
add("safe source holds no keeper (whole)", region("source g := invoke", "g := () => invoke", "g(() => n)"), []);
export default out;
