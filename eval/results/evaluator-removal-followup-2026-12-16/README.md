# The review after the evaluator was removed: before and after (2026-12-16)

The evaluator stays removed. This is what a review of that removal found, what
changed, and the evidence. The rules: [spec/14-analysis.md §9](../../../spec/14-analysis.md).

*Before* is the compiler the review read (`rxc` `dedca503d7b1…`, its sources in
`sources-before.tar.gz`). *Now* is `rxc` `419c672a1140…`.

| file | what |
|---|---|
| `sources-before.tar.gz` | compiler, reference, runtime, tooling and docs before this work |
| `logs/checkers-before-and-now.log` | the review's 78 programs, both compilers |
| `logs/browser-before.log`, `logs/browser-now.log` | the same programs run in Chromium |
| `logs/seeded-now.log` | the seeded runs, the fresh seeds included |
| `logs/final-suites.log`, `logs/hosts-and-tooling.log` | the suites on the final build |
| `logs/solid-primitives-upstream.log` | the 3 704 upstream tests, upstream's code then the port's |
| `logs/signature-sizes.log` | the ports' printed signatures, before and now |
| `misuse/` | the 870 rows, and `vs-before.json` |

## The review's programs

`ref/soundness/followup.mjs`: 54 with a fault, 24 valid.

| | faults accepted, before | now | valid accepted, before | now |
|---|---|---|---|---|
| a callback's promise (25 + 12) | 16 | 0 | 8 | 11 |
| a shared list (16 + 7) | 13 | 0 | 5 | 7 |
| an id lost between two clicks (13 + 5) | 6 | 0 | 2 | 5 |

The valid one still refused hands over a field that the callee never reads: a
restriction, listed in `known-refusals.json`.

**At run time** (`compiler/test/followup.mjs`, two clicks in Chromium). *Before*
compiled 35 of the faults, and 34 show: an unhandled rejection, a list changed
under its reader, or one id sent twice. The other is harmless as compiled (a
template prints a record as JSON and never calls its `toString`). The 19 faults
*before* refused, and all 54 *now*, are not compiled: there is no runtime
evidence for those. The 23 valid programs accepted now run as meant.

## Precision

Valid programs refused, *wrongly / for their form*, on the same seeds. Wrongly is a
defect. For their form is the rules' deliberate price.

| run | before | now |
|---|---|---|
| `handlers`, fixed (768 valid) | 63 / 325 | 63 / 275 |
| `handlers`, seed 2 (5 071) | 417 / 2 102 | 417 / 1 772 |
| `handlers`, seed 717171 (5 049) | 397 / 2 039 | 397 / 1 715 |
| `handlers --modules`, seed 3 (5 129) | 401 / 2 243 | 401 / 2 235 |
| `props`, fixed (469 programs) | 43 / 156 | 42 / 156 |
| `props`, seed 818181 (1 569) | 92 / 520 | 90 / 513 |
| `props`, seed 919191 (1 569) | 85 / 534 | 80 / 526 |
| `props --extended`, seeds 2, 3, 2027 (30 030) | 824 / 12 368 | 820 / 12 186 |

No seeded run accepts a fault or tells the two checkers apart. These corpora did
not have the review's patterns, which is why they passed before too. No ceiling
was raised.

## Solid Primitives

The 15 tests (dismissable 6, floating 4, rootless 4, tween 1) failed because a
waiting setup call read its arguments tracked: a value an argument had only
peeked at ran them again and disposed what they had made, the caller's roots
included. They failed before the evaluator was removed too. The other 6
(analytics 5, raf 1) were the port's own. All 3 704 pass; upstream marks 4 more
TODO.

## Misuse benchmark

870 rows, 0 differ from the run before in diagnostics, TypeScript or runtime
outcome. It has none of the review's patterns, so it shows nothing was lost, not
that anything was gained.

| | reviewed | generated | permissive |
|---|---|---|---|
| mistakes caught | 148 / 229 | 116 / 228 | 104 / 228 |
| missed | 80 | 111 | 123 |
| missed and silently wrong at run time | 52 | no evidence | 65 |
| controls with a new RX diagnostic | 0 / 60 | 6 / 60 | 0 / 60 |

In the generated mode no control compiles, so its 288 rows have no runtime
evidence. A mistake that is refused is not compiled and has none either.

## What does not pass, and is not from this work

- `bench/run.mjs --check --strict`: two counts of hand-written `.d.rx` words
  (query-mutation 27, recorded 26; sequential-awaits 3, recorded 0), as before.
- `ports/audit/test.mjs` (not in CI): 39 hosts' verification records are stale.
  They were recorded on 2026-12-13, and the tool that records them changed on
  2026-12-15. The one this work made stale (`analytics-platform`) was
  recorded again.

Two tests depended on the machine. `ui-sdk`'s `scrolling` compared a snapshot one
frame after mount, where upstream's own copy gives either of two values; it now
waits for the measurement. The port's upstream `tween` test missed its tolerance
once under load (59.42 for 60 ± 0.5), then passed 8 of 8 alone and in the full run.

## Known limits

- A queue copies its list on every operation: about 1 µs at 1 000 items, 5 µs at
  10 000, 105 µs at 50 000. Upstream changes it in place.
- What a JavaScript declaration says is believed. `sortable-platform.js`'s
  `arrange` is declared `pure` and sorts in place when its caller asks.
- `LOST_UPDATE` does not see a source written by an action of another module.
- A copy made by a function of another module is not known to be new, so
  changing it is refused.
- Rejecting functions kept in a list are refused even when each is awaited.
- Packages have to be rebuilt: `rx-signature` is 3, and another version is
  refused with both versions and the command.

## Again

```sh
(cd ref && npm run soundness && npm run focused && npm run equiv && npm run bounds)
(cd ref && npm run handlers -- --seed 717171 --cases 10000)
node compiler/test/followup.mjs                  # RXC=<an rxc built from sources-before> for the faults
node compiler/test/ssr-setup-wait.mjs
(cd ports/solid-primitives && npm run upstream)
MISUSE_OUT=<dir> node bench/misuse/run.mjs --jobs 3
```
