# 06 — Stores, questions, actions

**Status: OPEN (2026-10-21).** Structured values, sources with a standing
question, drafts, keys, streams, and the imperative forms that tie writes to
async work: `action`, `guess`, `refresh`, `affects`. Rules cite Solid's
F-9, F-11 and the derived rules they restate. In `ref/`: ST-1…ST-6,
AC-1…AC-5 (S-store-1…5, S-solid-8/9/15/20/26/32…35/37). Optimistic path writes: S-store-6. AC-6 `until`: S-action-2. AC-7 try/catch: S-action-1. A functional guess over a held input, and two actions guessing one slot (H-11): S-action-3, S-action-4. AC-1b…AC-1d (inferred actions, held writes, stale own reads): S-infer-1…5. AC-1e (stale write-back): S-infer-6. AC-1g (an answer takes only what is the server's): S-infer-7.

---

## ST — Structured values

- **ST-1 (Structured vs atomic is the type).** A source or equation whose
  value is an object or array is structured; there is no separate store
  primitive. Atomic lowers to `createSignal`/`createMemo`, structured to
  `createStore`/`createProjection`. A function is an atomic value: a `:=`
  source initialized to one holds it, and since Solid's `createSignal(f)`
  computes the signal with `f`, the lowering gives it `() => f` (S-store-9;
  a write of a function applies it, W-6).
- **ST-2 (Dependencies are per object identity, per key).** A read of `o.k`
  depends on `(o, k)`; a read of a reactive name depends on its root. Reaching
  `o` through `x` tracks every step. A shared object reached through two
  names notifies readers through either (S-region-3 instant 6).
- **ST-2a (Writes).** `x := v` replaces the root; E-6 per-path equality
  applies (an equal-by-paths value is a no-op and keeps the old identity).
  `x.a.b := v` mutates in place and notifies `(x.a, b)`; readers of `x`
  alone are not notified. Several path writes in one imperative run are one
  change (W-3).
- **ST-2b (Equation results).** A structured equation result is compared per
  path with its previous value (E-6): equal → cut, keep old identity;
  otherwise the root changed. With a key (ST-4) the result is reconciled
  instead.
- **ST-2c (Pending is per key).** [Solid F-9, D-30, S-37] A held path write makes
  `pending? x.a` true and leaves `pending? x.b` false; a root write or a
  re-ask of a source with a question (ST-5) makes the whole family pending
  (S-solid-37 and its variant).

## ST-3 — Draft

An equation may write only its own draft, in its own body:

```rx
selected = draft(pre selected -> {}) { d[id] := true; d[prevId] := false }
```

- **ST-3a.** `draft(e) Block` evaluates `e` (normally `pre x -> seed`),
  binds a copy of it to `d` in the block, runs the block (the only place
  `:=` appears in reactive scope, and only on paths rooted at `d`), and the
  equation's value is `d`. Writes are the delta (O(changes)); the copy is
  made along written paths only, so untouched sub-objects keep identity
  (S-store-2). E-6 then compares the draft with the previous value per
  path: an unchanged key's readers and effects are quiet.
- **ST-3b.** The block is reactive scope for reads: every read is an input.
  It is not imperative scope: no `io` calls, no writes to anything but `d`
  (W-1 applies), no `await` except as an equation input.
- **ST-3c.** A draft never escapes its body: a closure that captures `d` and
  runs later is rejected (O-3). Late answers are `yield` (ST-6), not
  callbacks into a draft.

## ST-4 — Key

- **ST-4a.** `x: T[] key k = e` (abstract syntax `x key k = e`; also on a
  source, `source x key k = e`) declares
  that elements of `x` have identity `k`. A new result — an equation's
  next value, a direct replacement or the result of a functional write
  (`rows := rs => rs.map(r => ({ ...r, done: true }))`) — is **reconciled**
  by `k`. The updater runs once against the current slot, including earlier
  writes in the change (W-6). This applies to both kinds of source
  (`:=` and `=`) and to the displayed values during and after a guess.
  A surviving key keeps its row region through rollback or confirmation
  (S-store-keyed-reorder). Rows with the same key keep their object identity and receive
  per-key path updates (their readers run only for changed keys); new keys
  create, missing keys remove; a reorder moves rows (S-store-3). `pending?`
  and `latest` on an element follow the key.
  The key applies at any depth, as Solid's: on a record (`x key k = { a: …,
  b: … }`) every list inside it is reconciled by `k` (taken by default,
  2026-11-15).
- **ST-4b.** `for u in x` over a keyed collection uses the key for row
  identity (RG-2a). A collection derived from a keyed one by selection
  (`filter(rows, …)`) keeps the rows' identity and needs no key of its own;
  an unkeyed `for` over records that are rebuilt on every change (`map`
  into fresh objects) is a diagnostic (`UNSTABLE_LIST_IDENTITY`, bin S).
  The same diagnostic applies when a row owns local state, an effect or
  a setup instance and the checker can see that the list may replace its
  records, including a whole write or a new answer. This covers view and
  equation rows, including state in a local component mounted in the row.
  A fixed list, edits confined to record fields and selection of existing
  elements need no extra key. Scalar items already have value identity.
- **ST-4c.** Solid: `createProjection(fn, seed, { key })`, `<For keyed>`.
- **ST-4d (One row per key) — 2026-11-22.** Rows with one key are one row
  to Solid: the second takes the first's region and its state, or is
  dropped. Where a keyed list's rows are written out — the seed of a
  keyed source, a keyed equation whose expression is a list of records,
  and (widened 2026-11-22) the value a write or a guess gives a keyed
  list, whether it is the list itself (`rows := [{ id: 2, … }, { id: 2,
  … }]`) or what an expression-bodied updater answers (`rows := rs =>
  [{ id: 9, … }, { id: 9, … }, ...rs]`) —
  two with the same literal key are `DUPLICATE_KEY` (bin S). The rows
  compared are the ones in that one list literal: a written row against
  what a spread beside it holds (`[...rs, { id: 1 }]`) is the run's to
  know, like any key that is computed. Rows that
  come from data (an answer, a write computed at run time) are the
  data's to keep distinct: the key's value is not known before the
  program runs, so that half is bin R. Solid does not report it; since
  2026-12-12 this language's runtime warns it in a development build
  (Solid's `DEV`): a keyed source's seed and every value written to it, a
  keyed equation's value and a keyed question's answer are scanned once
  per change for a key seen twice, and the first is said
  (`DUPLICATE_KEY (06 ST-4d): rows holds two rows with id 1 …`, a console
  warning). It changes nothing the program does, and a production build
  carries no scan (08 CN-2: the static check does not become a run-time
  one; this is development advice beside it). Found by the
  pre-application audit (eval/results/pre-application-2026-12-12, B3).

## ST-5 — A source with a standing question

- **ST-5a.** `source x = e` (not `:=`) declares a source whose value is the
  equation `e` **until written**: it re-derives when `e`'s inputs change, and
  a write `x := v` overrides it until the next re-derivation. `e` may
  `await`. `e` may also be a constant (`source editing = null`,
  `source cart = []`): a question with no inputs, whose truth is that
  constant — the shape for provisional UI state that a guess (AC-3) can
  clear and that reverts to the truth when the hold ends (examples/users.rx,
  examples/cart.rx). Solid: `createSignal(fn)`, `createStore(fn, seed)`;
  written both plainly and optimistically, a `createSignal(fn)` truth under
  a `createOptimistic(() => truth())` layer.
- **ST-5b.** Its question (V-9) is `e`'s inputs. `refresh x` re-asks it
  quietly; `affects x` declares that in-flight work will change it (H-9).
- **ST-5c.** Any source, and an equation (V-2), are the legal targets of
  `guess` (AC-3): a guess needs a truth that will confirm or correct it. An
  equation's truth is its expression, a source's its question's answer and
  its plain writes (since 2026-11-20; before, a `:=` source was
  `GUESS_NO_QUESTION`). A guess is not a write of the truth,
  so an equation still takes no `:=` (W-1). A guessed equation lowers to
  Solid's `createOptimistic(fn)` / `createOptimisticStore(fn, seed)`, whose
  setter only guesses; a guessed source with a question to a
  `createSignal(fn)` truth under a `createOptimistic` layer, because it is
  also written plainly. Not a deferred equation (`GUESS_ON_DEFERRED`): its
  value lags the one a guess would be confirmed by (V-16). Not `props` or a
  parameter (O-4): guess over the child's own equation of a prop
  (`shown = props.title`), which shows the guess where the child reads it
  (S-guess-equation).

## ST-6 — Streams

- **ST-6a.** `yield v` in an equation body is another answer to the same
  question: a quiet update (F-9), each landing its own change —
  `pending?` is `false` after the first answer. A change to an input
  restarts the body (R-4) — later answers of the old body are inert — and
  runs its `finally`. `yield` has no meaning in imperative scope. In `ref/`
  a stream is a flight that lands more than once (S-store-5); the body form
  waits on 07's concrete syntax.
- **ST-6b.** `await* e` of an async iterable is its latest answer; the loop
  is implied (07: streams are `await*`). A plain `await` takes one answer —
  of an async iterable, its first; later landings are not its answers (the
  three runners in `ref/` follow this since 2026-10-24; S-store-5 reads its
  stream with `await*`). A keyed structured stream reconciles each answer
  (ST-4).
- **ST-6c.** Solid: an async-generator memo/projection; `live(fn)`.

---

## AC — Actions and guesses (imperative forms)

- **AC-1 (action).** `action name(params) { … }` declares an `io` function
  whose body is **one change** across its awaited work: every write between
  entry and return belongs to that change and is held until the body returns
  (F-2's explicit form) — that is, until every `await` in it has landed. The
  questions its writes cause (a fetch re-asked because a source changed) are
  not the action's: they hold the change only as any change's pending
  readers do (H-2…H-6), so an action with no `await`, `select(id) { selected
  := id }`, is an ordinary instant and a `loading on(selected)` shows its
  fallback at once (clarified 2026-10-24: all three agents of the second AI
  test asked). The
  handler that launches it is the same instant, so the handler's own plain
  writes — before or after the call — are the action's and are held with it
  (D-7's same-tick adoption); to land something now, make it a guess, a
  separate event, or an `onFlush` run (02 EF-8).
  `action { … }` inline in a handler is the same for one run, and so is an
  arrow whose body guesses, declares `affects`, or writes and awaits
  (AC-1b). There is no
  escape: a write after an `await` is still the action's (the language has
  the scope, so none of 2.0's generator plumbing — S-9's "fresh write
  escapes" is unwritable; S-solid-9 is the inverted port). A rejection
  inside the body ends it like a return: the writes it held commit, and
  only its optimistic state reverts — a write is intent, a guess is the one
  provisional state (ruled 2026-10-22 against the oracle, DV-2; S-solid-8
  and S-solid-32 variants). Compensation is the catch's job. An action body suspends only at a
  statement-level `await` (`await e`, `let v = await e` or `x := await e`,
  each with a `catch (x: C) => alt` after it if wanted: a matching rejection
  is the statement's value, R-f-4). `x := await e` (2026-12-22) is
  `let v = await e; x := v`, so its target names no computed key, which
  would be read on the other side of the wait. An `await` anywhere else in imperative scope is
  `AWAIT_IN_EXPRESSION` (bind it first; S-await-1). The instant
  begins when the run suspends or returns (H-10). An action called from a
  handler is launched, not awaited: the handler continues, and the
  handler's own writes are the same instant's change (D-7's same-tick
  adoption). The same holds for one launched from an apply block, an
  `onSettled` or `onFlush` callback, or at mount (2026-12-17): the writes of
  the run that launched it are its change, and a write made later by
  anybody else is not, though nothing has written since (S-action-11,
  S-action-12; Solid joined it, 05 DV-35).
- **AC-1b (Inferred action).** [ruled 2026-10-28] An arrow function in
  imperative scope, including an element's event handler (02 SC-4), is an
  action when its own statements include `guess x := e` (AC-3),
  `affects x` (AC-5), or both a write to a source (W-1) and a
  statement-level `await` (07 decision 16). It is then `(ps) => action { B }`
  with every consequence of AC-1: one change across its awaited work, its
  writes held with it, its guesses living over that hold, and every failure
  it can produce caught (R-f-6). "Own statements" excludes the bodies of
  closures inside it, each inferred on its own, and an inline `action { … }`,
  which is its own run; it includes the statements of a local closure the
  body calls by name (`let f = () => { … }; f()`), whose writes are this
  run's. Calling an inferred arrow launches the action, as calling a
  declared one does. A body that awaits and writes nothing is a plain run.
  An `effect`'s apply block is never inferred: its return is the effect's
  cleanup (EF-5), which an action's body cannot give, and the next run's
  cleanup could not cancel an action in flight. A server function's body is
  never inferred. A guess in either stays `GUESS_OUTSIDE_HOLD`.
  A run continues after the defining or calling region leaves. This
  includes a child action completing a parent's update, a sibling callback,
  a parent's handler installed by a child and an action invoked by cleanup.
  Rejection still reaches catch and finally can suspend. Disposal ends setup
  (EF-5a), removes readers and leaves the timing of writes, guesses and
  action completion unchanged. A suspended run can keep its captures until
  the host answers. Use an explicit host cancellation protocol if needed.
  Take the identity of a write's subject before suspending (S-action-10).
  Actions still use Solid's `action` (11). Solid: a TypeScript function's promises are invisible to the
  transition, so its author writes `action(function* () { … })`; here every
  suspension is a statement the compiler sees, so the keyword is needed only
  to hold a write on purpose (AC-1c) or to name an action (S-infer-1, 3, 4).
- **AC-1c (Held write).** [ruled 2026-10-28] In an inferred action (AC-1b),
  a plain write from which some path of the body reaches an `await` is a
  compile error (`HELD_WRITE`): it would be held until the work ends (AC-1),
  so a later write in the body hides it and otherwise it lands late, and
  nothing in the text says so. The fix names what the write is for:
  ephemeral state that shows while the work runs ("saving", a spinner, a
  pending row) is a guess, `guess x := v` (ST-5c; on any source, `source
  saving := false`); a reset that lands
  now and stays (clear an input, close a menu) is
  `onFlush(() => { x := v })` (02 EF-8). Hiding an action's own old error is
  a guess beside the plain clear (07 decision 18). A write meant to be held — a
  transition: `action go() { id := 2; await prefetch() }` (S-solid-20) — is
  written in a declared action, which this check does not cover: `action`
  is the author saying "hold it". Guesses and `affects` are not plain writes
  (S-infer-2). The check is the language's, not Solid's (Solid cannot see a
  body): it adds nothing at run time.
  - *In a declared action (2026-12-16).* The same write there is advice,
    `WRITE_BEFORE_AWAIT`, never an error: the form says the body is one
    change, and the write may belong with the answer. It is given once for
    each source a run writes, where the run holds that write: an `await`
    follows it on some path, or it is in one change with a call of an action
    that awaits (decided as in AC-1h, *What awaits*; a call of one that does
    not await holds nothing). It is not given for a write after the last
    `await` of its path, a source the run also guesses (it shows now), a
    source a pending equation of the module awaits on (the write starts the
    work it waits for), an `onFlush` callback's writes, or an inferred
    action's (they are `HELD_WRITE`). The message names the three fixes:
    `onFlush`, `guess`, or the write after the `await`.
    The work may start elsewhere than in an `await` or a named call: an
    inline `action { … }` that awaits, written beside the write, and a prop
    of the component that some application in the module gives an action that
    awaits, itself or in a function that starts it (`open := false;
    props.onSave()`). And the write may be the parent's: `props.onClose()`
    before an `await`, where `onClose` is given a function that writes. The
    message then names the call, and `onFlush(() => { props.onClose() })`.
    Not seen: a write an imported action makes, and props across modules (a
    signature does not say which of a component's props it calls in a run
    that writes). S-action-8, S-action-9.
- **AC-1d (Stale own read).** [ruled 2026-10-28] In any imperative run — a
  handler, an apply block, an action body, declared or inferred — reading a
  source that the same change has already written, on some path before the
  read, is a compile error (`STALE_OWN_READ`). The read gets the committed
  value, not the write (02 W-4, 05 H-10, SC-2). Solid agrees: in 2.0.0-rc.19
  an `action()` that writes a signal, yields, and reads it again gets the
  old value until the action commits. "The same change" is the whole body
  for an action (AC-1) and the stretch up to the next `await` for a plain
  run, where the `await` ends the change (07 §5). Keys count: after
  `x.a := v`, reading `x.a` or `x` is stale and reading `x.b` is not. A
  guess is a write the run does not see either (H-10). A functional write
  (`x := v => …`, W-6) reads nothing now; a closure's body runs later,
  except a local closure the run calls, whose reads are the run's, and
  (2026-12-22) the closure given to a list method (`forEach`, `map`,
  `filter`, `reduce`, `some`, …), which runs now, once for each item: its
  body is a loop's (07 §5). So in `rows.forEach(r => { total := total +
  r.n })` each turn reads the committed `total` and only the last row
  would count; it is refused as the `for (const r of rows)` that says the
  same is, and `total := t => t + r.n` adds them all. The closure may be
  written there or be a local (`compiler/test/stale-values.mjs`);
  `pending?` probes the verdict. `latest x` includes writes other changes
  hold, so it still misses this change's write to `x` and is subject to
  AC-1d. An action called by name shares the change. Its reads count
  against caller writes that reach the call, including across the calling
  action's awaits. A named function that reads a source also observes
  the snapshot. Follow known local aliases. Writes in a called action
  before its first suspension count against subsequent reads in the
  caller and calls it makes on the same path. Pass the replacement
  as an argument (S-infer-called-action).
  What is computed from the source keeps its value until the change ends
  too (2026-12-23): after `items := ["a"]`, reading `total = items.length`
  or calling `fn count() => items.length` is `STALE_OWN_READ` (S-infer-16).
  The rule follows a call wherever it is declared (2026-12-23): through an
  import, an instance of a hook, a record, a context and a prop. A source
  is named by its declaration and the path in it (a *place*), and an
  export's signature says where it stands, what a call writes before its
  first `await` and what it reads (09 MO-3, `state`). `add("a"); save()`
  is refused where `save` reads what `add` wrote, whichever modules they
  come from. A component cannot say whether `props.set(…)` writes what
  `props.n` reads. Its signature says that it does the one and then the
  other (`changes`), and each application, or the provision a context is
  read from, says whether they are one source. The error is at the
  application and names the component. Constants, functional writes,
  another field, another instance of a hook and a guess (it shows at once)
  are none of this. A value the checker cannot name, from JavaScript or
  through an index, makes no claim. S-module-79; `ref/shapes.ts` writes one
  program in sixteen shapes and asks one verdict of all.
  A `catch` goes on from where its `try` can fail (2026-12-21): the plain
  writes of constants and of the run's own locals that end a `try` cannot
  fail, so a `catch` never follows them, and `try { await save(); step :=
  "done" } catch (e) { note(step) }` reads `step` as committed. A write before
  the last thing that can fail still counts. Nor can a last call of an
  action that catches everything (2026-12-23), given arguments that call
  nothing.
  Every other read is
  the committed snapshot it always was, with no error. The fix is the local
  the value came from (`let n = seq + 1; seq := n; … n`) or a functional
  write (S-infer-5).
- **AC-1e (Stale write-back).** [taken by default 2026-10-28] In any
  imperative run, a plain value write `x := e` after an `await`, where `e`
  is computed from a read of `x` taken before that `await` — directly, or
  through locals bound from it — is a compile error (`STALE_WRITE_BACK`).
  The read is `x` as the run started; whatever changed `x` while the run
  waited (another action, a reload, a click) is erased by the write: a
  lost update. Keys count as in AC-1d: a read of `x.a` or `x` and a write
  of `x.a` or `x` overlap; a read of `x.b` and a write of `x.a` do not; an
  index computed from `x` (`let i = indexOf(x, …); … x[i].f := v`) is not
  the written value and does not count. The fix is the functional write
  (`x := v => …`, W-6), which applies to `x` as it stands at the write, or
  a guess (`guess`, AC-3) that the answer replaces. A guess or a write
  before the `await` is the change's own and is not checked; nor is an
  awaited answer (`let r = await …`), which is the server's, not a
  snapshot of `x`. The reads follow the value (2026-12-21): through a `let`
  assigned again (`v = n`, `out = [...out, r]`), by whichever branch or
  turn of a loop it was assigned, and through a loop's item, which takes
  the reads of its list. An assignment counts from where it stands, so a
  value read again after the last `await` is fresh
  (`compiler/test/settled-locals.mjs`). They follow it as the run goes
  (2026-12-21, review): a `catch` or a `finally` starts from what the
  locals held wherever the `try` could fail: at an `await`, a call, a
  `throw`, the start of a loop or a list spread (`[...rows[0].tags]` of
  nothing), and a write that applies a function or goes into a part of a
  part. A plain read does not fail. What a `finally` or a `catch` of one
  class lets by reaches the `catch` around with what it held. A loop
  is read again until its locals hold nothing new, within the bound of 11
  CP-9b; a name taken over in a block (a loop's item, a `let`, a
  parameter) stands again after it. A list changed in place (`push`,
  `unshift`, `splice`, an index) holds what it was given, also from a
  `forEach`. A list method, a local closure called here and the function
  of a functional write are read for what they answer, so
  `x := xs => xs.map(r => r.id === old.id ? { ...old, done: true } : r)`
  is stale. A compare-and-set is not (2026-12-22): `x := v => v === "" ? old
  : v` puts `old` back only where the present value is still the one the run
  left, a literal or a local that is not of the present value, and keeps
  anything newer (S-action-26). And one that adds to the present value (`v => v + old`,
  `xs => [...xs, old]`), finds a row by its id or names the field it sets
  is not (`compiler/test/stale-values.mjs`). There `a ?? b` and `a || b`
  are either of the two, and what stands before `&&` is a test. A read of
  an equation or a `fn` of the module is a read of the sources it is
  computed from (`for (const r of open)`, where `open = rows.filter(…)`);
  a record equation is not told apart by field. A count or an index computed in a
  loop over `x` is not a value of `x`. The check is the language's (Solid cannot see the read,
  the suspension and the write in one body): it adds nothing at run time.
  Found by the AI eval's round 4 (eval/results/change-2026-10-28): 2 of
  its 3 .rx defects, and a latent one in a run that passed every test; on
  all 76 eval .rx apps and the repository's examples it fires on those 3
  runs only (S-infer-6).
- **AC-1f (Calls pass the parameters).** [taken by default 2026-11-14] A
  call of an action passes every required argument and may omit trailing
  optional ones. In `action announce(text: string, delay?: number)` an
  omitted delay is `undefined`. The checker reports `ARGUMENT_COUNT` for
  missing required arguments and for extras. An exported action carries
  the same bounds through imports and barrels (MO-3). TypeScript checks
  the value types and callbacks passed as props. S-check-1 and S-module-46
  cover these cases.
- **AC-1g (An answer takes only what is the server's).** [taken by default
  2026-11-17] In a declared action, a write after an `await` into a source
  with a question (the server's answer, ST-5a) takes only the `await`'s
  value, plain arguments, and its own value at the write (a functional
  write's argument, W-6). A value that names, directly or inside its
  closure, a source or equation, a local read from one (before the `await`
  or after it), or a parameter typed as a row (a type that is not
  `number`, `string`, `boolean`, a literal, `null`, or a local alias of
  those) is a compile error (`STALE_CAPTURE`). Such a value is what the
  screen showed, not what the server answered: by the time the server
  answers, the row may have changed (a rename accepted), be somewhere else
  (an earlier move declined), or carry a write another action holds with
  this one (a shared list, H-11), which a read does not see (H-10). The
  write puts the old row, count or place into the answer, so the screen
  shows a lost edit or a row twice. AC-1e's fix, the functional write, does
  not help when its closure names such a value. The fix is to find rows in
  the answer itself by id (`x := rs => …`), or, when the server's answer
  doesn't say where a row is now (a move answers only where it went), to
  re-ask the answers it left and joined (`refresh x`). Plain parameters
  (an id, a title, an index the handler worked out) are what the user
  asked for and are not checked; nor is an untyped parameter, a guess, a
  write before the first `await`, or a write to a source without a
  question (a failure record keeps what the user tried). A write that AC-1e
  reports is not reported again. Principle: a write must not read stale
  state. Found by the AI eval's round 15 (eval/results/round15-2026-11-16):
  the moves of 4 of 6 frontier board apps wrote the card they were given or
  the column it was in at the click, and in a probe on the first draft of
  this rule (pre-`await` reads only) 2 of 3 apps moved the read after the
  `await` and lost a rename held with the move. On round 15's 24 .rx apps,
  the 19 .rx references, the examples and 161 .rx apps of earlier rounds it
  fires on 9 of the 12 round 15 board apps, each time on the traced defect,
  and on 3 October apps that write `x := x.map(…)` after an `await`
  (S-infer-7).
- **AC-1h (Lost update under a hold).** [taken by default 2026-12-13]
  Expression-bodied handlers are runs too. In `() => add(issued + 1)`,
  if `add` writes its argument back to `issued` under a hold, a second
  click can mint the same ID. This is `LOST_UPDATE`, including through
  locals and named actions that forward the argument (S-infer-called-action).
  A plain value write `x := e` in any imperative run, where `e` is computed
  from `x` as this change reads it — directly, or through locals bound from
  it, keys counting as in AC-1d — is a compile error (`LOST_UPDATE`) when
  some action holds a write to `x` at an overlapping key. A write is held
  when an `await` follows it in an action (AC-1), or when the run that makes
  it launches an action that awaits (the handler's writes and the action are
  one change, AC-1, D-7); an action awaits when its own statements do, an
  inline `action { … }` in it does, or an action it calls does. While a
  write is held, every read sees the committed value (H-10), so a second
  click, or any other run, computes from the old value and its write drops
  the held one: three quick clicks on `action like() { likes := likes + 1;
  await save() }` show 1. Plain Solid 2.0.5 does the same. AC-1e covers the
  read taken before an `await`; this rule covers the read of the same
  change, wherever the hold comes from. The fix is the functional write
  (`x := v => …`, W-6), which Solid applies to the slot as it stands, held
  writes included. A write after an action's last `await` lands when the
  body returns, unless runs of the action share a change (next item); a
  guess is not a plain write (it shows now, H-11). Only the block that declares `x` writes it (W-5), so every
  writer is in the module. [extended 2026-12-13]
  - *After the last `await`.* [2026-12-22] Two runs that overlap are one
    change when they guess or write one source, and a change lands when the
    last of its runs ends (AC-1). So where an action guesses, or writes
    plainly, before an `await` (itself, or in an action of the module it calls),
    `n := n + 1` after its last `await` can wait for another run, which
    reads the old `n`: two clicks count one, in plain Solid too. It is
    `LOST_UPDATE`. `affects` alone does not join runs. The same holds for an
    action of another module that computes a source from its own value
    (`notify(…)` with `let id = last + 1; last := id`): its signature says
    it `counts` that source (09 MO-3) and the call is refused where this run
    holds the write. There write `last := v => …`, or read `latest last`, which
    includes the held writes. An imported action that writes or guesses in
    its caller's change joins the runs as one of this module does: its
    signature says `joins(["asked"])`. A write in its `onFlush` lands at
    once and joins nothing. [2026-12-23] An action reached through a record,
    a hook, a context, a prop or a closure counts the same. Where the write
    is this module's, it is the write that is refused, and the message says
    which call holds it. Where it is not, it is the call, or the import or
    the equation through which it enters this module. S-action-27,
    S-module-81; `ref/overlaps.ts --shapes` asks nine ways to reach one
    action for one verdict.
  - *Across modules, hooks, contexts and props.* [2026-12-23] `set(n + 1)`
    writes what it read of `n`, wherever `set` is declared. It is refused
    where an action of any module between the two holds a write to `n`: a
    signature says which of the sources an export writes are held there
    (`held`), and what a component gives to a prop or a context's function
    is settled where it is applied (AC-1d, `changes`). `<Step n={n}
    set={set} />`, where `Step` calls `props.set(props.n + 1)`, is accepted
    until an action holds `n`. The fix is a function that takes the change
    and not the new value (`bump={() => { n := v => v + 1 }}`). An equation
    or a `fn` between the read and the write counts too: `set(total + 1)`.
    Not seen: a module that holds a source another module's component
    writes, where neither imports the other. S-module-79.
  - *An action that awaits, called by another.* [2026-12-22] What an
    awaited action writes is its caller's change until the caller ends.
    `await save()` is over when the caller goes on, so by itself it holds
    nothing the caller writes last: `await save(); n := n + 1` is accepted
    where `save` writes and guesses nothing. Where it does, two runs of the
    caller share that. An action that starts work it does not wait for
    (`log()` where `log` awaits, an inline `action { … }`) is not over, and
    holds the caller's writes. The other way round, `n := n + 1` at the end
    of `save` is `LOST_UPDATE` where another action awaits `save`, or starts
    it in a change with other work, a guess or a write, itself or in what
    called it (a handler, a loop). A caller that only awaits ends a moment
    later, which is enough: a promise that a cache hands to two runs resumes
    both at once. Both were accepted, and two clicks counted one, in plain
    Solid too. S-action-28; `ref/overlaps.ts` runs seeded actions that call
    each other in Solid, with the starts overlapping, against the verdict.
  - *Beside a functional write.* [2026-12-16] A functional write reads
    nothing, but a plain read of the same source in the same run does:
    `let n = seq + 1; seq := v => v + 1; add(n)` mints an id from the
    committed `seq` while `add` awaits, so two quick clicks mint the same
    one. Where the write may be held, such a read is `LOST_UPDATE` too.
    The read counts however it is reached: in the argument itself, through
    an equation, a `fn` or a local closure, or by `peek`. So does the write:
    by a named updater, or in an action of the module the run calls
    (`bump()`). What counts is that the value leaves the run, in what is
    given to an action that awaits. A guard (`if (seq > 5) return`), a log
    and a message computed from the value before do not. `latest seq` reads
    what the held write moves the source toward (R-12). It is seen across
    modules, hooks, records, contexts and props (2026-12-23): `add({ id:
    nextId }); bump()` in one change, where `bump` writes `nextId` as a
    function of its value. See S-infer-15, S-module-79.
  - *Through another source.* [2026-12-16] `m := n + 1; n := 2` in a change
    that is held stores in `m` a value computed from `n`, and moves `n`, in
    one run. Until the change lands every read answers the committed `n`, so
    a second click computes `m` from the value the first one left, whichever
    of the two writes comes first. It is `LOST_UPDATE` at the write of `m`
    when the run reads `n` plainly for that value (directly, through locals,
    or in a functional write's body), both writes are in the change on one
    path, and the change is held (as above). `latest n` is the read to use;
    so is one local given to both writes, or an `onFlush` around the pair.
    "On one path" is with no `await` between them, and "held" is by a later
    `await` of that path: `m := n + 1; try { await send() } catch {} n := 2`
    is not it, nor is `n := 2` in that `catch`, in a `finally`, or in the
    `try` after its `await`. What the `try` was entered with reaches its
    `catch` only where something before the first `await` in it can fail: a
    call, a `throw`. Two writes of constants and a read of `n` on another
    path are not it either. Not seen: the pair split between this
    module's run and an action of another module, or inside a callback JS
    runs. S-action-8, S-action-9.
  - *What awaits.* Whether a call launches an action that awaits is
    decided by the callee's value (MO-3a) `awaits`. For an action of this
    module, it comes from its body, through what the body calls. For an
    arrow, it comes from what the arrow calls. For an import, through any
    re-export, it comes from the signature row's `awaits` word (MO-3). An
    instance's field says `"awaits":true` in its value. An action that
    does not await but is called in a held change writes in that change,
    so its writes, and those of the actions it calls, are held with it.
  - *Through a parameter.* A value that reaches the write through an
    action's parameter is read and written by the caller. For example,
    `set(x + 1)` where `action set(v) { x := v }` counts as a
    read-modify-write of `x` at the call, also when the parameter is handed
    on through further actions. A functional write (`x := f`, the function
    given) reads nothing.
  - *Given functions.* A run calls a function it was given (a prop, a
    parameter of the action, a member of a context it reads), and some
    read-modify-write in the module overlaps one of that run's writes. That
    run leaves an obligation: what is given there may not be an action that
    awaits. A component's signature carries it as `nowait([["","onBump"]])`,
    an action's row as `nowait([0])` (MO-3). It is checked where the value
    is given: a prop at the element, an argument at the call, a context
    member at its provision. It is refused there as `LOST_UPDATE` when the
    value awaits. It is passed on when the value is itself given: a prop
    forwarded, an arrow that calls a prop, or the action's own parameter.
  - *Host callbacks.* [taken by default 2026-12-13] A JS host never holds a
    write (only `.rx` actions do, AC-1), but it calls what it is given. A
    call that runs a function it is given now — what its value says
    (MO-3a: a declared function type with no `handler`, `relays`, an
    action's or a fn's body) — launches what that function launches:
    `runNow(save)` holds the writes of its run when `save` awaits. The
    callbacks one JS host is given together — the `handler` props of one
    application of a JS component, the `handler` arguments and callback
    fields of one call of a JS function — may be called by the host in one
    event, so in one change (D-7): when one of them is, or launches, an
    action that awaits, the writes of the others are held with it, and a
    read-modify-write of the same source anywhere is `LOST_UPDATE`. The
    checker cannot see that a host calls them apart, so it assumes it may
    not; the functional write keeps the integration. A `handler` is called
    later, from the host's own event (MO-10g): a host that calls one
    synchronously during a call from `.rx` breaks its declaration, and
    `rx-verify` refutes that on the calls its probes make (S-infer-12).
  - *Pending readers.* [taken by default 2026-12-13, G6] A run that
    writes a source some pending equation reads holds all of that run's
    writes until the equation settles, exactly like a run that launches an
    action that awaits (AC-1): the write starts the equation's work, and the
    change it is in waits for it. A pending equation is one with an `await`
    of its own, a `held` row with holds, or a call whose result has a
    pending field (an `instantiates` result). A view read (`{…}`, an
    attribute, an `if` or `for` head) with an `await` of its own is an
    equation the view makes and counts the same way; its signature entry
    names it `{await …} (line n)`. So does a call that answers later: a
    `fn` whose own body awaits (followed into its body for what it reads,
    `u = load(id)` or `u = load()` reading `id` by closure), or an imported
    one whose signature says `pending`. A `fn` that only reads a pending
    equation does not wait. What it reads counts through
    the equations it reads, and through the props of a component it is fed
    (`<U id={id}/>` where `U`'s pending equation reads `props.id`), to any
    depth. A component's signature carries those props, each with the
    equation, as its last word, `pends([["id","user"]])`, so the trace
    crosses modules, barrels, wrappers and installed packages
    (S-infer-14). Keys count
    as in AC-1d: a write to `form.b` is not held by an equation that reads
    only `form.a`, nor by a local or imported component reading only
    `props.form.a` where `form` (or a static path to it) is passed,
    through wrappers forwarding `props.form`. A signature preserves the
    static path as `pends([["form","user","a"]])`. If recursion keeps extending a path, the
    checker conservatively counts the whole prop. The path ends at the
    first computed key. A whole-field read, a whole-props read or a
    two-part entry covers the whole field. Under `latest`, `pending?`
    and `peek` nothing is read.
    So `id := id + 1` there is `LOST_UPDATE`, and so is `plain := plain + 1`
    in a run that also writes `id`; measured on solid-js 2.0.5, two quick
    clicks never ask for `u3` (S-infer-13; for a view read too, "Variant
    view read", where a superseded `u2` answer also releases nothing). A
    call that answers later read in the view (`{load(id)}`) is lifted to a
    flight of its own (07 §3) and holds the same way (S-infer-13 "Variant fn
    call in the view", S-infer-14 for an imported one). A call whose result has a pending field needs no tracing
    anywhere else: nested in an equation or a view read (a record, an
    array, a conditional, `f(…).data`) it is refused unbound (E-9
    INSTANTIATION_NOT_BOUND, MO-10f RESULT_AS_VALUE). Not yet traced: a
    pending field passed into a JS host.
  - *Trust.* A `.d.rx` written by hand is trusted on these words, as on the
    others. A JS function is never an action that holds (only `.rx` actions
    hold writes, AC-1).
  - *Through a context.* A reader that calls a member of a context in a
    run some read-modify-write overlaps leaves the obligation on the
    member's path (`nowait([["./ctx.rx#bump","go"]])`). It is checked
    against the provision above the reader: in its component, or, when
    there is none, at each application of the component, in whatever
    module that is, through re-exports, printed signatures and installed
    packages. A provider component's signature says which provided members
    await (`awaits([[…]])`) and which are what it was given (`forwards`):
    a prop then carries the obligation at the provider's application, a
    context it reads carries it on to the provision above that. A context
    that no provision covers falls back to its default. [extended
    2026-12-13]
  On the 4,597 `.rx` files of the repository it fires only in 23 October and
  November eval apps that are already refused for other codes, each a
  read-modify-write of a source an action holds (a temporary id counter, a
  comment list, an issue list); in examples, bench tasks and ports it fires
  nowhere (S-infer-8). The extension finds no new site in the corpus: every
  earlier hit stays, and nothing that was clean is refused (S-infer-9).
- **AC-1i (A promise is awaited).** [taken by default 2026-12-13] A call of
  `.then`, `.catch` or `.finally` on a value the checker knows is a promise
  (a declared `Promise<…>` result, a server function, a `client` call) is a
  compile error (`PROMISE_CALLBACK`): its callback runs whenever the promise
  settles, outside any action, with no hold and no latest-wins, so an older
  answer can land after a newer one and stay. The forms that order answers
  are the statement-level `await` in an action (AC-1, a later run's answer
  wins) and the equation `v = await f(x)` (R-1, a stale answer dropped). A
  value of unknown type (an untyped JS result) is not checked (S-infer-8).
- **AC-1m (A promise that settles at a commit).** [taken by default
  2026-12-14] An action holds its writes until it ends (AC-1, H-2). A
  promise that settles only when a transition commits — a router's
  `navigate`, whose promise settles when the new matches commit, from an
  effect — can never settle while an action holds a write that joins its
  transition: if a held write mounts a reader of what the promise waits on
  (a `<Link>` reading the router's location), the two transitions join,
  the navigation commits only when the action ends, and the action waits
  for the navigation. Such a promise carries the registered symbol
  `Symbol.for("rx.settlesAtCommit")` (a JS library sets it; no RX import),
  and the action's `await` of it is a commit point: the writes the action
  holds so far commit there, as an action's do when it ends, and the rest
  of its body runs as a new transition once the promise settles (its own
  hold, its own guesses). An `await` of any other value is a yield of the
  one transition, as before; `await p catch (e) => alt` keeps `p`'s mark.
  If another RX action is awaiting that action, it commits its held
  writes too, recursively up the waiting chain. Returning a marked
  promise or another action's promise forwards the commit point to
  callers even when the returning action has finished its body. This also applies when
  the inner action reaches the marked promise after an ordinary await.
  A caller that begins waiting after the child resumes does not commit
  at the earlier point, including when it waits through a wrapper that
  returns the child or awaits it. It still observes subsequent commit points.
  Each caller still receives the actual return value or rejection.
  A JavaScript wrapper returning a new promise must mark that promise
  itself. Executable: `runtime/test.mjs`
  (AC-1m, with the unmarked controls), the tracker's sign-out
  (`ports/tracker`).
- **AC-1n (Started together).** [2026-12-21] Two actions that one run
  starts are one change: the run is one instant (02 W-3) and its actions'
  change is one (AC-1), so a plain write of either lands when both have
  ended (S-action-13). Two that different runs start after one commit (two
  components' apply blocks, two effects) are one change *today* too:
  Solid's transaction is the tick's, by design. That is what the runtime
  does (S-action-14, S-action-15), not a rule derived here, and DV-35
  covers only writes made later. What keeps actions apart is an instant
  each, `onFlush(() => { ask(x) })` (EF-8, S-action-16), and for a read an
  equation each (S-action-17). Two that write or guess one value before
  their `await` are one change in any case (H-2). A key of a record is a
  value of its own: guesses on two rows stay apart (S-action-18…24).
  The first case is advice, `STARTED_TOGETHER`, once for a run, at the
  first of the calls it is about. It is given for calls of this module's
  actions that await, one of which at least then writes plainly or calls
  what it was given (a prop, a parameter, a context's member, an action
  that writes): one that shows nothing itself still holds the other. Each
  call is a statement of its own and one path makes both with no `await`
  between them: one stands in every `if` the other stands in. A call in a
  loop, or in a list's `forEach`, is made again unless an `if` of the loop
  guards it. It is not given for calls that are awaited, whose answer is
  kept, or that may write or guess one value before an `await`: the same
  path, where a computed key counts as the same one unless the calls give
  it two constants, or each turn of the loop its own.
  Not seen: actions of another module (a signature does not say what is
  written after an `await`), an action a handler's own `let` names, an
  action that starts others and does not await itself, and different runs.
- **AC-1o (A body owns the answers it holds).** [taken by default
  2026-12-22; upstream #126, #131] In a body that awaits (an action, a task,
  a server function), a local `let b = e` that is not itself awaited and is
  used only by `await b` in the same body is an answer the body holds.
  JavaScript calls a rejection unhandled when nothing handles the promise as
  it rejects, so two questions asked together and awaited one after the other
  (`let a = ask("A"); let b = ask("B"); await a catch …; await b catch …`)
  raised a global `unhandledrejection` whenever B failed while the body
  waited on A, though `await b catch …` receives it. The body observes a held
  answer as it binds it, so its failure is received where it is awaited and
  nowhere else; a typed `catch` still passes other classes on (R-f-6), and
  `await b` without one rejects the body (AC-7). When the body ends without
  consuming a held answer, by its last statement, a `return` or a throw, that
  answer's rejection, landed or later, is reported (`reportError`), so an
  abandoned failure is never silent. Names are followed by scope, through
  loops and later assignments (`b = ask()`). A local used any other way
  (passed on, stored, read in a closure) is plain JavaScript and is not held.
  Only the emitted code changes (11 CP-4b `holds()`). Principle: failure
  belongs to its own section. S-action-held-answers.
- **AC-1p (A value set and put back).** [taken by default 2026-12-22;
  upstream #128] What an action writes plainly shows when it ends (AC-1). A
  source seeded with a literal, that one declared action sets to something
  else and puts back to that literal on every path before it ends, `try`,
  `catch` and `finally` included, never changes on the page. A plain read of
  it in a view, itself or through an equation, is `HELD_TRANSIENT_READ`
  (static): a button disabled by it never disables. The repair is `guess x :=
  v` in the action (AC-3), which shows at once and leaves by itself. `latest
  x`, a probe and `peek` see the held value (R-12, R-9) and are legal, so a
  lock a handler reads with `latest` is legal too. It is not claimed when
  anything else writes `x` or takes it whole, in an inferred action (`HELD_WRITE`
  covers it), or when the action, while the value is away, awaits a promise
  that may settle at a commit (AC-1m: a router's `navigate`), which shows what
  the action holds so far. Where it is given, or where every view reads the
  held value, `WRITE_BEFORE_AWAIT` is not. S-held-transient.
- **AC-2 (Not special).** An action is only a way to tie writes to async
  work; the hold is the thing (H-2). `refresh`, `affects` and probes behave
  the same inside and outside one.
- **AC-3 (guess).** `guess x := e`, legal only inside an action
  body, declared or inferred (AC-1b); in an `effect`'s apply block, which
  is never an action, it is `GUESS_OUTSIDE_HOLD`, and on a source or an
  equation (ST-5c): writes a guess that is the
  graph's and the screen's value for `x` from the instant's settle,
  display-ahead and verdict-inert, until the hold it was made over commits
  or `x`'s own answer differs — the full rule is H-11. `x`'s truth is
  whatever its question gives: a constant (`source draft = "Ann"`), another
  source (`source draft = name`, S-solid-32), or an `await`; for a source
  declared with `:=`, its plain writes (S-guess-writable-1, -2), which land
  with the action's change, so the guess ends showing the action's own write. Lowers to
  `createOptimistic`/`createOptimisticStore` by usage. Path targets
  (`guess x.a := v`, `guess todos[i].done := true`) guess per key,
  as Solid's per-node override: the rest of `x` is the truth beneath the
  guess, a new answer corrects only where it differs at a guessed key, and
  equal there it confirms silently (S-store-6). A question re-asked by an
  action that guessed (`refresh x`) is authoritative work in flight: the
  change waits for that answer before the body-end correction (D-34) — for
  a guess on `x` itself, and for a guess on another source whose truth may
  follow `x` (S-app-todos: an add guessed in its own list stays until the
  re-asked server list brings the row; a declined toggle's revert and its
  recorded failure land with that list, in one frame). Solid does the same:
  the action's transition holds until the refresh it started lands.
  Lowers to `createOptimisticStore(fn, seed)`; a source that is guessed and
  also written plainly lowers to an optimistic layer derived from its
  writable truth: `createOptimistic(() => truth())` over `createSignal`, or
  `createOptimisticStore(() => truth, seed)` over `createStore(v)` or
  `createStore(fn, seed)` (S-guess-writable-3). Plain writes go to the truth
  and guesses to the layer. A guess is verdict-inert: an
  action that wants `pending? x` true while its guess stands declares
  `affects x` (AC-5; the idiom is in 07 §5).
- **AC-3a (A guess while its value loads a new question).** [taken by default
  2026-11-12; follows Solid's ruling on solidjs/solid#4795] While an equation
  or source `x` that awaits is loading a new question (its inputs changed), a
  guess on it composes on the previous answer, and the new answer replaces it
  (D-34; a guess the screen never showed is void, and one it showed stays only
  until its hold commits). Before a first answer the guess is judged by that
  answer the same way (S-56). Either way the user's change is not on screen
  while its action is out. A handler (a plain arrow or an inferred action, or
  a named action it calls) that guesses `x`, where `x`'s question reads a name
  the handler or that action reads (what the click is about: a selection, a
  row), must be **covered** as in R-8: the element sits inside a `loading`
  region whose content reads `x`, or its `disabled` reads `x` (for a
  `<form>`'s `onSubmit`, every submit button's `disabled` does, since a form
  with its submit buttons disabled does not submit). Otherwise it is
  `GUESS_WHILE_LOADING` (static). The repairs are Solid's: the control inside
  `x`'s `loading`, or `disabled={pending? x}`, or the pending change kept in a
  source of its own until it lands. Solid's dev build warns the same case at
  the guess (`OPTIMISTIC_WRITE_WHILE_LOADING`); the check finds it before the
  race runs. Principle: a write must not read stale state (the guess's
  function reads the previous question's answer). Found by the AI eval: over
  round 12's .rx apps it flags 8 handlers in 5 apps, and driving each in a
  browser (select, then rename or post while the selection loads) loses the
  rename or the issue's existing comment in every one, and in no unflagged app
  (eval/results/desk12-2026-11-11/repro/probe-guess-while-loading.*). It also
  fired on the eval's own references (the rename and post buttons sat beside
  the detail's `loading` region) and on `examples/ai/feed.rx` (send while a
  new room loads); those now disable the control while it loads.
  *Before the first answer.* [2026-12-22; upstream #125] A guess built from
  what is there, by a function (`guess rows := rs => [...rs, r]`) or by a
  path (`guess rows[0].done := true`), has nothing to be built from before
  `x`'s first answer: the function gets `undefined` and throws. A handler that
  can make one must be covered as above, whatever the click reads. A guess of
  a whole value is legal, and so is one on a source with a first paint (`->`).
  Two elements are after the first answer already: one of a component that
  reads `x` plainly with no `loading` region of its own (the page is not on screen
  before it), and one in an `{if}` that starts closed and that only a click
  on something waiting for `x` opens. Callback props are followed for
  one level, for both halves of the rule: `onClick={() => { props.onAdd(t) }}`
  and `onClick={props.onAdd}` make what the parent's `onAdd` makes, and an
  action given by name (`onClick={add}`) counts as its call. That a site
  gives a prop a constant is not weighed: `<Row id={1}>` asks for the cover.
  Outside `x`'s region `disabled={pending? x}` holds the first paint of what
  is around it, so before a first answer the repairs named are the region and
  a first paint.
  S-guess-overlap, check.rs unit tests.
- **AC-4 (refresh).** `refresh x`, in imperative scope anywhere, re-asks
  `x`'s question (ST-5) or re-runs an `await` equation for the same inputs:
  quiet — `pending? x` stays `false`, `x` keeps showing its last answer
  while the re-ask is up, and the fresh value reveals silently
  (S-solid-26 instants 4–5, S-solid-37). On a question source it drops a
  write's override (S-store-4). Issued inside an open change, the landing is
  staged into that change and reveals at its commit, still quiet (Solid
  D-31; S-solid-26 instant 7). Any other target is `INVALID_REFRESH_TARGET`,
  an equation that awaits nothing itself among them (`detail = fetched`, where
  `fetched` awaits): running it again gives the same value, so refresh what it
  reads. [2026-12-22; upstream #132]
  An awaited `refresh x` resolves when the re-ask lands (not in `ref/`).
  Issued by an action, the answers it asks for land together, with what the
  action wrote: the page never shows the new count beside the old name, and
  a failure is an answer (S-action-30).
- **AC-4a (refresh of a function, 2026-12-23).** `refresh f`, where `f`
  answers later (a JavaScript function a module declares or imports `pure`,
  an RX `fn`, a `server fn`), re-asks every live answer whose last run
  called `f`, in any component, module or package: an equation, a question
  source, a view's own `await`. The function is the name they share, so the
  module that saves does not import the answers, and an answer added later
  is covered (S-action-29). It counts when `f` is called by `.rx` code: in
  the answer's own expression, through another `fn`, a prop or a closure. A
  call made inside a JavaScript module is not seen. A command (`fn` without
  `pure`, an `action`), a function that answers at once and one that makes
  an instance are `INVALID_REFRESH_TARGET`. An answer that calls it counts
  as one that changes (E-5a).
  A run that asks before the work it follows is done, `save(x); refresh
  list` or `refresh list; await save(x)`, gets the old answer:
  `REFRESH_TOO_EARLY`, advice (2026-12-23).
- **AC-4b (updates, 2026-12-23).** A `.d.rx` may say of a command which
  questions of the same file it may put out of date:
  `export fn rename(id: string): Promise<void> updates(person, people)`. It
  changes nothing at run time. A run (an action, a handler) that calls it
  and asks none of them again gets `STALE_AFTER_UPDATE`, advice, in
  whatever file or package the call is. What asks again: `refresh f`,
  `refresh x` of an answer that calls `f` or something not read here, a
  write of each answer here that calls `f` or of what its question reads,
  an action that does one of these, called or handed on, and a call that
  may do any of it (a context, a function a JS module answers, an action
  that calls a prop or an argument). An action may be of this module, of
  another, of a hook or of a record: its signature says what it asks
  (`state`'s `again`, 09 MO-3). What another module's action writes is not
  followed here: a question that reads an exported source, an equation, or
  what the hook was given is taken to be asked again. With no such answer in the module, a run that uses what the
  command answered is left alone.
  An RX `fn` and a `server fn` pass it on: one that calls the command
  changes what the command does, and one that calls `f` is a question that
  is out of date with `f`. So a page that calls `rename(…)`, whose server
  body calls the database's, is told to `refresh load`, whose server body
  reads it. The signature says both (09 MO-3).
  A run that calls a prop, `props.save(x)`, is read where the component is
  applied, with what is given there: a command, a closure, a prop of the
  component around, or an action. `<Save save={rename} />` is told at the
  application, unless `Save` asks after the call or another prop the run
  calls does. So is a component whose own run calls `rename` and then
  `props.onDone()`, where `onDone` does not ask. A closure given so is read
  with the run that calls it: what the component asks counts. An action
  given so is told of its own run. A value not followed (a prop out of a
  record that is spread, a choice between two) is taken to ask. The
  signature of a component says what its runs do (`runs`, 09 MO-3).
- **AC-5 (affects).** `affects x`, in imperative scope anywhere, declares
  that work now in flight will change `x`: `pending? x` is `true` until
  the change it was declared in commits (S-solid-26 instants 6–8). In an
  arrow it makes the arrow an action (AC-1b), since only an action's change
  lasts across the work (S-infer-4); in an apply block it lasts one instant.
- **AC-7 (try/catch).** [ruled 2026-10-23] Actions are imperative code,
  so they fail the way imperative code does: `try { … } catch (e) { … }
  finally { … }` and `throw e` are statements of imperative scope. A
  rejected `await` throws at the `await`; a `catch` inside the body runs
  **inside the action** — the same change, still open — so its writes land
  with the body's end in one frame (S-action-1: the reverted guess and
  `status := "failed: …"` commit together). `finally` runs on the way out
  either way. An uncaught throw or rejection is the action's rejection
  (AC-1, DV-2) — and since R-f-6 (ruled 2026-10-23) a compile error for any
  failure the body can produce: an action catches what it can fail with,
  and only a panic reaches DV-2. `catch (e: A | B)` takes those classes and
  rethrows the rest; a snapshot of a failing value throws at the read
  (R-f-7). In a plain handler the same statements work with no hold
  involved and no check. Solid: a generator action's `try` around `yield` —
  the rejection is thrown back at the yield point.
- **AC-7a (A failure nobody caught is said).** [2026-12-16] Only a panic can
  leave an action's body (above). Where nobody has the promise, a handler or
  a statement having started the action, the browser runtime prints it once,
  `console.error("[reactivescript] an action failed, and nothing caught it:
  …", e)`, in development and production builds alike, beside
  `app.asyncError()`. A promise somebody takes (an `await`, a `then`, a JS
  caller) is theirs, and is not printed; nor is a failure the body catches.
- **AC-6 (until).** [executable 2026-10-25] `await until(() => p)` in
  imperative scope waits until the predicate `p` settles truthy and gives
  that value. It is a function of the language, not syntax — Solid's
  `until` — and is called from imperative scope (in reactive scope,
  `IO_IN_REACTIVE`); its argument is a predicate, `() => e`
  (`UNTIL_PREDICATE`), whose body is reactive scope: it reads, tracked, and
  does not write. `p` reads the **authoritative view**: guesses (AC-3), and
  whatever is derived from them, are invisible, so a guess never satisfies
  the wait for its own confirmation; staged truth reads normally. Pending
  is "not yet". When `p` fails, `until` rejects with that failure, so
  `await until(…)` fails with what its predicate can fail with (R-f-6 —
  a predicate that cannot fail needs no `try`). The write or landing that
  flips `p` joins the awaiting action's change and reveals with it (Solid
  D-31): the action resumes in that instant (S-action-2). Not yet: Solid's
  `{ timeout, signal }` options.

