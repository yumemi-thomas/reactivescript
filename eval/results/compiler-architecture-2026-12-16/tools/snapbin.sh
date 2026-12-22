#!/bin/bash
# tools/snapbin.sh <git ref of work/> <name>: build that commit's rxc into bin/<name>, apart from work/compiler/target
set -e; cd /Users/thomas/dev/rx-refactor.noindex
rm -rf snapsrc; mkdir snapsrc; git -C work archive "$1" | tar x -C snapsrc
cd snapsrc/compiler; CARGO_NET_OFFLINE=true CARGO_TARGET_DIR=/Users/thomas/dev/rx-refactor.noindex/snaptarget cargo build --release --bin rxc 2>&1 | tail -1
cp /Users/thomas/dev/rx-refactor.noindex/snaptarget/release/rxc "/Users/thomas/dev/rx-refactor.noindex/bin/$2"; shasum -a 256 "/Users/thomas/dev/rx-refactor.noindex/bin/$2" | cut -c1-16
