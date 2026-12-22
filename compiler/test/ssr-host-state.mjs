// SV-2a, G10 (ports/tanstack-solid-query): on the server an equation is read where the view reads it, as on the client
// at that instant. A library's state that changes on the server when one of its own questions lands (a query whose
// flags flip when its fetch answers) is read by a `.rx` equation that reads nothing pending: Solid's server memo
// computes once, when it is created, and kept the value from before the landing — the HTML said "no" where the client,
// taking over with the answer, says "yes" (HYDRATION_MISMATCH). The equation is a function of what it reads (R-io-3),
// so reading it again later in the request is the same computation, done once its inputs have their later value.
//  - a sync equation over the library's flag, read where the landed region reads it (a hole that waits for the
//    library's data; Solid's server renders a hole that does not wait at once, in the shell), renders the landed value;
//  - the shell, rendered before the landing, keeps the earlier value (the client's frame at that instant, SV-1b);
//  - an equation over `.rx` sources only is computed once per synchronous render pass (a counter shows it);
//  - an awaiting equation is a question and is asked once (SV-3b).
// Needs the crate's Node-API build (`npm run build` in compiler/), the runtime's build (runtime/dist) and
// ref/node_modules (Solid).   node compiler/test/ssr-host-state.mjs
import { createRequire } from "node:module";
import { cpSync, mkdirSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../..");
const { app } = createRequire(import.meta.url)("../index.js");
const ws = path.join(here, ".out/ssr-host-state"); rmSync(ws, { recursive: true, force: true });
mkdirSync(path.join(ws, "node_modules/@reactivescript"), { recursive: true });
for (const d of readdirSync(path.join(repo, "ref/node_modules")).filter(f => !f.startsWith("."))) symlinkSync(path.join(repo, "ref/node_modules", d), path.join(ws, "node_modules", d), "dir");
// a copy, not a link: a linked runtime resolves its own Solid (runtime/node_modules), and two copies of Solid do not
// know each other's NotReadyError, so a pending read in a loading region would end the render
cpSync(path.join(repo, "runtime/dist"), path.join(ws, "node_modules/@reactivescript/runtime/dist"), { recursive: true });
cpSync(path.join(repo, "runtime/package.json"), path.join(ws, "node_modules/@reactivescript/runtime/package.json"));
writeFileSync(path.join(ws, "package.json"), JSON.stringify({ type: "module" }));
writeFileSync(path.join(ws, "lib.d.rx"), [
  "export pure fn useHost(): { data: pending string; landed: boolean }",
  "export pure fn ask(id: number): Promise<string>",
  "export pure fn tally(n: number): number",
  "",
].join("\n"));
writeFileSync(path.join(ws, "lib.js"), [
  'import { createMemo, createSignal } from "solid-js";',
  "export const counts = { tally: 0, ask: 0 };",
  "export function useHost() {",
  "  const [landed, setLanded] = createSignal(false);",
  '  const data = createMemo(() => new Promise(r => setTimeout(() => { setLanded(true); r("data"); }, 20)));',
  "  return { get data() { return data(); }, get landed() { return landed(); } };",
  "}",
  'export const ask = (id) => { counts.ask++; return new Promise(r => setTimeout(() => r(`a${id}`), 10)); };',
  "export const tally = (n) => { counts.tally++; return n * 2; };",
  "",
].join("\n"));
const head = 'import { useHost, ask, tally } from "./lib.js"\n';
const cases = {
  "a sync equation over the library's flag, read in the landed region": [
    `${head}export default component App() {\n  h = useHost()\n  flag = h.landed ? "yes" : "no"\n  {loading fallback { <p>wait</p> } { <p>{h.data + " " + flag}</p> }}\n}\n`,
    html => /<p>data yes<\/p>/.test(html)],
  "the same equation read in the shell keeps the shell's instant": [
    `${head}export default component App() {\n  h = useHost()\n  flag = h.landed ? "yes" : "no"\n  <i>{flag}</i>\n  {loading fallback { <p>wait</p> } { <p>{h.data + " " + flag}</p> }}\n}\n`,
    html => /<i>no<\/i>/.test(html) && /<p>data yes<\/p>/.test(html)],
  "an equation over sources only is computed once per render pass": [
    `${head}export default component App() {\n  source n := 3\n  d = tally(n)\n  <p>{d} {d} {d}</p>\n}\n`,
    (html, counts) => /<p>6 6 6<\/p>/.test(html) && counts.tally === 1],
  "an awaiting equation is asked once": [
    `${head}export default component App() {\n  source id := 1\n  h = useHost()\n  a = await ask(id) catch (e) => "?"\n  {loading fallback { <p>wait</p> } { <p>{a} {h.data} {a}</p> }}\n}\n`,
    (html, counts) => /<p>a1 data a1<\/p>/.test(html) && counts.ask === 1],
};
const { createApp } = await import(pathToFileURL(path.join(ws, "node_modules/@reactivescript/runtime/dist/server.js")).href);
const lib = await import(pathToFileURL(path.join(ws, "lib.js")).href);
let pass = 0, fail = 0, seq = 0;
const check = (name, ok, detail) => { if (ok) pass++; else fail++; console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : `\n  ${String(detail).slice(0, 700)}`}`); };
const stream = async (main) => {
  let html = "", threw = null;
  const a = createApp({ request: new Request("http://x/") });
  try { await new Promise((res, rej) => { try { a.stream(main(a), { write: c => { html += c; }, end: res }); } catch (e) { rej(e); } setTimeout(res, 1500); }); } catch (e) { threw = e; }
  return { html: html.replace(/<!--.*?-->/g, "").replace(/ _hk=[^ >]*/g, ""), threw };
};
for (const [name, [src, ok]] of Object.entries(cases)) {
  const file = path.join(ws, `a${++seq}.rx`); writeFileSync(file, src);
  const out = JSON.parse(app(file, "ssr"));
  if (out.diagnostics || out.error) { check(name, false, JSON.stringify(out)); continue; }
  const js = path.join(ws, `a${seq}.gen.mjs`); writeFileSync(js, Object.values(out.modules)[0].code.replaceAll('"./lib.js"', JSON.stringify(pathToFileURL(path.join(ws, "lib.js")).href)));
  lib.counts.tally = 0; lib.counts.ask = 0;
  const { html, threw } = await stream((await import(pathToFileURL(js).href)).default);
  check(`${name} (${JSON.stringify(html.replace(/<script[\s\S]*?<\/script>/g, "").slice(0, 120))}, ${JSON.stringify(lib.counts)})`, !threw && ok(html, lib.counts), (threw ? (await import("node:util")).inspect(threw, { depth: 4 }) : html));
}
rmSync(ws, { recursive: true, force: true });
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
