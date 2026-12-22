"""Follow up every remaining median absolute delta of at least 3% on an identical checkout path."""
from pathlib import Path
from statistics import median
from scale_probe import run
import re, json, sys
w=Path(sys.argv[1])
for name,samples in json.loads(Path(sys.argv[2]).read_text()).items():
    def ratio(i):
        return median(r[i] for r in samples['final']) / median(r[i] for r in samples['base'])
    if all(abs(ratio(i)-1)<.03 for i in range(2)): continue
    expected=None
    data={'file':name,'base':[],'final':[]}
    for j in range(41):
        for v in (['final','base'] if j%2 else ['base','final']):
            rc,out,err=run(['/usr/bin/time','-l',w/v,'check','--json',Path(name).resolve()],10,650)
            assert rc in (0,1) and (expected is None or (rc,out)==expected)
            expected=rc,out
            data[v].append([int(re.search(rb'(\d+)\s+'+key,err)[1]) for key in [b'instructions retired',b'maximum resident']])
    data['codes']=[d['code'] for d in json.loads(expected[1])['diagnostics']]
    print(json.dumps(data),flush=True)
