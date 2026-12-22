#!/bin/sh
# The final run after the last edit (eval/results/callback-followups-3-2026-12-18), from the repository root, sequentially:
# the 7 dists (compared with what was there), parity.sh, the rest of ref/'s workflow steps, suites.sh, cargo test,
# the language server's tests, the six ports' tests, props:extended at three seeds and bounds.
# The measurements (stress, wasm limits, real code, adversarial sets) were run separately: see README.md.
D=eval/results/callback-followups-3-2026-12-18; L=$D/logs
step() { name=$1; shift; start=$(date +%s); timeout 3600 "$@" > "$L/$name.log" 2>&1; code=$?; echo "$name exit=$code $(( $(date +%s) - start ))s load $(uptime | sed 's/.*averages: //')" | tee -a "$L/final-summary.txt"; }
: > "$L/final-summary.txt"
h() { find ports/*/dist packages/edits/dist -type f | sort | xargs shasum | shasum; }
before=$(h)
step build-edits compiler/target/release/rxc build --lib packages/edits
for p in solid-primitives formisch kobalte tanstack-solid-query tanstack-solid-router ui-sdk; do step build-$p sh -c "cd ports/$p && npm run build"; done
[ "$before" = "$(h)" ] && echo "dists identical to the previous build" | tee -a "$L/final-summary.txt" || echo "dists CHANGED" | tee -a "$L/final-summary.txt"
step parity sh $D/parity.sh
for s in oracle compiled test:rejections ssr types; do step ref-$(echo $s | tr : -) sh -c "cd ref && npm run $s"; done
step literals-cuts sh -c "node ref/literals.ts && node ref/crate.ts --requests $D/logs/requests.json && node ref/cuts.ts compiler/target/release/rxc $D/logs/requests.json; rm -f $D/logs/requests.json"
SOLID_NEXT=${SOLID_NEXT:-/Users/thomas/dev/solid-next} step suites sh $D/suites.sh
step cargo-test sh -c "cd compiler && cargo test --release"
step ref-test sh -c "cd ref && npm test"
[ -e tooling/rx-language-server/src/rxc.wasm ] && echo "STALE tooling/rx-language-server/src/rxc.wasm present" | tee -a "$L/final-summary.txt"
step language-server sh -c "cd tooling/rx-language-server && npm test"
for p in solid-primitives tanstack-solid-query tanstack-solid-router ui-sdk formisch kobalte; do SOLID_NEXT=${SOLID_NEXT:-/Users/thomas/dev/solid-next} step port-test-$p sh -c "cd ports/$p && npm test"; done
for s in 2 3 2027; do step props-extended-seed$s sh -c "cd ref && npm run props:extended -- --seed $s --cases 10000"; done
