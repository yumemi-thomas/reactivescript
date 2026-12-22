#!/bin/bash
# builds eqv/ as it is and runs it on the corpus
R=/Users/thomas/dev/rx-refactor.noindex; cd $R/eqv/compiler
CARGO_NET_OFFLINE=true CARGO_TARGET_DIR=$R/eqvtarget cargo build --release --bin eqv 2>&1 | grep -E "^error" -A6 | head -40
[ ${PIPESTATUS[0]} = 0 ] && $R/eqvtarget/release/eqv "$@"
