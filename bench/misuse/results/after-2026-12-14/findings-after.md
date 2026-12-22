## After the fixes (2026-12-14)

The baseline above (`results/baseline-2026-12-14/`, unchanged) was measured before the fixes. This section reports the
same 230 cases and 60 controls, in both modes, re-run with one compiler and runtime build made after every fix
(`.out/after3`, compiler snapshot `rxc-5f38e1d6bb29`). The case-by-case comparison is in `before-after.json`
(`node lib/before-after.mjs results/baseline-2026-12-14/results.json results/after-2026-12-14/results.json`).

### Totals, before → after

| mode | caught (either) | RX | TS | missed | silent-wrong missed | controls with RX | controls with TS | controls failing at runtime |
|---|---|---|---|---|---|---|---|---|
| reviewed | 132 → 147 | 102 → 118 | 43 → 43 | 98 → 83 | 60 → 52 | 2 → 0 | 0 → 0 | 3 → 1 (qc09, below) |
| generated | 111 → 103 | 78 → 69 | 43 → 43 | 118 → 126 | not run | 6 → 0 | 0 → 0 | not run in the bench (see finding 7) |

A catch is counted as in the baseline: a new diagnostic on the edited lines, not one the control already had. Advice
is never counted. TypeScript does not move, since no fix touched what it reads.

### What each finding became

1. **Dropped promise of a JS command that declares `rejects(…)`** (f19, k21, p21, t16, r39). *Fixed, static.*
   REJECTION_DROPPED (R-f-6) now covers JS rows that say `rejects(…)`: a statement that drops the promise, a local
   that is never used, through an alias, a callback position and an action. Caught in reviewed mode: f19, k21, p21,
   t16, r39 and t43. In generated mode none of them is caught, because a draft never writes `rejects` (it asks in a
   TODO). Regressions: S-module-73, `repros/unawaited-rejecting-command/`.
2. **A statement that names a function and does not call it** (r33, t50). *Fixed, static.* NAMED_NOT_CALLED (EF-5b)
   applies in cleanups and handlers, including a record of names alone (`() => { stop }`), in both modes.
3. **In-place mutation of an imported JS value** (k27, r36). *Fixed, static.* W-1a's MUTATION_IN_PLACE now covers a JS
   module's constants, typed or not, and the value a JS function's `ref` result reads, while the view computes. A
   handler or action may still mutate its own structures.
4. **A peek of a value pending in an ancestor's await** (rc06, f22). *Fixed at runtime (E-4 ruling).* A seed that
   peeks a value with none yet now waits for it (`__rt.seed`). The same applies to a setup call whose value argument
   peeks the component's props (`__rt.instance`: the arguments are read in a memo of their own, and the instance is
   made under an owner of its own by a render effect, or by its first reader). A view that reads such an instance waits
   for it (`__rt.after`), since Formisch's `<Form of={form}>` reads the form while it is set up. rc06 now passes its
   drive. f22 now renders the form (direct Chromium check; its bench outcome is in the table below). This is mirrored
   in the interpreter, the oracle and the server runtime. Regressions: S-seed-peek, S-seed-peek-setup,
   `repros/peek-seed-under-await/{hangs,same,works,instance}.rx`, and the `compiler/tests/cli.rs` emit test. Known
   limit: a setup call whose result has `ref` parts, or that peeks something other than the props, is still made in
   place.
5. **rx-tsc could not read compiler-printed signatures.** *Fixed.* TY-6 skips a `.d.rx` whose first line says it is
   an MO-3 signature. The tracker's 14 baseline DECLARATION_MISMATCH rows are gone, and its reviewed control is
   TS-clean.
6. **The drafter kept `...arguments`.** *Fixed.* A reserved parameter name is drafted as `arguments_`.
7. **Generated drafts could not compile any app.** *Fixed (MO-8l revision).* A refusal that rests only on an undecided
   default of a `//@ generated` draft (io for a function nobody marked `pure`, no `handler`, no `instantiates`) is now
   advice, DRAFT_UNDECIDED, which quotes the refusal it stands for. Strict mode (MO-8j) still refuses. All six
   generated controls now check clean. Run in Chromium with their drafts (`node lib/try-run.mjs <app> generated`), five pass every drive
   check: query 17/17, router 16/16, formisch 12/12, kobalte 15/15 and primitives 22/22. The tracker passes 28/29.
   Hydrating it asks the server for `/api/me` again, because its draft leaves `makeClient` undecided (not
   `instantiates`), so the client is made where the view computes. DRAFT_UNDECIDED flags that line. Its question now
   names `instantiates`; that message change came after the measured run and affects advice only. So the generated apps
   are usable, not safe: what the drafts leave open is advice, and the advice is where the remaining risk is. Nothing is silently trusted: the draft keeps its `//@ generated`
   line and TODOs, the advice names the row to decide, and no third-party code runs in automatic mode. The cost is
   that the 16 generated-mode cases whose only catch was that undecided default (q02, q24, q33, q34, q37, q38, r31, f11, f12, f25, f29, p02, p11, t23, t29, t40) are no
   longer refusals. Each now gets DRAFT_UNDECIDED advice on its edited line (`advice/generated-*.json`). The same
   default refused the valid control, so those were not catches the drafts could make soundly.
8. **A method answering a promise is a read unless declared `io`.** *Not changed by design* (S-module-69: a value
   answer is a read until the declaration says otherwise). The drafter now writes a TODO on every method of a record
   result whose declared answer is a `Promise`, asking whether calling it writes (`io`) or reads.

