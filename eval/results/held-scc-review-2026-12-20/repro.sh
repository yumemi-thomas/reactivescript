#!/bin/bash
# Run from repository root on macOS with the full verifier dependencies.
set -euo pipefail
E=$(cd "$(dirname "$0")" && pwd)
D=eval/results/checker-cycles-2026-12-20
F=eval/results/checker-followup-2026-12-20
W=$(mktemp -d "${TMPDIR:-/tmp}/rx-review-XXXXXX")
O="$W/results"
echo "Private copies in $W and results in $O"
mkdir -p "$O" "$W/compiler" "$W/ref"
shasum -a 256 -c "$E/candidate.sha256" >"$O/inputs.log"
cp -R compiler/{src,build.rs,build-lib.mjs,Cargo.lock,Cargo.toml} "$W/compiler/"
cp -R ref/{src,compile,package.json} "$W/ref/"
ln -s "$PWD/ref/node_modules" "$W/ref/node_modules"
ln -s "$PWD/compiler/node_modules" "$W/compiler/node_modules"
ln -s "$PWD/tooling" "$W/tooling"
gzip -dc "$E/baseline.diff.gz" | (cd "$W" && patch -p1)
(cd "$W" && shasum -a 256 -c "$E/baseline.sha256" >"$O/baseline.log")
if [[ ${1:-} == snapshot ]]; then exit 0; fi
export CARGO_BUILD_JOBS=4 PYTHONDONTWRITEBYTECODE=1
(cd "$W/compiler" && cargo build --offline --locked --release --bin rxc)
cp "$W/compiler/target/release/rxc" "$W/base"
(cd compiler && cargo build --offline --locked --release --bin rxc)
cp compiler/target/release/rxc "$W/final"
(cd "$W" && shasum -a 256 base final >"$O/binaries.sha256")
node "$E/rebuild.mjs" >"$O/rebuild.log" 2>&1
bash "$E/measure.sh" "$W" "$O"
bash "$E/matrix.sh" "$W" "$O"
python3 "$F/bounded.py" 530 2300 node "$W/installed.mjs" "$W" >"$O/installed-cycles.json"
bash "$E/other.sh" "$W" "$O"
bash "$E/projects.sh" "$W" "$O"
(cd ref && npm run typecheck) >"$O/typecheck.log" 2>&1
NODE_OPTIONS="--import=$PWD/$D/stdin.mjs" RX_VERIFY_JOBS=6 node scripts/verify.mjs full 2>&1 | tee "$O/full.log"
(cat compiler/target/verify/safety.log && grep 'test result:' compiler/target/verify/cargo.log && tail -1 compiler/target/verify/cuts.log) >"$O/verification.txt"
# Some verification groups use different library build options.
node "$E/rebuild.mjs" >"$O/rebuild.log" 2>&1
node "$E/artifacts.mjs" "$O" >"$O/artifacts.json"
node "$F/checkpoint.mjs" "$PWD" >"$O/checkpoint.json"
python3 "$E/summary.py" "$O" >"$O/summary.json"
