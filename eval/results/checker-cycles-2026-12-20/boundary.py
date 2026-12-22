"""Also check the last fitting sizes and the baseline's immediate first-path refusals."""
from scale_probe import measure,source
from pathlib import Path
import json,sys
w=Path(sys.argv[1])
for n in (128,129,125,126):
    p=w/f'depth{n}.rx'
    p.write_text(source(n,2))
    for v in (['base','refBase'] if n>=128 else ['final','refFinal']):
        print(json.dumps(dict(case=p.stem,version=v,**measure(w,v,p))),flush=True)
