// Permute the declaration order of the given lines; compare signature text and diagnostics codes across permutations.
import { execFileSync } from "node:child_process"
import { checkModules } from "../../../ref/src/check.ts"
import { loadModules } from "../../../ref/src/modules.ts"
import { printSignature } from "../../../ref/src/signature.ts"
import assert from "node:assert/strict"
const W = process.argv[2]
function* perms(a) { if (a.length <= 1) { yield a; return } for (let i = 0; i < a.length; i++) for (const p of perms([...a.slice(0, i), ...a.slice(i + 1)])) yield [a[i], ...p] }
const families = {
  runs: { head: ["export source count := 0", "export source other := 0", "export action bump() { count := count + 1 }", "export action quiet() { other := other + 1 }", "source v: any := 0"],
    lines: ["action one() { v := [f => f()] }", "action two() { v := [f => { f(); f() }] }", "action wrap() { v := [v] }"], tail: ["export fn read() => v"] },
  runs2: { head: ["export source count := 0", "export action bump() { count := count + 1 }", "source v: any := 0", "source w: any := 0"],
    lines: ["action one() { v := [() => { bump() }] }", "action two() { v := [() => { bump(); bump() }] }", "action wrap() { w := [v] }", "action back() { v := [w] }"], tail: ["export fn read() => w"] },
  spread: { head: ["export source count := 0", "export source other := 0", "export action bump() { count := count + 1 }", "export action quiet() { other := other + 1 }", "fn later(x: any) => () => x()", "export source hs: any := []", "source w: any := []"],
    lines: ["action a() { hs := [...hs, later(bump)] }", "action b() { hs := [...hs, later(quiet), later(quiet)] }", "action c() { w := [...hs] }", "action d() { hs := [...w, later(bump), later(bump)] }"], tail: ["export fn read() => hs"] },
  upd: { head: ["export source count := 0", "export source other := 0", "export action bump() { count := count + 1 }", "export action quiet() { other := other + 1 }", "source v: any := 0", "source w: any := 0"],
    lines: ["action a() { v := prev => [prev, bump] }", "action b() { v := [w] }", "action c() { w := prev => [quiet, v] }", "action d() { w[0] := () => v }"], tail: ["export fn read() => [v, w]"] },
  deep: { head: ["export source count := 0", "export action bump() { count := count + 1 }", "source v: any := 0", "source w: any := 0", "source u: any := 0"],
    lines: ["action a() { v := [w, u] }", "action b() { w := [u, v] }", "action c() { u := [v, w] }", "action d() { u := { a: bump, b: [v] } }", "action e() { v[0] := () => u }"], tail: ["export fn read() => v"] },
}
for (const [name, f] of Object.entries(families)) {
  const rows = [...perms(f.lines)].map((p, i) => ({ id: i, entry: "main.rx", files: { "main.rx": [...f.head, ...p, ...f.tail].join("\n") + "\n" } }))
  const out = JSON.parse(execFileSync(W+"/final",["conform"],{input:JSON.stringify(rows),maxBuffer:1<<26,timeout:60000}))
  const signatures=new Set()
  assert.equal(out.length,rows.length)
  for (const [i, {entry, files}] of rows.entries()) {
    const checked=checkModules(loadModules(entry,p=>files[p]),false)
    assert.deepEqual(checked.diags,[])
    assert.deepEqual(out[i].diags,[])
    const sig=printSignature(checked.sigs.get(entry))
    assert.equal(out[i].sigs[entry],sig)
    signatures.add(sig)
  }
  assert.equal(signatures.size,1)
  console.log(JSON.stringify({name,permutations:rows.length,distinct:signatures.size,bytes:Buffer.byteLength([...signatures][0])}))
}
