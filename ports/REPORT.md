# Ports round: Query gaps, Formisch, Router, tracker app — progress report

Started 2026-12-13 13:10 UTC on branch `fix/phase-1-action-safety` (HEAD 0210027b plus the uncommitted work that was
already in the tree). Nothing here is committed. Each item says what changed, how it was verified, and the command that
reproduces it. "Open" items are not done.

## Combined verification on December 14, 2026 (Tokyo)

This is the shared working tree. The changes are uncommitted and the
`ports/` directory is untracked. A checkout of the branch alone will not
reproduce these results. Earlier tables record runs during individual phases.

| Check | Result |
| --- | --- |
| Rust and reference diagnostics, model and signatures | 1,501 of 1,501 programs agreed in default, SPA, whole-program and editor modes |
| Lowering and TypeScript projection | 390 of 390 and 545 of 545 agreed |
| Rust release tests | 56 passed |
| Reference types | 372 passed |
| Solid oracle, compiled programs, streamed SSR with Chromium hydration | 255 passed in each runner. Five previously recorded oracle differences remain |
| Runtime rejection controls, draft controls and JavaScript ABI tests | 163, 36 and 34 passed respectively |
| Language tools | Full suite passed, including 53 watch checks and 18 split-package checks |
| Query, Formisch and Router differential tests | 1,330 matching outcomes, including six upstream skips. Both implementations passed 298, 39 and 987 tests respectively |
| Installed tracker | 25 checks passed, including hydrated and fresh development and production builds |
| Kobalte, Solid Primitives, ui-sdk, integration and port audit | Passed. The audit still reports 555 unverified rows after static checks |

These suites ran in successive batches as fixes landed. The final source
summary cases in [S-action-6](../scenarios/S-action-6.md) also ran with
the Rust lowering, and a separate installed-package check confirmed that
the initial action and two successive field moves preserve rejection
information. A sibling untouched by the writes stays callable.
The [review notes](REVIEW.md) describe the failing controls.

The strict benchmark exits unsuccessfully on declaration cost. The Query
mutation task needs 27 handwritten words against 26 budgeted. Sequential
awaits needs three against zero. The scorecard is unchanged. The benchmark's
program, type, runtime, mistake and unrepresentable-case totals were
72/72, 108/108, 121/121, 111/111 and 8/8.

The last run used `RX_NO_CACHE=1` and an `RXC` copy with the same SHA-256
as the final CLI. In an earlier run during a rebuild, one subprocess
returned no parseable output for `source-mutation`. The cause is unconfirmed.
The task passed 100 direct checks and the full rerun. Separately, Cargo
failed when an ABI test removed a temporary project during its source scan.
The non-Node build now lists its build script input explicitly. The ABI
suite and Rust SSR test passed when run concurrently after the change.

### Remaining work

- The Table release tested here targets Solid 1. See the
  [compatibility check](TABLE-COMPATIBILITY.md) before trying another version.
- Query still uses hosts for classes and constructors (G1 and G13).
  Per-item held fields in row lists remain incomplete (G8).
- The export check follows moves between known fields in whole-record
  updaters. It can miss a move inside a field updater or into a field
  absent from the inferred shape.
- An untyped host can hide callback behavior. A library whose promise
  requires a screen commit must preserve the commit marker through its wrappers.
- The JavaScript factory accepts an opaque runtime argument. Its types
  cannot indicate that reading a pending accessor on the server may throw.
- The [tooling README](../tooling/rx-language-server/README.md) records
  watch limitations, including newly created overlay declarations.
  The Router port retains the pinned implementation's reset behavior.

## Phase 1 — TanStack Solid Query port (ports/tanstack-solid-query)

Baseline at start (this checkout, `npm test` in the port): upstream runtime 298 passed / 2 skipped of 300 in both
trees, outcomes identical; type pass original 0, port 9 (all G12); native consumer, server and gap tests green.

### G12 — overloads (done)

- Language: OV-1 (spec/07). A `fn` overload may now write `ref` (and rest) where the implementation does; it carries no
  contract words. A mismatch or a word on an overload is a PARSE error in both parsers
  (compiler/src/parse.rs `parse_fn`, ref/src/parse.ts `parseFn`). The TypeScript projection leaves each overload's
  `ref` words out (compiler/src/project.rs, ref/types/project.ts); the checker and the `.d.rx` read only the
  implementation, as before. AST JSON: an overload is `[line, header, refRanges]` in both.
- Port: `src/query.rx` declares upstream's two overloads of `useQuery` and of `useInfiniteQuery`
  (`ReturnType<DefinedInitialDataOptions<…>>` → `DefinedUseQueryResult`, …). `test/adapter.d.mts` restates them
  with `Accessor` options; its `Same<…>` checks compare the overload sets.
- Result: `ONLY=rx node upstream.mjs` → "rx types: 0 diagnostics" (was 9); `test/types-expected.json` now expects none.
- Tests: scenarios/S-module-62.md (program + frames; 2 PARSE rejections; TS2394, TS2769, TS18048 type variants).
- Harness fix found on the way: ref/types/run.ts skipped a `types:` variant the checker refused, silently. It now
  fails the run. Over all scenarios: 344 pass, 0 fail (no other variant had been skipped).

### G9 — optional `ref` for JS callers (done; ABI declaration still open)

- Both emitters: an instantiating `fn`'s optional `ref` parameter starts with `p ??= () => undefined`
  (compiler/src/emit.rs `fn_decl`, ref/compile/emit.ts `fn`). RX callers still pass `() => undefined`.
- Test: `node test/gaps.mjs` compiles `test/gaps/optional-ref.rx` as a library (ssr), imports it, and calls the module
  factory from JS: `api.pick()` → 0, `api.pick(() => ({ n: 4 }))` → 4. Before: "options is not a function".
- Open: no generated declaration describes the module-factory ABI for JS callers (the port's `test/adapter.d.mts`
  restates it by hand, with `Same<…>` checks against the projection).

### G5 — callback rows whose result admits a promise (done)

- Cause: `split_top` (compiler/src/parse.rs) / `splitTop` (ref/src/parse.ts) split `() => A | B` at the `|`, so a
  callback row `(…) => T | Promise<T>` read as `(…) => T` (synchronous). A `|` or `&` after a top-level `=>` no longer
  splits. The callback-mode test then looks for a promise member of the result union
  (compiler/src/check.rs `js_call_contract`, ref/src/check.ts).
- Kept: a callback typed `(…) => any` / `unknown` is synchronous (the host promises nothing about a promise), so a
  promise closure there is still `ASYNC_CALLBACK`.
- Port: `queryLayer`'s `queryFn` row is `(...args: any[]) => unknown | Promise<unknown>`, as upstream's
  `QueryFunction`. Gaps: `tracked-direct.rx` (any, refused, control), `tracked-union.rx` (accepted).
- Tests: scenarios/S-callback-6.md (2 accepted, 2 refused). Ref scenarios all pass; crate parity all modes:
  default/spa/whole-program/editor 1231/1231, lower 365/365, project 479/479.

### G7 — an action that hands its failure to its caller (done)

- Language: R-f-6 (spec/04) gains `action f(a) rejects(A | B)` (`rejects(Error)`: every class). A failure of a
  declared class leaves the body (DV-2 as for a panic: held writes commit, guesses revert) and rejects the promise
  the call answers. Awaiting the call fails with those classes, so the awaiting action catches them or declares them
  in turn; an undeclared class stays `UNCAUGHT_ACTION_FAILURE`. New code `REJECTION_DROPPED` (bin S): a statement
  call, an element-handler expression closure, or the action itself on an element handler drops the promise.
  Printed in signatures (`export action f(a) rejects(A | B)`, sorted) and read back on import.
- Files: compiler/src/{ast,parse,check,signature,emit}.rs; ref/src/{ast,parse,check,signature,runtime}.ts,
  ref/compile/{emit,rt,rt-web,rt-server}.ts; ref/types/project.ts (ignores the row). Runtime: `__rt.action(gen, true)`
  returns Solid's action promise as it is (no `asyncError` marking); the interpreter's action call now answers a
  Flight its run settles (before: `undefined`, so `await action()` neither waited nor failed).
- Port: `useMutation`'s `run` declares `rejects(Error)` and rethrows; `mutate` is that promise (`rejecting` keeps only
  upstream's `.catch(noop)` and the server drain). Gaps: `action-rethrow.rx` (control, no row: still refused),
  `action-rejects.rx` (compiles), `action-dropped.rx` (`REJECTION_DROPPED`).
- Docs: guide/diagnostics.md `REJECTION_DROPPED` section (its before/after examples run in
  `cargo test --test diagnostics_page`), spec/99 row, spec/04 R-f-6 text and table.
