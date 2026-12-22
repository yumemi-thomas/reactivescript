// examples/edits as a reader runs it: its own vite.config, entry and in-page server, with @reactivescript/edits as built in
// packages/edits/dist, under Vite's dev server and from its build, in Chromium. The first check is that this dist is what
// the sources build today: a dist kept from an older compiler is how an example fails while every other test passes.
// Needs the crate's release build, the Node-API one, runtime/dist, packages/edits/dist (`rxc build --lib packages/edits`)
// and a Solid plugin that loads `.rx` (as test/vite.mjs finds one: run that first, or set SOLID_VITE_PLUGIN).
// Usage: node compiler/test/edits-vite.mjs
import { readdirSync, mkdirSync, rmSync, symlinkSync, cpSync, readFileSync, existsSync, realpathSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
import { install, repo } from "./edits-kit.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
let pass = 0, fail = 0;
const check = (name, ok, got) => { ok ? pass++ : fail++; console.log(`${ok ? "  ✓" : "  ✗"} ${name}${ok ? "" : `\n      ${JSON.stringify(got)?.slice(0, 900)}`}`); };
const done = async () => { console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0); };

// ---- the package's dist is what its sources build
const lib = path.join(install("edits-vite-package"), "package");
const dist = path.join(repo, "packages/edits/dist");
const files = (dir, at = "") => existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).flatMap(f => f.isDirectory() ? files(path.join(dir, f.name), at + f.name + "/") : [at + f.name]).sort() : [];
const stale = [...new Set([...files(path.join(lib, "dist")), ...files(dist)])].filter(f => { const [a, b] = [path.join(lib, "dist", f), path.join(dist, f)]; return !existsSync(a) || !existsSync(b) || readFileSync(a, "utf8") !== readFileSync(b, "utf8"); });
check("packages/edits/dist is what packages/edits/src builds (else: rxc build --lib packages/edits)", !stale.length, stale);
if (stale.length) await done();

// ---- the project: the example's files, and what its package.json names, installed
const store = path.resolve(process.env.SOLID_NEXT ?? path.join(repo, "../solid-next"), "node_modules/.pnpm");
const installed = path.join(store, readdirSync(store).filter(d => d.startsWith("@solidjs+vite-plugin@")).sort().pop(), "node_modules/@solidjs/vite-plugin"), deps = path.resolve(installed, "../..");
const plugin = [process.env.SOLID_VITE_PLUGIN, installed, path.join(here, ".out/.plugin/node_modules/@solidjs/vite-plugin")].find(d => d && existsSync(path.join(d, "dist/esm/index.mjs")) && readFileSync(path.join(d, "dist/esm/index.mjs"), "utf8").includes("@reactivescript/compiler/vite"));
if (!plugin) throw new Error("no Solid plugin that loads .rx: run compiler/test/vite.mjs once, or set SOLID_VITE_PLUGIN");
const dir = path.join(here, ".out/edits-vite"), nm = path.join(dir, "node_modules"); rmSync(dir, { recursive: true, force: true }); mkdirSync(path.join(nm, "@reactivescript"), { recursive: true });
for (const d of readdirSync(deps)) {
  if (!d.startsWith("@")) { symlinkSync(path.join(deps, d), path.join(nm, d)); continue; }
  mkdirSync(path.join(nm, d), { recursive: true });
  for (const e of readdirSync(path.join(deps, d))) if (d + "/" + e !== "@solidjs/vite-plugin") symlinkSync(path.join(deps, d, e), path.join(nm, d, e));
}
symlinkSync(path.resolve(plugin), path.join(nm, "@solidjs/vite-plugin"));
if (!existsSync(path.join(nm, "@solidjs/signals"))) symlinkSync(realpathSync(path.join(deps, "solid-js/node_modules/@solidjs/signals")), path.join(nm, "@solidjs/signals"));
symlinkSync(path.join(repo, "compiler"), path.join(nm, "@reactivescript/compiler"));
for (const [name, from, what] of [["runtime", "runtime", ["package.json", "dist"]], ["edits", "packages/edits", ["package.json", "dist"]]]) for (const f of what) cpSync(path.join(repo, from, f), path.join(nm, "@reactivescript", name, f), { recursive: true });
for (const f of ["src", "index.html", "vite.config.mjs", "package.json", "tsconfig.json"]) cpSync(path.join(repo, "examples/edits", f), path.join(dir, f), { recursive: true });
process.chdir(dir); process.env.RX_TYPECHECK = "0";   // test/edits.mjs type-checks it

