// 10 SV-7c (2026-12-13): a text hole checked as the page hydrates. Solid adopts the server's text node for a string
// without comparing it, so a value computed differently on the two machines kept the server's text silently (the
// benchmark's ssr-divergence). In a development build the runtime's `hole` (ref/compile/rt-web.ts), which DOM output
// takes as its `insert` (compile/jsx.ts, emit.rs `checked_holes`), compares each text hole's first value with the
// server's text while the page hydrates. This streams a page from the server runtime, hydrates it in Chromium and checks:
//  - a page whose texts agree raises nothing, in every shape a text hole takes: a hole beside static text (marker
//    region), a hole that is its element's only child, an empty string, a number, a JSON-formatted record, a `\r\n`
//    the HTML parser rewrites, a `<pre>` whose first newline the parser drops, rows of a keyed list, a component's prop,
//    and an async answer streamed after the shell under a loading region;
//  - the page then updates in the browser (a click writes the sources), still with nothing reported;
//  - a `pure` JS call that answers differently on each side warns HYDRATION_MISMATCH once, in development, and the
//    page shows the browser's text, which a later write still updates; a production build reports nothing;
//  - DOM output carries the rewrite (Rust and the reference emit the same module).
// Needs the crate's Node-API build (`npm run build` in compiler/), the runtime's build (runtime/dist),
// ref/node_modules (Solid) and Playwright's Chromium.   node compiler/test/ssr-text.mjs
import { createRequire } from "node:module";
import { cpSync, mkdirSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../..");
const require = createRequire(import.meta.url);
const { app } = require("../index.js");
const { chromium } = require("playwright");
const { build } = createRequire(path.join(repo, "runtime/package.json"))("esbuild");
const ws = path.join(here, ".out/ssr-text"); rmSync(ws, { recursive: true, force: true });
mkdirSync(path.join(ws, "node_modules/@reactivescript/runtime"), { recursive: true });
for (const d of readdirSync(path.join(repo, "ref/node_modules")).filter(f => !f.startsWith("."))) symlinkSync(path.join(repo, "ref/node_modules", d), path.join(ws, "node_modules", d), "dir");
// a copy, not a link: the runtime's own node_modules would give the client bundle a second Solid
for (const f of ["package.json", "dist"]) cpSync(path.join(repo, "runtime", f), path.join(ws, "node_modules/@reactivescript/runtime", f), { recursive: true });
writeFileSync(path.join(ws, "package.json"), JSON.stringify({ type: "module" }));
// one tsconfig for every file: solid-next's own maps solid-js to its sources, a second copy of Solid in the bundle
writeFileSync(path.join(ws, "tsconfig.json"), "{}");
writeFileSync(path.join(ws, "env.d.rx"), [
  "export pure fn whereNow(): string",
  "export pure fn twoLines(): string",
  "export pure fn later(): Promise<string>",
  "",
].join("\n"));
writeFileSync(path.join(ws, "env.js"), [
  'export const whereNow = () => (typeof window === "undefined" ? "the server" : "the browser");',
  'export const twoLines = () => "one\\r\\ntwo";',
  'export const later = () => new Promise(r => setTimeout(() => r("streamed"), typeof window === "undefined" ? 300 : 0));',
  "",
].join("\n"));
const agree = `import { twoLines, later } from "./env.js"

component Item(props: { label: string }) {
  <li class="item">{props.label}</li>
}

export default component App() {
  source n := 2
  source name := "Ann"
  source rows := [{ id: 1, label: "a" }, { id: 2, label: "b" }]
  rec = { n: n }
  answer = await later()
  panic = len(rows) > 1 ? fail("only the server's log sees this") : 0
  <div>
    {errored fallback(e) { <p class="panic">error: {e.message}</p> } { <p class="panic">{panic}</p> }}
    <h1>count {n} and {n * 10}!</h1>
    <span class="name">{name}</span>
    <p class="empty">[{""}]</p>
    <p class="rec">{rec}</p>
    <p class="lines">{twoLines()}</p>
    <pre>{"\\nindented"}</pre>
    <ul>{for r in rows { <Item label={r.label} /> }}</ul>
    {errored fallback(e) { <p class="later">failed</p> } { loading fallback { <p class="later">waiting</p> } { <p class="later">answer: {answer}</p> } }}
    <button onClick={() => { n := n + 1; name := "Bo"; rows := [{ id: 3, label: "c" }] }}>+</button>
  </div>
}
`;
const differ = `import { whereNow, later } from "./env.js"

export default component App() {
  source n := 0
  answer = await later()
  <div>
    {errored fallback(e) { <p>failed</p> } { loading fallback { <p class="late">waiting</p> } { <p class="late">{answer} from {whereNow()}</p> } }}
    <h1>Hello from {whereNow()}</h1>
    <span class="where">{whereNow()}</span>
    <p class="n">{n}</p>
    <button onClick={() => { n := n + 1 }}>+</button>
  </div>
}
`;

let pass = 0, fail = 0;
const check = (name, ok, detail) => { if (ok) pass++; else fail++; console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : `\n  ${String(detail).slice(0, 900)}`}`); };
const { createApp, generateHydrationScript } = await import(pathToFileURL(path.join(ws, "node_modules/@reactivescript/runtime/dist/server.js")).href);

/** Compile `src` both ways, bundle the client (development or production Solid), and serve the streamed page. */
async function serve(name, src, dev) {
  const file = path.join(ws, `${name}.rx`); writeFileSync(file, src);
  const gen = {};
  for (const t of ["ssr", "dom"]) {
    const out = JSON.parse(app(file, t));
    if (out.diagnostics || out.error) throw new Error(`${name} (${t}): ${JSON.stringify(out.diagnostics ?? out.error)}`);
    gen[t] = path.join(ws, `${name}.${t}.mjs`); writeFileSync(gen[t], Object.values(out.modules)[0].code);
  }
  const entry = path.join(ws, `${name}.entry.mjs`);
  writeFileSync(entry, `import { createApp } from "@reactivescript/runtime";\nimport main from "./${name}.dom.mjs";\nconst app = createApp({ root: document.getElementById("app") });\napp.mount(main(app), true);\nwindow.__hydrated = true;\n`);
  const out = path.join(ws, `${name}.${dev ? "dev" : "prod"}.js`);
  await build({ entryPoints: [entry], outfile: out, bundle: true, format: "esm", platform: "browser", conditions: dev ? ["development"] : [], tsconfig: path.join(ws, "tsconfig.json"), logLevel: "error" });
  const server = (await import(pathToFileURL(gen.ssr).href)).default;
  let firstChunk = "";
  const http = createServer((req, res) => {
    if (req.url === "/app.js") { res.setHeader("content-type", "text/javascript"); return res.end(require("node:fs").readFileSync(out)); }
    res.setHeader("content-type", "text/html");
    res.write(`<!doctype html><html><head>${generateHydrationScript()}</head><body><div id="app">`);
    let first = true;
    const a = createApp({ request: new Request(`http://localhost${req.url}`) });
    a.stream(server(a), { write: s => { res.write(s); if (first) { first = false; firstChunk = s; res.write(`</div><script type="module" src="/app.js"></script>`); } }, end: () => res.end("</body></html>") });
  });
  await new Promise(r => http.listen(0, "127.0.0.1", r));
  return { base: `http://127.0.0.1:${http.address().port}/`, close: () => http.close(), dom: gen.dom, first: () => firstChunk };
}

