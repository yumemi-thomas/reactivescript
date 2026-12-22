#!/bin/sh
# After final.sh's first attempt: ref/src/value.ts changed during it (a returned closure's `data` kept through `apply`;
# `data` printed last by `publicValue`, as signatures read it back), so every step that runs the reference ran again, one
# at a time, each attempted once. The crate-only steps (dist builds, cargo test, the language server, the ports) did not.
# From the repository root.
D=eval/results/callback-followups-3-2026-12-18; L=$D/logs/rerun
mkdir -p $L
step() { name=$1; shift; start=$(date +%s); timeout 3600 "$@" > "$L/$name.log" 2>&1; code=$?; echo "$name exit=$code $(( $(date +%s) - start ))s load $(uptime | sed 's/.*averages: //')" | tee -a "$L/rerun-summary.txt"; }
: > "$L/rerun-summary.txt"
step parity sh -c "sed 's#^L=.*#L=$L#' $D/parity.sh | sh"
for s in oracle compiled test:rejections ssr types; do step ref-$(echo $s | tr : -) sh -c "cd ref && npm run $s"; done
step literals-cuts sh -c "node ref/literals.ts && node ref/crate.ts --requests $L/requests.json && node ref/cuts.ts compiler/target/release/rxc $L/requests.json; rm -f $L/requests.json"
SOLID_NEXT=${SOLID_NEXT:-/Users/thomas/dev/solid-next} step suites sh -c "sed 's#^L=.*#L=$L#' $D/suites.sh | sh"
step ref-test sh -c "cd ref && npm test"
