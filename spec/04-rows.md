# 04 — Rows

**Status: OPEN (2026-10-21; R-fails ruled 2026-10-23).** Four properties of
an expression that the compiler tracks and the grammar restricts: `io` (may
write or side-effect), `pending` (may have no answer yet), `lane(x)`
(derived from a probe of `x`), `fails(C)` (may fail with an error of class
`C`). All four are inferred; annotations exist for declarations and display.

This document is the static side. What the screen does with a pending reader
is `05-holds.md`; this file only says where rows come from, how they flow,
and where they may not go.

---

## R-io — effectful functions (restated from 02 IO-1..3)

- **R-io-1 (One-way taint).** `io` is a row the compiler infers inside
  `.rx`: a function is `io` iff its body writes a source, calls an `io`
  function, or calls a value whose type carries `io`. Taint only rises:
  nothing in `.rx` can declare a tainted body clean.
- **R-io-2 (Declaration and row).** (Revised 2026-12-21.) A `fn` that calls
  io, or answers what an io call answers, is io itself: the taint R-io-1
  infers, kept by its signature. So a `fn` may pick between two writers
  (`fn send(op) => op.join ? joinShift(op.id) : leaveShift(op.id)`) and be
  given to whoever writes, and it is refused where it is *called* in reactive
  scope (R-io-3). A `fn` still writes no source: that is an `action`'s (AC-1).
  What a `fn` that declares state computes as it is set up is an equation of
  its caller's region, computed again whenever its inputs change, so an io
  call there is refused in the `fn` (`IO_IN_FN`, bin S). `action` is `io` by
  definition (AC-1). An apply block, an action body and an arrow written in
  imperative scope are `io` scopes; an equation and a draft block are not.
  (Before, any `fn` that called io was `IO_IN_FN`: every author who chose
  between two writes met it, and the call it names was the safe one.)
- **R-io-3 (Call site).** An `io` value may be called only in an `io` scope
  (SC-2). Calling an action in reactive scope is
  `ACTION_CALLED_IN_OWNED_SCOPE`. Other io calls there are
  `IO_IN_REACTIVE`, whether the call is written there or in a `fn` or a
  closure called there. In a `fn`'s own setup the error is `IO_IN_FN` (R-io-2).
  Passing a callable as a value does not call it.
