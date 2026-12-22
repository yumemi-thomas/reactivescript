# The compiler's architecture, in stages (2026-12-16)

*Before* is the shared checkout as it stood on 2026-12-16, uncommitted work included: `rxc` 579a4ddb09ddd4fd. *Now* is the
same checkout with these changes: `rxc` 1fa30d54a1710e6e, byte-identical when built in two different directories. Nothing was
committed. The study behind it is `/Users/thomas/dev/rx-simplify-fable.noindex/REPORT.md`; its patches were read, not applied.

## Follow-up on 17 December

The measurements below describe the original refactor build. The baseline `check.rs` had 16,366 lines, corrected here
after checking the snapshot. Most of those lines moved to other modules. The original grids missed multiline
index and call signatures, constrained `infer`, and methods without a result annotation. Independent tests found
that unreadable contracts could hide diagnostics and that a missing return span could crash the CLI.
The follow-up adds those examples and checks installed annotations separately. Run
`cargo test --release --test installed_types -- --ignored` in `compiler/` after installing the reference dependencies.
This last test checks parsing only. The cases in `ref/typewords.ts` exercise agreement with the reference, and
`compiler/src/check/tests.rs` checks that the callback diagnostic actually fires.

## What changed

| stage | now | guarded by |
|---|---|---|
| 1. gates | two builds compared output for output; programs for every kind of node, binder and block; every place a type word may stand; literals and export names that spell the language's words; programs cut short | `ref/compare.mjs`, `ref/nodes.ts`, `ref/typewords.ts`, `ref/literals.ts`, `ref/cuts.ts`, in `suites.yml` |
| 2. types and rows | a written type is read once, as a tree with spans (`ty.rs`); a signature's rows by one reader (`Rows` in `signature.rs`, `rowsOf` in `ref/src/signature.ts`) | `ref/crate.ts --types`, S-module-76, `rx-tsc` tests |
| 3. the tree | one description of what each node holds and binds (`visit.rs`); the checker, the emitter, the projection and the facts walk with it, not over JSON | `visit.rs` and `reads.rs` unit tests, `ref/crate.ts --nodes` |
| 4. layers | `parse.rs` split into text, scan, types, program, declarations; `check.rs` (16,366 lines) into 26 files; a module uses only those above it in `lib.rs` | `compiler/tests/layers.rs` |
| 5. solid-toolchain | a prototype that passes; not adopted | `toolchain/` |

## Behaviour that changed, on purpose

Found by comparing old and new; each is in `CHANGELOG.md` and spec/09 "Where a word is a word". Outside the grid of type
words, 22 outputs of the corpus's programs differ, all from rulings 1 and 2 (S-module-61, `ports/solid-primitives/src/promise.rx`).

1. `keyed` before a callback's type says nothing of what the callback answers: no `accepts`/`answers` rows come of it.
2. A generic function type is a function type: what a fn answers is then a command, as without `<T>`.
3. A word before `<T>(…)`, in an array, a tuple or a union, or after `=>`, is read. Where it means nothing it is refused;
   before, it reached TypeScript as text it cannot read. On the grid of 11,896 programs (`verdicts-types.txt`): 384 that the
   checker accepted are refused, all with a word where it says nothing; 17 refused or not loaded are accepted.
4. A quoted key that holds a `:` is a field. 5. A method's parameters are not fields beside it.
6. `keyed` on a member of a union counts.
7. `rx-verify`: a prop that is an array of functions is no longer a claim, a prop of a generic function type is one.

Fixed with it: a literal type that spells a word was rewritten for TypeScript (`"status: pending review"` became
`"status: review"`); a signature was cut at a literal that spells a row; the compiler died on 9 of the grid's programs and on
files cut inside a literal or a type.

## Does it do the same?

| check | result |
|---|---|
| old against new over stages 3 and 4 alone (walks, layers) | 0 differences in 176,270 outputs, 38,615 programs |
| old against new functions, called directly on every node of 20,495 programs (`walk-equivalence.txt`) | 0 different, but `spans::walk` in 13: the list of `for x in xs` is now given too; no output moves |
| the crate against `ref/`, 14 modes | agreement on the cases in these suites only (1,660 scenarios and examples, 8,838 node programs, 11,896 type programs) |
| one fault at a time in `visit.rs` | 87 planted, 87 caught by its unit tests |
| one fault at a time in the rules' own walks (`faults-rules.txt`) | 45 planted, 41 caught. Of the 4 left, one changes nothing (6: a closure with statements has no other part); three were gaps, now tests that catch them (12: `reads.rs`; 23, 24: `ref/nodes.ts`) |
| the workflows' jobs, on a copy of the integrated checkout (`suites-integrated.txt`) | all pass but the strict bench, which failed before too |
| the misuse benchmark, against the run of the same day on *before* (`misuse.txt`) | 870 rows, 0 different in diagnostics, outcome or advice |

Two mistakes of this work the gates found, for the reviewer to know where they were weak:

- The study's patch for the effect rule stopped looking into an inline `action { … }`: an effect that writes its own source
  was accepted. 141,590 equal outputs did not show it. Programs with every statement in every block did (411 differences).
- The new row reader took an export named `calls`, `value`, `keeps`, … for a row. Both compilers had the same mistake, so
  parity did not show it; `compiler/test/abi.mjs` did. `ref/literals.ts` now places every word as an export's name.

## Failures that were there before

