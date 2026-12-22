# Review fixes, 2026-12-17 (third pass)

Fixes for every finding of the independent review of the safety round (../review-safety-2026-12-17). Before: HEAD
`0210027b` with the working tree as reviewed, rxc `5cb162d2b3e0…`, runtime `web.js` `3f895603d790…`. After: rxc
`deb098ac8bd0…`, runtime `web.js` `7846de8d87f5…`, runtime ABI 3, package contract rows 2.

`probes/` holds the probes, run by `probes/lib.mjs` over bench/misuse/lib/harness.mjs (see its header for `SIDE=before`).
`logs-before/` and `logs-after/` are their outputs; `logs-before/fp-at-start.log` is the package probe on the build at
the start of this pass. The reviewer's probes keep their names (cl*, fb*, lp5, pa, nw, st, big, sh, fp); the others are
new (b3, d6, fp2, fpx, big2, alias, ap, resp, f1).

| Finding | Before | After | Where |
| --- | --- | --- | --- |
| 1. A listener's release taken by another effect's run (`focus()` fires it at once) | the lock dropped on the next keystroke: `typed a: box scrolls` | kept until blur, dev and prod: `typed a: box hidden` | `cl4`; `cl*` (handler-kept releases now stay with the handler); composition "focus lock kept by its listener"; spec/02 EF-5a |
| 2. `REACTIVE_FEEDBACK` halting valid pages | without `postTask`, 3,000 worker or MessageChannel messages at 1 ms, 1,500 cached awaits at 1 ms (also with `postTask`) and the WebSocket pane at 4x halted at ≈1,000 updates, page dead | all finish with the unrelated button answering, with and without `postTask`, dev and prod | `f1` (asserts which scheduler ran), `fb`, `fb4`, `resp`; composition "slow burst" ×6 per mode; `ref/units.ts` `a_flush_chain_stops_by_count_and_time` |
| 5. Keyed children remaking their own effect | ran until the host killed them (9 s) or froze the page (`f1` before: the click never returned) | stopped after ≈1 s blocked + ≈1 s throttled (2.0–2.1 s), dev and prod, with and without `postTask`; dev Solid's own guard sometimes first | `lp5`, `f1`; composition "bounded keyed remount" ×4 (×8 in prod) |
| 3. Early exits made later reads look late | `if (draft == "") { try { await ask() } catch (e) {} return } open(props.note.id)` refused; same with `preventDefault()` | accepted, runs `["ask","open 1"]`; fallthrough after an await, a falling-through `catch`, `finally` reads still refused | `b3`, `pa`; compiler/test/safety.mjs |
| 4. Wrong-entity saves after a switch | `let p = props; await …; p.note.id` saved id 2; debounced timer closures with `let d = draft` saved note 1's draft as note 2's (keyed too); `cur.id` after an await in `{if cur}` read the new entity | refused with the snapshot to write; `let n = props.note` (kept by SC-2d), `let c = cur`, a parameter row, live listeners, callbacks and `peek` still run and save id 1 | `nw`, `pa`, `alias`; safety.mjs "after a wait …", "narrowed after a wait …" |
| 6a. `EFFECT_WRITES_OWN_SOURCE` pointed at the source | `@4` (the `source` line) | `@7`, the `onSettled`/`onFlush` callback, with the clamp-where-written and derive-as-equation rewrite | `st` |
| 6b. `DRAFT_IDENTITY` on `{for id in [cur.id] { <Ed note={cur} /> }}` | advice | quiet (nested in a `div` too); unkeyed p36, a record row, another entity's id keep the advice | `d6`; safety.mjs "draft row of its id, the entity given" |
| 6c. Package fingerprint | a used type gaining a required field, a re-exported component gaining a required prop: `ok` | `STALE_PACKAGE` naming `Opts` / `Panel`, through two installed barrels; unrelated export, unused type, private body, comment: `ok` | `fp2` (`fp` fixed: its own parse errors), compiler/test/contracts.mjs, `packages::tests` |
| 6d. Narrowed-region close copy | 20,000 rows ≈8–10 ms, 5,000 ≈2–4 ms | ≈0.3 ms at every size for a region nothing can read late; a region with a handler keeps the copy (≈2.5 ms / 5,000, ≈9 ms / 20,000, unchanged) | `big`, `big2`, `sh` (held closes still read the last value) |
| 7. CI | ref `npm run types`: S-module-77 TS2345; tree-sitter `parse:repo`: 16 files with ERROR | 412/0; 455/455. Local CI's `bench/run.mjs --check --strict` also lost `frozen-read`'s `SNAPSHOT_INITIALIZER` (a seed read through a constant record's closure; the reviewed compiler accepted it too): both checkers now count the closures a seed calls (compiler/src/check/blocks.rs, ref/src/check.ts; safety.mjs "seed through a record's closure"). The rows change also needed `"rows":2` in the five fixture contracts of scenarios/S-action-5.md (ref `npm test` failed on them first). ref reported every stale package under the code `PARSE` and the crate under `STALE_PACKAGE`; a locally built `packages/edits` from before rows 2 showed it in `npm run crate` (1680/1681), now 1681/1681 with ref using `STALE_PACKAGE` (ref/src/modules.ts) | scenarios/S-module-77.md, scenarios/S-action-5.md, tooling/tree-sitter-rx |

`apply defers its callback` (fp row) stays `ok`: no caller's verdict depends on when a fn calls its callback (`ap`:
the same diagnostics either way), so it is not a contract row (spec/09 MO-9 says so).

