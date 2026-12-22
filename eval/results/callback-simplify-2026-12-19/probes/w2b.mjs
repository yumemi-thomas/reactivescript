const lib = `import { later } from "./host.js"
export source count := 0
export source slot := () => 0
export source box := { k: () => 0 }
export action bump() { count := count + 1 }
export action ignore(f: () => void) { }
export action invoke(f: () => void) { f() }
export action hof(o: any, f: any) { o(f) }
export action stash(g: any) { slot := () => g }
export action stashBox(g: any) { box := { k: g } }
export action run() { slot() }
export action viaClos(f: any) { let r = () => f(); r() }
export action viaClos2(f: any) { let r = () => invoke(f); r() }
export action viaClos3(f: any) { let r = () => { f() }; r() }
export action viaChoice(f: any, c: boolean) { (c ? f : ignore)() }
export action viaChoiceLet(f: any, c: boolean) { let z = (c ? invoke : ignore)(f) }
export action viaChoiceName(f: any, c: boolean) { let g = c ? invoke : ignore; g(f) }
export action hofChoice(o: any, f: any, c: boolean) { (c ? o : ignore)(f) }
export action hofChoiceName(o: any, f: any, c: boolean) { let g = c ? o : ignore; g(f) }
export action hofClos(o: any, f: any) { let r = () => o(f); r() }
export action hofClosB(o: any, f: any) { let r = () => { o(f) }; r() }
export action hofIdx(o: any, f: any) { o(f)[0]() }
export action hofKey(o: any, f: any) { o(f).k() }
export action hofStore(o: any, f: any) { slot := () => o(f) }
`;
const names = ["count", "slot", "box", "bump", "ignore", "invoke", "hof", "stash", "stashBox", "run", "viaClos", "viaClos2", "viaClos3", "viaChoice", "viaChoiceLet", "viaChoiceName", "hofChoice", "hofChoiceName", "hofClos", "hofClosB", "hofIdx", "hofKey", "hofStore"];
const files = { "host.js": "export const later = f => setTimeout(f)\n", "host.d.rx": "export fn later(f: handler () => void): void\n" };
const W = ["EFFECT_WRITES_OWN_SOURCE"];
const loop = (s, deps = "count") => `effect (${deps}) { if ($0 < 4) { ${s} } }\n<p>{count}</p>`;
const rows = [
  ["B1 unsafe viaClos(bump)", "viaClos(bump)", W],
  ["B2 unsafe viaClos2(bump)", "viaClos2(bump)", W],
  ["B3 unsafe viaClos3(bump)", "viaClos3(bump)", W],
  ["B4 unsafe viaChoice(bump, true)", "viaChoice(bump, true)", W],
  ["B5 unsafe viaChoiceLet(bump, true)", "viaChoiceLet(bump, true)", W],
  ["B6 unsafe viaChoiceName(bump, true)", "viaChoiceName(bump, true)", W],
  ["B7 unsafe hofChoice(invoke, bump, true)", "hofChoice(invoke, bump, true)", W],
  ["B8 unsafe hofChoiceName(invoke, bump, true)", "hofChoiceName(invoke, bump, true)", W],
  ["B9 unsafe hofClos(invoke, bump)", "hofClos(invoke, bump)", W],
  ["B10 unsafe hofClosB(invoke, bump)", "hofClosB(invoke, bump)", W],
  ["B11 unsafe local closure rest", "let h = (a, ...gs) => gs[1](); h(0, 1, bump)", W],
  ["B13 unsafe hof(rest closure)", "hof((...gs) => gs[0](), bump)", W],
  ["B14 unsafe hofIdx(g => [g], bump)", "hofIdx((g) => [g], bump)", W],
  ["B15 unsafe hofKey(g => ({k: g}), bump)", "hofKey((g) => ({ k: g }), bump)", W],
  ["B16 safe hofKey(g => ({k: () => 0}), bump)", "hofKey((g) => ({ k: () => 0 }), bump)", []],
  // the given callable stores its argument where the same effect then calls it
  ["S1 unsafe hof(stash, bump) then the effect calls the source", "hof(stash, bump); $1()", W, "count, slot"],
  ["S2 unsafe stash(bump) directly then call", "stash(bump); $1()", W, "count, slot"],
  ["S3 unsafe hof(stash, bump) then run()", "hof(stash, bump); run()", W],
  ["S4 unsafe stash(bump); run()", "stash(bump); run()", W],
  ["S5 unsafe hof(stashBox, bump); $1.k()", "hof(stashBox, bump); $1.k()", W, "count, box"],
  ["S6 safe hof(stash, () => 0); $1()", "hof(stash, () => 0); $1()", [], "count, slot"],
  ["S7 unsafe hofStore(ident, bump) then call", "hofStore((g) => g, bump); $1()", W, "count, slot"],
];
export default rows.map(([id, s, want, deps]) => ({ id, lib, names, files, body: loop(s, deps), want }));
