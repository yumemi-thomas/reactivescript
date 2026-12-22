// Exercise selections and calls on both sides of the eighth result,
// including after decoding a package value and relocating it via a barrel.
import { execFileSync } from "node:child_process"
import { checkModules } from "../../../ref/src/check.ts"
import { loadModules } from "../../../ref/src/modules.ts"
import { printSignature } from "../../../ref/src/signature.ts"
import assert from "node:assert/strict"
const bin=process.argv[2]+"/final"
function check(files,entry) {
  const r=JSON.parse(execFileSync(bin,["conform"],{input:JSON.stringify([{id:0,entry,files}]),timeout:30000,maxBuffer:1<<25}))[0]
  const t=checkModules(loadModules(entry,f=>files[f]),false)
  assert.deepEqual(r.diags?.map(d=>[d.code,d.line]),t.diags.map(d=>[d.code,d.line]))
  for(const [file,sig] of Object.entries(r.sigs))assert.equal(sig,printSignature(t.sigs.get(file)))
  return r
}
for(const keeper of [false,true]) for (const safe of [false,true]) {
  const lib=`export source count := 0
source other := 0
source kept: any := []
action put(cb: any) { ${keeper ? safe ? "" : "kept := [cb]" : safe ? "other := 1" : "count := 1"} }
source v: any := []
action wrap() { v := [() => v, put] }
export fn read() => v
`
  const sig=check({"lib.rx":lib},"lib.rx").sigs["lib.rx"]
  for (const steps of [1,7,8,9,14]) for (const printed of [false,true]) {
    const call="get()"+"[0]()".repeat(steps)+"[1]"
    const main=`import { count, get } from "./mid.rx"
export default component App() {
 ${keeper ? `source open := true
 <div>{if open {
   source local := 0
   <button onClick={() => { ${call}(() => local) }}>save</button>
 }}</div>` : `effect (count) { if ($0 < 4) { ${call}(0) } }
 <p>{count}</p>`}
}`
    const files={"main.rx":main,"mid.rx":'export { count, read as get } from "./lib.rx"\n',...printed?{"lib.d.rx":sig}:{"lib.rx":lib}}
    const codes=check(files,"main.rx").diags.map(d=>d.code)
    console.log(JSON.stringify({keeper,safe,steps,printed,codes}))
    assert.deepEqual([...new Set(codes)],safe?[]:[keeper?"REGION_ESCAPE":"EFFECT_WRITES_OWN_SOURCE"])
  }
}
