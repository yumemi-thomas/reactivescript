# Compiler and editor measurements

[Interactive comparison](performance.html) · [Module probes](README.md) · [Application authoring and maintenance](../README.md)

**Retired instructions fell 63.2% for selection and 91.9% for props.** The 10× goal for selection would put the whole command near 43 million instructions. With the changes here, the command spends about 56 million just starting, loading and checking its dependency. The selection module still accounts for another 101 million. The largest remaining costs are finding dropped rejections, walking declarations, checking held updates and determining what a call can retain.

## Which work is counted

The original “427 million” was a fresh `rxc check --json ports/kobalte/src/selection.rx`. It loads and checks the 174-line selection module, the 43-line i18n module and their two JavaScript declarations, constructs the result and exits. It includes all the helpers and both exported factories. Props uses `ports/solid-primitives/src/props.rx`, utils and three declarations. Both commands have handwritten declarations. Neither launches TypeScript or executes the host, the application or an editor.

Three frozen release binaries ran on the same Apple M4 Pro with macOS 27.2.1. **Initial** is the earlier v10 checker (`1760b47f`). **Before** is the v11 checker with the safety, authoring and package work immediately before optimization (`5ff93199`). **After** is optimized v11 (`92bb6725`). The [measurements](timing.json) include complete SHA-256 digests and samples. The comparisons below use Before and After unless all three stages are shown.

| Fresh CLI check | Initial | Before | After |
| --- | ---: | ---: | ---: |
| Selection, million instructions | 316.61 | 425.72 | 156.65 |
| Selection, CPU ms | 30.73 | 39.71 | 17.91 |
| Selection, elapsed ms | 32.47 | 41.33 | 19.64 |
| Props, million instructions | 6,513.14 | 5,153.90 | 417.23 |
| Props, CPU ms | 507.42 | 414.38 | 41.59 |
| Props, elapsed ms | 509.18 | 416.34 | 43.35 |

The [timing driver](timing.py) primes each binary, rotates the order and reports medians of 11 fresh processes per stage. It times the direct command and collects child user plus system CPU. A separate `/usr/bin/time -l` run collects retired instructions and must print identical output. Cold means a new process with the filesystem cache warm. These figures exclude compilation of the compiler itself.

### Reading these results

The historical samples above are for the named binaries. The independent review reproduced
the large instruction reductions. These were unusually expensive inputs. Across 520 files,
the median per-file improvement was 1.56× and the ratio of totals was 2.21×. For 158 files
the optimized check used fewer than 40 million instructions, close to process startup cost.
Elapsed time includes scheduling delays. The recorded machine load ranged from about
2.5 to 7.7, so small wall-time differences are hard to interpret even with rotating runs.
CPU time counts work on the processor. Peak RSS measures resident memory at its highest
point and varies between runs. The reviewer saw roughly 105 MiB at the high end for all
three builds, above the roughly 90 MiB recorded here.

The 256-import package is a synthetic stress test. In the same fixture with eight imports
the repeated request went from 0.64 to 0.51 ms. Neither case measures a full editor session.

### What would it take to reach 10×?

In the [smaller selection inputs](scaling.json), launching `rxc serve` with no requests took 21.7 million instructions. Checking an empty file took 23.1 million. With launch cost unchanged, the original 10× target would leave about 21 million for all remaining work. The optimized command would need to cut roughly 85% of that remaining work.

Keeping only the selection imports, types and small utilities already cost 54.6 million. Adding `createSelection` brought that to 140.0 million. Adding only `createSelectableItem` instead brought it to 69.9 million. Together they took 154.8 million. These are individual fresh checks in a temporary directory. The outcomes agreed on all six inputs. Removing one factory can change which facts the other checks need, so the differences are estimates of marginal cost.

## Where the savings came from

Sampling showed several analyses rebuilding the same value and then inspecting one fact, such as whether a call waits or can fail. On props, discovering callback positions while the function graph was still being built also repeatedly visited whole bodies. On selection, checking dropped rejections was the largest single cost.

The [phase driver](phases.py) builds temporary copies and requires every instrumented run to print the same check result as its matching release. The [measurements](phases.json) use the median of three samples at each boundary. Buckets count work between marks and exclude printing the measurements, final CLI output and process teardown. They are approximate and can sum to a slightly different total than the uninstrumented binaries.

