# One position type, and source maps that are right (2026-11-29)

rsvelte's P4 — a position is a UTF-8 byte span, everywhere; a line and a column are computed only when something is
printed — taken for the crate (item 6 of `spec/archive/rsvelte-architecture-2026-11-28.md`, stages 1 and 3), and the
lowered module's source map built from the spans (the findings of `ref/srcmap/README.md`). Item 6's stage 1 had stalled on
project.rs's ~50 line reads and on nodes that had a line and no span; both are done here, by threading the module's line
index to every reader rather than storing a line per node. Stage 2 (a diagnostic placed on the expression it is about) is
not done: diagnostics are byte-identical, as asked.

## What changed

| commit | what |
|---|---|
| stage 1 | `ast::LineIndex` (the line ends 11 CP-8h counts, built once by the parser) is `Program::lines`; no node of the typed tree stores a line. Readers compute it: json.rs (the JSON tree still writes `line`), the checker (`Checker::lines`, per module), the emitter, the projection, the loader, infer.rs, serve.rs |
| stage 1 | a `.d.rx` row (`JsDecl`, 8 kinds) holds its `Span`, not its line; an import's `(usize, usize)` and a host's `(usize, usize, usize)` offsets are the one `Span` too (the host's tree a second, `tree`) |
| stage 3 | the lowered module's source map from spans, with columns (below) |
| projection | the projection maps what it writes again (P1, P3, P5); ref/srcmap holds columns and knows what is unmapped by design (P2 among it, after a failed attempt below) |
| records | `scripts/structure.json`, the srcmap list after the rebase onto 40a4eac5 |
| one parse | an editor's load parses a module once where the strict parse accepts it |
| containers | a JSX expression container is positioned before what it holds (a quadratic scan in Solid, found by timing) |

**Line fields removed: 24.** The 12 `Decl` variants' `line: usize`, `Stmt::line`, `Markup::line`, `ExprKind::StyleMap`'s
`line`, the parser's `Pat::Name::line`, and the 8 `JsDecl` kinds' `line` (with `Decl::line()` now `line(&LineIndex)`).
Kept as computed values, and why: `Diagnostic::line` (an output; stage 2 would make it a span), the checker's `self.line`
and the plan, symbol and fact structs' `i64` lines (what a diagnostic is placed on, CN-1a line-precise; they are
computed from spans where they are taken), `signature.rs`'s `Hosted::line` (a number written in a printed signature's
text, not a position), the JSON tree's and `--json`'s `line` (a contract with `ref/` and editors, computed when written).

## Decisions

**Where the line index lives.** On the program (`Program::lines`, an `Arc<LineIndex>`), handed to what reads a line — a
`Checker` takes it in `run`, the emitter in `begin_module`, the projection in `Proj`, a free function as a parameter.
Rejected: rustc's global offsets (one `BytePos` space for every file, so a span alone finds its file and line) — every
consumer of a span here (the projection's mappings, the content mapper, serve's ranges, Solid's spans) is a file-relative
offset, and each would need a conversion; and a side table of lines by `NodeId`, which is the stored line again by
another name. A pass that copies a node across modules would read the wrong file's lines; none does (the loader's rewrites
and the emitter's copies stay in their module), and every comparison below would show it.

**Markup that has no line.** The reference's AST gives text no line; markup a pass makes (the loader's render-prop
`view`) has none either. So `Markup::line(&lines)` is `None` for text and for `Span::NONE`. The one node that had a line and
no span — the element a module's default component is shown as (MO-1c), which the parser makes — now has the component's
span: its line is the component's, as it was. The projection does not map its tag (P2, below).

**A binding's identity.** `scope_facts` keyed a binding `name@line` (MO-10i's draft callbacks, MO-11c's mentions); it is
`name@offset` now — where the declaration or `let` starts. Two bindings of one name on one line were one key before (a
sibling component's local on the same line); they are two now. No program in the corpus has that (every comparison below
holds), and the offset is what the comment says the key is: a binding, not a spelling.

**Two lines that disagreed with a span, decided in both parsers.** (1) A declaration starts at its `export`: with `export`
and the declaration on two lines (`crate.ts --text` inserts such line breaks), the crate's and ref's stored line was the
inner word's while the span starts at `export` — the base's own CP-8 span check reported each (8 programs of 12,299). The
line is now the span's; `ref/src/parse.ts` takes the line before `export` (and `export default`). (2) A destructuring
`let`'s names: ref gave every name the statement's first line ("a destructuring's statements share its line") while the
crate's statement span is the name's (and the projection's ranges map the name: giving the statement the `let`'s span
moved 1 range in 672 file calls, `sequential-awaits`). Each name is now on its own line in both, as a destructuring
*declaration*'s equations already were; the same for single-line patterns, which is every pattern in the corpus.

