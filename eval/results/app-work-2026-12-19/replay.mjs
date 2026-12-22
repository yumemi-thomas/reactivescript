// Replay the collected RX programs against this checkout. Runs real
// participant code, including the withheld browser schedules. No timings
// here measure a person's or a model's writing speed.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve, sep } from "node:path"
import { pathToFileURL } from "node:url"
import { gunzipSync } from "node:zlib"

const root = resolve(import.meta.dirname, "../../..")
const data = name => readFileSync(join(import.meta.dirname, name))
const digest = code => createHash("sha256").update(code).digest("hex")
const read = p => JSON.parse(data(p))
const cli = process.argv.slice(2)
const packages = cli.includes("--packages")
const repairs = cli.includes("--repairs") && read("repairs.json")
const filter = cli.filter(s => !s.startsWith("--"))
const compiler = resolve(process.env.RXC ?? join(root, "compiler/target/release/rxc"))
const tool = join(root, "tooling/rx-language-server")

function write(base, file, code) {
  const target = resolve(base, file)
  assert(target.startsWith(base + sep), file)
  mkdirSync(dirname(target), { recursive: true })
  writeFileSync(target, code)
}

// The captured harness originally lived under bench/, next to a copy of
// each build. Recreate that layout without installing or editing anything.
function restore(where, round) {
  const bench = join(where, "bench"), build = join(where, "current")
  const inputs = JSON.parse(gunzipSync(data(round + "/inputs.json.gz")))
  const manifest = read(round + "/manifest.json")
  for (const [name, src] of Object.entries(inputs)) {
    if (!name.startsWith("tasks/") && !/^(common|compile|browser|driver)\.mjs$/.test(name)) continue
    assert.equal(digest(src), manifest.digest[name], name)
    write(bench, name, src)
  }
  const deps = join(bench, "node_modules")
  mkdirSync(join(deps, "@solidjs"), { recursive: true })
  for (const mod of ["playwright", "esbuild", "tsrs", "@solidjs/compiler", "solid-js", "@solidjs/signals", "@solidjs/web", "seroval", "seroval-plugins"]) {
    const base = ["playwright", "esbuild", "tsrs", "@solidjs/compiler"].includes(mod) ? "ref" : "runtime"
    const src = join(root, base, "node_modules", mod)
    assert(existsSync(src), "Install project dependencies under " + base + "/ first")
    symlinkSync(src, join(deps, mod), "dir")
  }
  mkdirSync(join(build, "runtime"), { recursive: true })
  for (const name of ["bin", "src", "node_modules"]) symlinkSync(join(tool, name), join(build, name), "dir")
  symlinkSync(join(tool, "package.json"), join(build, "package.json"))
  symlinkSync(join(root, "guide"), join(build, "guide"), "dir")
  symlinkSync(compiler, join(build, "rxc"))
  for (const item of ["package.json", "dist", "rx-lib.d.ts"]) cpSync(join(root, "runtime", item), join(build, "runtime", item), { recursive: true })
  symlinkSync(deps, join(build, "runtime/node_modules"), "dir")
  return name => import(pathToFileURL(join(bench, name + ".mjs")))
}

// Promote the native helpers and components without changing a line in
// them. Only the entry manifest and dist travel to the app. The two
// forwarding packages rename both types and values, then restore the names.
function relocate(compiler, dir, file, files) {
  const original = files[file]
  const deps = join(dir, "node_modules")
  const values = [...original.matchAll(/^export (?:fn|component) (\w+)/gm)].map(m => m[1])
  const types = [...original.matchAll(/^export type (\w+)/gm)].map(m => m[1])
  assert(values.length, file)
  function barrel(prefix, rename, dep) {
    return [["", values], ["type ", types]].filter(([, names]) => names.length).map(([kind, names]) =>
      "export " + kind + "{ " + names.map(n => prefix + n + " as " + rename + n).join(", ") + ' } from "' + dep + '"\n').join("")
  }
  function build(name, body, needs) {
    const build = join(dirname(dir), "build-" + dir.split(sep).at(-1), name)
    write(build, "package.json", JSON.stringify({ name, type: "module", files: ["dist"], version: "1.0.0",
      dependencies: Object.fromEntries(needs.map(dep => [dep, "*"])), peerDependencies: { "@solidjs/web": "*" },
      exports: { ".": { reactivescript: "./dist/index.d.rx", types: "./dist/index.d.ts", browser: "./dist/browser/index.js",
        node: "./dist/server/index.js", default: "./dist/browser/index.js" } } }))
    symlinkSync(deps, join(build, "node_modules"), "dir")
    write(build, "src/index.rx", body)
    if (body.includes('from "./math.js"')) write(build, "src/math.js", files["math.js"])
    try {
      execFileSync(compiler, ["build", "--lib", build], { encoding: "utf8", stdio: "pipe" })
    } catch (e) {
      throw Object.assign(e, { stage: name })
    }
    for (const f of ["package.json", "dist"]) cpSync(join(build, f), join(deps, name, f), { recursive: true })
  }
  assert(files["main.rx"].includes("./" + file))
  rmSync(join(dir, file))
  build("native-feature", original, original.includes('from "dispatch-box"') ? ["dispatch-box"] : [])
  build("native-renamed", barrel("", "Moved", "native-feature"), ["native-feature"])
  build("native-public", barrel("Moved", "", "native-renamed"), ["native-renamed"])
  return ["native-feature", "native-public"]
}

