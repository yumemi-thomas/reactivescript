// MO-10, R-f (ports/REPORT.md, Phase 4; 2026-12-14): a JS host called at an `.rx` module's top level that makes a signal
// and primes it, in the same call, from state the server transferred. An app's module state is its mount's, so on the
// client the call ran inside `hydrate()`'s pass, where Solid snapshots each new signal at its first value and serves
// readers in the pass that snapshot: they saw the unprimed value. The router port's Transitioner then loaded every match
// again. Here a tiny non-router host (a cache primed from Solid's hydration registry, a JS component whose onSettled
// loads when the cache is not ready) streams from the server runtime and hydrates in Chromium. The runtime's
// `moduleHost` (ref/compile/rt-web.ts), which both emitters call for a JS host's call at module setup, runs that call
// with capture off while hydrating, as a JS module's top level runs before `hydrate()`. Checked, development and
// production:
//  - hydrating sends no request and makes no load call; the page shows the server's value with nothing reported (no
//    HYDRATION_MISMATCH, no key miss); a module equation over it and an effect over it see only the transferred value;
//  - the same as the plain-Solid placement: the host made before `hydrate()` by the page's own script;
//  - a later invalidation loads once; disposal, then a fresh remount, loads once from the new instance and none from
//    the disposed one; a page with no server render loads once;
//  - writes after the call are captured as before: the streamed region, hydrated later, first keeps the server's text,
//    then shows the client's;
//  - controls: the call made directly (the fix taken out) loads again and, in development, reports the mismatch; the
//    same host called in a component body keeps Solid's capture (a component is no module top level), so capture
//    left off for the whole pass (a blanket fix) is caught there;
//  - concurrent server renders keep their own state; hydration ids are the ones before the change;
//  - DOM output calls `moduleHost` at module setup only (Rust; the reference emits the same).
// Needs the crate's Node-API build (`npm run build` in compiler/), the runtime's build (runtime/dist),
// ref/node_modules (Solid) and Playwright's Chromium.   node compiler/test/ssr-module-host.mjs
import { createRequire } from "node:module";
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../..");
const require = createRequire(import.meta.url);
const { app } = require("../index.js");
const { chromium } = require("playwright");
const { build } = createRequire(path.join(repo, "runtime/package.json"))("esbuild");
const ws = path.join(here, ".out/ssr-module-host"); rmSync(ws, { recursive: true, force: true });
mkdirSync(path.join(ws, "node_modules/@reactivescript/runtime"), { recursive: true });
for (const d of readdirSync(path.join(repo, "ref/node_modules")).filter(f => !f.startsWith("."))) symlinkSync(path.join(repo, "ref/node_modules", d), path.join(ws, "node_modules", d), "dir");
// a copy, not a link: the runtime's own node_modules would give the client bundle a second Solid
for (const f of ["package.json", "dist"]) cpSync(path.join(repo, "runtime", f), path.join(ws, "node_modules/@reactivescript/runtime", f), { recursive: true });
writeFileSync(path.join(ws, "package.json"), JSON.stringify({ type: "module" }));
writeFileSync(path.join(ws, "tsconfig.json"), "{}");
writeFileSync(path.join(ws, "host.d.rx"), [
  "export type Cache = { value: string; ready: boolean; poked: string; tick: string }",
  "export pure fn createCache(key: string): Cache instantiates",
  "export pure fn sharedCache(key: string): Cache instantiates",
  "export component Loader(props: { cache: Cache })",
  "export component Poke(props: { cache: Cache })",
  "export fn seen(v: string): void",
  "export pure fn later(): Promise<string>",
  "",
].join("\n"));
// The host, as a library written for a JS module's top level would be: it makes its signals, then primes them from the
// server's transfer (Solid's hydration registry). Its signals take `ownedWrite`, as a Solid 2 library's state written
// inside an owner must (an `.rx` module's top level has the app's owner). `load` counts calls; in the browser it also
// sends a request the page's server counts. `Loader` writes the transfer on the server and, in the browser, loads from
// onSettled when the cache is not ready (as the router's Transitioner). `Poke` writes in a component body, and a timer
// writes once the page is up: writes after the constructor, while the streamed region is still to come.
writeFileSync(path.join(ws, "host.js"), `import { createSignal, onSettled, flush } from "solid-js";
import { getHydrationWriter, takeHydrationValue, getRequestEvent } from "@solidjs/web";
const server = typeof window === "undefined";
const stats = () => (globalThis.__host ??= { loads: [], made: 0, seen: [] });
const param = () => new URL(getRequestEvent()?.request.url ?? "http://x/").searchParams.get("v") ?? "k";
export function createCache(key) {
  const s = stats(); const id = ++s.made;
  const [value, setValue] = createSignal("none", { ownedWrite: true });
  const [ready, setReady] = createSignal(false, { ownedWrite: true });
  const [poked, setPoked] = createSignal("no", { ownedWrite: true });
  const [tick, setTick] = createSignal("0");
  const cache = { key,
    get value() { return value(); }, get ready() { return ready(); }, get poked() { return poked(); }, get tick() { return tick(); },
    load() { s.loads.push(key + "#" + id); if (!server) fetch("/__api/" + key).catch(() => {}); setValue(server ? "server:" + param() : "client:" + key); setReady(true); },
    poke() { setPoked("yes"); } };
  if (server) cache.load();
  else {
    const t = takeHydrationValue("cache:" + key);
    if (t?.status === "resolved") { setValue(t.value); setReady(true); }
    setTimeout(() => setTick("1"), 10);
  }
  s.last = cache;
  return cache;
}
const made = new Map();
export function prepare(key) { made.set(key, createCache(key)); flush(); }
export const sharedCache = key => made.get(key) ?? createCache(key);
export function Loader(props) {
  const cache = props.cache;
  if (server) getHydrationWriter()?.write("cache:" + cache.key, cache.value);
  else onSettled(() => { if (!cache.ready) cache.load(); });
  return null;
}
export function Poke(props) { if (!server) props.cache.poke(); return null; }
export function seen(v) { stats().seen.push(v); }
export const later = () => new Promise(r => setTimeout(() => r("late"), server ? 900 : 0));
`);
// `Loader` comes last: its onSettled is the browser's alone, an owner that would shift every later hydration key
const program = (make, inComponent) => `import { ${make}, Loader, Poke, seen, later } from "./host.js"

${inComponent ? "" : `cache = ${make}("k")\nlabel = "v:" + cache.value\n`}export default component App() {
${inComponent ? `  cache = ${make}("k")\n  label = "v:" + cache.value\n` : ""}  source n := 0
  answer = await later() catch (e) => "failed"
  effect (cache.value) { seen($0) }
  <p data-check="n" onClick={() => { n := n + 1 }}>{"n" + str(n)}</p>
  <b id="v">{cache.value}</b>
  <i id="label">{label}</i>
  <Poke cache={cache} />
  <s id="poked">{cache.poked}</s>
  {loading fallback { <u>wait</u> } { <em id="late">{answer + " " + cache.poked + " " + cache.tick}</em> }}
  <Loader cache={cache} />
}
`;
let pass = 0, fail = 0;
const check = (name, ok, detail) => { if (ok) pass++; else fail++; console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : `\n  ${String(detail).slice(0, 900)}`}`); };
const { createApp } = await import(pathToFileURL(path.join(ws, "node_modules/@reactivescript/runtime/dist/server.js")).href);
const { generateHydrationScript } = await import(pathToFileURL(path.join(ws, "node_modules/@solidjs/web/dist/server.js")).href);
async function compile(name, src) {
  const file = path.join(ws, `${name}.rx`); writeFileSync(file, src);
  const gen = {};
  for (const t of ["dom", "ssr"]) {
    const out = JSON.parse(app(file, t));
    if (!out.modules) throw new Error(`${name} (${t}): ${JSON.stringify(out.diagnostics ?? out.error)}`);
    gen[t] = path.join(ws, `${name}.${t}.mjs`); writeFileSync(gen[t], Object.values(out.modules)[0].code);
  }
  return gen;
}
// `control`: "direct" makes the call as before the change; "blanket" turns capture off for the whole pass
const entry = (name, shared) => `import { createApp } from "@reactivescript/runtime";
import { flush } from "solid-js";
import { setSnapshotCapture } from "@solidjs/signals";
import main from "./${name}.dom.mjs";
import { prepare } from "./host.js";
const control = new URLSearchParams(location.search).get("control");
${shared ? 'prepare("k");' : ""}
const root = document.getElementById("app");
window.flush = flush;
window.__before = root.querySelector("[data-check]");
window.__early = !!document.querySelector("#late");
window.__lateSeen = [];
new MutationObserver(() => { const t = document.querySelector("#late")?.textContent; if (t && window.__lateSeen.at(-1) !== t) window.__lateSeen.push(t); }).observe(document.body, { subtree: true, childList: true, characterData: true });
window.__mount = hydrating => {
  const app = createApp({ root });
  if (control === "direct") app.moduleHost = (f, a) => f(...a);
  if (control === "nested") {
    const call = app.moduleHost;
    app.moduleHost = (f, args) => call(() => {
      call(() => {}, []);
      return f(...args);
    }, []);
  }
  const view = main(app);
  window.dispose = app.mount(control === "blanket" ? () => { setSnapshotCapture(false); return view(); } : view, hydrating);
};
window.__mount(root.hasChildNodes());
window.__hydrated = true;
`;
// a classic script right after the shell, so the page hydrates before the streamed region arrives
async function serve(name, src, dev, shared) {
  const gen = await compile(name, src);
  writeFileSync(path.join(ws, `${name}.entry.mjs`), entry(name, shared));
  const out = path.join(ws, `${name}.${dev ? "dev" : "prod"}.js`);
  await build({ entryPoints: [path.join(ws, `${name}.entry.mjs`)], outfile: out, bundle: true, format: "iife", platform: "browser", conditions: dev ? ["development"] : [], tsconfig: path.join(ws, "tsconfig.json"), logLevel: "error" });
  const main = (await import(pathToFileURL(gen.ssr).href)).default;
  const requests = [];
  const http = createServer((req, res) => {
    if (req.url === "/app.js") { res.setHeader("content-type", "text/javascript"); return res.end(readFileSync(out)); }
    if (req.url.startsWith("/__api/")) { requests.push(req.url.slice(7)); return res.end("ok"); }
    res.setHeader("content-type", "text/html");
    res.write(`<!doctype html><html><head>${generateHydrationScript()}</head><body><div id="app">`);
    if (req.url.includes("fresh")) return res.end(`</div><script src="/app.js"></script></body></html>`);
    let first = true;
    const a = createApp({ request: new Request(`http://localhost${req.url}`) });
    a.stream(main(a), { write: s => { res.write(s); if (first) { first = false; res.write(`</div><script src="/app.js"></script>`); } }, end: () => res.end("</body></html>") });
  });
  await new Promise(r => http.listen(0, "127.0.0.1", r));
  return { base: `http://127.0.0.1:${http.address().port}/`, close: () => http.close(), requests, gen, main };
}

