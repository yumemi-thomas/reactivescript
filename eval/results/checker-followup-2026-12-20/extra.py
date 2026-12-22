"""Additional capped before/after runs. Use after scale.py."""
import sys, re, json, os
from pathlib import Path
from scale import writes, run
w=Path(sys.argv[1])
e=Path(__file__).resolve().parent
def sample(name,version,seconds=12):
    p=w/(name+'.rx')
    cmd=[w/version,'check','--json',p] if version in ('base','final') else ['node',e/'reference.mjs',w/'ref' if version=='refBase' else 'ref',p]
    rc,out,err=run(['/usr/bin/time','-l',*cmd],seconds,850)
    info={'case':name,'version':version}
    if rc==124:
        info.update(stop=err.decode().strip())
    else:
        assert rc in (0,1) and out,(rc,err[-500:])
        diagnostics=json.loads(out)
        if isinstance(diagnostics,dict):
            diagnostics=[[d['code'],d['line']] for d in diagnostics['diagnostics']]
        read=lambda label: float(re.search(rb'([0-9.]+)\s+'+label,err)[1])
        info.update(wall=read(b'real'),cpu=round(read(b'user')+read(b'sys'),2),rss=round(read(b'maximum resident')/2**20,2),
                    instructions=int(read(b'instructions retired')), diagnostics=diagnostics)
    print(json.dumps(info),flush=True)
for n in [22,24]:
    for v in ['base','final']: sample(f'fan{n}',v,55)
for name in ['indirect7','indirect9','fan2','fan21','typed2-12','list2-12','plain3-12','fn2-12']:
    for v in ['refBase','refFinal']: sample(name,v)
for name in ['indirect11','indirect12','indirect13','fan22','fan24','fan32','typed2-30','typed3-60','plain2-60','list2-60','fn3-60']:
    sample(name,'refFinal')
for kind,degree,bound in [('typed',2,128),('list',2,128),('typed',3,85)]:
    for n in [bound-1,bound,bound+1]:
        name=f'{kind}{degree}-{n}'
        (w/(name+'.rx')).write_text(writes(n,kind,degree))
        for version in ['final','refFinal']: sample(name,version)
