# Package audit fixes, 17 December 2026

Fixes for eval/results/package-audit-2026-12-17 (that directory is unchanged: its JSON is the failing-before record).
Working tree on 0210027b with the earlier uncommitted work; release rxc SHA-256
01d55a07f9abc15df4496b3b712d1da835d74450485922d7268c6ca6e4762239 (the audit's was 7f59422a…). Solid 2.0.5 from the
benchmark workspace; Chromium, development and production.

## What changed

**O-3/O-4b, callbacks outliving their region** (compiler/src/check/stores.rs, ref/src/check.ts `keptCalls`).

- `relay_parameter` follows a member or index path and `let`/value aliases (≤16 hops) back to a parameter, so
  `o.send(read)` and `o.send(o.read)` print `relays([[0,0,1]])` and `relays([[0,0,0]])`. The path is dropped: a part
  stands for its whole parameter, so the relays format is unchanged.
- At a call site, a receiver is resolved conservatively (`receiver_kept`). The result is the union of what is kept by
  every function in a record or array literal written there, and by the functions held in another value's fields and
  items (≤4 levels). An unknown value counts as keeping.
- List methods (`forEach`, `map`, `filter`, … — the DRAFT_CALLBACKS list) hand their callback the list's items:
  `[register].forEach(f => { f(F) })`, `[() => n].forEach(register)` and `let fs = [register]; fs.forEach(…)` are
  relays and keeps like the direct call.

**C-3, a callback that an imported callee calls** (compiler/src/check/runs.rs, ref/src/check.ts `lostUpdates`).

- A new summary, `invokes`, lists the parameter positions a callable calls before its call ends. That covers a direct
  call, a call through a field or alias, handing the parameter to a callee at a position that callee calls (or calling
  it inside a closure handed there), and putting it in a list whose method's callback calls its item.
- It is computed to a fixpoint (≤64 rounds) for actions, `.rx` fns and statement-bodied closures. An expression
  closure's body is read where it is called (≤8 levels deep).
- It is carried by `Value` (aliases, `pass(invoke)`, selections) and crosses modules as the signature word
  `invokes([0])` on `action` and `fn` rows.
- `follow` launches what is given at an invoked position: the functions an argument holds in record and list literal
  parts, and in another value's fields and items. A list method whose callback invokes its item launches the list's
  items.
- A callback that is stored, ignored, deferred, or handed to a host `handler` is not invoked.

**Contracts and versions.**

- `invokes` and the new relays are part of each export's row, so they are part of MO-10d's per-export digests.
- Signature version 4 → 5 (compiler/src/signature.rs, ref/src/signature.ts). A version 4 signature is silent about
  `invokes`, so it is refused with STALE_PACKAGE and the advice to rebuild, never read as "calls nothing".
- Version fixtures were updated in ref/focused-controls.ts, ref/signatures.ts, compiler/test/packages.mjs,
  compiler/tests/cli.rs, compiler/src/packages.rs, tooling/rx-language-server/test/{run,incremental}.js and
  ports/solid-primitives/test.mjs.
- The five contract and entry digests of scenarios/S-action-5.md were recomputed.

**Docs.** spec/02-core.md C-3 "Callbacks a callee calls", spec/03-regions.md O-4b "Through a part, and through a
list", spec/09-modules.md (relays through a part; `invokes`), spec/11-compiler.md and guide/packages.md (version 5),
guide/diagnostics.md (REGION_ESCAPE, EFFECT_WRITES_OWN_SOURCE), CHANGELOG.md.

**Permanent tests** (each fails on the audit's binary and passes now):

- compiler/test/safety.mjs: +198 programs, 370 → 568, both checkers, messages and lines conformed.
  - 18 retaining shapes give REGION_ESCAPE, each with its capture-free control.
  - 5 immediate-use controls and 1 same-region control.
  - 18 feedback shapes give EFFECT_WRITES_OWN_SOURCE, including the fn forms `apply(bump)`, `let ap = apply;
    ap(bump)`, `pass(apply)(bump)` and `invoke(() => { apply(bump) })`.
  - 8 no-feedback controls: ignore, stash, a host `handler`, empty closures, a forEach that ignores, `skip`, and
    `let d = defer(bump)`.
  - Every case runs local and through `import` from a re-exporting `two.rx`. The suite's own rerun then reads the
    printed `.d.rx` signatures.
- compiler/test/contracts.mjs, through two installed barrels (test-cleaf → test-cone → test-ctwo):
  - the `pack` and `pair` rows;
  - REGION_ESCAPE for both, and ok without a capture;
  - the swap from ignoring to invoking for an action and an fn: the leaf's row changes, the app is STALE_PACKAGE
    until both barrels are rebuilt, then EFFECT_WRITES_OWN_SOURCE (also with count and bump local to the app);
  - a changed unused export stays compatible;
  - a version 4 leaf is STALE_PACKAGE.

## Before and after (harness.mjs)

harness.mjs is a gated copy of the audit's audit.mjs.

- It uses the same workspace layout: six built ports, Tracker domain and UI rebuilt from source, and fresh forwarding
  packages with only package.json and dist installed.
- Every row has an expected verdict, and Rust and the reference must agree. Any difference exits 1 and keeps the
  workspace (ports/.fixes-*).
- It writes only this directory: matrix.json, isolated.json, swap.json, runtime.json, ports.json, failures.json.

| | audit (before) | now |
| --- | --- | --- |
| programs | 53 | 67 (14 new controls and shapes) |
| program/layout cells, each checker | 244 | 314, all as expected, 0 Rust/ref disagreements |
| retain-3/5/8 (pair, pack, forEach) | ok in 5/5 layouts | REGION_ESCAPE in 5/5 |
| invoke(bump), invoke(() => bump()), alias, pass(invoke) | refused locally only, ok in 4/5 | EFFECT_WRITES_OWN_SOURCE in 5/5 |
| [bump].forEach(f => { f() }) | ok in 5/5 | EFFECT_WRITES_OWN_SOURCE in 5/5 |
| 21 port rows (Kobalte, UI SDK, Formisch, TanStack Query/Router, Solid Primitives, Tracker UI) | as audited | unchanged in every layout |
| isolated helper (local, source, installed, one, two) | 1/5 refused | 5/5 refused |
| swap ignoring → invoking | rx, .d.rx, contract byte-identical; barrels not stale | rx and contract change; STALE_PACKAGE after the leaf and after rx-one rebuilds; refused after rx-two |
| swap invoking → ignoring | — | the same staleness, then ok |
| unused export changed | compatible | compatible |

Browser (runtime.mjs, through the two installed barrels):

- **Refused cases.** The 7 retain and feedback counterexamples are refused before anything runs: `rxc app` builds no
  modules, and strict rx-tsc exits 1 naming the code.
- **Accepted controls.** The 8 controls (capture-free retain-3/5/8, immediate pack and forEach, ignore, stash, empty
  closure) run in Chromium production and development with the expected texts (`closeread9disposed`,
  `closeread0disposed`, `0`) and no page errors.
- **Tracker Pager** (ports.mjs): it advances 1 → 2, and the native timer count goes 1 → 0 when the region is hidden,
  in both modes.

## Suites run (logs/)

- Builds:
  - release rxc;
  - Node addon (`npm run build` in compiler/);
  - wasm32;
  - the seven port and package dists, rebuilt at version 5 dependencies first: solid-primitives, tanstack-solid-query,
    tanstack-solid-router, ui-sdk, formisch, kobalte, packages/edits. No version 4 signature is left in them; 197
    distinct port fn rows now print `invokes`.
- parity.sh (suites.yml's ref/crate jobs): typecheck, crate, crate-spa, crate-whole, crate-lower, crate-project,
  crate-editor, crate-nodes, signatures, equiv, props, props-extended, handlers (seeds 2/3, 10,000 cases), soundness
  and focused all exit 0.
  - bounds failed once on its 200 ms wall-clock budget for "records 64 deep" (248 ms) while other projects' builds
    held the load average at 15 on 14 cores. It passed 8/8 on the rerun (182 ms, bounds-rerun.log).
  - A profile (bounds-records64-sample.txt) puts 9 of 1,815 samples in `lost_updates`, which holds the new C-3 code,
    and 1 in `invoked_params`. The rest is the existing value inference.
- suites.sh:
  - compiler: node.mjs, safety.mjs (568), contracts.mjs, packages.mjs, drafts.mjs, followup.mjs, confined.mjs,
    runtime-abi.mjs, abi.mjs, build-lib.mjs, edits.mjs, edits-schedules --controls, vite-cache.mjs;
  - SSR: ssr-text, ssr-setup-wait, ssr-module-host, ssr-host-state, ssr-held;
  - `bench/run.mjs --check --strict`: as the scorecard, or better.
  - All exit 0.
- `cargo test --release`: 87 tests passed, 0 failed.
- ref `npm test`: 313 PASS, 0 FAIL, after recomputing S-action-5's digests.
- tooling/rx-language-server `npm test` (14 scripts): exit 0.
- Port tests (`npm test` in each port): solid-primitives, tanstack-solid-query, tanstack-solid-router, ui-sdk,
  formisch and kobalte all exit 0.
- props:extended seeds 2, 3 and 2027 at 10,000 cases: exit 0, 0 refusals missed. Their 263, 285 and 272 valid
  programs refused wrongly are the same counts as earlier runs record (e.g. review-safety-2026-12-17), so they are
  unchanged (props-seeds-summary.txt).

## Limits

- A record receiver is not narrowed to the field called. `o.send(read)` with `o = { send: call, other: register }`
  is refused, because the record holds a keeper. The relay's source path is the whole parameter.
- A callback called by a closure that the callee *returns* is not followed: `defer(bump)()` with `fn defer(f) => ()
  => f()` is accepted. A result carries no `invokes`.
- A JS host's callback parameter is called now only as its declaration says (`onFlush`, `onSettled`, list methods).
  Other JS is taken at its declared word.
- Expression-closure scanning stops at depth 8, and a value's fields and items are followed 4 levels deep (records
  and lists written at the call are followed whole). Past either bound a callback is not followed: a possible missed
  diagnostic, not a wrong refusal.
- ports/tracker's own dist was already a stale version 3 before this work. It was not rebuilt; the harness rebuilds
  Tracker from source.
- Failing-before evidence is the audit's recorded JSON. The old binary was not rebuilt, because that would have meant
  reverting uncommitted work.

## Reproduce

From the repository root, with the release compiler, Node addon, wasm, ports, benchmark workspace and Playwright
browsers built:

```sh
node compiler/test/safety.mjs
node compiler/test/contracts.mjs
node eval/results/package-fixes-2026-12-17/harness.mjs      # also runs runtime.mjs and ports.mjs on its workspace
eval/results/package-fixes-2026-12-17/parity.sh
SOLID_NEXT=/Users/thomas/dev/solid-next eval/results/package-fixes-2026-12-17/suites.sh
```
