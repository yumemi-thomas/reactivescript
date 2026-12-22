# Incorrect Solid programs RX still accepted: search, fixes and evidence (2026-12-13)

This round searched for Solid 2.0.5 programs that are wrong but that RX accepted: they compile without an error and
then lose an update, show a stale answer or crash. It started from [the follow-up](README.md), the spec, the
scenarios, `ports/audit` and the current code. The work is uncommitted in the shared checkout, on top of the existing
uncommitted work, which was left unchanged. Nothing was staged, committed, pushed or published. No benchmark
baseline was edited. No check was relaxed.

Every finding was first reproduced as a minimal `.rx` program, compiled with the real compiler and run in Chromium
against the runtime and Solid 2.0.5. Each one has a correct control program next to it.

## Findings

Severity: **high** means wrong data or a crash on an ordinary interaction. **Medium** means the result is wrong only
under a timing race. Classes: **S** = statically preventable (now a compile error). **R** = detectable at run time
only. **U** = not verifiable (we have to trust a declaration).

| # | What goes wrong | Severity | Class | Status |
|---|---|---|---|---|
| F1 | Lost update: a plain read-modify-write of a source that an action holds | high | S | fixed: `LOST_UPDATE` (AC-1h), with gaps listed below |
| F2 | An effect reads a reactive value outside its dependency list (`SNAPSHOT_IN_EFFECT`) | low–medium | S (advice) | still advice; your decision |
| F3 | JS writes into a store argument it was given | medium | R (dev) / U | dev warning (existing); rx-verify now refutes it for `pure` and non-`draft` rows |
| F4 | `await` in an effect's apply block was dropped by both emitters | high | S | fixed: `AWAIT_IN_EFFECT` (EF-3a) |
| F5 | `.then` / `.catch` / `.finally` on a promise in reactive code: an older answer can land last | medium | S on typed promises, U on untyped JS | fixed for known promises: `PROMISE_CALLBACK` (AC-1i) |
| F6 | `refresh v` on a caught equation (`v = await f() catch …`) crashed the app | high | runtime/emit bug | fixed in both emitters and the runtime |
| F7 | `affects v` on a caught equation never set `pending? v` | medium | runtime/emit bug | fixed together with F6 |

### F1 · Lost update under a hold (AC-1h, `LOST_UPDATE`)

`action like() { likes := likes + 1; await save() }`: three quick clicks show 1. The action holds its write until
`save` lands (AC-1). While a write is held, every read sees the committed value (H-10), so the second and third clicks
compute from 0. Plain Solid 2.0.5 does the same. The same loss happens in these cases:

- A write between two awaits loses updates in the same way.
- A handler that writes and then launches an action that awaits (`adopt.rx`: 3 clicks → 1). The handler's write
  becomes part of the action's held change.
- A plain handler write during a hold: a like is held, `likes := likes + 10` → 11 instead of 12.

The controls count every click: functional writes `likes := v => v + 1` reach 3 and 14. A write after the action's
last `await` is correct (14).

The rule: a plain write `x := e`, where `e` is computed from `x` (directly or through locals), is an error when some
action holds a write to `x` at an overlapping key. Both checkers compute this from per-run facts, so they agree:

- awaits and held writes;
- the actions a run calls, followed to a fixpoint (an action awaits if it calls one that awaits);
- inline `action { }` blocks;
- read-modify-writes.

These cases stay allowed: guesses (H-11), functional writes, and a write to a different key of a record
(`tags.b` while `tags.a` is held).

- **Corpus (4,597 `.rx` files):** fires in 23 October–November eval apps, all already refused for other codes. Each
  one is a true positive: a temporary id counter, a comment list, an issue list. It fires nowhere in examples, bench
  tasks or ports.
