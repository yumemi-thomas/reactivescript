# rx-language-server

The editor and `rx-tsc` use the same tsrs 7.1.0 content mapper (spec/11
CP-8e). The compiler produces virtual TSX with UTF-16 mappings (spec/13
TY-1c). Native tsrs maps types, completions, navigation, rename and edits
back to RX. Exact copies carry language features. Generated expressions
use diagnostic-only ranges. The RX service adds reactive hovers, rule
diagnostics, advice, declaration links and quick fixes. For example,
`value().toUpperCaze()` on a string gives TS2551 with a suggested name
but no native code action in 7.1.0. The server offers the exact suggested
replacement when the diagnostic still covers that word. Other native fixes
depend on the [providers in this release](https://github.com/oxc-project/tsrs/blob/v7.1.0/crates/tsrs_ls/src/codeactions.rs).

The server runs the compiler's WebAssembly build in process. Set `RXC`
to use a native `rxc serve` per request. The compiler writes a prelude
to `node_modules/.reactivescript/prelude.d.ts` or a temporary directory
for standalone and read-only projects. For full JSX typing install Solid
and set `"jsx": "preserve"` and `"jsxImportSource": "@solidjs/web"`.

## Running it

From npm (published from this folder, `../RELEASING.md`):

```sh
npx @reactivescript/language-server --stdio
```

From the repository:

```sh
cargo build --lib --release --target wasm32-unknown-unknown --manifest-path ../../compiler/Cargo.toml
npm install
node bin/server.js --stdio
```

Use Node 22.13 or newer. The client must supply a file workspace and
send `initializationOptions: { workspaceTrusted: true }` only after trust
is granted. The server runs `tsrs --lsp --stdio` with a private mapper
manifest and overlays the project's configuration in memory. The mapper
shares the editor's unsaved files. The server accepts stdio and Node IPC.
`TSRS_BINARY` can name an absolute path to a matching 7.1.0 executable.

## Type-checking from the command line

`rx-tsc` checks a single project without emitting files. Include `.rx`
files in `tsconfig.json`. It accepts compiler options, `-p`, file names
and `--watch`. Use the compiler build commands for emit and solution builds.

```sh
npx rx-tsc --noEmit
npx rx-tsc -p . --rx-strict --watch
```

The native SDK checks the mapped project. The wrapper also reports the
compiler's own rules, version pins, verification policy and TY-6 assignments
against real host types. A mismatch appears as `DECLARATION_MISMATCH`
on the declaration. Only the projection can use virtual declarations
made from `.d.rx`. These checks also run when a module fails to parse.

The npm package declares `typescript.contentMapper`. For a direct mapper
test in a trusted project, set top-level `contentMappers` to
`[{ "package": "@reactivescript/language-server" }]`, enable
`allowArbitraryExtensions`, and run `tsrs --runExternalCode --noEmit`.
This runs configured mapper commands. Use `rx-tsc` for CI and for virtual
declarations, host checks, pins, strict rows and whole-program checks.

Watch mode tracks files, missing lookups, directories matched by globs,
declarations, proof records and their dependencies. Each rebuild opens
fresh native sessions, replaces subscriptions and counts both TypeScript
and RX errors. Polling backs up file events. `--rx-inputs` records
one-shot reads for the Vite gate.

A split package's JS or TS host files (G9, guide/packages.md) are checked as JavaScript sees the package (its `types`,
the factory with every other name `export type { … }`) as well as through its projection: a value read of a name
JavaScript does not export is reported. A checked `.js` file (`checkJs`, or `// @ts-check`) keeps every import it
writes, so its named import of such a name is reported even when unused (Node fails to link it); a TypeScript file's
unused import is erased and left alone unless `verbatimModuleSyntax` is set, and a `.js` file TypeScript does not check
(`checkJs: false`, `// @ts-nocheck`) stays unchecked.

## Drafting a declaration

`rx-declare <module> [--out file.d.rx]` (`bin/declare.js`) writes a draft `.d.rx` for a JS module from its TypeScript
types, resolved from the current directory as an import there would be. A package's declaration goes in the project's
`rx-types/` folder, named by the import (spec/09 MO-8k); the import in `.rx` stays as written:

```sh
npx rx-declare @tanstack/solid-query --out rx-types/@tanstack/solid-query.d.rx
```

