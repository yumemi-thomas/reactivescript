# Callback-bearing source cycles, 20 December 2026

The remaining example in the [follow-up](../checker-followup-2026-12-20/README.md) combines cyclic arrays with a later updater returning a real action. The effect observes a source the selected action writes. Both checkers now finish the two- and three-successor examples through 60 sources, including the late injection, and report the same single `EFFECT_WRITES_OWN_SOURCE` on line `2n + 3`. The native 18-source pair fell from 459.14 to 14.94 MiB. The change is confined to a proven subset of local source reads. It leaves the signature format and analysis limits unchanged.

## What grew

Each `seti` writes the next two or three sources into `vi`, wrapping around. A separate write stores `bump` through `() => bump` in `v1` or `v(n-1)`. The [generator](scale_probe.py) extends the previous list fixture. A callback excludes the earlier plain-data proof. The [sharing study](../checker-sharing-2026-12-20/README.md) identified the cost of caching a result for each source and sorted set of open bindings. Different paths can genuinely disagree about which callback survives at an index. Keeping one value per source or per strongly connected component would lose that distinction.

[Private counters](profile.py) recorded ordinary held expansions, insertions, largest live table, optimized reads and attempted prefix nodes, in that order. Every instrumented run checked its stdout and exit status against its corresponding release CLI. [Before](profile-before.jsonl) and [after](profile-after.jsonl) show the cause directly.

| Successors | Sources | Largest original table | New table | New graph reads | Prefix nodes attempted across reads |
|---:|---:|---:|---:|---:|---:|
| 2 | 6 | 144 | 0 | 22 | 243 |
| 2 | 9 | 901 | 0 | 31 | 1,191 |
| 2 | 12 | 4,976 | 0 | 40 | 5,222 |
| 2 | 15 | 25,913 | 0 | 49 | 13,745 |
| 2 | 18 | 130,112 | 0 | 58 | 21,005 |
| 2 | 30 | — | 0 | 94 | 40,848 |
| 2 | 60 | — | 0 | 184 | 86,838 |
| 3 | 12 | 15,721 | 0 | 52 | 25,540 |
| 3 | 60 | — | 0 | 244 | 97,684 |

The 18-source pair made 260,224 insertions across tables. The new path left one ordinary expansion in each profiled program. That counter excludes evaluation of the fixed actions and graph traversal. The prefix count is cumulative work, separate from live memory.

## Why the shortcut applies

[Native checker](../../../compiler/src/check/held.rs) and [reference](../../../ref/src/check.ts) use the same rules.

1. After binding, inspect every initializer and write in its lexical scope for this read. Allow one recursive list per local source, with direct source or flat action items. Every source must have a source successor before pruning. Literals, empty arrays, whole fixed actions, simple equation aliases and zero-argument updaters returning such actions are independent of the recursive list. An action with a stored answer, a returned expression or frame calls fails the proof. Imported actions can qualify from their signatures. A separate fixed action array can replace the recursive edges at the sole callback site when key order is preserved. Every route back to such a callback would cut at that site.
2. Count two expression levels per source edge plus the deepest terminal expression, including aliases and updater bodies. Require room under the current 256-level inference limit and a first array level that fits the 512-node local bound. Otherwise use the original ordered walk. On success record the depth bound and a cycle cut. With a successor at every source, some edge must reach an already open name. This prevents publication as a cycle-free result.
3. Infer fixed contributions with ordinary action and updater logic, including the eight-round settling rule. Keep writes, local action identities, mutations, keeps, escapes, relays and invokes. Rebuild for each query so caller facts and tracking phases stay current. The caller still applies snapshot, read factoring and the source's own key and origin. A request for the actual held value of an export still goes through ordinary inference.
4. Expand only the prefix that can survive the existing value bound. Respect the current open path at each index and restore it on return. A busy edge contributes nothing. An otherwise empty source still contributes its origin to the immediate array's size before projection. Each subtree advances one level at a time using the previous child sizes, freezes at its own first overflow and renders at the shallower of its accepted depth and the parent's allowance.
5. At a collapsed wildcard, traverse reachable actions in depth-first list order, excluding that path's open names. The first visit contributes the action's own facts before its children. A repeat would only rejoin facts already encountered or reach ancestors still being explored. Flat action facts join idempotently. Deferred calls and returned values, whose order or multiplicity could matter, are excluded. The ordinary callable projection also drops the cycle marker of a flat leaf.

