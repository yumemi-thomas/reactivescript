# Native ReactiveScript packages

A package exposes the same names, action restrictions, and context identities as a local module.
The consumer needs the built package and its peers. The compiler reads the public signature
without compiling the library's source.

```rx
import { createForm } from "@acme/forms"
import { count } from "@acme/forms/core"
import { Dialog } from "@acme/ui"
import { createQuery } from "@acme/query"
```

See [the example application](../examples/packages/main.rx) and its
[forms](../examples/packages/forms), [UI](../examples/packages/ui), and
[query](../examples/packages/query) packages.

## Build a library

Use named exports in `src/index.rx`. Each additional public subpath has its own
entry under `src/`. Entries can forward names from private modules.

```rx
export fn createForm<T>(initial: T) {
  source value: T := initial
  action change(next: T) { value := next }
  { value, change }
}
```

Use the following layout for `package.json`. Keep the conditions in this order.
The builder checks each public entry against its matching output paths.

```json
{
  "name": "@acme/forms",
  "version": "1.0.0",
  "type": "module",
  "files": ["dist"],
  "exports": {
    ".": {
      "reactivescript": "./dist/index.d.rx",
      "types": "./dist/index.d.ts",
      "browser": "./dist/browser/index.js",
      "node": "./dist/server/index.js",
      "default": "./dist/browser/index.js"
    }
  }
}
```

For `@acme/forms/core`, add an entry named `./core` and use `core` in place of
`index` in all five paths. The [forms manifest](../examples/packages/forms/package.json)
shows both entries. Keep local ReactiveScript modules under `src/`. Declare external
imports in `dependencies` or `peerDependencies`, including packages referenced only
by inferred types in the generated declarations. A component library should list
`@solidjs/web` as a peer so its components share the app's renderer.

### Local JavaScript adapters

Keep platform access in a small module under `src/`. For example, a
primitive can import `{ listen }` from `"./host/events.js"`. Put the
behavioral declaration in `host/events.d.rx` and its TypeScript interface
in `host/events.d.ts`. This lets the checker distinguish an operation
that registers a listener from one that reads a value.

Use explicit `.js` or `.mjs` extensions for relative imports. The builder
copies reachable adapters and their statically named dependencies to
both runtime directories and includes local TypeScript declarations in
`dist/`. A type-only import needs no runtime file. Keep the files inside
`src/` without symlinks. Declare dependencies of the adapters in the
manifest too. The builder does not execute adapters or discover filenames
computed at run time.

