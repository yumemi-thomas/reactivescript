# Deferred callback expansion, 20 December 2026

The [recursive mutation change](../recursive-shared-list-2026-12-20/README.md) is the baseline. Its release `7528c6d0` already avoids repeated full mutation transfers. This change (`fd255b92`) reduces the 11-function source check from **1,567M to 423M instructions**. The accepted copy also costs 423M. The 16-function depth refusal falls from 128M to 60M. Real project work is essentially unchanged.

## Where the work went

Each helper in the original ring joins two equal summaries. The parameter method call in one helper becomes an ordered sequence of 2ⁿ⁻¹ deferred calls in the longest summary. The old code copied both sequences, substituted targets and actuals in each copy, then resolved or forwarded every occurrence. The mutation transfer graph already shared the recursive rows. It did nothing to compress those sequences within a value. A second probe, `pairs`, removes the cycle completely. It forwards a two-call block `k(a,a) + k(b,a)` twice per level. Only the second call receives the source as its first argument. Projecting callback mutations also re-inferred the same callback for every occurrence.

[Disposable counters](profile.py) count work for a complete checker walk. [Raw records](work.jsonl) contain all walks, first the old and then the new binary. Here the ring rows are the final confirmation walk, and the acyclic rows through ten have one walk. The earlier report counted a single closing query. `visitedCalls` counts the per-call closure in `visit_calls` including answers and read answers. `invokedRuns` counts iterations of the execution loop, including unresolved calls. Maxima are measured where function summaries accumulate runs.

| Case | Full transfers both | Value computations | Visits | Run iterations | Largest logical count both | Largest stored block |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Ring 5 | 31 | 10,061 → 10,061 | 3,672 → 2,008 | 2,762 → 1,098 | 16 | 16 → 1 |
| Ring 9 | 55 | 29,897 → 29,897 | 57,272 → 7,328 | 54,106 → 4,162 | 256 | 256 → 1 |
| Ring 11 | 67 | 43,799 → 43,799 | 224,544 → 11,236 | 219,746 → 6,438 | 1,024 | 1,024 → 1 |
| Ring 16 | 64 | 4,422 → 4,422 | 12,318 → 80 | 12,299 → 61 | 4,096 | 4,096 → 1 |
| Pairs 5 | 45 | 1,023 → 747 | 1,542 → 294 | 1,162 → 214 | 32 | 32 → 2 |
| Pairs 9 | 113 | 8,543 → 1,819 | 24,582 → 614 | 19,370 → 502 | 512 | 512 → 2 |
| Pairs 10 | 135 | 15,966 → 2,162 | 49,158 → 714 | 38,818 → 594 | 1,024 | 1,024 → 2 |

At sixteen the previous proof attempt could construct 4,096 entries before falling back to the ordered depth check. Keeping this temporary sequence compact more than recovers the historical increase from 64.56M to 127.47M on this machine. The fallback and the refusal still run. The limit on a finished summary remains 2,048 calls.

## Representation and safety

* [Rust](../../../compiler/src/value.rs) stores a copy-on-write block with a repetition count. [TypeScript](../../../ref/src/value.ts) uses an ordinary array or a repeated block. Concatenation folds only complete blocks with identical ordered calls, including target, mode, lexical ownership, local origins, actuals and packed references to earlier positions within that call. Region inputs in TypeScript require identity. A failed equality test just leaves more work. Unequal concatenation and positional edits retain the full order. Serialization and canonical printing expose the original flat sequence, with no package format change.
* For a fixed substitution, depth, context resolver, mode and fuel, the same block has the same result until a work budget runs out. Charge all copies, including nested actuals. If the remaining copies could reach zero, continue in order from the first computed block. Keep the original invocation budget of 4,096 and fuel of 32. The separate summary size check counts logical calls, including nested calls, and starts a fresh allowance for a function result as before.
* Invocation joins the effect facts of a complete block once. Repeating an ordered union leaves the same first occurrences. Runs and lexical inputs concatenate with their full multiplicity. Opaque calls that inspect preceding output keep the ordered execution path. Metered reach traversal, positional operations and output can still visit every logical call.
* [Mutation projection](../../../compiler/src/check/mutations.rs) unions paths at a fixed call site and preserves the first offending origin per argument. It visits each position of a repeated block once when the lexical scope, argument owner and open frames are fixed. Rust keeps the full speculative walk if callback inference encounters an open frame, since that set may grow. Confirmation restores the open state on each read. The [reference](../../../ref/src/check.ts) restores its stack. No lookup table persists across reads, changed environments, fixpoint rounds, modules or editor edits. The existing recursive proof, invalidation and depth checks remain in force.

