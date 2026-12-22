"""One process group per input, using the previous RSS and time watchdog."""
from pathlib import Path
import sys,json,re,hashlib
prior=Path(__file__).resolve().parent.parent/'checker-followup-2026-12-20'
sys.path.insert(0,str(prior))
from scale import writes, run

def source(n,degree,late=False):
    target=n-1 if late else 1
    return writes(n,'list',degree).replace(' <button onClick={set0}>{v0}</button>', f''' source count := 0
 action bump() {{ count := count + 1 }}
 action install() {{ v{target} := () => bump }}
 effect (count, v0) {{ if ($0 < 4) {{ $1[0]() }} }}
 <button onClick={{install}}>{{count}}</button>''')

def measure(w,version,path):
    ts=version.startswith('ref')
    cmd=['node',prior/'reference.mjs',w/'ref' if version=='refBase' else 'ref',path] if ts else [w/version,'check','--json',path]
    rc,out,err=run(['/usr/bin/time','-l',*cmd],12,512)
    if rc==124: return dict(stop=err.decode().strip())
    assert rc in (0,1) and out,(rc,err[:500])
    ds=json.loads(out) if ts else [[d['code'],d['line']] for d in json.loads(out)['diagnostics']]
    read=lambda label: float(re.search(rb'([0-9.]+)\s+'+label,err)[1])
    return dict(wall=read(b'real'),cpu=round(read(b'user')+read(b'sys'),2),rss=round(read(b'maximum resident')/2**20,2),
                instructions=int(read(b'instructions retired')),sha=hashlib.sha256(out).hexdigest()[:16],diagnostics=ds)
if __name__=='__main__':
    w=Path(sys.argv[1])
    for degree,late in [(2,False),(3,False),(2,True)]:
        for v in sys.argv[2:]:
            for n in [6,9,12,15,18,21,24,30,45,60]:
                if 'base' in v.lower() and n>21: break
                name=f'{"late" if late else "callback"}{degree}-{n}'
                p=w/(name+'.rx')
                p.write_text(source(n,degree,late))
                row=measure(w,v,p)
                print(json.dumps(dict(case=name,version=v,**row)),flush=True)
                if 'stop' in row: break
