# createEdits, advice on early writes, kept values, `key`: before and after (2026-12-16)

*Before* is the checkout as this work found it, uncommitted changes included. *Now* is the same checkout with this
work. Nothing was committed. Solid is the pin, 2.0.5 at `c6b6898`.

| file | what |
|---|---|
| `logs/suites.log`, `logs/ports.log` | every job of the workflows that runs here, then the ports; one line each |
| `logs/full/` | the whole output of the jobs that failed |
| `before/new-scenarios-on-the-old-build.txt` | the new scenarios on the old build |
| `schedules-*.json` | random schedules: `createEdits`, its broken variants, and `guess` |
| `edits-app.txt`, `edits-example-vite.txt` | the example app: 82 checks, then built by Vite and driven in Chromium |
| `tracker/` | the tracker's tests, before and after the fix the new advice led to |
| `diagnostics/` | both checkers over the same 1,043 modules |
| `snapshot-cost.*`, `speed/` | costs |
| `misuse/` | the misuse benchmark, its raw rows in `jobs/` |

## Edits that overlap

`compiler/test/edits-schedules.mjs`: each seed is one page with up to ten edits, filter changes, reloads and
dismissals. Answers are late, out of order, stale or failed, and about one request in eight is never answered. After
each step the screen is compared with a model written apart from the library.

| | schedules | requests never answered | wrong |
|---|---|---|---|
| `createEdits`, development | 3,000 | 3,297 saves, 1,411 reads | 0 |
| `createEdits`, production | 3,000 | 3,300 saves, 1,399 reads | 0 |
| `createEdits`, all answered | 1,000 | none | 0 |

The same 1,000 seeds with one part of the library broken, to show the model sees it:

| what is broken | schedules found wrong |
|---|---|
| an accepted edit is dropped when the server says so | 621 |
| the last list to arrive wins | 227 |
| a failed re-ask counts as the edit's failure | 169 |
| the rows are the answer's own objects (Solid's keyed stores, seed 59) | 10 |
| the failure waits with the rows | 681 |

`guess` with a `refresh`, on those seeds, shows a refused edit at 4,645 of 40,323 steps, and ends 613 schedules on wrong
rows. With every request answered, 8 of 1,000 end wrong. It also shows an edit while another list loads, where
`createEdits` waits.

## Fails before, passes now

| | before | now |
|---|---|---|
| S-action-8: advice on three early writes; three stale reads refused | none of the 6 | all |
| S-snapshot-1: a record, a list and a nested value after a later path write | the later value | the value taken |
| S-region-18: `key` starts the component over | the old state stays | starts over |
| tracker: a second card dragged while the first move is still out | moves the first card again | moves the second |
| S-flush-2: an error written once, with `onFlush` | passes | passes |

S-flush-2 passes before because the runtime did this already. It was the guides that told people to write twice.

The tracker bug was found by the new advice: `dragging := null` was held by the drop's `move`.

## Diagnostics

Both checkers on the old sources, 1,043 modules: no error gained or lost. 31 new pieces of advice, all
`WRITE_BEFORE_AWAIT`. I read each one outside the `c2-census` fixtures: every one is a write that does show late. None
is on a write that has to land with the answer.

## Costs

| | before | now |
|---|---|---|
| check the 47 examples | 115.6 ms | 117.0 ms |
| check the ports' 200 modules | 11.55 s | 11.78 s |
| check 1,051 modules in the editor, cold | 131.8 ms | 128.8 ms |
| 35 programs compiled for the browser, gzipped | 63,859 B | 63,904 B (31 unchanged) |
| web runtime, gzipped | 14,736 B | 15,177 B |
| server runtime, gzipped | 11,708 B | 11,756 B |

Keeping a value (`snapshot-cost.mjs`, milliseconds):

| rows | one row | a fresh list | a list read before | `structuredClone` |
|---|---|---|---|---|
| 1,000 | 0.001 | 0.36 | 0.88 | 0.81 |
| 10,000 | 0.001 | 4.4 | 12.2 | 8.8 |
| 50,000 | 0.002 | 23.5 | 80.7 | 47.8 |

## Misuse benchmark

870 rows, 0 differ from the run before this work, in diagnostics or at run time (`misuse/compare.txt`). No control has a
new diagnostic. It has none of the mistakes this work is about, so it shows that nothing was lost, not that anything was
gained. `bench/misuse/report.mjs` writes over `bench/misuse/REPORT.md` and `results/results.json` even with
`MISUSE_OUT` set: the recorded ones were put back, byte for byte.

## What does not pass

Not from this work; each was checked on the old tree:

- `bench/run.mjs --check --strict`: two counts of hand-written `.d.rx` words (query-mutation 27, recorded 26;
  sequential-awaits 3, recorded 0).
- `ports/audit/test.mjs` (not in the workflows): stops at `a11y-platform.js`'s stale verification record.

Failed at first, and fixed:

- The language server's test took the first RX diagnostic in `examples/shop/cart.rx`, which is now the new advice. It
  takes the error.
- `ports/ui-sdk`'s upstream run: 7 of 1,427 failed. The cause is older than this work: its adapter did not know signature
  v3's `export name: io fixed value(…)`, so it left those names out. The adapter and the signatures are the same on the
  old tree, where the run itself was not repeated. One pattern was corrected, no test was changed, and all 1,427 pass.

## Not run

- GitHub's own runners, Linux and Windows builds, and browsers other than Chromium.
- `pnpm run generate` for tree-sitter. Its corpus passes, and the same 431 of the repository's files fail to parse as
  before. The five new library and example files parse.
- The suites were not repeated after the last edits, which are to tests and one line of the tracker. Those were run alone.
- Agents writing programs with the new guides: there is no evidence yet that people or models make fewer mistakes.

## Again

```sh
node compiler/test/edits.mjs
node compiler/test/edits-schedules.mjs 3000 --controls
node compiler/test/edits-schedules.mjs 3000 5001 --prod
node compiler/test/edits-schedules.mjs 1000 --guess
(cd ref && npm test -- S-action-8 S-snapshot-1 S-region-18 S-flush-2)
(cd ports/tracker && node build.mjs && node test.mjs)
node eval/results/edits-advice-snapshots-key-2026-12-16/speed/compare.mjs <old checkout> .
```
