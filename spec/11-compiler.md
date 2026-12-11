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
  `@solidjs/web`'s does. The client build is two files, as Solid's is
  (2026-12-02): `development` picks `web.dev.js`, which reads Solid's
  `DEV` as it runs; any other condition picks `web.js`, where `DEV` is
  written as undefined (its value under Solid's production build) and
  what is behind it is not in the file. Behaviour under Solid's
  production build is the same with either file. The two builds create the same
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

  *Who installs it (2026-11-24).* The runtime is the compiler's
  dependency: an app lists `@reactivescript/compiler`, and the modules the
  compiler writes find the runtime themselves. It had been asked of the
  app's `package.json` — and an app in Solid's start mode, which writes no
  line that imports it, failed under the dev server with no owner at its
  first `provide` (CP-4d): a usability defect of this project's, not the
  app's mistake. Two things carry it now.
  - *The published manifest* (`compiler/scripts/published.mjs`, written by
    the publish job as the platform packages are): the runtime in
    `dependencies`, and `solid-js` and `@solidjs/web` as peers — what the
    compiler's output runs on. Solid's Vite plugin loads with the app
    every package that depends on Solid, and that package's dependencies
    in turn, starting from the app's `package.json`; so it reaches the
    runtime through the compiler's, and under the dev server the runtime
    is on Vite's copy of Solid, as the app is.
  - *The front end* (`compiler/vite.mjs`, `runtimeFor`): the import a
    `?rx-lib` or `?rx-page` module carries is the bare name where the
    app's own imports reach the package (`node_modules` up from the Vite
    root) — one module with the app's `createApp`, by construction — and
    otherwise the compiler's own copy, by its folder, whose `exports` Vite
    reads for the environment (a package manager that hoists nothing). An
    import by path is never left to Node.

  One instance is kept by naming one module, not by a rule at run time. A
  package written in `.rx` imports the runtime as a peer (CP-4e), which a
  package manager resolves to the app's; under one that hoists nothing,
  an app with such a package lists the runtime, as the peer asks. An app
  that lists neither the compiler nor the runtime, with both reachable
  all the same, is the setup that is really broken: nothing tells Solid's
  plugin the runtime runs on Solid, and the server runtime says so in
  words at the first `provide`. Run: `compiler/test/runtime-resolve.mjs`
  (the three installs, the dev server and the built server);
  `bench/tasks/start-mode`, whose app lists no runtime.

