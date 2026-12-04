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
- **R-io-2 (Declaration is the row).** `fn` is pure by definition — a `fn`
  whose body is `io` is a compile error (`IO_IN_FN`, bin S). `action` is
  `io` by definition (AC-1). An apply block, an action body and an arrow
  written in imperative scope are `io` scopes; an equation, a `fn` body,
  a draft block and an arrow written in reactive scope are not.
- **R-io-3 (Call site).** An `io` value may be called only in an `io` scope
  (SC-2). Calling one anywhere else is a compile error (`IO_IN_REACTIVE`,
  bin S — Solid's runtime `ACTION_CALLED_IN_OWNED_SCOPE` has no runtime
  form here). Carrying an `io` value (storing it, passing it) is not a
  call; its type carries the row: `io (n: number) => Promise<void>`.
  *Given by name to what calls it now (2026-11-26).* In reactive scope
  an action or an `io` value given by name is called there, as its
  closure `(x) => name(x)` is, where the callee calls it while the call
  runs: the language's methods and functions that call what they are
  given (`map`, `filter`, `some`, `every`, `find`, `reduce`, `forEach`,
  `flatMap`, `toSorted`, `replace`), and a fn of the module whose body
  calls that parameter. What may keep it (a JavaScript import, a prop, a
  record, a fn that hands it back) carries it. S-check-4.
  *A value that holds io (2026-11-26).* An expression holds io at a path
  when it is an action, a handler prop, an `io` part, or a list or record
  literal, a spread, a choice or a name of one with such an item or field
  (`[inc]` at `*`, `{ go: inc }` at `go`, `[{ go: inc }]` at `*.go`). The
  parameter of a closure given to one of those methods over a list, and
  the row of a `for` over one, holds what an item holds: calling it, or a
  field of it, in reactive scope is `ACTION_CALLED_IN_OWNED_SCOPE`
  (`[inc].map((g) => g())`, `{for g in fs { <li>{str(g())}</li> }}`). A fn
  calls the paths of a parameter its body calls while it runs — by a path
  of it, given to one of those methods (each item is then given), or given
  to a parameter of another fn that calls it: a fixpoint over the module's
  fns, and across modules by the signature's `calls(…)` (09 MO-9b). A call
  in reactive scope that gives such a fn a value holding io at a path it
  calls is refused, an instantiation's call too (`run([inc])`,
  `go({ go: inc })`, `ap(inc)` of another module). Carrying is as before:
  `[inc].map((g) => g)`, `len([inc])`, a fn that keeps its parameter. Open:
  an io value inside a value whose type is not read (a prop typed `any`),
  and one given to JavaScript that calls it at once (bugs/05). S-check-6.
  **R-io-3d** *The fact follows the value (2026-11-27).* What a value holds
  is a fact about the value, whatever form made it: the checkers read every
  form of an expression, and a form they do not read gives the value
  everything it was made from. The forms that are read keep the paths: a
  name, a field, an item (an index that is not written out is any item, a
  key that is not written out any field), a list or record literal with its
  spreads (a spread adds, it removes nothing), a choice, `??` `||` `&&`,
  `latest`, `peek`, a `catch`'s two answers, a rest of a record; the methods
  of a list that answer an item (`at`, `find`, `findLast`, `pop`, `shift`),
  the same items (`filter`, `slice`, `toSorted`, `toReversed`, `concat`,
  `flat`, `with`, …) or a list a closure makes of them (`map`, `flatMap`);
  and a closure of an expression, which answers what its body holds
  (`mk = () => inc`, `mk()()`). The methods of plain data that answer a
  primitive answer nothing that can be called. Every other form — a call of
  a fn of `.rx` with what it was given (a parameter its result can reach), a
  method that is in none of those lists, a closure called with arguments —
  answers a value that *may* hold io somewhere (`?`): calling it, a field of
  it or an item of it in reactive scope is `ACTION_CALLED_IN_OWNED_SCOPE`
  too (`pick(fs)()`, `fs.reduce((a, f) => f)()`), but for a method of plain
  data (`total(rows).toFixed(1)`, `names.join(",")`). The callee of a call
  is read in whatever form it is written (`(a > 2 ? inc : dec)()`,
  `fs.at(0)()`, `(fs[5] ?? fs[0])()`), and so are the paths of a parameter
  a fn calls (`calls(xs.?)`: somewhere in it). A callee that is a closure
  the module writes — by a name, or a field or an item of a literal — calls
  what its body calls of what it is given (`run = (f) => f()`, `run(inc)`).
  A closure written among the arguments of a call of `.rx` may be handed
  the other arguments, and a fn given there by name that calls its
  parameter may be handed them too: what they call of it, the others must
  not hold (`each((h) => h(), inc)`, `each(callIt, inc)`). What the module's
  text does not make — JavaScript's, a prop's, a context's, a source's — is
  its declaration's to say (MO-10b), as before. Giving a value on is never
  refused by this rule: only a call is. S-check-9.
  **R-io-3e** *A caller is followed too (2026-11-27).* A second fact follows
  a value as io does, through the same forms and with the same default: where
  it holds a *caller* — an expression closure, or a fn by its name, that
  calls a path of what it is given (`(h) => h()`, `(r) => r.go()`), or gives
  that path to a caller of the scope around it. What a call hands on, no
  argument may hold as io where a caller it reaches calls it: (1) a callee
  no form says the inside of (`pick(cs)(inc)`, `cs.at(0)(inc)`,
  `col.render(row)` with `col` a row of a mapped list) calls what the
  callers it holds call, of the call's arguments; (2) a fn, or a closure the
  module writes, that calls a path of an argument at which that argument
  holds a caller (`all([(h) => h()], inc)`, `all({ run: … }, inc)`,
  `all([callIt], inc)`) may hand that caller any part of any argument, and a
  caller it hands on in turn; (3) a parameter nothing binds — a fn's, or a
  closure's that no call beside it gives a value — called with a value that
  holds io by itself (`fn hand(f) => f(inc)`) is refused there: the one
  conservative arm, since what the parameter is given is its caller's to
  say and the io value is not an argument of that call. A closure that calls
  nothing of what it is given is no caller, so table code stays accepted
  (`col.render(row)` with handlers in the rows and `render: (r) => r.label`).
  A signature carries the fact beside the io parts, as a path with `!`
  (where the caller is, `!`, what it calls): `{ 0.render.!.go: calls; … }`
  (09 MO-9b). JavaScript's, a prop's and a context's values are their
  declaration's, as before. S-check-10.
  **R-io-3f** *A source holds what it is given (2026-11-27).* Only its own
  block writes a source (W-5), so the module shows every value it is given:
  its initializer, each `:=` and `guess` (a function is applied, W-6: what
  it answers of the value it is given; a path writes that path), what a
  draft's body writes into it, and what the module's calls of an action
  give the parameter a write names. Both facts of each are the source's, and
  a call of it, of a part of it or of a row of it in reactive scope is
  refused as a call of the value would be (`source h := inc`, `x = h()`;
  `source hs := [inc]`, `{for f in hs { … f() … }}`). An exported source's
  signature carries them (`export source h: io := …`). A source given a
  value the module's text does not make is its declaration's. S-check-10.
  *An action a value carries (2026-11-24).* What a name, a field, an item
  or a fn's result holds is followed through the literals that say it: an
  action handed back by a fn (`{ n: n, set: set }`, `[n, set]`, `set`), of
  this module or another (`set: io` in the signature, 09 MO-9b, MO-13i), is one
  where it is called (`ACTION_CALLED_IN_OWNED_SCOPE`). What no literal says
  (a parameter, a source) is not followed.
