#!/bin/sh
# Run after the normal test setup. Keep both compilers at the fork's pin.
set -eu
root=$(cd "$(dirname "$0")/../../.." && pwd)
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
mkdir "$scratch/runtime"
for file in package.json build.mjs test.mjs stream.test.mjs; do
  cp "$root/runtime/$file" "$scratch/runtime/"
done
for d in compiler examples tooling; do ln -s "$root/$d" "$scratch/$d"; done
mkdir "$scratch/scenarios"
cp "$root/scenarios/"*.md "$scratch/scenarios/"
mkdir "$scratch/ref"
cp "$root"/ref/*.ts "$root/ref/package.json" "$scratch/ref/"
for d in src compile oracle ssr; do
  mkdir "$scratch/ref/$d"
  cp "$root/ref/$d/"*.ts "$scratch/ref/$d/"
done
# Replace only the runner's version label in this disposable copy.
echo 'export const SOLID = "npm Solid 2.0.6, fork compiler pin";' > "$scratch/ref/solid-version.ts"
cd "$scratch/runtime"
npm install --ignore-scripts --no-audit --no-fund --no-save solid-js@2.0.6 @solidjs/web@2.0.6 @solidjs/signals@2.0.6 @solidjs/universal@2.0.6
ln -s "$root/ref/node_modules/@solidjs/compiler" node_modules/@solidjs/compiler
ln -s "$root/ref/node_modules/playwright" node_modules/playwright
ln -s "$scratch/runtime/node_modules" "$scratch/ref/node_modules"
node --input-type=module <<'JS'
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
for (const pkg of ["solid-js", "@solidjs/web", "@solidjs/signals", "@solidjs/universal"]) {
  const {version} = JSON.parse(readFileSync("node_modules/" + pkg + "/package.json", "utf8"));
  console.log(pkg, version);
  assert.equal(version, "2.0.6");
}
JS
node build.mjs
npm test
cd "$scratch/ref"
unset RX_CRATE NO_HYDRATE
# DV-22 describes the old oracle verdict. First reproduce the precise difference,
# then use the scenario's original normative table in this temporary copy.
node --conditions=browser --conditions=development oracle/run.ts S-solid-44.md > "$scratch/dv22.log" && exit 1
grep -F "instant 3: expected '3 9 9 false' effects [], got '3 9 9 true' effects []" "$scratch/dv22.log"
sed '/^## Divergences (DV-22)/,$d' "$root/scenarios/S-solid-44.md" > "$scratch/scenarios/S-solid-44.md"
node --conditions=browser --conditions=development oracle/run.ts
node --conditions=browser --conditions=development compile/run.ts
for sc in S-solid-44 S-effect-store-1 S-region-7 S-store-7 S-flush-order S-store-path-update S-guard-conditional S-infer-called-action S-surface-escapes; do
  node ssr/run.ts "$sc.md"
done
