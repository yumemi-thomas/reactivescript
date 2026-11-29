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
(`v$props.title`), or a key of the object a component the module names is applied to (`V$Row({ go })`,
`_$createComponent(V$Row, { go })`; not `children`, which is made from the element's content, and not a key of Solid's own
`Show`, `For`, `Errored`, …, which are the lowering of `if`, `for`, `errored`, no `.rx` application). What a module declares is read from ref/'s parser: components,
sources, equations, fns, actions, `let`s, a loop's name, imports, parameters, a component's props. A plain identifier is
Solid's or the runtime's (`({ e, t, a }, _p$)`) and is not counted.

Each such identifier is looked up in the module's map (the last segment at or before it on its output line) and is

- **ok** when the `.rx` line it maps to holds the name (as a word);
- **wrong** when that line does not;
- **missing** when its output line has no segment before it.

A namespace's member (`V$Select$Root`) is held on a line that writes `Select.Root`, or on the `import * as Select` that
binds it. The crate's maps carry lines and columns (2026-11-29, rsvelte P4: `emit.rs` `lower_view` puts each token at the
line and UTF-16 column of the `.rx` offset it was lowered from), so beside the line the rule counts `exact`, the
identifiers that also land on the name's own column; each lane's count of the others (on their line, off their column) is
held like a unit's (`maps #columns`, `app #columns` in the list): a map that loses its columns fails as one that loses
its lines.