For maximum list width d, each accepted prefix has at most 512 live value nodes. Trying one more level adds at most d children per accepted node, so at most `1 + 512d` nodes are attempted per read, including pruned children. Each attempt may scan the reachable graph and retain an ordered list of actions. Prefixes and graphs are rebuilt across queries. For these rings the number of reads is linear in source count and the scan cost still grows with the graph. This is a bound on the specialized traversal only.

## Scaling and remaining cases

[Before](before.jsonl) and [after](after.jsonl) give cold process wall seconds and maximum resident MiB from macOS `/usr/bin/time -l`, including Node startup. Times are single samples under varying load. The [watchdog](../checker-followup-2026-12-20/bounded.py) stops a group at 12 s or 512 MiB sampled RSS. It samples roughly every 90 ms plus process-list overhead, so a group can overshoot, up to 615.5 MiB here. Each baseline series stops at its first limit. A dash means skipped.

| Ring | Native before | Native after | Reference before | Reference after |
|---|---:|---:|---:|---:|
| 2 × 12 | 0.03 s / 26.44 | 0.01 s / 10.41 | 0.39 s / 209.31 | 0.16 s / 134.67 |
| 2 × 15 | 0.18 s / 88.33 | 0.02 s / 12.84 | 1.33 s / 267.62 | 0.19 s / 143.22 |
| 2 × 18 | 0.85 s / 459.14 | 0.03 s / 14.94 | 6.48 s / 333.31 | 0.22 s / 150.55 |
| 2 × 21 | RSS stop | 0.05 s / 17.00 | time stop | 0.23 s / 157.48 |
| 2 × 60 | — | 0.51 s / 37.70 | — | 0.84 s / 194.05 |
| 3 × 12 | 0.18 s / 92.20 | 0.05 s / 14.80 | 2.58 s / 285.08 | 0.25 s / 150.45 |
| 3 × 15 | RSS stop | 0.05 s / 14.70 | time stop | 0.27 s / 153.75 |
| 3 × 60 | — | 0.47 s / 27.23 | — | 1.01 s / 206.48 |
| late 2 × 60 | — | 0.57 s / 37.84 | — | 0.79 s / 203.81 |

All 26 completed before/after pairs matched stdout digests within the same checker. The native 18-source pair retired 12.520 billion instructions before and 0.697 billion after. Six original runs stopped. All 60 new runs finished and agreed on code and line. No equality claim is made for stopped or skipped baselines.

[Additional probes](edges.jsonl) cover inline actions, two callbacks, aliases, array injection, early installation with reversed declarations and safe controls. At 30 sources selecting the keeper reports `REGION_ESCAPE` at line 73 and its sibling stays clean. [Boundary probes](boundary.jsonl) complete the two-successor depth sweep. Both checkers report the write at 125 and 126 sources, then `ANALYSIS_TOO_DEEP` at lines 255, 130 and 259 respectively for 127 through 129. The 128 and 129 baseline refusals match exactly.

**Remaining risk.** Path writes, previous-value-dependent updaters, nested closures, several recursive lists at one source, parameter-dependent writes, unresolved bindings and actions with answers or frame calls can still require the original exponential search. So can shapes outside the depth or width proof. In the native `prev => [prev, bump]` control, RSS grew from 10.98 to 19.86 to 60.00 MiB at 6, 9 and 12 sources. Both original diagnostics remain at lines 27 and 29 at 12. Larger fallback runs were deliberately skipped. The separate mutation transfer and ordered deferred-call algorithms are unchanged.

## Correctness and project checks

[Full verification](full.log) passed 78 commands in 471.87 seconds with all 47 test groups. The [checkpoint](checkpoint.json) matched all 2,698 inputs. [Test totals](verification.txt) include 85 Rust unit tests, 4,221 safety and control programs in both checkers and 60,776 cut programs from 344 inputs. The separate [reference typecheck](typecheck.log) passed.

