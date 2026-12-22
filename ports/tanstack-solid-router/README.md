# @rx-ports/tanstack-solid-router

A ReactiveScript port of **@tanstack/solid-router 2.0.0-rc.12**, the Solid 2 adapter of TanStack Router, for
Solid 2.0.6. The router's hooks and the components that render elements are RX. The rest of the adapter's source is
upstream's JavaScript, kept as it is: the router class and its Solid-backed stores, the SSR transfer, the
Transitioner, routes, link props, blockers, head tags and the components that render components they are given.
The framework-independent core (`@tanstack/router-core`, `@tanstack/history`) is the npm build at the pin's
versions. Solid 2.0.6 sends the closing body and HTML tags with the final loading patch. For both variants,
`upstream.mjs` adapts one assertion in the temporary copy of `renderToStreamRecords.test.tsx` to require
those closing tags after the complete template and script. The archive stays intact.
The port does not import @tanstack/solid-router. It is not published (private package).

| | |
|---|---|
| Upstream | https://github.com/TanStack/router/tree/6625031e4a7bd0995710805feda7765b7bf0a403/packages/solid-router (the tag `@tanstack/solid-router@2.0.0-rc.12`) |
| Archive | `codeload.github.com/TanStack/router/tar.gz/6625031e…` SHA-256 `c8f89072797e43507730b1507d2cdcf2bc20c5f1cb2602cbfbf9ef406e34ed4b` (checked by `pin.mjs`) |
| Core | `@tanstack/router-core` 1.171.39 and `@tanstack/history` 1.162.5 from npm, the versions the pin's workspace has |
| License | MIT, Copyright (c) 2021-present Tanner Linsley: [LICENSE](LICENSE), copied from the pinned archive |
| Solid | `solid-js` / `@solidjs/web` 2.0.6 through `ports/node_modules` (links into `ref/`), never installed here |

## Commands

```sh
# The explicit-instance test also installs the built Query port.
(cd ports/tanstack-solid-query && npm ci --ignore-scripts --legacy-peer-deps && npm run build)
cd ports/tanstack-solid-router
npm ci --legacy-peer-deps   # test tooling only; Solid comes from ports/node_modules
node build.mjs                   # keep the upstream modules, check the type exports, build-lib -> dist/
npm test                         # test/link.mjs, then upstream.mjs, then test/native.mjs, test/instances.mjs, test:asset and test:split
```

| Script | What it runs |
|---|---|
| `npm run test:upstream` (`node upstream.mjs [file-filter…]`) | The pinned package's tests (Vitest: the jsdom client run and the `--mode server` run) against the original and the port, outcome by outcome; then a type pass (tsc over sources, tests and `*.test-d.tsx`) whose diagnostics must match `test/types-expected.json` |
| `npm run test:native` (`node test/native.mjs`) | An installed RX consumer (`test/native/app.rx`) through SSR at a real URL, hydration and a fresh mount in Chromium; rejected variants; a negative control |
| `npm run test:asset` | `Asset`'s meta, link, style and title in Solid's development build under jsdom (`test/asset/asset.test.mjs`): moved into `document.head`, nothing reported, removed on disposal, attributes updated, unmounted and remounted |

## Verified results (2026-12-14, this checkout)

- **Upstream tests:** every outcome matches between the original and the port (client and server runs; see
  `ports/REPORT.md` for the counts of the last run). No diagnostic of Solid's development build appears in the port's
  run that the original's does not have.
- **Types:** 0 diagnostics in both trees (`test/types-expected.json`). In the rx tree the types are the built
  `dist/index.d.ts`, re-exported by `test/adapter.d.mts`.
- **Surface:** `build.mjs` checks that `src/index.rx` re-exports exactly the type names upstream's `index.tsx` does
  (207). A misspelt or missing name fails the build.
