// Exercise both directions across an installed signature. The producer
// and each client use independent source cycles.
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { resolve, join } from "node:path"
import { tmpdir } from "node:os"
import { execFileSync, spawnSync } from "node:child_process"
import { readDisk } from "../../../ref/disk.ts"
const w = resolve(process.argv[2])
const dir=realpathSync(mkdtempSync(join(tmpdir(),"rx-held-package-")))
function ring(n) {
  const ids=Array.from({length:n},(_,i)=>i)
  return ids.map(i=>`source v${i}: any := 0`).join("\n")+"\n"+
    ids.map(i=>`action set${i}() { v${i} := [v${(i+1)%n}, v${(i+2)%n}] }`).reverse().join("\n")
}
const lib=n=>`export source count := 0
source kept: any := []
export action increment() { count := count + 1 }
export action store(cb: any) { kept := [cb] }
${ring(n)}
export action install() { v1 := () => increment; v2 := () => store }
export fn read(): any => v0
`
const barrel='export { count, increment as bump, store as save, read as get, install } from "./core.rx"\n'
const cases=[]
try {
  for(const n of [6,18]) {
    const builds=[]
    for(const version of n===6?["base","final"]:["final"]) {
      const ref=version==="base"?w+"/ref":resolve("ref")
      const {checkModules}=await import(ref+"/src/check.ts")
      const {loadModules}=await import(ref+"/src/modules.ts")
      const compiler=join(w,version)
      const root=join(dir,version+n),mods=join(root,"node_modules"),pkg=join(mods,"@acme/forms")
      mkdirSync(join(pkg,"src"),{recursive:true})
      for (const name of ["solid-js","@solidjs","seroval","seroval-plugins","tsrs"])
        symlinkSync(resolve(name==="tsrs"?"ref":"runtime","node_modules",name),join(mods,name))
      writeFileSync(join(pkg,"package.json"),readFileSync("examples/packages/forms/package.json"))
      writeFileSync(join(pkg,"src/core.rx"),lib(n))
      writeFileSync(join(pkg,"src/index.rx"),barrel)
      execFileSync(compiler,["build","--lib"],{cwd:pkg,env:{...process.env,RXC:compiler,RX_BUILD_JOBS:"2"},timeout:60000})
      const entry=join(root,"main.rx")
      const hash=createHash("sha256")
      for(const file of ["core","index"]) hash.update(readFileSync(join(pkg,"dist",file+".d.rx")))
      const summary={n,signature:hash.digest("hex"),checks:[]}
      for(const client of [false,true]) for(const keeper of [false,true]) for(const unsafe of [false,true]) {
        const diags=[]
        for (const from of ["./node_modules/@acme/forms/src/index.rx","@acme/forms"]) {
          const value=client?"v0":"get()"
          const setup=client?ring(n)+"\naction load() { v1 := () => bump; v2 := () => save }":""
          const body=keeper?`source open := true
<div>{if open {
  source local := 1
  <button onClick={() => { ${value}[${unsafe?1:0}](() => local) }}>keep</button>
}}</div>`:`source other := 0
effect (${unsafe?"count":"other"}, ${value}) { if ($0 < 4) { $1[0]() } }`
          writeFileSync(entry,`import { count, bump, save, get, install } from "${from}"
export default component App() {
${setup}
${body}
<button onClick={${client?"load":"install"}}>install</button>
}
`)
          const r=spawnSync(compiler,["check","--json",entry],{cwd:root,encoding:"utf8",timeout:30000})
          const rust=JSON.parse(r.stdout).diagnostics.map(d=>[d.code,d.line,d.message])
          const ts=checkModules(loadModules(entry,readDisk),false).diags.map(d=>[d.code,d.line,d.msg])
          assert.deepEqual(rust,ts,JSON.stringify({n,client,keeper,unsafe,from}))
          assert.deepEqual(ts.map(d=>d[0]),unsafe?[keeper?"REGION_ESCAPE":"EFFECT_WRITES_OWN_SOURCE"]:[],JSON.stringify({n,client,keeper,unsafe,from,ts}))
          assert.equal(r.status,Number(unsafe))
          diags.push(ts)
        }
        assert.deepEqual(...diags)
        summary.checks.push({client,keeper,unsafe,diagnostics:diags[0]})
      }
      builds.push(summary)
    }
    if(n===6) assert.deepEqual(...builds)
    cases.push(builds.at(-1))
  }
  console.log(JSON.stringify(cases,null,2))
} finally { rmSync(dir,{recursive:true,force:true}) }
