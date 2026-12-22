#!/bin/sh
f=/private/tmp/claude-501/-Users-thomas-dev-reactivescript/9bdc242f-680d-4a52-89bf-84fabcbff7d9/scratchpad/stall/in/$(date +%s%N)-$$.json
cat > "$f"
exec /Users/thomas/dev/reactivescript/compiler/target/release/rxc "$@" < "$f"
