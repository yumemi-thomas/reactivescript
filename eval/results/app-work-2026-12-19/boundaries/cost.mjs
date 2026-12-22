// On macOS, compare instructions retired on distinct RX sources. Use
// the same installed host dependencies and build all native libraries
// separately with each compiler. Never rebuild in the live checkout.
import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync } from "node:fs"
import { execFile } from "node:child_process"
import { resolve, join, relative } from "node:path"
import { createHash } from "node:crypto"
import { tmpdir } from "node:os"
import assert from "node:assert/strict"
import { prepare, packages } from "./staging.mjs"
// Three builds can optionally repeat more corpus entries after the usual controls.
const extra = process.argv.slice(5)
const paths = process.argv.slice(2, 5).map(f => realpathSync(f))
const [prior, before, after] = paths.length === 2 ? [undefined, ...paths] : paths
assert(before && after && existsSync("ports/setup.mjs"), "Run at repository root with [prior-rxc] before-rxc after-rxc")
assert.equal(process.platform,"darwin", "This script uses /usr/bin/time -l on macOS")
const sum = data => createHash("sha256").update(data).digest("hex")
const digest = file => sum(readFileSync(file))
const normalize = (cwd, log) => log.replaceAll(realpathSync(cwd), "<root>").replaceAll(cwd, "<root>")
const temp = mkdtempSync(join(tmpdir(), "rx-compiler-cost-"))
const appFiles = new Set()
// Compare all delivered files, including host code and generated declarations.
function artifacts({ dir }) {
  const files = new Map()
  for (const pkg of packages) {
    const src = join(dir, pkg, "dist")
    for (const file of readdirSync(src, { recursive: true, withFileTypes: true })) {
      if (!file.isFile()) continue
      const path = join(file.parentPath, file.name)
      files.set(relative(dir, path), digest(path))
    }
  }
  assert(files.size > 0)
  return files
}
function measure({ dir:cwd, compiler }, file) {
  return new Promise((done, fail) => execFile("/usr/bin/time", ["-l",compiler,"check","--json",file],
    {cwd, env:{...process.env, RXC:compiler, RX_GENERATE:"1"}, encoding:"utf8", timeout:90000, maxBuffer:64 << 20}, (err, out, log) => {
      try {
        const ds = JSON.parse(out).diagnostics
        const n = Number(/(\d+)\s+instructions retired/.exec(log)?.[1])
        assert(Array.isArray(ds) && n > 0 && (!err || err.code === 1 && ds.length > 0), file + " " + log.slice(0,180))
        assert(!ds.some(d => ["STALE_PACKAGE", "MODULE_NOT_FOUND"].includes(d.code) || /printed by another version/.test(d.msg ?? d.message ?? "")),file)
        const peakBytes = Number(/(\d+)\s+maximum resident set size/.exec(log)?.[1])
        assert(peakBytes > 0)
        done({codes:[...new Set(ds.map(d=>d.code))].sort().join(",")||"ok",
          output:sum(normalize(cwd, out)), instructions:n, peakBytes})
      } catch (cause) { fail(new Error(file + " " + log.slice(0,150),{cause})) }
    }))
}
try {
  const builds = Object.entries({ prior, before, after }).filter(([,compiler]) => compiler)
    .map(([label, compiler], i) => ({ label, compiler, dir:join(temp,String(i)) }))
  for (const b of builds) prepare(b, appFiles)
  const [oldFiles, newFiles] = builds.slice(-2).map(artifacts)
  const manifest = files => sum(JSON.stringify([...files].sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0)))
  const changed = [...new Set([...oldFiles.keys(), ...newFiles.keys()])].filter(k=>oldFiles.get(k) !== newFiles.get(k))
  const seen = new Set(), rows = []
  for (const file of [...appFiles].sort()) {
    const hash = digest(join(builds[0].dir, file))
    for (const b of builds.slice(1)) assert.equal(hash, digest(join(b.dir, file)), file)
    if (seen.has(hash)) continue
    seen.add(hash)
    rows.push({file, hash})
  }
  // Rotate the order on each entry. Wait for every worker before cleaning up.
  let i = 0
  const results = await Promise.allSettled(Array.from({length:4},async()=>{
    while (i < rows.length) {
      const index = i++, row = rows[index]
      for (let k=0; k<builds.length; ++k) {
        const b = builds[(k+index) % builds.length]
        row[b.label] = await measure(b,row.file)
      }
    }
  }))
  for (const r of results) if (r.status === "rejected") throw r.reason
  const comparable = rows.filter(r=>builds.every(b => r[b.label].codes === r.before.codes))
  const different = rows.filter(r=>r.before.output !== r.after.output).map(r=>r.file)
  const byBuild = f => Object.fromEntries(builds.map(b=>[b.label,f(b)]))
  const instructions = byBuild(({label})=>comparable.reduce((n,r)=>n+r[label].instructions,0))
  const accepted = comparable.filter(r=>r.after.codes === "ok").length
  // Repeat the small differences seen in the first sweep without other
  // workers. Keep these samples separate from the one-check-per-file sum.
  const repeats = {}
  for (const file of ["ports/kobalte/test/numbers.rx", "ports/kobalte/test/buttons.rx",
                      "ports/audit/cases/visibility.rx", "ports/tanstack-solid-query/test/gaps/new-expression.rx",
                      "ports/kobalte/src/selection.rx", "ports/solid-primitives/src/props.rx", ...extra]) {
    const original = rows.find(row => row.file === file)
    assert(original && !Object.hasOwn(repeats, file), "Expected one distinct corpus entry for " + file)
    const samples = repeats[file] = byBuild(() => [])
    for (let i = 0; i < 11; i++) {
      for (let k = 0; k < builds.length; k++) {
        const b = builds[(i + k) % builds.length]
        const { output, instructions, peakBytes } = await measure(b, file)
        assert.equal(output, original[b.label].output, file)
        samples[b.label].push({ instructions, peakBytes })
      }
    }
  }
  console.log(JSON.stringify({binaries:byBuild(b=>digest(b.compiler)), inputs:rows.length, comparable:comparable.length,
    accepted, packages, artifacts:{ before:oldFiles.size, after:newFiles.size,
      beforeDigest:manifest(oldFiles), afterDigest:manifest(newFiles), changed }, different,
    instructions, rows, repeats},null,2))
  if (different.length || changed.length) process.exitCode=1
} finally { rmSync(temp,{recursive:true,force:true}) }
