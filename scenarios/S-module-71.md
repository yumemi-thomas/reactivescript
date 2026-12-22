# S-module-71 — an index signature in a declared record is every other key

Rules: MO-10a, MO-10b, IO-2.

## Modules

```rx
-- module: ./routes.d.rx
// as a router declares a route's options: a path, and functions under any other key, which the factory runs
export pure fn createRoute(options: { path: string; [key: string]: string | (() => any) }): any
export fn save(): void
```

A record type's index signature (`[key: string]: T`) says what every
key the record does not name holds. The checker reads it as the field
`*`, which a value's path reads as any key, so a closure given under a
key the declaration does not name (`loader`) is run as the signature
says. Before, it was read at its first `:`, as a field named `[key` of
type `string]: string | (() => any)`: nothing a caller wrote matched it, a closure
under any other key was never run, and the printed signature named the
field `[key` (ports/tanstack-solid-router README R-d).

## Program

```rx
import { createRoute, save } from "./routes.js"
component Page() {
  action submit() { save() }
  route = createRoute({ path: "/", loader: () => 1, title: "home" })
  <button onClick={() => { createRoute({ path: "/save", loader: submit }) }}>save {route ? "ok" : ""}</button>
}
export default component App() {
  <Page />
}
```

Accepted: the closure under another key is pure while rendering, and
the action is given from a handler.

## Rejected variants

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
import { createRoute, save } from "./routes.js"
component Page() {
  action submit() { save() }
  route = createRoute({ path: "/", loader: submit })
  <p>{route ? "ok" : ""}</p>
}
export default component App() {
  <Page />
}
```

An action under a key only the index signature covers, run while
rendering. Before, it was accepted.
