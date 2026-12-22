# ReactiveScript interoperability audit

## Current verification results

**2026-12-20. Solid 2.0.6.** The 44 recorded probes were rerun. The analytics
host now exports `collect` and `flag` in place of `repeat`. The additional
observer and timer declarations leave 506 Solid Primitives and 307 UI SDK
rows without runtime evidence. Static checks leave 428 and 128 open.
The declaration audit found no type mismatches.

**2026-12-14. Media playback.** Chromium now checks audio and video mounts, media settings,
and listeners under separate owners. Before the fix, disposing one owner silenced another
that used the same callback on the same element. Each registration now owns its listener.
The inventory then had 502 Solid Primitives and 307 UI SDK rows without runtime evidence.
Static checks leave 427 and 128 open respectively.

**2026-12-14. Floating auto-update.** The setup operation now takes the two elements, a later
update handler and options directly. Chromium exercises scroll and resize, double disposal,
and events after disposal with a frame loop and a resize observer active. Removing cleanup
from a scratch host failed the probe on the first event after disposal. At that point the inventory
had 506 Solid Primitives and 307 UI SDK rows without runtime evidence. Static checks leave
431 and 128 open respectively. No declaration type mismatches were found.

**2026-12-13, fourth round: Node is not a browser.** rx-verify's instantiation check (MO-10a) no longer credits a
host that took its no-browser path. While the module loads and while the calls run, every DOM global that Node
lacks (the `declare var`/`declare function` names of TypeScript's `lib.dom.d.ts`) and every member Node's
`navigator` lacks is a recording getter. A lookup from the host's own code (not Solid's, not the tool's) makes the
row `unverified` ("its browser path did not run"); a leak still fails. Negative controls in
`tooling/rx-language-server/test/verify.js`: `typeof window`, `globalThis.ResizeObserver`, `"vibrate" in navigator`,
a `requestAnimationFrame` fallback, and a guard evaluated at import. All 40 records were re-recorded through real
runs. 52 rows lost their credit: the 48 ui-sdk core controllers, `uniqueId`, `childCount` and `sheetTarget` (ui-sdk's
`isBrowser = typeof window !== "undefined"` is read as `@ui-sdk/core` loads and gates DOM code in 29 files), and
`utils-platform.generator` (its module reads `typeof window` at load). The environment-host fixes of this round
removed or reworded 7 declarations (see
[HYDRATION-2026-12-13.md](../../eval/results/pre-application-2026-12-12/followup/HYDRATION-2026-12-13.md)).
Open rows: 511 → 558 (lifecycle 329 → 382, purity 163 → 157, binding 19). Without runtime evidence: 508 + 307.

**2026-12-13, third round: browser hosts.** Hosts that only a real browser can drive now have opt-in Chromium probes.
`rx-verify-browser` (`tooling/rx-language-server/bin/verify-browser.js`) reads a `lib.browser.mjs` beside the
declaration and writes `lib.browser.verified.json`, which has its own inputs, so the 40 Node records keep their
hashes. Before any page script runs, it counts every listener (on `MediaQueryList` too), timer, frame and observer.
The probe only stimulates; the runner decides what passes:

- a `handler` called during its call or inside a computation is a mismatch;
- so is anything left running after cleanup, or a callback delivered during `late` events, which are replayed through
  real colour-scheme emulation and trusted key presses;
- a position the exercise never reached stays unverified;
- a run without Chromium records nothing and exits 2.

[`browser.mjs`](browser.mjs) lists the reviewed names, and `test.mjs` replays them.

The 13 newly verified rows:

| Host | Rows |
|---|---|
| favicon | `schemeReader`, `listenScheme`, `schemeController`, `bind`, `draw`, `paint`, `begin` |
| keyboard | `eventStream`, `keyStream`, `intercept`, `ordered`, `registry`, `bindMany` |

The favicon probe found that `begin` called its `handler play` during the call. Autoplay now starts from a microtask
that the owner's cleanup cancels, and the player refuses `play` after `dispose`. Open rows went from 524 to 511
(329 lifecycle, 163 purity, 19 binding). The details, the 19 environment-sensitive rows and the next priorities are in
[the round's report](../../eval/results/pre-application-2026-12-12/followup/BROWSER-2026-12-13.md).

**2026-12-13, second round.** rx-verify gained two checks, and the static analyser covers more of the code:

- **Instantiation (09 MO-10a).** A row that says `instantiates`, takes no callbacks, `ref` or `signal` parameters, and
  returns no cleanup function or promise, is called twice under a Solid owner. It is a mismatch if the calls add a
  global, or leave a timer, frame or event listener running after the owner is disposed. The check runs on the probe's
  arguments, or with no arguments when none are required. Its text says what is not covered: the answer's methods are
  not run. A generated recipe `{ "instantiates": true }` does the same for rows that rx-lifecycle drafts.
- **Handlers (09 MO-10g).** A `handler` callback called synchronously during the call (or during the mount) is a
  mismatch. This found four false declarations in the ports' bridges, now fixed: `initialize` (analytics) and
  `watchOptions`, `observePreference` (ui-sdk host) deliver their first report by microtask, cancelled by the stopper
  or the owner's cleanup. `repeat` (analytics) calls `run` during the call, so its declaration no longer says `handler`.
  [`lifetime.mjs`](lifetime.mjs) checks the new delivery order.
- **Static purity and binding.** Arrow and function values whose own body is pure, captured bindings of the enclosing
  function, `Array.from({ length: n }, mapper)`, the realm constants `Infinity`, `NaN` and `undefined` (only when the
  module does not bind the name), exports that alias a global function proven exact on the declared parameters, and
  constant exports.

The runner change made every record stale, so all 40 records were re-recorded on an APFS clone. Six records are new
(location, raf, set and utils platforms, the ui-sdk popup host and core with its 48 `make*` controllers). Every earlier
row kept its status.

| Port | Runtime evidence | Static binding | Static purity | Still open |
|---|---:|---:|---:|---:|
| Solid Primitives | 66 | 32 | 41 | 450 |
| UI SDK | 62 | 181 | 1 | 74 |
| Total | 128 | 213 | 42 | 524 |

With static checks, 342 lifecycle, 163 purity and 19 binding rows remain open (from 401, 167 and 24). Runtime-only
verification leaves 779 of 907 rows open. Why each remaining row is open is in
[the round's report](../../eval/results/pre-application-2026-12-12/followup/SAFETY-2026-12-13.md#3-open-js-declarations).

## Previous verification rounds

**Presence probes, 2026-12-13.** The [presence probe](../solid-primitives/src/presence-platform.probe.mjs) checks stale
completion callbacks, independent cancellation of scheduled frames, and an animation
that rejects while its replacement is still running. The verifier also confirmed
the exported binding for `infinite`. These four observations bring the runtime
total to 69 across 34 records. The `stage` and `milliseconds` rows remain open.

| Port | Runtime evidence | Static binding | Static purity | Still open |
|---|---:|---:|---:|---:|
| Solid Primitives | 58 | 27 | 37 | 467 |
| UI SDK | 11 | 181 | 1 | 125 |
| Total | 69 | 208 | 38 | 592 |

With static checks, 401 lifecycle, 167 purity and 24 binding rows remain open.
Runtime-only verification leaves 838 of 907 rows open.

The Solid 2.0.5 upgrade was checked with all 33 verification runs and
`node ports/audit/test.mjs`. Only the evidence inputs changed. Every
verified export retained its status.

**Re-recorded 2026-12-13.** rx-verify now also checks callback retention (03 O-4a, `keeps`): after a probe's call,
its owner is disposed, garbage is collected, and a callback the library still holds is a mismatch unless the row
declares `keeps`. The runner change made every record stale (`runner changed`), so all 33 records were re-recorded
(8 with `--record`, 25 with `--generated --record`) on a clone of the checkout. Every row kept its status, and only
the runner hash changed. The 15 callbacks the probes pass directly (on 7 hosts: active-element, analytics, devices,
handler, idle, tween and the UI SDK hooks) are all collected once their owner is gone, so no row lacks a `keeps`.
`node ports/audit/test.mjs` passes on the clone with the new records. The totals below are unchanged: retention
evidence strengthens rows that already had runtime evidence and does not close new rows.

**Re-recorded again 2026-12-13 (argument writes).** rx-verify now watches what a call writes into its arguments. A
`pure` row whose probe calls write into a plain object or array they are given is a mismatch ("declared pure, but it
writes into what it is given"), and so is a write into a parameter not declared `draft`. Only plain objects and arrays
are watched (a deep proxy over them); class instances, frozen or non-configurable properties are not, so this refutes
a false word and never proves one. The runner change made the 33 records stale again; they were re-recorded in place
(`--generated --record` where a `.probe.json` exists, `--record` otherwise). Every row kept its status: 33 runner
hashes changed, and the two hooks-host rows `initialApple` and `isApple` changed only their "not contradicted" text,
which now says the answers were alike *and nothing was written into the arguments*. Only two port rows reach the
argument check today; neither writes. The totals below are unchanged. `node ports/audit/test.mjs` (without its
`rxc build --lib` step, which rewrites the ports' `dist`) passes with the new records.

**Static intrinsics 2026-12-13.** The static checker now proves some exports that are the realm's own functions, such
as `export const { floor, round } = Math`, `export const width = x => Number.parseInt(x, 10)` and
`export const array = Array.isArray`. These functions have exactly specified answers, and the proof holds only on the
declared primitive parameter types and only where the module does not bind or write `Math`, `Number` or `Array`. The
result is 29 more purity proofs in Solid Primitives (8 → 37). No row became a mismatch, and the runtime records are
untouched: static evidence is outside the runner hash. Functions whose results are implementation-approximated
(`Math.sin`, `cos`, `atan`, `atan2`) stay open, because the server and the browser may round them differently. So do
getters, `Object.keys` and similar reads of objects, and `Array.from` with a callback.

| Port | Runtime evidence | Static binding | Static purity | Still open |
|---|---:|---:|---:|---:|
| Solid Primitives | 54 | 27 | 37 | 471 |
| UI SDK | 11 | 181 | 1 | 125 |
| Total | 65 | 208 | 38 | 596 |

The 596 open rows are 404 lifecycle, 167 purity and 25 binding rows; the 625 before were 404, 196 and 25.
Runtime-only strict checking still leaves 842 of 907 rows open. Lifecycle rows (ownership, scheduling, callback
placement, cleanup) need runtime evidence, and none was added in this round.

Before the static intrinsics: the compiler identified additional callback obligations in 74 declarations.
The analytics probe now mounts the provider and checks the value seen by its
child. The idle timer probe exercises all three rule methods. The audit
requires those four observations. Static analysis also established purity
for the permission descriptor helper.

| Port | Runtime evidence | Static binding | Static purity | Still open |
|---|---:|---:|---:|---:|
| Solid Primitives | 54 | 27 | 8 | 500 |
| UI SDK | 11 | 181 | 1 | 125 |
| Total | 65 | 208 | 9 | 625 |

Runtime-only strict checking leaves 842 of 907 rows open. With static checks
enabled, the [inventory](static.md) has 404 open lifecycle rows, 196 open
purity rows and 25 open binding rows. No rows use explicit trust.

## Phase 10 results

[Device enumeration](../solid-primitives/src/devices.rx) and [media capture](../solid-primitives/src/mediastream.rx) now manage reactive state in RX. Controlled browser probes check six host declarations, including callback placement, late permission results, replacement and cleanup. The [compiled tests](../solid-primitives/test/mediastream-lifetime.mjs) also exercise the public API.

| Port | Runtime evidence | Static binding | Static purity | Still open |
|---|---:|---:|---:|---:|
| Solid Primitives | 54 | 27 | 7 | 501 |
| UI SDK | 11 | 181 | 1 | 125 |
| Total | 65 | 208 | 8 | 626 |

Of 907 declarations, 842 remain open in runtime-only strict mode. Static analysis additionally establishes 179 UI SDK re-exports by resolving the same named export in the installed ES module from both the declaration and the bridge. This proves binding identity only. Loading, type compatibility and behavior need separate checks.

With static checks enabled, the [inventory](static.md) has 387 lifecycle, 214 purity and 25 binding rows open. No rows use explicit trust. Run `node ports/audit/test.mjs` to rebuild both ports and repeat the checks. Earlier results below describe their respective revisions.

## Phase 9 results

The [generated suite](generated.mjs) checks 36 declarations across 25 hosts. Nine new [asynchronous probes](../../tooling/rx-language-server/README.md#asynchronous-probes) cover promise settlement, races, disposal, cancellation, queue slot release, upload callbacks and ordered batch results.

The [compiled upload tests](../solid-primitives/test/upload-lifetime.mjs) reproduced progress and success writes after disposal when a sender ignored cancellation. [The RX uploader](../solid-primitives/src/upload.rx) now invalidates a batch before aborting it on replacement, removal, clearing or disposal. An old promise can still settle for its caller. The uploader ignores stale writes. The XHR adapter releases its signal listener after settlement and rejects pre-aborted requests without opening a transport.

[UI SDK lifetime tests](lifetime.mjs) exercise the actual Core async-options loader through reload, rejection and disposal. They check that late results cannot overwrite newer state. These scenarios strengthen existing coverage without adding new UI SDK rows.

| Port | Runtime evidence | Static binding | Static purity | Still open |
|---|---:|---:|---:|---:|
| Solid Primitives | 48 | 27 | 7 | 507 |
| UI SDK | 11 | 2 | 1 | 304 |
| Total | 59 | 29 | 8 | 811 |

Of 907 declarations, 848 remain open in runtime-only strict mode. With static checks enabled, the [inventory](static.md) has 393 lifecycle, 214 purity and 204 binding rows open. No declarations are trusted. Run `node ports/audit/test.mjs` to rebuild the ports and replay the checks.

## Phase 8 results

The [generated suite](generated.mjs) now checks 27 registrations and computations across 20 hosts. The 15 additional rows cover five reactive effects and accessors, four subscriptions, three observer factories, two media query listeners and a timer. The UI SDK fixtures drive real Core [toggle](../ui-sdk/src/host.source.mjs) and [token input](../ui-sdk/src/list-host.source.mjs) instances. Token input covers the empty portal list. Observer delivery uses a controlled browser API double.

The [animation probe](../solid-primitives/src/animation-platform.source.mjs) caught a retained listener after completion. The host now removes both listeners on completion or cancellation, including disposal before the first event.

| Port | Runtime evidence | Static binding | Static purity | Still open |
|---|---:|---:|---:|---:|
| Solid Primitives | 39 | 27 | 7 | 516 |
| UI SDK | 11 | 2 | 1 | 304 |
| Total | 50 | 29 | 8 | 820 |

Runtime-only strict mode leaves 857 of 907 declarations open. With static checks enabled, the [inventory](static.md) has 402 lifecycle, 214 purity and 204 binding rows open. No declarations are trusted. Run `node ports/audit/test.mjs` to recheck both modes and replay the generated and manual probes. See [fixture documentation](../../tooling/rx-language-server/README.md#generated-lifecycle-probes) for supported shapes.

## Phase 7 results

The [generated probe suite](generated.mjs) covers 12 more declarations across nine Solid Primitives hosts. Nine registrations use scripted events and three use a deterministic clock. Each probe exercises delivery outside tracking, immediate cancellation and cleanup after delivery. Event and Focus also run separate Solid owner disposal tests. The fixtures exercise specific inputs and do not establish browser compatibility or callback payload correctness.

| Port | Runtime evidence | Static binding | Static purity | Still open |
|---|---:|---:|---:|---:|
| Solid Primitives | 26 | 27 | 7 | 529 |
| UI SDK | 9 | 2 | 1 | 306 |
| Total | 35 | 29 | 8 | 835 |

Of 907 declarations, 872 still need runtime evidence under strict mode. With static checks enabled, the [remaining inventory](static.md) contains 417 lifecycle, 214 purity and 204 binding rows. No declarations were marked trusted. UI SDK subscriptions require application objects that these recipes cannot construct.

Run `node ports/audit/test.mjs` to rebuild both ports and rerun the reviewed probes. The audit compares the exact export names with runtime records and live results. See [generating fixtures](../../tooling/rx-language-server/README.md#generated-lifecycle-probes) before updating a record.

## Phase 6 results

The [row inventory](static.md) accounts for all 887 previously unverified declarations. The JS export check caught three obsolete Drag and Drop names that were present in both declaration files. Removing those names leaves 907 current rows across the two ports.

| Port | Runtime evidence | Static binding | Static purity | Still open |
|---|---:|---:|---:|---:|
| Solid Primitives | 14 | 27 | 7 | 541 |
| UI SDK | 9 | 2 | 1 | 306 |
| Total | 23 | 29 | 8 | 847 |

The original strict check still requires runtime records and reports 884 open rows. The additional check uses `rx-tsc --rx-static` and compares the exact outstanding declaration locations with the read-only audit. There are 429 open lifecycle rows, 214 open purity rows and 204 open binding rows. No rows were marked trusted. The 29 binding proofs establish only that the declared functions exist.

Run `node ports/audit/static.mjs` to compare the current inventory with the reviewed one. After reviewing a change, run `node ports/audit/static.mjs --write` and inspect the diff. The full audit runs both strict modes, the inventory check, type checks, host probes and lifetime tests.

## Phase 5 results

[Tween](../solid-primitives/src/tween.rx) now uses `effect changes` to observe its target. RX releases the previous frame request before starting another and at disposal. The [host](../solid-primitives/src/tween-platform.js) only schedules and cancels frames and passes through the output accessor. The [probe](../solid-primitives/src/tween-platform.probe.mjs) checks cancellation even when a stale frame callback is delivered.

There are now 14 verified Solid Primitives rows and 9 verified UI SDK rows. The new frame and accessor declarations replace one animation declaration. The remaining unverified counts are unchanged at 578 and 309. The six probes exercise 11 handler positions and one pure read. The target is tracked directly in RX.

## Phase 4 results

| Port | JS helpers | Host declarations | Type diagnostics | Verified rows | Still unverified |
|---|---:|---:|---:|---:|---:|
| Solid Primitives | 115 | 110 | 0 | 13 | 578 |
| UI SDK | 11 | 11 | 0 | 9 | 309 |
| Total | 126 | 121 | 0 | 22 | 887 |

[Match](../solid-primitives/src/match.rx) now uses RX equations for the discriminant and selected case. Its JS helper and declaration are gone. [Idle](../solid-primitives/src/idle.rx) derives both visible flags from one RX phase. The host retains a synchronous phase for commands issued before the next flush. [Tween](../solid-primitives/src/tween.rx) owns the current value, easing and final sample. Its host defers the first effect, cancels pending frames and returns the original target accessor on the server.

[Transition tests](../solid-primitives/test/transitions.mjs) cover same-tag updates, lazy fallback, activity while prompted, reset, interrupted frames and disposal. The [idle](../solid-primitives/src/idle-platform.probe.mjs) and [tween](../solid-primitives/src/tween-platform.probe.mjs) probes cover two newly verified declarations. The six probe modules exercise 11 handler positions, one tracked target and one pure read. No rows were marked trusted.

The audit checks exact covered export names alongside per-file counts. A successful run still leaves 887 rows without runtime evidence. Version 5 records reject callback delivery followed by a failed mount or probe assertion. The six port records have been regenerated.

## Phase 3 results

The [paired export](cases/names.rx) and [overload list](cases/signature.rx) now compile for both targets. The audit rejects duplicate types, duplicate bodies, mixed visibility and incompatible implementations. The [installed consumer](../../compiler/test/packages.mjs) checks an aliased barrel, overload selection and invalid calls against packaged declarations.

[Solid Primitives type tests](../solid-primitives/test/types.ts) cover both update APIs, memo seeds, cache keys, element sizes and a shared type and value import. The upstream adapters pass variadic updates straight through. The original Phase 1 observations below are historical.

Phase 2 fixes the named-action issue and the host declaration mismatches identified in Phase 1. [The helper inventory](inventory.md) retains the original review decisions and shows current counts.

## Phase 2 results

| Port | JS helpers | Host declarations | Type diagnostics before → after | Verified rows | Still unverified |
|---|---:|---:|---:|---:|---:|
| Solid Primitives | 116 | 111 | 248 → 0 | 11 | 581 |
| UI SDK | 11 | 11 | 10 → 0 | 9 | 309 |
| Total | 127 | 122 | 258 → 0 | 20 | 890 |

Two additional rows distinguish owner-scoped focus registration from manual attachment and disposable roots from roots that return a value. Five JS-only helpers have no sibling declaration. The earlier scan covered 908 rows. The Phase 2 scan covered 910.

### Callback and ownership checks

[The tracked case](cases/typed.rx), [opaque Function](cases/indirect.rx) and [generic evaluate](cases/callback.rx) now fail with ACTION_CALLED_IN_OWNED_SCOPE on both targets. [Deferred handlers](cases/later.rx) remain valid. See [MO-10g](../../spec/09-modules.md), [scenario coverage](../../scenarios/S-module-12.md) and [the installed package test](../../compiler/test/packages.mjs). The mutation example explicitly marks mutationFn as a handler because the library invokes it on a later mutation.

The checker uses explicit callback shapes. Opaque type aliases and unconstrained type parameters do not establish when a library invokes a value. Declare callback positions explicitly when they carry reactive obligations. A generic declaration that only stores a value should avoid claiming to call it.

### Type compatibility and verification

The audit builds both packages first. The TypeScript rootDirs setting joins source host declarations with emitted sibling RX types to resolve relative .js imports. This also exposes errors the source-only scan missed. Type compatibility is checked in both modes. The TypeScript module supplies full call signatures. Structural command fields in .d.rx may use `(...args: never[]) => void` to describe an effect without restating the host's parameter list. Consumer tests independently check calls and command restrictions.

The Phase 2 runtime probes covered nine callback positions across focus, analytics, handler continuations and UI SDK subscriptions. The verifier rejects a failed probe assertion even after callback delivery. [Lifetime tests](lifetime.mjs) exercise owner disposal, subscription cleanup and cancellation before the confirmation microtask.

At the end of Phase 2, strict mode reported **890 unverified rows**. No rows were marked trusted. A successful audit means the mismatch count is zero and the per-file unverified counts match the recorded baseline. It does not establish runtime correctness of those rows. The runner rejects new trusted rows and missing declarations. Use --details to review individual diagnostics. Counts alone cannot detect one missing row replacing another.

## Reproduction

Install the port dependencies following the [UI SDK](../ui-sdk/README.md) and [Solid Primitives](../solid-primitives/README.md) guides. Build the native compiler and Node binding. Use RXC to select the same compiler for the language server if its WebAssembly build is stale.

```sh
(cd compiler && cargo build --release && npm run build)
RXC="$PWD/compiler/target/release/rxc" node ports/audit/test.mjs
```

The combined command rebuilds both ports, checks DOM and SSR diagnostics, runs both declaration scans, reruns the probes and checks lifetimes. It does not overwrite verification records. To inspect or refresh individual results after reviewing a host or probe change, run

```sh
node ports/audit/rows.mjs --details
node --conditions=browser tooling/rx-language-server/bin/verify.js --record ports/solid-primitives/src/handler.d.rx
```

## Phase 1 findings at the time of review

The following notes describe the initial state before the fixes above. The Match host was removed in Phase 4.

## Scope and decisions

[Per-file decisions, source links and declaration counts](inventory.md) cover all production JS under both src directories, including nested and JS-only support files. I classified files by primary responsibility and traced representative calls across RX, JS and declarations. These are file-level recommendations, not proof of every code path. Generated output, tests, upstream dependencies, build tools, Kobalte and Solid 1 packages are outside the review.

| Recommendation | Solid Primitives | UI SDK | Total |
|---|---:|---:|---:|
| Keep platform integration | 17 | 1 | 18 |
| Keep algorithms or forwarding | 8 | 2 | 10 |
| Keep Solid runtime mechanics | 29 | 3 | 32 |
| Test an RX extraction | 3 | 0 | 3 |
| Separate responsibilities after timing tests | 55 | 5 | 60 |
| Review callback boundary first | 4 | 0 | 4 |
| **Total** | **116** | **11** | **127** |

The 60 mixed files each contain some logic worth isolating. They do not imply 60 compiler limitations. Keep framework-independent Core, keyed ownership, proxies, dynamic factories and platform calls in their current language unless a concrete defect warrants a change.

## 1. Named actions in reactive computations · highest priority

[Direct call](cases/write.rx) fails with ACTION_CALLED_IN_OWNED_SCOPE. [Inline write](cases/inline.rx) fails with REACTIVE_WRITE_IN_OWNED_SCOPE. Yet [the same tracked parameter receiving a named action](cases/typed.rx) passes the DOM and SSR checkers and ordinary rx-tsc. The JS implementation calls its argument synchronously.

```rx
import { invoke } from "./typed.js"
export component Counter() {
  source count := 0
  next = invoke(bump)
  action bump() { count := count + 1 }
  <span>{next}</span>
}
```

The [declaration](cases/typed.d.rx) specifies a tracked callback. The [opaque Function variant](cases/indirect.rx) passes too. Strict verification flags missing evidence for both declarations, which is independent of the action flowing into them. The [real evaluate helper](cases/callback.rx) reproduces compiler acceptance, although its own declaration also fails the separate TypeScript check. No runtime write or failure in a shipped component is established by these compile-only cases.

**Proposed rule.** Carry the action effect through named references and aliases. In reactive scope reject it in tracked or synchronously invoked pure callback positions. For opaque callable parameters require an explicit safe contract before allowing writes. Preserve [deferred handler registration](cases/later.rx) and passing a function as inert data. Extend the [MO-10g and MO-10j rules](../../spec/09-modules.md) consistently in the reference checker, Rust checker and imported signatures. Add alias, record and installed-package cases when implementing the fix. Do not silence this by marking a synchronous callback as a handler.

**Inspect first.** [evaluate](../solid-primitives/src/instantiate.js) and [utils.invoke](../solid-primitives/src/utils-platform.js) immediately call function arguments. [handler](../solid-primitives/src/handler.js) returns a callback unchanged. [Analytics setup](../solid-primitives/src/analytics.rx#L83) passes addPlugin to [initialize](../solid-primitives/src/analytics-platform.js), which invokes it in a loop. Probe whether an observer is active at invocation and whether disposal prevents later calls. Synchronous setup alone does not establish a tracked write.

## 2. Declaration compatibility and verification · high priority

The scan creates a temporary RX consumer per port importing one value per host declaration module. The checker examines every row in those modules. It uses the UI SDK test TypeScript settings for both consumers. These source-level checks exercise internal contracts beyond what consumers of the built packages normally import.

| Scope | Host declarations | Unverified rows | Type diagnostics | Distinct mismatched rows | Files affected by type diagnostics |
|---|---:|---:|---:|---:|---:|
| Solid Primitives | 111 | 590 | 248 | 232 | 74 |
| UI SDK | 11 | 318 | 10 | 10 | 5 |
| Total | 122 | 908 | 258 | 242 | 79 |

Five helpers are internal JS dependencies with no adjacent RX declaration. All 908 checked rows lack verification evidence under --rx-strict. Type diagnostics appear in both modes. Counts overlap. Missing evidence is not a failed runtime assertion. Type mismatches include contract differences, unresolved source types and potentially checker limitations.

- [instantiate.d.rx](../solid-primitives/src/instantiate.d.rx) permits Function and unknown arrays where [TypeScript](../solid-primitives/src/instantiate.d.ts) relates the callable to Parameters and ReturnType. Preserve that relationship and distinguish immediate calls from owner-bound setup.
- [async-platform.d.rx](../solid-primitives/src/async-platform.d.rx) uses unconstrained A as rest arguments and refers to Aggregate without bringing it into scope. Compare [the TS declaration](../solid-primitives/src/async-platform.d.ts). Resolve missing imports and constraints before changing inference.
- UI SDK diagnostics include sdkToast, hasType, portal components, liveItem and keepControlled. Compare each against installed declarations and test legitimate narrowed calls as well as invalid inputs before widening any parameter.

Start with callback, ownership and cleanup rows. Use rx-verify probes for timing and disposal where supported. Record verified contracts and explicitly document any remaining trusted assertions. Avoid marking all hosts trusted. Require a falling mismatch count and independent positive and negative consumer tests. The [inventory](inventory.md) records per-file baselines.

## 3. Public API differences · lower priority

| Probe | Observed | Recommendation and safety check |
|---|---|---|
| [Type and value named Ref](cases/names.rx) | DUPLICATE_DECLARATION under E-7. [refs.rx](../solid-primitives/src/refs.rx) exposes RefValue instead. | Test separate type and value exports through a barrel and installed package. Keep same-namespace duplicates illegal. Try a TS facade before changing symbol resolution. |
| [Signature list](cases/signature.rx) and [two bodies](cases/overload.rx) | A TS-style signature list fails to parse and duplicate implementations fail E-7. | Preserve overloads through declarations with one implementation. Require consistent effect and lifetime contracts for each signature. Avoid accepting duplicate bodies. |
| [Variadic path](cases/path.rx) | The tuple signature and a nested call pass both checkers. | No syntax change justified. Test contextual setter inference, return types and invalid paths in both update APIs before removing array forms. The fixture only tests the call shape. |

## 4. Extraction experiments and stop conditions

1. [Match](../solid-primitives/src/match.rx) already delegates tag and choice logic to RX. Prototype the two memo selections as equations. Check lazy fallback, switching tags and child call counts.
2. [Idle](../solid-primitives/src/idle-platform.js) already has [RX transition rules](../solid-primitives/src/idle.rx). Move the two visible flags first. Check activity while prompted, manual reset, stop and disposal with fake timers.
3. [Tween](../solid-primitives/src/tween-platform.js) can expose frame scheduling as a cancellable host operation. Test interruption from the current value, deferred first run, final frame, disposal and SSR before moving the effect.

Keep existing code if an extraction changes observable scheduling. In UI SDK, [delivery](../ui-sdk/src/host.js) updates per-key signals inside a memo and [childCount](../ui-sdk/src/list-host.js) registers during creation so SSR can decide on defaults. Test unrelated tab rerenders, owner disposal and first-render markup before touching either. [Dynamic parts](../ui-sdk/src/primitive-host.js) already delegate observation to compiled RX. Their dynamic contexts alone do not justify expanding RX.
