// Compute the exact answer for a single selected path by walking a finite
// word in a labelled graph. Cycles are ordinary edges, including repeats.
// For each accepted word there is a concrete execution: put the leaf and
// then run the setters on the path in reverse order.
import { execFileSync } from "node:child_process"
import { resolve } from "node:path"
import assert from "node:assert/strict"
const w = resolve(process.argv[2]), proto = process.argv[3] === "proto"
const dir = proto ? w + "/proto" : resolve("ref")
const { checkModules } = await import(dir + "/src/check.ts")
const { loadModules } = await import(dir + "/src/modules.ts")
const rows = []
for (const n of [1, 2, 4]) for (const d of [1, 2]) for (const rev of [false, true]) {
  const ids = Array.from({length:n}, (_,i)=>i)
  if (rev) ids.reverse()
  const edge = (i,k) => (i + 1 + k) % n
  const slots = Array.from({length:d}, (_,i)=>i)
  for (const length of [1, 2, 3, 5, 7, 14]) for (const safe of [false,true]) {
    const word = Array.from({length}, (_,j)=>j%d)
    const target = word.reduce(edge,0)
    // At and below the widened frontier any index can match. Use
    // a quiet leaf everywhere for the long negative control.
    const quiet = safe && length >= 7
    const index = safe && !quiet ? 1 : 0
    const put = 'action put() { v'+target+' := ['+(quiet?'quiet':'bump')+', quiet] }'
    const sets = ids.map(i=>'action set'+i+'() { v'+i+' := ['+slots.map(k=>'v'+edge(i,k)).join(', ')+'] }')
    const src = `export default component App() {
 source count := 0
 source other := 0
 action bump() { count := count + 1 }
 action quiet() { other := 1 }
 ${ids.map(i=>'source v'+i+': any := [0]').join('\n ')}
 ${(rev?[put,...sets]:[...sets,put]).join('\n ')}
 effect (count, v0) { if ($0 < 4) { $1${[...word,index].map(k=>'['+k+']').join('')}() } }
 <p>{count}</p>
}`
    rows.push({id:rows.length,entry:'main.rx',files:{'main.rx':src},n,d,rev,length,safe})
  }
}
const output = [], cli = (v,batch) => JSON.parse(execFileSync(w+'/'+v,['conform'],{input:JSON.stringify(batch), timeout:30000, maxBuffer:64<<20}))
for(let i=0;i<rows.length;i+=8) {
  const batch=rows.slice(i,i+8)
  const a=cli('base',batch), b=proto?null:cli('final',batch)
  for(const [j,row] of batch.entries()) {
    const ref=checkModules(loadModules(row.entry,p=>row.files[p]),false).diags.map(d=>[d.code,d.line])
    assert.deepEqual(ref,row.safe?[]:[['EFFECT_WRITES_OWN_SOURCE',4]],JSON.stringify(row))
    if(b) assert.deepEqual(b[j].diags.map(d=>[d.code,d.line]),ref)
    const {files,entry,...meta}=row
    output.push({...meta,base:a[j].diags.map(d=>[d.code,d.line]),after:ref})
  }
}
console.log(JSON.stringify(output))
