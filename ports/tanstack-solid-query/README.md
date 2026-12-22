# @rx-ports/tanstack-solid-query

A ReactiveScript port of the Solid 2 adapter **@tanstack/solid-query 6.0.0-rc.6**, for Solid 2.0.6. It
keeps **@tanstack/query-core 5.107.1** as upstream does, and does not import or wrap @tanstack/solid-query.
It is not published (private package); install it from this directory.

| | |
|---|---|
| Upstream | https://github.com/TanStack/query/tree/8bd66983054f1e1b441f25780d84ebfdba580327/packages/solid-query |
| Archive | `codeload.github.com/TanStack/query/tar.gz/8bd66983…` SHA-256 `eab264cf43a8fa8b11c1fbe9e515c20a68789661bc2c7f684e94e8766c156474` (checked by `upstream.mjs`) |
| License | MIT, Copyright (c) 2021-present Tanner Linsley: [LICENSE](LICENSE), [NOTICE](NOTICE) |
| Core | `@tanstack/query-core` 5.107.1 from npm (the pin's workspace version, asserted by `upstream.mjs`) |
| Solid | `solid-js` / `@solidjs/web` 2.0.6 through `ports/node_modules` (links into `ref/`), never installed here |

## Commands

```sh
cd ports/tanstack-solid-query
npm ci --ignore-scripts --legacy-peer-deps   # test tooling only; Solid comes from ports/node_modules
npm run build                                # node ../../compiler/build-lib.mjs -> dist/
npm test                                     # all of the below, in order
```

| Script | What it runs |
|---|---|
| `npm run test:upstream` (`node upstream.mjs [file-filter…]`) | Pinned upstream tests against the original and the port; type pass; export surface. `ONLY=original\|rx`, `SKIP_BUILD=1`, `TYPES=0` |
| `npm run test:server` (`node test/server.mjs`) | The package's server build: `mutate` during a server render |
| `npm run test:native` (`node test/native.mjs`) | `rx-tsc`, then a compiled RX consumer through streamed SSR, client mount and hydration in Chromium |
| `npm run test:gaps` (`node test/gaps.mjs`) | Minimal repros of the language gaps below, asserting today's behaviour |

Each script first runs `test/link.mjs`, which links the package under its own name in `node_modules`
(`npm ci` removes that link). Downloads, staged trees, reports and builds go to `.cache/`, `.work/` and
`dist/`, which are git-ignored. Nothing generated is checked in.

## Verified results (2026-12-13, this checkout)

- **Upstream runtime tests**: original 298 passed, 2 skipped of 300; port 298 passed, 2 skipped of 300;
  all 300 outcomes match test by test (two full runs of the final build; the earlier builds of this
  round matched as well). The two skips are upstream's own `it.skip`s
  ("useIsFetching should resubscribe when a custom queryClient changes", one `networkMode` test). The
  count covers all 21 runtime test files, including hydration (11), flight data (12), suspense (16) and
  the transition files.
- **Upstream type tests**: upstream's `test:types:tscurrent` (tsc over src, the runtime tests and all
  9 `*.test-d.tsx` files, 108 type `it`s) with TypeScript 6.0.3: original 0 errors; port 0 errors (until
  G12 was fixed, 9 errors in `useQuery.test.tsx`). `test/types-expected.json` pins the expected
  diagnostics (now none), so any new error fails the run.
- **Export surface**: all 187 names that the pinned `src/index.ts` exports are exported by
  `dist/index.d.ts`, with the same value/type kinds, and nothing extra (`test/surface.mjs`).
- **Split types (G9, opt-in)**: the `.` row names that projection under `rx-projection` and points `types` at
  `dist/index.abi.d.ts` (the module factory, every name type-only), so plain TypeScript refuses a named value import
  that has no run-time binding while RX tools read the projection (`test/split.mjs`).
