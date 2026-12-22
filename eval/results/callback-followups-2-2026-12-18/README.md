# Callback follow-ups 2: source-held callables, action answers, linear refusals (2026-12-18)

The remaining issues of `eval/results/callback-followups-2026-12-18/README.md` ("Limitations"):

1. **A function held by a source** (`source f := …`, then `$1()`, `reach($1)`, `$1.k()`, `reachAll($1)` in an effect)
   was not followed for C-3 or O-4b. The 8 rows of `adversarial/unk.mjs` there were accepted by both checkers.
2. **An action that answers part of its parameter** (`action pick(o) { return o.k }`) was not followed into the
   caller's call of that answer. Fns already were.
3. **Refusing far past the CP-9 limits was superlinear.** A 10,000-fn chain took 6 s natively and 12 s in the editor's
   WebAssembly; a 1,000-closure chain took 5 s and 16 s. The crate's refusal line for a long chain also changed
   between runs.

All three are fixed in both checkers (the crate, `compiler/src`, and the reference, `ref/src`). The two agree on
codes, lines, messages and signature text. Nothing is staged or committed.

## 1. What a source holds (C-3, O-4b): fixed

The code is in `compiler/src/check/held.rs` (new) and, in `ref/src/check.ts`, `collectHeld`, `heldValue`, `partValue`,
`heldParam` and `dataType`.

**What is collected.** Once the walk has bound every name, one pass collects every *part* written to each source of
the module:
- its first value, stored as it is;
- each `:=` to it or to a path in it (`f.k := …`);
- each equation that names it;
- and, separately, the call sites of every callable in the module.

**What a read gives.** An effect's `$n`, and a source read where a call reaches it, is the join of those parts, each at
its path. A function written is an **updater** (W-6): what it answers, given the value before, is joined in too, and
this repeats until it settles. If it has not settled after 8 rounds, the value is opaque. A source is never taken to
hold only its first value.

**Parameters.** A part can name a parameter of the action, `fn` or named closure it is written in (`action set(h) { f
:= () => h }`).
- It is read with what every call of that callable in the module passes there.
- If the callable may also be called from elsewhere (it is exported, or handed on as a value), a parameter whose
  declared type is not data is **opaque**.
- A parameter of an **unnamed closure** (`[bump].forEach(h => { f := () => h })`) is what its call passes beside it
  (MO-10k), at every path.

**Declared types** (`data_type`). A type is data when each name in it is a key, a word of plain data (`string`,
`number`, `boolean`, `null`, literals, `Array`, `Record`, …), or a type this module declares that is itself data. None
written, `any`, `unknown`, `object`, `{}`, `=>`, a method, and a local alias of any of these (`type H = () => void`)
are not data.

A name the module does not declare (a type parameter, an imported type) is read in one of two ways:
- **For opacity** it is taken as data, as every name was before. This keeps `packages/edits`' `run(op: O)` from
  holding "any function"; see "Precision" below for why.
- **Where it would skip work** it is not taken as data. Two such skips use the strict reading:
  - a source declared as data at the top of the module holds no function;
  - a call's argument for a parameter declared as data is not read.

**Opaque functions.** An opaque function may write any source (`ANY_WRITE`). An apply that calls one is the error for
each source its compute half reads that may change. "May change" means this module writes it after its first value,
or it is imported (`may_change`). The error has its own message: "the apply block calls a function the checker cannot
follow (one given from elsewhere, or past an analysis bound), which may write `n` read by its compute half — call it
from the event that changes `n`, or give it a function written in this module".

**Across modules.** An exported source's signature value is what it may hold, with `"opaque":true` where it was given
from elsewhere. An importer therefore gets the same answer through a `.d.rx` as from the source.

**Cost.** What a source holds is cached in two ways:
- by source and by what was busy, within one inference (`Inference::held_memo`), since nothing inference reads can
  change inside one;
- while frozen (`Frozen::held`), when no recursive reference cut it.

Without the caches and the declared-type skips, `examples/todos.rx` took 0.28 s, where it was 0.01 s: its four sources
were read through each other's callers 3,191 times. Real code now costs the same CPU time as before (below). A module
with no declared types still pays (Limitations).

## 2. What an action answers (C-3, O-4b): fixed

The code is `held.rs` `action_answer` (reference `actionAnswer`) and `runs.rs` `returned_args` / `param_calls`.

