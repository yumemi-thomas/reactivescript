#!/bin/sh
# Watches the replay (pid $1): an rxc conform child older than 20 s with no CPU is sampled with its parent, and its
# open files listed, then killed. Output in $2.
O=$2; secs() { echo "$1" | awk -F'[-:]' '{ n = 0; for (i = 1; i <= NF; i++) n = n * 60 + $i; print n }'; }
while kill -0 $1 2>/dev/null; do
  sleep 2
  for child in $(pgrep -P $1 -f "rxc conform"); do
    et=$(ps -o etime= -p $child | tr -d ' '); cpu=$(ps -o time= -p $child | tr -d ' ')
    if [ -n "$et" ] && [ "$(secs "$et")" -ge 20 ]; then
      echo "STALL child $child etime $et cpu $cpu" >> $O/summary.txt
      ps -o pid,ppid,etime,time,stat,wchan,command -p $child,$1 >> $O/summary.txt
      sample $child 2 -file $O/rxc.sample.txt > /dev/null 2>&1
      sample $1 2 -file $O/node.sample.txt > /dev/null 2>&1
      lsof -p $child > $O/rxc.lsof.txt 2>&1; lsof -p $1 > $O/node.lsof.txt 2>&1
      kill $child
    fi
  done
done
