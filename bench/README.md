# bench — the representative-task benchmark

ReactiveScript's goal is to be the best way to use the whole Solid ecosystem
while making wrong Solid code difficult to write. The scenarios and the unit
tests check rules one at a time; this suite checks the goal: a list of jobs a
Solid user does with the ecosystem's libraries, each written the way that
user would write it, and for each job the mistakes they would make.

```sh
node bench/run.mjs                 # the scorecard
node bench/run.mjs table query     # some tasks
node bench/run.mjs --check         # compared with bench/scorecard.json: a green check may not turn red (CI)
node bench/run.mjs --check --strict  # and every failure is one its task's `known` gives a reason for
node bench/run.mjs --write         # write bench/scorecard.json and bench/scorecard.txt from this run
```

The [paired handler benchmarks](../eval/micro/README.md) measure snapshot
reads and held writes separately. Run `node --test eval/micro/*.test.mjs`
for an offline check of their fixtures, grading and replay.

The representative-task suite needs the crate (`cargo build --release` and `npm run build` in
`compiler/`), the runtime (`npm run build` in `runtime/`), the language
server's packages (`npm ci` in `tooling/rx-language-server`), Node 22.6 or
later, and the network once: `bench/package.json` is installed into
`bench/.out/ws`, with this repository's compiler, runtime and language server
linked in as an app would install them (a task with a `package.json` of its
own beside its `task.mjs` has an install of its own, for a library that pins
another version: TanStack Start pins its router). `scripts/setup.sh` builds all but the
last.

## Query callback checks

Run `node bench/run.mjs query-forward query-mutation projection-selection`
to check promise-returning callbacks and typed drafts together. The query
fixtures consume the installed package's TypeScript types. Their RX overlays
also describe how the host runs each callback. The query reads tracked
inputs. Solid Query 6 runs the mutation through its action and the query-core
retryer. The benchmark therefore checks a write in a tracked query as an RX
error and a mutation missing its promised result as a TypeScript error.

The missing-key case keeps the browser check. Selecting the second todo
must show its title even if the query function captures an input omitted
from the key. A stale title remains a failure when the checker accepts it.

## Async benchmark assumptions

The sequential-awaits fixture declares its three backend reads `pure`.
The test backend records concurrency but does not change the requested
data. With an unreviewed I/O declaration, the checker preserves call
order. Each explicit purity annotation counts in the declaration budget.

For that reason `scorecard.json` raises the sequential-awaits budget for
handwritten declaration words from 0 to 3. The three words are the `pure`
on `loadUser`, `loadTeam` and `loadNews`, and the user reviewed them. The
three reads are required. `rx-declare` drafts every backend call as I/O
whose order may matter. Under that draft the checker cannot treat
`loadUser(7)` and `loadNews()` as independent, so it gives no
`ASYNC_WATERFALL` advice for the bad variant that awaits them one after the
other. The committed scorecard records that miss (bad caught 2/3, 0 words).
With the three declarations both checkers give the advice (3/3), and the
good program's run still asserts two calls in flight at once. Only this
task's budget changed. The other budgets, the strict gates and the
historical runs below are unchanged.

A guess makes a handler an inferred action under AC-1b. The optimistic
fixture checks advice when no work keeps the change open, and separately
checks the error for a guess in an effect apply block.

## Incremental editor benchmark

Build the WebAssembly compiler and run from the repository root with `RXC` unset.

```sh
cargo build --manifest-path compiler/Cargo.toml --lib --release --target wasm32-unknown-unknown
node bench/editor.mjs           # 1,000 leaves, 50 barrels and one entry
node bench/editor.mjs 3000      # 3,151 modules
```

The benchmark creates a temporary project on disk and calls the language
server's WebAssembly compiler directly. It reports one cold load and the
median of seven requests per edit pattern. Work counts and diagnostics are
assertions. Elapsed time varies by machine and includes resolution, reading
files and projecting the entry. It excludes TypeScript and LSP transport.

An unchanged request should parse and check zero modules. Editing private
state checks the leaf alone. Switching an imported function to an action
checks the leaf, its barrel and the entry, and changes the entry's diagnostic.
The compiler discards its cache between requests when it holds more than
4,096 parsed files. Keep the generated graph within that limit for warm runs.

## What a task is

A folder under `tasks/`: `src/` is the app, `task.mjs` says how it is judged.

- **The good program** (`src/`) is a realistic job: the libraries are the
  ones npm has (Solid 2.0, Formisch, TanStack Query, Router, Start and Table,
  Kobalte), imported by their own names, declared in `rx-types/` as a project
  declares a package that ships no `.d.rx` (09 MO-8k), and typed by the
  library's own TypeScript types.
