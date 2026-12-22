# Checker sharing follow-up · 20 December 2026

The starting point was the dirty checkout from [the preceding run](../checker-sharing-2026-12-20/README.md). All 110 of its input hashes matched before editing. The CLI measured here went from `29e0dfa6…` to `40437cb5…` ([full hashes](binaries.sha256)). The Rust and TypeScript changes leave the analysis limits, callback budget and v11 interchange unchanged.

## Three expensive traversals

* **Held values.** In a ring with two or three successors per source, a memo indexed by source and sorted open names distinguishes exponentially many paths even when every ordinary read drops the whole held contribution. The new proof walks every initializer and write in its own scope. It permits literals, source references, flat lists and, during read tracking, eager binary expressions. Each reachable source must itself have a successor, so even an earlier cut at an open source still gives a cut. No function can enter that closed set. Without read tracking there is no callable contribution. With tracking, the containing source takes a snapshot and factors out eager reads, including reads on list items. Its own key and origin still come from ordinary name inference. Direct export continues to ask for the actual held value.
* The proof is cached by source and tracking phase. No annotation or initial value suffices. Unknown names, parameters, potentially external sources, path writes, aliases through equations, closures, updaters and unproved expressions retain the original walk. Each expanded source occurs at most once on a path. The sum of local maximum heights bounds that path. Reuse charges this bound and counts a cut only if it fits. Otherwise source order decides the first CP-9b refusal. The eight updater rounds are unchanged.
* **Indirect calls.** A duplicate ring edge written as `[f][0](…)` sent the entire recursive group into repeated frame inference. The single-element literal at numeric zero can defer precisely the mutation row of its known local function. The probe records the inner name and still evaluates the list, index, callee and actuals. This keeps receiver and argument binding, logical callback counts and depth accounting. The transfer graph still distinguishes open ancestors. A duplicate successor now shares the same provisional row. The nine-function regression checks nine full transfers and 81 provisional contexts. Dynamic keys, several elements, spreads and unresolved callees retain the ordered fallback.
* **Renders searches.** The old count of all failed names stopped helping once 257 unrelated failures accumulated. Each provisional negative now keeps its unsettled outgoing edges for one outer search. When the cheap total bound fails, count just the reachable names, stopping at busy ancestors. Settled answers need no new frame. If this bound also fails, the ordered walk supplies the original refusal and witness. No provisional answer survives into the next search. Instance taint still uses its own logic.

Permanent tests in [the checker tests](../../../compiler/src/check/tests.rs), [mutation transfers](../../../compiler/src/check/mutations.rs) and [safety](../../../compiler/test/safety.mjs) include work counts, ordered diagnostic lines and witnesses, exact printed type rows, unsafe callback injections, a harmless sibling selection, a copied argument and the original callback refusal.

## Bounded scaling

Release CLI, one process per input. Times are seconds and RSS is peak MiB from macOS `/usr/bin/time -l`. Wall times include startup and other concurrent work. The timer rounds to hundredths. Use retired instructions for short cases. [Before](base.jsonl), [after](final.jsonl), [longer fan runs and TypeScript](extra.jsonl) and [fallback and depth probes](residual.jsonl) record the samples.

| Family | Before | After | Outcome |
| --- | --- | --- | --- |
| Typed, 2 operands, 18 sources | 0.20 s, 200.66 MiB | <0.01 s, 9.20 MiB | clean |
| Typed, 2 operands, 21 | stopped at RSS limit | 0.01 s, 8.95 MiB | clean |
| Typed, untyped, fn-local and any lists, 2 and 3 operands, 30 | skipped | 9.22–9.48 MiB | all clean |
| Same eight variants, 60 | skipped | 9.95–10.41 MiB | all clean |
| Indirect 10 | 1.04 s, 13.02 MiB | 0.04 s, 9.95 MiB | mutation on line 15 |
| Indirect 11 | stopped at 8 s | 0.05 s, 10.20 MiB | mutation on line 16 |
| Indirect 12 | stopped at 8 s | 0.03 s, 9.95 MiB | callback limit on line 2 |
| Indirect 13 | <0.01 s | 0.01 s | same refusal on line 2 |
| Fan 21 | 0.09 s, 1.660 billion instructions | 0.12 s, 1.660 billion | 21 mutations |
| Fan 22 | 10.81 s, 197.15 billion | 0.12 s, 1.75 billion | 22 mutations |
| Fan 24 | 41.77 s, 588.81 billion | 0.12 s, 1.90 billion | all 24 lines 103–126 |
| Fan 32 | skipped | 0.17 s, 2.54 billion | 32 mutations |

