// bench/declared.mjs <a copy of bench/>: the tasks' programs with their packages declared as bench/run.mjs and rx-tsc
// find them (09 MO-8k, MO-8y), for a suite that reads bench/tasks/*/src where it is and not through the benchmark's
// workspace (ref/srcmap, ref/mutants). In the repository a task's folder has no install above it: a package import finds
// only the task's own `rx-types/<spec>.d.rx`, which is read over the declaration below it — and with nothing below, an
// `extend` row is refused and every export the file does not name is undeclared. The benchmark stages a task under its
// install (bench/.out/ws), where the draft rx-declare writes is below the file.
// Given a folder that holds `tasks/` (a copy) and bench/package.json, this puts beside them:
//   node_modules/              the packages of the benchmark's install, each a link to bench/.out/ws/node_modules's
//   node_modules/@rx-types/    the shared declaration (declarations/: solid-js's), copied as the harness copies it
//   node_modules/.rx-types/    the draft of every package a task's module imports (src/generate.js, as rx-tsc asks it)
// The drafts are this folder's own: nothing is written into the benchmark's workspace, so a run of the benchmark beside
// it (bench/generated.mjs empties the workspace's drafts) changes nothing here. A task with an install of its own
// (router-rx-routes: its router's fork) is read over the workspace's packages, whatever a run of the benchmark has
// installed since: what this makes does not depend on what ran before it.
// Prints `{ packages, drafts: [{ spec, status, reason? }] }` and a line that counts them, or `{ unmeasured: why }` and exits 2.
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, symlinkSync } from "node:fs";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url)), repo = path.dirname(here);
const install = path.join(here, ".out/ws/node_modules");

/** What `declared(at)` needs and does not find: null when it can run. */
export function missing() {
  if (!existsSync(path.join(install, "solid-js"))) return `no ${path.relative(repo, install)} (scripts/ci --only bench-install, or a run of bench/run.mjs)`;
  if (process.env.RX_GENERATE === "0") return "RX_GENERATE=0: no draft is written (src/generate.js), and the tasks' declarations are read over the drafts";
  if (!existsSync(path.join(repo, "tooling/rx-language-server/node_modules"))) return "no tooling/rx-language-server/node_modules (npm ci there: rx-declare's checker)";
  // (without the build that reads a package's code a draft is written all the same, with none of the words the code
  // proves: not the draft the benchmark reads)
  const { wasmPath, wordsPath } = createRequire(import.meta.url)("../tooling/rx-language-server/src/rxc.js");
  try { wordsPath(); } catch (e) { return String(e.message ?? e); }
  if (!process.env.RXC && !wasmPath()) return "no compiler/target/wasm32-unknown-unknown/release/reactivescript.wasm (cargo build --lib --release --target wasm32-unknown-unknown in compiler/), and no RXC";
  return null;
}

const walk = (d, out = []) => { for (const e of readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) { if (e.name !== "node_modules" && !e.name.startsWith(".")) walk(p, out); } else if (e.name.endsWith(".rx") && !e.name.endsWith(".d.rx")) out.push(p); } return out.sort(); };

/** The packages, linked into `at`/node_modules, and the specifiers the tasks' modules import: no checker is loaded. */
export function link(at) {
  const require_ = createRequire(import.meta.url);
  const { packageImportSites } = require_("../tooling/rx-language-server/src/generate.js");
  const nm = path.join(at, "node_modules"); mkdirSync(path.join(nm, "@rx-types"), { recursive: true });
  let packages = 0;
  for (const n of readdirSync(install)) {
    if (n.startsWith(".") || n === "@rx-types" || existsSync(path.join(nm, n))) continue;
    symlinkSync(path.join(install, n), path.join(nm, n), "dir"); packages++;
  }
  // (copied, not linked: a link's real path would be this repository's, where a folder named `rx-types` is a project's own)
  const shipped = readdirSync(path.join(repo, "declarations")).filter(d => existsSync(path.join(repo, "declarations", d, "package.json")));   // 09 MO-8k
  // (round D2: one the repository no longer ships is taken out, copied or linked by an older run)
  for (const n of readdirSync(path.join(nm, "@rx-types"))) if (!shipped.includes(n)) rmSync(path.join(nm, "@rx-types", n), { recursive: true, force: true });
  for (const d of shipped) if (!existsSync(path.join(nm, "@rx-types", d))) cpSync(path.join(repo, "declarations", d), path.join(nm, "@rx-types", d), { recursive: true });
  for (const n of existsSync(path.join(install, "@rx-types")) ? readdirSync(path.join(install, "@rx-types")) : []) if (!shipped.includes(n) && !existsSync(path.join(nm, "@rx-types", n))) symlinkSync(path.join(install, "@rx-types", n), path.join(nm, "@rx-types", n), "dir");
  const specs = new Set(); for (const f of walk(path.join(at, "tasks"))) for (const [spec] of packageImportSites(f)) specs.add(spec);
  return { packages, specs: [...specs].sort() };
}
/** The draft of each of `specs`, asked from the folder the install is in (as bench/harness.mjs `generate` asks one): a
 *  task's own rx-types/ is not above that folder, so what is found is what is below it. In this process: it loads the
 *  language server's checker. */