const browser = await chromium.launch();
async function open(url) {
  const page = await browser.newPage();
  const said = [];
  page.on("console", m => { if (m.type() === "warning" || m.type() === "error") said.push(m.text()); });
  page.on("pageerror", e => said.push(`pageerror: ${e.message}`));
  await page.goto(url, { waitUntil: "commit" });
  await page.waitForFunction(() => window.__hydrated, null, { timeout: 5000 });
  await page.waitForTimeout(1300);
  const state = () => page.evaluate(() => ({
    early: window.__early, v: document.querySelector("#v")?.textContent, label: document.querySelector("#label")?.textContent,
    poked: document.querySelector("#poked")?.textContent, late: window.__lateSeen.join(" > "), loads: globalThis.__host.loads.join(","),
    seen: globalThis.__host.seen.join(","), adopted: document.querySelector("[data-check]") === window.__before,
  }));
  return { page, said, state, settle: () => page.waitForTimeout(150) };
}
const mismatch = said => said.filter(m => /HYDRATION_MISMATCH|Hydration key miss|unclaimed/.test(m));
const hydrated = { v: "server:k", label: "v:server:k", poked: "yes", late: "late no 0 > late yes 1", loads: "", seen: "server:k", adopted: true, early: false };
const same = (a, b) => Object.keys(b).every(k => a[k] === b[k]);

