# Hydration re-asks traced, void callbacks by name (2026-12-13, eighth round)

Follows [INTEGRATION-2026-12-13.md](INTEGRATION-2026-12-13.md) (its gaps 3 and 4). Uncommitted, in the shared checkout,
on top of the earlier uncommitted work, all kept. Nothing staged, committed, pushed or published; no upstream checkout,
benchmark baseline or scorecard changed. `ports/tanstack-solid-query` (another agent's) was not read, built or run.

| Area | Result |
|---|---|
| 1. "Questions asked again while hydrating" | traced: Solid's intended dependency trace, no request starts; the probe counted calls. Ratchet replaced by a positive request count (3 independent questions, one over real `fetch`) and a control |
| 2. Declared `() => void` callbacks by name | EF-7c, both emitters + the three runtimes: a name (bound closure, action, received callback) in a declared-void position goes as its void twin, one per function |

## 1. The hydration "re-ask"

**Trace.** While hydrating, Solid's `readSerializedOrCompute` (solid-js `dist/solid.js`, used by `createMemo`, the store
questions through `wrapStoreFn`, and `hybrid` sources) finds the server's serialized answer for the node and returns it,
but first runs the compute once under `subFetch` to learn its inputs: `window.fetch` answers a `MockPromise`, the global
`Promise` *is* `MockPromise` (its constructor never runs the executor), and the traced result is discarded except for an
async-iterable takeover check. The integration app's `api.js` pushed to `__calls` on entry, before `new Promise(…)`.

**Evidence** (instrumented copy, recorded per call whether `new Promise` ran its executor, and each executor run):

| | calls | requests started |
|---|---|---|
| development / production, hydrated | `trace:list:open`, `trace:issue:1` | none |
| development / production, fresh | `real:list:open`, `real:issue:1` | `list:open`, `issue:1` |

So the finding was a harness measurement (entries, not requests) of intended Solid behaviour; serialization was complete
(both answers used, DOM adopted). No runtime or compiler change.

**Why RX does not skip the call during the trace.** It could (the runtime already detects the trace for its own flights),
but a declared `pure fn` may read reactive state inside JS (a library signal, an auth token); skipping the call would drop
those dependencies, so the question would not re-ask after hydration when they change. Arguments are evaluated in `.rx`,
but JS-internal reads are invisible to the declaration. Not done: unsound without a declaration word that promises no
reads.

