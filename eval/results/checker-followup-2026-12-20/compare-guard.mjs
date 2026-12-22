import {execFileSync} from "node:child_process"
import {isDeepStrictEqual} from "node:util"
import {checkModules} from "./ref/src/check.ts"
import {loadModules} from "./ref/src/modules.ts"
import {printSignature} from "./ref/src/signature.ts"
function native(bin) {
  return JSON.parse(execFileSync(bin,["conform"],{input:JSON.stringify(cases),timeout:40000,maxBuffer:64<<20}))
    .map(r=>[r.diags.map(d=>[d.code,d.line,d.msg]),r.sigs])
}
const expected=native(process.argv[2]), mutated=native(process.argv[3])
const ref=cases.map(row=>{
  const result=checkModules(loadModules(row.entry,p=>row.files[p]),false)
  return [result.diags.map(d=>[d.code,d.line,d.msg]),Object.fromEntries([...result.sigs].map(([p,s])=>[p,printSignature(s)]))]
})
function changes(rows) { return cases.filter((row,i)=>!isDeepStrictEqual(expected[i],rows[i])).map(row=>row.id) }
console.log(JSON.stringify({cases:cases.length,rust:changes(mutated),reference:changes(ref)}))
