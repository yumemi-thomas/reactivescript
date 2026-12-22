#!/bin/sh
# What all.mjs runs against, from the repository root: the crate, its Node addon, the wasm the language server and rx-tsc
# read, and the seven package outputs (packages/edits, six ports), printed at the crate's signature version.
set -e
(cd compiler && cargo build --release && cargo build --release --lib --target wasm32-unknown-unknown && npm run build)
compiler/target/release/rxc build --lib packages/edits
for p in solid-primitives formisch kobalte tanstack-solid-query tanstack-solid-router ui-sdk; do (cd ports/$p && npm run build); done
