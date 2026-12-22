#!/bin/sh
# Tries to reproduce the earlier round's handlers stall (eval/results/callback-followups-2026-12-18/README.md: the third
# handlers run, seed 3 × 10,000 with modules, stalled once with `rxc conform` blocked on stdin and 0 s of CPU). Runs that
# step N times (default 8) on the built rxc, one at a time, each limited to 300 s; a run that hits the limit is a stall,
# and the rxc children's CPU times are sampled into the log first. From the repository root.
D=eval/results/callback-followups-2-2026-12-18; L=$D/logs/handlers-repeat.txt
: > "$L"
i=0
while [ $i -lt "${N:-8}" ]; do
  i=$((i + 1))
  start=$(date +%s)
  (cd ref && NO_BUILD=1 node --experimental-strip-types handlers.ts --seed 3 --cases 10000 --modules) > "$D/logs/handlers-repeat-$i.log" 2>&1 &
  pid=$!
  waited=0
  while kill -0 $pid 2>/dev/null && [ $waited -lt 300 ]; do sleep 2; waited=$((waited + 2)); done
  if kill -0 $pid 2>/dev/null; then
    echo "run $i STALLED after ${waited}s; rxc children:" >> "$L"
    ps -o pid,etime,time,stat,command -ax | grep "release/rxc conform" | grep -v grep >> "$L"
    pkill -f "handlers.ts --seed 3 --cases 10000 --modules"; pkill -f "release/rxc conform"; kill $pid; wait $pid 2>/dev/null
  else
    wait $pid; code=$?
    echo "run $i exit=$code $(( $(date +%s) - start ))s load $(sysctl -n vm.loadavg) $(tail -1 "$D/logs/handlers-repeat-$i.log" | cut -c1-90)" >> "$L"
    [ $code -eq 0 ] && rm "$D/logs/handlers-repeat-$i.log"
  fi
done
cat "$L"
