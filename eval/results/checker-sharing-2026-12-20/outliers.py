"""Additional same-path trials of noisy or material changes from installed runs."""
from pathlib import Path
import sys, re, json
sys.path.insert(0, "eval/results/recursive-shared-list-2026-12-20")
from measure import run
w = Path(sys.argv[1]).resolve()
for file in ["solid-primitives/src/upload", "solid-primitives/src/floating", "ui-sdk/src/toast",
             "kobalte/src/selection", "solid-primitives/src/sortable"]:
    args=["check","--json",Path("ports",file+".rx").resolve()]
    data={"file":file, "base":[], "final":[]}
    expected=None
    for i in range(41):
        for v in (["base","final"] if i%2 else ["final","base"]):
            result, log = run(["/usr/bin/time","-l",w/v,*args])
            if expected is not None: assert result == expected
            expected=result
            data[v].append([int(re.search(r"(\d+)\s+"+key,log)[1]) for key in ["instructions retired","maximum resident set size"]])
    data["codes"] = [d["code"] for d in json.loads(expected[1])["diagnostics"]]
    for v in ["base","final"]:
        result,log=run([w/(v+"Count"),*args])
        assert result==expected
        data[v+"Count"]=[json.loads(l[7:]) for l in log.splitlines() if l.startswith("counts ")]
    print(json.dumps(data),flush=True)