- **R-io-4 (The boundary).** Every JS import is `io`. `import pure { f }
  from …` is the one assertion that lowers taint, and it is unchecked for
  JS (checked when the imported module is `.rx`, where it must agree with
  the inferred row: `IMPORT_ROW_MISMATCH`, 09 MO-4). `pure` means safe to call from reactive scope: no
  writes to reactive state, and safe to re-ask — a data loader returning a
  promise is `pure` in this sense, and is the normal input of an `await`
  equation (R-1). *(2026-12-02, re-check 13's C3: with R-io-5 and R-io-6 the word that is true of a loader is
  `reads` — it writes nothing, and its answer is the world's, not its arguments' — and an awaited call is asked once,
  so `export reads fn load(…)` is accepted where `team = await load(id)` is written; the message for an io loader
  awaited offers it, where it offered `pure` alone. `pure` over a loader stays accepted, as a claim: rx-verify never
  compares promises, and the audit never asks a promise again.)* There is no `io` keyword: dirty is the default and is
  inferred; `pure` is the only word, and it points one way. (Ruled
  2026-10-22.) *Two properties (2026-12-01, 09 MO-15f).* `pure` is two
  things at once, and rx needs them in different places: **quiet** — the
  call writes nothing that was there before it, uses no capability that
  acts on the world — and **determined** — its answer depends only on its
  arguments and on state nothing writes after the modules load. A loader is
  quiet; its answer is the world's, asked again by `refresh`. `reads`
  (R-io-5) says quiet alone.