- **Native consumer** (`test/app.rx`): `rx-tsc` passes, and the port's generics reach `.rx` code (a
  `TData` misuse is a TS error). The app is compiled for DOM and SSR, streamed, and then mounted twice:
  from empty markup and over the server markup. Both runs check the same things:
  - out-of-order responses: user 3 lands before user 2 and the stale answer never shows; the previous
    user stays on screen while both are in flight;
  - a mutation and its `onSuccess` cache write;
  - infinite pages up to `hasNextPage === false`;
  - `useQueries` growing by a row;
  - `useIsFetching` counting flights;
  - observer removal on unmount, and remount from cache with no request;
  - a failed query shown in its own `errored` region;
  - full disposal (empty tree, no observers left);
  - no Solid diagnostics and no console errors.

  Hydration makes no request and keeps the server's nodes. Every result field of both hooks is rendered,
  so SSR and hydration must agree on each.
- **Server**: `mutate` resolves during a server render with upstream's callback order and failure
  routing.

## Layout: what is RX and what is JavaScript

ReactiveScript: about 340 lines in `src/*.rx`. JavaScript hosts: about 720 lines in `src/*.js`, each with
a `.d.rx` row file and a `.d.ts`. The reactive composition and the public hook surface are RX. Each JS
host is interop with an engine RX does not model, or works around a gap listed below.

| Module | Kind | Upstream source | Contents |
|---|---|---|---|
| `query.rx` | RX | useBaseQuery.ts (result), useQuery.ts, useInfiniteQuery.ts | `useQuery` and `useInfiniteQuery`: every result field is an equation over the read layer (status, flags, `isFetchedAfterMount`, `isRefetchError`, infinite flags) |
| `mutation.rx` | RX | useMutation.ts | `useMutation`: the flight is a `guess`, the outcome is source writes in one `action`, and the callbacks are awaited inside it so their cache writes land with the settle; `reset` is an action |
| `queries.rx` | RX | useQueries.ts | `useQueries`: each row is this package's RX `useQuery` |
| `aggregates.rx` | RX | useIsFetching.ts, useIsMutating.ts, useMutationState.ts | the three cache aggregates over the client |
| `provider.rx` | RX | QueryClientProvider.tsx | `QueryClientProvider`: client lifecycle plus context scope |
| `index.rx` | RX | index.ts | the public barrel: values; the 10 classes and 2 `dataTag` symbols as value and type; 134 types (25 of this package, 109 of query-core) |
| `query-layer.js` | host | useBaseQuery.ts | observer lifecycle, cache-version signal, hydration priming (`takeHydrationValue`, positional ids), the data store projection with its run-time reconcile key, the server meta |
| `context.js` | host | QueryClientProvider.tsx, isRestoring.ts | the two Solid contexts (public API that JS renders), mount/unmount, server serialization, flight-data subscription |
| `mutation-host.js` | host | useMutation.ts | Mutation entries, live failure counters, `mutate`'s promise contract, the server drain |
| `queries-host.js` | host | useQueries.ts | per-row instantiation (`repeat`), `combine`, the `$TRACK` facade |
| `aggregate.js` | host | cacheAggregate.ts | optimistic aggregate over cache events |
| `client.js`, `settled.js`, `options.js`, `core.js` | host | QueryClient.ts, dehydrateSettled.ts, *Options.ts | class, settle-then-dehydrate, identity helpers, query-core re-export |
| `types.d.ts`, `options.d.ts` | types | types.ts, QueryClient.ts, *Options.ts, useQueries.ts, useMutationState.ts | the ported public types and the option-helper overloads |

### API coverage

