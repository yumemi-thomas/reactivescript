// Item 2 (2026-12-18, follow-ups 3): a parameter handed whole to another parameter as the callee (`hof(o, f) { o(f) }`).
// Before, `f` counted as called whatever `o` was given (02 C-3's coarse rule; the earlier round's conservative.mjs). Now
// the callee's `passes([[0,0,1]])` says so, and a call reads what it gives `o`: a closure, action or fn of .rx known there
// that does not call its first argument does not call `f` (through a `let`, which is never written again, and each side of
// a choice). Anything else (a parameter, a JS function, an opaque value, a part of a parameter, a callee that passes on in
// turn) still counts. Each "safe" row was refused before; each "unsafe"
// row is its pair, and is refused both before and after.
const leaf = `import { later } from "./host.js"
export source count := 0
export action bump() { count := count + 1 }
export action ignore(f: () => void) { }
export action keep(f: () => void) { later(f) }
export action invoke(f: () => void) { f() }
export action hof(o: any, f: any) { o(f) }
export action hofField(o: any, f: any) { o.k(f) }
export action hofBoth(o: any, f: any) { o(f); f() }
export action hofTwice(o: any, f: any) { o(f); o(f) }
export action wrap(o: any) { hof(o, bump) }
export action wrapIgnore() { hof(ignore, bump) }
export fn hofFn(o, f) => o(f)
`;
const names = ["count", "bump", "ignore", "keep", "invoke", "hof", "hofField", "hofBoth", "hofTwice", "wrap", "wrapIgnore", "hofFn"];
const W = ["EFFECT_WRITES_OWN_SOURCE"];
const files = { "host.js": "export const later = f => setTimeout(f)\n", "host.d.rx": "export fn later(f: handler () => void): void\n" };
const loop = s => `effect (count) { if ($0 < 4) { ${s} } }\n<p>{count}</p>`;
const out = [];
const add = (id, s, want, top) => out.push({ id, leaf, body: loop(s), want, names, files, top });
add("safe hof(ignore, bump)", "hof(ignore, bump)", []);
add("safe hof(keep, bump): a handler later", "hof(keep, bump)", []);
add("unsafe hof(invoke, bump)", "hof(invoke, bump)", W);
add("safe hof(a closure ignoring it, bump)", "hof((g) => 0, bump)", []);
add("unsafe hof(a closure calling it, bump)", "hof((g) => g(), bump)", W);
add("unsafe hof(a block closure calling it, bump)", "hof((g) => { g() }, bump)", W);
add("safe hof(a block closure ignoring it, bump)", "hof((g) => { let x = 1 }, bump)", []);
add("unsafe hof(a JS function, bump)", "hof(later, bump)", W);
add("unsafe hof(hof, bump): the callee passes on", "hof(hof, bump)", W);
add("unsafe hof given nothing to call it with: hof(invoke) then bump", "hof(invoke, () => {}); hof(invoke, bump)", W);
add("safe a let alias of ignore (a let is never written again)", "let o = ignore; hof(o, bump)", []);
add("unsafe a let of a choice of ignore or invoke", "let o = $0 > 1 ? ignore : invoke; hof(o, bump)", W);
add("safe a let of a choice of ignore or keep", "let o = $0 > 1 ? ignore : keep; hof(o, bump)", []);
add("unsafe a let alias of invoke", "let o = invoke; hof(o, bump)", W);
add("unsafe a choice of ignore or invoke", "hof($0 > 1 ? ignore : invoke, bump)", W);
add("refused, conservatively: a part of a parameter as the callee", "hofField({ k: ignore }, bump)", W);
add("unsafe the same, invoke as the part", "hofField({ k: invoke }, bump)", W);
add("unsafe called beside the forward", "hofBoth(ignore, bump)", W);
add("safe forwarded twice to ignore", "hofTwice(ignore, bump)", []);
add("unsafe wrap(invoke): a parameter given on as the callee", "wrap(invoke)", W);
add("refused, conservatively: wrap(ignore) (the callee is a parameter where it is handed on)", "wrap(ignore)", W);
add("safe wrapIgnore(): ignore known where it is handed on", "wrapIgnore()", []);
add("safe hofFn(ignore, bump)", "let x = hofFn(ignore, bump)", []);
add("unsafe hofFn(invoke, bump)", "let x = hofFn(invoke, bump)", W);
add("safe a local closure forwarding to ignore", "let h = (o, f) => o(f); h(ignore, bump)", []);
add("unsafe a local closure forwarding to invoke", "let h = (o, f) => o(f); h(invoke, bump)", W);
add("unsafe a local closure forwarding, the callee a parameter", "let h = (o, f) => o(f); let g = (o) => h(o, bump); g(invoke)", W);
export default out;
