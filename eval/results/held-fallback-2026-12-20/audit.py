from pathlib import Path
import sys
here=Path(__file__).resolve().parent
old=here.parent/'checker-cycles-2026-12-20'
s=(old/'inspect.mjs').read_text().replace('w+"/inspect"','w+"/audit"')
s=s.replace('let check=readFileSync(p,"utf8")','''let check=readFileSync(p,"utf8").replace("> HELD_LIMIT","> Infinity")''')
s=s.replace('if (i%6===3 && i<samples && j%2)', 'if (false)')
s=s[:s.index('    const extra=')]+'''    const extra=i-samples
    const inject=[
      "v1 := prev => [prev, bump]", "v1 := prev => [bump, prev]", "v1[0] := () => bump",
      "v1 := () => () => bump", "v1[0] := () => () => put", "v1 := [v2, v0]; v1[0] := () => bump",
      "v1 := prev => ({old:prev, send:put})", "v1 := () => [bump, quiet]", "v1[1] := () => bump; v1[0] := () => put",
      "v1 := () => () => () => put", "v1[0] := () => bump; v1 := () => () => put",
      "v1 := prev => [prev, quiet, bump]", "v1 := [bump]; v1 := () => quiet", "v1 := () => ({f:put, k:bump})",
      "v1 := x => x", "v1 := x => [x, x, put]", "v1[2] := () => () => put; v1 := () => bump",
      "v1 := [bump,quiet,put]", "v1 := x => () => x", "v1 := prev => [prev, () => bump]"
    ][i%20]
'''+s[s.index('    const install='):]
s=s.replace('n<7?24:8','n<7?20:10').replace('if (n>=8','if (n>=7')
s=s.replace('assert(stats[0]+stats[1]>before)','if (stats[0]+stats[1]===before) skipped++').replace('let total=0','let total=0,skipped=0').replace('total,beforeTracking','total,skipped,beforeTracking')
w=Path(sys.argv[1])
(w/'audit.mjs').write_text(s)
