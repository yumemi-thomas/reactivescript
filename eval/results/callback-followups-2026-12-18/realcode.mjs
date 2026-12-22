// Precision on real code (eval/results/callback-followups-2026-12-18): every .rx source under ports/, examples/, bench/ and
// packages/ (not node_modules, dist or declarations) is checked as an entry by two rxc builds, and their verdicts are
// compared file by file. Run from the repository root:
//   node eval/results/callback-followups-2026-12-18/realcode.mjs <before rxc> <after rxc> > out.json
// Four workers at a time, 60 s per file; a timeout is a verdict of its own.
import { spawn } from "node:child_process";
import { execFileSync } from "node:child_process";
const [before, after] = process.argv.slice(2);
const files = execFileSync("find", ["ports", "examples", "bench", "packages", "-name", "*.rx", "-not", "-path", "*/node_modules/*", "-not", "-path", "*/dist/*", "-not", "-name", "*.d.rx", "-not", "-path", "*/.fixes-*"], { encoding: "utf8" }).trim().split("\n").sort();
const check = (bin, file) => new Promise(done => {
  const p = spawn(bin, ["check", "--json", file], { stdio: ["ignore", "pipe", "pipe"] });
  let out = "", t0 = Date.now();
  const timer = setTimeout(() => p.kill("SIGKILL"), 60000);
  p.stdout.on("data", d => out += d);
  p.on("close", (code, signal) => {
    clearTimeout(timer);
    let v;
    // a dist printed at the other signature version (the before build reads 6, this tree's dists are 7; a stale copy under
    // .cache may be 6) is refused by version, not by the analysis: VERSION, kept apart from the verdicts compared
    try { const ds = JSON.parse(out).diagnostics ?? []; v = ds.some(d => /printed by another version of the compiler/.test(d.message ?? "")) ? "VERSION" : [...new Set(ds.map(d => d.code))].sort().join(",") || "ok"; } catch { v = signal ? "TIMEOUT" : "ERROR " + out.slice(0, 80); }
    done({ v, ms: Date.now() - t0 });
  });
});
const rows = [];
let next = 0;
async function worker() {
  while (next < files.length) {
    const f = files[next++];
    const a = await check(before, f), b = await check(after, f);
    rows.push({ file: f, before: a.v, after: b.v, beforeMs: a.ms, afterMs: b.ms });
  }
}
await Promise.all([worker(), worker(), worker(), worker()]);
rows.sort((x, y) => x.file < y.file ? -1 : 1);
const version = rows.filter(r => r.before === "VERSION" || r.after === "VERSION");
const changed = rows.filter(r => r.before !== r.after && r.before !== "VERSION" && r.after !== "VERSION");
const sum = k => rows.reduce((n, r) => n + r[k], 0);
console.log(JSON.stringify({ files: rows.length, compared: rows.length - version.length, versionRefused: { before: version.filter(r => r.before === "VERSION").length, after: version.filter(r => r.after === "VERSION").length }, changed, beforeMsTotal: sum("beforeMs"), afterMsTotal: sum("afterMs"), rows }, null, 1));
