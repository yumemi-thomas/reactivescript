# Callback analysis depth limits (2026-12-18)

The next step recommended in `eval/results/package-fixes-2026-12-17/README.md`: callbacks past the bounded
traversals of C-3 (`invokes`, feedback) and O-4a/O-4b (keeps, relays) were taken as not called and not kept, so
unsafe programs were accepted with no diagnostic. Both checkers (crate and `ref/`) did this in the same way.
Nothing was staged or committed. The earlier evidence directories (package audit, package fixes, reviews) were not
touched.

## What was wrong (before, both checkers, identical)

Every row below was **accepted** where EFFECT_WRITES_OWN_SOURCE (feedback) or REGION_ESCAPE (a keeper outlives its
region) is due. The failures appear locally and through a re-exporting barrel.

| Shape | Old cutoff | First wrong depth |
|---|---|---|
| `apply(() => … apply(bump))` nested in an effect reading `count` | 8 closure levels (`invoked_in`/`follow`/`launch` depth) | 9 |
| an fn / an action whose parameter is called inside nested closures | same | 9 |
| named closures each handing the callback on (`let c1 = (f) => c0(f)`) | same | 5 |
| a callback held down a record / list / receiver (`o.k0.k1.k2.k3.k4()`, `pack(o, () => n)`) | 4 × `select("*")` field/item levels | 5 |
| `let m1 = m0.k` member alias chains | `callee_named` 8 hops, `relay_parameter` 16 | 16 |
| names for one closure (`let a1 = a0`) | `closure_of` 16 | 15 |
| a prop named through equations (O-4a lending) | 8 hops | 9 |
| a chain of actions `q0(f) → q1(f) → … → f()` | `invokes` fixpoint capped at 64 rounds | 65 |
| an exported expression closure (`export apply = (f) => f()`), `pass(apply)(bump)`, `mk().run(bump)` | value rows carried no `invokes` | any |

`probe-before.txt` shows the before build missing 101 of 356 probe cases: the 93 rows above, plus the 8 returned-closure
rows of the known limitation (below). `safety-bounds-before.json` shows the new safety section on the before build:
51 of 132 runs wrong in each checker, the same 51 in both, and every control right.

## What changed (`change.diff`: runs.rs, stores.rs, value.rs, signature.rs and their ref counterparts)

No limit was raised; every cutoff was replaced by a bound on the input's own size:

- **Closures are entered once each.** `invoked_in`, `follow` and `launch` use a work list with an `entered` set
  instead of a depth counter. Recursive and mutually recursive bodies terminate because a closure is never entered
  twice; wide or deep nests cost one visit per closure.
- **Values are read at every depth.** The receiver keeps (`receiver_kept`) and the relayed parts (`launch_parts`)
  walk a value summary's fields through `Value::held` / `each_held` (an explicit stack). The summaries were already
  bounded (LOCAL_NODES 512 / MAX_NODES 256, with `opaque` past that), so deep data costs no more than the summary
  it already had. Data nothing calls or keeps is never refused. A keeper deep in a value now gets the lifetime of
  the part that holds it, not the shortest one beside it.
- **Alias chains end where a name repeats.** `relay_parameter` and `closure_of` keep a set of names already seen.
  `callee_named` (ref: `calleeNamed`) is bounded by the number of names in the scope, not by 8.
- **The `invokes` fixpoint runs until nothing grows.** It covers fns, actions, statement arrows and every expression
  closure, each summarized once (two bodies under one node are joined). Nodes are ordered callees first (an
  iterative DFS, so a long chain settles in one round). Slots only grow (sets of parameter positions), so the
  rounds are bounded by 1 + Σ arity. If the bound were ever reached without settling, every slot would be set to
  "calls all its parameters" (a conservative refusal, never an acceptance). An expression closure that was not
  summarized counts as calling all of its parameters.
- **An expression closure's `invokes` is part of its value**, so it reaches importers through value rows
  (spec/09). The signature version is now **6**: rows built before lack it, and packages built at version 5 are
  STALE_PACKAGE until rebuilt.

Docs: spec/02-core.md (C-3 "No depth limit"), spec/03-regions.md (O-4b "At any depth"), spec/09-modules.md
(value rows, version 6), spec/11-compiler.md, spec/14-analysis.md §9.5, guide/packages.md, guide/diagnostics.md,
CHANGELOG.md. Fixtures that name a signature version moved from 5 to 6 (language-server tests, packages.mjs,
ref/focused-controls.ts, ref/signatures.ts, the solid-primitives port test, cli.rs, packages.rs). The five digests of
scenarios/S-action-5.md were recomputed (the old ones were first checked to reproduce from the v5 text).

## Permanent regressions