* The [native work regression](../../../compiler/src/check/tests.rs) counts ordinary expansions and prefix attempts in both declaration orders. The [value test](../../../compiler/src/check/held.rs) compares every field against a bottom-up simple-path expansion with multiple open sets and action identities. [Safety](../../../compiler/test/safety.mjs) exercises safe and unsafe writes, retained callbacks, owned actions, aliases, imports and printed signatures. [Packages](../../../compiler/test/packages.mjs) uses the installed barrel.
* The [read audit](inspect.mjs) instruments a private reference copy. It compares each optimized read against ordinary inference in the same caller context, with the list shortcut disabled, after the applicable snapshot and read factoring. All [7,846 comparisons](inspect.json) matched across 134 generated programs, including 2,526 before tracking, 5,320 while tracking and 101 involving a wildcard. These include separate multi-action arrays and updaters returning aliases.
* The [cycle differential](cycles.mjs) matched [372 inputs](cycles.json) on full native conform output before and after, plus ordered diagnostics and printed signatures across both versions of both checkers. There were 80 local cases, 80 barrel imports, 80 exporting signatures, 64 retention cases, 32 fallbacks and 36 near-limit alias chains, including 20 depth refusals.
* [Package cycles](package.mjs) build a producer with a renamed barrel and independent consumer cycles. [Six-source results](installed-cycles.json) matched the original binaries and signatures. At both 6 and 18 sources, eight clients each agreed between source and installed imports and between checkers, including selected keepers and observed writes. The [earlier installed controls](installed.json) passed six clients in both modes.
* [Conform output](equivalence.json) was unchanged across 5,198 generated cases and 527 project entries. [Replay](replay.log) compared reference code sets. [Limits](limits.json), [declaration orders](orders.json) and [recursive mutation rings](rings.json) matched on another 1,640, 2,592 and 248 inputs. [Prior controls](controls.json) and [targeted checks](targeted.json) passed 1,786 and 600 cases. These two drivers and the cycle differential use an 8 MiB Node stack. Standalone scaling and the full verifier use the default stack.
* [Editor](editor.json) matched fresh and warm responses on 3,960 requests over 527 entries. [Project costs](cost.json.gz) cover 13 independently rebuilt packages, 2,907 byte-identical artifacts and 520 distinct entries with identical normalized output, 460 clean. Total retired instructions went from 78,919,458,234 to 79,086,988,479 (+0.212%). Mean per-process peak RSS went from 22.427 to 22.489 MiB. [Eleven alternating pairs](repeat.json) for each of the 88 entries moving at least 3% in either initial metric put median changes at −0.358% to +0.564% in instructions and −1.228% to +4.030% in RSS. [Another 41 pairs](outliers.jsonl) per remaining outlier on identical checkout paths put the six RSS changes at +0.633% to +2.311%, with instruction changes at −0.337% to +0.427%. These small differences include process and allocation noise.

## Reproduction

From the repository root with the full verifier and fixture dependencies installed, the locked Rust dependencies cached and the earlier in-tree measurement drivers present, run

```sh
bash eval/results/checker-cycles-2026-12-20/repro.sh
```

The [driver](repro.sh) prints a fresh scratch directory. It verifies [candidate hashes](candidate.sha256), restores the [reverse patch](baseline.diff.gz) only in a private copy and verifies [baseline hashes](baseline.sha256). The optional argument `snapshot` stops there. Both sets cover 111 files. All 110 inputs in the preceding study matched at the start. The extra input is the installed package test. HEAD was `0210027b3eed36c71b82122877ec971f113bc891` with pre-existing working tree changes. The [measured binaries](binaries.sha256) went from `40437cb5…` to `56bddd3f…`. Paths and build environment can affect hashes.

The run used an Apple M4 Pro with 48 GiB on macOS 27.2.1, Rust 1.99.1, Node 26.15.1 and Python 3. Commands ran individually with some overlap. The combined driver was syntax-checked and its snapshot mode exercised. Remove the printed scratch directory after reviewing a reproduction. The [summary script](summary.py) checks the captures and produces [summary.json](summary.json).

The first full run caught a test-only stack helper crossing a checker layer boundary. Removing that wrapper also required a clean verification rerun because the input checkpoint detected the edit. The cut-program suite separately hit a synchronous pipe timeout. All 60,776 programs completed standalone with file-backed input and the same timeout. The precise cause of the pipe stall remains unresolved. Differential runs use the [prior file transport](../checker-followup-2026-12-20/file-io.mjs). The full rerun uses [a preload](stdin.mjs) scoped to synchronous conform calls in reference and compiler tests. It supplies stdin through a regular file while preserving stdout, stderr, timeouts, output limits and child status. No production transport or repository verifier was changed.
