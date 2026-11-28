# Source maps check themselves

A source map is right where it maps a name of the output onto a place in the `.rx` that holds that name. This suite
reads every map the crate emits back against its own `.rx`, so no case has to say where each name should go: the program
is its own oracle. Like `ref/test262/`, `ref/mutants/` and `ref/broken/`, what fails today is a list that only shrinks.

```
node ref/srcmap/run.mjs                        # every lane (scripts/ci: `srcmap`)
node ref/srcmap/run.mjs --only maps,runtime    # some lanes; --filter <text>: the programs, modules or cases whose name holds it
node ref/srcmap/run.mjs --verbose              # every failing identifier, not the first four of a unit
node ref/srcmap/run.mjs --record               # rewrites expected-failures.json from the run (the lanes run), keeping each cause
```

`RXC` runs another `rxc` (a planted copy, for a positive control); `SRCMAP_TIMEOUT` (120 s) is the limit of each process,
`RX_JOBS` (4) how many run at once. A lane whose prerequisites are missing (no `ref/node_modules`, no `runtime/dist`) is
`UNMEASURED` and fails the run.

`ref/`'s compiler (`ref/compile/`) emits no source maps ("Not yet: … source maps", its README): every lane here is the
crate's, and the run says so. `ref/crate.ts --lower` already holds the crate's maps to CP-1c (each source and equation
declared once is mapped to its line; on dom, each element's line is mapped); `compiler/tests/positions.rs` holds
positions (line ends, a byte-order mark) and one mapping of a write's target. This suite does not repeat them.

## The rule

An identifier of the output **names a `.rx` declaration** when it is a `.rx` name as the crate renames it (`v$x`, `V$X`,
`w$x`, `c$`, `g$`, `p$`, `r$`, `a$`, `i$`, `n$`, `sf$`, `up$` + a name the module declares), an import's own name
(`createStore` in `import { createStore as w$createStore }`), a member of a component's props named in its props type
(`v$props.title`), or a key of the object a component is applied to (`V$Row({ go })`, `_$createComponent(V$Row, { go })`;
not `children`, which is made from the element's content). What a module declares is read from ref/'s parser: components,
sources, equations, fns, actions, `let`s, a loop's name, imports, parameters, a component's props. A plain identifier is
Solid's or the runtime's (`({ e, t, a }, _p$)`) and is not counted.

Each such identifier is looked up in the module's map (the last segment at or before it on its output line) and is

- **ok** when the `.rx` line it maps to holds the name (as a word);
- **wrong** when that line does not;
- **missing** when its output line has no segment before it.

The crate's maps carry lines, not columns (`emit.rs` `lower_view`: each token is put at its line's indentation), so the
rule holds a line; `exact` counts the identifiers that also land on the name's own column.

## The lanes

| lane | what | over | unit |
| --- | --- | --- | --- |
| `maps` | `rxc lower` with `maps: true`, as `ref/crate.ts --lower` asks it | every scenario's tables (with their handler rows) and accepted programs, `examples/`, each module of `bench/tasks/*/src`: 913 programs | module × universal, dom, ssr × production, development (`dev: ""`) |
| `app` | `rxc app --target t [--dev --root repo]`: what the Vite front end and the bundler plugins run | each module of `examples/` and `bench/tasks/*/src` as an entry: 218 | the same |
| `project` | `rxc project` (stdin): the TSX projection, `[generated, source, length]` mappings and `[generated, length, source, length]` ranges, UTF-8 bytes | the 913 programs | projected file (a `.d.rx`'s projection is left out) |
| `store` | `rxc project --store`: the content mapper's segments (`mapper.rs`, flattened) | the 218 modules | module |
| `runtime` | `cases/`: each program is built by `rxc app --dev`, written with its map, run in Node with `--enable-source-maps` (`drive.mjs` on the server runtime, `drive-web.mjs` on the browser runtime over ref/'s string renderer), and the first `.rx` frame of the stack of what it throws or reports must be the line `case.json` names | 9 cases | case |

In `project` and `store` a name is ok inside a mapping whose `.rx` text is that name, or inside a range whose `.rx` text
holds it (`ranged`). The crate's own checks of each mapping (`project.rs` `unverified`: the same text on both sides;
`names_misplaced`: the occurrence the syntax tree says) are read from its answer and must stay 0; what this lane adds is the
identifiers no mapping covers.

A unit of `expected-failures.json` is a module of a program in a lane, its targets and builds summed, with its counts
(`missing`, `wrong`; a runtime case's frame) and its causes. A unit not listed, a listed one whose counts changed, or one
that now passes fails the run: `--record` after a change that moves a count, and say which.

## On this tree

913 programs, 218 modules of `examples/` and `bench/`; 2,234 units fail, all listed.

| lane | checked | identifiers | ok | of them on the column | wrong | missing |
| --- | --- | --- | --- | --- | --- | --- |
| maps | 4,986 module × target × build | 158,626 | 98,514 (62.1%) | 7,020 | 11,018 | 49,094 |
| app | 1,494 | 114,086 | 70,796 (62.1%) | 6,156 | 9,632 | 33,658 |
| project | 1,252 projected files (325 `.d.rx` projections not measured) | 47,733 | 44,479 (93.2%; 286 in a range) | — | 0 | 3,254 |
| store | 215 modules (3 not measured: ref/'s parser refuses them) | 24,142 | 22,965 (95.1%; 156 in a range) | — | 0 | 1,177 |
| runtime | 9 cases | 9 frames | 4 | — | 5 | 0 |

The crate's own projection checks: 65,217 mappings, 0 unverified, 0 misplaced.

By kind (maps lane, ok / wrong / missing; `run.mjs` prints every lane's): source 41,154 (21,014 / 2,842 / 17,298), param
20,254 (13,094 / 2,610 / 4,550), eq 18,998 (12,554 / 682 / 5,762), component 18,488 (14,646 / 494 / 3,348), import 15,670
(9,790 / 1,632 / 4,248), props 12,044 (6,396 / 196 / 5,452), attr 6,622 (6,028 / 544 / 50), prop 6,318 (1,656 / 38 /
4,624), context 4,932 (3,912 / 40 / 980), action 4,640 (3,842 / 56 / 742), fn 2,770 (1,850 / 226 / 694), error 1,858,
mfor 1,774 (1,308 / 0 / 466), let 1,698 (236 / 1,240 / 222), catch 914 (358 / 296 / 260), server 336, refresh 90, for 42
(0 / 42 / 0), provide 24 (24 / 0 / 0).

## Findings

Not fixed here. Each is in `expected-failures.json` under its code. The causes of F1–F3 are read from the code
(`compiler/src/oxc.rs`, `emit.rs`); a cause marked *guess* is not shown.

A program that shows F1, F2 and F3 at once (`rxc app f.rx --target dom`; `→` the `.rx` line each output line maps to):

```
 1 source n := 0                       13 → 9   function V$App(v$props) {
 2 source log: string[] := []          15 → 10    const v$total = __rt.memo("total", (__prev) => ({
 3                                     16  —        "count": v$n(),                    F1
 4 action add() {                      17  —        "size": __B.len(v$log())           F1
 5   n := v => v + 1                   25  —      return __rt.show(v$total()?.count);  F1 (Solid's wrapper)
 6   log := xs => [...xs, "add"]       31 → 4   const v$add = __rt.action(function* () {
 7 }                                   32 → 4     w$n.set((v$v) => v$v + 1);          F2: line 5
 8                                     33 → 4     w$log.set((v$xs) => [...v$xs, "add"]); F2: line 6
 9 export default component App() {   35 → 1   const [v$n, w$n] = __rt.source("n", …);
10   total = {                         —        (the module's `import` lines)            F3
11     count: n,
12     size: len(log),
13   }
14   <button onClick={() => { add() }}>{total.count}</button>
15 }
```

- **F1 — a line with no segment (missing: 47,374 in maps, 26,652 in app).** `oxc.rs` gives a position (and so a line)
  only to a statement (`stmt`: `open`/`close`), a variable's declarator and a markup element; every expression —
  identifier, call, member, literal, arrow, record property — is built at `SPAN`, offset 0, whose line is 0, and
  `lower_view` drops a token on line 0. An output line that starts no positioned node has no mapping: a property of a
  multi-line record (`"count": v$n(),`), and every line Solid's compiler writes around an expression it moves (it moves a
  node at `SPAN`): `return __rt.show(v$x())` in an `_$insert`/`_$scope` thunk, `get: v$x` and `w: v$x` in a component's
  props, `e: v$draft()` in an effect's object, the server's `const v$x = this[_m$]`. Where a frame on such a line is
  reported depends on the reader (Node's `--enable-source-maps` takes the nearest segment before it, which may be an
  earlier line's): not measured here; none of the 9 runtime cases throws on one. 93fb57ad (`.` no longer `?.`) moved one
  scenario (S-view-10: `v$props.ref = _el$3` on a line of its own, 8 more).
- **F2 — a body's statements take their declaration's first line (wrong: 9,492 in maps, 8,390 in app; all 5 runtime
  failures).** `emit.rs` puts `S::At(line, …)` on the statements that lower a declaration (`at(out, from, d.line())`) and
  `oxc.rs` on markup elements; nothing inside is given its own line, though the `.rx` AST has one for each statement. So
  every statement of an action, a fn, an effect, a handler, every later line of a multi-line equation (`on_ = {` …) and
  every `let` in a body (1,240 of 1,698 `let`s wrong) maps to the line that opens it. At run time: MO-10i's lent copy
  refused on `main.rx:8` reports `main.rx:6` (the `<Run go={() => {` line), in both runtimes; a helper that throws in an
  action's second statement, line 8, reports line 6 (`action bump() {`); a DUPLICATE_KEY report for a write on line 11
  reports line 9; a throw on line 7 of an equation that starts on line 5 reports line 5.
- **F3 — the module's `import` lines (missing: 1,720 in maps, 7,006 in app).** The imports are emitted at the module's
  head (`self.top`, `S::ImportNamed` …), outside any `S::At`: every position in them records line 0, which `lower_view`
  drops. `import { createStore as w$createStore } from "./lib.js"` maps nowhere, nor `const v$load = __rt.api("load")`
  for `./api`.
- **F4 — markup: a component's children and attributes on the element's line, or the component's (wrong: 1,246 in maps,
  1,240 in app).** The children an element passes are written as one `new _P$3(__rt, V$Badge, V$Shelf, V$Summary)` on its
  line; `V$Badge` (`.rx` line 28) maps to `<CartProvider>` (27). The same as F2, for markup.
- **F5 — other wrong lines (280 in maps, 2 in app):** what F2 and F4 do not classify (a declaration whose first line
  does not end in an opener).
- **F0 — no columns.** By design of `lower_view` (CP-1c): of 98,514 identifiers on the right line, 7,020 are at the
  name's column (those first on their line). A debugger steps by line; a stack trace's column is the line's indentation.

The projection's mappings and the content mapper's segments are right wherever they are (0 wrong, 0 unverified, 0
misplaced); what they leave out:

- **P3 — `type __w_x = typeof x` (1,784 in project, 985 in store):** the type each source's writer is checked against
  names the source a second time, unmapped. An error placed there has no `.rx` place.
- **P2 — the mount `<App />` at the end of the entry (791 / 97):** written by the projection, no `.rx` occurrence; an
  error there (an entry whose App wants props) is placed nowhere.
- **P5 — import and re-export lines (279 / 39):** `import { len } from …` (the prelude's names), `export { Root, sel } from
  "./root.rx"`.
- **P4 — a callback's parameter in markup (155 / 33):** `item={((r) => (`, `{((e: Error) => (` (an `errored`'s), and `}
  catch (__e) { const e = __e as Error;`.
- **P1 — a component's closing tag (75 / 4):** `</Root>` is unmapped where `<Root>` is mapped.
- **P6 — an error type (45 / 6):** `export type NotFound = NotFound$;`.
- **P0 — other (125 / 13):** `<Select$Listbox />`-style parts, `const shown = __.eq(props.children, true)`.

The runtime cases (`cases/`, each with its `case.json`):

| case | runtime | what | want | got |
| --- | --- | --- | --- | --- |
| `lend-refused` | server | MO-10i: `reverseIt(d.items)`, a JS fn whose parameter is not `draft`, changes its copy (DEV) | `main.rx:8` | `main.rx:6` (F2) |
| `lend-refused-web` | browser | the same | `main.rx:8` | `main.rx:6` (F2) |
| `helper-in-equation` | server | a one-line equation's helper throws | `main.rx:5` | ok |
| `helper-in-multiline-equation` | server | the throw on the third line of an equation | `main.rx:7` | `main.rx:5` (F2) |
| `helper-in-action` | browser | the throw in an action's second statement (an action does not run on the server, SV-2) | `main.rx:8` | `main.rx:6` (F2) |
| `duplicate-key-init` | browser | ST-4d: DUPLICATE_KEY reported where a keyed source is created | `main.rx:7` | ok |
| `duplicate-key-write` | browser | ST-4d: reported for a handler's second statement's write | `main.rx:11` | `main.rx:9` (F2) |
| `hot-failed` | browser | 14 DEV-3f: the replacement (`next.rx`) fails as it runs; the error reported names its line | `next.rx:7` | ok |
| `no-api` | server | MO-8c: a call of `./api` with no api given, reported in a development build | `main.rx:6` | ok |

Not measured: DEV-3d's report of what a replacement reset (`console.info`, it names keys, not places); the other dev
paths of `rt-dev.ts` throw nothing of their own.

**What may move.** The parser and the emitter are being changed beside this (number literals, operators, test262's
fixes). A change that alters what a module compiles to changes its identifier counts, and its units then read CHANGED
though no map got better or worse: run with `--verbose`, check that what moved is not a new kind of failure, and
`--record`. F1–F4 move only with `oxc.rs` (positions), `emit.rs` (`at`, `lower_view`) and Solid's compiler.

## Positive controls

Each in a throwaway copy of `compiler/` (removed after), built with three plants behind `PLANT`, run as `RXC=<copy>/rxc`
over every lane, on the tree the list was recorded on:

- `PLANT=markup` (`oxc.rs`: every markup element's line + 1): 159 differences (maps: wrong 11,018 → 13,020; app: 9,632 →
  9,990), each a CHANGED unit naming the identifiers that moved.
- `PLANT=project` (`main.rs`: every seventh projection mapping dropped): 1,072 differences (project: missing 3,254 →
  6,465; the crate's own checks do not see a dropped mapping).
- `PLANT=line` (`emit.rs` `lower_view`: every token one line down): 1,086 differences (maps: ok 98,514 → 27,832; app:
  70,796 → 20,098), and 9 of 9 runtime cases (4 NEW FAILURE, 5 CHANGED frames).

The same copy with no plant: 0 differences.
