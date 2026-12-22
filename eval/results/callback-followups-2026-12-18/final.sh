#!/bin/sh
# The final run after the last edit (eval/results/callback-followups-2026-12-18), from the repository root, sequentially:
# the 7 dists (compared with what was there), parity.sh, suites.sh, cargo test, ref npm test, the language server's
# tests, the six ports' tests, props:extended at three seeds, the package-fixes harness, bounds and realcode.
# BEFORE=<the baseline rxc> for realcode. Then the measurements: stress, the 8 MB stack, wasm limits, split, the
# follow-ups count and the adversarial sets (an adversarial set that is not all right exits 0; its last line counts). Each step logs to logs/<name>.log and a line to logs/final-summary.txt.
D=eval/results/callback-followups-2026-12-18; L=$D/logs
step() { name=$1; shift; start=$(date +%s); timeout 3600 "$@" > "$L/$name.log" 2>&1; code=$?; echo "$name exit=$code $(( $(date +%s) - start ))s load $(uptime | sed 's/.*averages: //')" | tee -a "$L/final-summary.txt"; }
: > "$L/final-summary.txt"
h() { find ports/*/dist packages/edits/dist -type f | sort | xargs shasum | shasum; }
before=$(h)
step build-edits compiler/target/release/rxc build --lib packages/edits
for p in solid-primitives formisch kobalte tanstack-solid-query tanstack-solid-router ui-sdk; do step build-$p sh -c "cd ports/$p && npm run build"; done
[ "$before" = "$(h)" ] && echo "dists identical to the previous build" | tee -a "$L/final-summary.txt" || echo "dists CHANGED" | tee -a "$L/final-summary.txt"
step parity sh $D/parity.sh
SOLID_NEXT=${SOLID_NEXT:-/Users/thomas/dev/solid-next} step suites sh $D/suites.sh
step cargo-test sh -c "cd compiler && cargo test --release"
step ref-test sh -c "cd ref && npm test"
[ -e tooling/rx-language-server/src/rxc.wasm ] && echo "STALE tooling/rx-language-server/src/rxc.wasm present" | tee -a "$L/final-summary.txt"
step language-server sh -c "cd tooling/rx-language-server && npm test"
for p in solid-primitives tanstack-solid-query tanstack-solid-router ui-sdk formisch kobalte; do SOLID_NEXT=${SOLID_NEXT:-/Users/thomas/dev/solid-next} step port-test-$p sh -c "cd ports/$p && npm test"; done
for s in 2 3 2027; do step props-extended-seed$s sh -c "cd ref && npm run props:extended -- --seed $s --cases 10000"; done
step package-fixes-rerun node $D/package-fixes-rerun/harness.mjs
step bounds-final sh -c "cd ref && NO_BUILD=1 npm run bounds"
[ -n "$BEFORE" ] && step realcode sh -c "node $D/realcode.mjs $BEFORE compiler/target/release/rxc > $D/realcode.json"
# the measurements on the final build
step stress sh -c "uptime > $D/stress-after.txt; OUT=$D/stress-after.json node $D/stress.mjs >> $D/stress-after.txt; uptime >> $D/stress-after.txt"
step stress-8mb sh -c "RX_STACK_PROBE=8388608 node $D/stress.mjs --rust-only > $D/stress-8mb-stack.txt"
step wasm-limits sh -c "uptime > $D/wasm-limits.txt; node $D/wasm-limits.cjs >> $D/wasm-limits.txt; uptime >> $D/wasm-limits.txt"
step split sh -c "node $D/split.mjs > $D/split.txt"
step followups sh -c "RXC=compiler/target/release/rxc node $D/followups-count.mjs > $D/followups-after.txt"
for s in field adv hof ret unk conservative; do step adversarial-$s sh -c "node $D/adversarial/try.mjs ./$s.mjs > $D/adversarial/$s.txt; tail -1 $D/adversarial/$s.txt"; done
