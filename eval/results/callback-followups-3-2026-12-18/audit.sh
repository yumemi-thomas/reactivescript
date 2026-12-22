#!/bin/sh
# The package audit (a copy of the 2026-12-17 audit's gated harness) and the browsers job's composition test, in Chromium
# (Firefox and WebKit are not installed here). From the repository root.
D=eval/results/callback-followups-3-2026-12-18; L=$D/logs
step() { name=$1; shift; start=$(date +%s); timeout 1800 "$@" > "$L/$name.log" 2>&1; code=$?; echo "$name exit=$code $(( $(date +%s) - start ))s load $(uptime | sed 's/.*averages: //')" | tee -a "$L/audit-summary.txt"; }
: > "$L/audit-summary.txt"
step package-fixes-rerun node $D/package-fixes-rerun/harness.mjs
step composition-chromium env RX_BROWSER=chromium node bench/misuse/apps/primitives/composition.mjs
