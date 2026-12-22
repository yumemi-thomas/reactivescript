# compiler — ReactiveScript's crate

The production compiler (spec/11 CP-1a): a Rust crate, `reactivescript`, with
the command line `rxc`. It has parse (07), modules (09), check (02–06, 08),
signatures (MO-9) and the resolved model between check and lower (CP-6),
ported from `ref/src/`, and the lowering, ported from `ref/compile/`: each
module is built as an `oxc_ast::Program` and handed to Solid's
`solidjs-compiler` (`compile_program`, CP-1c; styles through `compile_style`,
CP-1d). Both give the same answers as the reference.

| module | port of | |
| --- | --- | --- |
| `text.rs`, `ast.rs` | `ast.ts` | text cuts that know strings and brackets; the AST, which serialises as the reference's does |
| `visit.rs` | | what each node of the tree holds, in order, with the names it binds: every walk goes through it |
| `ty.rs` | `ref/typewords.ts` | a written type as a tree with spans: where an effect word is one, and what TypeScript is given |
| `scan.rs`, `parse.rs`, `declare.rs` | `ref/src/parse.ts` | the reader of characters; a module; a `.d.rx` and a signature's rows |
| `modules.rs` | `modules.ts` | the module graph, MO-5 cycles, MO-6 missing modules, MO-8/MO-9 declaration files |
| `reads.rs`, `infer.rs`, `taken.rs`, `uses.rs`, `kept.rs`, `promise.rs`, `content.rs` | `check.ts`, `infer.ts`, `taken.ts`, `uses.ts`, `kept.ts`, `content.ts` | questions about one expression or function: what it reads, what it infers, where a read value goes, HTML nesting (SV-7d) |
| `value.rs`, `paths.rs`, `contract.rs` | `value.ts`, `check.ts` | what a value is (spec/14); a declared callback's and result's contract |
| `check.rs`, `check/` | `check.ts` | every diagnostic, with the reference's messages; one file a subject |
| `signature.rs` | `signature.ts` | a module's signature, printed and read back as `.d.rx`: one reader over the text, then one for the rows |
| `model.rs` | `model.ts` | CP-6: regions, symbols, computations with their reads, writes and calls |
| `emit.rs`, `awaits.rs` | `ref/compile/emit.ts`, `awaits.ts` | the lowering: `__rt` calls around JSX views, and each target through Solid |
| `js.rs`, `oxc.rs` | | the lowered module as a tree, then as an Oxc program (spans: spec/11 CP-1c) |
| `spans.rs` | | what the AST's spans promise (spec/11 CP-8b), and a diagnostic's range (CP-8d) |
| `project.rs`, `prelude.ts` | `ref/types/project.ts` | the TSX projection TypeScript checks (spec/13 TY-1), with mappings onto `.rx` (CP-8c) |

**Layers.** `lib.rs` lists the modules in the order of their layers, and a module uses only those listed above it:
syntax and types, the questions about one expression, signatures and modules, the model and the checker, then the
projection and the lowering, which do not use each other, then the interfaces (`editor`, `serve`, `app`, `node`,
`wasm`). `tests/layers.rs` reads the sources as Rust tokens and refuses an upward use, however the import is written, and a
rule that reads the tree as JSON.

**State of the checker.** `check/` is one layer of three kinds of files.

- What the rules stand on: `scope.rs` (symbols, scopes, regions), `walk.rs` (what the walk writes down), `closures.rs`,
  `report.rs` (diagnostics) and `tree.rs` (failures and contexts over the application tree). They do not know `Checker`,
  and are asked with what they need.
- Rules that keep something keep it themselves: `calls`, `confine`, `imports`, `mutations`, `peeks`, `runs`, `stands`,
  `stores` and `template` each declare a struct with private fields. Another file uses its methods and cannot reach the
  fields. `names[s]` and `regions[r]` only read; a change is `edit(..)`.
