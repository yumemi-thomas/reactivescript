"""Reorder each declaration block and move the installer ahead of all edges."""
import sys,json
from pathlib import Path
from sweep import sweep, measure
w=Path(sys.argv[1])
for k,n,d,s in list(sweep())[:44]:
    rows=s.splitlines()
    # Retain count and bump above the installer. Keep the same vertices
    # and order of operands in each setter, reversing the DFS roots.
    lines = rows[:1] + rows[n:0:-1] + rows[1+2*n:-3] + rows[2*n:n:-1] + rows[-3:]
    assert 'install(' in lines[n+4] and 'action set0()' in lines[-4]
    p=w/f'reverse-{k}-{n}-{d}.rx'
    p.write_text('\n'.join(lines))
    for v in ('final','refFinal'):
        print(json.dumps(dict(version=v,case=k,n=n,d=d,**measure(w,v,p))),flush=True)
