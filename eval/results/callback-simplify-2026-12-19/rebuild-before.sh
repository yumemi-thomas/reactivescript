#!/bin/sh
# The sources as they were before this round, in a new folder: HEAD (identity.txt) with the saved patch and untracked
# files. From the repository root: sh …/rebuild-before.sh <new folder>. Build there with `cargo build --release`.
set -e
D=$PWD/eval/results/callback-simplify-2026-12-19; mkdir "$1"
git archive "$(head -1 $D/before/identity.txt)" -- . ':!eval' | tar x -C "$1"
cd "$1" && git init -q . && gunzip -c $D/before/worktree.patch.gz | git apply --exclude='eval/*' - && tar xzf $D/before/untracked.tar.gz