The TypeScript reference finished indirect 11/12/13 in 0.48/0.31/0.17 s. The earlier reference reached the 12 s cap even at 7 and 9. Reference fan 21/22/24/32 still took 7.90/9.62/10.77/10.54 s including Node startup. Its instruction counts rose from 157 to 232 billion over that range. Reference 60-source samples took 0.14–0.15 s at 123–125 MiB. The two checkers agreed on all measured candidate depth boundaries for typed and list pairs at 127–129 and typed triples at 84–86. Five of six earlier native refusals completed with matching locations. The 85-source triple reached the RSS cap.

**Scope and remaining risks.** No equality claim is made against a run that was stopped or skipped. The shortcut requires a closed proof. The general busy-set memo can still grow exponentially with real callback writes or other unproved values. An actual later updater returning an action in the list ring kept the same single `EFFECT_WRITES_OWN_SOURCE` at 6/9/12/15. Candidate RSS grew from 11.70 to 24.42 to 88.25 MiB at 9/12/15. Larger callback rings were deliberately skipped. More general indirect calls can still require expensive fallback inference. A large single reachable taint group may still exceed the depth proof. These paths preserve the existing analysis.

## Guard experiments

The suite caught 11 of the 14 paired edits, up from the review’s three. All 11 retained edits changed the expected result in each language independently. The three surviving guards were removed. [Paired mutations](mutations.jsonl) use [the edit list](mutants.json) and the private snapshot before simplifying guards. Each build changes both implementations together. The early runs used the new guard regressions while additional performance cases were being added. The final [independent replay](active.jsonl) uses the exact final tree and compares each language separately to the clean native output on 13 focused tests. The replay adapts m1 to the reachability check and m8 to the simplified fuel guard.

| Mutant | Why the outcome matters |
| --- | --- |
| m1, m2 | The deep repeat must still refuse. Two sinks report `RENDERS_ESCAPES` on exactly lines 3 and 4 with the same first witness. Reusing a provisional negative across searches loses the second. |
| m3 | A factory with a forward helper needs a fresh capture at each lifetime. Reuse loses the shorter instance on line 13. |
| m4, m14 | A recursive helper reached while a different result mode is active can leave a partial tail. Publishing it drops `REGION_ESCAPE` on line 9. |
| m5, m6 | Record and field modes differ. A cyclic alias must retain both slots `f0` and `h`. |
| m7, m8 | Hits must spend the original forwarding fuel. The review's star case at index 2 (id 2893) requires four ordered pairs of `=a`, `=b` in P and `row`, `both` in Q. The test checks the full printed type rows and signature parity. |
| m11 | Calling the first result and storing the second require distinct tail modes. The reduced case loses the single escape on line 7 when the mode is dropped. |
| m16 | The supplied edit moves the path test **and drops its cut increment**. The star case detects the lost increment. This gives no evidence that order alone matters. An active key already missed on entry, fuel only decreases and the nested same-key visit cannot publish. The path test and cut remain together. |

Three guards were removed in both implementations. For **m9**, a partial positive-to-zero read spends a positive cost that cannot fit again. A subsequent zero-start read stays at zero. For **m13**, an equation stays seen for the rest of the capture walk, and its first expansion already contributed its captures. For **m15**, repeated owned selections in the same lexical tail see the same binding. No keeper is published within this collection, and a factory boundary still clears completed tails before and after lifetime remapping. Recursion and factory guards remain.

