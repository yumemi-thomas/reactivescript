# 06 — Stores, questions, actions

**Status: OPEN (2026-10-21).** Structured values, sources with a standing
question, drafts, keys, streams, and the imperative forms that tie writes to
async work: `action`, `guess`, `refresh`, `affects`. Rules cite Solid's
F-9, F-11 and the derived rules they restate. In `ref/`: ST-1…ST-6,
AC-1…AC-5 (S-store-1…5, S-solid-8/9/15/20/26/32…35/37). Optimistic path writes: S-store-6. AC-6 `until`: S-action-2. AC-7 try/catch: S-action-1. A functional guess over a held input, and two actions guessing one slot (H-11): S-action-3, S-action-4. AC-1b…AC-1d (inferred actions, held writes, stale own reads): S-infer-1…5. AC-1e (stale write-back): S-infer-6. AC-1g (an answer takes only what is the server's): S-infer-7. AC-1l (an answer is written by the run that asked last): S-action-7, S-action-8, S-action-9. AC-1m (one family writes after an `await`): S-action-10.

---

## ST — Structured values

- **ST-1 (Structured vs atomic is the type).** A source or equation whose
  value is an object or array is structured; there is no separate store
  primitive. Atomic lowers to `createSignal`/`createMemo`, structured to
  `createStore`/`createProjection`.
  *A record or a list, and nothing else (2026-11-29, from the second
  review's N3).* "An object" was read as any object: `source d := new
  Date(0)` (bound since 10 SV-7a) was checked, passed the interpreter, and
  failed at mount on the oracle and both emitters — "this is not a Date
  object": the runtime made a store of whatever object a source began
  with, a store's root is a proxy, and a method of a Date called on a
  proxy throws. Structured is what Solid's store wraps (its
  `isWrappable`): a record — an object whose prototype is `Object`'s, or
  none — and an Array. Anything else JavaScript made — a Date, a Map, a
  Set, an instance of a class — is **atomic**: a value like a number,
  held in the source's signal as it is, in the first value and in every
  write (a source that begins as a record and is written a Date holds the
  Date in its slot, and the reverse). It is read through its own methods
  and fields (`d.getUTCFullYear()`), which track the source and nothing
  inside the object; it is changed only by writing another value (`d :=
  new Date(…)`): a path write to it is refused by the runtime ("a path
  write to an atomic source"; its type refuses the field first), and its
  methods that change it in place are `MUTATION_IN_PLACE` (02 W-1a) — on
  a Date the language made as on one a type names. Two such values are
  equal when they are the same object (E-6: a record and a list compare
  by their contents, per path): `d := new Date(0)` over a Date of the
  same moment is a change, as it is to Solid's signal. The interpreter
  compared two Dates as two empty records and showed no change (the
  review's programs 2 and 3); it agrees now. One runtime, so both emitters
  and the oracle's lowering hold the same test (`plainData`,
  `ref/compile/rt-web.ts`, `rt.ts`, `ref/oracle/lower.ts`).
  `scenarios/S-date-source.md`.
  *Inside a record or a list too (2026-11-30, from the third review's
  R3-4).* The paragraph above ended "inside a record or a list such an
  object was already a leaf (Solid does not wrap it)", which is true of a
  Date, a Map and a Set and false of an instance of a class: Solid's
  `isWrappable` takes any object whose tag is `[object Object]`
  (`tests/store/markraw-class.test.ts`: `isWrappable(new Plain())` is
  true). So one value behaved in two ways — at the root of a source a
  value replaced whole, in a field of a record a store's proxy whose
  fields were written by path — and a class with a private field
  (`#cents`), read through that proxy, threw as the page mounted ("Cannot
  read private member … from an object whose class did not declare it":
  N3's crash, one level down). The rule is made true rather than
  reworded: every value a store of `.rx` is given — a source's first
  value, a write, what an updater answers, a path's new value, a
  question's answer, a guess, a keyed projection's rows — is read once
  for objects that are no record and no list, and each is marked a leaf
  (Solid's `markRaw`, per value: every store then serves it as it is;
  `ref/compile/leaves.ts`, in both runtimes and the oracle's lowering). A
  path write into such a value is the runtime's refusal, as at the root
  ("a path write to an atomic value"). What was read once is not read
  again, so a list written back with one row replaced costs one look at
  each row. `runtime/test.mjs` (a class with a private field in a field of
  a record: read, replaced by a path write and by an updater, refused a
  path into it); in Chromium, the review's `rt/private-field`.
  *Its own methods (2026-11-30, from the fourth review's N4-8) — decided,
  and listed.* A method of an instance that changes it (`st.c.inc()`, `c.inc()`)
  changes a value the store serves as it is, and tells no reader: the
  view keeps the old frame, at the root and now in a field alike (before
  R3-4's fix the field form drew Solid's `STORE_WRITE_OUTSIDE_SETTER`;
  a leaf draws nothing). It is not refused: what the checker sees is a
  method that answers nothing, called on what a source holds, and that
  is `el.focus()` on an element a `ref` put in a source, or
  `player.play()`, as often as it is `c.inc()` — a Map's, a Set's and a
  Date's methods are refused because their names say what they change
  (02 W-1a); a class's say nothing. Write a new value (`c := bumped(c)`),
  or keep an object that changes itself out of the state (`counter =
  makeCounter()`, an equation: its methods are its own). Known limit R9
  (`spec/archive/known-limits-2026-11-29.md`).
  *A path into what the runtime holds whole (2026-12-05, re-check 10's R10-1).* The runtime decides a source's form by its
  first value (`plainData`): a record or a list is a store, anything else a signal, whose path writer throws ("a path
  write to an atomic source"). Both checkers read `s.a := v` as a path write of `s` whatever `s` held, so `effect (vol) {
  if (video) { video.volume := $0 } }` was accepted and halted the page at mount (REACTIVITY_HALTED, both builds), and
  `canvas.width := 300`, `bag.n := 7` threw on every click. A path written into a source is now refused,
  `WRITE_TO_NON_SOURCE` (rule ST-1), where the checker can see that the runtime holds it whole: its written type names
  an element or another object of the platform's, a value JavaScript makes with methods of its own (`Date`, `Map`, `URL`,
  an `Error`), or a class a declaration rows (`export class C(…)`) — in any member of a union, any part of an
  intersection (`HTMLElement & { content: HTMLElement } | null`); or, for `source x := e`, its first value is no record
  and no list (`null`, a number, a string, `new C(…)`). A source whose first value is a call's answer or a name's, and
  whose type says nothing of the kind, is read as before (unknown: the runtime decides). The message prints what does the
  write: for an object, its property is set in JavaScript — the helper's module, its `.d.ts`, its import and its call,
  printed whole (`export const setVolume = (o, v) => { o.volume = v }` in ./set.js, `setVolume(video, $0)`); for a record
  that begins as `null`, the whole write, `user := { ...user, name: v }`. The write is no write of the source to
  anything else either: `EFFECT_WRITES_OWN_SOURCE` no longer calls `effect (video, vol) { video.volume := vol }` a loop
  across instants, `STALE_OWN_READ` no longer prints its local's fix for it (which led re-check 10's e04 into the throw),
  and C-3a's advice does not read it. The same helper, printed whole, is what W-1's message says of a path written
  through a local or an effect's input (`let v = peek(video); v.volume := $0`, `$0.volume := $1`), which printed a
  template (`setRate`) no one could paste. `compiler/test/confined.mjs` (R10–R12c, the null record; the helper pasted as
  printed and run in both builds), `compiler/test/corpus.mjs`'s `path` shape (every class row of the benchmark); r10's
  R10, R11, R12, R12b and R12c, the helper pasted as printed, run in both builds.
  *What a factory answers (re-check 11's K-1).* A source whose first value is what a JavaScript fn answers, and that
  value an object JavaScript made — `source h := makeWidget()`, a class instance the fn's row types by an interface — is
  a signal, and its path writer threw: `h.n := 7` on the click, and at mount (REACTIVITY_HALTED, both builds) in
  `effect (n) { h.n := $0 }`. No checker can refuse it: an interface and a `.d.ts`'s record alias are the same opaque
  name to both (`Wizard` in compiler/test/pasted/b09 is a record, and is written by path correctly). The runtime takes
  it: the signal of a first value that is no record and no list is made with `equals: false`, and a path written into
  it sets the property on the object the source holds and sets the source to it again, so what reads the source reads
  it again. A record or a list there is a store, as before; no object there, or a record held there later, throws as
  before; a source that is also guessed (AC-3) keeps the throw (not met). `compiler/test/confined.mjs` (K-1: a handler,
  an effect, a typed source, and a record so made; both builds; on d97e90e4's runtime the click threw and the mount
  halted).
- **ST-2 (Dependencies are per object identity, per key).** A read of `o.k`
  depends on `(o, k)`; a read of a reactive name depends on its root. Reaching
  `o` through `x` tracks every step. An object reached through two names of
  one source's value — the source and an equation or a `for` row over it —
  notifies readers through either. Two sources never share one: what a
  source is written is its own value (ST-2a, *A path write*; S-region-3
  instant 6 showed a path write of `a` in `items := [a, a]` until 2026-12-04).
- **ST-2a (Writes).** `x := v` replaces the root; E-6 per-path equality
  applies (an equal-by-paths value is a no-op and keeps the old identity).
  *What held the old root keeps it (2026-12-02, re-check 15's F-C).* A
  source is one Solid store for its life and a root write is written into
  that store's root in place, so a history that kept the list (`past := p
  => [...p, items]`, a local `let before = items`, an action's argument) saw
  every later root write, and the guide's undo put back nothing, in both
  builds, since the first compiled form (bisected: c85e3c6f, 2026-10-27,
  the oldest that parses the program). Now a store whose root is held
  elsewhere (`ref/compile/leaves.ts`, `held`: marked where a written value, a
  local the compiler sees may hold it, `__rt.hold`, or an action's argument
  holds it) moves to a fresh store before its next root write — a shallow
  copy of the root, whose rows are the same rows (Solid keeps a row's proxy
  across stores); a path write below leaves every other holder as it was
  (*A path write*, below; until round H it reached them, ST-2, S-region-3). *A keyed write does not reach them (2026-12-03, re-check 16's
  F1; this sentence said it did, "as the interpreter's reconcile"):* what
  holds a keyed list holds its rows as they were — ST-4a, *A row kept
  elsewhere*. A source written another source's list whole
  (`saved := form`) holds its items, not the list (the interpreter copies the
  root there now, as the store does: S-alias-2). S-alias-1, `ref/aliasing.ts`
  (105 generated programs, the interpreter's frames, every compiled runner;
  where the list is only written whole, the frames are also computed with
  every keep a deep copy, and the interpreter's must be those), `compiler/test/aliasing.mjs`.
  `x.a.b := v` mutates in place and notifies `(x.a, b)`; readers of `x`
  alone are not notified. Several path writes in one imperative run are one
  change (W-3).
  *A path write changes nothing another place holds (2026-12-04, round H,
  re-check 18's F1).* A record or a list held in two places — a row a
  history, a backup (`T[] | null`), a selection or another keyed list was
  written, or that a list restored from one took (`todos := snap`); the
  root a local or another source holds; a row a `let` local names where the
  local is read after its body writes or awaits (`let old = xs[0]; xs[0].n
  := 9; past := [old]`) — is not written in place by a path write either:
  the first such container on the path is copied in its place, and each
  below it, the write made in the copy (`ref/compile/leaves.ts`
  `pathWrite`; the interpreter's path write the same, by its
  `keptElsewhere` marks). So W-1a holds for every write of every kind, by
  one rule — a write never changes in place what is held elsewhere — and a
  kept value is a value: what a source was written does not follow a later
  write of the source it came from, whole, by an updater, along a path, or
  restored and then written. Before, a path write reached every holder (this
  section said so): a restore from a kept copy followed by a path write
  changed the copy (`todos := snap; todos[0].text := "Q"`, r18 h18), and a
  cancel form's second Cancel put back nothing in a development build (h16c).
  *Held apart from any runner:* `ref/sequences.ts` draws sequences of three
  to eight keeps, writes and restores on keyed, plain and nested keyed lists
  and holds the interpreter and every compiled runner, in both builds, to a
  model in which every write into a source is a deep copy; on 7b2a6068 the
  compiled runners failed 55 of 1,200 against the interpreter and 292 of
  1,200 against the model (`compiler/test/sequences.mjs`: the same in
  Chromium). *What it costs:* a held row written along a path is a new row
  (its region is made again, as a held row a whole write changes is); a row
  nothing else holds is written where it is. *Not taken:* a copy at every
  keep — `selected == t` would be false the moment a row is selected, and
  a list would be copied at every `let`; ALIASED_STATE, the advice that
  printed a copy to keep, is retired: there is nothing left to advise.
  And a keyed write given another store's rows (a restore, `ings :=
  past[past.length - 1]`) reconciles them as plain data into the list's own
  rows, a field at a time (`leaves.ts` `detach`): Solid's `reconcile` put
  the history's rows in place of the list's own, and a development build
  said IMMUTABLE_UPDATE_IN_STORE and UNSTABLE_LIST_IDENTITY of the guide's
  undo with copies (r18's F5), every row's region made again.

  *One identity across writes — kept (revisited 2026-11-29).* A structured
  source is one object for its life: a path write changes what it holds,
  and a root write with an equal-by-paths value keeps it. A library that
  sees change by identity (TanStack Table's `data`, a Select comparing its
  options) is given a fresh list where it is called, `data: [...rows]`
  (guide/libraries.md, *A store has one identity*). Not closed: a fresh
  identity on each write is a root replacement, which notifies every reader
  of the root and gives up ST-2's per-key tracking — the reason a
  structured value is a store; and which libraries compare identity is
  each library's own rule, not the language's to enforce (08 CN-8). The
  benchmark red once given for it (Solid's development build warning
  when Kobalte's Select was given a store row) was Kobalte's own
  untracked read, fixed by kobalte#786: `bench/tasks/kobalte-select` runs
  green on `@kobalte/core` 2.0.0 (spec/archive/known-limits-2026-11-29.md).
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
  next value, and a value written to a keyed source (`rows := [fresh
  records]`: lowered as Solid's `reconcile(v, k)` since 2026-11-22; it
  replaced the store's rows by position before, so a row kept its
  region only where it kept its index) — is **reconciled** by
  `k`: rows with the same key keep their object identity and receive
  per-key path updates (their readers run only for changed keys); new keys
  create, missing keys remove; a reorder moves rows (S-store-3). A kept
  row is kept whatever its body reads of it, and what an updater answers
  is reconciled as a written value is (S-store-kept-row, 2026-11-26: Solid's
  `reconcile` alone remakes a row nothing has read; the runtime keeps it). `pending?`
  and `latest` on an element follow the key.
  *A row kept elsewhere is not changed where it is (2026-12-03, re-check
  16's F1).* "Rows with the same key keep their object identity and receive
  per-key path updates" made a keyed whole write a set of path writes, and a
  path write reaches every holder (ST-2): the guide's undo on a keyed list
  (`past := p => [...p, todos]; todos := todos.map(…)`) kept the rows
  themselves, the write changed them in place, and undo, redo and a saved
  copy all showed the list as it is now — in both builds and in the
  interpreter, so every runner agreed (r16 q01, q09, q14, q15, app c01). W-1a
  is the rule that decides: a write is the only change of a value, and a
  history is not written. So a record or a list of a keyed source that is
  *held elsewhere* — it was written into another source (by itself, in a
  list or a record, or whole: `saved := todos` holds its rows), a local
  names the whole source (`let before = todos`), or it is below a root so
  held when the source is next written — and that the write would change (it
  differs by its paths, E-6) is left as it is: the list takes the written
  row in its place, a new row whose region is made again, as a list with no
  key makes it; what held the old row keeps it. A row nothing else holds is
  changed where it is, as before, and what a keyed source is given back of
  its own (`todos := todos.filter(…)`, `todos.map(t => t.id == id ? { ...t,
  done: true } : t)`) stays its own — a row given to an action
  (`toggle(t)`) too. "Held" is kept once said: a row a history held and has
  since dropped is still left as it was by the next write that changes it
  (once: the row the list takes then is held by nothing). *Taken over the
  alternatives:* a copy made at the keep would undo ST-2's sharing for
  every path write and copy a list at every keep; a refusal would have
  refused the guide's own undo. *What it costs:* a row that is both kept
  and then changed by a whole write loses its region's state (an input's
  focus, a row's own source) — what every row of a list with no key
  loses; a path write leaves the holder's row as it was too (since round H,
  *A path write*, ST-2a), and a history of copies
  (`todos.map((t) => ({ ...t }))`) holds nothing. The interpreter holds the same marks (`ref/src/runtime.ts`,
  `keptElsewhere`), the runtimes read them before Solid's `reconcile`
  (`ref/compile/leaves.ts`, `apart`). A keyed *equation*'s rows are
  derived, not kept: unchanged. S-alias-3, `ref/aliasing.ts`,
  `compiler/test/aliasing.mjs`.
  *A row written into a source whose first value is no record and no list
  (2026-12-04, round G, re-check 17's F1).* "Written into another source (by
  itself, in a list or a record …)" was the interpreter's and not the
  runtimes': a source whose first value is `null` (`source selected: T |
  null := null`) is held in a signal, and its writes were not read for what
  they hold, so `selected := todos[0]`, `snap := { row: todos[0] }` and
  `lastRow := t` kept the row the next whole write changed — every holder
  followed the edit, and a revert put back nothing (r17 k17, k22). Every
  runtime's signal-held source now writes through one function
  (`ref/compile/leaves.ts`, `heldSet`) that marks what it is written, as a
  store's write does; and the compiler makes a plain signal (no marks) only
  of a source whose type is a primitive's (`number | null`) or, with no type
  written, whose first value is no `null` and no `undefined`. *What it
  turns on:* a source that keeps a row by itself is a copy of the row as it
  was (W-1a), so a selection, a detail panel or `selected == t` no longer
  follows the row's next whole write. Where the source is to follow, it
  keeps the key: `KEPT_ROW`, advice (99), prints `source selectedId:
  T["id"] | null := null`, `selected = todos.find((r) => r.id ==
  selectedId) ?? null` and each write's key, where that edit pastes whole;
  not where the row is read where the list is written again (a last value
  put back). `ref/aliasing.ts` generates both keeps (175 programs; 8 fail in
  every compiled runner with the marks taken out).
  *Round H (2026-12-04, re-check 18's F3, F4).* A path write of the list
  leaves a kept row as it was too (ST-2a, *A path write*), so `KEPT_ROW`
  counts a path write of the keyed source as it counts a whole one; a row
  picked through an equation over it (`for t in shown`, `shown =
  todos.filter(…)`) is its row, and a write that reads only the kept row's
  key (`let id = selected.id; todos := todos.map(…)`) puts nothing back — it
  was taken for a put-back, and r18's c02 detail panel went stale with no
  advice: a put-back is a whole write of the keyed source whose value comes,
  in part, from the source that keeps the row. The printed edit keeps the
  source's own empty value: `| undefined := undefined` and `?? undefined`
  for a `T | undefined` source (it printed `null`, and the reader's `cur ==
  undefined` was then false: TS18047, a crash at mount).
  The key applies at any depth, as Solid's: on a record (`x key k = { a: …,
  b: … }`) every list inside it is reconciled by `k` (taken by default,
  2026-11-15).
- **ST-4b.** `for u in x` over a keyed collection uses the key for row
  identity (RG-2a). A collection derived from a keyed one by selection
  (`filter(rows, …)`) keeps the rows' identity and needs no key of its own;
  an unkeyed `for` over records that are rebuilt on every change (`map`
  into fresh objects) is a diagnostic (`UNSTABLE_LIST_IDENTITY`, bin S).
  *Read again (newcomer test 2, 2026-11-29), and not a diagnostic:* an
  unkeyed `for` over a question's answer (`rows = [await load()]`, a list
  a refetch answers as new objects). An own `map` rebuilds the rows on
  every change of anything it reads, so their regions never live; an
  answer is new only when it is asked again, and a row made again then is
  what a list without a key means (RG-2a) — correct wherever a row holds
  nothing of its own, and the checker cannot tell a row whose state the
  user keeps from one that has none. `key` is the fix where it matters
  (`rows key id = await load()`, ST-4), as `<For keyed>` is Solid's.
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
  program runs, so that half is bin R (08 CN-2: a static check does not
  become a run-time one), and Solid's own development build says nothing
  of it. Since 2026-11-24 the runtime does, in a development build
  (Solid's `DEV`, as `__rt.lend`'s refusal is, 09 MO-10i): the rows a
  keyed list is given — the seed, a write, what an updater answers or
  leaves in its draft, a keyed answer, a keyed projection — are read for
  two with one key, and the list is named on the console with the key
  (`DUPLICATE_KEY [ST-4d] rows is keyed by id, and two of the rows it was
  given have id: 1 …`), once for a list and a key. It is a report, not a
  refusal: the program goes on as its production build does, where a row
  from a backend is not the program's to make unique and Solid shows what
  it shows. A production build reads nothing. (Until then the benchmark's
  variant, rows added by a click with a key the list has, "ran silently":
  `bench/tasks/duplicate-keys`.)

## ST-5 — A source with a standing question

- **ST-5a.** `source x = e` (not `:=`) declares a source whose value is the
  equation `e` **until written**: it re-derives when `e`'s inputs change, and
  a write `x := v` overrides it until the next re-derivation **that changes
  `e`'s value** (2026-11-27, the apps hunt: `source id = list[0]` over a
  polled list lost the user's pick on every poll that answered the same
  list, unkeyed; over a keyed list it was kept, its rows keeping their
  identity — the rule is the value's, keyed or not, compared as values are,
  W-3; `refresh x` still drops the write, AC-4; S-standing-write). `e` may
  `await`. `e` may also be a constant (`source editing = null`,
  `source cart = []`): a question with no inputs, whose truth is that
  constant — the shape for provisional UI state that a guess (AC-3) can
  clear and that reverts to the truth when the hold ends (examples/users.rx,
  examples/cart.rx). Solid: `createSignal(fn)`, `createStore(fn, seed)`;
  written both plainly and optimistically, a `createSignal(fn)` truth under
  a `createOptimistic(() => truth())` layer. Only this form waits: the seed
  of `source x := e` is a snapshot taken once (E-4), with no question to
  wait on, and an `await` in it is `AWAIT_IN_EXPRESSION` (2026-11-26, bug
  42: it was accepted and never compiled) — write `source x = await …`.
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
  statement-level `await` (`await e` or `let v = await e`, either with a
  `catch (x: C) => alt` after it: a matching rejection is the statement's
  value, R-f-4); an `await` anywhere else in imperative scope is
  `AWAIT_IN_EXPRESSION` (bind it first; S-await-1). The instant
  begins when the run suspends or returns (H-10). An action called from a
  handler is launched, not awaited: the handler continues, and the
  handler's own writes are the same instant's change (D-7's same-tick
  adoption).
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
  Lowers to Solid's `action` exactly as `action { … }` does, nothing added
  (11). Solid: a TypeScript function's promises are invisible to the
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
  now and stays (clear an error, clear an input, close a menu) is
  `onFlush(() => { x := v })` (02 EF-8). A write meant to be held — a
  transition: `action go() { id := 2; await prefetch() }` (S-solid-20) — is
  written in a declared action, which this check does not cover: `action`
  is the author saying "hold it". Guesses and `affects` are not plain writes
  (S-infer-2). The check is the language's, not Solid's (Solid cannot see a
  body): it adds nothing at run time. *A held write nobody sees
  (2026-12-02, the cold start's U5):* in a declared action, a whole write
  that is its source's last when an `await` passes, and is written again
  after it on every way to the body's end (a `submitting := true` reset in
  `finally`, or after the `try`), is never shown: its change lands when the
  body ends, together with the write that replaced it. That is advice,
  `UNSEEN_WRITE` (99), not an error — a correct program may hold such a
  write on purpose (`examples/ai/wizard.rx`'s `status := "submitting"`,
  said so in a comment; the census's four) — and it says the two spellings
  that show something: `onFlush(() => { x := … })` (EF-8), or `affects` and
  `pending?` for a flag that is true while the action runs. A way that may
  end the body where it stands shows the write and is no reason for the
  advice: a `return`, a `throw`, or a call or an `await` that may reject
  outside a `try` that has a `catch` or a `finally`. Solid's development
  build says `SILENT_HOLD` of the same run, in its own words.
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
  computed key is told apart from another (2026-12-02, re-check 12's C2-2)
  only where both are an integer, or the same parameter of the run — one
  nothing in the run declares again or writes — plus an integer (`col`,
  `i + 1`), or plus a parameter whose type is a union of integers none of
  which is 0 (`col + by` with `by: -1 | 1`): `board.columns[col + by]`
  after a write of `board.columns[col]` with `by: number` is refused, since
  `by` may be 0, and the message says what tells keys apart. A local is no
  such base (it may be written again); a key of a loop's turn is not
  either (two turns may name one row). A
  guess is a write the run does not see either (H-10). A functional write
  (`x := v => …`, W-6) reads nothing now; a closure's body runs later,
  except a local closure the run calls, whose reads are the run's;
  `pending?` and `latest` are probes, not snapshots. Every other read is
  the committed snapshot it always was, with no error. The fix is the local
  the value came from (`let n = count + 1; count := n; … n`) or a functional
  write (S-infer-5). The local fixes this run only: when the change is held
  (an action, or a run that calls one), the next run still reads the old
  value until the change settles, which is AC-1h. A read of an equation
  computed from a source the run wrote is not refused (2026-11-27: taken,
  then withdrawn the same day — `count := count + 1; report(doubled)` sends
  the old `doubled`, the apps hunt's A6, but comparing a new value with the
  one before a write through an equation is common and right: Kobalte's
  collapsible, `mine := next` then `next.length != picked.length`, and its
  radio group were refused; AC-1h reads equations, where the read is the
  next run's).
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
  snapshot of `x`. The check is the language's (Solid cannot see the read,
  the suspension and the write in one body): it adds nothing at run time.
  Found by the AI eval's round 4 (eval/results/change-2026-10-28): 2 of
  its 3 .rx defects, and a latent one in a run that passed every test; on
  all 76 eval .rx apps and the repository's examples it fires on those 3
  runs only (S-infer-6).
- **AC-1f (Calls pass the parameters).** [taken by default 2026-11-14] A
  call of an action declared in the module passes one argument per
  parameter; any other count is `ARGUMENT_COUNT` (static). The parameters
  are the action's whole input: a missing one is `undefined` in the body
  and an extra one is dropped, silently either way. An action imported from
  an `.rx` module or passed as a prop is not checked (its signature carries
  no parameters yet, MO-3). Found by the eval board (r15prep,
  `check-accepts-arity-and-missing-props.rx`; S-check-1).
  *A parameter may be left out (2026-11-26):* `action add(item: Item, at?:
  number)` — the last ones, marked `?` as a fn's (02 E-9a); a call passes
  the required ones and any of the rest, and one left out is `undefined` in
  the body (`at ?? 0`). S-surface-14.
  *A spread argument (2026-12-05, re-check 10's R10-3).* `f(...xs)` and `new C(...xs)` are read (07 §3) and give as many
  arguments as the list holds, at places no rule sees. They are taken where nothing is checked place by place — a
  built-in (`Math.max(...xs)`), a JavaScript function, method or class, a closure — and what JavaScript is given is lent
  item by item (02 W-1a). They are `ARGUMENT_COUNT` (AC-1f) where a place has a rule of its own: a fn of the language
  (its parameters are its own), an action (its arguments are counted), a server function, a function of the language, a
  call that makes something where it is written (RG-6), and a row whose parameters from the spread's place on carry a
  word (a callback, `ref`, `draft`). The message prints the arguments written out, `add(xs[0], xs[1])`.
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
  *Not under it (newcomer test 2, 2026-11-29):* a read after an `await`
  into a source with no question (`await save(1); shown := n`). React's
  stale closure — the value captured when the handler was made — cannot
  be written: the read is of the committed state when the run reaches it
  (H-10), not at the click, and what this run holds of its own is AC-1d's
  (`STALE_OWN_READ`). What AC-1g refuses is narrower: an answer of the
  server's mixed with what the screen showed.
- **AC-1h (A held write the next run computes from).** [taken by default
  2026-11-24] A plain value write `x := e`, where `e` is computed from a
  read of `x` in the same change (directly, or through locals bound from
  it), is a compile error (`STALE_NEXT_READ`) when the change is held past
  the run: in a declared action, a write that some path of the body
  carries to an `await`; in a plain run (a handler), a write in a stretch
  that calls, by name, an action whose body awaits, re-asks or declares
  `affects` (the run joins that action's change, AC-1) — and in a declared
  action that calls such an action too (2026-11-27: `action note() { let n
  = seq + 1; seq := n; save(n) }` with `save` waiting held `seq` through
  two calls and minted one id twice, unrefused). Until the change
  settles, every other run reads the committed `x` (W-4, H-10), so the
  next click computes the same value again: a counter mints one id twice,
  a toggle flips back, a page goes forward once for two clicks. The check
  is about the read, not about when the write lands, so it does not ask
  which the author meant (that is intent, 2026-11-08): both fixes keep
  the read off the stale value. When the write should wait with the action
  but the next run should build on it, read it with `latest x` (R-9: the
  value the held write moves `x` toward; `let n = latest seq + 1; seq := n;
  add(n)`, S-infer-9), or, when the run does not need the value, write
  functionally (`x := v => …`, W-6, Solid's setter function form). When it
  should show now (a reset), give it its own instant, `onFlush(() => { x :=
  n })` (02 EF-8, S-infer-8). `latest` does not see this run's own write
  (W-4, AC-1d). Keys count as in AC-1d. Not checked: an inferred action's writes (HELD_WRITE, AC-1c,
  already reports them), a functional write (`x := v => …`, W-6; it reads
  `x` as it stands at the write) unless the same change also reads `x`
  plainly (that read is the stale one: `let n = seq + 1; seq := v => v +
  1; add(n)` still mints one id twice), a guess, a write not computed from its
  own source (a draft cleared, a flag set), a write after a declared
  action's last `await` that is not computed from a read made after an `await` (it lands as the action ends; *after an `await`*, below), a call of an action
  passed as a prop or parameter (the checker can't see it is one), and a
  call of an action that never waits and launches none that does (it
  settles as it returns): an action outlasts its call when its own
  statements launch one that does — a call by name, a local closure that is
  an action of its own and waits, an inline `action { … }` that waits — and
  a plain run's inline `action { … }` that waits is joined as a call is
  (2026-11-27, found re-checking B10: both had been taken to settle as they
  return; S-infer-8, S-answer-1). **The run's writes include those of the
  actions it calls that settle as they return** (2026-11-27, the claims
  hunt): their writes land in the caller's instant (AC-1i), so `let id =
  mint(); send(id)` with `mint` writing `seq := seq + 1` holds that write
  with `send`'s change and mints one id twice — AC-1i's own suggestion did;
  each such action carries the sources it writes computed from their own
  value (read to a fixpoint through the actions it calls), and a call adds
  them to the run, wherever the call stands (`add(bump())`). **A read of an
  equation is a read of the sources it is computed from**, as committed, at
  their paths (`nextId = seq + 1`; `let n = nextId; seq := n; add(n)`, the
  apps hunt), through the equations it reads; a probe, `peek`, a closure
  and an `await` in it read nothing now, as in a run. Not checked yet: a
  prop computed from the source and handed back through a child's call of
  a handler prop (`<Adder next={seq + 1} onAdd={n => { seq := n; add(n) }}
  />`): the parent cannot see that the child passes one prop to the other.
  S-answer-2. Principle:
  a write must not read stale state. Found by the .rx rerun of 2026-11-23
  (eval/results/rerun-2026-11-23): 4 of 6 Haiku board apps minted
  temporary card ids from a counter beside the add action, in the shape
  AC-1d's fix showed (`let n = seq + 1; seq := n`), and in 3 of them two
  quick adds showed two cards with one id. On the 263 app folders of every
  round (October apps read with `optimistic` as `guess`), the references
  and the examples it fires on those 4 apps, the same counter in 2 round
  15 Haiku board apps and 1 rerun desk9 Haiku app (a comment key), and on
  2 counters that 2 Opus probe apps bump to restart a page or a retry,
  where a second click before the first settles does nothing. It fires on
  no reference, no example and no declared action (S-infer-8, S-infer-9).
  *After an `await` (round C1, 2026-12-02, re-check 13's N13-4).* In an
  action — declared, a handler that is one (AC-1b), an inline one — a plain
  write `x := e` after an `await`, where `e` is computed from a read of `x`
  made after that `await` (directly, through a local, or through an equation
  computed from `x`; keys as in AC-1d), is `STALE_NEXT_READ` too. Two runs
  of the action can be out at once, and runs out together land their writes
  together when the last one ends (AC-1; Solid's transaction holds every
  write until every action in it has returned), so each reads the same
  committed `x` and the later writes erase the earlier: three quick clicks
  of `like` (`await delay(100); likes := likes + 1`) showed 1 in both builds
  and in plain Solid (`r13/tsx/q40t`), accepted by every checker. And since
  AC-1l, an older run's write is dropped once a later run has started. The
  fix is the functional write, which the message prints from the write's own
  text (`likes := v => v + 1`; a list, `saved := v => [...v, r]`; where `x`
  is read through a local or an equation, `x := v => …` with the value
  computed from `v`): it applies to `x` as it stands when it lands, and
  always lands. The check does not ask whether the action can overlap itself
  (a run started per click can, and nothing in the language says one
  can't); a read before the `await` is AC-1e's. S-action-1 held the shape
  (`orders := orders + 1` after the receipt) and is written functionally now;
  `compiler/test/races.mjs` (REFUSED) holds the shapes, the printed fix
  pasted, and the twins that stay silent.
- **AC-1i (An action that answers at the call; B10, 2026-11-26, merged
  2026-11-27).** `action show(t: string): number { … return id }` declares
  what it answers: the call answers that value, not a promise (a `.tsx`
  caller gets a number). Such an action never waits: an `await`,
  `refresh`, `affects` or a guess in its own statements — as AC-1b reads
  them: a branch, a `try`, a loop, and the local closures the body calls by
  name (a call runs the closure's statements in this run); not other
  closures — is `ACTION_ANSWER_HELD`, since its change would outlive the
  call and the answer would come before its writes settle. An inline
  `action { … }` is its own run (AC-1b) and is not refused: it is launched,
  as a call of a declared action is (the prototype refused it, which
  refused correct code: an inline action with no `await` is an ordinary
  instant, and one that waits is what a call of a waiting action is). Its
  body is checked as a handler's run (it is one, named): its writes land as
  a handler's do, in the caller's instant, and AC-1h's form for a run
  applies — a counter it writes before launching an action that waits is
  `STALE_NEXT_READ`. An action that answers outlasts its call exactly when
  it launches one that does (AC-1h), so a caller's counter beside it is
  checked the same way. It is still an action: called while a view or an
  equation computes it is `ACTION_CALLED_IN_OWNED_SCOPE`, and its body lets
  no failure out (R-f-6). The difference from Solid's `action()`: an action
  that never waits gives `action()` nothing to hold — AC-1 already calls
  such a body an ordinary instant, AC-1g has no answer to guard and AC-1h no
  held write of its own —, so the only thing lost is the promise, and with
  it a caller's way to wait for a change that has already settled when the
  call returns. Lowers to a plain function (`__rt.now`), not to `action`.
  S-answer-1.
- **AC-1j (An action's arguments are what it was called with) —
  2026-11-28.** A call of a declared action binds each parameter to its
  argument's value *at the call*: a list or a record a source holds is
  passed as it is then, nested lists and records included, and the body
  reads that value after any `await`, whatever was written since — a
  replacement (`selected := []`) or a write along a path
  (`packet.nested[0] := []`). A parameter is a value, never a view into a
  source; the body reads a source's later value by naming the source (W-4
  then says what it sees). *Why:* the action is the user's intent at the
  click — `bulk(selected)` sends what was selected then, not what a reset
  made of it while the request was out — and AC-1g and W-4 take an
  action's plain arguments to be what it was called with. The two runtimes
  disagreed, and neither was right: the interpreter kept a replaced list
  but saw a path write inside a record, the compiled code read the store
  itself after the `await` (solidjs/reactivescript#98 found it, d3033417).
  *Lowering:* the call takes Solid's `snapshot` of each argument that is
  a store (its value as it is, with its guesses, untracked; later writes
  do not reach it), and rebuilds a list or a plain record written at the
  call around the snapshots of the stores in it; anything else is passed
  as it is and keeps its identity — S-region-7 removes a row by identity
  (`calledWith` in rt-web.ts, rt.ts and the oracle; the first runtime is
  the one a page runs). The interpreter, whose path writes change a value
  in place, copies an argument read from a source (along a path or not)
  deeply, and each source read inside a list or a record written at the
  call; anything else is itself. (So a value read from a source and
  compared by identity in the body differs between the interpreter, which
  passed a copy, and Solid, whose `==` through a store compares a store's
  value with its raw object, ST-2; no scenario does it.) An action that
  answers at the call (AC-1i) runs at
  once and is not changed; an inline `action { … }` and an inferred action
  (AC-1b) take no arguments of their own — what they read is named. S-action-6.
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
- **AC-1n (A callback a handler hands out writes nothing plainly) — taken
  2026-12-02 (re-check 15's F-A; a restriction, the user's ruling).** A
  closure a handler or an action gives to what calls it later — a promise's
  `.then`/`.catch`/`.finally`, a JS fn's parameter or option field declared
  `handler` — that writes a source plainly is `LATE_CALLBACK_WRITE`: the
  handler awaits nothing, so it is no action (AC-1b), the callback is no
  run, and of two clicks the older answer showed (r15 p03, p41). The message
  prints the awaited form from the program's text — `try { let r = await
  load(…); shown := r } catch (e) { }` in place of the `.then` chain (a
  `.catch`'s body becomes the `catch`), and for a library's callback `let v:
  T = await new Promise((res) => after(…, res))` (T the row's type of the
  callback's parameter; `Promise` from `@reactivescript/std/platform`) — and
  the functional write for a callback called many times (a listener). *Not
  taken: ordering the callback with the run that made it* — sound for a
  promise's callback (called once), not for a library's (a listener created
  by a click would have every later call dropped once any later writer wrote
  its place). Of a `handler` callback only a write of what it is called with
  is refused (a listener that writes a constant answers nothing). Not this: a
  functional write, a guess, a `listener(…)` parameter, a timer, a callback an
  effect's apply hands out (round A's rule). `compiler/test/callbacks.mjs`.
  *The write through a call (2026-12-03, re-check 16's F2).* The rule read
  only a write written in the callback itself, so the first refactor of the
  refused form was accepted and showed the older answer in both builds (r16
  q48, q51–q53, q55): `.then(done)` with a closure that writes, a callback
  that calls one, an action or a prop's function, a prop's function handed
  to a `handler` parameter (`after(v, ms, props.onDone)`). A handler
  written with no braces (`() => load(a).then(…)`) was not read at all.
  Both checkers now read the whole chain (`.then`, `.catch`, `.finally`;
  each callback a closure or a name) and what a callback calls: an action,
  a prop's or a context's function, a declared action's parameter, a
  closure that writes — the component's, or one the body binds. Not read
  as one: a closure's own parameter (`new Promise((res) => after(…,
  res))` hands on its own), a function of JavaScript's (a library's,
  `console.log`). *What is printed is where the awaited form is accepted:*
  in the handler, where the steps then write themselves (the handler is an
  action, AC-1b) or call only the handler's own closures; as a declared
  action with a name of its own (`action awaited() { try { let r =
  await load(a); props.onDone(r) } catch (e) { } }`, `awaited()` in
  place of the chain; the next is `awaited2`, and a name the scope has is
  passed over) beside the declarations of the block the handler is
  in (a `for`'s row keeps its names), where they call an action or what the
  component was given — in the handler that form is AWAIT_THEN_CALL (AC-1m).
  Two such actions that write one source are then TWO_ASYNC_WRITERS, which
  prints the one action. No exact form is printed where the steps read the
  handler's own names (its event, a `let`): an action cannot see them. A
  `.finally`'s steps are the `finally` of the printed `try` (M1: they were
  dropped), a `.catch` alone prints `try { await p } catch (e) { … }`, and
  a plain write before the chain is printed as `onFlush(() => { … })` — it
  would be HELD_WRITE once the handler awaits. *Not taken: reading a
  handler that awaits and calls as an action* (it would widen AC-1b's
  inference; the user's ruling is restrictions with what to write).
  *A writer reached through a record's field (2026-12-04, round G,
  re-check 17's F2).* "A prop's or a context's function" was read as a name
  only: `p.put(r)` of a context's value (`p = use panel`, `provide panel =
  { put: put }`), `{ put } = use panel`, `props.api.put(r)`, the
  component's own `api = { put: put }` then `api.put(r)`, and a context's
  field handed to a `handler` parameter (`later(v, ms, p.put)`) were
  accepted, and the older answer showed (r17 c02, c02c–f). A called value is
  now read back to where it comes from, through the names that hold it: a
  member of a prop or of a context's value (or of a field below one) is a
  given function — but a method of plain data that only reads
  (`props.items.join(",")`, the list `READ_ONLY_METHODS` in both checkers);
  a member of a record the module writes out is that field's own callee (an
  action, a closure that writes). The same reading serves AC-1m's
  AWAIT_THEN_CALL, whose message now prints the closure's steps as an action
  for every callee (it printed a template for a given function, as an action
  per component is a family per component: AC-1l (c) orders their writes —
  measured, two components' actions that await and call a context's
  function end on the last click in both builds). *Known limit:* an action
  provided through a prop or a context under a name that is also a reader
  of plain data (`join`, `map`, `find`) is not read as a writer.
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

  *A guess needs something to wait for (2026-11-22).* The hold a guess
  lives over is the action's: what it awaits, what it re-asks
  (`refresh`), what it says is in flight (`affects`), a write a question
  is asked again for. A handler that only guesses is an action by AC-1b
  — and one with no hold: it ends in the instant it starts, the guess is
  taken back there, and nothing shows. Solid has no word for it (a
  `setOptimistic` outside a transition is reverted at the next flush,
  silently). So an action — declared, inferred or inline — whose own
  statements guess and can start nothing a guess would live over is
  `GUESS_OUTSIDE_HOLD`, at its first guess: no statement-level `await`,
  no `refresh` or `affects`, no plain write, no inline action, and no
  call of anything but the language's hooks (`onFlush`, `onSettled`,
  `log`) — a call may launch what holds, so any other call leaves the
  run alone. It is the text's own statement, read as AC-1b reads it
  (through the local closures the body calls by name), and it refuses
  no run that could hold. S-check-1.

  *Advice: a guess written after the `await` (2026-11-22).* `await
  addTodo(id, title); guess todos := …` is a correct program whose guess
  is not ahead of anything: the row shows once the server has answered.
  That is advice (99, the advisory rows), `GUESS_AFTER_AWAIT`: an
  action's first guess written after a statement-level `await`, once,
  on the guess. A guess after an earlier one (`guess a …; await f();
  guess b …; await g()`) is the next step's, and is not advised.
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
  `x`'s `loading`, or `disabled={pending? x}`, or (2026-11-27) a handler whose
  whole body is `if (!(pending? x)) { … }`, or the pending change kept in a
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
- **AC-4 (refresh).** `refresh x`, in imperative scope anywhere, re-asks
  `x`'s question (ST-5) or re-runs an `await` equation for the same inputs:
  quiet — `pending? x` stays `false`, `x` keeps showing its last answer
  while the re-ask is up, and the fresh value reveals silently
  (S-solid-26 instants 4–5, S-solid-37). On a question source it drops a
  write's override (S-store-4). Issued inside an open change, the landing is
  staged into that change and reveals at its commit, still quiet (Solid
  D-31; S-solid-26 instant 7). Any other target is `INVALID_REFRESH_TARGET`:
  a source seeded with `:=`, and (2026-11-27) an equation that asks nothing
  itself — no `await`, no context, no call the module's text does not show
  the inside of. Its question is the one it reads (`issues = ans == null ?
  [] : ans` over `source ans = await … -> null`): re-running it re-asks
  nothing (Solid's `refresh` of a memo that awaits nothing), so the message
  names what to refresh, `refresh ans`. It was accepted and did nothing
  (found by an author following guide/async.md §1 then §3). S-check-1.
  A call of a fn of the module asks where its body does (`shown = pick(ans)`
  with `fn pick(x) => x` asks nothing); a parameter or a local of a fn's
  body called there may be anything, and asks. A source with a question is
  read the same way (`source issues = ans == null ? [] : ans`) where nothing
  writes or guesses it — over a write, `refresh` drops the override, which
  is what it is for there: both were accepted and re-asked nothing
  (2026-11-27, the claims hunt). An equation
  whose answer is caught where it is awaited (`base = await f(id) catch
  (e) => 0`, R-f-4) is re-asked through its inner flight: the compiled
  code and the oracle re-ran the catching layer, which asks nothing, so a
  retry after a caught failure never recovered (the apps hunt; the
  interpreter re-asked). S-refresh-catch.
  An awaited `refresh x` resolves when the re-ask lands (not in `ref/`).
- **AC-5 (affects).** `affects x`, in imperative scope anywhere, declares
  that work now in flight will change `x`: `pending? x` is `true` until
  the change it was declared in commits (S-solid-26 instants 6–8). In an
  arrow it makes the arrow an action (AC-1b), since only an action's change
  lasts across the work (S-infer-4); in an apply block it lasts one instant.
  A write is not that declaration: an action that writes `x` after its
  `await`, or guesses it, leaves `pending? x` false while it runs (the
  write lands when the action ends; measured, both builds), and one that
  writes it before its `await` holds the write, which is pending. Where a
  source that asks nothing can so never be pending, the probe is advised,
  `PENDING_NEVER`, with the statement to write (99; re-check 16's M5).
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
| `INVALID_REFRESH_TARGET`        | S   | AC-4: not a source with a question / await eq    |
| `INVALID_AFFECTS_TARGET`        | S   | AC-5                                             |
| `GUESS_OUTSIDE_HOLD` (new) | S   | AC-3: an apply block (never an action, AC-1b)    |
| `HELD_WRITE` (new)              | S   | AC-1c: an early write in an inferred action      |
| `STALE_OWN_READ` (new)          | S   | AC-1d: a read of the change's own write          |
| `STALE_WRITE_BACK` (new)        | S   | AC-1e: a pre-`await` read written back after it  |
| `STALE_CAPTURE` (new)           | S   | AC-1g: after an `await`, an answer written with anything but the server's |
| `GUESS_ON_DEFERRED` (new)  | S   | AC-3 / ST-5c: a deferred equation lags its truth |
| `GUESS_WHILE_LOADING` (new) | S | AC-3a: a guess a click can make while its value loads a new question (D-34) |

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
