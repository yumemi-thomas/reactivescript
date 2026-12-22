import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { requireClean } from "./control.mjs";
import { applyEdits, delta } from "./harness.mjs";

test("a shifted baseline occurrence cannot hide an earlier duplicate", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "rx-delta-"));
  try {
    const file = "main.rx";
    writeFileSync(path.join(dir, file), "one\ntwo\nthree\nfour\nfive\nold\n");
    const edit = applyEdits(dir, [[file, "two", "new\ntwo"], [file, "one", "a\nb"]]);
    const diag = line => ({ code: "X", file, line, msg: "line " + line });
    assert.equal(edit.mapLine(diag(6)), 8);
    assert.equal(edit.ranges[0].first, 3);
    assert.deepEqual(delta([diag(6)], [diag(3), diag(8)], edit.mapLine).fresh, [diag(3)]);
    assert.deepEqual(delta([diag(6)], [diag(3)], edit.mapLine).fresh, []);
    edit.undo();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("reviewed and native controls fail closed while drafts keep their baseline", () => {
  for (const control of [{ rx: [{}] }, { rx: [], ts: { errors: [], projected: [], rx: [], status: 1 } },
    { rx: [], runtime: { compiled: true, checks: [], problems: [] } }]) {
    for (const mode of ["reviewed", "native"]) assert.throws(() => requireClean(mode, control, "primitives"), /dirty control/);
    for (const mode of ["generated", "permissive"]) requireClean(mode, control, "primitives");
  }
});