- `node bench/run.mjs --check --strict`: 2 problems, hand-written words in `query-mutation` (27, was 26) and
  `sequential-awaits` (3, was 0). The same on *before* (`suites-before.txt`).
- `ref/bounds.ts` failed once under load (238 ms for a limit of 200, with `ref/` at 3 s beside it) and passed 5 times of 5 after.
- Not touched: `action go(note) { let note = … }` emits two `const`s; `ref/compile/emit.ts` prints an arrow as an operand
  without parentheses; in 3,901 programs of the type grid a word in a place the spec does not define still reaches TypeScript.

## Size

Tokens, so that reflowing lines changes nothing (the study's `probes/count.py`, tests left out; `check/` counted on both sides).

| | before | now |
|---|---|---|
| compiler, tokens | 401,459 | 395,615 (−1.5%) |
| compiler, lines with tests | 34,596 | 33,543 (−3.1%) |
| largest file | `check.rs` 16,366 lines | `emit.rs` 2,864 |
| `ref/src`, tokens | 275,019 | 274,255 |
| regexes, compiler | 88 | 66 |
| regexes, `ref/src` | 278 | 257 |
| rules that read the tree as JSON | several | none (`tests/layers.rs`) |
| `rxc` / Node package / language server's wasm, bytes | 11,491,760 / 10,838,592 / 5,387,429 | 11,499,408 / 10,773,536 / 5,318,702 |

The compiler is not much smaller. The walks went from dozens to one description, and the type reader replaced 22 regexes;
the rules themselves are as many as they were. 433 lines of gates and a test of layers were added beside it.

## Speed

Old and new in turn (`performance.txt`). `project` takes 4–6% less, `lower` 1–10% less. `conform` takes 1% more on the
scenarios and 2–3% more processor time on the node programs.

## solid-toolchain

`toolchain/toolchain.patch` is the whole change: `Cargo.toml` and five lines of `oxc.rs`. It takes `solidjs-compiler` from the
public repository at 7a24024 (its `main` that day, level with the Solid pin c6b6898), with Oxc 0.162. No local path.

The trap: in Oxc 0.162 a key is computed or not by its type, so the old `PropertyKey::new_string_literal` still compiles and
prints `["id"]`. The patch uses `new_static_string_literal`.

| gate | result |
|---|---|
| parity (`--lower`, with `--nodes`, with `--types`) | all agree |
| compiled, SSR and hydration, packages, Vite, Kobalte, Formisch, Start, the language server | all pass (`toolchain/suites.txt`) |
| Node package here, and `wasm32-wasip1-threads` | build and pass `test/node.mjs` |
| code | 42 outputs differ (14 modules, three targets), by redundant parentheses only (`(a < b) > c`); the same after esbuild prints both |
| source maps | 39,178 maps differ: 36,914 map a line they did not, 3,019 lose one (all the ones looked at are DOM output), 2,235 differ in columns only. `ref/crate.ts`'s map checks pass |
| the lines lost (`toolchain/lost-lines.txt`, a sample) | only the brackets of a fragment's array in DOM output, `[`, `];`, `]);`: they map to the component or the enclosing element, no longer to the first one |
| size | `rxc` 11.5 → 17.6 MB, Node package 10.8 → 16.8 MB, WASI 7.1 → 11.0 MB; the language server's wasm does not change (it has no lowering) |

Not adopted, because of what it changes beside the compiler:

1. Every install grows by about 6 MB. The new pipeline brings 21 more crates (semantic, passes, plan, check, HTML, props);
   a feature there for lowering alone would be the thing to ask for.
2. CP-1b says the Solid pin in `Cargo.toml` is the commit in `ref/SOLID_NEXT`. With two repositories that needs a new rule
   and a check. The repository has no release, so the pin is a commit of a `main` that moves every day.
3. `napi-build` goes from an exact 2.4.1 to 2.7. WASI works with the `build.rs` we have. The Linux, Windows and Intel
   packages were not built here.

To adopt it: apply the patch, `cargo update -p solidjs-compiler`, run the jobs of `suites.yml` and `compiler.yml`'s matrix.

## What is left

- `check/` is one layer. Its files are methods of one `Checker` and call each other freely; the split makes them readable,
  not separate. Splitting the state is the next step worth taking, and needs its own gates.
- `emit.rs` is whole (2,864 lines).
- `ref/` reads types with its own scanner, in other ways than the crate, on purpose: that is what makes it a check.

Look first at: `ty.rs`, `Rows` in `signature.rs`, the arms of `visit.rs` that order and bind, and `reads.rs`.

## Files and repeating it

| file | what |
|---|---|
| `suites-integrated.txt`, `suites-before.txt` | one line per job |
| `faults-rules.txt`, `walk-equivalence.txt`, `verdicts-types.txt`, `performance.txt`, `misuse.txt` | as named above |
| `toolchain/` | the patch, its jobs, its differences |
| `tools/` | the scripts. They name `/Users/thomas/dev/rx-refactor.noindex`, where `base/` is *before*, `work/` *now* and `bin/` the binaries |

```sh
node ref/crate.ts --requests /tmp/scenarios.json                   # and --nodes, --types
node ref/compare.mjs <old rxc> <new rxc> /tmp/scenarios.json       # every output of two builds
node ref/crate.ts --nodes --lower                                  # each mode alone, or with --nodes or --types
node ref/literals.ts && node ref/cuts.ts compiler/target/release/rxc /tmp/scenarios.json
bash tools/suites.sh <checkout> <log dir> [regex]                  # every job, built in place
```
