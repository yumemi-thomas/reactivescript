# The projection as an oxc tree (2026-11-29)

What was asked: build the TSX projection (`compiler/src/project.rs`, `rxc project`, the content mapper's store) as an
`oxc_ast` tree printed by oxc's codegen and its source map, instead of text assembled by hand with mappings recorded
beside it — the rsvelte review's item 2 ([`rsvelte-architecture-2026-11-28.md`](rsvelte-architecture-2026-11-28.md):
"reject for now … revisit … when the projection must be printed by oxc"), after the positions work
([`positions-2026-11-29.md`](positions-2026-11-29.md)) gave every node a span. Done; the old text builder (`Code`, `W`)
is gone. The decisions below were taken here, by the implementer, and are recorded so they can be undone.

**Measured on.** Tree `34702d76` (fork `claude/magical-bell-pfhb1w`, on `e3e787b3`; the baseline is `e3e787b3`'s rxc, built
alike). Solid `solid-js 2.0.4 (next @ caba92afb)` (ref/SOLID_NEXT), rx-tsc `0.3.1 (tsrs 7.1.0-beta.tsrs5, TypeScript
7.1.0-beta 3e9236361fa9)`, bench install `bench/package-lock.json` `9ad2e39b9899`, Node 26.13.0, rustc 1.99.1, Apple M4 Pro,
release builds. Every result was written to a file and read whole; the comparison scripts were throwaway (outside the
repository).

## What rsvelte does, and what was taken

The brief said rsvelte builds its TypeScript as an oxc tree printed by codegen. Its **Svelte → TypeScript projection does
not**: `crates/languages/svelte/typescript_projection` lowers to a projection tree of its own (`syntax_tree.rs`, a `Node`
enum with node identifiers, source spans and `Source`/`Identifier`/`StringLiteralAt` leaves) and prints it with its own
printer (`emit.rs`), which writes `copy` (a verbatim mapping), `atom` (a range) and plain text — a projection needs the
start *and* the end of each mapped piece, and oxc's codegen maps only starts. rsvelte uses `oxc_codegen` for compiled
JavaScript (`typescript/compile/src/print.rs`), reading its source map as point mappings through a `Cursor` over
(line, UTF-16 column). Taken from it: that `Cursor` (tsx.rs), the projection's three kinds (copy, atom, the projection's
own), the codegen options (no comments), and P3's "never print and parse to *build*": the tree is never rebuilt from text.

## Decisions

**1. An oxc tree, printed by oxc (taken).** project.rs builds an `oxc_ast::Program` with `AstBuilder` (`tsx.rs`, `Tsx`);
`oxc_codegen` prints it (two-space indent, comments off). oxc_codegen, oxc_parser and oxc_ast_visit 0.144 were in the
lockfile already (Solid's compiler): direct dependencies now, no new crate, and the WebAssembly build takes them.

**2. Spans are keys; what a node is of the `.rx` is beside it.** A node's span is `3k..3k+2` for the `k`-th node built (a
helper's is empty, `3k..3k`, so the source map writes no token for it), and `Place` `k` says what it is: `copy` (text the
same on both sides — CP-8c's mapping — with the node of the `.rx` tree it is the text of, for `names_misplaced`), `atom`
(a range), `raw`, `design`. The program's `source_text` is `3n` blanks, so a source-map token's original column is the
key. Rejected: carrying `.rx` offsets as spans — oxc's printer reads spans as positions in its `source_text` (comments,
`add_source_mapping_end`), two nodes can share a `.rx` span (a declaration and its name), and a node with no `.rx` text
(a helper) needs a place too. The emitter (`oxc.rs`) made the same choice: print-order positions, `.rx` places beside.