async function replay(where, round) {
  const load = restore(where, round)
  const { prepare, source } = await load("common")
  const { strict, bundle } = await load("compile")
  const { grade } = await load("browser")
  const trials = data(round + "/trials.jsonl").toString().trim().split("\n").map(JSON.parse)
  const outcomes = []
  for (const { id, snapshots, events, submission } of trials) {
    const { task, phase, arm } = submission.summary
    if (!["ready", "frozen"].includes(arm) || (filter.length && !filter.includes(id) && !filter.includes(round))) continue
    const opts = { arm: "current", rx: true, task, phase }
    const first = events[1].sha, last = events.at(-1).sha
    if (repairs && !repairs[id]) continue
    const samples = new Map([[first, repairs ? "repair" : first === last ? "both" : "first"]])
    if (first !== last && !repairs) samples.set(last, "sealed")
    for (const [sha, sample] of samples) {
      const modules = Object.keys(snapshots[sha]).filter(f => f !== "main.rx" && f.endsWith(".rx") && !f.endsWith(".d.rx"))
      if (packages && !modules.length) continue
      if (packages) assert.equal(modules.length, 1, "Expected one extracted native module in " + id)
      const [native] = modules
      const dir = join(where, id, sample)
      prepare(dir, "current", task, phase)
      for (const [file, code] of Object.entries(snapshots[sha])) write(dir, file, code)
      assert.equal(source(dir).sha, sha, id + "/" + sample)
      if (repairs) {
        for (const [file, changes] of Object.entries(repairs[id])) {
          let text = snapshots[sha][file]
          for (const [a, b] of changes) {
            assert.equal(text.split(a).length, 2, id + " " + a)
            text = text.replace(a, b)
          }
          write(dir, file, text)
        }
      }
      const revision = repairs ? { edited: source(dir).sha } : {}
      const files = source(dir).files
      let placements = [null]
      if (packages) {
        try {
          placements = relocate(compiler, dir, native, files)
        } catch (e) {
          const diagnostics = [...String(e.stderr).matchAll(/\berror (\w+):/g)].map(m => m[1])
          if (e.status !== 1 || !diagnostics.length) throw e
          const { stage } = e
          outcomes.push({ round, id, task, phase, arm, sample, sha, ...revision, stage, library: digest(files[native]),
            diagnostics, types: false, build: false, smoke: null, schedules: 0, hidden: 0, failed: [], pass: false })
          if (cli.includes("--verbose")) console.error(id, sample, stage, e.stderr)
          if (!cli.includes("--json")) console.log(round, id, sample, stage, "blocked", diagnostics.join(","))
          continue
        }
      }
      for (const placement of placements) {
        if (placement) write(dir, "main.rx", files["main.rx"].replaceAll("./" + native, placement))
        const moved = placement ? { placement, library: digest(files[native]) } : {}
        const t = strict(dir, opts)
        const b = await bundle(dir, opts)
        const g = b.ok ? await grade(b.code, opts, true) : null
        const diagnostics = [...t.output.matchAll(/\berror (\w+):/g)].map(m => m[1])
        const failed = g?.rows.filter(r => r.bad.length) ?? []
        const counts = g?.rows.length || 0
        const row = { round, id, task, phase, arm, sample, sha, ...revision, ...moved, types: t.ok, build: b.ok, diagnostics,
          smoke: g?.rows.filter(r => r.name.startsWith("public")).every(r => !r.bad.length) ?? null,
          schedules: counts, hidden: counts && g.rows.filter(r => !r.name.startsWith("public")).length,
          failed: failed.map(r => r.name), pass: t.ok && b.ok && !!g?.ok }
        outcomes.push(row)
        if (b.ok) assert.equal(counts, submission.g.rows.length)
        if (cli.includes("--verbose") && !row.pass) console.error(id, sample, moved, t.output, b.output ?? "", failed.map(r => r.bad))
        if (!cli.includes("--json")) console.log(round, id, sample, placement ?? "", row.pass ? "pass" : "fail", diagnostics.join(","), counts, row.failed)
      }
    }
  }
  return outcomes
}

const here = mkdtempSync(join(tmpdir(), "rx-application-replay-"))
try {
  const rows = []
  for (const round of ["field", "follow", "start"]) rows.push(...await replay(join(here, round), round))
  assert(rows.length, "pass a round or recorded trial identifier")
  if (cli.includes("--json")) console.log(JSON.stringify(rows, null, 2))
  // First drafts may be incomplete. A regression on any sealed submission
  // is a failed replay, including a missing browser run.
  if (rows.some(r => r.sample !== "first" && !r.pass)) process.exitCode = 1
} finally {
  rmSync(here, { recursive: true, force: true })
}