| Upstream export | Port | Tested by |
|---|---|---|
| `useQuery`, `useInfiniteQuery` | RX (`query.rx`) over `query-layer.js` | upstream useQuery*, useInfiniteQuery*, suspense, transition*, hydration, flightData; native app |
| `useQueries` | RX + `queries-host.js` | upstream useQueries*; native app |
| `useMutation` | RX (`mutation.rx`) + `mutation-host.js` | upstream useMutation*, mutationOptions; native app; server test |
| `useIsFetching`, `useIsMutating`, `useMutationState` | RX + `aggregate.js` | upstream files of the same names; native app (`useIsFetching`) |
| `QueryClientProvider`, `useQueryClient`, `QueryClientContext` | RX + `context.js` | upstream QueryClientProvider, hydration, flightData; native app |
| `useIsRestoring`, `IsRestoringContext` | RX + `context.js` | upstream suites that restore (useQuery, useQueries) |
| `QueryClient` | `client.js` | every suite |
| `dehydrateSettled`, `FLIGHT_DATA_SOURCE` | `settled.js`, `context.js` | upstream dehydrateSettled, flightData, hydration |
| `queryOptions`, `infiniteQueryOptions`, `mutationOptions` | `options.js` + `options.d.ts` | upstream *Options tests and test-d files |
| 36 query-core values, 109 query-core types | re-exported from query-core | export surface check |

## How the upstream tests are run

`upstream.mjs` downloads the pinned archive, checks its digest, and extracts `packages/solid-query`,
`packages/query-test-utils`, the root `tsconfig.json`, `LICENSE` and query-core's `package.json`. It then
stages two trees:

- `.cache/original`: the pinned sources and tests, unchanged.
- `.cache/rx`: the same tests, byte for byte. Every non-test file under `src/` is replaced by one line,
  `export * from "<rel>/test/adapter.mjs"`.

Test-only adapters, disclosed:

- `test/adapter.mjs` unwraps the built module's factory ABI (`make(createApp({ root: null }))`). An RX
  factory answers an accessor of its result, and an exported equation is an accessor of its value. It
  imports nothing of upstream's implementation.
- `test/adapter.d.mts` types the adapter. Values keep `dist/index.d.ts`'s types. The seven hooks are
  restated with one change: an RX `ref` parameter is an `Accessor` in JS. Compile-time `Same<…>`
  assertions fail the file if a restated signature drifts from the port's declared one.
- `test/abi.mjs` holds the generated factory ABI declaration (G9) to the same restated types, call for call, and
  runs a strict TypeScript consumer of `import make from "@rx-ports/tanstack-solid-query"` on the server build.
- `vitest.config.mjs` mirrors upstream's `vite.config.ts` and is used for both trees. It aliases
  `@tanstack/query-core` to the npm build for both, because query-core's TypeScript source under the
  custom condition breaks `InfiniteQueryObserver` with this toolchain's define semantics. It runs from the
  staged package directory, because the hydration harness finds its fixture from there.
- Differences from upstream's CI: no `--retry=3` (a single attempt must pass); only the `tscurrent` type
  job (not the TS 5.7–7.1 matrix); `@types/node` comes from `../../ref`.

## Behaviour differences and limitations

1. **Overloads (G12, fixed).** `useQuery` and `useInfiniteQuery` carry upstream's two overloads each
   (`DefinedInitialDataOptions` → `DefinedUseQueryResult`, `UndefinedInitialDataOptions` →
   `UseQueryResult`), written as RX overloads with `ref` parameters (spec 07 OV-1).
2. **From JavaScript the port is not drop-in.** JS calls go through the module ABI:
   `api.useQuery(() => options)()`. A TSX app needs the adapter pattern of `test/adapter.mjs`. The
   generated `.d.ts` describes the RX (projection) view and, since G9's declaration, also its default export,
   the factory ABI: `import make from "@rx-ports/tanstack-solid-query"` is typed (`make(app).useQuery(() => o)()`,
   `test/abi.mjs`). An omitted optional `ref` is read as `undefined` instead of crashing (G9, fixed).
