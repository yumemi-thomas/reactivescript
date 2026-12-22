# @rx-ports/formisch

A ReactiveScript port of the Solid 2 adapter of **@formisch/solid 1.3.0** (published as `@formisch/solid/v2`), for
Solid 2.0.6. The framework-independent core (`packages/core`, with its `solid-2` framework files) and the methods
(`packages/methods`) are upstream's own code, bundled from the pinned source; the adapter
(`frameworks/solid-2/src`: `createForm`, `useField`, `useFieldArray`, `Form`, `Field`, `FieldArray`) is written in
RX. It does not import or wrap @formisch/solid. It is not published (private package); install it from this
directory.

| | |
|---|---|
| Upstream | https://github.com/open-circle/formisch/tree/b294051f719ed8e31b42e267f53e2c40583e1dd3/frameworks/solid-2 (npm's `gitHead` of @formisch/solid 1.3.0) |
| Archive | `codeload.github.com/open-circle/formisch/tar.gz/b294051f…` SHA-256 `4bf6a8514786f98fad5f427d619fc8cf59b80bde9b0372dd716a6c925cbc3c34` (checked by `pin.mjs`) |
| Published package | `@formisch/solid-1.3.0.tgz` SHA-256 `3a5e9bf380a26dae3d2ca5e872b96e38abd474172ad186dbf1fcfa34c1562d19`: its `dist/v2` declarations of the core and methods are the types of the kept JS, and its export list is the surface compared |
| License | MIT, Copyright (c) Fabian Hiller: [LICENSE.md](LICENSE.md) |
| Solid | `solid-js` / `@solidjs/web` 2.0.6 through `ports/node_modules` (links into `ref/`), never installed here. The pin's lockfile has 2.0.0-rc.18; both test trees run on 2.0.6 |
| Valibot | 1.4.2 (the pin's lockfile), a peer dependency |

## Commands

```sh
cd ports/formisch
npm install --legacy-peer-deps   # test tooling only; Solid comes from ports/node_modules
npm run build                    # node build.mjs: bundle the core and methods, write declarations, build-lib -> dist/
npm test                         # all of the below, in order
```

| Script | What it runs |
|---|---|
| `npm run test:upstream` (`node upstream.mjs [file-filter…]`) | The pinned adapter tests (Vitest, client and server projects) against the original and the port; type pass over the tests and `*.test-d.ts`; export surface. `ONLY=original\|rx`, `SKIP_BUILD=1`, `TYPES=0` |
| `npm run test:native` (`node test/native.mjs`) | `rx-tsc`, then a compiled RX consumer (`test/app.rx`) through streamed SSR, client mount and hydration in Chromium |
| `npm run test:gaps` (`node test/gaps.mjs`) | What the checker says when the API is misused, and controls |
| `npm run test:props` | A captured `field.props` across a path change, against both trees (`test/props/props.test.mjs`): the same object, its `name` and handlers following the new field |

## Verified results (2026-12-14, this checkout)

- **Upstream tests:** 39 of 39 pass in both trees; all 39 outcomes match (client: unwrap, createForm, useField,
  useFieldArray, Form, Field, FieldArray; server: `index.ssr.test.tsx`).
- **Types:** `tsc --noEmit` over the staged trees (sources, tests, `*.test-d.ts`): 0 diagnostics in both
  (`test/types-expected.json`). In the rx tree the types come from the built `dist/index.d.ts` through
  `test/adapter.d.mts`, whose `Same` checks fail if its re-stated hook signatures drift from the port's.
- **Surface:** all 93 exports of the published `./v2` entry, with the same value/type kinds, and nothing else.
- **Split types (G9, opt-in):** the `.` row names `dist/index.d.ts` under `rx-projection` and points `types` at
  `dist/index.abi.d.ts` (the module factory, every name type-only): plain TypeScript refuses a named value import that
  has no run-time binding, RX tools read the projection (`test/split.mjs`).
- **Native consumer** (`test/app.rx`, in Chromium, client mount and SSR + hydration with the server's nodes kept):
  validation on blur, then on input; a field array grown and shrunk; submit with an invalid row focuses that row's
  element (registered by the RX `ref` handler); a save held by the test, `isSubmitting` while it waits; a rejected
  save shown as the form's error (the submit action declares `rejects(Error)`, upstream's `handleSubmit` awaits it and
  writes `form.errors`); `reset`; disposal.
- **Negative variants** (`test/gaps.mjs`): a writing method in an equation (`IO_IN_REACTIVE`), a field's `onInput`
  called while computing (`ACTION_CALLED_IN_OWNED_SCOPE`), a handler writing a form flag (`WRITE_TO_NON_SOURCE`),
  `useField` in a view expression or a `map` callback (`INSTANTIATION_NOT_BOUND`), a kept `peek` of `form.isValid`
  (`SNAPSHOT_KEPT`), a submit handler letting a failure out undeclared (`UNCAUGHT_ACTION_FAILURE`); controls
  compile.

## Layout: what is RX and what is JavaScript

| File | What it is |
|---|---|
| `src/index.rx` | The adapter, in RX: `createForm.ts`, `useField.ts`, `useFieldArray.ts`, `Form.tsx`, `Field.tsx`, `FieldArray.tsx`, and the re-exports of `index.tsx` |
| `src/internals.js` | Upstream's `packages/core` (its `*.solid-2.ts` framework files), bundled by `build.mjs` with esbuild. Generated |
| `src/methods.js` | Upstream's `packages/methods`, bundled the same way, importing `./internals.js`. Generated |
| `src/internals.d.ts`, `src/methods.d.ts` | The published package's own declarations of those (`dist/v2`), extracted by `build.mjs`. Generated |
| `src/types.d.ts` | The adapter's types as upstream writes them (`types/*.ts`, the props and config interfaces), plus the core's and methods' re-exported types. Generated |
| `src/internals.d.rx`, `src/methods.d.rx` | What the core and the methods do, for the checker: reads are `pure`, writes are io, `createFormStore` is `instantiates` |
| `src/elements.js` (`.d.rx`, `.d.ts`) | The DOM bookkeeping of `useField`'s `ref` and `onCleanup` and `Form`'s `ref`: adding an element to a field store, dropping the disconnected ones a microtask later, and setting the form element; and `fieldProps`, `useField`'s `props` object (one for the field's life, its `name` a getter). Platform code, kept in JS |
| `rx-types/valibot.d.rx` | The valibot functions the adapter and the test consumer call |

