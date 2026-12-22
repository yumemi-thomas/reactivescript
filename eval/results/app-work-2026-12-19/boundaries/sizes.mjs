// Compare generated export rows on the same set of example and port
// entry points. Headers and package sidecars are excluded. A failure
// to load one of the modules is recorded, never counted as a zero.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { resolve } from "node:path"
import { collect, basis, root, sha } from "./projects.mjs"

const binary = resolve(process.env.RXC || resolve(root, "compiler/target/release/rxc"))

const measured = []
for (let i = 0; i < basis.files.length; i += 6) {
  const part = basis.files.slice(i, i + 6)
  const batch = part.map(collect)
  const results = JSON.parse(execFileSync(binary, ["conform"], {
    input: JSON.stringify(batch), maxBuffer: 384 << 20, timeout: 90000
  }))
  assert.equal(results.length, batch.length)
  for (const [j, output] of results.entries()) {
    const { file, before, intermediate } = part[j]
    if (output.panic) throw Error(file + " " + output.panic)
    const sig = output.sigs?.[batch[j].entry]
    const rows = sig?.split("\n").filter(line => line.startsWith("export "))
    const current = rows ? { bytes: Buffer.byteLength(rows.join("\n")), exports: rows.length, diags: output.diags.length }
      : { error: output.code ?? output.error ?? "error" }
    measured.push({ file, before, intermediate, current })
  }
}

const stages = ["before", "intermediate", "current"]
const common = measured.filter(r => stages.every(stage => r[stage].bytes !== undefined))
const total = stage => Object.fromEntries(["bytes", "exports", "diags"].map(key =>
  [key, common.reduce((n, r) => n + r[stage][key], 0)]))
const totals = Object.fromEntries(stages.map(stage => [stage, total(stage)]))
const delta = r => r.current.bytes - r.before.bytes
const report = {
  compiler: { before: basis.before, intermediate: basis.intermediate, current: sha(binary) },
  entries: measured.length, common: common.length, totals,
  excluded: measured.filter(r => !common.includes(r)),
  changedCounts: common.filter(r => r.before.diags !== r.current.diags || r.before.exports !== r.current.exports),
  largestIncreases: common.toSorted((a, b) => delta(b) - delta(a)).slice(0, 10)
}
if (process.argv.includes("--json")) console.log(JSON.stringify(report, null, 2))
else {
  console.log(common.length, "of", measured.length, "entries returned export rows at all three stages.")
  console.table(totals)
  console.log("Changed counts", report.changedCounts)
  console.table(report.largestIncreases.map(r => ({ file: r.file, delta: delta(r) })))
}
