"""Old binaries can take the immediate first-path cuts without enumerating the tree."""
from probes import *
w=Path(sys.argv[1])
for n in (128,129):
    for k,s in cases(n,2):
        if k not in ['prev','nested','path','control']:continue
        p=w/f'bound-{k}-{n}-2.rx'
        p.write_text(s)
        for v in ['base','refBase']:
            print(json.dumps(dict(case=k,n=n,d=2,version=v,**measure(w,v,p))),flush=True)