- **`compiler/test/safety.mjs`, "bounds" section** (both checkers, local and through `two.rx`):
  - Unsafe rows at, below and above each old cutoff: nested closures, fn nests and action nests at 1/8/9/24; closure
    chains at 4/5/12; field, item and receiver depth at 4/5/12.
  - Unsafe rows at, below and above each alias limit: member alias chains at 16/17/30; closure alias chains at
    14/15/30; prop alias chains at 8/9/20.
  - Other unsafe rows: action chains at 64/65/130; a wide record of 300 fields; a recursive fn; mutual actions; an
    exported closure, the same selected through `pass()`, and a made record's closure.
  - Controls that stay valid: nothing written, deferred, `handler`, an fn that ignores its callback, capture-free,
    unrelated deep data and same-region (all at 9/24 or 12); a never-called chain of 130; ignore variants of the
    recursive, exported and made-record rows.
  - 766 programs pass in both checkers.
- **`compiler/test/contracts.mjs`**: installed packages `test-dleaf` → `test-done` → `test-dtwo` (two re-export
  barrels). It covers 12 nested closures, `nest()`, a 70-action chain, and `reach`/`pack` at 12 levels. Its
  signatures say `invokes([0])`. When `run` changes from ignoring its callback to calling it, the barrels go
  STALE_PACKAGE until both are rebuilt, and the program is then refused. A leaf at version 5 is STALE_PACKAGE.
- **`ref/bounds.ts`**: 8 callback cases (closures 40 deep, an fn's closures 40 deep, 130 actions, fields 48 deep,
  64 member aliases, 64 closure aliases, one of 400 fields, fields 48 deep never called), each with a time budget.

## What ran (final build: rxc, Node addon, wasm and all 7 dists rebuilt after the last edit)

