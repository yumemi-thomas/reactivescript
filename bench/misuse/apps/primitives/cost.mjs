// Pass two completed paired run directories. Each CLI reads its own installed graph.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { sha } from "../../lib/harness.mjs";

const runs = process.argv.slice(2).map(folder => {
  const { rxc } = JSON.parse(readFileSync(path.join(folder, "run.json"), "utf8"));
  assert.equal(sha(rxc.path), rxc.sha256);
  const app = mode => path.resolve(folder, "stage", mode, "primitives");
  const dist = path.join(app("native"), "node_modules/@rx-ports/solid-primitives/dist");
  const files = readdirSync(dist, { recursive: true });
  function bytes(ext) {
    const matching = files.filter(f => f.endsWith(ext));
    return { files: matching.length, bytes: matching.reduce((n, f) => n + statSync(path.join(dist, f)).size, 0) };
  }
  return { app, rxc, signatures: bytes(".d.rx"), contracts: bytes(".rx.json"), reviewed: [], native: [] };
});
assert.equal(runs.length, 2);
for (let round = -4; round < 31; round++) {
  for (const mode of ["reviewed", "native"]) {
    for (const run of round % 2 ? runs : [...runs].reverse()) {
      const start = performance.now();
      const out = execFileSync(run.rxc.path, ["check", "--json", "--spa", path.join(run.app(mode), "main.rx")]);
      const ms = performance.now() - start;
      const answer = JSON.parse(out);
      assert.ok(!answer.error && !answer.diagnostics?.length);
      if (round >= 0) run[mode].push(ms);
    }
  }
}
function stats(times) {
  times.sort((a, b) => a - b);
  return { median: +times[15].toFixed(2), p95: +times[29].toFixed(2) };
}
console.log(JSON.stringify(runs.map(({ rxc, signatures, contracts, reviewed, native }) => ({
  compiler: rxc.sha256, signatures, contracts, reviewedMs: stats(reviewed), nativeMs: stats(native),
})), null, 2));