- **R-io-3b (Functions kept in a source) — 2026-12-21.** Where reactive
  code calls what a source holds (`<p>{cb(1)}</p>`, an equation, an
  effect's input, a `fn` or a list callback called there), each function
  that can reach the source is called there. The first value and each
  written value the module sees are read as the called function. A
  function given from elsewhere (a parameter of an action that stores it,
  a prop, another module's callback) is asked for where it is given: the
  error is at the argument, `IO_IN_REACTIVE` or
  `ACTION_CALLED_IN_OWNED_SCOPE`, and names the source that calls it. The
  path counts (`box.run` called says nothing of `box.calm`), and so do
  wrappers (`x => f(x)`), names, records, lists, factories, actions that
  hand it on, components, `.rx` modules and packages (09 MO-3, version
  14). A source that only handlers call may hold any function. W-6
  applies as before: `cb := f` runs `f` on the old value, and
  `cb := () => f` stores it. A source declared as data is no exception
  (02 C-3, *What a type hides*).
  A function that hands its own parameters on is read at each call
  (2026-12-21, review): in `each(tick, put)`, where `each(f, set)` calls
  `set(f)` and `put` stores what it is given, `tick` is stored. A JS
  function's answer may call each function it was given that its declared
  types let it answer with or call: `after<T>(f: () => T): () => T` may,
  `ids(f: () => void): number[]` may not. That is refused only where a
  command is given and the answer is called while computing, so a pure
  callback given to a pure JS function passes.
  *What a JS answer holds* (2026-12-21, call obligations). A JS function's
  answer holds what the function was given, as far as the declared types say:
  - an answer typed `T` is the value given as `T`, with its fields, and what a
    callback answers counts as given (`lazy(() => tick)`);
  - `any`, `unknown`, `object` and `Function` hold anything given, and may
    call it. So may a part of an answer typed so, and a JS `const` typed
    `any`, for what its parts are given;
  - `T[K]`, `Partial<T>` and the like hold `T`'s parts, and an answer of a
    record type that a parameter has too may be the record given, with the
    fields its type does not name;
  - an answer that is a function may call each function given that its types
    let it reach.

  It is one rule, applied at the call, also in another module or a package.
  A type that cannot hold what was given (`number[]` for a `() => void`) says
  so and nothing is refused.
  What this does not see is listed in 14 §9.9.
  Tests: `compiler/test/given-functions.mjs`, `packages.mjs`,
  `kept-functions.mjs`.
- **R-io-3c (Functions given through a prop or a context) — 2026-12-21.**
  A list method called on a prop or a context declared as data is the
  built-in only while each giver says so (11, CP-9b), also after the value
  went on to a helper, an equation, a record, a loop's item or another
  component: `out = each(props.rows)` is refused at `<Child rows={bad} />`
  when `bad` holds a `map` that calls io. A component that calls a function
  prop, or what a context holds, while computing gives it its arguments:
  in `<p>{props.render(() => tick())}</p>` the function is io only where
  the giver calls it (`render={f => f()}`), and the error is there. Tests:
  `compiler/test/data-places.mjs`.
- **R-io-3a (Action references).** A reference to an action remains an
  action through immutable aliases, selected record fields and array items,
  conditional choices, function results and imports (MO-3a). The same
  propagation applies to io imports. A dynamic index considers every possible
  item. Selecting a known pure sibling remains legal. Calling a prop or
  context field in reactive scope requires a pure callable at that path.
  The checker follows forwarded props to the application and context reads
  to the enclosing provision or default. A statement-bodied event callback
  also requires imperative scope. Passing a handler and calling it when the
  event happens are both legal. Calling it while computing the attribute
  itself is an immediate call (SC-4). See S-module-29 through S-module-31.
- **R-io-4 (The boundary).** Every JS import is `io`. `import pure { f }
  from …` is the one assertion that lowers taint, and it is unchecked for
  JS (checked when the imported module is `.rx`, where it must agree with
  the inferred row: `IMPORT_ROW_MISMATCH`, 09 MO-4). `pure` means safe to call from reactive scope: no
  writes to reactive state, and safe to re-ask — a data loader returning a
  promise is `pure` in this sense, and is the normal input of an `await`
  equation (R-1). There is no `io` keyword: dirty is the default and is
  inferred; `pure` is the only word, and it points one way. (Ruled
  2026-10-22.)

- **R-io-5 (Callback parameters).** A call through a parameter contributes a
  requirement to the enclosing callable. Each application substitutes the
  actual arguments, including selected fields and results of other calls.
  An unresolved requirement passes to the next caller. A concrete action or
  io call must satisfy R-io-3, where the `fn` that makes it is called (R-io-2).
  Constructing a returned closure leaves its requirements on that closure.
  Immediate collection methods (including map, filter, reduce and toSorted)
  apply the callback to the possible elements. Their callbacks consume and
  produce synchronous values. A known promise result requires an await on a
  call that forwards the promise, or an await inside the helper. A synchronous
  use gives `ASYNC_CALLBACK` even if the entire collection call is awaited.
  A call a closure answers (`() => call(save)`, `return call(save)`) hands
  on the promise it forwards, as `() => save()` does: whoever calls the
  closure waits, and is asked the same of both (2026-12-22).
  Awaiting a forwarded promise uses its declared rejection classes (R-f-8).
  A typed catch in the helper removes only the named failures.
  A JS row's callback whose declared result admits a promise
  (`() => Promise<T>`, or a union with a promise member, `() => T |
  Promise<T>`) is consumed by the host, so a closure answering a promise is
  accepted there; one typed `() => any`, `() => unknown` or with no promise
  member is synchronous, and such a closure is `ASYNC_CALLBACK`. A function
  type's result runs to the end of its union member, as in TypeScript
  (2026-12-13; it was split at the first `|`).
  See S-callback-1 through S-callback-6.
- **R-io-5a (No adapters) — 2026-12-16.** `f.call(…)`, `f.apply(…)` and
  `f.bind(…)`, where `f` is a function (an `fn`, an action, a closure, a
  declared JS function, a list's method) that writes, rejects, changes or
  answers something a rule asks about, are `FUNCTION_ADAPTER` (bin S). They
  run a function on another receiver, or with arguments gathered elsewhere,
  and what it does is not followed through them. Call it (`f(x)`,
  `f(...args)`), write a closure where one is handed on (`x => f(a, x)`),
  and call a list's method on the list. A field of that name is the field:
  `port.bind(close)` on a JS instance, `{ call: … }` on a record. A
  record's field holding a function that does none of those may be adapted.
  See S-module-57, S-module-75, S-check-3.
- **R-io-5b (Several answers, one wait) — 2026-12-21.** `await
  Promise.all([a, b])` and `await Promise.all(xs.map(x => ask(x)))` ask every
  question at once and answer when each has answered, in the order written.
  The promises are written there, as the argument, and the `await` stands on
  the call: a list of promises kept in a name, handed on or left without the
  `await` is refused as a promise is anywhere (`ASYNC_CALLBACK`, SC-2,
  R-io-3). In an equation it is one flight (R-1): the first answers show
  together and a new list of questions holds the old answers until the last of
  the new ones lands (H-1). It fails with any class one of them can fail with
  (R-f-8), at the first refusal, and is caught as one `await` is (R-f-4,
  R-f-6). An action that declares `rejects(…)` may not stand in it: it is
  `REJECTION_DROPPED` (R-f-6a) — catch in the item. `Promise` is no other
  value: `allSettled`, `race`, `new Promise` are a declared JS helper's
  (S-await-all-1). Such a helper may be given the questions: where a JS
  function's declaration types a parameter as a list of promises
  (`asks: Promise<T>[]`), `await settled(xs.map(x => ask(x)))` waits for them
  as `Promise.all` does. The `map` is written there, before any spread, and
  the `await` stands on the call; a parameter typed otherwise (`unknown`, a
  list of anything else) and an `.rx` helper wait for nothing. What a question
  can fail with counts against the call unless the question catches it. A
  question may be typed with `rejects(…)` in either form: the `await` hands
  its failure to the `catch`, the action's row or the `errored` region that
  handles the call's (corrected 2026-12-21: it was `REJECTION_DROPPED`,
  though everything was caught). The same list left without its `await`
  is still refused. What the checker does not see to wait is refused as
  before, with the reason: a list whose items are not all calls (choose
  what the call is given, or write each list in its own branch), and a
  callback that is more than one call. One
  flight asks them all, so the browser does not ask again after server
  rendering (S-await-all-1, S-await-all-2).

## R-pending — absence

- **R-1 (Entry).** `pending` enters only through `await e` in reactive scope.
  `await` is the row marker, not a scheduler: if `e` is already a value,
  `await e` is `e` in the same instant with no tick; if `e` is a promise or an
  async iterable, the equation is pending until the first answer lands.
- **R-1a (No promise without `await`).** [ruled 2026-10-28] An equation's
  value is never a promise or an async iterable. It lowers to a memo, and
  Solid's memo consumes one its function returns, so `x = fetchUser(id)`
  would be pending at run time while the source says it is a value. Where
  the type is known, an equation whose value may be a promise or a stream
  (on any branch) is `MISSING_AWAIT`, checked by the type layer (13 TY-5b):
  write `await e` or `await* e`. A promise inside a value
  (`{ p: fetchUser(id) }`, `[a, b]`) is not consumed and is passed as one.
  Where the type is `any`, the check cannot see it and Solid still consumes
  the promise; the rows (R-3) and the AC checks then miss that entry. Where
  more could be done: refuse an `any`-typed call into a JS import in an
  equation without `await`; noted, not adopted. (Replaces "a Promise-valued
  expression without `await` is an ordinary value of type Promise and is
  never pending", which the lowering contradicted.)
- **R-2 (Flow).** An equation that reads a pending value is pending. A reader
  of a pending value is a pending reader (05 decides what that does to the
  screen). An effect whose compute half is pending does not run its apply
  (EF-2: nothing changed). Passing a pending value — as a prop, into a `ref`
  parameter, into a `fn` — is not reading it; only evaluation of the value is.
- **R-3 (Functions).** A `fn` whose body contains `await` has row `pending`;
  a lifted call to it is a pending equation. Rows compose through calls like
  values.
- **R-4 (Flights).** The in-flight work of a pending equation belongs to its
  question (V-9), and the question belongs to the change whose pass asked it:
  a pending pass triggered by change `d` is `d`'s, whether or not a new
  request was issued (S-solid-16: `page` re-asks `details` through
  `pageData` without a new fetch). An input change asks a new question: the old flight is
  abandoned (its answer, if it lands, is discarded), the body restarts from
  the top, and the old body's `finally` runs. A re-ask (`refresh`) restarts
  the body for the *same* question — quiet (F-9).
- **R-5 (Static inputs).** Because inputs are collected at compile time, a
  read after an `await` is a dependency like any other. There is no tracking
  window; `UNTRACKED_READ_AFTER_AWAIT` is unwritable. Likewise an absent
  operand (pending or error) does not erase the equation's other inputs:
  `"d:" + pageData + ":" + count` depends on `count` even while `pageData` is
  pending (found by `ref/`: S-solid-16 — a dynamic-tracking
  evaluator that short-circuits on absence drops `count` and lets its hold
  commit).
- **R-6 (Errors).** A rejected `await` is an error value (E-12): it ends the
  wait, flows like a value, is caught by `errored` or `catch`, and is
  retried by a new question or `refresh`. There is no separate errored
  state. Its class is `Error`, or what its import declares (R-f-8).
- **R-7 (First paint).** `await e -> v` declares `v` as the value until the
  first answer lands: the equation is never pending on its first flight and
  `pending?` of it is `false` until then. Later questions follow R-4 and the
  hold rules. (Solid: `loadingValue`.)
- **R-8 (Imperative scope).** [taken by default 2026-10-30; replaces the
  unenforced draft "reading a pending equation is a type error"] A snapshot
  reads `σ` (H-10): an equation with a new question out reads its committed
  value, which is the value the screen shows. What a snapshot cannot give is a
  value that is not there: an equation whose row has `pending` with no
  committed value yet (a first load without `-> v`, R-7), or whose row
  `fails` (R-f-7: the snapshot throws). A handler (a plain arrow, an action,
  an apply block) that snapshots such an equation `x` must either **handle**
  it or be **covered**:
  - handled: for the absent half, the equation has a first-paint default
    (`await f() -> v`, R-7), so it always has a value (a probe does not
    help: on a first load `pending? x` is `false` and `latest x` throws,
    R-12); for the failure half, the read is inside a `try` or a `catch`
    expression that takes its failures (`x.some(…) catch (e) => false`,
    R-f-7). In an action, R-f-6 already requires the second;
  - covered: the element sits inside a `loading` and an `errored` region
    whose content reads `x` (the usual form: the control lives in the region
    that shows `x`, with `disabled={pending? x}` for a new question), or the
    handler is on an element whose `disabled` reads `x`. The second form
    holds on `x`'s first load like any reader: with no `loading` above it,
    that is the page (H-5), so it fits an `x` that already has a value. A covered
    element is not there, or not enabled, while `x` has no value, a new
    question out, or an error, so the handler never runs then: the element's
    attributes are the handler's compute half, with the same separated
    inputs an effect has (EF-1). For the failure half, "reads `x`" means
    its value (ruled 2026-11-13): `pending? x` of a failed `x` is `false`
    and takes no failure, so an `errored` region whose content reads `x`
    only under `pending?` never shows its fallback, and a
    `disabled={pending? x}` leaves the element enabled; either way the
    click throws. A conditional read counts only when the expression
    evaluates it. The right operand of `&&`, `||` or `??` and either arm
    of `?:` may be skipped. Literal props can establish which arm runs
    for a particular application (S-guard-conditional). (Found by the desk9 reference's fuzz seed 11, eval/results/desk9-reference-2026-11-13:
    `add-label` sat in a region of its own reading only `pending? shown`.)
  - *What the browser fires as it takes a field away (2026-12-22).* Covering
    holds because the element is gone when the value fails. But Chromium
    fires `blur` and `focusout`, and `change` where typing is not over, on a
    focused field as it is removed, and they reach the elements around it. So
    for the failure half no region, `disabled` or application covers a
    handler of `blur` or `focusout`, nor one of `change`, except on a
    `<select>` or an `<input>` whose `type` is written `checkbox` or `radio`:
    it takes the failure in a `try` or a `catch`. A seeded source (below)
    holds its value and is read freely. The absent half is as above: a field
    is not there on a first load. `compiler/test/clicked-reads.mjs`.
  - *Seeded sources (2026-12-21).* `source draft := peek(note.text)` takes its
    value once, as its region is made, and holds it: it is never absent later.
    It can fail only then, and with it goes whatever in the same region always
    reads the source, or reads what was peeked. So a handler or an action may
    read `draft` freely when a reader that always runs, in the region that
    declares it, shows `draft` or what its seed peeks (or a source seeded
    there from the same thing); the same holds of a prop such a reader shows.
    Reads that may be skipped, or that sit under `pending?`, a `catch`, a
    `loading` or an `errored`, do not count. With no such reader the seed fails unseen and the
    click that reads it throws: `UNGUARDED_SNAPSHOT`, or
    `UNCAUGHT_ACTION_FAILURE` in an action.

  Neither is `UNGUARDED_SNAPSHOT` (static). The check adds nothing at run
  time and Solid has no equivalent: `untrack` of a pending node throws there
  too, but nothing says so before it runs. A handler that needs "the value
  when it lands" uses `await` in its own body, which is ordinary JS
  asynchrony (SC-3: the continuation stays imperative). Found by the AI
  eval's round 8 timing fuzzer (eval/results/fuzz-2026-10-30): in every
  labels app, `add label` reads `shown.some(…)` from a button outside the
  labels' `loading` region; clicking it before the labels' first answer
  throws `snapshot(...).some is not a function`, and after a failed load it
  throws the load's error out of the click (scenario S-guard-1 below).

  **S-guard-1** (handler over a first load). Program: `source labels = await
  fetchLabels(id)`, `shown = labels.filter(…)`, a `loading`/`errored` region
  listing `shown`, and outside it `<button onClick={() => { if
  (!shown.some(l => l == input)) { addOne(input) } }}>`. Actions: mount;
  click. Frames: `loading labels | [add]`, then a run-time `TypeError` (no
  value). With `reject labels e` before the click: `labels error | [add]`,
  then the click throws `e`. Both are `UNGUARDED_SNAPSHOT` at compile time.
  Fix (the eval references): the button inside a `loading on(id)` and an
  `errored` region of its own, with `disabled={pending? shown}`. A bare
  `disabled={pending? shown}` on the button outside any region also passes
  the check, but holds the detail on the labels' first load (the eval's tests
  then fail). Checked by `rxc` and `ref/` (`UNGUARDED_SNAPSHOT`; the reference
  gained the check on 2026-12-12, scenario S-guard-snapshot).

## R-lane — display-ahead

- **R-9 (Probes).** `latest x` and `pending? x` are the two probes. `latest x`
  reads the in-flight value of `x` if there is one, else the committed value.
  `pending? x` is `true` iff `x`'s value is not the final answer to a new
  question (F-9); on a first load, both probes do what a read of `x` does —
  there is no verdict until there is an answer. A failure is an answer
  (H-12): a first load that fails ends the first load, and `pending? x` is
  then `false` (found by S-ai2-search). A direct `pending?` probe of a
  declared action gets `PENDING_ACTION` advice. Calling an action leaves its
  function value unchanged. To observe progress, probe a source it `affects` (AC-5).
- **R-10 (Lane row).** A probe is itself a dependency on `x` (a lane one):
  the probing reader re-evaluates when `x` changes. The result of a probe of `x` carries row `lane(x)`. The
  row flows through equations like `pending`: `y = latest x * 2` has
  `lane(x)`; an expression over probes of two sources has both lanes. It
  stops at readers: a reader of a lane-typed value renders in that lane (for
  the probe-derived part of what it reads; its plain reads are R-11's). This
  is Solid F-6 ("a display-ahead read is a world of its own") as a type; what
  it means for the screen is 05.
- **R-11 (Probes never hold; posture is per read).** A probe never holds the
  instant it reads ahead of (F-6). Only the probe reads ahead: the row
  `lane(x)` is the probe's, and every other read in the pass keeps its own
  (Solid D-25, decision 1 of solidjs/solid#4695). A plain read of a source
  the same pass also probes is the screen's: `[pending? x, x]` is `[true,
  committed]` while `x`'s change is held, in either order, in a view reader
  and in an equation alike, and the two are atomic because they are one
  pass (D-23, V-1; S-solid-27). A plain read of any *other* held value makes
  the pass the hold's work (H-3), whatever it probes beside it
  (S-solid-27's equation variants; an `on` expression likewise, H-6,
  S-solid-49). A pass's posture is decided by its reads in that pass: never
  inherited from what created it or what it reads, never carried into its
  next pass (S-solid-50).
- **R-12 (Probes in imperative scope).** `latest x` and `pending? x` are
  readable in imperative scope as snapshots of the verdict / in-flight value
  at that moment. On a first load there is no owner to hold, so `pending?
  x` is `false` — no new question yet, only no answer — and `latest x`
  throws, as it does anywhere: a value that has never had one is not read
  (Solid S-28, A7; S-solid-28). A `try` in the handler catches it.

## R-fails — failure (ruled 2026-10-23)

Rust's split, in this language's terms: a **failure** is part of a value's
type and must be handled before it reaches the screen or leaves an action;
a **panic** is a bug — caught at run time by the same boundaries, not
tracked. Inspired by solid-yield's typed failure color; the checks are
`ref/src/check.ts` (08 CN-6).

- **R-f-1 (Error classes).** `error Name(f₁, …, fₙ) => message` declares an
  error class. `Name(…)` constructs one (no `new`); at run time it is a JS
  class extending `Error`, with `name`, the fields, and `message` — the
  expression after `=>` over the fields, or the name when there is none.
  Classes are flat. `Error` is the top class: every failure is an `Error`,
  and a list that names `Error` names every class. A JS class imported is a
  class too. A name used as a class (in a `catch`, a boundary, an import's
  `fails`) that is neither is `NOT_AN_ERROR_CLASS` (bin S).
- **R-f-2 (The row).** `fails(A | B)` is the set of classes an expression's
  evaluation may fail with. It is inferred like `pending` (R-13): it flows
  through equations, lifted calls, and the pure closures an expression
  creates (a closure may be called during the evaluation, by `map` or
  `filter`), and composes by union.
- **R-f-3 (Entry).** A failure enters in three places:
  1. `throw e` — an expression in reactive scope (TC39's throw-expression
     shape: `x > 0 ? x : throw BadInput(x)`; the equation's value is the
     error, E-12) and a statement in imperative scope. Its class: `C(…)` of
     a class `C` is `C`; a `catch` binding rethrown is what that catch
     caught; anything else is `Error`.
  2. `await e` of a JS promise — `e` a call into a JS import, directly or
     through an equation or a `fn` that returns one: the import's declared
     failure, `Error` unless narrowed (R-f-8). An `await` whose promise
     cannot be traced to its origin is `Error`.
  3. A snapshot read in imperative scope of a value whose row fails (R-f-7).

  A synchronous throw from a JS function — `fail(msg)` in the scenario
  prelude, or any bug — is a **panic** and is in no row. A boundary takes it
  at run time like anything else; if nothing does, the runtime halts
  (H-12). The static guarantee is about failures, not bugs.

  A source holds what its initializer gave it, so a `source x := e` whose
  `e` can fail has `e`'s failures until it is written (found by
  S-ai2-settings: `source draft := peek(props.initial.name)`).
- **R-f-4 (Discharge).** A failure leaves the row at:
  - `errored fallback(e: A | B) { … } { … }`, for every reader in its
    content: `A` and `B`. `fallback(e)` or a bare `fallback` discharges
    every class. At run time a failure of another class passes the boundary
    to the next one up — the boundary does not show its fallback for it, and
    re-decides when the failure it shows changes class (S-fail-1 instant 6).
  - `await e catch (x: A | B) => alt`, at the `await` only: when the
    promise rejects with `A` or `B` the answer is `alt`, with `x` the error;
    other failures and pending pass through untouched. `catch (x) => alt`
    discharges every class. It binds looser than every operator, `?:`
    included. A matching rejection is an answer, so it never becomes an
    errored value: `user = await fetchUser(id) catch (e: NotFound) => null`
    lands `null`. In imperative scope it follows a statement-level `await`
    (AC-1); `try`/`catch` (AC-7) takes any other failure there, a snapshot
    read's included (R-f-7).
    A `catch` after anything but an `await` is `CATCH_NOT_ON_AWAIT` (bin S;
    ruled 2026-11-19, Ryan: "only for things with await"). Principle: a
    failure belongs to its own section. A value that failed is shown by an
    `errored` region where it is read, whose retry re-asks the question that
    failed; a catch over a read turned one pane's failure into another's
    value (S-fail-4) and gave handlers a quiet way to read another pane's
    failed data (found by the eval board, r15prep: the board reference
    needed no catch once handlers read only their own pane).
  - An effect: its apply receives the failure as a value (`$0…`, H-12), so
    its inputs are discharged.
  - `pending? e` is a verdict and never reads `e`'s failure; `latest e` and
    `peek e` carry it.
- **R-f-5 (Readers discharge).** A reader whose row has a class that no catch
  and no boundary above it discharges is `UNHANDLED_FAILURE` (bin S). A
  reader is `{e}`, a non-handler attribute, an `if` condition, a `for`
  collection, `loading on(e)`. "Above" follows the static application tree
  (CN-3a, the tree RG-7b uses). Passing a value is not reading it (R-2): a
  prop's failures are checked where the component reads `props.x` — against
  the catches and boundaries inside the component, then those above each
  place it is applied, with that place's argument. Children are read where
  the component reads `props.children` (RG-4c): a component that wraps its
  children in `errored` discharges for them, and children it never reads are
  never checked (S-fail-2). A component never applied is not checked (its
  failures are its signature's, CN-4b); an equation no reader reaches is not
  checked. (Ruled 2026-10-23: an error that escapes every boundary halts the
  reactive system, which is never the right behaviour — unlike a pending
  mount, CN-3c, there is no SSR case for it. An app typically has one
  `errored` at its root — `fallback(e: Panic)` when its panes are meant to
  keep their failures, R-f-10.)
- **R-f-6 (Actions catch).** An action's body may not let a failure out: a
  class it can fail with that no enclosing `catch` in the body discharges
  is `UNCAUGHT_ACTION_FAILURE` (bin S). The handler that launched the action
  does not await it, so nothing after the body could (ruled 2026-10-23).
  `catch (e: A | B)` discharges `A` and `B` — at run time other classes are
  rethrown; `catch (e)` or a bare `catch` discharges every class; `finally`
  discharges nothing; a nested `action` is its own. Awaiting an action that declares no `rejects(…)` (below) fails
  with nothing: it cannot fail. [2026-12-23] That holds however the action is
  reached. A value says that a call of it cannot reject (`safe`, 09 MO-3), so
  `await c.add(id)` needs no `try` where `c` is a hook's instance, a record
  or an equation over one. For a prop the component asks for nothing, and
  each application answers for the function it gives there: one that may
  reject is the error, at the application. For a context, the provisions in
  the module that declares it decide. Where none of them can fail, readers
  need no `try`, and a provision in another module that can fail is the
  error. A JS function is taken to be able to reject. A component that JS
  renders (09 MO-9) is trusted with what JS gives it. S-module-80. An action reading `props.x` is checked at
  each application against that argument, with no boundary to help, but for
  what a click reads:
  *What a click reads (2026-12-22).* `const id = props.task.id` before a
  `try` is what a form's `save` starts with (SC-2e asks for it before the
  `await`). When only clicks and the like start an action, a click runs it up to
  its first `await`, and there it reads freely a name or a prop that a reader
  around the element shows: when the value fails, that reader takes the
  element down with it, and nothing is left to click. In full:
  - *only clicks and the like start it*: the handlers are of events a person
    causes on an element that is there (`click`, `submit`, `input`, keys,
    pointer and mouse down and up, touch, paste, drop; `change` of a list, a
    checkbox or a radio). Not `blur`, `focusout` or another `change`:
    Chromium also fires them as it removes a focused field, so when the value
    has just failed (R-8). The action is the handler
    (`onClick={save}`, or an inferred action, AC-1b), or what the handler
    calls before its own first `await`, outside any closure. An action that
    is exported, or named anywhere else (a prop, a source, a timer, an
    effect, another action, a `ref`, another event), may start at any time and is checked as
    above;
  - *before its first `await`*: the statements before the first one that
    waits, at any depth, with what that one is given (`await f(props.id)`).
    Its `catch` and what follows are later: the value may have failed by then;
  - *a reader shows it*: as for a seeded source (R-8), one that always runs,
    in the region of each element that starts the action or in one around it.
    A `key` is a reader, at the application. For a prop the reader is one in
    the component, or, at each application, one around it that shows all that
    the argument can fail with. All the props kept as one value (`let p =
    props`) are read later, and are not covered.
  A signature says of a prop that every action reads it so: `action save
  catches(nothing) clicked` (MO-3). Without the word it is checked as above.
  `S-action-25`, `compiler/test/clicked-reads.mjs`.
  DV-2 (a body ended by an exception commits its held writes, reverts its
  guesses) now applies to panics only (S-action-1). Plain handlers and
  apply blocks are not checked: a throw there is ordinary JS (H-12).
  *Rejecting actions.* An action may declare `rejects(A | B)` after its
  parameters (`rejects(Error)`: every class). A failure of those classes
  leaves the body (DV-2 as for a panic) and rejects the promise its call
  answers. Awaiting it fails with those classes, so the awaiting action
  catches them or declares them in turn. The row is printed in the
  signature (`export action f(a) rejects(A | B)`) and imported with it. A
  call whose promise nobody awaits — a statement, an expression closure on
  an element handler, or the action itself handed to an element handler —
  is `REJECTION_DROPPED` (bin S): the failure would reach no one. The
  rejection is the action value's, not its name's (the value carries
  `rejects`, printed in a signature's `value(…)`): an alias, a record
  field, an imported alias, either branch of a conditional, the right side
  of `&&`, either side of `||`/`??`, an arrow's result and a
  statement-bodied handler's `return`s answer the same promise. A promise
  is truthy, so `p && x` answers `x` and drops `p` where it stands
  (`await (save() && 1)`, `return save() && 1`); `await (ok && save())`,
  `await (x || save())` and `return false || save()` fail with `save`'s
  classes. It is handled only awaited, returned
  from an action (whose `rejects(…)` must then cover it: a `return` is past
  the body's `try`), or bound to a local that every path after its `let`
  surely awaits, returns or binds again (a branch that skips the `await`, an
  early `return` or `throw`, a `let` of the same name or a use that only
  passes it on — `log(p)`, `status := p` — drops it); any
  other position — an argument, a written value, an array item — drops it.
  A call that answers a rejecting action (`onClick={pick(ok)}`, `pick(ok)()`)
  answers it too: a named `fn`'s result, else the call's printed `value(…)`
  (an import, a barrel, an installed package). `await p` and `return p` of
  such a local fail with the action's declared classes. The action must
  handle the promise before suspending on an answer that can fail: in
  `let p = save(); await other(); await p`, a failure of `other()` ends the
  body and leaves `p`. [2026-12-22] A wait that cannot fail may come first,
  `await other() catch …` or one inside a `try` whose `catch` takes every
  class, since the body holds `p` meanwhile (06 AC-1o); a `catch` that can
  fail in its turn (it calls or throws) does not count, and a local used any
  other way than by its own `await` is not held, so any wait before it
  leaves it. A conditional alias must
  forward the promise on both branches. A short-circuit expression
  `p || fallback` or `p ?? fallback` keeps it because a promise is truthy
  and non-null; a literal left side that surely evaluates the right one
  (`true && p`, `false || p`, `null ?? p`) answers it, and any other left
  side may skip it. A handler's `return` sees the locals of the blocks
  around it, before it, not a sibling branch's. Synchronous exceptions in intervening host code are
  outside this check.
  A source can supply any callback stored initially or by a later write,
  regardless of declaration order. For a path write, only matching paths
  contribute. A key known by its literal or immutable binding selects
  that field. An unknown key can select any field. A functional write
  stores the updater's answer (W-1a). Each block return is resolved with
  the bindings visible at that return. A rejecting action used directly
  as an updater drops its own promise at the write. An exported source
  includes the possible rejecting callbacks at their written paths in its
  printed value summary (MO-3, S-action-6).
  A component that calls a prop where what the call answers is dropped —
  its element handler (`onClick={props.click}`), a closure a handler runs,
  a statement, a local never awaited, or a component it gives the prop to
  that drops it in turn — is applied with no rejecting action there:
  `<Button click={save} />` is `REJECTION_DROPPED` at the application. The
  props are inferred (through wrappers, to a fixed point) — reached
  through a spread of the props onto a component or an element (a field
  given after the spread overrides it), another name for them, a key bound
  to a literal (an unreadable key is every prop, `*`; a spread on an
  element is every handler, `on*`), or `.bind`/`.call`/`.apply` — or a
  field of a prop (`props.h.click`, a path `h.click`; an unreadable key
  in it is any field, `h.*`), the record given there followed through
  literals (the last field of a name wins, a spread's sure fields
  override earlier ones), aliases, a local `fn`'s result, a wrapper's
  `h={props.h}` or `h={{ click: props.click }}`, and an imported record
  or function result by its value summary. A pattern step after a spread
  excepts the fields given after it (`on*!onClick`). A closure's
  parameters shadow the names they bind. The drops are
  printed in
  the component's signature as `drops(["click"])` (09 MO-3), so the check
  holds through modules, barrels and installed packages. A JS component
  prop or a JS function parameter typed as a callback returning exactly
  `void` also counts as
  dropping its result. A promise-returning callback contract leaves
  responsibility for handling the promise with the host. Error identities
  in a printed `value(…)` (an alias's or a result's `rejects`) are written
  relative to the signature like those in its rows, so an installed copy's
  classes stay the package's own.
  A JS
  caller of the compiled action receives a promise that rejects
  (S-action-5; found porting TanStack Query's `mutate`, ports/G7).
  *JS functions that reject (2026-12-14).* A JS function whose declaration
  says `rejects(…)` (`export fn save(...): Promise<void> rejects(Refused)`)
  answers a promise that rejects, as a rejecting action does, and its call
  is held to the same positions: called as a statement, bound to a local
  that is never awaited, given where its answer is dropped, through an
  alias or a callback, it is `REJECTION_DROPPED`, in an action and in a
  handler alike. Before, only an RX action's `rejects` was read, and an
  action's `try`/`catch` around an un-awaited `save(…)` showed "saved"
  while the refusal became an unhandled rejection (the package misuse
  benchmark's r13, t20; S-module-73). A declaration that says no
  `rejects(…)` makes no such claim, and is not checked.
  **Revised 2026-12-15 after review.** That a callee rejects is part of
  its value signature (09 MO-3a), so it is the same through every shape
  that keeps the function itself: an item, a copy's item, a field, a
  spread's field, `find`, an identity `map`, a helper that answers its
  parameter, a called closure (`[save].slice()[0]("a")`,
  `fns.map(x => x)[0]("a")`, `({ ...{ s: save } }).s("a")`). A function
  that calls it and returns something else (`x => () => 1`), a field
  written over it, and a call whose promise is awaited, returned or
  caught are not the dropped promise. Before, only names, aliases and a
  few literal paths were followed for a JS row (S-module-73,
  `ref/equiv.ts`).
- **R-f-6a (Where a function that can reject may stand) — 2026-12-16.** A
  function whose promise rejects (an action or a JS function that declares
  `rejects(…)`, a closure that answers one's call) is called, or handed
  straight to what is known to take its promise. R-f-6 says what becomes
  of the promise of a call; this rule keeps the function where its calls
  can be seen.
  - *Handed to a call*, it needs a parameter that takes what it answers: an
    `.rx` function's whose every use awaits or answers its call (inferred,
    and printed `accepts(["0"])`, or `accepts(["0.run"])` for a field of a
    record given there, 09 MO-3), or a JS parameter declared as a
    function that answers a promise (`queryFn: () => Promise<T>`), in an
    argument or at a field of a record literal given there. A parameter
    typed `() => void`, `any`, `unknown`, `Function` or a bare type
    parameter says nothing of it, and an untyped `.rx` parameter that
    drops, keeps or only logs what it calls does not handle it:
    `REJECTION_DROPPED` at the argument.
  - *As a value*, it may be named by a field of a record (`{ save }`, `h =
    { click: save }`), judged again where the record goes. Anywhere else (an
    item of a list, another name for it, a source, what a function answers
    to no known caller, a field JavaScript calls by itself: `toString`,
    `valueOf`, `toJSON`, `then`) is `REJECTING_FUNCTION_VALUE` (bin S).
  - *An attribute* is its component's contract (`drops`, G7). A component's
    prop is judged as a parameter is, by every use of it: called in a
    handler, called on an item of a list it holds (`for a in props.actions`,
    `forEach`, `find`), handed to a helper, put in a context, given to JS
    where nothing says what becomes of it, or read by a conversion. What it
    does not handle is in `drops`, with the path to it
    (`drops(["actions.*.run"])`), for its applications in any module.
  - *One mistake, one report.* Where a call that drops the promise is found
    from the function that is kept, that call is `REJECTION_DROPPED`, and
    the place that keeps it is not reported too.
  The way through is a function that handles the failure, handed on in its
  place: `action go() { try { await save() } catch (e) { … } }`.
  See S-action-5, S-action-6; 14 §9.2.
- **R-f-7 (Snapshots of failures throw).** In imperative scope, a snapshot
  read (SC-2) of a value that is an error throws its error — the imperative
  form of the same failure, which the action's `catch` handles. (Before
  this rule the runtimes returned an error value, which `.name` then read
  silently as `undefined`.) An apply's parameters are values: a failure
  arrives as `$0`, not thrown (S-solid-42).
- **R-f-8 (The JS boundary).** A JS promise may reject with anything.
  `import pure { f } from "./api" fails A | B` declares what that import's
  promises reject with — an unchecked assertion, like `pure` (CN-5).
  Without it, `Error`. A declaration file beside the JS module (`api.d.rx`)
  states purity and rejections once for every import (09 MO-8).
- **R-f-9 (Written rows).** `fails(A | B)` may be written in a type's row
  prefix (CN-4a): `name: pending fails(NotFound) string = …`. A written
  failure row narrower than the inferred one is `ROW_NARROWER_THAN_INFERRED`,
  and so is a written prefix that leaves `fails(…)` out of a value that fails.

- **R-f-10 (A boundary for panics).** `Panic` may be listed in a catch or
  a boundary: `errored fallback(e: Panic) { … } { … }`. Statically it
  discharges no failure class, so every failure under it must be discharged
  below it; at run time it takes whatever reaches it — which, failures being
  discharged below, can only be a panic. This is the root boundary for an
  app whose panes handle their own failures: a catch-all `fallback(e)` at
  the root would also be accepted, but then a pane that lets `Error` out
  still checks and a failing pane takes the page down; with `Panic` the
  checker keeps each failure in its pane (ruled 2026-10-24, from the second
  AI test; S-fail-3).

- **R-f-11 (A failure in another section's boundary).** [WITHDRAWN 2026-11-03,
  Ryan: too specific] Drafted 2026-11-02 from the round 10 AI eval (desk rx-2:
  the list, passed to the detail as `rows`, replaced the detail when it
  failed) as `FOREIGN_FAILURE`: a question's failure surfacing in an `errored`
  region that guards an unrelated question, while it also surfaces in its own
  non-nested region. The principle (a boundary shows the failures of the
  questions it owns) holds, but the general form refuses ordinary code (one
  question shown in two places on purpose) and the narrow form matched one
  program in 695. Kept as a guide idiom (catch a borrowed read). Checks come
  back when a pattern recurs or follows from a principle already held
  (S-fail-4 keeps the accepted program).

## R-inference

- **R-13.** Rows are inferred locally per function and per equation from the
  body; no whole-program analysis. `io` from writes and `io` calls; `pending`
  from `await` and pending inputs; `lane` from probes and lane inputs.
- **R-14.** A declaration (`.d.ts`-equivalent) states rows for imports:
  `! io`, `! pending` (a function returning a promise that the language
  should treat as awaitable in place). Absent a declaration, R-io-4 applies.

---

## Diagnostics this document makes unwritable or static

| code                             | bin | rule  |
| -------------------------------- | --- | ----- |
| `UNTRACKED_READ_AFTER_AWAIT`     | U   | R-5   |
| `PENDING_ASYNC_UNTRACKED_READ`   | S   | R-8: `UNGUARDED_SNAPSHOT` (new), a handler's snapshot of a value that may be absent or failing, neither handled nor covered |
| `PENDING_ASYNC_FORBIDDEN_SCOPE`  | S   | same  |
| `SYNC_NODE_RECEIVED_ASYNC`       | U   | R-1   |
| `MISSING_AWAIT` (new)            | S   | R-1a: an equation whose value may be a promise or a stream (13 TY-5b) |
| `ASYNC_WATERFALL`                | S   | an `await` whose inputs depend on another `await` (R-2) |
| `UNTRACKED_ASYNC_HANDLER` (structural half) | S | a handler that awaits with no write before and no `action` |
| `UNHANDLED_FAILURE` (new)        | S   | R-f-5 |
| `UNCAUGHT_ACTION_FAILURE` (new)  | S   | R-f-6 |
| `REJECTION_DROPPED` (new)        | S   | R-f-6: a rejecting action's or JS function's promise that nothing awaits; R-f-6a: one handed to a call not known to handle it |
| `REJECTING_FUNCTION_VALUE` (new) | S   | R-f-6a: a function that can reject kept as a value where its calls cannot be seen |
| `FUNCTION_ADAPTER` (new)         | S   | R-io-5a: `.call`, `.apply` or `.bind` of a function |
| `NOT_AN_ERROR_CLASS` (new)       | S   | R-f-1 |

## Scenarios (executable once 05 gives pending readers a screen semantics)

- `S-row-1`: `await` of a value is same-instant; of a promise is pending until
  `resolve` (R-1).
- `S-row-2`: input change abandons the flight; late answer discarded (R-4).
- `S-row-3`: `await e -> v` first paint; `pending?` false until first answer
  (R-7).
- `S-row-4`: rejected await is an error value; new question retries (R-6).
- `S-row-5`: `fn load(id) => await fetch(id)`; `x = load(id)` pending (R-3).
- `S-fail-1` ✓: typed classes — a class caught into a value, a typed
  boundary taking its class, another class passing it to the root, recovery
  through both (R-f-1..5, R-f-9); five rejected variants incl.
  `CATCH_NOT_ON_AWAIT`.
- `S-fail-2` ✓: failures through components — children under the
  component's boundary, a prop checked where it is read, an `await …
  catch` (R-f-4, R-f-5); five rejected variants incl. R-f-6.
- `S-action-1` ✓: a panic ends a body (DV-2); two R-f-6 rejections.
