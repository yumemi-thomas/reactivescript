# Mutants — the repository's programs, broken a token at a time

The two implementations agree on the programs the repository holds (`ref/crate.ts`), and on the one-line mistakes the
benchmark writes by hand (`bench/`). This suite asks the same of the programs nobody wrote: small edits of every module of
`examples/` and of the benchmark's good programs (`bench/tasks/*/src`), drawn by a seeded mutator, each run through both
implementations, like `ref/test262/` (deterministic, a process per lane, a list of failures that only shrinks).

```
node ref/mutants/run.mjs                 # one mutant per module and operator (eight of the syntax module), and every listed one; rx-tsc on 40 (scripts/ci: `mutants`)
node ref/mutants/run.mjs --full          # four per module and operator (24 of the syntax module), rx-tsc on 300: the full run (not in CI)
node ref/mutants/run.mjs --filter <text> # the modules whose path holds the text, and the listed mutants whose id or module does
node ref/mutants/run.mjs --record        # rewrites expected-failures.json and cases/ from the run, keeping each cause
```

`RXC` runs another `rxc` (a planted copy, for a positive control), `MUT_WORKER` another `worker.ts`, `RX_JOBS` the
processes per lane, `MUT_TIMEOUT` (15 s) and `MUT_RUN_TIMEOUT` (5 s, a module run) the limits.

## The mutants

