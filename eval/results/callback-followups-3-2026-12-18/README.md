# Callback follow-ups 3: types from elsewhere, forwarding, handing on (2026-12-18)

The remaining issues of `eval/results/callback-followups-2-2026-12-18/README.md`:

1. **Callbacks behind imported types and type parameters.** `install(h: Handler)` with `Handler` an imported function
   type stored `h` in a source, and an effect called it; both checkers accepted it. A name the module did not declare
   was taken as data. The same held for records, interfaces, generic wrappers, re-exports and type parameters, for C-3
   (an effect's own write) and O-4b (what a region keeps).
2. **Conservative callback handling.** A parameter handed to another parameter (`hof(o, f) { o(f) }`) counted as
   called whatever `o` was. A field taken from a list item beside a writer was every function the list holds.
3. **Cost.** `todos.rx` without types took about 130 ms (10 ms typed). Valid programs near the depth limits were slow.
   The handlers step of the parity suite stalled once in about 20 runs.

Items 1 and 2 are fixed in both checkers: the crate (`compiler/src`) and the reference (`ref/src`). The two agree on
codes, lines, messages and signature text. Item 3 is partly fixed (section 4). Nothing is staged or committed.

## 1. Types from elsewhere (C-3, O-4b): fixed

**One strict reader per module** (`TypeScope`: `compiler/src/check/type_views.rs`; `ref/src/check.ts`, `typeData`).
It resolves a type name to what it is:
- a type the module declares, at any depth (a generic one's parameters taken as data, its arguments read where used);
- an import through the imported module's signature: its `views({…,"data":true})` row says which exported types are
  data;
- a JS module's `.d.rx` declaration, read as written;
- a re-export, through any number of barrels, local, source or installed;
- a type parameter: data only when every declaration constrains it to data (`<T extends string>`);
- a builtin word of plain data or a platform object (`HTMLInputElement`, `MouseEvent`, `TypeError`): data, as before.

A name none of these resolves is **not data**, and neither is a qualified name (`ns.T`). Before, every name the module
did not declare was data. So `install(h: Handler)` with `Handler` imported as `() => void` now keeps `h` (any function);
with `Handler` an imported `{ id: string }` it does not.

**Type parameters, `checked`.** A value typed by a bare type parameter is opaque, but *checked*: TypeScript checks it
against each type it is given to. At a parameter declared as data it gives only its data (`Value::data_part`,
`dataPart`). This keeps `packages/edits`' `createEdits(…).run(op: O)` and its app precise. Without it, the strict reader
refuses the edits app (every answer of `pick(items, change)` would be opaque). A call with an explicit type argument that
is not data (`holder<any>()`, `holder<() => void>()`) makes its answer unchecked. A value of `any`, or of an untyped
parameter, is never checked.

**A fn's data parameters cross modules** (`data([0,1])`), so an importer reads `pick(items, change)`'s answer as data
where it gives `change` a value from elsewhere.

**The declared-data blind spot.** A source declared as data that is written a function where it stands is read as
written, not trusted:
- an updater answering a function (`f := () => bump` with `f: string`);
- a record holding one (`f := { k: bump }` with `f: { k: string }`);
- a function given first (`source f: number := bump`).

TypeScript refuses all three too (below).

### The trusted boundary against rx-tsc

`rx-tsc/probe.cjs` runs each layout through rx-tsc (the crate's TSX projection, `tooling/rx-language-server/bin/tsc.js`,
`strict` with `noImplicitAny` off) and through the checker (`rx-tsc/probe.txt`):

```
imported function type, source inferred                    TS ["TS2322"] RX ["EFFECT_WRITES_OWN_SOURCE"]
imported function type, source any                         TS [] RX ["EFFECT_WRITES_OWN_SOURCE"]
imported function type, source typed H                     TS [] RX ["EFFECT_WRITES_OWN_SOURCE"]
imported data type, called                                 TS ["TS2322"] RX []
imported data type, given a function                       TS ["TS2322","TS2345"] RX []
unknown global type                                        TS ["TS2304"] RX ["EFFECT_WRITES_OWN_SOURCE"]
type parameter, source inferred                            TS ["TS2322"] RX ["EFFECT_WRITES_OWN_SOURCE"]
type parameter, source typed T                             TS ["TS2349","TS2721"] RX ["EFFECT_WRITES_OWN_SOURCE"]
type parameter, source any                                 TS [] RX ["EFFECT_WRITES_OWN_SOURCE"]
type parameter constrained to a function, source typed T   TS [] RX ["EFFECT_WRITES_OWN_SOURCE"]
data source written a function updater                     TS ["TS2349","TS2345"] RX ["EFFECT_WRITES_OWN_SOURCE"]
data source written a record with a function               TS ["TS2349","TS2322"] RX ["EFFECT_WRITES_OWN_SOURCE"]
data source given a function first                         TS ["TS2345","TS2349"] RX ["EFFECT_WRITES_OWN_SOURCE"]
data parameter given a function                            TS ["TS2345"] RX []
T value at a data parameter (inferred unknown)             TS ["TS2345"] RX []
T value at a data parameter (T written data)               TS [] RX []
T value at a data parameter (T written any)                TS [] RX ["REGION_ESCAPE"]
any value at a data parameter                              TS [] RX ["REGION_ESCAPE"]
T value through an untyped fn                              TS [] RX ["REGION_ESCAPE"]
```

How to read it:
- **Where TypeScript reports, the checker may trust the declaration** ("data parameter given a function": `TS2345`; the
  checker accepts). The program does not build without a TypeScript error. This is the only trusted step.
- **Where TypeScript is silent, the checker never trusts it.** `any` or a type parameter given `any` turns TypeScript's
  check off, and the checker keeps every function there ("T value at a data parameter (T written any)", "any value",
  "through an untyped fn": `REGION_ESCAPE`).
- **Where both report**, both are right: the checker does not rely on TypeScript for those.

The checker does not run a TypeScript checker of its own. It reads declared type text with the module's names resolved,
which is all C-3 and O-4b need.

## 2. Forwarding, handing on, list items (C-3, O-4b): fixed

**`passes([[i,p,a]])`.** A callable that hands its parameter `a` whole to position `p` of its parameter `i`, which it
calls (`fwd(o, f) { o(f) }` is `passes([[0,0,1]])`). At a call, `f` counts as called only where what is given for `o`
may call position `p` (`may_call`, `mayCall`). That is a closure, an action or a fn of `.rx` known at the call, through
`let`s (never written again) and each side of `?:`, `??`, `||`, `&&`. `fwd(ignore, bump)` and `fwd(keep, bump)` are
accepted now; `fwd(invoke, bump)` is still the error. A JS function, a parameter, an opaque value, a part of a parameter
and a callee that passes on in turn still count as calling it.

**`hands([[at,p,writes]])`.** A function a callable hands to a parameter it calls (`hofW(o) { o(bump) }` is
`hands([[0,0,["./lib.rx#count"]]])`). It runs where what is given at `at` may call position `p`:
- `hofW(invoke)` is the error, `hofW(ignore)` is not;
- at a field path, through a record written at the call (`hofField({ k: ignore })` is not);
- in a list method's callback, against each item (`[invoke].forEach(f => f(bump))`);
- in a closure the callable calls, through forwarding actions (`hofChain`) and returned closures (`give()`).

A function called with something the checker does not see (a parameter, a returned function) runs every function it
hands. Each of these was missed before, as were:
- a `let`-bound closure with a block body called with a writer (`let h = (f) => { f() }; h(bump)`);
- a closure given to a parameter callee that calls another parameter (`o(() => r())` calls `r`);
- a returned closure calling its maker's parameter with a function (`let h = giveP(invoke); h()`).

A hand's writes move with the signature like `writes`: printed relative to the module (`./lib.rx#count`), read back
absolute. The first version printed them as module-local keys, which an installed importer could not match;
`compiler/test/contracts.mjs`' new block asserts the printed form. It fails on that version.

**List items.** A list method's callback given an item first (`forEach`, `map`, `filter`, `find`, `findIndex`,
`findLast`, `findLastIndex`, `some`, `every`, `flatMap`), over a list written here (through `let`s and choices, no
spread), reads its first parameter as each item as it is. It calls only the part of each item it names. So
`[{ k: show, j: bump }].forEach(r => { f := { k: r.k } })`, then `$1.k()`, is accepted; storing `r.j` is still the
error. `reduce`, `sort`, a spread and a list from elsewhere keep MO-10k's reading.

No general evaluator came back: each fact is one row of the callable's value or signature, read at the call.

## 3. Signature version 9, and migration

New rows (`compiler/src/signature.rs`, `ref/src/signature.ts`; spec/09 MO-3):
- `export type H views({…,"data":true})`;
- `data([…])` on a fn or action;
- `"checked":true` beside `"opaque":true` in a value row;
- `passes([[i,p,a]])` and `hands([[at,p,writes]])` on a fn or action, and `"hands"` in a value row.

Each is part of the export's row and fingerprint. A leaf whose type starts holding a function, whose parameter loses its
data type, or which hands a different writer, makes packages that re-export it `STALE_PACKAGE` until rebuilt.

**Migration.** A version 8 package is `STALE_PACKAGE` with the advice to rebuild (`rxc build --lib`). Its facts are
silent on the new rows, so reading it would be wrong. The 7 in-tree dists (`packages/edits` and six ports) were rebuilt
at version 9.

Version fixtures moved to 9:
- `ref/signatures.ts`, `ref/focused-controls.ts`;
- `compiler/test/packages.mjs`, `compiler/tests/cli.rs`, `compiler/src/packages.rs`;
- `scenarios/S-action-5.md`'s pinned hashes;
- the language server's tests, `ports/solid-primitives/test.mjs`.

`compiler/test/contracts.mjs` has two new installed two-barrel blocks:
- types: `test-yleaf`/`yone`/`ytwo`;
- hands and passes: `test-pleaf`/`pone`/`ptwo`, with the printed hand asserted.

Each block covers swaps, which are stale until rebuilt, and a version 8 leaf, which is refused.

## 4. Cost

**Untyped todos** (`untyped/time.mjs`, best of five, crate CPU, reference wall):

| File | crate CPU, baseline → now | reference wall, baseline → now |
|---|---|---|
| `examples/todos.rx` | 30 → 30 ms | 263 → 324 ms |
| its sources' types taken out | 200 → 70 ms | 185 → 91 ms |
| its actions' parameter types taken out too | 200 → 130 ms | 221 → 159 ms |

That run (`untyped/time.txt`) was at load 18–19, from another project's Rust build. Every crate figure is inflated by it. At load
3–12 earlier in the round, the baseline took 10, 90 and 130–140 ms on the three files, and this round's build 10, 30 and
90 ms, each a single run. The fully untyped file still costs about 9 times the typed one. The
reference's typed `todos.rx` was slower in this one run (263 → 324 ms, best of five, wall at load 18). I did not look
into it further.

The cause, from profiling (`sample` on `rxc`), was the C-3 fixpoints. `retained()` (stores.rs), the `invoked_params`
rounds (runs.rs) and the prefix of `resolve_tree` (summary.rs) cleared the sharing cache on every new fact. Inside a
round the facts only grow, so the cache is now frozen for the round (`sharing.freeze`) and thawed at its end. The last
round runs with a constant state, so the answer is the one an unfrozen run gives. The checks are unchanged.

**Near the depth limits: not reduced.** The slowest valid stress row is "returned closures 83". It took about 0.8–0.9 s
of crate CPU at low load, in the baseline and in this round's build alike.
- **Cause, from the profile.** `expr.rs` infers each call's whole value in imperative scope to read `.cleanup` (EF-5a).
  `Value::apply`'s substitution at depth makes that cubic in the length of the chain.
- **Not done.** A gate on "does any value mention a cleanup" would skip that work, but it risks missing EF-5a's cleanup.

**Stress.** `stress.mjs`, baseline then final, both checkers: 86 rows. All 86 as expected in both; no verdict
changed. Total crate wall 10.6 → 10.4 s, reference 15.3 → 14.1 s, at loads falling from 57 to 21
(`stress-loads.txt`). "returned closures 83": crate 1,334 → 1,419 ms, reference 1,612 → 1,674 ms.

**The handlers stall.** Two bounded repros, with the final binary of the time:
- `stall/replay.mjs` replays 50 `rxc conform` batches of the seed 3 modules step, captured by putting `stall/wrap.sh` in place of `rxc` (9.4 MB, not kept), through `execFileSync`, as
  `ref/handlers.ts` does. It ran 25 rounds, 1,250 spawns; the slowest was 327 ms (`stall/replay.log`), with a watcher
  ready to sample (`stall/watch.sh`).
- `handlers-stall-probe.sh` ran the whole step 20 times, at loads 5–14, with a watcher ready to sample and list open
  files. All 20 ended, in 22–50 s each (`logs/handlers-stall-probe/summary.txt`).

Neither stalled, so there is nothing sampled, and no evidence for a fix. Last round's rate was about 1 in 20 runs. The
chance of 0 stalls in 20 runs at that rate is about 36%, so this does not show the stall is gone. I changed nothing in
`ref/handlers.ts`: no timeout, no retry. A fix that hides it would conceal it. The open lead is the same as before: the
stuck child had used no CPU, which points at the stdin pipe between Node's `execFileSync` and the child.

## 5. Found by the final run, fixed

The first full run (`logs/first-pass/`) found two crate/reference differences in signature text:
- **`data([0])` on a fn whose exported value is empty** (`S-module-67`, `useMine`). The crate decided the row on the
  value before its private parts were stripped, the reference after. Both now decide it on the value as printed
  (`blocks.rs`, `check.ts`): a value with nothing public carries no `data` row.
- **A returned closure's `data` dropped in the reference** (`S-module-52`, `tools`). The reference's `apply` joined the
  substituted result with the `join` rule for members, which takes `data` only from a member with a result, so a
  closure answered through another fn lost its data positions. The crate joins it into its own result. The reference
  now does the same (`value.ts`).

Both were differences in what is printed, never a missed refusal: without `data`, a value is read more coarsely.
`npm run crate` is 1,681/1,681 in all modes after the fix. `props`' ceiling of valid programs refused wrongly was lowered
from 43 to 42, because one fewer is refused now (`ref/props.ts`).

## Sets (both checkers; local and through a two-module barrel)

| Set (`adversarial/`) | Rows | Baseline wrong | Final wrong |
|---|---|---|---|
| `types.mjs`: imported types, aliases, records, interfaces, generic wrappers, type parameters, barrels, installed | 104 | 66 | 0 |
| `precision.mjs`: `checked` values at data parameters (packages/edits' shape), unsafe twins | 22 | 8 | 0 |
| `boundary.mjs`: what TypeScript checks at a data parameter; `any`, untyped, `holder<any>()` | 26 | 8 | 0 |
| `forward.mjs`: `passes`, a let alias, choices, a JS function, a parameter | 54 | 22 | 0 |
| `hands.mjs`: `hands`, field paths, forwarding actions, returned closures, list callbacks, nested closures | 90 | 52 | 0 |
| `items.mjs`: a list item's field beside a writer (locally) | 35 | 11 | 0 |

The baseline is the build at the start of this round: `rxc` copied before the first edit, and the reference from a copy
of `ref/` then (`ref-change.diff`). Its wrong rows:
- `types`, `hands`: unsafe rows accepted;
- `forward`, `items`: safe rows refused;
- `precision`, `boundary`: both kinds, as each row says.

Every unsafe row is refused by both checkers now, and every paired safe control is accepted.

The earlier rounds' sets, final build: `callback-followups-2-2026-12-18`'s held 84, act 52, exported 14 and types 26, and `callback-followups-2026-12-18`'s
unk 8, ret 94, field 66, adv 30 and hof 26: 0 wrong in each. `conservative.mjs` from the first round is 4 "bad": its
`hof(ignore, bump)` and `hof(keep, bump)` rows expected the coarse refusal, which item 2 removes.

`compiler/test/safety.mjs`: ✓ 1,670 safety and control programs in both checkers. New blocks:
- "hands" (local and import, with a `host.js`/`.d.rx`);
- "items".

One row was relabelled: "refused, conservatively: an unnamed closure's item, another field" is now safe, paired with
an unsafe row for the writer's field.

## What ran on the final build

- **Build.** The final `rxc`, wasm32 module and Node addon were built after the last crate edit (the `data` row fix in
  `blocks.rs`).
- **How the steps ran.** `final.sh` ran once, with `SOLID_NEXT` and `SOLID_VITE_PLUGIN` set. During it, ref `npm test`
  found the key-order difference in section 5. I fixed `ref/src/value.ts` while the language server and port steps were
  running. `rerun.sh` then ran every step that runs the reference again, once each (`logs/rerun/`). The crate-only steps
  were not rerun: the dists, `cargo test`, the language server and the ports.
- **Then** `audit.sh` and `measure.sh` ran, each step once.
- **Where the results are.** Exit codes, seconds and loads are in `logs/*-summary.txt` and `logs/rerun/*-summary.txt`.
- **Load.** The load was 7–13 during `final.sh`. During `measure.sh` it rose to 93, from another project's Rust build.

| Step | Result |
|---|---|
| the 7 dists rebuilt at version 9 (`packages/edits`, six ports) | exit 0 |
| ref typecheck; crate vs ref: checked, `--spa`, `--whole-program`, `--lower`, `--project`, `--editor`, `--nodes`/`--types` ×4 (rerun) | all exit 0; 1,681/1,681 |
| signatures (rerun) | 11,107/11,107 |
| literals and cuts (rerun) | 57,732 cut programs from 337: each answered |
| equiv; props; props:extended (rerun), and props:extended at seeds 2, 3, 2027 (10,000 each) | 219/219; 0 missed, 0 parity differences in each; props 42 refused wrongly (ceiling lowered from 43) |
| handlers ×3 (rerun) | 0 missed, 0 parity differences, 0 crashes; the same counts as the previous round |
| bounds 16/16, soundness 852/852, focused (0 missed, 40 wrong, as before) (rerun) | exit 0 |
| ref oracle, compiled, rejections, ssr (Chromium), types, `npm test` (rerun) | all exit 0 |
| suites (rerun) | all exit 0: compiler node.mjs, safety (1,670), contracts (with the new blocks), packages, drafts (36), followup, confined, runtime-abi, abi, build-lib, edits (109), edits schedules ×3, vite-cache, ssr-text, ssr-setup-wait, ssr-module-host, ssr-host-state, ssr-held, bench strict ("as bench/scorecard.json, or better"), installed_types, runtime `npm test`, language server browser.js |
| `cargo test --release` | 65 + 15 + 1 + 6 passed |
| language server `npm test` (no stale `src/rxc.wasm`) | exit 0 |
| ports' `npm test`: solid-primitives, tanstack-solid-query, tanstack-solid-router, ui-sdk, formisch, kobalte | all exit 0 |
| package audit (`package-fixes-rerun/harness.mjs`) | 67 programs, 5 isolated layouts, the swaps and the browser runs as expected |
| browsers job: composition.mjs in Chromium | exit 0 |
| CP-9 rows (`callback-followups-2-2026-12-18/cp9-rows.mjs`) | **2 of 10 failed: the two timed rows**, at load 74. A 10,000-fn chain was refused in 3.3 s (crate) and 4.5 s (reference), a 1,000-closure chain in 13.3 s and 5.8 s; the bound is 3 s wall. Every verdict and refusal line was as expected. Paired CPU just after, at load 15: crate 1.35 s (baseline) vs 1.41 s (now) for the closure chain, 0.44 s vs 0.44 s for the fn chain. I read it as load, but it ran once and failed. |
| lines; WebAssembly limits | as expected (`lines.txt`; `wasm-limits-after.txt`: every row answers, none traps) |
| rx-tsc probe | as in section 1 |

**Skipped.** Firefox and WebKit (not installed here); the browsers job ran in Chromium only.

## Real code

`realcode.mjs`: every `.rx` under ports/, examples/, bench/, packages/ (5,075 files) checked as an entry.
- **Verdicts.** The baseline ran on the version 8 dists before they were rebuilt, and the final build on the version 9
  dists. 4,923 were compared and **0 verdicts changed**. 152 were refused by version in both: stale `.cache` dists.
- **Paired CPU** (`cpu.mjs`, the two binaries back to back per file, user+system): 3,996 files, **176.2 s → 187.3 s
  (+6%)**, with no verdict differing. The load fell from 38 to 7 during the run. The most slowed files are solid-primitives
  copies under `bench/misuse/.out` (+60–90 ms each).
- **Single-attempt wall:** 322.8 s → 330.3 s.
- **Tradeoff.** This round costs real code about 6% CPU, from the type resolution and the new rows.

## Limits and tradeoffs

- **Trusted:** a function given straight to a parameter declared as data. It is TypeScript's error (TS2345), and the
  checker does not count it.
- **Host types are data:** `HTMLElement`, `MouseEvent` and the like are platform objects whose methods are the host's,
  read as before.
- **Not data:** a qualified name (`ns.T`), a name nothing resolves, an explicit `any`, a type parameter given `any` at
  the call.
- **An inferred type argument is trusted:** `holder()` with `T` inferred `unknown`. TypeScript then refuses the use, or
  checks it.
- **Still coarse:**
  - `wrap(o) { hof(o, bump) }`: forwarding through a callee whose callee is itself a parameter;
  - a part of a parameter as the callee (`hofField(o, f) { o.k(f) }`);
  - a closure given to a parameter callee (`hofX(o, r) { o(() => r()) }` calls `r` whatever `o` is).
- **Past its module:** a hand of a value nested in an exported value is any write (`"*"`).
- **Not followed:** a JS host's callback parameter is called only as its declaration says (`apply(() => bump())` with a
  JS `apply` declared without a handler is accepted, before and after).
- **Lists:** `reduce`, `sort`, a spread, and a list from elsewhere keep MO-10k's reading.
- **Cost:** valid programs near the depth limits stay about as slow as before (section 4).
- **Stall:** the handlers stall was not reproduced, so it is not fixed.
- **Pre-existing miss:** the IIFE row with `let c: any` in the earlier sets is missed before and after.

## Files

- Crate:
  - `compiler/src/check/{type_views,held,runs,stores,summary,blocks,closures,confine,expr,types}.rs`;
  - `compiler/src/{value,signature,infer,reads}.rs`, `compiler/src/check.rs`.
- Reference: `ref/src/{check,value,signature,infer}.ts` (`ref-change.diff`, against the baseline reference);
  `ref/props.ts`' ceiling.
- Tests: `compiler/test/safety.mjs`, `compiler/test/contracts.mjs`; the version fixtures above.
- Docs:
  - spec/02 C-3;
  - spec/03 O-4b;
  - spec/09 MO-3;
  - spec/11 (`rx-signature=9`);
  - guide/packages.md;
  - CHANGELOG.md.

## Reproduce

From the repository root, after `cargo build --release`, the wasm32 build and `npm run build` in `compiler/`:

```
SOLID_NEXT=<solid-next checkout> SOLID_VITE_PLUGIN=<plugin checkout> sh eval/results/callback-followups-3-2026-12-18/final.sh
sh eval/results/callback-followups-3-2026-12-18/audit.sh
BEFORE_RXC=<baseline rxc> BEFORE_ROOT=<checkout with the baseline ref/> WORK=<dir> sh eval/results/callback-followups-3-2026-12-18/measure.sh
N=20 sh eval/results/callback-followups-3-2026-12-18/handlers-stall-probe.sh
```

`realcode/before.json` was written with the baseline binary before the dists were rebuilt at version 9. The baseline
binary and reference copy were scratch builds and are deleted.
