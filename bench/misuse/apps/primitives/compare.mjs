// Report only this pair of runs. Leave the historical multi-app report alone.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { out, sha } from "../../lib/harness.mjs";
import { classify } from "../../lib/classify.mjs";
import { requireClean } from "../../lib/control.mjs";
import spec from "./cases.mjs";

const read = file => JSON.parse(readFileSync(path.join(out, file), "utf8"));
const { rxc } = read("run.json");
assert.equal(sha(rxc.path), rxc.sha256);
const summary = {};
for (const mode of ["reviewed", "native"]) {
  const r = read(`results/${mode}/primitives.json`);
  assert.equal(r.mode, mode);
  assert.equal(r.app, "primitives");
  assert.equal(r.rxc, rxc.path);
  assert.ok(r.measured.ts && r.measured.runtime && r.control.ts && r.control.runtime);
  requireClean(mode, r.control, r.app);
  for (const kind of ["cases", "controls"]) {
    assert.deepEqual(r[kind].map(x => x.id), spec[kind].map(x => x.id));
    for (const m of r[kind]) {
      assert.ok(!m.invalid && !m.buildError && m.rx && m.ts && m.runtime && m.ts.status !== null, m.id);
      if (kind === "controls") {
        assert.ok(!m.rx.total && !m.ts.status && m.runtime.outcome === "no-observed-effect" && !m.runtime.stopped,
          `Dirty ${mode} variant ${m.id}`);
      }
    }
  }
  const rows = r.cases.map((m, i) => ({ id: m.id, ...classify(m, spec.cases[i], mode) }));
  assert.ok(rows.every(c => c.status === "measured"));
  const either = c => c.rxCaught || c.tsCaught || c.projCaught;
  summary[mode] = {
    checks: r.control.runtime.checks.length, variants: r.controls.length, cases: rows.length,
    rx: rows.filter(c => c.rxCaught).length, ts: rows.filter(c => c.tsCaught).length,
    projected: rows.filter(c => c.projCaught).length, combined: rows.filter(either).length,
    misses: Object.fromEntries(rows.filter(c => !either(c)).map(c => [c.id, c.runtime.outcome])),
  };
}
console.log(JSON.stringify({ compiler: rxc.sha256, ...summary }, null, 2));
