# Recursive list checks, 20 December 2026

A fresh check of the nine-function ring went from **14.97 billion to 563 million instructions**, with the same mutation diagnostic. Passing a fresh copy still succeeds at essentially the same cost. At eleven functions the check went from 174.69 billion to 1.57 billion instructions. The [520 real-module checks](modules.json.gz) were essentially flat.

## What was repeated

Each generated helper calls its successor twice and forwards the list. One calls `xs.push(1)`. The [previous measurements](../app-work-2026-12-19/boundaries/performance.md) and [follow-up investigation](/Users/thomas/rx-evaluations/unsaved-cycle-investigation/REPORT.md) distinguish two costs.

* The order correction revisits the closing binding after every body is available. It increased the five-function check from 227M to 318M. The earlier experiment that only abandoned superseded work got to 263M. With the caller first, removing the closing check loses required depth errors. It stays.
* Computing a function value reads its body and also asks which arguments the function mutates. A mutation transfer starts fresh inferences for the expressions at its sites. Those inferences ask the same question about every reachable helper, even when only the immediate callee's mutation row affects the transfer. This turns a ring into an effectively complete graph of requests. Memoizing by frame and set of open frames then leaves **n × 2ⁿ⁻¹** distinct states across all roots of this query, one for each frame and subset of its other frames. Even the single-call five-function ring visited 80 states. More calls also increase the cost of each inference.

[Phase samples](phases.jsonl) use a scratch release with instruction counters and count calls to `frame_transfer` and `compute`. These numbers include probe overhead. Here is the closing binding read on confirmation alone.

| Functions | Full transfers before → after | Value computations before → after | Million instructions before → after |
| ---: | ---: | ---: | ---: |
| 3 | 12 → 3 | 607 → 178 | 4.77 → 1.44 |
| 5 | 80 → 5 | 6,157 → 432 | 59.43 → 4.26 |
| 7 | 448 → 7 | 46,823 → 798 | 615.18 → 10.52 |
| 9 | 2,304 → 9 | 304,945 → 1,276 | 6,732.08 → 27.75 |
| 10 | 5,120 → 10 | 749,110 → 1,557 | 23,439.18 → 47.30 |

At nine, the speculative pass through the end of the walk dropped from about 1,014M to 5M. On confirmation the work before the closing check went from 6,741M to 34M. Finding the closing edge took less than 0.1M. The subsequent mutation fixpoint used 20 transfers and 2,488 value computations in both builds (about 54M). Later checks still did 23,997 value computations (about 417M). The search for the closing edge itself was already cheap.

## Why reuse is safe

[The Rust checker](../../../compiler/src/check/mutations.rs) and [TypeScript reference](../../../ref/src/check.ts) prepare a graph only inside one top-level inference without frozen summaries. Rust uses it during confirmation. Once committed to a fresh check, Rust finishes any open search and skips new provisional searches and superseded passes. The new checker starts with fresh state.

1. Follow direct named calls by the binding in the site's lexical environment. Every included frame must have a successor in the group, so each reaches a cycle and the normal search would publish no permanent row for it. The probe recognizes both the exact callee expression and the binding. Reads as values, actions and closures with unresolved rows abandon the optimization.
2. A direct call uses its callee's result and effects independently of the callee's own mutation row. Compute the fixed contribution once with those rows deferred. Keep callback runs in this computation. Infer all potential argument selections with the original parameter owner, environment and arrow stack. Reject the proof if an indirect key could require further reads.
3. A path stops on an open frame. Bound its depth by summing each frame's largest outgoing depth and adding the largest terminal suffix once. A read that encounters either limit during the probe, or cannot prove enough remaining depth, goes through the original ordered traversal. The probe discards its private cut. Only the normal traversal can issue the error. Every later hit checks remaining depth again. No depth or call limit changed.
4. Propagate only the deferred rows using the existing receiver, projection, record, copy and path rules at each distinct site. A recursive return to an open frame gives the empty row. Memoize by binding and the sorted open set for this query only. A new inference drops the graph. No provisional row becomes a settled fact. The synchronous module fixpoint still reads the previous round in declaration order.

For this ring a closing query now runs **n full transfers and n² cached projection states** across all roots. A duplicate edge can share a target row while projecting different arguments. The [unit test](../../../compiler/src/check/mutations.rs) counts both kinds of work, checks the resulting path, checks that no provisional rows were published, and starts another read at the depth boundary.

