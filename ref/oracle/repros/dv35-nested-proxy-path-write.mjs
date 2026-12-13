// DV-35 (2026-12-11, found by Simplify S1's sequences fuzzer): a store's proxy inside a fresh record written at a path
// stays a proxy in the raw (the set trap unwraps only a proxy given as the value itself, store/thin.ts `held`); a later
// keyed reconcile of the list, the row read through a node, finds no raw to merge into at that slot (`merge`) and swaps
// it whole, so another store holding the same list no longer follows. Plain Solid, the browser build:
//   node --conditions=browser ref/oracle/repros/dv35-nested-proxy-path-write.mjs
// prints `nested: held [1,2]` and `top: held [1,2,3]`: the same writes, except that `top` writes `subs` again at its own
// key, where the set trap takes the proxy as its raw. The runtime does that (ref/compile/leaves.ts `unproxied`). The
// server build prints [1,2] for both: its keyed reconcile does not merge a row in place (not looked into further).
import { createStore, createRoot, createMemo, reconcile, flush } from "solid-js";
for (const mode of ["nested", "top"]) {
  const [xs, setXs] = createStore([{ id: 1, n: 0, subs: [1, 2] }]);
  const [h, setH] = createStore({ k: null });
  const shown = createRoot(() => createMemo(() => JSON.stringify(xs)));                // a reader, as a page's is
  shown();
  setH((d) => { d.k = xs[0].subs; }); flush();                                         // another store holds the row's list
  setXs((d) => { d[0] = { ...xs[0], n: 30 }; if (mode === "top") d[0].subs = xs[0].subs; }); flush();
  shown(); setXs(reconcile([{ id: 1, n: 30, subs: [1, 2, 3] }], "id")); flush(); shown();       // a keyed reconcile of the list
  console.log(`${mode}: held`, JSON.stringify(h.k), "| list", JSON.stringify(xs[0].subs));
}
