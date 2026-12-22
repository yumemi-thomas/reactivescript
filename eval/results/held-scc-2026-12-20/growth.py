"""Measure safe refusal of unbounded result trees in isolated processes."""
import json,sys
from pathlib import Path
from sweep import measure
w=Path(sys.argv[1])
source=Path(__file__).with_name('growing.rx').read_text()
for k,rhs in [('branch','[() => v, () => v]'),('previous','[v]; v := p => [() => p, () => p]')]:
    p=w/(k+'.rx')
    p.write_text(source.replace('[() => v, () => v]',rhs))
    for v in ('final','refFinal'):
        row=measure(w,v,p)
        print(json.dumps(dict(case=k,version=v,**row)),flush=True)
        assert row['diagnostics']==[['ANALYSIS_TOO_DEEP',1]]