These are state counts, not a polynomial time guarantee. Keys include a variable-length list of open bindings. A genuinely branching mutation graph can still have exponentially many open sets. Indirect calls, a failed proof or insufficient remaining depth can fall back to the older search. The [deferred-call counts](deferred.jsonl) show another source of growth. The largest summary on confirmation has 16 runs at five, 256 at nine, 1,024 at eleven and 2,048 at twelve. Two calls per level can duplicate the deferred parameter method call. Coalescing these runs would need to preserve multiplicity, ordering, substitution and the existing call budget.

## Matched fresh processes

The [raw samples](cost.jsonl) identify the release binaries, inputs, diagnostics and host load. Before is the unmodified review executable `2b877300` and After is `7528c6d0`. Both run on the same Apple Silicon Mac, macOS Darwin 27.2.0. Each pair ran `rxc check --json` on the same file. One command used macOS `/usr/bin/time -l` for retired instructions and maximum RSS, a second timed child CPU and elapsed time directly. The driver requires identical exit status and stdout across all trials. Each invocation has a 60-second process-group timeout. Baseline growth runs stop at eleven, with sixteen measured separately as a known depth control.

Medians of five alternating pairs through seven, three at eight and nine, and one pair at ten and eleven. Timing includes startup, with other jobs active and one-minute load averages of 22–40. The larger single samples show scale. They are poor estimates of small timing differences.

| Input | Million instructions | CPU ms | Wall ms | Peak MiB |
| --- | ---: | ---: | ---: | ---: |
| Source 3 | 87.75 → 61.00 | 10.56 → 7.98 | 12.31 → 9.58 | 9.50 → 9.48 |
| Source 5 | 317.73 → 121.00 | 31.48 → 15.10 | 33.35 → 17.09 | 9.89 → 9.70 |
| Copy 5 | 317.85 → 120.82 | 32.26 → 12.16 | 34.48 → 14.16 | 9.88 → 9.69 |
| Source 7 | 1,747.19 → 246.15 | 164.41 → 22.94 | 166.54 → 24.77 | 10.73 → 10.12 |
| Source 8 | 4,881.27 → 364.45 | 439.46 → 35.17 | 441.81 → 37.16 | 11.77 → 10.64 |
| Source 9 | 14,970.62 → 562.76 | 1,356.15 → 56.77 | 1,360.34 → 58.89 | 13.06 → 11.56 |
| Copy 9 | 14,973.44 → 562.38 | 1,339.01 → 52.62 | 1,343.22 → 54.64 | 13.30 → 11.42 |
| Source 10 | 49,589.25 → 913.75 | 4,279.16 → 85.44 | 4,288.66 → 87.08 | 15.95 → 13.47 |
| Copy 10 | 49,593.39 → 915.43 | 4,182.62 → 76.37 | 4,193.80 → 78.71 | 16.59 → 13.36 |
| Source 11 | 174,685.85 → 1,567.32 | 15,715.54 → 137.00 | 17,746.10 → 139.16 | 23.47 → 18.66 |
| Depth control 16 | 64.56 → 127.47 | 7.71 → 12.51 | 9.56 → 14.38 | 11.70 → 19.77 |

Every measured source through eleven produced `MUTATION_IN_PLACE`. Every measured copy passed. At five, reversing declarations went from 319M to 123M, caller first from 226M to 119M, shuffled from 307M to 113M, one outgoing call from 111M to 59M and three from 859M to 258M. The scalar control remained at 63M.

**The depth control regressed.** The attempted proof can build a large summary before discovering it must fall back. At sixteen it reached 4,096 deferred entries in a temporary summary. The original search reaches its depth refusal cheaply. Both binaries still report the same line and span. At twelve the existing callback expansion error is on line 2, while sixteen reaches the nested depth limit on line 16. Neither refusal contributes to the speedup series.

## Real projects

The [staged run](modules.json.gz) used separate native library builds with the same host dependencies. All 2,907 files in 13 packages matched byte for byte. Of 527 entries, 520 had distinct source hashes. All 520 CLI outputs matched after normalizing the temporary roots, including 460 accepted inputs and 60 refusals. Total instructions went from 78.758B to 78.683B (−0.095%). Median peak RSS went from 12.71 to 12.74 MiB. Individual instruction counts increased for 237 files.

