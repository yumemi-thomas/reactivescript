# Status

## Where it stands (2026-12-04, after round G)

**The last re-checks did not pass.** Re-check 17 (at df057d35) failed C1 (F1: a keyed row written into another source
by itself was not held by the compiled runtimes; F2: a writer reached through a record's field escaped
`LATE_CALLBACK_WRITE`) and C2 (B2 = 4 of 8: four messages printed a template); round G fixed each, with C3's false word
(`reads` in a library option's closure) — no re-check has run since. Re-checks 12 to 16 each failed C1 (sound on ordinary code) and C2 (no correct
code refused without a fix that pastes): every round found two or three new ordinary items. Each was fixed in the round
after it (C1 and C2 of r13, the final round's F1–F7 for r14, round E's F-A/F-B/F-C and five messages for r15, round F's
F1–F3, c01 and five messages for r16), and no re-check has run since round F. Re-check 16's F1 (undo on a keyed list)
was in the interpreter too: every runner agreed, and the generated family that should have caught it took the
interpreter's frames as the truth — it is now held to W-1a itself where the rule is simple enough to compute. Re-check 15's F-C (an undo history kept the live list) was no regression: it was there since
the first compiled form. What is below *History* (re-check 11's "pass" on C1–C3) is history, not the
current state.

**What holds now, by measurement on this tree:**

- *The core* — sources, equations, `:=`, regions, keyed lists — has had no finding since re-check 8, and every app of
  every round ran correctly once it was accepted.
- *Async writes* (06 AC-1l, AC-1m, AC-1n): the run that started last writes, among the runs of one family (one declared
  action, or every handler that is an action) — and, since round E, against any writer that started later (a clear
  button, a reset action that does not await: AC-1l (c)). Shapes no run orders are refused with what to write
  (`TWO_ASYNC_WRITERS` printing the one action whole, `AWAIT_THEN_CALL`, and `LATE_CALLBACK_WRITE` for a `.then` or a
  library callback written from a handler — since round F also where the callback writes through a call: a closure, an
  action, a prop's function, and since round G through a record's field: a context's value, a prop's record, the
  component's own record — printing the awaited form where it is accepted); census 0 newly refused.
- *Kept values* (02 W-1a, 06 ST-2a, ST-4a): a source's list kept in a history, a local or an action's argument is the
  list as it was; the runtime moves a source whose root is held before its next root write, and — since round F — a
  keyed list's row that is held elsewhere is not changed where it is: the list takes the written row (a new row: its
  region is made again). Since round G the same in a source whose first value is `null` (`selected := todos[0]`, every
  runtime), with `KEPT_ROW` advising the key to keep where a selection should follow. A guessed source kept in a history
  is kept by its value. `ref/aliasing.ts`: 105 generated
  shapes, every compiled runner the interpreter's frames, and 54 of them held to frames computed with every keep a
  copy. Since round H (re-check 18) a path write does not reach another holder either — one rule for every write, a
  record or a list held elsewhere is never changed in place (the first held container on the path is copied) — so a
  kept value is a value whatever writes the source next; `ALIASED_STATE`, which advised a copy, is retired.
  `ref/sequences.ts` draws sequences of 3–8 keeps, writes and restores (keyed, plain, nested keyed lists) against a
  model where every write into a source is a deep copy: the interpreter and the four compiled runners 1,200 of 1,200
  (seed 7), and Chromium in both builds (`compiler/test/sequences.mjs`); on 7b2a6068 the compiled runners failed 292
  of those 1,200 (55 against the interpreter).
- *The platform* (10 SV-7f, 12 SF-5d): `@reactivescript/std/platform` gives `window`, `document`, `fetch`, `URL`,
  `Map`, … by their own names; UNBOUND prints the import. rx-remaining's 30 everyday handler lines: 19 UNBOUND → 0, all
  30 accepted with the printed import. The browser's own objects are `client` values, read in handlers, actions and
  effects only. std is still unpublished (a checkout's `npm install <path>/std`).
- *Messages for TypeScript habits*: `fn f({ x, y }: P)` is accepted (a component's props reading); `async` arrows,
  `while`, `onCleanup`, `document.title = …` and `throw new Error` each print a spelling that pastes and runs.
- *One check everywhere*: the dev server runs rx-tsc as `vite build` does (a stale check runs again before a module
  compiles, a failure fails it), so the editor, rx-tsc, `vite` and `vite build` refuse the same programs; K-2 and F3
  no longer reach the browser under `vite`.

**What users pay, by design:** about one first-pass refusal in three apps, each with a printed edit; a word at a
library call inside an equation or a view for packages nobody declared (a claim: production trusts it, development
tells a false one only when the run exercises it); a `.js` module for what neither the language nor std covers;
loops JavaScript makes caught at run time (`EFFECT_LOOP`), not compile time. **Install** is a checkout and a Rust
toolchain (npm's 0.3.1 is three weeks old, by decision), and server rendering needs the pinned Solid.

**Known limits:** [spec/archive/known-limits-2026-11-29.md](spec/archive/known-limits-2026-11-29.md); its last two
sections (*re-check 14 and the final round*, *round D1*, *round E*, *round F*) are what is open now.

## History

The review scorecard (criteria C1–C5) and what each round after it changed, moved here from README.md on
2026-12-02 so that a first reader reaches *Why* and *Install* first.


Eleven review rounds measured the compiler against five fixed criteria. The last one, re-check 11 (at `d97e90e4`),
found it close but not clean. By the agreed rule the work stops there: the final round made two cheap fixes (K-1, M-1),
and every other item is a known limit.

**What is guaranteed**, with re-check 11's numbers:

- **C1, sound on ordinary code — pass.** 16 probes of paths into elements and instances, lending, imports and method
  rows. 13 probe shapes were correct or rightly refused; the other 3 were K-1's (an uncommon conjunction), which the final
  round fixed in the runtime. The printed helpers and whole writes, pasted, run in both builds. r10's blockers stay
  closed.
- **C2, no refusal of correct code without a fix that works — pass on apps.** 0 of 8 fresh apps met a refusal that no
  printed fix gets through (1 of 9 counting the luxon probe, whose message, M-1, the final round fixed). Correct code met
  8 message causes, 7 of them pasteable and running; M-1 was the eighth. The message clause's other failures (M-2, M-3)
  are known limits.
- **C3, few hand-written words — pass.** 3 words over 8 apps (`pure` at an import), and no JavaScript glue file.
- **C4, no regressions — pass.** Bench card: good 48/48, types 198/198, runtime 310/310, bad 268/270 (the 2 documented
  reds), unrepresentable 14/14, 428 hand-written words. Census: 1,867 programs, 0 newly refused and 0 newly accepted.
- **C5, cost — pass.** Language server, didChange to diagnostics, median of 15 edits on 3,607 lines: 533 / 575 / 545 ms,
  against 594 / 529 / 533 ms for the round before.

**Known limits** (each with what the user sees, the way through, and why it is kept):
Round H's (a held row written along a path is a new row; C-3's linked places conservative; the sequence fuzzer's
reach): the same file, section *Round H*. K-2, M-2, M-3, M-4, K-3, S-1, and round L's open items L-A1, L-A2, L-B, L-C:
[spec/archive/known-limits-2026-11-29.md](spec/archive/known-limits-2026-11-29.md), section *Round L / re-check 11*.
The limits kept from earlier rounds (3, 8, DEV-8f, R1–R13) are in the same file; R1 was closed for `@solidjs/router` and `@tanstack/solid-query` on 2026-12-01 by shared declarations, and is open again
since round D2 (2026-12-02) for an app that writes no words: no library's declaration is shipped (one of their words
was false); an app's `uses`/`provides` rows in `rx-types/` close it, and every refusal the deletion caused prints its row
and its file (spec/09 MO-15c, revised; DECISION.md, *Library words are the app's*).

**After the review: two changes in the runtime** (2026-12-01; the first two items of a design study of these limits).
No checker changed, so nothing is newly refused or newly accepted.

- **An effect loop the checker cannot see is a named error, not a hung tab** (spec/02 C-3c). R2, R3, R7, R11, R12 and
  a `handler` written where it is not so were accepted and, in Solid's production build, hung the tab. The runtime now
  stops an effect whose apply runs 1,000 times in one turn of the page, in both builds, and reports `EFFECT_LOOP
  [C-3c] src/main.rx:5, effect (n): …` — the module, the line and the inputs, which the compiler passes. Nine review
  probes: before, 9 of 9 hang production and 1 hangs development with no message; after, 0 hang in either build and
  all 9 name their effect. The run is still a mistake, now a reported one: the checkers still accept these programs.
  Cost: nothing measurable per apply (331 → 333 ns in a hot effect), 1.8 µs for each turn of the page in which an
  effect applies.
- **What a JavaScript function is lent is a copy of its own** (spec/09 MO-10i, *Lending, step 1*). In production a
  helper's change in place landed in the store's data, unseen by the view (R10). It lands in the helper's copy now;
  R10 is closed, and R5's second half with it. Where nothing tracks the call the store is no longer walked: a
  handler's lend costs about half of what it did (1,000 / 10,000 / 50,000 rows, production Chromium: 0.77 → 0.40, 8.8
  → 4.3, 46.8 → 25.1 ms a call), and an equation over a JavaScript function about a quarter more (0.70 → 0.85, 8.0 →
  9.8, 43.0 → 55.7 ms). R13 stays open.

**After the review: honest words** (2026-12-01; the design study's item 3, spec/09 MO-15). A `.d.rx` word a person
writes — `handler`, `listener(…)`, `instantiates`, `pure`, `import pure` — is believed by both checkers; a false one did
its harm only at run time. No checker rule changed what it accepts: the census is 0 newly refused, 0 newly accepted.

- **A false word is told the first time it matters, in development** (MO-15a, `FALSE_WORD`). Each JS import whose row
  says one is bound through `__rt.word`: production gets the function itself (no check, no cost a call); development
  watches the calls — a `handler`/`listener(…)` callback called before the fn returns from an effect's apply or where
  the component is made, an `instantiates` call that reads something live into a frozen value, a `pure` fn whose first
  calls answer otherwise. 8 probes of false words: 8 told in development, production unchanged; on 60e12a5e, 0. The
  49 apps of r7–r11 in both builds: one `FALSE_WORD`, on r7's b09b (the review's false `instantiates` on `getInput`),
  none on a correct app. Development cost: about 8–10 ns a call of a worded fn; a `pure` fn's first three calls twice.
- **What a program rests on is counted** (MO-15b). `rx-tsc` prints `words: N claimed, M proven (…)` where a word is
  claimed; `rx-tsc --rx-words` lists each claimed word with its file and line. The benchmark: 131 claimed, 9 proven →
  121 claimed, 152 proven; the r7–r11 apps: 66 claimed (43 of them `import pure`), 2 proven, unchanged.
- **Shared, verified declarations** (MO-15c) for the router and the query client — the two library contexts known
  limit R1 named: `declarations/solidjs__router`, `declarations/tanstack__solid-query`, each rx-declare's draft with
  the context words rx-verify holds by running (15 and 7 held, recorded beside the file). R1 is closed for them: a hook
  outside its provider is `CONTEXT_NOT_FOUND` with no word of the program's. The benchmark's hand-written words 428 →
  398. Chosen by usage over the benchmark and r4–r11's apps (valibot 9, Formisch 8, router 7, Kobalte 6, TanStack Query
  4): rx-verify cannot hold `pure` (a run only refutes it), so valibot's builders and Formisch's `createForm` cannot ship
  as verified.
- And the development lend guard's own printed fix, `let v = [...xs]; f(v); xs := v`, which it refused, is accepted
  and correct in both builds (09 MO-10i, *The guard's own fix*).

**After the review: the `pure` track is closed** (2026-12-01, spec/09 MO-15a–f). The 41 `import pure` sites in the
r7–r11 apps stay claimed: no sound general rule proves them, because their packages export calls that configure them,
read the clock, or pass through calls the analyser cannot follow. In development, `FALSE_WORD` and the re-ask audit
watch them. The fix that would prove them (a signal per configuration or instance) is not built. Details:
[spec/archive/known-limits-2026-11-29.md](spec/archive/known-limits-2026-11-29.md), section *The `pure` track, closed*.

**Re-check 14 and the final round** (2026-12-02, by the agreed stop rule; DECISION.md, *Re-check 14, the final
round*). Re-check 14 found seven holes; each is fixed as named, and what is left is in the known limits
([spec/archive/known-limits-2026-11-29.md](spec/archive/known-limits-2026-11-29.md), *re-check 14 and the final round*).

- **F1:** every handler that awaits is judged with every other: a list's rows and two buttons end on the last click.
- **F2, F5:** the development re-ask audit sees an `import pure` of a plain object of methods, and takes an instance's
  own memo (Fuse's `search()`) for a cache, not a stale answer.
- **F3:** Solid's `useQuery(() => ({ … }))` is `REF_GIVEN_ACCESSOR`, the record printed (it broke at run time).
- **F4, F6:** a loader's true word, `reads`, is accepted in TanStack's `queryFn` closure (since round G also for an
  `import reads` of a module with no `.d.rx`, re-check 17's C3) and in a `server fn` that only
  reads; no message offers `pure` for a loader any more.
- **F7:** a client-only app's server fns in production are served by Solid's client start mode; the build says so, and
  the guide shows it.

**What keeps it so.** These are property tests and ratchets: each fails CI or its check when a count moves the wrong
way.

- `ref/spellings.ts`: one mistake written through many forms of JavaScript, each refused by both checkers, and the same
  forms around the program's own values accepted.
- `ref/census.ts`: what the reference checker says of every program in the repository (1,867), diffed against a record.
  A newly refused program fails it.
- `ref/crate.ts`: the two checkers agree on every program, in all 9 modes.
- `compiler/test/corpus.mjs`: every declaration-related refusal, synthesized over every row of the benchmark, with its
  printed fix pasted and compiled (0 failing).
- `compiler/test/pasted.mjs`: every code that prints a spelling has a case pasted as printed and run, or is listed open
  with why.
- `compiler/test/lending.mjs`: every way a value reaches JavaScript, in both builds; and that a helper's change in
  place stays the helper's (R10: the store's data read raw after it).
- `compiler/test/loops.mjs`: the nine effect loops the checkers accept, each reporting `EFFECT_LOOP` and leaving the
  page answering in both builds, beside a timer's countdown, a popover that converges and a burst that is no loop.
- `compiler/test/words-dev.mjs`: a false word of each kind told in development and silent in production, the same
  words where they are true silent in both, and R1 for the shared declarations (`WORDS_TOOLS`: its positive control).
- `ref/syntax/run.mjs`: the forms of 147 packages' documentation, each read or refused with the `.rx` spelling (0 bare
  PARSE).
- `bench/drafts-complete.mjs`: every export has a row or a reason (66 recorded, which cannot grow).
- `bench/run.mjs --check --strict`: the benchmark's card, held.

After the final round (eef62e69): spellings 4,739 programs, 0 failed; census 1,867 programs, 0 newly refused and
0 newly accepted against d97e90e4; `ref/crate.ts` agrees in all 9 modes; corpus 7,868 trials, 0 failed; pasted 284
passed, 0 failed; lending 101 passed; `compiler/test/confined.mjs` 83 passed; syntax 239 forms, 0 bare PARSE;
drafts-complete 66, as recorded; the bench card as above; `scripts/ci` 65 steps passed.

After the two run-time changes, on this tree: spellings 4,739 programs, 0 failed; census 1,867 programs (2,104 with
the benchmark's), 0 newly refused, 0 newly accepted and 0 other changes against eef62e69; `ref/crate.ts` agrees in
all 9 modes; corpus 7,868 trials, 0 failed; pasted 284 passed, 0 failed; lending 104 passed (the three more are
R10's, and its production one fails on eef62e69's runtime); loops 76 passed (on eef62e69's runtime 40 of its 58
checks fail); `compiler/test/confined.mjs` 83 passed; syntax 239 forms, 0 bare PARSE; drafts-complete 66, as recorded;
the bench card unchanged (48/48, 198/198, 310/310, 268/270, 14/14, 428 words); the 8 apps of re-check 11 and the 13
of review 7 show the same frames and console as on eef62e69 in both builds; `scripts/ci` 66 steps passed (the one
more is `loops`).

After the honest-words round, on this tree: spellings 4,739 programs, 0 failed; census 1,867 programs (2,104 with the
benchmark's), 0 newly refused, 0 newly accepted and 0 other changes against 60e12a5e; `ref/crate.ts` agrees in all 9
modes; corpus 7,829 trials (the shared declarations' rows now among them), 6,566 met their refusal, all pasted and
accepted, 0 failed; pasted 288 passed (the four more are the guard's printed fix); lending 104; loops 76; confined 83;
`compiler/test/words-dev.mjs` 46; syntax 239 forms, 0 bare PARSE; drafts-complete as recorded; mutants, broken and
srcmap: every failure a listed one; the language server's tests all pass (rx-tsc's 79); the bench card 48/48,
198/198, 310/310, 268/270 (the 2 documented reds), 14/14, 398 hand-written words; `scripts/ci` 67 steps passed (the
one more is `words-dev`).
