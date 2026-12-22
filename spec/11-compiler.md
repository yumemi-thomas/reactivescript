# 11 — The compiler

**Status: RULED 2026-10-24.** Where the production compiler lives and what it
reuses. `ref/` is the executable spec, not the product; this document says
what the product is so that `ref/` is built to be its conformance suite.

Ruling: **a separate Rust crate on top of Solid's `solidjs-compiler` crate.**
ReactiveScript owns parsing, checking and modules; Solid's crate owns the
JSX lowering. The alternative considered and declined: an `.rx` front end
inside `@solidjs/compiler`, beside TSRX. Earlier messages in the design
record argued each way; this is the decision.

---

## CP-1 — Two crates, one seam

- **CP-1a (ReactiveScript's crate).** Parses `.rx` and `.d.rx` (07), loads
  the module graph (09), checks the program (02–06, 08: rows, failures,
  regions, signatures, contexts), and lowers it: the reactive declarations
  to calls on the runtime helpers (`__rt`, the API `ref/compile/rt*.ts`
  defines) and the views to JSX — as an `oxc_ast::Program` in an Oxc
  `Allocator`, never as text.
- **CP-1b (Solid's crate).** `solidjs-compiler` lowers that program for a
  target — `dom`, `ssr`, `universal`, `dynamic`, hydratable or not — with
  the shared back ends every Solid source goes through. Hydration keys,
  marker regions, which holes are scoped and which fragment entries are
  memos (`documentation/hole-owner-id-matrix.md` on `next`) are its
  decisions; ReactiveScript makes none of them.
- **CP-1c (The seam).** One entry point Solid's crate does not yet export:
  compile from a `Program` instead of source text. `compile_inner` in
  `packages/compiler/src/compiler.rs` already has the shape — the TSRX
  route hands a lowered `Program<'a>` into the same `match options.generate`
  the text route reaches after `parse_program` — so the entry is that
  function with the parse step split off:

  ```rust
  pub fn compile_program<'a>(
      allocator: &'a Allocator, program: Program<'a>, source: &str, options: &CompileOptions,
  ) -> Result<CompileOutput, CompileError>
  ```

  `source` is the authored `.rx` text, which the back ends only use for
  spans; ReactiveScript's lowering keeps authored spans on the nodes it
  clones and leaves generated nodes unspanned, as the TSRX front end does
  (`frontend-notes.md`, "Stage 3"), so source maps and diagnostics come out
  on `.rx` positions. This is the only change the ruling asks of Solid; it
  is additive and shared with any other front end that produces an AST.

  *Found in porting (2026-10-27):* positions are not only for diagnostics.
  Solid's SSR props hoisting (`ssr/props.rs`, on by default) finds a
  component's props literal by its element's span, and constructs it ahead
  only from locals whose declaration ends before the element in the source
  (`declared_before`). An unspanned declaration counts as declared before
  everything, and `.rx` positions order the view after the declarations
  where the lowered module orders it first — either way the server output
  differs from what the same module gets as text. So the crate's program
  carries the lowered module's layout instead (decision 5): spans in print
  order on what that rule compares, `source` blanks of that length. `.rx`
  positions come from a map the crate keeps from layout to `.rx`: each
  layout position records the `.rx` line it was lowered from (a
  declaration's, a markup's), so Solid's source map is rewritten onto the
  `.rx` file (that line, at its first non-blank column) and a position in a
  Solid error is reported as `file.rx:line` (decision 6).

- **CP-1d (Styles: a second seam).** Scoped styles (07 §6b) are TSRX's
  engine, `compile_style` in `packages/compiler/src/tsrx/style/`, which
  "deliberately has no dependency on the TSRX/Oxc frontend; the frontend
  only needs to translate its template into `Element` values". It is a
  private module today. The second additive change asked of Solid is to
  export it (`compile_style`, `StyleInput`, `Element`, `StyleOutput`), so
  ReactiveScript's crate hands it a `.rx` view's elements and gets back the
  stylesheet, its hash and the elements to annotate — the same bytes a
  `.tsrx` file gets. (`ref/` reaches the engine by compiling a synthetic
  `.tsrx` fragment of the view.)

## CP-2 — Why not inside `@solidjs/compiler`

- `transform()` is Solid's public contract: one source module in, one
  module out, no state between calls. ReactiveScript's checks are whole-
  program — a signature is computed from the exporting module (MO-3), a
  failure is discharged through an imported component's summary (R-f-5),
  cycles are refused (MO-5), `.d.rx` files declare JS modules (MO-8). A
  per-module slot beside TSRX cannot hold them without a second,
  multi-module contract inside Solid's compiler, which would exist for one
  front end.
- TSRX fits that slot because it has no semantic layer: it is syntax that
  desugars to Solid's control flow and leaves every binding as authored.
  ReactiveScript is the semantic layer; the compiler is most of the
  language.

## CP-3 — Why not text

- `ref/compile/jsx.ts` emits JSX text and calls `transform()`. That is the
  right cost for the spec and the wrong one for the product: Solid's own
  runtime compilation moved off text projection ("no generated Solid-JSX
  text is parsed", `frontend-notes.md`) because a projection loses
  positions. A diagnostic on a `.rx` line and a source map to it need the
  AST route.

## CP-4 — The runtime

- **CP-4a (The package).** The reactive helpers ship as a small runtime
  package over `@solidjs/signals` and `solid-js`, in a client and a server
  build — `ref/compile/rt-web.ts` and `rt-server.ts` are their reference
  (`rt.ts` is the client's over the test renderer). Each build exports
  `createApp(options)`; a compiled module's default export is a function of
  the app (`main(__rt)`, or `module(__rt)` for a dependency, MO-1), so the
  helpers below are properties of `__rt`. It is `@reactivescript/runtime`
  (`runtime/`), built from the reference itself, so the package runs what
  every scenario runs; the export condition picks the build, as
  `@solidjs/web`'s does. The two builds create the same
  owners in the same order (10, Implementation); where the client creates
  one the server has no counterpart for, the server reserves its ids. A
  value-level catch primitive that Solid provided on both sides would
  retire the last of those reservations. Nothing in it adds run-time
  behaviour beyond Solid: each helper is a Solid primitive, a composition of
  them, or plain JavaScript the compiler would otherwise inline.
  One helper is not Solid's (ruled 2026-11-22): `__rt.copy(v)`, a copy of
  what a library's draft holds (arrays, plain objects, Maps and Sets
  copied through; anything else is itself), written wherever a draft is
  read as a value (09 MO-10i). It is what makes "a read of a draft is a
  copy" true of the compiled program, where the earlier revisions tried
  to prove no draft was kept; it is a value's meaning, not a check, and
  costs a `typeof` where the value is a primitive.

- **CP-4b (The names, pinned 2026-10-26).** What compiled code calls. The
  Rust crate emits exactly these; a change is a change to both.

  | `__rt.` | lowers | over |
  | --- | --- | --- |
  | `source(name, init)` | `source x := e` (ST-1, ST-2a) | `createSignal`; structured: `createStore` behind a signal slot |
  | `question(name, fn, opts, mode, key?)` | `source x = e` (ST-5), with a guess (AC-3) or path writes | `createSignal(fn)`, `createOptimistic`, `createStore(fn)`, `createOptimisticStore` |
  | `memo(name, fn, opts)` | an equation (E-1), a hoisted `await` (R-1) | `createMemo` |
  | `deferred(name, fn, opts)` | `deferred x = e` (H-1) | `createDeferred` |
  | `keyed(name, key, fn)` | `x key k = e` (ST-4) | `createMemo` + `createProjection` |
  | `draft(seed, body)` | `x = draft(pre x -> s) { … }` (ST-3) | `createProjection` |
  | `pre(get)`, `preOr(v, init)` | `pre y -> i` of another node (C-2) | `createMemo` |
  | `firstPaint(f)` | `await e -> v` (R-7) | the `loadingValue` option |
  | `clientQuestion(opts)` | an awaited call into `client` JS (SV-7b) | the `ssrSource: "client"` option |
  | `awaited(v)` | `await e` — the flight the memo returns or the action yields | identity on a promise |
  | `hoisted(name, get)` | an equation's hoisted awaits, which `refresh` re-asks with it | — |
  | `effectChanges(n, inputs, apply)` | `effect changes (…)` (EF-2b) | capture the first successful compute as the baseline, then follow EF-2 |
  | `effect(n, inputs, apply)` | `effect (…) { … }` (EF, E-12) | `createEffect(compute, { effect, error })` |
  | `action(gen)` | `action f(…) { … }` (AC-1, AC-7); an inferred action, `(ps) => action(function* () { … })()` (AC-1b) | `action` over a generator |
  | `refresh(name, get)`, `affects(get)`, `until(p)` | AC-4, AC-5, AC-6 | `refresh`, `affects`, `until` (`until`: client build only) |
  | `asks(f)(…)`, `reask(f)` | a question's call of a function that answers later; `refresh f` (AC-4a) | `getOwner`, `onCleanup`, `refresh` |
  | `snapshot(get)` | an imperative read (H-10, R-f-7) | `untrack` |
  | `untrack`, `latest`, `isPending` | `peek` (E-5), `latest` (R-12), `pending?` (R-9) | the same |
  | `eq(a, b)`, `fmt(v)` | `==` through a store (ST-2), a template part | — |
  | `errorClass(name, params, msg)`, `isA(e, classes)`, `PANIC` | `error C(…)` (R-f-1), a typed catch, `Panic` (R-f-10) | a subclass of `Error` |
  | `throw(e)` | `throw` as an expression (R-f-3) | — |
  | `settle(p, match, alt)` | `await … catch …` in reactive scope: a matching rejection lands `alt` as the answer where it is awaited (R-f-4), so it never becomes an errored node | `Promise.prototype.then` |
  | `catchMemo(f, match, alt)`, `catchRead(f, match, alt)` | no source form since 2026-11-19 (`CATCH_NOT_ON_AWAIT`, R-f-4); kept in the runtime until the lowering that emits them is removed | `createErrorBoundary` |
  | `tryCatch(f, match, alt)` | `await … catch …` in imperative scope | `try` |
  | `holds()` → `{ own(v), take(v), end() }` | a body's held answers (06 AC-1o): `const __h = __rt.holds(); try { … } finally { __h.end(); }` around the body, `__h.own(e)` where one is bound, `await __h.take(b)` where it is consumed; `end` reports a rejection nothing consumed, landed or later | `Promise.prototype.then`, `reportError` |
  | `context(name, dflt)`, `provide(c, entry)`, `use(c, owner)`, `useGet(c, owner)`, `owner()` | contexts (RG-7) | `createContext`, `setContext`, `getContext`, `getOwner` |
  | `module(key, factory)` | an `.rx` dependency, once per app (MO-1); `key` is the file's name in a sibling-file build, the factory itself when modules are imported by source for a bundler (`rxc app`), so a module two programs share is one key | — |
  | `serverRef(name, fn)`, `serverCall(name, gen, args)` | a server fn as the client calls it, and its body (12 SF-2, SF-6, SF-7) | Solid's `"use server"` functions |
  | `show(v)`, `scopedClass(v, hash)` | `{e}` (a value formatted, a view inserted), a dynamic class with the view's scope (CSS-2) | — |
  | `TypedErrored`, `Portal` | `errored fallback(e: A)` (R-f-4), `portal` (RG-8) | `Errored`, `Portal` |
  | `B` | the language's built-in functions (`len`, `str`, `map`, `filter`, `sum`, `every`, `indexOf`) and `log` | — |

  The app itself: `mount(view, hydrating)` in the client build, `stream(view,
  sink)` in the server's.
- **CP-4c (The harness's, not the package's).** `reg`, `lookup`, `dget`,
  `dset` (a scenario's `handler` rows reach any live binding by name),
  `api` and `jsError` (`./api` and its declared errors as test flights,
  where a program imports the real module), `B.fetch` and `B.fail` (the
  scenario prelude), and `flights`, `lastKey`, `log`, `asyncError`,
  `frame` (what the runners observe). Compiled code calls them only in a
  conformance build — the compiler's option for running `scenarios/`
  (CP-5). `ref/compile/emit.ts` always emits one. The browser and server
  harnesses opt in with `conformance: true`. Application builds omit name
  registration. A non-tail await still passes its accessor to `reg` for
  `refresh`, which associates the two via a weak map. A long-lived host
  app must not keep the bindings of disposed component instances alive.
- **CP-4d (A JS host's `.rx` components).** A JS module may import an
  `.rx` module for its components rather than mount a program from it:
  `import pages from "./pages.rx?rx-lib"` compiles the module as a
  dependency is (`module(__rt)`, returning its exports; `rxc app --lib`,
  the Node-API `app(…, library)`), and the runtime's
  `components(pages)` turns those exports into Solid components the host
  renders itself (`const { PersonCard } = components(pages)`), or, the
  same bound, by name (`import { PersonCard } from "./pages.rx?rx-lib"`;
  the build's `components` lists the module's exported components). They are
  bound to an app made on first use: on the client, one for the page; on
  the server, one per request, kept on Solid's request event
  (`getRequestEvent().locals`), so module state is per request (SV-4) as
  in a program's own server. A host may pass the app itself
  (`components(pages, app)`); a server render outside any request with
  none passed throws (proposed 2026-11-21: one app for the process would
  share module state across unrelated renders). The
  module is checked as an entry is (its components' failures reach their
  own boundaries, or are refused: with the hosts known — a whole-program
  build, `rxc check --whole-program --host m.rx` — each component a host's
  module exports is checked as applied under a root of its own, 09
  MO-11s's cautious placement, so a failure, a context or a first load
  that its own view does not handle is `UNHANDLED_FAILURE`,
  `CONTEXT_NOT_FOUND` or the loading error, in that module; implemented
  2026-11-22, when the benchmark's Start task found such a page accepted);
  what the host passes in is typed by
  the module's projection: `rx-tsc` resolves `pages.rx?rx-lib` to
  declarations of its exported components (13 TY-1c), so a TSX host
  passing `PersonCard` a number is a type error on its own line. A
  TypeScript without `.rx` support takes them untyped, through the
  runtime's `@reactivescript/runtime/rx-lib` pattern. It is how a framework that owns routing and the document —
  TanStack Start's file routes, which its generator reads as TypeScript —
  renders `.rx` components (`examples/start`, `compiler/test/start.mjs`).

- **CP-4e (A JS host's call into an `.rx` module's functions).** (Added
  2026-12-14, found porting TanStack Solid Router, whose `Route` classes are
  JavaScript and whose methods are the package's hooks: `Route.useParams()`
  is `useParams({ from: this.id })`.) The runtime's `functions(lib)`, over a
  module's factory as `components` takes it, answers each export called
  under the app that is rendering: the app whose mount (client) or stream
  (server) is the current owner's root, or whose CP-4d component is above
  it. Each app makes the module's instance once (MO-1), so the call shares
  the instance, its module state and its contexts with the `.rx` code that
  imported the same package (an installed package is keyed by its factory).
  The export answers through the module ABI (an instantiating function's
  call is an accessor of its result, E-9b reads its `ref` arguments). With
  no rendering app above it, the client takes the page's one app, as
  `components` does; the server takes the request's app (Solid's request
  event) and otherwise throws rather than share module state across
  renders. A host may pass the app (`functions(lib, app)`). A CP-4d
  component rendered with no app passed takes the rendering app the same
  way before it makes one (a JS host's component inside an app's tree, as
  TanStack Router's kept `createLink` renders the port's `Link`). Each root
  names its app with a context entry on its owner, so it adds no owner and
  moves no hydration key. `runtime/test.mjs` checks both builds.
- **CP-4f (One version of both).** [2026-12-16] Compiled code and the runtime
  agree on a number, the runtime's ABI (`ref/compile/abi.ts`, the crate's
  `RUNTIME_ABI`, now 6). It goes up when compiled code calls a helper older
  runtimes do not have, or one whose meaning changed. A compiled module asks
  for it first, before it makes anything: `if (__rt.abi !== 6) throw
  Error(…)`, in the client's and the server's output, a package's and a
  server function's. The message names the file, both numbers and what to do
  (one version of the compiler and the runtime, then rebuild; a package's
  `dist` is its author's to rebuild). Code compiled before the number existed
  asks for nothing, so the runtime refuses it: the prelude is handed as
  `__rt.b`, and `__rt.B`, which only that code reads, throws the same. The
  package version says nothing of this: two builds of one version can differ.
  It is not the signature's format (`rx-signature=15`, MO-3), which the
  compiler checks between an application and a package's `.d.rx`, and which
  can change without the calls changing. `compiler/test/runtime-abi.mjs`.

- **CP-4g (Continuation lifetime).** A region owns setup, including its
  effects and their teardown. Calling an action or asynchronous handler
  starts a run. Disposal neither prevents a launch during cleanup nor
  cancels continuation after a commit split, fulfillment or rejection.
  Preserve the ordinary steps of the body, including catch and asynchronous
  finally. Ordinary handlers open no action hold. A final awaited value
  can forward its promise if the body has no steps left. Dead readers stay
  disposed, live callbacks still run and the usual escape checks still apply.
  Host IO can remain pending indefinitely. See AC-1b and S-action-10.

## CP-5 — `ref/` is the conformance suite

- The Rust crate is correct when it passes `scenarios/` through the
  runners that execute compiled code — the compiled runner's string-tree
  renderer, and the server runner's served, hydrated and browser-only
  tables — and through the types runner (13), with its checker's verdicts
  equal to `ref/src/check.ts`'s on every program and rejected variant.
  `ref/` has five runners: those, plus the interpreter and the oracle,
  which the crate is diffed against rather than run through. `ref/` keeps the
  TypeScript implementation as the specification of each pass and as the
  oracle the crate is diffed against; it is not the thing being shipped.

## CP-6 — The resolved model (between check and lower)

**Taken by default 2026-10-27 (issue #1, agreed by Ryan 2026-10-26) — veto
here.** The checker's resolution, kept as facts, so that lowering (and any
other analysis) reads what the checker decided instead of recognising source
spellings again. Compile-time only; nothing of it reaches run time.

- **CP-6a (the facts).** Per module: its *regions* (03: the program, each
  component, an imported module's alias, an instantiating `fn`, each
  `then`/`else` branch, `for` row, `loading`/`portal`/`errored` boundary and
  component children), its *symbols* (every name a declaration binds except
  constants: sources with whether they have a question, equations, props,
  fns, actions, components, imports, error classes, contexts, server fns)
  and its *computations*: an equation's memo (`deferred`/`keyed` where
  declared so), a source's question and seed, each reader of a view, each
  prop argument and handler, an effect's inputs and its `apply`, an action
  or server fn body, a `fn` body, a provision (RG-7) and a context's default.
  A computation lists its **reads**, **writes** and **calls**, and the
  computation it is nested in.
- **CP-6b (read modes).** A read of a source, equation, props or context
  (through `use`) is `tracked` in reactive scope (SC-1); `snapshot` in
  imperative scope (SC-2), under `peek` (E-5), in a source's seed
  (E-4) and as a value parameter's argument (E-10); or `pre` (C-2). Under
  `latest` / `pending?` it carries the probe (R-9, R-12); a read of one
  field of props or a store records the field.
- **CP-6c (writes and calls).** A write is `x := e` (W-1, with whether it
  writes a path), `guess` (AC-3), `refresh` (AC-4) or `affects`
  (AC-5); `use p := e` is recorded for the diagnostic it gets (O-4). A call
  names a fn, action, server fn or JS import called by name.
- **CP-6d (one walk, two implementations).** The facts are recorded by the
  checker's own walk, at the point where it resolves each name, in
  `ref/src/model.ts` (filled by `ref/src/check.ts`) and in the crate's
  `compiler/src/model.rs` (filled by `check.rs` and `check/`). `ref/model.ts file.rx`
  and `rxc model file.rx` print it.
- **CP-6e (not a format).** No one outside the crate depends on it: it is
  not a stable IR and not a commitment to a second front end (issue #1).
  Ids are indices within one module's model.

## CP-7 — The crate today

`compiler/` is CP-1a's crate, `reactivescript` (binary `rxc`): its parse,
module, check and signature stages and CP-6's model, a port of
`ref/src/{parse,modules,content,signature,check,model}.ts`, and the lowering,
a port of `ref/compile/{emit,awaits}.ts` that hands each module to
`solidjs-compiler`'s `compile_program` as an `oxc_ast::Program` (CP-1c) and
its views' elements to `compile_style` (CP-1d). The Solid dependency is a git
pin in `compiler/Cargo.toml` that must equal `ref/SOLID_NEXT`.

CP-5 is `ref/crate.ts` (`npm --prefix ref run crate`): for every program in
`scenarios/` (programs, variants, rejected and types variants) and
`examples/`, both sides load the modules, parse, check, print signatures and
build the model, and must agree exactly — the AST, every diagnostic with its
message, each module's printed `.d.rx` and the model. With `--lower`, every
program the checker accepts (each scenario table with its handler rows, as
`compile/run.ts` compiles it) is also lowered by both for the universal, dom
and ssr targets, and each module's output must be the same JavaScript
(comments dropped, both printed by esbuild). With `RX_CRATE=1`, the runners
take the crate's output instead of the reference's (`ref/compile/lowered.ts`):
`compiled` runs the scenarios on its universal target, and `ssr` serves its
ssr target and hydrates with its dom target. The `"use server"` extraction
(12 SF-7a) is not the compiler's: it is Solid's `transformDirectives`, a
bundler pass over the compiled module, which the runner applies to either
output alike. `rxc compile app.rx --out dir [--target …]` writes each
module with its source map onto its `.rx` (CP-1c) and the stylesheet;
`ref/crate.ts --lower` also checks every map: each mapped line is the
module's, each source and equation declared once is declared at a position
mapped to its line, and on dom every element's line is mapped.

In a Vite app, `.rx` goes through Solid's own Vite plugin with no option:
its `frontends` hook (solidjs/solid-vite-plugin, with the compiler change
solidjs/solid#4320 so the secondary passes take any extension) has `.rx`
built in, and loads its front end from the project's
`@reactivescript/compiler/vite` the first time an `.rx` module is compiled
(decision 7). That package is the crate's Node-API build
(`compiler/src/node.rs`, what `rxc app` does), one binary per platform as
`@solidjs/compiler` ships. An `.rx` module JavaScript imports is a
program's entry (JavaScript can import only an entry: a dependency is a
factory over the app, 09 MO-1b), so no option names it: the front end
compiles the program whole from it (CP-2), each module importing its
dependencies as `./x.rx?rx-dep`, served from a program's build that contains
them; the build keys `module(key, factory)` by the factory, so a module two
programs share is one module. It returns the module's code for the
environment's `generate`, its map onto `.rx`, and on the entry the
stylesheet (CSS-4). Solid's plugin then takes it as it takes lowered `.tsrx`:
primitive names aside, its lazy, refresh and server-function passes (12
SF-7a, IDs hashed from the `.rx` path) and the stylesheet as a CSS module.
Every example app builds and runs in Chromium that way
(`compiler/test/vite.mjs`), each mounted with `createApp` from
`@reactivescript/runtime`, CP-4a's package (`runtime/`).

## CP-8 — Spans and the projection (for editors)

Ruled 2026-10-27 (Ryan, on the editor-support plan: spans replace lines).
An editor's features are TypeScript's, asked of the TSX projection (13
TY-1c), so every position has to cross between `.rx` and the projection.

- **CP-8a (spans).** The crate's AST records the byte range each node was
  parsed from: every expression and statement (a kind plus its span), every
  declaration (from its first keyword, `export` included), markup item and
  attribute (its name). A node the compiler makes has none (`Span::NONE`).
  `ref/` keeps lines: its AST is the grammar's specification, and the spans
  are where the crate's parser was, not a second grammar.
- **CP-8b (what a span promises).** Inside the source and inside its
  parent's span; a declaration's and a markup item's span starts on the
  line the node records; a name's span is the name, a member's ends with
  its property, an element's starts with its tag. `compiler/src/spans.rs`
  checks this, and `ref/crate.ts` runs it on every program.
- **CP-8c (the projection).** The crate projects a checked program as
  `ref/types/project.ts` does, text for text (`ref/crate.ts --project`), and
  records mappings: a piece of the projection that is a piece of the `.rx`,
  the same text on both sides — every name, member, literal, written type,
  tag and attribute the projection copies. `rxc project app.rx` prints the
  files, their mappings (`[generated, source, length]`) and the prelude;
  `RX_CRATE=1 npm --prefix ref run types` checks the scenarios on it.
- **CP-8d (diagnostics).** `rxc check --json` gives each diagnostic and
  parse error a range, as an editor and an agent read it: 1-based lines,
  0-based columns in UTF-16 code units (LSP's), and byte offsets. The
  `line` field keeps the checker's statement line (CN-1a). Use `range`
  for selection. It points to the specific source node when the checker
  retains its span, including calls, unbound reads and missing exports.
  For other rules it covers the nodes starting on the statement line,
  clipped at the end of that line (decision 9).
- **CP-8e (the editor).** An editor's parse recovers: a declaration that
  does not parse is a parse error on its line and is skipped to the next
  line that starts at column 0, and a missing expression is an empty name,
  so the rest of the module still checks and projects. On a module that
  parses, the recovering parse gives the strict parse's tree and no errors
  (`rxc conform` checks it on every program). `rxc serve` answers a
  language server a line at a time: per file, with the editor's unsaved
  text as overlays, the projection with its mappings (exact text) and
  ranges (what was written for an expression or statement, for placing
  type errors) in UTF-16 offsets, and the file's parse errors, else its
  checker diagnostics (CP-8d). `tooling/rx-language-server` uses a native
  tsrs content mapper over the same requests, and `tooling/vscode-rx` its VS Code client.
  The server runs the crate's WebAssembly build in process (decision 10).
- **CP-8f (incremental editor checks).** A persistent `rxc serve` worker or
  WebAssembly instance can reuse work across `analyze` requests with
  `editor: true, incremental: true`. A parse belongs to a path and its exact
  text. Each load resolves imports again on a copy of the unlinked tree.
  A checked module also depends on build mode, resolved paths, the signatures
  and identities of the names it imports (MO-3), and any JS declarations it
  consumes. An unchanged public signature stops propagation through a barrel.
  Diagnostic locations and definition links follow the current graph even
  when only line numbers changed. Whole-program checks run afresh.
  `ref/crate.ts --editor` compares worker results with fresh analyses.
- **CP-8g (reactive editor information).** The checker associates source
  sites with lexical bindings and records action, ownership, failure and
  context information after inference. The editor reports these alongside
  TypeScript types. A definition can follow re-exports and installed
  signature origins. If a dependency fails to load, a document request
  reports the import span with the failing location in `origin`. An
  all-modules request reports the failing location directly. A quick fix for SC-4 wraps a direct eager event call
  in a handler only when the call occupies the entire attribute expression.
  Symbol and edit offsets are UTF-16, as for the projection.

## CP-9 — Limits: a program's shape never bypasses the check, crashes it or hangs it

(2026-12-18, eval/results/callback-followups-2026-12-18.) The checkers walk
the tree by recursion, and some of what they infer opens one inference
inside another. Before this, a deep enough program overflowed the stack —
`rxc` aborted, the editor's WebAssembly trapped and the reference threw
`RangeError` — and a chain of 128 fns, each calling the next, took 27 s.
Neither is a verdict. Two limits now make such a program a refusal that
says what to write, the same in both checkers, and one stack makes the
limits the only bound that matters.

- **CP-9a (`NESTING_TOO_DEEP`).** The parser counts the levels it is
  inside — brackets, operators, closures, blocks and markup together — and
  refuses the text past 256 (`NEST_LIMIT`), before anything walks it:
  "name an inner part (`let part = …`, or an equation) and use the name".
  The count is per parser step, so one written level can be several
  (a sum of 251 terms is accepted, 252 refused; 61 nested closures
  `apply(() => …)`, 41 statement closures, 83 returned closures, 125
  nested arrays, a member chain of 250, 124 nested `if`s and 255 nested
  elements are the deepest accepted, one more is refused, and 5,000
  parentheses are refused, not a crash). The deepest real module in the
  tree (581 modules) counts 28. Some programs that were checked before
  are refused now: a sum of 1,000 terms, 1,000 nested `if`s, 500 nested
  choices (`c ? … : …`) and 200 nested records were checked, each in
  under half a second; they were also the shapes for which the other
  checker, or a slightly deeper one, overflowed.
- **CP-9b (`ANALYSIS_TOO_DEEP`).** An inference that opens past 256 others
  (`INFER_LIMIT`: values, calls of named functions, a name's rows,
  failures and changes, and the names a value is confined through,
  counted together) stops, and the program is refused once, at the first
  expression past the limit: "move part of the chain (names or functions,
  each reading the next) into a module of its own, which is read once,
  through its exports". That is the remedy that works: a module's
  imports are read from its signature, so a chain of 200 fns or of
  records 200 deep split across two modules is checked (the error in
  the chain found), while the same two halves in one module, or in two
  fns of one module, are still refused (`split.mjs` in the evidence).
  A run's body has a bound of its own (2026-12-21): a loop is read again
  until its locals hold nothing new, and a loop in a loop is read again on
  each turn of the outer one. Past 20,000 blocks read (`WALKS`, about 13
  loops one inside another) the module is refused, at the run: "move the
  inner loops into an action of their own" (`compiler/tests/check_cost.rs`).
  What a reading holds is bounded too (2026-12-21, after a run of the
  checker took all memory). The paths written are held once each: every
  `if` and every turn listed them again, twice as many each time. A local
  is followed to 32 places of each source as of each moment (`MANY`): not
  32 in all. Past that the longest paths are cut by a key, never the first
  one, and a cut path stands for every part of its place. So it says more,
  never less: a write there may be refused that was safe, and none is let
  by. No loop is needed for it: a value computed from 33 fields of
  `form.a`, named one by one, counts as computed from all of `form.a`, and
  writing a 34th after an `await` may be `STALE_WRITE_BACK`. What a run
  records of its calls and writes again, on another turn, is counted
  (`FACTS`, 50,000), and a loop that still finds something new after 64
  turns is not taken as read; both refuse the module as `WALKS` does, in
  the last statement of the run too.
  Check a call closing a cycle with all bodies available before relying
  on the mutation fixpoint. Consecutive checks for a read of an instance may
  share their inference within a scope. A caller in another scope pays
  the full depth of the chain it reads, regardless of declaration order.

  Nothing said before the cut is kept, and nothing after it is checked: a
  reading cut short claims nothing (it is a refusal, never a pass). A
  module that imports one refused so (a re-export too; not a type
  import) is refused at that import, and so on up: its own reading of
  the import would trust facts cut short, and an editor reads each
  module apart (before this, the editor showed the importer clean while
  the program was refused). A chain of 128 fns is
  checked (the error it holds is found), 129 is refused; records nested
  127 deep are checked and 128 refused (each level is two inferences;
  before, 128 was checked, in 0.4 s). Real modules reach 48. Far past the
  limit both checkers refuse at the same line (2026-12-18, follow-ups 2:
  the crate's order of a function's frames was a hash map's, so which
  expression of a long chain came first past the limit varied; it is the
  order the frames are met, as in the reference).
  A value can also grow wide when its arguments contain answers to
  calls that cannot yet be resolved. Count those calls across its
  fields, adapters, deferred results and read dependencies, with a
  separate budget for each function result. Repeated arguments in one
  call share their summary (09 MO-3). A value exceeding 2,048 such
  operations (`CALL_LIMIT`) triggers the same cut at the expression
  building it. No partial signature is published.

  (2026-12-21) A method called on a value declared as data (a value
  that holds no function, read by the grammar of its type) is the
  built-in, so it is not kept as a call that is still to be resolved. The
  values that count as data are: a parameter typed so; an arrow's
  parameter typed so, or given an item of a data list; a reduction's
  item, and its accumulator when its first value is data (none given:
  the first item); a field or an item of data; what `filter`, `slice`,
  `find`, `at`, `concat` and the other methods that answer the list's
  own items give for a data list; a call of a fn declared to answer
  data; a choice, `??`, `||` or `&&` of data; a literal; and a source
  of the module declared as data. A callback given to that method is
  still read where it runs. Before, each nested fn copied the calls its
  parameters' methods might make into the next one's arguments, about
  ×5 a level. Four nested fns were refused past `CALL_LIMIT`, and a
  benchmark's Board module took 37–60 s and 2.5 GB to check (it now
  takes 0.2 s). A pure model split across two modules was refused as
  io, because the copied calls read the importer's callbacks as possibly
  io. A printed signature does not say whether a fn answers data, so a
  package's importer reads its answer as before, conservatively
  (`compiler/tests/check_cost.rs`).

  *The built-in is assumed, and each caller is asked (2026-12-21, after
  an independent review).* TypeScript lets an `any`, or a value with
  more fields than its type names, into a place declared as data:
  `each(bad)` with `bad: any = { map: tick }` ran `tick` from an equation
  and was accepted. The value keeps one mark for each method it took as the built-in:
  a run of mode `"list"` at the place it was found (`rows.map`), with
  no argument and no answer. It counts as nothing where the receiver is
  a list. Where a caller gives a value that holds a function there, that
  function runs, and what it answers may run: its io, writes and
  failures are the caller's. The marks of one value are distinct
  places, so they do not grow with the nesting, and they are printed
  (09 MO-3, version 13). A receiver whose type is an array, a tuple or a
  string is taken as the built-in in the same way when its items may
  hold functions (`Row[]` where a `Row` has an optional function field) or have a
  type parameter bounded by a record (`<T extends Row>(rows: T[])`).
  A fn declared to answer data counts as data only when nothing it
  answers is `any`. The place found may be a parameter, a source, a prop
  or a context; a prop's and a context's mark is checked where the
  component is applied or the context provided (04 R-io-3c), and crosses
  modules as the component's `calls`. A parameter with no type is
  read as before and can still reach `CALL_LIMIT`; TypeScript's `strict`
  refuses it. What a source holds beyond its type is read where the
  source is called (04 R-io-3b, `compiler/test/data-safety.mjs`,
  `compiler/test/given-functions.mjs`). The sources a value calls are
  kept at most 8 paths a source and 8 sources a value; beyond that they
  widen to the whole source, then to any source, so that a ring of
  sources that call each other stays cheap.

  A cyclic group of sources is solved together. A read on a cycle
  can see the source at an earlier instant. Start with the initializer
  and writes evaluated with empty internal dependencies. Join new facts
  into each source, then repeat for the readers of changed sources.
  Repeated observations of the same ordered callback sequence contribute
  it once, with repetitions inside that sequence intact. Keep up to
  eight field steps and the usual 512-node local allowance (14), merging
  deeper facts under a recursive wildcard. A concrete call of a selected
  function does not call descendants of a different container that can
  occupy the same path. Whole, opaque and dynamic calls stay conservative.

  Order alternative callback sequences canonically as whole blocks.
  After eight result steps the checker may union facts in a closed
  suffix and make selection and invocation return to that union. It
  keeps parameter-dependent operations that need distinct call frames
  separate. A cycle can still grow beyond the budget. Refuse the module
  at the source's first part if a cyclic answer exceeds 2,048 nodes
  counting fields and results, nests those more than 256 levels, or the
  group still changes after 256 rounds plus 20 per member. This allows
  a full trip around a cycle for each field and result step and for
  widening and propagation, even with a single wrapping edge. As with
  other cuts, no partial solution is usable by an importer. The ordinary
  nesting and callback limits still apply.
- **CP-9c (the stack).** A native entry point (`rxc`, the Node addon)
  checks on a thread of its own with 256 MB of stack (`STACK`, address
  space used only as deep as it goes), so a host that has used part of
  its main thread's stack cannot make the limits too high for it. The
  WebAssembly build links a 64 MB stack (build.rs, `-zstack-size`;
  `RX_WASM_STACK` to change it): with the default 1 MB, a 128-fn chain
  trapped. Measured: every case of `stress.mjs`, the 10,000-fn chain
  among them, checks within 8 MB of stack natively (`RX_STACK_PROBE`;
  with 4 MB one case at the limits overflows, with 2 MB ten), so the
  256 MB thread is margin; in the WebAssembly build none traps.

What remains is cost, not a bypass. Refusing far past the limits is
linear (2026-12-18, follow-ups 2): four passes did work per statement or
per line that grew with the program — whether a `let` is used after it
(each `let` read every later statement), whether a copy is used again
(the same), a cut module's confinement claims (read whole although
nothing past the cut is kept), and a position's line number (counted
from the start of the text) — each is now one pass or a cached position.
A 10,000-fn chain is refused in about 0.3 s natively and 0.4 s in the
WebAssembly build (6.2 s and 12.4 s before), a 1,000-closure chain in
about 0.7 s and 1.4 s (5.6 s and 16.4 s); the costliest shapes within the
limits (128 nested inferences) take under two seconds
(eval/results/callback-followups-2-2026-12-18 has the timings).

## Decisions taken by default (veto here)

1. **The helper API is CP-4b's** (pinned 2026-10-26, taken by default —
   veto here). Renamed from the reference's first names, so that a name says
   which rule it lowers: `qsource` → `question`, `prevOf` → `pre`, `orInit`
   → `preOr`, `lv` → `firstPaint`, `cq` → `clientQuestion`, `cls` →
   `scopedClass`, `snap` → `snapshot`, `aw` → `awaited`, `raise` → `throw`
   (07 decision 11), `catchAcc` → `catchMemo`, `caughtRead` → `catchRead`.
   The rest kept their names, most of them Solid's.
2. **`compile_program` is proposed upstream as the seam** rather than
   vendoring Solid's back ends. If upstream declines, the fallback is a
   pinned fork exposing the same function — not a reimplementation.
3. **The resolved model is recorded during the checker's walk** (CP-6d,
   2026-10-27, taken by default — veto here), not computed by a pass of its
   own over the AST. The checker already resolves every name and knows the
   scope it is in; a second pass would re-derive both, and could disagree.
