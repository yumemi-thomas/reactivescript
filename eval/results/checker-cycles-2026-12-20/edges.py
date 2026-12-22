"""Boundary, other action shapes, and deliberate fallbacks. One capped process per check."""
from pathlib import Path
from scale_probe import source,measure
import sys,json
w=Path(sys.argv[1])
def sample(name,src,versions):
    p=w/(name+'.rx')
    p.write_text(src)
    for v in versions:
        row=measure(w,v,p)
        print(json.dumps(dict(case=name,version=v,**row)),flush=True)

for kind in ['alias','field','inline','two','quiet','keeper','safe-keeper','early']:
    for n in [6,30]:
        s=source(n,3)
        s=s.replace(' action install()', ' source other := 0\n action quiet() { other := 1 }\n alias = bump\n action install()')
        if kind=='alias': s=s.replace('() => bump','alias')
        if kind=='field': s=s.replace('() => bump','[bump]').replace('$1[0]()','$1[0][0]()')
        if kind=='inline': s=s.replace('() => bump','quiet').replace('[v2, v3, v4]', '[v2, v3, v4, bump]').replace('$1[0]()','$1[0][3]()')
        if kind=='two': s=s.replace('() => bump','() => bump; v2 := quiet')
        if kind=='quiet': s=s.replace('() => bump','() => quiet')
        if kind.endswith('keeper'):
            s=s.replace(' action install()', ' source sink: any := []\n source open := true\n action keep(x: any) { sink := [x] }\n action install()').replace('() => bump','() => keep; v2 := quiet')
            s=s.replace(' effect (count, v0) { if ($0 < 4) { $1[0]() } }', ''' <div>{if open {
   source local := 0
   <button onClick={() => { v0[INDEX](() => local) }}>store</button>
 }}</div>'''.replace('INDEX','1' if kind=='safe-keeper' else '0'))
        if kind=='early':
            lines=s.splitlines()
            s='\n'.join(lines[:1]+list(reversed(lines[1:n+1]))+lines[2*n+1:-3]+list(reversed(lines[n+1:2*n+1]))+lines[-3:])+'\n'
        sample(kind+str(n),s,['base','refBase','final','refFinal'] if n==6 else ['final','refFinal'])
for n in [127,128,129]:
    sample('depth'+str(n),source(n,2),['final','refFinal'])
for kind,write in [('path','v1[0] := () => bump'),('dependent','v1 := prev => [prev, bump]'),('nested','v1 := () => () => bump')]:
    for n in [6,9,12]:
        s=source(n,2).replace('v1 := () => bump',write)
        if kind!='nested': s=s.replace('$1[0]()','$1[0][0]()')
        sample(kind+str(n),s,['base','final'])