- **Native consumer** (`test/native/app.rx`, installed as an app installs the package, in Chromium): the server
  renders `/posts/2` (the layout, the list from its loader and the post from its own). The client hydrates it and
  keeps the server's nodes. It navigates by `<Link>`, by `useNavigate` with search params, to a not-found route and
  back through the history. Its pages render `<Asset>` title, meta, link and style tags in the body: the server renders
  them in place, and hydrated or fresh, the client moves them into `document.head`, once each, and a navigation
  removes the page's tags with it. A fresh client mount does the same. Development and production builds, disposal and
  remount are checked. The backend counts the calls of its `request` and the requests the page sends to the test
  server: hydrating sends none (the router adopts the server's loader data, R-f), a fresh mount one per matched loader
  (`posts`, `post:2`), an invalidation (`router.invalidate()` from a handler) one per loader after either mount, and a
  remount after disposal one per loader, with none from the disposed router. Concurrent server renders at
  different URLs each render their own router's data.
- **Explicit instances** (`test/instances.mjs`, spec/09 MO-12e): `useRouterState` says `uses(router unless
  opts.router)`. A consumer that installs the Router and Query ports and renders neither provider gives
  `useRouterState({ router })` its router directly, through an `.rx` hook that forwards its options' field, and from a
  props field its type requires, and `useQueryClient(client)` its client. It compiles, and its server render reads the
  given instances without a warning. Fourteen controls are refused with `CONTEXT_NOT_FOUND`: no options, options
  without the field, `router: undefined`, a spread after the field, a conditional, an `.rx` hook given `{}`, an
  optional, `any` or `| undefined` typed prop, an indexed optional prop, a defaulted options object or indexed missing value, and no client or an alias of `undefined` for Query.
- **Rejected variants:** a hook outside `<RouterProvider>` (`CONTEXT_NOT_FOUND`); a route component handed to the
  RX wrapper of `createRoute`, whose signature cannot say where it renders (`COMPONENT_AS_VALUE`); navigating
  while rendering (`IO_IN_REACTIVE`); a route component's failure with no boundary (`UNHANDLED_FAILURE`), also
  under an app's own `<Outlet />` wrapper.
- **Negative controls:** a client history that starts at `/` while the server rendered `/posts/2` is caught when
  hydrating. The R-f checks exercise the router constructor and RX's module setup protection independently.
  Either one prevents duplicate requests. Disabling both reproduces the extra calls and network requests
  on hydrated mounts in development and production. Fresh mounts still load each match once.

## Importing from JavaScript

The root, `/ssr/client` and `/ssr/server` expose a default factory to JavaScript.
Use the factory with an app runtime to get the module's values. RX consumers
can import the names directly. The `/api` entry is JavaScript and keeps its
named exports in both languages. `npm run test:split` checks these boundaries
against an installed package in both browser and server builds.

## Layout: what is RX and what is JavaScript

| File | What it is |
|---|---|
| `src/index.rx` | The package entry, as upstream's `index.tsx`: the RX hooks and components, upstream's kept modules given on by name, and its 207 type exports |
| `src/hooks.rx` | `useRouter`, `useRouterState`, `useMatch`, `useParams`, `useSearch`, `useLoaderData`, `useLoaderDeps`, `useRouteContext`, `useLocation`, `useCanGoBack`, and the `useMatches` family |
| `src/components.rx` | `useHydrated`, `ClientOnly`, `ErrorComponent`, `DefaultGlobalNotFound`, `ScriptOnce`, `Asset`, `useNavigate`, `Navigate` |
| `src/link.rx` | `Link`: an anchor with `useLinkProps`' href, handlers and active state |
| `src/ssr/server.rx`, `src/ssr/client.rx` | The `./ssr/server` and `./ssr/client` entries |
| `src/api.js` (`.d.rx`, `.d.ts`) | What the RX modules take from JavaScript: the router's contexts and stores, `navigate`/`navigator`, and the kept modules' exports. Also the public `./api` subpath (below) |
| `src/dom.js` (`.d.rx`) | The document work of `Asset`, `ClientOnly` and `ScriptOnce`, and `AsChild` (a component given as a link's `_asChild`) |
| `src/rx.js` | The RX modules as the kept upstream modules import them (spec/11 CP-4e): one module instance per app |
| `src/upstream/` | The kept upstream files (41 of the package's 56 sources), transpiled by `build.mjs`. Generated |
| `test/adapter.mjs` | Test only: the rx tree's `src/*` re-export this, which unwraps the built package's module factory ABI |

## Two entries for an RX app

An RX app imports the hooks, `Link`, `Outlet` and `RouterProvider` from `@rx-ports/tanstack-solid-router`. It imports `createRouter`,
`createRootRoute` and `createRoute` from `@rx-ports/tanstack-solid-router/api`. That subpath
is a declared JavaScript module (spec/09 MO-6d, MO-10c). Its declaration says `createRoute`'s result
`renders(later)` its `component`, nested under `getParentRoute` (MO-11o, MO-11p), so the checker applies each route
component at its parent's `<Outlet />` and checks its failures, context reads and loads there. The main entry's
`createRoute` is an RX wrapper (`.rx` re-exports only native modules, MO-6c), whose signature cannot say that, so
handing it a component is `COMPONENT_AS_VALUE`. `createRouter` runs with no owner, as upstream's callers do (its
constructor writes the router's own stores), and, when the app hydrates, with Solid's snapshot capture off, as before
`hydrate()` (R-f).

## Language gaps met while porting

Fixed in both checkers and emitters, with a scenario or runtime test each (details in `ports/REPORT.md`):

| What | Rule | Test |
|---|---|---|
| A kept upstream module imports an RX hook or component and must share the app's module instance | CP-4e | runtime/test.mjs |
| `<style media=…>`: a `<style>` with attributes is the HTML element (head tags) | CSS-1a | S-surface-12 |
| A source whose value is a function (`_asChild` given a component) | ST-1 | S-store-9 |
| `{ c, ...rest } = props` spread into a child: the rest was a memo read in the child's body | RG-4b | S-region-16 |
| An instantiating fn answering a closure (`useNavigate`) was a memo | RG-6a | runtime/test.mjs |
| A package's declared JavaScript subpath (`./api`) | MO-6d, MO-10c | S-module-64 |
| A component that wraps `<Outlet />` placed the nested routes nowhere: their failures and contexts went unchecked | MO-11p | S-module-65 |
| A returned function answering `Promise<void>` (`navigate`) was a read: navigating while rendering was accepted | MO-10b | S-module-66 |
| A declared type written one member a line (router-core's instance) lost its commands; `history.push(…)` was read as an Array's | MO-10b, W-1a | S-module-68 |
| A declared record's index signature (`[key: string]: T`) was a field named `[key`: a value under any key it covers was never run (R-d) | MO-10a | S-module-71 |
| An equation bound to a declared literal (`rootRouteId`) was projected as its primitive (R-c) | TY-2 | S-module-72 |

Open (recorded, not fixed):

| # | What |
|---|---|
| R-a | Investigated 2026-12-14 (spec/03 RG-5, S-fail-5, S-fail-6, test/catch-boundary.mjs). Upstream's `CatchBoundary` stays JavaScript (src/upstream/CatchBoundary.js) for exact parity, and route error components get its `reset` as before. An RX `errored` needs neither a reset nor a key to recover: on Solid 2 a failure is an answer, and when the failed value asks again (its inputs changed: an id, a key) an answer replaces the error with nothing written to the boundary (D-41); the content is the same instance, so a key change with no error showing drops nothing. A retry of a question the fallback can name is `refresh x` from its handler (as upstream's `reset`, which re-runs what threw without a remount). A retry of one it cannot name (asked inside a child component) remounts the content under a retry count, `{for t in [tries] { errored fallback(e) { …onClick: tries := tries + 1… } { … } }}`, as upstream's key reset re-keys its children; only the retry remounts. `{for k in [id] { … }}` around the boundary also recovers, but ends the row on every key change, a healthy one included (S-fail-5's variant): use it where each identity should start fresh, not for recovery. Measured on upstream at the pin (test/catch-boundary.mjs, Solid next @ c6b6898): a key change with no error showing keeps the children; Solid recovers the boundary without a reset; but the boundary keeps the fallback's `reset` after that recovery, so every later key change remounts the children although no error shows (healthy state dropped). That is upstream's behaviour and is kept; the test fails if upstream changes it. Found on the way and fixed: the reference interpreter made a fallback with its boundary and ran its effects while the content showed (Solid, the compiled program and the crate did not); a fallback is now made when it shows and disposed when it stops (S-fail-6; the previous interpreter fails it at instants 0, 1, 2, 5, 6). Upstream's `getResetKey` (remount on a key change only while the fallback shows) is a fallback component that remembers the key it was made under (`source at := peek(props.id)`) and calls the retry from `effect (props.id)` when it moves (S-fail-5's variant; the previous interpreter remounted on healthy key changes there too). Still open: that pattern is a few lines an app writes, not a form; a failure whose inputs the key does not reach stays until a retry or a key reset; and the reference's network answers one flight per key, so S-fail-5's retried question carries its try in the key (the oracle passes the same frames with the plain URL) |
| R-c | Fixed 2026-12-14 (spec/13 TY-2, S-module-72). The published `rootRouteId` was `string`; upstream re-exports router-core's `"__root__"`, so a TypeScript or RX consumer could not use it as a `RootRouteId` (TS2322), and comparing it with a path's literal was accepted where upstream reports TS2367. This row first said an equality comparison widened it; that was wrong. `export rootRouteId = coreRootRouteId` is an equation, which TY-2 projects as a `const` of its value's type. The projection wraps the value in the prelude's `eq(v, ok => …)`, whose callback (R-1: no promise without `await`) fixes `eq`'s type parameter, and TypeScript widens the literal of a fixed type parameter unless its constraint admits primitives. That callback came in on 2026-12-12 (d834f156); before it, `eq` took `true` and kept the literal. `eq`'s parameter is now constrained by `{} \| null \| undefined`, which admits every type and keeps a literal as a `const` does, in both projections (compiler/src/prelude.ts, ref/types/project.ts). A function's literal result and an object literal's fields are widened as before. Every module of every scenario projects as before (362/362, ref and crate). The native test reads the installed `index.d.ts` and has a TypeScript consumer (`rx-projection` condition) assign `rootRouteId` to a `RootRouteId`, with TS2367 on a comparison with a path, as upstream; on the previous compiler it fails with TS2322 |
| R-d | Fixed 2026-12-14 (spec/09 MO-10a, S-module-71). This was more than a printed `[key`. A declared record's fields were read at the first `:`, so `[key: string]: any` in api.d.rx's route options became a field named `[key` of type `string]: any`. No key a caller writes matched that field, so a value under a key the declaration does not name was never run by the signature. That was unsafe wherever the index signature's type is a function. With `{ path: string; [key: string]: string \| (() => any) }`, an action passed as `loader` while rendering was accepted, where the same action under a named key is ACTION_CALLED_IN_OWNED_SCOPE. Now an index signature or a mapped key (`[K in …]`) is the field `*`, which a value's path already reads as any key; a quoted key (`["a-b"]`) is that key; another computed key (`[Symbol.iterator]()`) is no field. A step to a key the record does not name takes the index signature's type. The fix is in both checkers (`ty_fields`/`tyFields`, `ty_step`/`tyStep`, with unit tests in each). For this port the rows stay `opaque`, since api.d.rx says `any`: `createRoute` and `createRootRoute` now print `["*"]`, and an opaque run raises nothing, so no app in the native test changes its diagnostics (the base app, its 5 accepted and 14 rejected variants are the same on both compilers). The native test checks that no printed signature names a bracketed field and that `createRoute`'s rows run `*` |
| R-e | The installed `RouterProvider` now forwards `router: renders provides(…)` through `{...props}`. The native consumer uses it for SSR, hydration and navigation. Route failures without a boundary are refused. This covers a single direct props spread. The host declaration itself is still trusted. |
| R-f | Fixed 2026-12-14. Hydration ran each matched loader once more. An RX app's module state is the mount's, so its router is made in `hydrate()`'s root pass. Solid snapshots a signal made there at its first value, serves that pass's readers the snapshot, and holds a write from them until the pass ends. The constructor's priming from the hydration registry was such a write: the Transitioner (an `onSettled` in the pass) read no resolved location and loaded again. Upstream makes the router before `hydrate()`, where nothing is captured. `api.js`'s `createRouter` now makes it with Solid's snapshot capture off when hydrating (`setSnapshotCapture` from `@solidjs/signals`, a peer dependency now; Solid applies a hydrated store's transferred value the same way). A write after the constructor is held as before. The native test counts calls and requests sent; its R-f control removes the fix from the built `api.js` |
| R-g | Fixed 2026-12-14 (spec/09 MO-10b, S-module-68). `useRouter()` answered the router as `any` (api.d.rx's `contextRouter`, and `createRouter` too), so its methods went unchecked: `{router.invalidate()}`, `{router.navigate(…)}`, `{router.history.back()}` or `reload = router.invalidate` called while rendering were accepted (reproduced in an installed consumer under `<RouterProvider>`). api.d.rx now declares the instance, `AnyRouter`, with upstream's members (router-core's `RouterCore` and @tanstack/history's `RouterHistory` at the pin, route-tree generics as `any`), and `contextRouter`, `contextRouterUnless` and `createRouter` answer it; `useRouter`'s RX body no longer says `any`, so its printed signature carries the commands. TypeScript's view is unchanged (api.d.ts answers router-core's `AnyRouter`; the hook keeps upstream's generic overload). Two checker gaps showed while fixing it, both general: a declared type written one member a line, as router-core's are, was one unreadable member, so its commands were dropped; and `history.push(…)` was read as an Array's `push` (MUTATION_IN_PLACE). A method that answers what undoes it (`subscribe`, `history.block`) was a read by MO-10b's rule, and is a command now (its listener is a `handler`). The native test rejects seven such calls while rendering (IO_IN_REACTIVE, and an awaited `invalidate()` without a catch, UNCAUGHT_ACTION_FAILURE) and accepts the reads (`state`, `buildLocation`, `matchRoute`, `isServer`, `basepath`) and the commands from a handler, a caught action and effects (a subscription undone by the effect's cleanup). A method that changes the router but answers a value was a read by MO-10b's rule: `{router.startViewTransition(…)}` while rendering compiled with no diagnostic, and `await router.preloadRoute(…)` (it runs the matched loaders and fills the cache) or `await startTransition(…)` (it runs its function) in a view only asked for a failure boundary. A declaration now says so with `io` before the function type (spec/09 MO-10b, S-module-69; erased for TypeScript), and api.d.rx marks those three (`startViewTransition` was missing from `AnyRouter`). The native test rejects each while rendering (one taken off the router) and accepts a preload from a handler and from a caught action; with the words taken out of api.d.rx the three rejects fail. The listener words (`handler`) in `AnyRouter` are projected out of TypeScript now (a declared type's text was projected verbatim, TS1005); on a record type's method they are read now (2026-12-14, spec/09 MO-10g, S-module-70): a method's callback parameters are call positions, so an action given to one while rendering is refused (`r.watch2(bump)` was accepted), one marked `handler` is not, and a rejecting action given to a listener that answers nothing is `REJECTION_DROPPED`; the native test rejects `router.batch(bump)` while rendering (the command's `IO_IN_REACTIVE`) and a rejecting action given to `subscribe`, and accepts an action subscribed from an effect and `startTransition(() => {}, [])` from a handler. A closure at a `handler` method parameter is a handler's, as at a declared fn's. Still open: a route's own API (`getRouteApi`, `createRoute(…)`'s methods) is still `any` |
| R-h | Fixed 2026-12-14 (spec/06 AC-1m). `await navigate(…)` in an action waited forever when a held write mounted a component that reads the router's location (a `<Link>`): that joined the navigation to the action's transition, and `navigate`'s promise settles only when the new matches commit (upstream's `Transitioner`, from an effect). Now `api.js` marks the promise `navigate` and `useNavigate()`'s function answer with `Symbol.for("rx.settlesAtCommit")`, and the RX runtime makes an action's `await` of a marked promise a commit point: the writes it holds commit there, and the rest of the body is a new transition. Reproduced and fixed without a router in `runtime/test.mjs` (a location whose effect settles the promise; the unmarked control stalls). The tracker's sign-out awaits `navigate` again; with the mark taken out of the built `api.js` its sign-out probe stalls at `/login` in all four builds |
