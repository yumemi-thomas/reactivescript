from probes import *
w=Path(sys.argv[1])
def sample(k,n,s,versions):
    p=w/f'{k}{n}.rx'
    p.write_text(s)
    for v in versions:
        print(json.dumps(dict(case=k,n=n,version=v,**measure(w,v,p))),flush=True)
for k,write in [
 ('combined','v1 := prev => [prev, bump]; v2 := () => quiet'),
 ('many','v1 := prev => [prev, bump]; v2 := prev => [prev, quiet]'),
 ('subscript','v1 := prev => [prev[0], bump]'),
 ('path','v1[0] := () => bump; v1[1] := () => quiet'),
 ('result','v1 := () => () => bump; v2 := () => quiet'),
 ('frame','v1 := () => run'),
 ('unresolved','v1 := () => unknown'),
 ('three','v1 := prev => [prev, bump]; v2[1] := () => quiet; v3 := () => () => bump'),
 ('aliases','v1 := p => [p, alias]')]:
    for n in [6,12,18,30]:
        src=source(n,2).replace(' action install()', ''' source other := 0
 action quiet() { other := 1 }
 alias = bump
 action run() { bump() }
 action install()''').replace('v1 := () => bump',write)
        if k=='path':src=src.replace('$1[0]()','$1[0][0]()')
        if k=='result':src=src.replace('$1[0]()','$1[0]()()')
        sample(k,n,src,['base','refBase','final','refFinal'] if n==6 else ['final','refFinal'])