The sources are the modules (`.rx`, not `.d.rx`) of `examples/` and `bench/tasks/` that both checkers accept as they are
(`rxc check --json` and `ref/`'s checker, as `bench/ref-check.ts` calls it, an app's check): the run says how many. Both
folders are copied into a temporary folder (outside the repository: a module's loader looks for the `package.json` above
it, and above `ref/mutants` is `ref/`'s; `bench/package.json` is copied beside `bench/tasks` as it is in the repository),
with the benchmark's install linked above the tasks and the draft of each package they import written there
(`bench/declared.mjs`: a task's `rx-types/<spec>.d.rx` is read over that draft, 09 MO-8y, as `bench/run.mjs` and rx-tsc
read it — with nothing below it an `extend` row is refused and every export the file does not name is undeclared; with
no `bench/.out/ws` the run is UNMEASURED and fails),
and each mutant is written beside its module, under its own name, so that it imports what its module imports. A module
that is not the same program under another name — a route file, whose path is its route: a copy of it beside it is
refused, CONTEXT_NOT_FOUND — has its mutants written at its own path, in a copy of its project each (the run names them).

`mutate.mjs` lists, for each operator, every place it can edit a module, and a generator seeded by the seed, the module's
path and the operator picks `--per` distinct texts: a module added or changed moves no other module's mutants, and a
mutant's id is its operator and a hash of its module's path and its text.

| operator | the edit |
| --- | --- |
| `delete-token` | a token deleted |
| `swap-tokens` | two adjacent tokens swapped |
| `binary-op` | a binary operator replaced by another (`+ - * / % ** == != === !== < > <= >= && \|\| ?? & \| ^ << >> >>> in`) |
| `drop-bracket` | one of `( ) [ ] { }` deleted |
| `assign-swap` | `:=` written `=`, or `=` written `:=` |
| `rename-fresh` | one occurrence of a name renamed to a name nothing binds |
| `rename-other` | one occurrence of a name renamed to another name of the module |
| `rename-word` | one occurrence of a name renamed to a word of the language (`peek`, `latest`, `source`, `await`, `str`, `len`, `fetch`, `this`, …) |
| `keyword-swap` | a keyword replaced by another (`source effect action fn component let export pure peek latest await provide context type return if for ref guess refresh`) |
| `dup-line`, `delete-line`, `swap-lines` | a line of code duplicated, deleted, or swapped with the next |
| `remove-key` | a record's entry, a type's field, a list's `key k`, or a `key={…}` removed |
| `literal` | a number changed, a string emptied, `true`/`false`, `null`/`undefined` |
| `number-form` | a number written in another form: hex, binary, octal, BigInt, exponent, separators, a leading or trailing dot, a leading zero |
| `insert-unary` | `!`, `-`, `+`, `~`, `typeof`, `void`, `!!` or `- -` put before an operand |
| `insert-stmt` | a statement JavaScript writes put first in a block of statements (an arrow's body, an apply's, an action's), with a name of the module: a `switch` whose case assigns (`case 2: n = 3`, in braces, with `break`, `default: n += 1`), `n++`, `let t = n; t = 3`, `new Date(n)`, `n as number`, `const [a, b] = n`, `if (n) n = 1` |

**The syntax module** (2026-11-30, the fourth review's N4-2). `syntax/forms.rx` holds the statement forms of imperative
scope a JavaScript hand writes first — a `switch` with its clauses (one in braces, two labels on one body, `default`),
`as`, a destructuring `let`, `new Date(…)`, a loop, a `try` — in one handler that both checkers accept. It is copied
into the tree as `syntax/` and drawn harder than the others (`--syntax-per`, 8; 24 in the full run): a fuzz pass over
the newer syntax, each mutant under the lanes' time and memory limits, so a parse that does not end is a *hang* and a
failure, not a stuck run. The review's hang — `switch (n) { case 2: n = 3 }`, which the crate's editor parse read as an
empty statement before `=` for ever (`rxc check` never answered, the WebAssembly build ran out of memory) — was the class
"a loop of the parser that reads nothing on a turn": every such loop of both parsers now reads something or stops
(`Cursor::progress`, `Cursor.progress`), a turn that read nothing being a parse error where it stands.

**Parser-dependent.** What the lexer and the parser accept of number literals, operators and unary forms is being changed
(2026-11-29): the verdicts of `number-form`, `insert-unary` and `binary-op` mutants may move with it, on either side. The run
counts the failing mutants of these operators apart. Of the listed failures before 2026-11-29's fixes, F7, F8 and F12 came
from them (none from `number-form`); none of this tree's two does; a change of the parser that moves a verdict shows as NEW FAILURE, CHANGED or NOW PASSES.

## What is checked

- **a — no crash, no hang.** Each lane runs in a process of its own, killed past its time (`MUT_TIMEOUT`, 15 s; a module
  run, 5 s) or 2 GB resident: `rxc check --json` (a process per mutant), `rxc lower` (chunks of 25, a chunk that dies run
  again a request at a time), `rxc app` (a process per mutant and target), `ref/`'s loader, checker, compiler and
  interpreter (`worker.ts`, one mutant at a time), each module run (universal over `ref/compile/rt.ts`, dom over
  `rt-web.ts` in happy-dom, ssr rendered by Solid's server build) and rx-tsc. A panic, a signal, an exit that is not the
  tool's, output that does not parse, a hang or the memory limit fails the mutant in that lane.
- **b — one verdict.** Accepted by both, or refused by both with the same diagnostics: the same codes, and the same codes
  on the same lines in the same order (two failures: *codes differ*, *lines differ*), and the same advice. Where `ref/`'s
  loader stops (a parse error, a module that cannot be loaded) it says that one thing; `rxc check` says the same of the
  broken module and goes on with the modules that import none (11 CP-8f), whose diagnostics and advice `ref/` cannot have:
  then only what the crate says of the mutant's own module is compared.
- **c — few diagnostics.** A refused mutant has at most **3** distinct diagnostics (a code on a line), plus one for each
  other occurrence in the module of a name the edit took away. Why 3: an edit of one token makes one mistake, which a
  checker may see from where it is made, where it is used, and where it is declared; past that, one mistake is being
  reported as several. Why the names: renaming a name where it is declared leaves each use of it unbound, and each is a
  mistake of its own (TypeScript reports each too). Counted as distinct (code, line) pairs: an import of seven names
  written twice is one mistake on one line, reported once a name. On this tree 6,610 of the 7,064 refused mutants of the
  full run have one diagnostic (the run prints the distribution).
- **d — what is accepted is compiled, typed and run.** `ref/compile` (the conformance build's compiler) and `rxc lower`
  compile it to the same modules for universal, dom and ssr (printed by oxc, comments dropped, as `ref/crate.ts --lower`
  compares them), modules oxc parses; a program that imports a JS module is not compiled by either (its import is not in
  the scenario prelude) and is compiled by `rxc app` for dom and ssr, as an app is, to modules oxc parses. A program of
  `.rx` modules only is run: the crate's modules on universal, dom and ssr, and `ref/`'s interpreter. The source goes
  through the same lanes first, and a mutant is judged in the lanes its source runs cleanly in (a source that waits for a
  load no one answers does not finish on the server); there, the lanes must agree on whether it throws (a mutant whose
  every lane throws is the mutant's own error, counted, not a failure). rx-tsc type-checks a sample — the first `--tsc` by
  id of the mutants compiled — each in a folder of its own beside the benchmark's install as it is staged for the run,
  judged where its module, copied the same way, is clean: it must answer, clean or TypeScript's errors (TS2345, TS2322 on
  this tree's sample), and not crash or hang. An analysis that fails is a crash here (rx-tsc printed it and exited 0 until
  2026-11-29 — no `node_modules` above the program: `mkdir '/node_modules/.reactivescript'`; it now names the module on
  stderr, says why, and exits 2).

Not checked: what an accepted mutant renders (only whether it throws), the frames of the scenario runners, the projection's
mappings (`ref/crate.ts --project`). A type alias whose `|` became another operator (`type T = "a" ?? "b"`) was accepted
by both checkers and compiled, and refused by rx-tsc alone (TS1005); since 2026-11-29 both parsers refuse an operator of
values in a type's text (07 §2), so it is a parse error on every surface.

## The list

`expected-failures.json` holds every failure of this tree, by mutant: its module, operator, line, the edit, the lanes it
fails in and its cause; `cases/<id>.rx` is the mutant itself, run on every run whatever `--per` says (its module must still
be there: STALE otherwise). A failure not listed, a listed one that passes, or one whose lanes changed fails the run: the
list only shrinks. When a fix makes mutants pass, take them off (`--record` rewrites the list and `cases/`, keeping each
cause; a new entry is `UNCLASSIFIED`, which fails until it is given its cause). `tooling/tree-sitter-rx`'s `parse:repo`
leaves `cases/` out: its programs are broken on purpose.

## Fixed (2026-11-29)

The findings of the suite's first tree (162 listed mutants), what each was and what was done; each finding's program is in
`findings.json` with what both checkers say of it now (`compiler/tests/mutants.rs` and `ref/units.ts`
`the_findings_of_the_mutants` read it, so a regression fails both):

- **F1** (96) `class:="x"` was read as an attribute `class:` (the crate emitted a prop `"class:"`, `ref/compile` JSX Solid
  refuses): an attribute named up to its `:` is a parse error that says `=` gives a value.
- **F2** (34) markup after a component's closing brace: `rxc check` said PARSE (the editor's parse noted it), `rxc app` and
  `ref/` TOP_LEVEL_MARKUP and UNBOUND: TOP_LEVEL_MARKUP alone everywhere, its reads not asked.
- **F3** (4) `export error E(id) =>` at the end of its line, a declaration on the next: both strict parses read `export` as
  a name (UNBOUND), the editor's refused the next line: a parse error at the cut, in every parse.
- **F4** (4) an error class declared twice in one module: DUPLICATE_WIRE_ID with no line — now DUPLICATE_DECLARATION at its
  line (across modules DUPLICATE_WIRE_ID keeps its position).
- **F5** (8) `from ""`: MODULE_NOT_FOUND at the import, its names stand-ins (spec/09 MO-6g) — seven of eight; the eighth is M1, below.
- **F6** (4) an import inside a block: a parse error at it; a name not exported: NOT_EXPORTED once for the declaration and
  stand-ins (MO-6g); a parameter list missing its comma: a parse error (`:` at a type's top level, 07 §2) — the cascade left is M2, below.
- **F7** (1) `ref/compile` negated the call in `(a != b).m()`: the comparison keeps its parentheses.
- **F9** (1) `component this()`: a component's name begins with a capital (RG-4a; `component foo()` applied as `<foo />`
  rendered an element in silence).
- **F10** (2) `let x` twice in one block: DUPLICATE_DECLARATION.
- **F11** (2) `len := …`: WRITE_TO_NON_SOURCE in both checkers, as the compilers said.
- **F12** (2) a keyed list that failed from the start threw out of the server render: the server's `keyed` made its
  projection at once and the failure escaped where the list is declared — it is kept and thrown where the list is read
  (rt-server.ts, which the runtime is built from; `runtime/test.mjs` holds it).
- **F13** (1) `{sum}`: FN_SHOWN (RG-4e) for a declared `fn` or a function of the language shown as a child.
- **F14** (1) the README had it backwards: the compiled modules threw, and the interpreter's `for` over a failed value showed
  no rows — it shows `#error` as a read does, and the worker reads `#error` in a frame as a throw.
- **H1** (2) the server lane waited for ever on a flight the harness never answers: it is judged as the other lanes judge a
  mount, by what it throws, once its stream has written nothing for 300 ms (`MUT_SETTLE`).

## Known failures (this tree)

One, **M3**, listed since the benchmark's tasks are read with their packages declared (`bench/declared.mjs`,
2026-11-29): four modules became sources that were refused as they stood — `bench/tasks/query-forward`,
`query-mutation` (their declarations are words over a draft, with nothing below them in the repository's own folder),
`store-helper` and `store-updater` (they import `createStore` from `solid-js`, whose shared declaration is the
install's) — 63 mutants more, and one of them fails: `[cart, setCart] = createStore>>>Cart>({ … })` (the `<` of a type
argument made an operator) is UNBOUND for `Cart`, and the pair is then no store's, so each write through the setter's
draft is said as well — WRITE_TO_NON_SOURCE twice and REACTIVE_WRITE_IN_OWNED_SCOPE: four diagnostics, past the three
an edit may cause, the same from both checkers. A name bound from an expression that already failed is not yet a
stand-in (as an import's is, MO-6g).

The two before it, fixed 2026-11-29 (spec/09 MO-6g, *Beneath a component that is not
known*; `findings.json` M1, M2 hold their single-module shapes for both checkers, and fail on the checkers before):

- **M1** a router imported from `""` by the module a host declaration derives its view from (09 MO-14,
  `bench/tasks/router-code-routes`): the import was MODULE_NOT_FOUND and its names stood in, but the pages given to the
  stand-in `createRoute` were checked under MO-11s's cautious root (UNHANDLED_FAILURE, CONTEXT_NOT_FOUND at each), and the
  layout, whose `<Outlet />` was a stand-in, was NESTED_NOT_RENDERED in the host view. A component given to a stand-in is
  checked under a root that discharges and provides everything, and a component that applies one that is not known may
  render its children through it: MODULE_NOT_FOUND alone.
- **M2** a component left unbound by an edit of its import (`import { fetch, … }` for `Dialog`): NOT_EXPORTED once and
  UNKNOWN_COMPONENT at `<Dialog>`, then each part under it was CONTEXT_NOT_FOUND. The children of a component that is not
  known are checked in a region that discharges and provides everything: the two diagnostics of the mistake alone.

## Positive controls

The suite was shown to find what it is for (see the commit that added it), each plant in a throwaway copy, removed after:

- **b, the follow-on fix of 35a2cbfa reverted** (`compiler/src/main.rs`: a module is broken only where the editor's parse
  noted an error): `rxc check` again reports nothing for `fn peek(…)`, and the run fails on two mutants it did not fail on
  — a duplicated `export default component App()` line in `examples/rx-packages/repros/spread-provides/main.rx` and
  `main2.rx`: *parity: codes differ — crate DUPLICATE_DECLARATION@3, ref PARSE@4*.
- **a, a panic and a hang planted in the crate's parser** (`parse_program`, `parse_program_recovering`: a panic where the
  text holds `Q(`, a spin where it holds `>>>`): 24 mutants fail with *crate-check: crash — exit 101* (each `rename-fresh`
  mutant whose renamed name is called) and 5 with *crate-check: hang* (killed at `MUT_TIMEOUT`), the other mutants as before.
- **a, the parser's progress guard taken out** (2026-11-30: `compiler/src/parse.rs` as it was before it, built as a
  second `rxc`, `RXC=` it, `--filter syntax`, `MUT_TIMEOUT=10000`): 5 of the syntax module's 132 mutants fail with
  *crate-check: hang — no answer in 10000 ms (killed)* — two `assign-swap` in the `switch`, an `insert-unary`, two
  `insert-stmt` `switch (x) { case 2: x = 3 }` — and the run exits 1 in 45 s; with the guard, 132 pass.
- **a, a worker that hangs or grows** (`MUT_WORKER`: `ref/`'s lane spinning on `swap-lines` mutants, allocating 128 MB
  buffers on `literal` ones): *ref-check: hang* and *ref-check: memory — 2,516 MB resident, past 2,048 MB (killed)*, and the
  next mutants answered by the worker started in its place.
- **d, rx-tsc**: a sample of `binary-op` and `rename-other` mutants gives TS2345 and TS2322 (typed with errors), and an
  analysis that fails is a crash (it was counted as clean before the lane read rx-tsc's output, not its exit status).