**3. Starts from the source map, ends from a parse of the print (the one part that is not rsvelte's).** oxc's codegen
maps where a node starts (`add_source_mapping(span)`), not where it ends, and puts parentheses where precedence needs
them, after it mapped the start: TypeScript reports an error on `(a + b)` at the parenthesis, and a range must start there.
So the printed text is parsed once (`oxc_parser`, `preserve_parens`), in an arena of its own, and walked beside the tree
built, node for node in `oxc_ast_visit`'s order (`Zip`): each built node's twin gives its extent; a
`ParenthesizedExpression` before it gives a second range, with the parentheses; a raw node's twin is taken whole; the
printer's `;` after a statement written as text is skipped. A node the walks do not agree on is `drift`, reported per
file by `rxc project` and refused by `ref/crate.ts --project` (0 on every corpus below); the source map's starts stay the
mappings' (so a drift would cost ranges, not mappings). Rejected: (a) inverse layout rules per node kind — replicating
codegen's precedence (`p.wrap(precedence >= …)`), spacing and arrow-parameter rules, which the tree would silently depend on;
(b) a printer of our own, rsvelte's way — a second printer of TypeScript to keep beside the emitter's oxc; (c) ends taken
as "the next token" — an over-long range claims the parenthesis of the node after it (an arrow's `(x) =>` starts with its
parameter's token), which moves errors. The parse reads positions only; P3 is about building trees from printed text,
which this does not do.

**4. Written types stay text.** A type, a type parameter list and a literal as the projection writes it are text in the
`.rx` tree (07 §2); they are printed raw — an identifier whose name is the text (`raw`, `raw_type`, `raw_tparams`,
`raw_stmt`), which the printer writes as it is. Parsing each type with oxc would be "P3 in the other direction" (the
review's words) for no gain the checks can see: a type is one mapping either way. A name that is not one word (a method
`toast.success`, MO-8t) is printed raw. One mapping changes because of this: codegen writes a single type parameter as
`<T,>` in TSX, so a type parameter list's mapping is what is between the brackets (105 mappings in `--project`, 420 in
`--text --project`; the same `.rx` text otherwise).

**5. Parity is the same program (CP-5, CP-8c).** The crate's text is no longer `ref/types/project.ts`'s (spacing,
parentheses, `<T,>`, `else {}`), and ref's stays text (a second rewrite of the reference would buy nothing the checks
need). `ref/crate.ts --project` now parses both with oxc (`rolldown/utils` `parseSync`, TSX, the TypeScript AST) and
compares the trees with `start`, `end`, `range`, `loc`, `raw`, `EmptyStatement` and white-space JSX text with a line break
left out, and the parser's messages; the other files (a `.d.rx`'s declaration, a signature's or a JS module's stub) are
compared as text; every mapping must hold, no name misplaced, no drift. The line table (`lines`) is no longer compared:
it is computed from the mappings (each projected line, the `.rx` line of what starts first on it). Byte parity was kept
until this change: 886/886 and 3,556/3,556 programs agreed text for text at `e3e787b3`.

**6. Helper text is marked, not guessed.** `Place::design`: text the projection writes on purpose with no place in the
`.rx` — the prelude's imports, the entry's mount (MO-1c), a slot bound again after an `await` (TY-2a), and what the loader
made, which has no span (CP-8a: a destructured component's `props` and its equations, a render prop it forwards, an
attribute it adds). `rxc project` and the store list its extents as `generated`; ref/srcmap reads them where it guessed
from the layout (the projection's first line, its last four lines), and counts a name as by design only when no mapping
or range holds it.

**7. Source-backed text is mapped.** A typed catch's name and classes, an `errored`'s and a `catch` expression's, a named
render prop's name, an error's type alias, a server fn's name in its `__.wire`, a re-export's name a plain import binds
too; and a range for a namespace's member (MO-11q: `<Select$Root>` onto `Select.Root` as written, its import alias onto
`Select`), which had none — TypeScript's error on such a tag (a prop it lacks) was dropped.

**8. Markup a child a line.** Each JSX child after white space with a line break (which JSX drops), as the old projection
laid it out: the line table and a reader see the view's lines. **9.** `declaration_file`, `boundary_checks` and the
other `.d.rx`-as-TypeScript functions moved to `dts.rs` (rank 11): they print rows, which are text, with no mappings.

## Type verdicts

Against `e3e787b3`'s rxc, rx-tsc's whole answer (every line: file, line, column, code, message; exit status) compared
byte for byte:

| units | how | answers | the same | TS errors (new) |
|---|---|---|---|---|
| bench: 173 task and coverage folders (every good program and probe of `bench/run.mjs --check --strict`; the new run exit 0; the base run's 5 Vite-built tasks crashed for want of the Node-API binding and were run again with `--task` once it was built, each exit 0) | each rx-tsc call logged | 303 | 303 | 133 |
| scenarios: every program, table, accepted and types variant (as `ref/types/run.ts` takes them), each written as a project | rx-tsc, base vs new | 753 | 753 | 343 |
| examples with a tsconfig (6) and eval reference apps (21, given one) | rx-tsc, base vs new | 27 | 27 | 158 |
| bench/mapper.mjs: tsrs through the content mapper against rx-tsc | 125 units | 101 errors, 0 differences, before and after | | |

**No verdict moved; no difference to justify.** `RX_CRATE=1 ref/types/run.ts`, which places by the projection's line
table and not by its mappings, passes 753/753 both ways, and 5 of its lines moved — each to the right line: S-locals-1
TS2322 1 → 2 (the returned `x`, on line 2), S-types-1 TS2339 4 → 5 (`e.max`), S-types-4 TS18047 8 → 10 and 6 → 9
(`detail.id` after the `await`): the old table gave a statement its declaration's first line. S-surface-7's line shows
the other of its two TS2365s first (`a < \`x…\`` and the `>` after it): without the old parentheses both start on `a`, and
the runner prints the first; rx-tsc's whole answer for it is the same.

Positive controls for the comparisons: with the plant below, 14 of the 27 example/eval answers differ (an error at
`main.rx(27,32)` moves to `(27,19)`), 31 of the 753 scenario answers.

## Mappings

| | before (`e3e787b3`) | after |
|---|---|---|
| crate.ts --project, 886 programs (2,676 files) | 83,491 mappings, 69,257 range spans | 84,306 (105 moved inside `<…>`, 920 new, 0 lost); 69,398 range spans (141 new, 0 lost); 0 unverified, 0 misplaced, 0 drift |
| crate.ts --text --project, 3,556 programs | text for text | the same program; 0 unverified, 0 misplaced, 0 drift |
| ref/srcmap project, 1,260 files of 919 programs | 46,443 ok of 46,859; 416 missing; 1,007 by design; 289 in a range | 46,807 of 46,809; 2 missing; 1,057 by design; 379 in a range; 0 wrong |
| ref/srcmap store, 216 modules | 24,020 of 24,072; 52 missing; 128 by design | 24,061 of 24,062; 1 missing; 138 by design |
| the crate's own checks in srcmap | 67,251 mappings, 0 unverified, 0 misplaced | 67,858, 0, 0 |
| bench/mapper.mjs store, 125 units | 27,007 segments (12,732 mappings, 12,109 ranges) | 23,906 (12,784, 10,690): the old "inside the parentheses" ranges exist where the printer writes parentheses |

The 2 + 1 left: a render prop the loader makes from `renderItem={use item}`, whose prop's name was in an attribute it
removed. ref/srcmap's expected failures: 374 → 185 units (191 project and store units left the list; the maps and app
lanes are the emitter's, unchanged).

## Positive control

In a throwaway copy of `compiler/` (outside the repository, removed after), `tsx.rs` with `PLANT=span`: every 13th node
of the tree read with its neighbour's place — a wrong span in the tree. `ref/crate.ts --project` 56/886 (7,682 mappings
that do not hold; `names_misplaced` 52 in 40 files); ref/srcmap 1,190 differences (project wrong 0 → 1,536, missing
2 → 4,677; store missing 1 → 3,186); `compiler/tests/positions.rs`'s new test fails (171 nodes drift); the rx-tsc
comparisons above differ (14 of 27, 31 of 753). The old positions test passed under the plant (it asserts one mapping),
hence the new one: a program that writes most kinds of node, every copy the same text, no name misplaced, no drift, a
member's dot, a caught class, and the printer's parentheses in a range from the parenthesis. No plant: 886/886, 0
differences, the test passes.

