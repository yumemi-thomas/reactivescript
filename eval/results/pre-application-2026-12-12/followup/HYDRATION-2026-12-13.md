# Environment readings across hydration; Node instantiation evidence (2026-12-13, fourth round)

This round follows [BROWSER-2026-12-13.md](BROWSER-2026-12-13.md) and takes its first three priorities. The work is
uncommitted in the shared checkout, on top of the earlier uncommitted work, all of which was kept. Nothing was
staged, committed, pushed or published. No upstream checkout, benchmark budget or compiler rule changed.

| Area | Result |
|---|---|
| 1. Orientation hydration | reproduced in Chromium (dev warns, production silently keeps portrait), fixed |
| 2. The same defect class in 8 more hosts | 3 more hydration mismatches, 6 hydration-key shifts, 2 reactivity halts: all fixed, with a failing-first test |
| 3. `getRemSize`, `supported`, `pixel`, `environment`, `defaults` | 2 false `pure` contracts fixed (io); 2 traced safe; `platform` flags left open with evidence |
| 4. Node instantiation evidence | a host that looked for a browser no longer gets credit; 52 rows lost it; 40 records re-recorded |
| 5. Favicon autoplay | immediate `pause()` was lost (fixed); the microtask breaks 6 upstream tests (open, priority 1) |
| 6. Port test infrastructure | the ports' runtime copy was stale (no SV-7c in port tests); refreshing it exposed 2 more bugs, fixed |

## 1. Orientation

**Repro.** [`ports/solid-primitives/test/hydration.mjs`](../../../../ports/solid-primitives/test/hydration.mjs)
streams the page from the server runtime, then hydrates it in Chromium with a real landscape screen (CDP
`Emulation.setDeviceMetricsOverride`, which also fires real `change` events). Before the fix:

- development: `HYDRATION_MISMATCH (10 SV-7c): the server sent the text "portrait-primary" where the browser
  computes "landscape-primary"` (and "0" vs "90");
- production: the page kept `portrait-primary 0` until a rotation.

**Fix.** `orientation-platform.js` reads the screen itself. `observe(type)` starts from the server's answer while
hydrating and reads in `onSettled`; a fresh mount reads at once. `.rx` passes only the pure `angleType` mapping. The
`screenState` and `legacyAngle` declarations, which claimed `pure` for an environment read, are gone.

## 2. The same class elsewhere

The first fix exposed two more defects. Both appeared in hosts that already deferred a reading:

- **A client-only `onSettled` shifts hydration keys.** Solid's `onSettled` makes a tracked effect, and the
  server's version takes a child id too. A host that calls it only in the hydrating browser shifts every later key on
  the page: `Hydration key miss`, the rest of the component detached and dead. A server-side early return
  before any owner the browser makes (a memo, an effect) has the same effect.
- **`onSettled(() => set(x))` returns a value.** Solid takes a returned non-function as an invalid cleanup, throws,
  and halts reactivity (`REACTIVITY_HALTED`) on every hydrated page using that host.

| Host | Defect | Fix |
|---|---|---|
| orientation `createOrientation` | mismatch; then a key shift | server takes the `onSettled` id |
| connectivity `createConnectivitySignal` | invalid cleanup (halt); key shift | block body; server takes the id |
| connectivity `createNetworkInformation` | **reads `navigator` while hydrating**: mismatch (the earlier report said "none found") | host reads; `.rx` passes `snapshot(online, value)`; `online`/`connection` declarations removed; new `changes(map, notify)` |
| styles `createRemSize`/`useRemSize` | invalid cleanup (halt); key shift | block body; server takes the id |
| scroll `createScrollPosition`, `useWindowScrollPosition` | key shift | server takes the id |
| mouse `createMousePosition(accessor)` | key shift (client-only effect) | server makes the same effect |
| mouse `createPositionToElement` | key shift (memos + `onSettled`); invalid cleanup | same owners on both sides; block body |
| media `usePrefersDark` | key shift (server took the shared path) | the shared reading is browser-only |
| media `createBreakpoints` | mismatch: `key` "desktop" on the server, "empty" while hydrating | `key` uses the server's answer until the readings land |
| vibrate `createVibrate`/`createPulse` | key shift (the effect exists only where vibration is supported) | every machine makes the effect |
| rootless `pool`, `singleton` (via the demo) | `RUN_WITH_ANCESTOR_OWNER`: lazy roots took ids from an ancestor at call time | a scope owner made up front, on both sides |
| idle `createIdleTimer` | disposal called the `.rx` action `publish` from a cleanup: `ACTION_CALLED_IN_OWNED_SCOPE` | disposal releases the listeners and the timer without publishing |

