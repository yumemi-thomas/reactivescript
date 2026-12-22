# Import bindings, onSettled values (2026-12-13, sixth round)

This round follows [SWEEP-2026-12-13.md](SWEEP-2026-12-13.md) (its priority 5) and the lifecycle-safety brief. It is
uncommitted work in the shared checkout, on top of the earlier uncommitted work, all kept. Nothing was staged,
committed, pushed or published. No upstream checkout, benchmark baseline or scorecard changed.
`ports/tanstack-solid-query` (another agent's) was not read or run.

| Area | Result |
|---|---|
| 1. Duplicate import bindings | reproduced (7 shapes compiled to a duplicate `const`, a SyntaxError at load); new MO-1f refuses them in both checkers; legal shapes still pass |
| 2. Lifecycle callback values | `onSettled(() => save(x))` threw `SETTLED_CLEANUP_UNOWNED` in development (any non-`undefined` value); runtime and oracle now hand Solid only a function |
| 3. Reusable hydration key-shift check across packages | **not done this round** (follow-up below) |

## 1. One binding per imported name (MO-1f)

**Repro** (scratch programs, `rxc check` then `rxc app` + `node --check` on every emitted module). Before:

| Shape | `check` | emitted module |
|---|---|---|
| `import { label }` from two `.rx` modules | ok | `Identifier 'v$label' has already been declared` |
| `import { label }`, `import { label as label }` (same module) | ok | same |
| two JS modules | ok | `w$label` twice |
| JS alias `{ other as label }` + `.rx` `{ label }` | ok | duplicate `const` |
| default `import label` + named `{ label }` | ok | duplicate `const` |
| JS import + top-level `fn label` (either order) | ok | duplicate `const` |
| type-only `Item` twice; type-only `Item` + local `type Item` | ok | valid JS, but two meanings of `Item` |
| `.rx` import + `source`/`fn`/`context` | `DUPLICATE_DECLARATION` E-7 (only `.rx` imports, kind ≠ `Import`) | — |

Generated identifiers do not collide: names `__rt`, `__i0`, `__m0`, `_tmpl$`, `_$insert`, `v$label`, `w$label` as
import aliases or locals all check and emit valid JS (prefixing holds), in dom and ssr.

**Fix.** `import_names_once` (crate `check.rs`) / `importNamesOnce` (`ref/src/check.ts`), run at the head of every
block: each import alias (value or type-only, named or default, `.rx` or JS) is bound once; a declaration of the
block (any kind but `provide`, types included) with an imported name is refused, in either order. Code
`DUPLICATE_DECLARATION`, rule `MO-1f`. The old E-7 and context checks skip import symbols, so one report per
collision. Re-exports (`export { … } from`) bind nothing and stay legal; so do `import { a, a as b }` and distinct
aliases of one name from two modules.

**Evidence.**

- `scenarios/S-module-60.md`: legal program (frames `a1 a2 b3 !4 n`) + 9 rejected variants; ref ✓,
  `crate.ts S-module-60` 10/10 (the crate agrees on diagnostics and lines).
- Corpus: `rxc check` over 1,249 `.rx` files in `examples/`, `bench/`, `ports/` (tanstack excluded), `kobalte/`: 0
  MO-1f diagnostics, so no real program is newly refused.
- Spec `09-modules.md` MO-1f; `99-diagnostics.md` row; `guide/diagnostics.md` DUPLICATE_DECLARATION paragraph.
- Node binding (`npm run build`), `rxc` and the wasm the language server reads were rebuilt, so the Vite plugin,
  `rxc` and rx-tsc/editor agree.

## 2. Lifecycle callbacks

**Probed.**

| Boundary | Finding |
|---|---|
| `effect (…) { … }` apply whose last expression is a value (`save(n)` → promise, `n * 2`) | emitted as `return …`; safe: `registerEffect` keeps only `typeof next === "function"` |
| `effect` returning `() => save(n)` | a real cleanup (EF-5), kept |
| `onFlush(() => …)` | Solid ignores the value; writes need a braced body (W-2 already refuses `() => n := …`) |
| `onSettled(async () => …)` | not RX syntax (PARSE) |
| **`onSettled(() => expr)`** (unowned, EF-7) | **defect**: Solid throws `SETTLED_CLEANUP_UNOWNED` for any value but `undefined`; RX passed the closure through, so `onSettled(() => save())` (an action's promise) or `onSettled(() => toast("Saved"))` (spec 07's own example, if `toast` answers anything) threw in development and halted the run; production dropped silently |

**Fix** (runtime layer, shared by both emitters): `ref/compile/rt-web.ts` and `rt.ts` wrap the callback and hand
Solid `r` only when `typeof r === "function"`; the oracle (`ref/oracle/lower.ts`) does the same. A written cleanup
shape is still `SETTLED_CLEANUP_UNOWNED` at compile time; a function a JS call answers (invisible to the checker) still
reaches Solid's own development report. Spec EF-7 says the value is ignored. Server: unchanged (`onServer`, a no-op).

**Evidence.** `scenarios/S-settled-2.md` (an action's promise, a number, `log`, then a later handler; one rejected
variant `onSettled(() => () => log(n))`): interpreter, oracle, compiled and crate pass. **Control:** with the old
pass-through restored in `rt.ts`, `rt-web.ts`, `lower.ts`, oracle and compiled both fail instant 1 with
`[SETTLED_CLEANUP_UNOWNED] …`; restored after.

**Not changed: declared hosts.** A `.d.rx` callback typed `() => void` (e.g. `sse-platform.d.rx`'s `onSettled(callback:
handler () => void)`) receives an expression-bodied RX closure as written (`() => v$save(…)`), so a JS host that
forwards it to Solid's owned `onSettled`/`createEffect` would get an invalid cleanup. The precise fix is in the
emitter: when the declared parameter's callback returns `void`, emit a block body that discards the value. The
emitter has no declared parameter types at that point today; it was not plumbed this round.

## 3. Hydration key-shift detection across packages: not done

No time was left after 1 and 2. The existing mechanism is port-local
(`ports/solid-primitives/test/hydration-sweep.mjs`: one page per module, button-after-hosts adoption check). The
follow-up below makes it reusable.

## Checks

All ran after the last source change (crate, Node binding, wasm and runtime rebuilt; `node ports/setup.mjs` rerun).

| Check | Result |
|---|---|
| `ref` `npm test` (interpreter, every scenario + units) | exit 0 |
| `ref` `crate.ts` (both checkers' parity) | 1101/1101; S-module-60 10/10, S-settled-2 2/2 |
| `ref` oracle / compiled | 231 pass, 0 fail each (5 recorded divergences, unchanged) |
| `compiler` `cargo test --release` | all ok (incl. `every_code_has_a_section_and_its_examples_hold`) |
| `runtime` `node test.mjs` | exit 0 |
| `tooling/rx-language-server` `npm test` | exit 0 (verify 95/0) |
| `ports/solid-primitives` `npm test` (hydration 48, sweep, installed consumer SSR+hydration) | exit 0 |
| `node bench/run.mjs --check` | exit 1: 2 problems, both `.d.rx` hand-written word counts (`query-mutation` 27 vs 26, `sequential-awaits` 3 vs 0) in files already modified before this round; no task outcome changed; scorecard not edited |

Not run: kobalte runners, `compiler/test/*.mjs` Vite suites, `ports/audit/test.mjs`, the SSR Chromium ref runner.

## Follow-up

1. **Reusable key-shift check.** Move the sweep's page builder + adoption check into `ports/hydration-check.mjs`
   (input: a list of `{ module, call }` from any installed package's `.d.rx`), and run it from both
   `ports/solid-primitives` and `ports/kobalte` with one page that composes hosts from both packages
   (SSR → Chromium hydration, a late write, dispose, re-mount). Seed cases: `isHydrated`/`readOnSettled`
   (one-sided onSettled) and `url.createURL`/`createLocationSearchParams` (`STRICT_READ_UNTRACKED`).
2. **Declared `void` callbacks.** Emit expression-bodied closures passed to a `() => void` parameter of a declared host
   as block bodies; repro: a host forwarding the callback to Solid's owned `onSettled`.
3. **Real-world app validation.** Port one small real app (e.g. a TodoMVC-with-router-and-query) that imports from
   both solid-primitives and kobalte ports through the installed packages, built with the Vite plugin, SSR +
   hydration in Chromium; it exercises MO-1f (two libraries exporting the same names, e.g. `createSignal`-like
   helpers, need aliases) and the onSettled path in handlers.
