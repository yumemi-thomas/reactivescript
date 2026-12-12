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
imports in `dependencies` or `peerDependencies`. A component library should list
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

### Run the build

Run the following commands from the package directory with Node.js, TypeScript,
and the Solid peers available in the workspace.

```sh
rxc build --lib
npm pack
```

With the npm compiler package installed, `npx rx-build` runs the same build.
Both commands also take a package directory. Build workspace dependencies first
and rebuild them after a public interface change. A linked package uses the same
manifest as an installed tarball.

The build checks both targets, runs TypeScript on the projections and checks
the resulting `.d.ts` files as a consumer would see them. It does this in
memory, so stale files in `dist` cannot hide a missing type. A missing export,
an empty entry, an undeclared dependency or a type error fails the build
before any output is written. If an inferred public type expands to an
unresolvable private alias, export that alias or annotate the result.
Type-only modules contribute declarations without running any code.

## What ships

- `.d.rx` records the reactive interface, including ownership, actions, ref
  parameters, context requirements and the origins of re-exported names.
- `.d.ts` describes the named interface seen by ReactiveScript's TypeScript
  projection. Keep the generated helper declarations in `dist/` too.
- The browser and server JavaScript files each default-export a module factory.
  The compiler passes in the current app's runtime. A JavaScript host must use
  that factory ABI. Direct named JavaScript imports of the projected names are
  unsupported.
- Each JavaScript file has a source map with its original source embedded.
  Scoped styles have adjacent CSS files imported by the browser build.
  The tarball can omit `src/`, though the maps still contain its text.

## Resolution and identity

A native package opts in with the `reactivescript` condition. The resolver walks
up from the importing module to the nearest installed package and honors its
export map. Unexported subpaths are errors. A conditional signature can use
`browser` and `node` targets. The editor and checker default to the browser.
Use `rxc check --target ssr main.rx` to check against the server conditions.
The JS bundler must select the matching target.

A dependency's physical installation determines its identity. A symlink and
its target share the same context. Two installed copies have separate contexts,
even when both export the same name. A forwarded context travels through the
dependency chain of the package that exported it. Use a peer dependency when
the app and a library must provide and consume the same context.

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
