# The projection's own printer, and `rxc project` made linear (2026-11-29)

What was asked: rework the TSX projection's printer the way rsvelte does it — a projection tree of our own and a printer
that writes into an emitter recording each mapping's start *and* end as it writes — in place of the `oxc_ast` tree printed
by oxc's codegen, parsed again by oxc and walked beside the tree to find where each node ends
([`projection-tree-2026-11-29.md`](projection-tree-2026-11-29.md); its costs: `rxc project` +13% on the scenario corpus
against the text builder before it, +40% memory on u600); keep what that step gained; and find and fix why `rxc project`
was superlinear (u6 8.6 ms, u60 63 ms, u600 3.6 s: ×55 for ×10, older than the oxc tree). Done, in two commits. The
decisions below were taken by the implementer and are recorded so they can be undone.

**Measured on.** The two commits as first written on `153740b7` (`d48a5454`) and as rebased on `78050969` and on
`c3b42417` (the fork `claude/magical-bell-pfhb1w`, where another agent pushed meanwhile; the projection's code is the same
in all three). Each comparison is against the rxc of the head it sat on, named in its row; the timings against `6cc75cf0`
(which projects the same text) and `ae9aefb4` (the linear fix alone) — all release builds. Solid `solid-js 2.0.4 (next @ caba92a)` (ref/SOLID_NEXT), rx-tsc `0.3.1 (tsrs 7.1.0-beta.tsrs5,
TypeScript 7.1.0-beta 3e9236361fa9)`, bench install `bench/package-lock.json` blob `0142eef4c731`, Node 26.13.0, rustc
1.99.1, Apple M4 Pro. Every result was written to a file and read whole; the comparison and timing scripts were throwaway
(outside the repository).

## What rsvelte does, and what was taken

`crates/languages/svelte/typescript_projection` lowers a component (`lower.rs`) to a projection tree of its own
(`syntax_tree.rs`) and prints it (`emit.rs`, `Printer`) into the kernel's `Emitter` (`kernel/src/output/emitter.rs`): an
output `String` and the mappings and atoms beside it, each pushed as the text is written — `copy` (the same text on both
sides, a mapping of a start and a length), `atom_since(start, original)` (a range: the generated start recorded before,
the end read when it is pushed), `ignore_since`, all presized (`with_capacity`, from buffers taken from a pool sized by
the source). Nothing is read back from the text. Taken: the shape (a tree, a printer, an emitter that records extents as
it writes), presized buffers (the print's `String` from the `.rx`'s length, the mappings and ranges from the number of
placed nodes). Not taken: the buffer pool (one projection per module per request here; the allocation is not where the
time is), and rsvelte's content mapper's lookups (ours is `mapper.rs`, unchanged).

## Decisions

**1. A tree of the projection's own (`tsx.rs`).** `Ex`, `St`, `Decl`, `Ty`, `Param`, `Arg`, `Prop`, `El`, `Tag`,
`Attr`, `Child` — only the kinds the projection writes; a written type, a type parameter list and a literal stay text
(`Name`, printed as it is: 07 §2, decision 4 of the oxc-tree note). project.rs builds it as it built the oxc tree, call for
call: the builder's functions kept their names and arguments (`t.call(t.gen(), f, None, args)`), so the change to
project.rs is the types and the places that called oxc's constructors directly. Rejected: keeping `oxc_ast` and printing
it with a printer of our own (an arena tree of every TypeScript node kind, built for a printer that knows twenty); a tree
that is text with marks (the format strings the oxc step removed).

**2. Keys, as before, but no spans.** A node that may be something of the `.rx` has a key, the order it was built in;
`slot_of[k]` is its slot (what it is of the `.rx`, `Place`; where it was printed) or none. A range added later
(`set_atom`, an expression's) or a mark (`set_design`) gives the node a slot then. Mappings, ranges and generated extents
are listed in key order, as they were — which is why the order of the builder's calls was kept. `Place::raw` is gone (it
told the parse walk to take a node's twin whole).

**3. The printer records as it writes.** `Printer` writes into a `String` presized at twice the `.rx`'s length; for a
placed node it records where its first token starts and its last ends (white space around a node — an indent, a line
break, the space before a name — is not its own), and the parentheses it put around it as a second range from the
parenthesis (TypeScript reports an error on `(a + b)` there). A statement's extent ends past its `;` (a declaration
inside `export` too), as oxc's parser spans them. Copies are mapped from the node's start (less a member's dot, `lead`);
pieces inside raw text from the raw node's start plus their offset. No source map, no `Cursor`, no parse, no `drift`.

**4. The printer's layout is oxc's codegen's.** Two-space indent; the same parentheses (oxc_syntax's precedences, the
binary visitor's rule for a left and a right operand, `??` beside `&&`/`||`, an arrow below assignment, a call or chain
below `new`, an object at the start of a statement or an arrow's body); a space where two operators would read as one
(`- -x`) and before a name after a word (`type X`, `function f`); `<T,>` for one type parameter in TSX; an array of three
items and an object of two fields a line each; a string literal in double quotes with codegen's escapes (`\0`/`\x00`,
`\x07`, `\b`, `\v`, `\f`, `\n`, `\r`, `\x1B`, `\\`, `\"`, `<\/script`, U+2028/9, U+00A0); `</script` escaped in a template's
text. So the text did not move with the printer — which made every comparison below a comparison of the same text, and
means a later change of layout is a change of its own. Rejected: a layout of our own now (every type verdict and line
table would have had to be re-justified at once, for nothing the checks need).

