// 14 DEV-3 end to end: a `.rx` app under Vite's dev server with plain `solid()`, driven in Chromium while its files are
// edited. An edit of the entry's view, of a handler, or of a dependency replaces the program in place — no reload — and
// every source whose declaration is unchanged keeps its value (an atomic source, a structured one, a module's); an edit
// of a source's own declaration starts it again; a program that does not compile shows Vite's overlay and keeps the page,
// and the next good edit replaces it. The production build of the same app has no key and no hot boundary (DEV-5a).
// Usage: node compiler/test/vite-hot.mjs   (SOLID_VITE_PLUGIN=dir picks the plugin, as compiler/test/vite.mjs; the
// Node-API build first, `npm run build` here, and the runtime's, `npm run build` in ../runtime)
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
import { viteDir } from "./vite-dir.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const pkg = path.resolve(here, "..");
const repo = path.resolve(pkg, "..");
const store = path.resolve(process.env.SOLID_NEXT ?? path.resolve(repo, "../solid-next"), "node_modules/.pnpm");
const installed = path.join(store, readdirSync(store).filter(d => d.startsWith("@solidjs+vite-plugin@")).sort().pop(), "node_modules/@solidjs/vite-plugin");
const loadsRx = dir => { try { return readFileSync(path.join(dir, "dist/esm/index.mjs"), "utf8").includes("@reactivescript/compiler/vite"); } catch { return false; } };
function npmPlugin() {
  const at = path.join(here, ".out/.plugin"), dir = path.join(at, "node_modules/@solidjs/vite-plugin");
  if (!loadsRx(dir)) { mkdirSync(at, { recursive: true }); execFileSync("npm", ["install", "--prefix", at, "--no-save", "--silent", "@solidjs/vite-plugin@3.0.1"], { stdio: "inherit" }); }
  return dir;
}
const pluginDir = process.env.SOLID_VITE_PLUGIN ? path.resolve(process.env.SOLID_VITE_PLUGIN) : loadsRx(installed) ? installed : npmPlugin();
const deps = path.resolve(installed, "../..");
const vitePkg = viteDir(deps);
const vite = await import(pathToFileURL(path.join(vitePkg, "dist/node/index.js")).href);
const solid = (await import(pathToFileURL(path.join(pluginDir, "dist/esm/index.mjs")).href)).default;
const { chromium } = createRequire(import.meta.url)("playwright");

// the project: the plugin's node_modules (vite, solid-js, @solidjs/web), this package, the runtime as installed
const dir = path.join(here, ".out/vite-hot"); rmSync(dir, { recursive: true, force: true }); mkdirSync(path.join(dir, "src"), { recursive: true });
const nm = path.join(dir, "node_modules"); mkdirSync(path.join(nm, "@reactivescript"), { recursive: true });
for (const d of readdirSync(deps)) {
  if (!d.startsWith("@")) { symlinkSync(d === "vite" ? vitePkg : path.join(deps, d), path.join(nm, d)); continue; }
  mkdirSync(path.join(nm, d), { recursive: true });
  for (const e of readdirSync(path.join(deps, d))) symlinkSync(path.join(deps, d, e), path.join(nm, d, e));
}
if (!existsSync(path.join(nm, "@solidjs/signals"))) symlinkSync(realpathSync(path.join(deps, "solid-js/node_modules/@solidjs/signals")), path.join(nm, "@solidjs/signals"));
symlinkSync(pkg, path.join(nm, "@reactivescript/compiler"));
for (const f of ["package.json", "dist"]) cpSync(path.join(repo, "runtime", f), path.join(nm, "@reactivescript/runtime", f), { recursive: true });
// an edit, also on a file system whose times are coarse
const put = (f, text) => { const p = path.join(dir, "src", f); writeFileSync(p, text); const t = new Date(Date.now() + 1500); utimesSync(p, t, t); };
const badge = word => `export source clicks := 0\nexport component Badge() {\n  <b id="badge" onClick={() => { clicks := clicks + 1 }}>${word} {clicks}</b>\n}\n`;
const main = ({ title = "v1", step = 1, start = 0 } = {}) => `import { Badge } from "./badge.rx"

export default component App() {
  source n := ${start}
  source items := [{ id: 1, t: "a" }]
  <main>
    <p id="title">${title}</p>
    <p id="n">count {n}</p>
    <button id="inc" onClick={() => { n := n + ${step} }}>+</button>
    <button id="add" onClick={() => { items := [...items, { id: len(items) + 1, t: "b" }] }}>add</button>
    <p id="items">items {len(items)}</p>
    <Badge />
  </main>
}
`;
put("badge.rx", badge("badge")); put("main.rx", main());
writeFileSync(path.join(dir, "src/entry.js"), `import { createApp } from "@reactivescript/runtime";\nimport main from "./main.rx";\nconst app = createApp({ root: document.getElementById("app") });\napp.mount(main(app));\n`);
writeFileSync(path.join(dir, "index.html"), `<!doctype html><html><head><meta charset="utf-8"><title>hot</title></head><body><div id="app"></div><script type="module" src="/src/entry.js"></script></body></html>\n`);
const config = {
  root: dir, configFile: false, logLevel: "silent", clearScreen: false, plugins: [solid()],
  server: { watch: { usePolling: true, interval: 50 }, fs: { allow: [repo, path.dirname(deps), path.resolve(process.env.SOLID_NEXT ?? path.resolve(repo, "../solid-next")), pluginDir] } },
  optimizeDeps: { force: true }, build: { outDir: "dist", emptyOutDir: true },
};

