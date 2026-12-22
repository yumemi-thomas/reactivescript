#!/bin/bash
# ci.sh <log dir> [only-regex]: the jobs of .github/workflows, run one after another in this checkout after building
# it (from eval/results/compiler-architecture-2026-12-16/tools/suites.sh), with this pass's additions: tree-sitter against
# rxc on every file on disk, composition.mjs in Chromium, Firefox and WebKit, every port with RX_PORTS_REFRESH=1, the
# language server's whole `npm test`, and the paired native/upstream misuse benchmark. Each job is limited to 25 minutes;
# summary.txt has one line per job. Extra engines: PLAYWRIGHT_BROWSERS_PATH (compiler/node_modules/.ms-playwright).
R=$(cd "$(dirname "$0")/../../../.." && pwd); mkdir -p "$1"; L=$(cd "$1" && pwd); only=${2:-.}; cd $R
export SOLID_NEXT=/Users/thomas/dev/solid-next SOLID_VITE_PLUGIN=/Users/thomas/dev/rx-merge.noindex/solid-vite-plugin CARGO_NET_OFFLINE=true CI=1 NODE_OPTIONS=--max-old-space-size=6000
export PLAYWRIGHT_BROWSERS_PATH=${PLAYWRIGHT_BROWSERS_PATH:-$R/compiler/node_modules/.ms-playwright}
unset CARGO_TARGET_DIR
j() { n=$1; d=$2; shift 2; [[ $n =~ $only ]] || return 0; s=$(date +%s); (cd $R/$d && perl -e 'alarm 1500; exec @ARGV' bash -c "$*") > $L/$n.log 2>&1; c=$?; echo "$n exit $c $(( $(date +%s)-s ))s | $(grep -v '^ *$' $L/$n.log | tail -1 | cut -c1-200)" | tee -a $L/summary.txt; }
j build-rxc compiler cargo build --release
j build-node compiler "npx napi build --platform --release --features node --manifest-path ./Cargo.toml -- --lib"
j build-wasm compiler "cargo build --lib --release --target wasm32-unknown-unknown"
j build-runtime runtime npm run build
j cargo-test compiler cargo test --release
j installed-types compiler "cargo test --release --test installed_types -- --ignored"
j compiler-npm-test compiler npm test
j packages compiler npm run test:packages
j runtime runtime npm test
j vite-cache . node compiler/test/vite-cache.mjs
j build-lib . node compiler/test/build-lib.mjs
j abi . node compiler/test/abi.mjs
for s in typecheck test oracle compiled test:rejections ssr types crate equiv props bounds soundness focused handlers; do j ref-${s/:/-} ref npm run $s; done
j ref-units ref "node --experimental-strip-types units.ts"
for m in spa whole-program lower project editor nodes types; do j crate-$m ref npm run crate -- --$m; done
j props-extended ref "npm run props:extended"
j literals . "node ref/literals.ts"
for t in vite-hosts vite-gate vite-types vite-watch kobalte formisch start drafts ssr-held ssr-host-state confined ssr-text ssr-module-host ssr-setup-wait followup edits runtime-abi vite ssr-router; do [ -f compiler/test/$t.mjs ] && j $t . node compiler/test/$t.mjs; done
j edits-schedules . "node compiler/test/edits-schedules.mjs 1000 --controls && node compiler/test/edits-schedules.mjs 500 5001 --prod && node compiler/test/edits-schedules.mjs 1000 --record"
j bench-strict . "node bench/run.mjs --check --strict"
j ls-browser . node tooling/rx-language-server/test/browser.js
j ls-test tooling/rx-language-server "rm -f src/rxc.wasm; npm test"
j bench-editor . node bench/editor.mjs
j tree-sitter tooling/tree-sitter-rx "pnpm test && pnpm run parse:repo && pnpm run parse:all"
for e in chromium firefox webkit; do j browsers-$e . "RX_BROWSER=$e node bench/misuse/apps/primitives/composition.mjs"; done
for p in solid-primitives formisch tanstack-solid-query tanstack-solid-router kobalte ui-sdk; do j ports-$p . "RX_PORTS_REFRESH=1 npm --prefix ports/$p test"; done
j paired bench/misuse "export MISUSE_OUT=$L/paired-out; node run.mjs --apps primitives --modes reviewed,native && node apps/primitives/compare.mjs && node apps/primitives/composition.mjs && node apps/primitives/listeners.mjs && node apps/primitives/lifetimes.mjs && node --test lib/control.test.mjs"
echo done >> $L/summary.txt
