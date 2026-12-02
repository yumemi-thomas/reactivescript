// What a compiled program ships, and how fast its rows are (spec/archive/known-limits-2026-11-29.md, "The runtime is not
// tree-shaken"; /Users/thomas/dev/rx-runtime-study.noindex's RUNTIME-STUDY.md, step 0). Four programs of the study,
// each built alone for production by Vite with Solid's plugin (the compiler's front end, the runtime as an app installs
// it: bench/.out/ws), every chunk gzipped at level 9 and summed; beside each, the same program written in plain Solid,
// a reference that is measured and not held:
//
//   counter  a source, an equation, a handler
//   rows     1,000 rows, the list a source (a store, 06 ST-1); the timing page
//   search   a keyed question, an action with a path guess, `refresh`, `pending?`
//   page     server fns (Solid's server-function pass on), an equation over one, an action that refreshes it: the browser bundle
//
// The rows' timings (click to DOM, median of N rounds interleaved: create 1,000, update every 10th, swap, clear, ten
// replaces) are recorded with the machine's load, and never held: they move with the machine.
//
// Usage: node bench/size.mjs            the sizes, and the timings (ROWS_N rounds, default 5; --no-timings: none)
//        node bench/size.mjs --check    exits 1 when a program's gzip is over bench/size.json's by more than its
//                                       tolerance (1%, at least 256 bytes); it says so when one is under by as much
//        node bench/size.mjs --write    records bench/size.json (sizes, and the timings as they were measured)
// bench/run.mjs --check runs it with --check (bench/README.md). Needs bench/.out/ws (scripts/ci's bench-install) and
// the runtime built (runtime/: npm run build); the workspace's copy of the runtime is refreshed first.
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync, cpSync } from "node:fs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { here, ws, workspace } from "./harness.mjs";

const RECORD = path.join(here, "size.json");
const SRC = path.join(here, "size");
const OUT = path.join(here, ".out/size");
/** name, its entry, whether Solid's server-function pass is on, and whether it is a reference (plain Solid: measured,
 *  not held) */
export const PROGRAMS = [
  { name: "counter", rx: "counter.rx" },
  { name: "rows", rx: "rows.rx" },
  { name: "search", rx: "search.rx" },
  { name: "page", rx: "page.rx", serverFunctions: true },
  { name: "counter-solid", jsx: "counter-solid.jsx", reference: true },
  { name: "rows-solidstore", jsx: "rows-solidstore.jsx", reference: true },
  { name: "rows-solid", jsx: "rows-solid.jsx", reference: true },
  { name: "search-solid", jsx: "search-solid.jsx", reference: true },
  { name: "page-solid", jsx: "page-solid.jsx", serverFunctions: true, reference: true },
];
const tolerance = bytes => Math.max(256, Math.ceil(bytes * 0.01));

/** One program built for production, alone: `{ raw, gzip, files }` over its JS chunks. */
export async function buildOne(p, vite, solid, { sourcemap = false } = {}) {
  const dir = path.join(OUT, p.name);
  rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
  // under src/: Solid's server-function pass takes `src/**` by default
  mkdirSync(path.join(dir, "src"));
  for (const f of readdirSync(SRC)) cpSync(path.join(SRC, f), path.join(dir, "src", f));
  symlinkSync(path.join(ws, "node_modules"), path.join(dir, "node_modules"));
  const entry = p.rx
    ? `import { createApp } from "@reactivescript/runtime";\nimport main from "./${p.rx}";\nconst app = createApp({ root: document.getElementById("app") });\napp.mount(main(app));\n`
    : `import "./${p.jsx}";\n`;
  writeFileSync(path.join(dir, "src/entry.js"), entry);
  writeFileSync(path.join(dir, "index.html"), `<!doctype html><div id="app"></div><script type="module" src="/src/entry.js"></script>\n`);
  await vite.build({ root: dir, configFile: false, logLevel: "error", mode: "production", resolve: { preserveSymlinks: true }, plugins: [solid(p.serverFunctions ? { serverFunctions: true } : {})], build: { outDir: path.join(dir, "dist"), emptyOutDir: true, sourcemap } });
  const assets = path.join(dir, "dist/assets");
  const js = readdirSync(assets).filter(f => f.endsWith(".js")).sort().map(f => readFileSync(path.join(assets, f)));
  const all = Buffer.concat(js);
  return { raw: all.length, gzip: gzipSync(all, { level: 9 }).length, files: js.length };
}