The adapter keeps upstream's structure: the same equations (upstream's `createMemo`s), the same getters, the same
element handling. Differences in how it is written:

- **The hooks' handlers are actions** (`action setInput(value)`, `focused`, `typed`, …), returned in the field
  store as upstream's methods. An RX record cannot hold a statement closure (SC-3), so each is declared beside the
  state, as RX factories do.
- **Field-store lookups are checked.** Upstream asserts them (`getFieldStore(…)!`, `as InternalArrayStore`). RX has
  no assertion: `getFieldStore(…) ?? fail("no field at …")`, and a `kind === "array"` test, fail loudly where
  upstream would read `undefined`.
- **The cleanup is an effect's cleanup** (`effect (fieldStore) { return () => { releaseElements($0) } }`): it also
  runs when the field's store changes (a new path), releasing the old store's disconnected elements, which upstream
  leaves until disposal.
- **`props` is made by `fieldProps` (elements.js)**, as upstream's object literal with a `name` getter: one object
  for the field's life, so `const props = field.props` keeps naming the field after its path changes. A record
  written in RX (`props: { name: fieldStore.name, … }`) compiles to a memo of a new object, so a captured one keeps
  the old `name` and `field.props` changes identity (a compiler gap, repro in the review #7 report). The declaration
  takes `name` as `ref` and the handlers as `handler` (kept for the element, never called by the helper).
  `autofocus` is its `peek` argument: upstream reads it once, untracked, when the field is made.
- **`createForm`'s initial validation runs in an effect**, after the form mounts, where upstream calls it during
  creation. Both are asynchronous (the parse is `safeParseAsync`); the upstream tests wait for it.
- **`Field`'s and `FieldArray`'s `children` type is stated in the component** as a function giving a `View`, with
  the other props taken from upstream's interfaces by indexed access (`FieldProps<…>["path"]`). RX reads render
  props from RX types, not from a `.d.ts` interface (MO-11k).

## How the upstream tests are run

`upstream.mjs` stages `frameworks/solid-2` twice under `.cache/`: `original` (unchanged) and `rx`, where every
non-test file under `src/` (the adapter's sources and types; not `vitest/setup.ts`) is replaced by a one-line
re-export of `test/adapter.mjs`. The adapter imports the built package and unwraps its module factory ABI (factories
answer accessors; exported values are accessors). Upstream's internal `unwrap` (a `MaybeGetter` read) has no
counterpart in the package; the adapter maps it to the runtime's `refArg`, which is how the port reads a `ref`
argument from JavaScript, so `unwrap.test.ts` checks that convention.

`vitest.config.mjs` mirrors upstream's `vite.config.ts` (client project under jsdom with the setup file; server
project under Node for `*.ssr.test.tsx`). The tests and the original adapter import the workspace packages
`@formisch/core/solid-2` and `@formisch/methods/solid-2`; both resolve to the one source-built bundle (in the rx run,
the copy beside the RX build the environment loads, so the tests and the port share the module). The bundle exports
the same 25 names as the published `dist/v2/internals.js`.

## Language gaps met while porting

| # | Status | What | Where |
|---|---|---|---|
| F1 | **Fixed 2026-12-14** | An instance field that only reads a path (`items: store.items.value`) was a memo, so a synchronous read after a JS write saw the old value until Solid's next flush, while the library's own reads are current. `useFieldArray`'s `items` after `insert`/`swap` failed 2 upstream tests. Now such a field is a getter (spec/03 RG-6d, both emitters) | `useFieldArray.test.tsx` "should grow items when insert is called", "should preserve item keys when swap is called"; `compiler/tests/cli.rs` and `ref/units.ts` `factories_read_ref_arguments_and_path_fields_live` |
| F2 | **Fixed 2026-12-13** | A record keyed by a library's brand (`[INTERNAL]: store`): RX had no computed keys. Now `{ [K]: e }` with `K` an import (spec/02 E-13) | `scenarios/S-module-63.md` |
| F3 | **Fixed 2026-12-13** | A JS caller passing a `ref` argument as a value (`useField(form, { path })`, upstream's `MaybeGetter`) crashed the factory, which read it as an accessor. Now the body reads it through `__rt.refArg` (spec/02 E-9b) | `unwrap.test.ts`, the useField tests that pass plain values; `ports/tanstack-solid-query/test/gaps.mjs` G9 |
| F4 | By design | No type assertion (`!`, `as`): the port checks instead (above) | `src/index.rx` |
| F5 | By design | A render prop's type must be an RX type (MO-11k): an interface from a `.d.ts` is opaque to the checker | `src/index.rx`, `Field`/`FieldArray` |
| F6 | By design | A submit handler that awaits and may fail must catch the failure or declare `rejects(…)` (R-f-6); declared, `Form` hands its promise to `handleSubmit`, which shows the message (upstream's behaviour) | `test/gaps.mjs`, `test/app.rx` |