4. **The crate matches `ref/` beyond verdicts** (CP-7, 2026-10-27, taken
   by default — veto here): CP-5 asks for equal verdicts; the crate also
   gives the same AST, diagnostic messages and signature text, so that
   `ref/crate.ts` can diff it byte for byte. The port keeps the
   reference's orders (insertion-ordered sets and maps) for that reason.
5. **The crate's program carries the lowered module's layout, not `.rx`
   positions** (CP-1c, 2026-10-27, taken by default — veto here). Solid's
   SSR props hoisting reads source order as meaning, so the program's spans
   must order declarations and elements as the module's text would; `.rx`
   positions move to a map the crate keeps. The alternative is upstream:
   make `declared_before` independent of spans (e.g. from statement order
   in the semantic model), which would let the program keep `.rx` spans.
6. **`.rx` positions are lines** (CP-1c, 2026-10-27). *Superseded
   2026-10-27 by CP-8 (Ryan: spans replace lines) for the AST and
   diagnostics.* Source maps of the lowered module still map lines, below;
   they can now be made column-precise from the spans. A mapped position is the line of the declaration or markup
   it was lowered from, at that line's first non-blank column. The AST
   records lines (as `ref/`'s does, for diagnostics), not columns; columns
   need a span on every expression in both parsers, which nothing in the
   spec asks for yet. A handler or action statement maps to its
   declaration's line.
7. **`.rx` in Vite is Solid's plugin loading `@reactivescript/compiler`**
   (CP-7, 2026-10-27, taken by default — veto here). The compiler ships on
   npm under the `reactivescript` org as `@reactivescript/compiler`, a
   Node-API build per platform (`@reactivescript/compiler-<platform>`), with
   its Vite front end at `/vite`; Solid's plugin resolves it from the
   project, so an app adds the package and nothing to its config. No
   WebAssembly fallback yet (StackBlitz and other unlisted platforms):
   `@solidjs/compiler`'s `wasm32-wasip1-threads` build shows how.
8. **The projection maps only text it copies** (CP-8c, 2026-10-27, taken
   by default — veto here). A mapping joins the same text on both sides,
   so a position inside it maps exactly and `ref/crate.ts --project` checks
   every one. What the projection writes of its own (`__.set(…)`,
   `__.await_(…)`, a rewritten `==`) maps nowhere; an editor asking there
   uses exact copies for edits and enclosing ranges for diagnostics.
9. **Prefer the source node for diagnostics** (CP-8d). Two handlers on
   one line can violate the same rule. The editor uses the exact range
   to attach each edit to its own diagnostic. The original line range
   remains the fallback for rules without a source span.
10. **The language server runs the crate as WebAssembly** (CP-8e,
   2026-10-27, taken by default — veto here). The mapper makes a file's virtual
   code through synchronous calls into the
   crate built for `wasm32-unknown-unknown` (`compiler/src/wasm.rs`, a C
   ABI over linear memory with the host reading files), loaded once.
   Each platform has a VSIX with its own native tsrs executable. `$RXC`
   names a native `rxc` to run as `rxc serve` per request instead; both
   give the same answers (the LSP tests run on each). The Node-API build
   of decision 7 would serve the same requests, but one binary per
   platform; this build answers only `serve.rs`'s requests, so it is not
   decision 7's missing WebAssembly fallback for compiling.
