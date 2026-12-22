// The work each binary does on real code, as the processor counts it: `/usr/bin/time -l`'s "instructions retired" of
// `rxc check`, which load does not move (CPU time here moves by 30% between two runs of the same file). Each distinct file
// once (by content), 8 at a time. From the repository root:
//   node eval/results/callback-simplify-2026-12-19/instructions.mjs <before rxc> <after rxc> > instructions.json
import { execFile, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
const [a, b] = process.argv.slice(2);
const seen = new Set(), files = execFileSync("find", ["ports", "examples", "bench", "packages", "-name", "*.rx", "-not", "-path", "*/node_modules/*", "-not", "-path", "*/dist/*", "-not", "-name", "*.d.rx", "-not", "-path", "*/.*/*"], { encoding: "utf8" }).trim().split("\n").sort()
  .filter(f => { const h = createHash("sha256").update(readFileSync(f)).digest("hex"); return !seen.has(h) && seen.add(h); });
const run = (rxc, file) => new Promise(done => execFile("/usr/bin/time", ["-l", rxc, "check", "--json", file], { encoding: "utf8", timeout: 60000, maxBuffer: 64 << 20 }, (_, out, err) => {
  let said; try { const ds = JSON.parse(out).diagnostics ?? []; said = ds.some(d => d.code === "STALE_PACKAGE" || /printed by another version/.test(d.msg ?? d.message ?? "")) ? "STALE" : [...new Set(ds.map(d => d.code))].sort().join(",") || "ok"; } catch { said = "ERROR"; }
  done({ said, n: Number(/(\d+)\s+instructions retired/.exec(err)?.[1] ?? NaN) / 1e6 });
}));
const rows = []; let at = 0;
await Promise.all(Array.from({ length: 8 }, async () => { while (at < files.length) { const file = files[at++]; rows.push({ file, before: await run(a, file), after: await run(b, file) }); } }));
const kept = rows.filter(r => r.before.said === r.after.said && !["STALE", "ERROR"].includes(r.before.said)), sum = k => Math.round(kept.reduce((n, r) => n + r[k].n, 0));
const by = f => kept.map(r => ({ file: r.file, before: Math.round(r.before.n), after: Math.round(r.after.n) })).sort(f).slice(0, 12);
console.log(JSON.stringify({ files: rows.length, kept: kept.length, differing: rows.filter(r => r.before.said !== r.after.said).map(r => [r.file, r.before.said, r.after.said]), millionInstructions: { before: sum("before"), after: sum("after"), ratio: +(sum("after") / sum("before")).toFixed(4) },
  most: by((x, y) => (y.after - y.before) - (x.after - x.before)), least: by((x, y) => (x.after - x.before) - (y.after - y.before)) }, null, 1));
