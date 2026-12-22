// Compiler time and output size, before and now, over the same sources (the "before" checkout's own files).
// node compare.mjs <before checkout> <now checkout>      each compiler alternately, 15 runs each (7 for the ports), medians; <before> needs no .git
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os"; import { join } from "node:path"; import { gzipSync } from "node:zlib";
const [before, now] = process.argv.slice(2); const rxc = r => join(r, "compiler/target/release/rxc");
const git = p => execFileSync("git", ["-C", now, "ls-files", "-co", "--exclude-standard", p], { encoding: "utf8" }).trim().split("\n").filter(Boolean).map(f => join(before, f)).filter(f => { try { return statSync(f).isFile(); } catch { return false; } });
const med = l => l.sort((a, b) => a - b)[l.length >> 1];
const run = (r, args) => { const t = process.hrtime.bigint(); const p = spawnSync(rxc(r), args, { encoding: "utf8", maxBuffer: 1 << 28 }); return { ms: Number(process.hrtime.bigint() - t) / 1e6, code: p.status }; };
const sets = {
  "tracker, its ports and libraries": [join(before, "ports/tracker/app/app.rx")].filter(f => { try { statSync(f); return true; } catch { return false; } }),
  "ports: every module": readdirSync(join(before, "ports")).flatMap(p => { const d = join(before, "ports", p, "src"); try { return readdirSync(d).filter(f => f.endsWith(".rx") && !f.endsWith(".d.rx")).map(f => join(d, f)); } catch { return []; } }),
  "examples": git("examples/*.rx").filter(f => !f.endsWith(".d.rx")),
};
for (const [name, files] of Object.entries(sets)) {
  if (!files.length) { console.log(JSON.stringify({ set: name, files: 0 })); continue; }
  const t = { before: [], now: [] };
  for (let i = 0; i < (files.length > 100 ? 8 : 16); i++) for (const [k, r] of i % 2 ? [["now", now], ["before", before]] : [["before", before], ["now", now]]) { const x = run(r, ["check", ...files]); if (i) t[k].push(x.ms); }
  console.log(JSON.stringify({ set: name, files: files.length, check_ms_before: +med(t.before).toFixed(1), check_ms_now: +med(t.now).toFixed(1) }));
}
// what each program compiles to: the same program, both compilers
const size = (r, f, target) => { const d = mkdtempSync(join(tmpdir(), "rx-size-")); try { const p = spawnSync(rxc(r), ["compile", f, "--out", d, "--target", target], { encoding: "utf8" }); if (p.status) return null;
  const js = readdirSync(d, { recursive: true }).filter(x => /\.m?js$/.test(x)).sort().map(x => readFileSync(join(d, x), "utf8")).join("\n"); return { js, n: Buffer.byteLength(js), gz: gzipSync(js).length }; } finally { rmSync(d, { recursive: true, force: true }); } };
for (const target of ["dom", "ssr"]) {
  const s = { programs: 0, same: 0, before: 0, now: 0, gz_before: 0, gz_now: 0, one_side_only: [] }; const grown = [];
  for (const f of [...sets.examples, ...sets["ports: every module"]]) { const a = size(before, f, target), b = size(now, f, target);
    if (!a !== !b) s.one_side_only.push(f.replace(before + "/", "")); if (!a || !b) continue;
    s.programs++; s.before += a.n; s.now += b.n; s.gz_before += a.gz; s.gz_now += b.gz; if (a.js === b.js) s.same++; else grown.push([f.replace(before + "/", ""), b.n - a.n]); }
  console.log(JSON.stringify({ target, ...s, changed: grown.sort((a, b) => b[1] - a[1]) }));
}
for (const f of ["web.js", "server.js"]) { const [a, b] = [before, now].map(r => readFileSync(join(r, "runtime/dist", f))); console.log(JSON.stringify({ runtime: f, before: a.length, now: b.length, gz_before: gzipSync(a).length, gz_now: gzipSync(b).length })); }
