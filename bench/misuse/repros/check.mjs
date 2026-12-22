// The repros of REPORT.md's findings: each .rx checked with the benchmark's compiler snapshot, and the runtime ones run
// in Chromium (the variant that fails and the one that works). Usage: node bench/misuse/repros/check.mjs
import { readdirSync, statSync } from "node:fs";
import path from "node:path";
import * as h from "../lib/harness.mjs";
const s = h.rxcSnapshot(); h.useRxc(s.path); h.workspace();
const here = path.dirname(new URL(import.meta.url).pathname);
const rxFiles = d => readdirSync(d).flatMap(f => { const p = path.join(d, f); return statSync(p).isDirectory() ? rxFiles(p) : f.endsWith(".rx") && !f.endsWith(".d.rx") ? [p] : []; });
for (const dir of readdirSync(here).filter(d => statSync(path.join(here, d)).isDirectory())) {
  console.log(`== ${dir}`);
  for (const f of rxFiles(path.join(here, dir))) {
    const c = h.check(path.dirname(f), path.basename(f), { spa: true });
    console.log(`  ${path.relative(here, f)}: ${c.diags.map(d => `${d.code} (${d.msg.slice(0, 100)})`).join("; ") || "clean"}`);
  }
}
// the drafter's row for a reserved parameter name (no .rx of its own)
{
  const { spawnSync } = await import("node:child_process");
  const r = spawnSync(process.execPath, [path.join(here, "draft-reserved-param", "draft.cjs")], { encoding: "utf8" });
  console.log(`  draft-reserved-param/draft.cjs: ${(r.stdout + r.stderr).trim().split("\n").join(" | ")}`);
}
// runtime: the peek seed under an await with no loading boundary of its own
const stageDir = path.join(h.out, "stage", "repros", "peek-seed-under-await");
const { cpSync, rmSync, mkdirSync } = await import("node:fs");
rmSync(stageDir, { recursive: true, force: true }); mkdirSync(stageDir, { recursive: true });
cpSync(path.join(here, "peek-seed-under-await"), stageDir, { recursive: true }); h.ownModules(stageDir);
// (2026-12-14, after review) the setup-call variants: through an alias, an instance made from another, one read by no
// one (made once all the same), the component's own await, and a rejection (the call never made, the boundary shows it);
// `boxes`: what makeBox was called with, in order
// (2026-12-15, second review) a closure's call: peekcall (the review's), through an alias, a calling closure and a record field
// (two calls), a rejection and a disposal (never made), and the near neighbour, a closure given uncalled (made at once)
const expect = { "peekcall.rx": ["Ann", 1], "peekcall-chain.rx": ["AnnAnn", 2], "peekcall-rejects.rx": ["no profile 9", 0], "peekcall-dispose.rx": ["gone", 0], "uncalled.rx": ["Ann", 1], "alias.rx": ["Ann", 2], "peekalias.rx": ["Ann", 1], "unused.rx": ["Ann", 1], "own.rx": ["Ann", 1], "rejects.rx": ["no profile 9", 0], "rejects-plain.rx": ["no profile 9", 0], "dispose.rx": ["gone", 0], "rxfn.rx": ["Ann"], "refparts.rx": ["Ann", 1] };
const only = process.env.REPRO ? new RegExp(process.env.REPRO) : null;   // (2026-12-15) REPRO=<regex>: the runtime files to run
for (const f of ["hangs.rx", "same.rx", "works.rx", "instance.rx", ...Object.keys(expect)].filter(f => !only || only.test(f))) {
  const [want, made] = expect[f] ?? ["Ann"];
  const r = new h.Runner(stageDir, f, true);
  const base = await r.serve(); const page = await r.open(base);
  if (f === "dispose.rx" || f === "peekcall-dispose.rx") await page.click(".off");   // before fetchSlow answers
  const shown = await r.until(async () => (await r.text(page, ".seed")) === want, 60);
  await new Promise(res => setTimeout(res, f === "dispose.rx" || f === "peekcall-dispose.rx" ? 2000 : 200));   // past its answer
  const boxes = await page.evaluate(() => globalThis.__boxes ?? []);
  const count = made === undefined ? "" : `; makeBox called ${boxes.length}× (${boxes.length === made ? "as expected" : `expected ${made}`})`;
  console.log(`  runtime ${f}: ${shown ? `renders ${want}` : `after 3 s still shows "${await r.text(page)}"`}${count}${r.problems.length ? "; " + r.problems.map(p => p.text).join("; ") : ""}`);
  await r.close();
}
// the same, rendered on the server and hydrated (SSR): what the server shows, then the client taking it over
// (dispose.rx is the client's: the server answers before anything is clicked)
// A rejection on the server renders the `errored` fallback with the message Solid's serializer masks (a server error's
// text never reaches the page): "Internal Server Error", in the server's HTML and after hydration, with or without a
// setup call below the await (rejects-plain.rx is the control)
const masked = { "rejects.rx": ["Internal Server Error", 0], "rejects-plain.rx": ["Internal Server Error", 0], "peekcall-rejects.rx": ["Internal Server Error", 0] };
for (const f of ["instance.rx", ...Object.keys(expect).filter(f => !f.endsWith("dispose.rx"))].filter(f => !only || only.test(f))) {
  const [want, made] = masked[f] ?? expect[f] ?? ["Ann"];
  const r = new h.Runner(stageDir, f, false);
  const server = await r.ssr("/");
  const base = await r.serve({ ssr: true }); const page = await r.open(base);
  const shown = await r.until(async () => (await r.text(page, ".seed")) === want, 60);
  await new Promise(res => setTimeout(res, 200));
  const boxes = await page.evaluate(() => globalThis.__boxes ?? []);
  const count = made === undefined ? "" : `; client makeBox ${boxes.length}× (${boxes.length === made ? "as expected" : `expected ${made}`})`;
  console.log(`  ssr ${f}: server ${server.error ? `threw ${server.error.message}` : server.text.includes(want) ? `renders ${want}` : `shows "${server.text}"`}; hydrated ${shown ? `renders ${want}` : `still shows "${await r.text(page)}"`}${count}${r.problems.length ? "; " + r.problems.map(p => p.text).join("; ") : ""}`);
  await r.close();
}
await h.closeBrowser();
