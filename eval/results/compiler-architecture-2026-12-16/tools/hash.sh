#!/bin/sh
# hash.sh <root> : sha256 of every source file (no node_modules, target, dist, .out), sorted
cd "$1" && find . \( -name node_modules -o -name target -o -name .git -o -name 't3-*' -o -name .out -o -name dist -o -name solid-next -o -name kobalte \) -prune -o -type f -print0 | LC_ALL=C sort -z | xargs -0 shasum -a 256
