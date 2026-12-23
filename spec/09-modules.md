# 09 — Modules

**Status: OPEN (2026-10-23).** A program is a set of `.rx` modules. This
document says what an import binds, what crosses a module boundary, and what
the checker knows about another module (its signature, never its body). It
makes 08 CN-4b executable. `ref/src/modules.ts` loads a program,
`ref/src/check.ts` checks it module by module, and every runner executes
it: the interpreter, the Solid oracle, and the compiler, which emits one ES
module per `.rx` module (the compiled, server and types runners). `S-module-1` and `S-app-shop` cover it; `S-module-3`
covers a module read by its `.d.rx` (MO-9).

Rulings: file = module (07, 2026-10-22); a module boundary is a value
boundary (07 §1, 2026-10-22). The rest was taken by default and ruled 2026-10-26 —
see the list at the end.

---

## MO-1 — Instantiation

- **MO-1a.** `import { a, b as c } from "./x.rx"` binds names that `x.rx`
  exports. The path is relative to the importing file. A named relative
  import from `./x` tries `./x.rx`, then `./x/index.rx`, then the existing
  JavaScript lookup. A trailing slash selects the index. A generated
  signature (MO-9) can stand in for either file. An ordinary JS declaration
  beside `./x` stays a JS declaration. Explicit extensions keep their meaning.
- **MO-1b.** Each module is instantiated **once per app**: its top-level
  sources, equations and effects exist once, and every importer reads the
  same ones. Module-level state is app state — not a JS module variable: on
  the server an app is a request (SV-4), so nothing in it outlives or is
  shared beyond its request. Dependencies are instantiated before their
  importers.
- **MO-1c.** [ruled 2026-10-25] A module has no markup at its top level
  (`TOP_LEVEL_MARKUP`). The app's view is the entry module's default
  component, `export default component App() { … }`: the runtime mounts it,
  as Solid's `render(() => <App />, el)`. A module imported for its exports
  may have a default component too; it is a component like any other.
- **MO-1d.** [taken by default 2026-10-27] A declaration in a nested block
  may not shadow a name an import bound (`SHADOWED_IMPORT`): rename one,
  `import { filter as keep }`. A declaration that hides an imported
  function turns every call of it in that block into a call of a
  value, which nothing checks before run time (no type checker in the
  loop, 11). Found in round 4 of the AI eval: a component's
  `source filter` hid the prelude's `filter`.
- **MO-1f.** [taken by default 2026-12-13] A local name an import binds
  is bound once in its module (`DUPLICATE_DECLARATION`). A second import
  binding of it — from another module or the same one, named or default,
  `.rx` or JS, a value or a type-only import — and a declaration of it in
  the same block (a source, an equation, a function, a component, an
  action, a context, an error class, a type) are refused, in either order.
  JavaScript allows one binding per name in a module scope: the emitted
  module would declare the name twice, a SyntaxError when it loads, and two
  type meanings of one name are refused by the TypeScript projection.
  One export under two local names (`import { a, a as b }`), distinct
  aliases of one name from two modules, and a forwarded name (MO-1e, which
  binds nothing locally) stay legal. See S-module-60.
- **MO-1e.** `export { x, y as z } from "./model"` forwards named values
  from a ReactiveScript module. The forwarding file binds no local names.
  Its public names must be unique (`DUPLICATE_DECLARATION`). The binding,
  its generic signature, effect and ownership rules, and the identities of
  contexts and error classes all come from the declaring module. The
  printed signature records forwarded origins as `origin ["z","./model.rx#y",3]`
  with a path relative to the signature and a one-based declaration line
  (zero when unavailable). Native error classes carry an origin even
  when exported directly. Failure rows use the same relative keys.
  See S-module-34 and S-module-36.

## MO-2 — The value boundary

- **MO-2a.** An imported source is read-only in the importing module:
  `x := …` and `guess x := …` through an import are
  `WRITE_TO_NON_SOURCE` (rule MO-2). The exporting module exports actions as
  its write interface (`export action select(id) { selected := id }`).
- **MO-2b.** `refresh x` and `affects x` of an imported question are
  allowed: they ask, they do not write. `refresh f` of a function asks
  again every answer that calls it, whichever module they are in (AC-4a).
