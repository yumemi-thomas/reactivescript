// A wildcard stores both callback bodies even after the list is copied.
// Call the possible element against each writer and an unrelated source.
import { execFileSync } from "node:child_process"
import { resolve } from "node:path"
import assert from "node:assert/strict"
import { checkModules } from "../../../ref/src/check.ts"
import { loadModules } from "../../../ref/src/modules.ts"
const w=resolve(process.argv[2]), rows=[]
for (const split of [false,true]) for (const reverse of [false,true]) for (const read of ["count","other","unrelated"]) {
  const entries=["later(bump)","later(quiet)"]
  if (reverse) entries.reverse()
  const text=`export source count := 0
export source other := 0
export action bump() { count := count + 1 }
export action quiet() { other := other + 1 }
export source handlers: any := []
fn later(x: any) => () => x()
export action add() { handlers := [...handlers, ${entries.join(split?"] }\nexport action more() { handlers := [...handlers, ":", ")}] }
export default component App() {
 source unrelated := 0
 effect (${read}, handlers) { if ($0 < 4 && $1[0]) { $1[0]() } }
 <p>{count}</p>
}
`
  rows.push({entry:"main.rx",files:{"main.rx":text},split,reverse,read})
}
const check=v=>JSON.parse(execFileSync(w+'/'+v,['conform'],{input:JSON.stringify(rows),timeout:30000,maxBuffer:64<<20}))
const before=check("base"), after=check("final")
for (const [i,{entry,files,...row}] of rows.entries()) {
  const ts=checkModules(loadModules(entry,p=>files[p]),false).diags.map(d=>[d.code,d.line,d.msg])
  const codes=x=>x.diags.map(d=>[d.code,d.line,d.msg])
  assert.deepEqual(codes(after[i]),ts)
  assert.deepEqual(ts.map(d=>d.slice(0,2)),row.read==="unrelated"?[]:[["EFFECT_WRITES_OWN_SOURCE",row.read==="count"?3:4]])
  console.log(JSON.stringify({...row,before:codes(before[i]),after:ts}))
}