- Tests: scenarios/S-action-5.md (frames 0–5 in interpreter, compiled, crate-lowered and oracle runs; 2×
  `UNCAUGHT_ACTION_FAILURE`, 4× `REJECTION_DROPPED`, 1 accepted relay).

### G8 — per-item instantiation: row lists (done, one part open)

- Language: RG-2d (spec/03). `x = for y in xs { Decl*; e }`, an equation's whole right side. Both parsers write it out
  as a row fn `x·row(y)` (`row: true`, always instantiating) and an equation `x = x·row(x·item)` with
  `perRow: { elem, xs }`. `·` is not an RX identifier character, so the names cannot clash. AST parity covers the
  desugar. Checker (both): a row region and env per row list with the element bound as a row constant; the bound call
  is checked there, so every RG-6 rule applies per row. Row instances get the row's depth: storing them in a
  component source is `REGION_ESCAPE` ("a row of rows"). The list's rows/fails include the list's (`also` in the rows
  and fails thunks); cycles see `xs`; `UNSTABLE_LIST_IDENTITY` as for view rows; a guess on a row list is
  `WRITE_TO_NON_SOURCE` (RG-2d). Emit (both): `__rt.rows(name, () => xs, (item) => row(item))` = Solid `mapArray` plus
  a memo of the row accessors (rt.ts, rt-web.ts, rt-server.ts). Interpreter: a node keeping a row pool by identity.
  Oracle: `mapArray`. Projection (both): the row is inlined as the `map` callback, so the element type flows in.
  CP-8 spans: the row fn's name is checked as the list's.
- Tests: scenarios/S-region-15.md: frames for state per row, removal, reorder and re-entry, plus a variant with
  awaiting rows (list pending until every row answers; a kept row does not ask again). The frames pass in the
  interpreter and in the compiled, crate-lowered, oracle and SSR/hydration runners. Rejections: REGION_ESCAPE,
  WRITE_TO_NON_SOURCE, INSTANTIATION_NOT_BOUND, 2× PARSE, UNSTABLE_LIST_IDENTITY; 1 accepted (a row list inside a fn).
- Port: tried rewriting `useQueries` as a row list of `useQuery`. Refused, `RESULT_AS_VALUE`: a query result's
  fields hold, and the checker follows held fields per name, not per list element, so a list of results would hide
  the reads of `data`. That is correct, so `useQueries` keeps its host `repeat` (comment corrected). Gaps: `per-row.rx`
  (control), `row-list.rx` (compiles), `row-list-held.rx` (`RESULT_AS_VALUE`, the open part).
- Open: element-level held fields (`results[i].data`, `for r in results { r.data }`) would let such lists through.

### Declared values called as functions (done; found at the baseline)

- Hole: an `export const f: (…) => T` row (MO-8g) bound an import symbol with `io: false`, so `a = f(x)` compiled in an
  equation (in the port: `client = QueryClient()`). Now a call of such a value is io: directly (`IO_IN_REACTIVE`,
  with a hint to declare `pure fn`) and through an alias or a callback hand-off (its value summary carries
  `effect: io`). Reading it and calling it from a handler are unchanged. Both checkers (`callIo` / `call_io`).
- Tests: scenarios/S-module-17.md (2 new rejections, 1 accepted handler call). Spec 09 MO-8g, CHANGELOG.

### Verification after G12, G9, G5, G7, G8 (2026-12-13)

| Command (from repo root) | Result |
|---|---|
| `cd ref && npm test` (interpreter, all scenarios) | no FAIL |
| `cd ref && npm run -s compiled` / `RX_CRATE=1 npm run -s compiled` / `npm run -s oracle` / `npm run -s ssr` | 238 pass, 0 fail each |
| `cd ref && npm run -s types` | 348 pass, 0 fail |
| `cd ref && node --experimental-strip-types crate.ts [--spa\|--whole-program\|--editor]` | 1253/1253 each |
| `… crate.ts --lower` / `--project` | 369/369, 487/487 |
| `cd compiler && cargo test --release` | all ok (incl. diagnostics_page) |
| `cd ports/tanstack-solid-query && npm run build && npm test` | upstream 298/2 skipped both trees, rx types 0, 187 exports, native SSR+hydration, server, gaps: exit 0 |

CI-equivalent suites (`.github/workflows/suites.yml`), after the declared-value change: `npm --prefix ref run
typecheck`, `npm --prefix compiler run test:packages`, `compiler/test/{vite-cache,build-lib,drafts,ssr-held,confined,
ssr-text,node,formisch,kobalte,start,ssr-router,vite,vite-gate,vite-types}.mjs`, and
`tooling/rx-language-server/test/browser.js` all exit 0. `compiler/test/vite-hosts.mjs` is not run: it needs
`SOLID_VITE_PLUGIN` set to a built `@solidjs/vite-plugin`, which this machine lacks and CI does not run.

Note: the compiled and oracle runners need `--conditions=browser --conditions=development` (the npm scripts pass
them). Run bare, they resolve Solid's server build and 178 scenarios "fail" without any reactivity.

### G10 — server equations over library state (RX part done; the rest is upstream's contract)

- Hole: Solid's server memo computes once, when created. An RX equation over JS state that a library writes on the
  server when its own question lands (a query flag) and read again after the landing (a hole that waits for the data,
  then reads the flag) kept the pre-landing value; the client, taking over with the answer, computes the later one
  (HYDRATION_MISMATCH, against SV-3c). RX gives an author no getter to escape to: every derived value is an equation.
- Fix (runtime, both emitters use it): `ref/compile/rt-server.ts` `memo` keeps Solid's memo (same owner tree, so
  hydration ids do not move) and, on a read in a later render turn (a microtask turn of the server's render), computes
  the equation again under its own owner. Within a turn it is computed once; an awaiting equation (a question) and a
  first paint (`-> v`) keep Solid's memo unchanged. Spec 10 SV-2a, CHANGELOG.
- Test: `node compiler/test/ssr-host-state.mjs` (4 cases: the landed read, the shell's read keeping its instant,
  once-per-turn over sources with a call counter, an awaiting equation asked once). Control: with the runtime change
  disabled the first two fail (`<p>data no</p>`). Added to suites.yml and CONTRIBUTING.
- Found while testing: a test workspace that symlinks `runtime/` loads a second Solid (runtime/node_modules), and a
  pending read in a `loading` region then ends the render (two `NotReadyError` classes). The new test copies `dist`.
- What is not RX's: the port's native failure (`hasNextPage` "end" vs "more", `isStale`) is a read in the shell, in its
  own `<p>`, before the data lands. Upstream's own `serverMeta()` makes every meta read wait for the data node while the
  query is unsettled; the port's `afterData()` is that contract for the fields it computes outside `meta`. Removing it
  still fails after the runtime fix, as upstream would without `serverMeta`. Port README G10 row rewritten.

### G11 — equations held under transitions (by design)

RX equations are a whole frame (spec 05 H-1); a live read is `latest x` / `pending? x` (H-9). Upstream defines the
probes as live getters, so the port keeps them host getters. Nothing for RX to change; README row says so.

### G9 ABI declaration (done later, below), G1/G13 classes (open, not done this round)

- G9: JS callers use the module factory ABI (`make(rt).useQuery(() => opts)()`); the generated `.d.ts` is the RX
  projection view. A correct ABI declaration needs each export's calling convention from its `.d.rx` row (value →
  accessor, `ref` parameter → accessor, factory → accessor of its result, a reader answered as is, components,
  actions); a mapped type over the `.d.ts` cannot say which parameters are `ref`. Plan: emit `dist/<mod>.abi.d.ts`
  from the signature in `compiler/build-lib.mjs` and declare it as the default export's type.
- G1/G13: `new C(…)` and `export class C(…)` rows were implemented on another line (commit a58a0856 and its
  follow-ups 1490b852, 012a98f1), which is **not an ancestor of this branch**. Porting them is a merge job across
  both checkers, emitters, rx-declare and drafts; the port keeps `construct(peek(QueryClient), …)`.

### Bench after Phase 1 (2026-12-13)

`node bench/run.mjs --check --strict`: all task columns as the scorecard; `--check` fails on 2 word overruns that come
from .d.rx edits already in the tree before this round: query-mutation 27 vs 26 (its rows now say
`queryKey: key …`/`keyed tracked`/`handler` for Solid Query 6), sequential-awaits 3 vs 0 (`pure` on three loaders).
Phase 3 item; scorecard not touched.

### Verification after G10 (2026-12-13)

Rebuilt napi, rxc, wasm, runtime; `node ports/setup.mjs`. crate default/spa/whole-program/editor 1256/1256, lower
369/369, project 488/488; compiled/oracle/ssr/RX_CRATE compiled/RX_CRATE ssr 238/0; types 348/0; interpreter no
failure; `cargo test --release` ok; ssr-held 17/0, ssr-host-state 4/0, ssr-text 13/0, ssr-router 6/0, start 11/0,
node ok; port `npm run build && npm test` exit 0.

