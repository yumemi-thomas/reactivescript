const lib = `export fn mk() {
  source c := 0
  action b() { c := c + 1 }
  action h(o: any) { o(b) }
  action fwd(o: any, f: any) { o(f) }
  { c, b, h, fwd }
}
export action invoke(f: any) { f() }
export action ignore(f: any) { }
`;
const names = ["mk", "invoke", "ignore"];
const W = ["EFFECT_WRITES_OWN_SOURCE"];
const body = (s, pre = "m = mk()") => `${pre}\neffect (m.c) { if ($0 < 4) { ${s} } }\n<p>{m.c}</p>`;
const rows = [
  ["I1 control unsafe invoke(m.b)", body("invoke(m.b)"), W],
  ["I2 unsafe m.h(invoke): an instance's hand writes the instance's source", body("m.h(invoke)"), W],
  ["I3 safe m.h(ignore)", body("m.h(ignore)"), []],
  ["I4 unsafe m.fwd(invoke, m.b)", body("m.fwd(invoke, m.b)"), W],
  ["I5 safe m.fwd(ignore, m.b)", body("m.fwd(ignore, m.b)"), []],
  ["I6 unsafe destructured", `{ c, h } = mk()\neffect (c) { if ($0 < 4) { h(invoke) } }\n<p>{c}</p>`, W],
  ["I7 other instance (safe in fact; refusal is conservative)", body("m2.h(invoke)", "m = mk()\nm2 = mk()"), []],
  ["I8 unsafe let alias of the instance action", body("let hh = m.h; hh(invoke)"), W],
  ["I9 unsafe hand through a list of instance actions", body("[m.h].forEach(x => { x(invoke) })"), W],
];
export default rows.map(([id, b, want]) => ({ id, lib, names, body: b, want }));
