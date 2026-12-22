// What a user sees of the second review round's rules (2026-12-21), through the production DOM compiler in Chromium:
// a function kept in a source and called in the view (IO-2), a value that waited (AC-1e), and `await Promise.all(…)` over
// asks that declare what they reject with (R-f-6). Each refused program is checked to be refused, and the one that says
// the same thing the accepted way is run: what the refusal protects is asserted there.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const require = createRequire(join(root, "ref/package.json"));
const { chromium } = require("playwright");
const { buildSync } = require("esbuild");
const bin = resolve(process.env.RXC ?? join(root, "compiler/target/release/rxc"));

// `tick` is a command: it counts its calls. `save` and `ask` answer when the test says so.
const API = {
  "api.js": `const waiting = {};
    globalThis.ticks = 0;
    globalThis.land = (key, value, name) => { const w = waiting[key].shift(); value === undefined ? w[1](Object.assign(new globalThis[name](), {})) : w[0](value); };
    const flight = key => new Promise((...w) => (waiting[key] ??= []).push(w));
    export class Offline extends Error {} globalThis.Offline = Offline;
    export const tick = () => ++globalThis.ticks;
    export const dbl = x => x * 2;
    export const save = id => flight("save" + id);
    export const ask = n => flight("ask " + n);`,
  "api.d.rx": `export error Offline()
export fn tick(): number
export pure fn dbl(x: number): number
export fn save(id: number): Promise<{ id: number }>
export pure fn ask(n: string): Promise<number> rejects(Offline)
`,
  "api.d.ts": `export declare class Offline extends Error {}
export function tick(): number;
export function dbl(x: number): number;
export function save(id: number): Promise<{ id: number }>;
export function ask(n: string): Promise<number>;
`,
};
const HEAD = 'import { tick, save } from "./api.js"\nimport pure { dbl, ask, Offline } from "./api.js"\n';
const kept = (first, later, run = "{cb(n)}") => `${HEAD}export default component App() {
  source n := 1
  source ran := 0
  source cb: (x: number) => number := ${first}
  action put(f: (x: number) => number) { cb := () => f }
  <button id="more" onClick={() => { n := v => v + 1 }}>more</button>
  <button id="put" onClick={() => { put(${later}) }}>put</button>
  <button id="run" onClick={() => { ran := cb(n) }}>run</button>
  <p>${run}</p><i>{ran}</i>
}
`;
const rows = body => `${HEAD}export default component App() {
  source rows: { id: number; name: string }[] := [{ id: 1, name: "a" }, { id: 2, name: "b" }]
  action drop(id: number) { ${body} }
  <button id="drop" onClick={() => { drop(1) }}>drop</button>
  <button id="add" onClick={() => { rows := r => [...r, { id: 3, name: "c" }] }}>add</button>
  <p>{rows.map(r => r.name).join(",")}</p>
}
`;
const all = body => `${HEAD}export default component App() {
  source names := ["a", "b"]
  source got := "none"
${body}
}
`;
const COMMAND = "x => tick() + x", PURE = "x => dbl(x)", WAIT = "try { await save(id) } catch (e) {}";
const text = page => page.locator("p").textContent();
const programs = [
  { id: "a pure function kept in a source is called while the view is computed, a command is not", good: kept("x => x", PURE),
    bad: [[kept(COMMAND, PURE), "IO_IN_REACTIVE"], [kept("x => x", COMMAND), "IO_IN_REACTIVE"]],
    async run(page, click) {
      assert.equal(await text(page), "1"); await click("more"); assert.equal(await text(page), "2");
      await click("put"); assert.equal(await text(page), "4"); await click("more"); assert.equal(await text(page), "6");
    } },
  { id: "a command kept in a source runs once for each press, and not when the view changes", good: kept(COMMAND, COMMAND, "{n}"), bad: [],
    async run(page, click) {
      const ticks = () => page.evaluate(() => ticks);
      await click("more"); await click("more"); await click("put"); assert.equal(await ticks(), 0);
      await click("run"); assert.equal(await ticks(), 1); await click("more"); assert.equal(await ticks(), 1);
      await click("run"); assert.equal(await ticks(), 2); assert.equal(await page.locator("i").textContent(), "6");
    } },
  { id: "a row added while the removal is in flight is kept", good: rows(`${WAIT}; rows := r => r.filter(x => x.id !== id)`),
    bad: [[rows(`let keep: { id: number; name: string }[] = []; for (const r of rows) { if (r.id !== id) { keep = [...keep, r] } }; ${WAIT}; rows := keep`), "STALE_WRITE_BACK"],
      [rows(`for (const r of rows) { ${WAIT}; rows := [r] }`), "STALE_WRITE_BACK"]],
    async run(page, click) {
      await click("drop"); await click("add"); await page.evaluate(() => land("save1", { id: 1 }));
      await page.waitForFunction(() => document.querySelector("p").textContent === "b,c");
    } },
  { id: "one ask of `await Promise.all(…)` fails and the action's catch takes it",
    good: all('  action go() { try { let a = await Promise.all(names.map(n => ask(n))); got := a.join("+") } catch (e) { got := "failed" } }\n  <button id="go" onClick={() => { go() }}>go</button><p>{got}</p>'),
    bad: [[all('  action go() { try { let a = names.map(n => ask(n)); got := str(a.length) } catch (e) { got := "failed" } }\n  <button id="go" onClick={() => { go() }}>go</button><p>{got}</p>'), "ASYNC_CALLBACK"]],
    async run(page, click) {
      const shown = t => page.waitForFunction(t => document.querySelector("p").textContent === t, t);
      await click("go"); await page.evaluate(() => { land("ask a", 1); land("ask b", undefined, "Offline"); }); await shown("failed");
      await click("go"); await page.evaluate(() => { land("ask a", 1); land("ask b", 2); }); await shown("1+2");
    } },
  { id: "one ask of `await Promise.all(…)` fails and the region's fallback is shown",
    good: all("  sum = await Promise.all(names.map(n => ask(n)))\n  {loading fallback { <p>wait</p> } { {errored fallback(e: Offline) { <p>offline</p> } { <p>{sum.join(\"+\")}</p> }} }}"), bad: [],
    async run(page) {
      assert.equal(await text(page), "wait"); await page.evaluate(() => { land("ask a", 1); land("ask b", undefined, "Offline"); });
      await page.waitForFunction(() => document.querySelector("p").textContent === "offline");
    } },
];

