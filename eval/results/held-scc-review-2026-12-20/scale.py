"""Fresh process per observation. Use the same 12 s / 512 MiB guard as the previous SCC measurements."""
import json,sys
from pathlib import Path
here=Path(__file__).resolve().parent
sys.path.insert(0,str(here.parent/'held-fallback-2026-12-20'))
from probes import measure
w=Path(sys.argv[1])
def sample():
    for p in sorted((here/'inputs').glob('*.rx')):
        if p.stem not in ['lib','main']: yield p.stem,p.read_text()
    for n,k in [(30,1),(36,1),(40,1),(100,2),(120,3)]:
        for leaf in ('bump','quiet'):
            ids=range(n)
            lines=['export default component App() {',' source count := 0',' source other := 0',
              ' action bump() { count := count + 1 }',' action quiet() { other := other + 1 }',
              *[f' source v{i}: any := 0' for i in ids]]
            for i in ids:
                rhs=f'v{(i+1)%n}'
                if i<k: rhs=f'[{rhs}]'
                lines.append(f' action set{i}() {{ v{i} := {rhs} }}')
            lines.extend([f' action install() {{ v{n//2} := [{leaf}] }}',
              ' effect (count, v0) { if ($0 < 4) { $1'+'[0]'*(3 if k==1 else k+1)+'() } }',
              ' <button onClick={install}>{count}</button>','}'])
            yield f'ring-{n}-{k}-{leaf}','\n'.join(lines)+'\n'
for k,s in sample():
    p=w/f'scale-{k}.rx'
    p.write_text(s)
    for v in ('base','refBase','final','refFinal'):
        row=measure(w,v,p)
        print(json.dumps(dict(case=k,version=v,**row)),flush=True)
