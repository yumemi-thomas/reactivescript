// The `pure` census (09 MO-15e, compiler/words/src/own.rs): every module the tasks declare and the coverage suite drafts
// (bench/any-census.mjs's list), drafted whole by `rx-declare --why` once, and each fn row's `pure` sorted by what decided
// it — proven by the reading of the call (eval.rs), proven by the summaries of who owns what is written (own.rs),
// refused, or not read (the module, or the export, is not read) — with each refusal's first reason, and the time each
// module's draft took.
//   node bench/pure-census.mjs [--out file.json] [--only substring] [--jobs n]
// Run it with RX_WORDS_WASM=<an older build's rx_words.wasm> for the count before a change. Needs bench/.out/ws.
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";
import os from "node:os";

const here = path.dirname(fileURLToPath(import.meta.url)), repo = path.dirname(here), ws = path.join(here, ".out/ws");
const { declares } = createRequire(import.meta.url)("../tooling/rx-language-server/src/load.js");
const args = process.argv.slice(2), opt = k => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
const only = opt("--only"), jobs = Number(opt("--jobs") ?? Math.max(1, Math.floor(os.cpus().length / 2)));
const own = dir => { const r = []; const walk = d => { for (const e of readdirSync(d, { withFileTypes: true })) { if (e.name === "node_modules" || e.name === "dist" || e.name.startsWith(".")) continue; const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (e.name.endsWith(".d.rx")) r.push(p); } }; walk(dir); return r; };
const mods = new Map();
const add = (spec, from) => { const bare = !spec.startsWith("."); const key = bare ? spec : `${path.relative(ws, from)}:${spec}`; if (!mods.has(key)) mods.set(key, { key, spec, from: bare ? ws : from }); };
for (const id of readdirSync(path.join(here, "tasks"))) {
  const dir = path.join(ws, "tasks", id); if (!existsSync(dir)) continue;
  for (const p of own(dir)) { const t = readFileSync(p, "utf8"); if (/^\s*export\s+default\s+component\b/m.test(t)) continue; const d = declares(p) ?? { spec: `./${path.basename(p, ".d.rx")}.js`, from: path.dirname(p) }; add(d.spec, d.from); }
}
const libs = JSON.parse(readFileSync(path.join(here, "coverage/libraries.json"), "utf8"));
for (const g of Object.values(libs)) for (const [pkg, p] of Object.entries(g.packages ?? {})) for (const m of p.modules ?? [pkg]) add(m, ws);
const list = [...mods.values()].filter(m => !only || m.key.includes(only)).sort((a, b) => a.key < b.key ? -1 : 1);

const SUMMARIES = /^its call writes only what it makes/;
function draft(m) {
  return new Promise(resolve => {
    const t0 = performance.now();
    const c = spawn(process.execPath, ["--max-old-space-size=3072", "--conditions=browser", path.join(repo, "tooling/rx-language-server/bin/declare.js"), m.spec, "--why"], { cwd: m.from, stdio: ["ignore", "ignore", "pipe"], env: process.env });
    let err = ""; c.stderr.on("data", d => { err += d; });
    const kill = setTimeout(() => c.kill("SIGKILL"), 300_000);
    c.on("close", () => {
      clearTimeout(kill);
      const rows = {};
      for (const l of err.split("\n")) {
        const x = /^rx-declare: ([\w$.]+): (pure (proven|not proven)|not read) — (.*)$/.exec(l); if (!x) continue;
        rows[x[1]] = x[2] === "not read" ? { v: "unread", why: x[4] } : x[3] === "proven" ? { v: SUMMARIES.test(x[4]) ? "summaries" : "reading" } : { v: "refused", why: x[4] };
      }
      // (09 MO-15f: of the refused, those drafted `reads` — quiet, not determined)
      for (const l of err.split("\n")) { const x = /^rx-declare: ([\w$.]+): reads proven — (.*)$/.exec(l); if (x && rows[x[1]]?.v === "refused") rows[x[1]].reads = x[2]; }
      resolve({ key: m.key, ms: Math.round(performance.now() - t0), rows });
    });
  });
}
const out = []; let next = 0;
await Promise.all(Array.from({ length: jobs }, async () => { while (next < list.length) { const m = list[next++]; out.push(await draft(m)); } }));
out.sort((a, b) => a.key < b.key ? -1 : 1);
const tot = { modules: out.length, rows: 0, reading: 0, summaries: 0, refused: 0, unread: 0, reads: 0 };
for (const o of out) for (const r of Object.values(o.rows)) { tot.rows++; tot[r.v]++; if (r.reads !== undefined) tot.reads++; }
const file = opt("--out"); if (file) writeFileSync(file, JSON.stringify({ tot, modules: out }, null, 1) + "\n");
console.log(`pure census: ${tot.modules} modules, ${tot.rows} rows: ${tot.reading} proven by the reading, ${tot.summaries} by the summaries, ${tot.refused} refused (${tot.reads} of them drafted \`reads\`, MO-15f), ${tot.unread} not read`);
