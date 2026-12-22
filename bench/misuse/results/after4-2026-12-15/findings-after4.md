## Findings after the third review (2026-12-15)

Run: `.out/after7`, one rxc snapshot (`rxc-150ca07cb90f`, sha256 150ca07cb90f3b96…57cbd4, the final build of this
round: the same hash as `compiler/target/release/rxc` after the run) for all 18 app×mode jobs, `--jobs 3`, runtime
evidence in every mode whose control compiles, `rx-tsc --rx-strict` over every control. Built with it: the Node-API
build (007eb3e7…) and the runtime (web.js 8dc44cd7…, server.js c7f61d75…). Earlier results are kept as measured:
`results/baseline-2026-12-14/`, `results/after-2026-12-14/`, `results/after2-2026-12-14/`, `results/after3-2026-12-15/`.
Case by case: `after3-vs-after4.json` (`node lib/before-after.mjs`), and `node lib/compare.mjs .out/after6 .out/after7`
(now comparing all three modes): 870 rows in 3 modes, the same 870, static verdicts differ 0, runtime outcomes differ 0.

### What moved

Nothing, in any mode: caught (either) 147/229 reviewed, 115/228 generated, 103/228 permissive, newly caught 0,
regressions 0, every control unchanged. This round's fixes (E-4 arguments evaluated as written, copies and overrides
through functions, exact items, shared facts across modules, provenance and taint growth) are to forms the 230 cases do
not contain. They are measured by `ref/equiv.ts` (219/219; the previous crate 175/214), `compiler/test/ssr-setup-wait.mjs`
(52/52; the previous builds 20/52) and the repros (`repros/check.mjs`: every runtime and SSR variant as expected). The
benchmark here is a regression check.
