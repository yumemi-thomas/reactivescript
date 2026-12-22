# TanStack Solid Table compatibility

On 2026-12-13, the published `@tanstack/solid-table@9.3.1` entry point
failed to load against the project's `solid-js@2.0.5`. The package allows
`solid-js >=1.3` in peer dependencies and uses `^1.9.15` in development.
The peer range alone is insufficient evidence for a Solid 2 port.

- Node's default and browser conditions both failed with
  `ERR_PACKAGE_PATH_NOT_EXPORTED`. The published `dist/FlexRender.js` and
  `dist/createTableHook.js` import `solid-js/web`.
- A browser bundle failed to resolve that same path. Replacing the path alone
  would leave missing imports. The adapter's `dist/createTable.js` and
  `dist/reactivity.js` use `createComputed`, `mergeProps`, `batch` and
  `observable`, all absent from this Solid version.
- TypeScript found missing `JSX` and `JSXElement` exports in the adapter's
  declaration files.

## Reproduce in a temporary directory

Run each check independently. The module load fails before a table can be created.

```sh
npm init -y
npm pkg set type=module
npm install --ignore-scripts --legacy-peer-deps @tanstack/solid-table@9.3.1 solid-js@2.0.5 @solidjs/web@2.0.5 typescript@6.0.3 esbuild@0.28.2
echo 'import {createTable} from "@tanstack/solid-table"; console.log(typeof createTable);' > check.ts
node check.ts
node --conditions=browser check.ts
node_modules/.bin/esbuild check.ts --bundle --platform=browser --outfile=client.js
node_modules/.bin/tsc --noEmit --module NodeNext --target esnext check.ts
```

Skip this adapter for the Solid 2 port series. This finding applies to the
published adapter version above. It does not establish a limitation in
`@tanstack/table-core` or ReactiveScript. Reconsider when an upstream Solid 2
build passes these checks and exercises reactive updates and cleanup.
