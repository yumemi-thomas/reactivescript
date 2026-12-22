// Precision on real code (eval/results/callback-followups-2-2026-12-18): every .rx source under ports/, examples/, bench/
// and packages/ (not node_modules, dist or declarations) is checked as an entry by one rxc build, and two such runs are
// compared file by file. The signature version changed (7 → 8), so the two runs read different builds of the in-tree
// package dists: run the baseline on dists it built, rebuild the dists with the new compiler, run the new build. Run
// from the repository root:
//   node eval/results/callback-followups-2-2026-12-18/realcode.mjs run <rxc> > run.json
//   node eval/results/callback-followups-2-2026-12-18/realcode.mjs compare before.json after.json > compare.json
// Four workers at a time, 60 s per file; a timeout is a verdict of its own. A file whose package dist was printed at the
// other signature version (a stale copy under .cache) is refused by version, not by the analysis: VERSION, kept apart.
import { spawn, execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
const [mode, a, b] = process.argv.slice(2);
if (mode === "compare") {
  const before = JSON.parse(readFileSync(a, "utf8")), after = JSON.parse(readFileSync(b, "utf8"));
  const by = new Map(after.rows.map(r => [r.file, r]));
  const rows = before.rows.map(r => ({ file: r.file, before: r.v, after: by.get(r.file)?.v ?? "MISSING", beforeMs: r.ms, afterMs: by.get(r.file)?.ms ?? 0 }));
  const version = rows.filter(r => r.before === "VERSION" || r.after === "VERSION");
  const changed = rows.filter(r => r.before !== r.after && r.before !== "VERSION" && r.after !== "VERSION");
  const sum = k => rows.reduce((n, r) => n + r[k], 0);
  console.log(JSON.stringify({ files: rows.length, compared: rows.length - version.length, versionRefused: { before: rows.filter(r => r.before === "VERSION").length, after: rows.filter(r => r.after === "VERSION").length, either: version.length }, changed, beforeMsTotal: sum("beforeMs"), afterMsTotal: sum("afterMs"), loads: { before: before.load, after: after.load } }, null, 1));
  process.exit(0);
}
if (mode !== "run" || !a) { console.error("usage: realcode.mjs run <rxc> | compare <before.json> <after.json>"); process.exit(2); }
const files = execFileSync("find", ["ports", "examples", "bench", "packages", "-name", "*.rx", "-not", "-path", "*/node_modules/*", "-not", "-path", "*/dist/*", "-not", "-name", "*.d.rx", "-not", "-path", "*/.fixes-*"], { encoding: "utf8" }).trim().split("\n").sort();
const load = () => execFileSync("sysctl", ["-n", "vm.loadavg"], { encoding: "utf8" }).trim();
const check = file => new Promise(done => {
  const p = spawn(a, ["check", "--json", file], { stdio: ["ignore", "pipe", "pipe"] });
  let out = "", t0 = Date.now();
  const timer = setTimeout(() => p.kill("SIGKILL"), 60000);
  p.stdout.on("data", d => out += d);
  p.on("close", (code, signal) => {
    clearTimeout(timer);
    let v;
    try { const ds = JSON.parse(out).diagnostics ?? []; v = ds.some(d => /printed by another version of the compiler/.test(d.message ?? "")) ? "VERSION" : [...new Set(ds.map(d => d.code))].sort().join(",") || "ok"; } catch { v = signal ? "TIMEOUT" : "ERROR " + out.slice(0, 80); }
    done({ v, ms: Date.now() - t0 });
  });
});
const rows = [], startLoad = load(), t0 = Date.now();
let next = 0;
async function worker() {
  while (next < files.length) {
    const f = files[next++];
    rows.push({ file: f, ...(await check(f)) });
  }
}
await Promise.all([worker(), worker(), worker(), worker()]);
rows.sort((x, y) => x.file < y.file ? -1 : 1);
console.log(JSON.stringify({ rxc: a, files: rows.length, wallMs: Date.now() - t0, load: [startLoad, load()], rows }, null, 1));