export function draft(at, specs) {
  const require_ = createRequire(import.meta.url);
  const { ensureDeclarations } = require_("../tooling/rx-language-server/src/generate.js");
  const from = path.join(at, `declared.${process.pid}.rx`), drafts = [];
  for (const spec of specs) {
    let out; try { out = ensureDeclarations(from, { text: `import { a } from ${JSON.stringify(spec)}\n` }); } catch (e) { out = [{ spec, status: "failed", reason: String(e?.message ?? e) }]; }
    for (const o of out.length ? out : [{ spec, status: "not installed" }]) drafts.push({ spec: o.spec, status: o.status, ...(o.reason ? { reason: String(o.reason).split("\n")[0].slice(0, 200) } : {}) });
  }
  return drafts;
}

/** Both, for a suite: the drafts made by `jobs` processes of their own (the checker's memory is not the suite's), a
 *  share of the specifiers each. `{ packages, drafts }`, or `{ unmeasured }`. */
export async function declared(at, { jobs = 4, timeout = 600000 } = {}) {
  const why = missing(); if (why) return { unmeasured: why };
  const { packages, specs } = link(at);
  const n = Math.max(1, Math.min(jobs, specs.length)), shares = Array.from({ length: n }, (_, i) => specs.filter((_, k) => k % n === i));
  const one = share => new Promise(done => {
    const c = spawn(process.execPath, ["--max-old-space-size=2048", fileURLToPath(import.meta.url), at, "--specs", JSON.stringify(share)], { stdio: ["ignore", "pipe", "pipe"] });
    let out = "", err = "", killed = false; c.stdout.on("data", d => { out += d; }); c.stderr.on("data", d => { err = (err + d).slice(-2000); });
    const timer = setTimeout(() => { killed = true; c.kill("SIGKILL"); }, timeout);
    c.on("close", code => { clearTimeout(timer); let r; try { r = JSON.parse(out.trim().split("\n").pop()); } catch { r = null; } done(r?.drafts ? r : { unmeasured: `bench/declared.mjs ${killed ? `was killed after ${timeout} ms` : `exit ${code}`}: ${err.trim().split("\n").slice(-3).join(" | ").slice(0, 400)}` }); });
  });
  const parts = await Promise.all(shares.map(one)), bad = parts.find(p => p.unmeasured);
  if (bad) return bad;
  return { packages, drafts: parts.flatMap(p => p.drafts).sort((a, b) => a.spec < b.spec ? -1 : a.spec > b.spec ? 1 : 0) };
}
/** One line for a suite's report. */
export const summary = r => r.unmeasured ? `UNMEASURED: ${r.unmeasured}` : `${r.drafts.length} package specifiers of the tasks: ${Object.entries(r.drafts.reduce((o, d) => (o[d.status] = (o[d.status] ?? 0) + 1, o), {})).map(([k, n]) => `${n} ${k}`).join(", ")}${r.drafts.filter(d => d.status === "failed").map(d => `\n  not drafted: ${d.spec} — ${d.reason}`).join("")}`;

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const at = process.argv[2]; if (!at || !existsSync(path.join(at, "tasks"))) { console.error("usage: node bench/declared.mjs <a folder with tasks/ in it>"); process.exit(2); }
  const share = process.argv[3] === "--specs" ? JSON.parse(process.argv[4]) : null;
  const r = share ? { drafts: draft(path.resolve(at), share) } : await declared(path.resolve(at));
  console.log(share ? JSON.stringify(r) : r.unmeasured ? JSON.stringify(r) : `${JSON.stringify(r)}\n${summary(r)}`); process.exit(r.unmeasured ? 2 : 0);
}