For a block of p calls repeated r times, storage and a successful whole-block transform scale with p plus the data in the block, instead of pr. This is local to each summary. In the measured ring the final walk still makes roughly quadratic numbers of value computations and callback visits through eleven. The number of logical calls still doubles. Unrelated blocks, partial overlaps, unequal arguments, a budget crossing, opaque execution, concatenated inputs and printed output can still cost proportional to the expanded data. Genuine branching can also produce many distinct sets of open mutation frames. There is no polynomial bound for the checker as a whole.

## Paired fresh processes

[Driver](scale.py), [Rust samples](cost.jsonl) and [TypeScript samples](reference.jsonl). Apple Silicon, macOS 27.2.1, Node 26.15.1 and rustc 1.99.1. The tables give medians of five alternating pairs for Rust and three for the reference, including startup. For each sample macOS `/usr/bin/time -l` measures instructions retired and maximum resident bytes. A second process measures child CPU and elapsed time. Each invocation has a 60-second process-group timeout. Reference workers use a 768 MiB V8 old-space limit. Within each case the driver requires identical status and stdout across trials and sides. The reference driver compares diagnostics, with signatures tested separately. Other builds and verification ran on this host, so times are noisy and multithreaded CPU may exceed wall time.

### Rust

| Case | Million instructions | CPU ms | Wall ms | Peak MiB |
| --- | ---: | ---: | ---: | ---: |
| Source 3 | 61.05 → 60.37 | 6.96 → 6.83 | 8.62 → 8.44 | 9.45 → 9.34 |
| Source 5 | 120.99 → 112.06 | 11.78 → 11.41 | 13.47 → 13.19 | 9.69 → 9.47 |
| Copy 5 | 121.04 → 111.96 | 12.16 → 11.41 | 13.93 → 13.27 | 9.66 → 9.41 |
| Source 7 | 246.27 → 189.53 | 22.07 → 18.08 | 23.81 → 20.09 | 10.16 → 9.61 |
| Source 8 | 364.68 → 238.40 | 32.30 → 22.25 | 34.18 → 24.03 | 10.66 → 9.64 |
| Source 9 | 562.49 → 293.16 | 46.59 → 26.43 | 48.53 → 28.23 | 11.00 → 9.69 |
| Copy 9 | 562.40 → 293.50 | 47.52 → 26.27 | 49.37 → 28.31 | 10.92 → 9.72 |
| Source 10 | 914.29 → 354.98 | 81.24 → 31.76 | 83.45 → 33.84 | 13.30 → 9.88 |
| Source 11 | 1,567.22 → 423.43 | 124.52 → 38.95 | 126.75 → 41.21 | 17.39 → 10.02 |
| Copy 11 | 1,567.65 → 423.01 | 151.16 → 44.19 | 153.17 → 46.22 | 18.58 → 9.89 |
| Source 12 | 1,069.12 → 190.06 | 103.81 → 19.48 | 106.10 → 21.45 | 21.59 → 9.78 |
| Source 13 | 183.79 → 52.41 | 17.81 → 7.03 | 19.93 → 8.97 | 18.83 → 10.67 |
| Source 16 | 127.62 → 59.93 | 12.41 → 7.00 | 14.39 → 8.68 | 19.77 → 11.52 |
| Source 20 | 136.54 → 69.01 | 14.84 → 8.85 | 17.12 → 10.72 | 19.62 → 11.66 |
| Source 24 | 147.50 → 79.88 | 16.23 → 9.80 | 18.02 → 11.59 | 19.72 → 11.86 |
| Source 32 | 173.54 → 105.97 | 19.38 → 13.53 | 21.56 → 15.91 | 19.95 → 12.17 |
| Pairs 3 | 37.34 → 35.02 | 5.83 → 5.64 | 7.81 → 7.62 | 9.42 → 9.30 |
| Pairs 5 | 53.74 → 39.60 | 8.06 → 6.57 | 10.15 → 8.66 | 9.61 → 9.36 |
| Pairs 7 | 110.66 → 45.34 | 12.35 → 6.42 | 14.06 → 8.25 | 10.16 → 9.59 |
| Pairs 9 | 327.12 → 52.31 | 34.34 → 7.23 | 36.42 → 9.10 | 11.84 → 9.64 |
| Pairs 10 | 612.56 → 56.47 | 59.33 → 7.55 | 61.33 → 9.55 | 15.36 → 9.73 |
| Pairs 11 | 1,747.06 → 335.07 | 179.06 → 35.48 | 181.68 → 38.79 | 20.23 → 9.69 |
| Pairs 12 | 1,147.74 → 143.85 | 122.26 → 17.77 | 124.74 → 20.30 | 24.30 → 9.14 |

