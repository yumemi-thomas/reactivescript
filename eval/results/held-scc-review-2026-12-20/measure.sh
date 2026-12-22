#!/bin/bash
set -euo pipefail
E=$(dirname "$0") W=$1 O=$2
P=eval/results/held-scc-2026-12-20
F=eval/results/checker-followup-2026-12-20
H=eval/results/held-fallback-2026-12-20
export PYTHONDONTWRITEBYTECODE=1
node "$E/runtime.mjs" "$W" >"$O/runtime.jsonl"
python3 "$F/bounded.py" 140 1400 node --import "./$F/file-io.mjs" "$E/frontier.mjs" "$W" >"$O/frontier.jsonl"
node --import "./$F/file-io.mjs" "$E/stale.mjs" "$W" >"$O/stale.jsonl"
python3 "$F/bounded.py" 200 1400 node --import "./$F/file-io.mjs" "$E/permutations.mjs" "$W" >"$O/permutations.jsonl"
python3 "$E/scale.py" "$W" >"$O/scale.jsonl"
python3 "$P/review.py" "$W" >"$O/review.jsonl"
for suite in oracle retention spread; do
  ext=jsonl
  if [[ "$suite" == oracle ]]; then ext=json; fi
  node --import "./$F/file-io.mjs" "$P/$suite.mjs" "$W" >"$O/$suite.$ext"
done
sed '/^for d,ns /,$d' "$H/limits.py" >"$W/depth.py"
PYTHONPATH="$H" python3 "$W/depth.py" "$W" >"$O/depth.jsonl"
python3 "$P/retry.py" "$W" "$O" depth
