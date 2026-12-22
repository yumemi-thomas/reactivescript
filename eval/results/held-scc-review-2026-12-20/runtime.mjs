import assert from "node:assert/strict"
import { resolve } from "node:path"
import { loadModules } from "../../../ref/src/modules.ts"
import { checkModules } from "../../../ref/src/check.ts"
const old = resolve(process.argv[2], "ref/src")
const { Runtime } = await import(old + "/runtime.ts")
const { parseStmts } = await import(old + "/parse.ts")
const { loadModules: before } = await import(old + "/modules.ts")
for (const safe of [false, true]) {
  for (const test of ["cleanup", "lifetime"]) {
    const source = test === "cleanup" ? `export default component App() {
 source count := 0
 source other := 0
 source v: any := []
 action bump() { count := count + 1 }
 action quiet() { other := other + 1 }
 action install() { v := [() => () => ${safe?"quiet":"bump"}] }
 effect (count, v) { if ($0 < 4 && $1[0]) { $1[0]()() } }
 <p>{count}</p>
}` : `export default component App() {
 source open := true
 source outer: any := []
 source other := 0
 action quiet() { other := other + 1 }
 <div>{if open {
   source local := 0
   source a: any := []
   action inc() { local := local + 1 }
   action put() { a := [${safe?"quiet":"inc"}] }
   <button onClick={() => { outer := a }}>send</button>
 }}</div>
}`
    const reader = p => p === "main.rx" ? source : undefined
    const rt = new Runtime(before("main.rx", reader))
    const after = checkModules(loadModules("main.rx", reader)).diags.map(d=>d.code)
    const handler = s => rt.handler(parseStmts(s)).map(x=>x.frame)
    const frames = rt.step([]).map(x=>x.frame)
    const result = {test, safe, after, frames}
    if (test === "cleanup") {
      frames.push(...handler("install()"), ...handler("count := 1"))
      result.final = [rt.findNode("count").value, rt.findNode("other").value]
    } else {
      const local = rt.findNode("local")
      frames.push(...handler("put()"), ...handler("outer := a"), ...handler("open := false"))
      result.alive = local.region.alive
      result.held = typeof rt.findNode("outer").value[0]
      frames.push(...handler("outer[0]()"))
      result.final = [local.value, rt.findNode("other").value]
    }
    console.log(JSON.stringify(result))
    assert.deepEqual(result.final, safe ? (test === "cleanup" ? [1,1] : [0,1]) : (test === "cleanup" ? [5,0] : [1,0]))
    if (test === "lifetime") assert.equal(result.alive, false)
    assert.deepEqual(after, safe ? [] : [test === "cleanup" ? "EFFECT_WRITES_OWN_SOURCE" : "REGION_ESCAPE"])
  }
}
