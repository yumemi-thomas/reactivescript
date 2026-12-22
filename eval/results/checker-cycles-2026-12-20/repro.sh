#!/bin/bash
# From repository root on macOS, with the verifier's dependencies installed.
set -euo pipefail
E=$(cd "$(dirname "$0")" && pwd)
F=eval/results/checker-followup-2026-12-20
W=$(mktemp -d "${TMPDIR:-/tmp}/rx-cycle-XXXXXX")
O="$W/results"
echo "Private copies in $W and results in $O"
mkdir -p "$O" "$W/compiler/test" "$W/ref"
shasum -a 256 -c "$E/candidate.sha256" >"$O/inputs.log"
cp -R compiler/{src,build.rs,build-lib.mjs,Cargo.lock,Cargo.toml} "$W/compiler/"
cp compiler/test/{safety,packages}.mjs "$W/compiler/test/"
cp -R ref/{src,compile,package.json} "$W/ref/"
ln -s "$PWD/ref/node_modules" "$W/ref/node_modules"
ln -s "$PWD/compiler/node_modules" "$W/compiler/node_modules"
ln -s "$PWD/tooling" "$W/tooling"
gzip -dc "$E/baseline.diff.gz" | (cd "$W" && patch -p1)
(cd "$W" && shasum -a 256 -c "$E/baseline.sha256" >"$O/baseline.log")
if [[ ${1:-} == snapshot ]]; then exit 0; fi
export CARGO_BUILD_JOBS=4
(cd "$W/compiler" && cargo build --offline --locked --release --bin rxc)
cp "$W/compiler/target/release/rxc" "$W/base"
(cd compiler && cargo build --offline --locked --release --bin rxc)
cp compiler/target/release/rxc "$W/final"
(cd "$W" && shasum -a 256 base final >"$O/binaries.sha256")
python3 -B "$E/scale_probe.py" "$W" base refBase >"$O/before.jsonl"
python3 -B "$E/profile.py" "$W" base >"$O/profile-before.jsonl"
cp -R compiler/src "$W/compiler/"
python3 -B "$E/profile.py" "$W" final >"$O/profile-after.jsonl"
python3 -B "$E/scale_probe.py" "$W" final refFinal >"$O/after.jsonl"
python3 -B "$E/edges.py" "$W" >"$O/edges.jsonl"
python3 -B "$E/boundary.py" "$W" >"$O/boundary.jsonl"
python3 -B "$F/bounded.py" 280 1200 node "$E/inspect.mjs" "$W" >"$O/inspect.json"
python3 -B "$F/bounded.py" 420 1800 node --stack-size=8192 --import "./$F/file-io.mjs" "$E/cycles.mjs" "$W" >"$O/cycles.json"
python3 -B "$F/bounded.py" 220 2300 node "$E/package.mjs" "$W" >"$O/installed-cycles.json"
bash "$E/compare.sh" "$W" "$O"
bash "$E/projects.sh" "$W" "$O"
(cd ref && npm run typecheck) >"$O/typecheck.log" 2>&1
NODE_OPTIONS="--import=$E/stdin.mjs" RX_VERIFY_JOBS=6 node scripts/verify.mjs full 2>&1 | tee "$O/full.log"
(cat compiler/target/verify/safety.log && grep 'test result:' compiler/target/verify/cargo.log && tail -1 compiler/target/verify/cuts.log) >"$O/verification.txt"
node "$F/checkpoint.mjs" "$PWD" >"$O/checkpoint.json"
python3 -B "$E/summary.py" "$O" >"$O/summary.json"