You may not need to run it: for a package nothing declares, the language server, rx-tsc, Vite and disk builds draft one
themselves from its types (`src/generate.js`, MO-8l) into `node_modules/.rx-types/`. Such a draft holds the names the
program imports (`//@ covers`), and is redrafted when the package's version or types change or when an import asks for a
name it does not cover (never reused as if complete; the new draft covers the old names too, so programs sharing a
`node_modules` do not take turns). An import clause it cannot read drafts the whole module. Those drafts don't run the package, so a hook's context and a field that waits or throws go unchecked
there; write the `rx-types/` file (this command, then its TODOs) to check them. `RX_GENERATE=0` turns drafting off.

**What it drafts.** The names your `.rx` files import from the module (`src/usage.js`: named imports with their `as`
aliases, `type` imports, a default import and named re-exports, following relative `.rx` imports), every `.rx` under
the current directory unless `--app <entry.rx|dir>` (repeatable) names the program. For the app's own JS module the
imports counted are those by its relative path and those by each bare specifier its package's `exports` or `main`
publishes it under (`@tracker/domain/api` for `domain/src/api.js`), so a workspace package's module is drafted with the
names its importers use. Each draft starts with a `//@ generated … (rx-declare)` line: until a person removes it (and
its `// TODO` lines), the declaration is a draft (MO-8l: refusals that rest on it name it; strict mode refuses it). To those it adds what the rows
need: a compound object's parts (`Dialog.Trigger`), a type a row names, an error class the evidence shows a row
throwing, the contexts the rows read. An import clause the scanner cannot read, or no importer at all, drafts every
export and says so on stderr; `--all` asks for every export. The header says what was drafted and from which files,
and `//@ covers <names>` (or `*`) records it, so a later import of a name the draft lacks is seen (below). A name the
app imports that the module does not export gets a `// NOT IN <module>` line rather than a row: the import fails as it
would in TypeScript.

**Rows.** By default a fn keeps TypeScript's own signature (an overlay, `export fn f(...)`), so generics and overloads
stay exact; `--no-overlay` writes full signatures. Overloads that need different reactive calling conventions get no row
and a TODO to give each its own JS wrapper. Every fn is drafted io: a name (`create*`, `use*`, `on…`) only suggests
`pure` or `handler`, as a `// TODO`; a name is a convention, not a fact. What types cannot show is a `// TODO` line
above the declaration it concerns, naming every row it decides: rows with one declared signature (an alias, a
re-exported copy) share one decision, and the others point at it. The header counts open decisions, not lines.

**Evidence.** Unless `--no-evidence`, it then reads the package's installed JavaScript (`src/evidence.js`: TypeScript's
parser, nothing executed; the `solid`, `browser`, `import` builds first) and follows each export's code through the
package and the packages it imports. Only Solid's own API is known by name, resolved as an import (a local
`useContext` is not Solid's). Each finding cites file and line:

| what the code shows | what the draft does |
|---|---|
| a `useContext(C)` guarded by a throw or warning (directly or in a helper such as `invariant`) | `uses(c)` on the row, `export context c`, an evidence line |
| the same read unguarded, `C` exported, no default | a TODO: nothing checks for a provider |
| a read of a context with a default, or one the app cannot provide | nothing |
| rendering `C` with a value around its children | a TODO "add provides(c) once confirmed", with the evidence (never the word) |
| Solid primitives created when called (`createSignal`, `onCleanup`, …) | `instantiates` (with its evidence) |
| a callback called from a DOM listener, a timer, a promise continuation, after an `await` | beside the `handler` question: "called later" |
| a callback called while a memo or effect computes | a note: it stays pure |
| `async`, classes thrown on the synchronous path | beside the rejects question |

Evidence only makes a row stricter: `uses` and `instantiates` refuse more programs. `provides`, `handler`, a narrowed
`rejects` and `pure` would accept more, so reading never writes them; it shows what it found beside the decision. A
call it cannot follow (an unresolved value, a dynamic property) is counted, and leaves the name-only question as it was.
Contexts the package provides to its own parts and the app cannot name (a layer inside a dialog) ask nothing.

