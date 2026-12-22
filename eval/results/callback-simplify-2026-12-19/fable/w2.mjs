// Wave 2: passes / hands / may_call. Expectation from plain JS semantics: UNSAFE iff bump() runs synchronously in the effect.
const lib = `import { later } from "./host.js"
export source count := 0
export source other := 0
export action bump() { count := count + 1 }
export action poke() { other := other + 1 }
export action ignore(f: () => void) { }
export action invoke(f: () => void) { f() }
export action keep(f: () => void) { later(f) }
export action hof(o: any, f: any) { o(f) }
export action hofAns(o: any, f: any) { o(f)() }
export action hofLet(o: any, f: any) { let r = o(f); r() }
export action hofInv(o: any, f: any) { invoke(o(f)) }
export fn hofFn(o, f) => o(f)
export action hof3(o: any, f: any) { o(0, 1, f) }
export action hofRec(o: any, f: any) { o({ k: f }) }
export action hofArr(o: any, f: any) { o([f]) }
export action hofThunk(o: any, f: any) { o(() => f) }
export action hofAlias(o: any, f: any) { let p = o; p(f) }
export action hofChoice(o: any, f: any, c: boolean) { (c ? o : ignore)(f) }
export action hofList(o: any, f: any) { [o].forEach(x => x(f)) }
export action hofInner(o: any, f: any) { [1].forEach(() => o(f)) }
export action hofClos(o: any, f: any) { let run = () => o(f); run() }
export fn hofRet(o, f) => () => o(f)
export action hofSwap(o: any, f: any) { f(o) }
export action hofCurry(a: any, b: any, c: any) { a(b)(c) }
export action hofW(o: any) { o(bump) }
export action hofWAns(o: any) { o(bump)() }
export action hofWRec(o: any) { o({ k: bump }) }
export action hofWThunk(o: any) { o(() => bump) }
export action hofGiveInvoke(o: any) { o(invoke) }
export action hofGiveIgnore(o: any) { o(ignore) }
export fn mk() => (g) => g()
export fn mkIgnore() => (g) => 0
export fn ident(g) => g
`;
const names = ["count", "other", "bump", "poke", "ignore", "invoke", "keep", "hof", "hofAns", "hofLet", "hofInv", "hofFn", "hof3", "hofRec", "hofArr", "hofThunk", "hofAlias", "hofChoice", "hofList", "hofInner", "hofClos", "hofRet", "hofSwap", "hofCurry", "hofW", "hofWAns", "hofWRec", "hofWThunk", "hofGiveInvoke", "hofGiveIgnore", "mk", "mkIgnore", "ident"];
const files = { "host.js": "export const later = f => setTimeout(f)\n", "host.d.rx": "export fn later(f: handler () => void): void\n" };
const W = ["EFFECT_WRITES_OWN_SOURCE"];
const loop = s => `effect (count) { if ($0 < 4) { ${s} } }\n<p>{count}</p>`;
const rows = [
  // the callee calls the ANSWER of o(f): identity given for o hands f back
  ["A1 unsafe hofAns(identity, bump): o(f)() runs f", "hofAns((g) => g, bump)", W],
  ["A2 unsafe hofAns(thunk maker, bump)", "hofAns((g) => () => g(), bump)", W],
  ["A3 safe hofAns(const maker, bump)", "hofAns((g) => () => 0, bump)", []],
  ["A4 unsafe hofLet(identity, bump)", "hofLet((g) => g, bump)", W],
  ["A5 unsafe hofInv(identity, bump)", "hofInv((g) => g, bump)", W],
  ["A6 unsafe hofFn(identity, bump)() — the answer called by the caller", "let x = hofFn((g) => g, bump); x()", W],
  ["A7 unsafe hofFn(identity, bump)() inline", "hofFn((g) => g, bump)()", W],
  ["A8 safe hofFn(identity, bump) not called", "let x = hofFn((g) => g, bump)", []],
  ["A9 unsafe hofAns(ident fn, bump)", "hofAns(ident, bump)", W],
  ["A10 unsafe hofWAns(identity): o(bump)()", "hofWAns((g) => g)", W],
  ["A11 unsafe hofWAns(ident fn)", "hofWAns(ident)", W],
  ["A12 safe hofWAns(const maker)", "hofWAns((g) => () => 0)", []],
  ["A13 unsafe hofCurry(x => y => y(), 0, bump)", "hofCurry((x) => (y) => y(), 0, bump)", W],
  ["A14 safe hofCurry(x => y => 0, 0, bump)", "hofCurry((x) => (y) => 0, 0, bump)", []],
  ["A15 unsafe hofCurry(identity, invoke, bump): a(b)(c) = invoke(bump)", "hofCurry((x) => x, invoke, bump)", W],
  // positions
  ["P1 unsafe hof3 rest parameter", "hof3((a, ...gs) => gs[1](), bump)", W],
  ["P2 unsafe hof3 third parameter", "hof3((a, b, g) => g(), bump)", W],
  ["P3 safe hof3 first parameter called (it is 0)", "hof3((a, b, g) => b, bump)", []],
  ["P4 unsafe hof default parameter aliases the first", "hof((g, h = g) => h(), bump)", W],
  ["P5 unsafe hof rest", "hof((...gs) => gs[0](), bump)", W],
  ["P6 unsafe hof rest forEach", "hof((...gs) => gs.forEach(g => g()), bump)", W],
  // the parameter wrapped where handed
  ["R1 unsafe hofRec(r => r.k(), bump)", "hofRec((r) => r.k(), bump)", W],
  ["R2 unsafe hofArr(xs => xs[0](), bump)", "hofArr((xs) => xs[0](), bump)", W],
  ["R3 unsafe hofThunk(t => t()(), bump)", "hofThunk((t) => t()(), bump)", W],
  ["R4 unsafe hofWRec(r => r.k())", "hofWRec((r) => r.k())", W],
  ["R5 unsafe hofWThunk(t => t()())", "hofWThunk((t) => t()())", W],
  // callee reached another way
  ["C1 unsafe hofAlias(invoke, bump)", "hofAlias(invoke, bump)", W],
  ["C2 unsafe hofChoice(invoke, bump, true)", "hofChoice(invoke, bump, true)", W],
  ["C3 unsafe hofList(invoke, bump)", "hofList(invoke, bump)", W],
  ["C4 unsafe hofInner(invoke, bump)", "hofInner(invoke, bump)", W],
  ["C5 unsafe hofClos(invoke, bump)", "hofClos(invoke, bump)", W],
  ["C6 unsafe hofRet(invoke, bump)()", "hofRet(invoke, bump)()", W],
  ["C7 safe hofRet(invoke, bump) not called", "let x = hofRet(invoke, bump)", []],
  ["C8 unsafe hofSwap(invoke... f(o)): bump is the callee", "hofSwap(invoke, bump)", W],
  // what is given for o
  ["G1 unsafe hof(mk(), bump): a returned closure calls it", "hof(mk(), bump)", W],
  ["G2 unsafe hof(let of mk())", "let o = mk(); hof(o, bump)", W],
  ["G3 unsafe hof(record field invoke)", "let r = { k: invoke }; hof(r.k, bump)", W],
  ["G4 unsafe hof(list item)", "hof([ignore, invoke][1], bump)", W],
  ["G5 unsafe hof(closure → invoke(g))", "hof((g) => invoke(g), bump)", W],
  ["G6 unsafe hof(closure aliasing)", "hof((g) => { let h = g; h() }, bump)", W],
  ["G7 unsafe hof(closure list forEach)", "hof((g) => [g].forEach(x => x()), bump)", W],
  ["G8 unsafe hof(closure .call)", "hof((g) => g.call(null), bump)", W],
  ["G9 unsafe hof(closure optional call)", "hof((g) => g?.(), bump)", W],
  ["G10 unsafe hof(closure → hof(invoke, g))", "hof((g) => hof(invoke, g), bump)", W],
  ["G11 safe hof(closure → hof(ignore, g))", "hof((g) => hof(ignore, g), bump)", []],
  ["G12 unsafe hof(ident(invoke), bump)", "hof(ident(invoke), bump)", W],
  ["G13 unsafe hof.call(null, invoke, bump)", "hof.call(null, invoke, bump)", W],
  ["G14 unsafe hof.bind(null, invoke)(bump)", "let b = hof.bind(null, invoke); b(bump)", W],
  ["G15 unsafe hof(invoke ?? ignore, bump)", "hof(invoke ?? ignore, bump)", W],
  ["G16 unsafe nested choice", "let a = $0 > 2 ? ignore : keep; let b = $0 > 1 ? a : invoke; hof(b, bump)", W],
  ["G17 unsafe (0, invoke) comma", "hof((0, invoke), bump)", W],
  ["G18 unsafe hof(closure → Promise? no: sync array map)", "hof((g) => [1].map(() => g()), bump)", W],
  // hands meeting hands
  ["H1 unsafe hofGiveInvoke(g => g(bump))", "hofGiveInvoke((g) => g(bump))", W],
  ["H2 safe hofGiveIgnore(g => g(bump))", "hofGiveIgnore((g) => g(bump))", []],
  ["H3 safe hofW((g) => keep(g))", "hofW((g) => keep(g))", []],
  ["H4 unsafe hofW((g) => hof(invoke, g))", "hofW((g) => hof(invoke, g))", W],
  ["H5 safe hofW((g) => hof(ignore, g))", "hofW((g) => hof(ignore, g))", []],
  ["H6 unsafe hofW(ident(invoke))", "hofW(ident(invoke))", W],
  ["H7 unsafe hofW(mk())", "hofW(mk())", W],
  ["H8 safe hofW(mkIgnore())", "hofW(mkIgnore())", []],
  ["H9 safe hof(mkIgnore(), bump)", "hof(mkIgnore(), bump)", []],
];
export default rows.map(([id, s, want]) => ({ id, lib, names, files, body: loop(s), want }));
