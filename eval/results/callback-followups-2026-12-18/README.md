# Callback follow-ups: returned closures, field precision, depth limits (2026-12-18)

The three items left open by `eval/results/callback-bounds-2026-12-18/README.md` and
`eval/results/package-fixes-2026-12-17/README.md`:

1. a callback called by a closure a callee **returns** (`defer(bump)()`) was not followed;
2. a record receiver was **not narrowed to the field called**: a writer or keeper in another field was refused too;
3. **extreme nesting and chains** overflowed the stack of `rxc`, the editor's WebAssembly build and the reference, or
   ran for tens of seconds. The "records 64 deep" bounds budget failed under load.

Both checkers (the crate and `ref/`) were changed in the same way. Nothing was staged, committed or published. No
earlier evidence directory was written. Every file this run wrote is in this directory, apart from the source, test
and doc edits listed below. The baseline ("before") is the `rxc` built from the tree as it stood when this work began
(the callback-bounds state, signature version 6; sha256 `104f43f3…a348e310`), plus a copy of `ref/src` taken at the
same moment. `ref-change.diff` is the reference's whole change against that copy. There is no single crate diff,
because the crate's starting tree was not snapshotted apart from the uncommitted work under it. The crate's changes
are listed below, file by file.

## 1. Returned closures (C-3) — fixed

A fn's result already carries what calling it runs (its value's `runs` and `answers`). Calls through results are now
followed: `defer(bump)()`, `let d = defer(bump); d()`, `curry(bump)()()`, `apply(() => defer(bump)())`,
`mkRec(bump).run()`, `[defer(bump)].forEach(f => f())`, `invoke(defer(bump))`, `return defer(bump)` as an effect's
cleanup, and others (22 shapes in `compiler/test/safety.mjs`, local and through a two.rx barrel). Each is
EFFECT_WRITES_OWN_SOURCE in an effect that reads what `bump` writes. The 17 controls stay accepted: never called, called
from a handler (`later`), kept, ignoring (`deferIgnore`), one level short (`curry(bump)()`), or the other field
(`mkRec(bump).skip()`). Retention through a returned closure (`keepVia(register, () => n)()`) is REGION_ESCAPE.
Installed packages: `compiler/test/contracts.mjs` builds a leaf with `defer`, re-exports it through two barrels, and
checks `defer(bump)()` refused and `defer(bump)` accepted. When the leaf's answer stops calling its argument, the
barrels are STALE until rebuilt, then accepted, then refused again once it is restored.

## 2. Receiver precision (C-3 `invokes`, O-4b `relays`) — fixed, conservatively

A fact now names the part of a parameter called. A position is `At` = (parameter, path of up to 8 keys): `"*"` for a
computed key and `"()"` for what calling the part answers. Signatures are **version 7**:
`invokes([[0,["k"]],1])`, `relays([[0,0,1,["send"]]])`. A version 6 package is STALE_PACKAGE (rebuild).

- The path is built syntactically (`parts_at` / `partsAt`): record fields by key, list items, `?:` / `??` / `||` /
  `&&` branches, `let` and equation aliases, and an expression closure at `"()"`. Fn results go through their
  summaries (`param_calls`).
- A part that cannot be named widens to what holds it, never narrower than the program: a computed key is every
  field; a spread or computed key in the record written at the call can be any field; a path cut at 8 keys names
  everything below; an unreadable value is every function it holds.
- Parameters reached through a record (`o.get()()`, `pick(o)()`, `let g = o.get(); g()`, `[o][0]()`,
  `same(o)()`) were missed by both checkers before. They are followed now.
- **One coarse rule**: a parameter handed to a callee that is itself a parameter (`hof(o, f) { o(f) }`) counts as
  called. Before, it counted as not called (unsafe: `hof(invoke, bump)` was accepted). Now `hof(ignore, bump)` and
  `hof(keep, bump)` are refused too (`adversarial/conservative.txt`), a new false-positive class in place of a
  soundness hole.

