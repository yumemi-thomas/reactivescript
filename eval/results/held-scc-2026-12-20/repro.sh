#!/bin/bash
# Run from repository root on macOS with the full verifier dependencies.
set -euo pipefail
E=$(cd "$(dirname "$0")" && pwd)
D=eval/results/checker-cycles-2026-12-20
F=eval/results/checker-followup-2026-12-20
H=eval/results/held-fallback-2026-12-20
B=eval/results/app-work-2026-12-19/boundaries
W=$(mktemp -d "${TMPDIR:-/tmp}/rx-scc-XXXXXX")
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
(cd "$W" && shasum -a 256 -c "$OLDPWD/$H/candidate.sha256" >"$O/baseline.log")
if [[ ${1:-} == snapshot ]]; then exit 0; fi
export CARGO_BUILD_JOBS=4 PYTHONDONTWRITEBYTECODE=1
(cd "$W/compiler" && cargo build --offline --locked --release --bin rxc)
cp "$W/compiler/target/release/rxc" "$W/base"
(cd compiler && cargo build --offline --locked --release --bin rxc)
cp compiler/target/release/rxc "$W/final"
(cd "$W" && shasum -a 256 base final >"$O/binaries.sha256")
node "$E/runtime.mjs" "$W" > "$O/runtime.jsonl"
python3 "$E/review.py" "$W" > "$O/review.jsonl"
python3 "$E/growth.py" "$W" > "$O/growth.jsonl"
python3 "$E/sweep.py" "$W" base refBase > "$O/before.jsonl"
python3 "$E/sweep.py" "$W" final refFinal > "$O/after.jsonl"
python3 "$E/reverse.py" "$W" > "$O/reverse.jsonl"
sed '/^for d,ns /,$d' "$H/limits.py" > "$W/depth.py"
PYTHONPATH="$H" python3 "$W/depth.py" "$W" > "$O/depth.jsonl"
python3 "$E/retry.py" "$W" "$O" depth after reverse
node --import "./$F/file-io.mjs" "$E/oracle.mjs" "$W" > "$O/oracle.json"
node --import "./$F/file-io.mjs" "$E/retention.mjs" "$W" > "$O/retention.jsonl"
node --import "./$F/file-io.mjs" "$E/spread.mjs" "$W" > "$O/spread.jsonl"
python3 "$H/focused.py" "$W"
python3 "$E/differential.py" "$W"
for suite in cycles-compare focused-compare targeted; do
  python3 "$F/bounded.py" 950 2300 node --stack-size=8192 --import "./$F/file-io.mjs" "$W/$suite.mjs" "$W" > "$O/${suite%-compare}.json"
done
python3 "$F/bounded.py" 530 2300 node "$W/installed.mjs" "$W" > "$O/installed-cycles.json"
sed '/^run 300 /d' "$D/compare.sh" > "$W/compare.sh"
bash "$W/compare.sh" "$W" "$O"
python3 "$F/bounded.py" 900 4000 node "$B/editor.mjs" "$W/final" > "$O/editor.json"
python3 "$F/bounded.py" 900 4200 node "$B/cost.mjs" "$W/base" "$W/final" | gzip -c > "$O/cost.json.gz"
python3 "$E/review.py" "$W" > "$O/repeat-review.jsonl"
(cd ref && npm run typecheck) >"$O/typecheck.log" 2>&1
NODE_OPTIONS="--import=$PWD/$D/stdin.mjs" RX_VERIFY_JOBS=6 node scripts/verify.mjs full 2>&1 | tee "$O/full.log"
(cat compiler/target/verify/safety.log && grep 'test result:' compiler/target/verify/cargo.log && tail -1 compiler/target/verify/cuts.log) >"$O/verification.txt"
node "$F/checkpoint.mjs" "$PWD" >"$O/checkpoint.json"
python3 "$E/summary.py" "$O" >"$O/summary.json"
