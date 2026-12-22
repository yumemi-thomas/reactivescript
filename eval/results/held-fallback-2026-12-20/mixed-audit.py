"""Audit optimized subreads of partially open graphs with several different injection sites."""
from pathlib import Path
import sys
w=Path(sys.argv[1])
s=(w/'audit.mjs').read_text().replace('w+"/audit"', 'w+"/mixed-audit"').replace('[3,4,5,6,7,8,9]', '[4,5,6,7]').replace('n<7?20:10','n<7?14:6')
a=s.index('    const inject=');b=s.index('    const install=',a)
s=s[:a]+'''    const inject=[
      "v1 := prev => [prev, bump]; v2 := quiet",
      "v1 := () => () => put; v3[0] := () => bump",
      "v1[0] := () => bump; v2 := () => () => quiet",
      "v1 := x => [x, quiet]; v2 := y => [y, put]",
      "v1 := p => [p, alias]; v2[0] := () => () => put",
      "v1 := p => [p, v2]; v3 := () => [put, quiet]",
      "v1 := () => ({q:quiet,k:bump}); v2 := () => [v1, v3]",
      "v1 := p => [p, bump]; v2[0] := () => quiet; v3 := () => put",
      "v1 := () => () => bump; v2 := [v1, v0, quiet]",
      "v1 := x => ({k:x, run:put}); v3[0] := () => bump",
      "v1 := [v3, v2]; v2 := q => [q, bump]",
      "v1 := () => () => bump; v2 := () => () => quiet",
      "v1 := x => [x, put]; v2 := [bump]; v3 := () => quiet",
      "v1 := p => [p, quiet]; v2 := () => put; v3 := () => () => bump",
      "v1 := [v2,v0]; v1[0] := () => bump; v3 := () => quiet",
      "v1 := () => [bump, quiet]; v2 := () => () => put"
    ][i]
'''+s[b:]
s=s.replace('let seed=478', 'const base=await import(w+"/ref/src/check.ts"), modules=await import(w+"/ref/src/modules.ts"); let seed=478')
s=s.replace('assert(result.diags.every(d=>d.code==="EFFECT_WRITES_OWN_SOURCE"))', 'assert.deepEqual(result.diags,base.checkModules(modules.loadModules("main.rx",p=>p==="main.rx"?src:undefined),false).diags)')
s=s.replace('assert(stats[2])','assert(stats[0] && stats[1])')
(w/'mixed-audit.mjs').write_text(s)