| Work, million instructions | Selection before | Selection after | Props before | Props after |
| --- | ---: | ---: | ---: | ---: |
| Startup, loading and finish | 53.1 | 36.7 | 62.3 | 46.9 |
| Imported RX module | 54.3 | 19.6 | 176.7 | 75.6 |
| **Whole entry module** | 318.8 | 100.8 | 4,910.3 | 292.5 |
| Initial walk within the entry | 33.2 | 19.7 | 1,415.0 | 98.8 |
| Deferred checks | 37.2 | 7.2 | 404.3 | 18.8 |
| Lost updates | 47.2 | 14.5 | 504.7 | 54.2 |
| Snapshots and call rows | 1.3 | 0.1 | 1,786.0 | 11.4 |
| Dropped rejections | 113.9 | 22.1 | 373.5 | 25.1 |
| Retained arguments | 30.0 | 12.1 | 21.9 | 11.0 |
| Signature | 2.9 | 2.1 | 312.5 | 49.2 |

- Several checks can now reuse an inferred value while its inputs are unchanged. Calls share one answer for the failure, rejection and wait questions. A resolved name shares by binding. Local parameters, snapshots, nested scopes and recursive paths keep their context. The checker invalidates answers when it publishes new facts about a callable, including what it retains.
- A round of callback analysis records which facts it consulted. It repeats when a change could alter an earlier answer. Successful reads of a source can reuse analysis in the same active set of declarations. Provisional mutation analysis conservatively confirms recursive changes.
- Substitution shares immutable argument lists and avoids rebuilding unchanged paths. When a deferred argument appears twice in one traversal, the second use consumes the same analysis budget as the first. If the remaining budget is tight the checker walks it again. A depth estimate that might cross the limit causes a fresh check with the original pass boundaries. This protects both the verdict and the location of a refusal. Deep programs can pay for two checks.
- The loader shares parsed manifest content while resolving each actual installation. The type checker reuses parsed shapes. The editor indexes generated exports once per response, so looking up every imported name no longer scans the same signature from the start. None of these caches persists across unrelated compiler processes.

### What still gets copied?

The [allocation driver](allocations.py) counts requests to Rust's system allocator on the check thread from CLI entry through JSON output. It counts a reallocation once at the requested new size. Bytes are cumulative over a check, so the same storage can count more than once. Peak resident memory appears separately below. Each instrumented build had to print exactly the same result as its matching release. The [counts](allocations.json) use the middle of three runs by request count. Each request is attributed to the innermost measured operation, either argument substitution (`Value::apply`), finding the expressions behind a field path (`leaves`), or other work.

| Allocation requests | Before | [Previous optimized build](allocations-previous.json) | After |
| --- | ---: | ---: | ---: |
| Selection | 382,031 | 139,814 | 134,912 |
| Props | 5,674,742 | 424,808 | 401,361 |
| Spring | 3,077,877 | 1,268,910 | 1,242,967 |
| Kobalte index | 4,591,511 | 1,443,501 | 1,413,589 |

The previous optimized build (`9f0f9112`) consumed a list of parameter paths to look up actual arguments. Consuming a shared list cloned its paths just before discarding them. The final checker borrows the paths for lookup and copies a path when it survives into a different scope. This change removed 4,902 allocation requests on selection and 23,447 on props. Counts outside substitution stayed unchanged for all four inputs. On props, substitution still accounts for 168,619 of 401,361 requests. Reusing a whole argument list would require proving the same argument bindings, lexical depth, read dependencies and remaining analysis budget.

A [second corpus run](previous.json.gz) compared the last change directly. Its three columns are the unoptimized v11 compiler (`prior`), the previous optimized build (`before`) and the final checker (`after`). All 520 outputs and all 2,907 package files matched between the optimized builds. Instructions fell from 78.96 to 78.36 billion overall (0.75%). Of the individual checks, 416 used fewer instructions and 104 used more. Median peak memory fell from 12.58 to 12.48 MiB, with 209 individual increases.

