#!/bin/sh
# Baseline then new build, both checkers, one process at a time (run from the repository root). BEFORE_ROOT: a checkout
# whose ref/src is the baseline reference (ref-src.diff reversed); BEFORE_RXC: the baseline binary.
D=eval/results/callback-followups-3-2026-12-18
echo "before start $(date +%T) load $(sysctl -n vm.loadavg)" > $D/stress-loads.txt
ROOT=$BEFORE_ROOT RXC=$BEFORE_RXC OUT=$D/stress-before.json node $D/stress.mjs > $D/stress-before.txt 2>&1
echo "before end $(date +%T) load $(sysctl -n vm.loadavg)" >> $D/stress-loads.txt
OUT=$D/stress-after.json node $D/stress.mjs > $D/stress-after.txt 2>&1
echo "after end $(date +%T) load $(sysctl -n vm.loadavg)" >> $D/stress-loads.txt
