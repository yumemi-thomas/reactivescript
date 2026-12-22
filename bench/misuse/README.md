# Package misuse benchmark

230 realistic mistakes, each introduced into a working application that uses a real package, measured three ways:
what ReactiveScript's checker says (`rxc check`), what TypeScript says over the same program (rx-tsc), and what the
program does when it runs (Chromium on Solid's development build, plus the server render where the app has one). Each
app also has legitimate variants (controls) of the code the mistakes touch, to count false positives. The whole run is
repeated with two kinds of declarations for the JavaScript the apps import: the reviewed `.d.rx` files a person wrote,
and the drafts the tooling writes with nobody involved.

The results are in [REPORT.md](REPORT.md) (written by `report.mjs`) and [results/results.json](results/results.json).

## Native Solid Primitives comparison

See [the safety follow-up](SAFETY.md) for the new run and additional browser probes. The dated comparison below records the earlier behavior.

From this directory, with the release compiler, runtime and port dependencies built as for the port tests, run

```sh
export MISUSE_OUT="$PWD/.out/primitives-$(date +%Y%m%d-%H%M%S)"
node run.mjs --apps primitives --modes reviewed,native
node apps/primitives/compare.mjs
node apps/primitives/composition.mjs
node apps/primitives/listeners.mjs
node apps/primitives/lifetimes.mjs
node --test lib/control.test.mjs
```

Both jobs use one compiler snapshot. Native staging builds the current port sources in isolation and
installs only the manifest and dist under the app's node_modules. It rewrites package specifiers in
the app and matching edits and removes the upstream declaration overlays. Both jobs use the same
40 edits and 10 legitimate variants. The RX declaration for `win` now matches its TypeScript type
`Window | undefined`. Unknown and potentially callable imports still require an io check.

The comparison requires clean controls, including 22 passing browser checks, and refuses incomplete
runs or a changed compiler. Generated and permissive runs retain their separate baseline policy.
The comparison prints its own summary without rewriting the main report. Diagnostics on unchanged
lines are paired across line shifts before remaining duplicates are subtracted by count.

The composition probe exercises disposal, releases, real DOM events and
feedback limits in development and production Chromium; `RX_BROWSER=firefox`
or `RX_BROWSER=webkit` runs it in Playwright's Firefox or WebKit build (its
WebKit is not Safari, and has no `scheduler.postTask`, so the copies of a check
without it are not run again there). The browsers workflow runs all three on
Linux. To keep the extra engines inside the checkout, install them with
`PLAYWRIGHT_BROWSERS_PATH=$PWD/../../compiler/node_modules/.ms-playwright npx
playwright install firefox webkit` from `.out/ws`, link or install Chromium in
the same folder, and set the same variable when running the probe. The listener probe
opens and closes the editor twice for the base, p01, copied p01 and p02.
It checks refusal of dropped and dead-copy p03 releases and counts timer
ticks before and after root disposal for p40 and effect variants. The lifetime
probe exercises direct note switches, sustained input and target replacement.
Probe results never count as static catches.

To compare process wall times and installed signature sizes, run
`node apps/primitives/cost.mjs OLD_RUN NEW_RUN` with two complete paired
output directories. To repeat the advisory trial, from the repository root
run `npm --prefix ref run crate -- --requests /tmp/rx-corpus.json` and
`node bench/misuse/apps/primitives/prop-reads.mjs /tmp/rx-corpus.json`.

### Comparison on 2026-12-17

Compiler `f331e0d936503eceb2ac60c9665791479f93503295639b583e7d4d2370a9e90d` gave these results.
Both controls passed all 22 Chromium checks. All ten variants per mode were clean.
The separate strict declaration audit reported 18 unverified rows upstream and 7 native.

| Mode | RX | TypeScript | Either | Projected |
|---|---:|---:|---:|---:|
| Reviewed upstream | 25/40 | 12/40 | 31/40 | 0 |
| Installed native | 22/40 | 10/40 | 29/40 | 0 |