- **The bad variants** are that program with one line changed into a mistake
  a Solid user makes: a read with no boundary, a value frozen where it should
  follow, a write while the view computes, a value that escapes where the
  library checked it.

and five columns score it, with two numbers beside them:

| column | green when |
| --- | --- |
| **good accepted** | the crate and `ref/` both accept the program, and agree |
| **types kept** | `rx-tsc` is clean with the library's own types; the `.rx` writes no `any`; and each *type probe* — a mistake only the library's real type can refuse (a field path the schema has not, a link to no route) — is refused by TypeScript **on the line the probe wrote** (an error elsewhere is not the type refusing the edit). A probe that passes means the type was lost on the way |
| **runtime ok** | the compiled program does the job: rendered on the server and/or driven in Chromium on Solid's development build, with no console error or warning |
| **unrepresentable** | the variants the language has no way to write: refused by the parser, by name resolution or by TypeScript alone (`PARSE`, `ASSIGNMENT`, `UNBOUND`, `UNKNOWN_COMPONENT`, a JS habit's code, a `ts` variant). They show that a mistake cannot be spelled, not that a check of the program's meaning caught it, so they are counted apart from the next column |
| **bad caught** | each variant is refused by both checkers, with the diagnostic named, by a diagnostic the good program does not have. Where only the run can know (a duplicate key computed at run time, a `pure` JS function that answers differently on the server), the variant must compile and then fail loudly in development (`dev`); where the language makes the mistake harmless instead of refusing it (a draft's row kept by a callback is a copy), the variant may compile and must then behave (`orSafe`); advice that never fails a build is `advise` |

| number | what it counts (lower is better) |
| --- | --- |
| **hand-written `.d.rx` words** | for every `.d.rx` of the task, the words a person wrote on top of what `rx-declare` drafts for the same module (run by the suite, with the flags in the task’s `declare` field, including `--overlay` for typed packages and `--run --dom` for runtime probes). A row the draft has word for word costs nothing, a row it has otherwise costs the words that differ, a row it has not costs every word; rows left out cost nothing. It is what an app pays to use the library |
| **`any` in `.d.rx`** | the `any`s those files hold: what the checker is told nothing about |

`--check` holds both numbers too: a task's declarations may not need more hand-written words, nor hold more `any`s,
than `scorecard.json` records.

What is not in the suite: probes written to find the edge of a rule rather than a mistake a user makes (an
inherited `valueOf()`, a draft's iterator kept, a callback kept in a record, `[f][0]()`). They were here once and
are now `compiler/test/confined.mjs`'s, which runs each with its controls.

Nothing in a task names a rule of the checker: the programs come from the
libraries' documentation and from what goes wrong in Solid apps, and the
expected diagnostics are the ones the language already has for the mistake
(or the one its spec says it should have). A fix to the compiler follows from
a rule in `spec/`, never from a task.

## The tasks

| task | the job | the mistakes |
| --- | --- | --- |
| `formisch-field-path` | a Formisch form whose fields are named by typed paths into a valibot schema | a schema that reads state, a form made in the view; *(unrepresentable)* a write while the view computes, state assigned with `=` |
| `formisch-field-array` | a Formisch array field: rows inserted, removed and moved by the library's methods | a method called while the view computes or given to a button called, the form made in the view, the row ids changed in place |
| `query-forward` | a TanStack Query result passed down: its data to a list, a flag to a badge, the whole result to a panel; a refetch; a failing query | `data` read under no boundary, the result in a record, to a child that takes it for plain data |
| `query-mutation` | a TanStack Query mutation that invalidates its query; the cache sent from the server and taken up in the browser (dehydrate / hydrate) | a query key that lacks what the query's function reads, the mutation run or the cache invalidated while the view computes, a hook outside the provider |
| `router-provider` | TanStack Router's provider inside the app's own `Shell` component, in a module of its own | a page that fails with no boundary at the outlet, a hook outside the provider, a router never rendered |
| `router-data` | `@solidjs/router` 2.0's data layer: a `query()` a page reads, a form action, `useSubmissions`, `revalidate` (2.0 has no `createAsync` nor `useSubmission`: a query is read by an equation that awaits it) | an async read with no boundary, `revalidate` called while the view computes, a submission's input or a query's answer kept in state |
| `start-route` | a TanStack Start file route rendering `.rx` components, served and hydrated at `/people/2?tab=role` | the page's data with no boundary, a param copied into state; *(unrepresentable)* state written while a page renders |
| `store-updater` | a Solid store updater written once and used by two handlers; a snapshot read out of the draft | the store written outside its setter, the updater called by hand, an `await` in the updater, a closure that writes the draft later |
| `store-helper` | a Solid store's draft changed in place by a helper written in JS (`moveItem(d.columns, from, to)`) | the helper given the store itself, called while the view computes, the draft kept by a closure |
| `table-pagination` | a TanStack Table: cell components, pagination buttons, a pager given page numbers and handlers, and — shadcn/ui's `DataTablePagination` — a component given the table itself | a row handed up through a callback, the table kept in state, a cell's context missing, a pager reading the row model, a dynamic method call, a page turned while the view computes |
| `kobalte-dialog` | a controlled Kobalte dialog | a part outside its root, a write while the view computes, a stale read of an own write; *(unrepresentable)* a part the kit has not, a write to derived state |
| `kobalte-select` | a Kobalte Select whose options are objects, each rendered by an `.rx` component | an item outside the select, the options sorted in place, a write while the view computes |
| `primitives-virtual` | solid-primitives' listeners and resize observer and a TanStack Virtual list, on an element ref | a listener's disposer dropped (its type an alias), a primitive made in a handler; *(unrepresentable)* the ref read before there is an element |
| `frozen-read` | formatters kept in a record, read by the view, by a primitive and by a seed | a formatter read under a kept `peek`, given to a value parameter, used as a seed |
| `source-mutation` | a list in a source, added to by a write and sorted for display | `rows.push(…)`, a prop sorted in place, a row written through a local alias, the value a functional write is given reversed in place |
| `keyed-edits` | a keyed list edited every way: insert, remove, move, rename in place, reset | rows written out with one key in a handler, rows keyed by their index, a row written through the loop's name |
| `listener-cleanup` | a JS listener whose disposer the mount effect returns | the disposer dropped: in the effect, in a handler, in a local never used |
| `duplicate-keys` | a keyed list whose rows keep their state across a reorder | two literal rows with one key; a row added at run time with a key the list has |
| `effect-derived` | a total that is an equation, a history the clicks write, an effect for what leaves the program | the total kept in a source by an effect (with and without inputs), a history appended by an effect, a mount effect that reads what it never hears of again |
| `projection-selection` | a selection as a projection (`draft(…)`, Solid's `createProjection`): picking a row tells two rows | the selection kept in a store by an effect, the projection written from a handler |
| `optimistic-todo` | an optimistic add: a guess, the server asked, the list asked again, a refusal taken back | a guess where nothing is awaited, an `await` before the guess, the answer written to, a failure let out |
| `context-provider` | a context of the app's own, a provider component holding the state, readers under it | a reader beside or above the provider, the provided state written or changed in place, the provided action called while the view computes |
| `sequential-awaits` | an action whose second load needs the first's answer, the independent one asked beside them (asserted: two calls in flight at once) | two independent loads awaited one after the other (advice) |
| `ssr-divergence` | a value only the browser knows, asked as a client question | the question read with nothing to hold it, client JS called for its value, a `pure` JS call that answers differently on each side |

Two libraries have no Solid 2 build yet, and each has a small adapter in its task, as `@tanstack/solid-table` and
`@tanstack/solid-virtual` are for Solid 1: `table-pagination/src/table.js` over `@tanstack/table-core`, and
`primitives-virtual/src/virtual.js` over `@tanstack/virtual-core`.

## What the suite decided

`scorecard.txt` lists every check that is not green, each with the reason its task's `known` gives: the rule of
`spec/` that makes it one. `spec/rfc-revisions-2026-11-22.md` lists what each task changed in the language.

## The scorecard

On the 24 tasks at `70fe38af`, the pre-overlay run needed 447 handwritten declaration words
and contained 192 uses of `any`. With semantic overlays and the revised drafter the same tasks
need 212 handwritten words and contain 136 uses of `any`. This measures edits to the draft.
Review time is outside this metric. The listener cleanup and query command declarations also catch
four additional bad variants (103 of 110, up from 99). The scoring rules are unchanged.

`scorecard.txt` is the last run committed, and `scorecard.json` the same as data (what `--check` compares with).
Three earlier runs are kept beside it:

- `baseline-d6e640e.txt`: the run at the commit this suite was first written against, before any of the work it drove;
- `scorecard-2f9baf7.txt`: thirteen tasks, as the suite stood when it was reviewed (four columns; its bad variants
  held probes and unwritable programs);
- `baseline-rebased.txt`: the suite as it is now — the probes moved out, the unwritable variants counted apart, the
  declarations measured, eleven tasks added — run on the checker of `2f9baf7`, before any change to it.
