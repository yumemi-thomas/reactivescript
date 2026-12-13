# AC-1l and AC-1m as they stood before Simplify S1 (2026-12-11)

The record, not the rule: spec/06's AC-1l (the run that started last writes; rules (a), (b), (c)) and AC-1m (one family
writes after an `await`: AWAIT_THEN_CALL, TWO_ASYNC_WRITERS) as they were at bde3666d, whole. Simplify S1 replaced them
with one rule (06 AC-1l, "the newest run wins a place") and retired AC-1m's two refusals: a handler that awaits is a run
whether it writes or not (AC-1b), so what it calls after its `await` writes for that run, and rule (c) already dropped
an older family's write once a later writer had written the place. The lowering (`ref/compile/answers.ts`, the
interpreter's `dropped`) is unchanged.

- **AC-1l (The run that started last writes) — taken 2026-12-02,
  re-check 12's N12-1; made one rule 2026-12-02, round C1, re-check 13's
  N13-1…N13-3.** Two runs of one action can be open at once (a search per
  keystroke), and the older one's `await` can settle last. The action is a
  declared one, or a handler that is one (AC-1b: one per closure the program
  makes), and a run's own instance counts: two components' actions are two
  actions. **Every handler that is an action is also one with every other
  of the app for (a)** (2026-12-02, re-check 14's F1; the user's ruling: a
  handler's runs are counted by site, not by closure made): a list's rows,
  each its own closure, two buttons written apart, a row component's
  handler — a write after an `await` is dropped once a handler's run that
  started after it has written an overlapping place, so the last click
  shows. *What "site" is:* for (a), every handler that awaits, whichever
  closure, row, button or component instance made it — two inline handlers
  writing one source are the case the guide's rule zero names, and the run
  that started last writes; for (b) (a later run that has only started), the
  closure made: a later click on another row's button, or another
  instance's, may not write the place at all (each instance's own source is
  another source), so dropping on its start alone would drop a correct
  write. *Taken knowingly:* a later click on *another* handler that returns
  early, writing nothing, does not drop the older click's write. Two
  declared actions stay two (a run of another action lands): an action is
  named once. Once a run has passed an
  `await`, a write it makes is **dropped** when a run of the same action
  that started after it (a) has written the same place already — a path
  that overlaps it: the same path, one above it or one below it — or (b)
  has started at all, and the place is one every run writes: a whole source,
  or a path whose keys are written out (`state.results`). Whatever the value
  is, and however it was computed: the run's answer, a constant (`results
  := []` for a cleared box, `["no results"]`), a `catch` value, what a fn
  made of it (`top(r)`), what a helper action the run calls writes for it
  (its run is the caller's: a write dropped for the caller is dropped for
  it), what a closure the run calls writes, another source read with it.
  The later run's question is the one the screen answers ("take latest"),
  as an equation's older answer is dropped (R-4); a later run that writes
  nothing (it returned early) still drops the older one's writes to the
  places every run writes. **What lands:** every write before a run's first
  `await` (nothing later has started); a functional write (`x := v => …`,
  W-6, a path's too), which applies to the value as it stands when it lands
  — the way to write a count or a list every run adds to (`n := v => v + 1`,
  `xs := v => [...v, r]`), whose plain spelling after an `await` is refused
  (AC-1h, N13-4); a path a run's own values choose (`done[id] := r.ok`): two
  runs that save two rows both land, and only a later run that wrote the same
  row drops the older one's; a guess (H-11: display-ahead, replaced when the
  hold commits); a run of another action. So a program that means "the last
  to finish" (`lastDone := name` after an upload, N13-5) shows the last
  started: write it functionally (`lastDone := _ => name`), which lands for
  every run. The same holds of a callback an effect's apply hands out (to a
  parameter declared `handler`, a listener) as round A wrote it: a write of
  what the callback was called with, by a run of the apply older than one
  that wrote the source already, is dropped. *Why:* the async guide's rule
  zero (no request ids, no "latest" checks) held only of the equation, and
  the spellings a Solid user writes first — the action per keystroke, the
  handler that awaits, the callback an effect hands out — showed the older
  answer, in both builds, with nothing said; round A followed the run's own
  answer through the expression that wrote it, and re-check 13 found six
  spellings it did not follow (a constant, a `catch` value, a fn, a helper
  action, a path, a handler). Judging the write where it is made, not by its
  spelling, is one rule. Refusing those programs instead would refuse the
  guide's own `profile := answer` (section 3), for which the same rule is
  right (a later save's answer is the one to show). *Lowering:* every
  source's writer is gated (`ref/compile/answers.ts`, `gate`): the runtime
  numbers an action's runs (a step of its generator runs as its run, under
  the run that called it), a handler that is an action is `__rt.inferred((e)
  => function* () { … })` (one key per closure, and the app's key of every
  handler, `fam`), and a path write in an
  action's body whose keys are written out passes `true` (`w.path(keys, v,
  true)`), in both emitters; the interpreter: `Run.own`, `dropped`. An
  inline `action { … }` is a run of its own each time (no two of one). Solid's
  own `action` lands each run's writes as they come (DV-32). S-action-7,
  S-action-8, S-action-9, `compiler/test/races.mjs`.
  *(c) A later writer of any family (2026-12-02, re-check 15's F-B).* A
  write a run makes after its `await` is also dropped when a writer that
  started after the run has written an overlapping place, whatever it is: a
  run of another action, a handler that does not await (a "clear" button), a
  declared action that does not (a reset), an effect's apply. A write no run
  makes starts where it is made; a run's starts where the run did; what an
  `onFlush`/`onSettled` callback a run registered writes is the run's own
  (never a later writer against it). Taken over a refusal: a slow load and a
  clear that does not await is the commonest UI pattern there is, and the
  guide's rule zero already says the run that started last writes — before,
  (a) and (b) counted only runs of the run's own family, so the older answer
  overwrote the clear in both builds (r15 p05, p06). Functional writes still
  land, and are counted as later writers. *Lowering:* the runtime stamps each
  run's start and each write's writer (`ref/compile/answers.ts`, `lastBy`); the
  interpreter the same (`Interp.lastBy`). S-action-11, `compiler/test/races.mjs`
  (clear-after-load, action-reset, reset-then-load).

- **AC-1m (One family writes after an `await`) — taken 2026-12-02 (round D1,
  a restriction, not an inference).** AC-1l orders the runs of one family: a
  declared action's, or every handler that is an action (F1). Judged with
  probes in both builds (click one, then another 10 ms later), nine ordinary
  shapes still ended on the older click's answer: two declared actions writing
  one source after their `await`; an action and a handler; two actions that call
  one helper after it; and a handler that awaits and writes nothing itself — no
  action (AC-1b), so its runs are numbered by nothing — calling an action, or a
  prop's or a context's function, after its `await`. Two refusals:
  - `AWAIT_THEN_CALL`: a closure that awaits and writes nothing itself calls,
    after an `await`, an action, a function it was given (a parameter, a
    prop's, a context's) or a closure of the component that writes. An action's
    call prints the closure's own steps as an action (`action handle(e) { … }`,
    `(e) => handle(e)`), whose runs are numbered; *(2026-12-04, round G)* so
    does a given function's — it printed that the waiting is the state's (an
    action per component would be a family per component), a template no
    paste followed; AC-1l (c) orders the families' writes, measured.
  - `TWO_ASYNC_WRITERS`: a source written after an `await` by runs of two
    families, at overlapping places AC-1l orders — a plain write (not functional,
    not a guess) of the whole source or of a path of written-out keys; what a
    helper action called after the `await` writes is the caller's. One action,
    called from each place with what tells them apart, is printed. *(2026-12-04,
    round G, re-check 17's c05)* Where it is not (the two differ in more than
    literals: the guide's "write the error both ways" in two actions), each
    plain write of the source after the `await` is printed functional
    (`failure := _ => e.message` in place of `failure := e.message`, with its
    line): a functional write is no place AC-1l orders, and the last to land
    shows — the message says that is for what may show so (an error's message,
    a log).
  "After an `await`" is in the order the statements are written: a call whose
  arguments await is after; a loop whose body awaits is after from its first
  statement; a `catch` and a `finally` are after where the `try` awaits; a
  closure written in the run, and an inline `action { … }`, are their own.
  Census (scenarios and examples; the benchmark's): 0 newly refused. Kept
  accepted, and right in both builds: handlers in two components writing one
  module source (one family), a declared action that calls a prop's function
  after its `await`, functional writes, run-keyed and disjoint paths.
  *Not reached (known limit):* a function given to two components, each
  calling it after an `await` in a declared action of its own — two families,
  and the write is the function's, which neither sees. Executable:
  S-action-10, `compiler/test/async-writers.mjs`. *The printed forms
  (2026-12-03, re-check 16's M2, M3):* AWAIT_THEN_CALL's actions have a name
  each (`handle`, `handle2`, …, none the scope has: two buttons printed two
  actions `handle`, a DUPLICATE_DECLARATION once pasted; not the line, which
  a message must not change with — a comment above the program moved it), and TWO_ASYNC_WRITERS prints the one
  action whole for an action and a handler that takes nothing too — the
  handler's steps become the call (`loadPanel("fast", 30)` in place of
  them). `compiler/test/callbacks.mjs`.