Through eleven the source ring reports `MUTATION_IN_PLACE` and the copy succeeds. The single-edge, triple-edge, reversed, shuffled, caller-first and scalar controls are in the raw records. Pairs through ten diagnose mutation even though the first callback sees a copy. Larger rows are separate `ANALYSIS_TOO_DEEP` controls. The ring of twelve hits callback expansion on line 2, sixteen hits nested depth on line 16. The old and new CLI produce identical JSON, including positions. Near exhaustion, replay of partial blocks explains some of the remaining work, especially in pairs 11.

### TypeScript reference

| Case | Million instructions | CPU ms | Wall ms | Peak MiB |
| --- | ---: | ---: | ---: | ---: |
| Source 5 | 3,957.10 → 3,333.69 | 660.18 → 612.05 | 380.28 → 338.74 | 141.05 → 127.33 |
| Source 9 | 8,259.55 → 4,786.75 | 1,403.69 → 787.20 | 660.97 → 393.29 | 216.25 → 137.56 |
| Source 11 | 15,964.11 → 5,412.54 | 2,437.48 → 992.81 | 1,319.92 → 993.91 | 233.95 → 136.86 |
| Source 12 | 11,021.39 → 3,652.59 | 1,881.70 → 683.53 | 1,345.88 → 376.27 | 232.33 → 128.39 |
| Source 16 | 3,972.15 → 2,676.39 | 752.15 → 521.90 | 695.44 → 318.61 | 160.34 → 124.97 |
| Pairs 5 | 3,859.82 → 3,101.87 | 733.70 → 583.59 | 512.52 → 441.48 | 140.67 → 126.58 |
| Pairs 9 | 9,679.30 → 4,086.84 | 1,541.56 → 716.33 | 946.90 → 398.40 | 157.06 → 132.23 |
| Pairs 10 | 14,452.82 → 4,429.07 | 2,130.98 → 817.68 | 1,354.47 → 490.54 | 199.38 → 133.16 |

## Correctness and real projects

* The unit tests count substitutions, callback reads and stored entries through 2,048 calls, compare flat and repeated values at exhaustion and extend the recursive graph test. [Safety cases](../../../compiler/test/safety.mjs) check order, repeated and distinct actuals, copies, unsafe sources, imports, re-exports and printed signatures. [Installed packages](../../../compiler/test/packages.mjs) check a renamed export with an action in either callback position and a pure control.
* [Parity](parity.json) covers 7,500 old/new reference evaluator comparisons of answers, effects, budgets and size checks, including contexts, catch modes, opacity, ownership, cleanup, adapters and low fuel. [The driver](parity.mjs) also compares both Rust and both reference checkers on 216 programs in three declaration orders, locally and through two renamed re-exports. All matched, with 90 accepted, 126 refused and 540 printed signatures.
* [Original conform results](equivalence.json) matched across 5,198 examples and 527 project entries, including diagnostics, spans, advice, editor models and signatures. The [1,000 context and 640 depth cases](limits.json), [2,592 declaration orders](orders.json) and [248 recursive controls](rings.json) also matched. All [3,960 editor comparisons](editor.json) matched fresh checks through edits, broken dependencies, export removal and restoration. All 527 unchanged repeats parsed and checked zero files.
* [Staged builds](modules.json.gz) produced byte-identical output for all 2,907 files in 13 packages. All 520 distinct source contents had identical normalized CLI output, including 460 accepted and 60 refused. The staged and conform drivers use different dependency environments and count different populations. Total retired instructions moved from 78.550B to 78.520B (−0.038%). 239 entries increased. Median peak RSS moved from 12.742 to 12.641 MiB. Eleven paired repeats of six controls ranged from −0.34% to +0.29% in median instructions. [Five additional repeated checks](repeats.jsonl) include the UI SDK index at 2,700M → 2,694M instructions, 1,113 → 1,052 ms elapsed and 89.84 → 89.69 MiB. These results do not establish a general project speedup.
* [Full verification](verify.txt) passed all 47 groups and setup, 78 commands in 701.79 seconds. This includes 78 Rust unit tests, 1,717 reference parity programs, 4,152 safety and control programs, installed packages and all 16 bounds cases. The outer zsh wrapper attempted to assign its read-only variable `status` after the verifier finished. The verifier wrote the success checkpoint after the bounds group. A separate comparison against that checkpoint confirmed zero changed inputs.