Eleven rotating repeats put selection at 159.44 → 157.37 million instructions and props at 429.22 → 418.15 million. Peak memory rose from 12.41 to 12.55 MiB for selection and 15.88 to 16.25 MiB for props in that comparison. The largest apparent instruction increases across separate runs on issue, handler-native and lost-update-ok disappeared in the paired repeats. The UI SDK index set the highest memory reading in the main run. On repeats its median peak was 90.20, 89.53 and 89.69 MiB across the three builds. Small differences varied between runs.

## Editor latency

These are median **elapsed milliseconds** across five fresh `rxc serve` sessions per binary. An open includes process launch. Subsequent requests run in that process with overlays. Timing ends on receipt of the reply, before decoding it in Python. [Raw data](timing.json) also includes CPU and retired instructions from `proc_pid_rusage`. This measures the native editor protocol. It excludes rendering, debounce, the editor host and separate TypeScript work.

| Operation | Modules checked | Selection before | After | Props before | After |
| --- | ---: | ---: | ---: | ---: | ---: |
| Open | 2 | 46.92 | 22.58 | 415.24 | 43.22 |
| Same request | 0 | 1.88 | 1.74 | 2.79 | 2.49 |
| Edit the entry | 1 | 34.35 | 14.32 | 391.88 | 29.79 |
| Change an imported implementation | 1 | 7.68 | 4.36 | 18.63 | 10.15 |
| Add an unused export | 1 | 7.53 | 4.25 | 18.42 | 9.90 |
| Remove a used export | 2 | 38.64 | 16.36 | 287.42 | 27.85 |
| Restore it | 2 | 39.19 | 16.20 | 410.06 | 36.67 |

The driver checks the parse and check counts and the missing-export error through recovery. The [import test](barrels.py) uses the same built package in both compilers, times an open and a repeat, then checks every imported name and its trace against the actual files. It checks the line and any supplied column. With 256 names the repeat parsed and checked **zero** modules in every layout.

| Repeat with 256 imports | Before, ms | After, ms | Before, million instructions | After, million instructions |
| --- | ---: | ---: | ---: | ---: |
| Direct source | 1.70 | 1.69 | 21.79 | 21.67 |
| Source re-export | 2.81 | 2.78 | 36.25 | 35.58 |
| Installed package | 147.55 | 3.85 | 2,047.35 | 49.19 |

The [installed package](barrels.json) opened in 154.21 ms before and 10.34 ms after. Repeated requests with 8, 32, 128 and 256 names took 0.64, 3.11, 38.04 and 147.55 ms before, then 0.51, 0.83, 2.11 and 3.85 ms. The remaining work includes writing the trace into each response.

The [editor audit](editor.mjs) rebuilt 13 libraries in a temporary copy of the projects. It ran each request with an empty workspace and again with a continuing workspace in the same server. [All 3,960 pairs](editor.json) matched on every response field except the deliberately excluded work counters. That includes diagnostics, related locations, edits, mappings, signatures and watched inputs. All 527 entries were opened, repeated, shifted by a comment containing Unicode, broken and restored. Repeats parsed and checked zero modules. For 265 entries the driver also edited a source dependency, broke one of its imports, switched from document to project diagnostics, removed exports and restored the dependency. All 265 broken imports and all 265 export removals produced project diagnostics. The editor normally reports only the open document's diagnostics.

**One intermittent LSP result remains unexplained.** In the first full run, the native language server returned an empty diagnostic list for a new unsaved caller with a misspelled member. The test expected TS2551 after a CRLF line break and an emoji. All 25 isolated reruns and 10 further alternating pairs of the previous and final compilers passed. The [focused check](unsaved.mjs) opened 128 unsaved import pairs in eight fresh servers and replaced each dependency's string result with a number. [All 256 first responses](unsaved.json) gave the expected code (TS2551 then TS2339) and selected exactly the misspelling. Neither the server nor the test was changed to retry. The second full run passed this case on both backends. These results do not establish why it happened or rule out a race.

The independent review also saw no empty first pull in 240 stressed full editor runs.
The test now creates a unique shop directory per run and records transform requests
and load on a mismatch. It makes one request and fails on a mismatch. This reduces
interference and improves evidence collection. The cause remains unknown.

