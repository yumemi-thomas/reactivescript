#!/bin/bash
# ports.sh <tree> <log dir>: builds each port with the tree's compiler and runs its tests
T=$(cd $1 && pwd); mkdir -p $2; L=$(cd $2 && pwd); cd $T; export SOLID_NEXT=/Users/thomas/dev/solid-next NODE_OPTIONS=--max-old-space-size=6000 CI=1; unset RXC
for d in formisch kobalte solid-primitives ui-sdk tanstack-solid-query tanstack-solid-router tracker; do s=$(date +%s)
 (cd ports/$d && perl -e 'alarm 1500; exec @ARGV' bash -c "npm run build && npm test") > $L/port-$d.log 2>&1; echo "port-$d exit $? $(( $(date +%s)-s ))s | $(grep -v '^ *$' $L/port-$d.log | tail -1 | cut -c1-160)" | tee -a $L/ports.txt; done