Both missed p04, p19, p24, p25, p27, p29, p31, p36 and p38. The ordinary drive observed
incorrect behavior for p04, p19, p24, p27, p31 and p38. The p19 and p24 drives timed out
after failed checks in both modes. Reviewed p20 also timed out with a runtime error.
TypeScript alone caught native p39 because the target might be undefined. RX caught p13
and p34 in both modes, with additional TypeScript errors only upstream.

Native p02 and p40 account for the two extra combined misses. Both remain in the denominator.
The base app and p02 each returned to zero bus listeners on both closes. Component setup
owns the native listener, so the p02 leak label did not hold. The p01 and p03 probes each
left one listener after the first close and two after the second. Both original edits were
refused with `DISPOSER_DROPPED`. In p40 the polling timer fired twice in the two seconds
after disposal, compared with zero in the control. A bound factory passes the setup check
and the checker does not prove that the host registered cleanup. This is a real missed leak.

## The apps

| app | library (upstream or port) | cases | controls | runs as |
|---|---|---|---|---|
| `apps/query` | `@tanstack/solid-query` 6.0.0-rc.6 (upstream JS) | 40 | 13 | SSR + hydration |
| `apps/router` | `@tanstack/solid-router` 2.0.0-rc.12 (upstream JS) | 40 | 10 | client |
| `apps/formisch` | `@formisch/solid` 1.3.0 `/v2` + valibot 1.6.0 (upstream JS) | 30 | 8 | client (Formisch's Solid 2 build cannot load in a server render) |
| `apps/kobalte` | `@kobalte/core` 2.1.0 dialog, select, tabs, switch, text-field (upstream JS) | 30 | 9 | client |
| `apps/primitives` | `@solid-primitives/*` event-listener, resize-observer, timer, keyboard, scheduled, media, intersection-observer, active-element (upstream JS) | 40 | 10 | client |
| `apps/tracker` | ports/tracker (vendored in `apps/tracker/src`): the native RX ports of Router, Query, Formisch and Solid Primitives, the tracker's three RX packages, and its JS boundaries (`@tracker/domain/api`, `client.js`, `history.js`, `ids.js`, valibot) | 50 | 10 | SSR + hydration against the tracker's real HTTP backend |

Each app is `apps/<id>/src` (the program), `apps/<id>/app.mjs` (how it is staged and driven: the drive is a list of
named behaviour checks), and `apps/<id>/cases.mjs` (the mistakes and controls: each an exact text edit, with a category,
the kind of harm it does, and the diagnostic codes that would name it).

## Fairness rules

- **Controls first.** Every app's unmodified program must be clean in reviewed mode (no RX diagnostic, no TypeScript
  error) and pass every check of its drive. The controls are measured before the cases; any new RX or TS diagnostic on
  a control is a false positive and is reported.
- **Only what is new counts.** A case's diagnostics are compared with the control's in the same mode (a multiset by
  code, file and message with numbers masked), so a diagnostic the valid program already has never counts.
- **Only what is on the mistake counts.** A new diagnostic is a catch when it is on the edited lines (±1) or has a code
  the case names in advance; a new diagnostic only elsewhere is reported as *incidental* and not counted.
- **TypeScript is TypeScript.** rx-tsc's own TS errors are counted as TypeScript; a TS error whose message carries an
  RX rule (`reason: "MISSING_AWAIT: …"`, the projection encoding an RX check) is reported as *projected*; RX rows rx-tsc
  prints (TY-6 `DECLARATION_MISMATCH`) are neither.
- **Runtime evidence for misses.** A case that compiles is run with the app's drive; the outcome is compared with the
  control's run: a check the control passes that fails, an error or warning the control does not have. A case whose
  harm the drive cannot reach has its own `probe` (run on the control first: a probe that fails on the control marks
  the case `probe-invalid`, not caught or missed). Cases RX refuses cannot be built, so they have no runtime outcome.
- **Labels, not counts.** `invalid` (an edit that no longer applies), `untested` (not measured in that mode),
  `not-compiled`, `probe-invalid` and an app whose control fails in a mode are reported as such and never counted as
  caught.