### E-9b — a `ref` argument from JavaScript (done; closes G9's calling-convention half)

A JS caller of the module factory ABI may pass a `ref` argument as a getter, a plain value, or nothing when optional
(Solid libraries' `MaybeGetter`). Every instantiating function's body starts `v$p = __rt.refArg(v$p)` for each `ref`
parameter (`ref/compile/emit.ts` and `compiler/src/emit.rs`; `refArg` in `ref/compile/rt.ts`, `rt-web.ts`,
`rt-server.ts`, hence `runtime/dist`). Replaces G9's `p ??= () => undefined`. A non-instantiating function never has a
`ref` parameter (E-9), so only the instantiating body reads one.
- Spec: 02 E-9b; guide/packages.md "What ships"; CHANGELOG Added.
- Tests: `compiler/tests/cli.rs` and `ref/units.ts` `factories_read_ref_arguments_and_path_fields_live` (emitted text,
  and `refArg` keeping a getter and wrapping a value or nothing); `ports/tanstack-solid-query/test/gaps.mjs` G9 now
  calls `pick()`, `pick(() => ({ n: 4 }))` and `pick({ n: 5 })` through the ABI (0, 4, 5); Formisch's upstream tests
  pass plain values and getters to `useField`/`useFieldArray`, and `unwrap.test.ts` is mapped to `refArg`.
- The generated ABI declaration followed in G9 below.

### G9 — the ABI declaration (done 2026-12-13; closes G9)

`compiler/build-lib.mjs` (both builders: `rxc build --lib` embeds it) appends to each compiled module's `.d.ts` a
default export, `(rt: unknown) => { … }`, generated from the module's `.d.rx` rows; the named projection above it is
unchanged (RX importers, rx-tsc and the editor read it as before). Members: a value (source, equation, JS value) is
`() => T`; an instantiating fn keeps the projection's overloads and generics, each `ref` parameter taken as
`RxRef<T> = (() => T) | Exclude<T, Function>` (E-9b), the call answering `() => R`; a plain fn, action, server fn,
component and error class are `typeof` the projected name; a context is an opaque `RxContext<T>`; a re-export from
another of the package's `.rx` modules is that module's member (`ReturnType<typeof import("./query.js").default>[…]`).
Helpers are appended to `dist/__rx_prelude.d.ts`. The published-types check validates it with the rest.
- Tests: `compiler/test/abi.mjs` (isolated fixture with every export kind, a barrel, a subpath, overloads, generics):
  both builders write the same declarations; a strict consumer installed under `node_modules` has 0 diagnostics with
  13 `@ts-expect-error` negatives (value used as value, accessor not called, getter on a non-`ref` parameter, wrong
  getter/value types, plain value for a function-valued `ref`, plain fn given a getter, no overload, component props,
  opaque context, type as member, missing export, factory without runtime); the same file runs on the server and
  browser builds (the action is SV-2-refused on the server, as expected). In CI (`suites.yml`).
- Query port: `test/abi.mjs` + `test/abi-consumer.ts` (in `npm test`): types via the `node` condition, 0 diagnostics;
  `useQuery` (both overloads, getter and plain options), `useMutation`, `useInfiniteQuery`, `useQueries`,
  `useIsMutating` are `Same` call for call as the reviewed `adapter.d.mts`; 8 negatives; runs on the server build.
  `test/surface.mjs` (and Formisch's) now require `default` to be a value and compare the rest as before (187/0).
- Checked in isolated APFS clones of the three ports (removed afterwards; the shared dists and caches were not rebuilt): Query (6 modules), Formisch (1),
  Router (6) build; every module's declared members equal its server record's keys and all 149 declared value
  accessors are zero-argument getters (all four packages, 0 problems); each port's `test/adapter.mjs` checks under
  `checkJs --strict` against the ABI (Query 0, Formisch 0; Router 1, `createApp({})` vs the web build's required `root`,
  not the ABI). Before: each adapter's `make(…)` was "not callable" (no default export declared). Query's server,
  mutation-callback (both conditions), native (with rx-tsc over app.rx) and gaps suites pass on the new dist.
- `compiler/test/packages.mjs` passes (RX consumers, rx-tsc over published generics, installs, hydration) with
  `RXC` pointing at a wrapper whose `build --lib` is `build-lib.mjs`: the shared Node-API addon and a fresh rxc
  differ on unrelated in-progress `drops(…)` rows, so the CLI/Node comparison needs both rebuilt together.
  `compiler/test/build-lib.mjs` 28/0.
- Limits (guide/packages.md "From JavaScript"): a function-valued `ref` takes only a getter; an instantiating fn the
  `.d.ts` does not declare as a local function (a re-export from another package) gets one signature, generics erased
  (`RxFactory`); `rt` is `unknown` (the runtime's `functions`/`components` take `(rt: unknown) => T`); in an unsplit
  row the named projection exports stay in the same `.d.ts`, so TypeScript accepts `import { f } from "pkg"`, which
  fails at run time (closed by the opt-in split below); an accessor's type does not say that a pending value throws Solid's NotReadyError when read on the server.
- Found: Query's test adapter exports `useQueryClient = api.useQueryClient`, an instantiating fn whose call is an
  accessor, typed (via `export *`) as answering the client; upstream's tests only call it for its throw. Not changed.

### G9 split — named exports out of JavaScript's types (done 2026-12-13, opt-in)

The remaining hole above: plain TypeScript read the named projection, so `import { f } from "pkg"` type-checked and
failed at link time (`does not provide an export named 'f'`, both builds). Now a native row may name the projection
under a new `rx-projection` condition before `types`, and point `types` at `dist/<m>.abi.d.ts`, which `build-lib`
writes (both builders) as `export type * from "./<m>.js"; export { default } from "./<m>.js";`. The projection file
does not change by a byte. Plain TypeScript accepts the factory, types and `typeof`, and rejects a named value use with
TS1362, or the import itself with TS1485 under `verbatimModuleSyntax`. RX tools add the condition to TypeScript's
`customConditions`: rx-tsc in its program options, and the language server through the plugin's
`resolveLanguageServiceHost` (`withProjection` in `tooling/rx-language-server/src/index.js`). `build-lib` passes it
when emitting declarations, so a package over a split dependency reads that dependency's projection. It checks the
published types twice, with and without the condition. An ABI member's own type is now `typeof import(self).name`
rather than `[name]`, because an indexed access misses a name a split dependency exports type-only (found by the
dependent-package test).
- Why opt-in, not the default: the consumer's tools decide. An RX consumer on an older editor or rx-tsc would read
  `types` and get TS1362 on every named import. This fails loudly, but it is still a break for published packages, so
  existing rows stay as they were. The condition is program-wide, so `.ts` files that rx-tsc checks alongside `.rx`
  still see the projection. Plain `tsc` is the check for JavaScript-only consumers.
- Tests: `compiler/test/abi.mjs`, 26/0 with an rxc built from this tree into an isolated target directory. It covers
  the split build by both builders (identical, projection byte-equal to the unsplit build); a malformed split row
  refused; a split package that imports, uses and re-exports a split dependency's values; a strict plain consumer
  with `@ts-expect-error` on a value, an equation, an error class and a dependent package's export, positives on
  types, `typeof` and the factory; `verbatimModuleSyntax` → TS1485; an `rx-projection` program reading the named
  values; the same file without the condition (TS1362 only); rx-tsc over an `.rx` app; a type error still found.
  Run-time controls: the named import fails on the server and browser builds, the consumer runs on both, and an
  unsplit package's named import is still accepted by TypeScript. Without the injection, rx-tsc on the same app gives
  TS1362 on all four imports (checked by hand). In a scratch workspace the language server reported no diagnostic on
  the app and hovered the projected signature.
- Ports, in scratch clones under `ports/` (removed afterwards; shared dists, caches and the two adapters not touched).
  Query unsplit: `npm run build && npm test` exit 0, with upstream 298/0 and the native suite including rx-tsc.
  Query split: the same, exit 0; plain `tsc` on `import { useQuery }` gives TS1362, and with `rx-projection` it
  passes. Formisch split: build and `npm test` exit 0 (39/39 both suites, props). Router split and unsplit: builds,
  including both published-type checks; its tests were not run because its test adapter is being fixed elsewhere.
- Other runs: `compiler/test/build-lib.mjs` 28/0; `compiler/test/packages.mjs` passes, using a copy pointed at the
  isolated rxc; tooling `test/tsc.js` 42/0 and `test/run.js` 39/0.
- Not done: typing `rt`. A factory typed `(rt: App) => …` cannot be passed to the runtime's `functions` or
  `components`, which take `(rt: unknown) => T` (TS2345 under strictFunctionTypes, tried). Method bivariance is decided
  by the target, so the source cannot opt out. The runtime would have to take `(rt: never) => T` first, and a library
  typed that way would then fail against runtimes up to 0.3.1. Left as `unknown`.

### G9 split adopted by Query and Formisch (2026-12-13, 19:42–19:55 UTC)

- Both ports' `"."` row now names `rx-projection` (`./dist/index.d.ts`) before `types` (`./dist/index.abi.d.ts`). They
  have no other rows; their JS hosts (`src/*.js`) are internal, not exported, so no host row changed. The projection
  `dist/*.d.ts` and `.d.rx` are byte-equal to an unsplit build at the same compiler (control build in a copy).
  Both shared builds now include `dist/index.abi.d.ts`. All 12 checks in each package pass against those builds.
- New `test/split.mjs` in each port, in `npm test` and `npm run test:split` (12 checks each): the row's shape;
  plain strict TS accepts the factory and types and refuses each named value (TS1362) and a dependent package's own
  export; TS1485 under `verbatimModuleSyntax`; the `rx-projection` view accepts them; a dependent split package that
  imports and re-exports the port's values builds (both published-type checks) and its factory runs; the named import
  fails at run time on both builds; rx-tsc passes an `.rx` module over the names and refuses a TS host file's import.
  Control: against the unsplit build 5 of the 12 fail.
- Found and fixed (tooling, `src/split.js` + 5 lines in `bin/tsc.js`): `rx-tsc` adds `rx-projection` program-wide, so
  a `.ts` (or `checkJs` `.js`) host file in an RX app could `import { QueryClient } from` a split package and pass,
  then fail at link time (`does not provide an export named`). rx-tsc now re-checks host files that import a split
  module (one whose specifier resolves differently with and without the condition) as plain TS does and reports
  TS1362/TS1485 there. It also reports `ns.f` through `import * as ns` from a split module: plain `tsc` misses that one
  (`export type *` does not reach namespace members) and the value is `undefined` at run time; `ns.default`, `typeof
  ns.f` and `ns.T` are not reported. Tests: `compiler/test/abi.mjs` 29/0 (3 new checks; all 3 fail with the check
  disabled); an unsplit package's names and a correct factory-using host give nothing; tooling `test/tsc.js` 42/0.
- Checked, no change: the TY-6 boundary (a JS host whose `.d.ts`/`.d.rx` name split-package types passes, and a wrong
  `.d.rx` type is still DECLARATION_MISMATCH), `rx-declare`/`rx-verify`/draft stamps (they describe a JS module, so
  JavaScript's view is the right one), the crate's resolver (`reactivescript` wins; `Want::Types` is only used for
  rows without it).
- Runs, in an isolated copy (`cp -c`, own runtime copy refreshed after the 19:43 runtime rebuild): Query `npm test`
  exit 0 (upstream 298/0 original and rx), Formisch `npm test` exit 0 (39/39 both, props), tracker `build.mjs` +
  `test.mjs` "all checks pass" over the split ports and Router as is, Router `test/instances.mjs` all pass over split
  Query.
- Limits: the editor still shows a host `.ts` file the projection (no TS1362 there; rx-tsc/CI catches it); a host's
  `export { f } from "<split>"` re-export and `(await import("<split>")).f` are not reported (plain `tsc` reports the
  first only under `isolatedModules`, TS1448); `ref/types/run.ts` has no `rx-projection`, so a scenario installing a
  split package would be refused loudly (TS1362), never passed; no such scenario exists.

### G9 split — host files' view in rx-tsc and the editor (2026-12-13, 19:55–20:15 UTC)

Closes the limits above (re-exports, `await import()`, the editor, `ref/types`). Reproduced first on a scratch split
package: plain TypeScript (6.0.3, no condition) already refuses `(await import("pkg")).f` (TS2339) and `import { f }`
(TS1362), but passes `ns.f`, `ns["f"]`, `const { f } = ns`, an alias of `ns`, `import a = ns.f` and `export { f } from
"pkg"` (TS1448 only under `isolatedModules`); rx-tsc and the editor, reading the projection program-wide, passed all.
- rx-tsc (`tooling/rx-language-server/src/split.js`, rewritten): a host file reaches a split package by any form
  TypeScript resolves (`ts.preProcessFile`: import, export … from, `import()`, `require`), not only import
  declarations. Each such file is checked in two programs, without the condition (JavaScript's view) and with it, both
  with `isolatedModules`; what only the JavaScript view reports, at a place the projection view has no diagnostic, is
  reported (TS1362, TS1485, TS2339, TS7053, TS2551, TS1448). No list of codes or import names: the difference is
  TypeScript's own resolution per importer kind. Namespace members TypeScript does not report are found by type: a
  property/element access, object destructuring or `import =` on a value whose type is a split module's object, of a
  member that a probe (`import { m as x }; void x;` per member, in the same program) shows TypeScript refuses as a
  value. `default`, types, `typeof`, `implements ns.T`, type re-exports and unsplit packages are not reported.
- Editor (`src/index.js` `hostResolution`): the plugin's language-service host resolves a host file's imports without
  the condition where the two views resolve to different files (Volar installs its resolver after the plugin's hook, so
  it is taken through an accessor and wrapped). A host `.ts` the RX server serves gets TypeScript's own TS1362/TS2339;
  an `.rx` module importing a host's re-export of a split value gets TS1362. `.rx` files and declarations keep the
  projection. VS Code sends `.ts` files to its own TypeScript server (not changed; it reads `types` unless the workspace
  sets `customConditions`).
- `ref/types/run.ts` passes `customConditions: ["rx-projection"]` (all its roots are RX projections).
- Found: TypeScript 6.0.3 throws (`getTypeOnlyAliasDeclaration`, reading `flags` of undefined) when a value use reaches
  an *aliased* re-export of a type-only star export (`export { f as g } from "<split>"`, then `g()`); plain `tsc` crashes
  on it too. rx-tsc reports the file as not checkable (`error rx-tsc: … could not check …`) instead of passing it; in
  the editor that file's TypeScript diagnostics are lost (Volar catches the throw). Unaliased re-exports work.
- Tests: `compiler/test/abi.mjs` 32/0 (shared rxc and addon, read only; writes only its mkdtemp dir): rx-tsc reports
  exactly 14 places by file:line across `relay.ts`/`relay2.ts` (TS1448), `dyn.ts` (TS2339), `ns2.ts` (destructuring,
  element access, alias, `import =`, error class), `chain.ts` (the crash), and the old cases; `fine.ts` gains an unsplit
  namespace, `(await import()).default`, `{ default } = await import()`, type re-exports, `default as factory` and
  `implements ns.Item`, none reported. Two new editor checks drive `bin/server.js` over LSP (`@volar/test-utils`):
  host `.ts` 1362/2339, `fine.ts` none, `.rx` keeps the projection (a deliberate TS2322, no TS1362), `.rx` over a
  host re-export TS1362. Controls on an isolated copy of the language server (scratch, removed): without
  `hostResolution` the two editor checks fail (host `[]`, relayed `[]`, typed still 2322); with the previous `split.js`
  the rx-tsc check fails, missing the 7 new places. Tooling `test/tsc.js` 42/0 and `test/run.js` 39/0 (copies with
  scratch workspaces). `ref/types` in a scratch copy with a split-package scenario (not added to `scenarios/`):
  364/0; without the condition 363/1 (the scenario, TS1362), no other difference. Ports' `test/split.mjs` were not
  rerun (their dists are being rebuilt); their rx-tsc assertion's output format is unchanged.
- Limits: `({ f } = ns)` (destructuring assignment, not a declaration) and a namespace object passed through a
  generic or `any` are not traced; rx-tsc's own program still reads projections program-wide (Volar rebuilds the
  program host inside `createProgram`, so no per-importer resolver can be installed there; the second program is the
  per-importer view); rx-tsc checks a host file that reaches a split package twice more (cost); the editor's
  namespace/re-export cases are rx-tsc's only.

### G9 split for Router and both SSR entry points

The root, `/ssr/client` and `/ssr/server` now expose the default factory to
JavaScript and their named projections to RX. The plain JavaScript `/api`
entry still exposes its real named values. All 14 checks in
`npm run test:split` pass on the rebuilt package. They include loading
both SSR factories, resolving named types and checking a named import
from `/api` in the server and browser builds.

[check-split.mjs](check-split.mjs) runs the same installed-consumer checks
for Query, Formisch and Router. The per-port fixtures supply the declarations
and values to exercise. The shared CLI, Node binding and WASM were rebuilt.
The package comparison passes with the regular CLI and no override.

### Split declarations after the packaging review (2026-12-14)

Both builders now enumerate the public names from the checked TypeScript module, including barrel
exports. A type-only star export let TypeScript 6.0.3 accept reads of missing namespace members
and crash on a call through an aliased re-export. With explicit type-only names, the same call gets
TS1362. The editor and plain TypeScript regressions run in `compiler/test/abi.mjs` (34 checks).
S-module-64 now exercises the package condition in both type projections.

The earlier namespace probe and walker are gone. The CLI compares TypeScript diagnostics through
both package conditions and follows host barrels. See `tooling/rx-language-server/test/split.js`.

The package build checks dependencies used by public declarations, including inferred
`import("package").Type` references. Router now declares `seroval` directly. The three port tests
copy declarations away from workspace dependencies and check each entry with library checking
enabled. Query passed 13 checks, Formisch 13 and Router 15. Removing `seroval` from that installation
reproduces TS2307 in Router's server declaration. These checks cover the port's own declarations.
Diagnostics inside third-party dependencies are outside the assertion.

## Phase 2 — Formisch (ports/formisch)

@formisch/solid 1.3.0, Solid 2 adapter (`frameworks/solid-2`, published as `@formisch/solid/v2`), pinned at
open-circle/formisch `b294051f719ed8e31b42e267f53e2c40583e1dd3` (npm's `gitHead`; archive SHA-256
`4bf6a8514786f98fad5f427d619fc8cf59b80bde9b0372dd716a6c925cbc3c34`; npm tarball SHA-256
`3a5e9bf380a26dae3d2ca5e872b96e38abd474172ad186dbf1fcfa34c1562d19`), both checked by `ports/formisch/pin.mjs`.
The core and methods are upstream's code bundled from the pinned source (`build.mjs`, esbuild, the `*.solid-2.ts`
framework files); the adapter (~750 lines of TSX/TS upstream) is `src/index.rx` (156 lines) plus 22 lines of DOM
bookkeeping in `src/elements.js`. Details, layout and differences: `ports/formisch/README.md`.

Reproduce: `cd ports/formisch && npm install --legacy-peer-deps && npm run build && npm test`.

| Check | Result |
|---|---|
| Upstream tests (`upstream.mjs`, Vitest client+server, unmodified files) | original 39/39, rx 39/39, all 39 outcomes match |
| Type pass (tsc over sources, tests and `*.test-d.ts`) | 0 diagnostics in both trees |
| Export surface vs published `dist/v2/index.d.ts` | all 93 names, same value/type kinds, none extra |
| Native consumer (`test/native.mjs`, Chromium) | SSR stream; client mount and hydration (server nodes kept): blur/input validation, field array, focus on invalid submit, held save, rejected save as form error, reset, disposal |
| Negative variants (`test/gaps.mjs`) | 7 misuses refused with their codes; 2 controls compile |

RX limitations found and fixed in both checkers/emitters:
- **E-13 computed keys** (`{ [INTERNAL]: store }`): see the CHANGELOG and `scenarios/S-module-63.md`. Without it the
  form store could not carry the core's brand key.
- **F1, RG-6d path fields**: an instance field that only reads a path (`items: store.items.value`) was a memo; read
  synchronously after a JS write it was the old value until the next flush. 2 upstream tests failed
  (`useFieldArray.test.tsx` insert/swap). Now such a field is a getter (`() => v$store()?.items?.value`) in both
  emitters; spec 03 RG-6d; CHANGELOG Fixed; tests as E-9b above. Other field expressions stay memos.
- **E-9b** above (upstream passes plain values to `useField`).

By design (README F4–F6): no type assertions (the port checks with `?? fail(…)` and a `kind` test); render props come
from RX types, not `.d.ts` interfaces (MO-11k); a submit handler that may fail catches or declares `rejects(…)` —
declared, `Form` hands the promise to upstream's `handleSubmit`, which shows the message (verified in the browser).

## Phase 2 — TanStack Solid Router (ports/tanstack-solid-router)

@tanstack/solid-router 2.0.0-rc.12 (Solid 2), pinned at TanStack/router `6625031e4a7bd0995710805feda7765b7bf0a403`
(the tag's commit; archive SHA-256 `c8f89072797e43507730b1507d2cdcf2bc20c5f1cb2602cbfbf9ef406e34ed4b`, checked by
`pin.mjs`). The core is router-core 1.171.39 and history 1.162.5 from npm, the pin's versions. Details, layout and
gaps: `ports/tanstack-solid-router/README.md`.

Reproduce: `cd ports/tanstack-solid-router && npm install --legacy-peer-deps && node build.mjs && npm test`.

Architecture:
- **RX:** the hooks (`hooks.rx`: useRouter, useRouterState, useMatch, useParams, useSearch, useLoaderData,
  useLoaderDeps, useRouteContext, useLocation, useCanGoBack, the useMatches family), the components that render
  elements (`components.rx`, `link.rx`), the entries `index.rx`, `ssr/server.rx`, `ssr/client.rx`. Upstream's
  overloaded signatures are kept as OV-1 overloads.
- **Kept upstream JavaScript** (`src/upstream/`, 41 of 56 source files, transpiled by `build.mjs` with Solid's own
  compiler): the router class and stores, SSR transfer, Transitioner, routes, link props, blockers, head tags, and
  the components that apply component values (Match, Matches, RouterProvider, CatchBoundary: `.rx` applies no
  component value, MO-11c). Their imports of ported modules go through `src/rx.js` (CP-4e `functions` /
  `components`), so the router's classes and the RX code share one module instance per app.
- **`src/api.js` + `api.d.rx` + `api.d.ts`:** what RX takes from JavaScript, and the public `./api` subpath an RX
  app imports `createRouter`/`createRoute`/`RouterProvider` from. `createRouter` runs with no owner
  (`runWithOwner(null, …)`), as upstream's callers do. `useNavigate`'s function is api.js `navigator` (upstream's
  closure), declared so that calling it is a command.
- `build.mjs` fails if `src/index.rx`'s type re-exports differ from upstream `index.tsx`'s (207 = 207; a renamed
  export was caught as a control).

Results (2026-12-14):

| Check | Result |
|---|---|
| Upstream tests (`upstream.mjs`, Vitest client + `--mode server`, unmodified files) | original 987 passed / 4 skipped of 991, rx the same; all 991 outcomes match (client 62 files 918+4, server 16 files 69) |
| Solid development diagnostics in the test runs | identical counts in both trees (ASYNC_OUTSIDE_LOADING_BOUNDARY 7, LAZY_ASSET_UNMAPPED 10, SERVER_WRITE 3, SSR_RENDER_ERROR_CONTAINED 3 mentions); 0 STRICT_READ_UNTRACKED (was 46 rx-only before RG-4b/RG-6a) |
| Type pass | 0 diagnostics in both trees |
| Native consumer (`test/native.mjs`, Chromium) | SSR at `/posts/2`, hydration (server nodes kept), fresh mount, dev and prod, Link / useNavigate+search / not-found / history.back, disposal and remount; requests pinned |
| Rejected variants | CONTEXT_NOT_FOUND, COMPONENT_AS_VALUE, IO_IN_REACTIVE (navigate while rendering), UNHANDLED_FAILURE (direct and under an app's `<Outlet />` wrapper) |
| Negative control | a client history at `/` against a server render of `/posts/2` is caught |

RX limitations found and fixed (both checkers/emitters, spec, CHANGELOG, tests):
- **CP-4e** `functions(lib)`: a JS module calls an `.rx` module's exports under the rendering app (runtime/test.mjs).
- **CSS-1a** a `<style>` with attributes is the HTML element (S-surface-12). Ref's TSRX scoping fragment now takes
  it as an element (`rx-style`), and the SSR runner's frame reader keeps a `<style>` element's text in the app, as
  the client runners' do; before, S-surface-12 failed compiled/oracle/ssr and `crate --lower` in ref only.
- **ST-1** a source holding a function (S-store-9); the oracle now gives Solid's `createSignal` a function source
  as `() => f`, as the runtimes do (oracle had failed S-store-9).
- **RG-4b** `{ c, ...rest } = props` is Solid's `omit` view (S-region-16; runtime/test.mjs): 40 rx-only
  STRICT_READ_UNTRACKED.
- **RG-6a** an instantiating fn answering a closure answers a constant accessor (runtime/test.mjs): 6 rx-only
  STRICT_READ_UNTRACKED.
- **MO-6d/MO-10c** a native package's declared JavaScript subpath, its declaration beside the `types` file;
  `build-lib` builds such an entry (S-module-64, which now also ships the `.d.ts` files its rows name, so the types
  runner passes).
- **MO-11p outlet wrappers** (soundness): a component whose view applies an outlet is an outlet itself, local or
  imported (signature word `outlet`); what nests renders through its boundaries and provisions; a JS outlet keeps
  its call site; a component a route tree applies has the tree's children. Before, `component Slot() { <main><Outlet
  /></main> }` hid every nested route's failures and context reads (accepted). S-module-65 (accepted program, 4
  rejections), native consumer variant.
- **MO-10b `Promise<void>` commands** (soundness): a returned function answering `Promise<void>` is io like one
  answering `void`; its awaited rejection is kept. Before, `navigate(…)` in a view was accepted. S-module-66.

Router follow-up results are covered by the installed native consumer and the following scenarios.

- R-c. An exported equation preserves the literal type of `rootRouteId` (S-module-72).
- R-d. A string index signature covers otherwise unnamed fields. The checker now refuses an action
  passed as an immediately invoked callback under one of those keys (S-module-71).
- R-e. The public provider forwards the route tree through a direct props spread (S-module-22).
- R-f. Hydration adopts the server's loader results without a second request (Phase 4 below).
- R-g. Declared instance methods carry command and callback contracts (S-module-68 through S-module-70).
- R-h. A marked navigation promise commits prior writes before waiting for the new screen (Phase 4 below).

R-a is covered by S-fail-5 and S-fail-6. An RX boundary recovers when the
failed question gets a new answer. A handler can also refresh a named
question or remount a child on explicit retry. The Router port keeps the
pinned JavaScript boundary for compatibility, including its remount on
later key changes after recovery. The reference interpreter now creates
a fallback only while it is visible and disposes it on recovery.

A host parameter
declared as `any` gives the checker no information about when callbacks run.

## Phase 2 — TanStack Solid Table (skipped)

`@tanstack/solid-table@9.3.1` does not load on Solid 2.0.5 (`solid-js/web` imports, Solid 1 APIs): see
`ports/TABLE-COMPATIBILITY.md`, with the commands that show it.

## Retests after the Phase 2 language changes (2026-12-14)

The outlet and `Promise<void>` rules are new refusals, so each consumer was rerun:

| Check | Result |
|---|---|
| Scenario suite (ref run; crate, `--lower`, `--project`, `--spa`, `--whole-program`, `--editor`; compiled, oracle, ssr, types, each also `RX_CRATE=1` for compiled; typecheck; `cargo test`) | crate 1281/1281 in each crate mode (lower 376, project 497); compiled 245/0 in both; ssr 245/0; typecheck and cargo test clean. Oracle (S-store-9) and types (S-module-64) failed once and were fixed in the harness (above); rerun individually |
| `node runtime/test.mjs` | ok |
| Query port `npm test` | 300 outcomes match, types 0/0, gaps green |
| Formisch port | 39 outcomes match |
| Kobalte, integration, fresh | ok |
| solid-primitives port | failed after MO-10b: `relay/tanstack.rx` forwards the `wrapData` command, whose `Promise<void>` answer is now io (IO_IN_FN). Fixed in the declaration, not the rule: `relay-platform.d.rx` declares `forward`'s `send` as a `handler` (what it is: the relay calls it from an event). Then ok |
| `ports/audit/static.mjs` | failed on the moved evidence anchors of that file only; regenerated with `--write` (two line numbers), then ok |
| ui-sdk | failed once (scroll-area thumb 93.28px in the port vs 96.8px upstream, measured before the corner was laid out); the rerun passed. Recorded as a timing flake under load |

### Bench word overruns (Phase 3 item; not resolved, a decision for the scorecard owner)

`node bench/run.mjs --check`: every set is green (good 72/72, types 108/108, runtime 121/121, bad 111/111, unrep 8/8,
words 216, any 133) except two word overruns that were there before this round:

- **query-mutation 27 vs 26.** The extra word is `handler` on `mutationFn`. The task passes the io `renameTodo` as
  `mutationFn`; without `handler` the hand declaration would have to say the field is called during rendering, which
  is false and would refuse the task. rx-declare cannot draft `handler` for this field without knowing Query's
  semantics, which is a package-specific rule (out of scope).
- **sequential-awaits 3 vs 0.** The extra words are `pure` on `loadUser`, `loadTeam` and `loadNews`.
  ASYNC_WATERFALL only advises running two awaits in parallel when both are pure questions. Advising it for io awaits
  would be wrong advice for a write followed by a read (the read must see the write). Drafting `pure` for a
  declared JS fetcher would be a claim rx-declare cannot verify.

Neither can be closed without relaxing a check or adding package-specific drafting. The scorecard was not changed.

## Phase 3 — tracker app (ports/tracker)

An original issue tracker; `ports/tracker/README.md` has the layout, the commands and what each probe checks. In short:
- **Backend:** `server/backend.mjs`, cookie sessions with three roles, projects, issues with search, filter, pages,
  create, patch and move, server-sent events, and holds for the tests.
- **Packages:** `@tracker/domain` (RX rules plus a declared JS `./api` subpath with five error classes), `@tracker/ui`
  and `@tracker/features`. Each is built by `build-lib` and installed as a copy.
- **App:** router, query, formisch and primitives together under SSR and hydration.
- **Serving:** `server/serve.mjs` serves it for a person.

`node ports/tracker/test.mjs` checks:
- **The board, server-rendered for alice with her cookie,** hydrated and mounted fresh in development and production.
  Hydrating asks the backend nothing. A fresh mount asks `/api/me` and the issues once each.
- **Probes:**
  - pages and filters in the URL; latest-wins search with the stale reply held;
  - an accepted and a declined optimistic status change;
  - a drag reorder and a keyboard reorder, both checked against the server's order;
  - a live update from another user;
  - create: validation, then a placeholder, then the server's row;
  - the issue page: a held rename and an invalid one;
  - a missing issue;
  - sign-out, a refused sign-in, sign-in.
- **Server renders:** for a viewer, an outsider (the server's `Forbidden` message) and an anonymous visitor.
- **Three rejected variants:** CONTEXT_NOT_FOUND, UNHANDLED_FAILURE and IO_IN_REACTIVE.
- **A negative control:** a one-sided allocation, caught when hydrating.

Result 2026-12-14: `tracker: all checks pass`. `server/serve.mjs` was also driven by hand in Chromium (sign-in,
pages, a reload on page 2, a filter; no console lines).

RX limitations found and fixed:
- **SV-5a (both emitters, both runtimes):** a declared JS error class the program does not name was redacted on the
  server. `board.rx` awaits `fetchIssues`, which rejects with `Forbidden`, but never imports `Forbidden`. The server
  sent Solid's "Internal Server Error", while a fresh client showed the message.
  - The fix: for each declared JS module, the emitters import the module's namespace once
    (`import * as w$$errors$… from "…"`, the new `S::ImportNs` in js.rs and oxc.rs). They register every class the
    declaration declares and the program does not name: `__rt.jsClass(ns.C, "<module>#C", fields)`.
  - `jsClass` ignores a declared name the module does not export.
  - Tests: crate `every_declared_error_class_is_registered_named_or_not` and the ref unit of the same name;
    `runtime/test.mjs` (registering `undefined` throws nowhere); the tracker's outsider render.
  - Docs: spec/10 SV-5a (revised 2026-12-14) and a CHANGELOG Fixed entry.
- **Solid Primitives port, two fixes:**
  - **`createSSE` hydration:** it made two owners in the browser only, so every later hydration key missed and the
    board was re-created, not adopted. `sse-platform.js` now makes the same owners on the server. Test:
    `test/sse-hydration.mjs`, with the old platform as its control (caught in both builds). Its evidence was
    re-recorded through real runs (`verify.js --generated --record`), and `ports/audit/static.md` is unchanged.
  - **`handler` words:** the public callbacks of `createKeyDown`, `createShortcut`, `debounce`, `throttle` and
    `scheduleIdle`, and `createSSE`'s `onOpen`/`onMessage`/`onError`, now carry `handler`, each proven by G4. Before,
    a statement closure given to them in a component was refused.
- **`ports/hydration-check.mjs`:** `serverRender`/`checkPage` take `headers` (a session cookie), and `checkPage`
  takes `allow` (the browser's "Failed to load resource" lines for error statuses a probe asks for).

Open:
- **Query's client context is not checked.** `useQuery` and `useQueryClient` read the context only when no client is
  passed, and a signature cannot say "uses ctx when this argument is absent". So a page outside
  `QueryClientProvider` compiles and throws at run time.
- **`await navigate(…)` in an action can wait forever** (router README R-h).
  - The cause, bisected in Chromium: the action's held write mounts a `<Link>`, which reads the router's location.
    That joins the navigation's commit to the action's transition. `navigate`'s promise settles only at that commit
    (upstream's `Transitioner`), and the action waits on it.
  - Reproduced with a plain source write and no Query. Not an RX emit fault.
  - A rule would need a word for commit-settled promises, and would also refuse the working cases. Not decided.
  - The app calls `navigate` without `await`.
- **The app works around two limits:** RX has no `new` expression in this checkout (`app/client.js` constructs the
  Query client), and the keyboard reorder stops at a page's edge.

### Retests after the SV-5a fix (2026-12-14)

| Check | Result |
|---|---|
| Scenario suite (ref run; crate, `--lower`, `--project`, `--spa`, `--whole-program`, `--editor`; compiled, oracle, ssr, types; `RX_CRATE=1` compiled; typecheck; `cargo test`) | ref exit 0; crate 1281/1281 in each crate mode (lower 376, project 497); compiled, oracle, ssr 245/0 (5 recorded divergences); types 355/0; `RX_CRATE` compiled 245/0; typecheck and cargo test clean |
| `node runtime/test.mjs` | ok |
| Every port rebuilt with the new compiler, then its tests: Query, Formisch, Router (`node build.mjs`), Kobalte, ui-sdk; `integration/test.mjs`; `fresh.mjs` | all exit 0 |
| solid-primitives `npm test` (with `test/sse-hydration.mjs`) | ok |
| `ports/audit/static.mjs` | failed: the two `sse-platform` rows lost their evidence (the module's text changed). Re-recorded through real runs, then unchanged |
| `ports/audit/test.mjs` | ok |
| tracker `build.mjs`, `test.mjs` | all checks pass |

### Stabilization (Phase 3)

- **Guide and spec alignment** for this round's rules:
  - Every compiler code was checked against spec/99 and guide/diagnostics.md.
  - `ASYNC_CALLBACK` was missing from spec/99 (since before this round); it now has a row (04 R-io-5).
  - MO-11p outlet wrappers were in the spec but in no guide; guide/libraries.md now says so under "Components and
    routers".
  - OV-1, R-f-6, RG-2d, MO-10b, MO-10c, E-9b and SV-5a were already in their guides, their spec rows and the
    CHANGELOG.
- **Complexity review** of this round's new code:
  - SV-5a: two helpers in emit.rs and two in emit.ts, plus one guard in each runtime.
  - The SSE symmetry: two branches in `sse-platform.js`.
  - Nothing to simplify. A module imported twice registers through `jsClass`, which skips a class already registered.

## Phase 4 — R-h and Query's client context (2026-12-14)

### R-h: `await navigate(…)` in an action (fixed, spec/06 AC-1m)

- **Reproduced without a router** (`runtime/test.mjs`, "AC-1m"): a "location" signal whose effect settles `go()`'s
  promise (as upstream's `Transitioner` settles `navigate`'s), and a branch the action's write shows that reads the
  location (`reads`) or not (`text`). With Solid's `action()` as RX ran it, `reads` stalls and `text` completes,
  with its writes held to the end. That is the bisection's result, in 30 lines of plain Solid.
- **The contract:** a promise that settles only at a commit carries the registered symbol
  `Symbol.for("rx.settlesAtCommit")`. A JS library sets it and imports nothing from RX.
- **The runtime:** `ref/compile/commit.ts` (new; shared by rt.ts, rt-web.ts and rt-server.ts) runs an action's body as
  slices. Each slice is one Solid `action()`, and an `await` of a marked promise ends the slice. The held writes
  commit there, and the body resumes in a new slice once the promise settles. A rejection is thrown back in at the
  `await`. An `await` of anything else is a yield of the same transition, as before. `settle` (`await p catch …`)
  keeps the mark.
- **Both emitters already go through `__rt.action`**, so this needs no compiler change.
- **The router port:** `api.js` marks the promises of `navigate` and of `useNavigate()`'s function.
  `ports/tracker`'s `Shell.signOut` awaits `navigate` again.
- **Evidence:**
  - `runtime/test.mjs`: marked `reads` and `text` complete, a later `await … catch` in the next slice works, the
    unmarked `reads` control stalls, and the unmarked `text` control completes with its writes held.
  - The tracker passes with `await navigate`.
  - **Control:** the mark replaced in the built `dist/{browser,server}/api.js`, the tracker run, then the files
    restored. The sign-out probe stalls at `/login` in all four builds (development/production × hydrated/fresh).
- **Limits:**
  - Follow-up testing found that an RX `fn` calling navigation is refused with `IO_IN_FN`. An RX action awaiting
    a second action that navigates did stall. The runtime now propagates the commit point through awaiting RX
    actions. Six additional runtime checks cover immediate, delayed, chained, catch-wrapped, rejected and ordinary
    awaits. A JavaScript `async` wrapper returning an unmarked promise can still stall.
  - An action whose body awaits a marked promise is two transitions. Its writes before the `await` show before the
    navigation lands, and overlapping runs order their slices by time.

### Query's client context (fixed, spec/09 MO-12e)

- **The contract:** `uses(c unless p)` on a declared fn: the call reads `c` only when it leaves its parameter `p` out.
  - It is kept as one need string, `<key> unless <param>`, so it travels as needs do: printed and parsed signatures,
    re-exports, installed packages.
  - Each call site resolves it from its arguments (`Given`):
    - a value discharges it;
    - the calling fn's own optional parameter makes it the caller's need under the same condition;
    - anything that may be nothing keeps it as a plain read. That covers `undefined`/`null`, `?.`, a conditional or
      `&&`, a `??`/`||` whose right side may be nothing, a props field, a closure's parameter, and positions after a
      spread.
  - Rust: `parse.rs` (`context_uses`, `need_parts`, `map_need`, a PARSE when `unless` names no optional parameter),
    `check.rs` (`given`, `given_args`, `site_needs`, `resolve_fn_contexts`), `signature.rs` (print and parse), and
    `value.rs` (key maps keep the condition).
  - The reference: the same in `parse.ts`, `check.ts` and `signature.ts`.
- **The Query port:**
  - `context.d.rx` declares `export context client`, `ClientScope provides(client)`, and
    `useQueryClient`/`clientOf … uses(client unless queryClient)`.
  - `clientOf` moved to `context.js`, the same memo. `mutation-host.js` re-exports it, and `mutation-host.d.rx` no
    longer declares it.
  - `query.rx` and `queries.rx` resolve the client with `clientOf` and hand it to `queryLayer`/`queryRows`, which then
    never read the context themselves.
  - `index.rx`'s `useQueryClient` binds its call, since an instantiating call cannot be a tail.
  - Every hook's printed signature in `dist/` carries `uses(./context.d.rx#client unless queryClient)` (15 rows), and
    `QueryClientProvider`'s carries `children: provides(./context.d.rx#client)`.
- **Evidence:**
  - S-module-67, accepted:
    - a page that passes a client, through a direct call, an `.rx` hook that forwards its optional parameter, a hook
      that passes its own client, and an `.rx` barrel re-export;
    - a page with no client, under the provider.
  - S-module-67, rejected: no client; through the `.rx` hook (cross-module); through the re-export; `undefined`; a
    props field; `c ? c : undefined`; and a PARSE for `unless` naming no parameter.
  - The reference passes it, and the crate agrees on 8/8.
  - The tracker (installed Query package): a page beside `QueryClientProvider` calling `useQueryClient()` is refused
    (`CONTEXT_NOT_FOUND`), and the same page calling `useQueryClient(own)` compiles.
  - Query's own `npm test` (upstream suites, native, server, gaps) exits 0.
- **Limits:**
  - An argument that is a binding or a call is trusted to its type. `c = maybeClient()` passed at `p` discharges the
    need even if it answers `undefined` at run time, because the checker has no nullability. The TypeScript
    projection checks it only against the declared parameter type, which admits `undefined` for an optional
    parameter.
  - A declaration can name only a context of its own file. That is why the Query hosts take the resolved client
    instead of declaring the read.

### Verification after Phase 4

| Check | Result |
|---|---|
| `compiler`: `cargo test --release`; Node-API build; wasm build | all ok |
| `ref`: `npm test` (with S-module-67); `typecheck` | exit 0; exit 0 |
| `ref`: compiled / `RX_CRATE=1` compiled / oracle / ssr | 246/0 each (5 recorded divergences, as before) |
| `ref`: types | 356/0 |
| `ref/crate.ts`: default, `--spa`, `--whole-program`, `--editor` | 1296/1296 each |
| `ref/crate.ts`: `--lower` / `--project` | 377/377; 501/501 |
| `runtime`: `node build.mjs && node test.mjs` (4 new AC-1m checks) | exit 0 |
| Router port: `node build.mjs`, `npm test` | exit 0 |
| Query port: `npm run build`, `npm test` | exit 0 |
| Formisch, Kobalte, ui-sdk, solid-primitives: build and `npm test` | all exit 0 |
| `ports/integration/test.mjs`, `fresh.mjs`, `audit/static.mjs`, `audit/test.mjs` | all exit 0 |
| tracker: `build.mjs`, `test.mjs` (with `await navigate` and the two MO-12e variants) | all checks pass |
| tracker R-h control (mark replaced in the built router, then restored) | sign-out stalls in all 4 builds, as expected |
| `compiler/test/{packages,build-lib,drafts,ssr-held,node,formisch,kobalte,start,ssr-router,vite,vite-gate,vite-types,vite-cache,ssr-text}.mjs` | all exit 0 |
| `tooling/rx-language-server/test/browser.js`; `compiler/test/confined.mjs` | exit 0; 53/0 |

## Where to resume

Done:
- Phases 1 and 2 (Table skipped);
- the Phase 2 retests and the bench analysis (the two word overruns are a scorecard decision; the scorecard is
  unchanged);
- the Phase 3 tracker app, with its fixes;
- the retests above;
- the Phase 3 stabilization (alignment and the complexity review of this round's code).

Phase 4 added commit points (AC-1m), conditional context requirements (MO-12e)
and typed factory exports (G9). See [REVIEW.md](REVIEW.md) for follow-up checks.

Open, each recorded above:
- G1/G13 classes;
- Router retains upstream reset behavior for R-a. See the Router README for the limits of R-c through R-h.

## Phase 4 — Router R-f: hydration loaded each match again (2026-12-14)

- **Traced in Chromium** (native consumer at `/posts/2`, instrumented scratch build): the router primes its matches
  from Solid's hydration registry (all three taken, `resolvedLocation` set), then the Transitioner's `onSettled`, in
  the same hydration pass, reads `resolvedLocation` as undefined and calls `router.load()`. The loads are real: the
  page's requests to the test server were `posts` and `post:2`, the same as the calls (no hydration trace involved).
- **Cause:** an RX app's module state is the mount's, so `createRouter` runs inside `hydrate()`'s root pass with
  Solid's snapshot capture on. A signal made there is snapshotted at its first value; readers in the pass are served
  the snapshot and a write is held from them until the pass ends. The priming is a write, so the store wrapper's
  readers disagreed: one outside the scope saw the primed value (clearing its dirty flag), the Transitioner's saw the
  snapshot. Upstream's recipe makes the router before `hydrate()`, where nothing is captured.
- **Fix (router construction only):** `api.js`'s `createRouter` makes the router with Solid's snapshot capture off
  when `sharedConfig.hydrating` (`setSnapshotCapture` from `@solidjs/signals`, now a peer dependency). That is
  Solid's own treatment of a transferred value (`store-hydration.ts`) and the state upstream's recipe gets. Writes
  after the constructor are captured as before; the server path is unchanged.
- **Tests** (`test/native.mjs`): calls and requests sent counted apart; hydrating sends none, a fresh mount one per
  loader, an invalidation after either one per loader, a remount after disposal one per loader with none from the
  disposed router, development and production; navigation probes unchanged.
  Concurrent server renders at two URLs keep their own data.
- RX also protects calls to JS hosts during module setup. The [constructor test](../compiler/test/ssr-module-host.mjs)
  checks transferred state, later writes, disposal, request isolation and hydration IDs independently of the router.
  In the router test either protection alone prevents duplicate requests. Disabling both reproduces the two extra
  requests on hydrated mounts in both builds.
- Both protections depend on Solid's undocumented `setSnapshotCapture` export. Rerun these controls on upgrades.

## Astra review #9 — `useRouterState({ router })` without a provider (2026-12-14)

- **Finding:** `useRouterState({ router: props.router })` outside `<RouterProvider>` was `CONTEXT_NOT_FOUND`, though
  upstream (`useRouterState.tsx` at the pin) reads the context only for `warn: opts?.router === undefined` and uses
  `opts?.router || contextRouter`. The hook called `contextRouter(…)`, declared `uses(router)` unconditionally.
- **Contract (spec/09 MO-12e, generalized):** `uses(c unless p.f)` names a field path of a parameter (which may be
  required). The need string stays `<key> unless <path>`, so printed and parsed signatures, re-exports, barrels and
  installed packages carry it unchanged.
- **Checkers (Rust `check.rs`, reference `check.ts`, same rules):**
  - `site_needs`/`siteNeeds` keep the call's arguments and resolve the path per need. `given_field`/`givenField`
    follows a record literal (the last write of the field; a spread after it gives a value only if the spread surely
    does; a computed key or a missing field is nothing), an equation (memoized by binding and path, so the existing
    alias following is kept), `peek`, a member chain, the calling fn's parameter (forwarded as `Param(f, "opts.f")`),
    and props.
  - A props field gives a value only when the component's props type requires every step and no member is
    `undefined`, `null`, `void`, `any` or `unknown` (through the module's named types). Otherwise it is nothing, as
    before.
  - New at plain parameters as well: a declared fn or value whose type admits nothing (`maybeClient(): Client |
    undefined`, `ret_nothing`/`retNothing` on the symbol), and a required parameter typed so, give nothing.
    `peek(x)` gives what `x` gives. It used to count as a value: built with the previous Node-API binary, the new
    `contextRouterUnless(peek(opts?.router))` dropped `useRouterState`'s need entirely (observed, then rebuilt).
  - `parse.rs`/`parse.ts`: `unless` takes a dotted path; a path's root may be any parameter, and a bare name must
    still be optional (`PARSE` otherwise).
- **Router port:** `api.d.rx` declares `contextRouterUnless(given?: any): any uses(router unless given)` (`api.js`:
  `contextRouter(given === undefined)`, upstream's warning rule). `useRouterState` reads it with
  `peek(opts?.router)`, and its printed signature (hooks and the index barrel) carries
  `uses(./api.d.rx#router unless opts.router)`. The other twelve hook rows are unchanged.
- **Evidence:**
  - S-module-67, now 27 programs. Accepted: a field given by a literal, a spread before it, an equation, an `.rx`
    hook that forwards `opts?.client` or its whole (required) options, a re-export, and required typed props (also a
    nested path).
  - S-module-67, rejected: a missing field, `undefined`, `null`, a spread after, an optional prop, an `| undefined`
    prop, an `any` prop, a path with an optional step, an alias chain to `{ client: undefined }`, a conditional,
    through the `.rx` hooks and the barrel, `maybeClient()` at a parameter and at a field, and a PARSE for a path
    whose root is no parameter.
  - The reference passes, and the crate agrees on 27/27.
  - `ports/tanstack-solid-router/test/instances.mjs`, now part of the port's `npm test`: the installed Router and
    Query ports with no providers. It is accepted and server-rendered with the given instances (no warning) and the
    signatures are checked. The two indexed-field regressions bring the total to 13 refused controls.
- **Limits:**
  - A value whose declared type is `any` (a call, a binding, a parameter) is still trusted, as before; only a props
    field typed `any` counts as nothing.
  - A literal index (`opts["router"]`) follows the dot path. Dynamic keys, intersections in a props type and imported named types are not followed. An
    imported type name is trusted not to admit `undefined`.
  - The field is read once, where the hook is set up (`peek`). A `ref` options value whose `router` later turns
    `undefined` keeps the earlier context read, as upstream's `useRouter` call does.

### Verification after review #9

| Check | Result |
|---|---|
| `compiler`: `cargo test --release`; Node-API build; wasm build | exit 0; built; built |
| `compiler`: `node test/node.mjs`; `node test/packages.mjs` | exit 0; exit 0 |
| `ref`: `npm test`; `typecheck`; types | exit 0; exit 0; 359/0 |
| `ref`: compiled / oracle / ssr | 247/0 each (5 recorded divergences, as before) |
| `ref/crate.ts`: default, `--spa`, `--whole-program`, `--editor` | 1331/1331 each |
| `ref/crate.ts`: `--lower` / `--project` | 380/380; 507/507 |
| Router port: build, `npm test` (upstream 987/991 both, native, instances, asset) | exit 0 |
| Query port: build, `npm test` | exit 0 |
| Formisch, Kobalte, ui-sdk, solid-primitives: build and `npm test` | all exit 0 |

Nothing is committed.


## Provider forwarding through installed wrappers (R-e)

The public RX `RouterProvider` forwards its props to the host. Previously its generated signature
omitted the rendered field, and importing it in the native consumer caused `COMPONENT_AS_VALUE`
for the route components. Both checkers now resolve rendered fields through record spreads, aliases, conditionals and
rest bindings. A second provider outside an error boundary must handle its own failures even
when a protected provider renders the same routes. The installed
signature preserves `router: renders provides(./api.d.rx#router)`. The native app imports that
provider from the main entry. Its checks cover hydrated and fresh mounts, concurrent
server renders, missing boundaries and a missing provider. Route factories still come from the
declared JS subpath. S-module-22 covers forwarding through two wrappers and a mutable value
whose components cannot be determined.
