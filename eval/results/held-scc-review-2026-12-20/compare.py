"""Give each side its own installed package contents, with the same host paths."""
from pathlib import Path
import sys
src=Path(sys.argv[1])/'equivalence.mjs'
here=Path(__file__).resolve().parent
s=src.read_text()
s='import { inputs } from '+repr(str(here/'installed-inputs.mjs'))+'\nlet prior\n'+s
s=s.replace('      input, maxBuffer:', '      input: prior && binary===before ? JSON.stringify(part.map(prepare).map(prior.map)) : input, maxBuffer:')
s=s.replace('  console.log(JSON.stringify({','  prior=inputs(before)\n  try { console.log(JSON.stringify({')
s=s.replace('  }, null, 2))','  }, null, 2)) } finally { prior.close() }')
s=s.replace('changed.push([row.file ?? [row.group, row.example, row.layout], keys])','''const changedSigs=Object.keys(old.sigs??{}).filter(k=>next.sigs?.[k]!==old.sigs[k]).map(k=>{
        const a=old.sigs[k], b=next.sigs?.[k]??""
        let i=0
        while(i<a.length && a[i]===b[i]) i++
        const start=Math.max(i-12,0)
        return [k.replace(root+"/",""),a.length,b.length,a.slice(start,i+60),b.slice(start,i+60)]
      })
      changed.push([row.file ?? [row.group, row.example, row.layout], keys, changedSigs])''')
src.write_text(s)
