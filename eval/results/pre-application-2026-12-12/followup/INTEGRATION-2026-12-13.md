# Cross-package hydration check, an integration app, declared void callbacks (2026-12-13, seventh round)

This round follows [IMPORTS-LIFECYCLE-2026-12-13.md](IMPORTS-LIFECYCLE-2026-12-13.md) (its follow-ups 1–3) and
[SWEEP-2026-12-13.md](SWEEP-2026-12-13.md) (priority 2). It is uncommitted work in the shared checkout, on top of the
earlier uncommitted work, all kept. Nothing was staged, committed, pushed or published; no upstream checkout, benchmark
baseline or scorecard changed. `ports/tanstack-solid-query` (another agent's) was not read, built or run.

| Area | Result |
|---|---|
| 1. Reusable hydration check | `ports/hydration-check.mjs`; the solid-primitives sweep now runs on it |
| 2. Integration app (Kobalte + Solid Primitives, installed) | `ports/integration/` issue tracker: SSR, Chromium hydration and fresh mounts, dev and prod; all probes pass |
| 3. Negative control | one client-only effect in the root component: caught in both hydrated builds, fresh mounts pass |
| 4. `url` STRICT_READ_UNTRACKED | traced and fixed (port defect); removed from the sweep's open list |
| 5. `isHydrated` / `readOnSettled` | not reproducible as a key shift or a report; value checked (`server` → `hydrated` after settling) |
| 6. Declared `() => void` callbacks | reproduced (click throws `SETTLED_CLEANUP_UNOWNED`); fixed in both emitters (EF-7b) |
| New finding | questions are asked again while hydrating although the server serialized them (ratcheted, open) |

## 1. `ports/hydration-check.mjs`

Shared by any runner that installs ports. Exports:

- `install(dir, packages)` — copies each package's `package.json` + `dist` into `dir/node_modules` as a consumer installs
  it; `nested: true` links the package's own runtime dependencies (Kobalte's `@internationalized/number`, no Solid).
- `compileProgram(app, entry, out)` — `app()` for `dom` and `ssr`, every module of the program, bundled per target
  with installed packages external; the program's own JS hosts resolve from the source folder.
- `serverRender(createApp, ssr, { url })` — HTML plus anything thrown, `console.error`'d or `console.warn`'d.
- `checkPage({ … probes })` — per build (development, production), hydrated then fresh:
  - markers (`data-check` buttons) the server sent are **adopted** (same node) and **live** (a click changes the text);
  - nothing reported while mounting, during the probes, at disposal or after (page errors, key misses, HYDRATION_MISMATCH,
    STRICT_READ_UNTRACKED, invalid cleanups);
  - the page's probes run (`step: "mount"`), then disposal must throw nothing and leave no marker, then a **fresh remount
    into the same root** (markers live again, `step: "remount"` probes), then disposal again.

`ports/solid-primitives/test/hydration-sweep.mjs` keeps its host discovery and argument synthesis; its page loop is now
`checkPage` (the button after the hosts is the marker). So the sweep also gains remount and post-mount report checks.

## 2. The integration app (`ports/integration/`)

`app/` is a small issue tracker written in `.rx` against the **installed** ports (`@rx-ports/kobalte` barrel,
`@rx-ports/solid-primitives/lifecycle`), plus a JS data layer (`api.js` + `api.d.rx`) whose latency per call a test can
set:

- a route source (`list` / `issue` / `new`) driven by Kobalte `Tabs` and links;
- a keyed async question (`issues`, by filter) and a plain one (`detail`), each under `errored` + `loading` (RX refused
  the first draft: `UNHANDLED_FAILURE` on both readers, the API declares no failure-free answer);
- forms: Kobalte `TextField` (controlled, validation state from the last save), `Button`;
- mutations: `rename` (refresh both questions) and `add` (create, then navigate);
- `isHydrated()` and `createIsMounted()` in a view; two markers (`top`, `bottom`) around everything.

`node ports/integration/test.mjs` (not Vite; see gaps) checks, in each build, hydrated and fresh:

| Probe | Checked |
|---|---|
| server render | the open issues; lifecycle shows `server unmounted` |
| adoption | markers and the server's `<ul id=issues>` are the same nodes after hydration |
| first values | `#1`, `#3` listed; `hydrated mounted` once settled |
| late write | filter → closed after hydration |
| out of order | `open` answers in 400 ms, `all` in 30 ms, clicked open then all: `all` shows and stays after the slow answer lands |
| route change | open #3: detail shows, the Issue tab is `aria-selected` |
| form validation | empty title → `a title is required` in the field's error message |
| mutations | rename refreshes title and `saved 1`, the field leaves the invalid state; create #4 navigates to it; the list shows both |
| disposal, remount | clean; the remounted app starts from its sources' defaults (`saved 0`, route list) |

Result: all pass, development and production, hydrated and fresh.

### Negative control

