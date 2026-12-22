"""Cold checks under the previous studies' per-process watchdog."""
import sys, json
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent.parent/'held-fallback-2026-12-20'))
from probes import cases, measure

def sweep():
    for d,ns in [(3,range(11,15)),(2,range(15,20)),(0,[8,9])]:
        for n in ns:
            for k,s in cases(n,d or n-1):
                if k not in ('mixed','parameter'): continue
                for safe in (False,True):
                    t=s.replace(' source count := 0',' source count := 0\n source other := 0')
                    if safe: t=t.replace('count := count + 1','other := other + 1')
                    yield k+('-safe' if safe else ''),n,d or n-1,t
    for n in (8,9,18,60):
        s=dict(cases(n,3))['prev'].replace(' source count := 0',' source count := 0\n source other := 0\n action quiet() { other := other + 1 }')
        yield 'two',n,3,s.replace('[prev, bump]','[prev, bump]; v1 := prev => [quiet, prev]').replace('$1[0]()','$1[0][0]()')
    for n in (6,12,30,60):
        for d in (2,3):
            for k,s in cases(n,d):
                if k in ('prev','path','nested','mixed','parameter'): yield k,n,d,s

if __name__=='__main__':
    w=Path(sys.argv[1])
    for k,n,d,s in sweep():
        p=w/f'{k}-{n}-{d}.rx'
        p.write_text(s)
        for v in sys.argv[2:]:
            if 'base' in v.lower() and k=='two' and n>9: continue
            if 'base' in v.lower() and n in (6,12,30,60) and k!='two' and not (d==3 and n==12 and k.startswith(('mixed','parameter'))): continue
            print(json.dumps(dict(version=v,case=k,n=n,d=d,**measure(w,v,p))),flush=True)