| Check | Result | Log |
|---|---|---|
| ref `npm run typecheck` | exit 0 | logs/typecheck.log |
| `parity.sh`: crate, --spa, --whole-program, --lower, --project, --editor, --nodes/--types | all exit 0 | logs/crate*.log, parity-summary.txt |
| signatures, equiv (219/219), props (42 wrongly refused, as before), props:extended (10, as before) | exit 0 | logs/ |
| handlers (default; seed 2 × 10,000; seed 3 × 10,000 modules), soundness, focused | exit 0 | logs/ |
| `npm run bounds` | 15/16; the 8 new cases pass; **records 64 deep** misses its 200 ms budget under load (see Performance) | logs/bounds-final.log, logs/bounds.log |
| `suites.sh`: compiler-node, safety, contracts, packages, drafts, followup, confined, runtime-abi, abi, build-lib, edits, edits-controls (1000), vite-cache, ssr-text, ssr-setup-wait, ssr-module-host, ssr-host-state, ssr-held | all 18 exit 0 | logs/suites-summary.txt |
| `bench/run.mjs --check --strict` | exit 0: "as bench/scorecard.json, or better; every failure is a documented one" | logs/bench-strict.log |
| `cargo test --release` | 87 passed, 0 failed | logs/cargo-test.log |
| ref `npm test` | 313 PASS, 0 FAIL | logs/ref-test.log |
| tooling/rx-language-server `npm test` (14 scripts, fresh wasm, no stale `src/rxc.wasm`) | exit 0 | logs/language-server.log |
| port tests: solid-primitives, tanstack-solid-query, tanstack-solid-router, ui-sdk, formisch, kobalte | all exit 0 | logs/ports-tests-summary.txt |
| props:extended seeds 2 / 3 / 2027 × 10,000 | 0 refusals missed; 263 / 285 / 272 wrongly refused, identical to package-fixes-2026-12-17 | logs/props-seeds-summary.txt |
| package-fixes harness rerun (`package-fixes-rerun/`): 67 programs, 5 isolated layouts, swaps, browser runs | all as expected | logs/package-fixes-rerun.log, package-fixes-rerun/*.json |
| `probe.mjs` before / after | before 101/356 unexpected; after 8/356 (only the R rows); 0 Rust/ref disagreements and 0 refused controls in either | probe-before.*, probe-after.* |
| `realcode.mjs` (before = this tree with the checker edits reversed, version 6; after = final) | 5,075 `.rx` files: **0 verdicts changed** | realcode.json, logs/realcode.log |

Rebuilding the 7 dists after the last (union-of-bodies) edit produced byte-identical output.

## Precision

- **Probe** (356 cases: each depth of each shape plus its control, local and through a barrel): before, 93 unsafe
  cases accepted past the cutoffs; after, 0. Controls were right in both builds (no new refusals). Rust and ref
  agree on every case in both builds.
- **Real code**: every `.rx` under ports/, examples/, bench/ and packages/ (5,075 files, including bench misuse and
  probe outputs) gives the same set of codes before and after. No new refusals: deep data that nothing calls or
  keeps stays valid.
- **Property tests**: the wrongly-refused counts did not move (props 42, props:extended 10, seeds 263/285/272), and
  no refusal was missed.

## Performance

Measured at load average 37–42 on 14 cores, with other projects' Rust builds running (`timing.txt`: medians of 5
alternating runs of each binary through `rxc conform`):

| Case | Before | After | Verdict before → after |
|---|---|---|---|
| records 64 deep (existing) | 505 ms | 433 ms | accepted → accepted |
| copies 14 deep (existing) | 14 ms | 15 ms | accepted → accepted |
| closures 40 deep | 301 ms | 339 ms | accepted → EFFECT_WRITES_OWN_SOURCE |
| a chain of 130 actions | 155 ms | 162 ms | accepted → EFFECT_WRITES_OWN_SOURCE |
| a chain of 400 actions | 2,409 ms | 2,666 ms | accepted → EFFECT_WRITES_OWN_SOURCE |
| fields 48 deep | 17 ms | 17 ms | accepted → EFFECT_WRITES_OWN_SOURCE |
| one of 400 fields | 18 ms | 19 ms | refused → refused |

Real code totals: 1,282 s before and 1,275 s after for 5,075 files, 4 workers. Of the 627 files above 300 ms, 36
got faster and 34 slower by more than 1.5×, which is symmetric noise. The cost of the new code is linear in the
closures and names it visits. The remaining time in deep or long inputs comes from existing passes, which this
change did not touch (Limits).

The "records 64 deep" budget miss is not new. The same case misses its 200 ms budget on the before build
(`logs/bounds-before-build.log`: 1,150 ms under load), the 2026-12-17 run recorded the same miss (248 ms), and the
paired timing above is slightly faster after.

## Migration impact

- **Signature version 6.** Every package built by an older rxc is STALE_PACKAGE until rebuilt with `rxc build --lib`.
  All 7 dists in the tree were rebuilt (313 `.d.rx` at version 6, none at 5).
- **48 port value rows now carry `invokes`** (solid-primitives 39, kobalte 9). Importers used to read these closures
  as calling nothing. Word rows with `invokes`: solid-primitives 176, router 22, kobalte 16, query 2, formisch 2,
  edits 1, ui-sdk 0.
- No program in the tree changed verdict. Programs that call one of those exported closures with a callback that
  writes what the calling effect reads are now refused, as already happened for the same closure written locally.

## Limits (not changed)

- **A callback called by a closure that a callee returns** (`defer(bump)()`, `let d = defer(bump); d()`) is not
  followed, at any depth, because a result carries no `invokes`. The probe's R rows show this is separate from the
  cutoffs: depth 1 and depth 9 behave the same before and after, while its control (`let d = defer(bump)`, never
  called) stays valid.
- A record receiver is not narrowed to the field called (from the package fixes). A JS host's callback parameter is
  taken at its declared word.
- **Existing costs on deep or long input**, the same before and after:
  - `resolve_drops` (stands/answers.rs) dominates nesting: 200 nested closures take about 11.5 s, and about 1,000
    overflow the stack, in both builds.
  - Value inference over long fn chains is super-linear (failures.rs `rejects`: 24 fns 0.7 s, 40 fns 13 s, 56 and
    more time out at 20 s), so the probe stops its fn chains at 32 and uses action chains for the long rows.
  - Named closure chains cost the same as before (0.65 s at 30).
- The bounds suite's wall-clock budgets (200 ms for records 64 deep) fail under heavy load. They pass on a calm
  machine; a calm re-time was not possible in this session (load 17–55 throughout).

## Reproduce

From the repository root, after building rxc (`cargo build --release`), the wasm, the Node addon and the dists:

```sh
sh eval/results/callback-bounds-2026-12-18/parity.sh
SOLID_NEXT=/Users/thomas/dev/solid-next sh eval/results/callback-bounds-2026-12-18/suites.sh
node --max-old-space-size=4096 eval/results/callback-bounds-2026-12-18/probe.mjs > probe.txt
ROOT=<before checkout> RXC=<before rxc> node eval/results/callback-bounds-2026-12-18/probe.mjs > probe-before.txt
node eval/results/callback-bounds-2026-12-18/realcode.mjs <before rxc> compiler/target/release/rxc > realcode.json
node eval/results/callback-bounds-2026-12-18/timing.mjs <before rxc> compiler/target/release/rxc 5
node eval/results/callback-bounds-2026-12-18/package-fixes-rerun/harness.mjs
```

The "before" checkout is this tree with `change.diff` reversed (`patch -R`), built once at version 5 (for
`probe.mjs`) and once with the version line set to 6 (for `realcode.mjs` and `timing.mjs`, so that packages are not
stale).