**5. Nothing in rxc reads its print back; the tests do.** The drift counter went with the parse. In its place,
`ref/crate.ts --project` (which already parses both projections with oxc for CP-5's tree comparison) and
`compiler/tests/positions.rs` (oxc_parser and oxc_ast_visit as dev-dependencies) hold every range and every helper extent
to a node oxc's parser reads in the projection, or the parentheses around one. (TS-ESTree spans an identifier with its
type annotation, `props: T`, where oxc's own tree spans the name: crate.ts takes either.) oxc_codegen, oxc_parser and
oxc_ast_visit are no longer the crate's dependencies (Solid's compiler keeps them in the lockfile); `rxc` is 0.7 MB smaller.

**6. One range moved, on purpose.** A literal written as a statement (`0;`, `"x";`) — in three refused programs of
S-module-12, × 4 encodings in `--text` — had a range over `0;`: the old walk took any statement whose expression was a raw
name for a raw statement and gave the name the statement's extent. It is now `0`; the statement's own range (`0;`) is as
it was.

## The superlinear `rxc project`

Cause, shown by sampling u600 (`sample`, 1 ms): `names_misplaced` (project.rs, CP-8's check of each mapping against the
syntax tree, run by `rxc project` for every file it prints) took 2,697 of ~2,750 samples. Its `own(of)` — the leaves of a
node that are its own — filtered `Program::names`, every leaf of the module, for each mapping it checked: mappings ×
leaves, quadratic in the module. Fix (commit `ae9aefb4`, before the printer): the leaves are sorted by start, so a node's
are a run of them, found by a binary search, and each node's own leaves are kept once. The answers are byte for byte the
same (u6, u60, u600, and the 1,759 requests of crate.ts --project). After it, a sample of u600 has no hot spot (the
projection, the print, the check and the JSON in proportion); u60 → u600 is ×9.6. Not the line table, the name lookup by
text (`find` already searched a run of leaves) or the mapping search.

## Performance

`node scripts/heavy.mjs printer-perf --exclusive`, the three rxc interleaved, a new process per run (the keystroke: one
`rxc serve` process, 20 `analyze` answers on one file — the first, and the median of the other 19), medians of 5; CPU is
`/usr/bin/time -l` user+sys at 10 ms resolution (UNMEASURED below about 50 ms). Base `6cc75cf0`; linear `ae9aefb4` (the
`names_misplaced` fix on the oxc tree); new `d48a5454`.

| unit | wall ms, base → linear → new | CPU ms | max RSS MB, base → new |
|---|---|---|---|
| `rxc project`, crate.ts --project's 1,759 requests on stdin | 268.8 → 263.0 → 225.0 (−16%) | 250 → 210 | 26.8 → 26.1 |
| `rxc project`, 38 bench task entries (sum of medians) | 246.7 → 239.6 → 238.0 | UNMEASURED | ≤9.3 → ≤8.3 |
| `rxc project` u6 (443 lines) | 7.0 → 6.7 → 6.7 | UNMEASURED | 8.9 → 8.3 |
| u60 (4,385 lines) | 57.9 → 26.5 → 26.1 | 50 → 20 | 24.3 → 23.1 |
| u600 (43,805 lines) | 3,407.9 → 252.4 → 251.5 | 3,390 → 230 | 168.0 → 173.9 |
| keystroke: `rxc serve` analyze examples/cart.rx, first / warm | 4.8 / 0.58 → 4.9 / 0.57 → 4.6 / 0.50 | UNMEASURED | 9.8 → 9.0 |
| … eval/reference/desk9/rx-one/main.rx | 8.3 / 3.56 → 8.5 / 3.50 → 7.6 / 2.96 | 70 → 60 (process) | 10.6 → 9.9 |
| … synth u60.rx | 35.0 / 30.6 → 36.0 / 31.7 → 38.2 / 32.1 | 600 → 630 (process) | 191.8 → 191.3 |

Against the text builder before the oxc tree (its numbers in the oxc-tree note, `e3e787b3`, same machine): the corpus
261.7 → 225.0 ms (the +13% the oxc tree cost is gone, and 14% below it); u600 3,552 ms → 251.5 ms; u600 118.8 MB → 173.9 MB.
The memory is not the projection's: on this tree `rxc check u600.rx` alone peaks at 189–194 MB (base and new), and the
module set it builds is alive while the projection is made. The synthetic modules' numbers are not like for like: their
projection does not parse (a props type keeps a `handler` row word), so the old walk gave up and wrote no range, and the
new printer writes them — 29.5 MB of answer on u600 against 15.9 MB, 161,400 ranges against none; that is the u600 RSS
and the u60 keystroke's few per cent (its analyze answer carries 16,140 ranges now).

