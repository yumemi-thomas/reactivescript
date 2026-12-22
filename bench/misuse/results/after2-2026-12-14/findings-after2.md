## Findings after the review fixes (2026-12-14, second round)

Run: `.out/after5`, one rxc snapshot for all 18 app×mode jobs (`run.json`), runtime evidence in every mode whose
control compiles, `rx-tsc --rx-strict` over every control. Earlier results are kept as measured:
`results/baseline-2026-12-14/` and `results/after-2026-12-14/`. Case-by-case comparisons:
`after-vs-after2.json` and `baseline-vs-after2.json` (`node lib/before-after.mjs`).

### Totals

| mode | cases (invalid) | RX direct | projected only | TS | either | build failure | missed | of which advice only | control FP (RX / TS / runtime) |
|---|---|---|---|---|---|---|---|---|---|
| reviewed | 229 (1) | 118 | 0 | 43 | 147 (64%) | 1 | 81 | 0 | 0 / 0 / 0 (1 faulty control) |
| generated | 228 (2) | 78 (24 only with the control's own codes) | 4 | 43 | 115 (50%) | 1 | 112 | 0 | 6 / 0 / 0, all 6 with the control's own codes |
| permissive | 228 (2) | 64 | 5 | 43 | 103 (45%) | 1 | 124 | 17 | 0 / 0 / 0 (1 faulty control) |

- Under the default policy (generated), every app's control is refused (8–22 RX rows, all from undecided draft
  defaults, plus the tracker's MODULE_NOT_FOUND below), so no generated case has runtime evidence: all 112 misses are
  *control-not-compiled*. "Caught" in generated mode is therefore mostly the refusal the control gets too: 24 of the
  78 RX catches have only codes the refused control already has.
- Under the explicit advice policy (permissive), every control compiles and passes its whole drive (query 17/17,
  router 16/16, formisch 12/12, kobalte 15/15, primitives 22/22, tracker 29/29), so every miss has a runtime outcome:
  runtime-error 17, silent-wrong 65, no-observed-effect 32, dev-warning+wrong 7, dev-warning 3. 17 of the 124 misses
  got DRAFT_UNDECIDED advice on the edited lines; advice is never counted as a catch.

### The 16 generated-mode regressions of the first after run

All 16 cases the first after run missed in generated mode (q02, q24, q33, q34, q37, q38, r31, f11, f12, f25, f29, p02,
p11, t23, t29, t40) are caught again in generated mode (`after-vs-after2.json`). Only q02 (INSTANTIATION_NOT_BOUND)
is a precise catch; the other 15 are caught by IO_IN_REACTIVE or REACTIVE_WRITE_IN_OWNED_SCOPE resting on a draft's
undecided default, the same codes the refused control has. In permissive mode q02 stays an RX error (a proven error is
never downgraded); the other 15 get DRAFT_UNDECIDED advice on the edited line and run, with these outcomes: q24
runtime-error; q33, q34 dev-warning+wrong; q38, f11 silent-wrong; t29 dev-warning; q37, r31, f12, f25, f29, p02, p11,
t23, t40 no-observed-effect.

### Regressions from the first after run: t01, t02, t09, t31 (generated, tracker)

Reviewed and permissive still catch them (CONTEXT_NOT_FOUND, CONTEXT_NOT_FOUND, COMPONENT_AS_VALUE,
UNHANDLED_FAILURE). In generated mode the tracker's `@tracker/features` build is refused under the default policy:
its rows rest on undecided drafts (valibot's `object`/`pipe`/`string`/…, `@tracker/domain/api`'s `fetchIssues`,
`parseId`, `history.js`'s `pageHistory`). So `app.rx` reads no signature for the package (MODULE_NOT_FOUND, and TS2307
in rx-tsc, which exits 2), and the app-level checks that found these four never run. This is the default policy
working as specified (a draft-only refusal is an error until a person decides), not a harness artefact. It does show
that one refused package hides the downstream diagnostics of every importer.

### Baseline → after2

Reviewed 132 → 147 caught, generated 111 → 115, no regressions. The 19 newly caught are attributed in
`baseline-vs-after2.json`: reviewed/compiler 10, reviewed/input 5 (k13–k17: the reviewed Kobalte declarations gained
`controls(…)`, a change of the inputs), generated/compiler 3, generated/harness 1 (t50: the tracker's drafts are now
written before its packages build).

### Fixed in this round, found by the benchmark

- **rx-declare, untyped local JS.** The tracker's `client.js` and `history.js` have no `.d.ts`; rx-declare drafted
  overlay rows (`export fn f(...)`), which TY-6 refused (DECLARATION_MISMATCH) and which left the import untyped
  (TS7016), in both drafted modes. Such a module now gets full signatures (`src/declare.js`; LS test/declare.js
  "untyped", with an overlay-row control).
- **`rx-tsc --rx-strict` exited 0 on the tracker.** It read the tracker's compiled `dist/index.d.rx` signatures as JS
  declarations, threw on `export statuses: fixed` in its exit handler and exited 0 with no report: the first after2
  report said "strict exit 0, 0 rows". Signatures are now skipped by provenance and a throw exits 70 and says so (LS
  test/tsc.js "strict-sig", with a throwing control). The tracker's strict controls now read: reviewed exit 1
  (UNVERIFIED_ROW 109), permissive exit 1 (DRAFT_UNDECIDED 21, UNVERIFIED_ROW 50, UNDECIDED_ROW 44), generated exit 2
  (tsc's own status: TS2307 on the refused package; the RX rows are listed too).
- **Stale drafts counted as catches.** The drafted modes drafted once over the control. A case that imports a new name
  (q35 `sharedClient`, q37/q38 `inBrowser`, f15 `validate`, p25 `throttle`) was refused by NOT_EXPORTED against the
  control's draft and counted as caught, though any legitimate new import gets that refusal. The harness now redoes the
  drafts over each edited program, as a build (package drafts, `//@ covers`) or `rx-declare` (the app's own JS) would,
  and puts the control's back after the case (`lib/harness.mjs` `redraft`, listed in REPORT.md). With fresh drafts,
  q35 is missed in both drafted modes (as in reviewed: no observed effect); q37, q38, f15 and p25 are caught in
  generated mode by the draft-undecided refusal; in permissive they are advice, except f15, which TypeScript
  catches through the projection (TS2367).
- **The NOT_EXPORTED text for an rx-declare draft** said to declare the name and remove the `//@ generated` line.
  Removing that line makes every row of the draft a reviewed decision. It now names the command that drafts again
  (`rx-declare ./api.js --out api.d.rx`), in check.rs and ref check.ts (LS test/declare.js "redraft": the stale draft
  is refused with that text; following it clears the refusal and the file is still a draft).

### Investigated, no change

- **q16 STRICT_READ_UNTRACKED** (dev-warning+wrong in reviewed and permissive): solid-query's `Query.fetch` calls the
  `queryFn` inside an effect callback, and the `queryFn` reads `props.id`. That prop is reactive only because q16
  removes the keyed `for`, so this is evidence of the mistake, not an emit bug.
- **`makeClient` and an extra GET /api/me.** The drafter writes `instantiates` for `makeClient` from code evidence
  ("creates new QueryClient", client.js:5); the tracker's permissive control passes its drive 29/29, with no extra
  request.

### Labels (`labels.mjs`)

q15 invalid in every mode (solid-query 6 runs `onMutate` inside `mutate`'s action, so the probe's premise fails on
the control too); p40 invalid in the drafted modes (its edit is to a reviewed declaration those modes remove); t49
build failure (the package build refuses it away from the edited line); qc09 faulty control (its drive check fails by
the control's own design); f05 flaky (runtime-error and silent-wrong alternate; missed either way).

### Residual limits

- Generated mode measures refusal, not diagnosis: with every control refused there is no runtime evidence, and most
  catches share the control's codes. Permissive mode is the one that shows what the drafts let through at run time.
- A refused package hides its importers' diagnostics (t01/t02/t09/t31 above).
- E-4 pending propagation does not follow a pending value read through context or a `ref` parameter's peek (spec
  02-core, E-4 revision).
- The drafter reports the tracker's native workspace packages as `failed` (`missing ReactiveScript export … dist/index.d.rx`)
  when it runs before they are built. They are native RX and need no draft, and their JS parts (`./api.js`, `./ids.js`)
  are drafted as locals, but the status reads as a failure.
- The compiler suites `vite-hosts`, `vite-types` and `vite-watch` were not run (they need a built
  `@solidjs/vite-plugin`, which needs network access).
