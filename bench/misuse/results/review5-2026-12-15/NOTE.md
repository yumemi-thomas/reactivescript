# Analysis follow-up, 2026-12-15

The full run used Node v26.15.0 and release rxc
`97a2780f610aa7b56cc8e587461a7b676f6c5a27b961ae595f36fd6b2510d05e`.
It ran from 21:33 to 21:59 JST in `.out/review5-runtime` with six jobs.
The workspace reused the installed dependency tree from after8. The
harness staged new applications, copied the rebuilt runtime and measured
all three modes with TypeScript and runtime checks enabled.

Against `soundness-final-2026-12-15`, all 870 rows have the same static
verdicts and runtime outcome classifications. No case was newly caught
or lost. The reports differ in run metadata, paths, stack locations and
hydration identifiers. The totals, labels and mode comparison agree.

| Mode | Caught by either | Missed | Controls with new RX diagnostics |
| --- | ---: | ---: | ---: |
| Reviewed | 147/229 | 81 | 0/60 |
| Generated | 115/228 | 112 | 6/60 |
| Permissive | 103/228 | 124 | 0/60 |

The generated applications failed their base checks, so those 112 misses
have no runtime evidence. See REPORT.md for invalid cases, build failures
and the separate misleading classification. The focused review's new
refusals occur outside this benchmark.

Reproduce with a fresh absolute MISUSE_OUT and a new MISUSE_REPORT
directory. Run from the repository root.

```sh
node bench/misuse/run.mjs --jobs 6
node bench/misuse/report.mjs
node bench/misuse/lib/before-after.mjs bench/misuse/results/soundness-final-2026-12-15/results.json "$MISUSE_REPORT/results.json" "$MISUSE_REPORT/vs-soundness-final.json"
node bench/misuse/lib/compare.mjs bench/misuse/.out/after8 "$MISUSE_OUT"
```
