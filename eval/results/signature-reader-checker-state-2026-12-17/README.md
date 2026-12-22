# The signature reader and the checker's state (2026-12-17)

Follows `../compiler-architecture-2026-12-16`. *Before* is the shared checkout as it stood when this began, uncommitted work
and that record's follow-up included: `rxc` 27cac864e23e6a1c. *Now* is the same checkout with these changes: `rxc`
c04cb045cebc7461. Nothing was staged or committed.

## What changed

**1. A signature is read part by part.** `compiler/src/signature.rs` used 32 regexes to find the parts of an exported line.
It now has one reader that knows literals, brackets and comments, used with the type reader and the row reader that were
there. `ref/src/signature.ts` makes the same decisions in its own code. The rule is in spec/09 MO-9b.

Both reported faults are fixed: text after a component's rows is refused, and a parameter typed
`") : pending fails("` no longer gives the importer an `UNHANDLED_FAILURE`.

**2. The checker's state has owners.** `Checker` had 155 fields that any of its files could change. It has 28: 15 parts and
13 loose ones. Each part is a struct whose fields are private to the file that declares it. `compiler/README.md` says which
part is for what.

- `scope`, `report`, `walk`, `closures` and `tree` do not know `Checker`.
- `names[s]` and `regions[r]` only read. A change is written `edit(..)`.

## Behaviour that changed, on purpose

All of it comes from part 1. What the printer writes for plain names and paths is the same bytes, so the format keeps its number.

1. Refused now, with the place where reading stopped: text left over, a clause cut short, an unknown word, a clause given
   twice, `value` on a kind that has none, a file name with unpaired parentheses.
2. Accepted now: clauses in any order, and paths with paired parentheses or commas.
3. A prop with an odd name is printed as a JSON string.
4. An inline action the compiler named keeps its description, so an importer gets `UNCAUGHT_ACTION_FAILURE` as the body does.
5. A hand-written JavaScript contract with `tracked`, `handler`, `renders(owner)` and the like is no longer taken for a
   signature by the editor and the tools. These are all 19 outputs that differ on the corpus.

## Does it do the same?

| check | result |
|---|---|
| before against now, 41,177 programs (`differential.txt`) | 19 differences in 187,582 outputs, all of kind 5 above |
| the end of part 1 against now, same programs | 0 differences: the split of the state moves no output |
| `ref/signatures.ts`, answers written by hand: 148 rows, 10,033 changed ones, 8 module programs | all as said. *Before*: 3,293 wrong. Of the changed rows it refused 4,174; now 7,086 are |
| crate against `ref/`, 9,493 signature programs | all agree |
| crate against `ref/`, the older modes, with node and type grids | all agree |
| installed declaration types | pass |
| the workflows' jobs on a copy (`suites.txt`) | 74 of 76 jobs passed. The final `done` line is not a job |
| the seven ports built and tested with the new compiler (`ports.txt`) | all pass |
| ten faults planted against the layer tests (`layer-faults.txt`) | 10 caught; the tests before caught 2 |

The two jobs of `suites.txt` that fail:

- `ref-test` was a mistake of this work. The new reference reader gave a context's fields in another order, and the check
  compares them as text. It is fixed, the job's output is now that of *before* line for line, and the 50 jobs that build,
  use the reference or the language server ran again on the fixed sources, and pass (`suites-after-fix.txt`).
- `bench-strict` failed before too, with the same 2 problems: hand-written words in `query-mutation` (27, was 26) and
  `sequential-awaits` (3, was 0).

## Size

