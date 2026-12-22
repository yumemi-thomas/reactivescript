// E-4 (2026-12-15, third review of the misuse benchmark): a setup call given a value that may still be pending as its
// component is set up (`box = makeBox(peek(a()))`, `a` reading a prop an ancestor's `await` gives) is made by
// `__rt.instance` once its arguments answer. This runs the compiled program in Chromium — fresh (client only), rendered on
// the server, and hydrated — with a JS host that counts every call, and checks the program's own semantics, not parity:
//  - the arguments are evaluated as JS evaluates them, once per attempt: a conditional's dead arm and a short-circuited
//    operand never run (a throwing parse on the dead arm; before, the separate list of pending reads called it), and a
//    closure on the live arm runs once with the value that answered (before: twice, once as a "dependency");
//  - which calls wait is followed through aliases of a record and its field, a choice between closures, and a closure a
//    local function calls (before: made in the component's body, the page hung on "loading" with no call made);
//  - the instance is made once: a later prop does not make it again or evaluate its arguments again;
//  - a rejection shows the boundary and makes nothing; a component gone before its value answers makes nothing; an
//    instance made and then disposed runs its cleanup once;
//  - near neighbours: a closure given uncalled, and a closure that reads nothing pending, are made at once.
// Needs the crate's Node-API build (`npm run build` in compiler/), the runtime's build (runtime/dist), ref/node_modules
// (Solid) and Playwright's Chromium.   node compiler/test/ssr-setup-wait.mjs
// Control: RX_BINDING=<a compiler.*.node> RX_RUNTIME_DIST=<a runtime dist/> run it against other builds (it then
// reports what they get wrong; the expectations do not change). E4_ONLY=<text> runs the cases whose name has it (and the
// rejection and disposal checks); E4_SEED / E4_CASES pick the seeded compositions.
import { createRequire } from "node:module";
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../..");
const require = createRequire(import.meta.url);
const { app } = process.env.RX_BINDING ? require(path.resolve(process.env.RX_BINDING)) : require("../index.js");
const { chromium } = require("playwright");
const { build } = createRequire(path.join(repo, "runtime/package.json"))("esbuild");
const ws = path.join(here, `.out/ssr-setup-wait${process.env.RX_BINDING ? "-control" : ""}`); rmSync(ws, { recursive: true, force: true });
mkdirSync(path.join(ws, "node_modules/@reactivescript/runtime"), { recursive: true });
for (const d of readdirSync(path.join(repo, "ref/node_modules")).filter(f => !f.startsWith("."))) symlinkSync(path.join(repo, "ref/node_modules", d), path.join(ws, "node_modules", d), "dir");
// a copy, not a link: the runtime's own node_modules would give the client bundle a second Solid
cpSync(path.join(repo, "runtime/package.json"), path.join(ws, "node_modules/@reactivescript/runtime/package.json"));
cpSync(process.env.RX_RUNTIME_DIST ? path.resolve(process.env.RX_RUNTIME_DIST) : path.join(repo, "runtime/dist"), path.join(ws, "node_modules/@reactivescript/runtime/dist"), { recursive: true });
writeFileSync(path.join(ws, "package.json"), JSON.stringify({ type: "module" }));
writeFileSync(path.join(ws, "tsconfig.json"), "{}");
writeFileSync(path.join(ws, "host.d.rx"), [
  "export pure fn makeBox<T>(init: T): { value: T } instantiates",
  "export pure fn makeTracked<T>(init: T): { value: T } instantiates",
  "export pure fn makeStrict<T>(init: T): { value: T } instantiates",
  "export pure fn count(v: string): string",
  "export pure fn parseName(text: string): string",
  "export pure fn fetchName(id: number): Promise<string>",
  "export pure fn settled<T>(asks: Promise<T>[]): Promise<(T | string)[]>",
  "",
].join("\n"));
// The host: every call recorded on `globalThis.__e4` (the page's, or the server process's for a server render).
// `parseName` is JSON.parse: given a name that is not JSON it throws. `fetchName(0)` rejects. The server answers at once,
// the browser after 250 ms (so a click can come before it).
writeFileSync(path.join(ws, "host.js"), `import { onCleanup } from "solid-js";
const server = typeof window === "undefined";
const S = () => (globalThis.__e4 ??= { boxes: [], counts: [], parses: [], cleanups: 0 });
export function makeBox(init) { S().boxes.push(init); return { value: init }; }
export function makeTracked(init) { S().boxes.push(init); onCleanup(() => { S().cleanups++; }); return { value: init }; }
export function makeStrict(init) { S().boxes.push(init); if (init === "Ann") throw new Error("strict " + init); return { value: init }; }
export function count(v) { S().counts.push(v); return v; }
export const settled = asks => Promise.allSettled(asks).then(all => all.map(r => r.status === "fulfilled" ? r.value : r.reason.message));
export function parseName(text) { S().parses.push(text); return JSON.parse(text); }
export const fetchName = id => new Promise((res, rej) => setTimeout(() => id === 0 ? rej(new Error("no profile " + id)) : (S().asks ??= []).push(id) && res(["", "Ann", "Bo"][id]), server ? 0 : 250));
`);
const program = (body, start = 1) => `import { makeBox, makeTracked, makeStrict, count, parseName, fetchName } from "./host.js"
component Editor(props: { name: string }) {
${body.split("\n").map(l => "  " + l).join("\n")}
  <p id="seed">{box.value}</p><i id="name">{props.name}</i>
}
component Page(props: { id: number }) {
  name = await fetchName(props.id)
  <Editor name={name} />
}
export default component App() {
  source id := ${start}
  source open := true
  <button id="next" onClick={() => { id := v => v + 1 }}>next</button>
  <button id="close" onClick={() => { open := false }}>close</button>
  <div>{if open {
    errored fallback(e) { <p id="failed">{e.message}</p> } {
      loading fallback { <p id="wait">loading</p> } { <Page id={id} /> }
    }
  } else { <p id="gone">gone</p> }}</div>
}
`;
// name, body, and what each run must show: `seed` the box's text (or `failed`'s), the host's calls, `instance` whether
// the setup call goes through __rt.instance (a statement about the emitted code, for the near neighbours)
const cases = [
  { name: "dead arm", body: 'a = () => parseName(props.name)\nbox = makeBox(peek(false ? a() : "safe"))', seed: "safe", boxes: ["safe"], parses: [] },
  { name: "short-circuit ||", body: 'a = () => parseName(props.name)\nsource on := true\nbox = makeBox(peek(on || a()))', seed: "true", boxes: [true], parses: [] },
  { name: "short-circuit &&", body: 'a = () => parseName(props.name)\nsource on := false\nbox = makeBox(peek(on && a()))', seed: "false", boxes: [false], parses: [] },
  { name: "short-circuit ??", body: 'a = () => parseName(props.name)\nbox = makeBox(peek("kept" ?? a()))', seed: "kept", boxes: ["kept"], parses: [] },
  { name: "live arm, once", body: 'a = () => count(props.name)\nsource on := true\nbox = makeBox(peek(on ? a() : "safe"))', seed: "Ann", boxes: ["Ann"], counts: ["Ann"] },
  { name: "record alias chain", body: 'o = { get: () => count(props.name) }\nq = o\na = q.get\nbox = makeBox(peek(a()))', seed: "Ann", boxes: ["Ann"], counts: ["Ann"] },
  { name: "nested record and spread", body: 'o = { inner: { get: () => count(props.name) } }\np = { ...o }\nbox = makeBox(peek(p.inner.get()))', seed: "Ann", boxes: ["Ann"], counts: ["Ann"] },
  { name: "choice between closures", body: 'f = () => count(props.name)\ng = () => "other"\nsource on := true\npick = on ? f : g\nbox = makeBox(peek(pick()))', seed: "Ann", boxes: ["Ann"], counts: ["Ann"] },
  { name: "closure a local function calls", body: 'run = (k) => k()\nbox = makeBox(peek(run(() => count(props.name))))', seed: "Ann", boxes: ["Ann"], counts: ["Ann"] },
  { name: "item of a literal", body: 'f = () => count(props.name)\nbox = makeBox(peek([f][0]()))', seed: "Ann", boxes: ["Ann"], counts: ["Ann"] },
  // (2026-12-15, runtime-first) the Astra review's counterexamples: a pending read reached through a factory's answer, a
  // factory's record and Function.prototype.call — before, each was made in the component's body and hung the fresh page
  { name: "factory's closure", body: 'factory = () => () => count(props.name)\na = factory()\nbox = makeBox(peek(a()))', seed: "Ann", boxes: ["Ann"], counts: ["Ann"], instance: true },
  { name: "factory's record", body: 'factory = () => ({ get: () => count(props.name) })\no = factory()\nbox = makeBox(peek(o.get()))', seed: "Ann", boxes: ["Ann"], counts: ["Ann"], instance: true },
  { name: "a record's closure through .call", body: 'o = { get: () => count(props.name) }\nbox = makeBox(peek(o.get.call(null)))', seed: "Ann", boxes: ["Ann"], counts: ["Ann"], instance: true },
  // a setup call made for its effects alone (read by no one): made once, when its arguments answer
  { name: "side-effect-only setup", body: 'a = () => count(props.name)\nt = makeTracked(peek(a()))\nbox = { value: "made" }', seed: "made", boxes: ["Ann"], counts: ["Ann"], instance: true },
  // a closure handed over uncalled is not proven settled (the host may call it as it is set up): it waits, and is made at
  // once all the same, nothing pending being read (before 2026-12-15 it was a plain call)
  { name: "near neighbour: closure given uncalled", body: 'a = () => props.name\nb = makeBox(a)\nbox = { value: "made" }', seed: "made", boxes: "one function", instance: true },
  // (2026-12-15, soundness round) a pending prop read directly, through an alias, a record and a template, beside a closure
  // made and not called, and around an `await`: an `await` after the instance (or between two) keeps its hydration id
  // ("Bo" there is the server's answer, read as the client hydrates; the browser's own fetch answers only after 250 ms).
  // These were written for an E-4 fast path (arguments that call nothing tried at once, with no owner), which was taken
  // out: a prop's getter or an accessor may read a context, which answers nothing with no owner (spec/14-analysis.md §9.7)
  { name: "a peek of the pending prop", body: 'box = makeBox(peek(props.name))', seed: "Ann", boxes: ["Ann"], instance: true },
  { name: "an alias, a record and a template", body: 'n = props.name\nr = { at: [n] }\nbox = makeBox(peek(`${r.at[0]}`))', seed: "Ann", boxes: ["Ann"], instance: true },
  { name: "a closure made, not called, beside a pending read", body: 'f = () => count(props.name)\nb = makeBox({ v: peek(props.name), f: f })\nbox = { value: b.value.v }', seed: "Ann", boxes: [{ v: "Ann" }], instance: true },
  { name: "an await after the instance keeps its id", body: 'b = makeBox(peek(props.name))\nother = await fetchName(2)\nbox = { value: `${b.value}+${other}` }', seed: "Ann+Bo", boxes: ["Ann"], instance: true },
  { name: "two instances and an await between", body: 'b = makeBox(peek(props.name))\nother = await fetchName(2)\nc = makeTracked(peek(props.name))\nbox = { value: `${b.value}+${other}+${c.value}` }', seed: "Ann+Bo+Ann", boxes: ["Ann", "Ann"], instance: true },
  { name: "a call beside the pending read, made once", body: 'box = makeBox(peek(props.name + count("x")))', seed: "Annx", boxes: ["Annx"], counts: ["x"], instance: true },
  // (2026-12-16) an instance given to another setup call that waits for the same value: the second call's pass read the
  // first one's before it had been run again, and made its instance from nothing
  { name: "an instance given to another", body: 'inner = makeBox(peek(props.name))\nouter = makeBox(peek(inner.value))\nbox = { value: outer.value }', seed: "Ann", boxes: ["Ann", "Ann"], instance: true },
  { name: "an instance, an alias and a closure given to another", body: 'n = props.name\ninner = makeBox(peek(n))\nouter = makeBox({ at: inner, n: peek(n), f: () => peek(props.name) })\nbox = { value: `${outer.value.at.value}${outer.value.n}${outer.value.f()}` }', seed: "AnnAnnAnn", boxes: ["Ann", { at: { value: "Ann" }, n: "Ann" }], instance: true },
  { name: "three instances in a chain", body: 'n = props.name\na = makeBox(peek(n))\nb = makeBox(peek(a.value + "1"))\nc = makeBox(peek(b.value + n))\nbox = { value: c.value }', seed: "Ann1Ann", boxes: ["Ann", "Ann1", "Ann1Ann"], instance: true },
  { name: "near neighbour: closure reading nothing pending", body: 'o = { get: () => count("fixed") }\nq = o\na = q.get\nbox = makeBox(peek(a()))', seed: "fixed", boxes: ["fixed"], counts: ["fixed"], instance: false },
  { name: "near neighbour: a factory's record reading nothing pending", body: 'factory = () => ({ get: () => count("fixed") })\no = factory()\nbox = makeBox(peek(o.get.call(null)))', seed: "fixed", boxes: ["fixed"], counts: ["fixed"], instance: false },
];
// (2026-12-15) seeded compositions of the ways a call may reach a closure that reads the pending prop: factories, records,
// a factory's record, Function.prototype adapters, an item, a choice, a local function that calls what it is given. Each
// must wait and show "Ann" with one call; its twin reading a constant is made at once. E4_SEED / E4_CASES pick the programs.
{
  let a = Number(process.env.E4_SEED ?? 20261215) >>> 0;
  const rand = n => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n); };
  const wraps = [
    (c, i) => [`f${i} = () => ${c}`, `f${i}()`],
    (c, i) => [`o${i} = { get: ${c} }`, `o${i}.get`],
    (c, i) => [`m${i} = () => ({ get: ${c} })`, `m${i}().get`],
    (c, i) => [`run${i} = (k) => () => k()`, `run${i}(${c})`],
    (c) => [null, `[${c}][0]`],
    (c) => [null, `(on ? ${c} : ${c})`],
    (c) => [null, `(${c}).bind(null)`],
  ];
  const finals = [c => `(${c})()`, c => `(${c}).call(null)`, c => `(${c}).apply(null, [])`];
  for (let n = 0; n < Number(process.env.E4_CASES ?? 4); n++) {
    const make = read => {
      let c = `() => count(${read})`; const decls = ["source on := true"]; const shape = [];
      for (let i = 0, d = 1 + rand(3); i < d; i++) { const w = rand(wraps.length); const [decl, next] = wraps[w](c, i); if (decl) decls.push(decl); c = next; shape.push(w); }
      const f = rand(finals.length);
      return { body: `${decls.join("\n")}\nbox = makeBox(peek(${finals[f](c)}))`, shape: `${shape.join(".")}:${f}` };
    };
    const save = a; const live = make("props.name"); a = save; const fixed = make('"fixed"');
    cases.push({ name: `seeded composition ${live.shape}`, body: live.body, seed: "Ann", boxes: ["Ann"], counts: ["Ann"], instance: true });
    cases.push({ name: `seeded composition ${fixed.shape}, reading a constant`, body: fixed.body, seed: "fixed", boxes: ["fixed"], counts: ["fixed"], instance: false });
  }
}
let pass = 0, fail = 0;
const check = (name, ok, detail) => { if (ok) pass++; else fail++; console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : `\n  ${String(detail).slice(0, 900)}`}`); };
const { createApp } = await import(pathToFileURL(path.join(ws, "node_modules/@reactivescript/runtime/dist/server.js")).href);
const { generateHydrationScript } = await import(pathToFileURL(path.join(ws, "node_modules/@solidjs/web/dist/server.js")).href);
let seq = 0;
async function compile(src) {
  const name = `p${++seq}`, file = path.join(ws, `${name}.rx`); writeFileSync(file, src);
  const gen = { name };
  for (const t of ["dom", "ssr"]) {
    const out = JSON.parse(app(file, t));
    if (!out.modules) throw new Error(`${name} (${t}): ${JSON.stringify(out.diagnostics ?? out.error)}`);
    gen[t] = path.join(ws, `${name}.${t}.mjs`); writeFileSync(gen[t], Object.values(out.modules)[0].code);
  }
  writeFileSync(path.join(ws, `${name}.entry.mjs`), `import { createApp } from "@reactivescript/runtime";
