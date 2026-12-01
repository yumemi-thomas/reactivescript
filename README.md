<img src="assets/logo.svg" width="96" height="96" alt="">

# ReactiveScript

A small language for reactive UIs that carries
[Solid](https://github.com/solidjs/solid) 2.0's reactive semantics as
*language* semantics, and checks them before your code runs. Files are `.rx`;
they compile to plain Solid 2.0.

> **Status:** experimental, 0.1. The spec, its scenarios and the compiler
> still change often, and releases follow Solid 2.0's release candidates. See
> [CONTRIBUTING.md](CONTRIBUTING.md) to run the suite or propose a change.

## Status after review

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
K-2, M-2, M-3, M-4, K-3, S-1, and round L's open items L-A1, L-A2, L-B, L-C:
[spec/archive/known-limits-2026-11-29.md](spec/archive/known-limits-2026-11-29.md), section *Round L / re-check 11*.
The limits kept from earlier rounds (3, 8, DEV-8f, R1–R13) are in the same file; R1 is closed for `@solidjs/router` and `@tanstack/solid-query` since 2026-12-01 (section *the honest-words round*).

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

## Why

In Solid you already write UIs as derivations over signals. Most of what goes
wrong is a *shape* mistake: writing to something that should be derived,
writing during a computation, reading async data with no loading or error
boundary above it, leaking a value past the owner that created it. Solid's
dev runtime warns about many of these when they happen. ReactiveScript makes
them things the compiler refuses, the way Rust refuses a borrow, so the
program that runs is one where those mistakes cannot happen
([spec/08](spec/08-constraints.md), [spec/99](spec/99-diagnostics.md)).

That is a claim about what is written in `.rx`. At a JavaScript library the
checker reads the library's declaration, and what is checked there is what
the declaration says:

- **Out of the box**, a library is declared by a draft generated from its
  TypeScript types, with the words its code proves and no other. That is
  enough to use it as its documentation shows and to catch what types and
  code show: a prop or an option typed as a function that answers nothing
  takes a handler that writes (a controlled Tabs, Select or Dialog, a
  mutation's `onSuccess`), one that answers a value takes a pure function,
  a primitive made in a handler is refused, and every type is the library's
  own.
- **Not checked on a draft:** what no type shows — which context a hook
  reads, and which field of a result waits or fails where it is read. A
  router's hook outside its router and a query's `data` read with no
  `loading` or `errored` boundary are accepted, as in TypeScript, and
  `rx-tsc` says so in a note that names the hooks.
- **With the words:** those checks cost the words that ask for them, written
  in the project's `rx-types/<package>.d.rx`, which is read over the draft
  and restates nothing of it ([spec/09](spec/09-modules.md) MO-8y):

  ```rx
  export context queryClient
  extend component QueryClientProvider provides(queryClient)
  extend fn useQuery: { data: pending fails(Error) } uses(queryClient)
  ```

  With these three rows a query read with no `errored` boundary, or used
  beside its provider, does not compile.

The checks are static, and no static check is replaced by a run-time one
([spec/08](spec/08-constraints.md) CN-3b). Where only a run can know, a
development build adds two of its own beside Solid's: a keyed list given two
rows with one key that a run computed is named on the console (`DUPLICATE_KEY`'s
data half, [spec/06](spec/06-stores.md) ST-4d), and a value lent to a
JavaScript function refuses to be changed (MO-10i); a production build has
neither. Two things the runtime does are in both builds, because what they
keep from happening was production's: an effect whose apply runs 1,000 times
before the page gets a turn — a loop the checker cannot see — is stopped and
named (`EFFECT_LOOP`, [spec/02](spec/02-core.md) C-3c), and what a JavaScript
function is lent is a copy of its own (MO-10i). A JavaScript component's
callbacks are the library's to call, and Solid's own run-time checks are the
backstop there. A `.rx`
program compiles to ordinary Solid 2.0 code over a small runtime of Solid's
own primitives ([spec/11](spec/11-compiler.md)). In three places a rule is
kept by construction instead of by refusal, and there the compiled code does
a little more than hand-written Solid would: a value read out of a library's
draft is a copy, a JS result with an accessor among its parts is read
through a getter per part, and a loop runs over the values its list held
when it started ([spec/09](spec/09-modules.md) MO-10i, MO-10b;
[spec/07](spec/07-surface.md) §5).

A `.rx` program can use the Solid ecosystem's libraries through their
declarations ([spec/09](spec/09-modules.md), [guide/libraries.md](guide/libraries.md)).
What the compiler enforces there is Solid's — reactivity, ownership, and
the contracts a declaration states in words any library can write — and
never one package's own rules, which stay that package's tooling's
([spec/08](spec/08-constraints.md) CN-8). Where JavaScript renders the
`.rx` components — a file-based router's route tree — one declaration says
what it does with them, and a page is checked under its layout, the
router and what the app's own component has around the router, with the
router's own generated types ([spec/09](spec/09-modules.md) MO-14;
`examples/tanstack`). That declaration is read off the router's own tree
and refused when it falls behind (MO-14g); the route files themselves are
`.rx` with `filesystem-routing`, and an app is served and hydrated by
Solid's own start mode ([spec/11](spec/11-compiler.md) CP-4d;
`bench/tasks/start-mode`).

