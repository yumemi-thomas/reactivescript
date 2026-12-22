// smoke: known rows from the evidence
const lib = `export source count := 0
export action bump() { count := count + 1 }
export action ignore(f: () => void) { }
export action invoke(f: () => void) { f() }
export action hof(o: any, f: any) { o(f) }
`;
const names = ["count", "bump", "ignore", "invoke", "hof"];
const W = ["EFFECT_WRITES_OWN_SOURCE"];
const loop = s => `effect (count) { if ($0 < 4) { ${s} } }\n<p>{count}</p>`;
export default [
  { id: "smoke unsafe hof(invoke,bump)", lib, names, body: loop("hof(invoke, bump)"), want: W },
  { id: "smoke safe hof(ignore,bump)", lib, names, body: loop("hof(ignore, bump)"), want: [] },
];