import main from "./${name}.dom.mjs";
const root = document.getElementById("app");
const app = createApp({ root });
try { window.dispose = app.mount(main(app), root.hasChildNodes()); } catch (e) { console.error("mount threw: " + e.message); }
window.__mounted = true;
`);
  gen.client = path.join(ws, `${name}.client.js`);
  await build({ entryPoints: [path.join(ws, `${name}.entry.mjs`)], outfile: gen.client, bundle: true, format: "iife", platform: "browser", conditions: ["development"], tsconfig: path.join(ws, "tsconfig.json"), logLevel: "error" });
  return gen;
}
async function serve(gen) {
  const main = (await import(pathToFileURL(gen.ssr).href)).default;
  const http = createServer((req, res) => {
    if (req.url === "/app.js") { res.setHeader("content-type", "text/javascript"); return res.end(readFileSync(gen.client)); }
    res.setHeader("content-type", "text/html");
    res.write(`<!doctype html><html><head>${generateHydrationScript()}</head><body><div id="app">`);
    if (req.url.includes("fresh")) return res.end(`</div><script src="/app.js"></script></body></html>`);
    let first = true;
    const a = createApp({ request: new Request(`http://localhost${req.url}`) });
    a.stream(main(a), { write: s => { res.write(s); if (first) { first = false; res.write(`</div><script src="/app.js"></script>`); } }, end: () => res.end("</body></html>") });
  });
  await new Promise(r => http.listen(0, "127.0.0.1", r));
  return { base: `http://127.0.0.1:${http.address().port}/`, close: () => http.close(), main };
}
async function serverRender(main) {
  globalThis.__e4 = undefined;
  let html = "";
  const a = createApp({ request: new Request("http://localhost/") });
  await new Promise(res => { a.stream(main(a), { write: c => { html += c; }, end: res }); setTimeout(res, 3000); });
  const text = html.replace(/<script[\s\S]*?<\/script>/g, "").replace(/<!--.*?-->/g, "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
  return { html, text, calls: JSON.parse(JSON.stringify(globalThis.__e4 ?? { boxes: [], counts: [], parses: [], cleanups: 0 })) };   // as the page's: a function as null
}
const browser = await chromium.launch();
async function open(url) {
  const page = await browser.newPage();
  const said = [];
  page.on("console", m => { if (m.type() === "warning" || m.type() === "error") said.push(m.text()); });
  page.on("pageerror", e => said.push(`pageerror: ${e.message}`));
  await page.goto(url);
  await page.waitForFunction(() => window.__mounted, null, { timeout: 5000 }).catch(() => said.push("never mounted"));
  const text = sel => page.evaluate(s => document.querySelector(s)?.textContent ?? null, sel);
  const calls = () => page.evaluate(() => JSON.parse(JSON.stringify(globalThis.__e4 ?? { boxes: [], counts: [], parses: [], cleanups: 0 })));
  const until = async (f, ms = 3000) => { for (const t0 = Date.now(); Date.now() - t0 < ms;) { if (await f()) return true; await page.waitForTimeout(25); } return false; };
  return { page, said, text, calls, until };
}
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const boxesOk = (c, got) => c.boxes === "one function" ? got.length === 1 && got[0] === null : eq(got, c.boxes);   // a function crosses JSON as null
const callsOk = (c, got) => boxesOk(c, got.boxes) && eq(got.counts, c.counts ?? []) && eq(got.parses, c.parses ?? []);
const shown = async (o, c) => { await o.until(async () => (await o.text("#seed")) !== null || (await o.text("#failed")) !== null); return (await o.text("#seed")) ?? `failed: ${await o.text("#failed")}`; };

try {
  for (const c of cases.filter(c => !process.env.E4_ONLY || c.name.includes(process.env.E4_ONLY))) {
    // `.call`, `.apply` and `.bind` of a closure are refused by form (R-io-5a): such a seeded program is checked for that,
    // and runs as the plain call. The record's two cases stay as written: what their field's function does is known to be
    // nothing a rule asks about
    const direct = !c.name.startsWith("seeded") ? c.body : c.body.replaceAll(".bind(null)", "").replaceAll(".call(null)", "()").replaceAll(".apply(null, [])", "()");
    if (direct !== c.body) {
      const said = await compile(program(c.body)).then(() => "accepted", e => e.message);
      check(`${c.name}: the adapter is refused (FUNCTION_ADAPTER), the plain call runs`, /"code":"FUNCTION_ADAPTER"/.test(said), said);
    }
    const gen = await compile(program(direct));
    const dom = readFileSync(gen.dom, "utf8");
    if (c.instance !== undefined) check(`${c.name}: the setup call ${c.instance ? "waits" : "is made at once"} (${/__rt\.instance\(/.test(dom) ? "__rt.instance" : "a plain call"})`, /__rt\.instance\(/.test(dom) === c.instance, dom.slice(0, 1200));
    const s = await serve(gen);
    // fresh: the client alone, the prop pending as the component is set up
    {
      const o = await open(s.base + "?fresh");
      const got = await shown(o, c); await o.page.waitForTimeout(100);
      const calls = await o.calls();
      check(`${c.name}, fresh: shows "${c.seed}", host calls ${JSON.stringify({ boxes: c.boxes, counts: c.counts ?? [], parses: c.parses ?? [] })} (got "${got}", ${JSON.stringify(calls)})`,
        got === c.seed && callsOk(c, calls) && !o.said.length, o.said.join(" | "));
      // a later prop: the instance is not made again, its arguments not evaluated again
      if (c.instance !== false) {
        await o.page.click("#next");
        await o.until(async () => (await o.text("#name")) === "Bo");
        await o.page.waitForTimeout(100);
        const after = await o.calls();
        check(`${c.name}, fresh: a later prop ("Bo") leaves the instance and its calls as they were (${await o.text("#seed")}, ${JSON.stringify(after)})`,
          (await o.text("#name")) === "Bo" && (await o.text("#seed")) === c.seed && callsOk(c, after) && !o.said.length, o.said.join(" | "));
      }
      await o.page.close();
    }
    // the server's render, then the client hydrating it
    {
      const r = await serverRender(s.main);
      check(`${c.name}, server: renders "${c.seed}" with the same calls (${JSON.stringify(r.calls)})`, r.text.includes(c.seed) && callsOk(c, r.calls), r.text);
      const o = await open(s.base);
      const got = await shown(o, c); await o.page.waitForTimeout(100);
      const calls = await o.calls();
      check(`${c.name}, hydrated: shows "${c.seed}", the client's calls as fresh, nothing reported (got "${got}", ${JSON.stringify(calls)})`,
        got === c.seed && callsOk(c, calls) && !o.said.length, o.said.join(" | "));
      await o.page.close();
    }
    s.close();
  }
  // a rejection: the boundary shows it, nothing is made or called — a closure's read, and the prop's own peek
  for (const [how, body, counted] of [["", 'a = () => count(props.name)\nbox = makeBox(peek(a()))', ["Ann"]], [" (a peek)", "box = makeBox(peek(props.name))", []]]) {
    const gen = await compile(program(body, 0));
    const s = await serve(gen);
    const o = await open(s.base + "?fresh");
    const ok = await o.until(async () => (await o.text("#failed")) === "no profile 0");
    const calls = await o.calls();
    check(`rejection${how}, fresh: the boundary shows "no profile 0", no box, no call (${JSON.stringify(calls)})`, ok && calls.boxes.length === 0 && calls.counts.length === 0, await o.page.textContent("#app"));
    await o.page.close();
    const r = await serverRender(s.main);
    check(`rejection${how}, server: the boundary's fallback (Solid masks a server error's text), no box (${JSON.stringify(r.calls)})`, /Internal Server Error|no profile 0/.test(r.text) && r.calls.boxes.length === 0, r.text);
    s.close();
  }
  // disposal: gone before the value answers (nothing made); made, then gone (its cleanup runs once)
  for (const [how, body, counted] of [["", 'a = () => count(props.name)\nbox = makeTracked(peek(a()))', ["Ann"]], [" (a peek)", "box = makeTracked(peek(props.name))", []]]) {
    const gen = await compile(program(body));
    const s = await serve(gen);
    let o = await open(s.base + "?fresh");
    await o.page.click("#close");
    await o.page.waitForTimeout(600);
    let calls = await o.calls();
    check(`gone before the value answers${how}: nothing made, nothing called, nothing reported (${await o.text("#gone")}, ${JSON.stringify(calls)})`, (await o.text("#gone")) === "gone" && calls.boxes.length === 0 && calls.counts.length === 0 && !o.said.length, o.said.join(" | "));
    await o.page.close();
    o = await open(s.base + "?fresh");
    await o.until(async () => (await o.text("#seed")) === "Ann");
    await o.page.click("#close");
    await o.until(async () => (await o.text("#gone")) === "gone");
    await o.page.waitForTimeout(100);
    calls = await o.calls();
    check(`made, then gone${how}: one instance, its cleanup run once (${JSON.stringify(calls)})`, eq(calls.boxes, ["Ann"]) && eq(calls.counts, counted) && calls.cleanups === 1 && !o.said.length, o.said.join(" | "));
    await o.page.close();
    // hydrated, then gone: its cleanup runs once
    o = await open(s.base);
    await o.until(async () => (await o.text("#seed")) === "Ann");
    await o.page.click("#close");
    await o.until(async () => (await o.text("#gone")) === "gone");
    await o.page.waitForTimeout(100);
    calls = await o.calls();
    check(`hydrated, made, then gone${how}: one instance, its cleanup run once (${JSON.stringify(calls)})`, eq(calls.boxes, ["Ann"]) && eq(calls.counts, counted) && calls.cleanups === 1 && !o.said.length, o.said.join(" | "));
    await o.page.close();
    s.close();
  }
  // (2026-12-15, soundness round) a setup call that fails as it is made: the boundary reports it, fresh, on the server and
  // hydrated, and it is made once (before, the server's late attempt and the view's read each made it)
  for (const [how, body] of [["", 'a = () => count(props.name)\nbox = makeStrict(peek(a()))'], [" (a peek)", "box = makeStrict(peek(props.name))"]]) {
    const gen = await compile(program(body).replace('  <div>{if open', '  <button id="retry" onClick={() => { open := true }}>retry</button>\n  <div>{if open'));
    const s = await serve(gen);
    // Disposing the failed owner and opening a new one with another input
    // must neither replay Ann nor keep the prior owner's cached failure.
    const recover = async (o, before, mode) => {
      await o.page.click("#close");
      const gone = await o.until(async () => (await o.text("#gone")) === "gone");
      await o.page.click("#next");
      await o.page.click("#retry");
      const ready = await o.until(async () => (await o.text("#seed")) === "Bo");
      await o.page.waitForTimeout(100);
      const after = await o.calls();
      check(`a failing setup call${how}, ${mode}: remount succeeds once with the new input`,
        gone && ready && eq(after.boxes, [...before.boxes, "Bo"]) && !o.said.some(t => /hydrat/i.test(t)), JSON.stringify({ before, after, said: o.said }));
    };
    let o = await open(s.base + "?fresh");
    let ok = await o.until(async () => (await o.text("#failed")) === "strict Ann");
    await o.page.waitForTimeout(100);
    let calls = await o.calls();
    check(`a failing setup call${how}, fresh: the boundary shows "strict Ann", made once (${await o.page.textContent("#app")}, ${JSON.stringify(calls.boxes)})`, ok && calls.boxes.length === 1, o.said.join(" | "));
    await recover(o, calls, "fresh");
    await o.page.close();
    const r = await serverRender(s.main);
    check(`a failing setup call${how}, server: the boundary's fallback, made once (${JSON.stringify(r.calls)})`, /Internal Server Error|strict Ann/.test(r.text) && r.calls.boxes.length === 1, r.text);
    o = await open(s.base);
    ok = await o.until(async () => /strict Ann|Internal Server Error/.test((await o.text("#failed")) ?? ""));
    const hydErr = o.said.filter(t => /hydrat/i.test(t));
    await o.page.waitForTimeout(100);
    calls = await o.calls();
    check(`a failing setup call${how}, hydrated: the boundary's fallback, made at most once, no hydration mismatch (${JSON.stringify(calls.boxes)})`, ok && !hydErr.length && calls.boxes.length <= 1, o.said.join(" | "));
    await recover(o, calls, "hydrated");
    await o.page.close();
    s.close();
  }
  // (2026-12-21, RG-1c) a region over a null test is numbered on the server as in the browser: hydration takes every element
  // it holds and what follows it (before, the server ran its content outside the region, and the browser made it again)
  for (const id of [0, 3]) {
    const gen = await compile(`component Named(props: { id: number | null, label?: string }) {
  <section>{if props.id != null { <b id="at" class={"n" + props.id}>{props.id}</b> } else { <i>none</i> }}{if props.label === undefined { <u>no label</u> } else { <u>{props.label}</u> }}</section>
}
export default component App() {
  source id: number | null := ${id}
  <button id="up" onClick={() => { id := v => (v ?? 0) + 1 }}>up</button><button id="none" onClick={() => { id := null }}>none</button>
  {if id !== null { <Named id={id} /><p id="seed">{"row " + id}</p> }}
  {if id != null { <Named id={null} label="x" /> }}<p id="after">end</p>
}
`);
    const s = await serve(gen), o = await open(s.base);
    const kept = await o.page.evaluate(() => { document.querySelector("#seed").dataset.kept = "1"; return document.querySelectorAll("section").length; });
    await o.page.click("#up");
    const ok = await o.until(async () => (await o.text("#seed")) === "row " + (id + 1));
    check(`a region over a null test, id ${id}, hydrated: its elements are the server's (${await o.text("#seed")}, ${kept} sections)`, ok && kept === 2 && (await o.text("#at")) === String(id + 1) && await o.page.evaluate(() => document.querySelector("#seed").dataset.kept === "1") && !o.said.length, o.said.join(" | "));
    await o.page.click("#none");
    check(`a region over a null test, id ${id}: null closes it`, await o.until(async () => (await o.text("#seed")) === null) && !o.said.length, o.said.join(" | "));
    await o.page.close(); s.close();
  }
  // (2026-12-21, R-io-5b) several questions and one wait, by `Promise.all` and by a JS function declared to take the list of
  // promises: the server's answer is the one the browser shows, and it asks nothing again (before, the list of promises was
  // a value of its own, which the browser made afresh). `load` is a helper of this file that awaits.
  for (const [how, ask, want] of [
    ["Promise.all over a helper", "Promise.all(ids.map(id => load(id)))", "Ann,Bo"], ["Promise.all, a list", "Promise.all([load(2), fetchName(1)])", "Bo,Ann"],
    ["a declared helper over a helper", "settled(ids.map(id => load(id)))", "Ann,Bo"], ["a declared helper over the host's own", "settled(ids.map(id => fetchName(id)))", "Ann,Bo"],
  ]) {
    const gen = await compile(`import { fetchName, settled } from "./host.js"
fn load(id: number) => await fetchName(id) catch => "?"
export default component App() {
  source ids := [1, 2]
  <button id="next" onClick={() => { ids := [2] }}>next</button>
  {errored fallback(e) { <p id="failed">{e.message}</p> } { loading fallback { <p id="wait">loading</p> } { names = await ${ask}
    <p id="seed">{names.join()}</p> } }}
}
`);
    const s = await serve(gen), asks = async o => (await o.page.evaluate(() => globalThis.__e4?.asks ?? [])).sort().join();
    let o = await open(s.base + "?fresh");
    let ok = await o.until(async () => (await o.text("#seed")) === want);
    await o.page.waitForTimeout(300);
    check(`${how}, fresh: each question asked once (${await o.text("#seed")}, asked ${await asks(o)})`, ok && (await asks(o)) === "1,2" && !o.said.length, o.said.join(" | "));
    await o.page.close();
    o = await open(s.base);
    ok = await o.until(async () => (await o.text("#seed")) === want);
    await o.page.waitForTimeout(400);
    check(`${how}, hydrated: the server's answer, and nothing asked again (${await o.text("#seed")}, asked ${JSON.stringify(await asks(o))})`, ok && (await asks(o)) === "" && !o.said.length, o.said.join(" | "));
    if (ask.includes("ids")) {
      await o.page.click("#next");
      ok = await o.until(async () => (await o.text("#seed")) === "Bo");
      check(`${how}, hydrated: a new list asks its own questions (${await o.text("#seed")}, asked ${await asks(o)})`, ok && (await asks(o)) === "2" && !o.said.length, o.said.join(" | "));
    }
    await o.page.close();
    s.close();
  }
} catch (e) { fail++; console.log(`✗ ${e.stack ?? e}`); }
await browser.close();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