**Not counted, by design** (each lane's summary says how many): in maps and app, the names Solid's SSR props hoisting
declares again inside a getter it moves (`const v$x = this[_m$]`: Solid writes them at no position, `ssr/props.rs`, so no
map of ours can place them); in project and store, a name inside what the projection itself lists as `generated`
(2026-11-29: it was guessed from the layout, the projection's first line and its last four): helper text it writes on
purpose with no place in the `.rx` — the prelude's imports (`import { len } from "./__prelude.ts"`, where the `.rx` imports
them from its own prelude module), the entry's mount `<App />` (P2: unmapped on purpose, so that what TypeScript says of
mounting a component that wants props — a route page's — is placed nowhere and dropped), a slot bound again after an
`await` (TY-2a, `const x = __.now<__w_x>()`), and what the loader made, which has no span (CP-8a: a destructured
component's `props` and its equations, a render prop it forwards). A name in such text that a mapping or a range holds is
counted as that.

## The lanes

| lane | what | over | unit |
| --- | --- | --- | --- |
| `maps` | `rxc lower` with `maps: true`, as `ref/crate.ts --lower` asks it | every scenario's tables (with their handler rows) and accepted programs, `examples/`, each module of `bench/tasks/*/src`: 913 programs | module × universal, dom, ssr × production, development (`dev: ""`) |
| `app` | `rxc app --target t [--dev --root repo]`: what the Vite front end and the bundler plugins run | each module of `examples/` and `bench/tasks/*/src` as an entry: 218 | the same |
| `project` | `rxc project` (stdin): the TSX projection, `[generated, source, length]` mappings and `[generated, length, source, length]` ranges, UTF-8 bytes | the 913 programs | projected file (a `.d.rx`'s projection is left out) |
| `store` | `rxc project --store`: the content mapper's segments (`mapper.rs`, flattened) | the 218 modules | module |
| `runtime` | `cases/`: each program is built by `rxc app --dev`, written with its map, run in Node with `--enable-source-maps` (`drive.mjs` on the server runtime, `drive-web.mjs` on the browser runtime over ref/'s string renderer), and the first `.rx` frame of the stack of what it throws or reports must be the line `case.json` names | 9 cases | case |

The modules of `bench/tasks/*/src` are read in a copy with the benchmark's install linked above it and the draft of
each package they import (`bench/declared.mjs`), as `bench/run.mjs` and rx-tsc read them: a task's
`rx-types/<spec>.d.rx` holds words over that draft (09 MO-8y), and in the repository's own folder nothing is below it.
A unit keeps the module's path in the repository. Without `bench/.out/ws` (or the WebAssembly builds rx-declare reads
with) the run is UNMEASURED and fails. Since 2026-11-29: 940 programs, 224 modules, 183 units listed — the two `app`
units of `query-forward` and `query-mutation` are back as they were listed before their declarations became words
(they were off the list by not being compiled), and `store-helper` and `store-updater`, which import `solid-js`
(declared by the install's shared declaration), are compiled for the first time, with nothing wrong or missing;
`app #columns` is 46,845 for those four modules (561 of the query tasks' identifiers and 264 of the store tasks' are
on their line and off their column).

In `project` and `store` a name is ok inside a mapping whose `.rx` text is that name, or inside a range whose `.rx` text
holds it (`ranged`; a namespace's member, `Select$Root`, inside a range onto `Select.Root` as written or onto the
`Select` its `import * as Select` binds). The crate's own checks of each mapping (`project.rs` `unverified`: the same text on both sides;
`names_misplaced`: the occurrence the syntax tree says) are read from its answer and must stay 0; what this lane adds is the
identifiers no mapping covers.

A unit of `expected-failures.json` is a module of a program in a lane, its targets and builds summed, with its counts
(`missing`, `wrong`; a runtime case's frame) and its causes. A unit not listed, a listed one whose counts changed, or one
that now passes fails the run: `--record` after a change that moves a count, and say which.

## On this tree

919 programs, 219 modules of `examples/` and `bench/` (the projection as an oxc tree, 2026-11-29); 185 units fail, all
listed (374 before it, 2,239 before the positions work).

| lane | checked | identifiers | ok | of them on the column | wrong | missing | by design |
| --- | --- | --- | --- | --- | --- | --- | --- |
| maps | 5,016 module × target × build | 152,014 | 150,989 (99.3%) | 60,787 | 516 | 509 | 3,892 |
| app | 1,500 | 110,929 | 110,490 (99.6%) | 64,712 | 258 | 181 | 2,365 |
| project | 1,260 projected files (329 `.d.rx` projections not measured) | 46,809 | 46,807 (100.0%; 379 in a range) | — | 0 | 2 | 1,057 |
| store | 216 modules (3 not measured: ref/'s parser refuses them) | 24,062 | 24,061 (100.0%; 157 in a range) | — | 0 | 1 | 138 |
| runtime | 9 cases | 9 frames | 9 | — | 0 | 0 | — |

Before the positions work (`03457f88`, the same rule but for what is by design, which counted as missing): maps 100,059
ok of 159,196 (62.9%; on the column 7,062), 10,797 wrong, 48,340 missing; app 71,063 of 114,197 (62.2%; 6,156), 9,581,
33,553; project 44,507 of 47,764 (93.2%), 3,257 missing; store 22,965 of 24,142 (95.1%), 1,177 missing; runtime 4 of 9.

Before the projection as an oxc tree, on the same 919 programs (e3e787b3's rxc and run.mjs): project 46,443 ok of 46,859
(99.1%; 289 in a range), 416 missing, 1,007 by design; store 24,020 of 24,072, 52 missing, 128 by design.

The crate's own projection checks: 67,858 mappings (67,251 before), 0 unverified, 0 misplaced.

By kind (maps lane, ok / wrong / missing; `run.mjs` prints every lane's): source 40,058 (40,058 / 0 / 0), param 20,217
(20,193 / 24 / 0), eq 18,266 (18,254 / 6 / 6), component 18,202 (17,974 / 85 / 143), import 14,940 (14,572 / 202 / 166),
props 11,570 (11,330 / 150 / 90), prop 6,318 (6,228 / 0 / 90), context 4,884, action 4,636, attr 2,817 (2,773 / 37 / 7),
fn 2,718, mfor 2,087, error 1,856 (1,850 / 6 / 0), let 1,719, catch 926, server 360, refresh 90, for 42, provide 24 (all
ok but where a count is given).

## Findings

Found on `b64daee1` and fixed on 2026-11-29 (the positions work, `spec/archive/positions-2026-11-29.md`) but for what each
says is left; the counts in each title are the ones found. Each left is in `expected-failures.json` under its code.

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
- **Fixed (2026-11-29).** Every node of the program handed to Solid's compiler that is lowered from the tree records the
  `.rx` offset it was lowered from (`oxc::Build::places`): each statement of a body its own (F2), each expression
  (`E::At`, and the name that leads it, since a generator maps a call where its arguments open: F1), an element's tag and
  attribute, a parameter, a caught error's name, the imports and an import's stand-ins (F3), a fn's tail, a block's view,
  a dependency's exports, a provision, the conformance table; `lower_view` writes each token at that offset's line and
  column (F0). Left: F1 508 / 177 (a generated test of a view prop, `typeof v$props.children === "function"`; a component
  application's object Solid writes on its own line), F2 243 / 67 (a typed catch's rethrow and the prologue of a
  component's function, `function V$X(v$props)`, whose props are named on later lines), F4 267 / 185 (Solid's SSR class
  of a component's children, `new _P$3(__rt, V$Badge, V$Shelf)`, one line for children written on several), F3 4 / 4,
  F5 4 / 4.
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
- **Fixed (2026-11-29):** P3 (the alias names the source's declared name again, `Code::again`), P5's re-exports (`export { … } from`),
  P1 after named render props; P5's prelude names and P2 are by design (above). P2 was mapped onto the default component's name for a while
  on 2026-11-29 and gave TypeScript's error about mounting a route page's component (it wants the props its router
  gives) a place in the `.rx`: `rx-tsc`'s `?rx-page` test failed. The mount stays unmapped, so that error is dropped.
- **Fixed with the projection as an oxc tree (2026-11-29, `spec/archive/projection-tree-2026-11-29.md`), 416 / 52
  missing → 2 / 1 on the same 919 programs:** the projection lists its by-design text (`generated`, above), which
  srcmap guessed from the layout; mapped, being the `.rx`'s text: a typed catch's name and classes (P4: `const e = __e as
  Conflict`), an `errored`'s and a `catch` expression's name and classes, a named render prop's name (P4: `item={(r) =>`),
  an error's type alias (P6), a server fn's name in its `__.wire`, a re-export's name a plain import binds too (P5); a
  range for a namespace's member (P0, P1, P5: `<Select$Root>`, `</Select$Root>`, its import alias), which had none, so an
  error on such a tag was dropped; what the loader made is by design (P0: `const shown = __.eq(props.children, true)`).
  Left: P4 2 / 1 — a render prop the loader makes from `renderItem={use item}`, whose prop's name was in an attribute it
  removed.

The runtime cases (`cases/`, each with its `case.json`; `got` on 2026-11-29, after the positions work):

| case | runtime | what | want | got |
| --- | --- | --- | --- | --- |
| `lend-refused` | server | MO-10i: `reverseIt(d.items)`, a JS fn whose parameter is not `draft`, changes its copy (DEV) | `main.rx:8` | ok (was `main.rx:6`, F2) |
| `lend-refused-web` | browser | the same | `main.rx:8` | ok (was `main.rx:6`, F2) |
| `helper-in-equation` | server | a one-line equation's helper throws | `main.rx:5` | ok |
| `helper-in-multiline-equation` | server | the throw on the third line of an equation | `main.rx:7` | ok (was `main.rx:5`, F2) |
| `helper-in-action` | browser | the throw in an action's second statement (an action does not run on the server, SV-2) | `main.rx:8` | ok (was `main.rx:6`, F2) |
| `duplicate-key-init` | browser | ST-4d: DUPLICATE_KEY reported where a keyed source is created | `main.rx:7` | ok |
| `duplicate-key-write` | browser | ST-4d: reported for a handler's second statement's write | `main.rx:11` | ok (was `main.rx:9`, F2) |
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

Again on 2026-11-29, for the maps that carry columns (a copy of `compiler/` at the positions work, `emit.rs` with two
plants behind `PLANT`, the list recorded on the same tree; the copy removed after):

- `PLANT=column` (every expression placed one byte after its start): 2 differences, `maps #columns` 89,981 → 135,631 and
  `app #columns` 45,596 → 94,168 (lines unchanged: what the list held before the columns were held, and what a check of
  lines alone cannot see); `compiler/tests/positions.rs` fails at a call's column (6:24 for 6:23).
- `PLANT=stmt` (each statement placed where it ends): 17 differences (15 units, both column counts; maps wrong 514 →
  572); positions.rs fails at an action's first write (5:16 for 5:2).
- No plant: 0 differences, and positions.rs passes.

For the projection as an oxc tree (2026-11-29; a copy of `compiler/` at the change, `tsx.rs` with a plant behind `PLANT`,
the list recorded on the same tree; the copy removed after):

- `PLANT=span` (every 13th node of the projection's tree read with its neighbour's place: a wrong span in the tree):
  1,190 differences (project: wrong 0 → 1,536, missing 2 → 4,677; store: missing 1 → 3,186); the crate's own checks
  see it too (`ref/crate.ts --project` 56 of 886 programs, 7,682 mappings that do not hold, 52 misplaced in 40 files), and
  `compiler/tests/positions.rs` fails (171 nodes drift). No plant: 0 differences.

For the projection's own printer (2026-11-29, `spec/archive/projection-printer-2026-11-29.md`: the tree is the crate's, the
printer records each extent as it writes it, nothing is parsed back), on 924 programs: the project and store lanes line for
line what `153740b7`'s rxc gave (project 46,961 ok of 46,963, 2 missing, 1,061 by design; store 24,161 of 24,162, 1
missing, 142 by design; 3 units listed). In a copy of `compiler/` (removed after), every 13th placed node recorded a byte
late (`PLANT=shift`): 1,195 differences (project wrong 0 → 127, missing 2 → 1,462; store missing 1 → 1,213). No plant: 0
differences.
