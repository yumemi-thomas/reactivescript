// Recount the sealed logs without installing dependencies or running participant code.
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"

const digest = x => createHash("sha256").update(x).digest("hex")
const hash = x => digest(JSON.stringify(x))
const read = p => readFileSync(new URL(p, import.meta.url))
const rows = file => read(file).toString().trim().split("\n").map(x => JSON.parse(x))
const sum = (xs, key) => xs.reduce((n, x) => n + Number(x[key]), 0)
const sec = ms => Math.round(ms / 10) / 100

function changes(before, after) {
  let added = 0, removed = 0
  const lines = s => s ? s.replace(/\n$/, "").split("\n") : []
  for (const file of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const a = lines(before[file]), b = lines(after[file])
    const same = [Array(b.length + 1).fill(0)]
    for (const x of a) {
      const prev = same.at(-1), next = [0]
      for (const [j, y] of b.entries()) next.push(x === y ? prev[j] + 1 : Math.max(prev[j + 1], next[j]))
      same.push(next)
    }
    const n = same.at(-1).at(-1)
    added += b.length - n
    removed += a.length - n
  }
  return { added, removed }
}

function verify(round) {
  const plan = JSON.parse(read(round + "/plan.json"))
  const manifest = JSON.parse(read(round + "/manifest.json"))
  assert.equal(hash(plan), manifest.order)
  const inputs = JSON.parse(gunzipSync(read(round + "/inputs.json.gz")))
  inputs["METHOD.md"] = read(round + "/METHOD.md").toString()
  for (const [name, sha] of Object.entries(manifest.digest)) {
    if (!name.startsWith("../") || name.includes("/guide/")) assert.equal(digest(inputs[name]), sha, name)
  }
  const controls = rows(round + "/controls.jsonl")
  const trials = rows(round + "/trials.jsonl")
  const briefs = round === "start" ? 2 : 4
  assert.equal(new Set(plan.map(p => p.task)).size, briefs)
  assert.equal(trials.length, 8 * briefs)
  assert.equal(plan.length, trials.length)
  assert.equal(new Set(plan.map(p => [p.task, p.phase, p.arm].join("/"))).size, plan.length)
  assert.equal(controls.length, 10 * briefs)
  // For drafts that changed after check one, the independent rerun used the
  // exact builds recorded in the manifest. Identical submissions use their
  // original fresh sealed grade.
  const changed = new Map(JSON.parse(read("first-original.json")).filter(r => r.round === round).map(r => [r.id, r]))
  const times = []
  const scores = []
  for (const [i, cell] of plan.entries()) {
    const { id, arm, phase, task } = cell
    const { initial, snapshots, events, attempts, submission } = trials[i]
    const { t, b, g, summary: s } = submission
    const ref = controls[i]
    assert.deepEqual([ref.task, ref.arm, ref.phase], [task, arm, phase])
    assert(ref.t.ok && ref.b.ok && ref.g.ok && ref.g.rows.every(r => r.bad.length === 0))
    assert.equal(ref.g.rows.length, phase === "author" ? 4 : 6)
    assert.equal(hash(ref.src.files), ref.src.sha)
    const framework = ["ready", "frozen"].includes(arm) ? "rx" : arm
    const prefix = "tasks/" + task + "/" + (phase === "author" ? "start" : "solution") + "/" + framework + "/"
    for (const [file, code] of Object.entries(ref.src.files)) assert.equal(inputs[prefix + file], code, prefix + file)

    assert.equal(trials[i].id, id)
    assert.deepEqual([s.id, s.task, s.arm, s.phase], [id, task, arm, phase])
    for (const [sha, files] of Object.entries(snapshots)) assert.equal(hash(files), sha, id)
    const start = "tasks/" + task + "/start/" + framework + "/"
    const starter = phase === "maintain"
      ? Object.fromEntries(Object.entries(inputs).filter(([file]) => file.startsWith(start)).map(([file, text]) => [file.slice(start.length), text]))
      : framework === "rx" ? { "main.rx": "export default component App() {\n  <main></main>\n}\n" }
        : { "main.tsx": "export default function App() {\n  return <main></main>\n}\n" }
    assert.deepEqual(snapshots[initial], starter, id + " starter")
    const begin = events[0], end = events.at(-1), checks = events.slice(1, -1)
    assert(begin.type === "begin" && end.type === "seal")
    assert(begin.time >= Date.parse(manifest.created))
    times.push([begin.time, 1], [end.time, -1])
    assert.equal(s.sha, end.sha)
    assert.equal(s.ms, end.ms)
    assert(Math.abs(end.time - begin.time - end.ms) <= 2)
    assert.equal(attempts.length, checks.length)
    assert(checks.length > 0 && checks.length <= 10)
    for (const [j, check] of checks.entries()) {
      assert(check.type === "check" && check.n === j + 1 && snapshots[check.sha])
      assert(check.start >= events[j].time && check.time <= end.time)
      assert(Math.abs(check.time - check.start - check.ms) <= 2)
      const a = attempts[j]
      assert.equal(check.ok, !!(a.types.ok && a.build.ok && a.smoke?.ok))
    }
    assert.equal(s.checks, checks.length)
    assert.equal(s.retries, checks.length - 1)
    assert.equal(s.failures, checks.filter(c => !c.ok).length)
    assert.equal(s.first, checks[0].ok)
    assert.equal(s.firstCheckMs, checks[0].start - begin.time)
    assert.equal(s.firstGreenMs, checks.some(x => x.ok) ? checks.find(x => x.ok).time - begin.time : null)
    assert.equal(s.waitMs, sum(checks, "ms"))
    assert.equal(s.ms, s.waitMs + s.otherMs)
    assert.equal(s.changedAfterCheck, checks.at(-1).sha !== s.sha)
    assert.deepEqual([s.types, s.build, s.browser], [t.ok, b.ok, g?.ok ?? null])
    const failures = g?.rows.filter(r => r.bad.length).map(r => r.name) ?? null
    assert.deepEqual(s.failed, failures)
    if (g) {
      assert.equal(g.ok, !failures.length)
      assert.deepEqual(g.rows.map(r => r.name), ref.g.rows.map(r => r.name))
    }
    const files = snapshots[s.sha]
    assert.deepEqual(changes(snapshots[initial], files), { added: s.added, removed: s.removed })
    const source = declarations => Object.entries(files).filter(([file]) => file.endsWith(".d.rx") === declarations).map(([, code]) => code).join("")
    const app = source(false), declarations = source(true)
    assert.equal(s.lines, app.trim().split("\n").length)
    assert.equal(s.bytes, Buffer.byteLength(app))
    assert.equal(s.declaration, Buffer.byteLength(declarations))
    assert.equal(s.declarationLines, declarations.trim() ? declarations.trim().split("\n").length : 0)
    assert.equal(s.auditUnchecked, submission.audit?.unchecked)
    assert.equal(s.draftBytes, Buffer.byteLength(Object.values(submission.drafts).join("")))
    assert(!/@ts-(?:nocheck|ignore|expect-error)|globalThis\.driver/.test(app + declarations))
    const module = phase === "maintain" && ({ lineup: "rank", dispatches: "Desk", labels: "estimate", grants: "allocate" })[task]
    const main = files[framework === "rx" ? "main.rx" : "main.tsx"]
    const extracted = !module || (Object.entries(files).some(([file, body]) =>
      file.startsWith(module + ".") && new RegExp("export (?:fn|function|component) " + module + "\\b").test(body))
      && main.includes('from "./' + module)
      && (module === "Desk" ? main.split("<Desk ").length === 3 : main.includes(module + "(")))
    // Partition the wall clock. Check and event timestamps round
    // independently, so report waitMs and keep the small residual.
    let afterFailMs = 0, afterGreenMs = 0
    checks.slice(1).forEach((check, i) => {
      const time = check.start - checks[i].time
      if (checks[i].ok) afterGreenMs += time
      else afterFailMs += time
    })
    const sealMs = end.time - checks.at(-1).time
    const roundOff = s.ms - s.firstCheckMs - afterFailMs - afterGreenMs - sealMs - s.waitMs
    assert(Math.abs(roundOff) <= checks.length * 2 + 2)
    const rerun = changed.get(id)
    const first = checks[0]
    assert.equal(!!rerun, first.sha !== end.sha)
    if (rerun) {
      assert.deepEqual([rerun.task, rerun.phase, rerun.arm, rerun.sha], [task, phase, arm, first.sha])
      assert.deepEqual([rerun.types, rerun.build, rerun.first], [attempts[0].types.ok, attempts[0].build.ok, first.ok])
      assert.equal(rerun.schedules, rerun.build ? ref.g.rows.length : 0)
      assert.equal(rerun.failed === null, !rerun.build)
      changed.delete(id)
    }
    const firstRuns = rerun ? rerun.schedules : g?.rows.length ?? 0
    const firstBad = rerun ? rerun.failed?.length ?? 0 : failures?.length ?? 0
    const firstHiddenBad = rerun ? rerun.failed?.filter(r => !r.name.startsWith("public")).length ?? 0
      : failures?.filter(name => !name.startsWith("public")).length ?? 0
    const pass = t.ok && b.ok && !!g?.ok && extracted && s.ms <= 300000
    const withheld = g?.rows.filter(r => !r.name.startsWith("public")) ?? []
    scores.push({ round, ...s, afterFailMs, afterGreenMs, sealMs, roundOff, firstRuns, firstBad, firstHiddenBad, pass, capped: pass ? s.ms : 300000,
      hidden: withheld.length, bad: withheld.filter(r => r.bad.length).length, blocked: !g })
  }
  assert.equal(changed.size, 0)
  let active = 0
  for (const [,n] of times.sort(([a], [b]) => a - b)) {
    active += n
    assert(active >= 0 && active <= 2)
  }
  assert.equal(active, 0)
  for (const {t, b, g} of controls.slice(plan.length)) {
    assert(t.ok && b.ok && !g.ok)
    assert(g.rows.some(r => r.name.startsWith("public") && !r.bad.length))
    assert(g.rows.some(r => !r.name.startsWith("public") && r.bad.length))
  }
  return scores
}

