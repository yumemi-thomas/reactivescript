#!/bin/bash
set -euo pipefail
W=$1
O=$2
F=eval/results/checker-followup-2026-12-20
P=eval/results/checker-sharing-2026-12-20
B=eval/results/app-work-2026-12-19/boundaries
python3 -B "$F/bounded.py" 600 4000 node "$B/editor.mjs" "$W/final" >"$O/editor.json"
python3 -B "$F/bounded.py" 600 4200 node "$B/cost.mjs" "$W/base" "$W/final" | gzip -c >"$O/cost.json.gz"
python3 -B "$F/bounded.py" 600 3500 node "$P/repeat.mjs" "$W" "$O/cost.json.gz" >"$O/repeat.json"
python3 -B "$(dirname "$0")/outliers.py" "$W" "$O/repeat.json" >"$O/outliers.jsonl"