**The answer is part of the action's value**, as a fn's result already was. It is made of each `return` that is not
inside a closure, through `if`, `for`, `try` and nested blocks. It is computed once per action, with the action's own
parameters as placeholders, and stored in the action's signature (`value({…})`).

**What is now followed:**
- `pick({ k: bump })()` and `let c = pick(o); c()`;
- `pickW(o)` answering `{ cb: o.k }`;
- an action answering another's answer (`twice(o) { return pick(o) }`);
- an action with two `return`s;
- `invoke(pick({ k: bump }))`;
- `let c = await pick(o); c()`.

Each is followed locally, through source imports, and through installed packages re-exported by two barrels.

**Only the part named is called.** `returned_args` keeps the path, so a callback that a fn or action answers calls
only the part of its argument it names: `viaFn({ k: () => 0, j: bump })()` with `action viaFn(o) { return defer(o.k)
}` is accepted. Before, the argument was taken whole. `param_calls` now also steps through `await`.

**Signature version 8** (`compiler/src/signature.rs`, `ref/src/signature.ts`). A version 7 package is STALE_PACKAGE:
rebuild it with `rxc build --lib`. `compiler/test/contracts.mjs`:
- builds a leaf and re-exports it through two installed barrels;
- checks the answers and holdings through them;
- swaps the leaf, which is STALE until the barrels are rebuilt;
- refuses a leaf printed at version 7.

## 3. Refusing far past the limits: linear, and one line

The CP-9 boundaries did not change. Four passes were quadratic in the length of a chain. I profiled each (`sample` on
`rxc`, `--cpu-prof` on the reference) and made it linear in both checkers:

| Pass | Was | Now |
|---|---|---|
| whether a `let` is used after it (`stmts.rs`, `releases.rs`) | a walk of the rest of the block for every `let` | `bound_used_after` (`visit.rs`), lazily once per block |
| whether a copy is used again (`releases.rs`) | the same walk, per copy | `copies_used`, once |
| a cut module's confinement claims (`confine.rs`) | each claim re-read the cut module | `borrows` returns at once when the module is cut |
| line numbers (`spans.rs`, `scan.rs`, `ref/src/parse.ts`) | counted from the start of the text, per node | line starts found once, then a binary search |

**The refusal line.** The crate kept a module's frames in a `HashMap` (`mutations.rs`), so the first expression past
the limit depended on the hash seed. For a 200-fn chain, the baseline gave 14 different lines in 15 runs, and never
133, which is the reference's line. The frames are now an `IndexMap` (insertion order), and the crate gives 133 every
time (`lines-repeat.txt`). `lines.txt` covers 13 shapes far past the limits: both checkers give the same codes and
lines for all of them.

### Paired timings (`stress.mjs`: 86 cases, one process at a time, the crate natively and the reference in Node)

- The baseline ran at 16:09 (load 9.0 → 6.3) and the final build at 18:06 (load 10.0 → 10.8). Each case ran once.
- All 86 verdicts are identical before and after, and all match what each case expects.

| Case | Verdict | Crate ms, before → after | Reference ms, before → after |
|---|---|---|---|
| fn chain 1000 | ANALYSIS_TOO_DEEP | 82 → 30 | 104 → 60 |
| fn chain 3000 | ANALYSIS_TOO_DEEP | 573 → 82 | 555 → 144 |
| fn chain 10000 | ANALYSIS_TOO_DEEP | 5789 → 292 | 5420 → 277 |
| closure chain 84 (the limit) | EFFECT_WRITES_OWN_SOURCE | 684 → 728 | 377 → 394 |
| closure chain 85 | ANALYSIS_TOO_DEEP | 578 → 603 | 300 → 310 |
| closure chain 200 | ANALYSIS_TOO_DEEP | 632 → 620 | 323 → 312 |
| closure chain 1000 | ANALYSIS_TOO_DEEP | 5406 → 723 | 2704 → 386 |
| records 127 deep (the limit) | accepted | 419 → 425 | 1482 → 1509 |
| records 128 deep | ANALYSIS_TOO_DEEP | 311 → 308 | 1092 → 1021 |
| returned closures 83 (the limit) | EFFECT_WRITES_OWN_SOURCE | 882 → 1094 | 1099 → 1749 |

The last row is noise from load: repeated alone, alternating builds at load 3, it is 900–923 → 868–894 ms (crate)
and 1077–1116 → 1067–1099 ms (reference) (`stress-returned-83-repeat.txt`).

