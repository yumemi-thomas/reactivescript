#!/usr/bin/env node
// Measure what rx-declare leaves to a person, before and after: for each entry point, the draft of the whole module in
// the previous format (`--legacy --overlay`, the baseline), the whole module now (`--all`, from types alone and with
// evidence), and the names a representative application imports (`--app`), with evidence, and optionally checked by
// running the package (`--run --dom`, which executes it). Nothing here edits a project.
//
//   node scripts/declare-measure.js --project <dir> --entries <entries.json> [--run] [--json out.json]
//
// <dir> holds node_modules with the packages installed (offline: `npm install --offline …`); entries.json is
// `[{ "id": "dialog", "spec": "@kobalte/core/dialog", "app": "apps/dialog" }]`, `app` a folder of .rx files under <dir>
// (the application whose imports scope the draft). Counts: `rows` (export rows), `todo` (TODO lines: each one an open
// decision in the new format; one per row and question in the legacy one), `todoWithEvidence` (decisions that carry what
// the code showed), `evidenceNotes` (evidence settled in the safe direction, or noted), `uses`/`provides` (rows with those
// words), and, with --run, `run` (evidence claims confirmed / not confirmed / not settled by running).
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const args = process.argv.slice(2);
const value = f => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : undefined; };
const project = path.resolve(value("--project") ?? ".");
const entries = JSON.parse(fs.readFileSync(path.resolve(value("--entries") ?? path.join(project, "entries.json")), "utf8"));
const bin = path.join(__dirname, "../bin/declare.js");
function draft(spec, flags) {
  const t0 = Date.now();
  const r = spawnSync(process.execPath, ["--conditions=browser", bin, spec, ...flags, "--stats", "--out", path.join(project, ".measure.d.rx")], { cwd: project, encoding: "utf8", maxBuffer: 1 << 26, timeout: 300000 });
  const line = (r.stderr ?? "").split("\n").reverse().find(l => l.startsWith("{\"spec\""));
  const text = fs.existsSync(path.join(project, ".measure.d.rx")) ? fs.readFileSync(path.join(project, ".measure.d.rx"), "utf8") : "";
  fs.rmSync(path.join(project, ".measure.d.rx"), { force: true });
  // the legacy format has no stats of its own: count its lines the same way
  const legacyTodo = text.split("\n").filter(l => /^\/\/ TODO\b/.test(l)).length;
  const stats = line ? JSON.parse(line) : { todo: legacyTodo, rows: text.split("\n").filter(l => /^export\b/.test(l)).length };
  return { ...stats, ms: Date.now() - t0, notes: (r.stderr ?? "").split("\n").filter(l => l.startsWith("rx-declare:")).map(l => l.slice(12)) };
}
const out = [];
for (const e of entries) {
  const app = ["--app", path.join(project, e.app)];
  const row = { id: e.id, spec: e.spec };
  row.before = draft(e.spec, ["--legacy", "--overlay"]);
  row.wholeTypes = draft(e.spec, ["--all", "--no-evidence"]);
  row.whole = draft(e.spec, ["--all"]);
  row.appTypes = draft(e.spec, [...app, "--no-evidence"]);
  row.app = draft(e.spec, app);
  if (args.includes("--run")) row.appRun = draft(e.spec, [...app, "--run", "--dom"]);
  out.push(row);
  process.stderr.write(`measured ${e.id}\n`);
}
const cell = s => s ? `${s.rows} / ${s.todo}${s.todoWithEvidence ? ` (${s.todoWithEvidence} with evidence)` : ""}` : "–";
const lines = [
  "| entry | before: whole, legacy (rows / TODO lines) | whole, types only (rows / decisions) | whole, evidence | app, types only | app, evidence | app, evidence: uses / provides rows | run: confirmed / not confirmed / not settled |",
  "|---|---|---|---|---|---|---|---|",
  ...out.map(r => `| ${r.id} (\`${r.spec}\`) | ${cell(r.before)} | ${cell(r.wholeTypes)} | ${cell(r.whole)} | ${cell(r.appTypes)} | ${cell(r.app)} | ${r.app.uses ?? 0} / ${r.app.provides ?? 0}${r.appRun ? ` → ${r.appRun.uses} / ${r.appRun.provides} after the run` : ""} | ${r.appRun?.run ? `${r.appRun.run.confirmed} / ${r.appRun.run.unconfirmed} / ${r.appRun.run.unsettled}` : r.appRun ? (r.appRun.notes.find(n => /not run/.test(n)) ?? "no claims to check").replace(/(\/[^ ]*\/)?node_modules\//g, "").slice(0, 90) : "–"} |`),
];
console.log(lines.join("\n"));
if (value("--json")) fs.writeFileSync(value("--json"), JSON.stringify(out, null, 2));
