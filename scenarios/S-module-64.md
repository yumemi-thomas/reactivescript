# S-module-64 — a native package's declared JavaScript subpath

Rules: MO-6d, MO-10c, MO-7, MO-11o.

A native package can also publish a JavaScript module with its declaration
(TanStack Router's port publishes `./api`: the route factories, which carry
the components their options name, and the provider that renders them,
MO-11o). The subpath's export row names no `reactivescript` module; its
declaration sits beside its `types` file, one file for both targets
(MO-10c), the same one the package's native modules import. So the context
it declares is one context: the subpath's provider provides what the
package's native components use (MO-7). Before, a native package's subpath
without the condition was `MODULE_NOT_FOUND`, and the declaration reached
only the package's own modules, so an RX app could not hand its components
to the package's factories (ports/tanstack-solid-router). A row that is
`null`, or whose file has no declaration, stays unavailable: a native
package's subpath never becomes undeclared JavaScript.

## Modules

```json
-- module: ./node_modules/@demo/nav/package.json
{
  "name": "@demo/nav",
  "exports": {
    ".": {
      "reactivescript": "./src/index.rx",
      "rx-projection": "./src/index.d.ts",
      "types": "./src/index.abi.d.ts",
      "default": "./src/index.js"
    },
    "./api": { "types": "./src/api.d.ts", "browser": "./src/browser/api.js", "node": "./src/server/api.js", "default": "./src/browser/api.js" },
    "./other": { "types": "./src/other.d.ts", "default": "./src/other.js" },
    "./blocked": null
  }
}
```

```rx
-- module: ./node_modules/@demo/nav/src/api.d.rx
export context theme
export pure fn readTheme(): string uses(theme)
export component ThemeProvider(props: { value: string; children?: View }) provides(theme)
```

```ts
-- module: ./node_modules/@demo/nav/src/api.d.ts
import type { JSX } from "solid-js"
export function readTheme(): string
export function ThemeProvider(props: { value: string; children?: JSX.Element }): JSX.Element
```

```ts
-- module: ./node_modules/@demo/nav/src/index.d.ts
import type { JSX } from "solid-js"
export function Badge(): JSX.Element
export default function make(rt: unknown): { Badge: typeof Badge }
```

```ts
-- module: ./node_modules/@demo/nav/src/index.abi.d.ts
export type { Badge } from "./index.js"
export { default } from "./index.js"
```

```rx
-- module: ./node_modules/@demo/nav/src/index.rx
import { readTheme } from "./api.js"
export component Badge() {
  t = readTheme()
  <b>{t}</b>
}
```

## Program

```rx
import { Badge } from "@demo/nav"
import { ThemeProvider } from "@demo/nav/api"
export default component App() {
  <ThemeProvider value="dark"><Badge /></ThemeProvider>
}
```

The root uses split declarations. RX must resolve `Badge` as a named
component through `rx-projection`. Selecting the JavaScript `types`
condition instead makes the JSX use fail with TS1362. The JavaScript
subpath keeps its real named exports in either view.

Accepted: `@demo/nav/api` resolves to its declaration beside
`src/api.d.ts`, the file `index.rx` imports as `./api.js`, so
`<ThemeProvider>` provides the `theme` that `<Badge>` uses. The runners
that execute have no `@demo/nav` JavaScript to run.

## Rejected variants

```rx
-- reject: CONTEXT_NOT_FOUND
import { Badge } from "@demo/nav"
export default component App() {
  <Badge />
}
```

The package's component still needs the provision.

```rx
-- reject: MODULE_NOT_FOUND
import { other } from "@demo/nav/other"
bad = other()
```

`./other` has no declaration: undeclared JavaScript is not reached through
a native package.

```rx
-- reject: MODULE_NOT_FOUND
import { ThemeProvider } from "@demo/nav/blocked"
export default component App() {
  <ThemeProvider value="x" />
}
```