The other way works too: a library written in `.rx` is built once
(`rx-lib`) and published as a package that an `.rx` app is checked against —
by the signature the compiler printed for it, never a declaration written by
hand — and that a Solid 2 app in TypeScript imports as an ordinary Solid
library, with TypeScript's checks and no others ([spec/09](spec/09-modules.md)
MO-13, [guide/libraries.md](guide/libraries.md)).

It is also meant to be easy for an AI to write correctly. The rules are
small and explicit, and each checker error names the rule it enforces and usually the fix. We
test that directly: fresh agents given only the spec wrote the apps in
[`examples/ai`](examples/ai) and [`examples/ai2`](examples/ai2) cold and
predicted 70 of 71 frames of their behaviour before running them
([examples/README.md](examples/README.md)).

## A taste

Three kinds of names do all the work:

- `source x := 0` is state. Only a source can be written, with `:=`.
- `y = x * 2` is an **equation**: it is always true, and recomputes when
  what it reads changes (E-1).
- Writes happen only in imperative scope: an event handler or an `action`
  (W-1, W-2).

```rx
export default component Counter() {
  source count := 0
  double = count * 2

  <button onClick={() => { count := count + 1 }}>{count} × 2 = {double}</button>
}
```

Write to the equation instead, `double := 4`, and the checker refuses it:

```
counter.rx:5: error WRITE_TO_NON_SOURCE [W-1] double is an equation: only sources are written
```

Async is an `await` in an equation. The compiler tracks that the value can be
pending and can fail, so it asks you to say what to show in both cases:

```rx
import pure { fetchUser } from "./api"   // createApp({ api: { fetchUser } }), typed by an api.d.ts beside it; `pure`: safe to call from an equation (R-io-4)

export default component Profile() {
  source id := 1
  user = await fetchUser(id)              // re-asked whenever `id` changes

  <section>
    <button onClick={() => { id := id + 1 }}>Next</button>
    {errored fallback(e) { <p>Couldn't load: {e.message}</p> } {
      {loading fallback { <p>Loading…</p> } {
        <h1>{user.name}</h1>
      }}
    }}
  </section>
}
```

Leave out the `errored` boundary and it does not compile (this is `.rx`'s own
`await`; a library's data is held to the same once its declaration says
which field fails, as above):

```
profile.rx:10: error UNHANDLED_FAILURE [R-f-5] a reader of user.name (in <Profile>) can fail with Error and no catch or errored boundary above it discharges Error — show it where it is read: `errored fallback(e) { … } { … }` around the reader (or `await … catch (e) => …` at the await, to make the rejection an answer)
```

Beyond this the language has structured stores with per-path writes
([spec/06](spec/06-stores.md)), optimistic updates and held values while new
data loads ([spec/05](spec/05-holds.md)), modules that own their state and
export actions to change it ([spec/09](spec/09-modules.md)), streamed SSR with
hydration ([spec/10](spec/10-server.md)), `server fn` for code that runs on
the server ([spec/12](spec/12-server-functions.md); in a Vite app it needs
Solid's server-function pass, `solid({ serverFunctions: true })`, and a build
without it fails), scoped `<style>`
([spec/07](spec/07-surface.md)), and types checked by TypeScript through a
TSX projection ([spec/13](spec/13-types.md)). For whole apps, start with
[`examples/todo.rx`](examples/todo.rx) and
[`examples/signup.rx`](examples/signup.rx).

## What's here

| | |
| --- | --- |
| [`spec/`](spec) | the language, as numbered rules |
| [`scenarios/`](scenarios) | about 100 executable cases: program, actions, expected frames, accepted or refused |
| [`examples/`](examples) | real apps in `.rx` |
| [`ref/`](ref) | the reference implementation in TypeScript: interpreter, checker, compiler, and runners that check every scenario against Solid itself |
| [`compiler/`](compiler) | the production compiler, a Rust crate (`rxc`) built on Solid's own compiler; also the npm package `@reactivescript/compiler` with a Vite front end |
| [`runtime/`](runtime) | `@reactivescript/runtime`, the small layer compiled `.rx` calls over Solid |
| [`tooling/rx-language-server`](tooling/rx-language-server) | the `.rx` language server: TypeScript's hover, go to definition, rename, completion and type errors on `.rx`, plus the checker's diagnostics with their rules |
| [`tooling/vscode-rx`](tooling/vscode-rx) | the VS Code extension: highlighting, and the language server |