const browser = await chromium.launch();
async function open(base) {
  const page = await browser.newPage();
  const said = [];
  const all = [];
  page.on("console", m => { all.push(`${m.type()}: ${m.text()}`); if (m.type() === "warning" || m.type() === "error") said.push(m.text()); });
  page.on("pageerror", e => said.push(`pageerror: ${e.message}`));
  page.on("requestfailed", r => said.push(`failed: ${r.url()}`)); page.on("response", r => { if (r.status() >= 400) said.push(`${r.status()}: ${r.url()}`); });
  await page.goto(base);
  try { await page.waitForFunction(() => window.__hydrated, null, { timeout: 5000 }); }
  catch (e) { throw new Error(`not hydrated: ${all.join(" | ")} | ${said.join(" | ")}`); }
  await page.waitForTimeout(400);
  return { page, said, text: sel => page.evaluate(s => document.querySelector(s)?.textContent, sel) };
}

try {
  // agreeing texts: nothing reported, before and after a client update
  {
    const s = await serve("agree", agree, true);
    const { page, said: all, text } = await open(s.base);
    // the program's own panic, which Solid's development build logs where its boundary catches it, is not a report
    const said = { get length() { return all.filter(m => !/only the server's log sees this/.test(m)).length; }, join: sep => all.filter(m => !/only the server's log sees this/.test(m)).join(sep), some: f => all.some(f) };
    check("the shell held the fallback, and the answer was streamed after it", /waiting/.test(s.first()) && !/streamed/.test(s.first()), s.first());
    const seen = { h1: await text("h1"), name: await text(".name"), empty: await text(".empty"), rec: await text(".rec"), lines: await text(".lines"), pre: await text("pre"), items: await page.evaluate(() => [...document.querySelectorAll(".item")].map(e => e.textContent).join(",")), later: await text(".later") };
    check(`hydrated, every text as the server sent it (${JSON.stringify(seen)})`, seen.h1 === "count 2 and 20!" && seen.name === "Ann" && seen.empty === "[]" && seen.rec === '{"n":2}' && seen.lines === "one\ntwo" && seen.pre === "indented" && seen.items === "a,b" && seen.later === "answer: streamed", JSON.stringify(seen));
    check("no warning while texts that agree hydrate (marker regions, a sole child, empty, a number, a record, \\r\\n, <pre>, a list, a prop, a streamed answer)", said.length === 0, said.join("\n"));
    check(`a failure's fallback is not compared: the server sends it redacted (SV-5b) (${await text(".panic")})`, /^error: /.test(await text(".panic") ?? "") && !said.some(m => /HYDRATION_MISMATCH/.test(m)), `${await text(".panic")} | ${said.join(" | ")}`);
    await page.click("button"); await page.waitForTimeout(200);
    const after = { h1: await text("h1"), name: await text(".name"), rec: await text(".rec"), items: await page.evaluate(() => [...document.querySelectorAll(".item")].map(e => e.textContent).join(",")) };
    check(`a click updates every hole in the browser (${JSON.stringify(after)})`, after.h1 === "count 3 and 30!" && after.name === "Bo" && after.rec === '{"n":3}' && after.items === "c", JSON.stringify(after));
    check("and still nothing reported", said.length === 0, said.join("\n"));
    await page.close(); s.close();
  }
  // a text the two machines compute differently
  for (const dev of [true, false]) {
    const s = await serve(`differ-${dev ? "dev" : "prod"}`, differ, dev);
    const { page, said, text } = await open(s.base);
    const mism = said.filter(m => /HYDRATION_MISMATCH/.test(m));
    if (dev) {
      check(`development: each differing text warns HYDRATION_MISMATCH, one in the streamed fragment too (${mism.length})`, mism.length === 3 && said.length === 3 && mism.every(m => /"the server".*"the browser"/.test(m)), said.join("\n"));
      check(`development: the page shows the browser's text (${await text("h1")} | ${await text(".where")} | ${await text(".late")})`, (await text("h1")) === "Hello from the browser" && (await text(".where")) === "the browser" && (await text(".late")) === "streamed from the browser", await text("#app"));
    } else {
      check("production: nothing is compared or reported", said.length === 0, said.join("\n"));
      check(`production: the server's text stays, as Solid adopts it (${await text("h1")} | ${await text(".late")})`, (await text("h1")) === "Hello from the server" && (await text(".late")) === "streamed from the server", await text("#app"));
    }
    await page.click("button"); await page.waitForTimeout(200);
    check(`${dev ? "development" : "production"}: a later write still updates its hole (${await text(".n")})`, (await text(".n")) === "1", await text("#app"));
    if (dev) {
      const code = (await import("node:fs")).readFileSync(s.dom, "utf8");
      check("DOM output takes its insert from the runtime", code.includes("let _$insert = _$insert$;") && /export default function main\(__rt\) \{ _\$insert = __rt\.hole\?\.\(_\$insert\$\) \?\? _\$insert\$;/.test(code), code.slice(0, 600));
    }
    await page.close(); s.close();
  }
} catch (e) { fail++; console.log(`✗ ${e.stack ?? e}`); }
await browser.close();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
