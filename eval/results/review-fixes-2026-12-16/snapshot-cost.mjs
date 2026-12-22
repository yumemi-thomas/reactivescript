// node --experimental-strip-types snapshot-cost.mjs <checkout>: milliseconds to keep a value, median of 15
import { pathToFileURL } from "node:url"; import path from "node:path"; const at = f => import(pathToFileURL(path.resolve(process.argv[2] ?? ".", f)).href);
const { keeper } = await at("ref/compile/keep.ts"), S = await at("ref/node_modules/@solidjs/signals/dist/prod/index.js");
const { createStore, createRoot, snapshot, flush, untrack } = S; const keep = keeper(snapshot);
const row = i => ({ id: i, title: "item " + i, done: i % 2 === 0, tags: ["a", "b"], owner: { id: i % 50, name: "n" + i }, at: { x: i, y: i } });
const med = f => { const t = []; for (let i = 0; i < 15; i++) { const a = performance.now(); f(i); t.push(performance.now() - a); } t.sort((a, b) => a - b); return t[7].toFixed(3); };
const all = v => { if (v && typeof v === "object") for (const k of Object.keys(v)) all(v[k]); };
for (const n of [1, 100, 1000, 10000, 50000]) {
  const [s, set] = createRoot(() => createStore({ rows: Array.from({ length: n }, (_, i) => row(i)) }));
  const out = { rows: n, fresh: med(() => untrack(() => keep(s.rows))) };
  untrack(() => all(s)); out.read = med(() => untrack(() => keep(s.rows)));
  out.written = med(i => { set(d => { d.rows[i % n].title = "w" + i; }); flush(); return untrack(() => keep(s.rows)); });
  out.oneRow = med(() => untrack(() => keep(s.rows[0]))); out.filtered = med(() => untrack(() => keep(s.rows.filter(r => r.done)))); out.filterAlone = med(() => untrack(() => s.rows.filter(r => r.done)));
  const plain = Array.from({ length: n }, (_, i) => row(i)); out.plainAnswer = med(() => keep(plain)); out.structuredClone = med(() => structuredClone(plain));
  console.log(JSON.stringify(out));
}