- **R-io-5 (Asked once) — ruled 2026-12-01, 09 MO-15f.** A call made once
  needs only quiet: its answer is not kept while what it read changes,
  because nothing computes it again. The places a call is made once:
  - an equation of a module's top level that never changes (E-10's
    constant equation: it awaits nothing, reads no context and no source,
    and reads only imports, components, error classes and such equations),
    computed once where the app is made (MO-1b: on the server, once a
    request);
  - a source's first value, `source x := f()` (E-4: a snapshot);
  - an awaited call, `x = await f(id)` (asked again when what it is given
    changes, or by `refresh`: a loader's answer is the world's);
  - imperative scope: a handler, an action, an effect's apply block;
  - *(2026-12-02, re-check 14's F4)* a loader's call — a `reads` row whose
    result is a promise — that an expression closure given to JavaScript
    answers (its body, or an arm of `?:`, `??`, `||`, `&&` in it), as an
    argument or a field of a record argument: TanStack's `queryFn: () =>
    fetchTodo(id)`. The promise is the library's, which asks the closure
    again when it decides (a key that changes, `invalidateQueries`, a
    refetch), as `refresh` asks an awaited equation: what is true of the
    loader is `reads`, and the message for one refused elsewhere never
    offers `pure` (R-io-6: its answer is the world's). Not a closure given
    to a `.rx` fn, nor a `reads` call that answers no promise (one a library
    may keep from a computation, as an equation would). *(2026-12-04, round G,
    re-check 17's C3)* An `import reads` of what no row declares (a module of
    the app's own with no `.d.rx`) is read as a loader there: what it answers
    is not known, the word is the author's, and the only other word the
    message offered was `pure`, false of a fetch. A row that says what it
    answers decides as above.
  A `server fn` whose body calls only `reads` rows, `pure` ones and server
  fns that only read is itself a loader that only reads (*2026-12-02,
  re-check 14's F6*; SF-1b: a server fn is io only where its body calls
  io): accepted awaited (`list = await listEntries()`), refused where its
  answer is kept, as a `reads` row is, with what its body calls named; one
  whose body calls io is refused as before, with the word that would say
  the call only reads printed where its row is (`export reads fn entries`,
  in ./db.d.rx), never `pure`.
  A JS fn whose row says `export reads fn f(…)` (or that `import reads
  { f } from "m"` names, or a method of such an import) writes nothing and
  reads what may change — the clock, the host's locale or zone, a stored
  value, configuration another export writes. It is accepted in those
  places, and refused in an equation that may compute again, in a view, in
  an effect's inputs and in a `fn` (`IO_IN_REACTIVE`, `IO_IN_FN`, R-io-5),
  with why it is not `pure` and what would fix it: ask it once (`source x
  := f(…)`, written again from a handler where it should change), or, where
  what it reads cannot change for what the program gives it, say `pure`
  where the declaration is written. A call inside a closure made in one of
  those places is not made there (the closure may be called later). An io
  call in one of those places is told that `import reads` would do. `reads`
  is said of JavaScript; an `.rx` module's signature says what each export
  does. On the server a call made once is made once a request, and again
  in the browser: what it reads may differ between them (a stored value
  the server cannot read). That is SV-7c's question, asked of `reads` rows
  by rx-verify as of `pure` ones. *The clock itself (2026-12-02, the cold
  start's U3):* the built-ins that read the clock or chance and write
  nothing — `new Date()`, `Date()`, `Date.now()`, `Math.random()` — are
  what a `reads` call is, and are accepted in the same places (`source
  today := new Date()`, a top-level `startedAt = new Date()`), and refused
  in the others with the same reason, saying where they are honest; the
  console and the schedulers (`setTimeout`, …) act on the world, and stay
  io everywhere outside imperative scope.
- **R-io-6 (What `pure` is determined by) — taken 2026-12-02, re-check
  12's C3 and the cold start's U2.** R-io-4's "state nothing writes after
  the modules load" is said of what the program can see: a call that reads
  only its arguments, the host's locale and time zone, and configuration
  set where the program starts (a module's top level, or a JavaScript
  module of its own imported for its effect) is determined, and `pure` of it
  is true — date-fns' `format`, `Intl`'s formatters with the default locale,
  `marked.parse` after `marked.use(…)` at startup, valibot's builders. The
  host's locale and zone change only by the user's system settings, which
  a page does not follow (a reload does); configuration the program changes
  later (a language switch, `setDefaultOptions` from a handler) is no such
  state, and is given as an argument instead (`format(d, "PP", { locale
  })`, with `locale` a source), which makes the call determined by its
  arguments. What changes by itself — the clock, chance, a stored value
  another tab writes — is never `pure`: `reads`, made once (R-io-5). The
  development build tells a configuration changed after an answer was kept
  (09 MO-15d: the answer asked again differs). The messages that offer
  `pure` say this condition where they offer it. No word is added: the
  rule says when the existing word is true. A weaker word for "pure given
  configuration" was weighed and not taken: it would have said what `pure`
  read so says, and been given the same check.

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
    click throws. The regions are those of the tree that renders
    the element (2026-11-24): a component's own content that reads `x`
    is inside the regions it is applied in, at every place the module
    applies it. (Found by the desk9 reference's fuzz seed 11, eval/results/desk9-reference-2026-11-13:
    `add-label` sat in a region of its own reading only `pending? shown`.)
  **Over a declared JS result** (2026-11-29). A field of a JS result its
  declaration says waits or fails where it is read (09 MO-10m), and a `ref`
  part that does (MO-10l), is held to the same in a handler: `todos.data`
  read as a snapshot is handled (a `try` or `catch` for the failure) or
  covered — the element's `disabled` reads the field, or the element sits
  in a `loading` / `errored` region whose content reads it, in the
  component or above every place the component is applied. A field the
  declaration does not mark is a value. (The second review's N8: accepted
  by both checkers until then. `ref/overlay.cases.json`.)
  **R-8a** *What such a read does (ruled 2026-11-27; X15).* The check
  above is static (`UNGUARDED_SNAPSHOT`, both checkers since 2026-11-29; the
  crate's alone until then), and a scenario's handler row runs whatever is
  covered — it clicks where no user could. So a run can reach the read. A run's read of a
  value that has never had one fails there, as `latest` of it does (R-12;
  Solid's rule: a node with no committed value has nothing to serve): the
  statement throws, what the run wrote before it stands, what follows does
  not run, and a `try` in the handler takes it (`n := 1; got := A + "!"`
  writes `n` and not `got`). `pending? x` is a verdict and reads no value.
  (The interpreter dropped the whole run, earlier writes too; compiled code
  handed Solid's pending mark on, and `got` read `#pending!` on the
  screen.) S-await-3.

  **Through components** [taken by default 2026-11-25]. A callback prop
  (`<Column onMove={(c, i) => { … }} />`) is a handler: it runs on the
  child's click. It is covered where it is written, as above, or when the
  element hands the component the value by another prop that the component
  reads in an `errored` region's content (or, for the absent half, a
  `loading` region's, or a `disabled`), since that region goes when the
  value fails. A handler inside a component that reads `props.f` is covered
  when, at every site, the value bound to `f` is covered there, or the
  component's region around the element (or the element's `disabled`) reads
  a prop that site binds to the same value. A value that takes its failure
  from another (`n = rows.length`) is covered wherever that one is. A
  `disabled` or region read covers only if it is made: the right of `&&`,
  `||`, `??` and the arms of `?:` count where the site's props decide them
  (`props.col == "done" && props.full` reads `props.full` only at a site
  that passes `col="done"`). A
  component from another module is trusted to show what it is handed.
  (Found by the r17 board apps 1 and 6, eval/results/rerun-2026-11-23: a
  column's `onMove` written in the board read the other columns' lists, and
  a lane's handler read `props.lens`, a memo over all three; with a column
  failed, the click threw the failure out of the page.)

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
  then fail). Checked by both checkers (`UNGUARDED_SNAPSHOT`; `ref/` since
  2026-11-29, `ref/anchors/cases.json` holds this program's shape).

## R-lane — display-ahead

- **R-9 (Probes).** `latest x` and `pending? x` are the two probes. `latest x`
  reads the in-flight value of `x` if there is one, else the committed value.
  `pending? x` is `true` iff `x`'s value is not the final answer to a new
  question (F-9); on a first load, both probes do what a read of `x` does —
  there is no verdict until there is an answer. A failure is an answer
  (H-12): a first load that fails ends the first load, and `pending? x` is
  then `false` (found by S-ai2-search).
- **R-10 (Lane row).** A probe is itself a dependency on `x` (a lane one):
  the probing reader re-evaluates when `x` changes. The result of a probe of `x` carries row `lane(x)`. The
  row flows through equations like `pending`: `y = latest x * 2` has
  `lane(x)`; an expression over probes of two sources has both lanes. It
  stops at readers: a reader of a lane-typed value renders in that lane (for
  the probe-derived part of what it reads; its plain reads are R-11's). This
  is Solid F-6 ("a display-ahead read is a world of its own") as a type; what
  it means for the screen is 05.
- **R-11 (Probes never hold; posture is the pass's).** A probe never holds
  the instant it reads ahead of (F-6). A pass *reads ahead* when it probes
  (`latest`, `pending?`) anywhere in it, when it reads an equation whose
  last pass read ahead, or when its own last pass did (one pass: the
  carry-over). A pass that reads ahead reads every held value it reads
  plainly as the screen shows it, and joins no hold (H-3): `[pending? x, x]`
  is `[true, committed]` while `x`'s change is held, in either order, in a
  view reader and in an equation alike, the two atomic because they are one
  pass (D-23, V-1; S-solid-27), and so is `[pending? x, k]` with `k` held
  beside it (S-solid-27's second equation variant, S-posture-1; an `on`
  expression likewise re-arms now, H-6, S-solid-49). A pass that does not
  read ahead and reads a held value plainly is the hold's work. Posture
  depends on history: an equation that probed on its last pass and probes
  nothing now still reads ahead, and the pass after that does not
  (S-solid-50 and its variant). It is not inherited from what created the
  pass. This is Solid's rule as Solid runs it (D-25, its pass-wide posture
  and carry-over; DV-21, closed 2026-11-27). Where two reads should keep
  their own postures, they are computations kept apart up to the screen —
  an equation that reads the probe makes its readers read ahead too
  (advice `PROBE_BESIDE_HELD_READ`, 99).
- **R-11a (An attribute is a reader; one that reads ahead is one in the
  compiled code too, 2026-11-27).** Each attribute of markup is a reader of
  its own (V-1): `class={sel == it ? "on" : "off"}` beside
  `disabled={pending? detail}` reads `sel` plainly, and a new selection
  shows at once. Solid's JSX compiler computes the changing attributes of
  one template in one render effect, so in compiled code a probe among them
  would make the pass of all of them read ahead (R-11). The emitters
  therefore give an attribute that reads ahead — its expression probes
  outside a closure and `peek`, or reads an equation or a source with a
  question whose expression does, or calls a fn whose body does — a render
  effect of its own: `__rt.own(ref, [name, () => value]…)` as the element's
  `ref`, whose effects are made while the element is built (the ref itself is
  an effect's callback in Solid, where no primitive may be made) and set the
  attribute as a spread sets it; the attribute where it was written is
  `__rt.served(() => value)`, the value on the server and nothing in the
  browser, so the served page carries it and hydration keeps it. A handler
  and a spread are not split (a spread is already an effect of its own). The
  test counts more than Solid would (a read of an equation that probed only
  in a branch not taken); more costs one effect, less would be wrong. Not
  covered: a prop that probes, read by a child's attribute beside another
  — the child cannot see it (advice is the remedy there; see DECISION.md).
  S-posture-3.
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
    re-decides when the failure it shows changes class (S-fail-1 instant 6),
    after a pending answer as well (S-fail-10; Solid keeps it, 05 DV-31).
  - **R-f-4a (A typed boundary a catch-all takes whole) — 2026-11-28.**
    `errored fallback(e: A) { … } { errored fallback { <p>failed</p> } { … } }`:
    the catch-all inside takes every failure of the content first, and a
    fallback that cannot fail sends nothing on, so the typed fallback can
    never show — `DEAD_TYPED_BOUNDARY` (bin S). The form is narrow on
    purpose: the typed boundary declares nothing, and its content is only
    catch-alls (`fallback` or `fallback(e)`) whose fallbacks are text,
    literals and plain elements with literal attributes, besides markup of
    that kind and plain elements with literal attributes around them. A
    fallback is outside its own boundary: one that reads a value or
    renders a component can fail into the typed boundary, which then shows
    (S-fail-11's program), so it is not judged; nor is content that can
    fail beside the catch-all. `fallback(e: Panic)` is not judged (R-f-10).
    The fix is the typed boundary inside the catch-all.
    (solidjs/reactivescript#98, 4fa970ad and caa132d4, which narrowed it to
    static fallbacks; S-fail-11.)
  - `await e catch (x: A | B) => alt`, at the `await` only: when the
    promise rejects with `A` or `B` the answer is `alt`, with `x` the error;
    other failures and pending pass through untouched. `catch (x) => alt`
    discharges every class. It binds looser than every operator, `?:`
    included. A matching rejection is an answer, so it never becomes an
    errored value: `user = await fetchUser(id) catch (e: NotFound) => null`
    lands `null`. In imperative scope it follows a statement-level `await`
    (AC-1); `try`/`catch` (AC-7) takes any other failure there, a snapshot
    read's included (R-f-7).
    **R-f-4a** *The answer is an expression of its reader (ruled 2026-11-27).*
    `alt` is reactive scope like the rest of the expression it is written in:
    it reads its sources where the `await` is read, not inside the `await`.
    `{await load(s) catch (e) => "none" + t}` shows `none5` after `t := 5`,
    in the result form (`x = await … catch …`) and anywhere else. The `await`
    is settled where it is awaited, to its answer or to the failure it
    caught — a failure of computing its operand too —, and the reader computes
    the catch's answer from that; so nothing is read after an `await` (Solid's
    `UNTRACKED_READ_AFTER_AWAIT`), and no boundary stands between the reader
    and what it reads (05 H-4: the reader of a catch's answer holds as the
    reader of any answer does). S-fail-9. Wherever the checker takes it —
    a source with a question (`source x = await f() catch …`), an arm of an
    equation (`c ? 0 : (await f() catch …)`), an equation a guess sits over,
    a keyed or deferred one — it is lowered so: only a plain equation's own
    result has a form in place (an inner memo, the flight, read through a
    boundary; `refresh` re-asks the inner memo, AC-4); every other is hoisted
    and settled (2026-11-27: the build had refused them with a compiler's
    message, after the checker and the editor took them; S-catch-lowered).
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
  *What the message prints (2026-12-04, round G, re-check 17's c04).* Where
  the reader is a hole (`{book.title}`), the boundary around the hole, from
  its text (round E). Where it is an `if`'s condition or an attribute, the
  boundary around what holds it — the `{if …}` with its whole chain (an
  `else if`'s condition is the chain's), or the element — from its text: on
  one line the whole replacement, over several what to write before its
  first line and after its last (with their lines). It printed `errored
  fallback(e) { … } { … }` "around the reader", which no paste followed.
- **R-f-6 (Actions catch).** An action's body may not let a failure out: a
  class it can fail with that no enclosing `catch` in the body discharges
  is `UNCAUGHT_ACTION_FAILURE` (bin S). The handler that launched the action
  does not await it, so nothing after the body could (ruled 2026-10-23).
  `catch (e: A | B)` discharges `A` and `B` — at run time other classes are
  rethrown; `catch (e)` or a bare `catch` discharges every class; `finally`
  discharges nothing; a nested `action` is its own. Awaiting an action fails
  with nothing: it cannot fail. An action reading `props.x` is checked at
  each application against that argument, with no boundary to help.
  DV-2 (a body ended by an exception commits its held writes, reverts its
  guesses) now applies to panics only (S-action-1). Plain handlers and
  apply blocks are not checked: a throw there is ordinary JS (H-12).
  *A failure a caller is to show (2026-12-01, the sixth review's a08) —
  kept, and said.* `action signIn(u, p) { user := await login(u, p) }`,
  awaited by a caller in a `try` to show the error, is refused: correct in
  plain Solid, where an async function's rejection reaches the awaiting
  caller, but an awaited action fails with nothing here, by this rule (a
  handler that launches it does not await it). The message now gives the
  two spellings that work: the step that can fail in the caller's own
  `try`, the action given what it answered (`try { let v = await load(…);
  signIn(v) } catch (e) { error := e.message }`), or the action catching
  and writing the failure into a source the caller shows.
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
