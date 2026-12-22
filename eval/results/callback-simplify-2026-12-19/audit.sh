#!/bin/sh
# The package audit of 2026-12-17 (its gated harness, copied; it runs ports.mjs and runtime.mjs itself, in Chromium, and
# writes only here). From the repository root.
D=eval/results/callback-simplify-2026-12-19
timeout 1800 node $D/package-fixes-rerun/harness.mjs > $D/logs/audit-harness.log 2>&1; echo "audit exit=$?"