---

## Diagnostics this document makes unwritable or static

| code                            | bin | rule                                             |
| ------------------------------- | --- | ------------------------------------------------ |
| `ASYNC_STORE_SETTER`            | U   | ST-3b: a draft block has no `await` statement    |
| `IMMUTABLE_UPDATE_IN_STORE`     | U   | ST-3: a structured equation is a delta over `pre`|
| `UNSTABLE_LIST_IDENTITY`        | S   | ST-4b                                            |
| `ACTION_CALLED_IN_OWNED_SCOPE`  | U   | AC-1: an action is `io` (IO-2)                   |
| `INVALID_REFRESH_TARGET`        | S   | AC-4: not a source with a question / await eq, or an equation that awaits nothing itself; AC-4a: a function that is a command or answers at once |
| `INVALID_AFFECTS_TARGET`        | S   | AC-5                                             |
| `GUESS_OUTSIDE_HOLD` (new) | S   | AC-3: an apply block (never an action, AC-1b)    |
| `HELD_WRITE` (new)              | S   | AC-1c: an early write in an inferred action      |
| `WRITE_BEFORE_AWAIT` (new)      | advice | AC-1c: an early write in a declared action     |
| `STARTED_TOGETHER` (new)        | advice | AC-1n: two actions that await, started by one run |
| `HELD_TRANSIENT_READ` (new)     | S   | AC-1p: a view reads a value an action sets and puts back before it ends |
| `STALE_OWN_READ` (new)          | S   | AC-1d: a read of the change's own write          |
| `STALE_WRITE_BACK` (new)        | S   | AC-1e: a pre-`await` read written back after it  |
| `STALE_CAPTURE` (new)           | S   | AC-1g: after an `await`, an answer written with anything but the server's |
| `LOST_UPDATE` (new)             | S   | AC-1h: a read-modify-write of a source an action, or a run that wakes a pending equation, holds a write to |
| `PROMISE_CALLBACK` (new)        | S   | AC-1i: `.then`/`.catch`/`.finally` on a known promise |
| `GUESS_NO_QUESTION` (retired 2026-11-20) | S | AC-3 / ST-5c: any source takes a guess |
| `GUESS_ON_DEFERRED` (new)  | S   | AC-3 / ST-5c: a deferred equation lags its truth |
| `GUESS_WHILE_LOADING` (new) | S | AC-3a: a guess a click can make while its value loads a new question (D-34), or built from a value that has no first answer yet |

## Scenarios

- `S-store-1`: path writes notify per key; a root write compares per path (ST-2). ✓
- `S-store-2`: draft delta keeps identity (ST-3). ✓
- `S-store-3`: keyed reconcile; rows keep identity across a new result (ST-4). ✓
- `S-store-4`: `source x = e` derived until written; refresh is quiet (ST-5, AC-4). ✓
- `S-store-5`: stream of answers, restart on input change (ST-6). ✓
- Solid ports: S-8 (+ rejection variant), S-9 (inverted: no escape), S-15,
  S-20 (+ the race the fallback won), S-26 rows 4–7 (+ verdict-inert guess),
  S-32 (+ two rejected variants), S-33, S-34, S-35 (+ derived flight), S-37
  (+ per-key variant). ✓
