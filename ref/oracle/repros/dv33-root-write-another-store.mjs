// DV-33 (2026-12-02, found by re-check 15's round): a store's root written another store's proxy takes that store's
// object as it was made, not the value written to it since. Plain Solid, the browser build:
//   node --conditions=browser ref/oracle/repros/dv33-root-write-another-store.mjs
// prints `b := a [1,2]` (the value written to a is [1,2,3]); `c := [a]` (the same proxy one level down) and
// `snapshot(a)` are [1,2,3]. The server build prints [1,2,3] for all three. The runtime writes `snapshot(a)` where a
// root write is handed another store (ref/compile/rt-web.ts `rootSet`).
import { createStore, snapshot, flush } from "solid-js";
const [a, setA] = createStore([1, 2]); setA(() => [1, 2, 3]); flush();
const [b, setB] = createStore([5]); setB(() => a); flush();
const [c, setC] = createStore([[0]]); setC(() => [a]); flush();
console.log("b := a", JSON.stringify(b), "| c := [a]", JSON.stringify(c), "| snapshot(a)", JSON.stringify(snapshot(a)));
