# UI SDK for ReactiveScript

This private package ports the [Solid renderer at 1237923](https://github.com/vercel-labs/ui/tree/123792385d262fed6243714fc47d47025ed40097/packages/solid) from UI SDK 0.1.0-beta.25. It uses the same version of `@ui-sdk/core` for behavior. The published `@ui-sdk/solid` package is a development dependency for comparison.

## Using the parts

Import the root and its parts from the same entry or mix the root barrel with subpaths. The compiler checks the contexts that parts require across those boundaries.

```rx
import { Select } from "@rx-ports/ui-sdk"
import { SelectTrigger, SelectValue } from "@rx-ports/ui-sdk/select"

export default component App() {
  source fruit: string | null := "Pear"
  <Select items={["Apple", "Pear"]} value={fruit}
    onValueChange={(next: string | null) => { fruit := next }}>
    <SelectTrigger aria-label="Fruit"><SelectValue /></SelectTrigger>
  </Select>
}
```

See [the native browser fixture](test/app.rx) for controlled inputs, action callbacks and custom renderers. [The composition fixture](test/composition.rx) exercises cross-package context checks for the newer families.

## Implementation

All 68 public subpaths are present. The root exports 456 values and 894 types. Of the subpaths, 59 have ReactiveScript implementations. The other nine forward Core exports just as the original package does. They are `agent`, `color`, `date`, `gesture`, `history`, `image`, `number`, `observe` and `text-match`.

The component files under `src` own the part hierarchy, state dependencies, effects and views. [part.rx](src/part.rx) connects Core options, subscriptions, slot state and presence to those views. JavaScript handles Solid and DOM integration, including element binding, dynamic tag factories, context lookup by primitive identity, portals and property proxies. [primitive-host.js](src/primitive-host.js) binds custom components to the same compiled RX observers.

The renderer has 4,567 RX lines and 921 JS lines (83.2% RX). This counts nonblank lines other than standalone `//` comments in top-level `src/*.rx` and `src/*.js`. It excludes declarations, the root barrel, the entries directory, generated output, tests and dependencies. The JS count includes Core imports and re-exports.

## Verification

After building the workspace compiler, runtime and language server, run these commands from the repository root.

```sh
node ports/setup.mjs
cd ports/ui-sdk
npm ci --ignore-scripts --legacy-peer-deps
npm test
npm run test:upstream
```

The browser suite requires Playwright Chromium. It compares the published Solid package and the port in 35 scenarios on client mount and again through SSR and hydration. It checks markup, interactions, node reuse and disposal. It also runs a native RX consumer in both modes and checks the public export names, declarations and invalid part placements.

The upstream runner verifies the archive digest, extracts the original Solid tests and their Core fixtures, and generates TSX adapters for the built RX modules. Tests that import Core source need the matching source renderer for shared private symbols. The runner includes all 79 runtime suites and six TypeScript suites.

The pinned Solid renderer and this port each passed 1,427 runtime tests. Upstream skips 15 cases and marks one known toolbar tab-stop case as an expected failure in `toggle-ssr.test.tsx`. These results cover the tested behavior. Matching export names does not establish equality of every generic signature or cover every combination of custom render props.
