// Install a keeper at slot zero, then copy and wrap the snapshot.
// Only that slot can retain the closure from the shorter-lived region.
import { execFileSync } from "node:child_process"
import { resolve } from "node:path"
import assert from "node:assert/strict"
import { checkModules } from "../../../ref/src/check.ts"
import { loadModules } from "../../../ref/src/modules.ts"
const w=resolve(process.argv[2]), rows=[]
const lib=`source kept: any := []
export action save(cb: any) { kept := [cb] }
export action ignore(cb: any) { }
`
for (const n of [1,2,4]) for (const external of [false,true]) for (const reverse of [false,true]) for (const safe of [false,true]) {
  const names=Array.from({length:n},(_,i)=>"v"+i)
  const setup=names.map((name,i)=>`action wrap${i}() { ${name} := [${names[(i+1)%n]}] }`)
  setup.push("action put() { v0 := [register, ignore] }")
  if (reverse) { names.reverse(); setup.reverse() }
  const main=`${external?'import { register, ignore } from "./barrel.rx"':lib+'register = save'}
export default component App() {
${names.map(name=>'source '+name+': any := [0]').join('\n')}
${setup.join('\n')}
source open := true
<div>{if open {
 source local := 0
 <button onClick={() => { v0${'[0]'.repeat(n)}[${Number(safe)}](() => local) }}>keep</button>
}}</div>
<button onClick={put}>put</button>
}
`
  const files={"main.rx":main}
  if (external) Object.assign(files,{"lib.rx":lib,"barrel.rx":'export { save as register, ignore } from "./lib.rx"\n'})
  rows.push({entry:"main.rx",files,n,external,reverse,safe})
}
const check=v=>JSON.parse(execFileSync(w+'/'+v,['conform'],{input:JSON.stringify(rows),timeout:30000,maxBuffer:64<<20}))
const before=check("base"), after=check("final")
for (const [i,{entry,files,...row}] of rows.entries()) {
  const ts=checkModules(loadModules(entry,p=>files[p]),false).diags.map(d=>[d.code,d.line,d.msg])
  const codes=x=>x.diags.map(d=>[d.code,d.line,d.msg])
  assert.deepEqual(codes(after[i]),ts)
  assert.deepEqual(ts.map(d=>d[0]),row.safe?[]:["REGION_ESCAPE"],JSON.stringify({row,ts}))
  console.log(JSON.stringify({...row,before:codes(before[i]),after:ts}))
}