3. **RX consumers** get typed results, but:
   - the key is checked (G3, fixed): `useQuery`/`useInfiniteQuery` mark `queryKey` `key` and `queryFn`
     `keyed`, so a literal options record whose `queryFn` reads an input the key omits is
     `KEY_MISSES_INPUT`. As with JS rows, only a literal record at the call is checked;
   - mutation callbacks may write sources (G4, fixed): `useMutation` marks `mutationFn`, `onMutate`, `onSuccess`,
     `onError` and `onSettled` `handler`, and the compiler accepts the word only because the body's
     summary runs none of them in a computation (they run in the `run` action). The options record
     also reaches two hosts, and each row says what it calls: `rejecting` marks the callbacks (and
     `mutationFn`) `handler`, which `drain` bears out by running every one after an `await` (so a
     `mutate` called inside a computation runs none of them there; `test/server.mjs`), while
     `throwOnError` shows only the `throwOnError` field, a function the host calls inside its
     render effect (a writing closure there is refused, `throw-on-error-write.rx`);
   - no `new QueryClient()` (G1); construct the client in a host.
4. **Server.** `mutate` drains in a JS host, because an RX action does not run on the server (SV-2).
   The steps duplicate the action's (`mutation-host.js`, `drain`), deferred one microtask so no callback runs
   in the frame that calls `mutate` (upstream runs `onMutate` synchronously when the cache has no `onMutate`).
   Both builds await `onMutate` before starting the write. The pinned Solid adapter ignores its return
   value. In this port, a rejected promise aborts the write and rejects `mutate` just like a synchronous
   throw. As upstream, subsequent callbacks receive `undefined` for the rollback context.
5. **Rows and failures.** `useQueries` keeps its rows in a host: RX row lists exist now (G8), but not yet for
   rows whose results have holding fields. `mutate` is the `run` action's
   own promise: `run` declares `rejects(Error)` (G7, fixed), and the host only adds upstream's
   `.catch(noop)` and the server drain.
6. **Not covered beyond upstream's tests:** persister integration (`IsRestoringContext` is provided
   from outside), devtools, and Solid Start server functions beyond the flight-data tests.

## Language gaps (for follow-up)

`test/gaps.mjs` compiles each repro in `test/gaps/` and asserts today's result, so a fix shows up as a
failing case. The `-js` files are controls against a JS library declared in rows (`test/gaps/api.d.rx`).

