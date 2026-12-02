# 09 — Modules

**Status: OPEN (2026-10-23).** A program is a set of `.rx` modules. This
document says what an import binds, what crosses a module boundary, and what
the checker knows about another module: its signature, never its body (08
CN-4b). The rules are here and nothing else is. How each was reached, what was
measured, what was withdrawn and the implementation notes are in
[`archive/`](archive/README.md); how the tools draft, audit and verify a
declaration is in
[`tooling/rx-language-server/DECLARATIONS.md`](../tooling/rx-language-server/DECLARATIONS.md).

Two notations share the extension `.d.rx`: a *declaration* of a JavaScript
module, written or drafted (MO-8, MO-10 to MO-12), and a *printed signature*
of an `.rx` module (MO-3, MO-9, MO-13). MO-13b lists where they differ. Both
checkers read both. Every rule here is the language's or Solid's; none is a
package's (08 CN-8).

Contents: [1 instantiation](#mo-1--instantiation) ·
[2 value boundary](#mo-2--the-value-boundary) ·
[3 signatures](#mo-3--signatures) · [4 rows](#mo-4--rows-at-the-boundary) ·
[5 cycles](#mo-5--no-cycles) · [6 names](#mo-6--names) ·
[7 contexts](#mo-7--contexts-across-modules) ·
[8 declarations](#mo-8--declaration-files-for-js-modules) ·
[9 signatures read in place](#mo-9--a-signature-read-in-place-of-its-module) ·
[10 Solid libraries](#mo-10--solid-libraries) ·
[11 components and placement](#mo-11--solid-components-and-routers) ·
[12 JS contexts](#mo-12--js-contexts) ·
[13 `.rx` packages](#mo-13--packages-written-in-rx) ·
[14 host declarations](#mo-14--what-a-js-host-renders-a-host-declaration) ·
[diagnostics](#diagnostics-this-document-adds) · [withdrawn](#withdrawn-rules)

---

## MO-1 — Instantiation

- **MO-1a.** `import { a, b as c } from "./x.rx"` binds names that `x.rx`
  exports. The path is relative to the importing file.
- **MO-1b.** Each module is instantiated **once per app**: its top-level
  sources, equations and effects exist once, and every importer reads the
  same ones. Module-level state is app state, not a JS module variable: on
  the server an app is a request (SV-4), so nothing in it outlives or is
  shared beyond its request. Dependencies are instantiated before their
  importers.
- **MO-1c.** A module has no markup at its top level (`TOP_LEVEL_MARKUP`).
  The app's view is the entry module's default component, `export default
  component App() { … }`, mounted by the runtime as Solid's
  `render(() => <App />, el)`. The entry alone is mounted. A default
  component of a module imported for its exports is a component like any
  other, checked where an importer applies it.
- **MO-1d.** A declaration in a nested block may not shadow a name an import
  bound (`SHADOWED_IMPORT`): rename one, `import { filter as keep }`. A
  parameter, a loop's variable or a local may; a name is its binding's by its
  scope. That holds of the language's functions (11 CP-4: `len`, `filter`,
  `log`, …): each is the language's only where nothing binds its name, so
  `import pure { filter } from "./lib.js"` is `lib.js`'s (corrected
  2026-11-24: it was compiled as the language's, and the import dropped). A
  word that begins an expression (`peek e`, `latest e`, `throw e`, `await
  e`) reads as its form wherever it is mentioned: where the module binds the
  word, `latest(x)` is a parse error (`import { latest as newest }`). A
  binding that is not called so is accepted (revised 2026-11-24). S-module-45

## MO-2 — The value boundary

- **MO-2a.** An imported source is read-only in the importing module:
  `x := …` and `guess x := …` through an import are `WRITE_TO_NON_SOURCE`
  (rule MO-2). The exporting module exports actions as its write interface.
- **MO-2b.** `refresh x` and `affects x` of an imported question are allowed:
  they ask, they do not write.
- **MO-2c.** Reading an import is an ordinary read: rows, holds and lanes are
  the same as for a local name.

## MO-3 — Signatures

A module is checked against its imports' **signatures**, never their bodies.
The checker infers a signature for every export.

| export | what an importer sees |
| --- | --- |
| `source x` | a read-only reactive name; its rows (`pending`, `lane`, `fails(…)`); whether it is a question |
| `x = e` | its rows, including `io` when it is bound to an io value |
| `fn f(ref a, b)` | its parameters (value or `ref`, E-9), whether it instantiates (RG-6), its rows, what a promise it returns rejects with (R-f-8), and the contexts a call of it reads above it (RG-7b) |
| `action f` | `io` (R-io-2); it never fails (R-f-6) |
| `error C(…)` | an error class (R-f-1) |
| `component C` | its **summary**, below |

A component's summary is what the static application tree needs from it
(R-f-5, RG-7b), reduced to the component's own boundary:

- **what escapes its root:** the failure classes its own readers, and the
  components it applies, let out, which continue at each place it is applied;
  and the provisions it `use`s that nothing inside it provides;
- **per prop:** the classes discharged on *every* path from the component's
  reads of that prop to its root. A class not in that set comes out at the
  application with that application's argument. For `children`, the same
  holds for provisions. A prop an action reads also records what the action
  catches: an argument with another class is refused at the application
  (R-f-6);
- **what a prop takes (MO-10f):** the fields of a prop that its type says hold
  or fail where they are read, so that a JS result with such fields may be
  given whole. Printed `query: takes(data pending fails(Error))`;
- **what it stores (O-3):** each prop it stores where the stored value outlives
  the component (in a source of its module, or through a provision above it),
  passing it on to a component that does included. A closure passed for one
  is checked at the application against that place. Printed
  `retains(onPick: module, onFocus: ./form.rx#fields)`;
- **where it applies a host (MO-11u):** `hosts(…)`.

The summary is exact for the checks it serves: a class escapes a set of paths
iff it is missing from the intersection of what the paths discharge.

`ref/check.ts --signature file.rx` prints a program's signatures, and that
text is the whole signature: it is read back in place of the module (MO-9).

```rx
export source products: pending fails(Error) = …      // `= …`: a question (ST-5); `:= …` a plain source
export discount: pending fails(Error)
export pure fn qtyOf(id)
export action setCoupon
export component Panel(props: { title; children: catches(Error) }) shape(roots section; children-at section)
export context who: string
export component Badge(props: {}) uses(./ui.rx#who) shape(roots b)
export component Save(props: { v: unrendered action go catches(nothing) })
```

## MO-4 — Rows at the boundary

- **MO-4a.** An `.rx` import's rows are its signature's. `import pure { f }`
  of an `f` that is `io` in the signature, and `fails A | B` on an `.rx`
  import, are `IMPORT_ROW_MISMATCH`: both assert rows at the JS boundary only
  (R-io-4, R-f-8, CN-5).
- **MO-4b.** Without `pure`, an `.rx` import is not `io` unless its signature
  says so: a pure `fn` from another module is callable in reactive scope.

## MO-5 — No cycles

- **MO-5.** Modules that import each other in a cycle are `MODULE_CYCLE`.
  Signatures are computed dependencies first; a cycle has no first.

## MO-6 — Names

- **MO-6a.** Importing a name a module does not export is `NOT_EXPORTED`; an
  `.rx` path that does not resolve is `MODULE_NOT_FOUND`.
- **MO-6b (Lexical across modules).** An imported component, `fn` or action
  resolves names where it was declared, never where it is applied (RG-7a). A
  binding carries its declaring region, and a component's region is owned at
  the application but resolves names from the declaration.
- **MO-6c.** An export is a declaration at the top level of a module. `export
  type T` is importable and binds no value: types are text to the checker
  (07 §2).

- **MO-6d (A namespace; proposed 2026-11-26, proposals/30).** `import * as
  Select from "./select.rx"` names the module. The name is the first part
  of a tag, `<Select.Item>`, and of a type in a type's text, `Select.Opt`,
  `Select.RootProps<Row>`: each is the module's export of that name,
  imported as a named import would be (an export that is missing is
  `NOT_EXPORTED`, one that is no component is `UNKNOWN_COMPONENT` as a
  tag). It is no value: `Select` alone, `Select.Item` in an expression and
  `<Select>` are refused (`UNBOUND`, `UNKNOWN_COMPONENT`). It begins with
  a capital, as what it applies does. A module is read so by every
  runner: the members it names are its imports, and nothing is made for
  the namespace. The same of a JavaScript module with a declaration file
  (`import * as Kit from "./kit.js"`, `<Kit.Dialog.Root>` for MO-11q's
  members). This is how a kit's parts are written: a module of exported
  components, applied as `<Select.Root>`, `<Select.Item>`; JavaScript
  imports the same module the same way. S-module-47.
  *A namespace of values (2026-12-01, the sixth review's a01) — decided:
  kept out.* `import * as v from "valibot"; v.object(…)` is idiomatic for
  some libraries and was refused with a message that asked for a capital,
  after which `V.object(…)` is `UNBOUND`. A namespace stays a name for
  components and types: `import pure` is said name by name, and a
  namespace would make it the whole module's or none. The message now
  lists what to write, from the members the module uses: "…import what
  this module calls by name, and call it so, `import { pipe, object,
  string, … } from "valibot"` (`import pure { … }` for what only
  computes)". A member the module declares too (2026-12-02, the cold
  start's U1: `source email` beside `v.email(…)`) is printed under the
  namespace's prefix, `email as vEmail`, and called so, so the import
  pastes.
- **MO-6e (A re-export; 2026-11-26).** `export { Root, Item as SelectItem }
  from "./root.rx"` makes another module's names this module's exports too,
  so a kit in several modules is one entry (`import * as Select from
  "./select/index.rx"`). A re-exported name *is* the declaring module's: the
  loaders resolve an import of it to that module, through any chain of
  re-exports, as a namespace import is its members' named imports (MO-6d) —
  so a context keeps its identity (provided through one name, read through
  another, it is one context), and no checker or runner sees the entry
  module in between. Its names are imports of the re-exporting module too.
  Only an `.rx` module is re-exported (a JavaScript module's names are
  declared by its declaration file and imported); a name re-exported twice
  under one alias is `DUPLICATE_DECLARATION`, as two imports of one name are
  (2026-11-26: the second was taken in silence); a cycle of re-exports is
  `MODULE_CYCLE`. *Used here and given on (2026-11-27):* `import { A } from
  "./a.rx"` beside `export { A } from "./a.rx"` is one binding — both name
  one export of one module under one name (it was `DUPLICATE_DECLARATION`,
  whose message told the author to rename what is the same thing). Under
  two names, or from two modules, it is still a duplicate, and the message
  says which. S-module-50.
- **MO-6f (A package's entry that re-exports; 2026-11-26).** A module's
  printed signature (MO-3) says where each name it re-exports is declared,
  `export { ThemeProvider as Root, theme } from "../theme.rx"`, by the path
  the module wrote (`rx-lib` ships every module an entry reaches, at that
  path, so the declaring module's `.d.rx` is beside it). An importer of a
  module known by its signature — a package's entry (MO-13a), or a module
  with no body (MO-9) — is sent, name by name, to the module that declares
  it, through any chain, and checked as an import from there: a context
  keeps its identity across a package's entries as across a program's
  modules. Its code still reaches the name through the module it imported
  (the bundler resolves that one by the package's `exports` and the side's
  condition): each compiled module hands on what it re-exports, under the
  name it re-exports it by, from the instance of the declaring module the
  app already has (MO-13c, once per app); `x.js` exports each such value and
  `x.d.ts` and the projection re-export each (TypeScript's `export … from`),
  a context and a type as `.rx`'s (MO-13f). A re-export whose declaring
  signature is not beside it is `MODULE_NOT_FOUND`; a chain that comes back
  is `MODULE_CYCLE`. bench `rx-package` (a kit entry: an `.rx` app against
  the shipped `.d.rx` and the source alike, served and hydrated; a `.tsx`
  app in the browser and on the server; its types).
- **MO-6g (A broken module's stand-in; 2026-11-29).** An import that
  cannot give its names — its module is not there, does not parse, the
  specifier is `""` — and an imported name the module (or a JS module's
  declaration) does not export bind a **stand-in**: a binding of unknown
  type that every use accepts as what the use asks of it — a component of
  any props and children that holds no context (`<Thing>`, and a member of
  it, `<Thing.Part>`), a value that is not io, a `fn` or an action callable
  anywhere, with no rows. No use of it is refused (`UNKNOWN_COMPONENT`,
  `IO_IN_REACTIVE`, `CONTEXT_NOT_FOUND` and the rest are not asked of it),
  and the projection declares it `declare const Thing: any;` in place of the
  import (an import left with no name is not written), so TypeScript says
  nothing at the import or the uses. The importer is told **at most one
  thing per import declaration**, at the import:
  - `NOT_EXPORTED`, once for the declaration, naming every name it lacks
    (`./lib.rx does not export Thing, fmt`; it was once a name, then
    `UNKNOWN_COMPONENT` at each `<Thing>`, ref/mutants F6);
  - `MODULE_NOT_FOUND` for a file that is not there (then each `<Thing>` was
    `UNKNOWN_COMPONENT`), and for `""`, which names no module (it was read as
    a package without a declaration: each `<Thing>` `UNKNOWN_COMPONENT`, each
    `fmt(…)` in markup `IO_IN_REACTIVE` — 32 diagnostics for one module of
    `examples/`, ref/mutants F5);
  - nothing for a module that does not parse or does not check: its own
    error is printed where it is, and the command line, the builds and
    `ref/` do not check its importers (11 CP-8f). The editor and rx-tsc, which
    load each module recovering (CP-8e), check the importer: a module the
    editor's parse noted an error in gives its importers no signature, so
    every name of it stands in, and nothing is said there — never
    `NOT_EXPORTED` of a name the module declares, never `TS2614`. *Taken
    (2026-11-29):* the pointer line the proposal allowed (`./lib.rx does not
    parse (lib.rx:3)`) is not written: the root is in the problems list
    beside it, and a line that repeats it is a second diagnostic of one
    mistake.

  An `import` written inside a block (a component's body, a `fn`'s) is a
  parse error at it: an import is the module's (MO-1); it was read as a
  declaration no loader resolves and refused at each use (ref/mutants F6).
  The editor and rx-tsc drop TypeScript's `TS2304`/`TS2552` ("cannot find
  name") on a line where the crate says `UNBOUND`: one mistake, one
  diagnostic. A build that stops at a module that does not parse reports
  what `rxc check` reports — each broken module's parse error, then the
  checker's diagnostics of the modules that import none of them — on `rxc
  app`, the Node-API build the Vite front end calls (`app.rs`
  `check_past_broken`, which `rxc check` calls too) and `ref/`
  (`loadModulesPastBroken`, which `bench/ref-check.ts` calls where the
  module that does not parse is not the entry): a sibling's own error was not
  reported with the first.

  *Beneath a component that is not known (2026-11-29, ref/mutants M1, M2).*
  What a stand-in component — or a tag bound to no component, which is
  `UNKNOWN_COMPONENT` once — provides, catches and renders is not known, so
  nothing beneath it is said to escape it: its children are checked in a
  region that discharges every failure and provides every context (they
  were `CONTEXT_NOT_FOUND` at each part of a `<Dialog>` whose import an edit
  had broken, M2); a component given to a stand-in fn (`createRoute({
  component: Home })` with `createRoute` from `""`) is checked under a root
  of that kind, not MO-11s's cautious one (M1: `UNHANDLED_FAILURE`,
  `CONTEXT_NOT_FOUND` at each page); and a component whose view applies one
  that is not known may render its own children through it (`<Outlet />`
  from `""`), so the host view's nesting is not `NESTED_NOT_RENDERED` (M1).
  The children are still checked — a read, a write, an `UNBOUND` beneath it
  is reported as anywhere — only what the unknown component would have
  supplied is not asked. A JS import used as a component with no
  declaration (`UNKNOWN_COMPONENT`, which says where its declaration goes)
  is not such a component: the program means it, and its children are
  checked as under a component that provides nothing — what the draft
  declaration `rx-declare` writes for it says too, so the draft refuses
  nothing the bare import is accepted for (MO-8l; `bench/generated.mjs`
  found 12 uses of `query-forward`, `query-mutation` and
  `cover-wardic-gestures` that the first cut, which made it opaque too,
  refused only with the draft). `ref/mutants/findings.json` M1, M2 (both checkers;
  each fails on the checkers before this paragraph); `ref/mutants`'s list
  of failures is empty. *Not covered:* a stand-in's type is `any` to the
  checker as to TypeScript, so what the importer does with it is checked
  again only once the module gives the name. `ref/broken/` holds it on every
  surface (eight cases × seven: `rxc check`, `--json`, `rxc app`, the Vite
  front end, `ref/`'s checker, the language server, rx-tsc): 56 of 56 pass,
  and its list of failures is empty (it was 32); `ref/mutants/findings.json`
  holds F5 and F6's single-module shapes for both checkers.

  *What it takes, in both implementations.* The binding:
  `compiler/src/check.rs` (the `Decl::Import` arm: `NOT_EXPORTED` binds
  `Sym::new(SymKind::Import, …)`, the JavaScript import kind; and a
  `resolved` module with no signature binds the same) and `ref/src/check.ts`
  (`importRx`: `this.bind(env, alias, base)` after `NOT_EXPORTED` and for
  `!sig`) bind a stand-in kind instead, which the component, call and
  write rules skip (`unknown_js_component`/`unknownJsComponent`'s callers,
  the io rule). `""`: `compiler/src/modules.rs` and `ref/src/modules.ts`
  refuse it as `MODULE_NOT_FOUND` where an import is resolved, before it is
  taken for a package. The editor's import line: `compiler/src/serve.rs`
  (`analyze`) reports the pointer for an import whose module is in
  `set.parse_errors` (or whose checker diagnostics are not empty) and drops
  `NOT_EXPORTED` from such a module; `compiler/src/project.rs` projects a
  stand-in import as `any` (no `TS2614`, `TS2307`, `TS2724`); TypeScript's
  error beside the crate's at one place is the language server's and
  rx-tsc's to drop (`tooling/rx-language-server/src/index.js`, `bin/tsc.js`).
  The builds: `compiler/src/app.rs` (`app_dev`) loads recovering and reports
  as `rxc check` does before it refuses; `ref/src/modules.ts`'s loader
  gains CP-8f's recovering load (the reference stops at the first module it
  cannot load). Parity: `ref/crate.ts` compares the new binding through the
  programs it already runs; the pointer, if it is a new code, is a row of
  this document's table and of 99. Not done here: this note is the
  proposal, and `ref/broken/expected-failures.json` the state it starts
  from.

## MO-7 — Contexts across modules

- **MO-7.** A context is a declaration (RG-7a), so it crosses modules like any
  export: `export context who: string` in `ui.rx`, `import { who } from
  "./ui.rx"` and `provide who = …` in the module that renders `Badge`. Two
  modules that each declare `accent` declare two contexts, and a provision of
  one is not a provision of the other. A summary names the contexts it needs
  by declaration (`uses(ui.rx#who)`), checked above each place the component
  is applied. An exported context's type is its contract on both sides
  (RG-7e): a provider and a reader agree through the declaration.

## MO-8 — Declaration files for JS modules

- **MO-8a (The file and the row).** A JS module may have a declaration file
  beside it: for `./api`, `./api.js` or `./api.ts`, the file `./api.d.rx`.
  For `./x.mjs`, `.cjs`, `.jsx`, `.tsx`, `.mts`, `.cts`, the file's whole name
  first, `x.cjs.d.rx`, then `x.d.rx`; the first that exists is the
  declaration. It declares each export in rows, once, in the notation of an
  `.rx` signature:

  ```rx
  export pure fn fetchUser(id: number) rejects(NotFound | Offline)   // safe to call from reactive scope (R-io-4); its promise rejects with these (R-f-8)
  export fn saveUser(id: number, name: string) rejects(Offline)     // io: dirty is the default
  export error NotFound                                             // a JS class that is an error class (R-f-1)
  export type User = { id: number; name: string }
  ```

  `pure` is the only row word that lowers taint. `rejects(…)` absent is
  `Error`. An `error` row may list fields, which are sent to the client
  (SV-5a); its identity is its declaration. A file that begins `//@
  signature` is not a JS module's declaration (MO-13a).
- **MO-8b (The file is the row).** With a declaration, an import that names an
  undeclared export is `NOT_EXPORTED` (not of a draft, MO-8l; a project's
  declaration of a package is read with the one below it, MO-8y); `pure` on the import must agree
  (`IMPORT_ROW_MISMATCH` for an io export); `fails` on the import is refused.
  Without one, a JS import is what R-io-4 and R-f-8 say: io unless `pure`,
  `fails(Error)` unless narrowed at the import. An export has **one row**: a
  second row of a name is a parse error, for a method's row (MO-8t) too. A
  row is an assertion, unchecked against the JS as `pure` is (CN-5), save
  where TypeScript (13 TY-6) or running (MO-8j) holds it.
- **MO-8c (The import stays).** A JS import, relative or a package's, stays an
  ES import in the compiled module, for the bundler to resolve. The one
  exception is `./api`, the app's injected API (`createApp({ api })`, CP-4):
  that spelling alone (`./api.js`, `../api` and `./lib/api` are files), and
  whether or not a file `./api.js` is beside the module (CP-4c).
- **MO-8d (Type parameters).** A declared fn, type or component may have
  TypeScript type parameters (`export pure fn defineRoute<const S extends
  string>(…)`, `component Picker<Option>(props: { … })`, `component
  Kit.Row<T>(…)`). They are TypeScript's text: the checker reads none of it.
  It reads the shape around types: `ref`, a function type and its word, `()
  => void`, `Promise<…>`, `View`, `Component`, a record's fields.
- **MO-8e (Optional parameters).** `ms?: number` on a declared fn: a call may
  leave a trailing argument out.
- **MO-8f (Pinned to a version).** `//@ for @tanstack/solid-query ^6.0.0` on a
  line of its own is a comment to the checker; `rx-tsc` refuses the
  declaration when the installed package, as each importer resolves it, is
  outside the range (`DECLARATION_VERSION`). Ranges: an exact version, `^`,
  `~`, `>=`, `>`, `<=`, `<`, joined by `||`.
- **MO-8g (Values).** `export const pageSearch: Schema` declares a value the
  module exports: imported, it is read as any import is, never io, and
  projected as `export declare const`.
- **MO-8h (Rest parameters).** `export pure fn pipe(...items: any[]): any`: a
  call passes any number of arguments after the fixed ones.
- **MO-8i (Where a word goes).** Every word sits by one rule, and the words are
  `.rx`'s own wherever `.rx` has the concept:

  | what the word describes | where it goes | words |
  | --- | --- | --- |
  | the kind of fn | before `fn` | `pure`, `server`, `client` (12 SF-5) |
  | a parameter | before its name, as in `.rx` | `ref`, `...` (rest); `draft` on one the fn changes in place, and on a callback's parameter (MO-10i) |
  | a value read | before its type | `ref` (an accessor), with `pending` and `fails(E)` before it where the accessor waits or fails (MO-10l); `catches(E)` on a prop; `handler` on a function type, and `pure` on a component prop's (MO-10g) |
  | what calling it, or rendering it, does | after the signature | `rejects(E)`, `instantiates`, `uses(c)`, `provides(c)`, `nests(children in component)`, `renders(H)` (MO-11u), `shape(…)`, a component's `fails(E)` |
  | a pin | a comment line | `//@ for <package> <range>` |
  | words added to the row below (MO-8y) | a row that begins `extend`, in a project's declaration of a package | every word above but a side, `shape(…)`, and a word of a tuple's item, of a whole result or of a result's function part |

  `rejects(E)` is what a returned promise rejects with, `fails(E)` what a
  render throws. A word is one only where it stands before a type or in the
  row's tail: inside a string literal (`"ref label"`) it is the type's text.
  A member component is named as written (`Dialog.Trigger`, MO-11q), a method
  by one step (MO-8t). A row written with a word of *Withdrawn rules* is
  refused by name, with what says it now.
- **MO-8j (Strict declarations).** A project may ask that each row be shown
  rather than trusted: `rx-tsc --rx-strict`, or `"reactivescript": { "strict":
  true }` in the tsconfig (its own, else that of the nearest one it extends).
  Every `fn`, `component`, `error` and `const` row of a declaration the
  program imports, and of a host declaration it is under (MO-14e), must then
  be recorded by `rx-verify --record` in `<name>.verified.json`; otherwise it
  is `UNVERIFIED_ROW` (13 TY-7).
  - *A row makes claims*, each under a name of its own, as the crate's parser
    lists them (`rxc serve`'s `rows`): `exists`; `pure`; `uses:c` and
    `provides:c` for each context named; `rejects`; `fields`; `fails`;
    `callbacks:<position>` for each function-typed parameter, record field or
    prop (one with no `handler` claims nothing of the library, and is not
    applicable); `draft`; `placement`; `through:<component>` for a host's import.
  - *A result is about one claim*, by that name, and is `held`, `read` (`pure`
    alone), `mismatch`,
    `unverified` or not applicable. What is printed about no claim is no
    result and is never recorded. A claim no check answered is `unverified`.
  - *A row is verified* when every claim of it but `exists` is held, read or not
    applicable, `exists` is held, and none is a mismatch. The record is
    keyed by a hash of the row's text (every line it spans, comments left
    out, whitespace collapsed outside string literals) and carries the
    version of the checks and the inputs of the run (the library's version or
    the module's text, the probe); an edited row, or a record of other checks
    or inputs, no longer counts.
  - *Evidence is the claim's own.* `uses:c` needs a failure with no provider,
    a clean run under providers of every context named and, where several are
    named, a failure again with `c`'s alone taken away. `pure`, which running
    can refute and not establish, is never held: it is `read` where the fn's
    own code only computes and no run refutes it. The word is an assertion
    (CN-5) of the fn's own code; what a getter, a proxy or a callback among
    its arguments does is the caller's. A callback is a function where the
    row shows one that answers something (MO-10g: a parameter, a field of a
    record parameter, a rest parameter's item): the caller is told what it
    gives. A function the fn *finds* in what it is given (`x.items.forEach(g
    => g())`) and runs, and one that answers nothing, is run by the fn, and
    `pure` is not read off such code (2026-11-25). `rejects` is run under failing arguments. A `ref` part answers
    alike when read twice, and one that is `pending` is seen to wait. `provides:c`
    holds for what is made under the component later, too. What a run holds is
    run again over the module changed so that the claim is false, and must not
    hold there.
- **MO-8k (Where a package's declaration is found).** The first of these that
  exists — and, where it is the project's, read over the next that does
  (MO-8y):
  1. the project's, `rx-types/<spec>.d.rx` in the importer's directory or one
     above it, up to the project's folder (a subpath is a folder): the nearest
     one whose `package.json` has a name, as SV-5a finds it (revised
     2026-11-24: it was any folder above);
  2. the package's own, beside the file the import resolves to (MO-10c); for a
     package written in `.rx`, a printed signature (MO-13);
  3. a shared one, `node_modules/@rx-types/<scope>__<name>/index.d.rx` (a
     subpath: `<subpath>.d.rx`);
  4. a generated one, `node_modules/.rx-types/<spec>.d.rx` (MO-8l).

  Solid's own is shared (`@rx-types/solid-js`). In `rx-tsc`, a package with no
  TypeScript types is typed by the declaration (TY-4b), and a project
  declaration is checked against the package's types where it has them
  (TY-6). With none of the four the import is what R-io-4 and R-f-8 say, and
  a component from it is `UNKNOWN_COMPONENT`.
  *Types a package's `exports` does not reach (2026-12-03, re-check 8's
  tinykeys).* A package whose `exports` map has no `types` condition is typed
  by none of its own declarations under `bundler` or `node16` resolution, its
  `types` field included (TypeScript's TS7016): to `rx-tsc` it is a package
  with no types, typed by the declaration the four places give, and
  `rx-declare` drafts it from the file its `types` field names — the
  package's own declaration of the same code, found where its `package.json`
  says (the draft's head says so). The rule is TypeScript's resolution, not a
  package's: until then the draft said "the package ships none", and a row
  written by hand was not read by TypeScript either (`paths` in the
  tsconfig was the way through).
- **MO-8l (Generated declarations).** A package with no declaration in the
  first three places gets one drafted by the tooling before the program is
  read, with a first line `//@ generated <package>@<version> …`, under
  `node_modules/.rx-types/` only. It says no more than types show and code
  proves: every other fn is io, every other callback pure, every component
  given away cautiously placed (MO-11s). It is read as any declaration, but a
  word it does not have is not known, so **a program accepted with no
  declaration is accepted with it**, save where a word it holds shows a
  mistake:
  - what the import says stands (R-io-4, R-f-8, SF-5), in place of MO-8b's
    mismatch: `pure`, for its methods too; `fails …`, over a `rejects(…)`; a
    side. A name it has no row for is an undeclared import, not
    `NOT_EXPORTED`. `DISPOSER_DROPPED`, read off a type alone, is not asked.
  - `instantiates` or `uses(c)`, written, stands against `pure`: the call has
    no owner in a handler, an action, an effect's block or a server fn
    (`INSTANTIATION_NOT_BOUND`). A `ref` or a `Component` alone is a type's,
    and refuses no call there. *Since 2026-12-02 (round D1, from round D2's
    e02):* `import pure` over a row the draft wrote `instantiates` is
    `IMPORT_ROW_MISMATCH` — that word is read from the code (MO-8v: the call
    makes what lives with the component), so `pure` there is a word the code
    shows false, the mistake this rule lets a draft refuse; the message prints
    the import without `pure`.
    In reactive scope an import that says `pure` is called anywhere, as
    undeclared, unless its row has a `ref`, a draft or a component for its
    call to be bound to. In a `ref` attribute (`ref={tap(…)}`) the call is
    owned, and is not refused.
  - a `draft` parameter stands (MO-10i), and so do a type's row, which is no
    value, and a component's, which is applied.

  A draft is written below a project's declaration of the same package
  too, which is read over it (MO-8y): the rows that file leaves out are the
  draft's.
  The benchmark holds it (bench/generated.mjs). Under
  strict declarations no generated row is verified. `RX_GENERATE=0`, or
  `rx({ generate: false })`, turns it off. A draft is per installed copy.
  *Every export has a row or a reason (2026-12-05, re-check 10's R10-5 and C; draft format 24).* Two drafts left out
  what an app imports first, and said nothing: solid-i18next's `useTranslation` and dayjs's default. The general causes,
  in rx-declare: (1) a type written with a small letter (i18next's `i18n`) was taken for a primitive's text and written
  bare, so TypeScript refused the row ("Cannot find name 'i18n'") and it became a comment — a name is named by its
  module whatever its first letter (a word before `:` or `(` is a field's, a label's or a method's); (2) a module that is
  `export =` of a value (a CommonJS function and its namespace) had no `default` row, though that value is what a default
  import gives — it is drafted as the export named `default`, its members as its methods (`default.extend`). And what a
  draft does not row it now says, by name: a context (an `.rx` module neither imports nor provides a library's, MO-12a),
  a name the types declare and no build of the code exports, a namespace of types, a class whose constructors are
  `private` or `protected` (CodeMirror's `EditorState`, made by its static `create`). `bench/drafts-complete.mjs` holds
  it over every package the benchmark installs — the drafts its run writes, and a draft for each package no program
  imports (the language's own runtime and the build tools set apart, with that reason; a package exported by subpath
  alone drafted subpath by subpath): every export of the module's types (TypeScript's list, read apart from the drafter)
  is a row or a comment that names it; a row the draft wrote and TypeScript refused counts as neither. 7,020 exports of
  180 modules: 93 with neither at 9330f456, 66 now — all in two packages no program of the benchmark imports (62 command
  names of @tiptap/core that tsrs lists among the module's exports and does not resolve on it; 4 graphql functions whose
  result has a function field that may be absent), recorded (`bench/drafts-complete.json`, a ratchet). Over re-check
  10's packages (`--install r10/extra`), 4 → 1 (`@types/pell`'s `init`).
- **MO-8m**, **MO-8o (A row's types are the library's).** A row's types are
  TypeScript's text, named where the library declares them; what the checker
  reads is MO-8d's shape.
  - A declared component's props may be **a type** in place of a record, or a
    type `&` a record that closes the props: `component Toggle(props:
    ToggleOptions & { onPressedChange?: handler (pressed: boolean) => void
    })`. The checker reads none of the type. Each field of the record is read
    as a record's field always is (MO-11a); a prop the record does not list is
    passed as any undeclared prop is (MO-11b).
  - *The record is held to the type* (13 TY-6f): each field names a prop the
    type has, and its type is one the library's type for that prop takes, the
    same or narrower. Otherwise `DECLARATION_MISMATCH`, on the row.
  - *What a row spells out (2026-11-28).* TypeScript types a program with
    the library's own declaration (13 TY-4b) and only holds a row against it
    (TY-6); the checker reads the row's text and nothing through a name. So
    a drafted row spells out what the checker reads (MO-8d's shape, a
    result's parts, a callback's function type, a prop's kind, a primitive
    at the end of a path) and names the library's types everywhere else.
    A parameter whose type is a function type generic in itself is its
    name (`schedule: ScheduleCallback`): taken apart it is another type,
    and the checker reads a parameter's function type only marked
    `handler`. A result's type that the module itself names (`FilePicker`)
    is written by its parts, as any named type is, where the types alone
    show a part the checker reads — an accessor the library names one
    (Solid's `Accessor`), a function that answers nothing or a promise —
    and by its name otherwise: a part only shaped as an accessor is no such
    evidence (2026-11-28). Types are read from the library's declaration, not its
    source: a declaration `tsc` emitted is the source's types (the census,
    `bench/any-census.txt`: every `any` left is written the same in the
    source at the release's tag, where it was looked for).
- **MO-8x (An alias of the file is followed) (2026-11-28).** An `export type
  N<P = D> = body` of a declaration file is a shorter spelling of its body.
  Both checkers read every row with each reference to one of the file's own
  aliases written out in its place — its type arguments put in for its
  parameters, a missing one by its default — before anything reads the row:
  prop kinds, record fields, function types and the words before them,
  result parts, `View`, `Component`, `ref`, primitives, lists, disposers. A
  row that names an alias is read as the row that writes it out, and says
  the same in every verdict.
  - *Written in its place* means as TypeScript reads it: in parentheses only
    where it would otherwise bind to what is around it (a function type in a
    union, a union before `[]`). Alone in its place — a field's, a
    parameter's, a type argument's, after a word — a union among a union's
    members, an intersection among an intersection's, it is written as it is.
  - *A name in scope is no alias (2026-11-28).* A type parameter the row
    declares (`fn g<T>(x: T): T`, `component Select<Option>(…)`), and a name
    the type text binds itself — a generic function type's or a method's
    `<T>(…)`, `infer U`, a mapped type's `[K in …]` — is that parameter,
    not the file's alias of the same name, as TypeScript reads it; and an
    alias's body that binds its own `<T>` (`type Id<T> = <T>(x: T) => T`)
    keeps it where the alias's parameter `T` is put in. A name bound
    anywhere in a text is left as it is everywhere in that text (a reading
    a little wider than TypeScript's scopes, never narrower). It was the
    alias written in its place — `run<S>(cb: S)` beside `type S = (x:
    number) => void` read `cb` as a callback, `g<T>(x: T)` beside `type T =
    { a: string }` read `x` as that record (the review of 25a35680, c1, c3,
    c11; `compiler/test/aliases.mjs`).
  - *A record's members are TypeScript's (2026-11-28).* In a row's type, an
    alias's body or a props type alike, `,` and `;` end a member, and so
    does a line break, unless the line ends, or the next begins, with a
    token that goes on with the type (`string |` / `| number`, `=>`, a
    conditional's `?` and `:`, `extends`, an opening bracket); a comment is
    no part of a member. Every reader of a record's fields — its parts, its
    callbacks, its draft parts, the `rows` facts, the projection — splits it
    so (`members`, in both). The crate's `rows` read a record written one
    field to a line as one field (`a: string\n  b: …`) and dropped the
    callback obligation of `b` (the review of 25a35680, c6, c9).
  - *An alias of an alias* is followed to the end. *A recursive alias* (a route
    tree, `RouteDefinition = { …; children?: RouteDefinition[] }`) is written
    out once: where it names itself inside a record, a list, a tuple, a
    function, a type argument or a conditional type's branch — what
    TypeScript defers — that reference stays its name, read as any name is.
    A cycle with nothing between (`A = B | string`, `B = A`, or an alias's
    own type argument, `Loop = Box<Loop>`) has no end written out, and is an
    error at the alias's row, as are a reference with more type arguments
    than the alias has parameters, or one without a default left out, and an
    alias declared twice. Each alias is checked whole when the file is read,
    whether a row names it or not; one that grows past 1 MB written out is
    refused, not followed.
  - *A word is a row's.* `handler`, `draft`, `ref`, `io`, `pending`,
    `fails(…)`, `catches(…)` say how the checker reads a place of a row, and
    an alias's body holds none: an alias that writes one is refused.
    `fails(…)` and `catches(…)` are words only as a row reads them, before
    a type (`fails(NotFound) string`): a method of that name, `{ fails():
    number }`, is a method (2026-11-28: it was refused, the review of
    25a35680, c10). The word
    is written where a row names the alias, `onOpenChange?: handler Change`,
    and applies there exactly as before the written-out text (the row is read
    written out first). A record whose field carries a word keeps that field
    in the row, `{ onDone: handler Done; label: string }`.
  - *Local to the file.* An alias is followed in the file that declares it
    and nowhere else: a row that names another module's type
    (`import("lib").Props`, a type another `.d.rx` declares) is read as a
    name, as before. A `.d.rx` is read alone — the declaration of one module,
    found and pinned on its own (MO-8f, MO-8k) — and a row that changed
    meaning when another file changed, or with which copy of a package npm
    hoisted, would not be. (An `extend` row of a project's declaration is
    the one row that is about another file's, and says so: MO-8y.) An `.rx` program may still import an exported
    alias as a type: TypeScript's, which reads it as it reads any type.
    `interface` is no alias, and is read as a name.
  - *TypeScript* (13 TY-6) holds the rows as the checker reads them —
    written out — beside the aliases themselves: the same types, so a row
    held before is held after, and the boundary check is unchanged.
  - *Counting.* An alias spells the same text shorter, so no count of what a
    row holds may change by it: the benchmark and the census count a draft
    written out (`any`s, parts said by place, words written by hand) and
    report the draft as written beside it. Nothing is hidden in an alias's
    body.
  - *rx-declare* writes a type a draft writes again and again once, as an
    alias at the end of the draft, and names it where it stood: the same
    text after a `:` in several places, or the same text but for one type
    after a `:` inside it (`render?: (props: Record<string, any>, state: {
    open: boolean }) => View` in every part of a UI kit is `RenderProp<{
    open: boolean }>`). It is named as the library names the type where
    TypeScript printed it from an alias of the library's, else by the field
    it is written for. A text that holds a word, or names a row's own type
    parameter, is not factored. The draft keeps an alias only where the crate
    reads every row of it exactly as it reads the draft written out (the
    rows' facts and the type at each place) and TypeScript holds it as it
    held the other; otherwise the draft is written out. `--no-aliases`
    writes it out.
- **MO-8y (A project's declaration is read over the one below it) (2026-11-29).**
  A project's declaration of a package (`rx-types/<spec>.d.rx`, MO-8k's first
  place) is read **over** the declaration below it — the package's own, a
  shared one, a generated draft, the first of MO-8k's places 2 to 4 found
  from the folder that holds `rx-types/` — row by row:

  ```rx
  //@ for @tanstack/solid-query ^6.0.0-rc.6
  extend component QueryClientProvider provides(queryClient)
  extend fn useQuery: { data: pending fails(Error) } uses(queryClient)
  extend fn useQueryClient uses(queryClient)
  ```

  - *An `export` row is the export's row, whole*, as it always was: it
    replaces the row below, types and words.
  - *An `extend` row adds words to the row below and restates nothing of it.*
    It names the export and what it says of it: `pure` before `fn`; a
    parameter by its name with its word (`ref options`, `draft list`,
    `done: handler`) or with the fields of its record that take `handler`
    (`options: { onSuccess: handler }`) — a rest parameter by its name with
    or without its `...` (`(...args: handler)` is `(args: handler)`: the
    row's own spelling, which a person copies, was PARSE until 2026-12-04,
    re-check 9's R9-2); the fields of the result's record
    that wait or fail where they are read (`: { data: pending fails(Error) }`,
    MO-10m) and its functions that do something (`: { mutate: io }`, MO-10b);
    and a row's tail words (`rejects(E)`, `instantiates`, `uses(c)`,
    `provides(c)`, `nests(children in component)`, `renders(H)`). Of a
    component: its props' words (`(props: { onChange: handler; format: pure;
    children: catches(E) })`) and `uses(c)`, `provides(c)`, `fails(E)`. No
    type is written in one: the row's types stay the row's below, so nothing
    is copied, nothing goes stale when the package is upgraded, and
    TypeScript holds what it held (13 TY-6 holds the file's `export` rows; an
    `extend` row states no type). The words are put on the row as the parser
    read it; a word the row below already has is kept.
  - *Every export the file does not name keeps the row below.* A name
    neither file has a row for is `NOT_EXPORTED` (MO-8b), or — below a
    generated draft — an undeclared import, as with the draft alone (MO-8l).
  - *What is the draft's stays a draft's.* MO-8l's reading (what the import
    says of it stands: `import pure`, `fails …`, a side) applies to each row
    the project's file leaves to a draft, and to no row the file writes or
    extends: those are a person's, and `pure` on the import cannot lower one
    (`IMPORT_ROW_MISMATCH`).
  - *One declaration.* The rows of both files are one declaration under the
    project's file: a context either declares is named by the rows of both
    (`extend fn useThing uses(c)` where the draft's own rows declare `c`),
    and its key is that file's (MO-12a). An alias (MO-8x) is still its own
    file's: an `export` row of the project's file names the types that file
    declares, or the library's (`import("lib").T`).
  - *A result whose type is named.* An `extend` row marks fields of a result
    the row below names by its type (`UseQueryResult<T>`) and does not write
    out. Such a result is read as MO-10f reads one — the marked fields
    checked where they are read, the result a field at a time — with every
    other field the type's own: read as the value it is. A member every
    object has (`valueOf`, `toJSON`, `toString`, `constructor`, …) is still
    `RESULT_AS_VALUE`. And a **function of such a result** — one with
    marked fields, whose type the row names — called in reactive scope is
    `IO_IN_REACTIVE` (`IO_IN_FN` in a fn): the row does not say what it does,
    and JavaScript nothing vouches for is io (R-io-4), as is a function an
    `extend` row marks `io` (`: { mutate: io }`), whatever else the row
    says. A row that writes the function out (`refetch: () => void`, a
    function that only computes as `() => T`) says it, as before. *Not
    wider:* a function of any result a person's row names by its type was
    tried (2026-11-29) and refused a correct program of the benchmark — a
    route tree built in a component, `rootRoute.addChildren([…])`, a pure
    builder — so a result no row marks is read as it was: its functions
    are the library's to type.
  - *Refused, at the row:* an `extend` row with no declaration below the
    file, or in any file that is no project's declaration of a package; of an
    export the declaration below has no row for (the row is written whole,
    `export fn …`); of a fn's row as a component, or a component's as a fn;
    beside an `export` row of the same name, or a second `extend` row of it;
    naming a parameter the row below has not, or a field a record written
    out below has not; with a type, or with no word.
  - *Not said by an `extend` row* (the row is written whole): a word of a
    tuple's item or of a whole result that is an accessor (`ref`, MO-10b,
    MO-10l), `io` or `draft` in a result's part, a side (`server`, `client`),
    `shape(…)`. A field a named type has not is not seen where the type is
    not written out: the word then marks nothing, which `rx-verify` reports
    (the field is never seen to wait).
  - *The tools.* The draft is written beside the project's file all the same
    (MO-8l), and read with it by both checkers, the language server and
    rx-tsc. `rx-verify`, strict declarations, the audit and the benchmark's
    counts read the project's file as its own rows — an `extend` row as the
    row it makes, on its line — and the draft as the draft it is. A pin
    (`//@ for`, MO-8f) of either file is held. An `extend` row is read where
    the draft is, in an install: a program's sources read in place, with no
    `node_modules` (`rxc check` before any tool has drafted, a suite over a
    repository's files), have nothing below the file, and the row is refused
    there rather than read as no row.

  *Why.* Until 2026-11-29 a project's file was the package's declaration
  entire. A word no use-site form says — `handler` on a hook's option,
  `pending` and `fails(…)` on a result's field, `uses(c)` and `provides(c)`
  — therefore cost a copy of the package's whole draft (37.7 kB for
  `@tanstack/solid-query`, 16.7 kB for `@kobalte/core/select`), pinned and
  re-synced at each upgrade: a file with the two rows an app wanted checked
  gave `NOT_EXPORTED` for every other export, and a row that marked `data`
  had to restate the result's shape or every other field was
  `RESULT_AS_VALUE` (the second review's N2; its lib/q4, q5). The
  benchmark's TanStack Query declaration was 1,132 bytes of restated rows
  for its words, and is three rows now. *Against MO-8x's "a `.d.rx` is read
  alone":* an `export` row still is; an `extend` row is by its own word a
  statement about another file's row, read where that row is, and the two
  are found from one place (the folder that holds `rx-types/`), not by what
  an importer resolves. *Decided otherwise:* a partial row with `...` for
  what is left out was considered and not taken — it reads as a row, and a
  row that silently takes its types from another file is what MO-8x
  forbids; the word `extend` says it. `ref/overlay.cases.json` (26 cases
  with their controls, run by `ref/units.ts` and the crate's `modules.rs`);
  `bench/tasks/query-forward`, `query-mutation`.
  *A name that is not there (2026-11-30, from the third review's R3-1).*
  An `extend` row's name was held only where the row below writes the
  record out; where it names the type — `UseQueryResult<TData, TError>`,
  every options type that is an alias — `{ dta: pending fails(Error) }`
  and `options: { onSucess: handler }` compiled, and the check the word
  asks for was silently off: the one place where a word cost nothing and
  bought nothing. Two things hold a name now. The overlay refuses a prop a
  component's row writes out and has not (as it does a field of a written
  record). And where the row names the type, the name is asked of
  TypeScript in the boundary check (13 TY-6g): `DECLARATION_MISMATCH` on
  the row, with what was meant where TypeScript knows (`did you mean
  data?`), in `rx-tsc`; `rx-verify` reports it as a mismatch of the row,
  not as a field "not checked by running". `ref/overlay.cases.json`,
  `tooling/rx-language-server/test/tsc.js`.
- **MO-8q (`any` is the library's, or it is not written).** A declaration of a
  module with types of its own may contain `any` only where the library's own
  declared type has `any` **at that position** (the parameter, the part of
  the result, the prop, the type argument), reproduced as it is. Any other is
  *introduced* and not allowed, drafted or hand-written. `unknown` stays
  `unknown`. A module with no types has none to inherit from: an `any` there
  is the author's. The benchmark holds it; no checker does.
- **MO-8r (What earns a word).** A word or a form is in the notation only if,
  without it, a correct Solid program that people commonly write cannot be
  written, or a mistake Solid programs really make cannot be refused, and
  that for more than one library (releases on npm that accept `solid-js ^2`,
  pre-releases included). No word carries one package's rule (CN-8). What a
  single package does is said without a word: by leaving the function
  undeclared, by a small module of the app's own JavaScript declared in the
  words there are (MO-10c), or by the library's own types (TY-4b).
- **MO-8s (A module of the app's own).** A relative JS module that stands over
  a library is declared like any, and drafted like any.
- **MO-8t (A method of a declared value).** `export fn toaster.show(…)` beside
  `export const toaster: …`, or beside `export fn toast(…)` for a function
  with methods, is a fn's row whose name takes one step, with every word a fn
  has. The call `toaster.show(x)` (written with `.`, not `?.`) is a call of
  the declared fn, and everything that is. `fn a.b.c(…)`, a row whose object
  the file does not declare a `const` or `fn`, and a second row of a method
  are refused.
  - *By scope.* The object is the import where the name resolves to it. Under
    a binding of the same name (a parameter, a local, a loop's variable) the
    member is that binding's. A nested *declaration* that shadows the import is
    MO-1d's.
  - *A compiled call* is the method called on its object, `this` kept.
  - *A method with no row* is read by the type of its object where a type is
    declared (MO-10b): one that answers nothing, or a promise, is io; one that
    answers a value is a read. A method written as a method (`navigate(to:
    string): Promise<void>`) is the field it is. A method of an io import (an
    undeclared one, or a declared `fn`) is io; of a `pure` import, pure.
    *Its way through is its object's import (2026-12-05, re-check 10's R10-4).* IO_IN_REACTIVE and IO_IN_FN on a
    method's row (`i18next.createInstance(…)`, `toaster.show(…)`) printed nothing: the method is bound by the name it is
    written by, and was no import's. It is its object's: the message prints `import pure i18next from "i18next"` (the
    object's import, which makes a draft's methods pure, MO-8l), `extend pure fn default.createInstance` and, where it is
    bound, `extend fn default.createInstance instantiates`, as for a fn. `compiler/test/corpus.mjs` meets every method
    row of the benchmark (1,011 trials failed at 9330f456 over method rows, `fn` bodies and component props; none now).
    *A class's static (re-check 11's M-1).* `DateTime.fromISO(iso)` or `Decimal.max(a, b)` in an equation has no row of
    its own to write: a row's object is a `const` or a `fn` the file declares, so the `export pure fn DateTime.<method>(…)`
    the message printed was a PARSE. Over a draft, or with no declaration, it prints the import with `pure` (`import
    pure { DateTime } from "luxon"`) and, where the draft rows the class, `extend pure class X` (which covers its
    statics); for a class row of the project's own, `export pure class X(…)`. compiler/test/pasted.mjs's
    `io/class-static/*` (a class with a row, both spellings; a class with a private constructor, which a draft does not
    row), run in both builds.
- **MO-8u (A module's default export)** is the export named `default`:
  `export pure fn default(): ref boolean`, `export component default(props: …)`.
  It is imported under a name of the importer's, `import { default as Markdown
  } from "solid-marked/component"`, and that name is a component's by its
  capital (07 §4).
- **MO-8z (A class's row) (2026-12-03, re-check 8's R8-1).** `export class
  Fuse<T>(list: readonly T[], options?: IFuseOptions<T>): Fuse<T>` declares a
  class a JS module exports by its constructor: its parameters, its words and
  where they go are a fn row's (`pure class`, `instantiates`, `handler` before a
  callback's type, `ref`, `draft`), and `new Fuse(…)` reads it as a call reads
  a fn's row (10 SV-7a). What it answers is the instance's type. TypeScript
  reads `export declare const Fuse: { new <T>(…): R }` and `export type
  Fuse<T> = R`, and TY-6 holds the module's export to `new (…) => R`. A class's
  row has no side (12 SF-5); a default export's is `export class default(…)`
  (MO-8u). `extend class C …` adds words to it as `extend fn` does to a fn's
  (MO-8y). `rx-declare` drafts it from the class's construct signatures,
  `ConstructorParameters` and `InstanceType` where a part is said by its place
  (MO-8m), and its words are read from the code by the reading that reads a
  fn's (MO-8v: the crate makes the class with what the row's parameters say,
  `compiler/words` `export_new`, as it makes one inside a fn's body) — whose
  rules refuse `pure` for a class the module exports, which any importer may
  change, so a draft asks: ``TODO … `pure class` if it only computes``. Not
  drafted: a class's statics (it is no namespace here), and the
  constructor's `handler` and `instantiates` (no function is placed for a
  class: they are asked, not read). *Why a row of its own:* a fn's row
  projects as a function, which `new` does not type (TS7009), and the error
  row (MO-8a) is a failure's. Bar (MO-8r): the libraries SV-7a names construct
  with `new`.
- **MO-8n**, **MO-8v**, **MO-8w (Words a tool writes).** `rx-declare` writes
  `pure`, `handler`, `uses(c)` and `provides(c)` into a
  draft only where the code an import resolves to proves them (`draft` and
  `rejects(E)` were two more until 2026-11-26), and holds the
  words a file already has against the same reading (`--audit`: proven,
  unproven). No word is written off a name, a shape, a run or a
  list of libraries (ruled 2026-11-24): `ref` is the types' own `Accessor`, or
  proven by the code, as `instantiates` is (the call makes what its owner keeps on every path that returns). A hook
  that reads a context is `instantiates`, never `pure` for it: Solid's context read throws where there is no owner, so a
  call in a handler is refused (`INSTANTIATION_NOT_BOUND`) and one in a component is made. That holds through a read
  that answers nothing where there is no owner (a `try` around it whose `catch` answers `undefined`), when what comes
  after it on that path (`optional(C) || required()`, `??`) reads one that throws (2026-11-29: `@solidjs/router`'s
  `useParams`, which every page of a router app calls; compiler/words/DESIGN.md). Nothing in a checker knows where a word came from.
  *A context the package makes (2026-12-02, round D2; draft format 27).* The draft declares, as `export context c`, each
  context the package makes that answers nothing with no provider above it — `createContext()` with no default, or
  `null` — where an export is that context or reads it on every path: a name, and no word of any row. It is named as a
  `uses(c)` the draft writes names it: after its export with `Context` (or `Ctx`) left off and the first letter small
  (`RouterContext` → `router`, `QueryClientContext` → `queryClient`), else after the name the code binds it to. A context
  with a default (`createContext(() => false)`, solid-i18next's global instance) is not declared. So a project's `uses(c)`
  over the draft (`extend fn useParams uses(router)`, MO-8y) names a context the draft has, and a host declaration takes
  it from the package (`export context router from "@solidjs/router"`, MO-12e) with no declaration of the package's
  besides the draft. `uses(c)` itself is still written only where a provider of the module is shown (a hook's context
  read is no claim about every call: `useQuery(opts, () => client)` reads none), and the hooks that read one are named
  in the draft's note (`//@ unsaid uses:`), which a context row does not silence. Until then a draft declared a context
  only beside such a `uses`, and the router's and the query client's were declared by the shared declarations alone
  (MO-15c): a project row naming them was `NOT_EXPORTED` once those were removed.
  What proves each is in DECLARATIONS.md and compiler/words/DESIGN.md.
  A `pure` fn's answer may hold functions: each is proven to only compute, or
  the row is an instantiation and the part is one MO-10b refuses in a view, or
  the row writes the part a function type and the draft marks it `io` (MO-10b,
  2026-11-26; before the parentheses too, where a whole result's function
  type is drafted in them, 2026-11-28). A row TypeScript does
  not hold (13 TY-6) is left out of a draft.
  Another name of the object is the object (2026-11-24): `t = toast`,
  `{ success } = t` and a field of a record written here call the same
  method, by its row. An alias another module exports is not followed.
  *Overloads (2026-11-29).* An export still has one row (MO-8b), and a call
  is typed by the library's own signatures (13 TY-4b). Of several
  signatures, the draft writes the shortest — but where two differ only
  in that one takes an accessor of what the other takes as a value
  (`createElementSize(target: Element)` and `createElementSize(target:
  Accessor<Element | false | undefined | null>)`: a MaybeAccessor written as
  overloads), it writes the accessor's, its parameter `ref` by the types'
  own `Accessor`. A `ref` parameter takes a constant as well as a live
  value, which the library reads through the accessor either way; the value
  signature's row would refuse the reactive argument (`SNAPSHOT_ARGUMENT`,
  E-10) the library's other signature takes, and the program had to copy
  the row and write `ref` by hand (the final review, F7). Where signatures
  differ otherwise, the draft keeps the shortest and asks which one the app
  calls (57 such questions over the coverage suite before this; the count
  is the scorecard's).
  *An accessor of a function (2026-12-04, re-check 9's R9-2).* A parameter
  whose accessor reads a callback — `Accessor<VoidFunction | false>`,
  @solid-primitives/history's `source: Many<Accessor<…>>` — is drafted as
  the function it is, its type as the library writes it, and not `ref`: in
  `.rx` a closure written at a `ref` is the value the accessor reads, so the
  library's accessor answered the program's closure and called that for
  nothing (the README's history, respelled to one closure on the message's
  word, recorded nothing), and the list form, `createUndoHistory([a, b])`,
  was TS2345 with no `.rx` spelling. A closure written there is then the
  accessor, as in Solid. Where the type takes the function as a value too
  (a MaybeAccessor of one, `comparator?: Comparator<T> | Accessor<Comparator<T>>`,
  @solid-primitives/sortable, intersection-observer's `setter`), a closure is
  the value a `ref` reads, which the library reads through the accessor, and
  `ref` is kept. An accessor of a value — `ref` — is drafted as
  before, a union with a list of accessors too (`defer`'s `Accessor<S> |
  AccessorArray<S>`: one accessor that reads the list covers it), and with
  a function of another kind beside it (`createCountdownFromNow`'s
  `updateInterval`); the general rule weighed first ("no `ref` where any
  member of the union is not what the accessor reads") changed those two
  drafts and was not taken.

## MO-9 — A signature read in place of its module

- **MO-9a.** `import … from "./x.rx"` where there is no `x.rx` but an `x.d.rx`
  beside where it would be: the importer is checked against that file, read
  as `x.rx`'s signature. With both files the `.rx` is the module and the
  `.d.rx` is not read. With neither, `MODULE_NOT_FOUND`.
- **MO-9b.** The text is the signature, all of it; its first line, `//@
  signature x.rx …`, says that it is one. An importer checked against it gets
  the verdicts it gets against the body. Beyond MO-3's words a line carries:
  - a source's kind: `export source x … = …` asks a question (ST-5), `:= …`
    does not;
  - a fn's parameters (`ref`, with written types), `rejects(…)` (absent: it
    returns nothing that rejects), `instantiates` (RG-6) and `uses(…)`
    (RG-7b: the contexts each call reads above the place it is written);
  - `calls(f, xs.*, r.go)`: the paths of its parameters the fn calls while it
    runs (04 R-io-3, 2026-11-26) — a parameter, an item of it (`*`), a field.
    Read off the body by the checkers, never written: a JavaScript
    declaration that says it is refused by name (a JS fn that runs a function
    it is given is declared without `pure`, MO-8l);
  - a part that is a *caller* (04 R-io-3e) is written with the io parts, its path with `!` — where it is, `!`, what
    it calls of what it is given — and the word `calls`: `{ 0.render.!.go: calls; go: io; … }`; an exported
    source's parts follow its rows (`export source h: io := …`, R-io-3f). Derived marks of a printed signature, as
    `calls(…)` is: no word of the language.
  - the parts of a fn's result, where they are known (MO-13i): `export pure
    fn createPage(first): pending { page: ref; quote: ref pending; set: io;
    first: value } instantiates`, `[ref, io]` for a tuple, `io` or `value`
    for one part alone. The rows before it are the whole's, which is what an
    importer is held to;
  - elsewhere (an equation's value, a part or a result that is one value), the
    parts that are actions (R-io-3): `{ set: io; pair.1: io; … }`, a path of
    fields and items each, and `…` for what is not said; `ref io`, a value
    that is now one action, now another;
  - `export server fn f(a)` (12 SF-1; `server pure fn` when it is not io);
  - per prop: `catches(*)` where every class is discharged, `provides(…)` for
    children (RG-7b), `unrendered` for a prop only an action reads, and the
    action's name (`action go catches(…)`);
  - `uses(…)`: context keys relative to the module (`./ui.rx#who`), and
    `loading` for a reader of a client question that needs a `loading` above
    it (SV-7b);
  - `shape(…)`: what SV-7d needs where the component is applied: its roots,
    `closes-p`, `a`, `form`, and `children-at` chains;
  - MO-11u's rows: on a component, `hosts(./kit.d.rx#Toaster catches(E)
    provides(./theme.rx#theme); …)`, one entry for each place it applies H;
    of the module, `export hosts(…)` for the places it roots itself and
    `export renders ./kit.d.rx#Toaster from toast:12 fails(E) uses(…)
    hosts(…)` for each call that was given components. H is named by its
    declaration's path, relative to the module, as a context is;
  - `made` for a factory's component (MO-11j).
- **MO-9c.** A `.d.rx` carries rows, not code or types. The compiler binds an
  import's kinds from it (accessor, function, instantiating function, action,
  component) and imports the module's own compiled JavaScript beside it
  (`x.rx` → `x.mjs`); the types come from the `.d.ts` of the module's
  projection (13 TY-4c).

## MO-10 — Solid libraries

A Solid primitive is a JS function called once in an owner that hands back
accessors, setters and stores. Its declaration says so in the words a printed
signature already has. The call is the same JS call, placed where an
instantiation goes (RG-6a).

```rx
// media.d.rx, beside ./media.js, or shipped by the package (MO-10c)
export pure fn createToggle(initial: boolean): [ref boolean, (v: boolean) => void]
export pure fn createDebounced(ref source: string, ms: number): ref string
export pure fn createMediaQuery(query: string): ref boolean
export pure fn createEventListener(target: EventTarget, type: string, handler: (e: Event) => void) instantiates
```

```rx
import { createToggle, createDebounced, createMediaQuery } from "./media.js"

export component Search(props: { start: boolean, q: string }) {
  [isOn, setOn] = createToggle(peek props.start)   // once; without peek, SNAPSHOT_ARGUMENT (E-10)
  query = createDebounced(props.q, 300)            // ref: passed as () => props.q
  wide = createMediaQuery("(min-width: 768px)")
  action flip() { setOn(!isOn) }                   // `x = setOn(true)` is IO_IN_REACTIVE
  <button onClick={flip}>{isOn && wide ? query : "off"}</button>
}
```

- **MO-10a (Instantiating JS functions).** A declared `fn` may end with
  `instantiates`. It is inferred when a parameter is `ref`, the return has a
  `ref` part, a function part of the result hands its callback a draft
  (MO-10i), the fn `uses(c)` (MO-12b), its result is `Component` (MO-11f), or
  it is `pure` and `renders(H)` (MO-11u); it is written only for a primitive
  with none of these. A call is an instantiation (RG-6): once, in the caller's
  region, never re-evaluated. It must be bound (`INSTANTIATION_NOT_BOUND`).
  Value arguments are snapshots (E-10); a `ref` argument is passed as an
  accessor `() => e` (RG-6b), a reader as it is, a constant as `() => c` with
  no node. A primitive is declared `pure fn`: making it writes no reactive
  state but its own.
  *An owner of its own.* The call is made in an owner of its own under the
  place it is written (`__rt.inst`, Solid's `createOwner`), outside tracking.
  To the place it is one child, on the server and in the browser, whatever it
  makes inside. Its cleanups run when the region goes (the primitives', last
  made first, before the region's own); an error thrown while it is made is
  thrown where the call is written, and one thrown later reaches the same
  `errored` region.
- **MO-10b (What the result is).** The return says what `.rx` sees:
  - `ref T` is a *reader*. Bound by destructuring or projection it is an
    equation of `T`, read without a call. Passed to a `ref` parameter, the
    accessor is passed as it is. `.rx` has no accessor type: `ref` is the one
    word for an accessor at the boundary, in either direction.
    A call of it — `picker.files()`, `files()` after `files =
    picker.files`, `count()` of a whole `ref` result — calls the value, and
    is `REF_PART_CALLED` (2026-11-28; S-module-52). It was the type layer's
    alone (rx-tsc in a production build), so a development build ran it to
    a `TypeError`: the review of 25a35680 asked for it in `rxc check`.
  - A function part is told apart by what the row says of it (revised
    2026-11-26), read off the result where it is called or bound by a name,
    the same: one that answers nothing, or any promise, is io,
    `IO_IN_REACTIVE` in reactive scope and as a handler attribute's value (a
    promise *awaited* is a question asked, and allowed; a promise of nothing
    is not); one the row marks **`io`** — the word before its type, `write:
    io (text: string) => boolean`, at the whole result, an item of its tuple
    or a field of its record, and before a function type in parentheses the
    same (`io ((x: T) => U)`) — is io whatever it answers; one that answers a
    value and is not marked is a read, called anywhere: the row's promise is
    that it only computes. So a fn that makes a thing with a function that
    does something keeps its `pure` (calling the fn only computes): `pure fn
    makeClipboard(): { read: () => string; write: io (t: string) => boolean
    }`. The word is the `.d.rx`'s, as `ref` is: TypeScript reads the type
    without it. It was: a function bound by a name is io, and a field is
    told apart by its type — so `{ read } = make(); read()` was refused where
    `c.read()` was not, a void field of a fn that is no instantiation was
    called in a view, and a function that answers a value and does something
    could only be said by taking `pure` off the whole row. S-module-49.
  - *The same evidence wherever a type is declared:* a component's props type,
    a context's type (02 SC-4), a declared value's (MO-8t). The code is
    `IO_IN_REACTIVE`, except where every provision the module writes gives
    that field of a context a name declared by `action`:
    `ACTION_CALLED_IN_OWNED_SCOPE`.
  - Anything else, a store or a plain value, is a value. A store's fields
    track at run time. A store passed in is passed as itself; an `.rx`
    structured source is a store behind a signal slot (11), so a value
    parameter misses a whole write: `SNAPSHOT_ARGUMENT` stands.
  - A record or tuple none of whose parts is an accessor is the library's own
    object; one with a `ref` part is wrapped, to call the accessor where the
    part is read. Only the return and its tuple or object parts, one level,
    are declared; an accessor nested deeper is a value.
  - *Handed whole to JavaScript, it is the library's own object (2026-11-28).*
    The wrapper is `.rx`'s view of the result; JavaScript is given what the
    library made. A name bound to a result read by its parts, written whole
    where JavaScript reads it — an argument of a JS fn, or of a method of a
    value that came from JavaScript (a JS import, a library's result, read
    along a path), a list or a record written in such an argument, a prop of
    a JS component, what a JS context is provided — is the library's object,
    whose `ref` part is its accessor again: `describe(picker)` hands over
    `picker` as `createFilePicker` made it, as the `.d.rx` row of `describe`
    (`p: FilePicker`, or `{ files: () => … }`) and the JavaScript expect.
    A method of such a result is called on the library's object, so its
    `this` is the object (`picker.label()`); one read through the wrapper
    some other way (`[picker][0].label()`) is the library's method bound to
    its object. Anywhere else — an `.rx` fn's or component's argument, an
    equation, a view — the name is the wrapper. It handed the wrapper over
    (`TypeError: p.files is not a function`, a crash every gate passed, and
    `this.n` undefined in a method), found by the review of 25a35680
    (4f21683e made the wrapper); compiler/test/js-host.mjs, on the server
    and in both browser builds.
  - TypeScript's `readonly` is a modifier: `readonly [ref T, …]` is a tuple
    and `{ readonly width: number }` has the field `width`.
  *A part a draft marks `io` (2026-12-01, the sixth review's N6-10, a04).*
  `t = translator(…)`, `t("hello")` in a view was refused with "its
  declaration says it answers nothing", which the declaration does not: a
  generated draft marks a function a call answers `io` unless the code
  shows it only computes (MO-8v). The message now says that, and the fix:
  "…write translator's row in rx-types/@solid-primitives/i18n.d.rx with that
  `io` taken out, which is read over the draft (MO-8y)".
- **MO-10c (Where a package's declaration is).** Beside the file the import
  resolves to with the build's conditions: `dist/index.jsx` has
  `dist/index.d.rx`. No export condition is needed. A subpath matched by `*`
  patterns takes the pattern Node takes (`PATTERN_KEY_COMPARE`). A package
  whose conditions resolve to more than one file ships the declaration beside
  each, with the same rows. A package that ships none is MO-8k's; a local
  module that re-exports it, with its own declaration beside it (MO-8a),
  always works. With no declaration, `import pure` of a primitive is
  unchecked (CN-5): the call is lifted (E-9) and re-runs whenever an argument
  changes.
- **MO-10d (Holds).** Solid promises nothing about an accessor: any read can
  hold. A reader bound from a `ref` result is checked as a reader of a
  question (ST-5): `pending?`, `latest` and `loading` apply, and its hold is
  visible where it is bound. No declaration can say an accessor never holds;
  MO-10l says that one does. A plain `ref` asks for no region.
- **MO-10e (What stays the library's).** A call to a foreign setter is not a
  write of a source: O-4 and AC-1 see only `.rx` sources. A read of `isOn`
  after `setOn(v)` in the same action reads the value before the write, under
  Solid's batching, and AC-1d cannot say so.
- **MO-10f (A prop whose fields hold or fail).** An `.rx` component may say in
  a prop's type which fields hold or fail where they are read: `props: {
  query: { data: pending fails(Error) Todo[]; status: string } }`, at any
  depth of record fields. (A declared JS result's field may too, one level:
  MO-10m, restored 2026-11-29 after MO-8r withdrew it on 2026-11-23.)
  - *A read of the field*, `props.query.data`, is checked as a question's
    reader is: it carries `pending` (`pending?`, `latest`, `loading`; CN-3d
    asks for a `loading` above it in a client-only build) and fails with the
    named classes (R-f-5). A nested field's rows are kept by its path. `q["data"]`
    with a literal key is `q.data`; a key the checker cannot name may be any
    field at that depth, and the read has every such field's rows combined.
  - *It is read a field at a time.* The result is not a value the program
    holds. Its name, and a path to a record of held fields, stand only where
    a field is read from them, where an equation gives them another name
    (`q = orig`, `r = q.result`), where the rest of a destructuring names
    every held field beside it, and where they are compared or tested.
    Anywhere else (passed, returned, provided, exported, written, spread, put
    in a literal, shown) is `RESULT_AS_VALUE`.
  - *Its operations are its declared fields.* A member read from it that its
    type does not declare (`valueOf`, `toJSON`, a field left out), or a call
    through a key the checker cannot name, is `RESULT_AS_VALUE`. A declared
    function field is called.
  - *Given whole*, a result or a record of held fields below one goes only to
    a prop whose type marks every field it holds or fails with at least as
    its declaration does (`Error` covers every class); the summary says
    `takes(…)`. Anything less is `RESULT_AS_VALUE`. The row words are dropped
    from the type TypeScript sees (13 TY-1c).
  - A row word where no record field takes it (a tuple's part, a union's
    member, a type argument) is `PARSE`.
  - *Guarantee:* in a program the checker accepts, a held field is read only
    by a path written from a name bound to the result, or from a prop whose
    type declares it held, and each such read is checked where it is.
- **MO-10l (Accessors that wait or fail).** A `ref` part of a declared result
  may have `pending` and `fails(…)` before its `ref`:

  ```rx
  export pure fn createJson(url: string): pending fails(Error) ref User                               // the whole result
  export pure fn createGeolocation(): [pending fails(Error) ref Coordinates, () => void]             // an item of its tuple
  export pure fn useQuery(ref o: Options): { data: pending fails(Error) ref T; isFetching: ref boolean; refetch: () => void }   // a field of its record
  ```

  A reader bound from such a part is checked as a question's reader is
  (ST-5): CN-3d, and a `catch` or `errored` above each read (R-f-5); its rows
  travel as a question's do. Either word may stand alone. They stand before a
  `ref` part, where MO-10b reads one (the whole result, a tuple's item, a
  record's field, one level), and before a plain field of the result's record
  (MO-10m), and nowhere else: deeper, before a tuple's plain item, in a
  function type's own result or on a parameter they are refused by name.
  A record or tuple with such a part is read a part at a time, by MO-10f's
  rule (`RESULT_AS_VALUE`); the part itself goes anywhere a value goes. A
  declaration may say less than the library does (13 TY-6b).
- **MO-10m (A field that waits or fails where it is read) — 2026-11-29.** A
  field of a declared result's record may have `pending` and `fails(…)`
  before its type, one level, as a prop's field may (MO-10f), and is read by
  MO-10f's rules: a read of `q.data` is checked as a question's reader is
  (CN-3d, and a `catch` or `errored` above each read, R-f-5), and the result
  is read a field at a time (`RESULT_AS_VALUE`). The field is read as the
  value it is (no call is compiled), so the library's getter runs where the
  program reads it, in the computation that reads it:

  ```rx
  export fn useQuery<T>(ref options: { queryKey: QueryKey; queryFn: () => Promise<T> }): { data: pending fails(Error) T; isFetching: boolean; refetch: () => void } uses(queryClient)
  ```

  *Why it is back.* MO-8r withdrew the form on 2026-11-23 as one library's
  (TanStack Query wrote it). The count was of the wrong unit: what such a
  field does is not the library's rule but Solid 2's. In Solid 2 a store or
  a projection whose computation is async (`createStore(fn)`,
  `createProjection(fn)`, a memo read through a getter) holds its readers
  while the computation waits — the read throws Solid's not-ready signal into
  the nearest `<Loading>` — and throws the computation's error into the
  nearest `<Errored>`. A library that hands out such a store hands out
  fields that wait and fail where they are read, whatever its name; solid-query
  6's `result.data` is a getter over `createProjection` (its compute returns
  the fetch's promise and throws `state.error`), and any library built on
  Solid 2's async stores is the same. Without the form, the language's
  distinguishing checks were off where most apps get their data: TanStack
  Query used as its documentation shows, with no `errored`, no `loading` and
  no provider, passed both checkers (the final review's F3); the benchmark
  reached the checks only through a module of the app's own that turned each
  field into an accessor (`data: () => q.data`), which MO-10l can mark —
  that module is gone (`bench/tasks/query-forward`).
  *Who writes it.* A person, in a declaration of the project (`rx-types/`)
  or a shared one — as an `extend` row over the draft, which restates
  nothing (`extend fn useQuery: { data: pending fails(Error) }`, MO-8y) —:
  `rx-declare` does not prove it. A proof would read the
  getter the field is (the words crate reads no getter, `compiler/words`
  DESIGN.md *Not read*), follow it to the Solid node it reads, and show that
  node's computation answers a promise or throws on some path; each step is
  a reading the crate does not do, and a wrong `pending` refuses a correct
  program (MO-8v). `rx-verify` runs the row and holds the words it sees —
  a first read that is not ready, a failure where the field is read — and
  reports the ones it does not (`fields`, `fails`). rx-tsc and rx-declare
  say, as a note, of which packages a program imports through generated
  drafts something is left unsaid, so that what is not checked is said where
  it is run, not only in the draft's head comment. *The note is selective
  (2026-11-29; the second review's N7):* it is printed for a package whose
  drafting saw what it could not write — exports whose code reads a context
  no row names (`//@ unsaid uses: …` in the draft, from the reading that
  writes `uses(c)` where a provider is shown), or code that makes Solid's
  async state (`createProjection`, `createAsync`, `createResource`,
  `createOptimisticStore`: `//@ unsaid waits: …`) — and only while no row
  says it, the draft's or those of a project's declaration read over it
  (MO-8y). It names the exports, is printed once a package whatever its
  subpaths, and lists its importers sorted: two runs print the same line.
  A draft with nothing of the kind (`@solid-primitives/resize-observer`)
  says nothing. (It was one 700-character note for every drafted module,
  five for a five-part Kobalte import, in an order that changed from run to
  run.) The markers are for the note alone: they are no row and no word.
  *A handler's snapshot of such a field (2026-11-29; N8)* is R-8's, as a
  snapshot of an awaited equation is: `onClick={() => { log(todos.data.length)
  }}` with no `loading` and `errored` region whose content reads
  `todos.data` around the element (in the component, or above every place
  it is applied), no `disabled` that reads it and, for the failure, no
  `try` — `UNGUARDED_SNAPSHOT`. So is a snapshot of a `ref` part that waits
  or fails (MO-10l). It was accepted, where the in-language form was
  refused.
  *Not:* a tuple's plain item, a field deeper than the result's record, or
  the whole result (a call that itself waits is a question, `await`; one
  that answers an accessor is MO-10l's).
- **MO-10g (Callbacks).** A declaration marks a function type `handler` where
  the library calls it later, outside any computation, as the DOM calls an
  event handler: on a parameter, a field of a record parameter, or a declared
  component's prop (`useMutation(ref options: { onSuccess?: handler () =>
  void })`). A closure written there, in the call's arguments, is imperative
  scope (W-1, IO-2) and no part of the call's value. Everywhere else a closure
  made in reactive scope is pure (SC-3), and a statement-bodied one is
  `REACTIVE_WRITE_IN_OWNED_SCOPE`: a fn's parameter typed as a function without
  the word is the pure function that is safe however the library calls it (a
  comparator, a query's `queryFn`, a primitive's compute).
  *A record keyed by strings (2026-12-03, re-check 8's R8-2).* A word on a
  record type's index signature — `keyBindingMap: { [keybinding: string]:
  handler (event: KeyboardEvent) => void }` — is the word of every field of
  that record the type does not name; a field it names keeps its own (`{
  [k: string]: handler F; Escape: F }`: `Escape` is pure). Both checkers read
  it, in a row and in an `extend` row (`extend fn tinykeys(keyBindingMap: {
  [key: string]: handler })`), and a message about a field the record does not
  name prints the index signature's spelling. A key map, a table of routes or
  of events is an ordinary options shape (tinykeys, hotkeys-js, mousetrap's
  bind map, page.js, mitt's handlers), and no tool can write its keys for the
  program. `rx-declare` writes an index signature that is a function answering
  nothing after the library's named type, as it writes a named options type's
  callbacks (`KeyBindingMap & { [key: string]: (…) => void }`), and the word
  is the person's: what a key's callback does cannot be read from code that
  looks it up by a computed key. *A record after a named type* (`T & { … }`)
  is read for its words as a record written whole is — until then a word
  written there was not read at all.
  *Every closure written there, and every item of a list (2026-12-04,
  re-check 9's R9-2, R9-3).* A closure where a handler is taken is
  imperative scope whether its body is an expression or statements:
  `listen(() => bump())` calls the action from an event, as `listen(() => {
  bump() })` does — the first was `ACTION_CALLED_IN_OWNED_SCOPE` with the word
  written, and printed no way through. A parameter that takes a list of
  callbacks is marked as one that takes a callback, by the word on the
  parameter, which is every item's (`fns: handler (() => void)[]`, `extend
  fn keepAll(fns: handler)`): a list's items are no fields to name, and the
  message printed `(source: { 0: handler })`, which no row parses. Where
  the word is written the items run later — in an effect too (C-3: making
  the list calls none of them). Without it each item is the closure of
  reactive scope SC-3 refuses, as one written alone is, and the message
  prints the parameter's word.
  *A closure that answers a closure (2026-12-04, re-check 9's d06) —
  decided.* A library that calls a function while it computes and keeps
  what it answers to call later — an undo history's source, `() => { let
  t = title; return () => { title := t } }`, read tracked, its restore
  called from an event — has no word of a row: `handler` on the parameter
  makes the outer closure imperative, read once and untracked, so the
  library follows nothing (the review's d06 was accepted and recorded no
  history), and no word says what a callback answers is a handler. A new
  word was weighed and not taken: one library's API (@solid-primitives/
  history) is the only one the benchmark and the reviews have met with it
  (CONTRIBUTING's bar), and its README's form works through a module of the
  app's own. So the message for a statement closure that writes nothing
  itself and answers a closure (`REACTIVE_WRITE_IN_OWNED_SCOPE`, and
  `ACTION_CALLED_IN_OWNED_SCOPE` for one that answers a closure calling an
  action) prints that module, whole: `export const restoring = (get, set)
  => () => { const v = get(); return () => set(v) }`, its row `export pure
  fn restoring<T>(ref get: T, set: handler (v: T) => void): () => () =>
  void` and its `.d.ts`, the import, and a binding for each value the
  closure reads, `undoTitle = restoring(title, (v) => { title := v })`,
  given where the closure was. It runs as the Solid program does, in both
  builds (compiler/test/pasted-cases.mjs `owned/accessor-answers-callback`).
  *What a message prints for a project's own row (2026-12-04, the corpus
  property, 99).* Where the row is the project's (its file, a package's own
  declaration said over by a whole row), the message prints the place the
  word goes as the row writes it — `write \`handler\` after \`onIdle?:\` in the
  record of __0, in createIdleTimer's row, in rx-types/…` — and the whole of
  it after. It printed the field as `onIdle: handler (lastEvt: Event) =>
  void`: without the `?` of a field a caller may leave out and with the
  row's type names expanded (`import("…").ItemType` for `ItemType`), a text
  no row holds; and a field of the same name in the result was the one a
  paste found. A fn whose row has a `draft` parameter (MO-10i) is offered no
  `pure` (it is a PARSE there): it is called where a write is. A row is
  printed with its side (`export server pure fn`).
  *A listener of what a parameter is (2026-12-01, the sixth review's N6-1).*
  `f: listener(target) (e: Event) => void` — or `listener(target, type)` —
  before the function type of a fn's own parameter is `handler` on a
  condition: the fn adds the callback as a listener to what its parameter
  `target` is given (for the event `type` names), and a JavaScript object's
  own `addEventListener` may call it at once, so the callback runs later only
  where the argument given to `target` is one of the platform's EventTargets
  by its written type, and the apply dispatches none of its event at once (02
  C-3). `rx-declare` writes it where the only proof of `handler` is such a
  listener (MO-8v; std's `on(target, type, f: listener(target, type) …)`).
  Each name is another parameter of the fn's; not on a field, a prop, a
  result or a deeper type. More than one library writes it:
  `@solid-primitives/event-listener`'s `makeEventListener` and
  `createEventListener`, std's `on`, and any app's `listen(t, type, f)`.
  *A declared component's props (revised 2026-11-29).* On a declared JS
  component a prop typed as a function is what the declaration says, whatever
  its name, and with no word it is a **handler** unless its type answers a
  value:

  | the prop's type | what a closure, an action or a handler given there is |
  | --- | --- |
  | `handler (…) => …` | a handler's: imperative scope |
  | `(…) => void` (or `undefined`, `never`, `any`, `unknown`; a promise of one, `Promise<void>`; a union of those, `Promise<unknown> \| unknown`; a union with `void`, `boolean \| void`), no word | a handler's: imperative scope |
  | `(…) => T`, a value, no word | pure: a function the component calls for what it answers (SC-4b, as an `.rx` component's) |
  | `pure (…) => …` | pure: the library calls it while it computes (a render, a memo), whatever it answers |

  Why: a component's callback props are the library's to call, an edge outside
  the static graph (08 CN-3b), where Solid's run-time checks are the backstop —
  a write in an owned scope is its `REACTIVE_WRITE_IN_OWNED_SCOPE`, an action
  called there its `ACTION_CALLED_IN_OWNED_SCOPE`, both thrown in a development
  build. Until 2026-11-29 the default pointed the other way (a function prop
  with no word was pure), and a value and its `onChange` — the shape of every
  UI kit — could not be written against a drafted declaration: no rule the
  tools run proves when a library calls a prop (Kobalte 2.0.0's `Tabs` calls
  `onChange` from an effect's apply function and from its event handlers,
  through `merge` and `omit`), so the controlled Dialog, Checkbox, TextField
  and Tabs of Kobalte's docs were refused until a copy of each drafted row,
  with `handler` added, was vendored into the project's `rx-types/` (the final
  review, F2; newcomer test 2, entry 3). The new default asks a word of the
  rare prop the library calls while it computes and answers nothing (a
  measure, a layout callback) — `pure` — and none of the common one. A fn's
  parameter keeps the pure default: what a primitive is given is most often
  its compute (`createMemo`'s shape), and a fn is called where the program
  stands, inside the graph. `rx-declare` writes no `pure` (no rule it runs
  proves that a library calls a prop while it computes) and asks no question
  of a component's function prop. `pure` before a function type anywhere else
  (a fn's parameter, deeper in a prop's type) is `PARSE`.
  *What a function type answers is all that follows its `=>`* (2026-11-29):
  `(v) => string | number` answers a value, `(v) => string | undefined` a
  value that may be absent (a validator's message), and of a union of
  function types (`((v) => void) | undefined`) what each answers. (A union
  after `=>` was read as answering nothing, so a closure that writes was
  accepted in a prop the library computes with: found with the second
  review's N6, its k28.)
  *A hook's options (2026-11-29; revised 2026-12-02, the seventh review's
  N7-1).* The fields of an options record a declared fn takes — written as
  the parameter's type, or after it (`options: MutationOptions<T> & {
  onSuccess?: (…) => unknown }`) — carry their word **exactly as a
  parameter does**: `handler` (or `listener(…)`) is later, and a field typed
  as a function with no word is a function the library may call while it
  computes, whatever it answers — in an effect it is part of the run
  (default-deny, 02 C-3), and where the component computes a statement
  closure or an action there is `REACTIVE_WRITE_IN_OWNED_SCOPE`. *Revised,
  and why:* from 2026-11-29 to 2026-12-02 a field typed to answer nothing
  was a handler with no word, the JS component's table applied to a fn's
  record. `rx-declare`'s own draft of `export const watchRecord = (options)
  => { options.onChange(1); … }` is `watchRecord(options: { onChange: (v:
  number) => void })` (it calls the field at once, so no word is proven),
  and `effect (n) { watchRecord({ onChange: (v) => { n := k => k + v } }) }`
  was accepted by both checkers and rx-tsc, reported a loop in Solid's
  development build and **hung the production tab**
  (r7/s/N5-record-callback), where the same callback given as the fn's own
  parameter was refused. `createX({ onChange, onSuccess, … })` is the
  ordinary shape of a JS library's API, so a missing word may not mean
  "later". The cost is a word where a library's option really is called
  later and its code does not show it: `rx-declare` proves a field's
  `handler` and `listener(…)` by the same rules as a parameter's (a timer, a
  listener on what a parameter is given; none for a call now or a
  microtask: compiler/words, MO-8v), and every message that refuses such a
  callback prints the word where it is written — `onChange: handler (v:
  number) => void` in the record of the row, `extend fn
  createDragContext(options: { onDragEnd: handler })` over a draft, or
  `(options: { onSuccess: handler })` after the project's own `extend fn
  useMutation`. Measured over the benchmark's 39 tasks: one good program
  needed the word (`query-mutation`, TanStack's `onSuccess`: 21 → 24
  hand-written words in that task); one coverage entry's word that no
  program needed now is (solid-codemirror's `onValueChange: handler`,
  bench/needed.txt); ref/census.ts over 1,865 programs: 0 newly refused. A JS
  component's props keep their table above (08 CN-3b).
  *A field whose callback is given the library's draft (2026-12-02, the
  seventh review's b04).* `createWSStore(ws, { patch: handler (draft draft:
  S, msg: T) => void })`: `draft` before a parameter of a field's function
  type says what a parameter's does (MO-10i), and composes with `handler`
  on the same callback (`handler (draft state: T) => void`, a parameter's
  too). Both parsers read it, both checkers take the closure written there
  as a draft callback, and both emitters copy what it reads of the draft.
  `@solid-primitives/websocket`'s `createWSStore` hands `patch` its store's
  draft from a message listener; without the word there was no spelling
  (seven placements tried, none accepted). It is the
  component's rule for the same reason: an option's callback is the
  library's to call, an edge outside the static graph, with Solid's run-time
  checks behind it (08 CN-3b) — and no rule the tools run proves when
  `useMutation` calls `onSuccess` (`rx-declare --why`: "the record it is in
  goes where it is not followed"). A parameter that is itself a function
  keeps the pure default, for the reason above. *And an action is judged as
  a closure is:* given where a declared fn's callback is pure — a function
  parameter or an option's field with no word (since 2026-12-02 whatever it
  answers) — an action
  or what holds one is `REACTIVE_WRITE_IN_OWNED_SCOPE`, as it is at a JS
  component's prop; where a handler is taken, both are accepted. (A closure
  given to `useMutation`'s `onSuccess` was refused and the same callback
  written as an action accepted: one mistake with two answers, N6.) A
  position the row does not type as a function — `options: object`, a
  field of a type it names — says nothing of an action, and takes it: a
  record of handlers handed on to the JavaScript it wraps
  (`create(primitive, options)` in examples/rx-ui-sdk) was refused by the
  first cut of this, and is as it was. An import with no declaration is as
  it was too: nothing types its parameters.
  *What `rx-declare` writes for it:* what a callback answers where
  TypeScript resolves it to nothing — through the library's aliases
  (`MaybePromise<unknown>`), a union of function types, a conditional, an
  overload — as that (`=> void`, `=> unknown`), in place of the result's
  place (`ReturnType<…>`) or the library's name for it, which the checker
  read as a value: Kobalte's Select and Combobox `onChange` and Formisch's
  `<Form onSubmit>` were refused on drafts for it. And for a parameter whose
  options type the row names, the fields of that type that are functions
  answering nothing, in a record after the type (`& { onSuccess?: (...args:
  Parameters<…>) => unknown }`, its parameters by their place). These are types,
  as TypeScript resolves them, not words: no `handler` is written, and a
  field that answers a value is left to the type. `ref/overlay.cases.json`;
  the second review's k-probes (30 programs, both checkers).
  The name's reading (SC-4, `on…`) is kept for a prop the declaration does not
  type as a function or does not name, for `.rx` components and for elements.
  `ref` is a handler on an element (07 §4), whatever it is passed; on a
  component it is a prop as any other.
  *An action there too (2026-11-29).* An action — or what holds one: a
  record of actions, a handler prop handed on — given to a JS component's
  prop that is pure by the table above is `REACTIVE_WRITE_IN_OWNED_SCOPE`, as
  a statement closure there is: the library calls it while it computes, and
  Solid refuses an action called in an owned scope
  (`ACTION_CALLED_IN_OWNED_SCOPE`, `core/action.ts`) as it refuses the write.
  Both diagnostics name the declaration that types the prop and the word that
  says otherwise (`handler`), and where to write it: in the project's own
  `rx-types/` when the declaration is a draft (`node_modules/.rx-types` is
  written again).
  *Printed whole (2026-12-05, re-check 10's B).* "In a copy of the row in the project's rx-types/" was no spelling to
  paste: a component's row is long, and a copy goes stale. Over a draft, or a package's own declaration, the word is
  said in the project's `extend` row, which states no type (MO-8y): `extend component SolidFlow(props: { onNodeClick:
  handler })` in `rx-types/@dschz/solid-flow.d.rx`; in a project's own row, where it goes, "write `handler` after
  `onNodeClick?:` in the record of props, in SolidFlow's row, in rx-types/…". `compiler/test/corpus.mjs`'s `prop` shape
  gives a closure that writes to every callback prop of every component row of the benchmark (145 trials: 119 taken as
  they are, 26 that the row types to answer a value refused and pasted through; 27 had no spelling to paste at 9330f456).
- **MO-10i (A library's drafts).** Some libraries hand a callback a value to
  change in place (Solid's store setter). A declaration marks that callback's
  parameter `draft`, on a fn's parameter or on a function part of its result:
  `(update: (draft state: T) => T | void) => void`. In the closure a path of
  it is written with `:=` (ST-3), an updater included (W-6, its place
  evaluated once); the draft itself is not reassigned, and the callback
  returns a new value instead. Every other path write stays
  `WRITE_TO_NON_SOURCE`. `draft` says the library hands out plain data:
  arrays, plain objects, Maps, Sets. **A draft is a place, not a value:**
  1. *Its name stands only in its own callback.* A closure made inside may run
     later, so it may not name the draft (`DRAFT_ESCAPES`), but for a path's
     updater, applied where it is written. The callback has no `await`. A turn
     of `for (const t of d.items)` is a place of the draft.
  2. *A read of it is a copy.* Wherever a draft, a path below it or what a
     method called on one answers is read as a value, the compiled code copies
     it (`__rt.copy`: arrays, plain objects, Maps and Sets through, an
     iterator run to its end; a primitive, a function, a Date and a class's
     instance as they are). Not copied: what goes straight back to the library
     (a value written to a path, the callback's result, an argument of the
     draft's own method), and what an operator makes a primitive of. A local
     bound to a read is a copy, so its paths are not written
     (`WRITE_TO_NON_SOURCE`). *Kept (revisited 2026-11-29):* `let t =
     d.items.find(…); t.done := true` stays refused — its message gives the
     two forms that write the place (`let i = d.items.findIndex(…);
     d.items[i].done := …`, and `for (const t of d.items) { if (…) { t.done
     := … } }`). Accepting it would make a `let` bound to a draft's read a
     place, as a loop's turn is, and not a copy: the checker would hold such
     a local to rule 1 (no closure names it), refuse its reassignment (a
     local written `:=` later is no place), and both emitters would stop
     copying it and copy each read of it instead — the copy rule's one
     guarantee (no value `.rx` holds outlives the callback as the library's
     object) proven per local where it is now true by construction, for a
     shape the two forms above already write.
  3. *The function that hands it is called by its own name, with the callback
     written in the call.* That name is not passed, stored or renamed; a
     result holding one is read a part at a time. The argument is a closure
     literal, or a *named callback*: a closure bound by an equation or local
     whose name, **by its binding** (a sibling's local of the same name is
     another), is written only as that argument of such calls. Every other use
     of a draft callback's name is `DRAFT_ESCAPES`. Such a call's callee is the
     function's own name or a field of a name bound to a result whose part
     hands the draft (`thing.set(bump)`, with `thing = createThing(…)`;
     2026-11-29: a named callback was read only where the callee was a plain
     name — given to `thing.set` it was `DRAFT_ESCAPES`, the known limit kept
     since 2026-11-22; S-module-25). A deeper path (`a.b.set(bump)`) or a
     computed key is not such a call, and the closure literal is written
     there.
  4. *What is called on a draft is a method of plain data, by name:*

     | methods | what the call is |
     | --- | --- |
     | `push` `pop` `shift` `unshift` `splice` `reverse` `fill` `copyWithin` `set` `add` `delete` `clear` | a write of the draft: its arguments go to the library as they are |
     | `includes` `indexOf` `lastIndexOf` `at` `slice` `concat` `join` `flat` `with` `toReversed` `toSpliced` `get` `has` `valueOf` `toString` `toLocaleString` `hasOwnProperty`, and a string's or a number's (`trim`, `split`, `toFixed`, …) | a read: what it answers is a copy where it is kept |
     | `keys` `values` `entries` | a read whose answer is an iterator: kept, it is run to its end, over copies |
     | `forEach` `map` `filter` `find` `findIndex` `findLast` `findLastIndex` `some` `every` `flatMap` `reduce` `reduceRight` `sort` `toSorted` | calls the closure written in the call, now; its parameters are places of the draft, with rules 1 and 2 |

     Any other method, a method named by a key the checker cannot read, and a
     function made elsewhere given to one that calls it are `DRAFT_ESCAPES`.

  **A draft given to JS.** A fn's parameter may be declared `draft`: `export
  fn moveItem(draft list: T[], from: number, to: number): void` changes it in
  place during the call and keeps nothing. A draft's path is given to it as it
  is, and the call is a write of the draft. It may be given a draft or a value
  the code made itself; a source's value, an equation's, a prop, a provision
  and a store read beside its setter are `MUTATION_IN_PLACE` (02 W-1a). Such a
  fn is not `pure` (a parse error). A parameter not marked is lent a copy
  (`__rt.copy`, the call `__rt.lent`); in a development build (Solid's
  `DEV`) a change the fn made to it is thrown when the call returns, naming
  the fn.
  *A source given to JS (2026-11-29).* That held for a draft only: a
  source's value — or a path of it, or of the props — given to a parameter
  not marked was the store's own object (`__rt.snapshot` in a handler), so
  a helper that sorted it in place was accepted by every checker and its
  change dropped by Solid with a warning of its own (newcomer test 2,
  entry 8). It is now lent as it is (`__rt.lendState`, no copy: a read of
  state is the program's to read, and a list of ten thousand rows is not
  copied for each call) behind the same guard, which in a development build
  refuses a change and says what to write: a copy changed and written back
  (`let v = [...xs]; sortInPlace(v); xs := v`), or the parameter declared
  `draft` and called in a write's updater. The production build is
  unchanged. *Not static:* that a JS fn changes what it is given is the
  code's to show, and the words a tool reads (`compiler/words`) prove none:
  `draft` is a person's word (none was proven over 205 modules of npm,
  2026-11-26), so an unmarked parameter is not refused where it is given.
  `compiler/test/confined.mjs` runs it (with the guard taken out, only
  Solid's `STORE_WRITE_OUTSIDE_SETTER` is said).
  *The guard changed what correct programs did (2026-11-30, from the
  fourth review's N4-3) — decided.* It was a `Proxy` around what was lent,
  in a development build only, over the store's own proxy in both: a
  correct program did otherwise in the two builds and otherwise than plain
  Solid. `structuredClone(x)` in a helper threw `DataCloneError` (so would
  `postMessage`, IndexedDB's `put`, `history.pushState`: anything that
  clones) — in production too, measured: the store's proxy is no more
  clonable than the guard's — and a row a helper answered as it was given
  (`same(row)`, any `find`-shaped helper), written to a second path, was
  lost without a sound. Now the call of a JS fn whose arguments are lent is
  the runtime's (`__rt.lent(f, "f", kinds, …args)`), and the fn is given
  plain values: a source's or a prop's value is Solid's `deep(v)` —
  `snapshot`'s value (the store's own objects where nothing was written
  since, a copy of a part that was, Solid's documented way to hand a store
  to code that clones it), which in reactive scope also reads all of it,
  as a fn that reads it whole needs (the proxy tracked what the fn read;
  this tracks everything reachable: an equation over a JS fn may run more
  often, never less) — and a draft's read is a copy, as before. In a
  development build, what each lent argument holds is read before the call
  (arrays, plain records, Maps and Sets; 16 deep and 10,000 entries in all
  — past that it is not read) and again when the call returns; a change is
  put back (the state is as the program's writes left it) and thrown,
  naming the fn, the argument, the place and what to write instead (`at
  [0] (another object put there)`, `at .tags (its length 1 → 2)`). What a
  fn keeps and changes after it returns (a timer) is not seen: the Proxy
  saw that, and it is the one loss. In production a change a helper makes
  lands in Solid's snapshot (the store's own object where it was not
  written: Solid's contract for `snapshot`, which the checker cannot
  enforce on JavaScript), where before it was dropped by the store's
  proxy. `compiler/test/confined.mjs` runs the review's programs (r4
  `cost/p07`, `srt/a4h`) in Solid's development and production builds:
  the same frames in both, nothing on the console.
  *Lent by where the value comes from, not by its spelling (2026-12-01, the
  fifth review's N5-1) — decided.* That held only where the argument was a
  source or a prop as written. An equation over a source (`sorted =
  todos.toSorted(…)`), `todos.map((t) => t)`, a row, a list or a record
  written around a source (`{ type, items }`, `[todos]`) or a field inside
  one reached JavaScript as Solid's store proxies, in both builds: what
  clones threw `DataCloneError` (r5/cost/n15's `pushHistory({ nums, at })`,
  `worker.postMessage({ type, items })`), and a helper's change through them
  got Solid's generic warning in dev and was lost in production (r5/s/g13).
  Now every argument that *may hold the program's state* is lent, wherever
  it is nested. Which arguments may hold state is read from where the value
  comes from (both emitters' `mayHold`, the W-1a question asked at names, as
  the emitter sees them): a source, a prop, a `.rx` equation made from one
  (a keyed equation is a store), a local, a parameter, a loop's turn, a
  context's value, what a `.rx` fn or a built-in answers of what it is
  given, and a list, a record, a field or an arm made from one — what the
  emitter cannot tell apart is state, W-1a's default-deny. What may not:
  a literal, a template, an operator's primitive, a closure (what it
  answers is R5's, listed), and what JavaScript answers or holds (a JS
  fn's call, a JS import, a library's result, a method of a JavaScript
  object — W-1a's `js` origins: a library's own store goes back to it as
  it is). The calls that hand JavaScript what they are given are a JS
  fn's (`__rt.lent`) and, now, a method of a JavaScript object
  (`__rt.lentOn(o, "send", how, "ws.send", kinds, …)`: an object a JS fn
  answered, a JS import, a library's result); a method called on a value
  that may be the state's is the language's own (`xs.indexOf(row)`,
  `s.includes(q)`), and where a handler runs (imperative scope, where
  JavaScript is told to keep or send) the runtime asks which it is: a
  primitive, a list, a plain record or a store is given its arguments as
  they are, any other object is lent them. A view or an equation sends and
  keeps nothing (that is io, IO-2), so there a method of a value that may be
  the state's is printed as written (and a list's `includes` in a view costs
  nothing more). Each argument's kind is one letter: `s` a
  source's or a prop's value as written, `e` a value made from the state,
  `l` a list or a record written at the call around one, `d` a draft's
  copy. Each of `s`, `e`, `l` is given as Solid's plain value of it in both
  builds (`plainOf`: every store it holds, anywhere in a list or a plain
  record, is `deep`'s value of that store, and a list or a record that
  holds one is copied around it; a class's instance, a Date, a Map, a DOM
  node and a library's object are themselves), so a record around a source
  clones as the source does. The development build's check reads each
  lent argument as before, and a list or a record written at the call is
  the call's own (a change to it is none; what it holds is read). The
  message for an `e`/`l` argument says it is a value made from the state
  and names the write to make. The check now also reads a Date's time
  value (a `Date` changed in place inside a source's record was silent,
  r5/s/g04: `its time, 1970-… → 2000-…: a Date changed in place`), and
  where it meets its bound (16 levels, 10,000 entries) with more to read
  it warns, once a callee, that a change below is not seen (it was silent,
  r5/s/g02). *Production cost, measured* (2026-12-01, Chromium, Solid's
  production build, a JS helper timing the call from just before the
  arguments are evaluated to its own first line, 40 calls a side, two
  takes, load 3–11): lending an equation over a source of rows, or a record
  around it, costs what lending the source itself always did — Solid's
  `deep` of each row, about 1 µs a row: 1,000 rows 1.0–1.2 ms a call
  (before: 0, the proxy was handed over), 10,000 rows 9.6–12.9 ms (before:
  0); the source given directly, unchanged, 0.9 and 8.7–12.4 ms. It is paid
  only where a handler hands JavaScript the state; a helper that needs only
  a part is given the part. *Production, until 2026-12-01:* a
  helper's change in place landed in Solid's snapshot — the store's own
  objects where nothing was written since — unseen by the view (r5/s/g05,
  g07: the view keeps `a`, a later clone reads `a,x`); the development
  build's error was the one place that mistake was told (known limit R10,
  closed by *Lending, step 1*, below: the callee is handed a copy). *By what
  the callee is (2026-12-01, the sixth review's N6-2) — decided.* G lent
  what a JS fn's name or a JavaScript object's method was given, and every
  other way to reach a JS fn handed it the store's proxies, in both builds
  (r6/s/L1: `todos.map(cloneable)`, `todos.forEach(record)`, `let g =
  cloneable; g(todos)`, `pick()(todos)`, `(flag ? cloneable : other)(todos)`,
  `fns[0](todos)`, `let b = makeBox(); b.put(todos)` — `DataCloneError`
  from each; L2: `todos.forEach(tagRow)` only Solid's generic warning in
  dev, lost in production). Both emitters now ask what the callee is by
  where it comes from (`jsOrigin`/`js_origin`, W-1a's question asked of the
  callee): a JS import its declaration does not say is no function, a part
  of a JavaScript object, what a JS fn answers, a `let` local or an equation
  made from one. A callee that is JavaScript's so is lent what it is given
  — `__rt.lent`, and `__rt.lentOn` for an item of a JavaScript list or
  object (its `this` kept); a `let` that holds what JavaScript made is
  JavaScript's receiver (`b.put(todos)` is `lentOn`). A JavaScript function
  the language calls is lent where it enters: given to a list's own method
  (`map`, `forEach`, `filter`, `find`, `some`, `every`, `flatMap`,
  `reduce`, `toSorted`, …: `__rt.lendEach`, which runs the method on the
  list as it is — what it answers holds the list's own rows — and gives the
  function each row's plain value, made once for the call, O(n), and in a
  development build reads the rows before and after), to a `.rx` fn, a
  closure, a built-in or a `.rx` component's prop, or picked by `?:`/`??`
  as the callee (`__rt.lendFn`, one wrapper a function, so a listener added
  with it is removed with it) — and, since 2026-12-02 (the seventh review's
  N7-2), written into a value the program makes: an item of a list or a
  field of a record written out (`let h = { f: cloneable }`, `[cloneable][0]`,
  a list of commands `[{ label, run: exportJson }]`, a prop's record `<Kid
  api={{ save }} />`), what a `.rx` context is provided (`provide svc = {
  save: putNote }`, `provide fnctx = cloneable`) and what a `.rx` fn answers
  (`fn chooser(b) => b ? cloneable : other`). Each was given Solid's
  proxies in both builds (r7/s/N1-lend7, N1b, N1c: `DataCloneError` from
  each of nine spellings), and the seventh review's notes app, whose
  IndexedDB service is provided by context, failed on its first save. *Not
  where the literal is handed whole to JavaScript* (an argument of a JS fn,
  a JS component's prop, a JS context's value: MO-10f): the function there
  is JavaScript's own, given back as it was. *Decided (2026-12-02):* the
  wrapper is a function of its own, so `c.run == exportJson`, where `c` is a
  row of such a list, is false — what holds the function is the language's,
  and so is what it holds; a program that compares functions by identity
  compares the program's own (`lendFn` answers the same wrapper for the same
  function, so two rows that hold one function still compare equal). *Not
  by its spelling alone: a callee whose
  origin is not known is not lent.* A `.rx` closure given the plain value
  of a row would compare it with the store's (`==`, `indexOf`, a `Map`'s
  key) and find nothing where a row was edited — the decision's "where the
  callee's origin cannot be known, lend" is met by lending each JavaScript
  function where it enters the language's values, so that what reaches a
  parameter, a prop or a list's item unknown is lent if it is JavaScript's
  and given the state as it is if it is the program's own. *Still given as
  written:* an argument after a spread (`f(...xs)`); a JavaScript function
  that reaches the language inside a record or a list JavaScript made and
  is called from there by `.rx` code through a `.rx` value
  (`opts.onSave(rows)` where `opts` is a parameter holding what a library
  answered) — each is uncommon. *Production cost, measured* (2026-12-01,
  Chromium, Solid's production build, a handler `let r = todos.map(format)`
  timed by a JS helper around it, 21 calls a side, two takes, load 10–20;
  the control is the same program built by 166385a2): medians 1,000 rows
  1.1–1.2 ms (before 0.2), 10,000 rows 11–15 ms (before 1.8–1.9), 50,000
  rows 57–60 ms (before 11–12) — the `deep` of the list and the map of its
  rows, about 1 µs a row, the price of lending the source itself; the same
  map written with a closure, `todos.map((t) => t.name)`, is unchanged (it
  lends nothing). In a view or an equation the lent form also reads all of
  the list (`deep` tracks what it reads), so it is computed again where any
  field of any row changes. `__rt.lendFn` costs a row's `deep` for each row
  it is called with.
  *The call's own record (2026-12-01, the sixth review's N6-3).* A list or
  a record written at the call (`l`) is the call's own, and so is every
  list or record written in it: of it the development build reads only
  what it holds of a store — each store's plain value, where it was met.
  `send({ rows: todos, opts: {} })` whose helper fills in `opts.tries` threw
  in development and ran in production (r6/s/L3); it runs in both now, and
  a helper that pushes into `rows` is still the guard's error. Given up: a
  change in place to an equation's list nested in such a literal (`{ list:
  sorted }`, not a store's data) is not told in development; the equation
  given alone (`e`) still is. `compiler/test/confined.mjs` runs `[x]`, `{ items: x }`,
  a nested field, an equation, `.map((t) => t)`, a row and a JS object's
  method given `{ type, items }` through `structuredClone` in both builds,
  and a helper's change through an equation and through a list around it
  (with the marking taken out of the crate's emitter, 3 of its checks fail:
  six `DataCloneError`s in each build, and only Solid's warning).
  *Lending, step 1: a copy of its own, and no walk where nothing tracks
  (2026-12-01; known limit R10 closed) — decided.* What was lent was
  Solid's `deep(store)`: the store's own objects wherever nothing was
  written since (Solid's contract for `snapshot` and `deep`), so in
  production a helper's change in place landed in the store's data behind
  its signals — the view kept the old frame, and the next thing that read
  the data raw (a lend, a save, a `postMessage`) sent the change (R10).
  The entry kept it for the cost of a copy. Measured, that reason does not
  hold: `deep` is a walk that subscribes the caller to every row, then
  `snapshot`; the walk is the larger part of the time, and a handler has
  no use for it — without it, and with a full copy for the callee, a
  handler's lend costs half of what it did. So, in every runtime
  (`plainOf`):
  - *where nothing tracks the call* — a handler, an action, an effect's
    apply, a component's body — a store's plain value is `snapshot(store)`,
    the same value without the walk (it subscribed nothing there); where a
    computation is tracking — an equation over a JS fn, a view's hole — it
    is `deep(store)` as before, whose walk is what computes the equation
    again when any row changes;
  - *what is handed over is a copy of that value* (lists and plain records
    all the way down; a Date, a Map, an instance, a DOM node itself, as
    `plainOf` leaves them), so a change the callee makes in place — in the
    call, or later to what it kept — is in its copy and never in the
    store's data.
  *In both builds, not production alone.* The development guard needs no
  store data to compare against: it reads what was lent before the call
  and after, copy or not, and its error is as it was (the callee, the
  argument, the place, the write to make). And a copy in one build only
  would make the two differ again where N4-3 made them agree. Measured
  (Chromium, both builds, eef62e69 against this): a row a helper answers
  as it was given, written to a second path (`st.cur := same(st.rows[0])`),
  then the row written (`st.rows[0].n := …`). Before, in both builds: where
  the row had never been written, `same` was handed the store's own
  object, and the two paths were then one object (06 ST-2: the write
  showed under both, `6 6`); where the row had been written once before,
  `same` was handed Solid's copy of it, and they were two (`6 7`) — which
  of the two a program got depended on its history. A copy in production
  alone would have left the first case `6 6` in development and `5 6` in
  production. Now, in both builds and whatever was written before: what
  JavaScript answers of what it was lent is a value of its own, never a
  second name for a row of the state (`5 6`; `6 7`). C-3's reading of such
  a write as a link is default-deny, and stays.
  *The server.* Solid's server build has no proxies: a store there is its
  state, `plainOf` meets no store, and `deep` answers its argument; the
  runtime's code is the same, and nothing changes there. A JS fn that
  changes a source's value in place during a server render changes the
  request's own state, which that render then shows: UNMEASURED, in either
  build, and not R10 — nothing there is behind a signal.
  *Measured* (2026-12-01, Chromium, Solid's production build, eef62e69
  against this, a JS helper timing the calls from inside the handler, 21
  samples a way, three takes a side run by turns, 1-minute load 7–12;
  rows of `{ id, title, done, price, tags: [2] }`; median of the takes'
  medians, ms a call, at 1,000 / 10,000 / 50,000 rows). *Where nothing
  tracks* (a handler): the source given, `sink(todos)`, 0.77 → 0.40, 8.8 →
  4.3, 46.8 → 25.1 (0.49–0.54 of before); a record around it, the same; an
  equation over it, `sink(sorted)`, 0.89 → 0.55, 9.3 → 5.5, 46.5 → 31.4;
  a list's own method given a JS fn, `todos.map(format)`, 1.00 → 0.60,
  10.9 → 7.0, 60.1 → 39.0. After one row was written the numbers are the
  same within 5%. *Where a computation tracks* (an equation over a JS fn,
  `sum = total(todos)`, computed again after one row's write): 0.70 →
  0.85, 8.0 → 9.8, 43.0 → 55.7 (1.21–1.30 of before) — the walk is needed
  there and the copy is added to it: about 0.2 µs a row, a quarter of
  `deep`'s, not the few per cent a Node benchmark had suggested. That is
  the price of closing R10 inside an equation; the way to get it back is
  step 2 of the design study (a frozen copy kept beside the source), not
  taken here).
  *Still open:* an equation's own list is no store, so `addTo({ list:
  sorted })` (R13) and, in production, `addTo(sorted)` hand the callee the
  equation's array: telling it from a literal the callee may fill needs
  each field of a call's record marked by origin in both emitters, and is
  not taken with this step. `compiler/test/lending.mjs` holds R10 (its last
  section: the reviews' four programs, the store's data read raw after
  each change; with `LEND_TOOLS` on eef62e69 its production check fails:
  the data holds `a,x`, the names reversed, three pushes in one row).
  *The guard's own fix (2026-12-01; the honest-words round, part A) —
  decided.* The guard's message prints the write to make instead, `let v
  = [...xs]; f(v); xs := v`, and until this round the guard refused that
  very program in development: the local `v` was a value made from the
  state (kind `e`), so what it was lent was read before the call and after
  and the change `f` was given it to make was the error. In production it
  worked for a list of primitives only: for a list of rows `f` was lent a
  list of its own around the rows' plain values, and `xs := v` wrote `v`
  unchanged. Both emitters now tell a container the handler made to be
  filled from a value of the state, by where it comes from: a `let` local
  whose value where it is declared is a list or a record written out
  (`[...xs]`, `{ ...st }`) or what a list's copying method answers of a
  value of the language's (`slice`, `concat`, `toSorted`, `toReversed`,
  `toSpliced`, `filter`, `with`), and which nothing writes again after its
  `let` — a whole write or a path's, in a statement or a closure's body
  (`written_again`; a local written again may hold anything, and that one
  keeps kind `e`). Such a local is lent as itself (kind `o`, in the three
  runtimes `ownIn`): what it holds of a store is put in it, in place, as
  its own copy (`plainOf`), and nothing in it is read by the guard — it is
  the handler's, and what the callee changes of it is what the next write
  reads. A value that turns out not to be such a container (a store, an
  instance) is lent as `e` is. *Why not change the message instead:* the
  other spelling it prints, a `draft` parameter, needs a `.d.rx` row and a
  write's updater; the copy-and-write-back is the one a person types
  first, and plain Solid writes it the same way (`const v = [...xs];
  f(v); setXs(v)`). *Why not reach equations' values too (R13):* a local
  written out is a container nobody else holds by construction; an
  equation's array is the memo's, and telling it apart at a call is the
  question R13 leaves open. `compiler/test/pasted.mjs` (*the development
  guard's own printed fix*) takes the message from the page as the
  development build throws it for `pushTo(names)` and `pushTo(rows)`,
  pastes its spelling in place of each call, and runs the program in both
  builds (`b,a,x | 1,9`, nothing on the console); on 60e12a5e it fails
  (development: the guard's error twice, the view unchanged; production:
  `b,a,x | 1` — the row never came back).
  *Guarantee:* no value `.rx` holds after the callback returns is the
  library's draft or a live part of it, and no `.rx` code names it then.
- **MO-10k (Confined values).** The rules that keep a value where the checker
  sees what is done with it are local and syntactic:
  - *A place is not a value:* a draft (MO-10i) and a result with held fields
    (MO-10f, MO-10l) are restricted by where their name is written.
  - *By mention:* an instance a primitive made (E-10, E-5a) **may be, or hold
    a part of,** an expression that mentions its name or a name bound to such
    an expression: an equation's or local's value, a destructured part, the
    list a `for` row or loop variable goes through, an effect's `$n`, a
    parameter of a closure handed it in the same call or of a fn, action or
    named closure of this module called with it, what such a fn returns. A
    mention does not count where what is written cannot be handed on: an
    operand of an operator that makes a primitive, a template, a condition, a
    key, the argument of `len`, `str`, `sum`, `every` or `indexOf`; a closure
    gives what it returns. Where what is written names one slot of a literal,
    to that slot alone. A call's result may be anything it was given.
  - *Names, not runs:* a name is followed to the expression it is bound to, a
    parameter to the arguments its calls pass, a call to what its body may
    return. Each step over-approximates; none reads a type or runs anything.
  - *A closed set of operations for each kind.* A result with held fields:
    read a declared field, call a declared function field, another name,
    compare, test (else `RESULT_AS_VALUE`). A draft: MO-10i's (else
    `DRAFT_ESCAPES`). An instance: name it, pass it whole; a read of what may
    change, a method's answer included, is `SNAPSHOT_ARGUMENT` or
    `SNAPSHOT_KEPT` (`peek` says the read is once).
  - The declared type is read as text, a step at a time: a field of a record,
    what a function answers, an element of an array. A type the text does not
    spell out says nothing, and the strict reading stands; a part declared a
    primitive (`title: string`) holds no part of the value.
  - *The JS boundary:* a `pure` fn keeps nothing and hands what it is given
    back only as its result; an io fn, a method, and anything the checker
    cannot name may keep it. Nothing about JS is inferred.

## MO-11 — Solid components and routers

A Solid component is a JS function from props to a view. Its declaration says
so, and `.rx` applies it as it applies its own. A JS function may also hand
back a component, and either may take components as values where the
declaration asks for them. Nothing is added at run time.

```rx
// router.d.rx, beside ./router.js
export context router
export type RouteDefinition = { path?: string; component?: Component; children?: RouteDefinition[] }
export pure fn createRouter(config: { routes: RouteDefinition[] }): Component provides(router) nests(children in component)
export pure fn useParams(): Record<string, string> uses(router)
```

```rx
import { createRouter, useParams } from "./router.js"
import { fetchPerson, NotFound } from "./people.js"

component Layout(props) {
  <nav><a href="/people/1">Ann</a></nav>
  <main>{props.children}</main>
}
component Person() {
  params = useParams()                      // once, in the page's region (MO-10a); params.id tracks
  person = await fetchPerson(params.id)     // asked again when the param changes
  errored fallback(e: NotFound) { <p>{e.message}</p> } {
    loading fallback { <p>loading…</p> } { <h1>{person.name}</h1> }
  }
}
Router = createRouter({ routes: [{ path: "/", component: Layout, children: [{ path: "/people/:id", component: Person }] }] })

export default component App() {
  <Router />
}
```

- **MO-11a (Declared components).** `export component Link(props: { href:
  string; children?: View })`. Each field is a TypeScript type (TY-4b):
  `View` for a view (07 §6), `Component` or `Component<P>` for a component
  value (MO-11c). A field may start with `catches(…)`, what the component
  discharges for it (MO-3). `readonly` before a field is TypeScript's modifier
  and no part of its name. After the props, `fails(…)` says what escapes its
  root and `shape(…)` what SV-7d needs; absent, each is empty. With no
  children the application lowers to JSX's `<X />`, with no `children` prop.
  A JS import applied without a declaration is `UNKNOWN_COMPONENT`.
- **MO-11b (What the checks see).** A declared component is one step of the
  static application tree, with its declaration as its summary: an argument's
  failures, and its children's (RG-4c), continue at the application unless
  the field `catches` them, an undeclared prop's included. What its own body
  reads is outside the graph (CN-3b): its pending is not seen, and its
  failures only where `fails(…)` names them.
- **MO-11c (Components as values).** A component named with a capital as its
  tag would be, declared here or imported, may be
  - the value of a JS component's prop whose declared type is `Component`,
    alone or in a union;
  - anywhere inside the record and array literals given to a prop whose
    declared type **holds** a `Component` (a field of a record, an element of
    an array or tuple, the last argument of `Record`, `Array`, `Partial`,
    `Readonly`, `Required`, at any depth, never inside a function type);
  - anywhere inside the literals of a factory's arguments (MO-11f), or of a JS
    fn's (MO-11s, MO-11u).

  Elsewhere it is `COMPONENT_AS_VALUE`: `.rx` has no way to apply a value. It
  is checked as applied there, with no arguments, among the application's
  children (for a factory, of every application of the made component): what
  escapes it, the provisions it uses, its first load (CN-3d) and its content
  model (SV-7d), on every path, whether or not the library renders it. Its
  props are the library's and carry no rows.
  *The literal by a name.* An equation whose right side is a record or array
  literal with components in it is read as that literal where its name is the
  whole value of a prop that holds components, on one condition: **every
  mention of the name is such a prop.** A mention is the name's by its scope
  (another binding of the spelling, in a sibling component or a loop, is
  another name); one the checker does not resolve as such a prop (a callee, a
  path, an argument, a spread, another equation), none at all, or an export
  makes the binding `COMPONENT_AS_VALUE`, with which it was. A computed
  expression is no literal. A factory's and a fn's arguments keep the literal
  at the call.
- **MO-11d (Hooks)** are MO-10's primitives, called once in the component's
  region. One called with no provider above throws at run time, unless its
  declaration names its context: then it is `CONTEXT_NOT_FOUND` (MO-12).
- **MO-11e (Route data)** is an `await` equation over the route's params, in
  its component. A change of `params.id` is a new question, held as any
  re-ask is (H-2). A route's `preload` is a closure handed to JS (MO-10e).
- **MO-11f (Component factories).** A JS fn whose declared result is
  `Component` hands back a component. Its call is an instantiation (MO-10a),
  bound once, and the bound name is a component, applied in a view and never
  read as a value. For SV-7d the made component has no element of its own.
- **MO-11g (JS calls inside a factory's arguments).** A call, among a
  factory's argument literals, of a JS fn that is `pure` and makes nothing
  hands its arguments on: the components in them are values there too. An io
  fn, or one that instantiates, may keep or render what it is given, so its
  components take the cautious placement (MO-11s) wherever it is written; so
  do those of any such call bound on its own.
- **MO-11h (Typed params).** A page declares the params it reads as a prop.
  Whether a route's path supplies them is TypeScript's question, asked by the
  library's types where the table is written (MO-8d, TY-1d). The checker
  learns nothing of path syntax.
- **MO-11i (Nested values).** `nests(kids in inside)` on a fn that hands back
  a `Component`: the component at a record's `inside` field renders the
  entries under its `kids` field among its own children. The checker applies
  that record's component with the nested values as its children, so a
  layout's `errored`, `loading` and `provide` above `props.children` reach its
  routes, and its content model holds them. Sibling records stay siblings. A
  component given children this way that renders none (no `{props.children}`;
  in a host's view, no component the host renders through either, MO-14f) is
  `NESTED_NOT_RENDERED`. On a fn that hands back no `Component` it is a parse
  error.
- **MO-11j (An exported factory's component).** `export Router =
  createRouter({ … })` has the signature of a component whose view is `<Router
  />` in the making module: `export component Router(props: {}) made
  fails(Error) uses(./theme.rx#theme) shape(roots h1)`. `made` says it is a JS
  component: an importer applies it as JSX's `<X />`, with no `children` prop.
  It is exported as the component it is, not an accessor (CP-4b).
- **MO-11k (Render props).** A declared component whose `children` field is
  typed as a function giving a `View` (`children: (item: T, index: number) =>
  View`) takes a view lambda as the application's only child:
  `<VirtualList items={rows}>{view (row, i) { … }}</VirtualList>`. Its
  parameters are values; its body is a reactive block, declarations then a
  view, owned where the component calls it, and checked as the application's
  children. Other children of such a component are `VIEW_FN_EXPECTED`; one
  marked optional may be left out. A render prop under another name is a named
  view lambda among the children, `{view header (n) { … }}`. A view lambda
  anywhere else, or naming a prop not so typed, is `VIEW_FN_MISPLACED`. An
  `.rx` component takes one by RG-4c.
  *A typed parameter (2026-12-01, the sixth review's N6-10).* `view (r:
  Row) { … }` was a bare "expected '}'"; it now says that a render prop's
  parameters are names alone, typed by the component's prop (`children:
  (r: Row) => View`), and to write `view (r) { … }`.
  *A component a JS factory made (2026-12-02, the cold start's N4).* `Router =
  createRouter(…)`, then `<Router>{view (p) { … }}</Router>` (the router
  README's root layout): the made component takes what the factory's row
  hands back, a `Component` with no `children` function, so the view lambda
  is `VIEW_FN_MISPLACED`, and the message names the factory and what to
  write — where its row says `nests(kids in inside)`, a record around the
  others, `{ inside: Layout, kids: [ … ] }`, with `Layout` showing
  `{props.children}`; else the component applied alone.
- **MO-11m (A made component's properties).** `Router.paths` is a value read in
  the module that made the component, and may be exported. The component
  itself stays one, applied and never a value.
- **MO-11q (Compound components).** A `.d.rx` declares each member of a JS
  object by its written name, `export component Dialog.Trigger(props: { … })
  uses(dialog)`. `import { Dialog }` binds each declared member as a component
  named as written (an alias renames the head), and `Dialog` itself as the
  component it is declared, else as a value. A member not declared is
  `UNKNOWN_COMPONENT`. An object exported under a lowercase name is imported
  under a capital to be applied: a tag that begins with a small letter and has
  a `.` is `UNKNOWN_COMPONENT` when its head is a name of the module or it has
  no `-`.
- **MO-11r (Placement).** A component a program gives a library is a value from
  the literal it is written in until the place the library renders it, and is
  checked once, as applied, **at that place**, under the boundaries, providers
  and content model there. Where that is, one table says; it is the whole of
  the placement vocabulary:

  | the component is | it is checked | rule |
  | --- | --- | --- |
  | a prop typed `Component`, or in a prop that holds one | among that application's children | MO-11c, DV-24 |
  | by name, in a prop typed `View` | the same | MO-11t |
  | a view lambda, for a prop typed as a function giving a view | the same, with its parameters | MO-11k |
  | in the arguments of a fn handing back a `Component` | inside the made component, where that is applied | MO-11f |
  | … in a record of one that `nests(children in component)` | each entry among its parent's component's children, there | MO-11i |
  | in the arguments of a fn that `renders(H)` | among H's children, at an application of H | MO-11u |
  | … and placed by the host declaration that renders through H | where the host's view places it | MO-14h |
  | in the arguments of a fn with no word, or of an undeclared one | under a root of its own, with nothing above | MO-11s |
  | named by a host declaration's view | where the view says | MO-14 |

- **MO-11s (The cautious placement).** A component given to a JS fn that says
  nothing of where it renders it (through record and array literals and the JS
  calls among them) is checked as applied under a root of its own, at the
  call, with no `errored`, `loading` or `provide` above it. It is the right
  reading of a library that mounts what it is given under its own root, and
  less than any owner gives. It does not cover a library that calls the
  component with *no owner at all*: no row describes that, and a declaration
  is not to say of such a fn that it takes a component. The content model is
  not checked against a parent it cannot know.
- **MO-11t (An element in a prop).** A prop of a declared JS component whose
  type is `View`, alone, optional or beside values (`string | View`), that is
  not `children`, a function giving a view (MO-11k) or a `Component`, takes a
  component by its name: `fallback={Empty}` is JSX's `fallback={<Empty />}`,
  applied with no arguments where the library reads the prop, and checked as
  MO-11c checks a component value. Only a name bound to a component, written
  alone: a computed one, a member and a call are `COMPONENT_AS_VALUE`. A view
  prop still takes a value that is a view (a string). An undeclared prop takes
  none.
- **MO-11u (Components a library renders beneath a component of its own).**
  `renders(H)` after a declared fn's signature names a component H the same
  file declares (a member by its written name): every component among the fn's
  arguments, found as MO-11s finds them, is rendered later, any number of
  times, *beneath an application of H*.

  ```rx
  export component Toaster(props: ToasterProps)
  export fn toast(message: View | (() => View), data?: ExternalToast): string | number renders(Toaster)
  export pure fn createRoute(options: RouteOptions): Route renders(RouterProvider)
  ```

  *What is checked.* Each such component, as applied with no arguments among
  H's children: what H `provides` and what is above a place the program
  applies H reach it, and H's own `uses` is credited too (what H reads is
  above H). With several places, which of them a call is for is the library's
  to say, so a need that one of them meets is let be (revised 2026-11-24; a
  call for the one without it then fails when it runs, as Solid's own does).
  What no place meets is the program's
  error, on the line of the call: `CONTEXT_NOT_FOUND`, `UNHANDLED_FAILURE`,
  `CLIENT_QUESTION_UNHELD` or `ASYNC_OUTSIDE_LOADING_BOUNDARY`. The content
  model is not checked against H.
  *No application in the program:* it is held to what H `uses` and `provides`,
  under a root of its own.
  *Across modules* the judgment is the program's, from signatures: a call is a
  row of its module (`export renders … from toast:7 …`, H's own `uses` and
  `provides` taken off); a component that applies H says where (`hosts(…)`:
  what is discharged and provided between H's children there and its root),
  and one that applies such a component carries its places on; the module's
  own `export hosts(…)` is for places it roots itself. The program's places
  are every module's own row and the components a JS host applies (CP-4d). A
  component given to such a fn that itself applies a host is a place wherever
  its own host renders it, composed to a fixed point. A module read by its
  signature (MO-9) is judged as its source is.
  *What the word does to the row.* Nothing else; a `pure` fn that says it is a
  constructor, so `instantiates` is inferred. On a fn that hands back a
  `Component`, and where the file declares no component H, it is `PARSE`.
  Siblings are placed side by side: a layout's regions are not credited to
  another page (MO-11i or MO-14 is what does that). No value is followed to H.
- **DV-24 (a component value is owned at its application).** Solid lets a
  library render a component value anywhere. MO-11c's check assumes it is
  rendered beneath the owner of the application it was passed to. A library
  that renders one under a root of its own escapes it (CN-3b), and Solid's
  run-time errors stand there. It is a claim of the component's row
  (`placement`), which `rx-verify` runs.

## MO-12 — JS contexts

A Solid library keeps its session state in a context: its hooks read it and
one of its components provides it. The words are the ones `.rx` contexts have
(RG-7b). Nothing is added at run time.

- **MO-12a (Declared).** `export context c` in a JS module's `.d.rx` names a
  context the JavaScript owns. It is named only by that file's `uses(…)` and
  `provides(…)`: it is not importable, and `.rx` cannot `use` or `provide` it.
  Its key is the declaration file's (`./router.d.rx#router`, MO-7). A word
  naming a context the file does not declare is `NOT_EXPORTED`.
- **MO-12b (Uses).** `uses(c)` on a fn: each call is a `use` of `c` where it is
  written, checked by RG-7b over the static application tree, through
  signatures. A fn that uses a context instantiates (MO-10a). On a declared
  component it is what the component itself needs from above.
- **MO-12c (Provides).** `provides(c)` on a declared component provides `c` to
  everything it renders: its children and every prop. On a fn that hands back
  a `Component`, the made component provides it to the components the call was
  given. On any other fn it is a parse error.
- **MO-12d (Provider order).** A provider that needs another above it says so
  with `uses(…)`; nested wrongly it is `CONTEXT_NOT_FOUND` like any use.
- **MO-12e (A context of another module).** `export context c from "<module>"`
  names the context `c` that the declaration of `<module>` declares, found as
  an import written in this file would be (MO-8a, MO-8k), under that
  declaration's key, followed through a module that takes it in turn. A name
  it does not declare, a module with no declaration, and a compiled `.rx`
  module are `NOT_EXPORTED`.

## MO-13 — Packages written in `.rx`

A library written in `.rx` is used by an `.rx` app, which is checked against
it as against a local module, and by a JavaScript or TypeScript Solid 2 app,
to which it is an ordinary Solid library. One build serves both. Its `.d.rx`
is the signature the compiler printed.

```text
@demo/rates/
  package.json            exports: Solid's conditions (MO-13e)
  dist/
    index.dom.js          the module, compiled for the browser (hydratable): a factory over the app
    index.ssr.js          the module, compiled for the server
    index.js              what `browser` and `default` resolve to: `__rx`, and each export for JavaScript
    index.server.js       what `node`, `deno` and `worker` resolve to: the same over index.ssr.js
    index.d.rx            the printed signature, `//@ signature index.rx …`   ← what an .rx app is checked against
    index.rx.d.ts         the types of the module's projection (13 TY-4c)      ← what an .rx app is typed by
    index.d.ts            the types of index.js                                ← what a .tsx app is typed by
    rx-prelude.d.ts       the types the projections are written with
```

- **MO-13a (The marker).** A `.d.rx` with a line `//@ signature <module>.rx …`
  before its first row (blank lines and comments alone may come before it) is
  the printed signature of a compiled `.rx` module. Wherever a JS import finds
  it as its declaration (MO-8a, MO-8k), it is read as MO-9b reads a signature,
  and the import is an `.rx` import in everything but its specifier: it
  resolves to the module the signature stands for (the path with `.rx` for
  `.d.rx`), known by its signature only. The compiler writes the marker on
  every signature it prints.
- **MO-13b (What the marker switches).** Every way the two notations differ,
  decided by the marker and by nothing else:

  | | a printed signature (marked; MO-9b) | a JS module's declaration (MO-8) |
  | --- | --- | --- |
  | `rejects(…)` absent on a fn | the fn returns nothing that rejects | `rejects(Error)` |
  | a fn's purity | `pure fn`; `io` among its rows is its result's (MO-9b) | `pure fn` is pure, `fn` is io |
  | `export source x … = …` / `:= …`, `export x: pending fails(E)` | a reactive name, read-only to the importer, with its rows; `=` a question, `:=` not | no such row: a JS value is `export const x: T`, never reactive |
  | `export action f` | an action: io, it never fails, `ACTION_CALLED_IN_OWNED_SCOPE` where called in reactive scope | no such row |
  | `export server fn f(a)` | a server function (12 SF-1), `server pure fn` when it is not io | `server` is a side: a JS function that exists on the server only (12 SF-5) |
  | `export error C(a, b)` | an `.rx` error class with its constructor's parameters | a JS class, with the fields sent to the client (SV-5a) |
  | `export context c: T = …` | an `.rx` context: importable, `use`d and `provide`d by the importer, with `source`, rows and whether it has a default | a context the JavaScript owns (MO-12a) |
  | `uses(…)`, `provides(…)`, `retains(…)` | context *keys*, relative to the signature's own module, of any module; `uses(loading)` is SV-7b's need | names of contexts the same file declares |
  | a component's props | the summary of MO-3, a row per prop: bare (rendered, discharging nothing), `catches(E)` / `catches(*)`, `provides(…)` for children (`apart(…)`: of those, what is not around every place they are shown in the component's own view, RG-7b), `unrendered`, `action go catches(…)`, `takes(…)`, `view` for a prop shown as a view (RG-4c; `view | View` where it takes plain content as well, `view?` optional), with its parameter's type and `value(…)`, the fields that hold no closure of the component's (O-3), and `f-at` in its `shape(…)`; no other types | TypeScript's fields, with the words of MO-8i on them |
  | after a component | `made`, `fails(E)`, `uses`, `retains(…)`, `hosts(…)`, `shape(roots …; closes-p; a; form; children-at …)` | `fails(E)`, `uses`, `provides`, `shape(T)` |
  | types | none: a row's types are the projection's, in the `.d.ts` beside it (MO-13d); `export type T` is a name, with what it stands for where that is a record or a view's type (`= { … }`, `= (r: T) => View`: RG-4c reads a view and a view's parameter through it) | the row's text is the module's `.d.ts` (13 TY-4b) |
  | an optional parameter `b?: T` | a trailing value parameter of the fn (E-9a) | MO-8d |
  | type parameters | a fn's, a component's and an exported type's, as written (07 §2): `export component List<T>(props: { … })`, `export type Item<T> = { v: T }`. A fn's and a component's are read by `rx-lib` alone; a type's by a module that names it applied (`Item<number>`) | MO-8d |
  | rest parameters, `handler`, `draft`, `nests`, `renders(H)`, `const` | not written | MO-8d to MO-8o, MO-10, MO-11 |
  | what it is held to | nothing: the compiler inferred each row (no TY-6, no MO-8f, no MO-8j) | TY-6, MO-8f, MO-8j |
  | the import's own rows | `import pure` cannot lower an io row and `fails` is refused, with MO-4a's messages | MO-8b |
  | what the name is bound to | the app's instance of the module (MO-1b): a source and an equation are accessors, an instantiating fn is called once where it is bound, an action is launched, a component is applied (MO-9c) | the JS module's export, as it is |
  | lines | one export per line | a row may span lines |

  A context key crosses the package boundary because it is relative: `uses(./theme.rx#theme)`
  in `dist/index.d.rx` is the key of the context `@demo/rates/theme` exports.
  A package ships the signature of every module its entries reach, at its
  place under the source root. `rx-lib` refuses a key (a context's, a host's)
  that names a file outside what the package ships, with the module and the
  key: such a package takes the value as a prop, or provides it itself.
- **MO-13c (The compiled module).** The import stays an ES import of the
  specifier written (MO-8c) of the module's factory, exported as `__rx`:
  `import { __rx as __m0 } from "@demo/rates"`, then `__rt.module(__m0,
  __m0)`, keyed by the factory itself, so the package's module is one module
  of the app however many import it.
- **MO-13d (Types).** The import is typed as an import of the `.rx` module the
  signature stands for: the projection (13 TY-1c) writes its path, and
  TypeScript finds `index.rx.d.ts` beside the signature.
- **MO-13e (The library build).** `rx-lib` (`rxc app --lib`) builds a package
  from its entries (`"reactivescript": { "entries": ["src/index.rx"] }`, or
  arguments): every module they reach is checked and compiled once for the
  browser (`dom`, hydratable) and once for the server (`ssr`), written with
  its signature and types at its place under the source root; scoped styles
  are `x.css`, which the browser's entry imports; the JavaScript modules it
  imports by relative paths are copied with their `.d.ts` and `.d.rx`. The
  package.json's `exports` are held to this map for each entry, and `rx-lib`
  fails, printing it, where they say anything else (`--write` writes it):

  ```json
  ".": {
    "types": "./dist/index.d.ts",
    "worker": "./dist/index.server.js",
    "browser": "./dist/index.js",
    "deno": "./dist/index.server.js",
    "node": "./dist/index.server.js",
    "default": "./dist/index.js"
  }
  ```

  Solid and the runtime are among its peers. There is no `solid` condition,
  and the `.d.rx` needs none (MO-10c). Both builds of a module make the same
  owners in the same order, so a package hydrates with an app compiled apart
  from it, given one copy of Solid and of the runtime.
- **MO-13f (The JavaScript boundary).** To JavaScript the module is a Solid 2
  library: a component is a component; a source or an equation is an accessor;
  a fn is a function, and one that instantiates takes each `ref` parameter as
  an accessor or the value and hands back its parts (MO-13i); an action is a function that returns
  a promise; an error class is called to make an instance, and `e instanceof
  C` holds. A context and a type are not values of that module; a server fn
  cannot be exported by a package (`rx-lib` refuses it). The exports are bound
  by the runtime's `library(factory, name)` to the page's app (MO-13g). A
  `.tsx` caller gets TypeScript's checks and no others.
- **MO-13g (One instance in a page).** A package's module has one instance in a
  page, on the server in a request, whoever imports it. JavaScript's use of a
  module (`library`, and CP-4d's `components`) is bound to *the page's app*:
  - *In the browser*, the first app made in the page. A program's
    `createApp` makes it; where JavaScript used a package first the runtime
    made it, and the first `createApp` after that returns that app.
  - *On the server*, inside a request event, the request's app, kept in the
    event's `locals`. Outside one, the *render's*: one app for each call of
    `renderToString` or `renderToStream`, kept by that render's identity and
    gone with it. Never the process's: an export used where nothing renders
    and no request is being answered throws, saying so. An export of a module
    that holds no state is answered there too: a module that declares, at its
    top level, only fns, components, actions, contexts and types, and imports
    only such `.rx` modules of its package. Each such call has an app of its
    own, so nothing is shared.
  - *A request's state lives as the request does.* Its modules are under an
    owner no render owns. Each render of the request that uses the app holds
    it; when the last hold is gone it is released at the end of that turn of
    the event loop, and a use after that is refused. `holdRequest()` holds it
    by hand. Two requests never share.
  - *A second `createApp`* in one page is a second app, with instances of its
    own. JavaScript stays bound to the first; a host that wants another
    passes it (`components(pages, app)`).
- **MO-13h (A module's root, for JavaScript).** Where JavaScript's use is what
  first instantiates a module, it is made in a root of its own
  (`createRoot`) not owned by the place of that use: in the browser by no
  owner; on the server in a request under the request's owner, and outside
  one under the render's root owner. Its id is the module's name (written by
  `rx-lib` or the plugin), so its nodes' ids are the same on both sides
  whoever used it first. What this reads of Solid's internals is in
  `ref/compile/solid-internals.ts`, each read held against the public answer,
  with no fallback: a Solid shaped otherwise is refused.

- **MO-13i (What a fn answers, for JavaScript).** A fn that instantiates
  answers `.rx` one value (RG-6a). JavaScript is handed what a Solid primitive
  hands: each part of that value by what it is, in one object made once.

  ```rx
  export fn createPager(ref pages: number, first: number) {
    source raw := first
    page = raw > pages ? pages : raw
    quote = await fetchQuote(page)
    action set(n: number) { raw := n }
    { page: page, quote: quote, set: set, first: first }
  }
  // export pure fn createPager(ref pages: number, first: number): pending fails(Error)
  //   { page: ref; quote: ref pending fails(Error); set: io; first: value } instantiates     (one line)
  ```

  ```ts
  createPager: (pages: number | Accessor<number>, first: number) =>
    { page: Accessor<number>; quote: Accessor<number>; set: (n: number) => Promise<void>; first: number }
  ```

  - *The parts.* A record or a list literal is its fields and items, each a
    part. `ref`: it changes; JavaScript gets an accessor, which waits, fails
    and is tracked by itself. `io`: an action; JavaScript gets it. `value`:
    made once (a literal, a closure, a value parameter, a JS name, what
    operators make of them); JavaScript gets it.
  - *How far it is followed.* Through the names the fn's own body declares,
    and through the result of another fn it calls (`p = createPage(1)`,
    `{ page: p.page, set: p.set }`), of this module or by its signature. Not
    through a module's name, a call of a fn that does not instantiate, a
    condition, a spread, an optional member, a key that is no identifier, nor
    an equation that awaits, keeps its last value or drafts: each is one part,
    an accessor, as a result with no part known is one accessor.
  - *Parameters.* A `ref` parameter takes an accessor or the value: a function
    is the accessor. The `.d.ts` offers the value where its type holds no
    function. An argument left out is `undefined`. A generic fn's type
    parameters are the JavaScript function's, inferred from what it is given:
    a function given for `ref x: T` is the accessor, so `T` is what it answers.
  - *Owner.* What the call makes is the caller's owner's, as a Solid
    primitive's is. The call makes no equation over the whole, so a part that
    waits holds no other. A part handed on from a fn called inside is that
    call's, which did make one for its `.rx` caller. An `.rx` caller is as
    before.
  - *The runtime.* The compiled fn needs one that hands out parts
    (`__rt.result`, `primitives`). With an older one, a module imported by
    JavaScript does not link and one imported by `.rx` throws, saying so.

## MO-14 — What a JS host renders: a host declaration

A file-based router finds its route files itself: JavaScript imports each
file's component and renders it under the router's provider, inside the layout
its file name puts it in. No `.rx` module applies those components, so a
**host declaration** says what the host does, in the words a factory's row
has. Without one, each is checked under a root of its own (11 CP-4d, MO-11s).

- **MO-14a (The file).** `host.d.rx`, in the folder of a program's entry or one
  above it, up to the project's folder (MO-8k; the nearest). It has two kinds of row besides MO-8's: imports of
  the `.rx` components the host renders, by name from a relative `.rx` module
  (a module's default component by its own name), and one view (MO-14b). It
  declares the contexts its view names (`export context router`, or MO-12e's
  form). An import from any other module names a component the host renders
  through (MO-14f). Neither row is TypeScript: the projection of a
  declaration file leaves both out, as it leaves a context (2026-11-28: the
  reference's projection read an import row as a function's and threw, so
  a program importing from a declaration file with one could not be type
  checked; S-module-51). An import row in any other declaration file is
  refused where it is written (`PARSE`), naming the type it meant as
  `import("./types.ts").T` (2026-11-29: it was read and dropped, and each
  row that named an imported type failed at line 1 as a name the
  declaration did not have; S-module-53).
- **MO-14b (The view).** `export default component provides(router)
  nests(children in component) = { component: Layout, children: [{ component:
  Home }, { component: Person }] }`, written once in a file. The words are a
  factory's (MO-11f, MO-11i, MO-12c); after `=`, the record or list of records
  the host renders, their components the names the file imports.
- **MO-14c (How it is checked).** As the app's view. The declaration stands for
  an entry module with its imports, `View = f(<tree>)` for an `f` declared
  `Component` with the row's words, and `<View />` as the default component,
  and the checker walks that module with the rules it has. What a page lets
  out is refused on the line of the view (`UNHANDLED_FAILURE`,
  `ASYNC_OUTSIDE_LOADING_BOUNDARY`, `CONTEXT_NOT_FOUND`), naming the reader's
  own place. It is checked whenever a program under the declaration is.
- **MO-14d (What it credits).** A component the view names is rendered where
  the view says, and is not checked under a root of its own. Any other
  component such a module exports is, in a whole-program build, as every
  export of a module a host renders. A component an `.rx` module applies
  itself is checked there too. A module the declaration imports has no mounted
  view. The view passes no props. What it does not name is not above its
  pages.
- **MO-14e (Kept true).** The declaration is trusted as every `.d.rx` is, and
  run as every one is: `rx-verify host.d.rx` renders the scene its probe gives
  and holds the view to it (`placement`, `provides:c`, `through:<component>`).
  In strict mode the view and each import from JavaScript must be recorded
  (`UNVERIFIED_ROW`), and what it imports from JavaScript is a declaration the
  program consumes, held to its pin, record and types as any other. What the
  view refuses (a page it renders with no boundary above it, a context no
  provision above it gives) is filed on the declaration, and every tool that
  checks reports it there: `rx-tsc` checks each declaration's view once, as
  the build checks a page under it (2026-11-29: a per-module analysis keeps
  a module's own diagnostics, so `rx-tsc` passed the program `vite build`
  refused, `UNHANDLED_FAILURE` at `host.d.rx`).
- **MO-14f (What the host renders through).** A component the declaration
  imports from JavaScript (any module that is not `.rx`, whose own declaration
  declares the name a component, else `NOT_EXPORTED`), applied in the view of
  an `.rx` component, renders **that component's children** there, as
  `{props.children}` written among its own children would. So the records
  nested in a component are checked where it applies the host's: under the
  regions and provisions around the application, and what the applied
  component's own row provides and requires. Applied twice, at both places.
  - *An `.rx` entry around the router* is named in the view, with the host's
    records as its children. Its default component is then at the top of the
    view, with nothing above it: what MO-1c's mount is.
  - *To any depth.* In a host's view an `.rx` component whose view applies a
    component the host renders through is itself one: applied in another's
    view, it renders that component's children where its own view applies the
    host's. The pages are under what both have around it, and against the
    elements open above it in both (SV-7d). Which components those are is read
    off the tags each view writes, a name declared inside that view left out;
    a module read by its printed signature is not followed. One that also
    reads its own `props.children` has the pages checked there too.
  - *A component that renders none* of the children its record gives it, by
    neither way, is `NESTED_NOT_RENDERED`. In a module checked outside the
    host's view such a component is the plain JS component its row declares.
- **MO-14g (Derived from the router's own tree).** `//@ routes <source>
  [<entry.rx>…]` before the file's first row says the file is that source's,
  written whole by `rx-declare --host --routes`. To the checkers it is a
  comment (CN-8). A declaration that has fallen behind its source is
  `HOST_VIEW_STALE`: the tools' diagnostic (`rx-tsc`, `rx-verify`, a build;
  the dev server writes the file again), no checker's. The dev server
  writes it when it compiles a module (a route file added), and when an
  `.rx` file is deleted, which compiles nothing (a route file deleted or
  renamed: Solid's plugin hands the front end the change, `hotUpdate`;
  2026-11-29, the newcomer's port, entry 26: a deleted page stayed in the
  view; `compiler/test/server-fns.mjs`). The sources are in
  DECLARATIONS.md.
- **MO-14h (A page given to a fn that `renders(H)`).** Where a program is under
  a host declaration, a component its view places, given to a fn declared
  `renders(H)`, is checked where the view places it, and not again side by
  side beneath H, **when the declaration says the host renders through H**
  (imports it, MO-14f). A component the view does not place, one given to a
  fn whose H the declaration does not import, and one given to a fn with no
  word keep their row's placement; a placed component applied by hand
  elsewhere is checked there too.

## MO-15 — Honest words: what a claim rests on (2026-12-01)

A `.d.rx` word a person writes — in a row, in an `extend` row, or as `import pure` — is a claim both checkers believe
(the design study's root 3, *trust*: `handler` and `listener(…)` let a callback write where a write is refused,
`instantiates` binds a call where the component is made and freezes what it is given, `pure` lets a call into an
equation). A false one is accepted and does harm only when the program runs: a loop (02 C-3c, `EFFECT_LOOP`), a value
frozen where the component was made (review 7's b09: Formisch's `getInput`), io computed again whenever the checker
likes. `rx-declare` writes only what its reading of the code proves (MO-8v), so the claims are a person's. This
section checks them where they matter, counts them, and moves the common ones into declarations that are shown.

- **MO-15a (Development checks of a row's words).** Each JS import whose row says `pure` (or that `import pure`
  names), `instantiates`, or `handler` / `listener(…)` on a parameter or on a field of a record parameter is bound
  through `__rt.word(f, name, specifier, words)` (both emitters; `words` lists them, `handler:<i>[.<field>]`,
  `listener:<i>[.<field>]`, `instantiates`, `pure` or `import-pure`). In Solid's production build `word` answers `f`
  itself: nothing is checked, and a call costs nothing more. In a development build it answers a wrapper (a `Proxy`
  with an `apply` trap: what the import is besides a function — `marked.parse`, `Decimal.set`, a class's statics,
  `new` — is the import's), made once a function and words, which says a false word once, as an Error whose code is
  `FALSE_WORD` on the page's `error` event (`reportError`, as `EFFECT_LOOP` is), naming the word, the fn, its row and
  the write that fixes it. The program goes on as the production build would. What is watched (`ref/compile/words.ts`):
  - `handler` / `listener(…)`: the callback given there is called before the fn returns, where the call was made in an
    effect's apply or where a component is made (Solid's owner is set) — the two places the word lets a write through
    that the checkers would otherwise refuse. *Decided:* a call from a handler or an action is not told — a write there
    is a handler's anyway, so the false word harms nothing there; `compiler/test/words-dev.mjs` holds that twin.
  - `instantiates`: the call is made while a computation tracks (it would be made again each time); or it is given
    something live — a store, an instance of a class, or a list or a record that holds one — and answers a value or plain
    data only (a primitive, or a non-empty list or record of primitives: a reading of what it was given, frozen where the
    component was made). *Not told, decided:* `undefined` or an empty list (a hook that registers, or a list that fills
    later); an object handed out again (a router's hooks answer the router's one store, and the word is true of them:
    they need the owner); a value answered from nothing live (an id made once for the component, the benchmark's
    `useTicket`; a context's settings); a function given, or a record of callbacks (a hook's options are no reading).
    *How it got there, measured:* "answers a primitive" alone missed review 7's own b09b (`getInput(form)` answers the
    form's input record) and told `useTicket`; counting a function as live told the corpus's stand-in packages, whose
    callbacks are given in options records.
  - `pure`: the first three calls of each fn are made twice, untracked, and their answers compared, up to a bound (a
    function, an instance's own fields as a record's, a Date by its time, 2,000 entries). Not made twice: a call that
    answered a promise (a second request; the benchmark's router-code-routes logged its rejection twice), and a `pure` row
    that instantiates (a primitive: a second one would be made with its own cleanup, `compiler/test/confined.mjs`'s
    `createWatcher`). Untracked because an equation that calls the fn must not be made to read what the answers hold (the
    benchmark's primitives-state claims `pure` of `createStaticStore`, and its equation was computed again from its own
    store). A change to what a `pure` fn was lent is the lend guard's error (MO-10i), which now ends `— and f's row says
    \`pure\` …, which is false … (FALSE_WORD, MO-15a)`.
  - *(2026-12-02, re-check 12)* `draft` on a parameter (`draft:<i>`, N12-5): the fn is given the draft through a wrapper
    that says, once the call has returned, a change made to it (`FALSE_WORD [MO-10i]`: it kept the draft and changed it
    in a timer or a later call, where the change is lost — Solid's STORE_WRITE_OUTSIDE_SETTER). And `ref` on a parameter
    of a `pure` claim (`ref:<i>`, N12-4): what the accessor answers is given through a wrapper that says a change made to
    it in place (`list().sort(…)`): the program's state, which a pure fn cannot change. Both forward what they are asked,
    as the production build does.
  - *(2026-12-02, re-check 12's N12-2)* a copy lent to a JS fn (MO-10i) that the call left as it was is remembered —
    weakly, a `WeakRef` and its text when the call returned, the last 32 — and read again after each of the page's
    events, once its handlers have run (`ref/compile/kept.ts`): one that changed since is told, naming the fn it was lent
    to (it kept the copy and changed it later: the change is in the copy, and is lost). Nothing the page made is held,
    and no timer runs: the window listeners are there only while a copy is remembered. Plain Solid's development build
    said STORE_WRITE_OUTSIDE_SETTER there; the lent copy had said nothing.
  *Which rows are watched.* A drafted row's words are rx-declare's, proven by the code (MO-8v): of it only `import pure`
  is watched. A row of the project's, an `extend` row, a local module's declaration and the rows a shared declaration says
  more of are watched. A server fn's row is not (it is not called where the check runs, and a wrapper at the import kept
  its module in the client's bundle: `compiler/test/server-fns.mjs`).
  *Measured* (`compiler/test/words-dev.mjs`, Chromium): eight programs, each a word that states what is not so — a
  `handler` called at once from an effect's apply, one on an options field called where the component is made, a
  `listener(…)` called at once, an `instantiates` that answers a value, one given a live object that answers plain
  data, a row's `pure` and an `import pure` that answer otherwise for the same argument, a `pure` fn that sorts what it
  was lent — each told once in development with its named message, and in production nothing said and the same frame
  as before; five twins where the word is true or harmless, nothing said in either build. On 60e12a5e (`WORDS_TOOLS`)
  development tells 0 of 8. Over the r7–r11 apps (49 programs, both builds, Chromium, against 60e12a5e with the same
  workspace and drafts): `FALSE_WORD` is said once — on r7's b09b, the review's deliberately false `instantiates` on
  `getInput` — and on no correct app; nothing else differs in either build (a signature pad's pixel count and a debounced
  search's intermediate frame vary run to run on both sides). The first wrapper was a function of its own and lost what
  an import is besides a function: r11's f03 (`Decimal`) and f08 (`marked.parse`, `DOMPurify.sanitize`) crashed in
  development until it became a `Proxy`. *Cost:* production none per call (`word` answers the function: measured within noise of a bare call, 15.1 →
  17.1 ns for a 15 ns fn, 4.2 → 5.4 ns for a 4 ns one); development about 8–10 ns more a call of a worded fn (15.1 →
  25.0, 4.2 → 12.6, 8.7 → 18.7 ns; Node, 15 rounds, load 14–18), and a `pure` fn's first three calls cost twice (11.5 →
  23.3 µs for a fn of 20,000 square roots). *Not checked:* a callback a `handler` place is given that the library calls
  later but within the same apply (through another call); `instantiates` called again by JavaScript; `uses(c)` and
  `provides(c)` (a false one is Solid's own "context not found" at run time, or a check that passes in silence — a
  word a person writes, with a probe of theirs for rx-verify, MO-15c, is the way past it); words of a method row (`obj.method`).
- **MO-15b (How much a program rests on claims).** `rx-tsc` counts, over the declarations the program consumed and
  its `import pure`s, each behaviour word (`pure`, `handler(x)` — a `listener(…)` is one —, `instantiates`, `uses(c)`,
  `provides(c)`, `draft(x)`, `rejects(E)`, `nests(…)`, `renders(H)`, as rx-declare's audit names them) as *proven* — the
  generated draft of the same module writes it on the same export, or, for a module no draft is read under (a local
  module's own `.d.rx`), rx-declare's audit says the code shows it (MO-8w) —, *verified* — the declaration's
  `.verified.json` (MO-8j) holds the claim, for the row as it is now and the library as installed now; or a project's
  row restates a word the shared declaration under it holds —, or *claimed*: neither. A generated draft's own words are
  not counted (each is proven by construction). It prints `words: N claimed, M proven (P read from the code by
  rx-declare, V held by rx-verify's record) — in D declarations and I \`import pure\` (MO-15b)` wherever a word is
  claimed (a program that rests on nothing claimed says nothing, as the R1 note), and with `--rx-words` (or `--words`)
  always, followed by one line a claimed word, `<file>:<line> - claimed <word> on <name>: <why>`, sorted by file, line
  and word. A default import's word counts as a named one's, as the row named `default` (2026-12-02, re-check 12:
  `import pure i18next from "i18next"` was counted 0). The exit status is unchanged. *Decided:* rx-tsc runs nothing to count (no rx-verify, no probe): the count is
  a function of the files and the installed packages, so CI can hold it; a word shown by a run is counted only where the
  run's record is kept beside the declaration.
- **MO-15c (Shared, verified declarations).** *Revised 2026-12-02 (round D2, the declarations review's stages 0–2):
  no library's declaration is shipped.* `declarations/solidjs__router`, `declarations/tanstack__solid-query`,
  `declarations/solid-i18next`, `shared.mjs` and `shared-not-held.json` are removed; Solid's own, `@rx-types/solid-js`,
  stays, and so does MO-8k's third place as a mechanism (a maintainer's or a community's `@rx-types` package is read
  there). *Why:* a run shows one call with one set of arguments, and a word is a claim about every call — the shared
  `uses(queryClient)` on `useQuery` was false (TanStack's hooks take the client as their second argument and then read no
  provider: `useQuery(opts, () => client)` was refused, `CONTEXT_NOT_FOUND`), as `Trans uses(i18next)` had been (held
  only because the probe's global instance was never initialized). And a shared declaration is package-specific work in
  the repository, which the bar (MO-8r) does not take. A library's words are the app's, in `rx-types/<spec>.d.rx`
  (counted as claimed, MO-15b, or held by rx-verify with a probe of the app's beside them), and later its maintainer's,
  in the package's own `.d.rx`. *What deletion costs, made one printed edit:* the draft declares each context the
  package makes with no default (MO-8w, draft format 27), so a project's `uses(router)` and a router module's `export
  context router from "@solidjs/router"` (`rx-declare --host`'s file-routes apps) name it with nothing else; `NOT_EXPORTED`
  for a context prints the line and the file, `paste \`export context c\` into rx-types/<spec>.d.rx`; `UNHANDLED_FAILURE`
  on a component a declared JS factory with no `nests(…)` is given in a record's list (a route under its layout) prints
  `extend fn createRouter nests(children in component)` in `rx-types/<spec>.d.rx` (or the word at the end of the file's
  `extend` row for it, or on a local module's row); the `handler` and `instantiates` refusals printed their rows already
  (`extend fn useMutation(options: { onSuccess: handler })`, `extend class QueryClient instantiates`). Two `extend` rows
  of one export are still refused (MO-8y): the messages print the word to add to the row the file has. *Measured:* the
  benchmark with `@rx-types/solid-js` alone, before the tasks were changed — no `NOT_EXPORTED` (the drafts declare the
  contexts), query-mutation's good program refused for `onSuccess`, router-data's for its page's failure (the printed
  rows fix both), and bad caught 268 → 258: 7 `CONTEXT_NOT_FOUND` variants accepted that the shared files' `uses`
  refused (file-routes 3, start-mode 3, query-forward 1), and 3 lost with their good program's refusal (query-mutation
  1, router-data 2); the tasks restate the words in
  their own `rx-types/` (`useParams uses(router)` in file-routes, start-mode, router-revalidate; `createRouter
  nests(children in component)` in router-data; the query hooks' `uses(queryClient)`, `onSuccess: handler`), each held by
  the task's probe where it has one: bad caught 268/270 before and after (the two R7 misses), hand-written words 398 →
  403, TODOs 69 → 72. The review apps (117 programs: r7–r11's 49, r12's 12, r13's 16, r14's 40), checked by both
  checkers and rx-tsc against e0161287 with the same workspace: 104 the same; 8 correct ones refused, each accepted
  after 1 to 4 printed rows pasted as printed (a02, b01, b02 and its three variants, s16b, s16r) and run in Chromium,
  both builds, as recorded; s18 (`new QueryClient()` in a handler) accepted, as a class with no word is; s17 keeps a
  refusal and loses the unguarded `data` one (its word is now the app's); e02 keeps a refusal and loses
  `IMPORT_ROW_MISMATCH` (`import pure` over the draft's `instantiates` row is a claim the rule takes, MO-8b). Census
  (2,087 programs, against e0161287): nothing newly refused or accepted. *Known limits:* R1 is open again for an app
  that writes no words (a router or query hook outside its provider compiles; at run time what happens is the library's, and nothing of Solid's is counted on to stop it — TanStack's `useMutation` silently does nothing in both builds, re-check 15's r12 p13);
  `uses(queryClient)` restated by an app refuses that app's explicit-client call (a word for "unless this argument is
  given" would need a second library, MO-8r); the words a run verified are claimed until the app's own probe, or the
  maintainer's, holds them. The record below is kept as it was.
  For the packages most programs read a context of, the repository shipped
  declarations that are rx-declare's draft written again with the words the draft cannot prove, each shown by running:
  `declarations/solidjs__router` (`@rx-types/solidjs__router`) and `declarations/tanstack__solid-query`, each an
  `index.d.rx`, the probe rx-verify ran (`index.probe.mjs`) and its record (`index.verified.json`), written by
  `declarations/shared.mjs`. A word rx-verify did not hold is not written (`declarations/shared-not-held.json` lists
  them with why). The rows that say more than the draft come first; then a line `//@ drafted below` and the draft's
  other rows as it wrote them, which both loaders read as drafted (`drafted_below`, MO-8y's "from which row on they are
  the draft's"): `import pure` lowers them as it lowers a draft's row (MO-8b) — without that line `router-revalidate`'s
  `import pure { query }` was newly refused (`IMPORT_ROW_MISMATCH`). A refusal on a row of a declaration under
  `node_modules/` — a shared one, or a package's own — prints the word said over it, `extend fn f(x: handler)` in
  `rx-types/<spec>.d.rx` (MO-8y), as the `io` message already did; the `handler` message printed the row's file below
  `node_modules/`, which is not the program's to edit (the corpus, over the shared rows: 665 trials met their refusal,
  665 pasted and accepted). `rx-verify` reads a shared declaration as the
  package's (`load.js` `declares`, `node_modules/@rx-types/<scope>__<name>/<sub>.d.rx`); the benchmark's workspace and
  `bench/declared.mjs` install every folder of `declarations/` as they installed Solid's. *What it leaves unsaid
  (2026-12-02, the cold start's D5):* a shared declaration says no more of what waits than its draft did, so rx-tsc's
  note of what is not checked (F3, "data read with no errored or loading boundary above it is not checked") is said of
  it too, read off the package's own files as rx-declare reads them (`generate.js`, `sharedWaits`): the README's
  promise held only of a generated draft.
  *Which packages, and why (decided).* Imports from `.rx` modules over the benchmark's 39 tasks and the reviews' apps
  (r4's and r5's app 1 each, r6 13, r7 20 with its variants, r8 5, r9 8, r10 8, r11 8), each program counted once a
  package: valibot 9, `@formisch/solid` 8, `@solidjs/router` 7, `@kobalte/core` 6, `@tanstack/solid-query` 4,
  `@tanstack/solid-router` 4, `@solid-primitives/media` 3, `d3-selection` 3; every other package 2 or fewer. No package
  is used by every program. Of the head, a word can only be shipped as verified where rx-declare proves it or rx-verify
  holds it, and rx-verify never holds `pure` (running can only refute it, MO-8j) and holds `instantiates` only by a run
  with no owner: valibot's builders' `pure` and Formisch's `createForm`'s `instantiates` — the words programs write of
  them — cannot be verified, so a shared declaration of either would say only what the draft says. Kobalte's are
  component props, whose default is already `handler` (MO-11a's table), and its 30-odd subpaths are each a declaration.
  The router and the query client are the two library contexts R1 names, and their words are context words, which
  rx-verify runs: those two are shipped. *Measured* (rx-verify over the workspace's install, `@solidjs/router` 2.0.1,
  `@tanstack/solid-query` 6.0.0-rc.6, `node --conditions=browser`, `--dom`): router — `uses(router)` on 14 hooks and
  `provides(router)` on `createRouter`, all 15 held (each fails with no provider and runs under the router;
  `createRouter`'s provides shown through `useHref`); query — `provides(queryClient)` on `QueryClientProvider` and
  `uses(queryClient)` on `useQuery`, `useQueryClient`, `useInfiniteQuery`, `useIsFetching`, `useIsMutating`,
  `useMutationState`, 7 held; `uses(queryClient)` on `useMutation` and `useQueries` was a mismatch (with no provider
  they neither throw nor warn: they read the client later) and is not written; `handler` on `useMutation`'s
  `onSuccess` was not reached by the probe (unverified) and is not written. *What it closes:* R1 for these two
  packages — a router hook above its router, or a query hook above its client, is `CONTEXT_NOT_FOUND` with the shared
  declaration alone, with no word written by the program. The benchmark's tasks keep only what the shared declarations
  do not say: `file-routes`, `router-revalidate` and `start-mode` need no declaration of the router of their own any
  more, `router-data` keeps `nests` and `defineRoute`'s `pure`, the query tasks keep `data: pending fails(Error)`,
  `invalidateQueries: io`, `mutate: io` and `onSuccess: handler`.
  *Solid hooks once called `pure` (2026-12-01).* Of the r7–r11 apps' 43 `import pure` sites, two name a Solid primitive
  or hook — solid-i18next's `useTranslation` (r10's e02) and an app's wrapper of `@solid-primitives/storage`'s
  `makePersisted` (r7's b11m) — and three hand-written `pure` rows say it of wrappers (b03's and b11's `persisted`, r9's
  d06 `undoable` over `@solid-primitives/history`). `declarations/solid-i18next` is shipped: rx-declare's draft (it reads
  the package's raw `index.jsx`), with `useTranslation`, `useLanguage` and `useI18n` said above the draft with
  `instantiates`, held by rx-verify (called with no owner, Solid reports the context read); a row is said above when a
  word asked of it is held even where the draft wrote it too, so the word is the record's and `--rx-strict` accepts it.
  No context word: the package's context has a default (the global instance, which its README uses with no provider) —
  `uses` on the hooks is a mismatch, and on `<Trans>` it held only because the probe's global instance was never
  initialized, so it would refuse a correct program. `makePersisted` (a Solid signal given) and `createUndoHistory` (a
  source that answers a writing closure) cannot be called from `.rx` (MO-8r, MO-10g) and show no `instantiates`: no
  declaration; their wrappers' rows are io, with no word (`export fn persisted(…): [ref T, (v: T) => void]`). Each word
  asked and not written is in `declarations/shared-not-held.json`. The `pure` had been taught: the message for an
  undeclared module whose call is bound where the component is made now prints the io row, not `export pure fn`, and
  `IMPORT_ROW_MISMATCH` over an `instantiates` row says the import goes without `pure`. rx-verify runs a `.jsx`-only
  package compiled also where the probe imports it first and in its own second processes (`instantiates` was "not run").
  *Measured* (Chromium, both builds): e02 without `import pure` is refused for two true reasons (`IMPORT_ROW_MISMATCH`;
  `REF_PART_CALLED`, `i18nInstance()` of a `ref` part), and with `i18nInstance.changeLanguage(…)` runs and switches
  language — it had never mounted (solid-i18next was linked from another install, from whose path Vite resolved its
  compiled JSX's imports: a harness matter; the benchmark installs solid-i18next 0.0.8 now); b11m with the printed row
  runs (it was broken in both builds); b03, b11, d06 without their `pure` run as before. rx-tsc over the five apps: 9
  claimed → 4, proven 1 → 4.
  *Risk, said:* a shared declaration rots as the package moves (DefinitelyTyped's problem). Each is pinned (`//@ for`),
  rx-verify's record names the version it was verified against, and `rx-tsc --rx-strict` refuses a row whose record no
  longer matches the installed package; `declarations/shared.mjs` writes it again from a new draft.
  *Added 2026-12-02 (re-check 12's C2-1, the cold start's D1, K-a).* `@rx-types/solidjs__router`: `createRouter`
  `nests(children in component)` — held by the probe's scene (a layout route with no path and a page under it, rendered
  at `/`: the page inside the layout, both inside the made component); with it a page under a layout that wraps
  `{props.children}` in `errored`/`loading` is covered by those regions, where it was refused (UNHANDLED_FAILURE,
  ASYNC_OUTSIDE_LOADING_BOUNDARY at `vite build`). `@rx-types/tanstack__solid-query`: `useMutation` `uses(queryClient)`
  and `handler` on its options' `onSuccess`, `onError`, `onSettled`. The hook reads its client when it mutates, not when
  it is made, so rx-verify's run of it alone showed nothing (it was listed not held, "a mismatch"); the probe's `run` now
  mutates, which with no provider fails ("No QueryClient set"), and under `QueryClientProvider` its act runs a mutation
  that answers and one that fails: the three callbacks are called later, with no owner and outside tracking. A
  `useMutation` outside the provider is `CONTEXT_NOT_FOUND`, where it was accepted and `mutate` did nothing (K-a).
  `useQueries` stays not held. The router README's root layout, `<Router>{view (p) { … }}</Router>`, is not taken:
  `createRouter`'s row hands back a `Component`, and a component a JS factory made takes no view lambda (MO-11k); the
  refusal says what to write, a layout route (`{ component: Layout, children: [ … ] }`), which the `nests` word makes
  hold for the pages.
  *Added 2026-12-02 (re-check 13's b02, round A's left gap).* `@rx-types/tanstack__solid-query`: `QueryClient`
  `instantiates` — its instance is state of its own that lives with the component, a cache: `client = new QueryClient()`
  where the component is made (or at the module's top level) is accepted with no word of the program's, where it was
  `IO_IN_REACTIVE`. rx-verify holds a constructor's `instantiates` by a second run where no owner is asked for (Solid says
  nothing of a plain instance): two `new C(…)` with the probe's arguments, under MO-8v's watch, answer two instances, and
  the call writes nothing outside the instance (nothing it is given, no global, not the page) and leaves nothing to run;
  any of those shows nothing, and the word stays a person's. `instantiates` puts `new QueryClient()` with every other
  instantiating call: written inline in a prop (`client={new QueryClient()}`) it is `INSTANTIATION_NOT_BOUND`, with
  the binding printed — no program of the census or the reviews writes it so (each binds it), and a prop's expression is
  read where the provider reads it (`props.client`, four times in solid-query's provider). And `useQuery`'s `data:
  pending fails(Error)` (MO-10m), held by the probe's query that answers (`data` held, then answered) and the one that
  fails: a query's `data` read with no `errored` above it is `UNHANDLED_FAILURE`, and with no `loading` in a client-only
  build `ASYNC_OUTSIDE_LOADING_BOUNDARY`, as the benchmark's query tasks said with their own `extend` row; rx-tsc's note
  that it was not checked is gone. `fails` was "not evidence" until rx-verify's `failing` mutation stopped reading the
  part it replaces (`src/verify-mutate.js`: the getter threw in the mutant as in the library). The row's result is the
  library's type (`DefinedUseQueryResult<TData, TError>`), which an `export` row cannot put a field's words on, so the
  words are an `extend` row of the shared file over its own draft: in a file with nothing below it, an `extend` row
  above the file's `//@ drafted below` names a row after it (both declaration readers, `overlay.rs` `declared`,
  `overlay.ts`), and adds its words as a project's `extend` row does over a draft; the row's words are counted where the
  `extend` row is (above the draft, so `import pure` does not lower them). rx-tsc counts a held `instantiates` as
  verified (it was counted only where a draft wrote it).
- **MO-15d (The re-ask audit: a `pure` answer that goes stale).** MO-15a's check makes a `pure` fn's first calls twice,
  at once: it sees chance and a clock, never an answer that changes *later* for the same arguments — configuration
  another export writes (date-fns' `format` after `setDefaultOptions`, `marked.parse` after `marked.use`,
  `new Decimal(1).div(3)` after `Decimal.set`, dayjs after `dayjs.locale`, culori after `useMode`, i18next's `t` after
  `changeLanguage`), or an instance a claimed call made, or was given, that a method changed (an equation over a
  chess.js board claimed `pure` keeps the old turn after `move()`). Nothing the computation reads changed, so nothing
  asks again: the page is stale and says nothing. In a development build the runtime asks again, untracked, what rests
  on a claimed `pure` call, and compares the answer with what it holds; where they differ it says `FALSE_WORD [MO-15d]`
  once a row, on the page's `error` event as MO-15a does, naming the import, its specifier and the word, saying it went
  stale and the write that fixes it. It proves nothing: it turns *silent if false* into *told when it goes stale*.
  *What rests on a claim* (`ref/compile/words.ts`): an equation (`__rt.memo`) whose last computation called a claimed
  fn, read a method of a claimed import (`marked.parse` under `import pure { marked }`), or read a field or called a
  method of an instance a claimed constructor made (below) — asked again whole, its fn called with the value it holds as
  its previous one; and a claimed call made in a computation that is not an equation (a view's, an effect's inputs), a
  claimed fn's or a claimed instance's method's — the call itself asked again with the
  arguments it was given (what a JS fn is given of the state is already a copy, MO-10i), the last one each computation
  made of each fn. *Compared* with MO-15a's bounded comparison, against what it answered then: a copy of the plain data
  it answered, made then (so a change a store's write makes to that data later is not the library's), an instance by
  itself as it is now (an instance changed in place is what went stale). *Not asked again, decided:* a call whose row
  also says `instantiates` (a second one would be made); one that answered a promise (a loader's: a second request);
  an equation that answers a promise or is pending; an equation that reads its own previous value (`pre`: asked again
  it would answer the next one — `__rt.preOr` refuses while the audit asks); a drafted row's words (proven, MO-8v; only
  `import pure` over it); a server row (none is wrapped). A class's row is now bound through `__rt.word` where its row
  says `pure` or `import pure` names it (both emitters; in development a `Proxy` with a `construct` trap), and a default import
  is named as the program names it (`import pure Decimal from "decimal.js"`, not `default`, in MO-15a's messages too).
  *Lending and loops:* asking again runs untracked under a root of its own, disposed at once: it writes nothing (an
  equation cannot), subscribes nothing, runs no effect's apply (no `EFFECT_LOOP` count), and what the lend guard throws
  in it is dropped (the first call said it). *When (decided):* a pass after the page has had a turn following an event a
  person makes (`click`, `input`, `change`, `keydown`, `pointerup`, `submit`, listened to on the window, capture,
  passive) — what a handler changes behind the state shows there — and once a second while anything rests on a claim
  (a timer's change), never more than one pass every 200 ms; each pass asks each live equation and call once, and one
  that was told is dropped. *Let go (decided):* what the audit holds for an equation or a call (its fn, its arguments,
  the copy of its answer) is let go by the computation's own cleanup (`onCleanup`), when it computes again or is
  disposed — never left for the next pass: an unmounted part's equations, held until a timer fired, kept the part and
  all it made alive (leaks.mjs, Solid's development build, red on GitHub from 370e6003). When nothing rests on a claim,
  no timer runs and no listener is on the window. *Production:* none of it — `word` answers `f`, and `__rt.memo`
  is Solid's `createMemo` as before (one `DEV` test where a memo is made). A claimed constructor's instance is not compared itself: in a development build
  `new C(…)` answers the instance behind a `Proxy` whose reads say who reads it — a field read or a method called in an
  equation makes the equation rest on the claim, a method called in a view is kept as a claimed call is, the method
  run on the instance itself (a private `#x` is the instance's). *Decided, measured:* the first build compared the
  instance a claimed `new` answered with a new one, and told r9's d07 (`extend pure class Debouncer`: TanStack Pacer's
  debouncer, made where the component is made and called only by handlers — mutable, and read by nothing, so nothing
  is stale); asking again what *reads* the instance tells the chess board and leaves d07 silent.
  *Added 2026-12-02 (re-check 13's N13-6).* A method of a claimed import called in a view or an effect's inputs
  (`{marked.parse(text)}` under `import pure { marked }`, after `marked.use({ breaks: true })` in a handler) was not asked
  again — the import's `get` handed the method out as it was, and a call in a view was not seen. It is a claimed call now:
  the method is handed out behind an `apply` trap (one for each method, the same on every read; `new`, its statics and
  its fields are the method's own), called on the import as before, and kept and asked again as a claimed fn's call is,
  named `marked.parse(…)`. words-dev's `stale-marked-method-view` (told in development, the same frame in production).
  *Added 2026-12-02 (re-check 14's F2 and F5).* An `import pure` of a plain object of methods (`export const fmt = {
  setLocale, money }`) was handed out as it was (`word` wrapped only a function): `fmt.money(price)` in a view or an
  equation after `fmt.setLocale("de")` was stale and silent. It is held as a claimed instance is (the `Proxy` below):
  its methods' calls are claimed calls, named `fmt.money(…)`; a frozen field is handed out as it is (a `Proxy` may not
  answer another value for it). An instance of a library's class (not a built-in's: a `Map`, a `Date`, whose methods
  need the object itself) that a claimed *fn* answers is held the same way (`makeFuse(books)` over `new Fuse(…)`).
  *A cache is not stale (decided):* a field an instance's method changes while a computation reads it — an equation's
  or a view's call of `fuse.search(q)`, which keeps its last query and searcher (Fuse 7.5) — is the instance's cache, and
  is not compared; a field a call outside a computation changes (a handler's `move("e4")`) is compared as before. On
  5c259e78 c05-books (r8) said `FALSE_WORD [MO-15d]` on a correct page; words-dev's `instance-own-cache` is its twin,
  and `stale-object-import` (a view) and `stale-object-import-equation` the two stale programs, told in development
  only (on 5c259e78: the twin told, the two silent).
  *Measured* (`compiler/test/words-dev.mjs`, Chromium): seven stale programs, each accepted by both checkers — date-fns'
  `format` in an equation and in a view after `setDefaultOptions({ locale: fr })`, `marked`'s `parse` after `use({
  breaks: true })`, `marked.parse(…)` of `import pure { marked }` after `marked.use(…)`, `new Decimal(1).div(3)` after
  `Decimal.set({ precision: 5 })`, a board class whose row says `pure` and chess.js's `Chess` under `import pure` after
  `move("e4")` — each told once in development, naming the import, its specifier and the word, the page showing the stale
  frame it showed before; in production nothing said and the same frame. Six twins silent in both builds: valibot's
  builders (a fresh schema each call, alike), a formatter whose `Intl.NumberFormat` is made once, `format` given its
  locale (the default changed beside it), an immutable instance (`new Point(1).plus(n)`), a mutable one only handlers
  call, an equation that reads its own previous value over a claimed call. On 7ef57a24 (`WORDS_TOOLS`) 0 of the 7 are
  told (8 of 8 of MO-15a's, as before). Over the r7–r11 apps (49, both builds, Chromium, against 7ef57a24's run with the
  same drafts): one `FALSE_WORD [MO-15d]`, on r7's b11m-msg — the review's deliberately false `import pure { persisted }`
  over a primitive that makes a signal (the page is broken in both builds, and the tell is true) —, none on a correct
  app; b09b's MO-15a tell as before; nothing else differs but what varies run to run on both sides (a signature pad's
  pixels, a debounced search's frames, a printed blank line; r10's e02, refused on 7ef57a24's run, is accepted
  with r10's own draft of solid-i18next and does not mount, Solid's `@solidjs/web` unresolved, in both builds). *Cost, development* (Node, Solid's development build, three runs, load 14–16): every equation about 25–50 ns
  more a computation (the wrapper, on about 360); one resting on a claimed call 45–145 ns more with a string answer and
  about 1.1 µs with a record of 20 fields (the copy of what it answered); a view's claimed call kept 140–185 ns (string),
  1.1–1.2 µs (20 fields); a method of a claimed instance 31–33 ns a call against 1 ns bare (an equation over one 175–195
  ns more); a pass about 0.6 µs an equation asked again (1.1 µs in a pass of ten) plus the equation's own fn — at most
  five passes a second while a person acts, one a second otherwise, and none while nothing rests on a claim.
  *Cost, production:* none.
  *Not covered:* a method's call of a claimed import in a view (`{marked.parse(s)}`: that read is seen only in an
  equation; a claimed instance's method in a view is); a field of a claimed instance read in a view; an instance a
  claimed fn (not a constructor) answered, changed in place later and read by another equation; a claim false only for inputs the run never had, or stale only while nobody looks (the pass runs after the
  page's own events and once a second). A claimed call that answers a fresh `Map` keyed by fresh objects compares
  unequal (MO-15a's comparison, which says so).

- **MO-15e (`pure` proven from a package's code, a second way).** `rx-declare` reads `pure` from the code twice: the
  reading of the call (MO-8v, `compiler/words/src/eval.rs`), and, where it stops — or proves the call but not a function
  the call answers — summaries of who owns what is written (`compiler/words/src/own.rs`; `compiler/words/DESIGN.md`,
  *Summaries*): every function of every file a host loads summarised once, the proof composed from the export down.
  A row is drafted `pure` where either proves it, and `rx-declare --why` gives the summaries' reason, file and line
  where both refuse. The word is the same word: **quiet** (the call writes nothing that was there before it, and names
  no capability: a clock, storage, the network, the page, the console, a timer, the global object, `Intl`, chance, a
  later turn) and **determined** (what it reads besides what it is given is written by nothing after the modules have
  loaded), of the call and of every function it answers — MO-10b reads those as reads, called anywhere, so each is
  proven the same way, with what it is given as the caller's. What it needs of what the caller gives is held to the
  row's types as the reading of the call holds it: a property read where the type is data, a conversion where it is a
  primitive, an iteration where it is a list, a call where the row shows a callback that answers something (MO-8j),
  never a write. Three rules prove what the reading of the call could not: **an owned receiver** (a method's write of
  `this` met where the call owns the object it is called on, and fields that hold only what the call made), **a scratch
  name** (a module's name one function sets before anything reads it, touched only by functions that one reaches), and
  **state written only at load** (a module's name filled only by its own code as it loads, with what is written out
  there, read and let go by nothing else, handed out by no entry of the package). *Assumed:* what the package never
  hands out is reached by no module outside it — not through a prototype, a built-in or the global object one changes
  (the built-ins' assumption, `patch.rs`, made of the app as of the package). *Configuration is not state written at
  load*: a table an export writes (valibot's global config, which `setGlobalConfig` writes; culori's converters, which
  `useMode` writes; date-fns' default options) is what the call reads that changes later, so a fn that reads it is not
  `pure` — that is MO-15d's stale case, and the study's estimate that valibot's and culori's builders would be proven
  rested on bundles from which those exports had been shaken out. *Not watched:* a drafted row's words are not asked
  again by MO-15a's or MO-15d's checks, so the summaries carry their own refused twins: `tooling/rx-language-server/test/
  words/cases.json`'s `own/pure/*` (29: each rule with what breaks it — a module's field shared, a receiver given or let
  go, a scratch name read first, exported or set by two, a table an export writes or that is filled from where it runs,
  let go, exported or a stateful regular expression, an answered closure that counts, a platform object's getter, an
  object lent to the caller's callback, a stateful answer, each capability), run with the 527 cases and the 3,411
  packages whose facts were found by running them (`test/words-cases.js`): none proven falsely. *Measured* (2026-12-01;
  `bench/pure-census.mjs`, the 283 modules the tasks declare and the coverage suite drafts): of 2,397 fn rows, 214 proven by the reading of the call (as before), 7 by the summaries (valibot's `title`, `description`, `examples`, `metadata`, `brand`, `flavor`, `readonly`: each answers a literal whose `reference` is the export itself and whose `~run`, where it has one, hands back what it is given — each read by hand), 1,424 refused (1,431 before), 752 not read (the module or the export); none proven before is lost. Its first build proved 9, two of them false and now refused: solid-floating-ui's `activeElement(doc)` (a getter of the platform's `Document`, which nothing tracks) and valibot's `_isValidObjectKey` (`Object.prototype.hasOwnProperty.call(x, k)` runs a proxy's trap on what it is given). The r7–r11
  review apps' 43 `import pure` sites (41 where the apps take MO-15c's correction of the two that name a Solid primitive)
  stay claimed, each refused with a reason: valibot's builders (a function each
  answers reaches what it cannot tell, the global config `setGlobalConfig` writes, an exported regular expression),
  `getInput` (its code is another under another host), `loadWizard` (storage), `persisted` and `useTranslation` (Solid's
  primitives, MO-15c), `format` (the host's zone) and `formatDistanceToNow` (the clock), `marked` (a later turn); `zoom`,
  `micromark` (not read: a `umd` condition, a CommonJS `debug`) and culori (no types to draft from) are not read.
  `rx-tsc --rx-words` counts `import pure { x }` as proven where the draft the import reads writes `pure fn x`
  (MO-15b). Claimed and proven, before (370e6003) and after: the 49 r7–r11 apps 66 claimed / 2 proven and 66 / 5 (the three: MO-15c's shared solid-i18next rows that r10's e02 reads; none from the summaries); the benchmark's 39 tasks 121 / 152 and 121 / 152. *Cost:* the summaries are made once a host a draft (valibot's whole draft, about 400 exports,
  0.7 s more; date-fns 0.2 s; most packages nothing to measure).
- **MO-15f (`reads`: quiet, not determined, asked once) — ruled 2026-12-01.** Roadmap item 3 of the `pure` study
  (FABLE-PURE.md §4, §7.2, §7.3, §8 row 3). `pure` is two properties (04 R-io-4): *quiet* is needed wherever a call is
  made, *determined* only where its answer is kept — an equation that may compute again, a view. A call made once needs
  quiet alone (04 R-io-5: an equation of the module's top level that never changes, a source's first value, an awaited
  call, a handler), and an app had to write a false `pure` to make one there.
  - *The word.* `export reads fn f(…)` (and `export reads class`), `import reads { f } from "m"` (and `import reads X
    from "m"`): the call writes nothing that was there before it, and reads what may change. Contextual — a word only
    before `fn`/`class` in a row, before the braces or a default's name in an import — so `reads` stays a name. It
    passes MO-8r: without it a correct program that reads the clock, a stored value, the host's locale or configuration
    once, where the app or the component is made, cannot be written without claiming more than is true (`pure`), and
    the mistake Solid programs make — a clock or a stored value read where an answer is kept, a text that never
    updates — cannot be refused with its reason; for more than one library: date-fns (`formatDistanceToNow`,
    `isToday`, `isPast`, `startOfToday`), dayjs (`dayjs()`), luxon (`DateTime.now`), i18next's `t`, an app's own
    storage readers (r7's `loadWizard`). No row may say both `pure` and `reads`, and a `draft` parameter is refused
    with `reads` as with `pure` (MO-10i).
  - *Where it is accepted, where refused.* Accepted where a call is made once (R-io-5), refused elsewhere as
    `IO_IN_REACTIVE` (in a `fn`, `IO_IN_FN`), rule R-io-5, saying why it is not `pure` — rx-declare's reason, written on
    the line above the row it drafts (`//@ reads: it calls sessionStorage.getItem (storage) at session.js:5`), else
    "its row says `reads`" — that nothing will ask it again, so what it shows never updates, where a call is made once
    (`source later := now(…)`, written again from a handler), and what says otherwise: over a draft, `extend pure fn f`
    in `rx-types/<spec>.d.rx`; a hand-written row, `export pure fn f` there; `import reads`, `import pure` in its place.
    Each pastes (`compiler/test/corpus.mjs`: a drafted `reads` row's `x = f(…)` where the component is made). `pure`
    on the import does not lower a drafted `reads` (the draft read the code; the import is believed only where nothing
    shows otherwise, MO-8l): the call is accepted where it is made once, and refused where its answer is kept, the
    message saying so. `reads` on the import over a row written by hand that says io is `IMPORT_ROW_MISMATCH` (MO-15f),
    as `pure` is (MO-8b); over a draft's io row it is the import's word, as `import pure` is. An io call made once is
    told, after its way through, that `import reads` would do there. A method of a `reads` import reads too (MO-8t).
  - *rx-declare* writes `reads` where the call is quiet and not `pure` (`compiler/words/src/own.rs`, *quiet*): the
    summaries read the call again with what a quiet call may read allowed — the clock (`Date`, `performance.now()`),
    the host's locale and zone (`Intl`'s formatters, a Date's local getters, `toLocale*`, `navigator.language`), a
    stored value (`localStorage.getItem`, `sessionStorage.getItem`), chance (`Math.random`), state another export
    writes, what it converts, reads or lists of what it is given (the caller's own code, MO-8j), the caller's class
    (`new x.constructor(…)`) — and every write refused as for `pure`: what the call did not make, the world's (storage
    set, the page, the console, a timer, the network, a performance mark, the clipboard), a method of what it is given.
    Two rules are the quiet reading's own: state that may change is read as it is only where the reference lets nothing
    go or hands it back whole (`return o.n`) — what is let go (into a list, as `this`, as a default) may be written
    through another name, which the summaries do not follow — and stepping or testing what the package holds (an
    iterator's `next`, a regular expression's `test`/`exec`, a `/g` one or a pattern the caller gave handed to
    `replace`, `split`, `match`) is a write of it (`lastIndex`). A function the call answers is read for `pure`: it may
    be called anywhere. Not drafted where the row also `instantiates`. `rx-declare --why` gives both reasons.
  - *Checked.* Development (MO-15a): a `reads` row written by hand and `import reads` are bound through `__rt.word` with
    `reads`/`import-reads`; the call is never made twice nor asked again (MO-15d: what it reads may change), and what it
    is lent refuses to change, naming the word (`FALSE_WORD, MO-15f`). A drafted `reads` row is the code's, and `import
    pure` over it is not believed: nothing to check. rx-verify (`reads` obligation): refuted by what a run shows it
    writes (what it is given, the global object, the page, a timer left to run — not what it asks of the clock or
    chance), and by SV-7c's two sides: a plain answer steady on each side that differs between them. rx-tsc
    (MO-15b) counts `reads` as a word, and `import reads { x }` as proven where the draft shows `reads` or `pure`;
    `import pure { x }` over a drafted `reads` stays claimed, saying so. The soundness suite (`test/words-cases.js`):
    each `pure` case of `words/cases.json` says whether the call is quiet (`reads: true`, 23 of them; `own/reads/*`, 15
    twins: 11 refused — storage set, an iterator the package holds stepped, a `/g` regular expression tested or given
    to `replace`, configuration set, a Date it holds set, the console, a mark, the clipboard, a method of what it is
    given, a function it does not know lent what it was given — and 4 honest), and the adversarial packages whose `f`
    is drafted `reads` are listed, each read by hand, in `words/reads.json` (233: `f` only reads what another export
    changes, converts what it is given, asks the clock or chance); a draft of `reads` anywhere else fails. Its first
    build skipped what `pure` asks of state altogether, and the suite found it proving calls that write: own.rs follows
    state only by its name, and the escape analysis that refuses state let go (`[G].forEach(up)`, a Map keyed by `G`,
    `G` given as `this` or as a default, a function another export stored called) was that check's — hence the rule
    above that keeps it; the `/g` regular expressions and the caller's pattern were found the same way. 6,241 checks, none proven falsely.
  - *Measured* (2026-12-01, against cb35d6ed). The pure census (283 modules, 2,397 fn rows): 214 / 7 / 1,424 / 752 as
    before, 9 of the 1,424 drafted `reads` (solid-primitives' `ascending`, `descending`, `compare`, `getColorChannels`,
    `shallowObjectCopy`, `getOccurrence`, valibot's `_isValueMatch`, two tasks' own modules; each read by hand). The 72
    packages r7–r11's apps import, drafted again: 3 `reads` rows (date-fns' `isExists`, valibot's `_isValueMatch`,
    `getOccurrence`), the drafts otherwise alike; none is called by an app. Of the 41 `import pure` sites none changes:
    only `loadWizard` is proven `reads` (storage), and its module has no declaration in the apps; date-fns'
    `formatDistanceToNow` is not read as quiet (`normalizeDates` hands `constructFrom.bind(…)` to `map`), so c04 is no
    refusal; `marked.use` and `Decimal.set` write. The 49 apps, both builds, Chromium: what the checkers say is the same
    for each; the frames alike in 47 of 49 (development) and 48 of 49 (production), e06's debounce and d08's pixels
    differing as they do run to run. Variants: b09 with `import reads { loadWizard }`, or with the drafted `export reads fn loadWizard` and a plain
    import, is accepted and runs frame for frame as b09; without either, IO_IN_REACTIVE, which says `import reads` would
    do; c04 with `import reads { formatDistanceToNow }` is refused at the view, with the reason; e02 with `import reads
    i18next` loses the IO_IN_REACTIVE its `i18next.createInstance()` at the top level had without `pure`, and keeps its
    two true refusals (MO-15c). rx-tsc: the 49 apps 66 claimed / 5 proven as before; b09 with the draft 9 / 0 → 8 / 1;
    the benchmark's 39 tasks 121 / 152 as before. Census 1,875 (2,113 with the benchmark), newly refused 0, newly
    accepted 0, other changes 0 (8 added, S-module-54).
  - *Not done: "pure given configuration"* (the study's §7.2 third row). The draft would name the configuring exports
    the summaries find (`setGlobalConfig`, `useMode`, `marked.use`, `Decimal.set`), and `pure` would hold while they
    are called only at the module's top level before any equation runs. It is not sound in general: a configuring
    export is handed out, so any other module of the app may call it at any time (another package, a handler), which
    is the assumption MO-15e refuses to make; and it needs two words (one on the reader, one on the writer). Item 4 (a
    signal the configuring export writes) is the full fix. Until then the configuring call itself (`marked.use(…)`,
    `Decimal.set(…)`) is a write, not `reads`: an app that calls it at the top level and also reads the package in an
    equation keeps its `import pure`, the claim MO-15d watches.

## Diagnostics this document adds

| code | bin | rule |
| --- | --- | --- |
| `TOP_LEVEL_MARKUP` | S | MO-1c |
| `SHADOWED_IMPORT` | S | MO-1d |
| `WRITE_TO_NON_SOURCE` | S | MO-2a; MO-10i for a path that is no draft's |
| `IMPORT_ROW_MISMATCH` | S | MO-4a, MO-8b, MO-15f (`reads` on the import over a row that says io) |
| `MODULE_CYCLE` | S | MO-5 |
| `NOT_EXPORTED`, `MODULE_NOT_FOUND` | S | MO-6a, MO-9a; MO-8b (a declared JS module), MO-12a, MO-12e (a context), MO-14f (a host's import from JavaScript) |
| `IO_IN_REACTIVE`, `IO_IN_FN`, `ACTION_CALLED_IN_OWNED_SCOPE` on a JS call | S | MO-10b, MO-8t, MO-13b; MO-15f, 04 R-io-5 (a `reads` call where its answer is kept) |
| `INSTANTIATION_NOT_BOUND`, `SNAPSHOT_ARGUMENT`, `SNAPSHOT_KEPT` on a primitive | S | MO-10a, MO-10b, MO-10k |
| `REACTIVE_WRITE_IN_OWNED_SCOPE` in a pure callback (a fn's unmarked parameter, a component's prop marked `pure` or typed to answer a value) | S | MO-10g |
| `RESULT_AS_VALUE` | S | MO-10f, MO-10l |
| `DRAFT_ESCAPES`, `MUTATION_IN_PLACE` | S | MO-10i |
| `UNKNOWN_COMPONENT` | S | MO-8k, MO-11a, MO-11q |
| `COMPONENT_AS_VALUE` | S | MO-11c, MO-11t, MO-11f |
| `VIEW_FN_EXPECTED`, `VIEW_FN_MISPLACED` | S | MO-11k |
| `NESTED_NOT_RENDERED` | S | MO-11i, MO-14f |
| `CONTEXT_NOT_FOUND` | S | MO-7, RG-7b; MO-12b for a hook; MO-11s, MO-11u, MO-14c by placement |
| `UNHANDLED_FAILURE`, `ASYNC_OUTSIDE_LOADING_BOUNDARY`, `CLIENT_QUESTION_UNHELD` by placement | S | MO-10l, MO-11c, MO-11s, MO-11u, MO-14c |
| `PARSE` of a declaration | U | MO-8b (a second row), MO-8t, MO-10f, MO-10i (`pure` or `reads` with `draft`), MO-11i, MO-11u, MO-12c, a withdrawn word |
| `DECLARATION_VERSION`, `DECLARATION_MISMATCH`, `UNVERIFIED_ROW`, `HOST_VIEW_STALE` | tools | MO-8f; MO-8o, 13 TY-6; MO-8j; MO-14g |
| `FALSE_WORD` (run time, development build) | R | MO-15a, MO-15d |

## Withdrawn rules

An ID here is refused by name in both parsers, or is no longer a form. The
rule as it was, why it was withdrawn and what it would take to return are in
the archive.

| ID | was | now |
| --- | --- | --- |
| **MO-8p** | several rows of one fn's name (overloads) | one row (MO-8b); a call is typed by the library's own overloads |
| **MO-10h** | `signal` on a parameter | a signal made in a module of the app's own (MO-10c) |
| **MO-10j** | `tracked` before a function type | no word on a fn's parameter: an unmarked function type is pure; `pure` on a component's prop (MO-10g, 2026-11-29) |
| **MO-11l** | `renders` alone | no word (MO-11s), or `renders(H)` (MO-11u) |
| **MO-11n** | `renders(root, …)` | no word (MO-11s) |
| **MO-11o** | `renders(later)`, `carries`, a prop's `renders T`, `RENDERS_ESCAPES`, `keeps(…)` | a factory (MO-11f, MO-11i) or `renders(H)` |
| **MO-11p** | `nests(component under parent)`, `under(…)`, `outlet` | `nests(children in component)` (MO-11i), or a host declaration (MO-14f) |
| | `forwards` (MO-11g), `joins(…)` (MO-11i), `methods(…)`, `trusted` (MO-8j) | `pure`; the library's own types; `peek`; strict mode is a project's |
| | `pending` / `fails(E)` before a declared result's plain field (MO-10f) | before its `ref` part (MO-10l); restored 2026-11-29 as MO-10m |
| | `holds` on a field | `pending` |

## Rulings

Settled, in the order they were taken: file = module, and a module boundary is
a value boundary (07, 2026-10-22); contexts are declared (MO-7, 2026-10-23);
module state is a singleton per app, no import cycles, `.rx` rows are the
signature's, the `.d.rx` notation (2026-10-26). Taken by default and open to a
maintainer's veto: MO-1d, MO-9, MO-10, MO-11 and DV-24, MO-12, MO-13, MO-14.
Ruled since: MO-8q and MO-8r (2026-11-22; the settlement of the one-library
words, 2026-11-23), MO-10k (2026-11-22), MO-10l and MO-11t (2026-11-23),
MO-11u (2026-11-24), MO-8t and MO-8u (2026-11-25), MO-8x (2026-11-28), MO-10m
and MO-8y (2026-11-29).

Executable: S-module-1 to S-module-43, S-app-shop, S-check-3; `compiler/test/aliases.mjs` (MO-8x); `ref/overlay.cases.json` (MO-8y, MO-10g's options, R-8 over a declared result: run by both implementations); the units named
for each rule in `ref/units.ts` and `compiler/src/`; `bench/tasks` and
`bench/coverage`.
