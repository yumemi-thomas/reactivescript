# Mutants — the repository's programs, broken a token at a time

The two implementations agree on the programs the repository holds (`ref/crate.ts`), and on the one-line mistakes the
benchmark writes by hand (`bench/`). This suite asks the same of the programs nobody wrote: small edits of every module of
`examples/` and of the benchmark's good programs (`bench/tasks/*/src`), drawn by a seeded mutator, each run through both
implementations, like `ref/test262/` (deterministic, a process per lane, a list of failures that only shrinks).

```
node ref/mutants/run.mjs                 # one mutant per module and operator, and every listed one; rx-tsc on 40 (scripts/ci: `mutants`)
node ref/mutants/run.mjs --full          # four per module and operator, rx-tsc on 300: the full run (not in CI)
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

**Parser-dependent.** What the lexer and the parser accept of number literals, operators and unary forms is being changed
(2026-11-29): the verdicts of `number-form`, `insert-unary` and `binary-op` mutants may move with it, on either side. The run
counts the failing mutants of these operators apart. Of this tree's listed failures, F7, F8 and F12 come from them (none
from `number-form`); a change of the parser that moves a verdict shows as NEW FAILURE, CHANGED or NOW PASSES.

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
  id of the mutants compiled — each in a folder of its own beside the benchmark's install (`bench/.out/ws/node_modules`),
  judged where its module, copied the same way, is clean: it must answer, clean or TypeScript's errors (TS2345, TS2322 on
  this tree's sample), and not crash or hang. rx-tsc prints an analysis that fails and exits 0 (no `node_modules` above the
  program: `mkdir '/node_modules/.reactivescript'`): that output is a crash here.

Not checked: what an accepted mutant renders (only whether it throws), the frames of the scenario runners, the projection's
mappings (`ref/crate.ts --project`). A type alias whose `|` became another operator (`type T = "a" ?? "b"`) is accepted by
both checkers and compiled — types are TypeScript's (TY) — and rx-tsc refuses it with TypeScript's syntax errors (TS1005):
it is counted as typed with errors, not as a failure.

## Known failures

`expected-failures.json` holds every failure of this tree, by mutant: its module, operator, line, the edit, the lanes it
fails in and its cause; `cases/<id>.rx` is the mutant itself, run on every run whatever `--per` says (its module must still
be there: STALE otherwise). A failure not listed, a listed one that passes, or one whose lanes changed fails the run: the
list only shrinks. When a fix makes mutants pass, take them off (`--record` rewrites the list and `cases/`, keeping each
cause; a new entry is `UNCLASSIFIED`, which fails until it is given its cause). `tooling/tree-sitter-rx`'s `parse:repo`
leaves `cases/` out: its programs are broken on purpose.

The findings, each with a program that shows it (`rxc check --json f.rx`, and `ref/`'s checker as `bench/ref-check.ts` runs
it; the modules as `rxc lower` and `ref/compile` give them) — causes not shown are marked as guesses:

- **F1** (96 mutants) an attribute written `name:=…` is accepted by both checkers, its name read as `name:`. The crate emits
  a prop named `"name:"`; `ref/compile` emits JSX `class:={"x"}`, which Solid's transform refuses (*Unexpected token*);
  `rxc app` compiles it. Neither parser should accept it (a guess: the attribute name's lexer takes `:` as a namespace's,
  `on:` / `prop:`, with an empty local name).
  ```rx
  export default component App() {
    <p class:="x">a</p>
  }
  ```
- **F2** (34) markup after a component's closing brace: `ref/`'s parser reads it, its checker says TOP_LEVEL_MARKUP (and
  UNBOUND, CONTEXT_NOT_FOUND, … for what the markup reads); the crate's strict parse refuses it, PARSE — and `rxc app`
  says what `ref/` says (a guess: through the crate's recovering parse). Since 35a2cbfa `rxc check` reports a module the strict parse
  refuses as broken, so `rxc check` and `rxc app` of the same crate disagree here.
  ```rx
  export default component App() {
    source n := 0
  }
    <p>{n}</p>
  ```
  `rxc check`: PARSE@4. `ref/`: TOP_LEVEL_MARKUP@4, UNBOUND@4. `rxc app`: TOP_LEVEL_MARKUP, UNBOUND.
- **F3** (4) a declaration cut at the end of its line: `ref/`'s parser (and `rxc app`) read its expression from a later
  line; the crate's strict parse refuses it (07 §3: a line break ends a declaration).
  ```rx
  export error NotFound(id: number) =>

  export source selected: number | null := null
  export default component App() {
    <p>{selected}</p>
  }
  ```
  `rxc check`: PARSE@3. `ref/`: UNBOUND@1. `rxc app`: UNBOUND.
- **F4** (4) DUPLICATE_WIRE_ID: `rxc check --json` gives the diagnostic no `line` (`ref/`'s loader error carries none
  either; the suite reads it as line 0). Two `export error Gone(id: number) => …` in one module.
- **F5** (8, cascade) an import whose specifier is `""` is refused nowhere; each use of what it imports is refused instead
  (UNKNOWN_COMPONENT, IO_IN_REACTIVE, REACTIVE_WRITE_IN_OWNED_SCOPE, SNAPSHOT_KEPT — 32 distinct diagnostics for
  `examples/rx-std-ui/src/tabs.rx`). Both checkers agree.
  ```rx
  import { Thing } from ""
  export default component App() {
    <Thing />
    <Thing />
    <Thing />
    <Thing />
  }
  ```
  Both: UNKNOWN_COMPONENT@3, @4, @5, @6 — nothing on line 1.
- **F6** (4, cascade) one mistake reported at each use instead of where it is: an import below a component's opening line
  (inside its body) is not refused there, each use of its names is (UNBOUND, UNKNOWN_COMPONENT, UNHANDLED_FAILURE); an
  import of a name the module does not export also refuses each use (NOT_EXPORTED, then UNKNOWN_COMPONENT and
  CONTEXT_NOT_FOUND for each part of a dialog); a parameter list missing a comma parses, as fewer parameters:
  ```rx
  action setQty(id: number n: number) {
    if (n < 0) return
  }
  export default component App() {
    <button onClick={() => { setQty(1, 2) }}>a</button>
    <button onClick={() => { setQty(1, 3) }}>b</button>
  }
  ```
  Both: UNBOUND@2, ARGUMENT_COUNT@5, ARGUMENT_COUNT@6 — no PARSE at line 1.
- **F7** (1) `ref/compile` drops the parentheses of `(a != b).m(…)`: `!__rt.eq(v$each, [])?.map(…)`, the negation of the
  call; the crate emits `(!__rt.eq(v$each, []))?.map(…)`. A wrong value from `ref/`'s compiler.
  ```rx
  fn f(each: any): any[] => (each != []).map((v: any) => v)
  export default component App() {
    <p>{f([1]).length}</p>
  }
  ```
- **F8** (1) `ref/compile` drops the parentheses of an arrow that is a member's receiver: `(f => f > 0).length` is emitted
  so that Solid's transform refuses it (*Expected `,` or `)` but found `=>`*); the crate emits
  `((v$f) => v$f > 0)?.length`. Likely F7's cause (a guess).
  ```rx
  fn g(fs: number[]): any => fs.filter + (f => f > 0).length
  export default component App() {
    <p>{g([1])}</p>
  }
  ```
- **F9** (1) `export default component this()` is accepted by both checkers; `ref/compile` emits `const _self$ = this;` and
  `function V$this`, the crate renders an element `<this>` (`_$createElement("this")`).
- **F10** (2) `let x` declared twice in one action or effect body is accepted by both checkers; both emit two `let v$x` in
  one block, which oxc refuses (*Identifier `v$x` has already been declared*).
  ```rx
  source n := 0
  action bump() {
    let x = n
    let x = n + 1
    n := x
  }
  export default component App() {
    <button onClick={() => { bump() }}>{n}</button>
  }
  ```
- **F11** (2) a write to a function of the language (`len := e.target.value` in a handler, `str := …` in an effect) is
  accepted by `rxc check` and `ref/`'s checker; both compilers refuse it (*W-1: len is not a source*), and so does `rxc app`.
  ```rx
  export default component App() {
    source t := ""
    <input value={t} onInput={(e) => { len := e.target.value }} />
  }
  ```
- **F12** (2) ssr throws a declared failure (`TooShort`) that universal, dom and the interpreter do not:
  `examples/ai2/search/search.rx` with `query == ""` written `query / ""` or `query > ""`, so that its results are
  `throw TooShort(query)` from the start. Cause not shown. `node ref/mutants/run.mjs --filter binary-op-b63b0eda3931`.
- **F13** (1) a function of the language used as a value in markup (`<p>picked {sum}</p>`) is accepted; dom and ssr throw
  (Solid calls it as an accessor, with no argument: `undefined.reduce`), universal does not.
  `node ref/mutants/run.mjs --filter rename-word-16abdc79acd2`.
- **F14** (1) a method called on a prop that is not there (`props.itemsQ.toSorted(…)`): the compiled modules give
  `undefined` (a member access is lowered with `?.`), the interpreter throws (*call of non-function*).
  `node ref/mutants/run.mjs --filter rename-fresh-736a2ff7160a`.
- **H1** (2) not a defect of the compilers: the mutant calls a loader imported from a module that is not there
  (`examples/ai2/search` imports `./api`, which no file is), and Solid's server stream waits for it for ever; universal and
  dom do not wait. The harness gives that import no answer.

## Positive controls

The suite was shown to find what it is for (see the commit that added it), each plant in a throwaway copy, removed after:

- **b, the follow-on fix of 35a2cbfa reverted** (`compiler/src/main.rs`: a module is broken only where the editor's parse
  noted an error): `rxc check` again reports nothing for `fn peek(…)`, and the run fails on two mutants it did not fail on
  — a duplicated `export default component App()` line in `examples/rx-packages/repros/spread-provides/main.rx` and
  `main2.rx`: *parity: codes differ — crate DUPLICATE_DECLARATION@3, ref PARSE@4*.
- **a, a panic and a hang planted in the crate's parser** (`parse_program`, `parse_program_recovering`: a panic where the
  text holds `Q(`, a spin where it holds `>>>`): 24 mutants fail with *crate-check: crash — exit 101* (each `rename-fresh`
  mutant whose renamed name is called) and 5 with *crate-check: hang* (killed at `MUT_TIMEOUT`), the other mutants as before.
- **a, a worker that hangs or grows** (`MUT_WORKER`: `ref/`'s lane spinning on `swap-lines` mutants, allocating 128 MB
  buffers on `literal` ones): *ref-check: hang* and *ref-check: memory — 2,516 MB resident, past 2,048 MB (killed)*, and the
  next mutants answered by the worker started in its place.
- **d, rx-tsc**: a sample of `binary-op` and `rename-other` mutants gives TS2345 and TS2322 (typed with errors), and an
  analysis that fails is a crash (it was counted as clean before the lane read rx-tsc's output, not its exit status).
