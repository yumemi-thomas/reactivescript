"""From the checkout root, using the earlier process-group watchdog."""
import sys,json
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent.parent/'checker-cycles-2026-12-20'))
from scale_probe import source,measure,run
def cases(n,d):
    for family,write,call in [
      ('prev','v1 := prev => [prev, bump]','$1[0]()'),
      ('path','v1[0] := () => bump','$1[0][0]()'),
      ('nested','v1 := () => () => bump','$1[0]()()'),
      ('mixed','v1[0] := () => bump; v2 := () => () => bump','$1[0][0]()'),
      ('overlap','v1 := [v3, v4]; v1[0] := () => bump','$1[0][0]()'),
      ('parameter','v1 := () => cb','$1[0]()'),
      ('control','v1 := () => bump','$1[0]()')]:
        s=source(n,d).replace('v1 := () => bump',write).replace('$1[0]()',call)
        if family=='parameter': s=s.replace('install()', 'install(cb: any)').replace('={install}', '={() => { install(bump) }}')
        yield family,s
if __name__=='__main__':
    w=Path(sys.argv[1])
    for v in sys.argv[2:]:
        for d in [2,3]:
            for n in ([6,9,12] if 'base' in v.lower() and d==2 and v=='base' else [6,9] if 'base' in v.lower() else [6,9,12,18,30,60]):
                for k,s in cases(n,d):
                    p=w/f'{k}-{n}-{d}.rx'
                    p.write_text(s)
                    row=measure(w,v,p)
                    print(json.dumps(dict(version=v,case=k,n=n,d=d,**row)),flush=True)
