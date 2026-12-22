// Exercise the persistent editor protocol against a fresh workspace on the same disk.
// All changes use overlays. No project file is modified.
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { once } from "node:events"
import { createInterface } from "node:readline"
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve, relative } from "node:path"
import { isDeepStrictEqual } from "node:util"
import { prepare } from "./staging.mjs"
import { basis, root, sha } from "./projects.mjs"

const compiler = resolve(process.argv[2] || resolve(root, "compiler/target/release/rxc"))
assert.equal(process.cwd(), root, "Run at the repository root")
const dir = mkdtempSync(join(tmpdir(), "rx-editor-corpus-"))
try {
  prepare({label:"editor", dir, compiler})
  await run(dir)
} finally { rmSync(dir, {recursive:true,force:true}) }

async function run(project) {
  const child = spawn(compiler, ["serve"], {stdio:["pipe","pipe","inherit"]})
  const closed = once(child, "close")
  const responses = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  let id = 0
  async function request(file, overlays, incremental, all) {
    const params = { file, overlays, editor: true, incremental, all }
    const query = JSON.stringify({id: ++id, method:"analyze", params}) + "\n"
    if (!child.stdin.write(query)) await once(child.stdin, "drain")
    const {done, value} = await responses.next()
    assert(!done, "Unexpected EOF on " + file)
    const answer = JSON.parse(value)
    assert.equal(answer.id, id)
    assert(!answer.error && !answer.result?.error && answer.result?.diagnostics, value.slice(0, 200))
    return answer.result
  }

  const changed = []
  const summary = {}
  let count = 0
  try {
    const only = process.argv.slice(3)
    for (const { file, sha: digest } of basis.files) {
      if (only.length && !only.includes(file)) continue
      const entry = resolve(project, file)
      assert.equal(sha(entry), digest, file)
      const source = readFileSync(entry, "utf8")
      async function compare(step, overlays, all = false) {
        const {stats: cold, ...expected} = await request(entry, overlays, false, all)
        const {stats: warm, ...actual} = await request(entry, overlays, true, all)
        const row = summary[step] ??= { inputs:0, matches:0, withDiagnostics:0, checkedFresh:0, checkedWarm:0, parsedFresh:0, parsedWarm:0 }
        row.inputs++
        assert(!expected.diagnostics.some(d=>d.code==="STALE_PACKAGE"), file)
        if (step === "brokenDependencyAll" || step === "brokenEntry") assert(expected.diagnostics.length, file)
        assert.equal(!!warm, !!cold, file)
        row.checkedFresh += cold?.checked.length ?? 0
        row.checkedWarm += warm?.checked.length ?? 0
        row.parsedFresh += cold?.parsed.length ?? 0
        row.parsedWarm += warm?.parsed.length ?? 0
        if (expected.diagnostics.length) row.withDiagnostics++
        if (isDeepStrictEqual(expected, actual)) row.matches++
        else {
          const keys = Object.keys({...expected,...actual}).filter(k=>!isDeepStrictEqual(expected[k],actual[k]))
          changed.push({file,step,keys})
          if (process.env.RX_EDIT_DEBUG) {
            console.error(file,step,keys)
            for(const k of keys) {
              const x=JSON.stringify(expected[k]??null), y=JSON.stringify(actual[k]??null)
              let i=0
              while(i<x.length&&x[i]===y[i])i++
              console.error(k, "at",i,x.slice(Math.max(0,i-45),i+100),y.slice(Math.max(0,i-45),i+100))
            }
          }
        }
        return cold
      }
      const cold = await compare("open", {})
      await compare("repeat", {})
      const shift = t => "// Édit 📝\n" + t
      await compare("entry", {[entry]:shift(source)})
      const leaf = cold?.parsed.find(p => p !== entry && p.endsWith(".rx") && !p.endsWith(".d.rx") && !relative(project,p).startsWith(".."))
      if (leaf) {
        const text = readFileSync(leaf, "utf8")
        await compare("dependency", {[leaf]:shift(text)})
        const broken = {[leaf]:'import { missing } from "./__unavailable_change__.rx"\n' + text}
        await compare("brokenDependency", broken)
        await compare("brokenDependencyAll", broken, true)
        await compare("removedExports", {[leaf]:"export fn unrelated(x: number) => x\n"}, true)
        await compare("dependencyRestored", {}, true)
      }
      await compare("brokenEntry", {[entry]:'import { missing } from "./__unavailable_change__.rx"\n' + source})
      await compare("restored", {})
      if (++count%50===0) console.error(count,"entries,",changed.length,"differences")
    }
  } finally {
    child.stdin.end()
    const [exitCode] = await closed
    assert.equal(exitCode, 0)
  }
  assert(count)
  console.log(JSON.stringify({compiler:sha(compiler),entries:count,comparisons:id/2,summary,changed}, null, 2))
  if (changed.length) process.exitCode=1
}
