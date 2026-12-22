# Three restrictions in place of the core analysis (2026-12-16)

The evidence for removing the abstract evaluator from both checkers, and for
the three rules that made it redundant: 04 R-f-6a (where a function that can
reject may stand), 02 W-1b (a list changed in place is the function's own) and
04 R-io-5a (no `.call`, `.apply`, `.bind`). Design and figures:
[spec/14-analysis.md §9](../../../spec/14-analysis.md).

| file | what |
|---|---|
| `removed-sources.tar.gz` | `compiler/src/analysis.rs`, `ref/src/core.ts`, `ref/core-parity.ts`, `ref/core-golden.json` as last used |
| `checker-before.tar.gz` | the checkers' other sources before this work |
| `spec-14-section-9-before.md` | the spec of the evaluator and of its rounds, as it stood |
| `misuse/` | the package misuse benchmark on the final compiler: report and rows |

## The evaluator, on and off

One build with a development switch, over 36 982 programs (scenarios 1 510,
examples 47, bench 81, ports 396, soundness 572, focused 617, seeded handlers
28 000, seeded expressions 5 759):

| | programs |
|---|---|
| refused with it, accepted without it | 0 |
| accepted with it, refused without it, though valid | 18 (soundness 4, focused 11, handlers 2, expressions 1) |
| the same, for a focused probe with no recorded verdict | 1 |
| the 870 misuse rows | identical |
| examples, bench, ports | identical |

Where only the code or the text changes, the program is refused both ways. Of
the review's own ablation, before the rules: 71 soundness programs and 141
focused probes accepted unsafely, and 1 710 of one extended seed.

## Size

| | removed | added (`uses`, checks, signatures) | net |
|---|---|---|---|
| crate | 1 673 lines | 708 | −965 |
| ref/ | 1 151 lines, and 295 of parity test | 434 | −1 012 |

The Node-API addon goes from 8.81 to 8.58 MB and the WebAssembly build from
5.32 to 5.11 MB.

## Checks on the final source

Every suite of `.github/workflows/suites.yml` was run locally, with the crate,
the addon, the WebAssembly build and the ports' `dist` built from it. All pass
but two, which fail the same way without this work:

- `bench/run.mjs --check --strict`: every task's programs, types, runtime and
  mistakes hold; two counts of hand-written `.d.rx` words (query-mutation 27,
  scorecard 26; sequential-awaits 3, scorecard 0) differ from a scorecard
  recorded on 2026-12-12, before the last edits of those two files.
- `ports/solid-primitives`, upstream tests replayed on the port: 21 of 3 704
  fail (analytics 5, dismissable 6, floating 4, rootless 4, raf 1, tween 1).
  The same 21 fail when the port is built with the compiler from before this
  work, so its README's "3,704 pass" is out of date.

## Misuse benchmark

All 870 rows, with TypeScript and runtime evidence, on the final `rxc`
(`dedca503d7b1…`), against the recorded review-5 run:

| | review 5 | now |
|---|---|---|
| mistakes caught, reviewed / generated / permissive | 147/229, 115/228, 103/228 | 148/229, 116/228, 104/228 |
| controls with a new RX diagnostic | 0, 6, 0 of 60 | 0, 6, 0 of 60 |
| runtime outcomes that differ, verdict unchanged | | 0 |
| caught before and not now | | 0 |

Five rows differ, all `LIST_NOT_OWN` on a real mistake: q14 (a `select` that
sorts the cached list in place) in the three modes, and q15 (an optimistic add
that pushes into it) in two. q15 is not counted: its probe was labelled invalid
before this work. The generated
controls do not compile, so the 111 misses of that mode have no runtime
evidence.

```sh
MISUSE_OUT=<dir> node bench/misuse/run.mjs --jobs 3
MISUSE_OUT=<dir> MISUSE_REPORT=<dir> node bench/misuse/report.mjs
(cd ref && npm run handlers -- --seed 2 --cases 10000 && npm run soundness && npm run focused)
```