const vite = await import(pathToFileURL(path.join(deps, "vite/dist/node/index.js")).href);
const { chromium } = createRequire(path.join(repo, "ref/package.json"))("playwright");
const browser = await chromium.launch();
const common = { root: dir, configFile: path.join(dir, "vite.config.mjs"), logLevel: "warn", clearScreen: false, server: { fs: { strict: false } }, optimizeDeps: { force: true }, build: { outDir: "built", emptyOutDir: true } };

async function drive(kind, url) {
  const page = await browser.newPage(), problems = [];
  // Solid's cost hint about the package's own list of edits (README.md, Cost) is not a fault
  page.on("console", m => { if (["error", "warning"].includes(m.type()) && !m.text().startsWith("[IMMUTABLE_UPDATE_IN_STORE]")) problems.push(m.text().slice(0, 300)); }); page.on("pageerror", e => problems.push(String(e).slice(0, 300)));
  // the example's server takes a random time: here 300 ms for a list, 400 ms for an edit, unless a test sets it
  await page.addInitScript(() => { globalThis.luck = 0; Math.random = () => globalThis.luck; });
  await page.goto(url);
  const rows = async () => (await page.$$eval(".issue .title", bs => bs.map(b => b.textContent))).join(", ");
  const text = async s => (await page.$$eval(s, xs => xs.map(x => x.textContent.replace(/\s+/g, " ").trim()))).join(" | ");
  const until = async (what, ok) => { let got; for (let i = 0; i < 100; i++) { got = await ok(); if (got === true) return check(`${kind}: ${what}`, true); await page.waitForTimeout(30); } check(`${kind}: ${what}`, false, [got, (await page.textContent("#app"))?.replace(/\s+/g, " ")]); };
  const is = (read, want) => async () => { const got = await read(); return got === want || got; };
  const row = t => `.issue:has(.title:text-is("${t}"))`;
  await until("the list loads", is(rows, "Login fails on Safari, Dark mode, Export to CSV"));
  // two edits out, one refused: each on its own
  await page.click(`${row("Dark mode")} .title`); await page.fill(".draft", "no such title"); await page.click(".save");
  await page.click(`${row("Export to CSV")} .remove`);
  await until("both show at once", is(rows, "Login fails on Safari, no such title"));
  await until("the refused one is taken back, the other stays", async () => (await rows()) === "Login fails on Safari, Dark mode" && (await text(".failed li")).includes("the server refused this title"));
  // typed text and the cursor stay in an editor while other edits land
  await page.click(".dismiss"); await page.fill(".draft", "typed, not saved"); await page.focus(".draft");
  await page.evaluate(() => document.querySelector(".issue .remove").click());   // the first issue, without taking the focus
  await until("another edit lands", async () => (await rows()) === "Dark mode" && !(await page.$(".saving")));
  check(`${kind}: the editor keeps what was typed, and the focus`, await page.evaluate(() => document.activeElement.matches(".draft") && document.activeElement.value === "typed, not saved"));
  // a refusal while a filter loads: the list takes 1 000 ms, the edit 400
  await page.fill(".draft", "still no"); await page.click(".save"); await page.evaluate(() => { globalThis.luck = 1; }); await page.click("text=closed");
  await until("the refusal is told while the filter loads", async () => (await text(".failed li")).includes("the server refused this title") && (await text(".filter.on")) === "closed");
  await until("the filter's list is the server's, without the refused title", is(rows, "Dark mode"));
  await page.evaluate(() => { globalThis.luck = 0; });
  await page.click("text=all"); await page.fill(".new", "Print view"); await page.click("form:has(.new) button");
  check(`${kind}: the input is cleared at once`, (await page.inputValue(".new")) === "");
  await until("an issue added while a filter loads is there when it has loaded", async () => (await rows()) === "Dark mode, Print view" && !(await page.$(".saving")));
  check(`${kind}: no errors or warnings`, !problems.length, problems);
  await page.close();
}

const dev = await vite.createServer(common); await dev.listen(0);
await drive("dev", `http://localhost:${dev.httpServer.address().port}/`); await dev.close();
await vite.build(common);
const out = path.join(dir, "built"), http = createServer((q, s) => { const f = path.join(out, q.url === "/" ? "index.html" : q.url.split("?")[0]); if (!existsSync(f)) { s.statusCode = 404; return s.end(); } s.setHeader("content-type", f.endsWith(".js") ? "text/javascript" : f.endsWith(".css") ? "text/css" : "text/html"); s.end(readFileSync(f)); });
await new Promise(ok => http.listen(0, ok));
await drive("build", `http://localhost:${http.address().port}/`); http.close();
await browser.close(); await done();