Paired unsafe/safe rows (each unsafe row beside a safe one that moves the writer or keeper to another field):
`reach`, `reachF`, `reach2` (nested), `reach3` (alias), `hand`, `handF`, records through `let`, a choice, a spread,
`o.k()` on a local, `twice`, a 10-deep path, `hofK`, `got`, `viaPick`, and four relay pairs. Then unsafe-only rows
for the widened cases (computed key, whole argument called, nested aliases, a literal `o["k"]`, a fn's record,
`wrapped`, `hof`). Installed: `contracts.mjs` checks `reach`/`relay` through two barrels, a field swap k→j (STALE, then
flipped verdicts), and a version 6 leaf refused.

## 3. Depth limits (11 CP-9) — fixed

- **CP-9a `NESTING_TOO_DEEP`**: both parsers count nesting levels (brackets, operators, closures, blocks, markup) and
  refuse past 256, before anything walks the tree.
- **CP-9b `ANALYSIS_TOO_DEEP`**: an inference opened past 256 others refuses the module, once, withdrawing what was
  said before the cut. This covers values, named-function calls, a name's rows, failures and changes, and the
  name-confinement walk `tainted` (which had no bound: a 10,000-fn chain overflowed even after the other guards).
  A module that imports a cut module is refused at the import, transitively. Before this, the editor's per-file
  `analyze` showed the importer clean while the program was refused (`wasm-limits.txt`, "fn chain 129").
- **CP-9c**: native checks run on a 256 MB-stack thread. The WebAssembly build links a 64 MB stack (`build.rs`,
  `-zstack-size`); with the default 1 MB, a 128-fn chain trapped.
- Inferences are shared while nothing they read can change (`Frozen`: each top-level value and named-fn summary is
  computed once per window). This is what took a 128-fn chain from 27 s to under 0.4 s.
- The remedy the message gives was checked (`split.txt`). Moving part of a chain into another module works: a 200-fn
  chain and records 200 deep are checked. Splitting it inside one module does not.

Real code stays far below both limits. Parse nesting is at most 28 of 256 over the 581 parseable modules in the tree
(`real-nesting.txt`). Inference depth is at most 48 of 256 over 5,075 `.rx` files (`real-infer-depth.txt`, measured
with a temporary debug print since removed, so `real-infer-depth.sh` does not run on the final build).

### Paired timings (`stress.mjs`, 86 cases; `stress-before.*` on the baseline, `stress-after.*` on the final build)

Both runs used the same script. Baseline: 13:17–13:25, load 3.3–12.0 (other projects raised it during rows 4–10).
Final: 14:33, load 5.8–6.5, on the build after the last edit (`final.sh`). The load column is per row. Times are
wall-clock milliseconds for one process. The machine has 14 cores.

