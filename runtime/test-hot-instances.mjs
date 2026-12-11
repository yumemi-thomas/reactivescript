// 14 DEV-8, run by test.mjs in its app folder: per-instance carry on the browser's build, with no DOM — each `main` below
// is what a development build compiles: each source under `__rt.key`, each .rx component made through its site
// (`__rt.site`), each `for` row marked with its item (`__rt.row(item)`, its first statement), the view a plain value. Prints what was seen, as JSON.
import { createApp, hot, site, row } from "@reactivescript/runtime";
import * as RT from "@reactivescript/runtime";
// (11 CP-4b: a compiled module imports each helper by name and is handed the app; these hand-written modules reach them
// through `rt`, a table over the runtime's exports with the app given to the helpers that take it)
const TAKES_APP = new Set(["action", "api", "awaited", "dget", "dset", "effect", "errorClass", "hoisted", "inferred", "jsClass", "jsError", "key", "lookup", "module", "now", "refresh", "reg", "serverCall", "serverRef", "serverWrap", "word"]);
const TABLE = Symbol("rt");
const T = app => app[TABLE] ? app : new Proxy({}, { get: (_, k) => k === TABLE ? true : k === "app" ? app : TAKES_APP.has(k) ? (...a) => RT[k](app, ...a) : RT[k] });
/** a hand-written module of the app: its `rt` the table over the app it is handed */
const viaApp = f => app => f(T(app));
import { createComponent, createEffect, createMemo, createRoot, flush, mapArray, onCleanup, untrack, DEV } from "solid-js";
if (!DEV) { const app = createApp({ root: null }); const C = () => 1; console.log(JSON.stringify({ prod: site("k", C) === C && row(C) === undefined })); process.exit(0); }

const out = {}; const said = [];
console.info = (...a) => { said.push(a.join(" ")); }; console.error = () => {};
const vite = { data: {}, invalidate(m) { this.invalidated = m; } };
const app = createApp({ root: null });
// what each Counter instance exposes, by its label; mounts and unmounts of its effect (its owner disposed)
let seen = {}, mounts = 0, unmounts = 0;
// a Counter: a source `n` (its shape `shape`), an equation over it (`times`, the code of the version), an effect
const counter = (rt, shape, init, times) => function Counter(props) {
  const [n, wn] = rt.key("App.rx|Counter|n", shape, () => rt.source("n", rt.untrack(() => init)));
  const shown = createMemo(() => n() * times);
  createEffect(() => n(), () => { mounts++; return () => { unmounts++; }; });
  seen[props.label] = { n, wn, shown };
  return props.label;
};
// v1: two Counters at their sites, a `for` over a structured source with a Counter in each row
const items0 = [{ id: 1 }, { id: 2 }, { id: 3 }];
const program = ({ shape = "n0", init = 0, times = 2, reverse = false, sites = ["App.rx|App|Counter", "App.rx|App|Counter#1"], labels = ["a", "b"], rowSite = "App.rx|App|Counter#2", tagTwo = false } = {}) => viaApp(rt => () => {
  const Counter = counter(rt, shape, init, times);
  const [items, wItems] = rt.key("App.rx|App|items", "i0", () => rt.source("items", rt.untrack(() => items0)));
  out.wItems = wItems;
  const parts = sites.map((s, i) => createComponent(rt.site(s, Counter), { label: labels[i] }));
  const shownItems = () => { const xs = reverse ? [...items()].reverse() : items(); return tagTwo ? xs.map(x => x.id === 2 ? { ...x, tag: "new" } : x) : xs; };
  const rows = mapArray(shownItems, item => { rt.row(item); return createComponent(rt.site(rowSite, Counter), { label: `row${item.id}` }); });
  return createMemo(() => [...parts, ...rows()].join(","));
});
const main = hot(program(), vite);
let view;
createRoot(() => { view = main(app)(); });
flush();
const state = () => Object.fromEntries(Object.entries(seen).map(([k, v]) => [k, untrack(v.n)]));
const shown = () => Object.fromEntries(Object.entries(seen).map(([k, v]) => [k, untrack(v.shown)]));
const live = () => ({ live: app.hot.live(), effects: mounts - unmounts });
seen.a.wn.set(1); seen.b.wn.set(2); seen.row1.wn.set(10); seen.row2.wn.set(20); seen.row3.wn.set(30); flush();
out.before = { state: state(), view: untrack(view()), ...live() };

// v2: the same declarations; the equation's code changed (×3), and the view shows the rows reversed: every instance
// keeps its own value, a row its item's wherever it now stands; the equation is computed again by the new code
seen = {};
hot(program({ times: 3, reverse: true }), vite); flush();
out.v2 = { state: state(), shown: shown(), view: untrack(view()), ...live(), said: said.at(-1) };

// v3: the new code shows one row's item differently (the list its rows are made from changed): that row is another
// instance and starts fresh, the others keep theirs
seen.row1.wn.set(11); seen.row2.wn.set(22); seen.row3.wn.set(33); flush();
seen = {};
hot(program({ times: 3, reverse: true, tagTwo: true }), vite); flush();
out.v3 = { state: state(), ...live(), said: said.at(-1) };

// v4: an instance removed (b), one added at a new site (c): a kept; c starts fresh; b's state is dropped, not reported
seen = {};
hot(program({ times: 3, reverse: true, sites: ["App.rx|App|Counter", "App.rx|App|Counter#3"], labels: ["a", "c"] }), vite); flush();
out.v4 = { state: state(), ...live(), said: said.at(-1) };

// v5: two instances at one place (a site written twice, no row between): both start fresh, and the console says so
seen = {};
hot(program({ times: 3, reverse: true, sites: ["App.rx|App|Counter", "App.rx|App|Counter"], labels: ["a", "a2"] }), vite); flush();
seen.a.wn.set(7); seen.a2.wn.set(8); flush();
seen = {};
hot(program({ times: 3, reverse: true, sites: ["App.rx|App|Counter", "App.rx|App|Counter"], labels: ["a", "a2"] }), vite); flush();
out.v5 = { state: state(), said: said.at(-1) };

// v6: the source's own declaration changed: every instance starts from the new initializer
seen = {};
hot(program({ shape: "n1", init: 100, times: 3, reverse: true }), vite); flush();
out.v6 = { state: state(), ...live(), said: said.at(-1) };
// v7: rows of equal items are two instances at one place: reset, not paired by position
seen = {};
out.wItems.set([{ id: 1 }, { id: 1 }]); flush();
seen.row1.wn.set(5); flush();
seen = {};
hot(program({ shape: "n1", init: 100, times: 3 }), vite); flush();
out.v7 = { said: said.at(-1) };
delete out.wItems;
console.log(JSON.stringify(out));