const browser = await chromium.launch();
try {
  await Promise.all(programs.map(async ({ id, good, bad, run }) => {
    const dir = mkdtempSync(join(root, "runtime/.kept-")), put = (name, text) => writeFileSync(join(dir, name), text);
    const cmd = (file, args) => spawnSync(file, args, { cwd: dir, encoding: "utf8", maxBuffer: 1 << 26, env: { ...process.env, RXC: bin } });
    const codes = main => { put("main.rx", main); return JSON.parse(cmd(bin, ["check", "--json", "main.rx"]).stdout).diagnostics.map(d => d.code); };
    try {
      for (const [name, text] of Object.entries(API)) put(name, text);
      put("tsconfig.json", JSON.stringify({ compilerOptions: { strict: true, noEmit: true, jsx: "preserve", jsxImportSource: "@solidjs/web", skipLibCheck: true,
        module: "ESNext", moduleResolution: "Bundler", target: "ES2022", types: [] }, include: ["main.rx"] }));
      for (const [main, code] of bad) assert.deepEqual([...new Set(codes(main))], [code], `${id}: ${main}`);
      assert.deepEqual(codes(good), [], id);
      const types = cmd(process.execPath, [join(root, "tooling/rx-language-server/bin/tsc.js"), "-p", "."]);
      assert.equal(types.stdout + types.stderr, "", id);
      const app = JSON.parse(cmd(bin, ["app", "main.rx", "--spa"]).stdout);
      put("main.js", app.modules[app.entry].code);
      const js = buildSync({ stdin: { resolveDir: dir, contents: `import main from "./main.js"; import { createApp } from "../dist/web.js";
        const app = createApp({ root: document.querySelector("div") }); globalThis.dispose = app.mount(main(app));` },
        bundle: true, write: false, platform: "browser", define: { "process.env.NODE_ENV": '"production"' } }).outputFiles[0].text;
      const page = await browser.newPage(), errors = [];
      page.setDefaultTimeout(10000);
      page.on("pageerror", e => errors.push(e.message));
      await page.setContent("<div></div>");
      await page.addScriptTag({ content: js });
      const frame = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
      await frame();
      await run(page, async button => { await page.evaluate(b => document.getElementById(b).click(), button); await frame(); });
      await page.evaluate(() => dispose());
      assert.deepEqual(errors, [], id);
      await page.close();
      console.log("✓", id);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }));
} finally {
  await browser.close();
}