| Case | before crate | before ref | after crate | after ref | load b/a |
|---|---|---|---|---|---|
| nested closures 61 (the limit) | 399 C-3 | 432 C-3 | 45 C-3 | 68 C-3 | 3.5 / 6.5 |
| nested closures 200 | 17,714 C-3 | killed at 30 s | 3 NESTING | 2 NESTING | 3.5 / 6.5 |
| nested closures 1000 | crashed (stack) | stack overflow | 3 NESTING | 2 NESTING | 11.2 / 6.5 |
| returned closures 83 (the limit) | 5,243 **accepted** | 21,907 **accepted** | 913 C-3 | 1,099 C-3 | 12.0 / 6.5 |
| returned closures 100 | 8,683 **accepted** | killed at 30 s | 3 NESTING | 2 NESTING | 7.9 / 6.3 |
| nested parentheses 5000 | crashed (stack) | stack overflow | 3 NESTING | 2 NESTING | 3.9 / 6.3 |
| a sum 1000 | 8 accepted | 32 accepted | 3 NESTING | 2 NESTING | 3.9 / 6.3 |
| a sum 5000 | crashed (stack) | stack overflow | 3 NESTING | 2 NESTING | 3.9 / 6.3 |
| nested statement closures 300 | 1,069 C-3 | stack overflow | 3 NESTING | 2 NESTING | 3.9 / 6.3 |
| call chain 250 (the limit) | 211 C-3 | 3,084 C-3 | 33 C-3 | 50 C-3 | 3.8 / 6.3 |
| typed arrows 250 (the limit) | 764 accepted | 656 accepted | 26 accepted | 62 accepted | 3.9 / 6.4 |
| nested markup 1000 | crashed (stack) | stack overflow | 3 NESTING | 1 NESTING | 3.9 / 6.3 |
| fn chain 64 | 4,973 C-3 | 2,198 C-3 | 107 C-3 | 142 C-3 | 3.7 / 6.4 |
| fn chain 128 | 27,197 C-3 | 11,625 C-3 | 392 C-3 | 367 C-3 | 3.5 / 6.4 |
| fn chain 129 | 27,417 C-3 | 11,683 C-3 | 26 TOO_DEEP | 28 TOO_DEEP | 4.0 / 6.4 |
| fn chain 400 | crashed (stack) | stack overflow | 24 TOO_DEEP | 51 TOO_DEEP | 3.9 / 6.4 |
| fn chain 10000 | crashed (stack) | stack overflow | 6,419 TOO_DEEP | 5,406 TOO_DEEP | 3.9 / 6.4 |
| fn chain 128, ignored | 6,422 accepted | 2,467 accepted | 102 accepted | 102 accepted | 3.9 / 6.3 |
| closure chain 84 | 9,118 C-3 | 5,028 C-3 | 707 C-3 | 388 C-3 | 3.7 / 6.3 |
| closure chain 200 | killed at 30 s | killed at 30 s | 645 TOO_DEEP | 337 TOO_DEEP | 3.8 / 6.3 |
| closure chain 1000 | crashed (stack) | killed at 30 s | 5,353 TOO_DEEP | 2,713 TOO_DEEP | 3.4 / 6.0 |
| records 64 deep | 122 accepted | 409 accepted | 124 accepted | 409 accepted | 3.3 / 6.1 |
| records 127 deep | 420 accepted | 1,503 accepted | 413 accepted | 1,483 accepted | 3.3 / 6.1 |
| records 128 deep | 406 accepted | 1,529 accepted | 314 TOO_DEEP | 1,044 TOO_DEEP | 3.3 / 5.8 |

Across all 86 cases: before, 28 as expected, 18 crate crashes or kills and 27 reference stack overflows or kills;
after, 86 as expected, with no crash, kill or overflow. Native stack needed (`stress-8mb-stack.txt`): every case
passes with 8 MB. With 4 MB, one overflows (call chain 250); with 2 MB, ten do. WebAssembly (`wasm-limits.txt`,
final build, load 4–5): no traps. The 10,000-fn chain is refused in 11.9 s and the 1,000-closure chain in 14.6 s.
The editor's `analyze` of main.rx shows the refusal of an imported chain, where it showed "accepted" before the
importer refusal was added. `analyze` of lib.rx alone accepts a closure chain of any length (84, 85, 1,000) because
nothing in lib.rx calls the closures; the depth is reached only at main.rx's call, so that is where the chain is
refused. A fn chain is refused already in lib.rx, where each name's value reads the next.

### The "records 64 deep" budget

It costs the same in both builds: 122 ms before (load 3.3) and 124 ms after (load 6.1). Its earlier failures (294 ms at load
37–42 in callback-bounds) measured the run queue, not the work. `ref/bounds.ts` now measures the crate's CPU time
(user + sys from POSIX `time -p`, or the wall clock if `/usr/bin/time` is missing) and re-measures a miss twice,
keeping the least. Results: 120 ms CPU / 130–132 ms wall at load 3–5 on the final build (`logs/bounds.log`,
`logs/bounds-final.log`), and 130 ms CPU / 148 ms wall with 28 busy loops on the 14 cores
(`logs/bounds-contended.log`). The contended run was on the build before the importer refusal and the layering
refactor, neither of which touches this case, and was not repeated.

## What changed (files)