/** The rows' timings in Chromium: each dist served, N rounds interleaved, the median of each operation (ms). */
async function rowTimes(names, n) {
  const req = createRequire(path.join(ws, "package.json")); const { chromium } = req("playwright");
  const med = xs => [...xs].sort((a, c) => a - c)[xs.length >> 1];
  const b = await chromium.launch(); const res = {};
  try {
    for (let round = 0; round < n; round++) for (const name of names) {
      const dist = path.join(OUT, name, "dist");
      const srv = http.createServer((q, r) => { let f = path.join(dist, q.url.split("?")[0]); if (q.url === "/" || !existsSync(f)) f = path.join(dist, "index.html"); r.setHeader("content-type", f.endsWith(".js") ? "text/javascript" : "text/html"); r.end(readFileSync(f)); });
      await new Promise(r => srv.listen(0, "127.0.0.1", r));
      const page = await b.newPage();
      try {
        await page.goto(`http://127.0.0.1:${srv.address().port}/`); await page.waitForSelector("#create");
        const t = await page.evaluate(async () => {
          const until = cond => new Promise(res => { if (cond()) return res(); const mo = new MutationObserver(() => { if (cond()) { mo.disconnect(); res(); } }); mo.observe(document.body, { childList: true, subtree: true, characterData: true }); });
          const op = async (id, cond) => { const s = performance.now(); document.getElementById(id).click(); await until(cond); document.body.offsetHeight; return performance.now() - s; };
          const rows = () => document.querySelectorAll("tr"); const out = {};
          for (let w = 0; w < 3; w++) { await op("create", () => rows().length === 1000); await op("clear", () => rows().length === 0); }
          out.create = await op("create", () => rows().length === 1000);
          out.update = await op("update", () => rows()[0].textContent.endsWith("!"));
          out.swap = await op("swap", () => { const r = rows()[1].firstChild.textContent; return r !== String(Number(rows()[0].firstChild.textContent) + 1); });
          out.clear = await op("clear", () => rows().length === 0);
          let s = 0; for (let k = 0; k < 10; k++) s += await op("create", () => rows().length === 1000 && rows()[0].firstChild.textContent !== String(1 + 1000 * (8 + k)));
          out.replace10 = s; return out;
        });
        (res[name] ??= []).push(t);
      } finally { await page.close(); srv.close(); }
    }
  } finally { await b.close(); }
  return Object.fromEntries(Object.entries(res).map(([k, ts]) => [k, Object.fromEntries(["create", "update", "swap", "clear", "replace10"].map(o => [o, Number(med(ts.map(t => t[o])).toFixed(1))]))]));
}

/** Builds and measures; `check`: the problems against bench/size.json; `write`: records it. Returns `{ problems, text }`. */
export async function sizes({ check = false, write = false, timings = true, n = Number(process.env.ROWS_N) || 5 } = {}) {
  workspace();
  const req = createRequire(path.join(ws, "package.json"));
  const vite = await import(pathToFileURL(req.resolve("vite")).href);
  const solid = (await import(pathToFileURL(req.resolve("@solidjs/vite-plugin")).href)).default;
  const got = {};
  for (const p of PROGRAMS) got[p.name] = { ...await buildOne(p, vite, solid), ...(p.reference ? { reference: true } : {}) };
  const rows = timings ? await rowTimes(["rows", "rows-solidstore", "rows-solid"], n) : null;
  const was = existsSync(RECORD) ? JSON.parse(readFileSync(RECORD, "utf8")) : null;
  const kb = b => (b / 1024).toFixed(1);
  const lines = [`${"program".padEnd(22)} gzip KB   raw KB   files   recorded gzip KB`];
  const problems = [];
  for (const p of PROGRAMS) {
    const g = got[p.name], old = was?.sizes?.[p.name];
    lines.push(`${(p.name + (p.reference ? " (ref)" : "")).padEnd(22)} ${kb(g.gzip).padStart(7)}  ${kb(g.raw).padStart(7)}  ${String(g.files).padStart(6)}   ${old ? kb(old.gzip) : "—"}`);
    if (!check || p.reference) continue;
    if (!old) { problems.push(`${p.name}: not in bench/size.json (node bench/size.mjs --write)`); continue; }
    if (g.gzip > old.gzip + tolerance(old.gzip)) problems.push(`${p.name}: ${g.gzip} bytes gzip, was ${old.gzip} in bench/size.json (tolerance ${tolerance(old.gzip)})`);
    else if (g.gzip < old.gzip - tolerance(old.gzip)) lines.push(`  ${p.name} is ${old.gzip - g.gzip} bytes under bench/size.json: record it (node bench/size.mjs --write)`);
  }
  if (rows) {
    lines.push(`rows, ms (median of ${n}, interleaved; load ${os.loadavg().map(x => x.toFixed(1)).join(" ")}; recorded, not held)`);
    for (const [k, t] of Object.entries(rows)) lines.push(`  ${k.padEnd(16)} ${Object.entries(t).map(([o, v]) => `${o} ${v}`).join("  ")}${was?.rows?.[k] ? `   (recorded: ${Object.entries(was.rows[k]).map(([o, v]) => `${o} ${v}`).join("  ")})` : ""}`);
  }
  if (write) writeFileSync(RECORD, JSON.stringify({ sizes: got, rows: rows ?? was?.rows ?? null, rowsLoad: rows ? os.loadavg().map(x => Number(x.toFixed(1))) : was?.rowsLoad ?? null, rounds: rows ? n : was?.rounds ?? null }, null, 2) + "\n");
  return { problems, text: lines.join("\n") };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const a = process.argv.slice(2);
  const { problems, text } = await sizes({ check: a.includes("--check"), write: a.includes("--write"), timings: !a.includes("--no-timings") });
  console.log(text);
  if (problems.length) { console.log(`\nsize --check: ${problems.length} problem(s)\n${problems.map(p => `  ${p}`).join("\n")}`); process.exit(1); }
  if (a.includes("--check")) console.log("\nsize --check: every program within bench/size.json's tolerance");
}
