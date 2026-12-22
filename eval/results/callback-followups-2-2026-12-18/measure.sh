#!/bin/sh
# The measurements on the final build (eval/results/callback-followups-2-2026-12-18), after final.sh, from the repository
# root, one at a time: the adversarial sets, the CP-9 rows, lines, stress, the WebAssembly limits, real code (verdicts, then
# paired CPU), and the handlers stall probe. BEFORE_RXC=<baseline rxc> and BEFORE_ROOT=<checkout with the baseline ref/> for the paired runs; WORK=<dir> for wasm-limits.
D=eval/results/callback-followups-2-2026-12-18; L=$D/logs
step() { name=$1; shift; start=$(date +%s); timeout 3600 "$@" > "$L/$name.log" 2>&1; code=$?; echo "$name exit=$code $(( $(date +%s) - start ))s load $(uptime | sed 's/.*averages: //')" | tee -a "$L/measure-summary.txt"; }
: > "$L/measure-summary.txt"
for s in held act exported types; do step adversarial-$s sh -c "node $D/adversarial/try.mjs ./$s.mjs > $D/after/$s.txt; tail -1 $D/after/$s.txt"; done
for s in unk ret field adv hof conservative; do step adversarial-old-$s sh -c "node eval/results/callback-followups-2026-12-18/adversarial/try.mjs ./$s.mjs > $D/after/old-$s.txt; tail -1 $D/after/old-$s.txt"; done
step cp9-rows sh -c "node $D/cp9-rows.mjs > $D/after/cp9.txt; tail -1 $D/after/cp9.txt"
step lines sh -c "(uptime; node --max-old-space-size=4096 $D/lines.mjs; uptime) > $D/lines.txt; grep -c '^same' $D/lines.txt"
step stress sh -c "echo \"after start \$(date +%T) load \$(sysctl -n vm.loadavg)\" >> $D/stress-loads.txt; OUT=$D/stress-after.json node $D/stress.mjs > $D/stress-after.txt 2>&1; echo \"after end \$(date +%T) load \$(sysctl -n vm.loadavg)\" >> $D/stress-loads.txt; tail -1 $D/stress-after.txt"
step wasm-limits sh -c "uptime > $D/wasm-limits-after.txt; node $D/wasm-limits.cjs >> $D/wasm-limits-after.txt; uptime >> $D/wasm-limits-after.txt"
step realcode sh -c "node $D/realcode.mjs run compiler/target/release/rxc > $D/realcode/after.json && node $D/realcode.mjs compare $D/realcode/before.json $D/realcode/after.json > $D/realcode/compare.json"
step untyped sh -c "node $D/untyped/time.mjs $BEFORE_RXC $BEFORE_ROOT > $D/untyped/time.txt; cat $D/untyped/time.txt"
step cpu sh -c "node $D/cpu.mjs $BEFORE_RXC compiler/target/release/rxc > $D/cpu.json"
step handlers-stall-probe sh $D/handlers-stall-probe.sh