**Source maps: keep the layout, record places.** The program handed to Solid's compiler keeps its counter layout — Solid's
SSR props hoisting reads source order as meaning (`ssr/props.rs`), so a node's span must be its print position, not its
`.rx` offset. Each position now records the `.rx` *offset* it was lowered from (`oxc::Build::places`), and `lower_view`
writes each token at that offset's line and UTF-16 column (what a browser counts). Columns: **yes** (srcmap F0) — rsvelte
and oxc emit them, a stack trace's column is then the expression's, and the only cost is the map's size.

**What gets a place.** `E::At(offset, e)` and `S::At(offset, s)` carry it; `expr()` puts every expression lowered from
the tree at its span's start, `stmts()` every statement at its own (F2), the module's JS imports and an import's
stand-ins (`__rt.api`, `jsError`, an error class's `g$`) at their declaration (F3). Rejected: a position field on each `E`
variant — the emitter builds `E` in ~80 places, and the wrapper is seen through only where the emitter inspects what it
built (`E::bare`, `strip_return_null`). oxc's generator maps a call where its arguments open and an arrow where its body
starts, so a name that leads a placed expression (`v$x()`, `v$props.title`, `v$a() + 1`) is given the same place
(`Build::lead`), and a parameter the place of what it is a parameter of. An element's tag is at its offset + 1 (the
parser's elements start at `<`, spans.rs holds the tag after it); an attribute is where its value is.

**A quadratic scan, found by timing.** Solid reads the layout between an expression container's start and its
expression's for a static marker (`marker_between`); with expressions positioned and containers not, each attribute and
child read the layout from 0 — u600's compile went 507 → 796 ms. Containers are positioned just before what they hold.

**What the check counts.** The srcmap rule is unchanged but for: each lane's identifiers on their line and off their
column are held (`maps #columns`, `app #columns`), so a map that loses its columns fails as one that loses its lines (the
`column` plant below would pass the check otherwise); by design and not counted — Solid's SSR props hoisting declares
each captured name again in the getter it moves (`const v$x = this[_m$]`, at no position: no map of ours can place it),
and the prelude's names imported in a projection's first line; the keys of Solid's own `Show`, `For`, `Errored` are no
application of a `.rx` component (they are the lowering of `if`, `for`, `errored`); a namespace member `Select$Root` is
held on a line that writes `Select.Root` or imports `Select`.

**The projection.** `type __w_x = typeof x` maps `x` onto the declared name again (`Code::again`: placed by the leaf, so
names_misplaced, which refuses one name found twice in one node, holds); the entry's mount `<App />` stays unmapped — it
was mapped onto the default component's name at first, and the full CI's `rx-tsc` test of a route page (`?rx-page`)
failed: TypeScript's error about mounting a component that wants props (the router gives them) then had a place in the
`.rx` and was reported; unmapped, it is dropped, as before. A re-export's names are mapped as its import's; a closing
tag after named render props is.

**One parse.** `load_modules_recovering` (what `rxc check` and `rxc serve` read) parsed each module recovering (two
passes) and `check_past_broken` parsed it again strictly: three parses for a module that parses. The loader parses
strictly first and keeps that tree — the editor's parse of an accepted module is the same tree, which `rxc conform`
holds on every program crate.ts runs — and parses recovering only where the strict parse refuses, keeping the refusal
(`ModuleSet::strict_errors`) for `check_past_broken`.

## Measured

Trees: the work was done on 03457f88 and rebased onto 40a4eac5 (the other agent's MO-6g, mutants and W-1a fixes); the
final comparisons and timings are against 40a4eac5's rxc, the earlier ones against 03457f88's. Solid `solid-js 2.0.4 (next
@ caba92a)` (ref/SOLID_NEXT), rustc 1.99.1, Node 26.13.0, Apple M4 Pro, release builds. Each result written to a file and
read whole.

**Output identity.** A comparing rxc (installed as `compiler/target/cmp/rxc`, so `ref/crate.ts` with `RX_PROFILE=cmp
RX_BUILT=1` sends every request to the base and the new binary and keeps the new answer; stdout, stderr and status byte
for byte; from stage 3 on, the maps and the projection's `mappings`, `ranges`, `of` and `names` left out of both):

| set | calls | differences |
|---|---|---|
| the 9 crate.ts modes (1,757, 1,757, 1,757, 857, 885, 12,299, 3,428, 3,552, 857 programs; each agrees with ref/) | 9 | 1: `--text`'s conform, 8 of 12,299 programs, each an `export` a line above its declaration (decided above) |
| 96 files (33 eval apps, 27 examples, 32 bench task entries, u6, u60, u600, x1) × check --json, model, project, app dom, app ssr, app --lib --dev, compile --out | 672 | 0 |
| the same 96 with a line garbled (82 refused by check) | 672 | 0 |
| 40 of them with `peekUse = peek(1)` above (refused by the strict parse alone, CP-8f) | 280 | 0 |
| `rxc serve`: analyze of every tracked `.rx`, boundary, rows and declaration of every `.d.rx` | 2,720 | 0 |

Stage 1 alone, before the maps changed: the same sets with nothing left out, 0 differences but `--text`'s (5 programs on
03457f88). The projection's code is unchanged: crate.ts --project 885/885 and --text --project 3,552/3,552 agree with ref/,
mappings 50,998 → 53,129, all holding.

**Source maps** (`node ref/srcmap/run.mjs`; identifiers ok / wrong / missing, on the name's column):

| lane | 03457f88 | now |
|---|---|---|
| maps (5,010 module × target × build) | 100,059 / 10,797 / 48,340 of 159,196 (62.9%); column 7,062 | 150,711 / 514 / 505 of 151,730 (99.3%); column 60,691; 3,866 by design |
| app (1,494) | 71,063 / 9,581 / 33,553 of 114,197 (62.2%); column 6,156 | 110,212 / 256 / 177 of 110,645 (99.6%); column 64,616; 2,339 by design |
| project (1,259 files) | 44,507 / 0 / 3,257 of 47,764 (93.2%) | 46,380 / 0 / 416 of 46,796 (99.1%); 1,006 by design (the prelude's names, the mount) |
| store (215 modules) | 22,965 / 0 / 1,177 of 24,142 (95.1%) | 23,957 / 0 / 52 of 24,009 (99.8%); 127 by design |
| runtime (9 cases) | 4 ok, 5 wrong (all F2) | 9 ok |

By cause, maps then app: F1 46,608 / 26,547 → 501 / 173; F2 9,282 / 8,345 → 243 / 67; F3 1,732 / 7,006 → 4 / 4; F4
1,235 / 1,234 → 267 / 185; F5 280 / 2 → 4 / 4. Project then store: P3 1,784 / 985 → 0, P2 793 / 97 → by design, P5 279 / 39 →
52 / 0, P1 75 / 4 → 38 / 0, P4 155 / 33, P6 45 / 6, P0 126 / 13 (unchanged). Units listed 2,239 → 371. The 5 runtime
cases that pointed at the wrong line (MO-10i's lent copy refused, server and browser; a helper throwing on an equation's
third line; in an action's second statement; DUPLICATE_KEY for a handler's second write) now name `main.rx:8`, `:8`, `:7`,
`:8`, `:11`.

**Controls.** In a throwaway copy of `compiler/` (removed after), plants behind `PLANT`, run as `RXC=<copy>` over every
srcmap lane and with `cargo test --test positions`:

| plant | srcmap | positions.rs |
|---|---|---|
| none | 0 differences | passes |
| `column`: every expression placed one byte late | 2 differences (`maps #columns` 89,981 → 135,631, `app #columns` 45,596 → 94,168; no line moves, so the list without the column counts passed it) | fails: a call at 6:24 for 6:23 |
| `stmt`: a statement placed at its end | 17 (15 units, both column counts) | fails: an action's first write at 5:16 for 5:2 |
| `strict`: the loader does not keep the strict refusal (one parse) | — | — (the 40 `peek` copies: 73 of 280 calls differ; the garbled ones: 0, both parsers refuse them alike) |

spans.rs's test plants a statement spanned a line late (caught by its text, `the written name count is not in its text`).
The comparing rxc itself found the 5 (then 8) `--text` programs and the destructuring range above, and Plant B of the
2026-11-28 review is now impossible by construction (a statement's line is its span's).

**Timings.** `node scripts/heavy.mjs positions --exclusive` (no other lease held), base (40a4eac5) and final (this
tree's rxc) interleaved, a new process per run (cold process; warm: UNMEASURED), medians of 5, wall ms, CPU from
`/usr/bin/time -l` (10 ms resolution: UNMEASURED below about 50 ms), max RSS MB. **The machine was not quiet**: other
agents' builds and Spotlight ran beside it without the lock (load average 37–44 during the run), so the absolute times
are high and only the interleaved comparison is offered; a quiet run is UNMEASURED.

| unit | command | wall ms, base → final | CPU ms | max RSS MB |
|---|---|---|---|---|
| u6 (444 lines) | check / compile | 12.6 → 12.1 / 14.7 → 15.5 | UNMEASURED | 10.6 → 10.1 / 12.9 → 13.5 |
| u60 (4,386 lines) | check / compile | 59.4 → 39.9 (−32.8%) / 62.0 → 63.3 (+2.0%) | 40 → 30 / 50 → 50 | 31.7 → 26.9 / 43.5 → 46.7 |
| u200 (14,606 lines) | check / compile | 178.6 → 114.2 (−36.1%) / 180.8 → 183.8 (+1.7%) | 160 → 90 / 170 → 170 | 86.7 → 70.4 / 120.0 → 130.8 |
| u600 (43,806 lines) | check / compile | 485.1 → 308.0 (−36.5%) / 509.4 → 530.2 (+4.1%) | 460 → 290 / 490 → 520 | 235.3 → 186.3 / 248.8 → 273.7 |
| bench, 32 task entries (sum of medians; 29 check clean) | check | 233.9 → 227.3 (−2.8%; per task −9.7…+3.5%) | UNMEASURED | ≤9.5 → ≤9.4 |
| bench, 32 task entries (13 compile, 19 stop before) | compile | 237.5 → 237.1 (−0.2%; per task −14.2…+14.2%) | UNMEASURED | ≤10.8 → ≤10.9 |

What moved, and why: `check` is a third faster from u60 up (one parse of a module that parses, where it was three, and
less memory: one tree, not two); `compile` costs 2–4% more wall and up to 25 MB more at u600 for the source map's
positions (every expression a node with a span: u600's map has 200,410 segments for 103,210, its mappings 1.10 MB for 0.59). Before the containers were positioned
(the quadratic scan), u600's compile was 796 ms in an earlier run under the same load (base 507).

## Structure

`scripts/structure.json` raised by hand: ast.rs 900 → 930 (`LineIndex`), spans.rs 496 → 520 (the default component's view
held where it is), emit.rs 3,075 → 3,224 (places), oxc.rs 462 → 547 (places, the leading name, tags, attributes,
parameters, the caught name, containers), js.rs 194 → 216 (`E::At`, `E::bare`, `S::Try::param_at`), project.rs 1,892 →
1,983 (the mappings written again, re-exports; MO-6g's stand-ins from the rebase). No new edge.

## Left

- ~~Diagnostics on the expression (stage 2)~~ and ~~`Span::NONE` is `0..0`~~: done, *Stage 2* below.
- **Source maps:** F4 (Solid's SSR class of a component's children, `new _P$3(__rt, V$Badge, …)`, one output line for
  children on several), F2's typed catch rethrow and component function prologue, F1's generated view tests; a tag's place
  is its element's offset + 1, and an attribute's its value's (Attr has the name's span; `Jsx` carries none per attribute).
  Projection P4 (render-prop and `errored` parameters), P6 (error types), P0.
- **Timings on a quiet machine**: the run above shared the machine with work that holds no lease.

**For the projection as an oxc tree** (the next step): every node a projection writes can now take its `.rx` span
directly — declarations, statements, expressions and markup all have one, `.d.rx` rows too, and the line table `W.lines`
is computed from spans (`Proj::dline`, `mline`), so a tree's nodes need carry nothing else. What the emitter learned
applies: keep oxc spans as print positions where a consumer reads order from them, record the `.rx` offset beside each
position (`Build::places`), and give a name that leads an expression its own position (generators map a call at its
arguments). A container's span must not be left at 0 where Solid (or tsrs) reads text between spans. The projection's
names found by text (`Proj::find`, `Of::found`) are what a tree would replace: every leaf is in `Program::names`.

## Stage 2: a diagnostic on what it is about (2026-11-29, later)

Every diagnostic of both checkers is placed on the node it is about where it can name one — spec/99 *Where a diagnostic
is* has the rule, the formats and the anchor of each code. Done on e3e787b3 (the other agent's oxc-tree projection work
had pushed nothing since); the projection was not touched.

### Decisions

**The line stays the key; an anchor refines it.** A diagnostic keeps `line` exactly as before, and gains an anchor —
its node's span, as a column on that line and the place just past it — only where that span starts on the line. The line
is what every harness compares (`ref/mutants`, `ref/broken`, `ref/test262` list codes and lines), what the benchmark
judges a probe by ("on the line it wrote"), and what CN-1a's line precision means; moving it would have changed those
lists for no defect found. Measured: the 833 diagnostics ref/ gives over the scenarios have the same lines as on e3e787b3,
and so the harness lists are untouched by construction. Rejected: letting an explicit anchor move the line (STALE_* on
the write rather than the run): a run finding is said on the run's line, and the write is lines below, so the anchor is
the run (the closure, or the action's name) and the precise write is *Left*.

**Columns: 1-based UTF-16 units, a leading byte-order mark none, a `\r\n`'s `\r` none.** UTF-16 is what LSP, TypeScript
and a browser count (the source maps' columns are already UTF-16, stage 3); 1-based is `file:line:col` as rxc's parse
errors, TypeScript and rustc print it. The JSON for an editor keeps LSP's 0-based `range` beside it. `LineIndex::line_col`
computes it from what the index reads once with the line ends — the characters of several bytes with their extra bytes,
the mark, the `\r\n` ends — so it still keeps no text (rsvelte P4); positions.rs holds it to `spans::Lines::line_col`
(the editor's) on every offset of a text with 2-, 3- and 4-byte characters, a mark, CRLF and a lone `\r`.

**What the checker places a diagnostic on: the node it walks, else what the record carries.** Both checkers keep, beside
the line, the node being walked (`at`): a declaration's name, a statement, markup's tag, the innermost expression
(`expr` saves and restores it). `err` uses it when it starts on the line. A line set from a record (`set_line` in the
crate, ref's `line` setter) clears it, so a stale node is never an anchor on a line it happens to share — the one
difference crate.ts found on the first run was that (a factory's tree applied after a walk), and it is impossible now.
Diagnostics said after the walk carry their node in the record that carries their line: readers, uses, applications
(the tag), actions, hook calls, the deferred R-io-3e hand-ons (`Later`), view stores, cycles' equations, kept peeks (also
across modules, E-5a), loading-on reads, handlers. Where the node the walk is at is the wrong one, the site says its own
(`err_on`): an import's name or `fails`, a class named in a catch or a boundary, the argument of SNAPSHOT_ARGUMENT, the
write of EFFECT_WRITES_OWN_SOURCE, the misplaced node of CONTENT_MODEL (`cc_at`, apart from `at`). Rejected: a span on
every record and every `err` at once (~300 sites in each checker) — the walk's node is right for most codes by itself, and
the census below showed which were not.

**ref/ gives every node its place in a side table.** `SPANS` (a WeakMap, ast.ts) is filled at the crate's `ex`, `st`,
`set_span` and markup/attribute sites, with the same starts and ends (an `if` from its condition, a member chain from
its primary, a destructuring's statements on their names), in UTF-16 units of the text; `SOURCES` holds each program's
text. A field on each node was rejected: the JSON tree is what crate.ts compares the crate's to, and would have had to
grow positions on both sides for nothing it checks. A node a pass copies (`{ ...m }`) has none unless the pass says
(`spanned`): the mount `<App />` (placed on the component's name), a destructuring `pre`'s name in `viewUses`.

**`Span::NONE` is `u32::MAX..u32::MAX`.** No text a `u32` offset holds reaches it, so an empty span at offset 0 (the start
of a module) is a place and `NONE` is not; `Default` is `NONE`; `At::of` gives no anchor for it. A statement a pass made
(no span) keeps the line before it, as ref/ always did (`s.line !== undefined`), where the crate computed line 1 from
`0..0`. The projection already skipped `NONE` (`Code::from`), and --project/--text --project agree, mappings all holding.

**Formats.** `rxc check` text `file:line:col:` when anchored; `--json`, `serve` and the language server give `col` and the
anchor's `range` (LSP columns, byte offsets) — `range` was the line's nodes, and still is without an anchor — so rx-tsc
and the editor underline the name; a parse error's `col` is where the parse stopped. `rxc conform`, a build's JSON
(`compiler/lib.mjs` prints `line:col`) and ref/'s `Diagnostic` carry `col` and `end: {line, col}`; crate.ts's `--text`
`(cr comment)` shift moves `end.line` with `line`.

**Expectations: one fixture for both, not columns in each scenario.** A rejected scenario names only the rule it expects,
not a line; giving each a column would have been ~400 hand edits. `ref/anchors/cases.json` holds, for each code, the first
scenario program that gives it anchored (repo-relative files, so a scenario edit does not move it), and three written
programs for codes no scenario gives (FN_SHOWN, TOP_LEVEL_MARKUP, GUESS_AFTER_AWAIT): line, column, end and the text the
anchor covers. `ref/anchors/run.ts` holds ref/ to it (CI step `ref-anchors`), `positions.rs`
`every_code_is_placed_on_its_anchor` the crate. The harnesses (mutants, broken, test262) keep comparing codes and lines:
their columns are compared through crate.ts on every program of the corpus, which is where a difference between the two
checkers would be.

### Measured

Tree: 2aca41d9 on e3e787b3 (CI and bench on 1be0f148, which adds the tsc test and this note), Solid `solid-js 2.0.4 (next @ caba92a)`, rustc 1.99.1, Node 26.13.0, release builds; each
result written to a file and read whole.

| run | result |
| --- | --- |
| crate.ts, 9 modes | default 1,759/1,759, --spa 1,759/1,759, --whole-program 1,759/1,759, --lower 858/858, --project 886/886, --text 12,313/12,313, --text --lower 3,432/3,432, --text --project 3,556/3,556, --lower --dev 858/858 |
| diagnostics over the scenarios (ref/) | 833, 77 codes; lines against e3e787b3: 0 moved; anchored: 458 by the walk alone at first, 784 now. The 49 on their line: 37 judged from signatures or a factory's tree (CONTEXT_NOT_FOUND 18, UNHANDLED_FAILURE 12, NESTED_NOT_RENDERED 5, ASYNC_OUTSIDE_LOADING_BOUNDARY 2: a component given to JS, a route's, a host's view), PROBE_BESIDE_HELD_READ 4, ACTION_ANSWER_HELD 3, VIEW_FN_EXPECTED 2 (a component value applied, MO-11c), VIEW_FN_MISPLACED 2 (a destructuring of the props), COMPONENT_AS_VALUE 1 (in a list) |
| ref/anchors (ref/) and positions.rs (crate) | 80/80 codes each (77 anchored, 3 on their line) |
| `cargo test --release` | exit 0 (on 2aca41d9; and the CI step `cargo-test` below) |
| scripts/ci --jobs 8 (nothing cached) | on 2aca41d9: 60 of 61, `editor-ls` failed — rx-tsc test expected the whole-program cycle's REACTIVE_WRITE_IN_OWNED_SCOPE at `a.rx:4:3` (the line's nodes), printed at `4:19` (its closure); test updated (14013b3a). On 1be0f148: 61 of 61, none skipped, 442 s |
| `RX_NO_CACHE=1 node bench/run.mjs --check --strict` on 1be0f148 | exit 0, "as bench/scorecard.json, or better": good accepted 45/45, types kept 193/193, runtime ok 289/289, bad caught 252/252, unrepresentable 14/14, 444 hand-written words, 56 `any` inherited, 0 introduced; coverage 135 programs, 135 green. Probes are judged on their line, which no anchor moves |

**Controls.** (1) The crate's `place` planted one byte late: positions.rs fails 72 of 80 (`UNBOUND … want (1, Some((28, 1,
35)), Some("caption")), have (1, Some((29, 1, 35)), Some("aption"))`; the 2 loader anchors do not pass through `place`,
the 3 line-only have none) and `crate.ts S-check-1` 35 of 39 (`/diags/0/col: ref 3 ≠ crate 4`). (2) ref/'s `place` a
column late: ref/anchors fails 72 of 77 at the time (the same 5 pass). Each plant removed, both pass again. (3) The
first crate.ts run itself was one: 4 programs differed (the stale node above), found before any expectation existed.

### Left

- ~~**A run finding on the write or read it is about**~~ (done, *Stage 2's leftovers* below; STALE_OWN_READ, STALE_NEXT_READ, STALE_WRITE_BACK, STALE_CAPTURE,
  HELD_WRITE, ACTION_ANSWER_HELD): `infer`'s findings carry a name, and the run's line is theirs; the anchor is the run.
  Giving each finding its statement in both `infer`s, and letting such a diagnostic's line be the statement's, would move
  lines the harnesses list — a decision for its own commit, with the lists re-recorded.
- ~~**Judgments from signatures**~~ (done below; a component given to JS, a host's view: MO-11u, MO-14) have lines and no spans: a
  signature records lines (`Hosted::line`). PROBE_BESIDE_HELD_READ is said of a computation after the walk with its line.
- ~~**UNGUARDED_SNAPSHOT is the crate's alone**~~ (ported, below; ref/ had no such check); anchored on the handler, unheld by parity.
- An anchor that covers several lines (a closure, a `{for}`) is shown so by the editor; a narrower one (the closure's
  first line, the `for`'s list) is a choice for each code.

## Stage 2's leftovers: every diagnostic on what it is about (2026-11-29, later still)

The three things *Stage 2* left: the run findings placed on their run, the judgments from signatures placed on a line
alone, and UNGUARDED_SNAPSHOT checked by the crate alone. Done on 39791a5b, rebased onto 72a6a28a (the other agent's
oxc-tree projection, pushed meanwhile; the projection was not touched here).

### Decisions

**A diagnostic about a node a record carries is said on that node's line.** *Stage 2* kept the line and refused an anchor
that starts on another line, so as not to change what the harnesses compare. That stays for the node the walk is at. For
a diagnostic said after the walk about a node a record carries — a run finding's read or write, a component value where
it is given, a plain read beside a probe — the line is now the node's (`on_node` in the crate, `onNode` in ref/: the
node's line and the node as the anchor; a node a pass made, with no span, keeps the record's line). Why the line moves
and is not only refined: a run finding is about one statement of a body of many lines (S-infer-6's write back is three
lines below the action's name); a host's view is about one component of a tree written over several lines. With the line
kept, the anchor would have had to be dropped there, which is what *Stage 2* did. What compares lines was checked
first: `ref/mutants`, `ref/broken` and `ref/test262` list no diagnostic of these codes (their expected-failure lists name
none), a scenario names the rule it refuses and not a line, and the benchmark's three STALE_OWN_READ probes are one-line
edits whose read is on the line the probe wrote; the full CI and the benchmark below confirm it.

**Which node, for each run finding.** Both `infer`s give a finding its node (`Finding::span` in the crate, `sp` in ref/):

| code | node | was |
| --- | --- | --- |
| STALE_OWN_READ | the read after the write (its member chain: `form.name`) | the run (a closure, or the action's name) |
| HELD_WRITE | the first held write of the name, by source order (a merge keeps the first branch's: `held` is a map now) | the run |
| STALE_WRITE_BACK, STALE_CAPTURE | the write | the action's name |
| STALE_NEXT_READ | the write, or the call of the action whose writes join the run (`mint()`) | the run |
| ACTION_ANSWER_HELD | the statement of the word — the `await`'s, `refresh`, `affects`, the guess — or the call of the local closure that has it | its line, no anchor |
| PROBE_BESIDE_HELD_READ | the first plain read of the value that can be held | the computation's line, no anchor |

Rejected: the `await` expression for ACTION_ANSWER_HELD (the word is a statement for `refresh`, `affects` and a guess,
and one rule for the four is simpler to read); the whole run as the anchor (the editor underlined a closure of five
lines for one write).

**Signatures carry an anchor, in memory, not in their text.** A component given to a fn declared `renders(H)` (MO-11u)
is judged at the program, from each module's signature (`Hosted`), after every module is checked. `Hosted` now carries the
call's anchor (`at` in the crate, `col`/`end` in ref/), resolved by the checker of the module it was found in: ref/'s
spans are UTF-16 units and the crate's bytes, so a span would not mean the same on both sides, and a resolved position
does. Not printed: a printed signature is the contract a module's importers read (MO-9b), a place in another module's
text is not part of it, and printing it would change every printed signature at any edit above a call. A signature read
back from its text (a compiled package's `.d.rx`) has no anchor, and its diagnostic stays on the call's line.

**A component value: on its name where it is given, or on the tag where it is applied.** The rest of what *Stage 2*
placed on its line is a component applied by no markup of its own — the checker makes an element for it (`applied`,
`VTree`) that had a line and no span:

- given to a JS fn that says nothing of where it renders it (MO-11s), or to a JS component's prop (MO-11c): its name in
  the call or the attribute, on that name's line (`valueAt`; `apply_tree` with no application);
- given to a factory (MO-11f): the tag of the factory's component where it is applied (`<Router />`), on that line.
  Not the value's name in the factory's call: each application is a place, with its own regions above it (S-module-6's
  `<Router />`), and two applications on two lines would have been one diagnostic on the factory's line;
- in a host declaration's view (MO-14c): its name in the tree. The host's view is applied by no text — the declaration
  is lowered to `JsHostView = jsHostFactory(<tree>)` with `<JsHostView />` as the app — so there is no application to
  point at. The lowered program keeps the declaration's lines and its tree's text, but not the row's: an anchor on the
  row's lines before the tree is none, one on the tree's first line is moved by the column the tree starts at in each
  text (S-module-37's one-line rows, and rx-tsc's `export default component = [{ component: Page }]`), and below it the
  crate moves the byte offsets line by line (`HostView::lines`, `tree`), so `rxc serve`'s ranges are the declaration's
  (a file that is no program had no `range` in serve's answer at all; it is now its anchor's, which rx-tsc and the
  editor show);
- NESTED_NOT_RENDERED: on the component whose record nests the others, placed by the rule above. ref/ recorded a nesting
  in every walk of a factory's tree (the content and shape walks too) and the crate only in the markup walk; with the
  markup walk's line now the name's, the content walk's entry (the application's line) was a second diagnostic, and
  ref/ records it in the markup walk only, as the crate does.

Left on their line: COMPONENT_AS_VALUE of a component in a list and VIEW_FN_MISPLACED of a destructuring of the props
(3 diagnostics of the scenarios): the walk is at the list or the destructuring's statement, which starts on another
line, and no record carries the element.

**UNGUARDED_SNAPSHOT is live, and ref/'s too.** R-8 came from the AI eval's timing fuzzer (every labels app's `add label`
threw before the first answer) and the r17 board apps; the crate's own tests give it (four tests, the lines they
expect). No scenario's program gives it: a scenario's accepted program is accepted by the crate, so its handlers are
covered (S-await-3 says so), and no rejected variant could name a rule ref/ did not check. So it is not dead — it was
held by the crate's unit tests alone. ref/'s `snapshotGuards` ports the crate's `snapshot_guards` and
`prop_snapshot_guards` with what they read (`anyAbsent` — R-8's absence, every branch, `peek` the snapshot's own read —
`dependsIn`, `dependsMember`, `sureParts`/`constEval`, `childShows`, `componentCovered` over `resolveTree`'s routes, and
callback props given to components, `compHandlers`). `ref/anchors/cases.json` holds a program of S-guard-1's shape (spec/04
R-8), which neither checker had a fixture for. A scenario for it is left (below).

**One fixture for each way, not only each code.** cases.json took, for each code, the first scenario program that gives
it anchored. The signature paths are several ways to one code, so five entries are added by scenario and variant
(`run.ts`'s second list): a component given to a JS fn (S-module-16), a factory's application (S-module-6), a JS
component's prop (S-module-5), a host's view (S-module-37), a `renders(H)` call (S-module-22). 86 entries, every one
anchored; positions.rs holds the crate to all of them.

### Measured

Tree: 74d2b5a5 (these two commits on 72a6a28a), Solid `solid-js 2.0.4 (next @ caba92a)` (ref/SOLID_NEXT), rustc 1.99.1,
Node 26.13.0, release builds; each result written to a file and read whole.

| run | result |
| --- | --- |
| diagnostics over the scenarios (ref/, against 39791a5b) | 833, the same codes and order; **29 lines moved**: STALE_WRITE_BACK 3, STALE_CAPTURE 3, STALE_OWN_READ 3, STALE_NEXT_READ 3, HELD_WRITE 2 (each from the run's line to its write or read: S-infer-6's `log := before + x` 3 → 6, S-infer-5's `seq` read 4 → 8), and in host views UNHANDLED_FAILURE 5, NESTED_NOT_RENDERED 5, CONTEXT_NOT_FOUND 4, ASYNC_OUTSIDE_LOADING_BOUNDARY 1 (from the row's line to the component in the tree: S-module-37's `Person` 5 → 7, S-module-41's `App` 5 → 6); anchored 830 (784 before), on their line 3 |
| crate.ts, 9 modes (scripts/ci `ref-crate`) | 1,759/1,759, 1,759/1,759, 1,759/1,759, 858/858, 886/886, 12,313/12,313, 3,432/3,432, 3,556/3,556, 858/858 |
| R-8 parity probe (the crate's four R-8 tests' programs, S-guard-1's shape, conformance and app each) | 24/24 programs alike (codes, lines, columns, ends, messages); UNGUARDED_SNAPSHOT 20 times, on the lines the crate's tests expect |
| ref/anchors (ref/) and positions.rs (crate) | 86/86 each, every one anchored (was 80, 77 anchored) |
| harness lists re-recorded | the host declaration unit test, in compiler/src/modules.rs and ref/units.ts: 18 expectations each, one line down to the component (a split row: 6 → 9); rx-tsc's host test 2:1 → 2:42. Not moved (checked, and their runs pass): ref/mutants, ref/broken (56/56), ref/test262 and ref/srcmap (185 listed, 0 differences) list no diagnostic of these codes; scenarios name rules, not lines; the bench's probes |
| `cargo test --release` | exit 0 (lib 66, positions 6, and the rest) |
| scripts/ci --jobs 8 (nothing cached) | on 46b1f1cb: 58 of 61 — cargo-test and ref-run (the host unit test's lines, above) and editor-ls (rx-tsc printed `host.d.rx:2:1`: `rxc serve` gave a file that is no program no `range`, and rx-tsc shows `range`; fixed in the second commit). On 74d2b5a5: **61 of 61**, none skipped, 500 s |
| `RX_NO_CACHE=1 node bench/run.mjs --check --strict` on 74d2b5a5 | exit 0, "as bench/scorecard.json, or better": good accepted 45/45, types kept 193/193, runtime ok 289/289, bad caught 252/252, unrepresentable 14/14, 444 hand-written words, 56 `any` inherited, 0 introduced — the scorecard's columns unchanged, not rewritten |

**Controls.** (1) The crate's HELD_WRITE planted one byte late (`held` given `s.span.start + 1`): positions.rs fails 1
of 86 (`HELD_WRITE … want (4, Some((5, 4, 23)), Some("status := \"saving\"")), have (4, Some((6, 4, 23)),
Some("tatus := \"saving\""))`), crate.ts 2 of 1,759 (`S-infer-2 reject(HELD_WRITE) #0: /diags/0/col: ref 5 ≠ crate 6`).
(2) ref/'s HELD_WRITE a column late: ref/anchors 85/86, the same entry. Each plant removed, both pass again. (3) The
first runs were controls of their own: a nesting recorded twice in host views (ref/'s content walk), the host view's
byte offsets the lowered program's (positions.rs: `"nt:"` for `"App"`), the host unit tests and rx-tsc above.

### Left

- COMPONENT_AS_VALUE in a list and VIEW_FN_MISPLACED of a destructuring: on their line (above).
- A scenario for UNGUARDED_SNAPSHOT (spec/04's S-guard-1 as a rejected variant, with the two fixes as accepted ones):
  the check is held by cases.json and the crate's tests, and the frames of S-await-3; a scenario would give it to
  `npm test` and every crate.ts mode.
- hostExports (CP-4d: a component a JS host renders, `?rx-lib`) says a `use` it needs on line 1 of the hosted module,
  and a failure on its reader's line with no anchor (the reader's place is the summary's text, `at: file:line`); no
  scenario gives one with `whole`. Placing them on the component's declaration needs the export's span in `CompSig`.
