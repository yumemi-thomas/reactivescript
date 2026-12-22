// Follow up every >=3% change in either direction, on the same installed inputs.
import { join, resolve } from "node:path"
import { tmpdir } from "node:os"
import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import assert from "node:assert/strict"
import { prepare } from "../app-work-2026-12-19/boundaries/staging.mjs"
const cost=JSON.parse(gunzipSync(readFileSync(process.argv[3])))
const samples={}
const selected=cost.rows.filter(r=>["instructions","peakBytes"].some(k=>Math.abs(r.after[k]/r.before[k]-1)>=0.03))
const tmp=realpathSync(mkdtempSync(join(tmpdir(),"rx-repeat-")))
const builds=["base","final"].map((label,i)=>({label,dir:join(tmp,String(i)),compiler:resolve(process.argv[2],label)}))
try {
  for(const b of builds) prepare(b)
  for(const {file,before} of selected) {
    const entry=samples[file]={base:[],final:[]}
    for(let j=0;j<11;j++) for(const b of j%2 ? builds.toReversed() : builds) {
      const {stdout,stderr,status}=spawnSync("/usr/bin/time",["-l",b.compiler,"check","--json",file],{
        cwd:b.dir,env:{...process.env,RXC:b.compiler,RX_GENERATE:"1"},encoding:"utf8",timeout:90000,maxBuffer:64<<20})
      assert([0,1].includes(status))
      const output=stdout.replaceAll(b.dir,"<root>")
      assert.equal(createHash("sha256").update(output).digest("hex"),before.output,file)
      entry[b.label].push([Number(/(\d+)\s+instructions retired/.exec(stderr)[1]),Number(/(\d+)\s+maximum resident set size/.exec(stderr)[1])])
    }
  }
  console.log(JSON.stringify(samples))
} finally { rmSync(tmp,{recursive:true,force:true}) }
