// Item 2 (2026-12-18, follow-ups 3): a callable that calls its parameter with a function of its own (`hofW(o) { o(bump) }`).
// Before, a callee given as an argument was followed only for the arguments of the call site, so what the callable hands its
// parameter was lost: `hofW(invoke)` and `[invoke].forEach(f => f(bump))` wrote `count` in its own effect unseen (C-3), and
// a `let`-bound block closure, inlined into its caller's run, was never followed with what its call gives. Now a callable
// carries `hands([at, p, writes])`, kept in signatures, and a call fires each hand whose callee may call position `p`.
// Every "unsafe" row was missed before; every "safe" row is its pair and is accepted before and after ("refused,
// conservatively" rows are refused; the baseline accepted them only because it missed the hand).
const leaf = `import { later } from "./host.js"
export source count := 0
export source other := 0
export action bump() { count := count + 1 }
export action poke() { other := other + 1 }
export action ignore(f: () => void) { }
export action invoke(f: () => void) { f() }
export action keep(f: () => void) { later(f) }
export action hofW(o: any) { o(bump) }
export action hofP(o: any) { o(poke) }
export action hofField(o: any) { o.k(bump) }
export action hofSecond(o: any) { o(0, bump) }
export action hofChain(o: any) { hofW(o) }
export action hofNest(o: any) { o(() => { bump() }) }
export fn hofWF(o) => o(bump)
export fn give() => (o) => o(bump)
export fn applyR(f) => f((g) => g())
export fn wrapK(g) => ({ k: g })
export fn giveP(o) => () => o(bump)
export action innerW(o: any) { [1].forEach(() => o(bump)) }
export action hofX(o: any, r: any) { o(() => r()) }
export action hofXB(o: any, r: any) { o(() => { r() }) }
`;
const names = ["count", "other", "bump", "poke", "ignore", "invoke", "keep", "hofW", "hofP", "hofField", "hofSecond", "hofChain", "hofNest", "hofWF", "give", "applyR", "wrapK", "giveP", "innerW", "hofX", "hofXB"];
const files = { "host.js": "export const later = f => setTimeout(f)\n", "host.d.rx": "export fn later(f: handler () => void): void\n" };
const W = ["EFFECT_WRITES_OWN_SOURCE"];
const loop = s => `effect (count) { if ($0 < 4) { ${s} } }\n<p>{count}</p>`;
const rows = [
  ["unsafe action hofW(invoke)", "hofW(invoke)", W], ["safe action hofW(ignore)", "hofW(ignore)", []],
  ["safe action hofW(keep): a handler later", "hofW(keep)", []],
  ["unsafe action hofW(a closure calling it)", "hofW((g) => g())", W], ["safe action hofW(a closure ignoring it)", "hofW((g) => 0)", []],
  ["unsafe action hofW(a JS function)", "hofW(later)", W],
  ["safe action hofP(invoke): hands a writer of another source", "hofP(invoke)", []],
  ["unsafe fn hofWF(invoke)", "let x = hofWF(invoke)", W], ["safe fn hofWF(ignore)", "let x = hofWF(ignore)", []],
  ["unsafe hofField({ k: invoke }): a hand at a path", "hofField({ k: invoke })", W],
  ["safe hofField({ k: ignore }): the record written there", "hofField({ k: ignore })", []],
  ["unsafe hofField({ k: a choice of ignore or invoke })", "hofField({ k: $0 > 1 ? ignore : invoke })", W],
  ["unsafe hofField({ k: ignore, ...{ k: invoke } })", "hofField({ k: ignore, ...{ k: invoke } })", W],
  ["safe hofField(a let of a record)", "let r = { k: ignore }; hofField(r)", []],
  ["unsafe hofField(a let of a record)", "let r = { k: invoke }; hofField(r)", W],
  ["unsafe hofField(a record from a fn)", "hofField(wrapK(invoke))", W],
  ["unsafe hofSecond: a hand at position 1", "hofSecond((a, f) => f())", W],
  ["safe hofSecond: position 1 not called", "hofSecond((a, f) => a)", []],
  ["unsafe hofChain(invoke): a hand through a forwarding action", "hofChain(invoke)", W],
  ["unsafe hofNest(invoke): a hand of a closure that writes", "hofNest(invoke)", W],
  ["safe hofNest(ignore)", "hofNest(ignore)", []],
  ["unsafe a returned closure's hand", "let h = give(); h(invoke)", W],
  ["unsafe forEach [invoke] block", "[invoke].forEach(f => { f(bump) })", W], ["safe forEach [ignore] block", "[ignore].forEach(f => { f(bump) })", []],
  ["unsafe forEach [invoke] expr", "[invoke].forEach(f => f(bump))", W], ["safe forEach [ignore] expr", "[ignore].forEach(f => f(bump))", []],
  ["unsafe let block g(invoke)", "let g = (o) => { o(bump) }; g(invoke)", W], ["safe let block g(ignore)", "let g = (o) => { o(bump) }; g(ignore)", []],
  ["unsafe let expr g(invoke)", "let g = (o) => o(bump); g(invoke)", W], ["safe let expr g(ignore)", "let g = (o) => o(bump); g(ignore)", []],
  ["unsafe let block h(bump) calls f", "let h = (f) => { f() }; h(bump)", W], ["safe let block h(() => 0)", "let h = (f) => { f() }; h(() => 0)", []],
  ["unsafe let block forward h(invoke, bump)", "let h = (o, f) => { o(f) }; h(invoke, bump)", W],
  ["safe let block forward h(ignore, bump)", "let h = (o, f) => { o(f) }; h(ignore, bump)", []],
  ["unsafe a choice of ignore or invoke", "hofW($0 > 1 ? ignore : invoke)", W],
  // a function called with what is not seen where it is called runs every function it hands (here applyR's `(g) => g()`)
  ["unsafe applyR(hofW): hofW called with a function unseen", "let x = applyR(hofW)", W],
  ["safe applyR(ignore)", "let x = applyR(ignore)", []],
  // a returned closure that calls its maker's parameter with a function: the call's answer runs what that parameter calls
  ["unsafe giveP(invoke), its answer called", "let h = giveP(invoke); h()", W],
  ["safe giveP(ignore), its answer called", "let h = giveP(ignore); h()", []],
  ["safe giveP(invoke), its answer not called", "let h = giveP(invoke)", []],
  // a hand inside a closure the callable calls
  ["unsafe innerW(invoke)", "innerW(invoke)", W], ["safe innerW(ignore)", "innerW(ignore)", []],
  // a closure handed to a parameter callee, calling another parameter: that one is called (it was not entered)
  ["unsafe hofX(invoke, bump)", "hofX(invoke, bump)", W], ["unsafe hofXB(invoke, bump)", "hofXB(invoke, bump)", W],
  ["refused, conservatively: hofX(ignore, bump)", "hofX(ignore, bump)", W],
];
export default rows.map(([id, s, want]) => ({ id, leaf, body: loop(s), want, names, files }));