- **CP-4b (The names, pinned 2026-10-26).** What compiled code calls. The
  Rust crate emits exactly these; a change is a change to both.

  *How a module reaches them (2026-12-02, the runtime study's step 1).* The runtime is a module of named exports, and a
  compiled module imports each helper it calls by name, on one line after its dependencies' imports, sorted:
  `import { memo as rt$memo, source as rt$source } from "@reactivescript/runtime";` (a component written as a tag is
  `Rt$Portal`, `Rt$TypedErrored`). It is handed the app alone — `export default function main(__app)`,
  `module(__app)`, a server fn's body `const __app = globalThis.__rx_app` — whose own are what is per app: its module
  instances (09 MO-1b; on the server an app is a request, SV-4), its prelude (`prelude(__app)`, below), its flights and the requests
  one arguments' question stands on (SF-2b), its declared error classes (SV-5a), where an action's panic is put
  (`asyncError`), its options and the dev server's handle. The helpers that read it take it first — `action`, `api`,
  `awaited` (the server's: what may cross, SV-5a), `dget`, `dset`, `effect` (the loop limit, C-3c), `errorClass`,
  `hoisted`, `inferred`, `jsClass`, `jsError`, `key`, `lookup`, `module`, `now`, `prelude`, `refresh`, `reg`, `serverCall`,
  `serverRef`, `serverWrap`, `word` (`rt$action(__app, gen)`) — and every other reads nothing of it; the list is
  `ref/compile/link.ts`'s `APP_TAKING` and the crate's `js::APP_TAKING`. Isolation, the order owners are made in and
  hydration ids are unchanged: an app's state is where it was, and only the way to a helper changed. A dependency's
  factory is stamped with the format (`module.__rxFormat = 3;` after it), and a factory without it — a package compiled
  for the table the runtime handed out before, or (format 2) one that reads a prelude the app made in advance — is refused where an app instantiates it, saying to build it again
  (`ref/compile/format.ts`); a runtime older than a package cannot link the package's imports. Each runner names its own
  copy of the runtime for the target it lowered to (rt.ts, rt-web.ts, rt-server.ts: `ref/compile/runtime-at.mjs`), the
  Vite plugin the app's or its own (CP-4a), on the import's own line. The scenario harness's handler rows run with the
  runtime module's namespace as `__rt` and keep `__rt.name(…)`, the app given the same way.

  *What the compiler names (2026-12-02, step 2).* Where the compiler knows from what is written which of a helper's
  ways it takes, it names that way, so that a program imports only the Solid primitives it needs (a store engine only
  where something holds a record or a list); each is the helper's own branch, unchanged, and both emitters decide alike
  (`ref/compile/emit.ts` `sourceShape`, `questionKind`, `primitiveLiteral`; `compiler/src/link.rs`):
  - `source`, in a production build, where nothing guesses it: `signalSource(name, init)` when the first value is a
    primitive written out (a string, a number, a boolean, `null`, `undefined`, a BigInt, a negative number — not a
    regular expression) and there is no key; `storeSource(name, init, key?)` when it is a list or a record literal.
    Anything else, a guessed source, and a development build (its first value may be a carried one of another shape,
    14 DEV-3c) is `source`, which decides as the program runs.
  - a question source, in every build, by its flags: `questionLayered` (guessed, written by path and plainly),
    `questionGuessedStore`, `questionDerived` (a guess over an equation), `questionGuessed`, `questionStore`,
    `questionSignal` — the `mode` still passed. `question` keeps choosing.
  - `a == b` beside a primitive written out is `(a === b)`, `!=` is `(a !== b)`: `eq` differs from `===` only where one
    side is a store and the other its snapshot, an object.
  A production build's app makes no development handle (rt-dev.ts's `devOf`; what reads it is behind `DEV`), whose
  carry snapshots stores.

  *What a program that uses only what Solid has ships (2026-12-02, after step 2).* A helper that a program does not name
  is not reached from what it does name:
  - `signalSource(name, v)` is given a primitive written out as it is (it reads nothing: no `untrack(() => v)`), and makes
    Solid's signal of it.
  - The prelude (`len`, `str`, `fetch`, `log`, …) is made by `prelude(app)` when a module first asks for it: a function
    that may read it (`main`, a factory, a server fn's body, an error class's getter) begins with
    `const __B = rt$prelude(__app);` where its module reads it, and with nothing where it does not (`emit.ts`
    `PRELUDE_DECL`, `link.rs` `prelude_decl`). The format is 3.
  - A client-only build (08 CN-3d: Solid's plugin with `hydratable: false`) lowers its views as Solid does for one (no
    hydration markers), and its `main` names no `hydrate`: `mount(view, true)` there says the build does not hydrate. A
    build that hydrates (dom) appends to its entry's `main` module, after Solid's output (no line moves),
    `import { hydrate as _$hydrate } from "@solidjs/web"; import { hydrates as rt$hydrates } from
    "@reactivescript/runtime"; rt$hydrates(_$hydrate);` (`jsx.ts` `HYDRATES`, `emit.rs` `hydrates`): the runtime's
    `mount` names `render` alone. `ref/crate.ts --lower` compares a fourth lowering, `spa`.
  - An action's writes are judged (06 AC-1l) by `dropped`, which the first action made installs (`runs`): with no run
    current a write always lands, so a program with no action ships no judge.

  | helper | lowers | over |
  | --- | --- | --- |
  | `source(name, init)` | `source x := e` (ST-1, ST-2a) | `createSignal`; structured: `createStore` behind a signal slot |
  | `signalSource(name, init)`, `storeSource(name, init, key?)` | the same, where the compiler knows the first value's shape (step 2, above) | `createSignal`; `createStore` behind a signal slot |
  | `question(name, fn, opts, mode, key?)`; by kind `questionSignal`, `questionGuessed`, `questionDerived`, `questionStore`, `questionGuessedStore`, `questionLayered` (same arguments) | `source x = e` (ST-5), with a guess (AC-3) or path writes | `createSignal(fn)`, `createOptimistic`, `createStore(fn)`, `createOptimisticStore` |
  | `memo(name, fn, opts)` | an equation (E-1), a hoisted `await` (R-1) | `createMemo` |
  | `deferred(name, fn, opts)` | `deferred x = e` (H-1) | `createDeferred` |
  | `keyed(name, key, fn)` | `x key k = e` (ST-4) | `createMemo` + `createProjection` |
  | `kept(v)` | a value an equation keeps beside `pre self` (C-2): a whole source or projection, copied at its root | none |
  | `draft(seed, body)` | `x = draft(pre x -> s) { … }` (ST-3) | `createProjection` |
  | `pre(get)`, `preOr(v, init)` | `pre y -> i` of another node (C-2) | `createMemo` |
  | `firstPaint(f)` | `await e -> v` (R-7) | the `loadingValue` option |
  | `clientQuestion(opts)` | an awaited call into `client` JS (SV-7b) | the `ssrSource: "client"` option |
  | `awaited(v)` | `await e` — the flight the memo returns or the action yields | identity on a promise |
  | `hoisted(name, get)`, `reg(name, entry)` after it | an equation's hoisted awaits, which `refresh` re-asks with it: claimed by its accessor | — |
  | `effect(n, inputs, apply, at)` | `effect (…) { … }` (EF, E-12). `at` (since 2026-12-01, 02 C-3c): the effect's place, a list of strings — `"<module>:<line>"`, the module as a declaration is named (10 SV-5a: its path from its package), then each input as written (`["src/main.rx:5", "n", "props.value"]`) — which the runtime's breaker names in `EFFECT_LOOP`; code compiled before it passes none, and is named by its apply's text | `createEffect(compute, { effect, error })` |
  | `action(gen)` | `action f(…) { … }` (AC-1, AC-7); an inferred action, `(ps) => action(function* () { … })()` (AC-1b) | `action` over a generator |
  | `refresh(name, get)`, `affects(get)`, `until(p)` | AC-4, AC-5, AC-6 | `refresh`, `affects`, `until` (`until`: client build only) |
  | `snapshot(get)` | an imperative read (H-10, R-f-7) | `untrack` |
  | `untrack`, `latest`, `isPending` | `peek` (E-5), `latest` (R-12), `pending?` (R-9) | the same |
  | `eq(a, b)`, `fmt(v)` | `==` through a store (ST-2), a template part | — |
  | `errorClass(name, params, msg)`, `isA(e, classes)`, `PANIC` | `error C(…)` (R-f-1), a typed catch, `Panic` (R-f-10) | a subclass of `Error` |
  | `throw(e)` | `throw` as an expression (R-f-3) | — |
  | `settle(p, match, alt)` | `await … catch …` in reactive scope: a matching rejection lands `alt` as the answer where it is awaited (R-f-4), so it never becomes an errored node | `Promise.prototype.then` |
  | `catchMemo(f, match, alt)`, `catchRead(f, match, alt)` | no source form since 2026-11-19 (`CATCH_NOT_ON_AWAIT`, R-f-4); kept in the runtime until the lowering that emits them is removed | `createErrorBoundary` |
  | `tryCatch(f, match, alt)` | `await … catch …` in imperative scope | `try` |
  | `context(name, dflt)`, `provide(c, entry)`, `use(c, owner)`, `useGet(c, owner)`, `owner()` | contexts (RG-7) | `createContext`, `setContext`, `getContext`, `getOwner` |
  | `module(key, factory)` | an `.rx` dependency, once per app (MO-1); `key` is the file's name in a sibling-file build, the factory itself when modules are imported by source for a bundler (`rxc app`), so a module two programs share is one key | — |
  | `result(self, whole, parts)`, `parts(acc, name)` | what a fn answers, in a library build (09 MO-13i): JavaScript's call is handed `parts()`, `.rx`'s the accessor, with its parts kept beside it for a fn that hands them on | `getOwner`, `runWithOwner` |
  | `serverRef(name, fn)`, `serverWrap(name, fn)`, `serverCall(name, gen, args)` | a server fn as the client calls it, a wrapped one (the wrapper's own function, 12 SF-1d), and its body (12 SF-2, SF-6, SF-7) | Solid's `"use server"` functions |
  | `show(v)`, `kids(v)`, `view(v, f, plain)`, `scopedClass(v, hash)` | `{e}` (a value formatted, a view inserted; `undefined`, `null` and a boolean show nothing, as JSX has it, since 2026-11-29 — they printed `undefined`, `null`, `true`, and a port of a Solid app showed `(undefined)` where the original showed `()`, S-surface-21; `str(e)` is the text of any value); `<props.f … />`, a view applied (RG-4c; `plain`: what is no function of a parameter is content); `{props.children}`, a component's children (a view, or the list of views and strings a JS library passes, inserted as it is — `show` printed a list of strings as the list it also is, until 2026-11-24; `undefined`, `null` and booleans print nothing, as JSX has it, since 2026-11-25 — only a JavaScript host gives them; `kids` by whatever name the children are read, 03 RG-4b); a dynamic class with the view's scope (CSS-2). On the server neither escapes: the compiled view wraps every hole in Solid's `escape` (the runtime escaped as well until 2026-11-24, and a served `a < b` read `a &lt; b`: S-server-5) | — |
  | `TypedErrored`, `Portal` | `errored fallback(e: A)` (R-f-4), `portal` (RG-8) | `Errored`, `Portal` |
  | `prelude(app)` | the language's built-in functions (`len`, `str`, `map`, `filter`, `sum`, `every`, `indexOf`) and `log`, where nothing binds the name (09 MO-1d): `__B.len(…)`, `__B` the module's `rt$prelude(__app)` | — |

  The app itself: `mount(view, hydrating)` in the client build (`hydrating` where its `main` registered Solid's
  `hydrate`, `hydrates(h)`: a build that hydrates), `stream(view, sink)` in the server's.

  *A module is one module, whatever URL serves it (2026-11-24).* `module`'s
  key is the factory where modules are imported by source, which is one
  factory for one module in a bundle. A dev server is not a bundle: it
  serves a module again, under a new URL, after an edit of a file its
  program holds, and the browser evaluates each URL — a second factory for
  the same text. Vite 8 goes further: it writes the query of a module it
  marks `?import` (every module whose extension it does not know: `.rx`)
  in two orders, `?t=…&import&rx-dep` where it patches an importer's cached
  code and `?import&t=…&rx-dep` where it compiles an importer again, so one
  edit leaves one file loaded twice *in the same page*, after a full reload
  too. Two factories were two instances: a context declared in a module
  the app's entry and a route file both import was two contexts, and the
  route file read `RG-7b: no provision for team` for what the entry
  provides (met 2026-11-23, on TanStack Router with `.rx` route files:
  editing the index route's file). So under the dev server the front end
  names each compiled module — `module.__rxKey`, its path from the
  project's root, the way it is imported (a dependency, `?rx-lib`,
  `?rx-page`: three modules to a bundler, CP-4d, and so here) and a hash
  of its compiled text — and `module` keys an
  instance by the name where the factory has one: the same file with the
  same text is one instance however often it is evaluated, and an edited
  module, whose text differs, is another. A build names nothing (a module
  is bundled once). `compiler/test/vite.mjs` (*context*) holds it without
  a router — the cause is the dev server's — and
  `bench/tasks/router-rx-routes` with one; `runtime/test.mjs` the keying.
  The two spellings are a defect of Vite's, recorded and not filed.
- **CP-4c (The harness's, not the package's).** `reg`, `lookup`, `dget`,
  `dset` (a scenario's `handler` rows reach any live binding by name),
  `api` and `jsError` (`./api` and its declared errors as test flights,
  where a program imports the real module), `B.fetch` and `B.fail` (the
  scenario prelude), and `flights`, `lastKey`, `log`, `asyncError`,
  `frame` (what the runners observe). Compiled code calls them only in a
  conformance build — the compiler's option for running `scenarios/`
  (CP-5); `ref/compile/emit.ts` emits one for the runners. An app has no
  table of its names and keeps no log (2026-11-25: a table kept every
  binding of every instance, `compiler/test/leaks.mjs`). An app's code
  calls `api` too, for an import of `./api` (MO-8c): given no `api`, the
  app has no one to answer the call, and a development build says so on
  the console at the first, once an import. The language's `log`, which
  writes to the `log` the runners observe, prints in a development build.
  A runner's app (`createApp({ conformance: true })`) is silent.

  *`fetch` and `fail` are names only there (corrected 2026-11-24).* Both
  checkers took an unimported `fetch` or `fail` in any program, and an app's
  compiled code called the harness. The mark is the load's
  (`ModuleSet.conformance`): the checkers, the emitters and the projection
  read that one mark, so a check and its build cannot differ. `ref/`'s
  runners set it for a scenario's program and ask the crate with it
  (`rxc conform`, `lower` and `project` on stdin, `conformance: true`); no
  command that takes a file does, nor the Node-API build, the Vite front
  end, `rx-lib`, the language server or `rx-tsc`. Without the mark an
  unbound `fetch` or `fail` is `UNBOUND`, as JavaScript's other globals
  are, and `./prelude` has neither. S-module-46,
  `compiler/test/names.mjs`.
- **CP-4d (A JS host's `.rx` components).** A JS module may import an
  `.rx` module for its components rather than mount a program from it:
  `import pages from "./pages.rx?rx-lib"` compiles the module as a
  dependency is (`module(__rt)`, returning its exports; `rxc app --lib`,
  the Node-API `app(…, library)`), and the runtime's
  `components(pages)` turns those exports into Solid components the host
  renders itself (`const { PersonCard } = components(pages)`), or, the
  same bound, by name (`import { PersonCard } from "./pages.rx?rx-lib"`;
  the build's `components` lists the module's exported components). They are
  bound to the page's app (09 MO-13g), made on first use where the page
  has none: on the client, the first app of the page — an `.rx` program's
  own, where there is one; on
  the server, the request's, kept on Solid's request event
  (`locals`), so module state is per request (SV-4) as
  in a program's own server, and outside a request the render's (one per
  `renderToString` or `renderToStream`, found through the owner). A
  request's state lasts as the request does, across its renders, and a
  host may hold it (`holdRequest()`, 09 MO-13g). A host
  may pass the app itself
  (`components(pages, app)`); on the server, a use outside any render and
  any request with
  none passed throws (proposed 2026-11-21: one app for the process would
  share module state across unrelated renders; 2026-11-22: a render alone
  is enough, since it has an owner the app can be kept by). The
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
  A file-based router that takes `.rx` route files imports each as its
  page (2026-11-23): `import Person from "./routes/people/[id].rx?rx-page"`
  is `?rx-lib` with the module's **default component** as the default
  export, bound as the named ones are (the module itself is `__rxModule`);
  a module with no default component is refused there. It is what a
  router whose route file's default export is the page asks of a route
  file (`filesystem-routing`'s `toRoute`, with `extensions: ["rx"]`:
  `bench/tasks/file-routes`); `rx-tsc` types the import by the component's
  props. A route file is imported one way: the same module imported with
  `?rx-lib` and with `?rx-page` is two JavaScript modules, and two
  instances. Imported with no query, an `.rx` module is the program's entry to
  JavaScript, its one export the default that mounts it: a name other
  than `default` imported so is `ENTRY_NAMED_IMPORT` in `rx-tsc`
  (2026-11-29: TypeScript read the projection's exports, so a server fn
  imported from a `.ts` module type-checked and the build failed with
  `MISSING_EXPORT`); a server fn JavaScript would wrap (a router's
  `query`) is wrapped where it is declared (12 SF-1d), and the pages
  import what the wrapper answers from that `.rx` module (2026-11-29: the
  HackerNews port's data layer, run, Back answered from the router's
  cache; a fn JavaScript calls stays a JavaScript module's, declared in a
  `.d.rx`). What the host does with the components it renders — which
  contexts it provides, which layout a page is rendered in — is said by a
  host declaration (09 MO-14), and a component its view names is then
  checked there, not under a root of its own. A component of the host's
  own that an `.rx` component applies — the router's component in the
  app's entry, a layout's `<Outlet />` — is imported by that declaration
  from its JS module, and the host's records are then checked where it is
  applied (09 MO-14f). TanStack's generator, as released, has no option
  that admits an `.rx` route file, and its route files are the few lines
  of TSX above; with the option a fork adds (`routeComponentExtensions: {
  ".rx": "?rx-page" }`: 09 MO-14, *The native shape*) the generator imports
  each `.rx` route file as its page and writes the route object itself,
  which is `?rx-page` used as it is with `filesystem-routing`
  (`bench/tasks/router-rx-routes`).

  *A page's route options (2026-11-25).* A route is more than a
  component: a loader, the search it validates, what runs before it
  loads. With TanStack's generator those lived in a TS route module
  beside the `.rx` page, because a page module gave JavaScript its
  component and nothing else. An `.rx` module may export them as what
  they are, a record of functions —

  ```rx
  export route = {
    loader: () => fetchPeople(),
    validateSearch: (search: Record<string, unknown>) => ({ tab: search.tab === "role" ? "role" : "name" })
  }
  export default component Home() {
    people = useLoaderData({ from: "/" })
    …
  }
  ```

  — and a module imported `?rx-page` or `?rx-lib` hands JavaScript each
  **exported equation whose right side is a record literal of function
  literals** as a plain record under its name (`import { default as
  Page, route } from "./routes/index.rx?rx-page"`), beside its
  components. The build lists them (`records: { route: ["loader",
  "validateSearch"] }`), and each function of the record calls the
  module's own, in the page's instance of the module — made at the
  first call, as a library's exports are (09 MO-13e), so the record
  exists when the importing module is evaluated, before any app is
  mounted, which is when a router builds its tree. `rx-tsc` types the
  import by the module's projection (`typeof M.route`), so the types
  reach the host: the route TanStack's generator writes
  (`createFileRoute("/")({ ...route, component })`, the fork's
  `routeComponentOptionsExport`, 09 MO-14 *The native shape*) is typed
  by the loader and the validator the file exports, and through the
  registered router so are `useLoaderData({ from: "/" })` in the page
  and the `search` a `<Link>` to the route must give. **Nothing is
  added to the language**: an exported equation and a closure are what
  they were, and the checkers hold the functions as they hold any made
  in reactive scope (02 SC-3) — pure. A loader asks (`() =>
  fetchPeople()`, a `pure` import or a server fn); one that does
  something (`() => log("home")`) is `IO_IN_REACTIVE`, one with a
  statement body that writes is `REACTIVE_WRITE_IN_OWNED_SCOPE`, where
  it is written. What a host does not get: a record with a field that
  is no function literal (it stays the module's value, read through the
  module), and a route's own *components* (`errorComponent`,
  `pendingComponent`) — a component in a record of an equation is a
  value (09 MO-11c), and where the host renders it is not said; a
  route's failure and wait are held by regions, in the layout or the
  page. It names no router: a record of functions is any host's.
  `compiler/test/vite.mjs` (`records`); `bench/tasks/router-rx-routes`
  (a loader and a validated search, three type probes, three variants).

  *A route's record apart from its page (2026-11-29).* A file-based
  router builds its tree from every route's record when the app starts,
  and loads a page when it is shown; SolidStart asks a route file for its
  record alone (`?pick=route`), so that the tree in the entry holds no
  page. filesystem-routing writes the same for an `.rx` route file
  (`$$route: { src: \`${src}?rx-page\`, pick: ["route"] }` asks for
  `x.rx?rx-page?pick=route`), and the plugin compiles it as a
  **route-only module**: the exported records picked, the fns and types
  of the module they name, and the module's imports they name, read off
  their text — nothing else, so neither a component of the page nor a
  module only its components import. A name picked that the module does
  not declare is `undefined` (a route with no record, as the router reads
  one), so one `toRoute` serves every route file; one that is not an
  exported record of functions is an error. The route-only module is a
  JavaScript module of its own, with an instance of its own (MO-13e), so
  a record that names anything of the page that an instance holds — a
  source, an equation, a server fn, an error class, a context, a
  component — is refused, naming it: import it from a module of its own,
  or the page whole (`?rx-page`, the record then in the page's instance).
  What the record calls of another `.rx` module (`./api.rx`'s
  `getStories`) is that module's, one instance in the app as for the
  page. `rxc app page.rx --pick route`, `app(…, pick)` in the Node-API
  build. Measured on the HackerNews port (the same tree, its client entry
  chunk): the whole page with its record 18.85 kB (gzip 6.77), the
  route-only module 13.63 kB (5.29), no record at all 12.55 kB (5.03).
  `compiler/tests/cli.rs` (the record and what it names, no component;
  a record that names the page's state refused), `compiler/test/server-fns.mjs`
  (start mode, every route picked: the entry loads the record of `/q`
  and none of a page, and each page is served).

  *Solid's start mode (2026-11-24).* `@solidjs/vite-plugin` 3 has Start as
  a mode of the plugin — `solid({ start: true, ssr: true })` — which owns
  the entries, the dev server's render and the build: an app is its root
  component and whatever it renders, with no `index.html`, no mount file
  and no server file, and SolidStart is not needed for it. The root is a
  Solid component, and an `.rx` root is named as it is:

  ```ts
  const app = "src/App.rx";
  solid({ ssr: true, start: { app }, frontends: { ".rx": rx({ pages: [app] }) } })
  ```

  `start.app` takes any file there is, and start mode writes the import
  itself, with no query; a plain import of an `.rx` module is a program's
  entry (what `createApp` mounts), and a front end is not told who imports
  a module. So the front end is told which module: one that `rx({ pages })`
  names is compiled as a page — its default component, as `?rx-page` says
  — when it is imported with no query, and counts as a host's in a
  whole-program check. (Until this was taken, `src/App.ts` was one line,
  `export { default } from "./App.rx?rx-page"`, and it still works. The
  convention alone — `src/App.*` with no option — looks for five
  extensions, `.rx` not among them; that part is the plugin's.) The routes
  are `filesystem-routing`'s, over `.rx` route files, as in a client-only
  build. Built and run: `bench/tasks/start-mode` — each request rendered
  on the server, streamed and hydrated, by the Node server start mode
  emits and by its dev server.
  Under the dev server the app's modules run on Vite's copy of Solid, and
  a package Vite leaves to Node runs on Node's: the runtime must be the
  app's. It is, with the compiler listed (CP-4a, *Who installs it*).
- **CP-4e (A package's `.rx` modules) — proposed 2026-11-22.** A library
  written in `.rx` is built once for every app (09 MO-13e): `rx-lib`
  (`compiler/lib.mjs`, the bin of `@reactivescript/compiler`) compiles each
  module as CP-4d's library module is compiled (`rxc app --lib`, for `dom`
  and for `ssr`), and writes beside each pair the module that an import of
  the package resolves to. That module exports the factory as `__rx`,
  which a compiled `.rx` importer instantiates in its own app
  (`__rt.module(__rx, __rx)`, 09 MO-13c), and every other export through
  the runtime's `library(factory, name)`: a function per export that finds
  the app as `components` does (the page's, 09 MO-13g: on the server the
  request's, else the render's) and
  calls the instance's export — so one helper serves a component, an
  accessor, a fn, an action and an error class (`Symbol.hasInstance` tests
  the instance's class). `library` instantiates the module in a root of
  its own, named by `name` (`createRoot(…, { id })`, 09 MO-13h): made
  under no owner in the browser, and on the server under the owner the
  runtime keeps for the request, or outside a request under the render's
  root owner, so the state of a module first read inside a
  `<Show>` is not disposed with it, and its nodes' ids do not depend on
  where that was. A module
  with a fn that instantiates, or that holds no state (MO-13g), is bound by
  `primitives(factory, name, refs, stateless)` instead: the same, with the
  `ref` parameters of each fn by index, calling a fn so that it hands back its
  parts (MO-13i). They are the names the runtime adds
  for packages, and it is Solid's `createRoot` and a `Proxy`;
  `holdRequest()` is the other, a count (09 MO-13g). Which render the
  caller is in is Solid's public `getHydrationWriter()`. That render's
  root owner, and the request scope's event read in silence, are Solid's
  internals: read in `ref/compile/solid-internals.ts` alone, each
  checked against the public answer, refused by name where Solid is
  shaped otherwise, and asserted by `runtime/test.mjs` (09 MO-13h).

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
  `compiler/src/model.rs` (filled by `check.rs`). `ref/model.ts file.rx`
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
(comments dropped, both printed by oxc). With `RX_CRATE=1`, the runners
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
  attribute (its name), and each leaf kept as text (CP-8c). A node the
  compiler makes has none (`Span::NONE`).
  `ref/` keeps lines: its AST is the grammar's specification, and the spans
  are where the crate's parser was, not a second grammar.
- **CP-8b (what a span promises).** Inside the source and inside its
  parent's span; a declaration's, a statement's and a markup item's span
  starts on the line the node records; a name's span is the name, a
  member's ends with its property, an element's starts with its tag.
  `compiler/src/spans.rs` checks this, and `ref/crate.ts` runs it on every
  program. (Statements' lines were not checked until 2026-11-29: a parser
  that gave each statement the line it ends on passed the check — the
  2026-11-28 review's plant B — and was caught only where `ref/` disagreed.)
- **CP-8c (the projection).** The crate projects a checked program as
  `ref/types/project.ts` does — the same program, not the same text
  (2026-11-29): the crate builds the projection as a tree of its own and
  prints it with a printer of its own (`compiler/src/tsx.rs`), so its
  spacing, quoting and parentheses are the printer's, and `ref/crate.ts --project`
  holds the two to one TypeScript syntax tree, as oxc's parser reads each,
  with positions, quoting, the parentheses a printer adds and JSX layout set
  aside (it held them text for text until then; a `.d.rx`'s declaration and
  a module's stub are still compared as text). It records mappings: a piece
  of the projection that is a piece of the `.rx`,
  the same text on both sides — every name, member, literal, written type,
  tag and attribute the projection copies. Each node of the tree carries
  what it is of the `.rx` (a mapping, a range, or nothing); the printer
  records where each such node's text starts and ends, and the parentheses
  it put around it, as it writes them (rsvelte's emitter; until
  2026-11-29 the projection was an `oxc_ast` tree printed by oxc's codegen
  and its ends read from oxc's parse of the print). Nothing in rxc reads
  the print back: `ref/crate.ts --project` and `compiler/tests/positions.rs`
  hold every range and helper extent to a node oxc's parser reads in the
  projection, or the parentheses around one. Helper text the
  projection writes by design with no place in the `.rx` — the prelude's
  imports, the entry's mount (MO-1c), a slot bound again after an `await`
  (TY-2a), what the loader made (no span, CP-8a) — is listed as
  `generated`. `rxc project app.rx` prints the
  files, their mappings (`[generated, source, length]`) and the prelude;
  `RX_CRATE=1 npm --prefix ref run types` checks the scenarios on it.
  A name, a literal or a member is placed by its node's span. A declared
  name, a parameter, a written type, a write's target, an import's names
  and path and a record's key are fields of their node, kept as text; the
  parser records where each was read (`Program::names`, its leaves,
  2026-11-29), and they are mapped from there: the first leaf of the node,
  outside every node within it, that holds the text, in the order they are
  written (2026-11-28: they were searched for in the node's own text;
  before, anywhere in the node, a body's read of a parameter included). Same text on both sides does not
  make a mapping right — a parameter mapped onto a read of it in the body
  holds — so `ref/crate.ts --project` also checks each mapping against the
  tree (`names_misplaced`): inside the node it is the text of, in no node
  within it, and no two of a node's names on one place. The projection
  writes a range too for what it puts around an expression: each
  expression's printed text, and with the parentheses its printer adds
  (`(a + b) * c`, `() => ({ … })`), a `ref` argument's accessor
  (`() => (a)`), a record's key, which it quotes, a namespace's member as
  the `.rx` writes it (`Select.Root` for `Select$Root`, MO-11q) — the node
  TypeScript reports on, so an error starts where it does in the `.rx`.
- **CP-8d (diagnostics).** `rxc check --json` gives each diagnostic and
  parse error a range, as an editor and an agent read it: 1-based lines,
  0-based columns in UTF-16 code units (LSP's), and byte offsets. The
  checker is line-precise (CN-1a), so a diagnostic's range is its line's:
  from the first node that starts on it to the furthest any such node
  reaches on it (decision 9).
- **CP-8e (the editor).** An editor's parse recovers: a declaration that
  does not parse is a parse error on its line and is skipped to the next
  line that starts at column 0, and a missing expression is an empty name,
  so the rest of the module still checks and projects. An empty name
  reads nothing, so every loop of the parser that reads parts one after
  another (statements, a case's statements, declarations) reads something
  on each turn or stops: a turn that read nothing is a parse error where it
  stands, in both parsers (2026-11-30, the fourth review's N4-2: `switch
  (n) { case 2: n = 3 }` read the empty statement before `=` for ever —
  `rxc check` and the language server never answered, the WebAssembly
  build ran out of memory; `ref/mutants`' syntax module is the fuzz pass
  that holds it, with a hang a failure). On a module that
  parses, the recovering parse gives the strict parse's tree and no errors
  (`rxc conform` checks it on every program). `rxc serve` answers a
  language server a line at a time: per file, with the editor's unsaved
  text as overlays, the projection with its mappings (exact text) and
  ranges (what was written for an expression or statement, for placing
  type errors) in UTF-16 offsets, and the file's parse errors, else its
  checker diagnostics (CP-8d). `tooling/rx-language-server` is a Volar
  server over the same requests, and `tooling/vscode-rx` its VS Code client.
  The server runs the crate's WebAssembly build in process (decision 10).
- **CP-8f (`rxc check` reports every module, 2026-11-28).** `rxc check`
  loads the program as the editor does (CP-8e), so a module that does not
  parse hides no other's errors. For each module that does not parse it
  reports the parse error a strict parse stops at (the message it always
  gave), and then the checker's diagnostics of every module that imports
  none of those, directly or through another. A module that imports one
  is not checked, nor is a JS host's view (MO-14), which renders the
  program's components: what the broken module declares is not known, and its
  diagnostics there would be about the parse error again. It stopped at
  the first module that did not parse, so a second file's errors showed
  only once the first was fixed (solidjs/reactivescript#98, 81aaa4a7;
  `compiler/tests/cli.rs`). `rxc compile` and the builds still stop: they
  have nothing to emit for a module that does not parse. The reference has
  no command line; its runners load programs that parse.
- **CP-8g (a content mapper, a cross-check, 2026-11-29).** A checker that
  takes content mappers (TypeScript 7.1's protocol; tsrs has it) can read
  a `.rx` file itself as the TSX the crate projects it to
  (spec/archive/rsvelte-architecture-2026-11-28.md, item 1: adapt, served
  to tsrs and not to Microsoft's TypeScript 7 builds). The crate writes
  the **store**: `rxc project --store [--prelude path] a.rx…` loads each
  module as rx-tsc asks for it (recovering, with what it imports:
  `serve::analyze`'s projection, importing the prelude from `path`) and
  prints `{files: {path: {source, text, extension: ".tsx", mappings}}}`, a
  segment `[virtualStart, virtualLength, originalStart, originalLength,
  kind]` in UTF-8 bytes — kind 0 a mapping (CP-8c, the same text on both
  sides), kind 1 a range (an atom: a place in it is its original whole).
  The protocol's segments may not nest and the crate's do, so they are
  flattened (`mapper.rs`): a mapping inside a longer one is left out, and
  a range keeps only the gaps no finer segment covers, ranges innermost
  first; a module that does not parse is an empty projection, as rx-tsc
  reads it. `rxc mapper` is the **mapper**: the process the checker
  starts (a package's `typescript.contentMapper.exec`), JSON-RPC 2.0 over
  stdio with `Content-Length` headers — `initialize` (positions in
  UTF-8), `openProject` (its options name the store:
  `contentMappers: [{package, extensions: [".rx"], options: {projections:
  <store>}}]` in the tsconfig), `transform` (the store's file, refused
  where its `source` is not the text the checker read), `closeProject`,
  `shutdown`. The checker runs a mapper only with `--runExternalCode`
  (without it: `TS18068: Content mappers require the '--runExternalCode'
  command line flag`), so every run that uses one passes the flag; tsrs's
  API (`parseConfigFile`, what rx-tsc calls) does not take it.
  `bench/mapper.mjs` is the **cross-check**: over every task of the
  benchmark without a `prepare` step and `examples/shop`, each as its good
  program, each `types` probe and each `bad` entry TypeScript refuses,
  rx-tsc and `tsrs -p tsconfig.mapper.json --runExternalCode` (the unit's
  tsconfig extended, `.d.rx` excluded) are run, and every TypeScript error
  is compared by file, line, column, code and message, chain included;
  any difference, a checker that does not finish, or a refused variant
  with no error fails it. What rx-tsc says of a `.d.rx` (TY-6) is not
  compared: the mapper arm reads none. It runs in `scripts/ci` (`mapper`)
  and as the bench workflow's `mapper` job. **rx-tsc stays the checker of
  record**: it also runs the boundary checks (TY-6), `--rx-strict`'s gates
  and the host-drift check, and the benchmark's `gate` and `ts` rows read
  its output. Measured at its commit (tsrs `7.1.0-beta.tsrs5`, TypeScript
  `7.1.0-beta` at `microsoft/TypeScript@3e9236361fa9`; Solid caba92afb;
  darwin-arm64): 121 units of 31 tasks and the example, 97 errors, the
  same 97 in both, place for place (the spike of 2026-11-28 found 78 of
  97 in place before CP-8c's ranges). Positive controls: every segment's
  original one byte on fails 226 comparisons (tsrs itself refuses each
  verbatim segment whose text differs, `TS18073`), only each range's
  fails 41 (which tsrs cannot see), a unit's last file with no segments
  fails 178. Times (`node scripts/heavy.mjs … --exclusive`, release
  builds, per unit the median of three warm runs after a first, summed
  over the 121): rx-tsc 21.3 s wall, 25.7 s CPU (first runs 21.8 s,
  24.7 s); the store 0.78 s wall and tsrs through the mapper 3.38 s wall,
  6.8 s CPU (first runs 0.78 s and 3.39 s) — 4.2 s against 21.3 s, about
  5x; per unit, a median of 0.144 s against 0.026 s. rx-tsc's time also
  holds the crate's own diagnostics and TY-6, which the other arm does
  not do; a first run is the first process on a unit with the file cache
  warm (a cold disk: UNMEASURED), and the store's CPU is under
  `/usr/bin/time`'s 10 ms a run (UNMEASURED). Not run on Linux or Windows yet (tsrs ships both,
  x64 and arm64; the workflow's job runs on ubuntu-latest x64): UNMEASURED
  until it has run there. A `.d.ts` that a `.d.rx` stands for (TY-4b) and
  a package declared in `rx-types/` are served by rx-tsc from memory and
  are not in the store; no unit needed one (the 2026-11-28 spike found
  the same: each task commits its module's `.d.ts`), and the prelude is the file
  rx-tsc writes (`node_modules/.reactivescript/prelude.d.ts`).
- **CP-8h (positions, line ends, a byte-order mark; 2026-11-29).**
  *A position is a byte offset into the file as it was read* — a span, a
  mapping, a range's `offsets` — and a line and a column are computed from
  it when one is printed (`spans.rs` `Lines`). *A line ends* at `\n`,
  `\r\n` or a lone `\r`, as LSP counts lines: in every tool — the crate,
  `ref/`, `rxc check`, the language server, `rx-tsc`. U+2028 and U+2029 are
  no line ends to a position (LSP does not count them; TypeScript does,
  and `rx-tsc` places its errors by offset). *A column* is UTF-16 code
  units from the line's start (LSP's) and stops at the line's text: an
  offset on a line's `\r\n` is the column past its last character, not
  one between the `\r` and the `\n`. *The parser reads a lone `\r` as
  `\n`* (`parse::line_ends`, `lineEnds`: one byte, or one UTF-16 unit, for
  one, so every offset holds), so a file saved with classic Mac line ends
  is the program saved with `\n` ones; the loader keeps the module's text
  as the parser read it, so spans, ranges and the projection read one text
  at one offset. *A line comment ends* at any of JavaScript's line ends —
  `\n`, `\r`, U+2028, U+2029 — as JavaScript's and TypeScript's do (and
  the TSX grammar tree-sitter's extends); U+2028 and U+2029 are passed
  over between tokens where `\n` is. *A leading byte-order mark* (U+FEFF)
  is not part of the program: the parser starts after it, so no node
  starts in it, and no column counts it, since an editor shows none (VS
  Code takes it off the text it holds); but it stays in the text, and
  offsets count it, so a span is still an offset into the file as read. A
  language server whose client holds the mark in its text counts it in
  each character it sends (`rxc.js` `character`); the Vite plugin's scan of
  a module's imports reads past it. Why: each of these was a bug both
  checkers had alike, which parity cannot see — a file saved with a mark
  was a `PARSE` error on line 1 about writes; with lone `\r` line ends every
  diagnostic was on line 1; with lone `\r` after a leading `//` comment the
  comment ran to the end of the file, so the module was empty and checked
  clean (a `.d.rx` declared nothing). `ref/crate.ts --text` runs every
  program also with a mark, with lone `\r` line ends and after a comment
  ended by one, and holds each to the program without (the same tree,
  lines and diagnostics, on each side).

## CP-9 — The crate's structure, a ratchet

Taken 2026-11-29 (spec/archive/rsvelte-architecture-2026-11-28.md, item 3:
adapt). The crate's modules are in layers; a module uses only modules of a
lower rank, and one rank is siblings, which use each other in neither
direction. Lowest first:

| rank | modules | from |
|---|---|---|
| 0 | `ast` | 02 §1 |
| 1 | `names`, `content`, `lex`, `scope`, `json` | CP-4, SV-7d, 07 §3b (the literals read as JavaScript reads them), `ref/src/scope.ts` (the scoped visitor), the JSON the crate writes (rsvelte P5) |
| 2 | `parse` | 07 |
| 3 | `spans` | CP-8 (what parse's spans promise) |
| 4 | `signature`, `overlay` | MO-3, MO-9; MO-8y (a project's declaration read over the one below it) |
| 5 | `modules` | 09 |
| 6 | `model` | CP-6 (data only) |
| 7 | `awaits`, `infer` | R-1, AC-1b…e (analyses the checker runs) |
| 8 | `check` | 08 (fills `model`) |
| 9 | `devkeys` | DEV-2 |
| 10 | `js` | CP-1a |
| 11 | `oxc`, `tsx`, `dts` | CP-1c; CP-8c (the projection's tree and its printer, which records its positions as it writes); TY-4b, TY-6 (a `.d.rx` as TypeScript) |
| 12 | `emit`, `project` | CP-1, TY-1 (the two back ends) |
| 13 | `app` | CP-4b |
| 14 | `serve` | CP-8e |
| 15 | `node`, `wasm`, `main` | entry points |

- **CP-9a (the edges allowed).** The tree did not keep to the layers when
  they were written down: 9 edges went up, with 35 uses (at c458a7c2) —
  `ast → check` 11, `infer → check` 15 and `awaits → check` 1 (the tree
  walker, `check::Node` and `check::children`, lives in check.rs),
  `modules → check` 1 (`Diagnostic`), `check → emit` 1, `parse → spans`
  2, `parse → signature` 1, `signature → modules` 1, `app → serve` 2 —
  and with them 13 of the 21 modules are one cycle. They are listed in
  `scripts/structure.json`, each with its uses and what it is, and the list
  only shrinks: a new edge up or sideways fails, an allowed edge used more
  fails, and an allowed edge used less or no longer fails until the record
  is lowered, so the room it left is not taken again.
- **CP-9b (sizes).** Each `.rs` file of `compiler/src` has its size in lines
  recorded; it may grow past it by 3%, and at least 20 lines (check.rs
  14,497 + 435, parse.rs 5,499 + 165, project.rs 1,897 + 57; a small file
  20). There is no fixed limit (rsvelte's is 600 lines): the crate's
  files are twins of `ref/`'s (CP-5), and splitting one side alone makes
  the pair harder to read side by side. A file that shrinks by more than
  the margin fails until its record is lowered. A record is never raised
  by the tool: raising one is a decision, made by hand in the commit that
  needs it and said in its message.
- **CP-9c (the check).** `node scripts/structure.mjs` checks the tree
  against the record (`--graph` prints every edge and size, and the
  cycles); `--tighten` lowers the record to the tree and never raises it,
  and gives a new file its first size. A new module goes in a layer
  (`LAYERS` in the script) by hand. A use is a path `crate::m`,
  `super::m` (every module is top level) or `reactivescript::m`, read with
  regular expressions outside `//` comments; a path a macro builds is not
  seen. A file's `#[cfg(test)] mod` and what follows are its tests: their
  edges are printed (4 go up: integration tests placed in a lower module)
  and not checked. `scripts/structure.test.mjs` plants an upward edge, a
  grouped sideways edge, an allowed edge used once more and one no longer
  used, a file past its margin and one shrunk, a new module, and a
  comment, and each must be refused (the comment accepted). Both run in
  `scripts/ci` (`structure`) and in the suites workflow.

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
   gets the nearest mapped piece, as Volar does for Vue's and Svelte's.
9. **A diagnostic's range is its line's** (CP-8d, 2026-10-27, taken by
   default — veto here). The checker reports lines (CN-1a); narrowing each
   rule to the node it is about is per-rule work in both checkers, left
   for when an editor shows where it falls short.
10. **The language server runs the crate as WebAssembly** (CP-8e,
   2026-10-27, taken by default — veto here). Volar makes a file's virtual
   code synchronously, so the requests are synchronous calls into the
   crate built for `wasm32-unknown-unknown` (`compiler/src/wasm.rs`, a C
   ABI over linear memory with the host reading files), loaded once: one
   `.vsix` for every platform, about a millisecond per analysis. `$RXC`
   names a native `rxc` to run as `rxc serve` per request instead; both
   give the same answers (the LSP tests run on each). The Node-API build
   of decision 7 would serve the same requests, but one binary per
   platform; this build answers only `serve.rs`'s requests, so it is not
   decision 7's missing WebAssembly fallback for compiling.