### The editor's WebAssembly (`wasm-limits.cjs`: the `analyze` export, one attempt each)

The baseline module ran at load 15.7 → 13.2, the final one at 10.5 → 10.4. Verdicts are identical, and `lib analyze`
and `check` agree with `analyze` in both.

| Case | Before ms | After ms |
|---|---|---|
| fn chain 1000 | 151 | 40 |
| fn chain 3000 | 1136 | 105 |
| fn chain 10000 | 12415 | 378 |
| closure chain 84 (the limit, accepted) | 1764 | 1457 |
| closure chain 85 | 2158 | 1230 |
| closure chain 1000 | 16392 | 1436 |
| returned closures 83 (the limit) | 1647 | 1660 |

The cost at the limits themselves (a valid 84-closure chain, 83 returned closures, records 127 deep) did not change.
That cost is what CP-9 allows: between 0.4 and 1.7 s.

## Regression tests (each fails on the baseline and passes now)

**`compiler/test/safety.mjs`** (1,384 programs). Each row runs in both checkers. The test asserts codes, lines and
messages, then prints the signatures and checks again through them.
- **Held block.** Paired unsafe/safe rows for item 1 and item 2, locally and through a `two.rx` barrel, taken from
  `adversarial/held.mjs`, `act.mjs`, `exported.mjs` and `types.mjs`. Every unsafe row was accepted before, by both
  checkers.
- **CP-9 same-line rows**: fn chain 200, 400 and 1000, closure chain 200, records 128 deep.
  - Only `fn chain 200` fails before, and only usually: 0 of 30 baseline runs gave 133 (`lines-repeat.txt`), though
    one run of `before/cp9.txt` happened to.
  - The other rows are guards.
- **CP-9 timed rows.** A 10,000-fn chain and a 1,000-closure chain must each be refused in under 3 s, in each
  checker.
  - The baseline took 6.1 s and 5.4 s in the crate, and 5.7 s and 2.8 s in the reference (`before/cp9.txt`).
  - The final build takes 0.3–0.8 s in each (`after/cp9.txt`).

**`compiler/test/contracts.mjs`.** The installed two-barrel block (`test-hleaf`, `test-hone`, `test-htwo`) checks:
- `pick`'s answer;
- a source given from elsewhere (opaque);
- a record source;
- swaps, which are STALE until rebuilt;
- a version 7 leaf, refused.

**Version fixtures, moved to 8:**
- `ref/signatures.ts` and `ref/focused-controls.ts` (a v7 leaf is stale);
- `compiler/test/packages.mjs`, `compiler/tests/cli.rs` and `compiler/src/packages.rs`;
- `scenarios/S-action-5.md`: its five fixture `.d.rx` hashes, 15 places;
- the language server's `run.js` and `incremental.js`;
- `ports/solid-primitives/test.mjs`.

## Precision and correctness counts

### Adversarial sets (`adversarial/try.mjs`; both checkers per row; `before/` = baseline binary and baseline reference)

| Set | Rows | Before: wrong | After: wrong |
|---|---|---|---|
| held (item 1) | 84 | 40 (every unsafe row accepted) | 0 |
| act (item 2) | 52 | 26 (every unsafe row accepted) | 0 |
| exported (items 1 and 2 through a signature) | 14 | 8 | 0 |
| types (declared types, item 1) | 26 | 14 (every unsafe row accepted) | 0 |
| the earlier round's `unk` (the 8 known misses) | 8 | 8 | 0 |
| the earlier round's ret / field / adv / hof / conservative | 94 / 66 / 30 / 26 / 8 | 0 | 0 |
| CP-9 rows (`cp9-rows.mjs`) | 10 | 2 (the timed rows) | 0 |

- Each row is checked locally and through a two-module barrel.
- No safe row was refused before or after.
- The earlier sets' outputs are `after/old-*.txt`.

### Real code

**Verdicts** (`realcode.mjs` → `realcode/`). Every `.rx` source under `ports/`, `examples/`, `bench/` and `packages/`
(5,075 files) was checked as an entry twice:
- by the baseline binary, using the dists it built;
- by the final one, using dists rebuilt at version 8.

Of the 4,923 files compared, **0 verdicts changed**. 152 were left out because a stale `.cache` dist under them is
refused by signature version in each run.