A separate synchronous child-process stall left `rxc` reading stdin at zero CPU.
The reviewer observed six stalls in roughly 17,000 runs. Waiting for EOF would
hang a pull, whereas the incident above returned an empty result. The native
server and synchronous test drivers now set hard deadlines and fail without
retrying. A timeout identifies the stuck operation but cannot identify its cause.

## JavaScript package declarations

A separate [UI SDK test](drafts.py) pins the optimized compiler and changes only the language-server implementation. It stages an isolated copy of `ports/ui-sdk`, removes generated drafts between trials and runs five alternating pairs. Every run must give the same bytes for all 59 drafts, the same 1,054 watched files and failed lookups, and the same CLI check output. [Samples and source digests](drafts.json) include CPU for all child processes. Parallel work can use more CPU time than elapsed time.

| Operation | Before, elapsed ms | After, elapsed ms | Before, CPU ms | After, CPU ms |
| --- | ---: | ---: | ---: | ---: |
| Draft all 59 packages | 3,312 | 2,173 | 6,460 | 5,230 |
| Verify existing drafts | 1,211 | 675 | 2,402 | 1,682 |
| Verify and collect watch inputs | 1,920 | 1,369 | 3,505 | 2,775 |
| CLI check with current drafts | 1,460 | 926 | 2,657 | 1,947 |
| CLI check after preparation, generation disabled for attribution | 250 | 250 | 248 | 248 |

Lookup and draft validation use batches of existing compiler requests. Drafts go to the parser as text, avoiding trial files. For one graph the native TypeScript SDK shares a process for reading stamps and opens a separate writer only if needed. Each import gets a fresh program, manifest set and disposable snapshot. The watch set accumulates across the graph. A losing publication retries against the updated file so parallel builds preserve each other's names. No reuse relies on a version string alone. Checking current declarations still dominates the end-to-end command on this workload.

## Wider corpus and stress tests

The [corpus runner](cost.mjs) used [separate copies](staging.mjs) of the applications, examples, benchmarks and packages with the same installed host dependencies. It rebuilt 13 native libraries with each binary. It selected 520 distinct RX files by source digest and rotated the order of the compilers on every entry with four workers. Every command ran from its own build with normal generation enabled. These totals count a fresh command for every distinct source, including repeated imports. They exclude the preparatory library builds. They cannot predict the elapsed time for one workspace build.

| All 520 commands | Initial | Before | After |
| --- | ---: | ---: | ---: |
| Billion instructions | 164.19 | 173.09 | 78.37 |
| Median peak RSS, MiB | 12.98 | 13.09 | 12.39 |
| Highest peak RSS, MiB | 89.61 | 89.28 | 89.70 |

All three stages agreed on the diagnostic codes, with 460 accepted inputs and 60 refusals. Before and After produced identical complete CLI JSON after replacing the temporary root path. All **2,907** distribution files also matched by relative path and raw SHA-256, without rewriting their contents. The [compressed results](cost.json.gz) contain output and input digests, per-entry counts and the two distribution manifest digests.

- Total instructions fell **54.7%** from Before, a factor of 2.21. The median ratio across individual files was 1.56. All 520 used fewer instructions in this run. Small changes near startup cost are within run-to-run variation. With 11 separate repeats, the visibility diagnostic took 27.73M before and 27.56M after. An unsupported `new` expression took 35.52M initially, 43.05M before and 35.66M after.
- Memory rose in 61 individual runs relative to Before. Eleven fresh checks of Kobalte's numbers and buttons tests confirmed increases of 0.25 and 0.14 MiB in median peak RSS. Selection fell from 13.09 to 12.52 MiB and props from 22.81 to 16.41 MiB. Retaining more intermediate values has a cost even when it saves CPU.

[Generated inputs](scaling.py) vary one dimension at a time. The [57 measurements](scaling.json) use a single command per cell and are useful for the shape of growth. All v11 pairs agreed on diagnostic codes.

