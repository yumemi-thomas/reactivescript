// What `conform.ts` says of a child that never answers, one that fails and one that answers nonsense: each is an error that
// names the batch and keeps its input, and the one that never answers is killed once, not tried again.
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const dir = mkdtempSync(join(tmpdir(), "rx-conform-"));
process.env.RX_STALLED = join(dir, "kept");
const { conform } = await import("./conform.ts");
const fake = (name: string, body: string) => { const f = join(dir, name); writeFileSync(f, `#!/bin/sh\necho run >> ${join(dir, name)}.runs\n${body}\n`); chmodSync(f, 0o755); return f; };
const kept = (e: Error) => /kept in (.*?);/.exec(e.message)![1];
try {
  const t = Date.now();
  const stalled = await conform(fake("stalls", "exec sleep 600"), [{ id: "one" }], "a batch that stalls", 1).then(() => assert.fail("it answered"), e => e as Error);
  assert.ok(Date.now() - t < 30_000, "it is bounded");
  assert.match(stalled.message, /^a batch that stalls \(1 programs, 14 bytes\): no answer in 1 s \(pid \d+, state \S+, CPU \S+; 0 bytes of its input still to hand it, 0 bytes answered\)\n/);
  assert.deepEqual(readdirSync(kept(stalled)).sort(), ["input.json", "lsof.txt", "ps.txt", "sample.txt", "stderr.txt", "stdout.txt"]);
  assert.equal(readFileSync(join(kept(stalled), "input.json"), "utf8"), '[{"id":"one"}]');
  assert.throws(() => process.kill(Number(/pid (\d+)/.exec(stalled.message)![1]), 0), "it is killed");
  assert.equal(readFileSync(join(dir, "stalls.runs"), "utf8"), "run\n", "once");
  const failed = await conform(fake("fails", "cat > /dev/null; echo why >&2; exit 3"), [{}], "a batch that fails").then(() => assert.fail(), e => e as Error);
  assert.match(failed.message, /exit 3 after \d+ ms: why\n/); assert.ok(existsSync(join(kept(failed), "input.json")));
  const nonsense = await conform(fake("nonsense", "cat > /dev/null; echo hello"), [{}], "a batch answered with nonsense").then(() => assert.fail(), e => e as Error);
  assert.match(nonsense.message, /not JSON/);
  assert.deepEqual(await conform(fake("answers", "cat > /dev/null; echo '[1]'"), [{}], "a batch"), [1]);
  console.log("✓ a child of a suite that stalls, fails or answers nonsense ends the run with its input kept");
} finally { rmSync(dir, { recursive: true, force: true }); }
