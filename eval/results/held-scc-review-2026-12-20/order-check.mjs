import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { execFileSync } from "node:child_process"
import { resolve, relative } from "node:path"
import { basis, collect, root } from "../app-work-2026-12-19/boundaries/projects.mjs"
import { checkModules } from "../../../ref/src/check.ts"
import { loadModules } from "../../../ref/src/modules.ts"
import { printSignature } from "../../../ref/src/signature.ts"
import { readDisk } from "../../../ref/disk.ts"
const [w,o]=process.argv.slice(2)
for(const [file,keys,delta] of JSON.parse(readFileSync(resolve(o,"equivalence.json"))).modules.changed) {
  const input=collect(basis.files.find(row=>row.file===file))
  const native=JSON.parse(execFileSync(resolve(w,"final"),["conform"],{input:JSON.stringify([input]),maxBuffer:1<<26}))[0]
  const ts=checkModules(loadModules(input.entry,readDisk),false)
  assert.deepEqual(keys,["sigs"])
  for(const [name,before,after] of delta) {
    const f=resolve(root,name)
    assert.equal(before,after)
    const sig=printSignature(ts.sigs.get(f))
    const previous=JSON.parse(execFileSync(resolve(w,"base"),["conform"],{input:JSON.stringify([input]),maxBuffer:1<<26}))[0]
    const v11=await import(resolve(w,"ref/src/signature.ts"))
    const checker=await import(resolve(w,"ref/src/check.ts"))
    const loader=await import(resolve(w,"ref/src/modules.ts"))
    const old=checker.checkModules(loader.loadModules(input.entry,readDisk),false)
    const prior=v11.printSignature(old.sigs.get(f))
    const normalize=s=>s.replace("rx-signature=11","rx-signature=12")
    const compare=(rust,ts)=>({rust:rust.length,ts:ts.length,equal:rust===ts})
    const was=compare(previous.sigs[f],prior), now=compare(native.sigs[f],sig)
    assert.deepEqual(was,now)
    for(const [a,b] of [[previous.sigs[f],native.sigs[f]],[prior,sig]]) {
      // A size and token inventory check. The separate body-order
      // tests are what verify ordering and multiplicity of operations.
      const tokens=s=>normalize(s).match(/"(?:\\.|[^"\\])*"|[A-Za-z0-9_]+|[^\s]/g).sort()
      assert.deepEqual(tokens(a),tokens(b))
    }
    console.log(JSON.stringify({file,module:relative(root,f),was,now}))
  }
}
