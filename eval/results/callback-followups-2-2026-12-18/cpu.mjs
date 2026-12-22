// CPU time on real code, before and after (eval/results/callback-followups-2-2026-12-18). realcode.mjs's two runs had
// different loads, so their wall times say nothing; this one runs the two binaries back to back on each file, one
// process at a time, and takes user+system CPU from /usr/bin/time, which load moves much less than wall time. Files
// either binary refuses by signature version (the in-tree dists are printed at 8, which the baseline refuses) are left
// out, as are files whose verdicts differ (none, per realcode/compare.json). Run from the repository root:
//   node eval/results/callback-followups-2-2026-12-18/cpu.mjs <before rxc> <after rxc> > cpu.json
import { spawnSync, execFileSync } from "node:child_process";
const [a, b] = process.argv.slice(2);
if (!a || !b) { console.error("usage: cpu.mjs <before rxc> <after rxc>"); process.exit(2); }
const files = execFileSync("find", ["ports", "examples", "bench", "packages", "-name", "*.rx", "-not", "-path", "*/node_modules/*", "-not", "-path", "*/dist/*", "-not", "-name", "*.d.rx", "-not", "-path", "*/.fixes-*", "-not", "-path", "*/.cache/*"], { encoding: "utf8" }).trim().split("\n").sort();
const load = () => execFileSync("sysctl", ["-n", "vm.loadavg"], { encoding: "utf8" }).trim();
const run = (rxc, file) => {
  const t0 = Date.now();
  const p = spawnSync("/usr/bin/time", ["-p", rxc, "check", "--json", file], { encoding: "utf8", timeout: 60000, maxBuffer: 64 << 20 });
  const wall = Date.now() - t0;
  const num = k => Number((p.stderr.match(new RegExp(`^${k} +([0-9.]+)`, "m")) ?? [])[1] ?? NaN) * 1000;
  let v;
  try { const ds = JSON.parse(p.stdout).diagnostics ?? []; v = ds.some(d => /printed by another version of the compiler/.test(d.message ?? "")) ? "VERSION" : [...new Set(ds.map(d => d.code))].sort().join(",") || "ok"; } catch { v = "ERROR"; }
  return { v, wall, cpu: num("user") + num("sys") };
};
const startLoad = load(), t0 = Date.now(), rows = [];
for (const file of files) {
  const before = run(a, file), after = run(b, file);
  rows.push({ file, before, after });
}
const kept = rows.filter(r => r.before.v === r.after.v && r.before.v !== "VERSION" && r.before.v !== "ERROR");
const sum = (k, f) => Math.round(kept.reduce((n, r) => n + r[k][f], 0));
const slow = kept.map(r => ({ file: r.file, beforeCpu: r.before.cpu, afterCpu: r.after.cpu, delta: r.after.cpu - r.before.cpu })).sort((x, y) => y.delta - x.delta).slice(0, 10);
console.log(JSON.stringify({ files: rows.length, kept: kept.length, versionOrError: rows.filter(r => [r.before.v, r.after.v].some(v => v === "VERSION" || v === "ERROR")).length, differing: rows.filter(r => r.before.v !== r.after.v && ![r.before.v, r.after.v].includes("VERSION")).map(r => ({ file: r.file, before: r.before.v, after: r.after.v })), cpuMs: { before: sum("before", "cpu"), after: sum("after", "cpu") }, wallMs: { before: sum("before", "wall"), after: sum("after", "wall") }, mostSlowedFiles: slow, totalWallMs: Date.now() - t0, load: [startLoad, load()] }, null, 1));