try {
  for (const dev of [true, false]) {
    const m = dev ? "development" : "production";
    // the host called at module setup, and the plain-Solid placement (made before hydrate())
    for (const [variant, make, shared] of [["module setup", "createCache", false], ["made before hydrate()", "sharedCache", true]]) {
      const s = await serve(`${shared ? "shared" : "module"}-${dev ? "dev" : "prod"}`, program(make, false), dev, shared);
      {
        const { page, said, state, settle } = await open(s.base + "?v=k");
        const st = await state();
        check(`${m}, ${variant}: hydrating adopts the transfer: no load call, no request, the server's value in the view, a module equation and an effect over it (${JSON.stringify(st)}, ${s.requests.length} requests)`,
          same(st, hydrated) && s.requests.length === 0, JSON.stringify(st));
        check(`${m}, ${variant}: nothing reported while hydrating`, said.length === 0, said.join("\n"));
        await page.evaluate(() => { globalThis.__host.last.load(); flush(); }); await settle();
        const inv = await state();
        check(`${m}, ${variant}: an invalidation loads once (${inv.loads}, ${s.requests.length} requests, ${inv.v})`, inv.loads === "k#1" && s.requests.length === 1 && inv.v === "client:k", JSON.stringify(inv));
        const left = await page.evaluate(() => { dispose(); flush(); return document.querySelectorAll("#v").length; });
        await page.evaluate(() => { document.getElementById("app").textContent = ""; window.__mount(false); flush(); }); await settle();
        const re = await state();
        // the plain-Solid placement keeps its one instance across mounts, as a JS module's state does: nothing to load
        const want = shared ? "k#1" : "k#1,k#2";
        check(`${m}, ${variant}: disposal, then a fresh remount: ${shared ? "the page's instance, nothing loaded" : "one load from the new instance, none from the disposed one"} (${re.loads}, ${s.requests.length} requests, ${re.v})`,
          left === 0 && re.loads === want && s.requests.length === want.split(",").length && re.v === "client:k", JSON.stringify({ left, ...re }));
        check(`${m}, ${variant}: nothing reported after mounting`, said.length === 0, said.join("\n"));
        await page.close();
      }
      if (!shared) {
        s.requests.length = 0;
        const { page, said, state } = await open(s.base + "?v=k&control=nested");
        const st = await state();
        check(`${m}: a nested module host leaves capture suspended until the outer host finishes`,
          same(st, hydrated) && !s.requests.length && !said.length, JSON.stringify({ st, requests: s.requests, said }));
        await page.close();
      }
      if (!shared) {
        s.requests.length = 0;
        const { page, said, state } = await open(s.base + "?v=k&control=direct");
        const st = await state();
        check(`${m}, control: the call made directly (the fix taken out) loads again${dev ? " and reports the mismatch" : ""} (${JSON.stringify(st)}, ${s.requests.length} requests)`,
          st.loads === "k#1" && s.requests.length === 1 && st.seen === "none,client:k" && (!dev || mismatch(said).length > 0), JSON.stringify(st) + " | " + said.join(" | "));
        await page.close();
        s.requests.length = 0;
        const fresh = await open(s.base + "?fresh");
        const fs = await fresh.state();
        check(`${m}: a page with no server render loads once (${fs.loads}, ${s.requests.length} requests, ${fs.v})`, fs.loads === "k#1" && s.requests.length === 1 && fs.v === "client:k" && fresh.said.length === 0, JSON.stringify(fs) + " | " + fresh.said.join(" | "));
        await fresh.page.close();
      }
      s.close();
    }
    // a component body keeps Solid's capture, as in plain Solid: there a host must make its signals at the transferred
    // value (development reports the mismatch). A blanket fix, capture off for the whole pass, is caught by the write
    // `Poke` makes in the pass: a reader made after it sees it, where the server rendered without it.
    if (dev) {
      const s = await serve("component-dev", program("createCache", true), dev, false);
      for (const control of ["", "blanket"]) {
        s.requests.length = 0;
        const { page, said, state } = await open(s.base + "?v=k" + (control ? "&control=blanket" : ""));
        const st = await state();
        const at = tag => mismatch(said).some(x => x.includes(`in <${tag}>`));
        if (!control) check(`${m}: in a component body, Solid's capture is unchanged: the new signal is read at its first value while hydrating, and the write in the pass is held (${st.loads}; mismatch at <b> ${at("b")}, at <s> ${at("s")})`, st.loads === "k#1" && at("b") && !at("s"), JSON.stringify(st) + " | " + said.join(" | "));
        else check(`${m}, control: capture off for the whole pass is caught (the write in the pass reaches a later reader: mismatch at <s> ${at("s")})`, at("s"), JSON.stringify(st) + " | " + said.join(" | "));
        await page.close();
      }
      // DOM output: moduleHost at module setup only
      const code = readFileSync(s.gen.dom, "utf8"), modCode = readFileSync(path.join(ws, "module-dev.dom.mjs"), "utf8");
      check("DOM output: a module-level host call goes through moduleHost, its argument made before it; a component's is a plain call",
        /const r\$cache = __rt\.moduleHost\(v\$createCache, \[__rt\.untrack\(\(\) => "k"\)\]\);/.test(modCode) && !/moduleHost/.test(code) && /const r\$cache = v\$createCache\(__rt\.untrack\(\(\) => "k"\)\);/.test(code), modCode.slice(0, 1600));
      s.close();
    }
  }
  // the server: concurrent renders keep their own state; hydration ids as before the change
  {
    const gen = await compile("module-ssr", program("createCache", false));
    const main = (await import(pathToFileURL(gen.ssr).href)).default;
    const render = v => new Promise(res => { let html = ""; const a = createApp({ request: new Request(`http://localhost/?v=${v}`) }); a.stream(main(a), { write: c => { html += c; }, end: () => res(html) }); });
    const [a, b] = await Promise.all([render("a"), render("b")]);
    const own = (h, v, o) => h.includes(`>server:${v}<`) && h.includes(`_$HY.r["cache:k"]="server:${v}"`) && !h.includes(`server:${o}`);
    check("concurrent server renders keep their own state and transfer", own(a, "a", "b") && own(b, "b", "a"), a + "\n----\n" + b);
    // the ids the compiler gave this program before the change (the call adds no owner)
    const keys = [...a.matchAll(/<(\w+)[^>]*? _hk="?([^"\s>]+)/g)].map(x => `${x[1]}=${x[2]}`).join(" ");
    check(`hydration ids unchanged by the change (${keys})`, keys === "p=6 b=8 i=a s=c u=e0 em=e000", keys);
  }
} catch (e) { fail++; console.log(`✗ ${e.stack ?? e}`); }
await browser.close();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