- **MO-2c.** Reading an import is an ordinary read: rows, holds and lanes are
  the same as for a local name (`latest discount` in `main.rx` over
  `catalog.rx`'s question, S-app-shop instant 5).

## MO-3 — Signatures

A module is checked against its imports' **signatures**, never their bodies
(CN-4b). The checker infers a signature for every export.

Each export occupies one physical line in `.d.rx`. If the declaration
contains a line break or a comment delimiter that would truncate its type,
the writer quotes the text after `export ` as a JSON string, escaping
slashes. The reader decodes it before parsing the same signature grammar.
This preserves newlines that separate TypeScript fields and keeps editor
locations stable (S-module-40).

| export | what an importer sees |
| --- | --- |
| `source x` | a read-only reactive name; its rows (`pending`, `lane`, `fails(…)`); whether it is a question |
| `x = e` | its rows, including `io` when it is bound to an io value, and the signature of its value (MO-3a) |
| `fn f(ref a, b)` | its parameters (value, `ref` or rest, E-9), whether it instantiates (RG-6), its context requirements (`uses`), its rows, and what a promise it returns rejects with (R-f-8), plus the signature of its result (MO-3a) |
| `action f` | `io` (R-io-2); it never fails (R-f-6) |
| `error C(…)` | an error class (R-f-1) |
| `component C` | its **summary**, below |

**MO-3a (Value signatures).** An equation, a function result and a context
default can carry a record, tuple or callable. Each field, tuple position
and call result has its own value signature. Reading a field can hold or
fail. Calling a function can perform io, instantiate state, return a promise
that rejects, or yield another such value. Storing a closure that captures
an instance is subject to O-3. A value carrying components checked at its
binding is subject to MO-11l.

A known selection takes only that part. An unknown selection combines all
possible parts. A conditional combines both alternatives at each path.
A function that returns part of a parameter preserves the corresponding
part of the actual argument, even inside another record or returned closure.
For example, given `fn box(x) { { item: x } }`, calling `box(save).item()`
has the same restriction as calling `save()`. This applies across imports
and through printed declarations (S-module-31, S-module-32).

A helper's result records immediate callback calls (`runs`) separately from
values obtained by invoking callbacks (`answers`). Each call describes the
callable and its arguments. A requirement says whether the answer is returned,
consumed synchronously or awaited, including which failures a catch handles.
An answer records the selected path and whether the promise was consumed.
Substitution preserves parameters bound inside a returned closure. A callback
used exclusively as a callee can have a borrow path beginning with `()`.
A bare use or capture prevents that proof (O-3). These summaries travel in
the same `.d.rx` signature through a re-export or an installed package.

Selecting `call`, `apply` or `bind` on a known callable preserves its
contract. The first two invoke the target with the arguments after the
receiver or the supplied argument list. Binding captures a prefix of
arguments. The target's effects happen when the bound function is called.
The signature stores the target, captured arguments and operation in
`adapters`. An unresolved parameter keeps its selection until substitution,
so a record with a field named `apply` can still describe its own method.

Array operations that return elements or copies preserve restrictions on
the possible elements. For example, `xs.slice().at(0)` selects position
zero. A dynamic index or an operation that reorders elements combines
possible positions. See S-module-57.

A component's summary is what the static application tree needs from it
(R-f-5, RG-7b), reduced to the component's own boundary:

- **what escapes its root:** the failure classes its own readers (and the
  components it applies) let out, which continue at each place it is
  applied, and the provisions it `use`s that nothing inside it provides;
- **per prop:** the classes discharged on *every* path from the
  component's reads of that prop to its root. A class not in that set comes
  out at the application with that application's argument. For
  `children`, the same holds for provisions. A prop an action reads also
  records what the action catches: an argument with another class is
  refused at the application (R-f-6);
- **how a prop is used (MO-11l):** when all uses can be named, the
  field reads and calls a child makes through that prop. Each application
  checks those operations against the declaration of the value it passes.
- **what a prop renders (MO-11o):** a prop the component gives on, as it
  is, to a prop that renders what its value carries (a router handed to
  the library's provider) is one the component renders in turn: the
  importer names the components its argument carries and checks them
  under what the summary discharges above that place. `.d.rx`: `router:
  renders provides(./tsr.d.rx#router)`;
- **what a prop takes (MO-10f):** the fields of a prop that its type says
  hold or fail where they are read, so that a JS result with such fields
  may be given whole. `.d.rx`: `query: takes(data pending fails(Error))`;
- **what it calls (R-io-3a):** prop and context paths called in reactive
  scope, including through another component, plus the paths to actions
  provided to children. An importer checks those calls against the values
  supplied at the application (S-module-30).
- **what it stores (O-3):** each prop it stores where the stored value
  outlives the component (in a source of its module, or through a
  provision above it), passed on to a component that does included. A
  closure passed for one is checked at the application against that
  place. `.d.rx`: `retains(onPick: module, onFocus: ./form.rx#fields)`.

- **what it does in one change (06 AC-1d, AC-1h) [2026-12-23]:** two
  things it does with what it is given, where only the application knows
  whether they are one source: it calls `props.set` and then reads
  `props.n`. `.d.rx`: `changes([{"kind":"stale","first":{"asks":[["props",
  "set"]]},"then":{"at":[["props","n"]]},"names":["props.set(…)",
  "props.n"]}])`. The kinds are `stale` (it writes, then reads), `lost` (it
  gives a function a value computed from what that function replaces),
  `beside` (one part writes `n` as a function of its value, another sends
  what it read there) and `holds` (what it calls in a change that ends later:
  `first` at once, `then` also after an `await`). `gives` says what each
  context it provides is.
- **what an action of it cannot catch for its caller (04 R-f-6)
  [2026-12-23]:** `await props.save(id)` in an action, outside a `try`. The
  component's `props` row then has a member named after the call,
  `"save()"`: what is given there may not reject. Each application is held to
  it.

An equation, a function and an action also say where they stand in their
module's sources: `state({"moves":[["./cart.rx#items"]],"sees":…})`. A
place is the declaration's key and a path in it. `from` and `uses` are what
reading the value reads; `moves`, `sees`, `turns`, `hands` and `puts` what a
call writes before its first `await`, what it reads, what it writes as a
function of the value there, what the values it stores or sends were
computed from, and where it puts each argument; `held` those an action of
the module holds; `late` what a call writes after its first `await`, and
`counts` what it computes from the value it replaces, whenever it does.
`"made":true` is a value some call answered: what a method of it does is not
known. `"safe":[]` is a function whose promise never rejects (04 R-f-6). `"again":[["./db.d.rx#people"]]` lists the declared
questions a call asks again (06 AC-4b): `[]` none, and without the word it may ask any. A hook's own sources stand under `own`, which each
instance replaces with its name. A signature without these words claims
nothing: version 16 always prints them where there is something to say.

The summary is exact for the checks it serves: a class escapes a set of
paths iff it is missing from the intersection of what the paths discharge.

`ref/check.ts --signature file.rx` prints a program's signatures as `.d.rx`
text, and that text is the whole signature: it is read back in place of the
module (MO-9).

```rx
export source products: pending fails(Error) = …      // `= …`: a question (ST-5); `:= …` a plain source
export discount: pending fails(Error)
export pure fn qtyOf(id)
export action setCoupon(code, message?)
export component Panel(props: { title; children: catches(Error) }) shape(roots section; children-at section)
export context who: string
export component Badge(props: {}) uses(./ui.rx#who) shape(roots b)
export component Save(props: { v: unrendered action go catches(nothing) })
```

Action signatures retain parameter names and optional markers for AC-1f.
A legacy `export action setCoupon` with no parameter list leaves the count
unknown. An explicit `export action clear()` accepts zero arguments.

## MO-4 — Rows at the boundary

- **MO-4a.** An `.rx` import's rows are its signature's. Neither escape
  applies: `import pure { f } from "./x.rx"` where `f` is `io` in the
  signature is `IMPORT_ROW_MISMATCH`, and `fails A | B` on an `.rx` import is
  `IMPORT_ROW_MISMATCH` (both assert rows at the JS boundary only — R-io-4,
  R-f-8, CN-5).
- **MO-4b.** Without `pure`, an `.rx` import is not `io` unless its signature
  says so: a pure `fn` from another module is callable in reactive scope.

## MO-5 — Runtime dependencies are acyclic

- **MO-5.** A cycle of value imports or re-exports is `MODULE_CYCLE`.
  `import type { T as U } from "./model"` and
  `export type { T } from "./model"` are erased. Their targets are
  checked, including across cycles, but these edges contribute no module
  initialization, effects, or styles. Every forwarded type must ultimately
  name an exported type declaration. A loop of aliases alone supplies no
  type (`NOT_EXPORTED`). See S-module-35.

## MO-6 — Names

- **MO-6a.** Importing a name a module does not export is `NOT_EXPORTED`;
  an `.rx` path that does not resolve is `MODULE_NOT_FOUND`.
- **MO-6b (Lexical across modules).** An imported component, `fn` or
  action resolves names where it was declared, never where it is applied
  (RG-7a). `ui.rx`'s `Badge` calls `initials` from `store.rx`, which
  `main.rx` does not import (S-module-1). The runtimes follow: a binding
  carries its declaring region, and a component's region is owned at the
  application but resolves names from the declaration.
- **MO-6c.** An export is a top-level declaration or a named re-export.
  `export type T` is importable (`import { T } from "./x.rx"`) and binds no
  value: types are text to the checker (07 §2). (The first text refused the
  import, found by S-ai2-settings.)

  A type and a value can share one exported name. For example, a module can
  export both `type Box<T>` and `fn Box<T>`. A named value re-export such as
  `export { Box as Item } from "./core"` carries both meanings to `Item`.
  A type-only re-export carries only the type. Duplicate exports within a
  namespace still fail E-7. A paired name has two entries in the native
  signature. The TypeScript declaration preserves the generic type and
  public overloads. The native function has one set of reactive requirements.

  A named `export type { Options as Props } from "./parts.js"` or a
  type-only re-export from a package preserves the public TypeScript type
  without adding a runtime dependency. When a JS declaration file exists,
  its exported names and explicit render props are checked too. A value
  re-export still requires a native module (S-module-47).

## MO-6d — Native packages

The `reactivescript` condition in a package export map selects a native
module or its compiled `.d.rx` signature. Resolve from the importing file,
using the closest installation and the active platform (`browser` or
`node`). An exact subpath precedes the most specific matching pattern.
The nearest enclosing package scope ends at the first `package.json` or
`node_modules` boundary. A scope with the requested package name and an
export map resolves its own subpaths before any installed copy. A matched
`null` stops condition selection, including fallback to a later `default`.
An unavailable native export is `MODULE_NOT_FOUND` and cannot acquire a JS
overlay or an inferred JS effect (S-module-58). A subpath whose row names no
`reactivescript` module, but a JavaScript file the package declares
(MO-10c), is that declared module: a native package can publish the JS its
modules import (route factories, a provider), and its declaration, shared
by both targets beside the row's `types` file, is the one the package's
native signatures name, so a context it declares is one context to both
(S-module-64). A `null` row, or a file with no declaration, stays
unavailable. A JS package without
this condition continues to use MO-8. The type projection keeps the bare
specifier for TypeScript's `types` condition. A native row may name that
projection under an `rx-projection` condition before `types` and point
`types` at the module's JavaScript view, `<module>.abi.d.ts` (G9 split,
opt-in): the factory as its default export and every named export
type-only, as the compiled JavaScript has no named exports. RX tools add
`rx-projection` to TypeScript's `customConditions`. Plain TypeScript does
not, and refuses a named value import (guide/packages.md).

A compiled package imports the JS module factory by its public specifier.
The runtime memoizes the factory on the app (MO-1b). A declaration's
identity uses its canonical installed module path. For an identity that
crosses packages, a printed signature can include
`// rx-link ["rxdep0/",["@acme/ui","@acme/forms/core"]]`. Resolve each
specifier from the previous installation and interpret keys with that
prefix relative to the last target. This preserves context and error
identity across package re-exports, symlinks and dependency hoisting.
Link identifiers are `rxdep` followed by decimal digits and a slash. Each
referenced identifier must have exactly one link in the installed signature.
A library build writing one shared signature requires the same signature
from both browser and server compilation. The [package guide](../guide/packages.md)
defines the build layout.

## MO-7 — Contexts across modules

- **MO-7 (ruled 2026-10-23).** A context is a declaration (RG-7a), so it
  crosses modules like any export: `export context who: string` in
  `ui.rx`, `import { who } from "./ui.rx"` and `provide who = …` in the
  module that renders `Badge` (S-module-1). Two modules that each declare
  `accent` declare two contexts, and a provision of one is not a provision
  of the other (S-context-1). An imported component's summary names the
  contexts it needs by declaration (`uses(ui.rx#who)`), checked above each
  place it is applied. An exported context's type is its contract on both
  sides (RG-7e): a provider in one module and a reader in another agree
  through the declaration, not through each other.

## MO-8 — Declaration files for JS modules

- **MO-8a.** A JS module may have a declaration file beside it: for
  `import … from "./api"`, the file `./api.d.rx` (an extension `.js` or
  `.ts` on the import is dropped). For every other JavaScript or
  TypeScript module — `./x.mjs`, `./x.cjs`, `./x.jsx`, `./x.tsx`,
  `./x.mts`, `./x.cts` — the file's whole name comes first, `x.cjs.d.rx`,
  then `x.d.rx` (as TypeScript's `x.d.cts`); the first that exists is the
  declaration (revised 2026-11-21 after review; TypeScript's extensions
  added 2026-11-22, when the checker read `x.tsx.d.rx` alone and the
  tooling `x.d.rx` alone). rx-tsc, the boundary check (TY-6) and
  `rx-verify` read the same names in the same order (`beside.js`). It declares each export in
  rows, once, in the same notation as an `.rx` signature (MO-3):

  ```rx
  export pure fn fetchUser(id: number) rejects(NotFound | Offline)   // safe to call from reactive scope (R-io-4); its promise rejects with these (R-f-8)
  export fn saveUser(id: number, name: string) rejects(Offline)     // io: dirty is the default
  export error NotFound                                             // a JS class that is an error class (R-f-1)
  export type User = { id: number; name: string }
  
```

  `pure` is still the only row word that lowers taint and points one way;
  `rejects(…)` defaults to `Error`. In every `.d.rx` — written for a JS
  module or printed for an `.rx` one — `pure fn` is pure, `fn` is io, and
  `action` is an action.
- **MO-8b.** With a declaration file, the file is the row, as a signature is
  for an `.rx` import (MO-4a): an import that names an undeclared export is
  `NOT_EXPORTED`; `pure` on the import must agree (`IMPORT_ROW_MISMATCH`
  for an io export), except for a generated draft's default under MO-8l.
  `fails` on the import is refused. Without one, a JS
  import is what R-io-4 and R-f-8 say: io unless `pure`, `fails(Error)`
  unless narrowed at the import. The declaration is unchecked against the
  JS, as `pure` is (CN-5): it is the boundary's one statement, written once
  instead of at every import (S-module-2).
- **MO-8c.** A JS import, relative (`./util.js`) or a package's, stays an
  ES import in the compiled module, for the bundler to resolve; no
  `package.json` `#imports` alias is needed. `./api` is one like any other
  in an application (2026-12-22; it was taken for the injected API, so an
  app's own `api.ts` was never loaded). Only a conformance build injects it
  (`createApp({ api })`, CP-4c).
- **MO-8d (Type parameters) — proposed 2026-11-18.** A declared fn may
  have TypeScript type parameters, `export pure fn defineRoute<const S
  extends string>(route: { path: S; … })`, and a declared type may too
  (`export type RouteParams<S> = …`). They are TypeScript's text: the
  checker reads none of it, and the projection's `.d.ts` carries it as
  written (TY-1c), so a library's own inference reaches `.rx` code that
  calls it (S-module-8).
- **MO-8e (Optional parameters) — proposed 2026-11-18.** A declared fn's
  parameter may be optional, `export pure fn createDebounced(ref source:
  string, ms?: number): ref string`. A call may leave it out (a trailing
  argument only, as in TypeScript); the `.d.ts` written from the
  declaration and TY-6's boundary check write it `ms?: number`. The
  checker reads nothing more from it (S-module-13).

- **MO-8f (Pinned to a version) — proposed 2026-11-18.** A declaration may
  say which version of a package it was written for, on a line of its own:
  `//@ for @tanstack/solid-query ^6.0.0`. It is a comment to the checker;
  `rx-tsc` refuses the declaration when the installed package is outside the
  range (`DECLARATION_VERSION`), since rows written for one version may be
  wrong about the next. `rx-declare` writes the pin of the version it drafted
  from. Ranges: an exact version, `^`, `~`, `>=`, `>`, `<=`, `<`, joined by `||`.
  The installed version is the one each importer's import resolves to
  (revised 2026-11-21): a declaration consumed from two folders of a
  workspace is checked against the package as each folder has it, and a
  declaration consumed from anywhere in the program counts, not only one
  beside a module (13 TY-6e).

- **MO-8g (Values) — proposed 2026-11-18.** `export const pageSearch:
  Schema` declares a value the module exports (a validator, a config
  object, a symbol): imported, it is read as any import is, never io, and
  projected as `export declare const`. TY-6 checks its type. A call of the
  value itself (`v(x)`, or through a name bound to it) is a JS call, io
  (R-io-4): the row says nothing of what a call does. A function that writes
  nothing is declared `pure fn` (2026-12-13; before, the call was taken as
  pure, and `client = QueryClient()` compiled in reactive scope).
- **MO-8g2 (Types from another declaration) — 2026-12-21.** The `.d.rx` of a
  relative module may import types from another one beside it, `import type {
  Card } from "./api"` (or `import { Card } from "./api"`: a declaration has
  no values to import). The names are the types that file exports, through its
  own imports too, and the rows that use them are read as if the types were
  written here: a callback `handler (id) => void` in an imported record is a
  handler (MO-8k). A name the other file does not export is `NOT_EXPORTED`, a
  name declared twice is refused, and so are a cycle of such files and an
  import from a package or from an `.rx` module.

- **MO-8h (Rest parameters) — proposed 2026-11-19.** `export pure fn
  pipe(...items: any[]): any` declares a variadic JS function (valibot's
  `pipe`, `clsx`): a call passes any number of arguments after the fixed
  ones. `rx-declare` drafts it from the types; TypeScript checks the
  arguments as it checks the library's own signature.

- **MO-8i (Where a word goes) — proposed 2026-11-20.** Every word of a
  `.d.rx` row sits by one rule, and the words are `.rx`'s own wherever
  `.rx` has the concept:

  | what the word describes | where it goes | words |
  | --- | --- | --- |
  | the kind of fn | before `fn` | `pure`, `server`, `client` |
  | a parameter | before the parameter, as in an `.rx` fn (`fn f(ref n)`) | `ref`, `signal`, `...` (rest); `draft` on a callback's parameter |
  | a value read | before its type, as in an `.rx` row annotation (`x: pending fails(E) T`) | `ref` (an accessor), `pending`, `fails(E)` on a result, a field or a part; `renders` and `catches(E)` on a prop; `handler` and `tracked` on a function type (MO-10g, MO-10j); `io` on a function type a result's field, an alias or a result answers (MO-10b) |
  | what calling it, or rendering it, does | after the signature | `rejects(E)`, `instantiates`, `uses(c)`, `provides(c)`, `renders`, `renders(root, c…)`, `renders(later)`, `nests(…)`, `joins(field)`, `forwards`, `outlet`, `shape(…)`, `methods(m, …)` (02 E-10), a component's `fails(E)`, `trusted` |
  | a pin | a comment line | `//@ for <package> <range>` |

  **Where a word is a word (2026-12-16).** The words of *a value read* (and
  `key`, `keyed`, `tracked`, `handler`, MO-10g/j/l) stand where a type
  begins: after the `:` of a parameter, a field or a result, after `=>`,
  and inside parentheses, a union, an intersection, an array or a tuple.
  Nowhere else: the same letters inside a string literal type, a template
  literal type, a quoted key (also one that holds a `:`) or a comment, and
  a field, a method, a parameter or a type of that name, are TypeScript's
  and are printed and projected as they were written. A generic function
  type, `<T>(x: T) => T`, is a function type. A method's parameters are the
  method's, not fields beside it. A word in a place where it would mean
  nothing is refused or left out of the projection as MO-10i and MO-10m
  say. A declaration must have readable types for its function parameters,
  results, component props and constants. If the type reader fails, RX
  reports a parse error. An ordinary callback can constrain the caller
  even when its type carries no explicit contract word. A line break
  before an index or generic call signature separates it from the
  previous field. The crate reads these types in `compiler/src/ty.rs`.
  The reference and crate share the cases in `ref/typewords.ts`.
  A signature row ends at the end of its value, even if a literal in
  that value contains the text of the next row (S-module-76).

  A row word names the same row as the `.rx` word for it: a field that may
  wait is `pending` (first drafted as `holds`, now refused with the word
  that replaced it), as an `.rx` value that may wait carries `pending`
  (CN-4a). `rejects(E)` is what a returned promise rejects with, `fails(E)`
  what a read or a render throws: the two words keep the two places apart.
  A member component is named as it is written (`Dialog.Trigger`, MO-11q).

- **MO-8j (Strict declarations) — proposed 2026-11-20.** A row is an
  assertion (MO-8b); by default the checker takes it on trust. A project may
  ask that each row be shown instead: `rx-tsc --rx-strict`, or
  `"reactivescript": { "strict": true }` in the tsconfig (the one `-p`
  names, else the nearest; its own setting, else that of the nearest
  tsconfig it `extends`, which TypeScript does not merge for a key it does
  not know). Then every row of a
  declaration the program imports (`fn`, `component`, `error`, `const`)
  must be one `rx-verify --record` ran and found to hold (or found to have
  nothing to run, as a `pure … instantiates` constructor), recorded beside
  the declaration in `<name>.verified.json`. The hash covers the row and
  the local type definitions it names, transitively. Matching identifiers
  conservatively includes names that may be shadowed. Comments are left
  out and whitespace is collapsed outside string literals, so `"a  b"`
  and `"a b"` are different rows. The alternative is an explicit
  `trusted` after the signature (MO-8i). A row nothing recorded, one
  recorded as a mismatch or as not checked, and one edited since the record
  (its hash changed) are `UNVERIFIED_ROW` (13 TY-7), each saying which and
  what to run. `trusted` changes nothing else: outside strict mode it is
  read and ignored. A row is verified only when every claim the parser reads in it
  was run (revised 2026-11-21 after review): the crate lists them for each
  row (`exists`, `pure`, `uses`, `provides:<context>`, `fields`, `fails`,
  `callbacks:<position>`, `draft`, `placement`; `rxc serve`'s `rows`
  answer). Each context a row provides and each callback position — a
  function-typed parameter, a record parameter's function-typed field, a
  component's function-typed prop (`ref: handler (el) => void`) — is a
  claim of its own (revised 2026-11-21 after a second review): a hook that
  uses `a` answers `provides(a)`, not `provides(a, b)`, and a component's
  export being a function answers none of its callbacks. rx-verify
  reads each row whole, as the parser spans it (a claim on a row's later
  line, `}) provides(theme)`, is the row's), and a claim no check answered —
  one rx-verify cannot run, as `forwards` or `joins(…)` — is recorded as not
  verified, so such a row needs `trusted`. A record carries the version of
  rx-verify's checks it was made with; one from an earlier version (whose
  checks could miss a claim) no longer counts and is said to need a rerun.
  Function arguments also contribute callback paths through local type
  aliases, generic arguments, bounds, nested record methods and tuple
  positions. The compiler reports these additional positions in
  `inferredCallbacks`. Their paths participate in the row's evidence key.
  Reading a ref accessor does not establish invocation of its result.
  Dynamic array positions and repeated recursive paths remain open.
- **MO-8j.1 (Static evidence).** With `--rx-static`, strict checking can
  also discharge a complete row from the current JavaScript AST. The
  scope is an adjacent ES module and its statically resolved local named
  bindings. For a named re-export declared with `typeof import("pkg").name`,
  the checker may also establish binding identity when the declaration
  and bridge resolve to the same explicit ES module entry and named
  export. Ambiguous conditional targets supply no proof. An export's
  existence alone can clear only a binding claim.
  Pure expressions must establish every call and operand under the
  declared input types. Callback, owner, async, result-field and placement
  obligations still require runtime evidence. A current probe mismatch
  takes precedence over an inferred proof. Unsupported syntax supplies no
  proof. The analysis runs again on each check and writes no evidence.
  Recorded runtime evidence also depends on statically named local host
  and probe imports and the versions of their package imports.
- **MO-8k (Where a package's declaration is found) — proposed 2026-11-21.**
  A package import's declaration is the first of these that exists:
  1. the project's, `rx-types/<spec>.d.rx` in the importer's directory or
     one above it (`rx-types/@tanstack/solid-query.d.rx`; a subpath is a
     folder, `rx-types/@kobalte/core/dialog.d.rx`);
  2. the package's own, beside the file the import resolves to (MO-10c);
  3. a shared one, `node_modules/@rx-types/<scope>__<name>/index.d.rx` (a
     subpath: `<subpath>.d.rx`), named as `@types` packages are;
  4. a generated one, `node_modules/.rx-types/<spec>.d.rx`, drafted by the
     tooling from the package's types (MO-8l).

  The project's comes first so that a wrong shipped declaration can be
  replaced without waiting for the package; MO-8f's pin keeps it from going
  stale. The compiled import stays `from "<spec>"` (MO-8c). In rx-tsc, a
  package with no TypeScript types of its own is typed by the declaration
  (TypeScript's `@types` fallback answers with its projection, TY-4b), and a
  project declaration is checked against the package's types where it has
  them (TY-6). With none of the four, the import is what R-io-4 and R-f-8
  say, and a component from it is `UNKNOWN_COMPONENT`, whose message gives
  the `rx-types/` path and the `rx-declare` command that drafts it.
- **MO-8l (Generated declarations) — proposed 2026-11-21.** A package the
  program imports that has no declaration in the first three places of
  MO-8k gets one drafted from its TypeScript types, by the tooling, before
  the program uses the draft. The language server, rx-tsc, Vite, rx-build
  and disk commands of rxc (with Node and the generator available) share
  the same generator. It refreshes the names requested by clients of the
  same installation together. Only its own MO-8l drafts may be replaced.
  The low-level serve and in-memory compiler requests remain read-only.
  The generator writes the draft to `node_modules/.rx-types/<spec>.d.rx` with a first line
  `//@ generated <package>@<version> (MO-8l, draft <n>, types <hash>)`,
  a hash of the resolved TypeScript declaration graph and the package
  manifests consulted during resolution. This includes types reached
  through other packages and renamed re-exports. Adding a nearer
  installation invalidates an earlier lookup. A package that changes at
  the same version (for example a linked workspace package) is
  redrafted too. A draft is written whole (to a file of its own, then
  renamed into place, so a build and the editor never read half of one) and
  only under `.rx-types/`: an import whose path has a `.` or `..` segment
  (`kit/../../src/x`) gets none, since its draft would land beside a source
  file and be read as that module's declaration (MO-8a) (both revised
  2026-11-21 after review). It is kept while that
  version is installed and the drafting rules are draft `<n>`'s, and
  redrafted when either moves (a draft written under an earlier rule, one
  that guessed `pure`, is redone once though the version stands; one that
  must be redone and cannot be, its package's types gone, is removed, so
  the import is undeclared rather than read under an earlier rule); a package with no types gets none, and a row
  the notation cannot say is left out as a comment, not the whole file.
  The draft is `rx-declare`'s from types alone (the package is not run):
  every fn io by default, `ref` where the types show an accessor, components
  with their props. An explicit `import pure` supplies that binding's
  missing purity decision, whether the draft is new, cached or refreshed.
  It changes no other import or row fact, including sides, callbacks,
  cleanup requirements and rejection types. This requires a draft marked
  `//@ generated` locally or in the generated cache. An authored IO row,
  a `trusted` IO row, a cleanup function or an IO contract shipped by a
  package or shared declaration still conflicts (MO-8b). The assertion
  remains unverified under `rx-tsc --rx-strict`, `--rx-static` and
  `rx-audit --strict`, independently of the draft's own undecided rows.
  See S-module-73. What types cannot show is
  left out: where a component it is given is rendered then takes the
  cautious reading (MO-11s); a hook's context (`uses`) and a field that
  waits or throws (`pending`, `fails`) are not checked, and fail at run time
  as they would in TypeScript, until a project declaration (MO-8k, first)
  says them. Under strict declarations (MO-8j) no generated row is
  verified. `RX_GENERATE=0`, or `rx({ generate: false })` for the plugin,
  turns it off. A draft is per installed copy (revised 2026-11-21 after
  review): each import is resolved from the module that writes it, and two
  modules whose imports of one specifier reach two installed copies (two
  siblings of a workspace, each with its own version) get a draft each,
  beside each copy; only imports that reach the same copy and subpath
  share one.
  **Revised 2026-12-14 (the package misuse benchmark, `bench/misuse`;
  corrected the same day after an independent review): a refusal that
  rests only on a draft's undecided word is refused by default, and is
  advice only where the project says so.** A draft's defaults are the
  cautious reading of what its types cannot show, not facts about the
  package: every fn io, a callback not `handler`, a parameter a value (not
  `ref`), a returned instance's methods not `methods(…)`, a component it is
  given rendered under a root of its own (MO-11s). Where a refusal holds
  only because of such a default — `IO_IN_REACTIVE`,
  `ACTION_CALLED_IN_OWNED_SCOPE` or `REACTIVE_WRITE_IN_OWNED_SCOPE` at a
  call of a draft's fn or a closure given to one, or (2026-12-22) at a call
  that runs a callback whose only io is a draft's fn, through helpers and
  other modules (a value's `undecided` names the draft beside its `effect`;
  an io some person declared clears it), `SNAPSHOT_ARGUMENT` for a
  draft's value parameter or an equation bound to a draft's call, and
  `UNHANDLED_FAILURE`, `CONTEXT_NOT_FOUND`, `ASYNC_OUTSIDE_LOADING_BOUNDARY`
  or `CLIENT_QUESTION_UNHELD` for a component only a draft's fn renders —
  the refusal stands, as it would for the same declaration written by a
  person, and its text adds the question to decide and where (the draft's
  home, `rx-types/<spec>.d.rx`, or the draft beside an app's own JS with
  its `//@ generated` line removed). A project that wants to run on
  undecided drafts says so: `"reactivescript": { "drafts": "advice" }` in
  the nearest `package.json` above the module (not one inside
  `node_modules`), or `rxc check --drafts=advice` (`--drafts=refuse`
  overrides the file). Then each such refusal is advice `DRAFT_UNDECIDED`,
  which names the refusal it stands for, the question and the file that
  chose the policy; `rxc check` counts them (`drafts` in `--json`) and the
  Vite plugin prints each once, so the permissive policy is never silent.
  Under either policy:
  - a refusal that holds whatever the draft decides (a write in a view, a
    dropped rejection the draft declares, a store changed in place, a
    setup call given a value that changes) stays an error: the policy
    never downgrades a proven error, only one whose ground is the draft's
    default (S-module-74: `makeBox(n + id)` is refused under advice as
    `makeBox(id + n)` is);
  - a declaration a person wrote (no `//@ generated` line) is a decision
    and is checked as written;
  - under strict declarations (MO-8j) every row of a generated draft — by
    its place (`node_modules/.rx-types/`) or its first line
    (`//@ generated`, which `rx-declare` writes on each draft it makes) —
    and every row an open `// TODO name: …` names is `UNDECIDED_ROW`,
    whatever is recorded: a record, a static proof or `trusted` never
    makes an undecided default a fact. Which file is a declaration is the
    loader's provenance (the modules it read as signatures), never the
    file's first line alone, so a forged or missing header neither hides a
    draft from TY-6 nor makes a source file one (TY-6e).
  `rx-declare <module>` drafts a declaration for the app's own JS beside
  it, in the same form: the names the app's `.rx` files import from it —
  matched by relative path and by every bare specifier the package's
  `exports`/`main` publishes it under — with the decisions types cannot
  make as `// TODO` lines. A module with no TypeScript declarations (a
  `.js` file read through `allowJs`) is drafted with full signatures, since
  an overlay row has nothing to take its signature from (MO-8m). A draft
  covers what the app imported when it was made: a new import of a name it
  lacks is `NOT_EXPORTED`, whose text names the command that drafts it
  again (`rx-declare ./api.js --out api.d.rx`); a package draft is redone
  by the next build (`//@ covers`). What the advice leaves open is checked at run
  time where Solid can: its dev build reports a write in owned scope, an
  action called while a view computes, an untracked read of pending async
  and an async read with no `Loading` above it (S-module-26,
  S-module-73).

- **MO-8m (Semantic overlays).** A final unnamed `...` in a JS function's parameter list,
  or a type export containing just `export type Name`, takes the signature from the
  TypeScript module. An overlay has no type parameter list or named rest parameter.
  `...items` retains its MO-8h meaning. A prefix before `...` describes argument
  positions, including `ref`, `signal`, `draft` and callback obligations. The suffix
  introduces no reactive annotations. The usual effect default, ownership, context,
  placement, result and failure rules apply. All overloads share one set of rows.
  A declaration file containing an overlay supplies no fallback TypeScript module
  (TY-6f). This restriction prevents a generated stub from replacing the generic
  constraints or overload set that the overlay refers to.

## MO-9 — A signature read in place of its module

- **MO-9a.** `import … from "./x.rx"` where there is no `x.rx` but there is
  an `x.d.rx` beside where it would be: the importer is checked against
  that file, read as `x.rx`'s signature (MO-3), and never sees a body —
  separate checking, as one crate is checked against another's metadata.
  With both files, the `.rx` is the module and the `.d.rx` is not read.
  With neither, `MODULE_NOT_FOUND`.
- **MO-9b.** The text is the signature, all of it (`ref/src/signature.ts`
  prints and reads it). An importer checked against a printed `.d.rx` gets
  the verdicts it gets against the body: `ref/run.ts` checks this for every
  scenario program with modules, each module against its imports' printed
  text (S-module-3 is S-module-1 with only the text). Beyond decision 5's
  words, a line carries:
  - `value({"fields":[["run",{"effect":"action"}]]})` records MO-3a as
    a sparse JSON object. A missing entry adds no restriction. `fields` is
    a list of name and signature pairs, with decimal tuple indices and
    `*` for an unknown key. `effect` is `action` or `io`. `instantiates`,
    `owned`, `renders` and `pending` are flags. `fails` and `rejects` list
    classes. `result` contains the value signature after a call. On a named
    fn line the suffix already describes its result. An instantiating
    function returning a fixed record marks the record itself `owned`
    (RG-6d). Each field carries its own read requirements. A source
    initialized with a retained instance keeps those restrictions in
    its `value(…)` suffix. Generic function signatures keep the parameter
    list after the name, as in `export pure fn createSelection<T>(initial: T)
    instantiates`. Type parameters have no runtime representation.
    `args` lists parameter
    projections as `[depth,index,path]`, counting outward from the nearest
    callable, with zero-based indices and paths of field names. Lexical
    region identities stay local. Readers also accept older
    `actions([["nested","run"]])` paths on equations and context defaults.
  - A component's `borrows([["table",".count","()"],["table",".first","!"]])`
    lists the operations that can justify passing a confined value
    (MO-11l). The first word names the prop. A dot prefixes each field,
    `()` calls the preceding value, and a final `!` calls it as a statement
    in imperative scope. A missing prop supplies no permission. The
    compiler infers this list, including uses through other components.
    A function signature uses the same notation with parameter names
    in place of prop names, after any `value(…)` suffix.
  - An action's or a fn's `keeps([0])` lists the zero-based parameters it
    keeps: stores, or passes to a parameter that is kept (03 O-4a). A
    component's `lends({"onReady":[0]})` lists, by prop, the arguments it
    passes that prop's function as closures over its own names, and under
    `"onReady()"` those whose answer is one too (2026-12-19). Both are
    last on the line and inferred; a closure the caller passes to a kept
    parameter, or a function passed for a lent prop that keeps the argument,
    is checked against the regions it captures (`REGION_ESCAPE`). A value
    signature (an instance's action) carries `keeps` and `escapes`: the
    parameters kept within the instance, and beyond it.
  - Each part is read where it stands (2026-12-17), and nothing is looked
    for further on: a string, a template literal and a nested bracket are
    whole, so what a type spells (`") : pending fails("`, `" borrows(["`)
    is never a row. Comments in generic parameters are part of the type
    text. Their quotes and brackets cannot close the list or hide a row.
    What is left over, cut short, unknown, misspelled or
    written twice is an error that names where reading stopped, as in
    `a component's rows near 'junk'`; it is never passed over. The words after a
    parameter list, and the rows after a declaration, may come in any
    order, each once. Each prop name occurs once, and each clause of that
    prop occurs once at most. An action's own `catches` is separate from
    the prop's `catches`. A prop or a field whose name is not plain (letters,
    digits, `_`, `$`, `-`, `.`, and what is not ASCII) is written as a JSON string: `"a;b": view`. A
    context's key holds a `#`, or is `loading`; `retains(…)` also takes
    `module`. A key's path is read up to its `#`, so a folder or a file in it may
    hold a comma, a quote, or parentheses (`./(auth)/a,b's.rx#theme`).
    A printed relative path ending in `.rx#` may include an unmatched
    parenthesis (`./a)1/t.rx#theme`). An opening parenthesis after an
    unmatched close starts another clause, so a missing key cannot
    consume the next clause. A value's `args` projection of a declared
    context requires a key with `#`.
    `ref/signatures.ts` holds the format row by row, with what each
    broken row answers.
  - Version 4 signatures preserve initial availability separately from
    `pending` and `fails`. `first` means a first render can require a loading
    boundary in an SPA. `absent` records possible absence for snapshots.
    `client` records an unseeded client-only question. Components propagate
    the corresponding requirements as `uses(first)` and `uses(loading)`.
    A factory returning a directly seeded question carries `seeded`.
    A first paint supplies an initial answer without handling failures
    or removing the pending row.
  - Actions list visible source identities in `writes`. Callable values
    preserve write identities, relay argument triples and cleanup contracts
    through selection and joins. Declaration keys move with the package.
    Local closure and symbol identities stay in the originating checker.
    `transient` and `delayed` identify parameter positions with dispatch
    lifetime reads and deferred delivery (SC-4a). `cleanup` records automatic registration of
    a release in setup or effect apply (EF-5a), `(cleanup () => void) |
    undefined` one that may set up nothing; the word anywhere else in a type
    is `CONTRACT_WORD_UNREAD`. An ordinary disposer has no such
    registration. An action that answers a release says so in its row's
    `value({"disposer":true})`, so its callers keep the obligation.
  - Installed native signatures require the current header and a generated
    entry contract binding the signature, target code, ABI and, for each
    resolved dependency, a digest of each export it uses: the rows of that
    export's own signature lines (2026-12-17; before, the digest of the
    dependency's whole signature), with, since contract rows 2 (`"rows": 2`
    in `.rx.json`, 2026-12-17), the top-level statements of the `.d.ts`
    beside the signature that declare it — a type's body, a component's
    props, a function's parameter types — and, closed over the names they
    mention, the declarations they reach, followed through the package's own
    relative `.d.ts` files (`export *` included); another package's name stops
    there, its own edge carries it. Comments and white space are not part of
    a row. A contract without the current `rows` is `STALE_PACKAGE`, "its contract was
    written by an earlier rxc". When a function calls a callback it is given
    is a row only as far as a caller's verdict reads it: during the call
    (`runs`, `borrows`, a component's `calls`), whether the answer is
    awaited, dropped or caught (`awaits`, `accepts`), and `handler` (only
    outside any computation, proven for an `.rx` fn); among the later
    times (an effect's apply, `onFlush`, a returned trigger, never) no
    verdict and no dependent's build differs (2026-12-17: the dependent
    rebuilt against each is byte for byte the same), so they are one row.
    Since contract rows 3 (`"rows": 3`, 2026-12-17) a target also lists
    `declarations`: by specifier, each installed JS module's declaration
    its modules were checked against (the package's own beside its JS, a
    shared `@rx-types` one, a generated draft; the project's own
    `rx-types/` and a declaration beside its own JS ship as its author's
    words and are not listed), with a digest of the row of each name it
    imports, closed over the declared names that row mentions; a row is
    the export's text up to the next, comments and white space out.
    Installed, the declaration is found as the package's own modules
    would find it now; one that says otherwise for such a name (a
    callback no longer `handler`, a fn no longer `pure`, a type its
    row names) is `STALE_PACKAGE`, "the declaration of `x` changed for
    `name`, which it was checked against", one that no longer declares it
    or is gone likewise; a generated draft that is not there (not drafted
    yet) is not stale. The JS behind a declaration stays trusted (the
    contract's `trust`): what is checked is that the claims the package
    was built on are still the ones made. Validate every selected edge through
    reexports. A dependency that adds an export, changes one the package does
    not use, renames a parameter of an unused function or edits a comment
    stays valid; one whose used export changed is `STALE_PACKAGE`, "its
    contract changed for `x`, which it was built against", and one that no
    longer exports it, "it no longer exports `x`", through barrels and
    transitive dependencies too (compiler/test/contracts.mjs).
    Each generated entry ends with `// rx-entry TARGET SHA256`, where
    the digest covers its exact generated signature. Validate the selected
    target and the presence of its listed files. Changes to private JS
    bytes alone leave the contract valid. Metadata, stamps, completeness of
    edges and host behavior depend on the publisher. The current runtime
    ABI is 4 (2026-12-19). Compiled modules use the prelude's scalar
    conversions and numeric operations, and the runtime supports local
    equations and record results in calculations (02 E-9). An unreadable installed signature or a stale
    contract is `STALE_PACKAGE`. In an editor this points to the import
    through which the open file reaches the package.
    See [package contracts](../guide/packages.md).
    Rebuild missing, unversioned or stale installations dependency first.
    Local unversioned signature fixtures retain the older mutation checks.
    Handwritten JS declarations describe the host directly. Package hashes
    establish consistency only. Expose the transitive JS trust separately.
  - `mutates` describes the places a call can change in place (02 W-1a).
    A draft can change the argument itself (`mutates([0])`).
    `mutates([[0,["tags","push"]]])` says the first argument's `tags`
    receives a possible array `push`. At a call, follow that path through
    the actual argument. A copy protects only the list that was copied.
    Check the same paths through forwarding calls, aliases, callbacks and
    imported actions. A proven record with its own `push` is a command
    receiver. An array can satisfy a structural type naming that method.
  - An fn's or an action's `accepts(["0","1.run"])` (2026-12-16) lists what
    it calls, or hands on to what does, whose answer it always handles (04
    R-f-6a): a zero-based parameter, or a field in a record given there,
    its steps joined by dots. A function that rejects may be given at such
    a path. The word is inferred, and printed after `mutates`. A parameter
    that is not called needs no word. A rejecting function given at a path
    that is not listed is `REJECTION_DROPPED`, also a field the body never
    reads: the signature does not say that it does not.
    `answers(["0"])` beside it lists those of the paths whose answer the
    function answers in turn (`fn call(f) => f()`), so what becomes of it
    is the caller's question again.
  - An action's or a fn's `relays([[0,0,1]])` lists what it calls its
    parameters with: `[r, p, a]`, parameter `r` called with parameter `a`
    at position `p` (03 O-4b). It follows `keeps` and is
    inferred. A host declaration writes the same fact by name after the
    signature, `relays(send(read))`, with `_` for a position it does not
    fill; a name that is no parameter, a parameter relayed to itself, a
    repeat and an empty call are refused when the declaration is read.
    A relay through a part of a parameter (`o.send(read)`) named the
    whole parameter (2026-12-17); since signature version 7 (2026-12-18)
    it names the part as a fourth item, `relays([[0,0,1,["send"]]])`,
    and only what the argument holds there is the receiver. A host
    declaration's `relays(send(read))` still names whole parameters.
  - An action's or `fn`'s `invokes([0])` (2026-12-17, signature version 5; 6 and then 7 since 2026-12-18) lists the
    parameters it calls before its call ends, directly or through what it
    hands them to (02 C-3): what is given there writes as part of the
    caller's run. It is inferred and printed after `relays`. It is part of
    the export's row, so a package whose helper starts calling its
    callback changes the contract of every package that re-exports it
    (MO-10d's per-export digests): a dependent built against the old row
    is stale. A version 4 signature is silent on it and is refused with
    the advice to rebuild. A closure in a value row — an exported closure
    (`export apply = (f) => f()`), a field of a record a fn answers — carries
    the same fact in its value as `"invokes":[0]` (2026-12-18, signature
    version 6): it was read only where the closure was written, so an
    importer took `apply(bump)` and `pass(apply)(bump)` as calling nothing.
    A version 5 signature is silent on it and is refused the same way.
    Since signature version 7 (2026-12-18) a position may carry the part
    of the parameter called: `invokes([[0,["k"]],1])` is field `k` of
    parameter 0 and the whole of parameter 1. A path has at most 8 keys;
    `"*"` is any key (a computed one) and `"()"` what calling the part
    answers (`o.get()()` is `[[0,["get"]],[0,["get","()"]]]`). A path
    never claims less than the program calls: what cannot be named is
    the whole part above it (02 C-3). A version 6 signature, whose
    positions are whole parameters, is refused with the advice to
    rebuild, as each older version is: its facts are coarser, never
    wrong, but the digests of every export change with the text
    (eval/results/callback-followups-2026-12-18).
  - Since signature version 8 (2026-12-18, follow-ups 2) an action's
    `value({…})` carries, beside what it answers to undo (EF-5a), what its
    answer holds as far as calling it goes, a function of its parameters
    as a fn's result is (`export action pick(o) value({"args":[[0,0,["k"]]]})`
    for `return o.k`), and an exported source's `value({…})` what the
    source may hold (02 C-3): the callables its writes leave there, and
    `"opaque":true` where a write names something given from elsewhere
    (`export source f := … value({"opaque":true})` for `f := () => h`, `h`
    an exported action's parameter typed `any`). An importer reads both
    as the module would. They are part of the export's row, so a package
    whose action starts answering another field, or whose source stops
    holding a writer, makes the packages re-exporting it stale. A version
    7 signature is silent on both (an importer would take the answer and
    the source as holding nothing) and is refused with the advice to
    rebuild (eval/results/callback-followups-2-2026-12-18).
  - Since signature version 10 (2026-12-19) a signature says which of its
    types and parameters are data, and what a factory's parts read (02 C-3,
    03 O-4b). Version 9's `passes` and `hands` rows are gone: what they
    said is in `invokes` and `writes`.
    - `export type H views({…,"data":[…]})`: the type is data at every depth.
      The list is its shape, for a type made from it elsewhere: `[]` is data
      of no named fields, `["id","due?"]` a record with those fields (`?`:
      may be left out) and `["=a","=b"]` the literals it is one of. A type
      that may be or hold a function, or is not known, has no `data`.
    - `data([0,1])` on a fn or action: the parameters declared as data. A
      value typed by a bare type parameter is `"checked":true` opacity in a
      value row (`holder<T>()`'s `{"opaque":true,"checked":true}`): it is
      data where given at a parameter declared as data, because TypeScript
      (rx-tsc) checks the value there. `"any":true` is a value TypeScript
      does not check anywhere, which keeps every function.
    - A path of `invokes`, `keeps` or `relays` may go through what a call
      answers (`"()"`), any key (`"*"`), everything the part holds (`"**"`)
      and the rest of a parameter list (`"..."`).
    - `"reads":[…]` in a value: the sources of its own module a part gives
      when it is read (a factory's `get c()`, `{ c }`), so that an importer's
      `effect (m.c) { m.b() }` knows `m.b` writes it. The keys are the ones
      `writes` uses and move with the signature as those do.
    - `writes(["*"])` is any source: what the module runs is a function it
      cannot follow (`emit() { listeners.forEach(l => { l() }) }` over a
      source of functions). Both readers take it since 2026-12-19; version
      9's printer wrote it and no reader did, so such a library passed
      `rxc check` and failed `rxc build --lib`.
    All of it is part of the export's row, so a package whose type starts
    holding a function or whose parameter loses its data type makes the
    packages re-exporting it stale, and an unrelated change does not. Any
    older version is refused with the advice to rebuild
    (eval/results/callback-simplify-2026-12-19).
  - Version 12 (2026-12-20) requires the effects and retained arguments
    of recursive source values. Version 11 can omit a write reachable
    through a previous value of the same source. Rebuild every producer
    and re-export with a version 12 compiler.
  - Version 15 (2026-12-21) says `stores`, `sources` and
    `calls` in places where version 14 was silent: a source declared as a
    record or a list that an exported action writes, and a prop declared
    as data that a component gives to a helper calling a list method on
    it. An importer reading version 14 accepted io there. A run in a value
    may be `"may"`: a call that may happen, by a JS function's answer
    (`export run = debounce(f)`) or one an action makes with what it was given
    (`action give(f) { each(f, put) }`), with what such a call `stores`. It
    counts for io, writes and stores, and for no refusal that needs the
    call to be certain. A path may hold the step `"\u0000given"`: any part
    of the value there, for an answer typed `any`, `unknown`, `object` or
    `Function`, or a part of a type parameter (04 R-io-3b).
  - Version 16 (2026-12-22) says which sources an export computes
    from their own value with a plain write, `counts` in its `state(…)` (06
    AC-1h): a caller whose run holds that write loses a count, and is refused.
    It also says which sources an action writes or guesses in
    its caller's change, `joins(["asked"])`: two overlapping callers share
    them, so they land together. An importer reading version 15 accepted both.
    Both are said of an action that awaits too, whenever in its body it
    writes, inline actions included; and the bare word `strays` says that it starts work it does not wait for, so
    `await` of it does not end the change.
  - *How an old version is told.* The signature of an installed package
    that another version printed is `STALE_PACKAGE`, at the import. A
    printed signature that lies beside its importer (`./lib.d.rx`, no
    package) is read as a source file is, so the same message comes with the code `PARSE`.
    Both refuse the program.
  - Version 14 (2026-12-21, second review round) says which functions a
    module keeps in a source and which of its sources it calls while
    something is computed (04 R-io-3b), both as printed source keys with a
    path. `stores([[0,["./index.rx#cb"]],[[1,["g"]],["!","other"]]])` on an
    action, or `"stores"` in the value of a closure: argument 0 is kept in
    `cb`, field `g` of argument 1 in a source that the module itself calls
    while computing (`"!"`, then the name for the message), so a command
    there is refused in any case.
    `"runs":[[{"sources":[["./index.rx#cb"]]},[],"sync"]]` in the value of
    an export: calling it calls what `cb` holds. A path may end in `"()"`
    (what it answers), `"*"` or `"**"` as the paths of `invokes` do. `"?"` in the place of a key is a function given from elsewhere that
    the module cannot name, `"*"` any source: more than 8 paths into one
    source are printed as the whole of it, and more than 8 sources as any.
    The importer that gives a function joins the two rows. Version 13 is
    silent on both: a command given to such an action ran on every render.
    It is refused with the advice to rebuild.
  - Version 13 (2026-12-21) says which list methods an exported function
    took as the built-in ones because their receiver is declared as data
    or as a list: `"runs":[[{"args":[[0,0,["map"]]]},[],"list"]]` in its
    value, for `rows.map(…)` on parameter 0. The importer that gives a
    value with its own function there has that function read (11,
    CP-9b). Version 12, as printed by a compiler of 2026-12-21, is silent
    on it: its importer accepted io called from an equation. It is refused
    with the advice to rebuild, as each older version is.
    A recursive summary may use a wildcard field and a reserved
    `"\u0000result"` call step in its cycle paths. A shorter encoding
    of a value is `value([[payload, fields, result], …])`. Each row
    holds the ordinary value facts, pairs of field keys and earlier row
    indices, and a result index or null. The last row is the root.
    All rows must be reachable. Readers bound expanded work to 2,048
    nodes, depth 32 and 1 MiB of row data before relocating names.
  - Version 11 (2026-12-19) carries the following facts through re-exports
    and installed packages. These are inferred. No new annotation is needed.
    - A value's `reads` can refer to a source, a parameter path, or a
      callback result. Substitute as for `args` when arguments become
      known. `[0,0,["n"]]` reads field `n` of this call's first argument.
      A `peek` samples a value. It does not subscribe to the source.
      A later selection can still read a live getter. A repeated nonempty
      argument in a deferred call may use the zero-based index of an
      earlier value in that argument list. References must point directly
      to a value. This keeps `g(a, a)` from doubling the summary for `a`.
    - `lists(["return",0])` proves that every answer of the fn makes a
      fresh list and that the first argument can be given without losing
      exclusive ownership of its list. Either proof can stand alone.
      An action can only carry parameter positions. A call whose work
      can outlive the caller's next statement still needs an `await` for
      the parameter proof to apply (02 W-1b).
    - `records([["()"],["()","queue"]])` proves that the fn's answer
      and its `queue` are records. `[]` denotes the value itself, `"()"`
      a result and `"*"` a list item. Every alternative must establish a
      path. These facts and mutation paths apply to the W-1 checks above.
    - A JS-declared error carries its declaration's origin and original
      name. A shared type package can describe several JS installations.
      When resolving a separate declaration, use the installed JS target
      to distinguish them. Re-exports preserve origin through `rx-link`.
      A local error class also has its own origin, even when private.
    - A target can record `identities` in its `.rx.json`. Each group of
      dependency paths resolved to one installation at build time. When
      separate dependency branches meet, verify that the same paths still
      agree and that different groups still resolve separately. A split
      can invalidate a catch already checked inside a package. A merge can
      turn a write into feedback. Either is `STALE_PACKAGE` even when the
      text of every imported declaration matches. Paths are relative to
      the installing package. Each dependency checks its own groups.
    Rebuild older packages with the current compiler, dependencies first.
  - An action's `awaits` says that launching it holds the caller's writes
    until its work ends (06 AC-1h). The action awaits, or it launches one
    that does. An instance's action carries the same fact in its value
    signature as `"awaits":true`. An action's `nowait([0])` lists the
    parameters it calls in a run whose writes a read-modify-write overlaps.
    A component's `nowait([["","onBump"]])` lists such inputs by path, with
    paths written as in `calls`. What is given there may not be an action
    that awaits. Both words are inferred and printed last on the line: for
    an action after `relays`, and for a component after `calls`. A path
    that names a context (`nowait([["./ctx.rx#bump","go"]])`) is a member
    of a context a reader in the component calls there, with no provision
    of it above the reader in the component; it is checked at each
    application, against the provision above it there, in whatever module
    that is. [extended 2026-12-13]
  - A component's `awaits([["./ctx.rx#bump","go"]])` lists the members of
    the contexts it provides (key first, as in `calls`) that are actions
    that await. Its `forwards([[["./ctx.rx#bump","go"],["","onGo"]]])`
    lists provided members that are what the component was given: a prop
    (`""` first) or a member of a context it reads (key first). A reader's
    `nowait` path under such a provider becomes an obligation on that prop
    at the provider's application, or on that context above it. Both are
    inferred and printed after `calls`, before `nowait` (06 AC-1h).
    [taken by default 2026-12-13]
  - A component's `pends([["id","user"]])` lists the props a pending
    equation reads (06 AC-1h *Pending readers*), each with that equation
    (`"U's user"` when it is in a component it applies from another
    module). It is inferred, including through the components it applies,
    and printed last, after `nowait`. Each entry begins with the prop and
    equation names. Any remaining strings give the static path below the prop.
    For example, `pends([["form","user","a"],["form","user","c"]])` covers
    reads of `form.a` and `form.c`. A two-part entry covers the whole prop,
    including in previously generated declarations. A run that writes an
    overlapping path holds all its writes (S-infer-14). [taken by default 2026-12-13]
  - A component prop marked `syncResult` supplies a callback whose result
    the view reads directly, as in `<b>{props.label(1)}</b>`, or uses in
    a template, operator or conditional expression. The compiler
    follows direct prop forwarding and includes the mark in generated
    declarations. Supplying a known pending function here is
    `LATER_NOT_LIFTED` (07 §3, S-infer-14). An explicit `await` around the
    call consumes the promise and does not impose this requirement.
    This rule covers direct reads and ordinary callback props. It does
    not infer how arbitrary JS components consume callbacks.
  - A component's `drafts([["draft","",[["props.id","id"]]]])` lists the
    drafts it keeps while its props move on (03 RG-2e): the source, what it
    starts from (empty: what is typed in it), and each read of the props it
    is used beside, with the props that comes from. A fourth part names the
    component it is in, when this one only hands its prop on. An unkeyed
    application that gives one of those props something that can be replaced
    is advised (`DRAFT_IDENTITY`).
  - A component's `runs([{"calls":["onDone","save"]}])` lists its runs (an
    action, a handler) that call its props, each with the props it calls,
    through the components it hands them to. `"updates"` pairs a declared
    question with the command of the run that may put it out of date,
    `"asks"` lists those the run asks again (`*`: it may ask any), and
    `"used":true` says the run uses what a command answered. Where the
    component is applied they are read with what is given (06 AC-4b). A
    component without it says nothing of its runs, so an older signature
    gives no advice.
  - `page(["LIMIT"])` on a function names what of its module's page a call of it
    reaches where `state` says nothing, and on a `fixed` equation its own name
    where it is no constant: no server function may name it (12 SF-3a, SF-3b).
  - A function's `asks(["./db.d.rx#taskById"])` lists the declared questions
    its body asks, and `updates(["./db.d.rx#taskById"])` those a command it
    calls may put out of date (06 AC-4b), through the functions it calls and
    the body of a `server fn`. `*` stands for a call the checker does not
    follow. Without `asks` a function's questions are not known (`*`), so an
    older signature gives no advice.
  - A component's `drops(["click"])` lists the props it calls where what
    the call answers is dropped (a handler, a statement, a local never
    awaited, a component it gives the prop to that drops it), so an
    application that gives such a prop an action declaring `rejects(…)` is
    `REJECTION_DROPPED` (04 R-f-6, G7). It is inferred, through the
    components it applies too, and printed last, after `pends`. `"*"`
    stands for every prop (a computed key the checker cannot read) and
    `"on*"` for every handler prop (props spread on an element). An entry
    is a path of steps joined by `.` — `"h.click"` is the field click of
    the prop h, `"h.*"` any field of it — and a pattern step may list
    exceptions after `!`: `"on*!onClick"` is every handler but onClick
    (one given after the spread). A reader that predates paths reads an
    entry as one prop name, so it misses a path rather than refusing a
    program; entries without `.` or `!` read as before.
  - A component's `calls([[["","run"]],[]])`
    gives two lists of paths, those it calls reactively and those it provides
    as actions. An optional third list gives provided io functions.
    The first segment names the context relative to the module,
    or is empty for props. A single `*` matches any field. Recursive
    forwarding can keep extending paths. The checkers conservatively
    consider any action under the input (`**`) for paths over 32 segments
    or after 128 distinct requirements on a component.
  - a source's kind: `export source x … = …` asks a question (ST-5),
    `:= …` does not (`refresh x` and `guess x := …` depend on it);
  - a fn's parameters (`ref`, with their written types), `rejects(…)` (absent:
    the fn returns nothing that rejects — unlike a JS declaration's, MO-8a,
    where absent is `Error`), and `instantiates` (RG-6);
  - `export server fn f(a)` (12 SF-1; `server pure fn` when it is not io);
  - per prop: `catches(*)` where every class is discharged, `provides(…)`
    for children (RG-7b), `unrendered` for a prop only an action reads, and
    the action's name (`action go catches(…)`) for its diagnostics, with
    `clicked` after it when each action reads the prop only as a click runs
    it (R-f-6, 2026-12-22; absent: not known, and refused as before, so
    version 15 stands);
  - `uses(…)`: context keys relative to the module (`./ui.rx#who`), and
    `loading` for a reader of a client question that needs a `loading`
    above it (SV-7b);
  - `shape(…)`: what SV-7d's content-model check needs where the component
    is applied — its roots, `closes-p`, `a`, `form`, and `children-at`
    chains.
- **MO-9c.** A `.d.rx` carries rows, not code or types. The compiler binds
  an import's kinds from it (accessor, function, instantiating function,
  action, component) and imports the module's own compiled JavaScript,
  beside it (`x.rx` → `x.mjs`); the types come from the `.d.ts` TypeScript
  emits from the module's projection (13 TY-4c). A program whose module is
  only a `.d.rx` checks and compiles; it runs once that JavaScript exists
  (`ref/`'s runners have none, so S-module-3 is checked only).

## MO-10 — Solid libraries

A Solid primitive is a JS function called once in an owner that hands back
accessors, setters and stores. Its declaration (MO-8) says so in the words a
printed `.rx` signature already has (MO-9b). Nothing is added at run time: the
call is the same JS call, placed where an instantiation goes (RG-6a).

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

- **MO-10a (Instantiating JS functions).** A JS declaration's `fn` may end
  with `instantiates`. As E-9 infers it for an `.rx` fn, it is inferred when a
  parameter is `ref` or the return has a `ref` part (a reader handed back means
  the call made nodes), or when a function part of the result hands its
  callback a draft (2026-11-22: a setter that hands out drafts is state
  the call made, `createStore(init): [T, (update: (draft state: T) => …)
  => void]`), so it is written only for a primitive with none of these —
  one that registers a listener. A call is an
  instantiation (RG-6): once, in the caller's region, never re-evaluated; the
  primitive's owner is that region, so its cleanups run with it.
  `rx-verify` runs that claim for a `pure` fn whose answer holds no cleanup
  function or promise (2026-12-13): two calls under a Solid owner must add
  nothing to the global object, and every timer, interval, animation frame
  and event listener they start must be released once the owner is
  disposed. Two calls may share their answer (a loop counted by reference);
  what the answer's methods do later is not run. Value
  arguments are snapshots (E-10); a `ref` argument is passed as an accessor,
  `() => e` (RG-6b), which is Solid's `Accessor<T>` argument. It must be bound
  (`INSTANTIATION_NOT_BOUND`). A primitive is declared `pure fn`, as a
  printed `.rx` one is (`export pure fn toggle(ref start: boolean)
  instantiates`): making it writes no reactive state but its own, so it is
  called where its value is bound; what it hands back is MO-10b's. `.rx` has no accessor type: `ref` is the one
  word for an accessor at the boundary, in either direction.

  When a module binds a JS primitive during hydration, the primitive can
  initialize its own new signals from transferred server state. Readers in
  that pass see the initialized values. The runtime suspends Solid's snapshot
  capture for the synchronous constructor call, including nested calls.
  It restores capture on return or throw from the outermost call. Arguments
  are evaluated before this suspension. Component setup and later writes
  keep Solid's normal hydration behavior. See `compiler/test/ssr-module-host.mjs`.
- **MO-10b (What the result is).** The return says what `.rx` sees:
  - `ref T` is a *reader*. Bound by destructuring or projection, it is an
    equation of `T`, read without a call (`isOn`, not `isOn()`): the name is
    bound to the accessor and each read compiles to its call, with no node of
    its own. Passed to a `ref` parameter, the accessor is passed as it is, not
    wrapped again. In imperative scope a read is its value, as any
    equation's.
  - A trusted JS declaration can mark its entire function result as a
    setup factory, e.g. `export pure fn pool(): setup (id: string) => Row instantiates`.
    The declaration must be pure. Both `get = pool()` and `row = get("a")`
    run once at their respective bindings (E-9a). JS returns the row
    directly. Any commands on it retain their imperative restrictions.
    The `setup` marker is erased from the TypeScript type.
  - An intersection such as `(() => void) & { clear: () => void }`
    carries both the call effect and the effects of its methods. Extracting
    `clear` keeps its imperative restriction (S-module-20).
  - An unmarked function type is `io` (R-io-3): callable only in imperative scope.
    A primitive's functions write, so `pure` on a part is not offered.
    That is a part bound by a name (`[isOn, setOn] = …`). A function
    field read off a result where it is called is told apart by what its
    type answers (2026-11-22): one that answers nothing, `nextPage: ()
    => void`, is called for what it does, so `table.nextPage()` in
    reactive scope is `IO_IN_REACTIVE`; one that answers a value
    (`getRowModel: () => { … }`) is a read, called anywhere. One that answers
    a promise of nothing, `navigate: (to) => Promise<void>`, is a command too
    (2026-12-14, found porting TanStack Router: navigating while rendering
    was accepted). A union with a `void` or `Promise<void>` alternative
    also counts as a command, in either order. Any promise alternative
    retains the possibility of rejection when awaited (S-module-66). One
    that answers what undoes it, `subscribe: (event, fn) => () => void`
    (or `VoidFunction`), is a command too (2026-12-14, R-g): the call did
    something to undo, a listener added or a blocker set, so it is called
    from an effect that keeps the answer for its cleanup (S-module-68).
    One that answers a value but changes something is marked `io` before
    its function type (2026-12-14, R-g: TanStack Router's `preloadRoute`
    runs loaders, `startTransition` runs its function and
    `startViewTransition` starts the document's, and each answers a value,
    so each was a read): `preloadRoute: io (opts) => Promise<Match[]>`, an
    alias `type Preload = io (…) => T`, a fn's result, or a member written
    as a method, `io startViewTransition(fn): any`. Calling it is a
    command whatever it answers; awaited, its promise still rejects. The
    word is a declaration's (`.d.rx`), carried by the value summary as a
    void answer's effect is, and erased for TypeScript (TY-1; a field named
    `io` and `io` in a string literal type are TypeScript's). S-module-69.
    Void-returning
    methods, including `VoidFunction`, retain their effect in the result's
    value signature (MO-3a). A native wrapper may rename the method, pass
    it to another function or return the whole record across a package
    boundary without making the command a read (S-module-41).

    A method signature such as `close(id: number): void` has the same
    effect as `close: (id: number) => void`. Members may be separated by
    line breaks alone, as TypeScript allows (2026-12-14, found porting
    TanStack Router's instance, README R-g: such a type was one member the
    checker could not read, so its commands were lost and
    `router.invalidate()` while rendering was accepted). A top-level break
    separates members unless the type goes on across it: the line ends
    with an operator or an opening bracket, or the next begins with `|`,
    `&`, `=>`, `?`, `.` or a closing bracket (S-module-68). A command so
    declared under an Array mutator's name (`history.push`) is the
    declaration's, not the Array's (02 W-1a). The checker follows explicit
    type aliases and interfaces in the same declaration file. It substitutes
    supplied arguments and defaults, including defaults that refer to earlier
    parameters. Function type parameters shadow declarations of the same
    name. An explicit constraint supplies structure for a callback or
    result. A default alone does not constrain the caller.

    A repeated instantiation along a field, tuple position, array item or
    method result can lead back to the same contract (S-module-56).
    The value signature records these paths in `cycles`. A callback
    selector can likewise repeat the declared field and item paths. Only
    those paths contribute callbacks, even when the value passes through a
    native wrapper or a published package. Selecting a recursive field does
    not consume a fixed number of allowed selections.

    Expansion is bounded to 32 active names and 256 visits per parameter
    or result. Opaque imports do not supply structure. The checker does
    not evaluate arbitrary conditional or mapped types. Spell out the
    relevant fields in the declaration when the type is outside this subset.

    Awaiting a `Promise<T>` or `PromiseLike<T>` removes the asynchronous
    boundary and keeps the commands on `T`. The same holds for an
    asynchronous method on a result. Passing that method to a synchronous
    callback position still requires a synchronous answer (R-io-5).
  - Anything else, a store or a plain value, is a value. A store's fields
    track at run time as Solid's do. A store passed *in* is likewise passed as
    itself; an `.rx` structured source is a store behind a signal slot (11), so
    a whole write (`todos := next`) swaps it, and a value parameter misses
    that: `SNAPSHOT_ARGUMENT` stands (`peek todos` says it is meant), and an
    API that takes an accessor of a store declares `ref`. The store keeps
    one identity for its life (Solid's does): a write changes what it
    holds, not which object it is. A library that knows its data changed
    by the data's identity (TanStack Table's `data`) is given a fresh
    list — `[...rows]`, or its adapter makes one — as a Solid app gives
    it one (`bench/tasks/table-pagination`).
  - A record or a tuple none of whose parts is an accessor is the
    library's own object, as it is (2026-11-22; it was a copy with a
    getter per declared part, which hid every field the declaration left
    out and called the library's methods on the copy): only a result with
    a `ref` part is wrapped, to call the accessor where the part is read.
  - Only the return and its tuple or object parts are declared; an accessor
    nested deeper is a value.
  - TypeScript's `readonly` is a modifier, not a shape (proposed
    2026-11-19): `readonly [ref T, …]` (an `as const` result) is a tuple,
    and `{ readonly width: number }` has the field `width`. Libraries such
    as `@solid-primitives` return both; S-module-20.
- **MO-10c (Where a package's declaration is).** Beside the file the import
  resolves to, as MO-8a's is beside a relative module and a `.d.ts` beside its
  `.js`: `@solid-primitives/media` resolves through the package's `exports`
  with the build's conditions to `dist/index.jsx`, and its declaration is
  `dist/index.d.rx`. No export condition is needed. A subpath matched by
  `*` patterns takes the pattern Node takes (`PATTERN_KEY_COMPARE`): the
  longest part before the `*`, then the longest key, whatever the keys'
  order (S-module-26). A package whose
  conditions resolve to more than one file ships the declaration beside
  each; the rows of one export are the same in every build. Or it ships
  one, beside the export's `types` file, for every build: looked for after
  the one beside the resolved file (S-module-64).
  A package that ships none is declared by the project in
  `rx-types/<spec>.d.rx`, a shared `@rx-types` package or a generated draft
  (MO-8k); a local module that re-exports it (`./media.js` with
  `./media.d.rx` beside it, MO-8a) still works.
  Without either, the import is what R-io-4 says, and `import pure` of a
  primitive is unchecked (CN-5): the call is then lifted (E-9) and re-runs,
  rebuilding the primitive, whenever an argument changes.
- **MO-10d (Holds; Ryan 2026-11-13).** Solid promises nothing about an
  accessor: any read can hold. A reader bound from a `ref` result is checked
  as a reader of a question (ST-5): `pending?`, `latest` and `loading` apply,
  with whatever hold checks a reader of `await` gets. Its hold is visible
  where it is bound, at the instantiation, as a question's is at its `await`.
  No declaration can say an accessor never holds.
- **MO-10e (What stays the library's).** A call to a foreign setter is not a
  write of a source: O-4 and AC-1 see only `.rx` sources. So a read of `isOn`
  after `setOn(v)` in the same action reads the value before the write, under
  Solid's batching, and AC-1d cannot say so; the guide teaches it. A plain
  closure passed as a callback option is unchecked, as O-4a's is.
- **MO-10f (Fields that hold or fail) — proposed 2026-11-18.** A field of
  a declared result may start with `pending` and `fails(…)`: `useQuery(…): {
  data: pending fails(Error) T; isFetching: boolean }`. The result is still a
  value whose fields track (MO-10b); a read of that field, `todos.data`, is
  checked as a question's reader is (MO-10d): it carries `pending` (so
  `pending?`, `latest` and `loading` apply, and CN-3d asks for a `loading`
  above it in a client-only build), and it can fail with the named classes
  (R-f-5: an `errored` or a `catch` above it). A part bound from the field
  (`{ data } = useQuery(…)`) is a reader with the same rows. A nested
  record field has them too, kept by its path (`{ result: { data: pending T }
  }`: `q.result.data`), and a record part bound from the result keeps its
  fields' (`r = q.result`, then `r.data`). The spelling of the read does
  not matter: `q["data"]` (a string or whole-number key, or a template with
  no holes) is `q.data`, and a key the checker cannot name (`q[k]`) may be
  any field at that depth, so the read has every such field's rows combined,
  as a part bound from it does (`r = q[k]`). This is a store
  whose property read suspends and throws, as `@tanstack/solid-query` 6's
  `data` does; nothing changes at run time. A result with field rows is
  instantiated (MO-10a, inferred). The words are taken out of the type text
  the projection writes (TY-1c). Executable: S-module-11.

  **The result is read a field at a time (ruled 2026-11-22).** The check
  is complete only if every read of a held field is one the checker sees,
  so the result is not a value the program holds: its name, and a path to
  a record of held fields (`q.result`), stand only where a field is read
  from them (the object of `.` or `[…]`), where an equation gives them
  another name (`q = orig`, `r = q.result`), where the rest of a
  destructuring names every held field beside it, and where they are
  compared or tested (`orig == null`, `!orig`, a condition, the left of
  `&&`). Anywhere else — passed to a component or a call, returned by a
  closure or a fn, provided, exported, written to a source, spread, put
  in a record or an array, shown — is `RESULT_AS_VALUE`: on the other
  side the field would be read as a plain value, under no boundary the
  check asked for. What travels is the field: `<List items={todos.data}
  />` carries `data`'s rows to where `List` reads the prop (R-2, R-f-5),
  as a provision and an export carry theirs. *Guarantee:* in a program
  the checker accepts, a held field of a declared JS result is read only
  by a path written from a name bound to that result, and each such read
  is checked as a question's reader is; the compiled result reads each
  field where it is read (the library's own object, read by its fields;
  with an accessor among its parts, a getter per part, `__rt.lazy`), so a
  read of one field is no read of another. It rests on the declaration alone
  (which fields hold or fail), as every row at the JS boundary does; a
  row word written where no record field takes it — a tuple's part, a
  member of a union, a type argument — is refused in the `.d.rx`
  (`PARSE`), not ignored. No value is followed: the rule is on where a
  name is written. (The earlier revisions followed the result through
  aliases, records, closures and calls to find where its fields were
  read, and counted a result passed whole as a read of every field; each
  round found another way through, and the server render of an accepted
  program still threw. S-module-11; `compiler/test/ssr-held.mjs` renders
  the accepted programs on the server and shows the refused ones were the
  ones that threw.)

  **Its operations are its declared fields (closed 2026-11-22).** "The
  object of `.`" was read as any member: `q.valueOf()` is such a read,
  and what an inherited method answers is the result itself, which a
  child then read `.data` of under no boundary (the fourth review; the
  server's render threw). The result's declared type is the closed set of
  what is read from it: a member read from a result with held fields, or
  from a record of held fields below it, names a field of the
  declaration (`q.data`, `q["status"]`, `q.result.data`); one that does
  not — a method every object has (`valueOf`, `toJSON`, `toString`,
  `hasOwnProperty`), a field the declaration leaves out — is
  `RESULT_AS_VALUE`, as is a call through a key the checker cannot name
  (`q[k]()`; uncalled, `q[k]` is still some field's value with every
  field's rows). A declared function field is called (`refetch: () =>
  void`, then `q.refetch()` from a handler): it is the library's, and
  what it answers is its declared type. So the only values an accepted
  program reads out of the result are its declared fields', and no
  expression's value is the result. A field the declaration leaves out
  has no rows the checker could ask a boundary for: the refusal says to
  declare it.

  **The whole result, through an interface that keeps its fields' rows
  (2026-11-22).** A Solid app passes a query down, and "pass the field"
  is not always what the child is: a panel that shows the data, the
  status and a retry reads several. A component says a prop is such a
  result in the prop's type, with the row words on the fields: `props:
  { query: { data: pending fails(Error) Todo[]; status: string } }`.
  In that component `props.query` (and another name for it, or a
  record of held fields below it) is held to the result's closed set —
  read a field at a time, each held read checked as a question's reader
  is, where it is — and at an application a result, or a record of held
  fields below one, is given whole to such a prop when the prop's type
  marks every field the result holds or fails with, at least as its
  declaration does (`pending` where it holds; every class it fails with,
  `Error` covering all). Anything less is still `RESULT_AS_VALUE`: a prop
  typed `any`, a field typed without its words, `pending` alone for a
  field that fails. The interface is in the component's summary (MO-3:
  `query: takes(data pending fails(Error))`), so it holds for an
  imported component; the row words are `.rx`'s and are dropped from the
  type TypeScript sees (13 TY-1c), where the library's result is
  assignable to the record. *Guarantee:* unchanged — a held field is
  read only by a path written from a name bound to the result, or from a
  prop whose type declares it held, and each such read is checked.
  S-module-11; `bench/tasks/query-forward`.
  `each_confined_value_has_a_closed_set_of_operations` (the crate,
  `ref/units.ts`); `compiler/test/confined.mjs`.
- **MO-10g (Callbacks) — proposed 2026-11-18, revised 2026-11-21.** A
  declaration marks a function type `handler` where the library calls it
  later, outside any computation, as the DOM calls an event handler
  (`useMutation(ref options: { onSuccess?: handler () => void })`,
  `debounce(callback: handler (...args: any[]) => void)`): a value word,
  before the type (MO-8i), on a parameter, a field of a record parameter,
  or a declared JS component's prop. A closure passed there literally, in
  the call's arguments, is checked as a handler's is: its body is
  imperative scope (W-1, IO-2), so it may write sources and call io.
  This applies equally to expression and statement bodies (S-module-61). It is
  not part of the call's value (it runs later, not now). Everywhere else a
  closure made in reactive scope is still pure (SC-3), and a
  statement-bodied one is `REACTIVE_WRITE_IN_OWNED_SCOPE`. On a declared JS
  component, a prop the declaration types as a function is what the
  declaration says, whatever its name (revised 2026-11-21, after review):
  marked `handler`, it is a handler (its closure imperative scope, passing
  it not a read); a function type without the word, plain or `tracked`, is
  pure, so `onCompare: tracked (v: number) => number` takes no write
  although its name begins with `on`. The name's reading (SC-4) is kept for
  a prop the declaration does not type as a function (`onPick: any`) or
  does not name, for `.rx` components, and for elements. `ref` is a handler
  on an element or a native `.rx` component (07 §4). A native component
  that calls a prop in reactive scope records that requirement in its
  signature. A writer passed to such a ref is rejected (S-module-39).
  JS components and their factories require an explicit declaration
  `ref: handler (el) => void` for imperative callbacks. An unmarked,
  `tracked` or undeclared JS ref stays pure (S-module-28).

  A function type alone is not a callback (the revision): the same type
  `(a: number, b: number) => number` is a comparator the library calls
  while it computes, or an event it fires later, and only the declaration
  can say which. Taking every function type as a handler (the first
  draft) made a missing word grant a write that Solid refuses at run time,
  and a declaration drafted from types alone (MO-8l) would have granted it
  everywhere. So the word grants it; without it the closure is pure, which
  is safe however the library calls it. `rx-declare` suggests `handler`
  (a `// TODO`) for a function-typed parameter or field named `on…`.

  A named action or IO function has the same restriction as a writing
  closure. In reactive scope the checker rejects it at an unmarked or
  tracked callback position (IO-2). A foreign function's summary records
  these positions as calls, including direct callable generic bounds,
  `Function`, `VoidFunction` and fields of explicit records. A component
  records the corresponding paths through its props. These obligations
  travel through aliases, wrappers and exported signatures. A declared
  `handler` position does not introduce a reactive call. An unconstrained
  type parameter alone does not imply invocation. If the foreign contract
  accepts a Promise-returning callback, the host consumes that promise
  and its own rows describe failures visible to RX.

  `rx-verify` checks the word by running (2026-11-20): it calls the fn
  with its probe's arguments, each function-typed parameter wrapped in a
  spy, and asks Solid (`getObserver()`) whether the library called it
  inside a computation. A `handler` called outside tracking holds; called
  inside one, it is a mismatch (a closure there would have its reads
  tracked and its writes refused). Called synchronously during the call
  that hands it over, it is a mismatch too (2026-12-13, 06 AC-1h): its
  writes would join the caller's change, which may be held; a host that
  reports a first value calls it after it returns (the ports' bridges
  `watchOptions`, `observePreference` and `initialize` do). An unmarked one is pure, which holds
  either way; called outside tracking, the report says `handler` would let
  it write. Never called under the probe, it is unverified.
  Executable: S-module-12.
- **MO-10j (Tracked callbacks) — proposed 2026-11-20.** Some libraries
  call a function they are given inside a computation of their own, not
  later as a handler: TanStack Query's `useQuery` runs `fetch`, and so
  `queryFn`, in the projection that computes `data`. A closure checked as a
  handler there would be wrong twice: its reads are tracked by the library,
  and Solid refuses its writes. The declaration says so with `tracked`
  before the function type (a value word, MO-8i): `queryFn: tracked () =>
  Promise<any>`, on a parameter, a field of a record parameter, or a
  component's prop. A closure passed there is not a callback: it is checked
  as any closure made in reactive scope is (SC-3), a pure function, so a
  statement body is `REACTIVE_WRITE_IN_OWNED_SCOPE` and an io call is
  `IO_IN_REACTIVE`. `tracked` before anything but a function type is
  refused. Since MO-10g's revision an unmarked function type is pure too:
  `tracked` adds what the library does with it (its reads are tracked by
  the library's computation), which `rx-verify` checks by running: a
  `tracked` callback called inside a computation holds, and one called only
  outside tracking is reported (a `handler` would do).
- **MO-10h (Signal parameters) — proposed 2026-11-19.** Some primitives
  take a Solid signal, a getter and a setter, and wrap it
  (`@solid-primitives/storage`'s `makePersisted`, `utils`' `wrapSetter`).
  An `.rx` source is not one, and the program needs none: `signal init: T`
  on the declared parameter says the library takes a signal, so the
  program passes the initial value and the compiler makes a Solid signal
  of it (`__rt.signal(…)`; to TypeScript, Solid's own `Signal<T>`, so TY-6
  checks it against the library's overloads). The value is read once, as
  an instantiation's arguments are (E-10: `peek` for a source). Nothing in
  the program can write the signal made for it except through what the
  library hands back, which MO-10b already reads: `[theme, setTheme] =
  makePersisted("light", { name: "theme" })`, a reader and a setter called
  from handlers. `signal` implies `instantiates`. S-module-21.
- **MO-10i (A library's drafts) — proposed 2026-11-19.** Some libraries
  hand a callback a value to change in place: Solid 2's store setter calls
  it with the store's draft (`setStore(s => { s.done += 1 })`), and the
  write is the library's, inside its setter. A declaration marks such a
  callback parameter `draft`: `(update: (draft state: T) => T | void) =>
  void`, on a fn's parameter or on a function part of its result (the
  setter of `[store, setStore] = makeStore(…)`). A `readonly` tuple carries the same
  draft positions as a mutable tuple. An overlay can bind the
  type on the updater itself, `(update: <T>(draft state: T) => T | void) => void`.
  The setter can use the returned value to replace the store, so its updater
  must keep that result (EF-7c). In a closure literal passed
  there, a path of that parameter is written with `:=`, as an equation
  writes its own draft (ST-3): `setTodos((d) => { d.done := d.done + 1;
  d.items[len(d.items)] := text })`, compiled as a plain assignment
  (`d["done"] = …`). The draft itself is not reassigned; the callback
  returns the new value instead. Every other path write stays refused
  (W-1, `WRITE_TO_NON_SOURCE`, with the reason): a parameter the
  declaration does not mark, a local, a captured `.rx` value, so a source
  is never changed behind its writes. The trust is the declaration's, as
  every row at the JS boundary is: TY-6 checks the type with `draft`
  removed, and TypeScript checks each value written against the draft's
  field. Solid 2's store is a proxy read field by field, so its declared
  first part is a value, not `ref`. A path write takes an updater as a
  source's write does (W-6): `d.done := v => v + 1` assigns `f(d.done)`,
  its place evaluated once (revised 2026-11-21 after review): the object up
  to the last key, then that key, then the old value read from them and the
  new one written there, as `x[k] += 1` is, so `d.items[next()] := v => v +
  1` calls `next` once and updates one element.

  **A draft is a place, not a value (ruled 2026-11-22).** The draft lives
  as long as the library's call of the callback: a library may take it
  back when the callback returns (a revocable proxy; Solid's setter stops
  taking writes). Three local rules keep it there, with no value followed:

  1. *Its name stands only in its own callback.* A closure made inside
     the callback may run later, so it may not name the draft, to write a
     path or to read one (`DRAFT_ESCAPES`). The one exception is a path's
     updater (`d.n := v => v + d.step`), which is applied where it is
     written. An `await` ends the library's call, so the callback has
     none. A loop is the statement `for (const x of xs) { … }` (07 §5),
     whose body is the callback's own scope; a turn of a loop over a path
     of the draft is a place of the draft, written by path (`for (const t
     of d.items) { t.done := true }`).
  2. *A read of it is a copy.* Wherever a draft — its name, a path below
     it, what a method called on one answers — is read as a value, the
     compiled code copies it (`__rt.copy`: arrays, plain objects, Maps and
     Sets copied through, a cycle once; an iterator run to its end and
     kept as an iterator over copies; a primitive, a function, a Date,
     an instance of a class is itself): `let n = d.done`, `saved := d`,
     `keep(d.sub)`, `[d]`, a `let` a later closure captures. What goes
     straight back to the library is not copied — a value written to a
     path of the draft, the callback's result, an argument of the draft's
     own method (`d.items.push(d.last)`) — nor what an operator makes a
     primitive of (arithmetic, a comparison, `!`, a template, a condition,
     a key, `len(…)`). A local bound to a read is a copy, so its paths are
     not written (`let a = d; a.done := 1` is `WRITE_TO_NON_SOURCE`).
  3. *The function that hands the draft is called by its own name, with
     the callback written in the call.* A name whose declaration has a
     `draft` callback parameter — the fn, or the setter bound from its
     result — is not passed, stored or given another name, a result
     holding one is read a part at a time (`st[1]((d) => …)`), and the
     argument at the draft's position is a closure literal: so every
     callback that is ever handed the draft has a parameter the checker
     knows is one. A change is shared as an action that calls the setter
     — or as a *named callback* (2026-11-22): a closure bound by an
     equation or a local (`bump = (d) => { d.done := d.done + 1 }`) whose
     name is written only as the argument, at the draft's position, of a
     function that hands that position a draft, and which is called by
     that function's own name (`setTodos(bump)`). Its parameter is then
     the draft and its body the callback's, checked as one where it is
     written; every other use of the name — a call by hand, an argument
     elsewhere, a value stored, shown or exported — is `DRAFT_ESCAPES`
     where it is written, so the closure is never handed anything but a
     draft, and never by anything but the library. The uses are read off
     what is written, before the body is walked; the walk holds the name
     to them. A function that is not such a closure (a prop, a
     parameter, what a call answers, a closure that answers a closure)
     is refused as before.

  4. *What is called on a draft is a method of plain data, by name
     (closed 2026-11-22).* `draft` says the library hands out plain data
     — arrays, plain objects, Maps, Sets — so a method called on a draft,
     a path below it, or what such a method answers is one of theirs (or
     a string's or a number's, for a field that is one), and the checker
     knows each by its name. The closed set:

     | methods | what the call is |
     | --- | --- |
     | `push` `pop` `shift` `unshift` `splice` `reverse` `fill` `copyWithin` `set` `add` `delete` `clear` | a write of the draft: its arguments go to the library as they are |
     | `includes` `indexOf` `lastIndexOf` `at` `slice` `concat` `join` `flat` `with` `toReversed` `toSpliced` `get` `has` `valueOf` `toString` `toLocaleString` `hasOwnProperty`, and a string's or a number's (`trim`, `split`, `toFixed`, …) | a read: what it answers is a copy where it is kept (rule 2) |
     | `keys` `values` `entries` | a read whose answer is an iterator: kept, it is run to its end and is an iterator over copies |
     | `forEach` `map` `filter` `find` `findIndex` `findLast` `findLastIndex` `some` `every` `flatMap` `reduce` `reduceRight` `sort` `toSorted` | calls the function it is given, now, with parts of the data: that function is a closure written in the call, and its parameters are places of the draft, as a loop's variable is — read as copies (`kept.push(row)` keeps a copy), written by path (`row.done := true`), named in no closure made inside it, with no `await` |

     Any other method (`d.items.each(…)`, `d.items.push.bind(…)`,
     `d.valueOf.call(d)`), a method named by a key the checker cannot
     read, and a function made elsewhere given to one that calls it
     (`d.items.forEach(keep)`) are `DRAFT_ESCAPES`: what would be done
     with the live parts cannot be seen. (The fourth review: `d.items.
     forEach((row) => { kept.push(row) })` kept live rows, since the
     closure names no draft; `d.items.values()` was kept as it was, since
     an iterator is neither an array nor a plain object; reading either
     after the library took its draft back threw.) The syntax around a
     call no longer says what the call does: the name of a method of
     plain data does, and nothing else is called.

  **A draft given to JS (2026-11-22).** A draft read where a JS fn is
  called was a copy like any other read, and said nothing: a helper that
  changes what it is given — `moveItem(d.items, from, to)`, the way
  Solid's own documentation uses a store (`setStore(s => {
  arrayMove(s.items, a, b) })`) — changed the copy, and the store stayed
  as it was, with no error at build time or at run time. A draft is never
  copied into JS silently now; there are two cases, and the declaration
  says which:
  - *The fn changes it: the parameter is declared `draft`.* `export fn
    moveItem(draft list: T[], from: number, to: number): void` says the
    fn changes `list` in place, during the call, and keeps nothing of it
    — the same promise `draft` makes of a callback's parameter, read the
    other way round. A draft's path written there is given as it is (no
    copy), and the call is a write of the draft, as the draft's own
    `splice` is. What such a parameter may be given is a draft, or a
    value the code made itself (a literal, a local of its own). The value
    of a source, an equation or a prop, a provision, and a store read
    beside its setter (`moveItem(board.columns, …)` outside
    `setBoard(…)`) are `MUTATION_IN_PLACE` (02 W-1a): the fn would change
    them behind their writes. A fn with a `draft` parameter is not
    `pure` (a parse error in the declaration). TY-6 checks the type with
    `draft` removed; `rx-verify` runs the fn on a draft and checks that
    the change is in the draft when it returns.

    MO-3 signatures carry the zero-based positions of these parameters
    in the callable value's `mutates` array. A consumer checks the same
    arguments through an alias, record field or installed RX package.
    The positions are combined when a call can select several functions.
    Pass a live draft through the helper's direct import (a renamed
    import is fine). Indirect calls copy draft reads, so a known mutating
    argument in that position reports `DRAFT_ESCAPES` to prevent a lost
    update. A fresh, locally owned value can be changed via either form.
  - *The fn only reads it: the parameter is not marked.* It is lent a
    copy (`__rt.lend(d.items, "show")`): the fn may keep it, as before,
    and nothing it holds is the library's. In a development build (the
    one Solid's `DEV` marks) what is lent refuses to be changed, in its
    arrays and plain objects at any depth, with an error that names the
    fn and both remedies: declare the parameter `draft`, or pass a value
    of its own (`[...d.items]`). So the mistake the first paragraph
    describes is an error the first time the code runs, in the helper's
    own stack. A production build lends the plain copy.
  Why both, and not a refusal: reading a draft out into JS is what
  `record("items", d.items)` and every logging and analytics call does,
  and it is safe by the copy; refusing it would cost the common case to
  catch the rare one. And why not `draft` alone: whether a JS function
  mutates its argument is not in its type, so no check of a declaration
  can find the missing word — only running can, and the development
  build is where it runs. `rx-declare` asks the question as a TODO for a
  fn that answers nothing and takes an array or a record.

  *Guarantee:* in a program the checker accepts, no value `.rx` holds
  after a draft callback returns is the library's draft or a live part of
  it, and no `.rx` code names the draft after its callback returned. The
  first half is by construction (the copy), the second by rules 1, 3 and 4.
  It rests on the declaration (which parameter is a draft, MO-8j's
  `rx-verify` runs it) and on what `draft` says the library hands out:
  plain data — arrays, plain objects, Maps, Sets — which is what a store
  or a draft library proxies. JS the callback calls with a copy has a
  copy; JS it calls at a `draft` parameter has the draft for the length
  of the call, on the declaration's word that it keeps nothing. `rx-verify` checks the row by running it: the setter must hand
  its callback an object, and a write to it must be kept (a library that
  hands a copy is a mismatch). A draft whose objects carry methods of
  their own under those names is, like one that hands out instances of
  its own classes, outside what `draft` says. S-module-25; `examples/formisch` runs
  Solid 2's own store this way, and `compiler/test/drafts.mjs` runs the
  guarantee against a library that revokes its draft: every read of it,
  through every way an expression hands a value on and every pair of
  them, is read after the revocation. (The earlier revisions took a path
  read for a copy, which a nested proxy is not, and followed the draft
  through locals, records and calls to refuse a write of it to a source;
  each round found another carrier. Nothing is followed now, and nothing
  is refused that only reads.)
- **MO-10k (Confined values: local rules, and a closed set of operations
  for each) — ruled 2026-11-22, closed the same day.** Four checks keep a value where the checker can see what is
  done with it: a result with held fields (MO-10f), a library's draft
  (MO-10i), a value `renders` checked where it is bound (MO-11l, and the
  values `renders(later)` carries, MO-11o), and the instance a primitive
  made (E-10, E-5a). Three revisions answered them with one analysis of
  "what values may this expression hold", followed through aliases,
  records, calls and closures; each review found a way through it and a
  program it refused for nothing, because following values through a
  language with first-class functions and no types here is neither sound
  nor precise. The stance is 08's (the checks are sound, over-approximate
  and modular; the JS boundary is the declaration's), so the rules are
  now ones whose soundness is local:

  - *A place, or a path root, is not a value at all.* A draft and a
    result with held fields are restricted by where their name is
    written (MO-10i, MO-10f); a draft's reads are copies. No value of
    theirs is tracked through the program: there is none to track.
  - *By mention.* For the other two, a value **may be, or hold a part
    of,** a confined value when its expression mentions that value's
    name, or a name bound to such an expression: an equation's or a
    local's value, a destructured part, the list a `for` row or a loop's
    variable goes through, an effect's `$n`, a parameter of a closure
    handed it in the same call, a parameter of a fn, an action or a named
    closure of this module called with it, what such a fn returns. A
    mention does not count where what is written cannot be handed on: an
    operand of an operator that makes a primitive (arithmetic, a
    comparison, `!`, `typeof`), a template, a condition, a key, the
    argument of `len`, `str`, `sum`, `every` or `indexOf`; and a closure
    gives what it returns, not what it captures (what it does with a
    capture is checked where it is written). A call is opaque: its result
    may be anything it was given. This is a syntactic over-approximation
    of every way `.rx` hands a value on, so it has no cases to miss
    inside `.rx`; and it is modular, because a value never reaches where
    the rule cannot look: each way out of the module or the region (a
    prop, a provision, an export, a source, a thrown value, a call that
    may keep it) is where the check refuses it (MO-11l) or stops naming
    it (MO-11o).

  **What the analysis follows, said exactly (closed 2026-11-22).** "No
  value is followed" was too short. Nothing follows a *value* through
  the program's runs. What is followed is *names*, through what is
  written: a name to the expression it is bound to (an equation's, a
  local's, a destructured part's), a `for` row or a loop's variable to
  its list, a parameter to the arguments its calls pass (for a fn, an
  action or a named closure of this module, and for a closure written in
  a call), a fn's or an action's call to what its body may return, a
  call of a closure to the closures the callee's value may hold — and,
  where what is written names one slot of a literal (a field of a record
  literal, an index of an array literal), to that slot alone. Each step
  is syntactic and over-approximates; none reads a type or runs
  anything. What is *not* followed is anything about JavaScript: what a
  JS function keeps, returns or calls is its declaration's word, and
  the next paragraph is what that word must be.

  **A closed set of operations for each (closed 2026-11-22).** The
  fourth review found one mistake under four accepted programs: the
  syntax around a JS method call — "the object of `.`", "a method of the
  value itself", "a closure that names no draft", "a callee that is not
  a name" — was taken as evidence of what the method answers, keeps or
  calls. It is not: `q.valueOf()` answers `q`; `({ f: props.f, t:
  table }).f(table)` is not a method of `table`; `d.items.forEach(…)`
  hands its callback live rows; `box.read()` runs a closure. So each
  confined kind has a closed set of operations, and a method is granted
  an exemption only on positive evidence of which operation it is — a
  name the declaration gives, or the name of a method of plain data:

  | kind | its operations | the evidence | anything else |
  | --- | --- | --- | --- |
  | a result with held fields (MO-10f) | read a declared field (by `.`, `[…]`, a rest that names the held ones); call a declared function field; another name by an equation; compare, test | the field is in the declared result type | `RESULT_AS_VALUE`: an inherited method (`valueOf`, `toJSON`), an undeclared field, a call through a computed key |
  | a library's draft (MO-10i) | read a path (a copy where kept); write a path; loop over a path; call a method of plain data from MO-10i's table | the method's name is an Array's, a Map's, a Set's, a string's or a number's; a function it calls is a closure written in the call | `DRAFT_ESCAPES`; what a known method answers is copied, an iterator run to its end |
  | a `renders` value (MO-11l) | read and render it in its region; give it to a `pure` JS fn; call a method `methods(…)` names on its own name; let a part out that its declared type says is a primitive | `methods(…)` and the declared result type; `pure` | `RENDERS_ESCAPES` where a call that may keep it is given it or a part of it |
  | a primitive's instance (E-10, E-5a) | name it, pass it whole; call a method `methods(…)` names on its own name or an alias's | `methods(…)` | a read of what may change: `SNAPSHOT_ARGUMENT`, `SNAPSHOT_KEPT` |

  The declared result type is read as text, a step at a time
  (`ty_step`): a field of a record type, what a function type answers,
  an element of an array type. An index signature (`[key: string]: T`)
  or a mapped key (`[K in …]: T`) is the field `*`, every key the record
  does not name: a step to such a key is `T`, and a value under it is run
  as `T` says (ruled 2026-12-14, S-module-71; it was read as a field named
  `[key`, which no key matched). A quoted key (`["a-b"]: T`) is that key;
  another computed key (`[Symbol.iterator](): …`) is no field.
  `Record<K, T>` is the mapped type `{ [P in K]: T }`: a union of quoted
  keys names those keys, any other key type is the field `*` (ruled
  2026-12-14, Astra P1, S-module-70; it was read as no record, so the
  callbacks under it were no call positions). A type the text does not spell out
  (`any`, a named type, a union of several shapes) says nothing, so the
  strict reading stands. `rx-tsc` checks the text against the library's
  own types (13 TY-6), so the evidence is the declaration's, checked as
  every row at the boundary is.

  What it costs is precision, on purpose: a field read out of a
  `renders` value is the value's (`row.original` may hold a component
  for all the checker knows) unless its declaration says it is a
  primitive (`rows: { id: string }[]`, then `row.id` is free) or the
  program makes one of it (`str(row.name)`); `w = [clock]; w[0].format()`
  is a read through what may be the instance, though it is the
  instance's declared method. What it
  buys is that the guarantees below are properties of the rules, shown by
  tests that put each value through every way of handing it on and every
  pair of them into every way out (`a_renders_value_leaves_through_no_way_out`,
  `a_read_through_what_may_be_an_instance_changes`,
  `a_result_with_held_fields_is_never_a_value`,
  `a_draft_is_named_only_in_its_callback`,
  `each_confined_value_has_a_closed_set_of_operations`: in the crate and in
  `ref/units.ts`), not a list of the cases a review found; and by
  `compiler/test/confined.mjs`, which runs the fourth review's four
  programs: each verdict in both checkers, and what the program does.

  **The JS boundary.** What JS does with a value it is given is the
  declaration's to say, as everywhere (CN-3b, CN-5): a `pure` fn keeps
  nothing and hands what it is given back only as its result, so a
  confined value may be passed to one (its result is confined again); an
  `io` fn, a method the declaration does not name, a method of another
  value, and anything the checker cannot name may keep it, so a `renders`
  value is refused there; a draft passed to JS is lent as a copy, unless
  the parameter is declared `draft`, which is given the draft itself
  (MO-10i, "A draft given to JS"); a result with held fields is not
  passed. Nothing about JS is inferred: not from a method's receiver, nor
  from the shape of the expression it is called in.

## MO-11 — Solid components and routers (taken by default 2026-11-13; veto here)

A Solid component is a JS function from props to a view. Its declaration
(MO-8) says so, and `.rx` applies it as it applies its own. A JS function may
also hand back a component, which is how `@solidjs/router` 2.0 makes its
router from a route table, and either may take components as values where
the declaration asks for them. Nothing is added at run time: an application
is the same JSX, a factory's call is MO-10's once-only call, and a component
value is the compiled component.

```rx
// router.d.rx, beside ./router.js (`export { createRouter, useParams, useNavigate } from "@solidjs/router"`)
export type Params = Record<string, string>
export type RouteDefinition = { path?: string; component?: Component; children?: RouteDefinition[] }
export pure fn createRouter(config: { routes: RouteDefinition[] }): Component
export pure fn useParams(): Params instantiates
export pure fn useNavigate(): (to: string) => void instantiates
```

```rx
import { createRouter, useParams } from "./router.js"
import { fetchPerson, NotFound } from "./people.js"

component Layout(props) {
  <nav><a href="/">Home</a> <a href="/people/1">Ann</a></nav>   // the router handles a link's click
  <main>{props.children}</main>
}
component Home() { <h1>People</h1> }
component Person() {
  params = useParams()                      // once, in the page's region (MO-10a); a store: params.id tracks
  person = await fetchPerson(params.id)     // per-route data: asked again when the param changes
  errored fallback(e: NotFound) { <p>{e.message}</p> } {
    loading fallback { <p>loading…</p> } { <h1>{person.name}</h1> }
  }
}
Router = createRouter({ routes: [{ path: "/", component: Layout, children: [
  { path: "/", component: Home }, { path: "/people/:id", component: Person }] }] })

export default component App() {
  <Router />
}
```

- **Host retention (03 O-4a).** A JS declaration may add
  `keeps(read)` after its return type, as in
  `export fn register(read: () => number): void keeps(read)`.
  Each name in the comma-separated list must refer to a distinct fixed
  parameter. A retained argument can outlive the calling component, so
  a closure over that component's state is rejected. The host author
  supplies this information. The checker cannot infer it from TypeScript.
  A callback's effect and whether it is retained are independent.
  Generated native module signatures use positional indices instead
  (S-region-10, S-region-12).
- **What a command changes (06 AC-4b).** `updates(person, people)` after an
  io fn's result names `pure fn`s of the same file, above or below it: what
  they answered may be out of date after a call. A name that is not one, a
  repeated one, or `updates` on a `pure fn` is refused.
- **MO-10l (Keyed work) — 2026-12-12.** Some libraries cache what a
  callback computes under a key the program passes beside it, and answer
  later calls with the same key from the cache: a query's function under
  its query key, a memoizing helper's loader under its id. If the callback
  reads an input the key does not, the cache answers what was computed for
  one value of that input for another (the pre-application audit's A4,
  eval/results/pre-application-2026-12-12). A JS declaration says so with
  two value words (MO-8i): `key T` on the arguments that identify the work
  (a parameter, or a field of a record parameter: `queryKey: key
  unknown[]`), and `keyed` before the function type of the work cached
  under them (`queryFn: keyed tracked () => Promise<any>`). `keyed`
  without a `key` beside it is refused when the declaration is read.
  At each call, every reactive input the keyed callback reads — a source or prop,
  a directly accessed field of either, a context, a value the checker cannot see
  into (a parameter, a `for` row, a JS result) — must be read by some
  `key` argument; an equation, a local, a closure and a local fn are seen
  through to what they read. Parameters bound by the callback or its local
  helpers are excluded. A named options record is read in its defining scope. One that is not is `KEY_MISSES_INPUT`, naming it. A key that
  reads more than the work does is allowed (it only caches less). The
  words are the declaration's, not a library's name: any host can say
  them (S-module-59 has a declared memo helper; `bench/tasks/query-mutation`
  TanStack Query). They are stripped from the TypeScript the declaration
  is checked against (TY-6), and change nothing at run time. So are they
  in a declared type's text, `export type R = { on: (e: string, fn:
  handler () => void) => () => void }` (2026-12-14, R-g: the text was
  projected verbatim, `TS1005`), and in an `.rx` module's `type`; a word
  inside a string literal type and a field named `handler` are
  TypeScript's (S-module-68). A record type's method that takes a
  callback is read as a declared fn is (2026-12-14, R-g follow-up,
  S-module-70): each function-typed parameter, or field of a record
  parameter, is a call position, in the value summary the method's call
  carries (through an alias of the method's type, a destructured method,
  an `.rx` hook's signature); an action or io function given to one in
  reactive scope is IO-2's (`w = r.watch2(bump)` was accepted). A
  parameter marked `handler`, written on it, on a field of it, or on the
  alias it names (`type Listener = handler () => void`), is not one: the
  host calls it later. A rejecting action given to a parameter (or field)
  whose callback answers nothing is `REJECTION_DROPPED` (R-f-6, EF-7b), as
  at a declared fn's. A declared command given an action while rendering
  stays the command's `IO_IN_REACTIVE`. A closure at a method parameter
  (or field) whose declared type says `handler` is a handler's, as at a
  declared fn's. The drops and the closures are read from the same value
  summary as the call positions (2026-12-14, S-module-70 follow-up): the
  callee's call carries where it hands the host a callback that answers
  nothing (`voids`) and where one it calls later (`handlers`), each an
  argument and a field path, read through the aliases the types name. So
  a parameter typed by an alias (`fn: Listener`), a method typed by one
  (`watchAlias: Watch`), a receiver an `.rx` hook answers (here or
  installed, by its printed value) and a top-level declared fn's aliased
  parameter are read as the written type is: a rejecting action there is
  `REJECTION_DROPPED`, a writing closure at a `handler` alias a handler's.
  A union of two function types is not read as one that answers nothing.
  A callback position under the field `*` (an index signature, a mapped
  key, `Record<string, T>`, an array's element) is every field of a
  record literal the type does not name, and every item of a list
  literal, given there (2026-12-14, Astra P1, S-module-70): read as the
  key `*`, it matched no field, so with `take(opts: { [k: string]:
  Listener })` a rejecting action under `loader` escaped and a writing
  closure there was refused, where naming `loader` read both right.
- **MO-10m (Words on a native signature) — 2026-12-13.** A `fn` written in
  ReactiveScript may carry MO-10g/j/l's words on a parameter's type, or on
  a field of a record parameter, also a record member of an intersection
  (`ref options: Extra<T> & { queryKey: key K; queryFn?: keyed tracked F;
  onDone?: handler H }`): a run of `key`, `keyed`, `tracked`, `handler`
  right after the `:`, before the type they mark. The TypeScript projection
  leaves the words out (TY-1; a word inside a string literal type, a field
  named `key` or `handler`, or a type name that is not followed by a type
  are TypeScript's). The printed signature (MO-9) keeps them, so an
  importer, a barrel and an installed package's generated `.d.rx` read the
  same words. What each means:
  - `key`/`keyed` restrict callers only (MO-10l's check at every call), so
    they hold as written. `keyed` with no `key` beside it is
    `KEYED_WITHOUT_KEY`.
  - `handler` lets a caller's closure write (MO-10g), so it is a claim the
    fn's own summary (MO-3) must bear out: a mark whose parameter, or field
    (or every field, where the whole record is passed on), is run, answered
    or adapted by the summary — called in the fn's computation, through a
    local helper, or forwarded to a host position whose row runs it
    (`tracked`, or any function type without `handler`) — is
    `HANDLER_NOT_PROVEN` and dropped. An importer applies the same test to
    the printed summary, so an edited or refused signature admits no write.
    A handler the summary returns inside a getter is proven; calling that
    getter in a computation is still refused where it is called (the
    getter's summary runs the caller's closure).
  - `tracked` is documentation on a native fn: its summary already says
    where it calls the callback.
  Words elsewhere (a field of a nested record, a function type's
  parameter, a type argument, a union member) would be stripped for
  TypeScript and grant or restrict nothing, so they are refused:
  `CONTRACT_WORD_UNREAD` (2026-12-13), naming the words and the parameter.
  Move the word to the parameter or top-level field it describes, or give
  the nested callback a field of its own.
  A host position whose type shows no callback and could still hold one
  (`any`, `unknown`, a bare type parameter, `object`, `{}`, a name the
  walk cannot open) may call what it is given at a time its row does not
  say: a marked value handed there in the fn's computation — directly,
  aliased, inside a record, array or function answer, whole as the options
  record, or through a helper of any module — is `HANDLER_NOT_PROVEN`
  (2026-12-13). From an action, or to a host position marked `handler`, it
  is proven. Such a position restricts nothing else: it is inert at every
  call, and only this proof reads it. S-module-61.
- **MO-11a (Declared components).** A JS module's `.d.rx` may declare a
  component: `export component Link(props: { href: string; children?: View })`.
  Each field is a TypeScript type (TY-4b): `View` for a view (07 §6),
  `Component` (`Component<P>`) for a component value (MO-11c). A field may
  start with `catches(…)`, what the component discharges for it (MO-3).
  After the props, `fails(…)` says what escapes its root and `shape(…)` what
  SV-7d needs where it is applied (MO-9b's words). Absent, each is empty.
  The application is any component's, `<Link href="/">home</Link>`, and it
  lowers to the import as a JSX tag; with no children it is JSX's `<X />`,
  with no `children` prop (an `.rx` component's is an empty view). A JS
  import applied without a declaration is `UNKNOWN_COMPONENT`, and the
  message names the line to write.
- **MO-11b (What the checks see).** A declared JS component is one step of
  the static application tree, with its declaration as its summary (MO-3):
  an argument's failures, and its children's (RG-4c), continue at the
  application unless the field `catches` them, a prop it does not declare
  included; it needs no provision. What its own body reads is outside the
  graph (CN-3b): its pending is not seen, and its failures are not in the
  row unless `fails(…)` names them. Solid's boundaries take them at run
  time, as they take a panic (CN-6b).
- **MO-11c (Components as values).** A component, declared in this module
  or imported, and named with a capital as its tag would be, may be the value of a JS component's prop whose declared type
  is `Component` (`<Shell header={Title} />`; an `.rx` component's too, RG-4e,
  where it is checked on the paths that apply it), or sit anywhere inside the
  record and array literals of a factory's arguments (MO-11f), or on either
  side of a `c ? A : B` there, where both sides are checked (S-module-78):
  a layout chosen this way is checked with the nested routes inside each. Those are the
  only places a component is a value (`COMPONENT_AS_VALUE` elsewhere). Given to
  JS, the checker checks it
  as applied there, with no arguments, among the children of the
  application (for a factory, of every application of the component it made):
  what escapes it (R-f-5), the provisions it uses (RG-7b), a first load it
  waits on (CN-3d) and its content model (SV-7d) are checked above that
  application, on every path, whether or not the library ever renders it.
  Its props are the library's (`params`, `location`, `children`) and carry
  no rows. It lowers to the compiled component itself.
- **MO-11d (Hooks).** A library's hooks are MO-10's primitives. `useParams`
  and `useLocation` hand back a store, a value whose fields track at run
  time (MO-10b), so `id = params.id` follows the URL. `useNavigate` hands
  back a function, which is io (R-io-3) and called from an action or a
  handler. Each is called once, in the component's region (MO-10a), which
  is where Solid's `useContext` finds the router. A hook called with no
  router above throws at run time, unless its declaration names the
  router's context: then it is `CONTEXT_NOT_FOUND` (MO-12).
- **MO-11e (Route data).** A route's data is an `await` equation over its
  params, in the route's component: `person = await fetchPerson(params.id)`.
  A change of `params.id` is a new question, held as any re-ask is (H-2); a
  newly matched route mounts its component, whose question holds where
  nothing above it shows a fallback. Its failures and its first load are
  checked above `<Router />` or in the page (MO-11c). The router's `query()`
  is a JS function: wrapped in a JS module and declared `pure fn`, it is
  awaited like any other, and its cache is the library's. A route's
  `preload` is a closure handed to JS, unchecked (MO-10e).
- **MO-11f (Component factories).** A JS fn whose declared result is
  `Component` hands back a component: `createRouter(config): Component`. Its
  call is an instantiation (MO-10a; `instantiates` is inferred from the
  result), so it is bound once (`Router = createRouter({ … })`), and the
  bound name is a component, applied in a view (`<Router />`) and never read
  as a value. The components in its arguments are values there (MO-11c).
  The checker knows what the call was given only in the module that makes
  it, so an importer sees the made component through a summary (MO-11j). For SV-7d
  the made component has no element of its own: what it was given is
  checked where it is applied, and counts in the shape of the component that
  applies it (as a component value does). Links need
  nothing of the language: the router handles a click on any `<a href>`.
- **MO-11g (JS calls inside a factory's arguments) — proposed
  2026-11-18, revised 2026-11-21.** A call to a JS fn declared `forwards`
  (a row word after the signature) among a factory's argument literals, or
  a carrying call's (MO-11o), hands its arguments on to it: the components
  in them are values there too (MO-11c), found through the call's own
  record and array literals. This is `@solidjs/router`'s `defineRoute({
  path, component })`, an identity at run time whose type gives the
  component its params from its path (MO-8d): `export pure fn
  defineRoute(…): RouteDefinition forwards`. A JS call without the word may
  keep or render what it is given itself, so its components take the
  cautious placement (MO-11s) wherever it is written; that is the revision
  (the first draft handed every JS call's components on, which credited a
  factory's boundaries to a helper that renders elsewhere). Bound on its
  own (`route = defineRoute({ … })`), even a forwarding call is not part of
  any route table the checker can see, and its components take the
  cautious placement too.
- **MO-11h (Typed params) — proposed 2026-11-18.** A page declares the
  params it reads as a prop, `component Person(props: { params: { id:
  string } })`, as any component declares its props; the router passes
  `params` to a route's component. Whether a route's path supplies them is
  TypeScript's question, asked where the table is written: `defineRoute`'s
  type carries the path's literal type into the component's props (MO-8d),
  and `rx-tsc` refuses `defineRoute({ path: "/people", component: Person })`
  (TS2322) on that line. The checker learns nothing about path syntax. A
  child route's own type does not see its parent's path (the router's own
  limit); under a factory declared `nests(…)` and `joins(path)` (MO-11i)
  the projection writes each literal path joined with its parents' (each with each, for
  paths written as alternatives), so `defineRoute` types a child's
  component from the whole path and it sees its parents' params. Elsewhere
  a page under a parametrised parent declares them optional (`org?: string`).
- **MO-11i (Nested values) — proposed 2026-11-18.** `nests(kids in
  inside)` on a fn that hands back a `Component` says how it renders a
  record among its arguments: the component at the record's `inside` field
  renders the entries under its `kids` field among its own children. For
  `@solidjs/router`, `nests(children in component)`: a nested route renders
  in its parent's `props.children`. The checker applies that record's
  component value with the nested values as its children, as `<Layout><Page
  /></Layout>` would be, so a layout's `errored`, `loading` and `provide`
  above `props.children` reach its routes, and its content model holds them
  (SV-7d). Sibling records stay siblings. Without the word, DV-24 applies;
  on a fn that hands back no `Component` it is a parse error. The word
  describes the shape of the arguments, not a router: any library that
  nests a tree of components it is given says it the same way.
  `joins(field)` beside it (revised 2026-11-21) says the library joins a
  nested record's `field` with its parents': a router's rule, which the
  tree alone does not imply (another library can nest the same tree and
  read a field named `path` differently), so without it nothing is
  joined. In the projection (TY-1c), which is type-checked and never run, a
  record's literal `field` (`joins(path)` for `@solidjs/router`) under such
  a fn is written joined with its parents' literal ones (`/org/:org` above `/:id` gives `/org/:org/:id`;
  `/` gives the parent's), looking through records with no `path` (the
  config around the table) and JS calls (`defineRoute(…)`), so a nested
  route's component is typed with every param above it. A path written as
  alternatives (an array of literals) joins each with each. A path that is
  neither stops the joining beneath it, which errs strict: the routes
  below are typed with their own params only, so a page that needs a
  parent's param is refused, never accepted unchecked. The lowered program
  passes the paths as written.
- **MO-11j (An exported factory's component) — proposed 2026-11-18.**
  `export Router = createRouter({ … })` exports the made component. Its
  signature (MO-3) is that of a component whose view is `<Router />` in the
  making module: what the components it was given let out of it, the
  contexts they need that it does not provide (MO-12c), and their content
  shape, so `export component Router(props: {}) made fails(Error)
  uses(./theme.rx#theme) shape(roots h1)`. An importer applies it as any
  imported component, checked against that signature. The made component is
  exported as the component it is, not an accessor (CP-4b); `made` in the
  signature says it is a JS component, so an importer that has only the
  signature (MO-9) applies it as JSX's `<X />`, with no `children` prop.
- **MO-11k (Render props) — proposed 2026-11-18.** An RX component
  or a declared JS component whose `children` field is typed as a function giving a `View`
  (`children: (item: T, index: number) => View`) takes a render prop: the
  library calls it for each thing it renders (a virtual list's rows).
  A declaration with `children?` allows omission. When supplied, the same
  view lambda rule applies (S-module-14). In
  `.rx` it is written as the application's only child, a view lambda:
  `<VirtualList items={rows}>{view (row, i) { … }}</VirtualList>`. Its
  parameters are values, what the library passes on each call (as a `for`
  row's binding is); its body is a reactive block, declarations then a
  view, owned where the component calls it. The checks treat the body as
  the application's children (RG-4c, MO-11b): its readers' failures and the
  contexts it uses are checked above the application, through the
  component's declared `catches(…)` and `provides(…)`, and its content model
  where the component places its children (SV-7d). Handlers in it write
  sources as any handler does. It lowers to an arrow returning the view
  (`children: (row, i) => …`) and projects to the same arrow, so TypeScript
  types the parameters from the component's own types (TY-1c). Other
  children of such a component are `VIEW_FN_EXPECTED`; a view lambda
  anywhere else is `VIEW_FN_MISPLACED`. A render prop under another name is
  a named view lambda among the children, `{view header (n) { … }}`: it is
  that prop (`header={(n) => …}`), checked as the children are; a name the
  declaration does not type as a function giving a `View` is
  `VIEW_FN_MISPLACED`. Each named view gets a distinct prop name. The
  unnamed view always supplies `children`. An RX component can admit both
  ordinary children and a view lambda with `View | ((item: T) => View)`.
  The signature records `view`, `view?` for an optional prop, and `|static`
  when ordinary children are accepted. Each view is checked where that
  particular prop is read, including through a package barrel. Executable
  examples include S-module-14 and S-module-44.

  An exported type with view props also carries a `views(…)` summary.
  The checker follows aliases, intersections, type-only imports and
  re-exports, including explicit type bodies in JS declaration files.
  This pass leaves the value module order alone. TypeScript resolves
  callback parameter types from the original type declarations. See
  S-module-45.
- **MO-11l (Fns that render what they are given) — proposed 2026-11-18.**
  `renders` on a declared fn that hands back no component (`createTable(ref
  options: { columns: { cell: Component }[] }): any renders`) says it
  renders the components in its argument literals, through something the
  app calls later (`flexRender(cell.column.cell, …)` in its view). They are
  values there, found as a factory's are (MO-11c, MO-11g), and they are
  checked as applied, with no arguments, where its result is bound: among
  the children of that region, which renders the table (DV-24's
  assumption, at the binding). Their failures, contexts and first loads are
  checked above the binding. `renders` implies `instantiates`; a component
  passed to a fn with no placement word is checked under a root of its own
  (MO-11s). S-module-16.

  `renders` is a claim about the API, not the call: write it only where the
  library renders what it is given through something called in the region
  of the binding (a table whose cells the same view renders). Where the
  result can be rendered anywhere else (handed to another component,
  stored, portalled), the binding's region is not where the components
  render, and its boundaries would be credited wrongly: declare
  `renders(later)` and the consuming prop's `renders T` (MO-11o), which put
  the check where they do render, or nothing, which takes the cautious
  placement (MO-11s). (Revised 2026-11-21.)

  **The checker holds the program to it (ruled 2026-11-22).** The bound
  value, and every value that may hold a part of it (MO-10k, by mention:
  an alias, a record or an array holding it, a field read out of it, a
  row of a `for` over it, what a call given it returns, a parameter
  handed it), is read and rendered in the region it is bound in, and
  leaves it through none of the ways out:

  | way out | refused where |
  | --- | --- |
  | a component's prop, including a spread or a closure that returns the value, unless the child only borrows it as described below | the attribute |
  | a provision | the `provide` |
  | an export — the name, a fn or an action that gives it, a source seeded with it | the declaration |
  | a source: its seed, a write, a guess | the write |
  | a thrown value (it goes to whichever boundary catches it) | the `throw` |
  | an argument of a call that may keep it: an action of another module, an `.rx` fn of another module that declares state or can fail, an `io` JS fn, a method of another value, a function the checker cannot name (a prop, a parameter, a part of a record, what a call returns) | the call |

  each `RENDERS_ESCAPES`. A fn, an action or a named closure of this
  module is seen into instead: its parameter is what it is given, and its
  body is checked with that (so `action stash(x) { held := x }` is refused
  at its write when it is called with a row). A `pure` JS fn keeps nothing
  (`flexRender(cell.column.cell, …)`), nor does a method of a `pure` JS
  import, nor a method of the value that its declaration names, called on
  the value's own name (`createTable(…): … renders methods(setSorting)`,
  then `table.setSorting(next)`): the result of such a call is a part of
  the value again. *A method of the value itself* was once any call whose
  receiver mentioned the value (closed 2026-11-22): `({ onSend:
  props.onSend, t: table }).onSend(table)` is such a call and hands the
  table to the parent, and so does a callback the program itself put in
  the table (`table.options.meta.report(table)`). A receiver says nothing
  of what is called; the declaration's `methods(…)` does. A call with no
  argument that may hold a part of the value keeps nothing whatever it
  is, so `table.nextPage()` and `row.toggleSelected()` need no word. A function the checker cannot name
  is refused in reactive scope too: `props.report(table.rows)` hands the
  rows up to whatever applied the component. What is free to leave is a primitive made of it —
  `str(row.name)`, a template, arithmetic, a comparison, `len(table.rows)`
  — a part its declaration says is a primitive, and a closure that gives
  nothing back: `onPress={() => { table.nextPage() }}` is an ordinary
  prop. *A declared primitive (2026-11-22).* The declared result type
  is read a step at a time (MO-10k): with `createTable(…): { label:
  string; getPageCount: () => number; getRowModel: () => { rows: { id:
  string }[] } } renders`, `table.label`, `table.getPageCount()` and
  the `row.id` of `for row in table.getRowModel().rows` are a string and
  numbers by declaration, hold no part of the table, and are passed to a
  child or a callback as they are, with their types (`<Pager
  pages={table.getPageCount()} />`, `props.onPick(row.id)`). A part
  whose type the text does not say is a primitive's — `any`, a record,
  an array, a field the declaration leaves out — is the value's.

  **A child borrowing the value.** A named prop of an `.rx` child may
  receive a confined value when the checker can account for every use.
  For example, `<Pager table={table} />` is legal if `Pager` only reads
  `props.table.getPageCount()` and calls `props.table.nextPage()` in a
  button handler, given declarations `() => number` and `() => void`.

  1. Record each complete path of field reads and calls on the prop.
     A literal key is a field. Follow an immutable equation naming the prop
     and direct forwarding to a named prop of another checked component
     or a parameter of a named, non-instantiating `.rx` function. A helper
     that captures its parameter in a closure supplies no proof for it.
     For recursive forwarding, visit each consumer and input pair once.
  2. At each application, follow every path through the supplied value's
     declared result type (MO-10k). An intermediate record stays within
     the path, as in `table.state().page`. The final type must be a
     primitive. A command returning `void` must be called as a statement
     in imperative scope. Computing `onClick={table.nextPage()}` does
     not meet that condition.
  3. Without a complete set of paths, refuse the transfer. This includes
     storing or returning the whole value, using a computed key, passing
     the value to an opaque consumer, or spreading it. A single unsafe
     use defeats the proof. A component signature without operations
     provides no proof either.

  The guarantee rests on the library's declaration and on `pure` at the
  JS boundary. A child can control pagination without gaining permission
  to render cells. The components are still checked at the binding, under
  the boundaries and provisions where they render. See S-module-16 and
  S-module-33.
- **MO-11n (Components a library renders under its own root) — proposed
  2026-11-19.** `renders(root)` is `renders` (MO-11l) for a library that
  mounts the components it is given with a root of its own (`render()`,
  `createRoot`): a toaster, a modal manager, a widget host. They are found
  as `renders`'s are, and checked as applied, with no arguments, under a
  fresh root at the binding, as a program's view is: no `provide`,
  `errored` or `loading` above the binding reaches them (Solid's
  `useContext` and boundaries walk owners, and that root has none of the
  app's). What they need, they provide and catch themselves; otherwise
  `CONTEXT_NOT_FOUND`, `UNHANDLED_FAILURE`, or in a client-only build
  `ASYNC_OUTSIDE_LOADING_BOUNDARY`. A library that carries some of its own
  JS contexts into that root (it reads them where it is called and provides
  them there) names them: `renders(root, toastTheme)`. Each is read at the
  call, as a hook's `uses(…)` (MO-12b), so it must be provided above the
  binding, and is provided inside the root. Only contexts the same
  declaration file declares can be named (MO-12a): a library cannot carry
  the program's contexts by name; one that forwards its whole owner says
  `renders`. `root` is the only word `renders(…)` takes. S-module-18.
- **MO-11o (Components that travel in values) — proposed 2026-11-19.** Some
  libraries take components into values and render them later, from
  elsewhere: TanStack Router's `createRoute({ component })` makes a route
  object, `rootRoute.addChildren([…])` a tree, `createRouter({ routeTree })`
  a router, and `<RouterProvider router={…}>` renders the routes'
  components. `renders(later)` (MO-11r; first drafted as `carries`) on a declared fn says its result carries the
  components in its arguments (found as a factory's are, MO-11c, MO-11g;
  it implies `instantiates`), and a value computed from a carrying value
  carries them too. `renders` on a declared JS component's prop
  (`router: renders any`) says the component renders what its value
  carries: those components are checked as applied there, among its
  children (MO-11c), so its `provides(…)` reaches them and the boundaries
  above it hold their failures. A carried component that no `renders` prop
  reaches is checked nowhere, so it is `COMPONENT_AS_VALUE` where it is
  passed. A carrying value may be exported (for its type, as
  `examples/tanstack` registers its router), but a module's signature
  says nothing of what it carries. So what a `renders` prop is given must
  be a value whose components the checker can name (ruled 2026-11-22):
  every name its expression's value may come from (MO-10k, by mention) is
  followed to the carrying calls it was bound to — through a branch, a
  call, a closure's result, a row — and a name whose value comes from
  where the checker cannot look is `RENDERS_ESCAPES` at the prop: a value
  imported from another `.rx` module or made by its fn, a parameter, a
  source, a provision. The carried components are checked in
  the module that builds them, at its own `renders` props.

  **A prop given on (2026-11-22).** A component that takes a carrying
  value as a prop and gives it on, as it is, to a prop that renders it —
  the app's own frame around the library's provider, `component
  Shell(props: { router: AnyRouter }) { <RouterProvider
  router={props.router} /> }` — renders what the prop carries. So the
  prop is itself one that renders: in the component's summary, and in
  its signature (`router: renders provides(…#router)`, MO-3), which is
  what an importer reads. The components are named where the checker can
  name them — at the application, `<Shell router={router} />`, whose
  argument is held to the rule above — and checked as applied where
  `Shell` renders the prop: under the boundaries and provisions around
  the provider inside `Shell`, then those above each application of
  `Shell` (the same continuation a component's `children` take, by
  the prop's name instead). A component that gives the prop on to
  another such component forwards in turn. It is read from what is
  written. The checker follows `props.x` passed directly in the component's
  own view and the same field forwarded by `{...props}`. At each application
  the checker follows rendered fields through spread records, their equation
  bindings and conditional branches. A definite later field overrides earlier
  ones. If a spread might omit the field, both possible values are checked.
  An opaque value whose components cannot be named is `RENDERS_ESCAPES`,
  and what the frame is given must still be a value whose components the
  checker can name. S-module-22; `bench/tasks/router-provider`. *Guarantee:*
  every component an `.rx` program hands a `renders(later)` fn is checked
  as applied at each `renders` prop the program gives a value that may
  carry it, or is `COMPONENT_AS_VALUE` if it gives none; no `renders`
  prop is given a value that may carry components the check did not
  name. Without MO-11p, a route's nested components are checked as
  siblings under the provider, which errs strict (a boundary inside the
  parent's component is not credited to them). S-module-22; `examples/tanstack` runs on `@tanstack/solid-router` 2.0 (rc)
  in the Vite suite, with TanStack's registered route types checked by the
  build (a link to no route fails it, TS2820).
- **MO-11p (Carried values that nest) — proposed 2026-11-19.** A route
  tree in values says its nesting through each child's link to its parent
  (`createRoute({ getParentRoute: () => rootRoute, component: Person })`),
  and a parent's component renders its children at an outlet
  (`<Outlet />`), not at `props.children`. `nests(inside under parent)`
  beside `renders(later)` (MO-11r; first drafted as `under(parent in
  inside)`) says so: its result's `inside`
  component renders among the children of the component of the value its
  `parent` field names (a closure returning that value, or the value
  itself), which is found by the same `inside` field when it has no
  `under` of its own (the root route). `outlet` on a declared JS component
  says it renders, where it is written, the children of the component
  whose view it is in, as `{props.children}` would. So where a `renders`
  prop renders the tree, a child route's component is applied among its
  parent's component's children, and its failures and context reads take
  the parent's `errored`, `loading` and `provide` around the outlet; a
  sibling's are not credited. A parent whose view has no outlet never
  renders its children, and nothing they fail with is anyone's, as at
  run time. A parent not carried in the same tree, or a chain of parents
  that comes back to a value (a cycle), leaves the value side by side
  under the provider (MO-11o's strict default). For TanStack Router:
  `createRoute(…): any renders(later) nests(component under getParentRoute)` and
  `component Outlet(props: {}) uses(router) outlet`. S-module-23. An .rx
  component whose view applies an outlet (`<Outlet />`, or a component
  that is one) is an outlet itself, and an exported one's signature says
  `outlet`. It renders, where it is applied, the children of the component
  that applies it, and they take its own `errored`, `loading` and `provide`
  around the outlet it applies. A JS outlet places them at its
  application. A component a route tree applies has the tree's children,
  not its caller's. S-module-65.
- **MO-11q (Compound components: a JS object's member components) —
  proposed 2026-11-19.** UI kits export a component's parts on one object
  (Kobalte's `<Dialog>` with `<Dialog.Trigger>`, `<Dialog.Content>`; Ark's
  `<Dialog.Root>`), the object a component itself or not. A `.d.rx`
  declares each member by its written name, `export component
  Dialog.Trigger(props: { … }) uses(dialog)`, with its own rows;
  `import { Dialog } from "./kit.js"` binds each declared member as a
  component named as written (an alias renames the head: `import { Dialog
  as D }` gives `<D.Trigger>`), and `Dialog` itself as the component it is
  declared, or else as a value. `<Dialog.Footer>` with no such member is
  `UNKNOWN_COMPONENT`. The parts read the root's context, so they are
  declared `uses(…)` and the root `provides(…)` (MO-12): a part outside
  its root is `CONTEXT_NOT_FOUND`. The compiled view applies the member
  (`<v$Dialog.Trigger>`), and the projection types it from the library's
  own types; TY-6 checks each member against the object's property (a
  declared `Dialog.Root` that Kobalte does not have fails the check).
  `rx-declare` drafts the members of an exported object of components,
  and running them settles their rows: a part that throws rendered alone
  but renders inside its object's root reads a context that root provides.
  A prop typed with `Component` in a union (`as?: string | Component`, a
  polymorphic `as`) takes a component value as a `Component` prop does
  (MO-11c). S-module-24; `examples/kobalte` runs Kobalte 2.0 (alpha) in
  Chromium (`compiler/test/kobalte.mjs`).
- **MO-11r (One placement vocabulary) — proposed 2026-11-19.** Where a
  library renders the components a program gives it is said in one
  vocabulary, on the declared fn that takes them; each form replaces DV-24's
  blanket assumption with a narrower, checked one. A component passed to a
  call with none of them is checked the most cautious way (MO-11s).

  | written | the components are checked | rule |
  | --- | --- | --- |
  | (a fn handing back a `Component`) | inside the made component, where it is applied | MO-11f |
  | `renders` | where the call's result is bound | MO-11l |
  | `renders(root, ctx…)` | under a root of the library's own, with `ctx…` carried in | MO-11n |
  | `renders(later)` | where a JS component's prop declared `renders` renders the value carrying them | MO-11o |
  | `nests(children in component)` | each entry of a record's `children` field among its `component`'s children | MO-11i |
  | `nests(component under parent)` | each value's `component` among its `parent` value's component's children, at that one's `outlet` | MO-11p |

  One model covers every row (consolidated 2026-11-21 after review). A
  component a program gives a library is a *value* from the literal it is
  written in until the place the library renders it, and it is checked
  once, as applied, at that place, under the boundaries, providers and
  content model there, and nowhere else:

  1. *Where it is checked* is the row's answer in the table: the made
     component (a factory), the binding (`renders`), a fresh root with the
     carried contexts (`renders(root, …)`), or the consuming render — a JS
     component's prop that `renders` the value (`renders(later)`).
  2. *The tree* (`nests(…)`) only rearranges the values inside that place:
     a nested entry is applied among its parent's children (`… in …`) or
     at the parent component's `outlet` (`… under …`); a parent the
     checker cannot find leaves the entry a sibling at the same place,
     crediting nothing of the parent's.
  3. *Travel.* A value checked at the binding (`renders`) stays there,
     and so does everything that may hold a part of it: one that leaves
     is `RENDERS_ESCAPES` (MO-11l, MO-10k). A carried value
     (`renders(later)`) may travel freely through equations, records and
     calls within its module; each `renders` prop it reaches is a
     consuming render, checked there, as often as it is rendered, and a
     `renders` prop is given only what the checker can name the
     components of: not a value from another module, a prop, a
     parameter, a source or a provision (MO-11o).
  4. *Consumption.* A carried value no `renders` prop reaches is checked
     nowhere: `COMPONENT_AS_VALUE` where its component is written. A
     component given to a call with no row takes the cautious placement
     (MO-11s), a root of its own with nothing carried.

  On the other side, two words say where a JS component renders what it
  is given: a prop's type `renders T` (the components its value carries)
  and `outlet` (the children nested under the component whose view it is
  in, as `{props.children}` would). The tree forms combine with the
  placement forms they describe (`nests(… in …)` with a factory,
  `nests(… under …)` with `renders(later)`); either form refuses a value
  it cannot place by leaving it where its placement puts it, the strict
  default. The words first drafted for these, `carries` and `under(parent
  in component)`, are refused with the spelling that replaced them.

  They are checked by running (proposed 2026-11-20): a probe file beside
  the `.d.rx` may export `scene(lib, h)`, a small app built from the
  module's exports, instrumented, with `h.component(name)` standing for
  the program's components. `rx-verify` mounts it and reads where each
  of those rendered, through a context every recording component
  provides (so the evidence is Solid's own owner chain): what a factory
  was given inside the made component, `renders` inside the caller and
  `renders(root, …)` not, `renders(later)` inside a component whose prop
  renders it, and each `nests(…)` entry inside its parent's component —
  at an `outlet` for `nests(… under …)`. A library that renders a child
  route beside its parent is a mismatch; a row the scene does not reach
  is reported unverified. `examples/tanstack/tsr.probe.mjs` checks
  TanStack Router's rows this way. A hook that warns rather than throws
  with no provider (TanStack's `useRouter`) counts as reading its
  context, for `rx-declare`'s draft and `rx-verify`'s check alike.
- **MO-11s (The cautious placement) — proposed 2026-11-21.** A component
  given to a JS fn that says nothing of where it renders it (a declared fn
  with no factory result, `renders`, `renders(root, …)` or
  `renders(later)` row, or a JS import with no declaration at all), as a
  value among its arguments, their record and array literals and the JS
  calls among them, is no longer refused (it was `COMPONENT_AS_VALUE`
  under MO-11r): it is checked as applied under a root of its own, at the
  call, with nothing above the call credited to it: no `errored`, no
  `loading`, no `provide`. This is `renders(root)` with no contexts carried,
  and it is sound whatever the library does: a library that renders the
  component beneath the call gives it more than was assumed, never less,
  and one that renders it later, many times or never needs nothing more
  of an `.rx` component. What it costs is precision: a component that
  needs a context or a boundary from above is refused
  (`CONTEXT_NOT_FOUND`, `UNHANDLED_FAILURE`) until the declaration says
  where it renders, and the content model (SV-7d) is not checked against
  a parent it cannot know. A JS component's prop typed as something other
  than a `Component` still refuses one (MO-11c); a component carried by
  `renders(later)` that nothing renders is still `COMPONENT_AS_VALUE`
  (MO-11o), since the declaration said where and nothing did. S-module-27.
- **MO-11t (Controlled props) — 2026-12-14.** A declared JS component that
  keeps a value of its own takes it controlled or uncontrolled, and its
  declaration may say which props are which: `controls(open by
  onOpenChange default defaultOpen)` after the props (several pairs,
  comma-separated; `default …` optional). Given the value (`open`) as
  something that can change — it reads a source, an equation, a prop —
  and no change callback (`onOpenChange`), the component no longer
  changes the value itself and has nowhere to send its change (its close
  button, Escape, a click on a switch do nothing): `CONTROLLED_WITHOUT_CHANGE`
  (bin S). Given the default (`defaultOpen`) a value that changes, the
  component reads the first as it mounts and ignores the rest (the E-4
  shape at an element): `DEFAULT_PROP_CHANGES` (bin S); a snapshot named as
  one (`source first := peek(x)`) is meant. A constant is neither (an
  always-open dialog is meant), and an application with a spread may give
  either prop, so it is not read. Both are checked once every write of the
  module is known. The words are the declaration's, not the checker's: no
  library is named, and a declaration that does not say `controls(…)`
  makes no claim. The drafter suggests them (a `// TODO`) where a
  component's props show the convention (`x`, `defaultX` and `onXChange`
  or `onChange`), and never writes them. Found by the package misuse
  benchmark's Kobalte cases (k13–k17). S-module-74.
  **Revised 2026-12-14 after review.** Which prop is given is read as
  Solid reads it: an explicit `onChange={undefined}` (or any constant
  `undefined`) gives no callback; among spreads and attributes the last
  that sets a prop wins (`<C {...rest} onChange={undefined}/>` gives none,
  `<C onChange={undefined} {...{ onChange: f }}/>` gives `f`), and a spread
  of a record literal is read field by field; a spread whose fields are
  not known may give either, so it is not read. A wrapper that forwards
  its own prop (`defaultChecked={props.on}`) gives a value that changes
  when the prop can, checked per module and over the whole program at
  each application of the wrapper (S-module-75). `controls(…)` is a claim
  about the library, so it is an obligation like any other word: under
  strict declarations (MO-8j) a component row with `controls` needs its
  probe (`probes.<Component>.controls.<value> = { given, other, act(root),
  read(root) }`) or `trusted`. `rx-verify` mounts the component three
  ways — given the value with a change callback that does not write it
  back (the act calls the callback and the shown value stays as given),
  with one that writes it back (it shows what the callback got), and given
  only the default (it starts from it, ignores a later default, and the
  act changes it) — and a row whose run disagrees is a mismatch (TY-7).
  **Revised 2026-12-15 after review.** Spreads and attributes are read in
  one order, last first, by the same reader for the value and for the
  callback: a spread of a record literal is read field by field, last
  field first, nested spreads included (`{...{ onChange: f, ...{
  onChange: undefined } }}` gives none); a constant `undefined`, `null`
  or a spread of one gives nothing; a computed field or a spread whose
  fields are not known may give either, so the prop is not read. The
  probe of a `controls(…)` row needs the act to ask for a value other
  than the one given, and the callback to be called with it: a toggle
  that calls back with the value it was given (`onChange?.(false)` when
  given `false`) asks for no change, and the row is not shown.
- **MO-11m (A made component's properties) — proposed 2026-11-18.** A
  factory's component may carry properties (`@solidjs/router`'s `paths`, its
  typed path builder). `Router.paths` is a value read in the module that
  made it, and may be exported (`export paths = Router.paths`); with the
  library's own types, `rx-tsc` checks a link built from it
  (`paths.people("2")`). The component itself stays a component, applied,
  never a value. A page's typed search params (`useSearchParams(paths.people)`)
  cannot take `paths` from the router's module, which imports the pages
  (MO-5); the route tree's definitions go in a module of their own, with no
  page imports, and `pathsOf(defs)` builds the typed paths from them; the
  routing module adds the components to the same definitions. S-module-17.
- **DV-24 (a component value is owned at its application) — taken by
  default 2026-11-13.** Solid lets a library render a component value
  anywhere: under any owner, any number of times, or never. MO-11c's check
  assumes it is rendered beneath the owner of the application it was passed
  to, which is what `@solidjs/router` does (every route renders inside
  `<Router />`, so an `errored` or a `provide` above `<Router />` reaches it).
  A library that renders one under a root of its own escapes the check
  (CN-3b); Solid's run-time errors stand there. The assumption also gives
  away precision: a route component is checked as a child of `<Router />`,
  not of its parent route's `props.children`, so a `provide` or an
  `errored` in a layout route is not credited to the routes it wraps. A
  layout that provides a context to its pages is refused
  (`CONTEXT_NOT_FOUND`); provide it above `<Router />`. A factory declared
  with `nests(…)` (MO-11i) gives that precision back for the records it
  describes.

### Design note: why declared components and factories, not a routing form

`@solidjs/router` 2.0 (`2.0.0-next.44`) is a route table, not markup:
`createRouter({ routes })` returns the router component, a route is an
object whose `component` is a component, and a link is a plain `<a href>`.
Three ways were weighed for using it from `.rx`.

- **(a) Declared JS components and factories (taken).** MO-11a to MO-11f.
  The router's own API is usable as it is, and so is any Solid component
  library: two declaration forms and one value rule, with no router
  semantics in the language. What the checks keep across the boundary:
  R-f-5 and RG-7b over every route as if rendered at `<Router />` (MO-11c);
  CN-3d over every route's first load, so a client-only app cannot ship a
  page that shows nothing while it loads; SV-7d where a declaration writes
  `shape(…)`; owner order on both sides is Solid's, since the router and
  the compiled components are both Solid code (CP-4a). What they lose:
  which route renders when, a layout route's boundaries and provisions
  (DV-24), and the hooks' context (MO-11d). Types are TypeScript's, from the
  router's own `.d.ts`, in `rx-tsc` (TY-1c).
- **(b) A routing form in the language** (`routes { "/people/:id" => Person }`,
  compiled onto `createRouter`). The checker would know the route tree, so
  it could credit a layout's `errored` and `provide`, type each route's
  params from its path, and check a link's target. The cost is a form whose
  meaning is one library's, a second place to follow the router's releases
  (its 2.0 API moved from `<Router>`/`<Route>` markup to a route table while
  this was written), and no help for any other component library. Most of
  what it would prove can be added to (a) later as declaration words.
- **(c) Something smaller.** Only the hooks from `.rx`, with the route table
  in TSX. That needs TSX to import an `.rx` page as a Solid component, but a
  compiled module's default export is a function of the app (CP-4a), not a
  component, and the projection's default export is drafted elsewhere (#65).
  It also checks nothing across the routes. (a) does not need it; it
  remains a separate interop question.

Executable: S-module-5 (declared components and component values, checked
only), S-module-6 (the router: a factory, hooks, route data; checked only,
against a package that ships its `.d.rx`), and `examples/router/`, built by
Vite with `@solidjs/router` 2.0.0-next.44 and driven in Chromium
(`compiler/test/vite.mjs`).

## MO-12 — JS contexts (proposed 2026-11-18; veto here)

A Solid library keeps its session state in a context (`createContext`): its
hooks read it with `useContext`, and one of its components provides it. A
hook called where nothing provides it throws at run time. MO-12 lets a
declaration say so, in the words `.rx` contexts already have (RG-7b), so that
call is refused where it is written. Nothing is added at run time.

```rx
// router.d.rx
export context router
export pure fn createRouter(config: { routes: RouteDefinition[] }): Component provides(router)
export pure fn useParams(): Params uses(router)
export pure fn useNavigate(): (to: string) => void uses(router)
export component RouterProvider(props: { children?: View }) provides(router)
```

- **MO-12a (Declared).** `export context c` in a JS module's `.d.rx` names
  a context the module's JavaScript owns. It is named only by that file's
  `uses(…)` and `provides(…)`: it is not importable, and `.rx` cannot `use`
  or `provide` it. Its key is the declaration file's (`./router.d.rx#router`,
  MO-7), so every module that imports the library names the same context.
  A `uses(…)` or `provides(…)` naming a context the file does not declare is
  `NOT_EXPORTED`.
- **MO-12b (Uses).** `uses(c)` on a fn says a call reads `c`: each call is a
  `use` of it where it is called, checked by RG-7b over the static
  application tree, through signatures across modules (MO-3: the caller's
  component carries `uses(./router.d.rx#router)`). A fn that uses a context
  instantiates (MO-10a, inferred): Solid finds a context through the owner
  a hook runs under, so it is called once, where it is bound. On a declared
  JS component, `uses(c)` is what the component itself needs from above.
  Native helpers propagate context requirements through calls and
  re-exports. A returned setup factory checks its requirements where
  the instance is bound, so two calls can read different providers.
  Action fields read from the provider keep their call restrictions
  across these boundaries (S-module-51, S-module-53).
- **MO-12e (Uses, unless given).** [taken by default 2026-12-14]
  `uses(c unless p)` on a fn says a call reads `c` only when it leaves its
  parameter `p` out (a data library's hook takes an optional client and
  reads the provider's only without one). A call that gives `p` a value
  reads nothing; one that passes nothing at `p`, `undefined`, `null`, an
  optional chain (`a?.b`), a conditional or `&&` that may answer nothing,
  `x ?? y`/`x || y` whose `y` may be nothing, a props field the
  component's caller may leave out, a closure's parameter, or any
  argument after a spread, reads `c` there (MO-12b). A local equation
  keeps the condition of its right-hand side through aliases, and
  `peek(x)` gives what `x` gives. A call to a declared fn, a declared
  value, or a required parameter whose declared type admits nothing (an
  `undefined`, `null` or `void` member: `maybeClient(): Client |
  undefined`) gives nothing. Any other argument is trusted to its type.
  `uses(c unless p.f)` (a field path) conditions the read on a field of
  a parameter, which may be required (a router's `useRouterState(opts?)`
  says `uses(router unless opts.router)`). A record literal gives the
  field when its last write of it gives a value: a field left out is
  nothing, a spread after it may override it, and a computed key may be
  it. A string-literal index such as `props["client"]` follows the same
  path as `props.client`. For an options object selected with `??` or
  `||`, both alternatives must supply the field. A local alias of a factory
  retains the possible absence of its declared result.
  A dynamic index cannot prove that an instance
  is present. A props field gives a value when the component's props type
  requires every step of the path and types it as never nothing (no
  `undefined`, `null`, `void`, `any` or `unknown` member, through the
  module's named types): an optional prop may be left out, and one typed
  `any` may be given `undefined`. Other values give a field nothing.
  An `.rx` fn that passes its own parameter at `p` (or its field at
  `p.f`) carries the same condition in its signature
  (`uses(./q.d.rx#client unless queryClient)`, `uses(./api.d.rx#router
  unless opts.router)`), so its callers are checked the same way, across
  modules, re-exports and installed packages; one that passes a value
  drops the need. `unless` must name one of the fn's optional
  parameters, or a field of one of its parameters (`PARSE`). Executable:
  S-module-67.
- **MO-12c (Provides).** `provides(c)` on a declared JS component provides
  `c` to everything it renders: its children and every prop. On a fn that
  hands back a `Component` (MO-11f), it is the made component that provides
  it, to the components the call was given, which MO-11c checks as applied
  beneath it. On any other fn it is a parse error: nothing it renders could
  see the provision.
- **MO-12d (Provider order).** A provider that needs another above it says
  so with `uses(…)` (`export component DevtoolsProvider(props) uses(queryClient)
  provides(devtools)`): nested in the wrong order, it is `CONTEXT_NOT_FOUND`
  like any other use. Nothing new is needed.

Executable: S-module-7.

---

## Diagnostics this document adds

| code | bin | rule |
| --- | --- | --- |
| `WRITE_TO_NON_SOURCE` (rule MO-2) | S | MO-2a |
| `IMPORT_ROW_MISMATCH` | S | MO-4a |
| `MODULE_CYCLE` | S | MO-5 |
| `NOT_EXPORTED`, `MODULE_NOT_FOUND` | S | MO-6a; MO-8b for a declared JS module |
| `CONTEXT_NOT_FOUND` across modules | S | MO-7, RG-7b |
| `UNKNOWN_COMPONENT` for an undeclared JS component, `COMPONENT_AS_VALUE` outside MO-11c's places | S | MO-11a, MO-11c, MO-11f |
| `CONTEXT_NOT_FOUND` for a JS hook with no provider above; `NOT_EXPORTED` for an undeclared JS context | S | MO-12b, MO-12a |
| `VIEW_FN_EXPECTED`, `VIEW_FN_MISPLACED` | S | MO-11k |
| `RESULT_AS_VALUE` | S | MO-10f: a result with held fields, used as a value |
| `DRAFT_ESCAPES` | S | MO-10i: a draft named outside its callback's own run, or handed where its parameter is not known |
| `RENDERS_ESCAPES` | S | MO-11l: a `renders` value, or what may hold a part of it, leaving its region; MO-11o: a `renders` prop given what cannot be named |

## Implementation

- MO-10: `parseDeclarations` reads `ref`, `ref T` and `instantiates` into a
  declaration's `refs` and `shape`; the checker binds a primitive as an
  instantiating fn (so E-9, E-10 and RG-6's checks are an `.rx` fn's) and
  marks each equation bound from its result a reader, an io function or a
  value. The lowering calls it once and binds a `ref` part to the accessor
  itself. A package's declaration is found by `packageDeclaration`
  (`modules.ts`, `package_declaration` in the crate). The scenarios' Solid
  library is `./prims` (`ref/src/prims.ts`: the `.rx` the interpreter runs,
  and `compile/prims-solid.ts`, the Solid primitives the other runners call).
- `ref/src/modules.ts` loads an entry and every `.rx` module it imports,
  sets each import's resolved key, orders them dependencies first, and
  reports cycles and missing modules. Scenarios declare modules in a
  `## Modules` section (fences beginning `-- module: ./x.rx`); a `file:`
  program finds its modules beside it on disk.
- `checkModules` checks each module in that order, against the signatures
  computed so far, and produces its signature. The failure check (R-f-5)
  and the provision check (RG-7b) are one pass over the static application
  tree: each step up from a reader records what it discharges — failures at
  a boundary or a catch, provisions at a `provide` — and an imported
  component's summary is one such step.
- A `.d.rx` found in place of an `.rx` import (MO-9) is parsed by
  `parseSignature` into `ModuleSet.signatures`, which `checkModules` starts
  from; such a module has no program and is not in `order`.
- The interpreter instantiates each dependency in a region of its own; the
  oracle declares it in a scope of its own inside the mounted root. The
  compiler emits `mN.mjs` per dependency — a factory over the app that
  `__rt.module` runs once — and `main.mjs` for the entry, which
  instantiates its dependencies at the start of its view.

## Decisions (all ruled; the last open ones 2026-10-26)

1. **Module state is a singleton per app** (MO-1b; ruled 2026-10-26), as module-level
   signals are in Solid.
2. **No import cycles** (MO-5; ruled 2026-10-26).
3. **`.rx` rows are the signature's** (ruled 2026-10-26): `pure` must agree and `fails` is
   refused on an `.rx` import (MO-4a).
4. **Contexts are declared** (MO-7, ruled 2026-10-23). The keyword
   `context`, and defaults allowed except on a `source` context, ruled
   2026-10-26 (07 #13). Ruled 2026-10-26 with the rest: an exported context's type is its contract, a
   module's own context infers its rows unless it writes them.
5. **The `.d.rx` notation** (ruled 2026-10-26): `catches(…)` on a prop is what the component
   discharges for it; `action catches(…)` is what an action reading it
   catches; `fails(…)` after a component is what escapes its root;
   `uses(…)` the provisions it needs.
6. **A `.d.rx` read in place, and the words it adds** (MO-9; taken by default 2026-10-26, veto
   here): an `.rx` import with no `.rx` file reads `x.d.rx`; the `.rx`
   wins when both exist (a stale `.d.rx` is not compared with it — noted:
   checking it against the computed signature, as an `.mli` is, would be a
   static check this could add). The added words are MO-9b's; `uses(…)`
   names keys by relative path (`./ui.rx#who`) where it named a bare file
   name, so that a key is exact across directories.
7. **Solid libraries are declared, not wrapped** (MO-10; taken by default
   2026-11-13, veto here). A JS `.d.rx` takes `instantiates` and `ref`, the
   words of a printed signature, and `ref T` in a return (new: `ref` in a
   type position, in JS declarations only — an `.rx` import never needs it,
   since a returned equation is its value). `instantiates` is inferred from
   `ref` and written only where neither side has one. Ryan, 2026-11-13: any
   accessor can hold (MO-10d), and the notation is `.rx`'s, with no
   `Accessor` type. A package ships its declaration beside the file its import
   resolves to, as a `.d.ts` beside its `.js` (an `"rx"` export condition was
   drafted and dropped, Ryan 2026-11-13: nothing needs it), else a local
   re-export declares it; a project-level folder of
   declarations keyed by package was the alternative, not taken.
   Built in `ref/` and the crate (S-module-4).
8. **Solid components and factories are declared, and components are values
   only to JS** (MO-11; taken by default 2026-11-13, veto here). Open for a
   maintainer:
   - (a) over a routing form (b): the design note above.
   - A JS component's fields are TypeScript types, with `catches(…)` as the
     only row word on a field. Its own failures default to none (CN-6b), not
     to `Error` as a JS fn's rejections do (MO-8a): `.rx` does not await a
     component's body.
   - A component is a value only on a `Component` prop of a JS component or
     inside a factory's argument literals; an `.rx` component cannot take
     one (it would need a form to apply a value).
   - A factory's component may be exported: MO-11j (proposed 2026-11-18)
     summarises it as a component whose view applies it, so its summary
     carries the escaping rows of the components it was given.
   - DV-24: a component value is checked as applied among the children of
     the application it reaches. MO-11i (proposed 2026-11-18) adds
     `nests(children in component)`, which credits a layout's boundaries and
     provisions to the routes nested in it.
   - The hooks' context: MO-12 (proposed 2026-11-18) adds `uses(…)` and
     `provides(…)` for JS contexts, so `useParams` outside the router is a
     compile error.
   - Typed params: MO-11g, MO-11h and MO-8d (proposed 2026-11-18) type a
     page's `props.params` from its route's path through `defineRoute`,
     with no type arguments in `.rx`. `useParams()` stays the router's
     `string | undefined`.
   - TSX importing an `.rx` module's components (#65): 11 CP-4d,
     `import { PersonCard } from "./pages.rx?rx-lib"`, typed by `rx-tsc`.
     The router under SSR is: the host gives the app its request (10 SV-4a),
     and `compiler/test/vite.mjs router-ssr` builds, serves and hydrates it.
9. **The ecosystem words, taken while prototyping** (2026-11-19; each is
   a proposal for a maintainer to rule on, recorded with why it was taken).
   The test applied to each: does it keep every check the language makes
   (no unchecked escape inside `.rx`, CN-5), and is what it lets in either
   checked statically, by TypeScript in the build (13 TY-1d), or by running
   (rx-verify)?
   - *`nests(…)`, `renders`, `renders(root, …)`, `renders(later)`* (MO-11i, l, n, o, p; one vocabulary, MO-11r)
     are kept. They describe the shape of a call's arguments and where its
     components end up, which no type says, and each replaces DV-24's
     blanket assumption with a narrower, checked one. Without them a
     library that takes components must be refused (`COMPONENT_AS_VALUE`,
     kept for every call without a word) or trusted; with them, a layout's
     boundaries reach its routes and a toaster's root gets nothing it was
     not given. No library name appears in them.
   - *Typed params in TypeScript, nested paths joined in the projection*
     (MO-11h, TY-1d) are kept. The router's own types already compute a
     path's params; restating them as rows would duplicate and drift. Since
     a production build type-checks, they are not optional. Joining a
     nested route's literal paths happens only in the projection, which is
     never run, and errs strict where a path is not a literal.
   - *`pending`/`fails(…)` on result fields, nested paths included* (MO-10f)
     are kept at field granularity. A store is read field by field, and
     only some fields wait or throw; whole-result rows would refuse its
     plain fields' reads. rx-verify reads every field under a provider and
     reports an undeclared hold or failure, which is how `isFetching`'s
     hold was found.
   - *A declared function type makes a callback* (MO-10g) is kept, with no
     word of its own: the declaration already says what the library will do
     with the argument, and `ref` already marks the parameters a library
     reads reactively (a computation, never a handler). So a value the
     library computes during the render must be declared `ref` (the program
     passes an expression, read as an accessor, MO-10a), never a function
     type; what is passed there is pure (SC-3). A wrong declaration is
     TY-6's and rx-verify's to catch, not the program's.
   - *`view (…) { … }` for render props* (MO-11k) is kept: it is markup,
     read as children, applied per call, with the parameters the library's
     own types give TypeScript.
   - *`ref={el => { … }}` as a handler* (07 §4) is kept, on an element.
     Solid runs a ref once, before mount, outside tracking; a write there
     lands as a handler's does, and a reader of the element reads the
     source. Native components can pass this ref along. A JS component
     must promise the same calling convention in its declaration (MO-10g).
   - *The request as a `createApp` option* (SV-4a) is kept: the server entry
     is the host's (an adapter, a framework), and the runtime is the one
     place every host already calls once per request.
   - *Probes beside the declaration* (`lib.probe.mjs`, rx-verify) are kept:
     they are a declaration's tests, written once by whoever writes the
     declaration, and shipped with it.
   - *A declared JS error class's identity is its declaration*
     (`people.d.rx#NotFound`, SV-5a), written by the compiler, and on the
     server the class is safe from construction: whoever serializes an
     instance first (a library's own cache) sends it as itself.
   - *`signal` parameters* (MO-10h) are kept over a general escape: a
     primitive that wraps a Solid signal gets one the compiler makes from a
     plain value, untracked, so `.rx` never holds a writable Solid signal
     and a reactive argument is refused as a snapshot would be (E-10).
   - *`renders(later)`, a prop's `renders`, `nests(… under …)` and `outlet`* (MO-11o,
     MO-11p) are kept for components held in values (TanStack Router's
     routes). Like `nests`, they say where a library renders what it is
     given, which no type says; a carried component no `renders` prop
     reaches is refused rather than trusted, and a route the words cannot
     place (no carried parent, a cycle) is checked as a sibling under the
     provider, the strict default.
   - *A JS host imports `.rx` components with `?rx-lib`* (11 CP-4d) is
     kept over `.rx` learning a framework's file-route conventions: the
     framework keeps its own (TypeScript) route files, the `.rx` module is
     checked as an entry is, and what the host passes in is typed by the
     module's projection (`rx-tsc`, the build). Module state is per request
     on the server, through Solid's request event, as in a program's own.
   - *Member components* (MO-11q) are kept, declared by their written
     name: a kit's parts are distinct components with distinct rows (each
     reads the root's context), which one object type could not say, and
     `rx-declare` settles those rows by running the parts.
   - *A library's draft* (MO-10i) is allowed, marked in the declaration,
     not in `.rx`: writing into what a library hands a callback is how its
     API writes (Solid 2's store setter), and marking it where the trust
     already sits keeps a `.rx` value from being changed behind its writes.
     Writing it uses `:=` on a path, as ST-3's own drafts do.
   - *One placement vocabulary* (MO-11r) replaces five words that answered
     one question (where does the library render what it is given?):
     `renders` says where (here, a root of its own, or later through a
     prop), `nests` says the tree (a children field, or a parent link),
     and `renders T` on a prop and `outlet` say where a JS component puts
     them. Each form is still a narrow, checked replacement for DV-24.