## Separate recursive control

[This higher-order ring](recursive.py) passes a callback and two lists around the cycle. The last helper calls the callback with its first list twice. All runs diagnose mutation. [Raw observations](recursive.jsonl) give one uninstrumented pair in the units above followed by two instrumented walks in the column order of `work.jsonl`.

| Helpers | Million instructions | CPU ms | Wall ms | Peak MiB | Run iterations | Calls to `tainted` both |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 2 | 84.77 → 83.25 | 9.41 → 8.71 | 11.38 → 10.75 | 9.44 → 9.28 | 127 → 103 | 11,358 |
| 3 | 1,401 → 1,399 | 120 → 141 | 122 → 143 | 9.56 → 9.52 | 549 → 381 | 548,514 |
| 4 | 64,702 → 64,738 | 5,484 → 6,113 | 5,520 → 8,256 | 9.88 → 9.61 | 1,849 → 995 | 26,432,442 |

At four, the largest deferred block shrinks from eight to one, but the total cost remains about 65B instructions. The [sampled stack excerpt](confine.txt) from macOS `sample` at 1 ms for one second places all 619 checker-thread samples under `after_walk → gives → tainted`. The independent counters show about 48× as many confinement visits per level on both builds. [Confinement](../../../compiler/src/check/confine.rs) follows argument flows and avoids memoizing negative results that reached a busy symbol. That separate recursion remains expensive. The probe stops at four to bound resource use. The wall time difference here is one loaded-host observation.

## Reproduction

Use the checkout containing this change, installed dependencies from the full check and macOS for the resource measurements. The [reverse patch](baseline.patch) reconstructs only the changed implementation files in a **temporary copy**, preserving the preceding uncommitted mutation optimization. The performance drivers identify binaries or reference value sources by SHA-256. Build paths may affect binary hashes. The profiling driver injects counters into two more scratch copies. The inherited project drivers stage their own builds.

```sh
set -e
D=eval/results/recursive-shared-list-2026-12-20
B=eval/results/app-work-2026-12-19/boundaries
E=eval/results/deferred-runs-2026-12-20
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
mkdir -p "$T/old/compiler" "$T/old/ref"
cp -R compiler/src compiler/Cargo.toml compiler/Cargo.lock compiler/build.rs compiler/build-lib.mjs "$T/old/compiler/"
cp -R ref/src "$T/old/ref/"
ln -s "$PWD/ref/compile" "$T/old/ref/compile"
ln -s "$PWD/ref/node_modules" "$T/old/ref/node_modules"
patch -s -d "$T/old" -p1 < "$E/baseline.patch"
(cd "$T/old/compiler" && cargo build --locked --release --bin rxc)
(cd compiler && cargo build --locked --release --bin rxc)
old="$T/old/compiler/target/release/rxc"
new="$PWD/compiler/target/release/rxc"
python3 -B "$E/scale.py" rust "$old" "$new"
python3 -B "$E/scale.py" ref "$T/old/ref/src" ref/src
python3 -B "$E/profile.py" "$T/old/compiler" compiler "$old" "$new" "$T/recursive.jsonl"
cat "$T/recursive.jsonl"
node "$E/parity.mjs" "$old" "$new" "$T/old/ref/src"
for script in equivalence limits orders cost
do
  node "$B/$script.mjs" "$old" "$new"
done
node "$D/rings.mjs" "$old" "$new"
node "$B/editor.mjs" "$new"
node "$D/repeat.mjs" "$old" "$new"
node scripts/verify.mjs full
```
