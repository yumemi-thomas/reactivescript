# Safety round after the review (2026-12-17, second pass)

The review's fixes in the shared checkout, at HEAD `0210027b` with the working changes that were already there. Nothing
was staged, committed or published. Solid is unchanged (the pin, 2.0.5 at `c6b6898`). Compiler at the end:
`5cb162d2b3e0…` (bench copy). Runtime ABI 3.

## What was wrong, and what is there now

| finding | now | checked by |
|---|---|---|
| 1. `REACTIVE_FEEDBACK` after 1,000 runs per `setTimeout(0)` halted valid pages and every other button | stops only after 1,000 runs **and** 1 s without a browser task (`postTask`, else `MessageChannel`, else `setTimeout`) | `probes/f1.mjs` (5,000 worker and WebSocket messages, 1,500 MessageChannel tasks, 1,500 cached awaits, dev and prod, throttle 1 and 6; loops stop in about 1.0 s — correction 2026-12-17: it never ran without `postTask`, its `noPost` was unused; the later review found the fallback halted valid pages, see ../review-fixes-2026-12-17), `ref/units.ts` `a_flush_chain_stops_by_count_and_time`, composition.mjs |
| 2. props read after an `await` (keyed editor saved `[2,'DRAFT OF ONE']`), narrowed `{if cur}` throwing after close | `PROP_AFTER_AWAIT` (SC-2e) with the pasteable fix; callback props exempt; narrowed values give their last value after the region (`Shown`, RG-1c) | `probes/f2.mjs`, `r2.mjs`, `r3.mjs` (G–G6), `compiler/test/safety.mjs` |
| 2b. `DRAFT_IDENTITY` noisy and incomplete | one structural rule (seeded draft, other field of the props, replaceable unkeyed use); fixed entities, keyed uses and reconciling effects are quiet | `compiler/test/safety.mjs` (14 shapes), p36 still advised in both bench modes |
| 3. cleanup split by syntax | one dynamic collector per apply run; actions, async handlers, `onFlush`, `onSettled` shielded; dropped or deferred releases refused; `RELEASE_AS_UPDATER`; `cleanup` where unread is `CONTRACT_WORD_UNREAD`; both errors reported | `probes/r1.mjs`, `f3.mjs`, `runtime/test.mjs`, `ref/units.ts` `a_release_has_one_owner_and_runs_once`, safety.mjs |
| 4a. `STALE_PACKAGE` on any change of a dependency | one digest per used export | `compiler/test/contracts.mjs`, `probes/k2.mjs`, `k3.mjs` |
| 4b. C-3 missed cleanup and `onSettled` writes | `EFFECT_WRITES_OWN_SOURCE` there too | `probes/c4.mjs`, `scenarios/S-check-2.md` |
| 4c. `preventDefault` after `await`; iframe events | refused; events recognised by tag | `probes/r2.mjs` D/D2/E |
| 4d. Solid 2.0.5: an action launched from an effect holds unrelated writes | DV-35 recorded; the runtime closes the transaction (a throwaway write, only during effects); the interpreter had the same fault and is fixed | `scenarios/S-action-11.md`, `S-action-12.md`, `ref/oracle/repros/dv35-effect-action.mjs`, `probes/s1–s3.mjs`, `runtime/test.mjs` |
| 4e. `k = three()` refused as a seed | constant | `scenarios/S-surface-1.md`, `probes/seed-constant-fn.mjs` |

## Files

| path | what |
|---|---|
| `ci/` | every job of `.github/workflows` run here (`summary.txt`); reruns after fixes as `*-rerun.log` |
| `final/` | the suites rerun after the last runtime change (`summary.txt`) |
| `bench/` | the paired benchmark and its probes (the run itself: `bench/misuse/.out/safety-round-20261217`) |
| `probes/` | the probes (they ran from a scratch folder through `lib.mjs`), `logs-before/` on the checkout as found, `logs-after/` |
| `edits-dist-before/` | `packages/edits/dist` as found (rx-signature 3, ABI 1), before `rxc build --lib packages/edits` |

## Failures left that this round did not make

- `ref` `npm run types`: `S-module-77` (an untracked scenario) has a TypeScript error, `Window | undefined` given to
  `Window | (() => Window)`. The base copy of `ref/` gives the same.
- `tooling/tree-sitter-rx` `parse:repo`: 16 `.d.rx` files under `bench/tasks` use forms the grammar does not read
  (`fn object(...)`, a bare `export type Todo`).