- **Crate**:
  - `value.rs`: `At` and `Relay` with paths, join and cover.
  - `signature.rs`: version 7, the path forms, `ModSig.cut`.
  - `check.rs`: CP-9b refusal and `cut_imports`.
  - `check/depth.rs` (new): the depth part.
  - `check/sharing.rs` (new): `Frozen` and closure text.
  - `check/runs.rs`: `parts_at`, `parameter_parts`, `param_calls`, invokes at paths, launches through parts.
  - `check/stores.rs`: relays at paths, `receiver_kept`.
  - `check/types.rs`, `rows.rs`, `failures.rs`, `peeks.rs`: depth guards and sharing.
  - `check/confine.rs`: `tainted` bounded.
  - `check/imports.rs`, `blocks.rs`, `report.rs`, `type_views.rs`.
  - `scan.rs` and `parse.rs`: `NEST_LIMIT`.
  - `stack.rs` (new): `on_big_stack`, moved out of `lib.rs`.
  - `main.rs`, `node.rs`: check on the big stack.
  - `editor.rs`: the cut in the incremental cache key; the signature carries the cut.
  - `packages.rs`: version 7 fixtures.
  - `build.rs`: the wasm stack.
- **Reference**: `ref/src/check.ts`, `parse.ts`, `signature.ts`, `value.ts` (`ref-change.diff`).
- **Tests**:
  - `compiler/test/safety.mjs`: the follow-ups section (208 rows) and the CP-9 rows and asserts.
  - `compiler/test/contracts.mjs`: two-barrel installs, field and answer swaps, the version 6 leaf.
  - Version 7 fixtures: `compiler/test/packages.mjs`, `compiler/tests/cli.rs`, `ref/focused-controls.ts`,
    `ref/signatures.ts`, `ports/solid-primitives/test.mjs`, `tooling/rx-language-server/test/run.js` and
    `incremental.js`, `scenarios/S-action-5.md` (digests recomputed).
  - `incremental.js` also gains the cut-import editor test.
  - `ref/bounds.ts` measures CPU time.
- **Docs**:
  - spec 02 C-3, 03 O-4b, 09 MO-3, 11 CP-9 (new), 14 §9.5, 99;
  - `guide/diagnostics.md`: EFFECT_WRITES_OWN_SOURCE, plus new NESTING_TOO_DEEP and ANALYSIS_TOO_DEEP sections;
  - `guide/packages.md`;
  - `CHANGELOG.md`.

## Diagnostic changes (what a user sees differently)

- **Newly refused, rightly** (each was accepted before, by both checkers): the returned-closure and
  record-reached shapes above, and a parameter handed to a parameter (`hof(invoke, bump)`).
- **Newly accepted, rightly**: a writer or keeper in a field the callee does not call (`reach({ k: () => 0, j: bump
  })`), in both checkers.
- **Newly refused, conservatively**: `hof(ignore, bump)` and `hof(keep, bump)`, where the callee handed in only
  ignores or keeps (`adversarial/conservative.txt`; both were accepted before, for the wrong reason).
- **Newly refused for depth** (each checked before, in under half a second): a sum of 252+ terms, 125+ nested `if`s,
  251+ nested choices, 126+ nested arrays or records written inline, and records nested 128 deep through named
  equations (`records 128 deep`: 406 ms before). Also a fn chain of 129–399 and a closure chain of 85–199, which
  were checked correctly but slowly before (27 s at 129 fns).
- **New message**: an importer of a module refused for depth gets ANALYSIS_TOO_DEEP at the import line.
- **Signature version 7**: every package built at version 6 is STALE_PACKAGE until rebuilt.

## Precision and correctness counts

| Set | Rows | Before (wrong in either checker) | After |
|---|---|---|---|
| `compiler/test/safety.mjs` follow-ups section (`followups-count.mjs`) | 208 | 102 in each checker (68 unsafe accepted, 34 safe refused) | 0 |
| `adversarial/field.mjs` (paired field rows) | 66 | 26 (all safe refused) | 0 |
| `adversarial/adv.mjs` (aliases, choices, spreads, dynamic keys, joins) | 30 | 12 (8 unsafe accepted, 4 safe refused) | 0 |
| `adversarial/hof.mjs` (higher-order) | 26 | 22 (18 unsafe accepted, 4 safe refused) | 0 |
| `adversarial/ret.mjs` (returned closures, controls, retention) | 94 | 50 (all unsafe accepted) | 0 |
| `adversarial/unk.mjs` (functions held by a source: known limitation) | 8 | 8 | 8 (unchanged) |

