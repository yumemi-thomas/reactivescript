// Compare the value of each optimized read with ordinary inference, in
// the same checker and caller context. Only the private copy is edited.
import { cpSync, readFileSync, writeFileSync, symlinkSync } from "node:fs"
import { resolve } from "node:path"
import assert from "node:assert/strict"
const w=resolve(process.argv[2]), dir=w+"/inspect"
cpSync("ref/src",dir+"/src",{recursive:true})
symlinkSync(resolve("ref/node_modules"),dir+"/node_modules")
symlinkSync(resolve("ref/compile"),dir+"/compile")
const p=dir+"/src/check.ts"
let check=readFileSync(p,"utf8")
const old="const list = this.listCycle(s, busy);\n      if (list) return list;"
assert(check.includes(old))
check=check.replace(old,`
      if (!ordinary) {
        const list = this.listCycle(s, busy);
        if (list) {
          ordinary = true;
          const copy = new Inference(busy);
          const exact = this.heldValue(s, copy);
          ordinary = false;
          const key = this.sourceKeys.get(s);
          const project = (v: V.Value) => key ? V.factorReads(V.join(V.snapshot(v, false), {reads:[key]})) : v;
          if (!copy.cycles || !sameValue(project(list), project(exact)))
            throw Error("incorrect read of " + s.name + " " + JSON.stringify([project(list),project(exact)]).slice(0, 1100));
          stats[key ? 1 : 0]++;
          if (JSON.stringify(list).includes('"*"')) stats[2]++;
          return list;
        }
      }`)
writeFileSync(p,check+"\nlet ordinary=false; export const stats=[0,0,0];\n")
const {checkModules,stats}=await import(dir+"/src/check.ts")
const {loadModules}=await import(dir+"/src/modules.ts")
let seed=478
const random=n=>((seed=Math.imul(seed,1664525)+1013904223>>>0)>>>8)%n
let total=0
for (const n of [3,4,5,6,7,8,9]) {
  const samples=n<7?24:8
  for (let i=0;i<samples+2;i++) {
    const names=Array.from({length:n},(_,j)=>j)
    const edge=names.map(j=>{
      const next=[(j+1)%n,(j+2)%n,random(n)]
      if (n>=8 || i%4===0) next[2]=(j+3)%n
      const items=next.map(k=>"v"+k)
      if (i%6===3 && i<samples && j%2) items.splice(random(3),0,j%3?"bump":"put")
      return `action set${j}() { v${j} := [${items.join(", ")}] }`
    })
    const extra=i-samples
    const inject=extra===0?"v1 := [put, quiet, bump]":extra===1?"v1 := () => alias; v2 := put":["v1 := () => bump","v1 := alias","v1 := [bump]","v2 := quiet",
      "v1 := bump; v2 := () => put; v0 := quiet","v2 := () => quiet; v2 := bump; v0 := put"][i%6]
    const install=`action install() { ${inject} }`
    if(i%2) edge.reverse()
    if(extra===0 || i%3) edge.unshift(install); else edge.push(install)
    const src=`export default component App() {
 source count := 0
 source sink: any := []
 source other := 0
 action bump() { count := count + 1 }
 action quiet() { other := 1 }
 action put(x: any) { sink := [x] }
 alias = bump
 ${names.map(j=>"source v"+j+": any := 0").join("\n ")}
 ${edge.join("\n ")}
 effect (count, v0) { if ($0 < 4) { $1[0]() } }
 <button onClick={install}>go</button>
}`
    const before=stats[0]+stats[1]
    try {
      const result=checkModules(loadModules("main.rx",p=>p==="main.rx"?src:undefined),false)
      assert(result.diags.every(d=>d.code==="EFFECT_WRITES_OWN_SOURCE"))
      assert(stats[0]+stats[1]>before)
    } catch(e) { console.error(src); throw e }
    total++
  }
}
assert(stats[2])
console.log(JSON.stringify({total,beforeTracking:stats[0],tracking:stats[1],withWildcard:stats[2]}))
