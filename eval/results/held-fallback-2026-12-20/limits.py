from probes import *
w=Path(sys.argv[1])
def check(k,n,d,s,versions):
    p=w/f'bound-{k}-{n}-{d}.rx'
    p.write_text(s)
    for v in versions:
        try: row=measure(w,v,p)
        except AssertionError as e: row={'error':str(e)[:450]}
        print(json.dumps(dict(case=k,n=n,d=d,version=v,**row)),flush=True)
for n in [125,126,127,128,129]:
    for k,s in cases(n,2):
        if k in ['prev','nested','path','control']:
            check(k,n,2,s,['final','refFinal'])
for d,ns in [(2,range(13,18)),(3,range(10,14))]:
    for n in ns:
        for k,s in cases(n,d):
            if k not in ['mixed','parameter']: continue
            for safe in [False,True]:
                if safe: s=s.replace(' source count := 0',' source count := 0\n source other := 0').replace('count := count + 1','other := other + 1')
                vs=['base','final','refFinal'] if n<=15 and d==2 or n<=12 and d==3 else ['final','refFinal']
                check(k+('-safe' if safe else ''),n,d,s,vs)