Controlled props (the "outside RX's reach" list): MO-11t adds `controls(value by onChange default defaultValue)` to
component rows. It is a generic declaration word that a library's declaration states once, not a package rule.
CONTROLLED_WITHOUT_CHANGE refuses a controlled value whose change prop is missing while the value can change, and
DEFAULT_PROP_CHANGES refuses a reactive `default…` prop. The reviewed Kobalte declarations state their documented
pairs (README "Harness corrections"). k13–k17 are caught in reviewed mode only, because the drafter never writes the
word (its TODO asks).

False positives: **qc09** (UNGUARDED_SNAPSHOT on a seed that throws while the component is set up) and **tc08**
(SNAPSHOT_KEPT on `cls = peek(QueryClient)`, an imported class that never changes) no longer get a diagnostic.
Regressions: S-guard-snapshot and S-module-73. tc08 compiles and passes its drive. qc09 compiles but fails one drive
check ("pick: another todo's detail starts fresh": the draft shows the newly picked todo's own title). That is the
control's own behaviour: seeding the draft from the todo makes it not start empty. It is a control/drive mismatch,
like the five control flaws the baseline lists, and not an RX verdict.

### Unresolved, by kind

None of these is claimed safe. "Silent" means the case's drive check fails and nothing is reported.

**Library and application knowledge (keys, staleness, re-asking).** q08–q13, q17, t23, t24, t40, t42, t47, t48 (which
cache key or entry a write must reach), r18 (loader dependencies), q14 (`select` sorting the cached array: a library
callback mutating its own input), and r19, r20, k23, k24, p38, t14, t25, t37 (no re-ask after a write). Risk: stale or
wrong data shown with no error. Why not caught: which question a write invalidates is the app's and the library's
knowledge. A sound generic rule would need a declaration of key relations, which MO-12 does not have, and a
package-specific rule is out of scope. Evidence: each case's drive check, `results.json`.

**Route configuration.** r03–r05, r12, r15, r40, t06–t08, t13, t28, t45: route tree, params, validators and links are
values in JS configuration objects. TanStack Router's types catch some in other cases (the TS column). Risk: pages
that never render, or unvalidated search. Why not caught: these are values, not reactive structure.

**Identity and lifetime across a changing prop.** q16, f23, p36, t04, t05, r34, k25, t30, t22, and module-level state
r37, t32, f27. RX's keyed rows (`for k in [id]`) are the documented fix, but a component meant to follow its prop and
one meant to restart look the same. t30 (`for` without a key) gets Solid's development warning. Risk: drafts and
listeners leak across entities. Why not caught: intent is not in the program.

**Server/client configuration in JS.** t03, q35 (no leak observed: solid-query 6's provider clears the client at the
end of a server render), t10, t11, t12 (`client.js` / `history.js` are JavaScript RX does not check).

**Application logic and timing.** q22, q27, q36, r17, r25, r26, r38, f03, f08, f17, f20, f21, f25, f26, f28, k07, k10,
k22, p04, p19, p24, p25, p27, p29, p31, t17, t34, t38: misspelled event or key names, a missing spread, a wrong
order of statements around an await, a throttle used where a debounce is meant, an observer left running. Each is a
valid program that does something else. Several are timing choices a checker cannot tell from the intended ones.

**Invalid or unobservable.** q15 (probe invalid on this stack: solid-query 6 runs `onMutate` inside `mutate`'s action),
t49 (does not build for a reason the line rule does not count), and the cases whose outcome is "no observed effect".
For those the drive sees no difference, so the case is unproven, not safe.

**Runtime noise.** The after run was repeated three times (`.out/after`, `.out/after2`, `.out/after3`; machine load
up to ~130 from other work). `node lib/compare.mjs` finds the same RX and TS verdicts on all 580 rows. The runtime
outcomes differ only for f22 (silent-wrong in the first two runs, which were before the view-level wait;
no-observed-effect in the third) and f05 (runtime-error or silent-wrong; missed either way).

### Checks run after the last change

- ref: typecheck; `npm test` (interpreter, every scenario); crate parity 1527/1527; types 377/0; oracle, compiled and
  ssr 259/0 each (5 recorded divergences, unchanged); test:rejections.
- `cargo test --release`: all pass (the `diagnostics_page` test included).
- Rebuilt from the same sources: rxc, the Node binding, the WASM build, the runtime's `dist`, `ports/setup.mjs` and
  every port's build. Port tests: formisch, kobalte, solid-primitives, tanstack-solid-query (298/0), tanstack-solid-router
  (987/0), tracker and ui-sdk all pass.
- compiler/test: node, packages, drafts, confined, ssr-held, ssr-text, ssr-host-state, ssr-module-host, formisch and
  kobalte pass. ssr-router was not run, because it needs `node compiler/test/vite.mjs router` (a network install).
- rx-language-server tests: run, incremental, tsc, split, declare, evidence, generate, verify, overlay, static,
  package-binding, lifecycle and browser pass. `watch.js` is flaky on this machine: it passed 53/0 once after the
  instance change, then had 2 and 11 failures in the same session, with a different subset of timed-out file-change
  events each time.
- `node bench/run.mjs --check --strict`: the only problems are the two existing word-budget overruns, query-mutation
  (27 vs 26) and sequential-awaits (3 vs 0). Neither was hidden and no budget was edited.
- `node bench/misuse/repros/check.mjs`: every repro as listed in the README table.