An adapter can also be public. Apps then import it by its own subpath, and
the checker reads its declaration there as it does for the package's
modules. Use this for a factory that carries the app's components, or a
provider that renders them (TanStack Router's port publishes `./api`). Give
the entry the four runtime rows without `reactivescript`, and keep
`src/api.js`, `src/api.d.rx` and `src/api.d.ts` together:

```json
"./api": {
  "types": "./dist/api.d.ts",
  "browser": "./dist/browser/api.js",
  "node": "./dist/server/api.js",
  "default": "./dist/browser/api.js"
}
```

The builder copies the adapter to both runtime directories and writes one
`dist/api.d.rx` beside `dist/api.d.ts`. That is the file the package's own
signatures name, so a context it declares is the same context for the
package and its apps (spec/09 MO-6d, MO-10c).

### Run the build

Run the following commands from the package directory with Node.js, `tsrs@7.1.0`,
and the Solid peers available in the workspace.

```sh
rxc build --lib
npm pack
```

With the npm compiler package installed, `npx rx-build` runs the same build.
Both commands also take a package directory. Build workspace dependencies first
and rebuild them after a public interface change. A linked package uses the same
manifest as an installed tarball.

For packages with eight or more public entries, both builders compile up to
four entries concurrently by default, limited by available CPU parallelism.
Set `RX_BUILD_JOBS=1` for a serial build or choose another positive integer
to control concurrency. Each job compiles both targets. The builder checks
results in manifest order and only writes files after all checks pass.

The builder records generated files and their hashes in `dist/.rx-build.json`.
It removes obsolete files only when they still match that record. Move any
modified obsolete files you want to keep outside `dist` before rebuilding.
The first build without a record leaves existing unrelated and legacy files
in place. Check the pack list when upgrading an existing build directory.

Set `RX_BUILD_TIMINGS=1` to print a JSON timing record to standard error
on a successful build. It reports milliseconds spent compiling entries,
emitting declarations, validating the generated types and writing files.

The build checks both targets, runs TypeScript on the projections and checks
the resulting `.d.ts` files as a consumer would see them. It does this in
memory, so stale files in `dist` cannot hide a missing type. A missing export,
an empty entry, an undeclared dependency or a type error fails the build
before any output is written. If an inferred public type expands to an
unresolvable private alias, export that alias or annotate the result.
Type-only modules contribute declarations without running any code.

Type errors in an RX helper point into its `.rx` source. For example, a
declared `string` result with `return amount + 1` points at the expression
to fix. If the error comes from a generated declaration during the consumer
check, check the public type on the corresponding export.

Both targets share one `.d.rx` file per module. The builder compares the
browser and server signatures before writing output. If a dependency
exposes a read on one platform and an action on the other, forwarding that
name would give consumers the wrong contract. Give the two implementations
the same public contract or expose separate entry points.

### Contract words on a library's parameters

A library's `fn` can say what a `.d.rx` row says about its callbacks, on a parameter's type or on a field of a
record parameter (also inside an intersection): `key` on what identifies cached work, `keyed` on the work cached
under it, `handler` on a callback the library calls only from an action, `tracked` on one it calls while computing.

```rx
export fn useIt<T>(ref options: Extra<T> & { queryKey: key readonly unknown[]; queryFn: keyed tracked () => Promise<T> }) { … }
export fn useSave(ref options: { save: (v: number) => Promise<string>; onDone?: handler (s: string) => void }) { … }
```

The words stay in the generated `.d.rx` and are left out of the `.d.ts`. `key`/`keyed` hold as written: each caller's
work must read nothing its key does not (`KEY_MISSES_INPUT`), and `keyed` without a `key` is `KEYED_WITHOUT_KEY`.
`handler` lets a caller's closure write, so the compiler checks the claim against the body: if the body calls that
callback while computing (directly, through a helper, or by passing it to a host that runs it), the word is
`HANDLER_NOT_PROVEN` and callers are checked as without it, also when they import the package. Handing the callback,
while computing, to a JS host position whose type shows no callback (`any`, `unknown`, a bare type parameter, `object`)
is refused the same way, as the host may call it then: hand it from an action, or give that position a callback type in
the host's `.d.rx`, marked `handler` where the host calls it later. A word anywhere else (inside a nested record, on a
function type's parameter, in a type argument or a union member) is `CONTRACT_WORD_UNREAD`: it would be stripped and
mean nothing, so move it to the parameter or top-level field it describes.

## What ships

- `.d.rx` records the reactive interface, including ownership, actions, ref
  parameters, context requirements and the origins of re-exported names.
- `.d.ts` describes the named interface seen by ReactiveScript's TypeScript
  projection. Keep the generated helper declarations in `dist/` too. With the
  `rx-projection` row (below), `types` names `.abi.d.ts`, JavaScript's view.
- The browser and server JavaScript files each default-export a module factory.
  The compiler passes in the current app's runtime. A JavaScript host must use
  that factory ABI. Direct named JavaScript imports of the projected names are
  unsupported. Through it, an instantiating function answers an accessor of its
  result, and a `ref` parameter takes a getter or a plain value (or nothing,
  when optional), as Solid libraries' `MaybeGetter` does (E-9b). Each module's
  `.d.ts` declares that default export too (below).

### From JavaScript

`import make from "pkg"` is typed: the `.d.ts` that carries the named projection also declares the default export,
`(rt) => members`, generated from the `.d.rx` rows. Call it with an app (`make(createApp(…))`), or hand it to the
runtime's `functions(make)` and `components(make)`, which take the same members.

| Export | Member |
|---|---|
| `source`, equation, a JS value it re-exports | `() => T`, an accessor of the projected type |
| instantiating `fn` | its projected overloads and generics, each `ref` parameter `T` taken as `(() => T) \| T`, the call answering `() => R` |
| plain `fn`, `action`, `server fn`, component, error class | as projected (an action answers a promise) |
| `context` | an opaque handle: provide and read it from `.rx` code |
| type | none |

A block with [intermediate calculations](language.md#calculations) returns its result directly,
including a record calculated from arguments. JavaScript callers call it again for new inputs.
A block that publishes a local equation by name returns an accessor. A setup function that
publishes a record gives JavaScript one object with live getters. A change of kind changes
the package interface. Rebuild dependents as well as the package.

A name re-exported from another of the package's modules is that module's member. Limits: a `ref` parameter whose
value is a function takes only its getter (E-9b reads a function as the getter). An instantiating function that the
`.d.ts` does not declare as a local function (a re-export from another package, say) gets one signature with its
generics erased. The factory takes `rt: unknown`, so the type does not say which app to pass. In a package with the
layout above, the named exports in the same `.d.ts` stay the projection's view: TypeScript accepts
`import { f } from "pkg"`, which still fails at run time. Split the two views to refuse it (next section).

### Keeping named exports out of JavaScript

The compiled JavaScript has no named exports, only the module factory. To make TypeScript say so, give each native
row an `rx-projection` condition before `types`, naming the projection, and point `types` at `.abi.d.ts`:

```json
".": {
  "reactivescript": "./dist/index.d.rx",
  "rx-projection": "./dist/index.d.ts",
  "types": "./dist/index.abi.d.ts",
  "browser": "./dist/browser/index.js",
  "node": "./dist/server/index.js",
  "default": "./dist/browser/index.js"
}
```

Both builders list the public names explicitly in `dist/index.abi.d.ts`. For a module exporting `Item` and `f`, JavaScript consumers see the following declarations.

```ts
export type { Item, f } from "./index.js";
export { default } from "./index.js";
```

`import make from "pkg"` is typed as above, and exported types (`import type { Item }`, `typeof f`) still work.
A named value no longer type-checks: using `f` from `import { f } from "pkg"` as a value is TS1362, and with
`verbatimModuleSyntax` the import itself is TS1485. The projection `dist/index.d.ts` is unchanged. The editor and
`rx-tsc` add `rx-projection` to TypeScript's `customConditions` (bundler, node16 and nodenext resolution), so `.rx`
importers, barrels, subpaths, overloads and inferred types read it as before. So does the build, which checks the
published types both ways: with the condition, as RX importers read them, and without it, as JavaScript's TypeScript
does. A package built over a split dependency reads that dependency's projection.

This layout is opt-in because it needs current tooling on the consumer's side. An older editor or `rx-tsc` reads `types`,
so every named import from the package fails with TS1362. Nothing passes silently, but upgrade the RX tools before
publishing a split package. A plain `tsc` run over `.rx` projections needs `"customConditions": ["rx-projection"]` in its
tsconfig. A `.ts` file (or a `.js` file, under `checkJs`) beside the `.rx` files runs against the package's JavaScript,
so it needs the same declarations that plain TypeScript reads.

- `rx-tsc` compares the diagnostics for both views of each host file, including files reached through
  barrels and files imported by an `.rx` module. For example, `export * from "pkg"` in a host barrel
  does not create a JavaScript binding for `f`. Reading `f` through the barrel is an error.
  Checked JavaScript must also remove unused imports of named values. The JavaScript loader
  checks those bindings before executing any module code, even if the imported value is never read.
- The RX language server resolves host imports against the JavaScript declarations and RX imports
  against the projection. VS Code's own TypeScript server uses the JavaScript declarations by
  default. Setting `rx-projection` globally in a host project can hide invalid imports from that server.

Check JavaScript-only consumers with plain `tsc`. Unsplit rows build and read exactly as before.
- Each JavaScript file has a source map with its original source embedded.
  Scoped styles have adjacent CSS files imported by the browser build.
  The tarball can omit `src/`, though the maps still contain its text.

## Resolution and identity

A native package opts in with the `reactivescript` condition. Inside a package
with an export map, an import using its own name resolves through that map,
even if another copy is installed below it. Use relative imports between
source files when building the package so they always use the current source.

For other packages the resolver searches for the nearest installation.
An exact subpath takes priority over a wildcard. An explicit `null` for the
active platform blocks the export, even when a later `default` or a project
JS declaration exists. If the export is blocked or its target file is
missing, the editor reports the missing module and skips JS declaration
generation. A conditional signature can use `browser` and `node` targets. The editor and checker default to the browser.
Use `rxc check --target ssr main.rx` to check against the server conditions.
The JS bundler must select the matching target.

A dependency's physical installation determines its identity. A symlink and
its target share the same context. Two installed copies have separate contexts,
even when both export the same name. A forwarded context travels through the
dependency chain of the package that exported it. Use a peer dependency when
the app and a library must provide and consume the same context.

Keep `solid-js`, `@solidjs/web` and `@solidjs/signals` shared by the app, runtime
and linked libraries. Two copies can render an apparently correct first screen
whose controls never update. The Solid Vite plugin resolves these peers from
the app root when installed there. With a custom bundler, check the resolved
module paths as well as the versions. Test a click that changes visible text.

The same installation rule matters for error handling. Import the error
class declared by the API that failed. You can rename or re-export it.
An unrelated class with the same name cannot catch that failure. If a
dependency update splits one shared installation or merges two that were
separate, rebuild affected packages from the leaves up.

A missing or duplicate `rx-link` in a compiled signature means the compiler
cannot identify a dependency reliably. Rebuild that package against its
installed dependencies. If a linked dependency is missing, check its
installation and the export map for the active platform.

Each factory runs once per app. Two imports of the same state share updates
inside that app. Another mount or server request gets its own state.

## Try the workspace example

With the release \`rxc\` on your path, run these commands from the repository root.

\`\`\`sh
cd examples/packages
npm ci
npm run build
npm run check
\`\`\`

This creates local npm workspace links and builds forms, UI and query in dependency order.
The check script checks the same entry against the browser and server targets.

## Run the acceptance test

After building the release CLI, compiler Node addon, and runtime, install the
reference and language-server dependencies and Chromium as in the repository
test setup. Run `npm --prefix compiler run test:packages` from the repository root.
The test builds the three workspace packages, runs npm pack on each, installs
the tarballs offline in a fresh app, and exercises checking, server rendering,
hydration and independent mounts.

## Rebuilding installed packages

Upgrade the compiler and the editor's checker together. Run `rxc build --lib`
on dependencies first, then on packages that re-export them and finally
on their consumers that are libraries. Ship the complete generated `dist`
directory. A v11 library can omit effects of callbacks stored in recursive
sources, a v12 library can omit that it calls a list method of what it
is given, and a v14 library can omit that a component does so with a prop, and a v15 library
can omit that an action computes a source from its own value. Editing the version line cannot recover those effects. The runtime
ABI is 6.
Each entry has a version 16 signature (`rx-signature=16`) and a sibling
`.rx.json` contract. Older versions give `STALE_PACKAGE` until rebuilt. A printed
signature you copied beside your own files (`./lib.d.rx`) is no package: an older one gives the same message as `PARSE`. The builder stamps the selected target and SHA-256
of the generated `.d.rx` into its JS entry. The loader checks this stamp,
the runtime ABI, the selected target's listed files and the signature of
native dependencies, including dependencies behind re-exports. It
resolves those edges from the installed package. For each dependency the
contract keeps one digest per export the package uses, over that export's
own signature lines and the TypeScript declarations that describe it in the
`.d.ts` beside the signature: a used type's body, a used component's props,
and what those name in turn. A required field added to a type the package
passes, or a required prop added to a component it re-exports, makes it
stale; a new export, a change to an unused type, a private body or a
comment does not. The contract also keeps, for each JavaScript package the
package imports with an installed declaration (a `.d.rx` the package ships
beside its JS, a shared `@rx-types` one, or a generated draft), one digest
per declared name it imports, over that name's row and the rows it names.
The JavaScript itself stays trusted; what is checked is that the
declaration still says what the package was checked against. A callback
that is no longer `handler` (called outside any computation), a function
that is no longer `pure`, a changed type the row names, or a declaration
that disappears makes the package stale; a comment, a new or unused row, or
a change to the JS alone does not. The declaration is looked up the way the package's own modules
would look it up in the installation, so an `rx-types/` folder above
`node_modules` that declares the same package is the one compared. A
generated draft that the installing app has not drafted yet is not
compared. Your own
`rx-types/` files and declarations beside your package's own JS ship as
your package's words and are not listed. Contracts written before this (no
`"rows": 3` in `.rx.json`) are stale too: rebuild them. A dependency that adds exports, changes ones the
package does not use, or only edits comments still loads. A used export
whose contract changed, or that is gone, is `STALE_PACKAGE`, and the
message names it.

A private helper patch can keep the existing stamp and contract when the
interface and dependency assumptions still hold. The loader does not check
JS bytes for freshness. A stale or missing stamp, changed signature,
incompatible target or changed dependency contract yields `STALE_PACKAGE`.
Run `rxc build --lib` on the changed package, then rebuild dependents
including barrels in dependency order. Rebuild older and unversioned
native packages from source. Handwritten JS declarations need no version header.

## Reviewing JavaScript dependencies

`rx-audit --strict main.rx` and `rx-tsc --rx-strict` report `UNVERIFIED_ROW`
for an undeclared `import pure`, including in local dependencies. Supply a
declaration and evidence for the obligations, or remove the purity claim.
A probe can contradict purity but running a function twice cannot prove it.

For native packages, inspect `rx-audit --json main.rx`. Its `packageTrust`
lists the JS boundaries that travel with the installed entries. Review the
actual JS, including local patches, then list the packages you accept in
the consuming app's `package.json`. For example, an app using a barrel that
re-exports an adapter can accept the adapter with this manifest field.

```json
{ "reactivescript": { "trust": ["@example/adapter"] } }
```

This accepts the package's JS boundary across its entries and installed
versions. Revisit that decision on upgrades. A barrel's name covers only
its own JS. Transitive packages with JS each need their own entry.
The audit shows which decisions were accepted. Local declarations and
undeclared imports, other packages, type checks and stale contracts still
receive their usual checks. A local `trusted` claim remains visible to
strict audit. The loader relies on the publisher's stamps, file lists,
declarations and dependency metadata. It cannot authenticate a package,
discover omitted imports or verify what patched JS does.

Each generated module checks the runtime ABI on entry. Install matching
compiler and runtime versions and rebuild applications and libraries together.

If your package takes a callback that may reject, the signature says
whether you handle it. `action run(task) { try { await task() } catch (e)
{ … } }` is printed with `accepts(["0"])`, and an app may then pass it a
function that declares `rejects(…)`. A field of a record argument has its
own path: `action run(o) { try { await o.run() } catch (e) { … } }` is
`accepts(["0.run"])`, and `run({ run: save, label: "Save" })` is fine. A
component's prop is the other way round: the signature lists what the
component `drops`, a row's field included
(`drops(["actions.*.run"])`).

## Declaring cleanup

Annotate the returned release on an IO function or method.

```d.rx
export fn subscribe(run: handler () => void): cleanup () => void
export fn startClock(): cleanup VoidFunction instantiates
export type Bus = { on(run: handler () => void): cleanup () => void }
```

`instantiates` independently requires a setup binding such as
`stop = startClock()`. The instance releases it on disposal. A factory
returning its release passes it on to the caller. In an effect apply,
`subscribe(run)` registers immediately. Multiple acquisitions unwind in
reverse order before the next changed input, on failure or on disposal.
You can keep and call the release early or add work in a returned cleanup.
The wrapper calls the underlying release once. A host that also registers
the same resource must itself tolerate duplicate release.

Handlers and actions manage their own lifetime. Keep the handle in a source
for a later stop button or use `let stop = subscribe(run)` and call `stop()`
in `finally`, even across an `await`. Discarding the result or binding it
only to unused locals gives `DISPOSER_DROPPED`. This check also applies
to recognized unannotated IO functions and methods returning a void
function. The runtime never automatically invokes an unannotated callback
merely because of its type. Dynamic method lookup or an opaque wrapper can
hide the contract. Using a handle is no guarantee it will eventually run.

A host managing an individual registration can call
`onEffectCleanup(release)` from `@reactivescript/runtime` synchronously.
A true result transfers teardown to the current effect application. It runs
on input replacement, failed setup or disposal. Outside apply the result is
false and the host must provide its own lifetime. Keep aggregate observers
and registrations that must survive a rerun under their longer-lived owner.
