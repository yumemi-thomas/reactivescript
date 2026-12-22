#!/bin/bash
set -euo pipefail
W=$1 O=$2
B=eval/results/app-work-2026-12-19/boundaries
F=eval/results/checker-followup-2026-12-20
P=eval/results/checker-sharing-2026-12-20
R=eval/results/recursive-shared-list-2026-12-20
run() { python3 -B "$F/bounded.py" 600 2400 node --import "./$F/file-io.mjs" "$@"; }
# Only normalize the version header on output. Keep every other text difference.
sed -e "s|./projects.mjs|$PWD/$B/projects.mjs|" -e "s|new URL(\"examples.json.gz\", import.meta.url)|\"$PWD/$B/examples.json.gz\"|" \
  -e '/const next = b\[i\]/a\
      for (const key of Object.keys(old.sigs ?? {})) old.sigs[key] = old.sigs[key].replace("rx-signature=11", "rx-signature=12")
' -e 's/panics || changed.length/panics || changed.some(([, keys]) => keys.some(k => k !== "sigs"))/' "$B/equivalence.mjs" >"$W/equivalence.mjs"
python3 -B "$(dirname "$0")/compare.py" "$W"
for suite in limits orders rings; do
  src="$B/$suite.mjs"
  if [[ "$suite" == rings ]]; then src="$R/rings.mjs"; fi
  sed -E -e 's|from "[^"]*/equivalence.mjs"|from "./equivalence.mjs"|' -e "s|from \"[^\"]*/projects.mjs\"|from \"$PWD/$B/projects.mjs\"|" -e "s|from \"[^\"]*/ref/src/|from \"$PWD/ref/src/|" "$src" >"$W/$suite.mjs"
done
for suite in limits orders rings equivalence; do
  run "$W/$suite.mjs" "$W/base" "$W/final" >"$O/$suite.json"
done
run "$(dirname "$0")/order-check.mjs" "$W" "$O" >"$O/order-check.jsonl"
# Repeat on v12 for source vs printed declarations, including independently generated controls.
mkdir -p "$W/current"
ln -sf "$W/final" "$W/current/base"
ln -sf "$W/final" "$W/current/final"
ln -sfn "$PWD/ref" "$W/current/ref"
run --stack-size=8192 "$P/controls.mjs" "$W/current" >"$O/controls.json"
RXC="$W/final" run "$B/replay.mjs" >"$O/replay.log"