| Workload | Size | Before, million instructions | After, million instructions |
| --- | --- | ---: | ---: |
| Selection manager copies with one set of utilities | 1 / 2 / 4 / 8 | 355 / 601 / 1,094 / 2,087 | 140 / 223 / 389 / 721 |
| Each helper calls the next twice | 16 / 32 / 64 | 146 / 703 / 2,306 | 51 / 216 / 649 |
| Same with a recursive leaf | 16 / 32 / 64 | 328 / 1,389 / 4,970 | 86 / 332 / 1,048 |
| Nested list transformations | 6 / 8 / 10 | 151 / 941 / 7,797 | 46 / 118 / 523 |
| Components forwarding ten fields | 32 / 128 / 256 | 345 / 2,609 / 8,805 | 72 / 202 / 383 |
| Fields in the input type | 128 / 512 / 1,024 | 48 / 185 / 547 | 31 / 49 / 74 |
| Recursive calls forwarding a shared list | 3 / 4 / 5 | 162 / 2,150 / 60,862 | 78 / 128 / 228 |

The recursive list cases still refuse a mutation of a source and accept a copy at every size. The nested list case at 10 levels went from about 123 MiB to 22 MiB peak RSS. At 12 and 14 the existing call budget still yields `IO_IN_FN`. Deep repeated calls can remain superlinear. The 4,096-call budget and the depth and signature limits were kept. A larger budget or a more permissive unknown answer would change safety and the measured workloads.

## Checks on sharing

[Full result comparisons](equivalence.json) include diagnostics, spans, advisories, editor data and printed signatures. Before and After matched on 5,198 development probes and 527 project entries. [Boundary tests](limits.json) also matched on 640 depth cases including 465 refusals, and 1,000 combinations of callee, caller and failure context including 494 refusals. A separate instrumented test repeated the argument transformation on cache hits and checked the result and remaining budget on 50,651 hits.

As a separate check, a temporary build of After set `self.sharing = Sharing::replay()` on entry to `Checker::checked` for every module. This forces the narrower cache lifetimes normally reserved for depth confirmation. The [5,725 comparisons](per-pass.json) and [1,640 additional cases](per-pass-limits.json) all matched normal After. That experiment tests the reuse policy separately from the other optimizations.

A [declaration-order test](orders.mjs) used 24 orderings of four declarations, with both functions and actions, three alias forms and three placements. Each case has a safe partner. One writes an independent source, mutates a fresh copy or runs a callback immediately. Its partner writes the source an effect reads, mutates a shared nested list or stores a local read beyond its lifetime. The [2,592 checks](orders.json) required the exact diagnostic code from both implementations, as well as identical complete results from the two v11 binaries. All 1,296 safe programs passed. Each of the other 1,296 produced exactly the expected error.

### What the independent review added

The 5,198 probes missed every checker invalidation removed individually in the review.
The agreement above measures output stability on that set. It cannot establish that
a cache is safe. A generated chain exposed a missed test for the first context need.
In a separate scratch build, removing only the invalidation after learning that need
made a returned reader pass without a provider locally, through an import and
through a renamed export. The [safety suite](../../../../compiler/test/safety.mjs)
now checks those cases and bounded chains of context reads, mutations, retention
and writes. Each chain has a safe and unsafe consumer, three declaration orders
and source and printed-signature checks in Rust and the TypeScript reference.

Three further scratch builds disabled one guard each. The [warm callable test](../../../../compiler/src/check/tests.rs)
then missed a pending row or a retained parameter respectively. The [recursive frame test](../../../../compiler/src/check/mutations.rs)
found sharing still enabled after a provisional answer. These are direct checks of
cache behavior. They do not establish a user-visible failure for those three changes.

A separate issue predates optimization. Both implementations accepted a setup helper
that called a named context reader without a provider. The check now follows the
invoked positions to the reader and requires its context at the setup call. The
depth checks also now refuse the ten-function ring and the 254-name argument read
through the component in every tested order. These corrections postdate the
frozen Before and After measurements above.

A paired rerun compared After (`92bb6725`) with the review fixes (`2b877300`).
Using the same [timing driver](timing.py), the median fresh check went from
156.65M to 156.84M instructions for selection and 417.33M to 417.78M for props.
The [installed fixture](barrels.py) took 0.50 and 0.51 ms per repeat with eight
imports, and 3.91 and 3.96 ms with 256. These small elapsed differences are
within ordinary variation. The one-minute load average was about five during
the timing run.