function report(round, scores) {
  const table = []
  for (const phase of ["author", "maintain", "all"]) for (const arm of ["frozen", "ready", "react", "solid"]) {
    const group = scores.filter(s => (s.phase === phase || phase === "all") && s.arm === arm)
    const avg = k => group.some(x => x[k] == null) ? null : sec(sum(group, k) / group.length)
    const totals = keys => Object.fromEntries(keys.split(" ").map(k => [k, sum(group, k)]))
    table.push({ round, phase, arm, n: group.length,
      unchecked: group.every(x => x.auditUnchecked != null) ? sum(group, "auditUnchecked") : null, ...totals("first failures retries firstRuns firstBad firstHiddenBad pass hidden bad blocked"),
      start: avg("firstCheckMs"), green: avg("firstGreenMs"), seconds: avg("ms"), waits: avg("waitMs"),
      afterFail: avg("afterFailMs"), afterGreen: avg("afterGreenMs"), seal: avg("sealMs"),
      capped: avg("capped"), ...totals("lines bytes declaration declarationLines draftBytes added removed") })
  }
  return table
}

const requested = process.argv.slice(2).filter(s => !s.startsWith("--"))
const tables = (requested.length ? requested : ["field", "follow", "start"]).flatMap(round => {
  const scores = round === "combined" ? [...verify("field"), ...verify("follow")] : verify(round)
  return process.argv.includes("--trials") ? scores : report(round, scores)
})
if (process.argv.includes("--json")) console.log(JSON.stringify(tables, null, 2))
else console.table(tables)
