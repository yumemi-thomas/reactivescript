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
// Each program beside its plain-Solid twin (PAIRS): the same frames under a script, in Chromium, and the gzip bytes it
// ships over the twin held within a stated margin (--check).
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
  // (2026-12-02) a table whose rows are an equation over atomic sources (signals only), and one program per feature
  // Solid has no word for, each beside a plain-Solid program written by hand to do the same (PAIRS)
  { name: "rows-signal", rx: "rows-signal.rx" },
  { name: "latest", rx: "latest.rx" },
  { name: "typed", rx: "typed.rx" },
  { name: "guess", rx: "guess.rx" },
  { name: "lend", rx: "lend.rx" },
  { name: "rows-signal-solid", jsx: "rows-signal-solid.jsx", reference: true },
  { name: "latest-solid", jsx: "latest-solid.jsx", reference: true },
  { name: "typed-solid", jsx: "typed-solid.jsx", reference: true },
  { name: "guess-solid", jsx: "guess-solid.jsx", reference: true },
  { name: "lend-solid", jsx: "lend-solid.jsx", reference: true },
];
/** The gate (2026-12-02): each program beside its plain-Solid twin — measured at a9c8a450+ (counter 970 bytes over,
 *  rows-signal 987, latest 9,395, typed 1,357, guess 14,912, lend 2,359), each margin that and about 2%, so that what
 *  is added is seen. The study's goal, a counter and a signal table within 256 bytes, is not held: see DECISION.md
 *  ("A program that uses only what Solid has", left) for the bytes that stand between, each kept for behaviour — the same page, frame for frame, under `script`
 *  (checked in Chromium by --check) — and how many gzip bytes more than the twin it may ship (`margin`), with what those
 *  bytes are (bench/size-attrib.mjs --diff rx,twin). A program over its margin fails --check. */
