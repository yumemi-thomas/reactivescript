#!/bin/bash
# suites.sh <tree> <log dir> [only-regex]: builds the tree in place, then runs the workflows' jobs one after another
T=$(cd "$1" && pwd); mkdir -p $2; L=$(cd "$2" && pwd); only=${3:-.}; mkdir -p $L; cd $T
export SOLID_NEXT=/Users/thomas/dev/solid-next SOLID_VITE_PLUGIN=/Users/thomas/dev/rx-merge.noindex/solid-vite-plugin CARGO_NET_OFFLINE=true CI=1 NODE_OPTIONS=--max-old-space-size=6000
unset CARGO_TARGET_DIR
j() { n=$1; d=$2; shift 2; [[ $n =~ $only ]] || return 0; s=$(date +%s); (cd $T/$d && perl -e 'alarm 1500; exec @ARGV' bash -c "$*") > $L/$n.log 2>&1; c=$?; echo "$n exit $c $(( $(date +%s)-s ))s | $(grep -v '^ *$' $L/$n.log | tail -1 | cut -c1-200)" | tee -a $L/summary.txt; }
j build-rxc compiler cargo build --release
j build-node compiler "npx napi build --platform --release --features node --manifest-path ./Cargo.toml -- --lib"
j build-wasm compiler "cargo build --lib --release --target wasm32-unknown-unknown"
j build-runtime runtime npm run build
j cargo-test compiler cargo test --release
j node compiler node test/node.mjs
j packages compiler npm run test:packages
j runtime runtime npm test
j vite-cache . node compiler/test/vite-cache.mjs
j build-lib . node compiler/test/build-lib.mjs
j abi . node compiler/test/abi.mjs
for s in typecheck test oracle compiled test:rejections ssr types crate equiv props bounds soundness focused handlers; do j ref-${s/:/-} ref npm run $s; done
j ref-units ref "node --experimental-strip-types units.ts"
for m in spa whole-program lower project editor nodes types; do j crate-$m ref npm run crate -- --$m; done
j crate-signatures ref npm run crate -- --signatures
j signatures . "node ref/signatures.ts"
j installed-types compiler "cargo test --release --test installed_types -- --ignored"
for m in nodes types; do for k in lower project editor; do j crate-$m-$k ref npm run crate -- --$m --$k; done; done
j props-extended ref "npm run props:extended && for s in 2 3 2027; do npm run props:extended -- --seed \$s --cases 10000 || exit 1; done"
j handlers-seeds ref "npm run handlers -- --seed 2 --cases 10000 && npm run handlers -- --seed 3 --cases 10000 --modules"
j types-crate ref "RX_CRATE=1 npm run types"
j compiled-crate ref "RX_CRATE=1 npm run compiled"
j ssr-crate ref "RX_CRATE=1 npm run ssr"
j literals . "node ref/literals.ts"
j cuts . "node ref/crate.ts --requests $L/scen.json; node ref/cuts.ts compiler/target/release/rxc $L/scen.json && node ref/cuts.ts compiler/target/release/rxc /Users/thomas/dev/rx-refactor.noindex/corpus/types.json"
for t in vite-hosts vite-gate vite-types vite-watch kobalte formisch start drafts ssr-held ssr-host-state confined ssr-text ssr-module-host ssr-setup-wait followup edits runtime-abi vite ssr-router; do [ -f compiler/test/$t.mjs ] && j $t . node compiler/test/$t.mjs; done
j edits-schedules . "node compiler/test/edits-schedules.mjs 1000 --controls && node compiler/test/edits-schedules.mjs 500 5001 --prod && node compiler/test/edits-schedules.mjs 1000 --record"
j bench-strict . "node bench/run.mjs --check --strict"
j ls-browser . node tooling/rx-language-server/test/browser.js
j ls-run tooling/rx-language-server "rm -f src/rxc.wasm; node test/run.js"
j ls-run-rxc tooling/rx-language-server "RXC=$T/compiler/target/release/rxc node test/run.js"
j ls-incremental tooling/rx-language-server node test/incremental.js
j ls-tsc tooling/rx-language-server node test/tsc.js
j bench-editor . node bench/editor.mjs
echo done >> $L/summary.txt
