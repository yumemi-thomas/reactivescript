"""Re-use both prior matrices. Measure semantic changes instead of requiring an old false negative."""
import sys
from pathlib import Path
w=Path(sys.argv[1])
d=Path(__file__).resolve().parent.parent/'checker-cycles-2026-12-20'
for name,src in [('cycles',d/'cycles.mjs'),('focused',w/'focused.mjs')]:
    s=src.read_text().replace('const stats={}', 'const stats={},changed=[]')
    s=s.replace('    assert.deepEqual(a,b,msg)','    assert(!b.panic && !b.error,msg)')
    s=s.replace('    assert.deepEqual(c,d,msg)','''    assert.deepEqual(b.diags.map(x=>[x.code,x.line,x.msg]),d.diags,msg)
    assert.deepEqual(b.sigs,d.sigs,msg)
    if(!isDeepStrictEqual(a,b)) {
      const {diags:_,sigs:__,...x}=a,{diags:___,sigs:____,...y}=b
      const sigs=Object.keys(a.sigs).filter(k=>a.sigs[k]!==b.sigs[k]).map(k=>[k,a.sigs[k].length,b.sigs[k]?.length])
      changed.push({id:row.id,group:row.group,sigs,diags:isDeepStrictEqual(c.diags,d.diags)?null:[c.diags,d.diags],other:!isDeepStrictEqual(x,y)})
    }''').replace('total:cases.length,stats','total:cases.length,stats,changed')
    (w/(name+'-compare.mjs')).write_text('import {isDeepStrictEqual} from "node:util"\n'+s)
s=(d.parent/'checker-followup-2026-12-20/targeted.mjs').read_text()
s=s[:s.index('const stats={}')] + (w/'cycles-compare.mjs').read_text().split('const stats={}')[1].replace(',changed=[]','const stats={},changed=[]',1).replace('cases.length','rows.length').replace('cases.slice','rows.slice')
(w/'targeted.mjs').write_text('import {isDeepStrictEqual} from "node:util"\n'+s)
s=(d/'package.mjs').read_text().replace('"../../../ref/disk.ts"',repr(str(Path('ref/disk.ts').resolve())))
s=s.replace('if(n===6) assert.deepEqual(...builds)','''if(n===6) {
      assert.deepEqual(builds[0].checks, builds[1].checks)
      builds[1].oldSignature = builds[0].signature
    }''')
(w/'installed.mjs').write_text(s)