- **Nothing tuned.** The benchmark changes nothing outside `bench/misuse`: no RX check, budget or declaration of the
  repository was changed for it. Reviewed declarations are what a person would write from the package's documented
  behaviour (they are truthful even where a stricter one would catch more: see REPORT.md's findings).

## Declaration modes

- **reviewed**: the `.d.rx` files in `apps/<id>/src` (`rx-types/<package>.d.rx` for a package, `x.d.rx` beside `x.js`
  for the app's own JS). The Kobalte and Solid Primitives ones start from `rx-declare --run --dom` drafts with the
  `handler`, `provides`, `pure` and `instantiates` decisions made by hand; their headers say so.
- **generated**: every hand-written declaration of JavaScript is removed. A package gets MO-8l's draft, written by
  `ensureDeclarations` (tooling/rx-language-server/src/generate.js) into the stage's `node_modules/.rx-types`, exactly as
  rx-tsc, the language server and the Vite plugin write it before a build (types only, every function io, no handler,
  context or pending words). The app's own JS module gets a draft from the `rx-declare` CLI itself, run beside it as a
  developer would (`rx-declare ./x.js --out x.d.rx --app <stage>`; `lib/generate.cjs`), taken as written with its own
  `//@ generated … (rx-declare)` line and TODOs. The default policy applies: a refusal that rests only on a draft's
  undecided default is an error (MO-8l, revised 2026-12-14 after review).
- **permissive**: the generated mode's drafts, with the project's explicit choice
  `"reactivescript": { "drafts": "advice" }` written into the stage's package.json (`lib/harness.mjs` `permissive`)
  before anything is drafted or built. Such refusals are then `DRAFT_UNDECIDED` advice; the report counts the missed
  cases that got advice on the edited lines (*advice only*) and never counts advice as a catch.
- In both drafted modes the drafts are redone over each case's (and control's) edited program before it is checked
  (`lib/harness.mjs` `redraft`): a package draft by `ensureDeclarations`, which redrafts when the program imports a name
  its `//@ covers` line does not (as a build does), and the app's own JS module's draft by running `rx-declare` again
  (the command NOT_EXPORTED names for a generated draft). A draft is written only when it changes; the control's drafts
  are put back after the case, and the report lists every redrafted case. Before this (2026-12-14), a case that imports
  a new name was refused by NOT_EXPORTED against the control's draft, a refusal any legitimate new import gets, and
  counted as caught (q35, q37, q38, f15, p25).
- Native RX packages (the ports and the tracker's packages) ship compiler-generated `.d.rx` signatures. They are the
  same in every mode; the report lists which boundaries of each app are native, a JS package, or the app's own JS.
- Runtime evidence is measured in every mode whose control compiles (`--no-runtime-drafted` skips the drafted modes).
  A control that is not clean cannot be compiled: its cases' runtime outcome is *control-not-compiled*, which is
  missing evidence, not a runtime verdict. A case "caught" only with codes the failing control already has is labelled
  *the control's own code*.
- Each mode's control is also checked by `rx-tsc --rx-strict` (MO-8j): the report gives its exit status and the rows it
  refuses by code (`UNDECIDED_ROW` for every draft row, `UNVERIFIED_ROW`), and rx-tsc's exit status per case. Exit 2 is
  tsc's own (TypeScript errors present: the generated tracker, whose refused `features` build leaves TS2307); rx-tsc
  exits 70 when its RX checks throw. `lib/strict-controls.mjs` re-measures only that column on a run's own stages and
  rxc snapshot (used once on `.out/after4` after the strict fix below; the after5 run measured strict directly).
- `labels.mjs` holds the benchmark's own corrections, each with its reason: invalid cases (they leave the denominator),
  a build failure the line rule does not count, a faulty control and a flaky runtime outcome; and the attribution of
  verdicts that moved because of a change of the reviewed inputs or a harness correction rather than the compiler
  (`lib/before-after.mjs` prints each move with its cause).
- The tracker's packages are built (`rxc build --lib`, domain → ui → features) before anything is checked, and rebuilt
  from the edited source for each case that touches them, then from the restored source after it: the app's checks
  read the packages' builds, as they do for a developer who rebuilt. The server render loads the packages it just built
  (a resolve hook in `lib/harness.mjs` gives their modules the compile's number: Node would otherwise keep serving the
  first build it loaded, and the page would fail to hydrate for a reason the case did not introduce).

## Repeat

Prerequisites: a release build of the compiler (`cargo build --release` in `compiler/`), the runtime's `dist`, the
language server's `node_modules` (tooling/rx-language-server), the built ports (`ports/README`; the tracker uses
`ports/{tanstack-solid-router,tanstack-solid-query,formisch,solid-primitives}/dist`), network access once (the
workspace installs `package.json`'s pinned packages into `.out/ws`), and Playwright's Chromium.

```sh
node bench/misuse/run.mjs                 # every app, all three modes, runtime evidence wherever the control compiles
node bench/misuse/report.mjs              # results/results.json and REPORT.md
```

Options: `--apps query,router`, `--modes reviewed,permissive`, `--cases q01,q02` (writes `<app>.partial.json`),
`--no-ts`, `--no-runtime`, `--no-runtime-drafted` (runtime in reviewed mode only). The compiler is copied to
`.out/rxc-<sha256 prefix>` at the start of a run and every job uses that copy (`$RXC` overrides it), so a rebuild in the
middle of a run does not mix compilers. Everything is written under `.out/` (`$MISUSE_OUT` moves it): the workspace,
one stage per app and mode, and the raw results.

Developer helpers: `node lib/try.mjs <app> [mode]` checks a control (RX and TS), `node lib/try-run.mjs <app> [mode]`
drives it. Run them with `MISUSE_OUT=<another dir>` while a run is in progress: they stage into the same place.
`MISUSE_REPORT=<dir> node report.mjs` writes `results.json` and `REPORT.md` into `<dir>` instead (the baseline stays in
`results/baseline-2026-12-14/`), and `MISUSE_FINDINGS=<file>` appends that findings text instead of `findings.md`.
`node lib/before-after.mjs <before/results.json> <after/results.json> [out.json]` compares two reports case by case
(both modes; caught by RX, TS or either, codes, runtime outcome) and lists what moved and every regression.
`node lib/compare.mjs <outA> <outB>` compares two runs (each a `$MISUSE_OUT`) case by case, in every mode both have
(reviewed, generated, permissive: 870 rows, 690 cases and 180 controls, for two three-mode runs), and exits 1 when an
RX or TS verdict differs. A mode only one run has (the two-mode runs before `after5`) is listed as not compared, and
its row counts are printed apart. `node lib/merge.mjs <app> [mode…]` splices a `--cases` re-measurement into the app's full result
(only when the partial run's control equals the full run's); the report lists every merged id.

## Harness corrections (2026-12-14)

- **Tracker, generated mode:** the package drafts (`lib/generate.cjs`) are now written before the tracker's packages are
  built (`apps/tracker/app.mjs`, `generate()`). The baseline built first, so the `features` package read valibot and the
  domain's JS undeclared, its build failed, and the app read no signature for it (MODULE_NOT_FOUND): the generated-mode
  tracker numbers of the baseline measured that failure, not the drafts.
- **Reports beside the baseline:** `MISUSE_REPORT` / `MISUSE_FINDINGS` (above). Nothing else in the measurement changed.
- **Declarations:** the reviewed Kobalte declarations gained `controls(…)` (MO-11t, a declaration word added on
  2026-12-14) for the documented controlled/uncontrolled pairs of Dialog, Select, Switch, Tabs and TextField. This is a
  change of the reviewed inputs, reported as such: k13–k17 are caught by it in reviewed mode only.

## After the fixes (2026-12-14)

The baseline is kept as measured in `results/baseline-2026-12-14/` (and `REPORT.md` / `results/results.json` here are
unchanged). The re-run with every fix is `results/after-2026-12-14/`: `REPORT.md` (the same tables, with
`findings-after.md` in place of the baseline findings), `results.json`, `before-after.json` (case by case, both modes)
and `advice/` (the DRAFT_UNDECIDED advice on the 16 generated-mode cases that were caught only by a draft's undecided
default). To repeat it:

```sh
MISUSE_OUT=$PWD/bench/misuse/.out/after3 node bench/misuse/run.mjs --jobs 2     # MISUSE_OUT must be absolute
MISUSE_OUT=$PWD/bench/misuse/.out/after3 MISUSE_REPORT=$PWD/bench/misuse/results/after-2026-12-14 \
  MISUSE_FINDINGS=$PWD/bench/misuse/results/after-2026-12-14/findings-after.md node bench/misuse/report.mjs
node bench/misuse/lib/before-after.mjs bench/misuse/results/baseline-2026-12-14/results.json \
  bench/misuse/results/after-2026-12-14/results.json bench/misuse/results/after-2026-12-14/before-after.json
```

## After the review fixes (2026-12-14, second round)

`results/after2-2026-12-14/` is the re-run after the independent review of the first round (both earlier result
directories are kept as measured): three modes (reviewed, generated under the default refuse policy, permissive under
the explicit advice policy), runtime evidence in all three, strict per control, labels, the redraft above. Fixed for it:

- rx-declare drafted overlay rows (`export fn f(...)`) for the app's own JS with no TypeScript declarations (the
  tracker's `client.js`, `history.js`): TY-6 refused them (DECLARATION_MISMATCH) and the import was untyped (TS7016).
  It now drafts full signatures for such a module (`src/declare.js`; test/declare.js "untyped").
- `rx-tsc --rx-strict` read the tracker's compiled package signatures (`dist/index.d.rx`, `export statuses: fixed`) as JS
  declarations, threw in its exit handler, and exited 0 with no report: the tracker's strict column said "exit 0, 0
  rows". Signatures are skipped by provenance, and a throw now fails the run (exit 70, said; test/tsc.js "strict-sig").
- The drafts were made once over the control (above, "redraft").

```sh
MISUSE_OUT=$PWD/bench/misuse/.out/after5 node bench/misuse/run.mjs --jobs 3     # MISUSE_OUT must be absolute
R=$PWD/bench/misuse/results/after2-2026-12-14
MISUSE_OUT=$PWD/bench/misuse/.out/after5 MISUSE_REPORT=$R MISUSE_FINDINGS=$R/findings-after2.md node bench/misuse/report.mjs
node bench/misuse/lib/before-after.mjs bench/misuse/results/after-2026-12-14/results.json $R/results.json $R/after-vs-after2.json
node bench/misuse/lib/before-after.mjs bench/misuse/results/baseline-2026-12-14/results.json $R/results.json $R/baseline-vs-after2.json
```

## After the analysis round (2026-12-15)

`results/after3-2026-12-15/` is the re-run after the shared analysis of spec/14-analysis.md and the second review's
fixes; every earlier result directory is kept as measured. The report now gives, beside the adjusted counts, a *raw*
column (the line rule alone over every measured case, labelled invalid ones included, no manual promotion), the
manual promotions (`annotations.mjs` `rx: "relevant"`: r24, t09) apart, the catches whose fix is misleading (q02), and
the misses with no runtime evidence (the mode's control does not compile). A label may differ per mode (t49), and a
harness attribution yields to the compiler when the same case moved the same way in a mode the harness change does
not touch (`compilerIfMovedIn`: t50's NAMED_NOT_CALLED is on the native ui package, missed by the baseline's
reviewed mode too).

```sh
MISUSE_OUT=$PWD/bench/misuse/.out/after6 node bench/misuse/run.mjs --jobs 3     # MISUSE_OUT must be absolute
R=$PWD/bench/misuse/results/after3-2026-12-15
MISUSE_OUT=$PWD/bench/misuse/.out/after6 MISUSE_REPORT=$R MISUSE_FINDINGS=$R/findings-after3.md node bench/misuse/report.mjs
node bench/misuse/lib/before-after.mjs bench/misuse/results/after2-2026-12-14/results.json $R/results.json $R/after2-vs-after3.json
node bench/misuse/lib/before-after.mjs bench/misuse/results/baseline-2026-12-14/results.json $R/results.json $R/baseline-vs-after3.json
```

## After the third review (2026-12-15)

`results/after4-2026-12-15/` is the re-run on the final builds of the third review's fixes (spec/14-analysis.md §3.2–§3.5):
nothing moved in any mode (870 rows the same as `.out/after6`). The snapshot's hash is recorded in `.out/after7/run.json`.

```sh
MISUSE_OUT=$PWD/bench/misuse/.out/after7 node bench/misuse/run.mjs --jobs 3     # MISUSE_OUT must be absolute
R=$PWD/bench/misuse/results/after4-2026-12-15
MISUSE_OUT=$PWD/bench/misuse/.out/after7 MISUSE_REPORT=$R MISUSE_FINDINGS=$R/findings-after4.md node bench/misuse/report.mjs
node bench/misuse/lib/before-after.mjs bench/misuse/results/after3-2026-12-15/results.json $R/results.json $R/after3-vs-after4.json
node bench/misuse/lib/compare.mjs bench/misuse/.out/after6 bench/misuse/.out/after7
```

## Repros

`repros/` holds minimal programs for the findings in REPORT.md (written from `findings.md`), each with the variant
that works. `node bench/misuse/repros/check.mjs` checks every one with the benchmark's compiler snapshot and runs the
peek-seed variants in Chromium.

| repro | finding (baseline) | after the 2026-12-14 fixes |
|---|---|---|
| `unawaited-rejecting-command/` | a dropped promise of a JS row that declares `rejects(…)` is accepted; the same drop of an RX action is REJECTION_DROPPED | REJECTION_DROPPED in a handler, an action, through an action and for a local never used; `awaited.rx` clean |
| `named-not-called/` | `return () => { stop }` and `onClick={() => { props.onCycle }}` are accepted | NAMED_NOT_CALLED (EF-5b); `called.rx` clean |
| `js-const-mutation/` | `roles.reverse()` on an imported JS constant is accepted; on an RX module value it is MUTATION_IN_PLACE | MUTATION_IN_PLACE on the JS constant, typed or not (W-1a) |
| `peek-seed-under-await/` | a peek seed of a value pending in the parent's await, with no boundary between, hangs (or throws) | `hangs.rx`, `same.rx`, `works.rx` and `instance.rx` (a setup call's peeked argument, f22's form) render (E-4); after review, the setup call waits through an alias (`alias.rx`, `peekalias.rx`), when nothing reads it (`unused.rx`, made once), for the component's own await (`own.rx`), with `ref` parts (`refparts.rx`), for an RX fn (`rxfn.rx`), is never made when the await rejects (`rejects.rx`, beside `rejects-plain.rx`) or the component unmounts first (`dispose.rx`), each in the browser and, but `dispose.rx`, server-rendered and hydrated (a server rejection shows the `errored` fallback with Solid's masked message, "Internal Server Error"); after the second review (2026-12-15), through a call that reads the pending value (`peekcall.rx`: `a = () => props.name; makeBox(peek(a()))`, which stayed on "loading…" in a fresh browser with no instance made; `peekcall-chain.rx`, `peekcall-rejects.rx`, `peekcall-dispose.rx`), and an uncalled closure is made at once (`uncalled.rx`) |
| `promise-method-in-view/` | a method answering a promise is a read unless declared `io` | unchanged by design (S-module-69): the drafter now writes a TODO asking for `io` or `pure` on a promise-answering method |
| `draft-reserved-param/` | the drafter keeps `...arguments` as a parameter name | drafted `...arguments_` |

Annotations (`annotations.mjs`) hold the few hand verdicts the line rule cannot make (each with its reason); the report
shows them beside the case.
