# Fixes after the review of edits, advice, kept values and `key` (2026-12-16)

*Before* is the checkout as the review read it, uncommitted changes included. *Now* is the same checkout with these
fixes. Nothing was committed. Solid is the pin, 2.0.5 at `c6b6898`. The review's subject is
`../edits-advice-snapshots-key-2026-12-16/`, which is unchanged.

## What was wrong, and what is there now

| finding | now | checked by |
|---|---|---|
| 1. `createEdits` given a record as its `key` (the filters): after a change, the old filter's answer is taken for the new one's | the key is copied when it is asked with | `compiler/test/edits.mjs`, `edits-schedules.mjs --record` |
| 6. a list that never answers cannot be recovered from | `reload()`, or a newer answer, brings it back; schedules also leave first lists unanswered | `compiler/test/edits.mjs`, `edits-schedules.mjs --record` |
| 2. a callback of `map` or `forEach` that awaits, or returns a closure, reads the live value | it reads the value taken, in every runtime | `scenarios/S-snapshot-2.md` |
| 3. a kept record equals the store's row until an edit | never equal, from the first run; `KEPT_IDENTITY` advises where one is compared | `scenarios/S-snapshot-3.md` |
| 4. compiled code and runtime of different versions | one number, checked as each module loads, on both sides (CP-4f); an action failure nobody caught is printed (AC-7a) | `compiler/test/runtime-abi.mjs`, `edits-vite.mjs` |
| 5. `LOST_UPDATE` where the second write comes after the last `await`: after a `try`, in its `catch` or `finally` | accepted | `scenarios/S-action-9.md` |
| 7a. no early-write advice on inline actions and on writes through a prop | advised (AC-1c) | `scenarios/S-action-9.md` |
| 7b. a record as a component's `key` | refused: `KEY_NOT_SCALAR`, by the compiler when the type is known, else when the key is read | `scenarios/S-region-19.md` |
| 7c. A→B→A before B loads starts A over | Solid's own behaviour, recorded as DV-34, not worked around | `keyed-back/`, `ref/oracle/repros/dv34-keyed-back.mjs` |
| 7d. `issues key id = edits.value` undocumented | documented and tested | `packages/edits/README.md` |

## Files

| file | what |
|---|---|
| `cases/` | small programs per finding, on the old and the new checkers |
| `before/` | the new scenarios on the old build; the same random schedules on the old package |
| `schedules/` | random schedules of `createEdits` on the final build |
| `keyed-back/`, `probes/` | A→B→A in plain Solid and compiled; single programs driven in Chromium |
| `diagnostics/` | both checkers over the same sources |
| `misuse/` | the misuse benchmark, run in a copy of the checkout |
| `snapshot-cost.*`, `compare-speed.*`, `bundle-size.*` | costs |
| `logs/` | one line per job; `logs/full/` has the jobs that failed |

## Fails before, passes now

Cases answered right (`cases/`; both checkers agree on every one):

| | cases | before | now |
|---|---|---|---|
| `LOST_UPDATE` before and after an `await` | 21 | 14 | 21 |
| `KEPT_IDENTITY` | 30 | 14 | 30 |
| `WRITE_BEFORE_AWAIT` | 28 | 13 | 28 |
| a component's `key` | 26 | 13 | 26 |

The four new scenarios all fail on the old build (`before/new-scenarios-on-the-old-build.txt`).

Random schedules of `createEdits`, first lists that never answer included, each compared at every step with a model written apart from the library:

| the edits' `key` | schedules | wrong now | wrong before, of 1,000 |
|---|---|---|---|
| a string | 3,000 development, 3,000 production | 0 | 424 |
| a record | 3,000 development, 3,000 production | 0 | 241 |
| a string, every request answered | 1,000 | 0 | not run |

With one part of the library broken, the same 1,000 record schedules notice it, for each of seven parts (154 to 668
schedules wrong).

## Programs that worked

Corpus, old and new checker on the same sources: 1,234 modules that load, of 2,449 files. No error and no advice gained
or lost.

### The misuse benchmark

870 rows, none different from the run before in diagnostics or at run time. What ran and what did not:

| | rows |
|---|---|
| driven in a server and Chromium: mistakes, then valid variants | 267 + 120 |
| refused by a compiler, so nothing to run | 190 |
| diagnostics only: the app itself is refused on generated declarations | 288 |
| invalid cases, no result | 5 |

Advice on the six unmodified apps, in three modes: the same (`misuse/base-apps-advice.txt`). With
the reviewed declarations that is eight early writes (`WRITE_BEFORE_AWAIT`), all from the round before this one. On the mistakes it differs
in six rows, which are two mistakes in three modes: `formisch` f17 and `kobalte` k22. In both, the parent is told "saved"
before the server answers. Both were, and are, silently wrong at run time; the line is now advised (7a). Advice does not
count as a catch, so the benchmark's totals do not move.

The first run's tracker rows are invalid, and kept in `misuse/tracker-on-stale-ports/`. The copy had been made before the
ports were rebuilt, and the new check refused their old builds: the app did not start. With the rebuilt ports its control
passes 29 of 29, and all three modes were run again (`misuse/run-tracker-again.log`).

## Costs

Measured while other work ran on the machine (load 10 to 25), before and now in turn. Read them as differences, not as
absolute times.

Keeping a value, milliseconds, the range of three rounds (`snapshot-cost.txt`):

| 10,000 rows | before | now |
|---|---|---|
| a fresh list | 4.5–4.7 | 6.6–10.2 |
| a list read before | 14.1–15.0 | 19.3–20.1 |
| one row | 0.001 | 0.001–0.002 |

At 50,000 rows a fresh list goes from 26–29 to 59–60. This is the price of finding 3: every record is copied now, where
Solid's untouched ones were handed out as they were.

| | before | now |
|---|---|---|
| check 49 example modules | 146.6 ms | 148.0 ms |
| check the ports' 200 modules | 19.1 s | 17.1 s (noise; no slowdown seen) |
| web runtime, gzipped | 15,177 B | 15,816 B |
| server runtime, gzipped | 11,756 B | 12,163 B |
| five programs, bundled and minified, gzipped, without the runtime | 2,171–2,987 B | 2,390–3,215 B |

The last line is the version check: about 330 B in each module, about 200 B gzipped in a program.

## What does not pass

Both fail the same way on the checkout as it was:

- `bench/run.mjs --check --strict`: two counts of hand-written `.d.rx` words (query-mutation 27, recorded 26;
  sequential-awaits 3, recorded 0).
- `ports/audit/test.mjs` (not in the workflows): `a11y-platform.js`'s verification record is stale.

`abi` failed in `logs/suites.log`: the published runtime's types imported a source file. It was fixed, and
`logs/rerun-final.log` has it and the 26 other jobs the fix or a later scenario touches. The other jobs ran on the build
before that move. The ports ran after it, on rebuilt ports.

## Limits

- A record the program made itself and still holds is that same object in compiled code; the interpreter copies it.
  Comparing it is advised.
- The advice follows props inside one module. A prop given in another module is not seen, nor what an imported action
  writes.
- `KEY_NOT_SCALAR` is a compile error only where the key's type is known. Elsewhere it is thrown when the key is read.
- A→B→A before B loads starts A over (DV-34). `loading` inside the component, or `loading on(id)` around it, keeps it.
- A library built with an older compiler has to be built again: the ports here were.

## Not run

GitHub's runners, Linux and Windows, browsers other than Chromium, the tree-sitter generator. `edits-vite.mjs` is in
`CONTRIBUTING.md`'s list, not in the workflow.

## Again

```sh
node compiler/test/runtime-abi.mjs && node compiler/test/edits.mjs && node compiler/test/edits-vite.mjs
node compiler/test/edits-schedules.mjs 3000 --record
(cd ref && npm test -- S-snapshot-2 S-snapshot-3 S-action-9 S-region-19)
node --experimental-strip-types eval/results/review-fixes-2026-12-16/snapshot-cost.mjs <checkout>
node eval/results/review-fixes-2026-12-16/compare-speed.mjs <old checkout> .
node eval/results/review-fixes-2026-12-16/bundle-size.mjs <old checkout> .
```