- **False negatives (not seen):**
  - an action that is imported, passed as a prop or passed as a parameter. Its awaits are not known in this module,
    so the writes of a run that launches it are not counted as held;
  - a value that reaches the write through an action's parameter (`set(x + 1)` with `action set(v) { x := v }`).

  Both are documented in AC-1h. Closing them needs an `awaits` fact on action signature rows (09 MO-3). That is the
  same kind of change as `keeps`/`lends`, and it was not done in this round.

### F2 · Snapshot in an effect: stays advice (decision needed)

`effect (a) { log(a, b) }` reads `b` without listing it, so a change of `b` alone does not re-run the effect.
`SNAPSHOT_IN_EFFECT` already reports it as advice. In the corpus, 175 files that are otherwise clean carry it. Many of
those reads are intended, for example a function prop called from the effect, or a value deliberately read only when
the trigger fires. Making it an error would refuse correct programs. It needs either your decision or a way to say
"read once on purpose" (for example `untrack(b)`). It is left as advice.

### F3 · JS writes into a store argument

When a JS function writes into a store row it was passed, Solid's development build warns
`STORE_WRITE_OUTSIDE_SETTER` and the production build silently ignores the write. So it is detectable at run time, and
only in development. The `.rx` side cannot see inside JS (U). What changed is the evidence gathered at the JS boundary
(see [JS boundary](#js-boundary-evidence)).

### F4 · `await` in an effect (EF-3a, `AWAIT_IN_EFFECT`)

Both emitters dropped the `await` in an effect's apply block. The rendered text became a Promise ("{}"). Even with a
correct lowering, the answers of two runs could land in either order. It is now a compile error. The message offers
two fixes:

- an equation, `v = await f(x)`;
- an action launched from the effect, `effect (x) { load($0) }`.

At run time, the launched-action form shows the later run's answer ("answer2"), and so does the integration app below.
No file in the corpus uses `await` in an effect.

### F5 · Promise callbacks (AC-1i, `PROMISE_CALLBACK`)

`effect (q) { fetchIt($0).then((r) => { shown := r }) }` showed the stale "answer1" when the first answer arrived
last. The callback runs outside any action, so there is no hold and no latest-wins. It is now refused on values the
checker knows are promises:

- a declared `Promise<…>` result;
- a server function;
- a `client` call.

A value of unknown type (an untyped JS result) is not checked. That is a trust assumption (U). No file in the corpus
uses these calls.

### F6, F7 · `refresh` and `affects` on a caught equation

For `v = await f() catch (e) => "failed"`, the compiled program reads `v` through a boundary accessor (`catchMemo`).
Both emitters passed that accessor to `refresh`. Solid refuses it with `INVALID_REFRESH_TARGET`, and the uncaught
error halted the app's reactivity (`REACTIVITY_HALTED`). `affects v` marked the accessor instead of the memo, so
`pending? v` stayed false.

The fix: `catchMemo` now takes the equation's memo as a fourth argument, and the runtime's `refresh` and `affects`
map the accessor back to that memo through a `WeakMap`. The change is in `ref/compile/emit.ts`,
`compiler/src/emit.rs`, `rt.ts` and `rt-web.ts`. The server build accepts the argument and ignores it. Scenario
[S-refresh-catch](../../../../scenarios/S-refresh-catch.md) covers it in all four runners.

A control removed the argument and the scenario fails. In the integration app, the same control produces 4 failures
(below).

### Probed and already covered (no gap found)

Each probe had a correct control:

- reactivity loss: seeding from a prop (`SNAPSHOT_INITIALIZER`);
- effect cycles (`EFFECT_RELAY_TEAR`);
- io in seeds and equations;
- derivation writes through records, arrays, ternaries, props, context, `map` and JS callbacks
  (`ACTION_CALLED_IN_OWNED_SCOPE`);
- instances made in actions;
- context with no provider;
- failure rows across re-exports, factories and context;
- disposers.

A runtime sweep combined `refresh`, `guess`, `affects`, keyed lists and `loading`. It behaved correctly apart from F6
and F7.

## JS boundary evidence

`rx-verify` (`tooling/rx-language-server/bin/verify.js`) now watches what a probe's call writes into its arguments:

- **The watch.** A deep proxy over plain objects and arrays records `set`, `delete` and `defineProperty`, with the
  path named from the parameter (`xs[0]`, `o.name`, `src.length`).
- **The checks.** A `pure` row whose two calls write into what they are given is a mismatch. A write into a parameter
  not declared `draft` is a mismatch.
- **Not watched:** class instances, frozen values and non-configurable properties. So the check can show that a
  declaration is false. It never shows that a declaration is true, and the "not contradicted" message now says so.
- **Tests:** six new checks in `tooling/rx-language-server/test/verify.js`: `sortCopy` is not contradicted;
  `sortInPlace` is a mismatch; `rename` is a mismatch; a class-instance write is not watched; `fillOk` passes;
  `fillDrain` is a mismatch. 75 pass, 0 fail.

**Ports.** The runner hash changed, so all 33 records were re-recorded. The statuses are identical. Only the hashes and
two "not contradicted" texts changed ([ports/audit/README.md](../../../../ports/audit/README.md)). Two port rows reach
the argument check, and neither writes. The coverage counts are unchanged: 625 open, 842 runtime-only.

## Integration app (SSR, hydration, package boundary)

[`correctness-integration/`](correctness-integration/) holds `app/main.rx`, a JS backend `app/api.js` declared by
`app/api.d.rx`, and `drive.mjs`.

**How it runs.** Both sides are compiled with the real `rxc app` and linked against:

- the Solid 2.0.5 install (`compiler/test/.out/router`);
- the runtime `dist`.

The server renders one app per request and streams it. Chromium hydrates it, in development and with production
conditions. The driver then checks the following:

- **Server failure path:** the server's quote fails, and the served HTML carries the caught answer. Hydration keeps
  it without asking the server again and without warnings. After hydration, the effect launches its action.
- **Refresh on a caught equation (F6):** a quiet re-ask (S-solid-26), then the new answer. A refresh that fails lands
  on the catch answer.
- **`affects` (F7):** `pending?` is true while the action runs, then the new answer shows.
- **Lost updates (F1, fixed form):** three quick likes are all counted, on the screen and on the server.
- **Latest wins (F4, fixed form):** a slower, older effect-launched action loses to a newer, faster one.
- **Typed error boundary:** a missing post shows the typed `Missing` error, and the app keeps reacting after it.
- **Refused variants:** both compile entries, `rxc app` and the compiler package's Node-API `app`, refuse:
  - the `LOST_UPDATE` variants (plain write in the action; handler write before launching);
  - the `AWAIT_IN_EFFECT` variant;
  - the `PROMISE_CALLBACK` variant.

**Results:**

- development: 19 passed, 0 failed;
- production: 19 passed, 0 failed;
- `CONTROL=1`, which rebuilds with the lowering from before the fix: 15 passed, 4 failed, all from
  `INVALID_REFRESH_TARGET`, as expected.

## Changed files (this round)

- Checkers (kept in parity):
  - `ref/src/infer.ts`, `ref/src/check.ts`: run facts, `lostUpdates()`, EF-3a, AC-1i;
  - `compiler/src/infer.rs`, `compiler/src/check.rs`: the same.
- Emit and runtime:
  - `ref/compile/emit.ts` and `compiler/src/emit.rs`: the 4th argument to `catchMemo`;
  - `ref/compile/rt.ts`, `rt-web.ts`, `rt-server.ts`;
  - `runtime/dist` rebuilt.
- Spec and docs:
  - `spec/06-stores.md` (AC-1h, AC-1i);
  - `spec/02-core.md` (EF-3a);
  - `spec/99-diagnostics.md`;
  - `guide/diagnostics.md` (LOST_UPDATE, PROMISE_CALLBACK, AWAIT_IN_EFFECT, each with a before and after example).
- Scenarios (new): `scenarios/S-infer-8.md` (frames, 5 `LOST_UPDATE` rejects, 1 `PROMISE_CALLBACK`,
  1 `AWAIT_IN_EFFECT`, one accepted control) and `scenarios/S-refresh-catch.md`.
- JS boundary:
  - `tooling/rx-language-server/bin/verify.js` and `test/verify.js`;
  - `ports/*/src/*.verified.json` (33, re-recorded);
  - `ports/audit/README.md`.
- Builds: rxc, the Node-API binding and the wasm were rebuilt.

## Checks

| Check | Result |
|---|---|
| ref `npm test` | 239 PASS, 0 FAIL |
| ref oracle / compiled | 224 pass, 0 fail each, 5 recorded divergences (unchanged) |
| ref ssr / types / typecheck | pass (exit 0) / 307 pass, 0 fail / clean |
| `cargo test --release` | all ok |
| ref `npm run crate` (default, `--spa`, `--whole-program`, `--editor`) | 1051/1051 each |
| ref `npm run crate -- --lower` | 328/328, 1188 source maps |
| rx-verify tests | 75 passed, 0 failed |
| ports/audit (check, rows, static, verify, lifetime, generated) | pass: 0 mismatches, 625 open, 842 runtime-only |
| integration app | 19/19 development, 19/19 production, control 4 failures as expected |

### Suite results

These suites ran after the last code change, one after another on the shared machine (load 2.6–5.7):

| Suite | Result |
|---|---|
| `crate --project` | 419/419 programs, 789 files, 21,122 mappings onto `.rx`, all holding |
| compiler `npm test` (Node-API) | 13 ✓ |
| runtime `npm test` | pass (exit 0) |
| `compiler/test/drafts.mjs` | 30 passed |
| `compiler/test/ssr-held.mjs` | 17 passed |
| `compiler/test/confined.mjs` | pass |
| `compiler/test/ssr-router.mjs` | pass |
| language-server `npm test` | all blocks pass (verify 75/75, lifecycle, reactive, async) |
| `bench/editor.mjs` | 1051/1051 parsed and checked |

`RX_NO_CACHE=1 node bench/run.mjs --check --strict` gives the same results as before this round. Nothing new failed:

- accepted 72/72, types 108/108, runtime 121/121, bad caught 110/111, unrepresentable 8/8;
- the one missed bad case is the known B4 (ssr-divergence: Solid adopts the server's text without comparing);
- `--check` reports the two word-gate problems already waiting for your decision (query-mutation 29 vs 26 words,
  sequential-awaits 3 vs 0).

`bench/scorecard.json` was not edited.

## Remaining risks and decisions needed

Items 1, 5 and the B4 miss are addressed by the second round, in [SAFETY-2026-12-13.md](SAFETY-2026-12-13.md).

1. **LOST_UPDATE gaps.** Actions launched across modules, props or parameters, and the setter-through-action form,
   are not seen. Proposed fix: an `awaits` row on action signatures, and following values through action parameters.
   Not built in this round.
2. **SNAPSHOT_IN_EFFECT** stays advice (F2). Making it an error needs your decision, plus a way to mark an intended
   one-time read.
3. **Untyped JS promises** escape `PROMISE_CALLBACK`, and JS writes into store rows are caught only by the development
   warning or by an rx-verify probe that exercises them. Both are trust in `.d.rx` words.
4. **`pure` on a server query** is a declaration we trust. The integration app marks `loadQuote` `pure`, although
   its server counts calls. rx-verify would flag that only if a probe showed two different answers.
5. **Word gate** (from the earlier round): the `query-mutation` and `sequential-awaits` baseline decision is still
   yours. No benchmark baseline was edited.
6. **Not run in this round:** the `rxc build --lib` step of `ports/audit/test.mjs`, because it rewrites the ports'
   `dist` in the shared checkout. Also, browsers other than Chromium.