## Install

ReactiveScript 0.1 is experimental. It runs on Solid 2.0 as the repository
pins it (`ref/SOLID_NEXT`: solid-js 2.0.4), so expect breaking changes as it
follows Solid's releases.

**In a Solid app (Vite).** Install the compiler and the runtime beside Solid
2.0 (the runtime because `main.js` below imports it; an app whose entry is an
`.rx` page, as in Solid's start mode, lists the compiler alone). Name Solid's
version: npm's `next` tag is an older release candidate (2.0.0-rc.23 on
2026-11-29), and `latest` is the release the suites run on:

```sh
npm i solid-js@^2.0.4 @solidjs/web@^2.0.4 @reactivescript/runtime
npm i -D vite @solidjs/vite-plugin@^3.0.1 @reactivescript/compiler
```

Keep `solid()` in `vite.config.js` as it is. Solid's Vite plugin
(3.0.1 or later, as `bench/tasks/start-mode` installs it) finds the compiler
and compiles `.rx` on its own (spec/11 CP-7).

```rx
// src/app.rx
export default component App() {
  source count := 0
  doubled = count * 2
  <button onClick={() => { count := count + 1 }}>{count} × 2 = {doubled}</button>
}
```

```js
// src/main.js
import { createApp } from "@reactivescript/runtime";
import main from "./app.rx";

const app = createApp({ root: document.getElementById("app") });
app.mount(main(app));
```

**In an editor.** Install the ReactiveScript extension (publisher
`solidjs`) from the VS Code Marketplace, or from Open VSX for Cursor
and VSCodium. It brings highlighting and the language server. Other editors
can run the language server on its own: `npx @reactivescript/language-server
--stdio` ([`tooling/rx-language-server`](tooling/rx-language-server)).

**In CI.** Vite compiles `.rx` without type-checking it, as it does `.ts`.
`rx-tsc` is `tsc` with `.rx` in the program: the same check the editor runs,
plus the checker's errors with their rules.

```sh
npm i -D @reactivescript/language-server typescript
npx rx-tsc --noEmit
```

It reads `tsconfig.json`, whose `include` must name the `.rx` files
(`"include": ["src"]` or `["src/**/*.rx", "src/**/*.ts"]`), with Solid's JSX:
`"jsx": "preserve"`, `"jsxImportSource": "@solidjs/web"`.

How releases are made: [`tooling/RELEASING.md`](tooling/RELEASING.md) and
[`compiler/README.md`](compiler/README.md).

## Try it

You need Node 22 or later. The checker and the interpreter run straight from
the repo with no install:

```sh
git clone https://github.com/solidjs/reactivescript && cd reactivescript
node --experimental-strip-types ref/check.ts examples/todo.rx   # check a program
node --experimental-strip-types ref/run.ts                      # run every scenario
```

Running the scenarios on Solid itself needs Solid's `main` branch built from
source (pnpm and a Rust toolchain); see [CONTRIBUTING.md](CONTRIBUTING.md) and
[`ref/README.md`](ref/README.md). The compiler builds with Cargo
([`compiler/README.md`](compiler/README.md)). To try an unreleased editor build, install a `.vsix` from a run of the
repository's `editor` workflow, or build one
([`tooling/vscode-rx/README.md`](tooling/vscode-rx/README.md)).

## Reading the spec