## Runtime, not static

Findings 1, 2, 5 and 6d are runtime behaviour and add nothing to the static columns of the paired benchmark. The
feedback guard is a responsiveness guard with no proof of divergence: a loop that waits for a real task each time (a
timer chain, a message ping-pong) is not stopped; while throttled, an effect sees only the latest inputs of each window
(`fb`: 1,002 applies for 3,000 messages at 1 ms without `postTask`); with `postTask` a 1 ms-per-update burst is not
throttled (the browser gets its turns) and an unrelated click lands when the app's own burst drains (`resp`: ≈2.8 s
for 3,000 messages, ≈1.5 s without `postTask`).

## Limits

- The handed-closure rule pairs a late read of the props (or a narrowed name) with a value the run took; a closure
  that reads only the props is live by design and not refused. `onFlush(() => { open(props.note.id) })` without an
  `await` runs in the same turn and is not refused (`pa` "BAD onFlush", the reviewer's label).
- The `.d.ts` part of a contract row follows the package's own relative declaration files; another package's
  declarations are that package's edge. Packages built before this pass are stale (`rows` 2).
- Untracked ports and bench/misuse apps still use forms the tree-sitter grammar does not read (generic components,
  `rejects(…)` on actions, `handler`/`io` before a named type, `controls(…)`, `new`, row lists); CI parses tracked files.

## Verification

- Local CI (`ci/summary.txt`, every job of `.github/workflows` run here, plus the Solid Primitives ports with
  `RX_PORTS_REFRESH=1` and then again): all pass except `bench/run.mjs --check --strict`. Its 2 problems are older and
  recorded since 2026-12-16: hand-written `.d.rx` words in `query-mutation` (27, recorded 26) and `sequential-awaits`
  (3, recorded 0). The first run (`ci/summary-run1.txt`) also failed `test-packages`, `vite-buildlib-abi` (a stale
  `tooling/rx-language-server/src/rxc.wasm` left by `npm pack` shadowed the fresh build), `ref-test` (S-action-5),
  four `crate` jobs (ref's `PARSE` against the crate's `STALE_PACKAGE`) and `frozen-read`; all are fixed above.
- Paired benchmark with the final compiler `4e917155` (`paired-final/`; `paired/` is the earlier `deb098ac` run): 40 edits
  per mode, 10/10 variants, 22/22 checks, 0 projected. Upstream 26 RX / 12 TS / 32 combined, native 21 / 10 / 28. 50
  rows identical to the second pass and to the first run. composition 78/78 (39 per mode), control 2/2. p01/p02 one
  listener open, none after close; p12 zero pending timers; p40 zero ticks after unmount; native p29 `[1,1,1,0]`; p24
  `EXPIRED_EVENT_FIELD` in both modes; p36 `DRAFT_IDENTITY` advice in both modes.

