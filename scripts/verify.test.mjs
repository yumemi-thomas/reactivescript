import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { delta, inputs, plan } from "./verify.mjs";

test("dirty source bytes, additions and deletions, independent of mtime", t => {
  const root = mkdtempSync(join(tmpdir(), "rx-verify-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  execFileSync("git", ["init", "-q", root]);
  mkdirSync(join(root, "ref"));
  const file = join(root, "ref/a.ts");
  const before = inputs(root);
  writeFileSync(file, "a");
  utimesSync(file, 100, 100);
  const added = inputs(root);
  assert.deepEqual(delta(before, added), ["ref/a.ts"]);
  writeFileSync(file, "b");
  utimesSync(file, 100, 100);
  const edited = inputs(root);
  assert.deepEqual(delta(added, edited), ["ref/a.ts"]);
  rmSync(file);
  assert.deepEqual(delta(edited, inputs(root)), ["ref/a.ts"]);
});

test("a clean targeted round still runs smoke checks and fast never consumes the change list", () => {
  const smoke = plan("fast", ["compiler/src/check.rs"]);
  assert.deepEqual(plan("targeted", []), smoke);
  assert.deepEqual([...smoke.jobs.keys()], ["typecheck", "focused", "crate"]);
  assert.equal(smoke.setup.length, 1);
  const scenario = plan("targeted", ["scenarios/S-action-reconcile.md"]);
  assert.ok(scenario.jobs.has("scenarios") && scenario.jobs.has("compiled"));
  assert.equal(scenario.setup.length, 1);
  assert.ok(scenario.jobs.has("micro"));
  assert.ok(plan("targeted", ["eval/micro/bench.mjs"]).jobs.has("micro"));
  assert.ok(plan("full", []).jobs.has("micro"));
  assert.ok(plan("targeted", ["compiler/src/check.rs"]).jobs.has("cargo"));
  assert.ok(plan("targeted", ["tooling/rx-language-server/bin/tsc.js"]).jobs.has("language-watch"));
});

test("one writer per port, prerequisites before consumers, expensive controls in full", () => {
  const full = plan("full", []);
  const commands = [...full.jobs.values()].flat();
  assert.deepEqual(full.jobs.get("bench"), ["node bench/run.mjs --check --strict", "node compiler/test/confined.mjs"]);
  assert.equal(commands.filter(c => c.endsWith("/confined.mjs")).length, 1);
  assert.ok(plan("targeted", ["runtime/src/index.ts"]).jobs.has("confined"));
  assert.ok(full.jobs.has("verification"));
  assert.equal(commands.filter(c => c.startsWith("npm --prefix ports/")).length, 6);
  for (const [dep, consumer] of [["solid-primitives", "kobalte"], ["tanstack-solid-query", "tanstack-solid-router"]]) {
    const chain = [dep, consumer].map(n => "npm --prefix ports/" + n + " test");
    for (const scope of [full, plan("targeted", ["ports/" + consumer + "/src/change.rx"])]) {
      assert.deepEqual(scope.jobs.get(dep + "+" + consumer), chain);
    }
  }
  for (const name of ["ssr", "language", "contracts", "bench", "cargo", "nodes", "type-words", "cuts", "handlers", "extended", "edits"]) assert.ok(full.jobs.has(name));
  assert.deepEqual([...full.alone.keys()], ["composition", "bounds"]);
  assert.equal(commands.filter(c => c.includes("--cases 10000")).length, 5);
});
