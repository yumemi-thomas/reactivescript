#!/bin/sh
# The measurements on the final build (eval/results/callback-followups-3-2026-12-18), after final.sh, from the repository
# root, one at a time, each attempted once: the adversarial sets (this round's six with the baseline and the final build,
# the earlier rounds' sets with the final build), the CP-9 rows, lines, stress (baseline then final), the WebAssembly
# limits, real code (verdicts, then paired CPU), and the untyped todos timing.
#   BEFORE_RXC=<baseline rxc> BEFORE_ROOT=<checkout with the baseline ref/> WORK=<dir for wasm-limits> sh .../measure.sh
# realcode/before.json is written before the in-tree dists are rebuilt at version 9 (see README.md), not here.
D=eval/results/callback-followups-3-2026-12-18; L=$D/logs; P=eval/results/callback-followups-2-2026-12-18
step() { name=$1; shift; start=$(date +%s); timeout 3600 "$@" > "$L/$name.log" 2>&1; code=$?; echo "$name exit=$code $(( $(date +%s) - start ))s load $(uptime | sed 's/.*averages: //')" | tee -a "$L/measure-summary.txt"; }
: > "$L/measure-summary.txt"
mkdir -p $D/before $D/after
for s in types precision boundary forward hands items; do
  step adversarial-before-$s sh -c "ROOT=$BEFORE_ROOT RXC=$BEFORE_RXC node $D/adversarial/try.mjs ./$s.mjs > $D/before/$s.txt; tail -1 $D/before/$s.txt"
  step adversarial-$s sh -c "node $D/adversarial/try.mjs ./$s.mjs > $D/after/$s.txt; tail -1 $D/after/$s.txt"
done
for s in held act exported types; do step adversarial-old2-$s sh -c "node $D/adversarial/try.mjs $PWD/$P/adversarial/$s.mjs > $D/after/old2-$s.txt; tail -1 $D/after/old2-$s.txt"; done
for s in unk ret field adv hof conservative; do step adversarial-old1-$s sh -c "node $D/adversarial/try.mjs $PWD/eval/results/callback-followups-2026-12-18/adversarial/$s.mjs > $D/after/old1-$s.txt; tail -1 $D/after/old1-$s.txt"; done
step cp9-rows sh -c "node $P/cp9-rows.mjs > $D/after/cp9.txt; tail -1 $D/after/cp9.txt"
step lines sh -c "(uptime; node --max-old-space-size=4096 $P/lines.mjs; uptime) > $D/lines.txt; grep -c '^same' $D/lines.txt"
step stress sh -c "sh $D/stress.sh; tail -1 $D/stress-before.txt; tail -1 $D/stress-after.txt"
step wasm-limits sh -c "uptime > $D/wasm-limits-after.txt; node $P/wasm-limits.cjs >> $D/wasm-limits-after.txt; uptime >> $D/wasm-limits-after.txt"
step realcode sh -c "node $D/realcode.mjs run compiler/target/release/rxc > $D/realcode/after.json && node $D/realcode.mjs compare $D/realcode/before.json $D/realcode/after.json > $D/realcode/compare.json"
step untyped sh -c "node $D/untyped/time.mjs $BEFORE_RXC $BEFORE_ROOT > $D/untyped/time.txt; cat $D/untyped/time.txt"
step cpu sh -c "node $D/cpu.mjs $BEFORE_RXC compiler/target/release/rxc > $D/cpu.json"
step rx-tsc sh -c "node $D/rx-tsc/probe.cjs > $D/rx-tsc/probe.txt; cat $D/rx-tsc/probe.txt"
