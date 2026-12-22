#!/bin/sh
# After final.sh: ref's npm test failed on S-action-5 (its fixture contracts pinned the version 7 signatures' hashes;
# fixed). The steps that read scenarios run again here, then the handlers repeat and the paired CPU measurement.
# From the repository root; BEFORE_RXC=<baseline rxc>.
D=eval/results/callback-followups-2-2026-12-18; L=$D/logs
step() { name=$1; shift; start=$(date +%s); timeout 3600 "$@" > "$L/$name.log" 2>&1; code=$?; echo "$name exit=$code $(( $(date +%s) - start ))s load $(uptime | sed 's/.*averages: //')" | tee -a "$L/after-fix-summary.txt"; }
: > "$L/after-fix-summary.txt"
step ref-test sh -c "cd ref && npm test"
for v in "" --spa --whole-program --lower --project --editor; do step crate$(echo $v | tr -d -) sh -c "cd ref && npm run crate -- $v"; done
for s in oracle compiled test:rejections ssr types; do step ref-$(echo $s | tr : -) sh -c "cd ref && npm run $s"; done
step handlers-repeat sh $D/handlers-repeat.sh
step cpu sh -c "node $D/cpu.mjs $BEFORE_RXC compiler/target/release/rxc > $D/cpu.json"
