# One rule for callbacks given to callbacks, types read by their grammar (2026-12-19)

Fixes the findings of the latest outside review of `callback-followups-3-2026-12-18`, and simplifies what that round
added. Both checkers (the crate, `compiler/src`; the reference, `ref/src`) agree on codes, lines, messages and signature
text. Nothing is staged or committed.

| Finding | Status |
|---|---|
| 1. `passes` drops feedback | **Fixed.** `passes` and `hands` are removed; one conservative rule replaces them |
| 2. Types taken as data where TypeScript is silent; valid apps refused | **Fixed**, with the limits in section 2 |
| 3. An emitter library checks but does not build | **Fixed** |
| 4. Other C-3 and O-3/O-4b holes | **Fixed**, the factory gap included; three instance shapes stay conservative |
| 5. Handlers stall, cost | Stall **bounded and diagnosed, cause not found** (it did not happen again). Work is down 21% |

## Repeat it

`before/` has the earlier state: HEAD, the working patch, the untracked files and the hashes of the binaries.
`rebuild-before.sh <folder>` makes that tree again (checked: its `compiler/src` and `ref/src` equal the copy the
baseline binary was built from). `change.diff.gz` is everything this round changed. `build.sh` builds what `all.mjs` runs
against; `audit.sh` is the package audit. Final `rxc`: sha256 `2938efa2…`.

## 1. The rule (spec/02 C-3)

A function given to a callee the body does not know (a parameter, a part of one, what calling one answers) is taken to
run there and then, with everything calling it answers. `invokes` and `writes` say it; nothing about the pair crosses a
call. `hofAns((g) => g, bump)`, a `let`, `invoke(o(f))`, `o(f)[0]()`, `o(f).k()` and the rest parameter form are all
`EFFECT_WRITES_OWN_SOURCE` now. In Chromium each of them ran the effect again from its own write (`runtime/before.txt`).

**Refused on purpose.** The rule does not look at what is given for the outer callee, so some safe programs are refused:
`hof(ignore, bump)`, `hofW(ignore)`, `[ignore].forEach(f => { f(bump) })`. The tests name each of them "refused,
conservatively": 18 in `compiler/test/callbacks.mjs`, 24 in `compiler/test/safety.mjs` (17 of those were "safe" rows of the last round).
The way out is to make the inner call where it is written (`ignore(bump)`). No real module here is affected (below).
One module, an import, two re-exports and an installed package now give the same verdict, as `hof((g) => hof(ignore, g), bump)` did not.

## 2. Types (`compiler/src/check/shapes.rs`, `ts.rs`; `ref/src/shapes.ts`)

A type is data only when its grammar says so. This replaced a scan of the type's words. It reads relative `.ts` files,
mapped, conditional, generic and mutually recursive types, across modules. A refusal that comes from a type names it, says
what to write, and is reported at the effect.

`rx-tsc/probe.txt` runs 31 layouts through the real rx-tsc beside the checker. **Wherever TypeScript is silent on an
unsafe layout, the checker refuses.** It accepts five layouts that TypeScript reports (`TS2322`, `TS2345`). That is the
trusted step: a value whose type is checked where it is given to a parameter declared as data.

That probe found two more holes late in the round: `install(anyOf())` and `let c: any = bump; install(c)`, where `install`
takes a `string`. Both are fixed, in one module and through imports.

Limits, refused or documented:
- a type from a package's TypeScript (`import type { T } from "pkg"`), a qualified name and an ambient `declare global`
  type are not read: refused, with the type named. `import { x, type T }` does not parse; write `import type { T }`;
- `<T extends H>` with data `H` is not data (a subtype may be a function);
- **known misses**, all through `any`:
  - an extra member that width subtyping lets through (`holderS({ keep: false, items: { find: keep } })`; TypeScript
    reports it at the use);
  - a function given as `any` to a data parameter of an *instance's* action (`m.install(c)`), or of an imported action
    whose *own module's* effect calls it. In the second case the giving module is checked, and the action's module takes
    its declaration at its word.

## 3. `writes(["*"])`

Both readers take what the printer writes. `compiler/test/roundtrip.mjs` (new, in `npm run test:packages`) makes 400
libraries from a seed, prints and reads them by both compilers, through two re-exporting modules that rename and swap
names, and installs 12 as three packages. 397 of them have a wildcard write. `--seed` and `--cases` change it.

## 4. Called closures, choices, answers, rest parameters, instances

All the review's forms are refused, direct, nested, aliased and imported. The lifetime ones read a source of a disposed
child before (`closeread7disposed` in `runtime/before.txt`).

