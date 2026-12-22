"""Keep each stopped sample. Retry only those rows once, with a 30s CPU-contention allowance."""
import json,sys
from pathlib import Path
from sweep import sweep, cases, measure
import scale_probe
w,o=map(Path,sys.argv[1:3])
from probes import run
scale_probe.run=lambda cmd,*_:run(cmd,30,512)
for name in sys.argv[3:]:
    file=o/(name+'.jsonl')
    rows=[json.loads(x) for x in file.read_text().splitlines()]
    if not any('stop' in row for row in rows): continue
    with open(o/'timeouts.jsonl','a') as log:
        for i,row in enumerate(rows):
            if 'stop' not in row: continue
            print(json.dumps(dict(suite=name,position=i,**row)),file=log,flush=True)
            k,n,d,v=(row[t] for t in ('case','n','d','version'))
            if name=='depth': src=dict(cases(n,d))[k]
            elif name=='reverse': src=(w/f'reverse-{k}-{n}-{d}.rx').read_text()
            else:
                a,b,c,src=list(sweep())[i//2]
                assert (k,n,d)==(a,b,c)
            p=w/f'retry-{k}-{n}-{d}.rx'
            p.write_text(src)
            rows[i]=dict(version=v,case=k,n=n,d=d,**measure(w,v,p))
            assert 'stop' not in rows[i],rows[i]
    file.write_text(''.join(json.dumps(x)+'\n' for x in rows))
