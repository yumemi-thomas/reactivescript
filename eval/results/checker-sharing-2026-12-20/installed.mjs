// Compare source and an installed package built from the same files, including
// a native barrel. The package and its consumer live in a disposable directory.
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { resolve, join } from "node:path"
import { tmpdir } from "node:os"
import { execFileSync, spawnSync } from "node:child_process"
import assert from "node:assert/strict"
import { readDisk } from "../../../ref/disk.ts"
import { loadModules } from "../../../ref/src/modules.ts"
import { checkModules } from "../../../ref/src/check.ts"
const w = resolve(process.argv[2])
const types = `type Pair<T> = { left: T, right: T }
type Slot = { read?: (() => View) | View }
type Left = Slot
type Right = Slot
export type Props = Left & Right
export type Row = Pair<number>
`
const lib = types + `source kept: any := []
fn box(x: any) => ({ value: x })
export action store(x: any, y: any) { kept := [box(x), box(y)] }
export fn make() {
  source hits := 1
  action inc() { hits := hits + 1 }
  { hits, inc }
}
`
const barrel = 'export { store as save, make } from "./core.rx"\nexport type { Props, Row } from "./core.rx"\n'
const dir = realpathSync(mkdtempSync(join(tmpdir(),"rx-sharing-")))
const results = []
try {
  for(const version of ["base","final"]) {
    const compiler=join(w,version)
    const root=join(dir,version), mods=join(root,"node_modules"), pkg=join(mods,"@acme/forms")
    mkdirSync(join(pkg,"src"),{recursive:true})
    for (const name of ["solid-js","@solidjs","seroval","seroval-plugins","tsrs"])
      symlinkSync(resolve(name==="tsrs"?"ref":"runtime","node_modules",name),join(mods,name))
    writeFileSync(join(pkg,"package.json"),readFileSync("examples/packages/forms/package.json"))
    writeFileSync(join(pkg,"src/core.rx"),lib)
    writeFileSync(join(pkg,"src/index.rx"),barrel)
    execFileSync(compiler,["build","--lib"],{cwd:pkg,env:{...process.env,RXC:compiler,RX_BUILD_JOBS:"2"}})
    const entry=join(root,"main.rx")
    const summary={signatures:["core","index"].map(n=>readFileSync(join(pkg,"dist",n+".d.rx"),"utf8")),cases:[]}
    for(const [statement,unsafe] of [["save(() => 0, () => 1)",false],["save(() => 0, () => n)",true],
      ["let alias = save; alias(() => n, () => 1)",true],["held := [a.hits, b.hits]",false],
      ["held := [a.hits, b.inc]",true],["own := [a, b]",false]]) {
      for (const from of ["./node_modules/@acme/forms/src/index.rx","@acme/forms"]) {
        writeFileSync(entry,`import { save, make } from "${from}"
import type { Row, Props } from "${from}"
export type ViewProps = Props
export default component App() {
  source open := true
  source held: any := []
  <div>{if open {
    source n := 1
    source own: any := []
    a = make()
    b = make()
    <button onClick={() => { ${statement} }}>send</button>
  }}</div>
}
`)
        const r=spawnSync(compiler,["check","--json",entry],{cwd:root,encoding:"utf8"})
        const rust=JSON.parse(r.stdout).diagnostics.map(d=>[d.code,d.line,d.message])
        const ts=checkModules(loadModules(entry,readDisk),false).diags.map(d=>[d.code,d.line,d.msg])
        assert.deepEqual(rust,ts,statement)
        assert.deepEqual([...new Set(ts.map(d=>d[0]))],unsafe?["REGION_ESCAPE"]:[],statement)
        assert.equal(r.status,Number(unsafe))
        if(from.startsWith("@")) assert.deepEqual(ts,summary.cases.at(-1).ts,statement)
        summary.cases.push({statement,from,ts})
      }
    }
    results.push(summary)
  }
  assert.deepEqual(results[0],results[1])
  console.log(JSON.stringify(results[1],null,2))
} finally { rmSync(dir,{recursive:true,force:true}) }