**CPU time** (`cpu.mjs` → `cpu.json`). Both binaries ran back to back on each file, measured with `/usr/bin/time`,
over the 3,996 files that both read at the same version:
- **97.1 s before, 96.8 s after**, at load 7.8 → 1.7;
- no file is more than 10 ms slower, which is the timer's resolution.

The first build of this round measured +0.9% in the same way (`logs/first-pass/cpu-before-type-fix.json`), almost all
of it `examples/todos.rx` (10 → 300 ms). That led to the caches and the declared-type skips.

**Precision cost of the type rule, found on the way.** A first strict draft took a type parameter as "may hold a
function" for opacity too. That made `packages/edits`' `action run(op: O)`, which `createEdits` returns, opaque. It
refused the edits example app (`compiler/test/edits.mjs`) with a false REGION_ESCAPE on `issues.find(i => …)`. Hence
the lenient reading for opacity (above), with its limit.

### Seeded and control suites (crate and reference; the counts are the baseline's)

- **props**: 0 refusals missed. 42 valid programs are refused wrongly; the baseline (`RXC=<baseline>`) refuses the
  same 42.
  - The ceiling is 43, so the run prints "fewer … lower it". That predates this round, and I left the ceiling as it
    was.
- **props:extended** (default, and seeds 2, 3 and 2027 × 10,000): 0 refusals missed, 0 parity differences.
- **handlers** (default; seed 2 × 10,000; seed 3 × 10,000 with modules): 0 missed, 0 parity differences, 0 crashes.
  63, 417 and 401 safe handlers are refused wrongly, as in the earlier round.
- **soundness**: 852/852; the known-refusals list is unchanged (64 for their form, 40 wrongly).
- **focused**: 40 wrong, as before.

## What ran on the final build

- **Build.** The final rxc, wasm32 module and Node addon were built at 17:36–17:38, after the last source edit
  (`logs/build-*.log`, `napi-build.log`).
- **How the steps ran.** `final.sh`, `audit.sh` and `measure.sh` then ran in that order, one step at a time, each
  attempted once, with `SOLID_NEXT` and `SOLID_VITE_PLUGIN` set.
- **Where the results are.** Exit codes, seconds and loads are in `logs/*-summary.txt`, and each step's output in
  `logs/<step>.log`.
- **Load.** It was 46 at the start (another project) and 1.7–14 for most of the run, so wall times in the logs are not
  performance evidence.

