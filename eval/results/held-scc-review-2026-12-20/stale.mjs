import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
import assert from "node:assert/strict"
import { checkModules } from "../../../ref/src/check.ts"
import { loadModules } from "../../../ref/src/modules.ts"
const w=process.argv[2]
const read=f=>readFileSync(new URL("inputs/"+f, import.meta.url),"utf8")
const conform=(bin,files,entry="main.rx")=>JSON.parse(execFileSync(w+"/"+bin,["conform"],{input:JSON.stringify([{id:0,entry,files}])}))[0]
const lib=read("lib.rx"), old=read("incomplete-v11.txt"), main=read("main.rx")
const fresh=conform("final",{"lib.rx":lib},"lib.rx").sigs["lib.rx"]
assert.match(fresh,/rx-signature=12/)
const cases=[]
for (const barrel of [false,true]) for (const version of ["source","v12","v11","v12"]) {
  const files=barrel?{"main.rx":main.replace("read,","get,").replace("read()", "get()").replace("./lib.rx","./mid.rx"),"mid.rx":'export { count, read as get, set0, set1, install } from "./lib.rx"\n'}:{"main.rx":main}
  if(version==="source")files["lib.rx"]=lib
  else files["lib.d.rx"]=version==="v11"?old:fresh
  const result=conform("final",files)
  const codes=r=>r.diags?.map(d=>d.code)??r.error
  let ts
  try {ts=codes(checkModules(loadModules("main.rx",f=>files[f])))} catch(e){ts=String(e)}
  const previous=version==="v11"?codes(conform("base",files)):undefined
  const row={barrel,version,previous,rust:codes(result),ts}
  console.log(JSON.stringify(row))
  if (version==="v11") {
    assert.deepEqual(previous,[])
    for (const answer of [row.rust,ts]) assert.match(answer,/rx-signature=11, this one reads 12/)
  } else for(const answer of [row.rust,ts]) assert.deepEqual(answer,["EFFECT_WRITES_OWN_SOURCE"])
  cases.push({row,files})
}
const requests=cases.flatMap(({files},i)=>[false,true].map(incremental=>JSON.stringify({
 id:2*i+Number(incremental),method:"analyze",params:{file:"/a/main.rx",editor:true,spa:false,incremental,
 overlays:Object.fromEntries(Object.entries(files).map(([name,text])=>["/a/"+name,text]))}})))
const replies=execFileSync(w+"/final",["serve"],{input:requests.join("\n")+"\n",encoding:"utf8",maxBuffer:1<<24}).trim().split("\n").map(s=>JSON.parse(s).result)
for(const [i,{row}] of cases.entries()) {
 const [a,b]=replies.slice(i*2,i*2+2).map(({stats,...rest})=>rest)
 assert.deepEqual(a,b)
 assert.deepEqual(a.diagnostics.map(d=>d.code),[row.version==="v11"?"PARSE":"EFFECT_WRITES_OWN_SOURCE"])
 if(row.version==="v11") assert.match(JSON.stringify(a.diagnostics), /rx-signature=11/)
 console.log(JSON.stringify({editor:i,codes:a.diagnostics?.map(d=>d.code)}))
}