## Performance

`node scripts/heavy.mjs oxc-projection-perf --exclusive`, base (`e3e787b3`) and new (`34702d76`) interleaved, a new process
per run, medians of 5; CPU is `/usr/bin/time -l` user+sys at 10 ms resolution (UNMEASURED below about 50 ms).

| unit | wall ms, base → new | CPU ms | max RSS MB |
|---|---|---|---|
| `rxc project`, crate.ts --project's 1,759 requests on stdin | 261.7 → 294.9 (+12.7%) | 240 → 280 | 28.1 → 28.7 |
| `rxc project`, 40 bench task entries (sum of medians) | 291.5 → 301.9 (+3.6%) | UNMEASURED | ≤8.7 → ≤9.5 |
| `rxc project` u6 (443 lines) | 8.9 → 8.6 | UNMEASURED | 7.8 → 8.9 |
| u60 (4,385 lines) | 64.9 → 63.2 (−2.7%) | 50 → 50 | 19.3 → 24.4 |
| u600 (43,805 lines) | 3,552 → 3,665 (+3.2%) | 3,530 → 3,580 | 118.8 → 166.4 (+40%) |
| keystroke: `rxc serve` analyze examples/cart.rx, first answer / warm (median of 20 in one process) | 8.5 / 0.85 → 9.2 / 0.82 | UNMEASURED | 9.0 → 10.0 |
| … eval desk9/rx-one/main.rx | 9.0 / 3.42 → 9.4 / 3.75 | 70 → 80 (process) | 9.8 → 10.8 |
| … synth u60.rx | 39.2 / 34.0 → 37.9 / 31.2 | 700 → 650 (process) | 201 → 200 |

Time is within a few per cent but for the corpus of 886 small programs (+13%: a print and a parse per file); memory grows
with the module (u600 +48 MB: the tree, its places, and the print's parse at its peak). Two trims were made and kept
before these runs, each with the answers byte for byte the same: a helper node keeps no place and gets no source-map
token; the parse has its own arena and is walked as it is visited. Warm, in-process timing beyond the 20 analyze answers:
UNMEASURED. (Why `rxc project` u600 takes 3.5 s in both: not looked into; it is not the projection's print.)

## Structure

`scripts/structure.json`: project.rs 1,983 → 1,859 (the text builder gone, the declaration-file functions moved out; the
tree builder is longer than the strings it replaces), `tsx.rs` 726 (683 when first recorded, raised by hand after the trims: the sparse places and the walk as it is visited) and `dts.rs` 389 new (rank 11 beside `oxc`, in
`LAYERS` and spec/11 CP-9's table); no new edge.

## Left

- The 2 + 1 srcmap names above.
- A drift falls back to the source map's starts for ranges (0 on every corpus here); a parse of the print the parser
  recovers from (an `await` in a function that is not async, written so by the old projection too) is walked.
- Memory at u600 (+40%): the built tree and the print's parse are alive together during the walk.
- The language server and the store keep Volar's and the mapper's treatment of ranges as before (a position inside a
  range maps linearly from its start in Volar, to the whole original in the mapper).