- The other files are methods of `Checker`, which holds one of each of the above, the model it builds and a few facts that
  belong to no single rule. Type inference (`types.rs`) is one of them, and reads most parts.

A new fact goes into the part whose rule writes it, as a method. A question that needs one part only is a method of that
part, not of `Checker`.

[Building a native package](../guide/packages.md) covers the export map, the `rx-build` npm command and the three-package acceptance test.

The Solid pin (`solidjs-compiler` in `Cargo.toml`) must be the commit in
`ref/SOLID_NEXT`.

```sh
cargo build --release
target/release/rxc build --lib path/to/package     # native npm library, uses Node and workspace TypeScript
target/release/rxc check ../examples/todo.rx     # diagnostics
target/release/rxc check --json ../examples/todo.rx   # … with ranges, for an editor or an agent (CP-8d)
target/release/rxc project ../examples/todo.rx   # the TSX projection, with mappings onto .rx (CP-8c)
target/release/rxc model ../examples/todo.rx     # the resolved model, as JSON
target/release/rxc serve                         # a language server's requests, a JSON line each (CP-8e)
cargo build --lib --release --target wasm32-unknown-unknown   # … the same requests as WebAssembly (src/wasm.rs), what the server loads
target/release/rxc compile ../examples/todo.rx --out out   # modules (dom; --target ssr|universal), source maps onto .rx, style.css
target/release/rxc app ../examples/todo.rx       # the same as JSON, imports by .rx path: what the Vite front end gets
target/release/rxc check --spa ../examples/todo.rx   # a client-only build: a first load nothing holds is an error (08 CN-3d); also compile, app
target/release/rxc check --whole-program ../examples/todo.rx   # the modules loaded are the whole program: a kept peek of a prop or provision is decided by every application and provision (E-5a)
npm --prefix ../ref run crate                    # CP-5: the crate against ref/ on every program
npm --prefix ../ref run crate -- --project       # … and the TSX projection, text for text, every mapping checked
RX_CRATE=1 npm --prefix ../ref run types         # the types scenarios, on the crate's projection
npm --prefix ../ref run crate -- --lower         # … and the lowered JavaScript, for every target, and its source maps
RX_CRATE=1 npm --prefix ../ref run compiled      # the scenarios, run on the crate's output
RX_CRATE=1 npm --prefix ../ref run ssr           # … served and hydrated from the crate's output
```

## The npm package: `@reactivescript/compiler`

The crate's Node-API build (`--features node`, `src/node.rs`) is the npm
package `@reactivescript/compiler`, with one binary per platform
(`@reactivescript/compiler-<platform>`, in `npm/`) as `@solidjs/compiler`
ships, plus `@reactivescript/compiler-wasm32-wasi`, the same build for
`wasm32-wasip1-threads`, which loads wherever no binary fits (WebContainers
such as StackBlitz, musl, Windows on ARM). Build it with
`RUSTC="$(rustup which rustc)" npx napi build --platform --release --strip
--features node --target wasm32-wasip1-threads -- --lib`, and test it with
`NAPI_RS_FORCE_WASI=1 npm test`. `build.rs` sets up emnapi for it as
`@solidjs/compiler`'s does, and the napi crates are held at the versions that
setup works with. Its `/vite` export (`vite.mjs`) is ReactiveScript's front end for
Solid's Vite plugin, which loads it on its own: an app installs the package
and keeps `solid()` as it is (spec/11 CP-7, decision 7).

```sh
npm ci && npm run build      # compiler.<platform>.node and its loader, index.js
npm test                     # the binding compiles a program for every target
SOLID_VITE_PLUGIN=../../solid-vite-plugin node test/vite.mjs   # every example app, built by Vite and run in Chromium
```

