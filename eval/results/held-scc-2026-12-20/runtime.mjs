import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import assert from "node:assert/strict"
const w = process.argv[2]
const old = await import(resolve(w,"ref/src/scenario.ts"))
const current = await import("../../../ref/src/scenario.ts")
const fixture = readFileSync(new URL("S-reentry.md", import.meta.url), "utf8")
for (const mutual of [false,true]) for (const safe of [false,true]) {
  let text = fixture
  if (mutual) text = text.replace("  action bump", "  source v1: any := [0]\n  action copy() { v1 := v0 }\n  action bump")
    .replace("v0 := [v0]", "v0 := [v1]").replace("handler `wrap()`", "handler `copy()` | `0` | — |\n| 3 | handler `wrap()`")
  if (safe) text = text.replace("[bump]", "[0, bump]")
  else for (let i=1; i<=4; ++i) text += `| ${2+Number(mutual)+i} | (effect) | \`${i}\` | — |\n`
  const run = api => api.runScenario(api.parseScenario("S-reentry",text,w))
  const before = run(old), after = run(current)
  console.log(JSON.stringify({mutual,safe,before,after}))
  assert(before.ok && after.ok === safe)
  if (!safe) assert.match(after.lines.join(" "),/EFFECT_WRITES_OWN_SOURCE/)
}