| | Gap | Repro | Effect here, and the workaround |
|---|---|---|---|
| G1 | No `new` expression (`JS_NEW`) | `new-expression.rx` | An RX app cannot construct `QueryClient`; the native test uses a host `construct(peek(QueryClient), …)` |
| G2 | **Fixed 2026-12-13.** Declaration words (`key`, `keyed`, `tracked`, `handler`) in an `.rx` signature were not stripped by the TypeScript projection (TS1005 in `rx-tsc` and the library build). The projection now leaves them out, mapping the pieces between them | `words-in-rx.rx`, `native-lib.rx` (rx-tsc passes) | — |
| G3 | **Fixed 2026-12-13.** A native package's signature carried no words. Words on a native parameter (or a field of a record parameter, also inside an intersection `Options<…> & { queryKey: key …; queryFn?: keyed … }`) are now read by the checker for local calls, and from the printed `.d.rx` for imports, barrels and installed packages | `key-native.rx` (now `KEY_MISSES_INPUT`), `key-native-ok.rx`, `native-use.rx`/`native-use-ok.rx` (second use case, through a barrel) | `src/query.rx` marks `queryKey`/`queryFn`; the TS types are unchanged (the intersection repeats `QueryOptions<…>["queryKey"]`/`["queryFn"]`) |
| G4 | **Fixed 2026-12-13.** A callback an RX library calls from an action can be declared `handler`. The claim is verified against the body: a mark whose parameter path appears in the fn's summary as run in a computation (`runs`/`answers`/`adapters`) is `HANDLER_NOT_PROVEN` and dropped; an importer re-checks the printed summary, so an edited or refused signature still admits no write. The reference checker and projection agree (spec 09 MO-10m, `scenarios/S-module-61.md`, crate parity in every mode). A handler handed in a computation to a JS host position typed `any`/`unknown`/a bare type parameter/`object` is refused too (MO-10m, 2026-12-13: such positions are opaque runs, inert except for this proof) | `handler-native.rx` (now compiles), `native-lie.rx`, `native-host-lie.rx` (malicious controls, refused) | `src/mutation.rx` marks the mutation function and its four lifecycle callbacks |
| G5 | **Fixed 2026-12-13.** A row callback typed `tracked (…) => any` refuses promise-returning closures (`ASYNC_CALLBACK`) — correct, since `any` declares no await. A union result naming a promise (`unknown \| Promise<unknown>`) did not count either: the row parser split the function type at the union's `\|`. Now a union with a promise member admits an async callback (R-io-5, `scenarios/S-callback-6.md`) | `tracked-direct.rx` (control, still refused), `tracked-union.rx` (compiles) | `src/query-layer.d.rx` declares upstream's `unknown \| Promise<unknown>` |
| G6 (fixed 2026-12-13) | `LOST_UPDATE` covered holds by actions only, not a plain write held because a library fetch reads it | `lost-update.rx` (now `LOST_UPDATE`), `lost-update-ok.rx` | `id := id + 1` clicked twice while user 2 loads fetches user 2 twice, and user 3 never; the native test writes `id := (v: number) => v + 1` |
| G7 | **Fixed 2026-12-13.** An action could not reject its caller's promise (`UNCAUGHT_ACTION_FAILURE` on rethrow). An action may now declare `rejects(A \| B)`: those failures leave the body (held writes commit, guesses revert) and reject its promise; an awaiting action must catch them or declare them in turn, and a call nobody awaits is `REJECTION_DROPPED` (spec 04 R-f-6, `scenarios/S-action-5.md`, printed in signatures) | `action-rethrow.rx` (control: no row, still refused), `action-rejects.rx` (compiles), `action-dropped.rx` (`REJECTION_DROPPED`) | `useMutation`'s `run` declares `rejects(Error)` and rethrows; the outcome record is gone |
| G8 | **Mostly fixed 2026-12-13.** A factory could not be instantiated per item (`INSTANTIATION_NOT_BOUND`). Row lists, `x = for y in xs { Decl*; e }` (spec 03 RG-2d, `scenarios/S-region-15.md`), give each element a row region by identity, like a view's `for` row, with every bound-instantiation rule per row (O-3 lifetimes, no guess on the list). Still open: rows whose value is a JS result with holding fields (a `useQuery` result) — the checker follows held fields by name, not by element, so such a list is `RESULT_AS_VALUE` | `per-row.rx` (control: a factory in `map`, still refused), `row-list.rx` (compiles), `row-list-held.rx` (`RESULT_AS_VALUE`) | `useQueries` rows stay in a host `repeat` that calls the RX `useQuery` |
| G9 | **Fixed 2026-12-13.** An exported factory read an omitted optional `ref` as `options()` unguarded, so JS callers using the module ABI crashed. The emitted factory now defaults it (`p ??= () => undefined`, both emitters). **Declaration done 2026-12-13**: each `dist/*.d.ts` declares the factory ABI as its default export, generated from the `.d.rx` rows (`compiler/build-lib.mjs`) | `optional-ref.rx` (emitted-code check, and a Node import calling `pick()` and `pick(() => …)`); `test/abi.mjs` (strict consumer, `Same` as the adapter's types, call for call) | The aggregates pass such parameters to hosts that default them |
| G10 | **Fixed 2026-12-13 (the RX part); the rest is upstream's own server contract.** On the server an RX equation (a memo) computed once, when it was created: one read again after a landing (a hole that waits for the data, then reads the flag) kept its earlier value. Equations now compute again on a read in a later render turn (spec/10 SV-2a, runtime `memo`). A field read in the shell, before the landing, is the shell's instant, for upstream too: upstream's `serverMeta()` makes every meta read wait for the data node while the query is unsettled, and `afterData()` is the port's counterpart for the fields it computes outside `meta` | `compiler/test/ssr-host-state.mjs` (the RX case, with a control: without the runtime change the landed region says "no"). Port: delete `afterData`'s body in `src/query-layer.js` and run `test/native.mjs`: `HYDRATION_MISMATCH` "end" vs "more" (`hasNextPage`, read in its own `<p>` in the shell) — as upstream would without `serverMeta` | Server-only `afterData()`, as upstream's `serverMeta()` |
| G11 | **By design (reviewed 2026-12-13).** Equations are memos, held under transitions, where upstream's getters re-read mutable state. Probes composed in RX (`isFetching`, `isRefetching`, `isLoading`, the page flags, `isStale`, mutation counters) were held or stale until moved to host getters or optimistic versions. RX equations are a whole frame (spec/05 H-1): under a transition a reader shows the committed state, and a read of the live channel is written `latest x` or `pending? x` (H-9). Upstream defines these fields as live getters, so the port keeps them as host getters rather than equations; that is the library's contract, not a gap in what an RX author can say | upstream useQuery/useInfiniteQuery/useMutation transition and probe tests (they failed before the move) | Those fields are host getters; `isStale` re-derives through `latest(version)`; mutation counters use `createOptimistic` |
| G12 | **Fixed 2026-12-13.** RX overloads took value parameters only, so a factory (`ref`) could not be overloaded. Overloads may now carry `ref` (same positions as the implementation); contract words stay on the implementation (spec 07 OV-1, `scenarios/S-module-62.md`) | the type pass (9 errors → 0) | `src/query.rx` declares upstream's overloads |
| G13 | `export class` does not parse here, and an exported class value (`export X: typeof C`) has no type side | `index.rx` | Each class export is paired with `export type X<…> = …` (`QueryClient`, the core classes, `dataTag*Symbol`) |
| G14 | **Fixed 2026-12-14.** The client's context was not checked: the hooks read it only when no client is passed, and a signature could say `uses(ctx)` or nothing, so a page outside `QueryClientProvider` compiled and threw `No QueryClient set` at run time | S-module-67; the tracker's rejected and accepted variants | `context.d.rx` declares `export context client`, `ClientScope` `provides(client)`, and `useQueryClient`/`clientOf` `uses(client unless queryClient)` (spec/09 MO-12e). The hooks resolve their client once with `clientOf` (moved to `context.js`, same memo) and hand it to `queryLayer`/`queryRows`, so every context read is the declared one. Every hook's printed signature carries `uses(./context.d.rx#client unless queryClient)` |

### G6 and lost updates during a pending query

Both checkers reject [lost-update.rx](test/gaps/lost-update.rx) with `LOST_UPDATE`.
The query in a child reads `props.id`. When the parent writes `id := id + 1`,
Solid holds that change until the new query settles. Two quick clicks read the
same committed value and both write 2. User 3 is never requested.

Use [a functional update](test/gaps/lost-update-ok.rx) such as `id := v => v + 1`.
The second click increments the in-flight value. The same rule applies to other
increments in that handler because Solid holds the whole change.

[The standalone scenario](../../scenarios/S-infer-13.md) exercises this behaviour
without a query library on Solid 2.0.6. Functional updates request both users 2
and 3. A separate counter in a different handler still updates immediately.

Both checkers now catch this case (spec 06 AC-1h, *Pending readers*). They follow the inputs of
`q = useQuery(…)` because its result has a pending field. They also follow direct awaits in views
and equations, and calls to named functions that await. Generated `pends` entries carry prop reads
and their static field paths through imports, wrappers and installed packages. A run that writes
one of those inputs holds all its writes, so `id := id + 1` here is `LOST_UPDATE`.

RX requires a call like `useQuery(…)` to be bound directly. Nesting the call in a record or
reading `useQuery(…).data` inline is already rejected. A pending field passed through a JS host
can still escape the analysis.

Also found and fixed in the port while building the native test: an RX `queryFn` that reads a prop runs
inside Solid render-effect callbacks when options are applied or the observer subscribes. That raised
`STRICT_READ_UNTRACKED`. Upstream applies options the same way. Those calls are now explicitly
`untrack`ed, because the key carries the dependencies (`src/query-layer.js`).
