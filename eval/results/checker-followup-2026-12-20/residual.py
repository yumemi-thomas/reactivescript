"""Bounded probes of the exact fallback and source depth refusals."""
from pathlib import Path
import sys, json
from scale import writes, measure
w=Path(sys.argv[1])
for kind,degree,bound in [('typed',2,128),('list',2,128),('typed',3,85)]:
    for n in [bound,bound+1]:
        name=f'{kind}{degree}-{n}'
        p=w/(name+'.rx')
        assert p.read_text()==writes(n,kind,degree)
        print(json.dumps(dict(case=name,bin='base',**measure(w/'base',p))),flush=True)
for n in [6,9,12,15]:
    name=f'callback{n}'
    p=w/(name+'.rx')
    p.write_text(writes(n,'list',2).replace(' <button onClick={set0}>{v0}</button>', ''' source count := 0
 action bump() { count := count + 1 }
 action install() { v1 := () => bump }
 effect (count, v0) { if ($0 < 4) { $1[0]() } }
 <button onClick={install}>{count}</button>'''))
    for v in ['base','final']:
        print(json.dumps(dict(case=name,bin=v,**measure(w/v,p))),flush=True)