[The result-mode generator](result-mode.mjs) replays the review's store family with seed 101 and isolates the reference edit. [The ten changed inputs](result-mode.json) have ids 28, 147, 178, 181, 188, 204, 401, 441, 631 and 683. Across all 752 inputs both native versions agreed with each other, as did both unmutated references. Ids 324, 404 and 566 have pre-existing Rust/reference ordering differences among identical diagnostics. Counts, locations, messages and signatures agree. These differences were left unchanged.

## Verification and real projects

* [Full verification](full.log) passed 78 commands in 769.56 s, including all 47 groups. [Checkpoint](checkpoint.json) matched all 2,698 inputs. [Safety and Cargo](verification.txt) include 4,203 programs in both checkers and 83 passing unit tests. [Reference typecheck](typecheck.log) passed separately.
* [Equivalence](equivalence.json) matched the entire parsed conform output on 5,198 generated cases and 527 project entries. Two attempts using Node synchronous pipes timed out on candidate input. All 82 candidate batches completed separately with regular files and a 4 s cap each. [Regular-file transport](file-io.mjs) then completed the unchanged paired driver with its original 90 s per-call timeout. The precise cause of the pipe failures is unresolved. [Reference replay](replay.log) agreed on diagnostic code sets. [Limits](limits.json), [order](orders.json) and [recursive rings](rings.json) matched on another 1,640, 2,592 and 248 cases respectively.
* [Prior controls](controls.json) passed all 1,786 cases, including 26 printed signatures. [Targeted checks](targeted.json) matched on 600 additional examples, with 240 callback injections, 192 exports, 72 ordinary cycles, 72 direct or indirect mutation variants and 24 repeated capture selections. These two in-process reference drivers use a larger Node stack. The safety suite and standalone reference probes used the default.
* [Installed packages](installed.json) passed six consumers through both source and installed imports, comparing both binaries and the reference. [Editor](editor.json) matched fresh checks on all 3,960 requests over 527 entries.
* [Project costs](cost.json.gz) cover 13 packages with 2,907 byte-identical artifacts and 520 identical normalized check results, 460 clean. Retired instructions totaled 78,664,980,888 before and 78,588,363,929 after (−0.097%). Mean per-process peak RSS was 22.55 and 22.48 MiB respectively. [Eleven alternating pairs](repeat.json) for each of the 97 entries shifting at least 3% in either initial metric put the median instruction changes between −4.70% and +2.47% and RSS changes between −4.31% and +2.78%. Treat project-wide cost as essentially flat.

## Reproduction

From the checkout root, with dependencies for the full verifier and project fixtures installed and the locked Cargo dependencies cached, run

```sh
bash eval/results/checker-followup-2026-12-20/repro.sh
```

This run used an Apple M4 Pro, macOS 27.2.1, Rust 1.99.1 and Node 26.15.1. The driver relies on macOS time and ps, Python 3, native Node TypeScript support and earlier in-tree measurement drivers. The checkout HEAD was `0210027b3eed36c71b82122877ec971f113bc891`. Use the [input hashes](candidate.sha256) to identify the dirty candidate. Build paths may affect executable hashes.

The [driver](repro.sh) prints a fresh temporary directory. It applies the [baseline](baseline.diff.gz) and [guard](guards.diff.gz) reverse patches only to private copies. The optional argument `snapshot` stops after restoration and verification of the preceding candidate hashes. Both restored trees matched the scratch sources used here. The individual commands ran separately, with some overlap. The combined driver was syntax-checked and its snapshot mode exercised. Remove the printed directory after reviewing a rerun. [The validation script](summary.py) checks the measured outcomes, mutation results, comparisons and checkpoint and emits [a summary](summary.json).

[The process wrapper](bounded.py) runs each probe in its own group and kills remaining group members on exit or a limit. It samples aggregate RSS roughly every 90 ms plus process-list overhead. Peaks can overshoot, as in the 783 MiB sample at the 512 MiB threshold. Native stress samples use 8 s and 512 MiB. Extra native fan pairs use 55 s and 850 MiB. Other individual extra probes use 12 s and 850 MiB. Rerun times depend on machine load. No multi-gigabyte baseline held run was attempted.
