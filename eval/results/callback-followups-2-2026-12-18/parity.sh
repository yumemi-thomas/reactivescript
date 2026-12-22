#!/bin/sh
# The reference/crate parity suites of .github/workflows/suites.yml, one log each (run from the repository root).
L=eval/results/callback-followups-2-2026-12-18/logs
run() { name=$1; shift; start=$(date +%s); (cd "$DIR" && timeout 1800 "$@") > "$L/$name.log" 2>&1; code=$?; echo "$name exit=$code $(( $(date +%s) - start ))s" | tee -a "$L/parity-summary.txt"; }
: > "$L/parity-summary.txt"
DIR=ref
run typecheck npm run typecheck
run crate npm run crate
run crate-spa npm run crate -- --spa
run crate-whole npm run crate -- --whole-program
run crate-lower npm run crate -- --lower
run crate-project npm run crate -- --project
run crate-editor npm run crate -- --editor
run crate-nodes sh -c 'npm run crate -- --nodes && npm run crate -- --nodes --lower && npm run crate -- --types && npm run crate -- --types --project'
DIR=.
run signatures sh -c 'node ref/signatures.ts && node ref/crate.ts --signatures'
DIR=ref
run equiv npm run equiv
run props npm run props
run props-extended npm run props:extended
run handlers sh -c 'npm run handlers && npm run handlers -- --seed 2 --cases 10000 && npm run handlers -- --seed 3 --cases 10000 --modules'
run bounds npm run bounds
run soundness npm run soundness
run focused npm run focused
