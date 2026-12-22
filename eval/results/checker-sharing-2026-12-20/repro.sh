#!/bin/bash
# From the repository root. Keep results in a new disposable directory.
set -euo pipefail
D=${ANALYSIS:-/Users/thomas/rx-evaluations/analysis-20261220-HYKDfx}
E=$(cd "$(dirname "$0")" && pwd)
B=eval/results/app-work-2026-12-19/boundaries
W=$(mktemp -d "${TMPDIR:-/tmp}/rx-sharing-XXXXXX")
echo "Results and scratch files in $W"
shasum -a 256 -c "$E/candidate.sha256" > "$W/candidate.log"
mkdir "$W/compiler" "$W/ref"
cp -R compiler/{src,Cargo.toml,Cargo.lock,build.rs,build-lib.mjs} "$W/compiler/"
cp -R ref/{src,compile,package.json} "$W/ref/"
ln -s "$PWD/ref/node_modules" "$W/ref/node_modules"
ln -s "$PWD/compiler/node_modules" "$W/compiler/node_modules"
ln -s "$PWD/tooling" "$W/tooling"
gzip -dc "$E/baseline.diff.gz" | (cd "$W" && patch -p1)
(cd "$W" && shasum -a 256 -c "$D/inputs.sha256" > baseline.log)
if [[ ${1:-} == snapshot ]]; then exit 0; fi
export CARGO_BUILD_JOBS=4
(cd "$W/compiler" && CARGO_TARGET_DIR="$W/work/target" cargo build --offline --locked --release --bin rxc)
cp "$W/work/target/release/rxc" "$W/base"
(cd compiler && cargo build --offline --locked --release --bin rxc)
cp compiler/target/release/rxc "$W/final"
for v in base final; do
  dir=compiler
  if [[ $v == base ]]; then dir="$W/compiler"; fi
  python3 -B "$E/probe.py" "$D" "$W" "$dir" "$v"
done
(cd "$W" && shasum -a 256 base final baseCount finalCount >binaries.sha256)
for mode in counts time ref; do
  python3 -B "$E/measure_cases.py" "$D" "$W" "$mode" >"$W/$mode.jsonl"
done
python3 -B "$E/contexts.py" "$W" "$D" > "$W/contexts.jsonl"
node --stack-size=8192 "$E/reference.mjs" "$W" "$D" > "$W/reference.json"
node --stack-size=8192 "$E/controls.mjs" "$W" > "$W/controls.json"
node "$E/installed.mjs" "$W" > "$W/installed.json"
for suite in limits orders equivalence; do
  node "$B/$suite.mjs" "$W/base" "$W/final" > "$W/$suite.json"
done
node eval/results/recursive-shared-list-2026-12-20/rings.mjs "$W/base" "$W/final" > "$W/rings.json"
RXC="$W/final" node "$B/replay.mjs" > "$W/replay.log"
node "$B/editor.mjs" "$W/final" > "$W/editor.json"
node "$B/cost.mjs" "$W/base" "$W/final" | gzip -c > "$W/cost.json.gz"
node "$E/repeat.mjs" "$W" "$W/cost.json.gz" > "$W/repeat.json"
python3 -B "$E/outliers.py" "$W" > "$W/outliers.jsonl"
node scripts/verify.mjs full | tee "$W/full.log"