export const PAIRS = [
  { rx: "counter", twin: "counter-solid", margin: 1024, script: [["click", "button"], ["click", "button"]],
    why: "`show` (a value's text: `undefined`/`null`/booleans nothing, a view as it is, anything else `fmt`), `createApp` and the app's handle, `effectLoopLimit` refused at `createApp` (its message's `brief`), an atomic source's path and guess refusals, `gate`, `named` (an equation's flight, for `refresh`)" },
  { rx: "rows-signal", twin: "rows-signal-solid", margin: 1024, script: [["click", "#create"], ["click", "#update"], ["click", "#swap"], ["click", "#update"], ["click", "#clear"], ["click", "#create"]],
    why: "as the counter's, with `for`'s rows" },
  { rx: "latest", twin: "latest-solid", margin: 9728, script: [["click", "#slow"], ["wait", 20], ["click", "#fast"], ["wait", 60], ["wait", 150]],
    why: "an action's arguments as they were at the call (06 AC-1j: `snapshot`, and with it Solid's store engine), its run judged by `dropped` (AC-1l, every place it writes), a JS fn lent its arguments (MO-10i)" },
  { rx: "typed", twin: "typed-solid", margin: 1536, script: [["click", "#next"], ["click", "#next"], ["click", "#next"]],
    why: "an error class's declaration (R-f-1: its identity, `isA`), `TypedErrored` (a boundary of its classes, others passed up as they were thrown)" },
  { rx: "guess", twin: "guess-solid", margin: 16384, script: [["click", "#like"], ["wait", 100], ["click", "#like"], ["wait", 5], ["click", "#like"], ["wait", 150]],
    why: "a source that decides its shape as it runs (`source`: a guessed one keeps it), an action's arguments as they were (`snapshot`: Solid's store engine), `dropped`, `bump` lent its argument; re-check 15's round (+128): a held root's move (W-1a, F-C) and the later writer's order (AC-1l (c), F-B); re-check 16's round (guess +384, lend +384): what is held is held with all it holds, a record met again as itself is its store's, and a guessed source's view is kept by its value (W-1a, ST-4a, F1: `leaves`, `holdAll`, `kept`) — a keyed source ships `apart` besides (rows: +1,008); re-check 17's round G (guess +159, lend +111): a source held in a signal holds the rows it is written (`heldSet`, 06 ST-4a, F1: a typed `T | null` source is `source`, not a plain signal), and keyed and path writes in one place (`keyedPut`, `keyedUpdate`, `pathWrite`; the development build's second batch is not in web.js) — re-check 18's round H (rows +323, guess +300, lend +314 gzip): a write of any kind changes no record or list held elsewhere — a path write copies the first held container on its path (`pathWrite`), a mark of a root alone is told from one of all it holds (`heldWhole`), and a keyed write reconciles another store's rows as plain data (`detach`) and asks whether it splits before it writes (`apart`'s dry run); Simplify S1 (2026-12-11; guess −839, lend −861, rows −1,535 gzip): those holds retired (`holdAll`, `heldSet`, `heldWhole`, `detach`, `apart`, the path write's copy: 06 ST-2a, a source written in place as Solid's store), and what stays besides is an action's argument copied (`argCopy`, AC-1j) and a proxy inside a written record written again at its own key (`unproxied`, DV-35)" },
  { rx: "lend", twin: "lend-solid", margin: 3584, script: [["click", "#add"], ["click", "#add"]],
    why: "the lending guard's copy (MO-10i: `copyOf`, any value a JS fn may be given), a store source's root slot (ST-1: a store behind a signal, `rootSet`, `leaves`), the word check's shape; re-check 15's round (+128): a held root's move (W-1a, F-C) and the later writer's order (AC-1l (c), F-B); re-check 16's round (guess +384, lend +384): what is held is held with all it holds, a record met again as itself is its store's, and a guessed source's view is kept by its value (W-1a, ST-4a, F1: `leaves`, `holdAll`, `kept`) — a keyed source ships `apart` besides (rows: +1,008); re-check 17's round G (guess +159, lend +111): a source held in a signal holds the rows it is written (`heldSet`, 06 ST-4a, F1: a typed `T | null` source is `source`, not a plain signal), and keyed and path writes in one place (`keyedPut`, `keyedUpdate`, `pathWrite`; the development build's second batch is not in web.js) — re-check 18's round H (rows +323, guess +300, lend +314 gzip): a write of any kind changes no record or list held elsewhere — a path write copies the first held container on its path (`pathWrite`), a mark of a root alone is told from one of all it holds (`heldWhole`), and a keyed write reconciles another store's rows as plain data (`detach`) and asks whether it splits before it writes (`apart`'s dry run); Simplify S1 (2026-12-11; guess −839, lend −861, rows −1,535 gzip): those holds retired (`holdAll`, `heldSet`, `heldWhole`, `detach`, `apart`, the path write's copy: 06 ST-2a, a source written in place as Solid's store), and what stays besides is an action's argument copied (`argCopy`, AC-1j) and a proxy inside a written record written again at its own key (`unproxied`, DV-35)" },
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

/** Each pair's frames in Chromium (PAIRS): the page's text after each step of its script, the program's against its
 *  twin's. A step is `["click", selector]` (then 30 ms) or `["wait", ms]`. Returns the problems. */
async function sameFrames(pairs) {
  const req = createRequire(path.join(ws, "package.json")); const { chromium } = req("playwright");
  const b = await chromium.launch(); const problems = [];
  const framesOf = async (name, script) => {
    const dist = path.join(OUT, name, "dist");
    const srv = http.createServer((q, r) => { let f = path.join(dist, q.url.split("?")[0]); if (q.url === "/" || !existsSync(f)) f = path.join(dist, "index.html"); r.setHeader("content-type", f.endsWith(".js") ? "text/javascript" : "text/html"); r.end(readFileSync(f)); });
    await new Promise(r => srv.listen(0, "127.0.0.1", r));
    const page = await b.newPage(); const errors = []; page.on("pageerror", e => errors.push(e.message));
    try {
      await page.goto(`http://127.0.0.1:${srv.address().port}/`); await page.waitForFunction(() => document.getElementById("app")?.childNodes.length > 0);
      const text = () => page.evaluate(() => document.getElementById("app").innerText);
      const out = [await text()];
      for (const [op, arg] of script) { if (op === "click") { await page.click(arg); await page.waitForTimeout(30); } else await page.waitForTimeout(arg); out.push(await text()); }
      return { frames: out, errors };
    } finally { await page.close(); srv.close(); }
  };
  try {
    for (const p of pairs) {
      const [a, t] = [await framesOf(p.rx, p.script), await framesOf(p.twin, p.script)];
      const i = a.frames.findIndex((f, k) => f !== t.frames[k]);
      if (i >= 0) problems.push(`${p.rx}: frame ${i} is ${JSON.stringify(a.frames[i].slice(0, 120))}, its twin ${p.twin}'s ${JSON.stringify(t.frames[i].slice(0, 120))}`);
      if (a.errors.length || t.errors.length) problems.push(`${p.rx}: page errors ${JSON.stringify([...a.errors, ...t.errors])}`);
    }
  } finally { await b.close(); }
  return problems;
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
  lines.push(`pairs (gzip bytes over the plain-Solid twin, and the margin held)`);
  for (const p of PAIRS) {
    const over = got[p.rx].gzip - got[p.twin].gzip;
    lines.push(`  ${p.rx.padEnd(12)} − ${p.twin.padEnd(18)} ${String(over).padStart(6)}   margin ${p.margin}${over > p.margin ? "   OVER" : ""}`);
    if (check && over > p.margin) problems.push(`${p.rx}: ${over} gzip bytes over ${p.twin}, its margin is ${p.margin} (${p.why})`);
  }
  if (check) for (const x of await sameFrames(PAIRS)) problems.push(x);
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