**Evidence.** `test/hydration.mjs` (in the port's `npm test`) has 48 checks over development and production builds,
hydrated and fresh mounts:

- texts agree with the server at hydration (no warning), and the adopted nodes are rewritten in place to the browser's
  values (landscape, offline, `rtt` 0, a 20px root font) without any event;
- a later button is adopted and live;
- rotations, going online and a font change update the page, and `makeOrientation` delivers once;
- disposal releases all 8 listeners and observers;
- a dispose before the page settles leaves nothing;
- a second page hydrates 22 hosts with aligned keys.

Negative controls, each run by swapping the original file back in:

- the orientation original fails in both modes;
- the original scroll, mouse and media hosts each produce a key miss;
- the original scroll host fails the 22-host page in both modes.

The idle and rootless defects were found by the port's demo test once its runtime copy was refreshed (section 6).
They reproduced with all of this round's other changes reverted.

## 3. The four untraced environment rows, and `getRemSize`

| Row | Finding | Action |
|---|---|---|
| `measure` / `getRemSize` | `{getRemSize()}` renders 16 on the server and the user's size in the browser | `measure` is io; `getRemSize = measure` is io; `{getRemSize()}` in a view is `IO_IN_REACTIVE` (test.mjs), a handler may call it |
| `supported` (vibrate) / `isVibrationSupported` | same shape: false on the server, true in Chromium | io, same test |
| `pixel` (floating) | applied only to a computed position, which is `undefined` on the server and while hydrating (computed in post-mount effects) | none needed |
| `defaults` (ui-sdk hooks) | server-only attributes for a no-flash first paint; hydration does not remove them, `showPreferences` writes the live ones | intended |
| `environment` (platform) | **open.** `{isChrome ? "chrome" : "other"}` warns in development: the server sent "other", the browser computes "blink"; production keeps "other". The flags are module-level `pure` booleans derived from `environment()` | needs a decision: client questions (SV-7b) change their type to async values, a public API change |
| vibrate `createVibrate(...).supported` | **open.** A plain boolean field that answers `false` on the server and `true` in Chromium; a view that shows it mismatches | upstream's tests pin it as a boolean; same decision as `environment` |

## 4. Node instantiation evidence (MO-10a)

**The gap.** The Node check ran in Node with `--conditions=browser`. A host that guards on `typeof window`, a
missing constructor, or a `navigator` member Node lacks took its no-browser path and passed as "holds".

**The fix.** `verify-place.js` adds `recordBrowserLookups`. While the module loads (`bin/verify.js`,
`src/lifecycle.js`) and while the two calls run, every DOM global that Node lacks is a recording getter. The names
are the `declare var` and `declare function` entries of TypeScript's `lib.dom.d.ts` that Node does not have. Node's
`navigator` is a recording proxy for the members it lacks. A lookup from the host's own code makes the row
`unverified`: "the call looked for window (as the module loaded), which Node does not have, so its browser path did
not run". Lookups by Solid's packages, by the tool itself and by Node internals are not counted. A leak or a global
write still fails.

**Controls** (`test/verify.js`, 95/95). Each of these passed as "holds" before the fix:

- `typeof window`;
- `globalThis.ResizeObserver`;
- `"vibrate" in navigator`;
- a `requestAnimationFrame ?? setTimeout` fallback;
- a guard evaluated at import.

Unchanged by the fix:

- a leaky host that also looks for `window` still fails;
- `navigator.language` (which Node has) still holds;
- every earlier holds/mismatch case is unchanged.

**Re-recorded.** All 40 records were re-recorded through real runs: `--generated --record` where a `.probe.json`
exists, `--record` otherwise, then once more after the idle, media and rootless fixes. 52 rows went from ok to
unverified; no other row changed:

- the 48 ui-sdk `make*Controller`/`makeConfirm` rows, plus `uniqueId`, `childCount` and `sheetTarget`.
  `@ui-sdk/core`'s `foundation/platform/env.js` computes `isBrowser = typeof window !== "undefined"` as it loads,
  and 29 core files use it;
- `utils-platform.generator`, whose module reads `typeof window` at load.

The second is conservative: `generator` itself is environment-independent, but a module-level guard can change any
function of its module, and running the module in Node cannot show which.

The browser records for keyboard and favicon were re-recorded in Chromium (they hash `rootless-platform.js`). The
`generated.mjs` and `inventory.md` baselines were updated from the record diff by script.

| | Lifecycle | Purity | Binding | Total open |
|---|---:|---:|---:|---:|
| Before | 329 | 163 | 19 | 511 |
| After | 382 | 157 | 19 | 558 |

Without runtime evidence: 508 + 307. Purity drops by 6: four declarations were removed, and `measure` and
`supported` are no longer `pure`. Lifecycle rises by 53: the 52 above, plus the new `changes` row.

## 5. Favicon autoplay

- **Immediate `pause()` was lost (fixed).** With autoplay queued in a microtask, `makeFaviconAnimation(…).pause()`
  found no clock to stop, and the queued start then ran. Upstream stops it. A `held` cell makes a manual pause win
  over the queued autostart. Immediate `dispose()` and owner disposal already cancelled it.
  [`test/favicon-autoplay.mjs`](../../../../ports/solid-primitives/test/favicon-autoplay.mjs) covers four cases; it
  fails on the old favicon.rx and is in the port's `npm test`.
- **Open, priority 1: the microtask breaks upstream compatibility.** `node upstream.mjs favicon` fails 6 of 74 tests
  on the port side, with or without this round's change. Upstream reads `playing` synchronously and advances vitest's
  fake timers, which never run the microtask. Last round's report did not run this comparison. A synchronous start
  needs the player state (clock, `playing`) in the JS host. Then `begin` can start it during the instantiation, which
  MO-10a allows for a primitive's own state, instead of calling an `.rx` `handler` synchronously (MO-10g).

## 6. Port test infrastructure

`ports/node_modules/@reactivescript/runtime` is a copy made by `ports/setup.mjs`. It dated from 2026-12-12 and had
no `__rt.hole`, so the SV-7c development check never ran in port tests (`__rt.hole?.(…)` fell back to Solid's
`insert`). `node ports/setup.mjs` refreshed it. That is how the breakpoints mismatch, the rootless ancestor re-entries
and the idle disposal action surfaced. **Rerun `ports/setup.mjs` after every runtime build.**

## Checks

All of these ran after the last change.

| Check | Result |
|---|---|
| `ports/solid-primitives` `npm test` (build, lifetimes, favicon-autoplay, hydration 48 ✓, installed consumer + SSR + hydration demo in Chromium) | exit 0 |
| `RXC=… node ports/audit/test.mjs` (library builds, both scans, probes, browser replay) | exit 0 |
| `ports/audit/rows.mjs`, `--static`, `check.mjs`, `static.mjs --write` | 0 mismatches; 508 + 307; 433 + 125 open |
| `node upstream.mjs idle rootless timer orientation connectivity styles scroll media vibrate` | 208/208, original and port |
| `node upstream.mjs mouse` | 1 failure (`createMouseToElement`), identical on the untouched original and with the mouse change reverted: pre-existing |
| `node upstream.mjs favicon` | 6 failures on the port side (section 5), present before this round |
| `tooling/rx-language-server` `npm test` | exit 0 (verify 95/0, lifecycle, static, tsc, …) |
| `tooling/rx-language-server/test/browser.js` | 3/3 |
| `rx-verify-browser --record` keyboard, favicon | every row ok, 0 mismatches |

**Not run:** the bench and the ref and crate suites. No compiler, runtime or ref code changed.

## Priorities

1. Favicon: move the player state into the host so autoplay starts synchronously, and pass the 6 upstream tests.
2. `platform` flags and `vibrate.supported`: decide between client questions (an API change) and keeping upstream's
   booleans with a documented hydration caveat. The evidence for both is above.
3. Browser probes for the 52 rows that lost Node credit. The ui-sdk controllers are one module, so one
   `core.browser.mjs` covers 48 of them.
4. A generic SSR + hydration key sweep over every exported `create*`/`use*` of the ports. This round's 22-host page
   found 6 shifts; the hosts it did not cover have not been checked.
