// Diagnostic experiments. These expected outcomes were investigation
// hypotheses. Use the regression suites for the final language rules.
import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import { resolve } from "node:path"
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { checkModules } from "../../../../ref/src/check.ts"
import { loadModules } from "../../../../ref/src/modules.ts"

const root = resolve(import.meta.dirname, "../../../..")
const rxc = resolve(process.env.RXC || resolve(root, "compiler/target/release/rxc"))
const cases = gunzipSync(readFileSync(new URL("examples.json.gz", import.meta.url)))
const hash = data => createHash("sha256").update(data).digest("hex")
const names = process.argv.slice(2).filter(name => !name.startsWith("--"))
const selected = JSON.parse(cases).filter(row => !names.length || names.includes(row.group))
if (!selected.length) throw Error("No such group")

const codes = r => r.diags ? [...new Set(r.diags.map(d => d.code))].sort().join(",") || "-" : r.code
const rows = []
for (let i = 0; i < selected.length; i += 60) {
  const part = selected.slice(i, i + 60)
  const input = JSON.stringify(part.map(({ files }) => ({ files, entry: "main.rx" })))
  const actual = JSON.parse(execFileSync(rxc, ["conform"], { input, maxBuffer: 128 << 20, timeout: 90000 }))
  if (actual.length !== part.length) throw Error("Missing checker result")
  for (const [n, { files, ...row }] of part.entries()) {
    let ref
    try { ref = codes(checkModules(loadModules("main.rx", file => files[file]), false)) }
    catch (e) { if (!e.code) throw e; ref = e.code }
    const got = codes(actual[n])
    if (!got || actual[n].panic) throw Error(JSON.stringify({ row, outcome: actual[n] }))
    if (got !== ref) throw Error(JSON.stringify({ row, ref, got }))
    if (process.argv.includes("--verbose") && got !== row.want) console.error(row.group, row.example, row.layout, row.want, "→", got)
    rows.push({ ...row, got })
  }
}
function count(group, key) {
  const valid = group.filter(row => row.want === "-")
  const other = group.filter(row => row.want !== "-")
  let mixed = 0, placements = 0
  for (const [index, row] of group.entries()) {
    if (row.layout !== "local") continue
    const triple = group.slice(index, index + 3)
    if (!triple.every(r => r.example === row.example) ||
        triple.map(r => r.layout).join(",") !== "local,source,barrel") throw Error("Placement order")
    ++placements
    if (new Set(triple.map(r => r[key] === "-")).size > 1) ++mixed
  }
  return {
    controls: valid.length,
    rejected: valid.filter(row => row[key] !== "-").length,
    negatives: other.length,
    accepted: other.filter(row => row[key] === "-").length,
    differentDiagnostics: other.filter(row => row[key] !== "-" && row[key] !== row.want).length,
    placements, mixed
  }
}
const results = Object.entries(Object.groupBy(rows, row => row.group)).map(([group, tests]) => ({
  group, n: tests.length, before: count(tests, "before"), after: count(tests, "got")
}))
const report = { cases: hash(cases), compiler: hash(readFileSync(rxc)), results,
  changed: rows.filter(r => r.before !== r.got).length,
  exceptions: rows.filter(r => r.want !== r.got) }
if (process.argv.includes("--json")) console.log(JSON.stringify(report, null, 2))
else console.table(results.map(({group, n, before, after}) => {
  const both = k => before[k] + " → " + after[k]
  return { group, n, controls: after.controls, rejected: both("rejected"), accepted: both("accepted"),
    other: both("differentDiagnostics"), triples: after.placements, mixed: both("mixed") }
}))
