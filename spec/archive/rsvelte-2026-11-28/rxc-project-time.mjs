// What a native mapper (the crate answering `transform` itself) would cost per unit, approximated by `rxc project <entry>`:
// one process that loads, checks and projects the program with its mappings. node rxc-project-time.mjs <run dir> <out.json>
import { readdirSync, existsSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
const [run, outFile] = process.argv.slice(2);
const RXC = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../rs/compiler/target/release/rxc");
const rows = [];
for (const id of readdirSync(run)) {
  const dir = path.join(run, id, "good");
  if (!existsSync(path.join(dir, "main.rx"))) continue;
  const times = [];
  let status, bytes;
  for (let r = 0; r < 4; r++) {
    const t0 = performance.now(); const res = spawnSync("/usr/bin/time", ["-l", RXC, "project", "main.rx"], { cwd: dir, encoding: "utf8", maxBuffer: 1 << 28, timeout: 60000 });
    const m = /([\d.]+) real\s+([\d.]+) user\s+([\d.]+) sys/.exec(res.stderr ?? "");
    times.push({ wall: (performance.now() - t0) / 1000, cpu: m ? +m[2] + +m[3] : NaN });
    status = res.status; bytes = (res.stdout ?? "").length;
  }
  const warm = times.slice(1).map(t => t.wall).sort((a, b) => a - b)[1];
  rows.push({ id, status, bytes, cold: times[0].wall, warm });
}
writeFileSync(outFile, JSON.stringify(rows, null, 1));
const sum = k => Math.round(rows.reduce((a, r) => a + r[k], 0) * 1000) / 1000;
console.log(`units ${rows.length}, status non-zero ${rows.filter(r => r.status !== 0).map(r => r.id).join(",") || "none"}, sum cold ${sum("cold")} s, sum warm (median of 3) ${sum("warm")} s`);