`--stats` prints a JSON line on stderr (`rows`, `todo` lines, decisions with evidence, `uses`/`provides` words, and the
run's `checked` counts). `--legacy` writes the format before drafts were scoped, byte for byte (the whole module, full
signatures unless `--overlay`, no evidence): the bench scores declarations against it. `scripts/declare-measure.js`
measures a set of entries in all these modes; see [DECLARATION-REGISTRY.md](DECLARATION-REGISTRY.md#measured) for the
numbers on six real packages and how to repeat them.

With `--run` it then runs the module (it executes the package's code, so only when asked; run it with
`node --conditions=browser`). First it checks the evidence: each row that reads a context by evidence is rendered or
called with no provider, then under each provider the evidence or the module offers. A provider under which a failing
reader runs is confirmed and gets `provides(…)` (its evidence TODO goes); a reader that runs without any provider is
"not confirmed" and keeps its `uses` (one run that did not fail proves nothing; the read may be on a path the run did
not take); one that fails under every provider is "not settled". stderr lists each, and `--stats` counts them. Then it
settles what running can:
a hook whose parameters are all optional is called with nothing providing anything, and its result read (fields,
accessors), since a hook may look its context up only then. One that throws reads a context: the module's exported
contexts are tried around it (with a placeholder value) and the one under which it runs is named (`QueryClientContext`
→ `export context queryClient`, `uses(queryClient)`); a module that exports none gets one context named after it
(`export context router`). A `…Provider` component under which the hook then runs, with no props or placeholder ones,
`provides` it. A hook that never throws keeps its TODO rather than a claim of no need (it may read its context later
than running reaches), and one that throws under every context gets no invented one. On `@solidjs/router` 2.0 this
settles 7 of 8 argument-free hooks; on `@tanstack/solid-query` 6, `useQueryClient` and `QueryClientProvider`. A hook
that throws only for want of a browser (no `window` in Node) is not a context read; `--dom` runs with happy-dom's
globals (`@happy-dom/global-registrator`, installed in the project) so such hooks run as in a page. Drafted over all 98
`@solid-primitives` packages with a Solid 2 release, the drafts pass TY-6 but for three types no draft can spell (a
props type intersected with a tuple, a callable interface), which a person writes.

## Overlays and verification

`rx-declare <module>` drafts reactive markers over installed TypeScript types (overlays are the default).
`export type Box` and `export fn convert(...)` retain generic constraints and all overloads.
`export pure fn read(ref value, ...): ref unknown` also specifies the accessor conversions.
Review the effects and placement. A draft never infers purity from a name.

For input callbacks, the draft preserves an explicit promise alternative
such as `T | Promise<T>` when every callable alternative supports it.
A zero-argument async callback stays callable. The same applies when
a factory returns an async function directly or as a tuple element.
Reading the binding does not invoke the function. Unconstrained `any` or
`T` alone provides no evidence that the host handles promises. The
overlay leaves the exact argument and result types to TypeScript.
For a promise of a private or generic record, the draft keeps a
shallow description of its methods when possible. A method such as
`close: () => void` remains a command after `await`. The projection
stops at a second asynchronous boundary and falls back to an unknown
payload when it cannot describe the record. Review optional, overloaded
and deeply nested methods manually.
Review callback placement and whether the host actually handles rejection.

- `rx-verify --types <file.d.rx>...` checks types and version pins with strict TypeScript and
  bundler resolution. It runs neither libraries nor probes and cannot be combined with `--dom`
  or `--record`. Runtime verification also checks overlays before importing their modules.
- `rx-audit [--json] [--strict] <entry.rx|file.d.rx>...` reads the resolved graph and existing
  verification records. It reports explicit trust separately from the probe result. A program
  error exits 1, as does a locally trusted or unverified row under `--strict`. Usage and read errors
  exit 2. A changed overlay type fingerprint invalidates the recorded evidence.
  A record must match the installed package version seen by every importer.
- Run `rx-tsc --noEmit` for the checks with your project's compiler options and import sites.

Both strict tools report `UNVERIFIED_ROW` for an undeclared `import pure` at the
original import, including in a local dependency. Review `packageTrust` in
`rx-audit --json` for native packages. To accept a package's JS boundary, put
its exact name in the application's `package.json` under `reactivescript.trust`,
an array of package names. The audit labels that decision `accepted`. Each
transitive package needs its own review. This leaves local verification and
declaration, type and stale-package checks in force. See [package trust](../../guide/packages.md#reviewing-javascript-dependencies).

See [Using Solid libraries](../../guide/libraries.md#use-an-existing-typescript-signature) for an example.

## Callback evidence

The compiler reports each callback position separately, including positions
in generic aliases, bounded parameters, nested records and tuples. A probe
for `options.listeners.ready` must cause the library to call that particular
function. Reading a ref accessor without calling the returned callback
leaves the position open. A probe may use ordinary own data properties,
including frozen ones. The verifier preserves method receivers and avoids
reading unrelated getters when wrapping a record.

A wildcard such as `items.*` or a recursive path containing `**` stays
unverified. A single invocation cannot establish delivery at every position.
Run `rx-verify --record` again after updating the compiler or probe runner
when the audit reports stale records. Inferred callback positions participate
in the evidence key alongside the declaration and its local type dependencies.

## Checking JavaScript without executing it

```sh
rx-verify --static src/host.d.rx
rx-audit --static --json src/main.rx
rx-tsc --rx-static --noEmit
```

The first command parses adjacent JavaScript with the TypeScript AST. It reports
verified, unverified or mismatched declarations. A contradiction exits 1. An
unsupported expression stays unverified. This mode cannot be combined with
`--record`, `--types` or `--dom`. Use the separate type check for signature
compatibility.

The audit combines existing runtime records with fresh proofs. Its JSON includes
each row's obligations and a `static` object with risk, status and reason.
`--static --strict` also fails on uncovered or locally trusted rows. `rx-tsc --rx-static`
enables strict checking with the same proofs and reports contradictions as
`DECLARATION_MISMATCH`. Plain `--rx-strict` continues to require runtime records
or explicit trust. Static results never overwrite probe records.

Analysis assumes a successfully loaded local ES module and inputs satisfying
the declared types. It follows named imports, aliases and re-exports through
explicit relative `.js` and `.mjs` paths. A binding proof covers a literal
constant or function export. A purity proof additionally requires a supported
expression or a sequence of simple `const` bindings and early return guards
followed by a final return. It checks every initializer, guard and returned
expression, including unused bindings. Plain object and array literals may
contain checked expressions. Spreads, computed names, methods and accessors
stay outside this subset. A `length` read requires a known primitive string.
Other supported expressions
include numeric arithmetic, strict equality, logical operators, `typeof`,
conditionals, string concatenation and templates over known primitives,
and calls to other proven functions. A read such as `typeof window` can
differ between server and browser. The report names the helper and line
where it found the read.

Some calls of the realm's own functions are also proved. These are
functions whose answer ECMA-262 specifies exactly, with no approximated
result, locale, clock or randomness:

- `Math.abs`, `ceil`, `floor`, `round`, `trunc`, `sign`, `sqrt`, `fround`,
  `clz32`, `imul`, `min` and `max` on numbers.
- `Number.isFinite`, `isInteger`, `isNaN` and `isSafeInteger` on any value.
- `Number.parseFloat` and `parseInt`, and the global `parseFloat` and
  `parseInt`, on strings.
- `Array.isArray` and `Boolean` on any value; `String` and `Number` on
  primitives.
- String methods that neither consult a symbol nor depend on locale
  (`slice`, `trim`, `toUpperCase`, `startsWith`, `indexOf`, …), on a known
  string with primitive arguments.
- `toFixed` and `toString()` on a known number.
- `test` on a regular-expression literal without `g` or `y`.

Such a call is proved only when the arguments have the listed primitive
types. An export such as `export const { floor } = Math` or
`export const width = Number.parseInt` is the intrinsic itself. It is
proved against every way a caller may fill the declared parameters,
including leaving the optional ones out. The proof holds only where the
module neither binds nor writes the namespace name, and it assumes no other
code replaces the realm's intrinsics. `Math.sin`, `atan2`, `pow` and other
functions whose results are implementation-approximated stay unproved, since
the server and the browser may round them differently. Getters, implicit
object coercion, dynamic dispatch, mutable captures, unresolved imports,
recursion and complex statements are outside this proof. Ownership, scheduling,
callback placement and cleanup still need runtime evidence.

For `export const red: typeof import("@scope/colors").paint`, the checker
can follow a named re-export such as `export { paint as red } from "@scope/colors"`.
Both sites must resolve to the same installed ESM entry and binding. The
checker reads the package manifest and source again on every check, even
when the version stays the same. It requires an explicit export target and
declines divergent conditions, wildcard targets, CommonJS and ambiguous
package boundaries. This proves binding identity only. It never runs the
package or infers purity from an installed export.

Runtime records hash local dependencies of hosts, probes and source
factories recursively. Literal relative ESM paths follow Node's file URLs,
including percent escapes, queries and fragments. Imports inside a linked
file resolve beside its real target. Literal relative `require` calls track
files with an explicit path or an implicit `.js`, `.json` or `.node`
extension. Directory imports are outside this check. Bare package imports
contribute the installed package version. Re-record affected rows after a
dependency changes. Computed module names, custom resolution and edits inside
an installed package without a version change are outside this tracking.

## Generated lifecycle probes

For local JS registrations, observers, reactive computations or asynchronous operations, generate a candidate fixture without executing the host. Review the JSON before saving it beside the declaration as `lib.probe.json`. Remove unwanted entries and replace placeholder event names or timer kinds using the host contract.

```sh
rx-verify --generate lib.d.rx
# After reviewing and saving the fixture
NODE_OPTIONS=--conditions=browser rx-verify --generated lib.d.rx
NODE_OPTIONS=--conditions=browser rx-verify --generated --record lib.d.rx
```

For example, a focus listener with a handler named `change` and a repeating timer could use this fixture.

```json
{
  "focusListeners": { "events": [["focus", "change"], ["blur", "change"]], "owner": true },
  "schedule": { "timer": "interval", "owner": false }
}
```

Each event step expects exactly one call to the named handler outside tracking. Prefix a type with `document.` for the target's owner document. Timer kinds are `timeout` and `interval`. The runner supplies 10 for numbers, false for booleans, `"rx-probe"` for strings and undefined for optional non-handler arguments. It checks the returned disposer both before and after delivery. Set `owner` to true to require independent cleanup on Solid root disposal too.

Registrations that return void require owner cleanup. For reactive sources and observers the generated fixture may include these additional recipes.

```json
{
  "listen": { "subscription": "repeat", "initial": false },
  "watch": { "change": "update", "cleanup": null, "initial": false },
  "memo": { "accessor": true },
  "observer": { "observer": "ResizeObserver", "owner": true }
}
```

- A subscription needs a sibling `lib.source.mjs` exporting a factory named after the registration. Each call returns a fresh `{ input, emit, current?, released?, destroy? }`. The verifier calls the host with `input` and a spy. Each synchronous `emit()` triggers a change and returns the expected first callback argument. Use `"once"` for a one-shot subscription. Set `initial` to true and supply `current()` for immediate delivery. Use `released(early)` to inspect resource counts after cancellation and `destroy()` for teardown. The verifier checks delivery before and after release and root disposal.
- Effects and accessors use real Solid signals. The runner checks tracked reads, two successive updates, and silence after owner disposal. An effect's `change` names the handler for the new value. Set `initial` for eager delivery and `cleanup` to the cleanup handler's name when present. Accessor probes require an independent tracked computation.
- Observer probes temporarily install a controlled `ResizeObserver` or `IntersectionObserver`. They register two targets, remove one, verify the delivered entries, then check disconnection. Wrappers exposing only `observe` and `unobserve` require owner cleanup.

Only run reviewed hosts and source factories. The runner imports their code, uses a small synchronous event target double and temporarily replaces global timers during clock probes. These checks cover the selected paths. They do not simulate browser layout, asynchronous queues or arbitrary event payloads. Use a manual probe for richer contracts. A manual probe and a JSON fixture cannot share a declaration. Unselected rows receive no runtime credit. Changes to the fixture, source factory, its imported dependencies or the runner invalidate the record along with ordinary dependency changes.

A `pure` fn declared `instantiates` (09 MO-10a) whose answer holds no cleanup function or promise and which needs no arguments can be selected as `{ "instantiates": true }`. The runner calls it twice under a Solid root and requires that the calls add nothing to the global object and that every timer, interval, animation frame and event listener they start is released when the root is disposed (a one-shot timer that has already fired holds nothing). The same check runs for such rows in a manual probe's host, with the probe's `args`. It covers the call only: methods of the answer are not run, so a row whose answer carries a disposer is not offered.

### Browser probes

Some hosts need a real browser: a `matchMedia` list's `change`, a trusted key press reaching `window`, a canvas, the
page's `<head>`. For these, `rx-verify-browser [--record] lib.d.rx` runs the probes in `lib.browser.mjs` in Chromium.
Playwright is resolved from the project, or from the repository's `compiler/` or `ref/`.

`probes[name]` is `{ exercise(invoke, h), late?, after?, args?, fields?, what? }`. In it:

- `invoke` calls the export with the declaration's callbacks wrapped;
- `h.root(f)` makes an owner;
- `h.host(action, ...)` drives the browser: `colorScheme`, `reducedMotion`, `press`, `down`, `up`, `click`, `hide`,
  `show`;
- `h.settle()` waits for microtasks and two frames.

The runner counts listeners, timers, frames and observers from before any script runs. It decides what passes:

- a `handler` called during its call, or inside a computation, is a mismatch (MO-10g);
- so is anything the exercise left running after its owners are disposed, or a callback delivered during `late`
  events;
- an unreached position stays unverified.

The record is `lib.browser.verified.json`, with its own inputs. Strict mode and `rx-tsc` read it beside the Node
record:

- a current browser mismatch is never hidden;
- a stale browser record counts for nothing. Each consumer must resolve the same installed version of
  every `//@ for` package as the browser probe, even if another version also satisfies the declared range;
- a run that cannot start Chromium records nothing (exit 2).

`test/browser.js` holds the controls.

### Asynchronous probes

`--generate` suggests recipes by declaration shape. Review the actual host policy before opting in. For example, a promise race that must release every input and cancel its alarm can use this fixture.

```json
{
  "timeout": { "async": "timeout" },
  "race": { "async": "race" },
  "waitFor": { "async": "disposable-wait" }
}
```

| Recipe | What the probe checks |
|---|---|
| `timeout`, `race` | Fulfillment and rejection with a controlled clock. For a race, both winning orders, alarm cleanup, disposal of every input and late settlement of the loser. |
| `disposable-wait` | A Solid read resolves when ready, rejects on explicit or owner disposal and stops reacting on every exit. |
| `job` | Cancellation before start, success, rejection, synchronous throw and exactly one release of the running slot. |
| `request` | Signal and progress forwarding, success, failure and a sender that rejects on abort. |
| `ordered-batch` | Out-of-order completion and partial failure preserve input order with undefined for failed entries. |
| `first-event` | The subscription resolves on the first value and releases its listener. |
| `resolve`, `playback` | Promise adoption, rejection propagation and a single call to the supplied media element's play method for playback. |

The runner executes probes sequentially. Each probe controls its inputs and checks settlement after the microtask queue drains at a Node event-loop boundary. A missing settlement becomes a mismatch. These recipes assume no external I/O or additional scheduling turns. Use dedicated integration tests for real transports, arbitrary delays and application-specific stale state.

## Checking a declaration by running it

Version 5 verification records require a callback probe to complete successfully.
A hook or component that calls a callback and then throws during setup cannot
verify that callback. Earlier records are stale. Rerun `rx-verify --record`
with the declaration paths and the environment used by their probes.

`rx-verify <file.d.rx>...` (`bin/verify.js`) imports the JS module beside each declaration and checks the rows running
can check: every declared export exists, a fn is a function, an `error` is an `Error` subclass, and a hook declared
`uses(…)` that takes no arguments throws when called with no provider (otherwise the row claims a need the hook does
not have). `rx-tsc` checks what types can (TY-6); this checks what running can.

A parameter declared as a function (a callback, MO-10g) is wrapped in a spy: the row holds if the library calls it
outside tracking, as a handler, and is a mismatch if it calls it inside a computation.

The same run checks retention (03 O-4a, `keeps`). After the probe's call, its arguments and result are dropped, the
owner is disposed and the runner collects garbage (`--expose-gc`, or V8's flag set at run time). A callback that is
still reachable is kept by the library: the row is a mismatch unless it declares `keeps(cb)`. A row that declares
`keeps(cb)` for a callback the probe saw released is reported as stricter than needed, not as a mismatch: another
input may keep it. Only callbacks the probe passes directly are checked. A callback inside a record argument and a
`ref` accessor are not. This changed the runner, so records made by an earlier runner are stale (`runner changed`):
rerun `rx-verify --record`.

`rx-verify --record lib.d.rx` stores the results in `lib.verified.json`. Each row's hash includes the
local types it names, including types reached through other definitions. If a function returns
`Promise<Panel>`, changing `Panel` expires the function's evidence. Comments and declaration order
do not affect the key. The scanner matches identifiers conservatively, so a shadowed name can
also require a fresh probe. Old records without the new type hashes need to be refreshed only for
affected rows.

`rx-tsc --rx-strict` (or `"reactivescript": { "strict": true }` in the tsconfig) then refuses every row of an imported
declaration not recorded as holding, unless the row says `trusted` (`UNVERIFIED_ROW`, MO-8j). Commit the record beside
the declaration; editing a row invalidates its entry. A generated draft is never accepted this way: every row of a file
under `node_modules/.rx-types/` or whose first line is `//@ generated` (as `rx-declare` writes each draft), and every row
an open `// TODO name: …` line names, is `UNDECIDED_ROW` whatever the record, a static proof or `trusted` say — what a
draft leaves undecided is not a fact a run can check. Decide the rows and delete the header and the TODO lines first.

A component row with `controls(value by change default d)` (MO-11t) claims how the component treats the pair, and is
checked by running it. Its probe gives, per value, two values and how to act on and read the mounted component:

```js
export const probes = {
  Switch: { controls: { checked: { given: true, other: false, act: root => root.querySelector("button").click(), read: root => root.querySelector("button").getAttribute("aria-checked") === "true" } } },
};
```

`rx-verify` mounts it given `checked` with an `onChange` that does not write it back (the act calls `onChange` and the
shown value stays as given), with one that writes it back (it shows what `onChange` got), and given only
`defaultChecked` (it starts from it, ignores a later default, and the act changes it). A row with no probe for a pair
is unverified; a run that disagrees is a mismatch.

What needs the app (a hook's arguments, its providers) comes from a probe, `lib.probe.mjs` beside `lib.d.rx`:

```js
import { createComponent } from "solid-js";
import { QueryClientProvider, makeClient } from "./query.js";
let n = 0;
export const provide = children => createComponent(QueryClientProvider, { client: makeClient(), get children() { return children(); } });
export const probes = {
  useQuery: {
    args: () => [() => ({ queryKey: ["probe", n++], queryFn: async () => ["a"] })],
    fail: () => [() => ({ queryKey: ["probe", n++], queryFn: async () => { throw new Error("probe"); } })],
  },
  useMutation: { args: () => [() => ({ mutationFn: async v => v })], run: m => m.mutate(1) },
};
```

For a host that needs its own stimulus and teardown, use an exercise.

```js
import assert from "node:assert/strict";
export const probes = {
  listen: {
    exercise(invoke) {
      const events = [];
      const target = new EventTarget();
      const stop = invoke(target, event => events.push(event.type));
      try { target.dispatchEvent(new Event("change")); }
      finally { stop(); }
      target.dispatchEvent(new Event("change"));
      assert.deepEqual(events, ["change"]);
    },
  },
};
```

Call the host through `invoke` and await asynchronous work. The verifier
requires a successful call and observes each direct `handler` or `tracked`
callback on a successful call. An assertion failure or a handler running
inside tracking fails verification. Missing observations and outstanding
calls leave the row unverified. An exercise still awaiting work when Node
becomes idle fails verification. There is no deadline while I/O remains
active. This form covers only existence and direct callback placement.
Use the standard probes for other obligations such as result fields.

With it, a `uses(…)` hook with parameters is run with no provider (it, or the probe's `run` on its result, must
throw; `run` is checked under `provide` too, so a broken probe is reported, not counted), and a hook whose result is a
declared record is mounted under `provide` (with `@solidjs/universal`, beneath an errored boundary) and each field
read: a field that holds or fails without `pending`/`fails(…)` is a mismatch, and under `fail`'s arguments a
`fails(C)` field must fail with a `C`. Run it with `node --conditions=browser`, so Solid is its client build. A failure that only says there is no browser
(a missing `window`) is reported as unverified, never as a mismatch; `--dom` runs with happy-dom's globals. On
`@tanstack/solid-query` 6 it found that `isFetching` holds on the first load too: the whole result waits.
A tuple's parts and a `ref` result are read the same way (a `ref` part must be an accessor). A `pure` fn that makes
nothing is called twice with the probe's arguments: answering differently is a mismatch, answering alike is reported
as not contradicted (unverified), since running can show a fn is not pure but never that it is. A component that `provides(c)` is mounted,
with the probe's `props` (`QueryClientProvider: { props: () => ({ client: makeClient() }) }`), around a hook of the
same file that uses only what it provides, which must then run cleanly.

## Reactive editor features

Hover on a source, equation, action or component to see the compiler's
information alongside TypeScript's type. A component lists the contexts it
requires. An imported source explains who may write it. An action describes
where it can be called, and owned values include lifetime guidance.

For a JavaScript import, hover shows where the RX declaration came from,
including the original export name behind a local alias. A generated draft
is marked as such. If the import asserts purity, the hover explains that
RX may repeat the read. Use Go to Definition to inspect the declaration
and `rx-audit` to see the trust decisions across the app.

Go to definition follows renamed re-exports to their `.rx` source or an
installed `.d.rx` declaration. Related locations link the offending use to
its re-exports and declaration, including aliases on multiline imports.
For `onClick={save()}` with an eager action call, Quick Fix offers
`onClick={() => { save() }}`. Each fix targets its own call even when
several handlers share a line. Conditional expressions require a manual choice.

For a lost update on a toggle or counter, Quick Fix can turn
`open := !open` into `open := open => !open`. The parameter supplies the
value at the write. The fix only moves simple expressions over the same
source and literals. Calls and reads of other values need a timing decision.

For a missing named import of three or more characters, Quick Fix looks
for a single public name one spelling edit away. It keeps the local binding
so existing uses keep working. For example, `import { saev as commit }`
becomes `import { save as commit }`. The server recomputes suggestions
after dependency edits and omits ambiguous matches.

The server tracks open `.rx` buffers, package metadata, declaration files,
symlinks and missing resolution candidates. It checks these inputs before
reusing an answer for an unchanged document. A persistent compiler reuses
parses and checks across requests as described in CP-8f. Setting `RXC` to a
binary starts a process per request, so that mode has no compiler cache
between requests.

For compiler integrations, `analyze` with `editor: true` returns the paths
consulted in `inputs` and, on a successful load, the paths parsed and checked
in `stats`. Checked entries also return `symbols` with UTF-16 sites and import
traces, and `fixes` with UTF-16 edit ranges. Apply a fix only for its matching
diagnostic, including source and range. A TS2550 fix for `toSorted` or
`toReversed` copies the whole array expression and leaves the arguments
alone. It requires the TypeScript diagnostic on that array member.
Add `incremental: true` for reuse
within the worker. Omit it to compare with a fresh check. Whole-program
requests use the regular build checker.

## Editors

**VS Code** (and Cursor, VSCodium): the extension in
[`../vscode-rx`](../vscode-rx), which bundles this server and the WebAssembly
build.

Use these examples only in workspaces you trust.

**Neovim** (0.11+), in `init.lua`:

```lua
vim.filetype.add({ extension = { rx = "reactivescript" } })
vim.lsp.config("rx", {
  cmd = { "node", "/path/to/reactivescript/tooling/rx-language-server/bin/server.js", "--stdio" },
  filetypes = { "reactivescript" },
  init_options = { workspaceTrusted = true },
  root_markers = { "tsconfig.json", "package.json" },
})
vim.lsp.enable("rx")
```

Neovim has no `.rx` grammar yet; the server's semantic tokens color names.

**Helix**, in `languages.toml`:

```toml
[language-server.rx]
config = { workspaceTrusted = true }
command = "node"
args = ["/path/to/reactivescript/tooling/rx-language-server/bin/server.js", "--stdio"]

[[language]]
name = "reactivescript"
scope = "source.rx"
file-types = ["rx"]
roots = ["tsconfig.json", "package.json"]
language-servers = ["rx"]
```

**JetBrains IDEs** (WebStorm, IntelliJ): install the
[LSP4IJ](https://plugins.jetbrains.com/plugin/23257-lsp4ij) plugin, add a
language server with the command
`node /path/to/reactivescript/tooling/rx-language-server/bin/server.js --stdio`,
set the initialization options above, map the file name pattern `*.rx` to it, and add the `tooling/vscode-rx`
folder under Settings › Editor › TextMate Bundles for highlighting.

**Zed** needs an extension of its own (a Zed extension declares the language
and starts the server); there isn't one yet.

The `/path/to/reactivescript` paths are a checkout of this repository; with
the npm package, the command is `npx @reactivescript/language-server --stdio`
instead (or `rx-language-server --stdio` once installed).

## Tests

```sh
cargo build --release --manifest-path ../../compiler/Cargo.toml
npm install && node test/run.js      # VERBOSE=1 prints each answer
node test/incremental.js             # cache invalidation, signature origins and safe event edits
node test/tsc.js                     # rx-tsc: a clean program, a type, a parse and a checker error, a .d.rx that disagrees with its types
node test/watch.js                   # rx-tsc --watch: each rebuild's crate and declaration reports appear, clear and count in tsc's line
node test/split.js                   # rx-tsc: G9 split host files checked as JavaScript sees the package, once and under --watch
node test/declare.js                 # rx-declare: each kind of export drafted as its row, the run pass, and the draft passes rx-tsc
node test/evidence.js                # rx-declare's app scope and evidence: each contract shown once beside a negative control, and --run confirming
node test/overlay.js                 # overlays, static verification and trust audits
node test/generate.js                # generated declarations: drafted, found by the crate, kept, redrafted, and in the Vite plugin
node test/package-binding.js         # installed ES module identity and freshness
node test/static.js                  # read-only AST proofs, forwarding, strict integration and dependency changes
node test/lifecycle.js               # generated event and clock probes, disposal and stale records
node test/verify.js                  # rx-verify: uses(…) rows, missing exports, errors, probes, callbacks, --record and strict mode
```

`test/run.js` drives the server over LSP on a copy of `examples/shop` (Solid's
types from `ref/node_modules`, via `ref/scripts/solid-next.sh`): hover, go to
definition across modules, references, completion while typing (in code and in
markup), a parse error, a TypeScript type error and a crate diagnostic, each
placed on the `.rx`. `test/tsc.js` runs `rx-tsc` on the same copy.