The same app with one line added to `App`: `shifted = oneSided()`, a declared `instantiates` JS host that makes
`createEffect` only when `!isServer`. The check reports, in both hydrated builds, the key misses and both markers dead
(development also prints Solid's "Hydration key miss" reports); both fresh mounts pass. The test asserts exactly that, so a
check that stopped seeing key shifts fails the run. (A first control called the host inside a memo; an owner made under
a computation does not shift its siblings, and the check correctly passed it.)

### New finding (open, ratcheted)

While hydrating, the browser calls `fetchIssues("open")` and `fetchIssue(1)` again although the server serialized both
answers (`_$HY.r["b"]`, `["c"]` in the HTML). The DOM is adopted and the values agree, so the cost is a second request per
question, not a wrong page. Both questions (keyed store question and plain question) do it, so it is the runtime's
question path (`ref/compile/rt-web.ts` `question`) or Solid's hydration of async computations, not this app. The test
ratchets the exact observation (`list:open,issue:1` in both hydrated builds, nothing else); a fix fails it until updated.

## 3. `url` STRICT_READ_UNTRACKED (fixed)

Traced in Chromium with a stack on the warning: `new ReactiveURL` → `createURLRecord` and `createLocationSearchParams`
→ `locationFor`. `url-platform.js` called an `.rx` factory handed to it (`makeRecord(...)()`, `make()()`) and read the
accessor it answers directly in the component body. The pair never changes, so it is now read once under `untrack`
(`classes`, `locationFor`). The sweep's `open` map is empty; `url` passes in all four modes.

Generalization: an `.rx` fn handed to JS answers an accessor; JS that reads it during setup must read it untracked.
No compiler rule was added (the JS side is invisible to the checker); the shared check now catches the symptom in any port.

## 4. `isHydrated` / `readOnSettled`

`isHydrated()` read in a view while hydrating makes its onSettled under the hole's computation, on the browser only.
That owner is nested under the hole, so it does not shift later keys: a page with the call before a marker, and the
integration app, adopt every marker with no report in both builds, and the value moves from `server` to `hydrated` once
settled. Nothing to fix; the integration app keeps it covered.

## 5. Declared `() => void` callbacks (EF-7b)

**Repro.** Host `afterSettle(callback) { onSettled(callback) }`, declared `export fn afterSettle(callback: handler () =>
void): void`; `.rx` `onClick={() => { n := n + 1; afterSettle(() => bump()) }}` with `bump` an action. Emitted
`v$afterSettle(() => v$bump())`: the closure answers the action's promise; every click threw
`[SETTLED_CLEANUP_UNOWNED] onSettled returned a cleanup in an unowned scope` in development (hydrated and fresh).

**Fix (both emitters).** For a declared JS fn, a parameter whose type is a callback answering exactly `void` —
`() => void`, `handler (x: T) => void`, `<T>(x: T) => void`, `VoidFunction`, with `| undefined` / `| null` allowed —
receives an expression-bodied closure as a block body (`() => { v$bump(); }`). Anything else keeps its value:
`() => Promise<void>`, `() => VoidFunction` (a cleanup), `(x: number) => number`, statement-bodied closures (already
blocks), and closures to `.rx` fns. Crate: `emit.rs` `void_params` / `void_closures`; ref: `compile/emit.ts`
`voidParams` / `voidClosures`. Arity is unchanged (no wrapper).

**Evidence.**

- `compiler/tests/cli.rs` `a_closure_for_a_declared_void_callback_discards_its_value` (7 shapes, 4 discarded, 3 kept).
- `ref/units.ts` `void_callbacks_discard_their_value` (same shapes through `loadModules` + `compileModules`).
- Browser: `ports/integration/test.mjs` "void callback forwarded to onSettled from a handler" — the click no longer
  throws and the settled action runs (`1 1`), both builds, hydrated and fresh, remount included.
- Control: before the change both emitters printed `v$afterSettle(() => v$bump())` and the browser repro threw on every
  click (output above, captured this round).

**Limit.** Only callbacks passed directly as a literal closure argument to a declared JS fn are covered. A closure stored
first (`cb = () => bump()`, then `afterSettle(cb)`) or reaching the host inside an object keeps its value; an `.rx` fn
that forwards its own callback parameter to a host is not typed by the emitter either. Options: (a) carry declared
callback types through bindings and record fields (the checker already tracks `handler` positions), or (b) a runtime
guard in the host layer (only possible where RX owns the host). Not done.

## Checks

All ran after the last source change. The crate, Node binding (`npm run build`) and wasm
(`cargo build --lib --release --target wasm32-unknown-unknown`) were rebuilt. The runtime did not change, so
`ports/setup.mjs` was not needed (`fresh.mjs` passed in every runner).

| Check | Result |
|---|---|
| `compiler` `cargo test --release` | exit 0 (incl. the new cli test) |
| `compiler` `npm test` (test/node.mjs) | exit 0 |
| `ref` `npm test` (scenarios + units, incl. `void_callbacks_discard_their_value`) | exit 0 |
| `ref` `npm run typecheck` | exit 0 |
| `ref` `npm run compiled` | 231 pass, 0 fail (5 recorded divergences, unchanged) |
| `tooling/rx-language-server` `npm test` | exit 0 |
| `ports/solid-primitives` `npm run build` + `node test/hydration-sweep.mjs` (on the shared check) | 55/55 modules, 117 hosts, exit 0; open list empty |
| `node ports/integration/test.mjs` | 9/9 (app, open ratchet, control ×2, void callback) |

Not run: `ref` oracle / SSR runners, `compiler/test/*.mjs` Vite suites, kobalte runners (Kobalte itself was
not changed; its dist is consumed as built), `ports/audit/test.mjs`, the full solid-primitives `npm test`
(only the sweep, which is the part that changed), bench.

## Gaps

1. **Vite.** The integration app runs on `app()` + esbuild, as the port runners do, not through `@solidjs/vite-plugin`:
   the Vite suites need the solid-next checkout's plugin store and were not wired in the time left. Next: a
   `compiler/test/vite.mjs` project that copies `ports/integration/app` with the two ports installed and serves the SSR
   build per request (the `router-ssr` case there is the template), then calls `checkPage` with `serve`.
2. **Real routing.** The route is an `.rx` source switched by tabs, not a URL router; `createLocationState` on the
   server does not read the request (it takes a fallback), so URL routes need a request-aware fallback first.
3. **Hydration re-asks questions** (above).
4. **Void callbacks** beyond direct literal arguments (above).
5. Platform flags / `vibrate.supported` decision (SWEEP §2) still with the user.