One sample per distinct input can be misleading. The UI SDK composition test went from 501.36M to 535.74M on that pass. [Eleven alternating pairs](repeats.jsonl) on a common staged tree gave medians of 485.475M and 485.474M. The five repeated inputs all stayed within 0.13% on median instructions. Host generation can dominate elapsed and CPU time on these files. The data provide little evidence for a general speed change on ordinary modules.

Five paired checks per module in the live tree, using the same units and driver as the generated inputs, gave the following medians.

| Module | Million instructions | CPU ms | Wall ms | Peak MiB |
| --- | ---: | ---: | ---: | ---: |
| Kobalte selection | 156.54 → 156.65 | 18.33 → 18.30 | 20.46 → 20.12 | 12.62 → 12.61 |
| Kobalte collection | 56.53 → 56.60 | 7.02 → 7.07 | 8.77 → 8.81 | 9.55 → 9.58 |
| Solid Primitives props | 417.17 → 417.20 | 43.83 → 43.26 | 45.69 → 45.27 | 16.25 → 16.62 |
| Solid Primitives spring | 974.17 → 973.66 | 90.20 → 90.19 | 93.98 → 92.32 | 20.61 → 20.72 |
| Solid Primitives storage | 459.03 → 459.20 | 62.70 → 64.08 | 67.43 → 67.56 | 10.80 → 10.77 |
| Solid Primitives i18n | 107.70 → 107.69 | 20.03 → 19.76 | 24.09 → 24.09 | 11.36 → 11.47 |

## Behavior and regression checks

* The [earlier corpus](equivalence.json) matched on 5,198 probes and 527 project entries. The conform comparison includes signatures, editor models, locations, advice and diagnostics. This API and the staged CLI above use different environments and count different inputs.
* All [1,000 context and 640 depth cases](limits.json) and [2,592 declaration permutations](orders.json) matched, including 959 refusals in the context and depth suites.
* [Another 248 comparisons](rings.json) cover scalar rings near the depth limit, distinct actuals at repeated sites, intersecting cycles, changing the mutation seed and reordering the caller. Each checks the expected diagnostic codes and also compares line and message to the reference.
* All [3,960 incremental editor responses](editor.json) matched fresh checks apart from work counters. Repeating the same 527 opens required zero parses and zero checks.
* The [safety suite](../../../compiler/test/safety.mjs) exercises the two existing limits, reordered declarations, shared and copied values, aliases, dynamic keys, fields, imports and dependency edits. [Package tests](../../../compiler/test/packages.mjs) check propagation through installed signatures and re-exports. The Rust work-count test is deterministic and independent of the machine's speed.

The [full verification run](verify.txt) passed all 47 test groups and 78 commands in 718.50 seconds on stable sources, including 4,104 safety and control programs in both checkers.

## Reproduction

Run from the repository root with the project's dependencies and ports installed. This run used Node 26.15.1 and rustc 1.99.1. Cost and phase probes require macOS on Apple Silicon. The [reverse patch](baseline.patch) restores just the original Rust checker in a temporary copy of this source tree. It preserves the pre-existing checkout changes that a build from HEAD alone would miss. Rebuilds in other directories can have different executable digests. The instrumented builds insert counters only into disposable sources.

```sh
set -eu
D=eval/results/recursive-shared-list-2026-12-20
B=eval/results/app-work-2026-12-19/boundaries
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
cp -R compiler/src compiler/Cargo.toml compiler/Cargo.lock compiler/build.rs compiler/build-lib.mjs "$T/"
patch -d "$T" -p1 < "$D/baseline.patch"
(cd "$T" && cargo build --locked --release --bin rxc)
(cd compiler && cargo build --locked --release --bin rxc)
old="$T/target/release/rxc"
new="$PWD/compiler/target/release/rxc"
python3 "$D/measure.py" cost "$old" "$new"
python3 "$D/profile.py" "$T" compiler
python3 -B "$D/deferred.py" "$new"
node "$D/rings.mjs" "$old" "$new"
for script in equivalence limits orders cost; do
  node "$B/$script.mjs" "$old" "$new" > "$T/$script.json"
  cat "$T/$script.json"
done
node "$B/editor.mjs" "$new"
node "$D/repeat.mjs" "$old" "$new"
node scripts/verify.mjs full
```

For a short run append `source5 copy5 source9 copy9` to the cost command. The first line of each JSONL file identifies the binaries. For cost and phase files the two sample arrays are in before, after order. Phase counters reset at each marker. A marker measures work since the preceding marker.