The depth check revisits calls that close a cycle once the bodies are available.
That work is visible in the [scaling cases](scaling.py). Forwarding a shared list
around a five-function cycle rose from 227M to 318M instructions. The 64-level
branching chain with a recursive leaf stayed near 1.05B. Those are single runs
per input. The historical tables and raw files above still describe the original
builds.

### Original follow-up experiments

- Removing invalidation when retention grew still passed the 5,198 probes. It changed four project signatures, losing facts about forwarded or escaping callbacks. A minimal reproduction then let `forward(() => n, register)` send a local read to longer-lived storage. The release invalidates on that change. [Regression tests](../../../../compiler/test/safety.mjs) cover aliases, fields, actions and an immediate safe consumer.
- Reusing all outer answers inside a nested inference changed a published path in the scroll module and tripled work on spring. The release restricts hits to the appropriate scope. Keeping the context distinction costs less than undoing an incorrect signature in every importer.

The v11 update also fixed issues outside the frozen sets. Forwarding a type and a value with the same spelling now preserves both even when only the type changes. A cycle of forwarded types terminates. The declaration reader handles non-ASCII whitespace before a row. These cases can change a previous verdict or replace a crash. The [safety suite](../../../../compiler/test/safety.mjs), [contract tests](../../../../compiler/test/contracts.mjs) and [installed-package tests](../../../../compiler/test/packages.mjs) cover these changes. TypeScript still rejects duplicate forwarding lists in some combinations. Defining the type beside the value or forwarding both from the same module avoids that TypeScript restriction.

The optimization introduced no author syntax, diagnostic code, signature version or runtime change. Relative to Before, Rust source under `compiler/src` grew by 572 lines including comments and unit tests, or 488 after excluding blank and full-line comment lines. The TypeScript reference under `ref/src` grew by 16 lines, and the three language-server files for generation grew by 68. Rust uses `rustc-hash`, already in the lockfile, for compiler-controlled identifiers. The principal complexity cost is the fast path and its depth confirmation. The reductions are in repeated analyses, copies, TypeScript sessions and compiler launches.

The original optimization round’s `node scripts/verify.mjs full` run passed all 47 groups and 78 commands, including 3,625 safety programs checked against both implementations.

## Reproducing the measurements

Use a checkout with the same dependencies and ports installed. Run at its root with `INITIAL`, `BEFORE` and `AFTER` set to the paths of the three release executables. `OLD_SDK` and `NEW_SDK` point to the two language-server directories with matching dependencies. For the optional previous-build comparison, set `PREVIOUS` to the release built just before the final path borrowing change. Historical binaries are identified by digest and are omitted. Timing and instruction counts use macOS. The editor and equivalence checks do not need performance counters. `BEFORE_SOURCE` is the previous compiler directory containing `Cargo.toml` and `src`. Omit its pair of arguments to profile the current compiler alone.

```sh
d=eval/results/app-work-2026-12-19/boundaries
python3 "$d/timing.py" "$INITIAL" "$BEFORE" "$AFTER"
python3 "$d/phases.py" "$BEFORE_SOURCE" "$BEFORE" compiler "$AFTER"
python3 "$d/allocations.py" "$BEFORE_SOURCE" "$BEFORE" compiler "$AFTER"
python3 "$d/scaling.py" "$INITIAL" "$BEFORE" "$AFTER"
python3 "$d/barrels.py" "$BEFORE" "$AFTER"
python3 "$d/drafts.py" "$AFTER" "$OLD_SDK" "$NEW_SDK"
node "$d/cost.mjs" "$INITIAL" "$BEFORE" "$AFTER"
# Optional comparison against the previous optimized build
node "$d/cost.mjs" "$BEFORE" "$PREVIOUS" "$AFTER" ports/ui-sdk/src/index.rx ports/tracker/packages/features/src/issue.rx ports/tanstack-solid-query/test/gaps/handler-native.rx ports/tanstack-solid-query/test/gaps/lost-update-ok.rx
node "$d/equivalence.mjs" "$BEFORE" "$AFTER"
node "$d/limits.mjs" "$BEFORE" "$AFTER"
node "$d/orders.mjs" "$BEFORE" "$AFTER"
node "$d/editor.mjs" "$AFTER"
node "$d/unsaved.mjs" "$AFTER"
```