A factory's parts keep their instance: `m = mk(); effect (m.c) { m.b() }` is refused, and with a second `k = mk()`,
`effect (k.c) { m.b() }` is not. An instance is *not known*, so any instance of its factory counts, when it comes through
a prop, is shared through another module's export, or is one of two a factory makes inside another. A call through a prop
is not taken as a call of an unknown function, so a loop made that way is left to the runtime's guard.

**Found by the reference tests and fixed:** this round had refused `<Child onUse={read => { total := total + read() }} />`
(`S-region-10`), which keeps a number, not the closure. A component now lends what its closure answers apart
(`"onUse()"` in `lends`), and arithmetic holds nothing.

**One existing test changed for a reason:** `bench/misuse/apps/primitives/composition.mjs` used the factory loop to
exercise the runtime's guard. The checker refuses that program now; the test asserts it, and drives the guard through props.

## 5. Handlers, and cost

`ref/conform.ts` bounds every call the parity scripts make. Past the limit it saves the input, stdout, stderr, the process
state, a sample and the open files, kills the child once and fails with the command that replays it. There is no retry.
`ref/conform-controls.ts` tests that. No run of the handlers step stalled in this round, so **its cause is still
unknown**; the next one will leave evidence.

Cost, the earlier build → this one:

| | before | after |
|---|---|---|
| instructions retired, 441 comparable distinct files (`instructions.json`) | 159,344 M | 125,345 M (×0.79) |
| CPU, 3,996 files one at a time (`cpu.json`, load 8–15) | 118.3 s | 68.9 s |
| wall of the same runs, one attempt each, same load | 167.1 s | 112.2 s |
| stress, 86 rows, crate / reference wall (load 10–12) | 7.2 / 9.5 s | 6.7 / 9.4 s |
| reference, 40 largest modules less those it cannot parse (`reference-time.txt`) | 3,833 ms | 3,907 ms |
| `todos.rx` / fully untyped, crate CPU | 10 / 90 ms | 10 / 70 ms |
| `todos.rx` **with only its sources untyped** | 30 ms | **70 ms** |

- The CPU row counts many copies of the same modules under `bench/`; the first row is the fair one.
- The gain is from sharing values that were copied whole (`List`, `value_of`).
- The 30 → 70 ms is a real regression: arguments that may be `any` are read now, which section 2's late fix needs.
- The slowest stress row, "closure chain 84", took 743 → 909 ms in one run each. `bounds` passes 16/16, its limits unchanged.

## Size

The callback analysis is smaller; the checkers as a whole are not (`size.txt`, without comments and blank lines):

- removed: `passes`, `hands`, `may_call`, their launch logic and both signature rows. `runs.rs` went from 1,824 to 1,296
  lines; the one walk that replaced it and `invokes` is 399 (`called.rs`);
- added: reading types by grammar (548 lines, for 149 of the old scan) and relative `.ts` files (167), instances, and what
  is given through `any`;
- total: crate 33,966 → 34,604 lines (+1.9%), reference 14,440 → 15,062 (+4.3%), binary 12.48 → 12.55 MB.

## Signatures: version 10

`passes` and `hands` are gone. New: `reads` (an instance's sources), `any`, the shape of a data type (`"data":[…]` in
`views`), paths through answers and rest parameters, `"prop()"` keys in `lends`. A package of any older version is
`STALE_PACKAGE` until rebuilt; `packages/edits` and the six ports are rebuilt. `contracts.mjs` checks that a used export's
change makes dependents stale and an unrelated one does not.

## Verdicts

- **Real code:** 5,075 files, 4,923 comparable, **no verdict changed** (`realcode/compare.json`; 152 are refused by
  signature version in both runs).
- **Adversarial set** (`callbacks.mjs`, 300 programs, local and through two re-exports, `before-after.mjs`): of 600, the
  earlier build accepted 176 unsafe and refused 34 valid, in both checkers. Now none is other than the test says
  (the conservative refusals above count as wanted).
- **Safety suite:** 2,579 programs in both checkers, and 11 edit sequences where the editor's incremental worker must say
  what a fresh one does after each change of a `.ts` file.
- **Installed layout:** the probe sets (`probes/`) give the same verdicts from source and installed. The review's harness
  did not write an application's own type files in that layout; that is fixed in the copy.
- **Handlers:** 0 unsafe missed, 0 parity differences over 21,500; 63 safe ones refused at the fixed seed, as before.

## Suites

`all.mjs` ran all 47 steps on the final build: 46 passed and `composition` failed, for the reason in section 4. After its
fix, it and the 11 steps touched since passed again (`logs/summary.txt` has both runs, 59 lines). The package audit passes (67
programs, 5 isolated layouts).

**Not covered:** Firefox and WebKit (not installed here); GitHub CI (not run, nothing pushed).