Tokens, tests left out (the study's `count.py`).

| | before | now |
|---|---|---|
| compiler, tokens | 395,485 | 401,464 (+1.5%) |
| `check.rs` and `check/`, tokens | 179,017 | 183,752 (+2.6%) |
| `signature.rs`, tokens | 14,112 | 15,359 (+8.8%) |
| compiler, lines with tests | 34,298 | 35,110 |
| `ref/src`, tokens | 274,605 | 276,975 (+0.9%) |
| `Regex::new` and `re!(` in `compiler/src` | 67 | 35 |
| of them in `signature.rs` | 32 | 0 |
| regex literals in `ref/src` | 261 | 235 |
| fields of `Checker` | 155 | 28 |
| methods of `Checker` / of its parts | 317 / 0 | 214 / 244 |
| of `Checker`'s, with `&mut self` | 149 | 132 |
| `rxc`, bytes | 11,499,776 | 11,427,232 |
| Node package, bytes | 10,774,224 | 10,679,840 |
| WebAssembly, bytes | 5,325,536 | 5,262,880 |

The source grew. The accessors of the parts are the cost of the split, and the stricter reader says more than the regexes did.

## Speed

No change beyond noise (`performance.txt`, 8 runs each in turn).

## What is left

- 214 methods are still `Checker`'s and can call each other. Type inference (`types.rs`) is the centre: it reads most parts.
- 13 loose fields, among them the queue of late checks and the context key being resolved.
- `Names` is large (97 methods, spread over the files of the rules that ask them), and any rule can change a symbol by `edit`.
- The reader's rules are the same in both compilers because one person wrote both. The hand-written answers of
  `ref/signatures.ts` are what guards against a shared mistake.

Not tested: Linux, Windows, Intel and WASI builds; the misuse benchmark was not run again.

## Files and repeating it

`reach.txt` and `reach-before.txt` list how many parts of its state each small method of `Checker` reaches. The scripts in
`tools/` name `/Users/thomas/dev/rx-state.noindex`, a scratch folder since deleted, with `base/` *before*, `work/` *now* and
`bin/` the binaries.

```sh
node ref/signatures.ts [rxc]                       # the hand-written answers
node ref/crate.ts --signatures                     # the crate against the reference on the same rows
node ref/compare.mjs <old rxc> <new rxc> <corpus>  # every output of two builds
cargo test --release --test layers                 # in compiler/
bash tools/suites.sh <checkout> <log dir> [regex]  # every job, built in place
bash tools/relink.sh <copy> && bash tools/ports.sh <copy> <log dir>
```

## Independent review follow-up (2026-12-17)

The sections above describe the original run. Its raw logs and binaries' measurements are unchanged.
Counting only lines with ` exit ` in `suites.txt` gives 76 jobs, including 74 with ` exit 0 `.
The later `suites-after-fix.txt` records 50 successful reruns.

The review started from `c04cb045cebc7461`. Rust consumed a second `rejects` or `uses` while testing
whether the first was present. A caller catching only `Late` passed when `Big` was in a second clause.
Both readers now refuse that clause at its start. A single clause listing both classes still gives
`UNCAUGHT_ACTION_FAILURE` for `Big`. They also refuse duplicate prop names and repeated prop clauses,
including variants of `view`. An action and its prop can each have their own `catches`.

The type scanners and package ABI reader skip comments while finding brackets. Generic text and
literal types retain their spelling. Both signature readers accept spacing around `ref`, tabs before
clauses and JSON whitespace in `mutates( [0] )`. Context projections in `value` require a `#`.
Printed relative paths through `.rx#` can contain unmatched parentheses. An opening parenthesis
after an unmatched close remains a clause boundary. The package builder uses TypeScript's module
specifier locations to rewrite relative imports containing apostrophes. The printed format stays at version 3.

### Checks on the follow-up

| Check | Result |
|---|---|
| `node ref/signatures.ts` | 181 hand-written rows, 12,380 changed rows (8,529 refused), 16 module programs, all as expected. The starting binary missed 38 checks on this expanded set |
| `node ref/crate.ts` and its `--signatures`, `--types`, `--nodes` runs | All 1,660, 11,107, 11,909 and 8,839 programs respectively agreed |
| Type grid with `--project`, `--editor`, `--lower` | All 9,395 accepted projections agreed. Both other runs agreed on all 11,909 programs |
| `cargo test --release` | 81 passed. The separately run ignored test parsed 11,174 installed annotations |
| Checker boundaries | All six injected faults caught on a scratch copy. The tests also include small source samples for each fault |
| Reference typecheck and tests, Node tests, installed packages | Passed, including the package built by `rxc build --lib`, packed and installed without sources |
| Package builds and ABI | 32 build checks and 34 ABI checks passed |
| Language server | Browser and incremental tests passed. 41 checks passed with each of WASM and the CLI, and 50 passed in the TypeScript suite |
| `node bench/run.mjs --check --strict` | Same two pre-existing word counts as above, 27 against 26 and 3 against 0. All acceptance, type, runtime and rejection checks passed |

The six faults were a new loose field, a part declared in `check.rs`, visible fields behind a
`Box`, a method returning a mutable reference, `IndexMut` on `Names`, and a JSON kind read through
a constant. These are source checks. They do not expand macros or resolve arbitrary aliases.
The 13 loose fields remain explicit exceptions. The approved `edit` methods still lend individual records.

A probe with 51 variants of generic comments kept `MUTATION_IN_PLACE` on re-import in both readers.
The probe's direct `a.push(1)` also gives `LIST_NOT_OWN` in the library itself. The package test therefore
builds valid copying functions and adds `mutates([0])` to one installed contract for the negative check.
An initial package run reached `rx-tsc` while the old WASM was still installed. It passed after the
language server copy was refreshed. No other workflow jobs or ports are claimed as rerun here.

Rebuilt on macOS arm64. SHA-256 prefixes are `f72ab858472b2c52` for the CLI, `2a1c6405fc9a63c8` for
the Node addon and `4de8ca45c71589fe` for WASM. The language server copy matched byte for byte.
All three rejected both repeated clauses, reported the mutation on a commented generic and accepted
its control without the mutation row.
