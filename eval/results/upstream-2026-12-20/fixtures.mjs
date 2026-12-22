// Local fixtures for #104. No author sessions. Requires a built release rxc.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { feedback, prompt } from "../../micro/bench.mjs";
import { plan, replay } from "../../micro/pilot.mjs";

const rxc = resolve(import.meta.dirname, "../../../compiler/target/release/rxc");
const good = {
  receipt: "let n = count + 1; count := n; seen := n",
  previous: "seen := count; count := count + 1",
  held: "let n = latest seq + 1; seq := n; add(n)",
  immediate: "let n = seq + 1; onFlush(() => { seq := n }); add(n)",
};
const refused = {
  receipt: ["count := count + 1; seen := count", "STALE_OWN_READ"],
  held: ["let n = seq + 1; seq := n; add(n)", "LOST_UPDATE"],
};
const scratch = mkdtempSync(join(tmpdir(), "rx-fixtures-"));
try {
  const run = join(scratch, "run");
  const trials = plan(run, 1, "seed-1");
  assert.equal(trials.length, 8);
  assert.ok(replay(run).summary.every(row => row.missing === 1));
  for (const { id, task, condition } of trials) {
    // Use one refusal per pair to exercise the repair path.
    const bad = condition === "bare" && refused[task];
    const attempts = bad ? [["first", ...bad], ["repair", good[task]]] : [["first", good[task]]];
    for (const [name, body, code] of attempts) {
      writeFileSync(join(run, id, name + ".rx"), body);
      const file = join(scratch, "main.rx");
      const program = prompt(task, "bare").split("\n").slice(2).join("\n");
      writeFileSync(file, program.replace("BODY", body));
      const rust = spawnSync(rxc, ["check", "--json", file], { encoding: "utf8" });
      if (rust.error) throw rust.error;
      assert.equal(rust.status, code ? 1 : 0, rust.stderr || rust.stdout);
      const codes = JSON.parse(rust.stdout).diagnostics.map(d => d.code);
      const ref = feedback(task, body);
      assert.equal(ref.status, code ? "refused" : "accepted");
      assert.deepEqual(codes, code ? [code] : []);
      assert.deepEqual(codes, ref.codes ?? []);
    }
  }
  const report = replay(run);
  for (const row of report.summary) {
    const bad = Number(row.condition === "bare" && !!refused[row.task]);
    assert.deepEqual([row.pass, row.refused, row.eligible, row.recovered], [1 - bad, bad, bad, bad]);
  }
  console.log(JSON.stringify({ fixturesOnly: true, seed: "seed-1", summary: report.summary }, null, 2));
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
