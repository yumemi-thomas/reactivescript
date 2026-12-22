// Exercise exactly repeated and almost equal blocks. Compare diagnostics
// and signatures for every module, and the original reference evaluator
// for value facts that deliberately never travel in a signature.
import { resolve } from "node:path"
import assert from "node:assert/strict"
import { before, after, compare } from "../app-work-2026-12-19/boundaries/equivalence.mjs"
import { sha } from "../app-work-2026-12-19/boundaries/projects.mjs"
import * as V from "../../../ref/src/value.ts"
import { checkModules } from "../../../ref/src/check.ts"
import { loadModules } from "../../../ref/src/modules.ts"
import { printSignature } from "../../../ref/src/signature.ts"
const old = resolve(process.argv[4])
const prior = await import(old + "/value.ts")
const { checkModules: previous } = await import(old + "/check.ts")
const { loadModules: load } = await import(old + "/modules.ts")
const { printSignature: print } = await import(old + "/signature.ts")

const arg = i => ({args:[[0,i,[]]]})
const ctx = arg({context:"a#theme"})
const captured = {origins:[["x",false]], owned:true, cleanup:true, disposer:true}
const answer = {answers:[[arg(0),[arg(1),0],[],false]]}
const actions = [
  arg(2),
  {effect:"action",awaits:true,inputs:[[{id:1},["theme"]]],result:{promise:["E"],fails:["F"]}},
  {instantiates:true,result:{runs:[[arg(0),[arg(1)],"sync"]]}},
  {adapters:[[arg(2),[captured],"bound"]]},
  {effect:"io",opaque:true,checked:true},
]
const modes = ["sync", "return", "await", "opaque", {catch:["E"]}]
let calls = 0
for (const action of actions) for (const usage of modes) for (const mode of modes) {
  const period = {runs:[[ctx,[arg(1),0],usage],[arg(0),[answer,captured],mode]]}
  for (const fuel of [1,2,3,32]) for (const left of [0,1,2,3,4,5,7,9,12,15,16,17,32,64,4096]) {
    function run(v) {
      let result = structuredClone(period)
      for (let i=0;i<2;i++) result = v.join(result, result)
      const budget = {left}
      const pair = v.invoke({result},[action,arg(3),arg(4)],mode, () => arg(0), undefined, fuel, budget)
      return [v.canonical(pair.answer), v.canonical(pair.effects), budget.left, v.callsFit(pair.effects)]
    }
    assert.deepEqual(run(V), run(prior), JSON.stringify({action,usage,mode,fuel,left}))
    calls++
  }
}

const rows = []
for (const depth of [2,4,6]) for (const mixed of [false,true]) for (const swapped of [false,true]) {
  const ds = Array.from({length:depth},(_,i)=>{
    const next = `f${i+1}(k, a, b)`
    const other = swapped && i === 0 ? `f${i+1}(k, b, a)` : next
    const body = i === depth-1 ? `k(a, a) + k(${mixed ? "b" : "a"}, a)` : `${next} + ${other}`
    return `${i?"":"export "}fn f${i}(k: (a: Q, b: Q) => number, a: Q, b: Q): number => ${body}`
  })
  for (const [order,ds2] of [ds,ds.toReversed(),[...ds.filter((_,i)=>i%2),...ds.filter((_,i)=>!(i%2))]].entries()) {
    const lib = ["type Q = { push: (x: number) => number }",...ds2,""].join("\n")
    for (const [actual,bad] of [["rows, [...rows]",true],["[...rows], rows",mixed||swapped],["[...rows], [...rows]",false]]) {
      const body = `fn change(a: { push: (x: number) => number }, b): number => a.push(1)
export default component App() {
 source rows := [1,2]
 source result := 0
 <button onClick={() => { result := f0(change, ${actual}) }}>{result}</button>
}
`
      for (const [layout,files] of [
        {"main.rx":lib+body},
        {"main.rx":'import { go as f0 } from "./b.rx"\n'+body,"b.rx":'export { run as go } from "./a.rx"\n',
         "a.rx":'export { f0 as run } from "./lib.rx"\n',"lib.rx":lib}
      ].entries()) rows.push({file:[depth,mixed,swapped,order,actual,layout],files,bad})
    }
  }
}
const ds = r => r.diags.map(({code,line,msg})=>[code,line,msg])
const sigs = (r,fn) => Object.fromEntries([...r.sigs].map(([name,s])=>[name,fn(s)]))
const modules = compare(rows,10,({files})=>({files,entry:"main.rx"}),({file,files,bad},rust)=>{
  const ref = checkModules(loadModules("main.rx",f=>files[f]),false)
  const orig = previous(load("main.rx",f=>files[f]),false)
  assert.deepEqual(ds(ref),ds(orig),JSON.stringify(file))
  assert.deepEqual(ds(rust),ds(ref),JSON.stringify(file))
  assert.deepEqual(rust.diags.map(d=>d.code),bad?["MUTATION_IN_PLACE"]:[],JSON.stringify(file))
  assert.deepEqual(sigs(ref,printSignature),sigs(orig,print),JSON.stringify(file))
  assert.deepEqual(rust.sigs,sigs(ref,printSignature),JSON.stringify(file))
})
console.log(JSON.stringify({before:sha(before),after:sha(after),calls,modules},null,2))
