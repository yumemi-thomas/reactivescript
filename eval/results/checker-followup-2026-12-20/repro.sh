#!/bin/bash
# Run from the repository root with the dependencies used by scripts/verify.mjs.
set -euo pipefail
E=$(cd "$(dirname "$0")" && pwd)
P=eval/results/checker-sharing-2026-12-20
B=eval/results/app-work-2026-12-19/boundaries
W=$(mktemp -d "${TMPDIR:-/tmp}/rx-checker-XXXXXX")
echo "Results and disposable builds in $W"
shasum -a 256 -c "$E/candidate.sha256" > "$W/inputs.log"
for d in "$W" "$W/pre"; do
  mkdir -p "$d/compiler/test" "$d/ref"
  cp -R compiler/{src,Cargo.toml,Cargo.lock,build.rs,build-lib.mjs} "$d/compiler/"
  cp compiler/test/{callbacks,safety}.mjs "$d/compiler/test/"
  cp -R ref/{src,compile,package.json} "$d/ref/"
  ln -s "$PWD/compiler/node_modules" "$d/compiler/node_modules"
  ln -s "$PWD/ref/node_modules" "$d/ref/node_modules"
  ln -s "$PWD/tooling" "$d/tooling"
done
gzip -dc "$E/baseline.diff.gz" | (cd "$W" && patch -p1)
gzip -dc "$E/guards.diff.gz" | (cd "$W/pre" && patch -p1)
(cd "$W" && shasum -a 256 -c "$E/../checker-sharing-2026-12-20/candidate.sha256" > baseline.log)
if [[ ${1:-} == snapshot ]]; then exit 0; fi
export CARGO_BUILD_JOBS=4
(cd "$W/compiler" && CARGO_TARGET_DIR="$W/target" cargo build --offline --locked --release --bin rxc)
cp "$W/target/release/rxc" "$W/base"
(cd compiler && cargo build --offline --locked --release --bin rxc)
cp compiler/target/release/rxc "$W/final"
(cd "$W" && shasum -a 256 base final > binaries.sha256)
bounded() { python3 -B "$E/bounded.py" "$@"; }
python3 -B "$E/scale.py" "$W" base >"$W/base.jsonl"
python3 -B "$E/scale.py" "$W" final >"$W/final.jsonl"
python3 -B "$E/extra.py" "$W" >"$W/extra.jsonl"
python3 -B "$E/residual.py" "$W" >"$W/residual.jsonl"
bounded 210 1600 node --stack-size=8192 "$E/targeted.mjs" "$W" >"$W/targeted.json"
bounded 300 2300 node --stack-size=8192 "$P/controls.mjs" "$W" >"$W/controls.json"
bounded 180 2000 node "$P/installed.mjs" "$W" >"$W/installed.json"
for suite in limits orders; do
  bounded 400 2200 node "$B/$suite.mjs" "$W/base" "$W/final" >"$W/$suite.json"
done
bounded 400 2400 node --import "$E/file-io.mjs" "$B/equivalence.mjs" "$W/base" "$W/final" >"$W/equivalence.json"
bounded 300 2300 node --import "$E/file-io.mjs" eval/results/recursive-shared-list-2026-12-20/rings.mjs "$W/base" "$W/final" >"$W/rings.json"
RXC="$W/final" bounded 400 2400 node --import "$E/file-io.mjs" "$B/replay.mjs" >"$W/replay.log"
bounded 600 4000 node "$B/editor.mjs" "$W/final" >"$W/editor.json"
bounded 600 4200 node "$B/cost.mjs" "$W/base" "$W/final" | gzip -c >"$W/cost.json.gz"
bounded 480 3500 node "$P/repeat.mjs" "$W" "$W/cost.json.gz" >"$W/repeat.json"
bounded 240 1650 node --import "$E/file-io.mjs" "$E/result-mode.mjs" "$W" >"$W/result-mode.json"
python3 -B "$E/mutations.py" "$W/pre" "$W" >"$W/mutations.jsonl"
python3 -B "$E/active.py" "$W" >"$W/active.jsonl"
(cd ref && npm run typecheck) >"$W/typecheck.log" 2>&1
node scripts/verify.mjs full 2>&1 | tee "$W/full.log"
(cat compiler/target/verify/safety.log && grep "test result:" compiler/target/verify/cargo.log) >"$W/verification.txt"
node "$E/checkpoint.mjs" "$PWD" >"$W/checkpoint.json"
python3 -B "$E/summary.py" "$W" >"$W/summary.json"
