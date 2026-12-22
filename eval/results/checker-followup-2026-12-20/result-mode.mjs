// Store family from the review. Isolate the result-mode mutation by
// comparing the earlier reference to itself with only the memo key changed.
import { execFileSync } from "node:child_process"
import assert from "node:assert/strict"
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import { isDeepStrictEqual } from "node:util"
const work = resolve(process.argv[2])
let seed = 101
const rnd = () => { seed = (seed + 0x6D2B79F5) >>> 0; let t = seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
const int = n => Math.floor(rnd() * n), pick = xs => xs[int(xs.length)], chance = p => rnd() < p
const shuffle = xs => { const a = [...xs]; for (let i = a.length - 1; i > 0; i--) { const j = int(i + 1); [a[i], a[j]] = [a[j], a[i]] } return a }
const generator = {
  stores() {
    const names = ["h0", "h1", "h2", "h3", "h4"]
    const tails = (self, i) => {
      const other = () => pick(names.filter((_, j) => j !== i || chance(0.3)))
      return pick([
        "x", "({ read: x })", "({ list: [{ read: x }] })", `x ? ${other()}(x) : ${other()}(x)`, `${other()}(${other()}(x))`, `[${other()}(x), ${other()}(x)]`,
        `${other()}(x)()`, "x()", `({ a: ${other()}(x), b: x })`, `${other()}(() => x)`, `${self}(x)`, "shared", `[shared, ${other()}(x)]`, "x.read", `${other()}(x).read`,
      ])
    }
    const helpers = names.map((h, i) => `fn ${h}(x: any): any => ${tails(h, i)}`)
    helpers.push("fn many(...xs: any[]): any => xs[0]", "fn id(x: any): any => x")
    const top = chance(0.5) ? "shared = h0(() => 1)" : "shared = [id(() => 2)]"
    const picked = shuffle(["alias = h1", "inst = make()", "other = make()", "both = [h0(() => n), h3(() => 1)]", "eqm = h2(() => m)", "pure1 = h4(() => 1)"]).slice(0, int(6))
    const locals = picked.some(l => l.includes("make()")) ? ["fn make() { source own2 := 0; { read: () => own2, mk: () => h2(() => own2) } }", ...picked] : picked
    const atoms = ["() => 1", "() => n", "() => m", "() => 2"]
    if (locals.some(l => l.startsWith("inst"))) atoms.push("inst", "inst.read", "inst.mk")
    if (locals.some(l => l.startsWith("other ="))) atoms.push("other.read")
    if (locals.some(l => l.startsWith("both"))) atoms.push("both")
    if (locals.some(l => l.startsWith("eqm"))) atoms.push("eqm")
    if (locals.some(l => l.startsWith("pure1"))) atoms.push("pure1")
    const fns = [...names, "id", "many"]; if (locals.some(l => l.startsWith("alias"))) fns.push("alias")
    const expr = d => { const r = rnd(); if (d <= 0 || r < 0.25) return pick(atoms); const f = pick(fns); const inner = f === "many" && chance(0.5) ? `...[${expr(d - 1)}]` : expr(d - 1); return r < 0.85 ? `${f}(${inner})` : r < 0.93 ? `${f}(${inner})()` : `{ k: ${f}(${inner}) }` }
    const items = Array.from({ length: 1 + int(3) }, () => expr(1 + int(3)))
    const target = pick(["held", "held", "own"])
    const value = `[${items.join(", ")}]`
    const body = pick([`${target} := ${value}`, `let v = ${value}; ${target} := v`, `${target} := id({ a: ${value} })`, `keep(${items[0]})`, `let v = ${items[0]}; keep(v); ${target} := ${value}`])
    const main = `source kept: any := []\naction keep(x: any) { kept := [x] }\n${shuffle(helpers).join("\n")}\n${top}\nexport default component App() {\n  source open := true\n  source held: any := []\n  <div>{if open {\n    source n := 7\n    source m := 8\n    source own: any := []\n    ${locals.join("\n    ")}\n    <button onClick={() => { ${body} }}>send</button>\n  }}</div>\n}\n`
    return { files: { "main.rx": main } }
  },
}
async function checker(dir) {
  const { checkModules } = await import(resolve(dir, "src/check.ts"))
  const { loadModules } = await import(resolve(dir, "src/modules.ts"))
  const { printSignature } = await import(resolve(dir, "src/signature.ts"))
  return files => {
    const r = checkModules(loadModules("main.rx", p => files[p]), false)
    return { diags: diagnostics(r), sigs: Object.fromEntries([...r.sigs].map(([k,v]) => [k, printSignature(v)])) }
  }
}
const diagnostics = r => r.diags.map(d => [d.code, d.line, d.msg])
const mutant = mkdtempSync(resolve(work, "m11-"))
try {
  for (const path of ["src", "compile", "package.json"]) cpSync(resolve(work, "ref", path), resolve(mutant, path), { recursive: true })
  symlinkSync(resolve(work, "ref/node_modules"), resolve(mutant, "node_modules"))
  const file = resolve(mutant, "src/check.ts")
  const original = readFileSync(file, "utf8")
  const altered = original.replace("const tails = done[Number(res)];", "const tails = done[0];")
  if (original === altered) throw Error("Missing result-mode lookup")
  writeFileSync(file, altered)
  const before = await checker(resolve(work, "ref"))
  const after = await checker(mutant)
  const current = await checker("ref")
  const changes = [], existingDifferences = []
  for (let start = 0; start < 752; start += 16) {
    const batch = Array.from({length: 16}, (_, j) => ({id: start + j, entry: "main.rx", ...generator.stores()}))
    const rust = v => JSON.parse(execFileSync(resolve(work, v), ["conform"], {input: JSON.stringify(batch), timeout: 20000, maxBuffer: 64 << 20}))
    const native = rust("base")
    assert.deepEqual(native, rust("final"))
    for (const [j, {id, files}] of batch.entries()) {
      const original = before(files)
      assert.deepEqual(original, current(files))
      const {diags: expected} = original, {diags: got} = after(files)
      if (!isDeepStrictEqual(expected, got)) changes.push({ id, expected, got, files })
      const actual = {diags: diagnostics(native[j]), sigs: native[j].sigs}
      if (!isDeepStrictEqual(original, actual)) existingDifferences.push({id, original, actual, files})
    }
  }
  console.log(JSON.stringify({seed: 101, cases: 752, changes, existingDifferences}, null, 2))
} finally {
  rmSync(mutant, { recursive: true })
}
