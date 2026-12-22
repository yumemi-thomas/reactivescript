#!/bin/sh
# The handlers stall, probed (after handlers-repeat.sh reproduced it once in 8 runs). Runs the seed 3 × 10,000 modules
# step up to N times (default 12). A watcher looks every 2 s for an `rxc conform` child older than 20 s that has used no
# CPU. It samples that child and its node parent (`sample`, 2 s), lists their open files (`lsof`), and kills the run.
# All of it is written to logs/handlers-stall-probe/. From the repository root.
D=eval/results/callback-followups-2-2026-12-18; O=$D/logs/handlers-stall-probe
mkdir -p "$O"; : > "$O/summary.txt"
secs() { echo "$1" | awk -F'[-:]' '{ n = 0; for (i = 1; i <= NF; i++) n = n * 60 + $i; print n }'; }
i=0
while [ $i -lt "${N:-12}" ]; do
  i=$((i + 1)); start=$(date +%s)
  (cd ref && exec env NO_BUILD=1 node --experimental-strip-types handlers.ts --seed 3 --cases 10000 --modules) > "$O/run-$i.log" 2>&1 &
  pid=$!; stalled=""
  while kill -0 $pid 2>/dev/null; do
    sleep 2
    for child in $(pgrep -P $pid -f "release/rxc conform"); do
      et=$(ps -o etime= -p $child | tr -d ' '); cpu=$(ps -o time= -p $child | tr -d ' ')
      [ -n "$et" ] && [ "$(secs "$et")" -ge 20 ] && [ "$cpu" = "0:00.00" ] && stalled=$child
    done
    if [ -n "$stalled" ]; then
      echo "run $i: rxc $stalled stalled (etime $et, cpu $cpu); node $pid" >> "$O/summary.txt"
      sample $stalled 2 -file "$O/run-$i-rxc.sample.txt" > /dev/null 2>&1
      sample $pid 2 -file "$O/run-$i-node.sample.txt" > /dev/null 2>&1
      lsof -p $stalled > "$O/run-$i-rxc.lsof.txt" 2>&1
      lsof -p $pid > "$O/run-$i-node.lsof.txt" 2>&1
      kill $stalled; sleep 1; kill $pid 2>/dev/null; break
    fi
    [ $(( $(date +%s) - start )) -ge 300 ] && { echo "run $i: over 300 s without a stalled child" >> "$O/summary.txt"; pkill -P $pid; kill $pid; break; }
  done
  wait $pid 2>/dev/null; code=$?
  [ -z "$stalled" ] && echo "run $i exit=$code $(( $(date +%s) - start ))s load $(sysctl -n vm.loadavg)" >> "$O/summary.txt"
  [ -z "$stalled" ] && [ $code -eq 0 ] && rm "$O/run-$i.log"
  [ -n "$stalled" ] && [ "${STOP:-1}" = 1 ] && break
done
cat "$O/summary.txt"
