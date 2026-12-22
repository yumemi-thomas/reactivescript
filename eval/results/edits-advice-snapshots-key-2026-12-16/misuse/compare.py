# every row of two misuse runs: python3 compare.py <before results.json> <now results.json>
import json, sys
a, b = (json.load(open(p)) for p in sys.argv[1:3])
def key(m):
    return {"rx": sorted(m.get("rxCodes") or []), "ts": sorted(m.get("tsCodes") or []), "projected": sorted(m.get("projCodes") or []), "caught": [m.get("rxCaught"), m.get("tsCaught")], "run": (m.get("runtime") or {}).get("outcome")}
rows = differ = advised = 0
for app in a["apps"]:
    for kind in ("cases", "controls"):
        new = {c["id"]: c for c in b["apps"][app][kind]}
        for c in a["apps"][app][kind]:
            for mode, m in c["modes"].items():
                rows += 1; n = new[c["id"]]["modes"].get(mode) or {}; x, y = key(m), key(n)
                if x != y: differ += 1; print(app, mode, c["id"], {k: (x[k], y[k]) for k in x if x[k] != y[k]})
                if json.dumps(m.get("advice")) != json.dumps(n.get("advice")): advised += 1; print("  advice", app, mode, c["id"], json.dumps(m.get("advice"))[:120], "->", json.dumps(n.get("advice"))[:160])
print(rows, "rows;", differ, "differ in diagnostics or outcome;", advised, "in advice")
