// Compare completed Rust outputs and both references on smaller cases.
// Keep the fallback cases small enough for the original reference.
import assert from "node:assert/strict"
import {execFileSync} from "node:child_process"
import {resolve} from "node:path"
const w=resolve(process.argv[2])
const checks=[]
for (const dir of [w+"/ref",resolve("ref")]) {
  const {checkModules}=await import(dir+"/src/check.ts")
  const {loadModules}=await import(dir+"/src/modules.ts")
  const {printSignature}=await import(dir+"/src/signature.ts")
  checks.push(row=>{
    const r=checkModules(loadModules(row.entry,f=>row.files[f]),false)
    return {diags:r.diags.map(d=>[d.code,d.line,d.msg]),sigs:Object.fromEntries([...r.sigs].map(([k,v])=>[k,printSignature(v)]))}
  })
}
const rows=[]
function add(group,src,other={}){rows.push({id:rows.length,group,entry:"main.rx",files:{"main.rx":src+"\n",...other}})}
for(const ty of ["",": number",": any"]) for(const n of [3,5,7]) {
  for(const shape of ["plus","list","alias","mixed"]) for(const degree of [2,3]) {
    const names=Array.from({length:n},(_,i)=>"v"+i)
    const src=names.map(v=>"source "+v+ty+" := 0").join("\n")
    const writes=names.map((v,i)=>{
      const args=Array.from({length:degree},(_,j)=>names[(i+j+1)%n])
      const x=shape==="plus" || shape==="mixed" && i%2 ? args.join(" + ") : shape==="alias" ? args[0] : "["+args.join(", ")+"]"
      return `action set${i}() { ${v} := ${x} }`
    }).join("\n")
    for(const write of ["","v1 := () => bump","v1 := [alias]","v1 := cb","v1[0] := () => alias","v1 := prev => [prev, bump]"]) {
      if(n===7 && write) continue
      const path=shape==="plus"?"":shape==="alias"?"":"[0]"
      const code=`source count := 0
action bump() { count := count + 1 }
alias = bump
${src}
${writes}
action inject(cb: any) { ${write || "count := 0"} }`
      add(write?"callbacks":"plain",`export default component App() {
${code}
effect (count, v0) { if ($0 < 4) { $1${path}() } }
<button onClick={() => { inject(bump) }}>{count}</button>
}`)
      if(!write || n===3) add("exports",code+"\nexport fn read() => v0\nexport action send() { inject(bump) }")
    }
  }
}
for(const n of [2,3,4]) for(const callee of ["[F][0]","[F, pureFn][0]","[pureFn, F][1]","[F][k]","[... [F]][0]","[F]['0']"]) {
  for(const source of ["rows","[...rows]"]) for(const reverse of [true,false]) {
    const group=Array.from({length:n},(_,i)=>{
      const next="f"+((i+1)%n), calls=[next,callee.replaceAll("F]",next+"]").replaceAll("F,",next+",")]
      if(reverse) calls.reverse()
      return `fn f${i}(n: number, xs: Q): number => n <= 0 ? ${i?"0":"xs.push(1)"} : ${calls.map(f=>f+"(n - 1, xs)").join(" + ")}`
    })
    add("mutation",`type Q = { push: (x: number) => number }
k = 0
fn pureFn(n: number, xs: Q): number => 0
${group.join("\n")}
export default component App() {
 source rows := [1, 2]
 source result := 0
 <button onClick={() => { result := f0(3, ${source}) }}>{result}</button>
}`)
  }
}
for(const owned of ["a.hits","a.inc","a[key]"]) for (const repeated of [true,false]) for (const field of ["a.inc","a.hits"]) for(const local of ["a","b"]) {
  const inst=owned.replace("a",local)
  add("stores",`import { make } from "./lib.rx"
export default component App() {
 source open := true
 source held: any := []
 a = make()
 <div>{if open {
   b = make()
   key = "inc"
   shared = ${field}
   fn read() => [shared, ${inst}]
   <button onClick={() => { held := [read(), ${repeated?"read()":field}, read()] }}>go</button>
 }}</div>
}`,{"lib.rx":"export fn make() { source hits := 1; action inc() { hits := hits + 1 }; { hits, inc } }\n"})
}
const stats={}
for(let i=0;i<rows.length;i+=12){
  const batch=rows.slice(i,i+12)
  const cli=v=>JSON.parse(execFileSync(w+"/"+v,["conform"],{input:JSON.stringify(batch),timeout:20000,maxBuffer:64<<20}))
  const a=cli("base"), b=cli("final")
  for(const [j,row] of batch.entries()){
    const msg=JSON.stringify(row)
    assert(!a[j].panic && !a[j].error,msg)
    assert.deepEqual(a[j],b[j],msg)
    const [c,d]=checks.map(check=>check(row))
    assert.deepEqual(c,d,msg)
    assert.deepEqual(c.diags,a[j].diags.map(x=>[x.code,x.line,x.msg]),msg)
    assert.deepEqual(c.sigs,a[j].sigs,msg)
    const stat=stats[row.group]??={cases:0,codes:{}}
    stat.cases++
    for(const [code] of c.diags) stat.codes[code]=(stat.codes[code]??0)+1
  }
}
console.log(JSON.stringify({cases:rows.length,stats},null,2))
