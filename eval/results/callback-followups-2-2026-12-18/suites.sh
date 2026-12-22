#!/bin/sh
# The compiler-level suites of the workflows, one log each (run from the repository root, after parity.sh's builds).
L=eval/results/callback-followups-2-2026-12-18/logs
run() { name=$1; shift; start=$(date +%s); timeout 2400 "$@" > "$L/$name.log" 2>&1; code=$?; echo "$name exit=$code $(( $(date +%s) - start ))s" | tee -a "$L/suites-summary.txt"; }
: > "$L/suites-summary.txt"
run compiler-node node compiler/test/node.mjs
run safety node compiler/test/safety.mjs
run contracts node compiler/test/contracts.mjs
run packages node compiler/test/packages.mjs
run drafts node compiler/test/drafts.mjs
run followup node compiler/test/followup.mjs
run confined node compiler/test/confined.mjs
run runtime-abi node compiler/test/runtime-abi.mjs
run abi node compiler/test/abi.mjs
run build-lib node compiler/test/build-lib.mjs
run edits node compiler/test/edits.mjs
run edits-controls node compiler/test/edits-schedules.mjs 1000 --controls
run vite-cache node compiler/test/vite-cache.mjs
for t in ssr-text ssr-setup-wait ssr-module-host ssr-host-state ssr-held; do run $t node compiler/test/$t.mjs; done
run bench-strict node bench/run.mjs --check --strict
run edits-schedules-prod node compiler/test/edits-schedules.mjs 500 5001 --prod
run edits-schedules-record node compiler/test/edits-schedules.mjs 1000 --record
run installed-types sh -c 'cd compiler && cargo test --release --test installed_types -- --ignored'
run runtime-test npm --prefix runtime test
run language-server-browser node tooling/rx-language-server/test/browser.js
