#!/bin/bash
set -eu
P=eval/results/held-scc-2026-12-20
F=eval/results/checker-followup-2026-12-20
H=eval/results/held-fallback-2026-12-20
W=$1
O=$2
export PYTHONDONTWRITEBYTECODE=1
python3 "$H/focused.py" "$W"
python3 "$P/differential.py" "$W"
for x in cycles-compare focused-compare targeted; do
  python3 "$F/bounded.py" 950 2300 node --stack-size=8192 --import "./$F/file-io.mjs" "$W/$x.mjs" "$W" >"$O/${x%-compare}.json" &
  pids="$! ${pids:-}"
done
for pid in $pids; do wait "$pid"; done
