# S-module-68 — a declared type's members one a line keep their commands

Rules: MO-10b, R-io-3, MO-8, W-1a.

## Modules

```rx
-- module: ./router.d.rx
// as a router declares its instance: one member a line, no `;` or `,` between them (TypeScript allows it)
export type History = {
  push: (path: string) => void
  back(): void
  block: (blocker: () => boolean) => () => void
  href: string
  handler: string
  label: "on: handler x" | "key: tracked y"
}
export type Router = {
  history: History
  basepath: string
  status:
    | "idle"
    | "pending"
  navigate: (opts: { to: string }) => Promise<void>
  invalidate(opts?: { sync?: boolean }): Promise<void>
  buildHref: (opts: { to: string }) =>
    string
  subscribe(event: string, fn: handler () => void): () => void
}
export pure fn useRouter(): Router instantiates
```

```rx
-- module: ./hooks.rx
import { useRouter } from "./router.js"
// an .rx hook that hands the router on: its signature carries the router's commands
export fn useApp() {
  router = useRouter()
  router
}
```

A record type's members may be separated by line breaks alone. The
checker split members at `;` and `,` only, so a type written one member
a line was one member it could not read: its commands were lost, and
`router.navigate(…)` or `router.history.back()` while rendering was
accepted (found porting TanStack Router, README R-g). A line break at the
top of a record type now separates members, unless the type goes on
across it: a line that ends with an operator or an opening bracket, or a
next line that begins with `|`, `&`, `=>`, `?`, `.` or a closing bracket
(`status`'s union and `buildHref`'s result above).

The listener of `subscribe` is marked `handler`, as a router's is
(2026-12-14): a declared type's text was projected to TypeScript as
written, so the word was `TS1005`. The projection leaves the words out of
a declared type now (TY-1), as of a parameter's, and keeps a field named
`handler` and the words inside a string literal type (`label`).

## Program

```rx
import { useRouter } from "./router.js"
import { useApp } from "./hooks.rx"
component Page() {
  router = useRouter()
  app = useApp()
  source status := ""
  action reload() {
    try { await app.invalidate() } catch (e) { status := "failed" }
  }
  effect () { app.history.push("/seen") }
  effect () {
    let stop = router.subscribe("resolved", () => {})
    return () => { stop() }
  }
  <p>{router.basepath} {router.status} {router.history.href} {router.history.handler} {router.history.label} {router.buildHref({ to: "/a" })}</p>
  <button onClick={() => { router.navigate({ to: "/home" }) }}>home</button>
  <button onClick={() => { app.history.back() }}>back</button>
  <button onClick={() => reload()}>reload {status}</button>
}
export default component App() {
  <Page />
}
```

Accepted: the fields and the method that answers a value are read while
rendering; the commands are called from handlers, an action and
effects (one subscribes, and its cleanup undoes it).

## Rejected variants

```rx
-- reject: IO_IN_REACTIVE
import { useRouter } from "./router.js"
export default component App() {
  router = useRouter()
  <p>{router.navigate({ to: "/home" })}</p>
}
```

Navigating while rendering.

```rx
-- reject: IO_IN_REACTIVE
import { useApp } from "./hooks.rx"
export default component App() {
  app = useApp()
  <p>{app.invalidate()}</p>
}
```

A method declared with method syntax, through an `.rx` hook's signature.

```rx
-- reject: IO_IN_REACTIVE
import { useRouter } from "./router.js"
export default component App() {
  router = useRouter()
  <p>{router.history.back()}</p>
}
```

A command of a nested record.

```rx
-- reject: IO_IN_REACTIVE
import { useRouter } from "./router.js"
export default component App() {
  router = useRouter()
  <p>{router.history.push("/home")}</p>
}
```

A command named as an array's mutator is the declared command, not
`Array.prototype.push`: it is io (R-io-3), and the program's effect calls
it without `MUTATION_IN_PLACE` (W-1a reads a mutator's name only where the
receiver's declaration gives no command of that name).

```rx
-- reject: IO_IN_REACTIVE
import { useRouter } from "./router.js"
export default component App() {
  { navigate } = useRouter()
  go = navigate
  <p>{go({ to: "/home" })}</p>
}
```

A command taken off the record and renamed.

```rx
-- reject: IO_IN_REACTIVE
import { useRouter } from "./router.js"
export default component App() {
  router = useRouter()
  stop = router.subscribe("resolved", () => {})
  <p>{stop ? "listening" : "not"}</p>
}
```

```rx
-- reject: IO_IN_REACTIVE
import { useApp } from "./hooks.rx"
export default component App() {
  app = useApp()
  <p>{app.history.block(() => true) ? "blocked" : "free"}</p>
}
```

A method that answers what undoes it (`() => void`) did something to
undo: a listener added, a blocker set. It is a command too (2026-12-14),
called from an effect that keeps what it answers for its cleanup.

```rx
-- reject: UNCAUGHT_ACTION_FAILURE
import { useRouter } from "./router.js"
export default component App() {
  router = useRouter()
  action reload() { await router.invalidate() }
  <button onClick={() => reload()}>reload</button>
}
```

The command's promise still rejects.
