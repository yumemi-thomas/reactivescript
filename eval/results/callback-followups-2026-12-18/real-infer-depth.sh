#!/bin/sh
# The deepest inference nesting (CP-9b) per module, over every .rx file in the tree (5,075 with .cache and .out copies).
# Measured on a development build that printed "infer depth <n>" to stderr under RX_DEPTH=1; that print was removed
# before the final build, so this script does not run against it. Result: real-infer-depth.txt (deepest 48 of 256;
# "none" = nothing printed: no nested inference, or the module did not check). Run as: xargs -P 4 -n 1 sh real-infer-depth.sh < list
d=$(RX_DEPTH=1 timeout 60 /Users/thomas/dev/reactivescript/compiler/target/release/rxc check --json "$1" 2>&1 >/dev/null | grep "infer depth" | awk '{print $4}' | sort -n | tail -1)
echo "${d:-none} $1"