Both checkers agree on every row in both builds, except where a crash ended a row (none in the final build).

### Real code (`realcode.mjs` → `realcode.json`)

Every `.rx` source under ports/, examples/, bench/ and packages/ (5,075 files, `.cache` copies included) was checked
as an entry by the baseline and the final `rxc`, four workers at a time. Neither build can read the other's signature
version: 369 files were refused by version on the baseline (they read this tree's version 7 dists) and 152 on the
final build (stale version 6 copies under `.cache`). Those are marked VERSION and set aside. Of the other **4,706
files, 0 changed verdict**. The generated suites show no precision change either: props:extended at seeds
2 / 3 / 2027 × 10,000 wrongly refused 263 / 285 / 272 (as in package-fixes-2026-12-17 and callback-bounds), and
handlers 63 / 417 / 401 (as in callback-bounds). The timing totals in `realcode.json` are not a performance result: a
version refusal ends a check early, on either side.

## What ran on the final build

Final build: rxc, the Node addon and the wasm32 build were rebuilt after the last source edit. The 7 dists were
rebuilt and are byte-identical to the build before (`final.sh` compares their hashes). No stale
`tooling/rx-language-server/src/rxc.wasm` was present. Everything ran through `final.sh` (about 13:50–14:35, load 2.7–20.5,
mostly 4–6). Summary: `logs/final-summary.txt`.

| Check | Result | Log |
|---|---|---|
| `parity.sh`: ref typecheck; crate, --spa, --whole-program, --lower, --project, --editor, --nodes/--types (1,681 programs each); signatures (11,107 programs); equiv 219/219; props (42 wrongly refused, as before); props:extended (10, as before); bounds 16/16; soundness 852/852; focused | all exit 0 | logs/parity-summary.txt, logs/*.log |
| handlers (default; seed 2 × 10,000; seed 3 × 10,000 modules) | **stalled once** (see below); rerun exit 0: 0 missed, 0 parity differences, 0 crashes | logs/handlers-stalled.log, logs/handlers-rerun.log |
| `suites.sh`: compiler-node, safety (1,100 programs), contracts, packages, drafts, followup, confined, runtime-abi, abi, build-lib, edits, edits-controls (1000), vite-cache, ssr-text, ssr-setup-wait, ssr-module-host, ssr-host-state, ssr-held, `bench/run.mjs --check --strict` | all 19 exit 0 | logs/suites-summary.txt |
| `cargo test --release` | 87 passed, 0 failed | logs/cargo-test.log |
| ref `npm test` | 313 PASS, 0 FAIL | logs/ref-test.log |
| tooling/rx-language-server `npm test` (14 scripts, incl. the new cut-import test) | exit 0 | logs/language-server.log |
| port tests: solid-primitives, tanstack-solid-query, tanstack-solid-router, ui-sdk, formisch, kobalte | all exit 0 | logs/port-test-*.log |
| props:extended seeds 2 / 3 / 2027 × 10,000 | 0 refusals missed; 263 / 285 / 272 wrongly refused (unchanged) | logs/props-extended-seed*.log |
| package-fixes harness (`package-fixes-rerun/`): 67 programs, 5 isolated layouts, swaps, browser runs | all as expected | logs/package-fixes-rerun.log, package-fixes-rerun/*.json |
| `stress.mjs` (86 cases), 8 MB stack | 86/86; 86/86 | stress-after.*, stress-8mb-stack.txt |
| `wasm-limits.cjs`, `split.mjs`, `followups-count.mjs` (208), adversarial sets | no trap; as described; 0 wrong; 0 wrong except `unk` (8, the limitation) | wasm-limits.txt, split.txt, followups-after.txt, adversarial/*.txt |
| `realcode.mjs` | 0 of 4,706 verdicts changed | realcode.json |

**The handlers stall.** In the final pass, the third handlers run stalled at its first batch. `rxc conform` (pid
67674) had used 0 s of CPU and was blocked reading stdin. Node's `execFileSync` was polling `kevent` without writing
its input (both processes were sampled). After ~17 minutes I killed the rxc child, and the step failed (exit 1, logged
in `handlers-stalled.log`). Rerun on its own with the same build, it passed in 44 s, with numbers identical to
callback-bounds. Its two earlier runs in this session (before the final edits) also passed. I read this as a
pipe-level stall between Node 26.13 and the child, not the analysis, but I did not reproduce it.

**A failure found and fixed during the final pass.** The first final pass failed `cargo test`. The layering tests
(`compiler/tests/layers.rs`) require each piece of the checker's state to be owned by a part in `check/`, and every
module to use only modules (not a function of `lib.rs`). Six new `Checker` fields (depth, sharing, the importer cut)
broke the first rule; `on_big_stack` in `lib.rs` broke the second. They moved into `check/depth.rs`,
`check/sharing.rs` and `stack.rs`. Everything above was then rerun from the start on the rebuilt binaries.

## Limitations (not fixed; disclosed)

- **A function held by a source** (`source f := …` then `$1()` / `reach($1)` / `$1.k()` in an effect) is not followed
  for C-3 or O-4b, as before (`adversarial/unk.txt`, 8 rows missed in both builds and both checkers).
- **An action that returns a part of its parameter** is not followed into the caller's call of that answer (fns are).
- **A list method's copy followed by a call of its item's answer** is cut to the whole list (conservative).
- **The parameter-to-parameter rule** is coarse (above): it may refuse a correct program.
- **Far past the limits**, both checkers refuse, but the line of the first expression past the limit may differ
  between them (a 1,000-fn chain: crate line 199, reference line 133), so safety.mjs pins only the boundary rows. The
  reference's JavaScript-stack fallback (a `RangeError` caught as a refusal) reports line 1.
- **Cost past the limits**: still superlinear in places. A 10,000-fn chain takes 6.4 s natively (crate) and 11.9 s in
  the WebAssembly build to be refused, and a 1,000-closure chain 5.4 s and 14.6 s (final run, load 6.0–6.5).
- **The editor's cache key** now includes whether an import was cut. The incremental test passes with or without
  that key, because a cut module's export summaries change anyway, so the key is defence in depth and not separately
  exercised.
- **Paired timings** ran at load 3.3–12.0 for the baseline (rows 4–10 at 7.9–12.0, other projects) and 5.8–6.5 for
  the final build. The final pass (builds, parity, suites, tests) ran at loads 2.6–20.5, so its wall times are not
  performance evidence.
- **The baseline binary is not kept** (deleted with the scratch files; only its sha256, above). Its tree was
  uncommitted work, so it cannot be rebuilt from a commit; the reference's baseline can be recovered by reverse-applying
  `ref-change.diff`, the crate's cannot.

## Reproduce

From the repository root, after `cargo build --release` (rxc), the wasm32 build, `npm run build` in `compiler/` and
the dists:

```sh
BEFORE=<baseline rxc> sh eval/results/callback-followups-2026-12-18/final.sh       # everything below "What ran"
node eval/results/callback-followups-2026-12-18/stress.mjs                          # OUT=<file> for JSON
RXC=<baseline rxc> ROOT=<baseline checkout> node eval/results/callback-followups-2026-12-18/stress.mjs
RX_STACK_PROBE=8388608 node eval/results/callback-followups-2026-12-18/stress.mjs --rust-only
node eval/results/callback-followups-2026-12-18/wasm-limits.cjs
node eval/results/callback-followups-2026-12-18/split.mjs
node eval/results/callback-followups-2026-12-18/real-nesting.mjs
RXC=<rxc> [REF=<ref dir>] node eval/results/callback-followups-2026-12-18/followups-count.mjs
node eval/results/callback-followups-2026-12-18/adversarial/try.mjs ./field.mjs     # adv, hof, ret, unk, conservative
```