`test/vite.mjs` needs a built checkout of solid-vite-plugin with built-in
`.rx` (solidjs/solid-vite-plugin#471, released in 3.0.0-next.57). The npm release works: with
`@solidjs/vite-plugin@3.0.1` installed somewhere, point `SOLID_VITE_PLUGIN` at its package directory.

Two tests need what npm's 3.0.1 does not have yet, front ends given Vite's resolver (`context.resolve`) and called
at each build's start (`Frontend.buildStart`): the `frontend-resolve` branch of
`github.com/yumemi-thomas/solid-vite-plugin`, built (`pnpm install && npx rolldown -c`).

```sh
SOLID_VITE_PLUGIN=<that checkout> node test/vite-hosts.mjs   # whole-program hosts: an alias only Vite knows, a host beyond the root (hostRoots)
SOLID_VITE_PLUGIN=<that checkout> node test/vite-watch.mjs   # vite build --watch: a .ts-only edit is type-checked, a created .d.rx is read
```

What happens to a `.rx` module in Vite:

- **Entries find themselves.** JavaScript imports only a program's entry,
  whose default export mounts the app; a dependency is a factory over the
  app (09 MO-1b) that only `.rx` imports. So an `.rx` module imported
  plainly is an entry. The program is checked and compiled whole from it
  (CP-2), once per target and again after a change to one of its files.
  Dependencies are imported as `./x.rx?rx-dep` and served from the build of
  a program that contains them; a module two programs share is one module
  (CP-4b `module`). A failed check fails the transform with the checker's
  diagnostics.
- **Already through Solid's compiler** for the environment's `generate`,
  with its map onto `.rx` (by line, CP-1c) and, on the entry, the program's
  stylesheet. Solid's plugin then runs its lazy, refresh and
  server-function passes (12 SF-7a) and links the stylesheet as a CSS module
  (CSS-4).

The app mounts a program with `createApp` from `@reactivescript/runtime`
(`../runtime`, CP-4a), as the examples do.

- **Rebuilds are checked.** Under `vite build --watch`, the type-check (13
  TY-1d) runs again when an entry is compiled after a change, and, where
  Solid's plugin calls front ends at each build's start, when only a `.ts`
  module changed. A `.d.rx` created where the program looked for one is
  read at the program's next compile; nothing watches a path that has no
  file, so creating it starts no rebuild by itself.
- **Whole program (opt-in).** `rx({ wholeProgram: true })` counts the JS
  under the Vite root that imports a module with `?rx-lib` as its hosts
  (02 E-5a); `hostRoots: ["../site"]` names folders or files beyond the
  root that hold more.

Not yet: hot updates of `.rx` modules are untested; server rendering in Vite
needs a request-scoped app for server functions to run in.

### Releasing

A release is a version bump merged to `main`: `npm version <patch|minor>
--no-git-tag-version` here, whose `version` script brings `npm/*` along. The
`optionalDependencies` on the platform packages are written by the publish
job, never committed: committed, they would put the platform packages in the
lock once they are on npm, and the next version bump would leave the lock out
of sync until the new ones were published. The `compiler` workflow builds and tests
every platform on every change; on `main`, once the repository variable
`RELEASES` is `on`, it publishes a version npm does not have, platform
packages first, by trusted publishing from the `release` environment, and
tags it `compiler-v<version>`.

`@reactivescript/runtime` (`../runtime`) is released the same way by the
`runtime` workflow, tagged `runtime-v<version>`.

Once, by hand: npm sets up trusted publishing only on a package that
exists, so each of the eight packages needs a placeholder first,

```sh
npm login
for p in runtime compiler compiler-darwin-x64 compiler-darwin-arm64 compiler-linux-x64-gnu compiler-linux-arm64-gnu compiler-win32-x64-msvc compiler-wasm32-wasi; do
  npx setup-npm-trusted-publish "@reactivescript/$p"
done
```

then, on each package's **Settings › Trusted publishing**, GitHub Actions:
owner `solidjs`, repository `reactivescript`, workflow `compiler.yml`
(`runtime.yml` for the runtime), environment `release`.

`ref/` stays the specification: a change of behaviour lands there first (with
its scenario), then here, and `ref/crate.ts` keeps the two equal.
