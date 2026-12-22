## Findings after the analysis round (2026-12-15)

Run: `.out/after6`, one rxc snapshot (`rxc-0c3c9f18d544`) for all 18 app×mode jobs, runtime evidence in every mode
whose control compiles, `rx-tsc --rx-strict` over every control. The snapshot was taken before two later changes to the
checker that only affect cost (the lazy origin text, and queueing the mutation check only for array mutators). Their
verdicts are the same: `npm run equiv` 128/128, `crate.ts` 1548/1548 after them. Earlier results are kept as measured:
`results/baseline-2026-12-14/`, `results/after-2026-12-14/`, `results/after2-2026-12-14/`. Case by case:
`after2-vs-after3.json` and `baseline-vs-after3.json` (`node lib/before-after.mjs`), and `node lib/compare.mjs
.out/after5 .out/after6`: 580 the same, static verdicts differ 0, runtime outcomes differ 0.

### What moved

Nothing, in any mode. Caught (either) is 147/229 reviewed, 115/228 generated and 103/228 permissive, as in after2.
RX direct, TS, projected, missed, the runtime outcome of every miss, and every control's RX, TS, strict and runtime
columns are also unchanged. This round's fixes are to forms the benchmark's 230 cases do not contain: a rejecting
command reached through a copy's item or a transform, a JS constant reached through a literal's item or field, a
controlled callback unset inside a nested spread, and a peek through a called closure. They are measured by
`ref/equiv.ts` (128 rewrites and near-neighbours, crate and ref) and the repros (below), not by these totals. The
benchmark here is a regression check: no case and no control moved.

### Corrections to the earlier reports

These corrections are in the labels and the report, not in the measurement. The earlier reports are unchanged.

- **"24 of the 78" is not "most".** after2's findings said that "Caught" in generated mode was "mostly the refusal the
  control gets too: 24 of the 78 RX catches". That is 31%, not most. In generated mode, 24 of the 78 RX catches have
  only codes the mode's refused control already has. The other 54 are new codes on the edit, though no generated case
  has runtime evidence (all 112 misses are *control-not-compiled*, now the *missed: no evidence* column).
- **t50 is a checker gain.** baseline → after2 attributed t50's generated-mode move to the harness (the tracker's
  drafts are written before its packages build). Its catch, NAMED_NOT_CALLED, is on `packages/ui/src/index.rx`, a
  native RX package whose signature is the same in every mode. The baseline's reviewed mode, which that harness change
  does not touch, missed it too. `labels.mjs` now says so as a rule (`compilerIfMovedIn: "reviewed"`), so
  `baseline-vs-after3.json` reads generated/compiler 4, generated/harness 0.
- **t49 fails differently per mode.** In reviewed and permissive mode, the package build refuses t49 with TypeScript
  errors away from the edited line (TS2769/TS2339 in board.rx and issue.rx). In generated mode, it refuses t49 as it
  refuses the mode's control, for the drafts' undecided defaults (IO_IN_FN on session.rx's `fetchMe`). That is no
  evidence about the mistake either way. The label is now per mode.
- **r24 and t09 are manual promotions.** `annotations.mjs` counts their diagnostics, which the line rule placed
  elsewhere: PROMISE_CALLBACK at the route statement's first line, and COMPONENT_AS_VALUE two lines above the edit.
  The report now lists them apart and counts them in a *promoted* column. The new *raw either* column is the line rule
  alone over every measured case, labelled invalid ones included: reviewed 145/230 raw vs 147/229 adjusted,
  generated 114/229 vs 115/228, permissive 101/229 vs 103/228.
- **q02's catch does not fix the harm.** INSTANTIATION_NOT_BOUND asks to bind the client (`x = makeClient()`). A
  bound client still gives the provider and the query different clients, and the split cache is the harm. after2
  called q02 "a precise catch". It is on the mistake, but its fix is misleading, and the new *misleading fix*
  column counts it (1 per mode).
- **Control failures, untested cases, raw and adjusted counts** each have their own column now: *missed: no
  evidence* (no runtime outcome, because the mode's control does not compile or runtime was not run), *(+n untested)*
  in the cases column, and *raw either* beside *either*.

### Fixed in this round (from the second review)

- **E-4 through a called closure.** `a = () => props.name; box = makeBox(peek(a()))` passed both checkers, rendered
  "Ann" server-side and hydrated, but in a fresh Chromium it stayed on "loading…" with zero `makeBox` calls. The
  setup analysis now follows calls (aliases, nested callers, record fields, RX fns, a closure called in place), and
  parameters shadow. It is in both emitters and the oracle, with S-seed-peek-setup-3 and the repros `peekcall.rx`,
  `peekcall-chain.rx`, `peekcall-rejects.rx` and `peekcall-dispose.rx`. The near neighbour `uncalled.rx` is made at
  once. Before (the after5 rxc): peekcall and peekcall-chain hang in the fresh browser with 0 calls. After: "Ann" with 1
  call, and "AnnAnn" with 2.
- **The controls probe verified a broken toggle.** A toggle calling back with the value it was given
  (`onChange?.(false)` when given `false`) was shown. It is now unverified ("it asked for no change"). This is checked
  through `rx-verify --record` and `rx-tsc --rx-strict`, stale evidence included (LS test/verify.js 109/109; 4 checks
  fail with the guard removed).
- **The identity of a mutated or called value** comes from the value summary
  (spec/14-analysis.md): `[roles][0].reverse()` and `({ roles: roles }).roles.reverse()` are MUTATION_IN_PLACE, and
  `[...roles].reverse()` is accepted. `[save].slice()[0]("a")` and `fns.map(x => x)[0]("a")` are REJECTION_DROPPED;
  awaited, they are accepted, and a non-identity map is accepted. See `repros/js-const-mutation/{item,field,copy}.rx`
  and `repros/unawaited-rejecting-command/{copy-item,mapped,mapped-awaited,not-identity}.rx`. The after5 rxc accepts
  all seven.
- **Ordered spreads for controlled props.** `<Toggle checked={n > 0} {...{ onChange: () => 1, ...{ onChange: undefined }
  }} />` is CONTROLLED_WITHOUT_CHANGE, and the safe overrides are accepted (`ref/equiv.ts`, 10 attribute orders).
- **`rx-declare --app` through a link** (`/var` vs `/private/var`) dropped the names the app's imports read. Paths are
  now canonical (LS test/declare.js; 3 of 41 fail without it).

### Not fixed

- **rx-tsc `--watch` creation and deletion events.** These are lost by the OS, not by the wrapper. A raw `fs.watch` of a
  folder, with nothing of ours in between, missed a file created in it 12/20 times (a folder just made) and 14/20 times
  (a folder 3 s old), at 1-minute load ~17. At load ~31 it missed 9/10 even when the file was written 1.5 s after the
  watcher. In `/private/tmp` it missed 6/30 at load ~19. LS test/watch.js failed 11/53 at load 47, every failure a
  timeout. At low load it passes (see the round's report). A directory rescan would only help when another event
  arrives in the same folder. The case the tests exercise is a creation with no other event, so only polling would
  hear it, and polling was out of scope. The earlier catch-up rescan (2026-12-14) made the test worse. No change.

### Cost

Job time is 150 job-minutes vs after5's 126. The runs overlapped this round's own suites and other agents' work
(1-minute load up to 47), and the time is Chromium and tsc, so it is not a compiler measurement. The checker's own
cost is in spec/14-analysis.md §6: +4.7% on the largest port module, within noise on the others.
