// Small enough for the original exact-stack search. Use file-io.mjs.
import { execFileSync } from "node:child_process"
import { resolve } from "node:path"
import assert from "node:assert/strict"
const w=resolve(process.argv[2]), checks=[]
for (const dir of [w+"/ref",resolve("ref")]) {
  const {checkModules}=await import(dir+"/src/check.ts")
  const {loadModules}=await import(dir+"/src/modules.ts")
  const {printSignature}=await import(dir+"/src/signature.ts")
  checks.push(({entry,files})=>{
    const r=checkModules(loadModules(entry,p=>files[p]),false)
    return {diags:r.diags.map(d=>[d.code,d.line,d.msg]),sigs:Object.fromEntries([...r.sigs].map(([p,s])=>[p,printSignature(s)]))}
  })
}
const cases=[]
function add(group,main,files={}) {
  cases.push({group,id:cases.length,entry:"main.rx",files:{"main.rx":main+"\n",...files}})
}
const lib=`export source count := 0
source sink: any := []
export action put(x: any) { sink := [x] }
export action bump() { count := count + 1 }
export source other := 0
export action quiet() { other := 1 }`
const barrel='export { count, put as store, bump as change, quiet } from "./lib.rx"\n'
const use='import { count, store as put, change as bump, quiet } from "./barrel.rx"'
function ring(n,d,reverse,inline=false) {
  const ids=Array.from({length:n},(_,i)=>i)
  const sources=ids.map(i=>`source v${i}: any := 0`)
  const writes=ids.map(i=>{
    const items=Array.from({length:d},(_,j)=>"v"+((i+j+1)%n))
    if (inline && i%2) items.splice(1,0,i%3?"bump":"quiet")
    return `action set${i}() { v${i} := [${items.join(", ")}] }`
  })
  if(reverse) {sources.reverse(); writes.reverse()}
  return [sources.join("\n"),writes.join("\n")]
}
for(const n of [4,6]) for(const d of [2,3]) for(const rev of [true,false]) for(const external of [false,true]) {
  const header=external?use:lib
  const deps=external?{"lib.rx":lib+"\n","barrel.rx":barrel}:{}
  for(const [j,write] of ["() => bump","() => quiet","bump","alias","() => alias","[bump]","() => put","quiet","() => bump; v2 := quiet","() => quiet; v2 := put","prev => [prev, bump]","cb","() => () => bump","bump; v1[0] := () => quiet"].entries()) {
    if(j>=10 && n>4) continue
    const [src,edges]=ring(n,d,rev,j===7)
    const set=`action install(cb: any) { v1 := ${write} }`
    const body=`${src}
alias = bump
${rev?set:edges}
${rev?edges:set}`
    const group=j>=10?"fallback":external?"barrel":"local"
    add(group,`${header}
export default component App() {
${body}
effect (count, v0) { if ($0 < 4) { $1[0]${j===5?"[0]":""}() } }
<button onClick={() => { install(bump) }}>go</button>
}`,deps)
    if(j===6 || j===9) for (const index of [0,1]) {
      add("retain",`${header}
export default component App() {
${body}
source open := true
<div>{if open {
 source local := 0
 <button onClick={() => { v0[${index}](() => local) }}>keep</button>
}}</div>
<button onClick={() => { install(bump) }}>go</button>
}`,deps)
    }
    if(n===4 && j<10) add("signature",`${header}
${body}
export fn read() => v0
export action send() { install(bump) }`,deps)
  }
}
// Force a deep, ordered caller above a small branching cycle.
for(const reverse of [false,true]) for(const n of [3,5]) {
  const [src,edges]=ring(n,2,reverse)
  for(const depth of [239,242,244,246,248,250,252,254,256]) {
    const aliases=Array.from({length:depth},(_,i)=>`a${i} = ${i?"a"+(i-1):"v0"}`)
    if(reverse) aliases.reverse()
    add("depth",`${lib}
${src}
${edges}
action set() { v1 := () => bump }
${aliases.join("\n")}
export fn read() => a${depth-1}`)
  }
}
const stats={}
for(let i=0;i<cases.length;i+=8) {
  const batch=cases.slice(i,i+8)
  const cli=v=>JSON.parse(execFileSync(w+"/"+v,["conform"],{input:JSON.stringify(batch),timeout:60000,maxBuffer:64<<20}))
  const before=cli("base"),after=cli("final")
  for(const [j,row] of batch.entries()) {
    const msg=JSON.stringify(row)
    const a=before[j],b=after[j]
    assert(!a.panic && !a.error,msg)
    assert.deepEqual(a,b,msg)
    const [c,d]=checks.map(check=>check(row))
    assert.deepEqual(c,d,msg)
    assert.deepEqual(a.diags.map(x=>[x.code,x.line,x.msg]),c.diags,msg)
    assert.deepEqual(a.sigs,c.sigs,msg)
    const st=stats[row.group]??={cases:0,accepted:0,codes:{}}
    st.cases++
    if(!c.diags.length) st.accepted++
    for(const [code] of c.diags) st.codes[code]=(st.codes[code]??0)+1
  }
}
console.log(JSON.stringify({total:cases.length,stats},null,2))
