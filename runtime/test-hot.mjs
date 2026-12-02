// 14 DEV-3, run by test.mjs in its app folder: hot replacement on the browser's build, with no DOM — each `main` below is
// what a development build compiles (each source under `__rt.key(key, shape, …)`), its view a plain value. Prints what
// was seen, as JSON. Under Solid's production build (no `development` condition) `hot` hands `main` back.
import { createApp, hot } from "@reactivescript/runtime";
import * as RT from "@reactivescript/runtime";
// (11 CP-4b: a compiled module imports each helper by name and is handed the app; these hand-written modules reach them
// through `rt`, a table over the runtime's exports with the app given to the helpers that take it)
const TAKES_APP = new Set(["action", "api", "awaited", "dget", "dset", "effect", "errorClass", "hoisted", "inferred", "jsClass", "jsError", "key", "lookup", "module", "now", "refresh", "reg", "serverCall", "serverRef", "serverWrap", "word"]);
const TABLE = Symbol("rt");
const T = app => app[TABLE] ? app : new Proxy({}, { get: (_, k) => k === TABLE ? true : k === "app" ? app : TAKES_APP.has(k) ? (...a) => RT[k](app, ...a) : RT[k] });
/** a hand-written module of the app: its `rt` the table over the app it is handed */
const viaApp = f => app => f(T(app));
import { createRoot, flush, DEV } from "solid-js";
if (!DEV) { const m = () => () => "v"; console.log(JSON.stringify({ prod: hot(m, { data: {} }) === m })); process.exit(0); }

const out = {}; const said = [];
console.info = (...a) => { said.push(a.join(" ")); }; console.error = () => {};
const vite = { data: {}, invalidated: null, invalidate(m) { this.invalidated = m; } };
const app = createApp({ root: null });
let w = {}, r = {}, made = 0;
const counter = rt => rt.module(counterModule, counterModule);
const counterModule = Object.assign(viaApp(rt => { made++; const [n, wn] = rt.key("lib.rx||clicks", "c0", () => rt.source("clicks", 0)); return { n, wn }; }), { __rxFormat: 2 });
// v1: a writable atomic source, a structured one, a question, a source in two instances, a module's source
const v1 = viaApp(rt => () => {
  const [a, wa] = rt.key("App.rx|App|a", "a0", () => rt.source("a", rt.untrack(() => 1)));
  const [list, wl] = rt.key("App.rx|App|list", "l0", () => rt.source("list", rt.untrack(() => [{ id: 1, t: "x" }])));
  const [q, wq] = rt.key("App.rx|App|q", "q0", () => rt.question("q", () => new Promise(res => setTimeout(() => res("answer " + (++asked)), 20)), undefined, { optimistic: false, structured: false, record: false, plain: false }));
  const [row1, wr1] = rt.key("App.rx|Row|open", "o0", () => rt.source("open", false));
  const [row2, wr2] = rt.key("App.rx|Row|open", "o0", () => rt.source("open", false));
  const m = counter(rt);
  w = { wa, wl, wq, wr1, wr2, wn: m.wn }; r = { a, list, q, row1, row2, n: m.n };
  return "v1";
});
let asked = 0;
const main = hot(v1, vite);
let view;
createRoot(() => { view = main(app)(); });
flush();
await new Promise(res => setTimeout(res, 60)); flush();
w.wa.set(5); w.wl.set([{ id: 1, t: "x" }, { id: 2, t: "y" }]); w.wr1.set(true); w.wn.set(3); flush();
out.before = { a: r.a(), list: r.list().length, q: r.q(), view: view(), made };

// v2: the same declarations (the view changed): every singleton carried; `open`, in two instances, reset
const v2 = viaApp(rt => () => { const x = v1(rt)(); return x.replace("v1", "v2"); });
const same = hot(v2, vite);
out.sameWrapper = same === main;
out.v2 = { a: r.a(), list: r.list().length, listIsCopy: typeof r.list()[1]?.t === "string", row1: r.row1(), n: r.n(), made, view: view() };
// the question asks again, showing its carried answer meanwhile
out.qWhile = (() => { try { return r.q(); } catch (e) { return "threw " + e?.constructor?.name; } })();
await new Promise(res => setTimeout(res, 60)); flush();
out.qAfter = r.q();
out.said2 = said.at(-1);

// v3: `a`'s declaration changed (its shape): it starts from its new initializer; the rest is carried
const v3 = viaApp(rt => () => {
  const [a] = rt.key("App.rx|App|a", "a1", () => rt.source("a", rt.untrack(() => 100)));
  const [list] = rt.key("App.rx|App|list", "l0", () => rt.source("list", rt.untrack(() => [])));
  r = { ...r, a, list }; return "v3";
});
hot(v3, vite);
out.v3 = { a: r.a(), list: r.list().length, view: view() };
out.said3 = said.at(-1);

// v4: a replacement that throws as it runs is undone by a reload
hot(rt => () => { throw new Error("broken"); }, vite);
out.invalidated = vite.invalidated;
console.log(JSON.stringify(out));
