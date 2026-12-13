# Changelog

## Unreleased

**A row kept by itself stays as it was; a writer reached through a record's field is refused; messages that print the
edit** (round G, re-check 17)

- **Fixed (wrong at run time, compiled only): a keyed row written into another source by itself or inside a record.**
  `selected := todos[0]`, `snap := { row: todos[0] }` and `lastRow := t` in a source whose first value is `null` kept the
  row the next whole write changed: every holder followed the edit, and a revert put back nothing, in both builds (the
  interpreter was right). Such a source now holds what it is written, in every runtime (06 ST-4a).
- **New advice, `KEPT_ROW`:** where a source keeps a row by itself and the keyed list is written whole, the selection
  no longer follows the edit; the advice prints the edit that keeps the key (`source selectedId: T["id"] | null :=
  null`, `selected = todos.find((r) => r.id == selectedId) ?? null`, `selectedId := t.id`).
- **Refused now (it showed the older answer): a writer reached through a record's field** in a `.then` or a library's
  `handler` callback — `p.put(r)` of a context's value, `{ put } = use panel`, `props.api.put(r)`, the component's own
  `api.put(r)`, `later(v, ms, p.put)` (06 AC-1n). The awaited form is printed, as for a prop's function.
- **Accepted now:** `import reads { f }` of a module with no `.d.rx`, called by a closure given to a library
  (TanStack's `queryFn: (ctx) => fetchPhotos(ctx.pageParam)`): the only other word offered was `pure`, false of a fetch.
- **Messages that print the edit:** a closure's pattern parameter (`({ pageParam }) => …` prints `(ctx) =>
  fetchPhotos(ctx.pageParam)`); UNHANDLED_FAILURE read by an `if` or an attribute (the `{if …}` or the element
  wrapped); TWO_ASYNC_WRITERS where no one action is printed (each write functional, `failure := _ => e.message`);
  `<tr>` in `<table>` (the `<tbody>`); AWAIT_THEN_CALL for a prop's or a context's function (its steps as an action).
- **Development console:** Solid's `IMMUTABLE_UPDATE_IN_STORE` no longer fires on the runtime's own deliberate writes
  (a held row left as it was, a path written whole), whose advice W-1a forbids following.
- **Docs:** the README's tsconfig targets ES2023 (the guide uses `toSorted`); libraries.md says a server fn's undeclared
  failure reaches the browser as `Internal Server Error`; a per-keystroke history keeps its input's focus with a history
  of copies.

**A keyed list's history stays as it was; a callback's write through a call is refused** (round F, re-check 16)

- **Fixed (wrong at run time): undo, redo and a saved copy of a keyed list.** `source todos: T[] key id` with
  `past := p => [...p, todos]; todos := todos.map(…)` kept the rows themselves, and the keyed write changed them where
  they were: the history showed the list as it is now, in both builds. A row that something else holds is now left as
  it was, and the list takes the written row (06 ST-4a). *What changes for a program that relied on it:* a row kept in
  another source (`selected := row`) no longer follows a later whole write of the list, as it never did for a list with
  no key — read the row by its key (`selected = todos.find((t) => t.id == selectedId)`), or write the field along its
  path. A row that is kept and then changed by a whole write is a new row: its region is made again.
- **Fixed: a guessed source kept in a history** followed every later write. What keeps it keeps its value.
- **Refused now (it showed the older answer): a callback that writes through a call** — `.then(done)` with a closure
  that writes, `.then(r => set(r))`, `.then(r => props.onDone(r))`, a prop's function handed to a library's `handler`
  parameter, and any of these in a handler written with no braces. `LATE_CALLBACK_WRITE` prints the awaited form where
  it is accepted: in the handler, or as a declared action with a name of its own.
- **Accepted now:** `as T` (and `as const`) after a list, a record or a literal written out, in any scope: `{for col in
  ["todo", "doing", "done"] as Col[] {`.
- **Messages:** a `.finally`'s steps are kept in the printed `try … finally`, with `onFlush` for a flag set before the
  chain; AWAIT_THEN_CALL gives each printed action a name of its own; TWO_ASYNC_WRITERS prints the one action for an action
  and a handler; ALIASED_STATE reads a list kept through an action's argument.
- **New advice, `PENDING_NEVER`:** `pending? x` of a source that only an action's write after its `await` changes, with
  no `affects x`, is never true; the advice names the statement to write.
- **`rx-declare ./src/api.js --out ./src/api.d.rx`** run from the project's root names the module as the draft's own
  file reaches it (it wrote `import("./src/api.js")`, which rx-tsc could not find).

**A library's words are the app's: no library's declaration is shipped** (round D2, the declarations review's stages 0–2)

- **Removed:** `@rx-types/solidjs__router`, `@rx-types/tanstack__solid-query` and `@rx-types/solid-i18next` (the
  folders under `declarations/`, `shared.mjs`, `shared-not-held.json`). One of their words was false:
  `uses(queryClient)` on `useQuery`, whose second argument is a client — `useQuery(opts, () => client)` reads no
  provider, and was refused (`CONTEXT_NOT_FOUND`). It is accepted now. Solid's own, `@rx-types/solid-js`, stays.
- **A draft declares each context the package makes with no default** (`export context router`, `export context
  queryClient`: named after the export, `Context` left off), with no word on any row (draft format 27). A project's
  `extend fn useParams uses(router)`, and a router module's `export context router from "@solidjs/router"`, name it with
  no other declaration.
- **What you write instead, printed where it is needed:** a callback the library calls later (`extend fn
  useMutation(options: { onSuccess: handler })`), a class whose instance lives with the component (`extend class
  QueryClient instantiates`), and now a router that renders each route record's `children` inside its `component`
  (`extend fn createRouter nests(children in component)`, printed by `UNHANDLED_FAILURE` on a page whose layout holds
  the failure), each with the file to paste it into, `rx-types/<package>.d.rx`. `NOT_EXPORTED` for a context prints the
  line and the file. With no word, a router or query hook outside its provider compiles (Solid's development build stops
  it); with `uses`/`provides` in `rx-types/`, it is `CONTEXT_NOT_FOUND` (guide/libraries.md has the rows most apps write).

**A smaller runtime in every bundle** (the runtime study's steps 0–2)

- **Compiled modules import the runtime's helpers by name** (11 CP-4b): a bundler keeps what a program uses. A counter is
  18.8 KB gzip (was 54.6; plain Solid 11.7), 1,000 rows 30.1 (56.6), a search with an action and a guess 47.5 (58.0), a
  page over server fns 43.6 (69.8); `bench/size.mjs` holds the four. Behaviour is unchanged.
- **A package compiled by an older version is refused where an app instantiates it**, saying to build it again: its
  modules called the runtime through what they were handed, which no runtime hands out now. Rebuild `.rx` packages
  (`rx-lib`). A JavaScript host's own factory given to `library()` is taken as before.

**Correct code refused, and fixes that did not paste** (re-check 13's C2 and C3, round C2)

- **New words, held by rx-verify:** `@rx-types/tanstack__solid-query`'s `QueryClient` is `instantiates`: `client = new
  QueryClient()` where the component is made, or at the module's top level, is accepted with no word of yours (it was
  `IO_IN_REACTIVE`). `useQuery`'s `data` is `pending fails(Error)`: a query's data read with no `errored` region above
  it is refused, and with no `loading` region in a client-only build (it was accepted; rx-tsc said it was not checked).
  Written inline in a prop, `client={new QueryClient()}` is now `INSTANTIATION_NOT_BOUND`, as every instantiating call
  is, with the binding printed.
- **rx-verify:** holds a constructor's `instantiates` by running it (two calls, two instances of their own, nothing written
  outside them), and its `failing` mutation no longer reads the part it replaces (a getter that throws, as a query's
  `data` does, threw in the mutant too, and `fails` was "not evidence"). A shared declaration may say words over its own
  draft with `extend` rows above `//@ drafted below`. rx-tsc counts a held `instantiates` as verified.
- **Messages that paste:** `ASSIGNMENT` on an element or a field of a local (`a[i - 1] = a[i]` in an updater) prints the
  new list, `let a2 = a.with(i - 1, a[i])` (it printed `:=`, which is `WRITE_TO_NON_SOURCE` there); `UNBOUND` on a
  built-in given as a value (`setInterval`) prints the module of the app's that exports it; `CALL_AT_TOP` on a primitive
  called as a statement prints the binding, `timer = createTimer(…)`; `IO_IN_REACTIVE` on an io loader awaited in an
  equation offers `reads` (`export reads fn fetchTeam`), which is true of a loader, where it offered `pure` alone; the
  R-io-5 refusal of a `reads` class writes `new C(…)`, no `await`, and names `instantiates`. rx-tsc says what to write
  beside TypeScript's TS2345 where Solid's accessor `() => e` is given to a `ref` parameter (write `e`).
- **Fixed:** rx-tsc and the editor placed an `ASSIGNMENT` at a correct `:=` before the wrong statement (35:36 where rxc
  said 35:147). `rxc check` and `ref/check.ts` read the project as rx-tsc does — the tsconfig's
  `reactivescript.spa`, else a vite.config that builds for the client alone — and say what `vite build` refuses without
  `--spa` (`--no-spa` says not). In development, a method of a `pure`-imported object called in a view (`{marked.parse(
  text)}` after `marked.use(…)`) is asked again by the MO-15d audit and told when it goes stale.
- **Docs:** `guide/libraries.md` no longer says `reads` is true of `new QueryClient()` (refused where it is bound):
  `instantiates`, which the shared declaration says; a loader you await is `reads`. README: a query's `data` is checked
  with the shared declaration alone.

**Re-check 13, round C1: the run that started last writes, one rule** (06 AC-1l, AC-1h; 05 DV-32)

- **Changed (semantics):** when a later run of the same action — declared, or a handler that awaits (AC-1b) — has
  started, what an older run writes after its `await` is dropped, whatever it writes and however: its answer, a
  constant (a cleared box, "no results"), a `catch` value, the answer through a fn, a helper action, a closure, or a
  path such as `state.results`. Round A dropped only a write of the run's own answer to a whole source, and re-check 13
  found six spellings it missed (a handler, a constant, a `catch` value, a fn, a helper action, a path), each showing
  the older query's answer in both builds with nothing said. Still landing from every run: functional writes
  (`n := v => v + 1`, `xs := v => [...v, r]`), a path the run's own values choose (`done[id] := …`), a guess, and any
  write before the run's first `await`. A write that reads another source (`last := tag + r`) is now dropped like any
  other (round A let it land in the order the runs ended).
- **Refused:** a plain write after an `await` computed from its own source read there (`likes := likes + 1`,
  `saved := [...saved, r]`) is `STALE_NEXT_READ` in both checkers: two runs out at once each read the same committed
  value, so three quick clicks counted one (and plain Solid does the same). The message prints the functional write
  from your own text (`likes := v => v + 1`), which counts three. `scenarios/S-action-1` held the shape and is
  written functionally now.
- **Lowering:** every source's writer judges its writes by the run that makes them (`ref/compile/answers.ts`); a
  handler that is an action lowers to `__rt.inferred((e) => function* () { … })`; a path write in an action whose keys
  are written out passes `true`. `__rt.over` stays for an effect's callbacks only.
- **Tests:** `compiler/test/races.mjs` 18 → 70 checks (the re-check 13 shapes in both builds, the landing twins, the
  refusals with their printed fix pasted and run; `RACES_TOOLS=c373472e` fails 27), `S-action-8` (interpreter,
  compiled; the oracle's plain Solid recorded as DV-32 rows), a guide `before`/`after` pair under `STALE_NEXT_READ`
  pasted by `compiler/test/pasted.mjs`.

**Install from a checkout; a production bundle without the development checks; the router's layouts and TanStack
Query's mutation callbacks in the shared declarations** (re-check 12, the cold start)

- **New:** `node scripts/pack-local.mjs` builds the compiler, the runtime and the language server from a checkout and
  packs them, with the shared declarations, into `.out/local/`. The compiler's tarball carries this machine's native
  binary (a plain `npm pack` of `compiler/` has none). README's *Install* now starts there and says that npm's 0.3.1
  packages are behind the repository; nothing is published. The review scorecard moved from README to `STATUS.md`.
- **Changed:** `@reactivescript/runtime`'s browser build is two files: `dist/web.dev.js` for the `development`
  condition and `dist/web.js` for production, with every development-only part (the words' checks, `FALSE_WORD` and
  the re-ask audit; the lending guard; `EFFECT_LOOP`'s values; hot replacement) left out. Production behaviour is the
  same: Solid's production build has no `DEV` either way. A counter's bundle 60.3 → 55.3 KB gzip, the kanban board
  63.4 → 58.3 KB, the cold start's three apps 84.4 → 79.3, 69.8 → 64.7, 76.6 → 71.5 KB; `web.js` 80.2 → 50.1 KB.
  `EFFECT_LOOP`'s production form (the inputs named, no values) stays in production. The runtime still pulls in most
  of `@solidjs/signals` (spec/archive/known-limits-2026-11-29.md, *round B*).
- **New words, held by rx-verify:** `@rx-types/solidjs__router`'s `createRouter` `nests(children in component)`: a
  page under a layout route that wraps `{props.children}` in `errored`/`loading` is covered by those regions (it was
  refused: re-check 12's C2-1). `@rx-types/tanstack__solid-query`'s `useMutation` `uses(queryClient)` and `handler` on
  `onSuccess`, `onError` and `onSettled`: the callbacks take a closure that writes with no word of yours, and a
  `useMutation` outside `QueryClientProvider` is `CONTEXT_NOT_FOUND` (it was accepted, and `mutate` did nothing).
- **Messages:** `VIEW_FN_MISPLACED` on a view lambda given to a component a JS factory made (`<Router>{view (p) { … }}
  </Router>`) names the factory and what to write (a layout route). The `PARSE` of `import * as v` imports a name the
  module declares too under another (`email as vEmail`), so the import it prints pastes. `WRITE_TO_NON_SOURCE` on an
  imported source says it is no source here. `rx-declare --why` no longer points at a crate's file.
- **Docs:** `guide/libraries.md` opens with *Which word do I write?* (a table by what the call does, and what to do
  when you can't tell); `guide/async.md` opens with the submit-with-pending-and-error form; `guide/reference.md` says
  why a keyed layer over a query resets a local reorder, and the shape that keeps it; `guide/language.md` says a
  namespace import of JavaScript is refused; README no longer promises a note for a query's `data` read with no
  regions.
**Re-check 12 and the cold start: answers in order, writes that never show, honest words** (06 AC-1l, AC-1c, AC-1d;
04 R-io-5, R-io-6; 02 W-1a, C-3a; 09 MO-6d, MO-10i, MO-15a–c; 08 CN-3d)

- **Changed (semantics):** an answer is written by the run that asked last (AC-1l, DV-32). Two runs of one action out
  at once (a search per keystroke), or two runs of an effect's apply each handing a callback out: a write of a whole
  source whose value is the run's own (what it awaited, its parameters, locals made from them) lands only if no later
  run has written that source with its own value. A write that reads anything else lands as before (`n := n + 1`,
  `xs := [...xs, r]`). Before this, both builds showed the older query's answer, with nothing said.
- **New advice:** `UNSEEN_WRITE`, a declared action's write before an `await` that it writes again on every way to its
  end (a `submitting` flag reset in `finally`): never shown. `ALIASED_STATE`, a source's list or record kept by itself in
  another source and written along a path below it (an undo stack). `EFFECT_RELAY_TEAR` now also through an action of
  the effect's block.
- **Fixed:** STALE_OWN_READ tells computed keys apart where it can (a parameter plus a number, `i + 1`, or plus a
  parameter whose type has no 0, `by: -1 | 1`), and says so where it cannot.
- **Fixed:** the clock and chance (`new Date()`, `Date.now()`, `Math.random()`) are accepted where a `reads` call is,
  made once (`source today := new Date()`); refused in a view, as before.
- **Docs and messages:** `pure` is true of a call determined by its arguments, the host's locale and zone and
  configuration set where the program starts (R-io-6): `import pure { format } from "date-fns"` is honest where the
  program never reconfigures date-fns later. The messages that offer `pure` say so; the once-position hint says when
  `reads` is true and that a configuring call (`i18next.init`) belongs in a JavaScript module imported for its effect.
- **Fixed (development):** a `draft` the fn keeps and changes later, a `pure` fn that changes what its `ref` parameter
  reads, and a lent copy a JS fn changes after the call are told (`FALSE_WORD [MO-10i]`, `[MO-15a]`, and the lend
  guard's "kept what it was given"). Production is unchanged.
- **Fixed (rx-tsc, editor):** a project whose vite.config builds for the client alone is checked as that build is
  (`ASYNC_OUTSIDE_LOADING_BOUNDARY`); a default import's `import pure`/`import reads` is counted; a shared declaration
  whose package makes state that waits gets the note the README promises.
- **Tests:** `compiler/test/races.mjs` (AC-1l, both builds), `compiler/test/told.mjs` (both checkers and rx-tsc over the
  reviews' shapes, with their fixes), words-dev +3, S-action-7.

**The re-ask audit lets go of an unmounted part at once** (09 MO-15d)

- **Fixed:** in a development build, the re-ask audit (370e6003) held each equation and call resting on a claimed
  `pure` — its fn, its arguments, the copy of its answer, and through them the part that made it — until its next pass
  (50 ms to 1 s later). A part unmounted between passes stayed alive with all it made. Each entry is now let go by its
  computation's `onCleanup`, when it computes again or is disposed, and when nothing rests on a claim the audit's timer
  is cleared and its window listeners are removed. Words-dev is unchanged (7 stale programs told, the twins silent).
- **Fixed (CI):** `compiler/test/leaks.mjs` passed locally and failed on GitHub (the development build, 3 to 6 parts
  kept, against 2 allowed): a pass ran during the local collections, which waited 30 ms between them, but not on the
  slower runner. Its pages now never fire a timer of 50 ms or more, and the collections run with no wait between them,
  so nothing waits for a timer to be let go. With the old runtime it fails on every machine.

**The Vite suite installs Solid's plugin once; the `pure` track is closed**

- **Fixed (CI):** `t-vite` runs `node compiler/test/vite.mjs --install` before its three shards. The flag installs
  Solid's Vite plugin, TanStack Router's plugin and the packed packages into `compiler/test/.out`, then exits. Before
  this, each shard installed the plugin when it loaded, so in a fresh workspace three `npm install`s ran into one prefix
  at once and one shard failed.
- **Docs:** the `pure` work (MO-15a–f) is closed. The 41 `import pure` sites in the review apps stay claimed and are
  watched in development; the full fix (a signal per configuration) is not built. See the README's *Status after
  review* and spec/archive/known-limits-2026-11-29.md.

**`reads`: a call that writes nothing, asked where it is made once** (09 MO-15f, 04 R-io-5;
spec/archive/known-limits-2026-11-29.md)

- **New word: `reads`** (`export reads fn f(…)`, `import reads { f } from "m"`): the call writes nothing that was there
  before it, and reads what may change (the clock, a stored value, the host's locale, configuration). Accepted where a
  call is made once — an equation of the module's top level that never changes, a source's first value, an awaited
  call, a handler — and refused in a view, an equation that may compute again, an effect's inputs and a `fn`
  (`IO_IN_REACTIVE`/`IO_IN_FN`, R-io-5), saying why it is not `pure`, that nothing will ask it again, and what to write
  instead. `reads` stays a name everywhere but before `fn`/`class` in a row and after `import`.
- **New: rx-declare drafts `reads`** where the summaries (`compiler/words/src/own.rs`) prove the call quiet and not
  `pure`, with the reason on the line above the row (`//@ reads: …`). Two quiet rules of their own: state that may
  change is read only where nothing of it is let go, and stepping or testing what the package holds is a write.
- **Changed:** `import pure` over a drafted `reads` row is not believed where the answer would be kept (it is accepted
  where the call is made once); an io call made once is told that `import reads` would do there; `reads` on the import
  of a hand-written io row is `IMPORT_ROW_MISMATCH`. Drafts are written again (draft 26).
- **Checked:** development builds lend a `reads` call what it is given as they do any JS fn, and name the word when it
  changes it; the call is not made twice nor asked again. rx-verify refutes a `reads` row by what a run shows it writes,
  and by SV-7c's two sides; rx-tsc counts `reads` and `import reads` (MO-15b).
- **Not done:** "pure given configuration" (the study's §7.2 third row), which is not sound while a configuring export
  is handed out; `marked.use` and `Decimal.set` write, and stay io.

**The benchmark installs what `words-dev` claims `pure` of** (09 MO-15d)

- **Fixed (CI):** `bench/package.json` installs date-fns 4.1.0, marked 16.4.2, decimal.js 10.6.0 and chess.js 1.4.0,
  the versions `compiler/test/words-dev.mjs` was written against: a fresh workspace's `scripts/ci` failed `words-dev`
  until they were linked by hand from the reviews' installs. No other test resolves a package the benchmark lacks.

**`pure` read a second way: summaries of who owns what is written** (09 MO-15e; compiler/words/DESIGN.md, *Summaries*;
spec/archive/known-limits-2026-11-29.md)

- **New: `rx-declare` proves `pure` where the reading of the call stops** (`compiler/words/src/own.rs`). Every function
  of the package's graph is summarised once — what it calls, what it writes and who owns that, what it reads of a
  module's state, what it names of the world — and the proof composed from the export down, the functions the call
  answers proven as calls of their own. Three rules prove what was refused: a method's write of an object the call made
  (an owned receiver, and fields that hold only what the call made), a module's scratch name set before it is read, and
  a module's table filled only as it loads with what is written out there. Over the 283 modules the benchmark drafts: 7 rows newly `pure` (valibot's metadata actions and identity transformations), none lost; the adversarial suites (3,938 cases) and 29 new twins, none proven falsely. Where it refuses, `--why`
  says why with the file and the line (`format: … it calls .getTimezoneOffset(), whose answer is the host's [date-fns/_lib/format/formatters.js:724]`).
- **Found:** the study's 24–33 of the review apps' 43 `import pure` sites are 0 under sound rules — the configuring
  exports (valibot's `setGlobalConfig`, culori's `useMode`) write what those builders read; such a `pure` goes stale.
  The 43 stay claims, each refused with its reason.
- **Changed:** drafts are written again (draft 25); `rx-tsc --rx-words` counts `import pure { x }` as proven where the
  draft writes `pure fn x`.

**Solid hooks are not `pure`: a shared declaration of solid-i18next, and the messages that taught `pure`** (09 MO-15c;
spec/archive/known-limits-2026-11-29.md)

- **New: `@rx-types/solid-i18next`** (`declarations/solid-i18next`): rx-declare's draft, with `instantiates` on
  `useTranslation`, `useLanguage`, `useI18n` held by rx-verify, its record and probe beside it. No context word: the
  package's context defaults to the global i18next instance. `import pure { useTranslation }` is now
  `IMPORT_ROW_MISMATCH`, saying the import goes without `pure`.
- **Changed (messages):** an undeclared module's call bound where the component is made is told its row needs no word
  (`export fn persisted` is io, called once), not `export pure fn`; guide/libraries.md's wrapper rows lose their false
  `pure` (`persisted`, `createAtom`).
- **Fixed (rx-verify):** a package that ships only `.jsx` runs compiled also when the probe imports it first, and in
  rx-verify's own second processes (`instantiates` was "not run").
- **Not shipped:** `@solid-primitives/storage`'s `makePersisted` and `@solid-primitives/history`'s `createUndoHistory`,
  which `.rx` cannot call directly and which show no `instantiates` (declarations/shared-not-held.json).
- The benchmark installs solid-i18next 0.0.8 and i18next 25.10.10.

**A `pure` answer that goes stale is told, in development** (09 MO-15d; spec/archive/known-limits-2026-11-29.md)

- **New: the re-ask audit (`FALSE_WORD [MO-15d]`, development build only).** A `pure` claim (a row's, an `extend`
  row's, or `import pure`) whose answer changes later for the same arguments — date-fns' `format` after
  `setDefaultOptions`, `marked.parse` after `marked.use`, `new Decimal(1).div(3)` after `Decimal.set`, a chess board
  claimed `pure` after `move()` — left the page stale with no sound: MO-15a's check makes the first calls twice at once,
  and sees none of them. The development runtime now asks again, untracked, each live equation that rests on a claimed
  `pure` call (and a claimed call made in a view), after the page has had a turn following a click, a key or an input,
  and once a second; where the answer differs from what it holds it reports `FALSE_WORD [MO-15d]` once on the page's
  `error` event, naming the import, its specifier and the word, and saying it went stale. It proves nothing — it is
  *told when it goes stale* in place of *silent if false*. Not asked again: a promise's answer (a loader), a row that
  also `instantiates`, a drafted row's words, a server row, an equation that reads its own `pre`. A claimed
  constructor's instance is watched through what reads it, so a mutable instance only handlers call (TanStack Pacer's
  `Debouncer`) is not told. `compiler/test/words-dev.mjs`: 7 stale programs told (none on 7ef57a24), 6 true twins
  silent; the r7–r11 apps: one new tell, on the review's deliberately false `import pure { persisted }`, none on a correct
  app. Cost: development about 25–50 ns more a computation of an equation, 45 ns–1.2 µs more where it rests on a claim,
  about 0.6 µs an equation asked again in a pass; production none (`__rt.word` answers the function, `__rt.memo` is
  Solid's `createMemo`).
- **Changed (development messages):** a default import is named as the program names it (`import pure Decimal from
  "decimal.js"` says `Decimal`, not `default`), in MO-15a's messages too; a class whose row says `pure`, or that
  `import pure` names, is bound through `__rt.word` (both emitters), which in production answers the class itself.

**After the review: an effect loop is a named error, not a hung tab; what JavaScript is lent is a copy of its own**
(spec/02 C-3c; 09 MO-10i *Lending, step 1*; 08 CN-3b; 11 CP-4b; spec/archive/known-limits-2026-11-29.md)

- **New: the effect-run breaker, in both builds (`EFFECT_LOOP`).** An effect whose apply changes its own input through
  something C-3 cannot see — a handler prop, the view's own handler behind a `click()` or a `togglePopover()`, another
  module's action, a setter JavaScript made, a query client, a dispatch in a helper, a callback a microtask delivers —
  hung the tab in Solid's production build (and its development build too, where the loop went through a microtask).
  The runtime now counts each effect's runs in a turn of the page: at 1,000 the effect is not applied again in that
  turn, is owed one run in the next, and is stopped if that loops again. It reports `EFFECT_LOOP [C-3c] src/main.rx:5,
  effect (n): …` on the page's `error` event — the module, the line and the inputs, which the compiler now gives the
  runtime (`__rt.effect`'s fourth argument, both emitters). The nine probes of the reviews (known limits R2, R3, R7,
  R11, R12, a false `handler`): before, 9 of 9 hang production; after, 0 hang in either build and each names its
  effect. `createApp({ effectLoopLimit })` sets the count. The checkers are unchanged: the program is still accepted,
  and the loop is still a mistake — a reported one. `compiler/test/loops.mjs` (in `scripts/ci`), `runtime/test.mjs`.
- **Changed: a JS fn is handed a copy of what it is lent** (lending, step 1). It was handed Solid's `deep(store)`,
  which is the store's own objects where nothing was written since: in production a helper's change in place landed
  in the store's data, unseen by the view, and was sent by the next save (known limit R10, now closed, and R5's second
  half with it). Where nothing tracks the call (a handler, an action, an effect's apply) the value is now
  `snapshot(store)` — no subscribing walk — and in every case the callee gets a copy. A handler's lend costs about
  half of what it did (1,000 / 10,000 / 50,000 rows, production Chromium: 0.77 → 0.40, 8.8 → 4.3, 46.8 → 25.1 ms a call); an equation over a JS fn costs about a quarter more
  (0.70 → 0.85, 8.0 → 9.8, 43.0 → 55.7 ms a computation: the copy on top of the walk it needs). A development build's error on such a change is as it was.
  **Behaviour change:** a row a helper answers as it was given, written to a second path (`st.cur :=
  same(st.rows[0])`), is a row of its own, in both builds; it was the store's own row — one object under two paths —
  only where that row had never been written. `compiler/test/lending.mjs`.
- **Known limits:** R2, R3, R7, R11, R12 and R8's remainder now say the named error in place of "the tab hangs", and
  what is still wrong; R10 closed; R5's stale second half corrected; R13 still open, with its production form said.

**Re-check 11, the final round: two cheap fixes, the rest known limits** (spec/06 ST-1; 09 MO-8t;
spec/archive/known-limits-2026-11-29.md)

- **Fixed: a factory's class instance in a source made by its call, written by path** (`source h := makeWidget()`,
  then `h.n := 7`) threw "a path write to an atomic source", at mount in an effect (K-1). The runtime sets the property
  on the object the source holds and counts the source changed; the checkers cannot tell an interface from a record
  alias, so they do not refuse it. `compiler/test/confined.mjs`.
- **Fixed: IO_IN_REACTIVE on a class's static method** (`DateTime.fromISO`, `Decimal.max`) printed `export pure fn
  X.<method>(…)`, which cannot be written (M-1). It prints `import pure { X } from "m"`, and `extend pure class X`
  where the draft rows the class. `compiler/test/pasted.mjs`'s `io/class-static/*`.
- **Recorded as known limits:** K-2, M-2, M-3, M-4, K-3, S-1, and round L's open items L-A1, L-A2, L-B, L-C. README's
  *Status after review* lists them.

**Re-check 10: the classes the fresh apps came from, not the instances** (spec/06 ST-1, AC-1f; 02 W-1a, E-4; 07 §1c, §1d;
09 MO-8l, MO-8t, MO-10g; 99)

- **Fixed: a property of an element or a class instance held in a source** (`video.volume := v`, `canvas.width := w`,
  `bag.n := 7`) was accepted and threw ("a path write to an atomic source"; at mount in an effect). It is
  WRITE_TO_NON_SOURCE, printing the JavaScript helper (its module, `.d.ts`, import and call), or the whole write for a
  record that begins as `null`; STALE_OWN_READ and EFFECT_WRITES_OWN_SOURCE no longer misread it.
- **Fixed: `peek(source)` given to an `instantiates` class or fn where the component is made** was the store itself, and
  the library's later push was dropped in production. It is lent, as every other way is (`compiler/test/lending.mjs`).
- **Fixed: `import d, { X } from "m"` and `f(...xs)`** parse; a spread is lent item by item, and refused where a place
  has a rule (`ARGUMENT_COUNT`).
- **Fixed: IO_IN_REACTIVE and IO_IN_FN on a method's row** print the object's `import pure` and the `extend` rows.
- **Fixed: rx-declare left out `useTranslation` and dayjs's default**: a small-letter type is named by its module, an
  `export =` value is the `default` row, and a draft says why it rows nothing for an export (format 24).
- **Fixed: a component's callback prop** that the row types to answer a value prints `extend component C(props: { onX:
  handler })`.
- **New tests, each a ratchet:** `ref/syntax/run.mjs` (every form of the packages' documented examples read or refused
  with the .rx spelling: 94 bare PARSEs → 0), `bench/drafts-complete.mjs` (every export a row or a reason: 93 → 66),
  corpus.mjs over 8 codes (7,868 trials, 1,011 → 0 failing), lending.mjs (101 checks).

**Re-check 9: a printed fix works over the corpus of declarations, not over cases** (spec/10 SV-7a; 09 MO-8v, MO-8y,
MO-10g; 02 W-1a; 99)

- **Fixed: `x = new C(…)` over a class's row that `instantiates`** is constructed, `new` (both emitters called it as a
  function: the io message's first spelling for a class and the guide's `new ReactiveMap(initial)` threw at mount).
  RG-6's instantiation lends what it gives a JS import and passes a rest parameter every argument.
- **Fixed: printed `extend` rows that did not parse.** An `extend` row takes a rest parameter as the row writes it
  (`(...args: handler)`); a list's items are the parameter's, and the message prints its word (`(source: handler)`, not
  `{ 0: handler }`); for a project's own row it prints where the word goes as the row writes it (`after \`onIdle?:\``),
  with the row's side, and no `pure` for a fn with a `draft` parameter.
- **Fixed: a closure where a handler is taken is imperative scope** whatever its body — `listen(() => bump())` was
  `ACTION_CALLED_IN_OWNED_SCOPE` with the word written — and so are the items of a list the parameter takes (in an effect
  too). `ACTION_CALLED_IN_OWNED_SCOPE` in a closure given to a JS fn prints the parameter's word (it printed nothing).
- **Fixed: what a method of a JavaScript class's instance answers** is JavaScript's, not a row of the source that holds
  the instance (signature_pad's `let d = pad.toData(); d.pop()` was `MUTATION_IN_PLACE`).
- **Changed: an accessor of a function is drafted as the function it is** (`createUndoHistory(source: Many<Accessor<…>>)`),
  so the README's list form types and a closure there is the accessor; a closure that answers a closure that writes (an
  undo history's source) prints the helper that makes it, which no row word can say.
- **Added: compiler/test/corpus.mjs**, a CI step (`corpus`): every row of the benchmark's declarations, the calls that meet
  each declaration-related refusal, each printed spelling pasted as printed, compiled, a sample run in Chromium; counts
  and failures in compiler/test/corpus.json (a ratchet). On ac97fe44's checkers 647 of 3,510 trials failed; now 0.
  pasted.mjs's appliers are shared with it (compiler/test/paste-apply.mjs), and its new cases run in Chromium.

**Re-check 8's fresh sample: a library's class, a key map, and a fix that works when pasted** (spec/10 SV-7a; 09 MO-8k,
MO-8z, MO-10g; 99)

- **Added: `new C(…)` of a class an import gives** is a call of its constructor, under its row's words (it was
  `UNBOUND`, and the way through a one-line factory in a `.js` module). A class's row is `export class C(…)`, with a fn's
  words; `rx-declare` drafts it, and `extend class C …` adds to it.
- **Added: a word on an index signature** — `{ [key: string]: handler (e: KeyboardEvent) => void }` — is every field's
  the record does not name; a record after a named type (`T & { … }`) is read for its words.
- **Fixed: a package whose `exports` hides its types** (tinykeys) is typed by the project's declaration, and drafted
  from its `types` file.
- **Changed: messages print a fix that works when pasted** — the import as written with `pure`, the row by its name,
  kind and file, the words of an existing `extend` row, the factory's module and row; `compiler/test/pasted.mjs`
  holds every code that prints one to a case (6 codes had one, 39 do), and lists the rest with why.
- **Fixed: the editor and rx-tsc** said "regular expression" for `xs.map((x) => <li/>)`, where `rxc` printed
  `MARKUP_AS_EXPRESSION` and its `{for …}`.

**The second review's library-seam findings: words over a draft, callbacks by their resolved type, a selective note**
(spec/09 MO-8y, MO-10g, MO-10m; 04 R-8; 07 §5; README)

- **Added: a project's declaration is read over the draft** (MO-8y). `rx-types/<package>.d.rx` no longer replaces the
  package's declaration: an `export` row replaces that export's row, an `extend` row adds words to it and restates
  nothing (`extend fn useQuery: { data: pending fails(Error) } uses(queryClient)`, `extend component Select(props: {
  onChange: handler })`, `extend pure fn useQueryClient`), and every other export keeps the draft's row. A file that
  held two rows gave `NOT_EXPORTED` for every other export, and a row that marked `data` had to restate the result's
  shape; the practical path was a copy of the whole draft (37.7 kB for TanStack Query). A file written whole is read as
  it was.
- **Changed: a hook's options are read as a component's props are** (MO-10g): a field typed as a function that answers
  nothing is a handler with no word, one that answers a value is pure — and an action is judged as a closure is (a
  closure given to `useMutation`'s `onSuccess` was refused and the same callback as an action accepted). A parameter
  that is itself a function keeps the pure default.
- **Changed: drafts say what a callback answers as TypeScript resolves it** (draft 20): Kobalte's Select and Combobox
  `onChange`, Formisch's `<Form onSubmit>` and TanStack Query's mutation callbacks are handlers on generated
  declarations alone.
- **Fixed: a function type that answers a union is read whole** — `(v) => string | number` was read as answering nothing,
  so a closure that writes was accepted in a prop the library computes with.
- **Changed: the note about a generated draft is selective** — printed for a package whose code reads a context, or makes
  Solid's async state, that no row names; once per package, naming the hooks, importers sorted.
- **Fixed: a handler's snapshot of a library field that waits or fails** (`onClick={() => { log(todos.data.length) }}`)
  is `UNGUARDED_SNAPSHOT`, as a snapshot of an awaited equation is (04 R-8).
- **Changed: messages** — `break` and `continue` in a loop say what to write (they were `UNBOUND break is not
  declared here`); a `switch` as a fn's body, `x!.f`, a pattern as a closure's parameter or a loop's variable, `new
  Set<T>()`, `new Intl.NumberFormat(…)` and `encodeURIComponent` each say the form .rx writes.

**The final review's ecosystem and ergonomics findings: library callbacks, built-ins, a handler's JavaScript,
overloads, the documents** (spec/09 MO-10g, MO-8v; 10 SV-7a; 02 W-1c; 07 §2, §5; 08 CN-1a, CN-2, CN-3b; 99; README)

- **Changed: a declared JS component's function prop is a handler** unless its type answers a value (SC-4b) or the
  declaration says `pure (…) => …`, a new word: Kobalte 2.0.0's controlled Dialog, Checkbox, TextField and Tabs
  (`onChange={(v) => { tab := v }}`) are accepted on generated declarations alone, with no rows copied into `rx-types/`.
  An action given to such a prop is accepted again; given to a pure one it stays refused. A fn's parameter keeps the
  pure default.
- **Added: JavaScript's built-ins, a closed list** (10 SV-7a revised): `Math`, `Number`, `String`, `Boolean`, `JSON`,
  `Array.isArray`/`from`/`of`, `Object.keys` and its reading statics, `parseInt`, `parseFloat`, `isNaN`, `isFinite`,
  `new Date(…)` given a moment; `Date.now()`, `new Date()`, `Math.random()` and `console` in imperative code only.
- **Added: a handler's own JavaScript** — a `let` holding a primitive written again with `:=` (02 W-1c), `switch` (read
  as the `if … else if …` it is, no fall-through but between empty cases), and `e as T` in imperative code; a C-style
  `for` is told the loop over its steps.
- **Changed: of overloads that differ only by an accessor**, the draft's row is the accessor's, `ref` (MO-8v):
  `createElementSize(box)` needs no hand-written row.
- **Fixed: the documents** — CN-1a's "no warning tier", 99's two statements on rx-tsc and its bins, the README's "no
  check becomes a run-time check", CN-2's row for unkeyed `for` — say what the tools do.

**The final review's soundness findings: effect loops, library data, a loop's turn** (spec/02 C-3, C-3b, W-1a; 09 MO-10m)

- **Changed: C-3 reads an apply's run**, not only its statements: an action of the module it calls, a closure it calls,
  a JS store's setter (`setS(…)`, `thing.set(…)`). `effect (count) { bump() }` with `action bump() { count := count + 1 }`
  is `EFFECT_WRITES_OWN_SOURCE`, as the direct form was.
- **Added: C-3b**, effects that feed each other (`effect (a) { b := … }` beside `effect (b) { a := … }`, transitively):
  `EFFECT_WRITES_OWN_SOURCE`, the cycle named step by step. It was two pieces of advice that never said "loop".
- **Changed: W-1a reads a loop's turn as the row itself**: `for (const t of todos) { t.tags.push("x") }` is
  `MUTATION_IN_PLACE`, with the place to write instead (`todos[i].tags := v => [...v, x]`); a type step reads through an
  alias now.
- **Restored: `pending` / `fails(…)` before a field of a declared result's record (MO-10m)** — withdrawn on 2026-11-23
  as one library's, back as Solid 2's: an async store's field holds and throws where it is read. TanStack Query's own
  `useQuery`, declared so, gets `UNHANDLED_FAILURE`, the loading check and `CONTEXT_NOT_FOUND`; `bench/tasks/query-forward`
  needs no JS module of its own.
- **Added: a note from rx-tsc and rx-declare** naming each generated draft that says no context and nothing that waits
  or fails: what is not checked is said in the run. Known limit R1 (a router hook above the router) recorded.

**Ecosystem pins: Kobalte 2.0.0 from npm; Solid stays at caba92afb** (DECISION.md, 2026-11-29)

- **Changed: `@kobalte/core` is npm's 2.0.0** in bench/ and examples/rx-packages (was its `solid2` branch at 9c237a06,
  built beside the repository). `ref/KOBALTE`, `ref/scripts/kobalte.sh` and `.github/actions/kobalte` are removed.
- **Added back: `bench/tasks/kobalte-select`**, green with no `known` entry: the warning known limit 3 kept as its red was
  Kobalte's untracked read (kobalte#786). 45 tasks.
- **Fixed: rx-packages' Kobalte layer** sets `pointer-events` as 2.0.0's layer stack does; the dialog case matches the
  original at every step.
- **Kept: Solid at caba92afb**: npm's 2.0.4 is 17 commits older and reopens DV-29 and DV-26's first half. Kept: the
  Vite plugin fork (npm 3.0.1 has no `Frontend.buildStart`).

**test262: the expressions .rx lexes itself** (ref/test262/README.md; the rsvelte #5431 idea)

- **Added: `ref/test262`**, 854 of test262's expression-level tests (at 4e4505c343d6) as `.rx` equations, run in both
  checkers, the crate's dom, ssr and universal modules, and `ref/`'s interpreter and compiler, each value held to Node's
  (or, for `==`, to E-6's meaning); what `.rx` removes, and what JavaScript refuses, must be refused. In scripts/ci
  (`test262`) and the suites workflow. The 268 failures of this tree are `ref/test262/expected-failures.json`, by case,
  with their cause; the list only shrinks. Silent ones among them: `2.e1` is `2 .e1` (undefined), `--x` is `-(-x)`,
  `() => { }` is `() => ({})`, `005` and `1__0` are accepted, and `??` mixed with `||` is accepted.

**Positions: line ends and a byte-order mark** (spec/11 CP-8h, CP-8b; the architecture review of 2026-11-28, item 6)

- **Fixed: a module saved with a byte-order mark is read** (11 CP-8h). It was a `PARSE` error on line 1 about writes in
  `rxc check`, `ref/check.ts` and the build, while the editor showed none. The mark is passed over; offsets still count
  it, columns do not (an editor shows none). `rx-tsc` and the language server place errors on line 1 so too.
- **Fixed: lone `\r` line ends are line ends** (11 CP-8h). Every diagnostic of a file saved with classic Mac line ends
  was on line 1; lines are now counted as LSP counts them (`\n`, `\r\n`, `\r`) in the crate, `ref/`, `rxc check`, the
  language server and `rx-tsc`, and the parser reads a lone `\r` as `\n`.
- **Fixed: a `//` comment ends at any line end** (11 CP-8h): `\r`, U+2028 and U+2029 too, as in JavaScript. A module
  with lone `\r` line ends that began with a comment was read as empty and checked clean, and such a `.d.rx` declared
  nothing. **Migration:** text after a U+2028 or U+2029 inside a `//` comment is now code, as JavaScript reads it.
- **Fixed: a parse error at the end of a CRLF line is placed past the line's text**, not between its `\r` and `\n`.
- **Added: `spans.rs` holds a statement's line to its span** (11 CP-8b), as it held declarations' and markup's.
- `ref/crate.ts --text` runs every program also with a byte-order mark, with lone `\r` line ends and after a comment
  ended by one, and holds each to the program without on each side: the two checkers agreeing is not enough here.
- **Fixed: a name is mapped from where the parser read it** (11 CP-8a, CP-8c). The parser records a span for each declared
  name, parameter, written type, write target, import name and path, and record key (`Program::names`); the projection
  maps them from those, not by searching the node's text. A write to a source named `guess` (`guess guess := v`) was
  mapped onto the word `guess`. `names_misplaced` also holds each name to a leaf of its node, and each such leaf to a
  mapping.

**The review of 25a35680** (spec/09 MO-10b, MO-8x)

- **Fixed: a result read by its parts is the library's own object where it is handed to JavaScript** (09 MO-10b): an
  argument of a JS fn or method, a prop of a JS component, a JS context's value. It was `.rx`'s wrapper, whose `ref`
  parts are values, so `describe(picker)` crashed at run time (`p.files is not a function`) with every gate passing.
- **Fixed: a method of such a result keeps its `this`** (`picker.label()` rendered `n=undefined`), in the browser's,
  the server's and the scenario runtime.
- **Fixed: a type parameter in scope is not the file's alias of the same name** (09 MO-8x): a row's own `<T>`, a generic
  function type's, `infer U`, a mapped key, and an alias body's own `<T>`.
- **Fixed: an alias may hold a method named `fails` or `catches`** (09 MO-8x): `{ fails(): number }` was refused as a
  row's word.
- **Fixed: a record written one field to a line is read field by field** (09 MO-8x): a line break ends a member as in
  TypeScript; the crate's `rows` read such a record as one field and dropped its callbacks.
- **Added: `REF_PART_CALLED`** (09 MO-10b): a call of a `ref` part (`picker.files()`), or of a name bound to one, is
  refused by `rxc check`. **Migration:** a declaration whose result was the library's type read as one value
  (`createFilePicker(): FilePicker`) and is now written by its parts (`{ files: ref UploadFile[]; … }`) reads each
  `ref` part as its value: write `picker.files`, not `picker.files()`. Only the type layer said so before, in a
  production build; a development build crashed. A JavaScript fn that takes the accessor is given the library's object
  whole (`describe(picker)` stays as it is). Every `.d.rx` and program in this repository already reads them so.

**Development builds: keys and hot replacement** (spec/14; solidjs/reactivescript#99 and #100's ideas, re-implemented)

- **Added: an edit under `vite dev` replaces the program in place and keeps its state** (14 DEV-3). The entry is a hot
  boundary: an edit of any module of the program re-runs it without reloading the page, and every source whose
  declaration is unchanged keeps its value (a structured one as a copy, a module's too); an atomic question shows its
  last answer while it asks again. An edited declaration, a key with several live instances and a question with no
  answer start fresh, and the console says which. A program that fails as it runs reloads the page.
- **Added: a development build keys each source** (14 DEV-1, DEV-2): `rxc app --dev [--root dir]`, `rxc compile
  --dev`, the Node-API `app(…, devRoot)`. Production output is unchanged.
- **Added: a development client hydrates the production server's output** (14 DEV-4): `RX_DEV=1 npm run ssr` and
  `npm run compiled` run every scenario so.

**The projection's places** (spec/11 CP-8c)

- **Fixed: a type error on what the projection writes around an expression starts where the expression does.** A
  record's key (written quoted), an arrow, a binary or a conditional (written in parentheses), a record, an `await`, a
  `ref` argument's accessor (`() => (a)`) each have a range of their own. Of the benchmark's 97 TypeScript errors, 18
  started one to three columns into the token TypeScript names (`ines:` for `lines:`); they now start on it. A content
  mapper's flattening (TypeScript 7.1) agreed with rx-tsc's column on 78 of the 97; it does on all 97. Lines are unchanged.
- **Changed: a declared name, a parameter or a written type is mapped from its declaration's own text**, outside every
  expression, statement or markup within it; `ref/crate.ts --project` checks each mapping against the syntax tree. No
  mapping moved (0 of 50,772): the order the names are found in kept each in its place, but nothing checked it.

**solidjs/reactivescript#98's findings, re-implemented** (spec/07 §3a and below)

- **Fixed: a string's escapes are cooked as JavaScript's** (07 §3a). `"a\nb"` was the text `anb` and `"\x41"` was
  `x41`, in both parsers. Escapes JavaScript refuses in a module are `PARSE`, and so is a lone surrogate. An attribute's
  quoted value is JSX's text, backslashes kept (`pattern="\d+"`). A quoted string that runs past its line is `PARSE`.
- **Fixed: an empty fragment renders nothing in compiled code** (07 §4). The crate wrote `<></>` as the text `null`. A
  fragment among an element's children is now its children in both emitters: Solid's DOM compiler refuses a fragment
  inside an element ("Fragments … are not implemented yet").
- **Changed: JSX text keeps the white space of its line** (07 §4), as Solid's compiler reads it: `<span> · note</span>`
  keeps its space and `{n} </b>` its trailing one; indentation and line breaks between elements are still no text.
  S-context-2's and S-module-45's frames gain the space their programs write.
- **Added: a member chain may go on on the next line** (07 §3), a line that begins with `.name` or `?.`.
- **Changed: `rxc check` reports every module** (11 CP-8f): each module that does not parse gives its parse error, and
  the modules that import none of those are checked. It stopped at the first parse error.
- **Fixed: `n++` in a handler or action body is `ASSIGNMENT`** (99), wherever it fails: a handler with a `let` before
  it was `JS_LOCAL` on the `let`, and an action's was a bare `PARSE`.
- **Changed: after an `await`, a handler's read of a source has its declared type** (13 TY-2a): a view branch
  (`{if detail != null { … }}`) no longer narrows it there, as the branch may be gone; before the `await` it still does.
- **Added: `STYLE_SCOPE`** (07 CSS-2a): a component's `<style>` that names a class or an element type only another
  component of the module has (a rule that styles nothing). `examples/notes/ui.rx` had two, moved into Row's style.
- **Added: `DEAD_TYPED_BOUNDARY`** (04 R-f-4a): a typed `errored` whose content a catch-all inside it takes whole,
  where the catch-all's fallback cannot fail.
- **Fixed: an action's arguments are what it was called with** (06 AC-1j): a store passed to an action is its value at
  the call (Solid's `snapshot`), so a reset while the action waits no longer reaches it. The interpreter and the
  compiled code disagreed, and neither was right.
- **Fixed: the reference's type projection no longer throws on a `.d.rx` `import` row** (09 MO-14a): it left only
  contexts out, where the crate leaves imports and the host's view out too.

**Solid main caba92afb** (DECISION.md, "Pin moved to Solid main caba92afb")

- **Changed: the pin moves to Solid main caba92afb**, two commits past 510bb8d01: #5188 (the server's nodes kept
  during deferred hydration) and #5263 (Link headers for the client entry's assets). No repro, scenario or divergence
  record changes; no DV is fixed or found.

**Solid main 510bb8d01** (DECISION.md, "Pin moved to Solid main 510bb8d01")

- **Changed: the pin moves to Solid main 510bb8d01**, which fixes four Solid bugs the language recorded: a kept keyed row
  keeps its proxy (X1, #5222), a cleanup's action no longer swallows the next write (DV-29, #5236), a hydrated `ref`
  keeps the served element (DV-28b, #5235), and an `errored` draws its fallback in the shell when a `loading` in a part
  fails before it (DV-26's first half, #5225). None is in a release yet; the runtime's peer stays `>2.0.4`.
- **Removed: `ref/compile/keyed.ts`**, the runtime's workaround for X1: a keyed write is Solid's `reconcile(v, key)`.

**The hunts' findings** (DECISION.md, "Fix round after the hunts")

- **Fixed: an attribute that probes is a reader of its own in compiled code** (spec/04 R-11a). `disabled={pending? x}`
  beside `class={sel == it …}` held the click and the `loading on(sel)` fallback; it no longer does, and
  `GUESS_WHILE_LOADING` suggests it again.
- **Changed: a counter minted through an action that answers, or read through an equation, is `STALE_NEXT_READ`**
  (06 AC-1h): `let id = mint(); send(id)` and `let n = nextId; seq := n` sent one id twice. Read `latest seq` in the
  action.
- **Changed: `refresh` that re-asks nothing is refused through a fn and a question source** (`shown = pick(ans)`;
  `source issues = ans == null ? [] : ans` where nothing writes it).
- **Fixed: `refresh x` over `x = await f() catch (e) => alt` re-asks** (it asked nothing, so a retry after a caught
  failure never recovered).
- **Fixed: every `await … catch` the checker takes compiles** — a question source's, one in an `if` arm, under a guess:
  the build had stopped with "`await` … is not lowered yet".
- **Changed: `loading on(id)` re-arms while what `id` is computed from is re-asked** (05 H-6a, Solid's `Loading`): the
  interpreter now shows what compiled code showed. Key the region on a value nothing re-asks.
- **Fixed: a write over `source x = e` stands until `e`'s value changes**, keyed or not (06 ST-5a): a poll that answered
  the same list dropped the user's pick.
- **Changed: a fn that changes its parameter in place, given a source's value, is `MUTATION_IN_PLACE`** (02 W-1a).
- **Fixed: `GUESS_WHILE_LOADING` reads actions launched through other actions; two sibling `loading on(id)` regions over
  a source with a question are accepted** (they were refused).
- **Fixed: `its => { ...its, name: n }` is a record to `rx-tsc` too**; a computed key (`[r]: 0`) says what to write.
- **Docs**: the injected `./api` is typed by an `api.d.ts`; `createApp({ request })` takes a Fetch `Request` (and says
  so); an undeclared server failure reaches the page as `Internal Server Error`; `pending? x` stays `false` during a
  `refresh`. **New Solid bug recorded: DV-30** (a keyed optimistic store tears on a switch after one settled guess).

**Soundness, and an author's findings** (DECISION.md, "The io gaps, the held control reader, and an author's findings")

- **Changed: a function that calls what it is given is followed like an io value** (spec/04 R-io-3e). A closure kept in
  a list or a record and handed an action by a fn that is only given both (`all([(h) => h()], inc)`), or reached by a
  form the checker does not read (`pick(cs)(inc)`, `cs.at(0)(inc)`, `col.render(row)` where `render` calls `row.go`),
  was accepted and called the action while the view computed (Solid throws `ACTION_CALLED_IN_OWNED_SCOPE`). It is
  refused. A `render` that calls nothing of its row is untouched, whatever the rows hold. **If a program of yours is
  refused after this**: call it from a handler, or give the function on instead of calling it.
- **Changed: a source holds what it is given** (R-io-3f): `source h := inc` with `x = h()`, a list of handlers kept in
  a source and called in a `for`, a handler written into a source by an action: refused as the call of the value is.
- **Changed: `refresh` of an equation that asks nothing is `INVALID_REFRESH_TARGET`** (06 AC-4). `refresh issues` with
  `issues = ans == null ? [] : ans` compiled and re-asked nothing; the message names the question, `refresh ans`.
- **Changed: `GUESS_WHILE_LOADING` suggests the test in the handler**, `onClick={() => { if (!(pending? x)) { … } }}`,
  and accepts it. `disabled={pending? x}` still covers the click, but beside another changing attribute of the same
  markup it makes that one read ahead too in compiled code (a known difference from the interpreter, not fixed here).
- **Fixed: an `if` condition and a `for` list wait with a held value they read** in the interpreter, as compiled code
  does (05 H-3): a write they read during the hold joins it.
- **Fixed: a name imported from JavaScript and written nowhere is not imported at run time** (07 §1b): an unused type
  import failed the bundle with `MISSING_EXPORT`.
- **Fixed: messages.** `e as T` says that `as` is not part of the language and what to write; `pending? x` is printed
  in "a reader of …".
- **New: `rx-tsc --rx-spa`, and `"reactivescript": { "spa": true }` in the tsconfig**: the editor and `rx-tsc` check as
  a client-only build does (`ASYNC_OUTSIDE_LOADING_BOUNDARY`), which only the build knew.

**Posture follows Solid** (DECISION.md, "DV-21 closed: posture is the pass's")

- **Changed: a probe makes its whole computation read ahead** (spec/04 R-11; DV-21 closed). A computation that
  reads `latest`/`pending?` anywhere — or reads an equation that does, or probed on its last pass — reads every held
  value as the screen shows it and joins no hold, as Solid does. `on([latest id, filter])` re-arms at once
  (S-solid-49); `x = 1 + k + (pending? n ? 1 : 0)` shows now with `k` held (S-solid-27); an equation that probed on its
  last pass publishes the write that re-ran it (S-solid-50). Every runner already showed these frames; the spec and the
  interpreter now say them.
- **New advice: `PROBE_BESIDE_HELD_READ`** (99, R-11): a computation that reads ahead and reads plainly a value that
  can be held (a source an action writes, a value that waits on a question, or one computed from either). Not an
  error. For per-read results, keep the two reads in computations apart up to the screen; an equation of its own for
  the probe is not enough (what reads it reads ahead too).

**After an outside review** (DECISION.md, "Outside review of 15db0404")

- **Changed: an action or a statement closure kept in a value is followed through every form** (spec/04 R-io-3d).
  `(a > 2 ? fs[0] : fs[1])()`, `fs.at(0)()`, `[...fs][0]()`, `pick(fs)()` in an equation or the markup were accepted
  and wrote while the view computed (Solid throws `REACTIVE_WRITE_IN_OWNED_SCOPE`); they are
  `ACTION_CALLED_IN_OWNED_SCOPE`. **If a program of yours is refused after this**: call it from a handler
  (`onClick={() => { pick(fs)() }}`) or give it on (`onClick={pick(fs)}`).
- **Fixed: a `catch`'s answer reads its sources** (R-f-4a): `await load(s) catch (e) => "none" + t` showed a stale
  `t` in compiled code. The runtime's `settle` takes two arguments now, and `caught` is new: compiler and runtime
  go together.
- **Fixed: children that are a value arrive as the value.** `children: number[]` given `{[1, n]}` was handed the text
  `[1,1]`; a function given as children to a component with no props type, and called, is accepted again.
- **Fixed: `import { A }` beside `export { A }` from one module** is one binding (it was `DUPLICATE_DECLARATION`, and
  compiled code declared it twice).
- **Changed: `@reactivescript/runtime`'s Solid peer is `>2.0.4`.** Its test does not pass on npm's 2.0.4 since the
  runtime follows Solid's main branch; `runtime/npm.mjs` holds the range against npm.
- **Fixed (interpreter)**: an `await` that is not an equation's result is a flight of its own (two in one reader are
  asked together); a `ref` of an element made under a hold reads the hold's values; `latest (a + n)`; a spread's
  `children` on an element.

**An action that answers at the call** (spec/06 AC-1i; S-answer-1)

- **New: `action mint(): number { … return n }`** — an action that declares what it answers gives that value at the
  call, not a promise (a `.tsx` caller gets a number). Its body is a handler's run with a name: its writes land in the
  caller's instant. It never waits: an `await`, `refresh`, `affects` or `guess` in its own statements (a local closure
  it calls by name included) is `ACTION_ANSWER_HELD`. It may launch an action that waits, by a call or an inline
  `action { … }`. It is still an action: a view or an equation cannot call it while it computes. Compiled to a plain
  function: a package that uses it needs `@reactivescript/runtime` of this version (`now`).
- **Changed: `STALE_NEXT_READ` sees an action that launches one that waits.** A counter in a handler beside a call of
  an action that never waits itself but launches one that does (a call, or an inline `action { … }`), or beside an
  inline `action { … }` that waits, is held with that change, and the next click mints the same id again. Both
  checkers had taken such an action to settle as it returns. **If a program of yours is refused after this:** read the
  counter with `latest`, write it functionally, or give it its own instant with `onFlush`, as the message says.

**A write beside a shown error fallback** (spec/05 H-4, Solid's F-3)

- **Changed: an `await … catch` inside an expression, a view's reader or a condition holds the next question**, as the
  same `catch` as an equation's result always did: its answer is a value, not a fallback. It was compiled as an error
  boundary, so after a failure a change showed at once beside the old answer (`5none!` where the language shows
  `2none!` until `c:5` answers).
- **Fixed (interpreter): an `if` or a `for` behind a shown error fallback no longer holds a change**, and an `await`
  written in an `if` condition now does — as Solid does in both cases.

**The words a tool writes, after a third review** (compiler/words, DESIGN.md there; spec/09 MO-8v; tooling/rx-language-server/DECLARATIONS.md)

- **Fixed: false words in drafts and in generated declarations**, 121 over 1,275 packages written to break them, and wrong types: a result that may be absent or be
  another value was drafted as if it were there (`ref`, a bare function). A row TypeScript does not hold is left out.
- **Changed: a fn is `pure` only where every function it answers is too** (a controller's `open()` could be called by a view), and nothing it answers is changed later.
  **If a program of yours is refused after this** (`IO_IN_REACTIVE` at a call that makes a controller or a setter): write `pure` in your own declaration of it, or make it in a handler or at the
  module's top.
- **Changed: `draft` and `rejects(E)` are no longer written**; they are asked. Nothing in 205 modules had either.
- **Changed: a listener's callback is a `handler` by a list of what the package may do**, over every entry it has; `provides(c)` by a value shown to be one, over every view.
- **Changed: a package one of whose files changes a built-in, or is not read, has no words**; every condition its package.json asks about is read, and the draft's head says so.
- **Changed: `rx-verify`** watches every `pure` whoever wrote it, calls `instantiates` with no owner, runs a provider's other views, sees a `draft` that is kept; nothing is `held` by the reading that wrote it.

**The words a tool writes are proved from a list of what is safe** (compiler/words, DESIGN.md there; spec/09 MO-8v)

- **Fixed: `rx-declare` wrote false words**, about 190 over 671 packages written to break it (`pure` 152, `instantiates` 30, `handler` 27), some in real
  packages (`toEffect`, `workerScope`, `createCallback`), and `instantiates` refused correct calls of `until`, `debounce`, `createEmitter`,
  `createEventBus`, `makeSpring`. The reading is a crate of its own; what it does not model gives no word. Drafts have fewer words: a library's author
  writes more of them (DECLARATIONS.md counts them). A callback given to the platform as a listener is a `handler`, as a JSX handler is, where the library
  never sends the event itself while a call runs.
- **Changed: `rx-declare --audit` proves a word or does not**; it no longer says that one is false. `rx-verify` holds every `pure` fn to what it is given,
  and a `handler` to have no owner.
- **Changed: a draft's types are read through tsrs**, as they are checked. A parameter that takes `null` is drafted with it.
- **Fixed: a parameter `x?: unknown` was drafted `{}`**, and one of `null` alone `never`.

- **Fixed: a view given to a JavaScript component that provides** (`{view (x) { provide c = x … }}`) had no owner of its own in the crate: the next view saw it (RG-7a;
  `compiler/test/js-host.mjs`; proposals/bugs/38).
- **Fixed: a closure as a component's children** (`<T>{n => …}</T>`, `props.children(n)`) threw in the interpreter and the oracle (S-view-2; proposals/bugs/34).
- **Fixed: `provide c = use c`** overflowed the stack of both checkers, and the crate's process aborted. A `use c` written in what `provide c` is given
  is what is above that provision (`provide theme = { ...(use theme), fg: props.fg }`), in every runner; beside the provision the same `use` is that
  provision, so through a name (`up = use c; provide c = up`, which froze), a second context of the block or a default of itself it is `CYCLE` (C-1),
  and with nothing above and no default `CONTEXT_NOT_FOUND` (RG-7b; S-context-9, S-context-11; proposals/bugs/40).
- **Fixed: `NESTED_NOT_RENDERED`, twice on a line**, in the same order in both checkers, the written one (S-module-41; proposals/bugs/39).
- **A view an `.rx` component shows with what it knows** (proposals/25): `children: (s: { on: boolean }) => View`, shown as `<props.children on={lit} />`,
  given as `<Toggle>{view (s) { … }}</Toggle>`; a prop of another name as `{view cell (s) { … }}`; `View | (…)` takes plain content as well (RG-4c; S-view-3 to S-view-7). The crate gives a view that provides an owner of its own, as ref/ did (proposals/bugs/38).
- **Fixed: a closure as a component's children** (`<T>{n => …}</T>`, `props.children(n)`) threw in the interpreter and the oracle (S-view-2; proposals/bugs/34).
- **Fixed: `NESTED_NOT_RENDERED`, twice on a line**, in the same order in both checkers (S-module-41; proposals/bugs/39).
- **Proposed: a view a component is given is only shown, and is made where it is shown** (RG-4c; `VIEW_NOT_SHOWN`; S-context-4, S-context-5; proposals/26).
- **Proposed: a context that holds a view** (RG-4c; proposals/27; S-context-8): `context item: View`, or `(row: T) => View`, given a view the component was given (`provide item = props.item`) and shown by `{use item}` or `<use.item row={r} />`; shown and nothing else, not exported, checked at every place that shows it. Whether a view was given is asked of the argument as it was written (S-context-7).
  A `use` or an `await` in a component's content is of the place that shows it, in every runner (proposals/bugs/33, 36); whether content was given
  is asked without making it; `AMBIGUOUS_CONTEXT` and the crate's refusal of an `await` in content are gone. Read as a value, a view is refused.
- **Fixed: an `await` in a component's children** was not compiled by the crate (S-view-1; proposals/bugs/37). It is still not, in a module where
  children read a context (proposals/bugs/36).

**What an app keeps, and where a view is made** (S-context-3, S-surface-12, `compiler/test/leaks.mjs`, `compiler/test/js-host.mjs`; proposals/bugs/28 to 32)

- **Fixed: an app kept every binding of every instance**, and a server fn's every answer. A package is to be compiled again for smaller code; one compiled
  earlier does not leak with this runtime.
- **Fixed: destructured `children`** (an alias, a rest, a default, a prop typed `View`) were made at once, above the component's `provide` and boundaries.
- **Fixed: what a component or a branch provides** was seen beside it, in Solid's production build.
- **Fixed: a type imported from JavaScript** with no row was imported when the module runs; `rx-lib` ships what is imported for types alone.
- **Fixed: under a JavaScript host**, children that are `undefined`, `null` or a boolean print nothing; a prop a `ref` closure reads is a snapshot.
- **`on := …`**: a word of the language a declaration took as a name is written as any name is.

**A source that holds a function, and text that is not ASCII** (S-function-source, `ref/crate.ts --text`; proposals/bugs/23 to 26)

- **Fixed: a source that begins as a function** held what the function answers, compiled (Solid's `createSignal(f)` is a derived signal).
- **Fixed: an updater of a source that began as a record** was given the last record after `null` was written, and an answer that is no
  record was dropped.
- **`x := f` with a function is refused by its type** (TS2322, TS2345), whatever `x` holds: W-6 applies it. Another function is written `x := () => f`.
- **Fixed: the crate panicked** on a parse error beside a character of several bytes, and **an editor's parse of a block that is not closed never ended**.

**After a sceptical review** (`proposals/`, S-surface-11, S-pre-2, S-keyed-alias, S-check-2, S-check-3, S-module-22, S-module-42)

- **No form of this branch changes a program `main` accepts.** `a<b>(c)`, `f(a<b, c>(d))` and `a<1>(c)` are comparisons again; a binding
  named `peek`, `latest`, `throw` or `await`, a call of `for(…)` and `<svg.g>` are accepted again, and so are a `.d.rx` type, field or label named
  as a word of a declaration.
- **Checks narrowed.** `MUTATION_IN_PLACE` asks that the value be an array by what is written; `EFFECT_RELAY_TEAR` and `DISPOSER_DROPPED` are advice; a
  component given to a `renders(H)` fn is refused where no application of H meets its need.
- **Fixed.** A method's io through another name of its object (`t = toast`); `pre` of a store after a path write, in the three runners; a keyed equation over a
  source with no key; `pending` and `fails(…)` in a parameter's type. `rx-types/` and `host.d.rx` are looked for up to the project's folder.
- **`pure` is never held.** `rx-verify` says `read`: it is of the fn's own code, and what a getter or a callback among its arguments does is the caller's.

**What nothing read, and what nothing said** (`scenarios/TEMPLATE.md`, 09 MO-8c, 11 CP-4c; `ref/units.ts`, `runtime/test.mjs`)

- **A scenario is read whole or refused.** A heading, a block, a directive, a table, a column or a row that no runner reads fails
  every runner. Two `## Accepted variants` sections (7 programs) had never run, nor had three rejected variants written as a table
  of predictions; an accepted program is now type-checked and lowered as well. `rx advice` examples of the diagnostics page and
  README's programs are run; a `.rx` example of the page with no mark fails.
- **Fixed (the reference): `<my-kit.card>`**, a custom element whose name has a `.`, was lowered as a member of `my - kit`. The
  compiler's output was right.
- **Added: a call of `./api` in an app given no `api` is said on the console** of a development build, once an import, with the
  two ways out. It never answered, in silence.
- **Fixed: only `./api` is the app's injected API** (MO-8c). `../api` and `./lib/api` were taken for it, and a file there was
  not read; each is an import of that file.
- **Added: `log(…)` prints** in a development build. It wrote to a list only the tests read.

**`fetch` and `fail` are the test harness's, not an app's** (11 CP-4c; `scenarios/S-module-46`, `compiler/test/names.mjs`)

- **Fixed: an unimported `fetch` or `fail` was accepted in an app**, and compiled to the scenarios' test harness (a request that
  is never made). It is `UNBOUND`, as `setTimeout` is, in both checkers, the language server, `rx-tsc` and every build, and in a
  package; the message says what to write. Export a function that makes the request from a `.js` module and import it
  (`import pure` for a loader). An import, a declaration, a parameter or a local of either name is that binding, as before.
- **Fixed: `import { fetch } from "./prelude"` in an app** named the harness's too: it is the app's own module, or not found.

**A name is its binding's** (09 MO-1d; `scenarios/S-module-45`, `compiler/test/names.mjs`)

- **Fixed: an import named like a function of the language** (`len`, `str`, `map`, `filter`, `sum`, `fail`, `fetch`, `every`,
  `indexOf`, `log`) was compiled as that function and the import dropped, in silence. It is the import. Only an import of
  `./prelude` names the language's functions, where the program has no module of its own by that name.
- **Fixed: the projection TypeScript reads** left out such an import (and one of `until`, `onSettled`, `onFlush`), of an `.rx`
  module too; lost the prelude's function where a nested block declares its name; did not know a prelude import's alias, or
  `indexOf`.
- **Fixed: `UNSTABLE_LIST_IDENTITY`, `GUESS_OUTSIDE_HOLD` and a server fn's io** took a declaration or a local named `map`, `log`,
  `onSettled` or `onFlush` for the language's.
- **Changed: `peek`, `latest`, `throw` and `await` cannot be bound** (a parse error): `import { latest }` was accepted, and
  `latest(x)` read as the form `latest x`. `import { latest as newest }`.

**A fn of an `.rx` package hands JavaScript its parts** (09 MO-13i; `scenarios/S-module-44`, `bench/tasks/rx-package`)

- **Changed: what `rx-lib` hands JavaScript.** A fn that answers a record or a tuple handed one accessor of the whole. It hands
  an accessor for each part that changes (waiting and failing by itself), the action itself, and the value itself for what is
  made once: `const { page, set } = createPager(…)`. A fn that answers an action hands it, and one that answers `null`, `null`.
  A result whose shape is not known (a condition, a spread) is one accessor, as before. `.rx` callers are as before.
- **Changed: the printed signature says the parts** (MO-9b): `{ page: ref; quote: ref pending fails(Error); set: io; first:
  value }`, `[ref, io]`; where only some are known, `{ set: io; … }`. The derived `.d.ts` says them: `Accessor<T>`, the action's
  type, the value's.
- **Changed: a `ref` parameter takes the value too** from JavaScript (a function is the accessor), and the `.d.ts` offers it
  where its type holds no function. An argument left out is `undefined`.
- **Changed: on the server, outside a render and a request,** an export of a module that holds no state is answered, each call
  with an app of its own (MO-13g); any other still throws.
- Packages built with this compiler need `@reactivescript/runtime` as new: with an older one their JavaScript does not link (no
  `primitives`), and an `.rx` app throws, naming the package's module and what to upgrade.

**Bugs found by writing solid-primitives in `.rx`** (2026-11-24)

- **Fixed: an effect lost its listener** (02 EF-5; `scenarios/S-effect-cleanup-1`): when an input was computed again to the
  value the block last received, its cleanup ran and the block did not. The cleanup now runs before the block's next run and
  when its region ends, and at no other time. Upgrade `@reactivescript/runtime`.
- **Fixed: a fn that reads a context was refused** (03 RG-7b, 02 E-9; `scenarios/S-context-2`): `fn useForm() { f = use form;
  f }` was `CONTEXT_NOT_FOUND` at its own line whatever its callers provide. It is now checked at each call, through other
  fns, modules and packages (a printed signature's `uses(…)`, 09 MO-9b), as a JS hook is. **Stricter:** a fn that reads a
  context and declares nothing (`fn label() => use locale`) instantiates too, so its call is bound: called inline, it read
  the default in the browser and the provision on the server.
- **Fixed: what a fn provides stays in its call** (03 RG-6a): compiled, `provide` in a fn's block provided to the caller's region.
- **Fixed, stricter: an action handed back by a fn was callable in a view** (04 R-io-3; `scenarios/S-action-5`): `m = mk()`,
  `{m.set(2)}` threw when it ran. It is `ACTION_CALLED_IN_OWNED_SCOPE`, as a tuple's item, through other names, fns and
  modules, and through a package (the printed signature names the parts that are actions, `: { set: io }`, 09 MO-9b). A call
  in a handler is accepted as before.
- **Fixed: `UNGUARDED_SNAPSHOT` on a handler whose component is applied inside `loading` and `errored`** (04 R-8): the crate
  looked no further than the component's root. `ref/` has no such check.
- **Fixed: a list kept by `pre` was the live list** (02 C-2; `scenarios/S-pre-1`): `sequence = [...(pre sequence -> []), keys]`
  missed writes of `keys` and held only the latest, and `pre keys` was never set. What is kept is a copy of the root.
- **Fixed: an effect whose input holds a list missed its writes** (02 EF-2; `scenarios/S-effect-store-3`): `effect ({ tags: tags,
  n: n })`, and an input an equation makes of one.
- **Fixed: `pre x` of a `ref` parameter or an import was accepted and not compiled**; `pre props` is `PRE_OF_NON_REACTIVE`. Upgrade
  `@reactivescript/runtime`: compiled programs call `__rt.kept`.
- **Fixed: an `await` in what an instantiating fn answers compiles** (`scenarios/S-await-2`). In a fn that declares nothing, and in
  a closure of reactive scope, it was accepted and never compiled: `AWAIT_IN_EXPRESSION`, with what to write.
- **Fixed: a record or a function type is read wherever a type is written** (07 §2; `scenarios/S-types-2`): as a fn's result
  (`fn k(): { a: number } { … }`, `fn k(a): () => number => …`, which projected to invalid TypeScript), and as a parameter's, a
  source's or an equation's (`fn f(cb: (x: number) => void)`). A printed signature writes a type of several lines on one.
- **Fixed:** `rx-declare` drafts no row for a value the types declare and no build of the code exports (valibot's `BrandSymbol`).
- **Fixed:** a parameter's default was reported as an assignment to a source, and `Math` as a name of the caller's.

**The language's own constructors, by one table** (tooling/rx-language-server/DECLARATIONS.md, *What a constructor runs*; spec/09 MO-8v)

- **Changed: `rx-declare` writes `pure` on a fn that makes a `Proxy` and hands it back**, or keeps it in what it hands back:
  97 rows of the coverage libraries' modules (49 functions: @ui-sdk/solid's 47 controllers, solid-use's `destructure`,
  @solid-primitives/i18n's `proxyTranslator`), which a component may call. Using one runs its traps: a fn that reads, calls,
  spreads, awaits or passes one on has no word. What each of ECMAScript's constructors runs is one table, read from the
  language's specification; only the global's counts. Questions 757 → 660. Drafts are made again once (draft 16).
- **Changed, stricter:** `new Set(xs)`, `new Map(xs)`, a typed array, `new Error(x)`, `new RegExp(x)` run code of what they
  are given unless it is known plain: written out, made by the language, or a parameter whose type is the language's own
  list or a primitive. A subclass of `Map` or `Set` given something calls its own `set` or `add`. No drafted word was lost.
  A part that makes an object at each read is no `ref`.

**A draft asks only what changes a verdict** (tooling/rx-language-server/DECLARATIONS.md, *The questions*; spec/09 MO-8v)

- **Changed: a `// TODO` in a draft is asked only where its answer changes what a checker does**, by one rule and no name
  (`create…`, `use…`, `on…`, `…Provider`): 757 over the coverage libraries' modules (924), each with what the row does
  now, what the word changes and why it is not proven (file:line). A fn under any name that answers a value is asked
  about; a row that instantiates is not. A generated declaration has none.
- **Changed: a result's field typed `Accessor` is drafted `ref` whatever its name** (`isActive`, `canUndo`: they were
  `() => T`). Read it, `x.isActive`; `x.isActive()` is TypeScript's error now, as of any accessor. `as` and `component`
  are no longer the only props drafted `string | Component`, and another library's own `Element` is no `View`. Drafts are
  made again once (draft 15).

**Upstream merged (e650b85): `ref/` runs on Solid main 30e7805eb.** The server keeps rendering a guessed list's truth, not
its guess layer: the layer throws out of the component on the released Solid the runtime is installed with (2.0.3,
solidjs/solid#5097), and there are no guesses on the server to show.

**A generated declaration refuses nothing an import with none is accepted for** (spec/09 MO-8l; bench/generated.mjs)

- **Fixed: what an import says of a drafted package stands** (`import pure { format } from "dates"`, `fails NotFound`,
  `client`, `server`). It was `IMPORT_ROW_MISMATCH`, and the call `IO_IN_REACTIVE`: upstream's R-io-4 programs, refused
  once the tooling drafted the package. A hand-written or shipped declaration is held to as before.
- **Fixed, of a drafted package:** a class or any other export the draft could not write, and a context, are imported as
  undeclared (`NOT_EXPORTED`, `UNBOUND`); an imported `pure` object's methods are pure; a primitive called in a `ref`
  attribute (`ref={tap(…)}`) is owned (`INSTANTIATION_NOT_BOUND`); a fn proven `instantiates` whose row has no `ref` is
  called anywhere where the import says `pure` (a handler, an action and an effect's block are still refused: nothing
  owns what it makes), and one whose row has a `ref` or makes a component by its type alone is called in a handler;
  `DISPOSER_DROPPED` is not asked of a type alone. Drafts are made again once (draft 14: `instantiates` beside a `ref`).

**`instantiates` read from the code** (spec/09 MO-8v, MO-10a; tooling/rx-language-server/DECLARATIONS.md, *`instantiates` without `pure`*)

- **Changed: `rx-declare` writes `instantiates` on a fn that makes what its owner keeps on every path that returns**,
  `pure` or not: 120 rows of the drafts of 31 packages, which a component may call again. `pure` is as strict as it was.
  Not on a fn that does so sometimes, later, or under an owner of its own, nor on one that hands back a promise or its
  undo. Read now too: `const f = c ? g : h`, and the methods of a rest parameter. Drafts in `node_modules/.rx-types/` are
  made again once (draft 13). **If a call in a handler is now `INSTANTIATION_NOT_BOUND`**, bind it in the component, or
  write the row without the word in `rx-types/`.

**A generated declaration holds only words its code proves** (spec/09 MO-8v, ruled 2026-11-24; tooling/rx-language-server/DECLARATIONS.md; spec/archive/generated-words-2026-11-24.md)

- **Changed: `rx-declare` writes no word off a name, a shape, a run or a list of libraries.** Gone: the list of words it
  knew of nine libraries (two were false of the library), `ref` off the shape `() => T` (seven were false: each read made
  another value), `instantiates` off `create…`/`use…`, `--run`, `--dom`, `--context` and `--types-only`, and the words an
  app's module copied off the library's rows (MO-8s). `ref` is written where the type is Solid's `Accessor`, or the code
  shows a reader. An absent word means what it meant. Drafts in `node_modules/.rx-types/` are made again once (draft 12).
  **If a program of yours reads a generated result as a value and is now refused** (`IO_IN_REACTIVE`): write the row in
  `rx-types/`, with `ref` where you know it is read.
- **Changed: `rx-verify` tests its own evidence.** What a run holds is run again over the module changed so that the claim
  is false, and is `unverified` if it holds there too. A `ref` part must answer alike when read twice, a `pending` one be
  seen to wait, a `handler` not be called while the call runs or the component renders, and `provides(c)` hold for what is
  made under it later. A callback with no word claims nothing (`n/a`; it was `held` or `unverified`). Records of earlier
  versions no longer count: run `rx-verify --record` again. A probe's `around` and `providers` are handed the module it
  runs (third argument), and `inside`, `uses` are new.
- **Fixed: `rx-verify`.** A provider that renders nothing of its children no longer shows `uses(c)`; one that fails by
  itself as its part does alone is no mismatch; a long `--json` answer is no longer cut short on a pipe; an export of a
  CommonJS build's re-exports is found.

**The suites run on Vite 8.3.8 and Solid 2.0.3** (bench, examples, the runtime's own tests)

- **Changed: what the benchmark, the examples and the runtime's tests install** — Vite 8.1.5 to 8.3.8 (Rolldown 1.2),
  Solid 2.0.2 to 2.0.3. The published peer ranges are as they were. Solid 2.0.3 adds `markRaw` to `solid-js` and nothing
  else in the packages used here; its compiler is unchanged since the crate's pin, and `ref/SOLID_NEXT` is ahead of it.
- **Fixed: the dev-server suites ran the Vite in Solid's checkout**, not the one an app gets. They run the benchmark's.

**The tooling's TypeScript is tsrs 7.1.0-beta.tsrs5 (TypeScript 7.1 beta)** (spec/13 TY-1; tooling/rx-language-server/README.md, *The checker*)

- **Changed: every verdict about types is tsrs's** — `rx-tsc`, the Vite build's gate, the check `rx-declare` makes of its
  draft, the check of a declaration against its module (TY-6), the editor's type errors. One exact version, in
  `@reactivescript/language-server`'s dependencies; `rx-tsc --version` prints it. There is no fallback: where tsrs cannot
  run, the tool says so and stops (`rx-tsc` exits 2, no draft is written).
- **Changed: what TypeScript 7 removed is removed here.** `baseUrl`, `moduleResolution: node10`, `target: ES5` and the
  other options TypeScript 6 deprecated are errors (TS5102, TS5108), `ignoreDeprecations` or not. `rx-tsc` takes
  `--noEmit`, `-p`, `--watch`, `--declaration` and the compiler options; `-b`, `--init` and `--showConfig` are refused, and
  it writes no `.tsbuildinfo`. An option's error names the option, without its place in the tsconfig.json.
- **Changed: Node 20.19, 22.12 or later** for `@reactivescript/language-server` (it was 18).
- **Changed: `rx-tsc --watch` reports what `rx-tsc` reports** (it reported TypeScript's errors alone).
- **Faster.** `rx-tsc` over the benchmark's 37 tasks: 64 s of CPU to 13 s; `rx-declare @ui-sdk/solid`: 16 s to 6.7 s; a small library's draft: no difference.
- **Fixed: a draft wrote `ref` in a record that may be absent** (`{ name: ref string } | null`), where the notation does not
  read it: the crate's check of the row was not TypeScript. Its accessors are drafted as the functions they are.
- **Known: TypeScript 7.1 beta refuses some correct programs TypeScript 6 accepts** — a value of a generic function type
  that writes a conditional over its own type parameter, assigned to that same type (microsoft/TypeScript#64673, fixed by
  #64307, not merged). A declaration's row is not concerned: it is checked as an instance of its type, which relates.

**Drafts are short, and the tools faster** (tooling/rx-language-server/DECLARATIONS.md, MO-8o)

- **Changed: a component whose props no module names, more than 24 of them, is drafted by its place**, `props:
  Parameters<typeof import("kit").Part>[0] & { … }`, with only the fields the checker reads after it (every attribute of
  its element was written out: 24 KB a row). `@ui-sdk/solid` drafts to 0.23 MB, from 4.46 MB. No fact a checker reads is
  lost, no `any` is added, and an app's types are the library's own as before; a declaration you keep needs no change.
  Generated declarations are drafted again once (draft 10).
- **Changed: `rx-declare` checks a row only where a reading could say more than one that holds.** `@wardic/solid` takes
  17 s of CPU (146 s), `@ui-sdk/solid` 24 s (137 s).
- **Changed: the suites run several at a time, reported in order**: `ref`'s SSR scenarios, the
  language server's suites and the benchmark's tasks run (`RX_JOBS`, `BENCH_JOBS`).

**What an independent review found, acted on** (spec/09, rewritten to its rules; spec/archive/; tooling/rx-language-server/DECLARATIONS.md)

- **Fixed: strict declarations certified claims nothing had tested.** Each claim of a row has a name and a result of its
  own (`uses:theme`, `rejects`, `callbacks:onPick`); a `uses(c)` needs a failure without `c` and a run with it; a
  `rejects(E)` needs something that fails. Records of earlier versions no longer count: run `rx-verify --record` again.
  Expect rows that passed to be `unverified` — nothing had shown them.
- **Fixed in both checkers: a name is its binding's.** A sibling component's local of the same name no longer refuses a
  record of components given by name (`COMPONENT_AS_VALUE`) or a named draft callback (`DRAFT_ESCAPES`); a loop's
  variable or a parameter named as an import whose methods have rows is another binding and is accepted, and a
  declaration that shadows it is refused once (`SHADOWED_IMPORT`, twice before). The type `"ref label"` keeps its text.
- **Fixed: `rx-verify`.** A module node cannot load is `unverified`, claim by claim (it died). A loader whose answer
  changes is not a `pure` mismatch; a hook that fails under its provider for another reason than alone is not a
  `provides` mismatch.
- **Removed: `rx-declare --source`** (it wrote comments, for the 16 packages of 192 that ship their source; what the
  shipped code proves is written into the row), and `handler` read through a component of the same module (it proved no
  word in 193 modules). An element's own event is read as before.
- **Changed: the benchmark counts an `any` where it stands**, a good program once, and each claim by its result.
  bench/README.md says what earlier numbers overstated.
- **Changed: spec/09 is its rules only** (1,110 lines, from 4,394). The RFCs, the chapter as it was and the withdrawn
  rules are in `spec/archive/`; how the tools draft, audit and verify is in DECLARATIONS.md.

**`rx-declare` reads JSX and contexts; every word of a declaration is audited; drafts carry no marks** (spec/09 MO-8w; spec/archive/rfc-declaration-types-2026-11-22.md, *A fifteenth round*)

- **New: `handler` on a component's prop, read from JSX.** A prop that reaches only an element's event —
  `onClick={props.onPress}`, a closure written there, `[f, data]`, `<button {...rest}>`, through `omit`, `merge`,
  `{ ...props }`, through a component of the same module, through `Object.entries(handlers)` given to
  `addEventListener` — is written `handler`. Called while the component renders, rendered as a child, or handed to
  a component whose code is not read, it is not. A package is read from the file its `solid` condition names (its
  JSX), and `createComponent(Tag, { … })` in shipped JavaScript is read as the same thing.
- **New: `uses(c)` and `provides(c)`, with the `export context` rows they name.** `uses(c)` where `useContext(C)`
  runs on every path of the call and nothing answers without a provider (no default; a `null` the code throws on);
  `provides(c)` where the component renders `<C value={…}>` and everything it is given that may be a view is written
  among that provider's children. A context read on one path only, a provider beside `props.children`, children read
  before the provider: no word. **`uses(c)` is written only beside a `provides(c)` of the same draft** — a context
  nothing is shown to provide would refuse every program.
- **New: a value made by a call is read.** `export const useKeys = createSingletonRoot(() => …)`, a component made
  by `rootScope(function Toggle(props) { … })`, `export const [Provider, useIt] = make(…)`, `Object.assign(toast, {
  success })`: the row's words are read from the function the factory hands back, where the code shows which that
  is. State the made function shares between its calls (a counter, a cache) is refused as a module's variable is.
  A call is read with the arguments it is given, so a wrapper of your own that never passes an option can be
  `pure` where the library's function is not.
- **New: `rx-declare --audit <file.d.rx>`.** Every behaviour word the declaration has — `pure`, `handler`, `draft`,
  `rejects(E)`, `uses(c)`, `provides(c)`, `nests(…)`, `renders(H)` — whoever wrote it: *proven* by the code,
  *contradicted* by it (exit 1), or neither, with the first thing the reading stops at. `--json` for a tool.
- **Changed: `rx-verify` reads the code first.** A word the code contradicts is a mismatch — `createSorted: pure is
  contradicted by the code: it changes its argument `list` in place (.sort())` — whether a tool or a person wrote
  it; a word the code proves is run against what was read; the last line counts both and the
  rest. **If `rx-verify` fails after this on a word you wrote:** the message says what the code does and where.
  Take the word off, or call the function from a module of your own that does not reach that branch.
- **Generated declarations take the new words** (`node_modules/.rx-types/`, MO-8l; the draft rule is 9, so they are
  drafted again once). A kit's part rendered outside its root is refused where the kit's code shows the root to
  provide what the part reads. **If a program of yours is refused after this** with `CONTEXT_NOT_FOUND` on a
  package's component or hook: the package's code reads a context on every call, and nothing above the place
  provides it — render it inside the component the message's context belongs to.
- **Fewer questions in a draft.** "Which context does this hook read?" is not asked where every call the hook makes
  is read and none asks for one; "does it provide a context?" where the component renders no provider and nothing
  that is not read; "where does the library render it?" where the component a function is given is called while the
  function runs; "is the result a store?" where a getter of the record only reads a signal made there.
- **Fixed: a store made from a function was taken for a plain value.** `createStore(fn, …)` is a projection, whose
  fields may wait; a function that hands one back is asked about again.
- **Fixed (the benchmark's own declarations): `@solid-primitives/sortable`'s `createSorted` is not `pure`.** Under
  `{ dirty: true }` it sorts the list it is given in place. It was declared `pure` by hand; the audit found it.

**`rx-declare` reads `pure`, `handler`, `draft` and `rejects(E)` from the code** (spec/09 MO-8v; spec/archive/rfc-declaration-types-2026-11-22.md, *A fourteenth round*)

- **New: a draft writes the words the code proves.** `rx-declare` reads the JavaScript an import resolves to — your
  own module, a package's shipped ES module, every build its export map has — and writes `pure` before `fn`,
  `handler` before a callback's type, `draft` before a parameter the function changes in place and `rejects(A | B)`
  after the signature, **only where the code proves it**: `pure` where the call only computes (no write outside what
  it makes, no clock, randomness, environment or code it cannot read), `handler` where every call of the callback is
  behind a listener, a timer, an observer, a promise or an `await`, `rejects(E)` where every `throw` it reaches is of
  a class the module exports. Anything it cannot see through is left as it was: io, no `handler`, `Error`, and the
  question asked.
- **New: `rx-declare --why`** — for every row, what proved each word, or the first thing in the way with its file and
  line. **`--no-infer`** (or `RX_DECLARE_INFER=0`) drafts from the types alone.
- **Generated declarations take the proven words too** (`node_modules/.rx-types/`, MO-8l; the draft rule is 8, so they
  are drafted again once). A package's function that only computes can be called where a view computes without a
  declaration of your own; a callback its code calls only later may write a source. Nothing is guessed: a name is
  still not a reason. **If a program of yours is refused after this:** a generated row now says `draft` for a
  parameter the function changes in place (pass it a store's draft, or a copy), or `instantiates` for a proven-`pure`
  function that makes Solid nodes (bind its result once).
- **Fewer questions in a draft.** A question the code answers is not asked — yes (the word is written) or no (a
  callback called while the call runs, a parameter never changed, a promise that rejects with no class of the
  module's). *"Is the result a store with fields that wait or throw?"* is asked only where the code does not show
  the result to be a value built there. *"N signatures in the library's types"* was never a question: it is a note
  for `--explain`, and stays among the questions only where the signatures differ in what the checker reads.
- **`rx-verify` checks more, for a word the code proves:** a `pure` function must change nothing it is given,
  leave no global and ask neither the clock nor for a random number while it is called; a `handler` must not be
  called while the function's own call is running; a `rejects(E)` must reject with a class of its row under the
  probe's arguments. A verified record is version 7 (`rx-verify --record` again).
- **Fixed: a property that may be absent was drafted as a method.** `_replaceRouteChunk?: (…) => void` on TanStack
  Router's router became `export fn router._replaceRouteChunk(…)`, a row TypeScript does not hold (`undefined` is no
  function), written with `any` for every type. It has no row now.

**Methods of a library's object, route options in an `.rx` route file, layouts under code routes, fewer modules of your own** (spec/09 MO-8t, MO-8u, MO-11c, MO-14f, MO-14g, MO-14h; spec/11 CP-4d; spec/archive/rfc-declaration-types-2026-11-22.md, *A thirteenth round*)

- **New: a method of a library's object has a row** (MO-8t). `export fn toaster.show(toast: Component<…>): number
  renders(Toast.List)` beside `export const toaster`, `export fn toast.success(…)` beside `export fn toast`: a fn's
  row, with every word a fn has. Call the library as its documentation does — `toaster.show(Saved)`,
  `toast.success("saved")`, `query.clear()` — with no module of your own in between; `rx-declare` drafts the rows.
- **Now refused (these were accepted, and are mistakes): an io method called while a view computes.**
  `{toast.success("saved")}` in a view or an equation showed a toast on every computation. It is `IO_IN_REACTIVE`
  where the method's row says `fn`; where a method has no row and its declared type answers nothing or a promise (a
  declared `const`'s methods were never read; a method written as a method, `navigate(to: string): Promise<void>`,
  was not read at all, in a result's type, a prop's or a context's); and where it is a method of an import that is
  io itself (undeclared, or a declared `fn`). **If your program is refused by this:** call the method from a handler
  or an action; if it only reads, give it a row, `export pure fn client.get(key: string): string`, or import the
  module `pure`.
- **New: `SHADOWED_IMPORT` for a second binding of an import whose methods have rows** — a parameter, a local or a
  loop's variable named as the import is. Rename one.
- **New: a module's default export needs no helper** (MO-8u). `import { default as useOnlineStatus } from
  "solid-use/online-status"` with a row named `default` (`export pure fn default(): ref boolean`, `export component
  default(props: …)`). This always parsed and checked; `rx-declare` now drafts the row instead of telling you to
  write a JS module, and the `.d.ts` a declaration stands for writes it as `export default`.
- **New: a record or a list of components may have a name** (MO-11c). `builtins = { Heading, Paragraph }`, then
  `<Markdown builtins={builtins}>`, is read as the literal — provided every mention of the name is such a prop. It
  was `COMPONENT_AS_VALUE`.
- **New: a layout may render the router's outlet through components of its own** (MO-14f). `Root` applies `<Frame />`,
  `Frame` applies `<Outlet />`: the pages are checked at the outlet. It was `NESTED_NOT_RENDERED` on the layout.
  `rx-declare --host --routes` finds the outlet, and your entry's router component, through the `.rx` modules in
  between.
- **New: code-based routes with their layouts' regions** (MO-14g, MO-14h). `rx-declare --host --routes src/main.rx
  src/main.rx` compiles the module that exports your TanStack router, runs it, and reads the tree off the router
  object; under that declaration a page given to `createRoute` is checked where its layout renders it, so a root
  layout's `errored` and `loading` around `<Outlet />` hold its pages. It was refused (`UNHANDLED_FAILURE`). Export
  the route components and the router; the tool needs `@happy-dom/global-registrator` in the project.
- **New: an `.rx` route file exports its route options** (CP-4d). `export route = { loader: () => fetchPeople(),
  validateSearch: … }` reaches JavaScript as a plain record when the module is imported `?rx-page` or `?rx-lib`, and
  TanStack Router's generator spreads it into the route it writes — with the fork's new option,
  `routeComponentOptionsExport: "route"` (`github.com/yumemi-thomas/router`, branch `rx-route-files`, `7ba2912`; not
  upstream). The loader's answer types `useLoaderData({ from })`, and a route's `validateSearch` types its links.
- **`rx-declare` knows more of three libraries**, each run: `@solidjs/router`'s `useParams`, TanStack Router's
  `useLoaderData` and `useSearch`, UI SDK's dialog and radio-group contexts, Kobalte's `toaster.show`.
- `rxc app --unchecked` and an eighth argument of the Node API's `app` compile a program whatever the checkers say:
  for the tool above, never for a build.

**An app lists the compiler and nothing else, an `.rx` root in start mode, a router's own convention** (spec/11 CP-4a, CP-4d; spec/09 MO-14g, MO-8s; spec/archive/rfc-declaration-types-2026-11-22.md, *A twelfth round*)

- **Fixed: under Solid's start mode's dev server, `provide` failed unless your app listed `@reactivescript/runtime`.**
  That was this project's to solve. `@reactivescript/runtime` is now a dependency of `@reactivescript/compiler`
  (which also names `solid-js` and `@solidjs/web` as peers), and the Vite front end finds the runtime itself: your
  app's own copy where its imports reach one, the compiler's otherwise. You can remove `@reactivescript/runtime` from
  your `package.json` unless your own code imports it (`createApp`). The message stays for the setup that is really
  broken — neither package listed, both installed — and now says what to list.
- **New: an `.rx` root for Solid's start mode, with no `src/App.ts`.** `solid({ ssr: true, start: { app: "src/App.rx" },
  frontends: { ".rx": rx({ pages: ["src/App.rx"] }) } })`: the new `pages` option names `.rx` modules that JS imports
  by file, with no query, for their default component. The one-line `src/App.ts` still works; delete it when you add
  the option.
- **New: `rx-declare --host --routes <router module>`** — a `filesystem-routing` router with a convention of your own
  (`toPath`, `toRoute`, another router class) is written once as a module, given to the plugin (`fileRoutes({ router
  })`) and named as the declaration's source; the tool asks the router for its routes. **A routes directory under a
  Vite config that sets `toPath`, `router` or `routers` inline is now refused** (`HOST_VIEW_STALE`, with the fix in
  the message): it was read with the package's default convention, and the declaration could nest pages as the
  router does not. Move the router into a module as guide/libraries.md shows, then `rx-declare --host --routes
  <module> [<entry.rx>…] --out src/host.d.rx`.
- **`rx-declare` carries a library's words through two more shapes of a wrapper** (MO-8s): a component that renders
  the library's inside a fragment, alone, and a hook that calls a helper of the same module which calls the
  library's hook at the top of its body.

**The router's own tree, a dev server that keeps one module one, Solid's start mode** (spec/09 MO-14g, MO-8s, MO-11u, MO-13b; spec/11 CP-4b, CP-4d; spec/06 ST-4d; spec/10 SV-7c; spec/archive/rfc-declaration-types-2026-11-22.md, *An eleventh round*)

- **Fixed: after an edit under the dev server, a page could read `RG-7b: no provision` for a context your entry
  provides** — until the server was restarted; a reload did not help. A dev server serves a module again under a new
  URL after an edit, and Vite 8 writes that URL in two spellings for one module (`?t=…&import&rx-dep`,
  `?import&t=…&rx-dep`), so the browser evaluated the file twice and a context declared in it existed twice. The
  plugin now names each compiled module under the dev server and the runtime keys a module's instance by the name:
  the same file with the same text is one module however often it is loaded. **Update `@reactivescript/compiler` and
  `@reactivescript/runtime` together.** A build is unchanged.
- **New: `host.d.rx` is read off the router** (MO-14g). `rx-declare --host --routes <source> [<entry.rx>…]` writes the
  whole declaration — the route components, the nesting, your entry around the router and the component it renders
  the routes through, the router's outlet — from TanStack Router's generated `routeTree.gen.ts`, from a routes
  directory `filesystem-routing` scans, or from a JSON tree. Its first line records the source (`//@ routes …`), and
  from then on the file is that tree's: the dev server writes it again when a route file is added or moved, and
  `rx-tsc`, `rx-verify` and `vite build` refuse one that has fallen behind (**new diagnostic `HOST_VIEW_STALE`**, the
  tools'; `rx-declare --host --sync` fixes it, `--check` asks). `rx-verify` hands the probe the routes
  (`scene(rx, h, routes)`, `act(rx, h, route)` for each page), so a probe restates none either. A declaration with no
  `//@ routes` line is written by hand and behaves as before. To move an existing one: generate the router's tree
  (`vite build`), run the command over your `host.d.rx`, and change the probe to build its routes from the third
  argument (guide/libraries.md has one).
- **New: `.rx` route files on TanStack Router**, with a generator option that is a fork's and not yet upstream
  (`routeComponentExtensions: { ".rx": "?rx-page" }`, github.com/yumemi-thomas/router, branch `rx-route-files`): a
  route file is its component, and the generator writes the route objects. With the router as released a route file
  stays a few lines of TSX that hand the route an `.rx` component; both are in guide/libraries.md.
- **New: Solid's start mode** — `solid({ start: true, ssr: true })` in `@solidjs/vite-plugin` 3 — builds, serves and
  hydrates an `.rx` app with no `index.html`, no mount file and no server file; SolidStart is not needed on Solid 2.
  The root is an `.rx` file named in the config (above; it was first `src/App.ts`, one line: `export { default }
  from "./App.rx?rx-page"`). The routes are `filesystem-routing`'s. A runtime that Vite leaves to Node under the dev
  server says so (`provide …: no owner. A component is rendered by one copy of Solid and @reactivescript/runtime
  runs on another`) where it threw `Cannot read properties of null`; the entry above is what keeps an app from
  meeting it.
- **New: `rx-declare` drafts the declaration of a small module over a library whole** (MO-8s). A module that exports
  a library's component again, renders it and nothing else, binds what a factory makes, calls a library's hook at
  the top of its own, or hands its argument straight to a library method takes the words of the library's rows:
  `provides(router)` on the component that renders `<RouterProvider>`, `pure` and `uses(queryClient)` on a hook over
  TanStack Query's `useQuery`, `pending fails(Error)` on the field that reads its `data`, `renders(Toast.List)` on a
  function over Kobalte's `toaster.show`. Nothing is guessed: a word is copied from the row it was written on, in
  the shapes where the text shows the module does that and no more. `--types-only` leaves them out.
- **New: `rx-declare <package> --only <export>,…`** writes the rows an app keeps: those exports', the contexts their
  words name and the types they name (TanStack Router: 28 rows of 296).
- **Changed: fewer parts of a draft are said by their place.** An accessor's options record on a fn with type
  parameters of its own is written with them (`ref options: { queryKey: QueryKey; queryFn: () => Promise<TData> }`),
  and a prop that is an object with functions of its own is no longer taken for a record of components — which had
  cost `<RouterProvider>` its named props (`RouterProps<TRouter, TDehydrated>` now, thirteen by-place parts fewer).
  A drafted row may differ from the one an earlier version wrote; `rx-tsc` holds either.
- **New in development builds: a keyed list given two rows with one key is named on the console** (`DUPLICATE_KEY
  [ST-4d] …`), once for a list and a key. Rows written out with one key were already refused by the checker; a key
  a click or an answer computes was not reported by anything, Solid's development build included. The program goes
  on as its production build does. Production builds read nothing.
- **Changed: `rx-verify` runs a `pure` fn on both sides** — with a browser's globals and without (a second
  process) — and a plain answer that is steady on each side and differs between them is a MISMATCH: a page would be
  served with one answer and hydrated with the other, and neither the checkers, the build nor Solid's hydration says
  so (10 SV-7c). The fix is the one the language has: what only the browser knows is `client` JS.
- **Changed: `rx-lib` refuses a package whose signature names a file it does not ship** — a library declared in the
  package's own `rx-types/` and named by a `renders`, `hosts`, `uses` or `provides` key. It was built without a word,
  and in the app that installed it the key met nothing. Leave the call to the app, or take the value as a prop.
- **Decided, and not added** (MO-11u, MO-13b; each with the program that was run): a row for a method of a library's
  object (`toaster.show`), a layout's regions credited to its pages under `renders(H)`, and a package naming another
  package's host.

**A component a library renders later; components in a record** (spec/09 MO-11u, MO-11c, MO-11s, MO-8r; spec/13 TY-3d; spec/archive/rfc-declaration-types-2026-11-22.md, *A tenth round*)

- **New word: `renders(H)` after a declared fn's signature.** It names a component the same `.d.rx` declares: the
  components the fn is given are rendered by the library later, beneath an application of that component. A toast
  shown from a handler and rendered by a toaster, a page given to `createRoute` and rendered by the router's
  provider:

  ```rx
  export fn toast(message: View | (() => View), data?: ExternalToast): string | number renders(Toaster)
  export pure fn createRoute(options: RouteOptions): Route renders(RouterProvider)
  ```

  Each component is checked among H's children **at every place your program applies H**, in whichever module, with
  what is above each: a toast may read a context you provide above `<Toaster>`, and the same `provide` beside the
  toaster is `CONTEXT_NOT_FOUND` on the line of the call. With no application of H anywhere, the component is held
  to what H itself uses and provides. It was `CONTEXT_NOT_FOUND` on the correct program (the component was checked
  under a root of its own), with no way to say it. Three libraries of Solid 2 write the word: solid-sonner,
  Kobalte's toaster and TanStack Router's code-based routes. `rx-declare` drafts it for solid-sonner and TanStack
  Router, and asks the question of every fn that is given a component.
- **It is not the words withdrawn on 2026-11-23.** `renders` alone, `renders(later)`, a prop's `renders`,
  `nests(component under parent)`, `outlet` and `renders(root, …)` are still refused by name. `renders(H)` names a
  component and follows no value; nothing is confined, and `RENDERS_ESCAPES` is no diagnostic.
- **TanStack Router's code-based routes can be written in `.rx` again**, with the library's own `createRoute`, and
  the route types register your router (a link to no route is a type error). Pages are checked side by side beneath
  `<RouterProvider>`: a layout's own `errored` around its `<Outlet />` is **not** credited to its pages. Give a page
  its own region, or put it above the provider; for a tree whose layouts are checked, keep the factory or a host
  declaration (guide/libraries.md).
- **New: a record or a list of components in a JS component's prop** (`<Markdown builtins={{ Heading: Heading }}>`,
  `<Tabs panels={[First, Second]} />`). Where the prop's declared type holds a `Component`, each component in the
  literal you write there is checked as applied beneath that component. It was `COMPONENT_AS_VALUE`. A record built
  elsewhere and passed by name still is: write it in the prop.
- **Changed: the bar a declaration word is held to counts the Solid 2 ecosystem's releases, pre-releases
  included** (MO-8r), not only the libraries the benchmark covers.
- **Changed: `rx-verify` runs two claims it took on trust.** That a JS component renders what a `Component` prop is
  given beneath itself (DV-24) is checked against the probe's scene, and a component that mounts it elsewhere is a
  MISMATCH; `rx-tsc --rx-strict` asks for it of every component row with such a prop, so **records made by an older
  rx-verify need a rerun** (`rx-verify --record`). And a fn that *calls* a component it is given with no owner at all
  is reported: in Solid 2 nothing the component makes is ever disposed there, and in development `useContext` throws
  `NoOwnerError`. MO-11s no longer says a root of its own is the least a library can give a component.
- **Changed: a component that declares no props is typed as a function of nothing** (TY-3d). `component Saved()` was
  `(props: any) => …` to TypeScript; it is `() => …`, which a library that asks for a function taking none accepts.
  **If you pass attributes to a component that declares no props, TypeScript now refuses them** (the component could
  not read them): declare the props.
- **Fixed: text was escaped twice on the server.** A value with a `<` or an `&` was served as `a &lt; b` and shown
  so until the browser took the page over; through a component's children, escaped once more.
- **Fixed: `{props.children}` showed a list of strings as a list.** A JS library that gives a component its text as
  an array (`["text"]`) had it printed as JSON.
- **`rx-declare`:** a parameter that is a component is written `Component<P>`; one that is a view or a function
  giving one is written `View | (() => View)` (it was `ref message: View`, which made every call an instantiation);
  a prop that holds components in a record or a list is written so that the checker reads it.
- **`rx-lib`** refuses a signature that names, through `node_modules`, the component another package's fn renders
  beneath, as it refuses such a context.
- **Recorded, not filed:** solid-sonner 1.0.0's `toast.custom(fn)` calls `fn` with no owner; Kobalte 2.0.0-alpha.5's
  `toaster.show` is reachable only as a method of an exported object, so an app hands it out from a module of its own.

**File-based routers: the app around the router, and a layout's outlet** (spec/09 MO-14f, MO-11i, MO-1c; spec/archive/rfc-declaration-types-2026-11-22.md, *A ninth round*)

- **New: a host declaration says what the host renders *through*.** `host.d.rx` may import a component from a JS
  module — `import { AppRouter } from "./router.tsx"`, `import { Outlet } from "@tanstack/solid-router"` — and an
  `.rx` component that applies it then renders its record's children there, as `{props.children}` would. So:
  - **an `.rx` entry around the router is credited to the pages.** Name your app's component in the view, with the
    host's records as its children (`[{ component: App, children: [{ component: Root, … }] }]`): a context `App`
    provides and a region it has around `<AppRouter />` hold every page. It was `CONTEXT_NOT_FOUND` on a correct
    program, with no way to say it. The router's own context comes from the applied component's row
    (`export component AppRouter(props: {}) provides(router)`), so a hook in `App` above the router is still
    refused.
  - **a layout may render the router's `<Outlet />` itself**, as TanStack Router's documentation writes one. Its
    pages are checked where it applies the outlet.
  No word is added: an import row takes a second kind of module. Two routers write it (`examples/tanstack`,
  `bench/tasks/router-provider`; `bench/tasks/file-routes` on `@solidjs/router`).
- **New diagnostic: `NESTED_NOT_RENDERED`.** A component that a router's records (or a host declaration's view) give
  pages to, and that renders none of its children: a layout that forgot `{props.children}`, or an outlet `host.d.rx`
  does not import. **This closes a hole:** such a layout was accepted and its pages checked under nothing — a
  TanStack layout written with `<Outlet />` passed with every region removed. If your layout renders an outlet,
  add the import to `host.d.rx` (the message says which component).
- **Changed: strict mode asks for a host declaration's record.** `rx-tsc --rx-strict` refuses the view of every
  `host.d.rx` a module of the project is under, and each of its imports from JavaScript, until `rx-verify --record
  host.d.rx` has recorded them (`UNVERIFIED_ROW`). The declarations it imports from are held to their pins, records
  and types as any the program imports. `rx-verify` runs the new claim: the probe gives the real component as
  `through.Outlet`, the scene applies `rx.Outlet`, and a page must render inside it.
- **Fixed: a dependency's default component was checked as a mounted view** (spec/09 MO-1c). A module imported for
  a function or another component, whose default component relies on its caller's region, was refused where no one
  renders it. Only the entry's default component is mounted; any other is checked where it is applied.
- **Fixed: the reference parser did not end on a `}` that closes nothing** at a module's top level (the crate
  refused it; `ref/` read it again and again).
- **`examples/tanstack` is file-routed**, with a `host.d.rx`: TanStack's generated route tree types every `<Link>`
  and hook of the `.rx` pages, the layout renders `<Outlet />`, the entry provides a context above the router. The
  factory (a route tree written in `.rx`, given to a module of your own) is `examples/tanstack-factory`, unchanged.
- **Recorded, not filed:** TanStack's router generator has no option that admits an `.rx` route file (its physical
  scan keeps a fixed list of extensions; a virtual route config names any file, which it then parses as
  JavaScript). A TanStack route file stays a few lines of TSX.

**File-based routers: typed routes and the checks, together** (spec/09 MO-14, spec/11 CP-4d; spec/archive/rfc-declaration-types-2026-11-22.md, *An eighth round*)

- **New: a host declaration, `host.d.rx`.** A file-based router renders your `.rx` pages from JavaScript — a generated
  route tree, a manifest — where no `.rx` module shows the checker what is above them. Say it once, in `host.d.rx`
  beside (or above) your modules: import the components the host renders, and state its view in the words a
  factory's row has, `export default component provides(router) nests(children in component) = [{ component:
  Layout, children: [{ component: Home }, { component: Person }] }]`. A page is then checked among its layout's
  children, under the router: its failure needs the layout's `errored` region, a client-only build its `loading`
  one, and a hook whose context the view does not provide is `CONTEXT_NOT_FOUND` — each reported on `host.d.rx`,
  naming the page's read. It adds no word to the vocabulary. Two routers write it: TanStack Router's file routes
  (its Vite plugin, and TanStack Start) and file-system routes on `@solidjs/router` (`filesystem-routing`).
  guide/libraries.md, *File-based routers*, has both.
- **Typed routes are back for TanStack Router.** With the route tree the generator's, `<Link to>` and `useParams({
  from })` in an `.rx` page are typed by the registered router again; `bench/tasks/router-provider` moved from the
  factory to file routes, and the two type probes given up last round hold. The factory (a tree written in `.rx`,
  given to a module of your own) is unchanged (`examples/tanstack-factory`).
- **New: `?rx-page`** — `import Person from "./routes/people/[id].rx?rx-page"` is `?rx-lib` with the module's default
  component as the default export: what a router whose route files are `.rx` imports a route file as
  (`filesystem-routing`'s `extensions: ["rx"]` and `toRoute`). `rx-tsc` types it; `@reactivescript/runtime/rx-lib`
  has the pattern for a TypeScript without `.rx` support.
- **Changed: a module a host declaration imports has no mounted view.** Its default component is a route file's
  page, rendered by the host. Without a `host.d.rx`, nothing changes: a component JavaScript renders is checked
  under a root of its own in a whole-program build, as before — and so is every exported component the view does
  not name.
- **`rx-declare --host <modules…>`** drafts the file (the imports, the contexts those modules use, every component
  at the top; the nesting is yours to write), and **`rx-verify host.d.rx`** runs it against the scene a probe gives
  (`host.probe.mjs`): each page inside its declared layout, the router's hook working in each.
- **Fixed: `rx-declare` on a module named with its `.ts` extension** (`rx-declare ./router.ts`) wrote `any` where
  the module's types had a name: its own check refused the import.

**The vocabulary held to its bar, to the end** (spec/09 MO-8r *Settled*, MO-10l, MO-11r; spec/archive/rfc-declaration-types-2026-11-22.md, *A seventh round*)

- **Withdrawn: `renders(later)`, `renders` before a prop's type, `nests(component under parent)` and `outlet`**
  (MO-11o, MO-11p). One library wrote them, TanStack Router's code-based route tree. Each is refused by name in a
  `.d.rx`, with what to write. **What you write instead:** the route tree as records, given to a factory of your own
  — a few lines of JavaScript that build the library's routes from them and hand back the component that renders
  them, declared `Component provides(router) nests(children in component)`, the words `@solidjs/router`'s factory
  has (guide/libraries.md has the module; `examples/tanstack-factory`). A layout renders its
  pages as `props.children`. Every check the words gave still holds: a page's failure needs its layout's `errored`
  region, a router hook outside the made component is `CONTEXT_NOT_FOUND`. **What you lose:** TanStack's registered
  route types for a tree written in `.rx` (a link to no route is no longer a type error), and
  `COMPONENT_AS_VALUE` for a route tree that nothing renders. A page given to the library's own `createRoute` is
  checked under a root of its own (MO-11s), where the router's context is not found.
- **`RENDERS_ESCAPES` is no diagnostic any more.** The checks that kept a value "rendered where it is bound" (left
  from `renders` alone) and the walk that followed components carried in values are deleted from both checkers, with
  a printed signature's `keeps(…)` and its `renders` on a prop. `RESULT_AS_VALUE` stays.
- **New: an accessor that waits or fails says so** — `pending` and `fails(…)` before a `ref` part of a declared
  result (spec/09 MO-10l): the whole result (`createJson(url): pending fails(Error) ref User`), an item of its tuple,
  a field of its record (`{ data: pending fails(Error) ref T; refetch: () => void }`). A reader bound from it is
  checked as a value from an `await` is: its reads need an `errored` region above them (`UNHANDLED_FAILURE`) and, in
  a client-only build, a `loading` one (`ASYNC_OUTSIDE_LOADING_BOUNDARY`); a record or a tuple with such a part is
  read a part at a time (`RESULT_AS_VALUE`). A plain `ref` asks for nothing, as before. It is the multi-library form
  of the field words withdrawn last round: three libraries' rows write it (solid-use's `fetch().json()`;
  solid-primitives' `createSSE`, `createGeolocationWatcher`, a GraphQL query; TanStack Query's `data` through a hook
  of your own), and the five checks the query tasks gave up are back. Before a plain field the words are still
  refused, now with this form as what to write.
- **`rx-declare`** no longer drafts a placement word for TanStack Router: its context, hooks and provider only.
- **`rx-verify`** reads a `pending`/`fails(…)` `ref` part as declared, runs `fails(C)` with the probe's failing
  arguments, and points out an accessor that waited without saying so (no mismatch: the row says less). Its placement
  checks are a factory's and `nests(children in component)`.
- **Decided, and not taken** (MO-8r): an element in a record given to a *fn* (`createPagination({ prevContent })`)
  and a table cell that reads the app's context. One library asks for each; a string, or the cell's props, stand
  there.
- The tree-sitter grammar reads `nests(… in …)` alone and no `renders`, `outlet` or `keeps(…)`; the bench's coverage
  entries may hold bad variants of their own (`bad` in `use.mjs`, a `bad caught` column in the record).

**What the fifth round left open, settled** (spec/09 MO-8r *Settled*, MO-11t, MO-12e; spec/archive/rfc-declaration-types-2026-11-22.md, *A sixth round*)

- **An element in a prop**: a component of yours given by name to a JS component's prop typed `View` —
  `<Key each={rows} by="id" fallback={Nobody}>`, `<ClientOnly fallback={Measuring}>` — is applied there with no
  arguments (JSX's `fallback={<Nobody />}`), and checked as the library's children are (spec/09 MO-11t). It was
  `COMPONENT_AS_VALUE`, and the fallback had to be a string. `rx-declare` drafts such props.
- **A wrapper around a library's hook names the library's context**: `export context queryClient from
  "@tanstack/solid-query"` in the `.d.rx` of a module of your own, then `uses(queryClient)` on its hook. The hook
  outside the library's provider is `CONTEXT_NOT_FOUND` again; it was not checked behind a wrapper (spec/09 MO-12e).
- **Withdrawn: `pending` and `fails(…)` before a declared result's field** (MO-10f). One library wrote them (TanStack
  Query's `data`), and no other library of the 190 modules covered hands out a store whose plain fields wait. A row
  that writes them is refused, with what to write: hand the field out as a function from a module of your own and
  declare it `ref` (guide/libraries.md has the six lines). **What you lose:** the checker no longer asks for a
  `loading` and an `errored` region above a query's `data`; an accessor asks for none (spec/09 MO-10d), as every
  other library's waiting value already did. An `.rx` component's prop may still be typed with the words on its
  fields.
- **Withdrawn: `renders` alone after a fn** (MO-11l: "rendered where its result is bound"). One library wrote it (a
  table, through an adapter). Leave the word out: the components the fn is given are checked each under a root of its
  own, the result is a plain value. **What you lose:** a cell component can no longer read a context of your app;
  give it what it needs through the table's cell context.
- **`renders(later)`, a prop's `renders`, `nests(component under parent)` and `outlet` are one library's** (TanStack
  Router's code-based route tree). The second library claimed for them, UI SDK's `toast()` and `<OverlayHost>`, was
  declared and used: it needs no word (`bench/coverage/ui-sdk/overlays`). They fail the bar and are to be
  withdrawn in a change of their own (it rewrites the TanStack Router example and task onto a factory of the app's
  own); they still parse, and no new row should write them.
- **A primitive's own owner, specified to the end** (spec/09 MO-10a): its cleanups run when the place it is written
  goes, the primitives' before the component's own; a failure while it is made, or later in what it made, reaches
  the `errored` region its caller is under. `runtime/test.mjs` and `compiler/test/confined.mjs` hold both.
- **`rx-verify`**: a plain field that waits or fails where it is read is a mismatch, with what to write (it asked for
  `pending`); a `ref` part that holds is not one.
- CI: the benchmark ran 31 minutes in one job once the coverage suite joined it; it is four jobs now (the tasks, and
  the coverage suite in three shards, `node bench/run.mjs --coverage-only --shard i/3`).

**Four libraries, whole** (spec/archive/rfc-declaration-types-2026-11-22.md, *A fifth round*; bench/coverage/)

Every `@solid-primitives` package on Solid 2 (98), every module of `solid-use`, and each family of Wardic and UI SDK is
now drafted whole by `rx-declare` and used by a program the suite checks, types and runs: 190 modules, 4877 rows, no
`any` of the draft's own; 120 programs. No word was added to the notation. What changed for an app:

- **A primitive from JavaScript runs in an owner of its own** (spec/09 MO-10a). A library whose server render makes
  fewer effects than its browser one (`if (isServer) return …` — sixteen of the first twenty-five solid-primitives
  packages tried) shifted the hydration keys of everything written after it: `Hydration key miss`, in an `.rx` app as
  in a `.tsx` one. It hydrates now. The call is also untracked, and a `ref` argument that is a constant is passed as a
  plain `() => "a.mp3"` rather than a memo, so a library that reads a parameter once while it is made no longer trips
  Solid's `STRICT_READ_UNTRACKED` against your component.
- **`rx-declare` drafts more of what libraries write**: a record inside a tuple result, a value-or-function option, a
  render prop generic in what it gives, Solid's own getter type as an accessor. A function of nothing that answers
  `Promise<void>` (`exit`, `requestPermission`) is a function now; it was drafted `ref`, which would have called it on
  a read.
- **`rx-verify rx-types/<package>.d.rx`** runs a project's declaration against the package it declares (it said "no JS
  module beside"), so `rx-tsc --rx-strict` can be used with them.
- **`rx-lib`**: a module's scoped stylesheet is imported by the browser entry it builds (nothing linked it); a
  signature that names another package's context through `node_modules` is refused, with the module and the key.
- **`?rx-lib` modules** (a JS host's `import { Page } from "./pages.rx?rx-lib"`) keep their module state for the page or
  the request, not for the first component that rendered them, and their ids are the server's (spec/09 MO-13h).

Shapes that still have no row, and what to write instead (guide/libraries.md): a function a primitive hands back that
the view calls (give it as a field of a record), a class you construct, one function that is two things by how it is
called, a component that is a part of a result. An element in a prop that is not `children` (`fallback={…}`) was
accepted here as the next form — a component with no props given by name — and is the first entry above.

**The vocabulary of a declaration, pruned** (spec/09 MO-8r)

A word or a form of a `.d.rx` is kept only if, without it, a correct Solid program people commonly write cannot be
written, or a mistake Solid programs really make cannot be refused — for more than one library. What one package does
is said without a word: leave the function undeclared, write a few lines of JavaScript of the app's own and declare
those, or let the library's own types say it (guide/libraries.md, *When no word says what a library does*). Eight
went, none of them released; a row written with one is refused by name, with what says it now.

- `signal init: T` on a parameter: make the signal in a module of your own, `export const persisted = (init, o) =>
  makePersisted(createSignal(init), o)`. It was the one word that changed the compiled call (`__rt.signal` is gone
  from the runtime).
- `tracked` before a function type: leave it out. A function type without `handler` was already read as that.
- `forwards` after a signature: leave it out. A `pure` fn that makes nothing hands the components in its arguments on
  to the factory it is written in.
- `joins(path)` beside `nests(…)`: leave it out. A page under a route that has the param declares it optional, as in
  TSX.
- `methods(m, …)`: write `peek` where a method's answer is read once (`routeTree: peek rootRoute.addChildren([…])`).
- `renders(root, ctx…)`: leave it out. A fn that says nothing of where it renders what it is given is read so.
- `trusted`: gone. Strict declarations (`--rx-strict`) have no opt-out in a row.
- Several rows of one fn's name: one row. A fn with several signatures is declared by one of them, and your calls are
  typed by the library's own overloads.

**Fixed**

- `<wardic.div>` — a tag that begins with a small letter and has a `.` — was compiled, with no diagnostic, as an HTML
  element named `wardic.div`. It is `UNKNOWN_COMPONENT` in both checkers, and the message gives the spelling that
  works: `import { wardic as Wardic }`, `<Wardic.div>` (spec/09 MO-11q).
- `rx-declare` fails, with the line and the parser's reason, when the crate cannot read the draft it wrote. It wrote
  `any` for every row and said so only under `--explain` (a `readonly` prop did that to a whole library: 726 `any`s).
- What `rx-declare` names of a dependency's types no longer depends on how npm laid the install out. A type of a
  package the library depends on (`import("@solid-primitives/utils").Many<T>`) was looked for from the app's folder,
  so it was named where npm had hoisted that package and written out where it had not; it is found from where the
  library is installed now, and `rx-tsc` resolves what a row names the same way (spec/09 MO-8o). The benchmark
  installs from a lockfile (`bench/package-lock.json`, `npm ci`), so a local run and CI have the same tree.

**New**

- A library written in `.rx` can be published and used from `.rx` apps and from `.tsx` Solid 2 apps (spec/09 MO-13).
  `rx-lib` (`@reactivescript/compiler`) builds a package: each module compiled for the browser and the server, the
  module an import resolves to on each side, the printed signature as its `.d.rx`, the projection's types
  (`x.rx.d.ts`) and the types of the JavaScript (`x.d.ts`), and it holds the package.json's `exports` to that layout
  (`--write` writes them). An `.rx` app is checked against the shipped `.d.rx` as against the package's source; a
  `.tsx` app gets TypeScript's checks only. The runtime has `library(factory, name)` for the JavaScript side.
- A package's module has one instance in a page, whoever imports it (spec/09 MO-13g): an `.rx` program and a `.tsx`
  host that both import it share its state (they had an instance each). `library` and `components` bind to the page's
  app — the first app made in the page; the app the runtime makes for JavaScript is the one a program's `createApp`
  then returns. A second `createApp` in a page is still a second app.
- On the server, a `.tsx` app that uses an `.rx` package (or `?rx-lib` components) renders with a plain
  `renderToString` or `renderToStream`: outside Solid's request event the state is the render's, found through the
  owner, never shared by two renders. It threw before. Used where nothing renders and no request is answered, it still
  throws, and the message says what to do.
- In a request event, a package's state lives as the request does (spec/09 MO-13g). It was under the first render's
  root: a second render of the same request (a head rendered apart, a `renderToString` inside a stream) read nodes
  the first had disposed. Now each render of the request holds the state, it is disposed when a turn of the event
  loop passes with none open, and a render that begins after that throws, saying why. `holdRequest()` (new, server)
  holds it across an `await` between two renders.
- What the server runtime reads of Solid's internals to find a render's root owner is in one file
  (`ref/compile/solid-internals.ts`), checked against Solid's public `getHydrationWriter()`: a Solid shaped otherwise
  is refused with an error naming its version, where it would have been one app for whatever owner was topmost.
  `runtime/test.mjs` asserts those internals (CI runs it). A package export used under a root made outside any render
  and any request now throws as any use outside a render does (it took the topmost owner for a render).

- A package's module that JavaScript uses first is instantiated in a root no owner holds, whose id is the module's
  name (spec/09 MO-13h): it is not disposed with the component that first read it, and its nodes have the server's
  ids wherever the first use is.
- A `.d.rx` that begins `//@ signature <module>.rx` is the printed signature of a compiled `.rx` module, and is read
  as one wherever a JS import finds it (beside a relative module, or a package's): absent `rejects(…)` is nothing,
  sources, equations, actions, contexts with relative keys, `catches`, `shape(…)` are the signature's. The compiler
  writes the line on every signature it prints (the header comment it wrote before is gone). A `.d.rx` without it is
  a JS module's declaration, as before. The tree-sitter grammar reads such a file.

**Changed**

- The record after a component's props' type is held to that type (spec/13 TY-6f, 09 MO-8o). `props: P & { onChange?:
  handler (v: Option) => void }` was checked as `P & NoInfer<{ … }>`, which an intersection satisfies whatever the record
  says. `rx-tsc` now checks each field of the record on its own: it names a prop the type has, and the type it is written
  with is one the library's type for that prop takes (the same, or narrower). Otherwise `DECLARATION_MISMATCH` on the
  row, naming the prop and both types. A declaration with a retyped or misspelt field in such a record, accepted before,
  is refused.
- `rx-declare` writes no `any` of its own for a module with types, for any export (spec/09 MO-8q, extended): a type
  parameter's bound is written out however long, a part with no name is its place at the row's type parameters
  (`Parameters<typeof import("kit").f<T>>[1]`), a predicate is written as the library writes it, options a row cannot
  write field by field are the type the library declares, a result the library calls `JSX.Element` is a component's
  though the app's project cannot resolve it, a function of nothing that gives an element is `() => View`, and a row
  with a bound that has no name is its last signature with each such part by its place. `--readings <export>` prints
  each reading of a row and TypeScript's answer. The library's own `any`s inside a type it names are reproduced (they
  were counted against the row, which then dropped the type). `bench --check` drafts every export of each module its
  tasks declare and fails on an `any` of the draft's, or on more parts said by place than the scorecard records.
  Generated declarations are redrafted (draft 6).
- The tree-sitter grammar reads a member of an import type, `import("pkg").Types["error"]`.
- A declared component's props may be a type, with the fields that carry words in a record after it (spec/09 MO-8o):
  `export component Dialog(props: import("@ui-sdk/solid/dialog").DialogProps & { onOpenChange?: handler (open: boolean,
  details: DialogOpenChangeDetails) => void }) provides(dialog)`. The checker reads the record as it read a record of props; a
  prop it does not list is passed as any undeclared prop is. TypeScript reads the intersection; the boundary check
  (TY-6) finds the row's type parameters from the type alone. Props that are a union of records are written as they are.
- `rx-declare` writes a row's types from the library's own declaration (spec/09 MO-8o): the annotation of each parameter,
  result and prop, with every name rewritten to a module the app can import it from — any subpath the package exports
  (`@formisch/solid/v2/internals`), the packages it depends on — under the name it has there (a bundle's `Store$1` is
  `BaseStore`). A result the library names is written by that name unless its parts say something the checker reads; a
  component's props are its props type and the fields that carry words; a fn with several signatures has a row for each;
  a generic method is written at its type parameters' defaults. Generated declarations are redrafted (draft 5).
- `any` is the library's, or it is not written (spec/09 MO-8q): a `.d.rx` holds `any` only where the library's own type
  has it, reproduced as it is; `unknown` stays `unknown`. `rx-declare --explain` reports the library's `any`s and the
  draft's apart, with the parts said by place; `--causes <file>` writes them by row. `bench --check` counts inherited
  and introduced `any`s and by-place parts for each task, fails on an introduced `any` that is not on
  `bench/any-allowlist.json`, and on any of the numbers rising.
- A declared component may have type parameters, as a declared fn may (spec/09 MO-8d): `export component
  Picker<Option>(props: { value?: Option; options: Option[]; onPick?: handler (v: Option) => void })`, on a member
  component too. It was a parse error, so a generic component's props could only be `any`. The checker reads none of
  it; the declaration's `.d.ts` and the boundary check (TY-6) carry it.
- `rx-declare` names a library's types where it wrote `any` (spec/09 MO-8m): another package's type by
  `import("<package>").T`, the module's own by an alias with its bounds, a row's type parameters as the library
  declares them, a callback by its own signature, a conditional or mapped type as the library computes it, an internal
  type by its place. Each row is checked against the module before the draft is written, and one TypeScript does not
  hold is written as before, so a draft passes `rx-tsc` as it stands. `--explain` says why each `any` left is one;
  `--any` drafts as before. Generated declarations are redrafted (draft 4).
- `rx-declare --source [<checkout>]` reads the library's own TypeScript source — a checkout, the `src/` the package
  publishes, or the sources its source maps carry — and writes what it shows of the words types cannot (`handler`,
  `ref`, `uses`, `provides`, `instantiates`, a result that undoes the call; a callback called inside a computation,
  which takes no word) as `// SOURCE` comments above
  the rows, each with its file and line (spec/09 MO-8n). It never writes a word into a row.
- Values the checker confines have a closed set of operations (spec/09 MO-10k, spec/08 CN-7d). A JS result whose
  fields wait or fail is read by the fields its declaration names: `q.valueOf()`, `q.toJSON()`, an undeclared field and
  `q[k]()` are `RESULT_AS_VALUE`. What is called on a library's draft is a method of plain data; a callback given to one
  (`d.items.forEach((row) => { … })`) has parameters that are places of the draft, an iterator read out of one is kept
  as an iterator over copies, and any other method is `DRAFT_ESCAPES`. A method keeps nothing of a `renders` value only
  when it is given no part of that value. A call through a record, an array or a call
  (`box.read()`, `fs[0]()`, `mk()()`) reads what the closures it may call read (`SNAPSHOT_KEPT`, `SNAPSHOT_ARGUMENT`).
- `@rx-types/solid-js` (in `declarations/solid-js`): the declaration of Solid itself, found as an `@types` package is
  (09 MO-8k): `createStore` with its draft setter, `snapshot`, `merge`, `omit`, `flush`.
- `rx-declare` types a result a step at a time: a disposer as `() => void`, a small object by its fields (an accessor
  `ref`, a function by what it answers), a class instance by the methods that answer nothing or a promise; an accessor of
  an options object lists its callbacks; the module's own types are named; a generic type is declared with its
  parameters. Generated declarations stay types-only.
- A function field of a declared result that answers a promise (`mutate`, `refetch`) and is not awaited in reactive
  scope is `IO_IN_REACTIVE` (09 MO-10b): `{rename.mutate(v)}` in a view started the mutation on every computation.
- A `draft(…)` equation with a declared type types its draft by it (`sel: Record<string, boolean> = draft({}) { … }`
  was a TypeScript error on `d[k]`).
- A function a context provides or a prop is given is read by its declared type, as a method of a JS result is (09
  MO-10b): one that answers nothing (`add: (id: string) => void`), or a promise of nothing, is called for what it
  does, so `{c.add(id)}` in a view and `onClick={c.add(id)}` are refused — `ACTION_CALLED_IN_OWNED_SCOPE` where every
  provision the module writes gives the field an action, else `IO_IN_REACTIVE`. A prop declared a primitive
  (`title: string`) holds no part of a confined value.
- `GUESS_OUTSIDE_HOLD` also refuses a guess in a run that starts nothing to wait for (06 AC-3): no `await`, `refresh`,
  `affects`, write or call of its own, so the guess would be taken back in the instant it is made. New advice,
  `GUESS_AFTER_AWAIT`: an action's first guess written after an `await`.
- `MUTATION_IN_PLACE` covers what a JS component hands its view (`view (list) { … }`): the library's own state.
- A render prop declared optional (`children?: (items: T) => View`) may be left out: `<Select.Listbox />`.
- Writing through a row found in a store's draft (`let t = d.items.find(…); t.done := true`) is still refused — the
  local is a copy — and the message now says so and gives the two ways to write the row.
- A value `renders` checked where it is bound may be given to a component that keeps it (09 MO-11l): shadcn/ui's
  `<DataTablePagination table={table} />` is accepted. A component keeps a prop when its body lets no value that may
  hold a part of `props.<field>` out (a prop of a component that does not keep it, a provision, a source, an export, a
  thrown value, a call that may keep it); its signature says so, `keeps(table)`, for importers. A component that lets
  it out is still `RENDERS_ESCAPES`, at the application, with the line where it leaves; a JS component never keeps.
- A closure given to a closure is called by it (02 E-10): `pick = (o) => o.total()`, then `createStamp(pick(fmt))`,
  reads what `fmt.total` reads, and so does `apply = (g) => g()` given `total`, a parameter handed on to another
  closure, and a closure the callee gives what it reads. These froze a value; they are `SNAPSHOT_ARGUMENT` /
  `SNAPSHOT_KEPT`. A slot the argument's literal names stays that slot (`(o) => o.name` reads no closure).
- A closure's parameter may have a function type: `(g: () => string) => g()` (it was a `PARSE` error).
- The loop `for (const x of xs) { … }` visits what `xs` held when it started, as the spec said; it compiled to a loop
  over `xs` itself, which a turn could lengthen.
- A record result with no accessor part is the library's own object, not a copy with a getter per declared field.
- A declared fn whose result hands out drafts (`createStore`) is a primitive: its setter is io.
- `catch` follows only an `await`: `await f(x) catch (e) => alt` makes a matching rejection the answer. A `catch` after
  anything else is the new compile error `CATCH_NOT_ON_AWAIT` (R-f-4). Show a failed value with an `errored` region
  where it is read; in a handler or action, read it inside `try { … } catch (e) { … }`; write validation as a value
  (`""` or a message), not a thrown class.
- `UNGUARDED_SNAPSHOT` (R-8) looks through components: a callback prop given to a component, and a component's handler
  that reads `props.f`, are checked against what each site passes and what the component's regions show. A click that
  reads a list its region never shows (another column's cards, say) is now a compile error instead of a failure thrown
  out of the click. A `disabled` that reads the value only behind `&&` or `?:` covers it only where the site's props
  make that read.

**Fixed**

- A declared component's prop may be `readonly` (`export component Group(props: { readonly id?: string })`, spec/09
  MO-11a): it was a parse error, and `rx-declare` then wrote every row of such a library with `any` (Wardic: 726).
- `bench/`: Kobalte's two tasks are gone for now, and three libraries are in: `ui-sdk-dialog` (`@ui-sdk/solid`),
  `wardic-motion` (`@wardic/solid`) and `solid-use-primitives` (`solid-use`). `compiler/test/kobalte.mjs` and
  `examples/kobalte` are `compiler/test/wardic.mjs` and `examples/wardic`. What the three libraries' declarations
  could not say is in `spec/archive/rfc-declaration-types-2026-11-22.md` (*A fourth round*).
- `compiler/test/vite.mjs`: the dev servers poll for changes. "styles (dev): after the edit" failed on macOS, where the
  file watcher reports a project copied just before the server started as a late burst and drops an edit made then.
- `affects` on a keyed or structured source that takes a guess threw `INVALID_AFFECTS_TARGET` in a dev build, so the
  action never reached its `await`, and did nothing in a production build, so `pending?` stayed false (#50,
  S-affects-keyed).
- A keyed source that takes a guess (`source rows key id = q.rows`) merges each answer by key instead of replacing every
  row, so a row's readers re-run only when its own leaves change (#51).
- The guide's action example (`guide/async.md` §3) lost an error thrown before the first `await`: the `onFlush` clear
  ran after the catch. The catch now writes the error through `onFlush` as well (#52).
- A `catch` expression read with no observer (a component `fn` called from a handler or an action) built a fresh error
  boundary, which had no value while a `refresh` was out, so the click threw `NotReadyError` and was lost. It is now a
  snapshot: the committed value, or the alternative on a matching failure (R-8, S-catch-snapshot).

**New**

- `bench/`: a representative-task benchmark over the Solid ecosystem's libraries (Formisch, TanStack Query, Router,
  Start and Table, UI SDK, Wardic, solid-use, Solid's store). Each task is a good program (accepted by both checkers, typed by the
  library's types, run in Chromium) and one-line mistakes that must be refused. `node bench/run.mjs`; CI holds the
  scorecard.
- A whole query result can be passed to a component whose prop's type keeps the fields' rows:
  `props: { query: { data: pending fails(Error) T; status: string } }` (MO-10f).
- A component that gives a prop on to a provider that renders it (`<RouterProvider router={props.router} />`) renders
  it in turn: a router can be wrapped in the app's own frame, in any module (MO-11o).
- A store updater can have a name: `bump = (d) => { d.done := d.done + 1 }`, then `setTodos(bump)` (MO-10i).
- A part of a `renders` value that its declaration types as a primitive (`getPageCount: () => number`, a row's `id`)
  is passed to a child or a callback as it is, with its type (MO-11l).
- `MUTATION_IN_PLACE` (W-1a): `rows.push(x)`, `props.items.sort()` and the like on the value of a source, an equation,
  a prop or a row.
- `DISPOSER_DROPPED` (EF-5a): a declared JS call whose result is `() => void`, dropped. The type is read through a
  name its declaration file gives it (`export type Unsubscribe = () => void`) and TypeScript's `VoidFunction`; a
  subscription object counts (`{ unsubscribe: () => void }`, and `dispose`, `destroy`, `disconnect`, `stop`, `cancel`,
  `close`); and the local it is bound to must be used on every path (`if (on) { return () => { stop() } }` drops it
  where `on` is false; `let later = stop` keeps it only as far as `later` is used). `rx-declare` drafts such a result
  as `() => void`.
- `DUPLICATE_KEY` (ST-4d): two rows of a keyed list written with one key.
- A handler attribute given a call of something io (`onClick={save()}`) is refused (SC-4); a method declared to answer
  nothing is io where the view computes (MO-10b).
- A component a JS host renders (`?rx-lib`) is checked under a root of its own in a whole-program build (CP-4d).
- Advice: `rxc check` lists `advice` beside its diagnostics, never an error. `ASYNC_WATERFALL`: a question awaited
  after another whose answer it does not read.

- `ARGUMENT_COUNT` (AC-1f): a call of an action declared in the module with another number of arguments than its
  parameters is refused.
- `props` in a component declared without props (`component C()`) is `UNBOUND` (RG-4b); it read `undefined`.
- `guide/async.md`: "One store over the server"; the `GUESS_WHILE_LOADING` advice says what holds when a selection
  changes while a guess is out (05 DV-22).

## 0.3.1

**New**

- Spread attributes in markup, `<button {...rest}>` and `<Inner {...rest} />`, lowered to Solid's spread and `merge`:
  later attributes override, and each field keeps updating (07 §4, S-surface-5).

## 0.3.0

`@reactivescript/compiler`, `@reactivescript/runtime`, `@reactivescript/language-server` and the editor extension,
together.

**Breaking**

- `UNGUARDED_SNAPSHOT` (R-8) is stricter: an `errored` region or `disabled` covers a failure only when it reads the
  value. A region whose content reads `x` only under `pending? x` never shows its fallback, so it no longer counts
  (#58).

**New**

- Solid libraries (MO-10): declare a primitive once in a `.d.rx` (`export pure fn createToggle(v: boolean): [ref
  boolean, (v: boolean) => void]`) and use it like .rx: it is called once, `ref` arguments go in as accessors, readers
  are read without a call, and setters are io. A package's `.d.rx` sits beside the file its import resolves to.
  `guide/libraries.md` (#57).
- The guide (shipped in `@reactivescript/compiler`) places data by its lifetime: what a visit, a write or the screen
  needs, with a module only for data whose writes outlive their page (#58, #59).

**Fixed**

- `refresh` of a keyed equation re-asks it. It used to re-ask nothing in compiled code (#58).

## 0.2.0

`@reactivescript/compiler`, `@reactivescript/runtime`, `@reactivescript/language-server` and the editor extension,
together.

**Breaking**

- `optimistic` is now `guess` (`guess todos := …`), and errors clear with `onFlush` (#47). `optimistic` is no longer
  a keyword.
- A new check, `GUESS_WHILE_LOADING` (AC-3a): a guess written before its value has been shown is an error (#53).

**New**

- `rx-tsc`, in `@reactivescript/language-server`: TypeScript's `tsc` with `.rx` files in the program, for CI (#41).
- `else if` in markup: `{if a { … } else if b { … } else { … }}`.
- A guess over an equation, as Solid's `createOptimistic(fn)` (#48).
- Destructuring (RG-4b): live in declarations, a snapshot in `let`, with rest (#49).
- Parse errors are coded and name the JS or React habit they come from; every code has a page in
  `guide/diagnostics.md`, linked from Vite, `rx-tsc` and the editor (#42).

**Fixed**

- A relative JS import (`import pure { f } from "./util.js"`) compiles to an ES import. It used to fail as "not in
  the scenario prelude", so a package.json `#imports` alias was needed. `./api` is still the app's injected API.
