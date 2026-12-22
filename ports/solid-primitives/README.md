# Solid Primitives for ReactiveScript

This private package ports [Solid Primitives](https://github.com/solidjs-community/solid-primitives/tree/4f10ba6d47030f80f18d210e75b74d4557cdd5b6/packages) at commit `4f10ba6d47030f80f18d210e75b74d4557cdd5b6` for Solid 2.0.3. Each subpath is built by `rx-build` and ships client and server modules plus matching `.d.rx` and `.d.ts` declarations. Only tests use upstream modules. Production code has no dependency on `@solid-primitives/*`.

```rx
import { createIntervalCounter } from "@rx-ports/solid-primitives/timer"
import { createPersisted } from "@rx-ports/solid-primitives/storage"

export default component Counter() {
  ticks = createIntervalCounter(1000)
  visits = createPersisted<number>("visits", 0)
  <button onClick={() => { visits.set(n => n + 1) }}>{visits.value}</button>
  <span>{ticks}</span>
}
```

## Reproduce

After building the workspace compiler, runtime and language server, run the following from the repository root.

```sh
node ports/setup.mjs
cd ports/solid-primitives
npm ci --ignore-scripts --legacy-peer-deps
npm test
node upstream.mjs
```

`npm test` runs against an isolated installation containing just the generated package and manifest. It builds a native `.rx` consumer for both targets, runs `rx-tsc`, checks positive and negative effect cases, renders to HTML and exercises fresh rendering and hydration in Chromium. Playwright needs its Chromium binary installed. The optional upstream comparison uses Vitest and jsdom. The GraphQL entry uses `graphql` and its typed-document declarations. The optional filesystem adapters use Tauri API v1 types and load Chokidar when a watcher is requested. The lockfile includes these dependencies for verification. Use `--legacy-peer-deps` so npm does not install another copy of Solid inside this package.

`upstream.mjs` downloads the pinned archive into `.cache`, verifies its SHA-256, extracts the original implementations, tests and hydration helpers and runs the tests twice. Each run has its own module tree and transform cache. One uses the source implementations. The other imports the built native modules through thin test-only adapters. Both use the same external Solid installation. The script compares upstream export names with both the adapter and the compiled module, then compares individual test names and outcomes. Test source and assertions are unchanged.

Pass package names to limit the comparison, for example `node upstream.mjs keyboard timer`. `ONLY=rx` and `ONLY=original` select individual runs and skip differential checks. To rebuild with the root toolchain run `npm run build` in this directory.

## Native API

Use the same subpath as upstream, replacing `@solid-primitives/` with `@rx-ports/solid-primitives/`. The manifest lists the available subpaths. The `form` subpath re-exports the form controls and context from `a11y`. The installed app provides the context through `a11y` and consumes it through `form`. Registration, disposal and asynchronous callbacks use Solid owners. Event listeners invoke handlers at the host event boundary so synchronous DOM dispatch from inside a root works. The direct action guard remains enabled.

- Native reactive values such as `ticks` above are read directly. Some factories preserve the Solid accessor contract, including `createAnimate` and `createSSEStream`. Follow the generated declarations for each subpath. Upstream APIs accepting an optional accessor still accept a function such as `() => delay`. Existing object and tuple methods such as `timer.pause()`, `history.canUndo()` and `pager[1]()` remain callable.
- `storage/createPersisted` is an extra convenience for native values. The upstream `makePersisted` API accepts an existing Solid tuple.
- This package targets native consumers. The test-only adapters under `test/` unwrap the native module factory ABI and adapt parameter lists for the upstream JavaScript tests. They contain no original implementations.
- Both `update` APIs accept individual keys or an array, followed by the setter. The one-to-five-key overloads infer the setter input from the nested property. Use a typed path tuple for deeper paths.
- Types and values share their upstream spellings in `refs`, `intersection-observer`, `graphql`, `sse` and `url`. The older `*Value` and `*Instance` type aliases remain available.
- Element sizing follows upstream's static and nullable overloads. During SSR the runtime still returns null dimensions. Passing the behavioral suite does not establish exact type equivalence across all signatures.
- Callbacks that run from an event or a timer are declared `handler`. These include `makeTimer`, `makeEventListener`,
  `createEventListener`, `makeResizeObserver`, `makeIntersectionObserver`, `createKeyDown`, `createShortcut`,
  `debounce`, `throttle`, `scheduleIdle`, and `createSSE`'s `onOpen`, `onMessage` and `onError`. So a component can
  pass a statement closure that writes its state (`createShortcut(["J"], () => { cursor := next })`). The compiler
  proves each word: a body that called the callback while computing would be refused.
- `createSSE` makes the same owners on the server as in the browser, so markup after it hydrates in place
  (`test/sse-hydration.mjs`, with a one-sided control).
- The SSE worker entry installs listeners when its native module is initialized in the worker. [The worker fixture](test/sse/worker-handler.mjs) shows how to initialize it from JavaScript.

### Listener and timer cleanup

In an effect or action, `makeEventListener` and `makeTimer` return cleanup functions.
Keep the result and call it when the subscription ends. An effect can return the cleanup directly.
A listener bound during component setup registers its removal with the owner. A manual timer
needs explicit cancellation even if bound in setup. Use `createTimer` for owner cleanup.
JavaScript consumers of the RX factories still read the returned accessor once to obtain the cleanup.

The event host declares the subscription rows as `Row[]` with a transparent tuple alias.
This keeps the nested `handler` mark visible to the proof that the callback runs later.

## Implementation boundaries

ReactiveScript now implements the floating placement solver, drag and drop, gesture recognition, list selection, range reuse, virtual row lookup, animation control, queues, analytics dispatch, translation, and form and upload state. The audio, video, favicon, intersection observer, SSE, URL and filesystem modules also manage their reactive state in RX.

Match selects cases entirely in RX. Idle derives both public flags from a single phase, while its host keeps timers and synchronous event ordering. Tween uses `effect changes` to start work on retargeting. It reads the current value once per animation, and returns a frame cancellation function to its RX owner. Its host schedules frames and passes through the original server accessor. [Deterministic tests](test/transitions.mjs) check selection, interruption and cleanup.

The queues copy their list on every operation, where upstream changes it in place: a reader may still hold the old one (02 W-1b). That costs about 1 µs an operation at 1,000 items, 5 µs at 10,000 and 105 µs at 50,000. Sorting in place on request (`sortable`) is left to its JavaScript host, whose `pure` declaration of `arrange` is not checked by running: the host has no probe file.

Media capture and device enumeration keep state and ownership in RX. JavaScript calls browser APIs, releases late streams and cancels audio sampling. [Media lifetime tests](test/mediastream-lifetime.mjs) exercise replacement and disposal with controlled resources. [Async lifetime tests](test/async-lifetime.mjs) check overlapping requests, independent retry budgets and streamed text.

The migration is partial. JavaScript still implements substantial parts of several primitives, including dismissable layers, list reconciliation, workers, clipboard and sensors. It also supplies browser and Solid APIs, mutable property descriptors, classes, proxies, async iterators and platform-specific filesystem adapters. Production modules never import upstream implementations. The [notice](NOTICE) records credits and licenses.

Run `node source-mix.mjs --hosts` here to count authored implementation lines and rank the remaining JavaScript files by size. The estimate excludes blank lines, comment lines, generated code, tests, declaration files and standalone RX type declarations. It includes inline types and imports. The RX share measures source size, independently of upstream test coverage.

The filesystem adapter without a native async rename waits for each child move to finish before removing its parent. The installed consumer test also checks that a failed child write leaves the source intact. Upstream starts these moves without awaiting them.

The declarations under `src/contracts` preserve the pinned generic types and overloads used by the platform bindings. Native factories with `instantiates` run inside the consumer's owner. Their `.d.rx` declarations describe the effects of returned controls. Some overloaded factories and component functions remain callable values. The effect metadata for those values is less precise than for native factory declarations.

## Verified coverage at the pin

All 101 Solid 2 packages are registered. The comparison checks the manifest against the pinned package list, including all 110 public entry points and 791 upstream runtime exports. It excludes `fetch` and `resource`, the two Solid 1 packages named in the [upstream migration list](https://github.com/solidjs-community/solid-primitives/blob/4f10ba6d47030f80f18d210e75b74d4557cdd5b6/scripts/utils/unmigrated-packages.ts).

Each implementation passed **3,704 active tests**, comprising 3,338 DOM tests in 187 files and 366 server tests in 86 files. Four additional `makeTauriFileSystem` tests are marked TODO upstream. All 3,708 names and outcomes match. The table counts passing tests only. When the selection includes `floating`, the harness also compares 10,000 deterministic geometry cases against the pinned solver. These additional checks are separate from the upstream counts.

<details>
<summary>Passing tests by package</summary>

| Package | DOM | Server |
| --- | ---: | ---: |
| a11y | 52 | 8 |
| active-element | 9 | 2 |
| analytics | 26 | 11 |
| animation | 53 | 2 |
| async | 15 | 1 |
| audio | 18 | 4 |
| bounds | 3 | 1 |
| broadcast-channel | 8 | 2 |
| clipboard | 17 | 2 |
| connectivity | 11 | 4 |
| context | 31 | 11 |
| controlled-props | 10 | 0 |
| controlled-signal | 39 | 23 |
| cookies | 21 | 6 |
| cursor | 19 | 2 |
| date | 16 | 5 |
| deep | 59 | 0 |
| destructure | 7 | 0 |
| devices | 5 | 4 |
| dismissable | 64 | 3 |
| drag-drop | 78 | 8 |
| event-bus | 18 | 4 |
| event-dispatcher | 1 | 1 |
| event-listener | 20 | 0 |
| event-props | 1 | 1 |
| favicon | 74 | 13 |
| filesystem | 49 | 9 |
| floating | 223 | 5 |
| flux-store | 14 | 0 |
| focus | 95 | 8 |
| form | 133 | 8 |
| fullscreen | 16 | 2 |
| geolocation | 32 | 12 |
| gestures | 31 | 1 |
| graphql | 34 | 3 |
| history | 9 | 1 |
| i18n | 41 | 4 |
| idle | 4 | 1 |
| input-mask | 4 | 0 |
| interaction | 172 | 6 |
| intersection-observer | 33 | 6 |
| jsx-tokenizer | 20 | 3 |
| keyboard | 173 | 8 |
| keyed | 15 | 0 |
| lifecycle | 12 | 2 |
| list | 11 | 2 |
| list-state | 38 | 13 |
| map | 18 | 2 |
| marker | 11 | 0 |
| masonry | 5 | 3 |
| match | 8 | 0 |
| media | 11 | 2 |
| mediastream | 7 | 4 |
| memo | 35 | 0 |
| mouse | 5 | 4 |
| mutable | 27 | 1 |
| mutation-observer | 20 | 2 |
| notification | 31 | 4 |
| orientation | 10 | 3 |
| page-utilities | 5 | 3 |
| pagination | 37 | 8 |
| permission | 2 | 1 |
| platform | 0 | 1 |
| pointer | 3 | 4 |
| post-message | 24 | 1 |
| presence | 68 | 3 |
| promise | 31 | 4 |
| props | 36 | 5 |
| queue | 61 | 4 |
| raf | 17 | 6 |
| range | 22 | 3 |
| refs | 4 | 2 |
| resize-observer | 25 | 5 |
| rootless | 17 | 0 |
| scheduled | 60 | 7 |
| script-loader | 7 | 1 |
| scroll | 21 | 5 |
| selection | 6 | 1 |
| sensors | 37 | 5 |
| set | 24 | 2 |
| share | 4 | 2 |
| signal-builders | 112 | 0 |
| sortable | 27 | 1 |
| spring | 23 | 2 |
| sse | 89 | 3 |
| state-machine | 7 | 1 |
| static-store | 4 | 3 |
| storage | 60 | 0 |
| styles | 7 | 6 |
| timer | 71 | 4 |
| transition-group | 17 | 4 |
| trigger | 5 | 2 |
| tween | 4 | 2 |
| upload | 47 | 0 |
| url | 29 | 7 |
| utils | 132 | 2 |
| vibrate | 28 | 3 |
| video | 56 | 8 |
| virtual | 43 | 3 |
| websocket | 21 | 0 |
| workers | 23 | 5 |

</details>

The installed consumer bundles all entry points for Node and the browser and type-checks all published declarations. It checks the analytics relay payloads and combines queue updates, drag-and-drop ordering, form changes and floating placements during hydration and fresh rendering.

Test discovery follows the pinned repository's `configs/vitest.config.ts` patterns for `*.test.ts` and `*.test.tsx`. The disabled `memo/test/cachedDerivation.test.disabled.ts` file references an API absent from the pinned source and falls outside both patterns.

The installed consumer checks Blink detection in Chromium, a reactive navigation blocker, live script content and disposal, and intermediate and final tween values. It awaits a simulated fullscreen request, checks the options and observes entry and exit. This does not exercise browser permission prompts, native fullscreen UI or detection on other engines.

The browser-only effects in these ports use Solid's `transparent` option to preserve sibling hydration IDs. Page visibility also reserves the matching `onSettled` slot during SSR. The installed consumer checks that hydration reuses the first button and reports no key mismatches.

The installed consumer combines props, records pointer events, advances an idle timer through prompt and idle states, resumes on activity, awaits a timeout in an action and aggregates successive scores. The server tests also check split UTF-8 characters, escaped quotes in partial JSON and stream lock release on early exit.

`createEventProps` follows the upstream `HTMLElementEventMap`. In the tested DOM types, `click` supplies a `PointerEvent`, while Solid's `onClick` accepts a broader `MouseEvent`. Strict checking rejects binding `pair[1].onclick` directly to `onClick`. The [consumer](test/demo.rx) pairs `pointerdown` with `onPointerDown`.

The installed consumer increments a reactive map, keeps a two-event stack and debounces a lazy memo. It checks fresh rendering and hydration. To preserve sibling hydration keys, `createLazyMemo` uses Solid's lazy memo on the server as well as the client. The upstream implementation uses a plain closure on the server. A seed gives lazy and writable memo callbacks a defined previous value. Without a seed, the first previous value can be undefined. A cache with a bound key takes no arguments. An unbound cache requires a key.

The pinned rootless suite has no separate server file. The installed RX smoke test also calls a branch with two explicit owners, converts a pulse frequency to a pattern and sums the two durations during SSR, hydration and client rendering. The browser API suites use simulated events and mocks. They do not verify physical vibration, actual device rotation or browser permission prompts.

### Variadic calls

Pass owners separately to `createBranch`, `createSubRoot` and `createDisposable`. Omitting owners uses the current owner. The port also accepts rest arguments for `utils/accessWith`, `raf/createCallbacksSet`, `sortable/combine`, both storage multiplexers, the variadic signal builders, and immutable `remove`, `sortBy` and `split`.

The immutable helpers shared with signal builders now take variadic arguments directly. For example, `add(...items)` forwards a list of numbers and `get(record, "item", "count")` selects a nested field. The following example uses a fixed argument followed by a spread.

```rx
import { push } from "@rx-ports/solid-primitives/utils/immutable"

export default component Demo() {
  items = [1, 2]
  <p>{push([0], ...items).join("/")}</p>
}
```

A spread may fill the rest parameter of a named native function. Pass any fixed arguments first. For example, `update(tree, "nested", "count", n => n + 1)` and `update(tree, ["nested", "count"], n => n + 1)` copy the same path.