| Step | Result |
|---|---|
| the 7 dists rebuilt (`packages/edits`, six ports) | exit 0. Different from the dists of the build before (expected: signatures follow the type rule) |
| ref typecheck; crate vs ref: checked, `--spa`, `--whole-program`, `--lower`, `--project`, `--editor`, `--nodes`/`--types` ×4 | all exit 0 |
| signatures (`ref/signatures.ts`, `ref/crate.ts --signatures`) | all as said; 11,107/11,107 |
| literals and cuts | 57,734 cut programs from 337: each answered |
| equiv; props; props:extended ×4 | 219/219; see above |
| handlers ×3 (the workflow's runs) | 0 missed, 0 parity differences, 0 crashes |
| bounds; soundness; focused | 16/16; 852/852; exit 0 |
| ref oracle, compiled, rejections, ssr (Chromium), types, `npm test` | all exit 0 |
| compiler node.mjs, safety (1,384), contracts, packages, drafts (36), followup, confined (55), runtime-abi, abi (34), build-lib (32), edits (109), edits schedules ×3, vite-cache (13), ssr-text, ssr-setup-wait, ssr-module-host, ssr-host-state, ssr-held | all exit 0 |
| installed_types (`cargo test -- --ignored`), runtime `npm test`, language server browser.js | all exit 0 |
| `cargo test --release` | 65 + 15 + 1 + 6 passed |
| language server `npm test` (no stale `src/rxc.wasm`) | exit 0 |
| bench strict (`node bench/run.mjs --check --strict`) | "as bench/scorecard.json, or better" |
| ports' `npm test` | tanstack-solid-query, tanstack-solid-router, ui-sdk, formisch, kobalte: exit 0. **solid-primitives: failed once, at load 24**, then passed on its own at load 3 (below) |
| package audit (`package-fixes-rerun/harness.mjs`, a copy of the 2026-12-17 audit's gated harness) | 67 programs, 5 isolated layouts, the swaps and the browser runs as expected |
| browsers job: composition.mjs in Chromium | exit 0 |
| adversarial sets, CP-9 rows, lines, stress, wasm limits, real code, untyped, CPU, the handlers probe | as reported above |

**solid-primitives.** `test/favicon-autoplay.mjs:28` waits 30 ms (`later(30)`), then asserts that an animation frame
has advanced. During the chain it ran at load 24 (another project was running) and the frame had not advanced. Run
again on its own on the same build, all of its tests passed (`logs/port-test-solid-primitives-rerun.log`). It also
passed on the first pass. I read it as a timing assertion under load, not this change, but I did not change the test.

**Failures fixed on the way** (`logs/first-pass/` keeps the first pass's summaries):
- **ref `npm test` failed on `scenarios/S-action-5.md`** ("accepted #9, #10: runtime ABI or signature mismatch").
  - **Cause.** Its installed-package fixtures pin each `.d.rx` file's sha256 in `.rx.json` and in the `// rx-entry`
    lines. My move of the headers from 7 to 8 left the hashes stale.
  - **Proof the header was the only change.** Each old hash is the sha256 of the text with the header put back to 7.
  - **Fix.** All 15 places now hold the new hashes.
- **The first build of this round made `examples/todos.rx` 30 times slower** (above). The fix is the caches and the
  declared-type skips.
- **The strict type rule refused the edits example app** (above). The fix is the lenient reading for opacity.

**The handlers stall**, from the earlier round: the third handlers run sat with `rxc conform` blocked on stdin, at
0 s of CPU.
- **Reproduced once, not explained.** `handlers-repeat.sh` ran that step 8 times on the first build. Run 3 stalled the
  same way: `rxc conform` at 0:00.00 CPU after 4 min 55 s (`logs/first-pass/handlers-repeat.txt`). The other 7 runs
  took 20–23 s each.
- **The probe.** `handlers-stall-probe.sh` then ran it 12 times on the final build, ready to sample both processes and
  list their open files. None stalled (`logs/handlers-stall-probe/summary.txt`), so there is nothing sampled.
- **What it points to.** The child never gets its input, which points at the pipe between Node 26.13's
  `execFileSync` and the child, not at the analysis. That is not proven. About 1 run in 20 stalls.

## Diagnostic changes (what a user sees differently)

- **Newly refused, rightly.** Every unsafe row above was accepted by both checkers before:
  - a source holding a writer, called or handed on in an effect that reads what that writer writes;
  - an action answering a writer that its caller calls;
  - the REGION_ESCAPE equivalents with a keeper;
  - a parameter typed with a local function alias, a record alias with a function field, or an interface with a
    method.
- **Newly accepted, rightly.** A callback that a fn or action answers is narrowed to the part named
  (`viaFn({ k: () => 0, j: bump })()`).
- **Newly refused, conservatively: a field taken from a list item that sits beside a writer.**
  - The program: `[{ k: show, j: bump }].forEach(r => { f := { k: r.k } })`, then `$1.k()`.
  - The cause: MO-10k. An unnamed closure's parameter is everything its call passes, at every path.
  - `safety.mjs` keeps it as a row named "refused, conservatively". No real-code file hits it.
- **Newly refused, conservatively: an opaque function called in an apply.** This is an apply that calls a function
  given from elsewhere (an exported action's `any` parameter stored in a source), when its compute half reads a
  source that may change. It gets the new message, which says what to write instead.
- **Signature version 8.** Every package built at version 7 is STALE_PACKAGE until rebuilt (`rxc build --lib`). The
  in-tree dists (`packages/edits` and the six ports) were rebuilt.

## Limitations (not fixed; disclosed)

- **A type this module does not declare** (a type parameter, an imported type) is taken as data for a parameter given
  from elsewhere, as all names were before. So `install(h: Handler)`, with `Handler` an imported function type, is not
  opaque, and a function stored through it is missed. Row: "accepted, as before: given, a type from elsewhere".
- **A declared type is trusted.** A function stored against a source declared as data (`source d: string`, then
  `d := () => bump`) is not followed. That is a type error, which the checker does not see.
- **A module without declared types still pays for item 1** (`untyped/time.txt`, load 8.4; crate CPU / reference wall,
  best of 5):

  | File | Before | After |
  |---|---|---|
  | examples/todos.rx, as written | 10 / 37 ms | 10 / 41 ms |
  | todos.rx with its sources' types taken out | 10 / 34 ms | 80 / 106 ms |
  | todos.rx with its parameters' types also taken out | 10 / 33 ms | 130 / 144 ms |

  The memo bounds repetition within one inference, but not across inferences, because state can change between them.
- **The parameter-to-parameter rule is unchanged** (`hof(o, f) { o(f) }`): it is coarse and may refuse a correct
  program.
- **A list method's copy followed by a call of its item's answer** is still cut to the whole list.
- **By mention.** An unnamed closure's parameter, and a JS host's callback, are taken to hold everything the call
  passes beside them (MO-10k), at every path. Hence the conservative row above.
- **Updaters are followed for 8 rounds.** A source whose updaters keep producing new functions past that is opaque.
- **Opaque is per source, not per field.** A source given one `any` value from elsewhere is opaque as a whole.
- **Cost at the limits is unchanged** (above): up to 1.7 s in the WebAssembly build for a valid program with 83
  returned closures.
- **Timings ran under load from other projects**, with each load recorded next to its numbers. The CPU-time
  comparison is paired file by file, so it depends least on load.
- **Browsers.** The browsers job ran only in Chromium. Firefox and WebKit are not installed here.
- **The handlers stall** is reproduced but not explained (above).
- **The `.cache/` copies of package dists under the ports** are printed at version 7 and refused as stale, which is
  correct. I did not rebuild them, because they belong to those caches.

## Files changed

**Crate** (`crate-change.diff`, against the tree as it was at the start of this round):
- `check/held.rs` (new).
- `check.rs`: the `held` part, and `Inference.held`, `.params` and `.held_memo`.
- `check/sharing.rs`: `Frozen::held`.
- `check/types.rs`: an action's answer, a held source, an effect's input.
- `check/runs.rs`: `ANY_WRITE`, the apply message, path-aware `returned_args`, `await` in `param_calls`.
- `check/blocks.rs`: signature values.
- `value.rs`: `callable_part`.
- `signature.rs`: version 8.
- `packages.rs`.
- Item 3: `visit.rs`, `check/stmts.rs`, `check/releases.rs`, `check/confine.rs`, `check/mutations.rs`, `scan.rs`,
  `spans.rs`.

**Reference** (`ref-change.diff`): `ref/src/check.ts`, `value.ts`, `signature.ts`, `parse.ts`.

**Tests:**
- `compiler/test/safety.mjs`: the held, act, exported and types rows, and the CP-9 same-line and timed rows.
- `compiler/test/contracts.mjs`: the installed two-barrel block.
- The version fixtures listed above.

**Docs:** spec/02-core.md C-3, spec/03-regions.md O-4b, spec/09-modules.md MO-3, spec/11-compiler.md CP-9 (the cost
paragraph), guide/diagnostics.md (EFFECT_WRITES_OWN_SOURCE), guide/packages.md (version 8), and CHANGELOG.md.

**The baseline binary.** Its sha256 begins `aaead56c8067e01d`. It was built from the tree at the start of this round,
which was uncommitted, so only the two diffs above can recover it.

## Reproduce

From the repository root. First build `rxc` (`cargo build --release` in `compiler/`), the wasm32 module (`cargo build
--lib --release --target wasm32-unknown-unknown`), the Node addon (`npm run build` in `compiler/`) and the dists.

```sh
SOLID_NEXT=<solid-next checkout> SOLID_VITE_PLUGIN=<plugin checkout> sh eval/results/callback-followups-2-2026-12-18/final.sh
sh eval/results/callback-followups-2-2026-12-18/audit.sh
BEFORE_RXC=<baseline rxc> BEFORE_ROOT=<checkout with the baseline ref/> WORK=<dir> sh eval/results/callback-followups-2-2026-12-18/measure.sh
BEFORE_ROOT=<…> BEFORE_RXC=<…> sh eval/results/callback-followups-2-2026-12-18/stress.sh     # baseline and final, paired
node eval/results/callback-followups-2-2026-12-18/lines-repeat.mjs <rxc>
ROOT=<baseline checkout> RXC=<baseline rxc> node eval/results/callback-followups-2-2026-12-18/adversarial/try.mjs ./held.mjs   # before/
sh eval/results/callback-followups-2-2026-12-18/handlers-repeat.sh                        # N=8 runs
```

`after-fix.sh` is the first pass's re-run of the steps that read scenarios, after the S-action-5 fix. It is kept with
that pass's logs in `logs/first-pass/`.
