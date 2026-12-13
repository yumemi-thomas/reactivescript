<img src="assets/logo.svg" width="96" height="96" alt="">

# ReactiveScript

A small language for reactive UIs that carries
[Solid](https://github.com/solidjs/solid) 2.0's reactive semantics as
*language* semantics, and checks them before your code runs. Files are `.rx`;
they compile to plain Solid 2.0.

> **Status:** experimental, 0.1. The spec, its scenarios and the compiler
> still change often, and releases follow Solid 2.0's release candidates. See
> [CONTRIBUTING.md](CONTRIBUTING.md) to run the suite or propose a change.

## Status

Experimental. Eleven review rounds measured the compiler against five fixed criteria (soundness, correct code
refused, hand-written words, regressions, cost); the scorecard, the known limits and what changed after each round
are in [STATUS.md](STATUS.md) and [spec/archive/known-limits-2026-11-29.md](spec/archive/known-limits-2026-11-29.md).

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
- **Not checked on a draft:** what no type shows — which hook reads a
  context, and which field of a result waits or fails where it is read. A
  draft declares each context the package makes with no default (`export
  context router`, `export context queryClient`) but says of no hook that
  it reads one, so a router's hook outside its router, or a TanStack Query
  hook outside `QueryClientProvider`, compiles. What happens at run time is
  the library's, and nothing of Solid's is counted on to stop it: TanStack's
  `useMutation` outside its provider does nothing, in both builds, with no
  message (re-check 15). rx-tsc's note names the hooks the draft saw read a
  context; `extend fn useMutation uses(queryClient)` in the app's
  `rx-types/` makes the checkers refuse it. The repository ships no library's words (only Solid's own,
  `@rx-types/solid-js`): a library's words are yours, and later its
  maintainer's.
- **With the words:** those checks cost the words that ask for them, written
  in the project's `rx-types/<package>.d.rx`, which is read over the draft
  and restates nothing of it ([spec/09](spec/09-modules.md) MO-8y):

  ```rx
  extend component QueryClientProvider provides(queryClient)
  extend fn useQuery: { data: pending fails(Error) } uses(queryClient)
  ```

  With these two rows a query read with no `errored` boundary, or used
  beside its provider, does not compile. Where a word is missing for a
  program to compile — a callback the library calls later (`onSuccess`), a
  router that renders its routes inside their layout, a class whose instance
  lives with the component — the refusal prints the row to paste and the
  file to paste it into. (`uses(queryClient)` holds of an app that passes
  no client of its own: `useQuery(opts, () => client)` reads none, and with
  the word that call is refused.)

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
without it fails; a client-only app's are answered in production by the server
Solid's client start mode builds, `start: { nodeServer: true }`, not by `vite
preview`: [guide/libraries.md](guide/libraries.md)), scoped `<style>`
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
pins it (`ref/SOLID_NEXT`, a commit of Solid's `main` after the 2.0.4
release), so expect breaking changes as it follows Solid's releases.

**npm's packages are behind this repository.** `@reactivescript/compiler`,
`@reactivescript/runtime` and `@reactivescript/language-server` 0.3.1 on npm
date from 2026-11-13 and predate this guide (`reads`, the shared
declarations, `FALSE_WORD` and the rest of the CHANGELOG's *Unreleased*). Until
the next release, install from a checkout, as below.

**1. Pack the packages from a checkout.** You need Node 22 or later and a Rust
toolchain ([rustup](https://rustup.rs); the script adds the
`wasm32-unknown-unknown` target). The first build of the compiler takes a few
minutes.

```sh
git clone https://github.com/solidjs/reactivescript && cd reactivescript
node scripts/pack-local.mjs
```

It builds the compiler (with this machine's native binary inside its tarball:
a plain `npm pack` of `compiler/` has none, as a release takes the binary from
a platform package), the runtime and the language server, and packs them, with
Solid's shared declaration (`declarations/solid-js`), into `.out/local/`. It prints the
two install lines below with its paths filled in. Nothing is published.

**2. Install them in a Vite app** (`npm create vite@latest my-app -- --template
vanilla`, or your own), `RX` being the checkout's `.out/local`:

```sh
npm i --legacy-peer-deps solid-js@2.0.4 @solidjs/web@2.0.4 $RX/reactivescript-runtime-0.3.1.tgz
npm i -D --legacy-peer-deps vite @solidjs/vite-plugin@^3.0.1 typescript \
  $RX/reactivescript-compiler-0.3.1.tgz $RX/reactivescript-language-server-0.3.1.tgz $RX/rx-types-solid-js-2.0.0.tgz
```

Why `--legacy-peer-deps`: the runtime's peer range on Solid is `>2.0.4`,
because it is built and tested on the pin, which is ahead of npm's 2.0.4.
On npm's 2.0.4 a client-rendered app works (this is what the line above
installs), and two things do not: hydration keys in server-rendered HTML
and the values hot replacement keeps (`runtime/npm.mjs` runs the runtime's
tests on npm's newest Solid and lists the six checks that fail there). The
range turns to `>=` the first npm release that passes them. Instead of the
flag you can put `legacy-peer-deps=true` in the app's `.npmrc`.

Install the runtime with the compiler even where no file of yours imports it:
the compiler depends on `@reactivescript/runtime@^0.3.1`, and without the
tarball beside it npm would fetch the older release from the registry. A
library's words are the app's own, in `rx-types/` ([guide/libraries.md](guide/libraries.md)).

**3. Configure and write the app.** Keep `solid()` in `vite.config.js` as it
is: Solid's Vite plugin (3.0.1 or later) finds the compiler and compiles
`.rx` on its own (spec/11 CP-7).

```js
// vite.config.js
import { defineConfig } from "vite";
import solid from "@solidjs/vite-plugin";
export default defineConfig({ plugins: [solid()] });
```

```json
// tsconfig.json (what rx-tsc and the editor read)
{ "compilerOptions": { "target": "es2023", "lib": ["es2023", "dom", "dom.iterable"], "module": "esnext",
                       "moduleResolution": "bundler", "strict": true,
                       "jsx": "preserve", "jsxImportSource": "@solidjs/web", "skipLibCheck": true },
  "include": ["src"] }
```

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

`index.html` loads `/src/main.js` and has an element with `id="app"`. Then
`npx vite` runs the app with Solid's development build and the runtime's
checks (`FALSE_WORD`, the lending guard, the re-ask audit), `npx vite build`
makes the production bundle without them, and `npx rx-tsc --noEmit` checks
types and the language's rules.

**In an editor.** Install the ReactiveScript extension (publisher
`solidjs`) from the VS Code Marketplace, or from Open VSX for Cursor
and VSCodium. It brings highlighting and the language server. Other editors
can run the language server on its own: `npx @reactivescript/language-server
--stdio` ([`tooling/rx-language-server`](tooling/rx-language-server)).

**In CI.** Vite compiles `.rx` without type-checking it, as it does `.ts`.
`rx-tsc` is `tsc` with `.rx` in the program: the same check the editor runs,
plus the checker's errors with their rules.

```sh
npx rx-tsc --noEmit      # the language server's tarball, installed above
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
