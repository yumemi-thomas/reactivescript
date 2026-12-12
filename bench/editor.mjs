// Exercise the same in-process compiler used by the language server.
// Wall times are descriptive. The assertions are deterministic work counts.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import rxc from "../tooling/rx-language-server/src/rxc.js";

const leaves = Number(process.argv[2] ?? 1000);
assert(Number.isInteger(leaves) && leaves > 0, "specify a positive number of leaf modules");
assert(rxc.wasmPath() && !process.env.RXC, "build the WASM compiler and unset RXC to measure a persistent worker");
const width = 20;
const count = leaves + Math.ceil(leaves / width) + 1;
assert(count <= 4096, "warm runs require at most 4,096 modules including barrels and entry");
const dir = mkdtempSync(path.join(tmpdir(), "rx-editor-"));
const entry = path.join(dir, "main.rx");
const leaf = (i, seed) => `source n := ${seed}
export fn read${i}() => n + 1
export action bump${i}() { n := n + 1 }`;
const median = ns => ns.sort((a, b) => a - b)[Math.floor(ns.length / 2)];
try {
  const imports = [];
  for (let i = 0; i < leaves; i += width) {
    const rows = [];
    for (let j = i; j < Math.min(i + width, leaves); j++) {
      writeFileSync(path.join(dir, `leaf${j}.rx`), leaf(j, j));
      rows.push(`export { read${j} } from "./leaf${j}"`);
    }
    writeFileSync(path.join(dir, `group${i}.rx`), rows.join("\n"));
    imports.push(`import { read${i} } from "./group${i}"`);
  }
  const source = [...imports, "answer = read0()"].join("\n");
  writeFileSync(entry, source);
  const changed = path.join(dir, "leaf0.rx");
  const measure = (name, expected, parsed, edit, iterations = 7) => {
    const times = [];
    let result;
    for (let i = 0; i < iterations; i++) {
      const overlays = edit(i);
      const start = performance.now();
      result = rxc.analyze(entry, source, undefined, overlays);
      times.push(performance.now() - start);
      assert.equal(result.modules.length, count);
      assert.equal(result.stats.checked.length, expected, name);
      assert.equal(result.stats.parsed.length, parsed, name);
      assert.deepEqual(result.diagnostics.map(d => d.code), name === "effect change" && i % 2 === 0 ? ["ACTION_CALLED_IN_OWNED_SCOPE"] : []);
    }
    console.log(`${name.padEnd(18)} ${String(parsed).padStart(7)} ${String(expected).padStart(8)} ${median(times).toFixed(1).padStart(10)}`);
  };
  console.log(`${count} modules       parsed  checked  median ms`);
  measure("cold", count, count, () => ({}), 1);
  measure("unchanged", 0, 0, () => ({}));
  measure("private edit", 1, 1, i => ({ [changed]: leaf(0, i + 10) }));
  measure("effect change", 3, 1, i => ({ [changed]: i % 2 ? leaf(0, 0) : "export action read0() {}" }));
} finally {
  rmSync(dir, {recursive: true, force: true});
}
