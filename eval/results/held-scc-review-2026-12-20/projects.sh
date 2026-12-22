#!/bin/bash
set -eu
W=$1
O=$2
B=eval/results/app-work-2026-12-19/boundaries
F=eval/results/checker-followup-2026-12-20
# The package version change necessarily changes dist. Record every
# changed path and fail on any difference in the client check output.
sed -e "s|./staging.mjs|$PWD/$B/staging.mjs|" -e 's/if (different.length || changed.length)/if (different.length)/' "$B/cost.mjs" >"$W/cost.mjs"
python3 -B "$F/bounded.py" 900 4200 node "$W/cost.mjs" "$W/base" "$W/final" >"$W/cost.json"
gzip -c "$W/cost.json" >"$O/cost.json.gz"
python3 -B "$F/bounded.py" 900 4200 node "$B/editor.mjs" "$W/final" >"$O/editor.json"
