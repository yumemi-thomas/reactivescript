#!/bin/bash
# Run from checkout root with private baseline reference and both CLIs.
set -euo pipefail
W=$1
O=$2
F=eval/results/checker-followup-2026-12-20
P=eval/results/checker-sharing-2026-12-20
B=eval/results/app-work-2026-12-19/boundaries
run() {
  local seconds=$1 mib=$2
  shift 2
  python3 -B "$F/bounded.py" "$seconds" "$mib" node --import "./$F/file-io.mjs" "$@"
}
run 300 1800 --stack-size=8192 "$F/targeted.mjs" "$W" >"$O/targeted.json"
run 400 2300 --stack-size=8192 "$P/controls.mjs" "$W" >"$O/controls.json"
for suite in limits orders equivalence; do
  run 500 2400 "$B/$suite.mjs" "$W/base" "$W/final" >"$O/$suite.json"
done
run 360 2300 eval/results/recursive-shared-list-2026-12-20/rings.mjs "$W/base" "$W/final" >"$O/rings.json"
RXC="$W/final" run 500 2400 "$B/replay.mjs" >"$O/replay.log"
run 240 2000 "$P/installed.mjs" "$W" >"$O/installed.json"
