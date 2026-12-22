// Instrument only private copies. Count the entire reference invocation,
// including signature discovery and finalization, with no changes to fuel.
import { execFileSync } from "node:child_process"
import { mkdirSync, readFileSync, writeFileSync, cpSync } from "node:fs"
import { resolve, join } from "node:path"
import assert from "node:assert/strict"
const w = resolve(process.argv[2]), d = resolve(process.argv[3])
const rows = JSON.parse(execFileSync("python3",["-B","-c",`
import sys,json
sys.path.insert(0,sys.argv[1])
from cases import higher,leaves,aliases
from depth import chain
print(json.dumps(dict(higher4=higher(4),store15=leaves(15),types18=aliases(18),diamond14=aliases(14,split=True),chain254=chain(254),chain255=chain(255))))
`,d]))
const cases=Object.fromEntries(Object.entries(rows).map(([name,src])=>[name,{"main.rx":src,"lib.d.rx":"export fn stashJs(x: any): void\n"}]))
const stars=cases.stars17={"m0.ts":"export type T = { id: string }\n","main.rx":'import type { T } from "./m17.ts"\nsource state: T := { id: "hello" }\nexport fn get(x: T): string => x.id\n'}
for(let i=1;i<=17;i++) {
  stars[`m${i}.ts`]=`export * from './a${i}'\nexport * from './b${i}'\n`
  for(const p of ["a","b"]) stars[`${p}${i}.ts`]=`export * from './m${i-1}'\n`
}
const expected={}, samples={}
for(const v of ["base","final"]) {
  const root=join(w,"counted-reference-"+v), dir=join(root,"src")
  mkdirSync(root)
  cpSync(v==="base"?join(w,"ref/compile"):resolve("ref/compile"),join(root,"compile"),{recursive:true})
  const src=v==="base"?join(w,"ref/src"):resolve("ref/src")
  cpSync(src,dir,{recursive:true})
  for(const [file,edits] of [["check.ts",[
    [/private tainted\(s: Sym, k: Taint\): Sym \| undefined \{/,"taint"],
    [/private keepAt\([^\n]*\): Sym \{/,"marks"],
    [/^ +seen.add\(f\);/m,"tails"],
    [/const out = emptyViews\(\);/,"views"]]],
    ["shapes.ts",[[/private given\(names: Names,[^\n]*\): Shape \{/,"given"]]]]) {
    let code=readFileSync(join(dir,file),"utf8")
    for(const [anchor,name] of edits) {
      assert.equal(code.split(anchor).length,2,String(anchor))
      code=code.replace(anchor,`$& globalThis.work.${name}++;`)
    }
    writeFileSync(join(dir,file),code)
  }
  const {checkModules}=await import(join(dir,"check.ts"))
  const {loadModules}=await import(join(dir,"modules.ts"))
  const {printSignature}=await import(join(dir,"signature.ts"))
  for(const [id,files] of Object.entries(cases)) {
    globalThis.work={taint:0,marks:0,tails:0,views:0,given:0}
    const r=checkModules(loadModules("main.rx",f=>files[f]),false)
    const out={diags:r.diags,advice:r.advice,sigs:[...r.sigs.values()].map(s=>printSignature(s))}
    if(v==="base") expected[id]=out
    else assert.deepEqual(out,expected[id],id)
    const a=samples[id]??={codes:r.diags.map(d=>[d.code,d.line])}
    a[v]=globalThis.work
  }
}
console.log(JSON.stringify(samples,null,2))