**Test (replaces the ratchet).** `ports/integration`:
- `api.js` records `__requests` when a request starts (the executor runs, as a transport's send) besides `__calls`;
  a third question `count = await countIssues(filter)` goes over real `fetch` (a `data:` URL); the page counts real
  fetches by wrapping `window.fetch` (Solid's mock replaces the wrapper only while tracing).
- Probes, each build: hydrated mount starts **no** request and **no** fetch; a fresh mount starts exactly
  `list:open`, `issue:1` and fetch `count:open`; a late write starts exactly `list:closed` + fetch `count:closed`; the
  rename starts exactly `save:3,list:all,issue:3` (the save, then each `refresh` once).
- Control: the same app with a data layer that captured the native `Promise` at load (out of reach of the mock) — the
  hydrated mounts show `list:open`, `issue:1` started, in both builds, and fresh mounts stay clean. So the count sees
  real duplicate requests, and documents the remaining exposure: a JS data layer that sends outside `fetch`/global
  `Promise` (XHR, WebSocket, a captured Promise, a synchronous side effect) does that work again during Solid's trace.
- The key-shift control and everything else unchanged.

## 2. EF-7c: void callbacks handed by name

**What reaches a declared-void position.** `.rx` fns are pure (`IO_IN_FN` refuses forwarding a callback to an IO host
or calling an action inside one), and a component-level closure that calls an action is refused
(`ACTION_CALLED_IN_OWNED_SCOPE`). So beyond literals, the names that reach a host are a handler's bound closure
(`let later = () => bump()`), an action (`afterSettle(bump)`), or a callback/JS function received as a value; cross-package
and generic positions use the same `.d.rx` parameter types (`void_params`).

**Fix.** At a call to a declared JS fn, an argument in a position typed as a callback answering exactly `void` that is not
a literal closure (EF-7b) nor a literal is emitted `__rt.voided(arg)`. The runtime twin
(`rt.ts`, `rt-web.ts`, `rt-server.ts`):
- non-functions pass through (`undefined`, `null` for optional callbacks);
- `function (...a) { f.apply(this, a) }`: `this` and every argument passed, answers `undefined`;
- one twin per function (a `WeakMap`), so a host that registers and unregisters the same name in void positions sees the
  same twin; the function's own identity is not the twin's (see limits).
Positions typed otherwise (`() => Promise<void>`, `() => VoidFunction`, `(x) => T`) keep the value as written. A spread
before the position stops it (positions no longer line up). Crate `emit.rs` (`void_args`, wrapped in `expr`), ref
`compile/emit.ts` (`voidArgs`).

**Evidence.**
- `compiler/tests/cli.rs` `a_closure_for_a_declared_void_callback_discards_its_value` (+7 shapes: `afterSettle(later)`,
  `afterSettle(bump)`, `named(bump)`, `generic(later, 1)` twinned; `keepsPromise(bump)`, `keepsPromise(later)`, and the
  binding `let v$later = () => v$bump()` as written).
- `ref/units.ts` same shapes; `void_twin_keeps_identity_this_and_arguments` (same twin across calls and apps, `this` and
  arguments passed, `undefined` answered, non-functions through).
- Browser (`ports/integration/test.mjs`, both builds, hydrated and fresh, remount): `afterSettle(later)`,
  `afterSettle(bump)`, `listen(bump)`, `listen(later)`, `unlisten(bump)` — no report, both actions run (`1 2`), and
  `unlisten(bump)` removes what `listen(bump)` added (one listener left: `later`). Control: `keepPromise(bump)` declared
  `() => Promise<void>` and forwarded to onSettled is reported `SETTLED_CLEANUP_UNOWNED` in development, hydrated and
  fresh — the hazard the twin removes for void positions, kept where the declaration asks for the value.

**Limits.**
- A host that registers in a void position and unregisters in a position typed otherwise (`any`, `Function`) gets the
  twin and the function: they differ. The checker does not see such pairs.
- A host that compares the callback with the function obtained another way (identity against `bump` itself) sees the twin.
- A closure reaching a host inside an object (`{ onDone: () => bump() }` to an options parameter) is not covered: the
  option's declared type is not consulted by the emitter.

## Checks

All ran after the last source change. Rebuilt: crate (`cargo build --release`), Node binding (`npm run build`), wasm
(`cargo build --lib --release --target wasm32-unknown-unknown`), runtime (`runtime/ npm run build`), then
`node ports/setup.mjs` (the ports' runtime copy).

| Check | Result |
|---|---|
| `compiler` `cargo test --release` | exit 0 (incl. the extended cli test) |
| `compiler` `npm test` (test/node.mjs) | exit 0 |
| `compiler` `node test/vite.mjs` | 28 pass, 0 fail (vite 8.1.5, plugin 3.0.1) |
| `ref` `npm test` (scenarios + units, incl. the two EF-7 units) | exit 0 |
| `ref` `npm run typecheck` | exit 0 |
| `ref` `npm run oracle` / `compiled` / `ssr` | 231 / 231 / 231 pass, 0 fail (5 recorded divergences, unchanged) |
| `ref` `crate.ts` / `--lower` / `--project` | 1103/1103 agree; 335/335 lowered alike (1242 maps); 427/427 projections |
| `runtime` `npm test` | exit 0 |
| `tooling/rx-language-server` `npm test` | exit 0 |
| `node ports/integration/test.mjs` | 13/13 (app with request counts, request control, key-shift control ×2, void literal, void by name, void control) |

Not run: `compiler/test/vite-hosts.mjs` / `vite-watch.mjs` (need a built `@solidjs/vite-plugin` checkout;
`../solid-toolchain/packages/vite-plugin` has no `dist`), the kobalte and solid-primitives runners (their sources did not
change; the integration app consumes both on the refreshed runtime copy), bench.

## Remaining

1. JS data layers that do work outside `fetch` / the global `Promise` repeat it during Solid's hydration trace (the
   request control shows it). A sound skip needs a declaration word promising the JS reads no reactive state.
2. Void twins: unregister positions typed non-void, identity checks against the function itself, callbacks inside
   option objects (above).
3. Unchanged from round 7: Vite path for the integration app, URL routing, platform flags decision.
