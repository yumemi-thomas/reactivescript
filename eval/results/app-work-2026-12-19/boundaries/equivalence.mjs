// Compare the entire parsed conform result, including spans, diagnostics,
// advice, the editor model and every module's printed signature.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { isDeepStrictEqual } from "node:util"
import { gunzipSync } from "node:zlib"
import { collect, basis, root, sha } from "./projects.mjs"

const [previous, current] = process.argv.slice(2)
assert(previous, "Supply the previous compiler path and optionally the current one")
export const before = resolve(previous)
export const after = resolve(current || resolve(root, "compiler/target/release/rxc"))

export function compare(rows, size, prepare, verify) {
  const changed = []
  let diags = 0, sigs = 0, panics = 0, refused = 0
  for (let j = 0; j < rows.length; j += size) {
    const part = rows.slice(j, j + size)
    const input = JSON.stringify(part.map(prepare))
    const check = binary => JSON.parse(execFileSync(binary, ["conform"], {
      input, maxBuffer: 400 << 20, timeout: 90000
    }))
    const a = check(before), b = check(after)
    assert.equal(a.length, part.length)
    assert.equal(b.length, part.length)
    for (const [i, old] of a.entries()) {
      const next = b[i]
      verify?.(part[i], next)
      if (old.panic || next.panic) panics++
      if (old.diags?.length) refused++
      diags += old.diags?.length || 0
      sigs += Object.keys(old.sigs ?? {}).length
      if (isDeepStrictEqual(old, next)) continue
      const row = part[i]
      const keys = Object.keys({ ...old, ...next }).filter(k => !isDeepStrictEqual(old[k], next[k]))
      changed.push([row.file ?? [row.group, row.example, row.layout], keys])
    }
  }
  if (panics || changed.length) process.exitCode = 1
  return { inputs: rows.length, matches: rows.length - changed.length, changed, refused, diags, sigs, panics }
}
if (import.meta.main) {
  const examples = JSON.parse(gunzipSync(readFileSync(new URL("examples.json.gz", import.meta.url))))
  console.log(JSON.stringify({
    before: sha(before), after: sha(after),
    cases: compare(examples, 64, ({ files }) => ({ entry: "main.rx", files })),
    modules: compare(basis.files, 6, collect)
  }, null, 2))
}