The spec is the product: every behaviour claim is a numbered rule or a
scenario. A good order for a first read is
[00 vocabulary](spec/00-vocabulary.md) (each term mapped to Solid's),
[01 scopes](spec/01-scopes.md), [02 core](spec/02-core.md), then
[07 surface](spec/07-surface.md) for the syntax and
[08 constraints](spec/08-constraints.md) for what the compiler refuses.
Semantics come from Solid 2.0 (`solidjs/solid@next`); where this spec departs
from Solid it records a `DV-n`.

### Layout

```
spec/
  00-vocabulary.md     the nouns; each mapped to its Solid 2.0 term
  01-scopes.md         reactive vs imperative scope; lexical inheritance
  02-core.md           the synchronous calculus: syntax, static rules, instants, pre, causality
  03-regions.md        ownership, disposal, escape
  04-rows.md           effect rows: pending, lane, io, fails; inference
  05-holds.md          the two-version store; Solid's F-1…F-12 restated over the calculus
  06-stores.md         structured types, paths, draft, key/reconcile, follows
  07-surface.md        concrete syntax — written LAST
  08-constraints.md    what the compiler refuses, how, and the escape (Rust stance)
  09-modules.md        .rx modules: what an import binds, the value boundary, signatures
  10-server.md         SSR as the streamed mount; what runs where; hydration; what crosses
  11-compiler.md       the production compiler: a crate on solidjs-compiler; the one seam it needs
  12-server-functions.md  server fn (io inferred, the call site decides); the server and client rows; the wire
  13-types.md          types: the program projected to TSX and checked by TypeScript
  99-diagnostics.md    Solid 2.0's diagnostic table, each code binned: unwritable / static / runtime
scenarios/             one file per scenario: program, action, frames, compiles-or-rejects
ref/                   interpreter, checker, Solid oracle, compiler and server runner (TypeScript) — all run scenarios/
```

### Discipline

1. **Core before holds.** `02-core.md` is finished and `ref/` passes its scenarios
   before `05-holds.md` opens. The two are separate documents on purpose.
2. **Rules and screens, not prose.** Every claim is a numbered rule or a scenario
   (program → action → frames → verdict). A section that cannot be written that
   way is not ready.
3. **One grammar.** `07-surface.md` is the concrete syntax; `ref/` parses it
   and every scenario is written in it. `02-core.md §1` keeps the abstract
   syntax the rules are stated over.
4. **Solid's fundamentals are upstream.** `05-holds.md` inherits
   `packages/signals/docs/RULES-FUNDAMENTALS.md` from `solidjs/solid@next`. An
   open question there (Q-n) is open here; this spec does not rule on it.

### Rule IDs

- `V-n` vocabulary (00) · `SC-n` scopes (01)
- `E-n` equations · `W-n` writes · `C-n` causality · `P-n` properties of an instant · `EF-n` effects · `IO-n` io (02)
- `O-n` ownership · `RG-n` regions · `PT-n` portals (03)
- `R-n` rows · `R-f-n` failures · `R-io-n` io (04)
- `H-n` holds, each citing the Solid `F-n` it restates; `DV-n` divergences from Solid, recorded per scenario (05, 10)
- `ST-n` stores · `AC-n` actions (06) · `CSS-n` scoped styles (07) · `CN-n` constraints (08)
- `MO-n` modules (09) · `SV-n` server (10) · `CP-n` compiler (11) · `SF-n` server functions (12) · `TY-n` types (13)
- Diagnostics keep Solid's codes (`UNHANDLED_FAILURE`), binned in 99.

Scenario IDs: `S-<area>-n` for the areas above (`S-core`, `S-region`,
`S-hold`, `S-store`, `S-action`, `S-fail`, `S-module`, `S-server`, `S-sf`,
`S-types`, …), `S-solid-n` for a port of Solid's `SCENARIOS.md` `S-n`, and
`S-app-*`, `S-ai-*`, `S-ai2-*` for the example apps under `examples/`.

### References

- **Revisiting ReactiveScript** —
  <https://hackmd.io/@0u1u3zEAQAO0iYWVAStEvw/BktlDvq9R>. Earlier thinking
  (before TSRX), kept for the record; later decisions supersede it where
  they differ. The case for the language as *strictness*, narrowed to two
  concerns, and where this spec answers each:
  - *Signals vs stores* — one `source`, atomic or structured behind a signal
    slot (06 ST-1, ST-2a); a mutable derivation is a `draft` (ST-3, its
    `$project`); `$memo` is an equation (E-1), `$async` an `await` in an
    equation's tail (R-1).
  - *Read vs write* — writes only in imperative scope (W-1, W-2), only by
    the declaring region or what it nests (W-5, O-4); an imported source is
    read-only and is written through the actions its module exports (09
    MO-2a).
  - *Reactivity crossing a function boundary* (its open question: what a
    `$` function may return) — reactivity is a property of names, not
    values: a `ref` parameter takes an equation by reference (E-9), an
    instantiating `fn` runs once and its tail is bound as an equation in
    the caller (03 RG-6), and a writer crosses only as an `action` the
    tail carries (`{ value: n, inc }`), never as a setter.
  - *Superset of `.tsx`, no SFCs* — superseded: expressions and JSX are
    TS's verbatim and a file is a module (07 §1); declarations are keywords
    (`source`, `x = e`), as 07 rules.

## License

[MIT](LICENSE)