let pass = 0, fail = 0;
const check = (name, ok, detail = "") => { if (ok) pass++; else fail++; console.log(`${ok ? "✓" : "✗"} ${name}${!ok && detail ? `: ${detail}` : ""}`); };
const server = await vite.createServer(config); await server.listen(0);
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  const said = [], errors = []; let loads = 0;
  page.on("console", m => { said.push(m.text()); if (m.type() === "error") errors.push(m.text()); });
  page.on("pageerror", e => errors.push(e.message));
  page.on("load", () => { loads++; });
  const text = sel => page.textContent(sel).catch(() => "");
  const until = async (sel, want, what) => {
    for (let i = 0; i < 100 && (await text(sel)) !== want; i++) await page.waitForTimeout(100);
    const got = await text(sel); if (got !== want) throw new Error(`${what}: ${sel} is ${JSON.stringify(got)}, not ${JSON.stringify(want)}`);
  };
  const state = async () => [await text("#n"), await text("#items"), await text("#badge")].join(" | ");
  await page.goto(server.resolvedUrls.local[0]);
  await until("#n", "count 0", "first load");
  await page.evaluate(() => { window.__mark = "same page"; });
  for (let i = 0; i < 3; i++) await page.click("#inc");
  await page.click("#add"); await page.click("#badge"); await page.click("#badge");
  await until("#n", "count 3", "after three clicks");
  const before = await state();
  check("the app runs under the dev server, its state changed by clicks", before === "count 3 | items 2 | badge 2", before);
  const samePage = async () => await page.evaluate(() => window.__mark) === "same page" && loads === 1;

  put("main.rx", main({ title: "v2" }));
  await until("#title", "v2", "an edit of the entry's view");
  check("an edit of the entry's view replaces it in place, with no reload (DEV-3a)", await samePage(), `loads ${loads}`);
  check("…and every source keeps its value: atomic, structured, a dependency module's (DEV-3c)", await state() === before, await state());
  check("…and the console says what was kept (DEV-3d)", said.some(s => /^\[rx\] hot update: kept 3 sources$/.test(s)), said.filter(s => s.startsWith("[rx]")).join(" / "));

  put("main.rx", main({ title: "v2", step: 10 }));
  for (let i = 0; i < 50 && !(await page.evaluate(() => document.getElementById("n").textContent)); i++) await page.waitForTimeout(100);
  await page.waitForTimeout(800);
  await page.click("#inc");
  await until("#n", "count 13", "an edit of a handler");
  check("an edit of a handler: the new handler runs on the kept state, no reload", await samePage(), `loads ${loads}`);

  put("badge.rx", badge("Badge"));
  await until("#badge", "Badge 2", "an edit of a dependency");
  check("an edit of a dependency module reaches the entry's boundary: replaced in place, its own source kept (DEV-3b)", await samePage() && await state() === "count 13 | items 2 | Badge 2", await state());

  put("main.rx", main({ title: "v3", step: 10, start: 100 }));
  await until("#title", "v3", "an edit of a source's declaration");
  check("an edit of a source's own declaration starts it again; the others keep theirs (DEV-3d)", await samePage() && await state() === "count 100 | items 2 | Badge 2", await state());
  check("…and the console names it", said.some(s => /reset src\/main\.rx\|App\|n \(its declaration changed\)/.test(s)), said.filter(s => s.startsWith("[rx]")).join(" / "));

  put("main.rx", main({ title: "v3", step: 10, start: 100 }).replace("source items", "source items =:"));
  await page.waitForTimeout(1500);
  check("a program that does not compile keeps the page as it was (DEV-3f)", await samePage() && await text("#title") === "v3" && await state() === "count 100 | items 2 | Badge 2", await state());
  put("main.rx", main({ title: "v4", step: 10, start: 100 }));
  await until("#title", "v4", "the edit after a broken one");
  check("…and the next good edit replaces it, the state still kept", await samePage() && await state() === "count 100 | items 2 | Badge 2", await state());
  check("no error on the page", errors.filter(e => !/Failed to load resource|\[vite\]|server responded/.test(e)).length === 0, errors.join(" / "));

  await page.reload(); await until("#n", "count 100", "after a reload");
  check("a reload starts the program fresh from its current text", await state() === "count 100 | items 1 | Badge 0", await state());
} catch (e) { fail++; console.log(`✗ ${e.message.split("\n")[0]}`); }
finally { await browser.close(); await server.close(); }

// DEV-5a: the production build of the same app has no key and no hot boundary
try {
  await vite.build({ ...config, logLevel: "warn", mode: "production" });
  const js = readdirSync(path.join(dir, "dist/assets")).filter(f => f.endsWith(".js")).map(f => readFileSync(path.join(dir, "dist/assets", f), "utf8")).join("\n");
  check("the production build has no key, no hot boundary (DEV-5a)", !/src\/main\.rx\|App\|n/.test(js) && !/hot update/.test(js) && !/import\.meta\.hot/.test(js), "");
} catch (e) { fail++; console.log(`✗ production build: ${e.message.split("\n")[0]}`); }
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