## Verdicts and mappings

Type verdicts, rx-tsc's (tsrs) whole answer, compared byte for byte:

| units | how | base | answers | the same |
|---|---|---|---|---|
| scenarios: every program, table, accepted and types variant as `ref/types/run.ts` takes them, checked over the crate's projection (`RX_CRATE=1`), every diagnostic printed (file, line, column, code, message, `.rx` line) | a throwaway copy of run.ts, once per rxc | `78050969` | 753 units (86 diagnostics; 753 pass both ways) | 753 |
| examples with a tsconfig (6) and eval/reference apps (21, given a staged task's tsconfig) | `rx-tsc --noEmit -p`, `RXC` the base or the new rxc | `78050969` | 27 (261 TypeScript errors; exit statuses equal) | 27 |
| bench: `RX_NO_CACHE=1 node bench/run.mjs --check --strict` with `RXC` a wrapper that answers with the new rxc and runs every call through the base too, comparing the answers byte for byte | every rxc call of the run: 6,130 `serve` (rx-tsc's and rx-declare's), 656 `check`, 301 `app` | `78050969` | 7,087 | 7,086; the one: a `serve analyze` of a coverage probe (cover-primitives-map), the same text and mappings, 29 ranges where the old walk wrote 3 — it drifted at `makeMap<string, number>(…)` (one raw type-argument node built, two types parsed) and lost every range after it; all 29 are nodes of the parse |
| bench/mapper.mjs (in scripts/ci): tsrs through the content mapper against rx-tsc | 125 units of 33 tasks | — | 101 errors each side, 0 differences | |

Positive controls for these: the `swap` plant below moves 2 of the scenario diagnostics' `.rx` lines (S-module-31, S-types-1)
and changes 14 of the 27 rx-tsc answers; the `shift` plant (a byte late) moves no line in the scenario runner, which places
by the projection's line table.

Mappings:

| | base (`153740b7`, again `78050969` and `c3b42417`: the same) | new |
|---|---|---|
| crate.ts --project, 1,759 requests (886 programs, 2,676 files) | 84,306 mappings, 71,685 ranges, 8,813 generated | text, mappings, lines, generated the same; 3 ranges `0;` → `0` (decision 6) |
| crate.ts --text --project, 7,036 requests (3,556 programs, 10,700 files) | 336,884 mappings, 286,284 ranges, 35,240 generated | the same, but 12 ranges (decision 6) |
| crate.ts --project's own count | 886/886; 52,947 mappings | 886/886; 52,947 mappings, 0 unverified, 0 misplaced; 50,651 ranges and helper extents, each a node of the parse |
| ref/srcmap project, 1,267 files of 924 programs | 46,961 ok of 46,963; 2 missing; 1,061 by design; 379 in a range | line for line the same |
| ref/srcmap store, 221 modules | 24,161 of 24,162; 1 missing; 142 by design | line for line the same; expected failures 3, unchanged |
| the crate's own checks in srcmap | 68,075 mappings, 0 unverified, 0 misplaced | the same |
| synth u1 … u600 | no ranges, no generated (the print does not parse) | mappings the same; ranges and generated written |

## Positive control

In a throwaway copy of `compiler/` (outside the repository, removed after), `tsx.rs`'s printer with `PLANT`: every 13th
placed node recorded a byte late (`shift`), or with the extent of the node recorded before it (`swap`). `ref/crate.ts
--project`: 884/886 and 838/886 fail (41 and 14 of them on extents alone, every mapping holding); `compiler/tests/positions.rs`
fails both (`shift`: 5 extents that are no node, `swap`: 1); ref/srcmap project/store with `shift`: 1,195 differences from
its list (project wrong 0 → 127, missing 2 → 1,462; store missing 1 → 1,213). No plant: 886/886, the test passes.

## Structure

`scripts/structure.json`: `tsx.rs` 726 → 1,619 (raised by hand: the printer, ~830 lines, does what oxc_codegen and the parse
walk did; the tree and the builder are the rest), `project.rs` 1,859 → 1,849 (tightened, with the `for (x, i)` projection rebased in). No new edge; `tsx` stays rank 11
(spec/11 CP-9's table says what it is now).

## Left

- The synthetic modules' props type keeps a `handler` row word (`PROP_ROWS` drops `pending` and `fails(…)` alone), so
  their projection does not parse; not looked into beyond that (it predates this change; the scenarios have no such case).
- Memory at u600 is the module set's (`rxc check` alone ~190 MB), not looked into.
- The layout is still oxc's (decision 4): a change of it is a change of its own.
