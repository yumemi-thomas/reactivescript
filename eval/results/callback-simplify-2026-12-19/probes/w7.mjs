// C-3 on the parts of an instance: which instance, which source, through what
const lib = `export fn mk() {
  source c := 0
  source log := []
  action b() { c := c + 1 }
  action note() { log := [...log, 1] }
  double = c * 2
  { c, log, b, note, double, twice: c + c, get: () => c, nested: { c, b } }
}
export fn outer() {
  inner = mk()
  { inner, v: inner.c }
}
export fn plain() {
  source n := 0
  action set(v: number) { n := v }
  { n, set }
}
export fn bare() {
  source n := 0
  n
}
export action invoke(f: any) { f() }
export fn same(x: any) { x }
`;
const names = ["mk", "outer", "plain", "bare", "invoke", "same"], W = ["EFFECT_WRITES_OWN_SOURCE"];
const e = (reads, does, pre = "m = mk()") => `${pre}\neffect (${reads}) { if ($0 < 4) { ${does} } }\n<p>{${reads}}</p>`;
const two = "m = mk()\nm2 = mk()";
const rows = [
  ["J1 unsafe derived field", e("m.double", "m.b()"), W],
  ["J2 unsafe inline computed field", e("m.twice", "m.b()"), W],
  ["J3 unsafe accessor", e("m.get()", "m.b()"), W],
  ["J4 unsafe nested record", e("m.nested.c", "m.nested.b()"), W],
  ["J5 unsafe equation over it", e("shown", "m.b()", "m = mk()\nshown = m.c + 1"), W],
  ["J6 unsafe aliased instance", e("k.c", "m.b()", "m = mk()\nk = m"), W],
  ["J7 unsafe destructured both", e("c", "b()", "{ c, b } = mk()"), W],
  ["J8 unsafe closure calling it", e("m.c", "let r = () => m.b(); r()"), W],
  ["J9 unsafe component action calling it", `m = mk()\naction go() { m.b() }\neffect (m.c) { if ($0 < 4) { go() } }\n<p>{m.c}</p>`, W],
  ["J10 unsafe nested factory", e("o.inner.c", "o.inner.b()", "o = outer()"), W],
  ["J11 unsafe nested factory's derived", e("o.v", "o.inner.b()", "o = outer()"), W],
  ["J12 unsafe setter closure", e("p.n", "p.set($0 + 1)", "p = plain()"), W],
  ["J13 unsafe spread into a record", e("k.c", "m.b()", "m = mk()\nk = { ...m }"), W],
  ["J14 unsafe cleanup", `m = mk()\neffect (m.c) { return () => { m.b() } }\n<p>{m.c}</p>`, W],
  ["J15 unsafe through a helper", e("same(m).c", "m.b()"), W],
  ["S1 safe another source of it", e("m.c", "m.note()"), []],
  ["S2 safe another instance", e("m.c", "m2.b()", two), []],
  ["S3 safe another instance, closure", e("m.c", "let r = () => m2.b(); r()", two), []],
  ["S4 safe another instance, action", `${two}\naction go() { m2.b() }\neffect (m.c) { if ($0 < 4) { go() } }\n<p>{m.c}</p>`, []],
  ["S5 safe stored for later", e("m.c", "onFlush(() => 0)"), []],
  ["S6 safe another factory", e("m.c", "p.set(1)", "m = mk()\np = plain()"), []],
  ["S7 safe the event handler writes", `m = mk()\neffect (m.c) { let x = $0 }\n<button onClick={m.b}>{m.c}</button>`, []],
  ["S8 safe another instance, invoke", e("m.double", "invoke(m2.b)", two), []],
  ["S9 safe another instance's cleanup", `${two}\neffect (m.c) { return () => { m2.b() } }\n<p>{m.c}</p>`, []],
];
export default rows.map(([id, body, want]) => ({ id, lib, names, body, want }));
