const lib = `export fn mk() {
  source c := 0
  action b() { c := c + 1 }
  { c, b }
}
export action invoke(f: any) { f() }
`;
const W = ["EFFECT_WRITES_OWN_SOURCE"];
export default [
  { id: "I0 direct m.b() in effect (m.c)", lib, names: ["mk", "invoke"], body: "m = mk()\neffect (m.c) { if ($0 < 4) { m.b() } }\n<p>{m.c}</p>", want: W },
  { id: "I0b invoke(m.b)", lib, names: ["mk", "invoke"], body: "m = mk()\neffect (m.c) { if ($0 < 4) { invoke(m.b) } }\n<p>{m.c}</p>", want: W },
];
