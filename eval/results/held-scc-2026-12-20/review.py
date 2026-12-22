"""Exact review inputs, each in fresh processes."""
from pathlib import Path
import sys,json
here=Path(__file__).resolve().parent
sys.path.insert(0,str(here.parent/'held-fallback-2026-12-20'))
from probes import measure,run
import scale_probe
# A longer watchdog only for recording the old slow terminal proofs.
w=Path(sys.argv[1])
for n in (8,9):
    for v in ('base','final','refFinal'):
        scale_probe.run=lambda cmd,*_:run(cmd,55 if v=='base' else 12,600)
        print(json.dumps(dict(n=n,version=v,**measure(w,v,here/f'two-updaters-{n}x3.rx'))),flush=True)
