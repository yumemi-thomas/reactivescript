import sys, json, re, hashlib, os
from pathlib import Path
from bounded import run
sys.path.insert(0, 'eval/results/recursive-shared-list-2026-12-20')
from measure import ring

def dense(n):
    s=ring(n)
    for i in range(n):
        c=f'f{(i+1)%n}(n - 1, xs)'
        s=s.replace(c+' + '+c,c+f' + [f{(i+1)%n}][0](n - 1, xs)')
    return s
def writes(n, kind, degree):
    ty = {'plain':'', 'list':': any'}.get(kind, ': number')
    s = 'fn make() {\n' if kind=='fn' else 'export default component App() {\n'
    for i in range(n): s+=f' source v{i}{ty} := 0\n'
    for i in range(n):
        xs = [f'v{(i+j+1)%n}' for j in range(degree)]
        v = '['+', '.join(xs)+']' if kind=='list' else ' + '.join(xs)
        s+=f' action set{i}() {{ v{i} := {v} }}\n'
    if kind=='fn': return s+' {v0, set0}\n}\nexport app = make()\n'
    return s+' <button onClick={set0}>{v0}</button>\n}\n'
def fan(K, n=4):
    s = 'type Q = { push: (x: number) => number }\n'
    s += 'fn target(k: (a: Q, b: Q) => number, a: Q, b: Q): number => k(a, a)\n'
    for r in range(K):
        for i in range(n):
            call = f'r{r}f{(i+1)%n}(n - 1, k, a, b)'
            base = 'target(k, a, b)' if i + 1 == n else '0'
            s += f'fn r{r}f{i}(n: number, k: (a: Q, b: Q) => number, a: Q, b: Q): number => n <= 0 ? {base} : {call} + {call}\n'
    s += 'fn change(a: Q, b): number => a.push(1)\nexport default component App() {\n source rows := [1,2]\n source result := 0\n'
    for r in range(K):
        s += f' <button onClick={{() => {{ result := r{r}f0(3, change, rows, [...rows]) }}}}>{{result}}</button>\n'
    s += '}\n'
    return s
def measure(bin,path):
    rc,out,err=run(['/usr/bin/time','-l',bin,'check','--json',path],8,512)
    if rc==124: return {'stop':err.decode().strip()}
    assert rc in (0,1), (rc,err[:300])
    ds=json.loads(out)['diagnostics']
    read=lambda label: float(re.search(rb'([0-9.]+)\s+'+label,err)[1])
    return dict(wall=read(b'real'),cpu=read(b'user')+read(b'sys'),rss=round(read(b'maximum resident')/2**20,2),
                instructions=int(read(b'instructions retired')),sha=hashlib.sha256(out).hexdigest()[:16],
                diagnostics=[[d['code'],d.get('line')] for d in ds])
if __name__=='__main__':
    w=Path(sys.argv[1])
    cases={f'indirect{n}':dense(n) for n in [7,9,10,11,12,13,16]}
    for n in [2,21,22,24,32]: cases[f'fan{n}']=fan(n)
    for kind in ['typed','plain','fn','list']:
        for degree in [2,3]:
            for n in [12,18,21,30,60]:
                cases[f'{kind}{degree}-{n}']=writes(n,kind,degree)
    for name,src in cases.items():
        if not re.search(os.environ.get('MATCH',''),name): continue
        path=w/(name+'.rx')
        path.write_text(src)
        for v in sys.argv[2:]:
            if v=='base' and name not in ['indirect7','indirect9','indirect10','indirect11','indirect12','indirect13','fan2','fan21','fan22','fan24','typed2-21'] and not name.endswith(('-12','2-18')): continue
            print(json.dumps(dict(case=name,bin=v,**measure(w/v,path))),flush=True)
