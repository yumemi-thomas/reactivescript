# S-module-69 — `io` marks a value-answering method a command

Rules: MO-10b, R-io-3, IO-2, R-f-6, TY-1.

## Modules

```rx
-- module: ./router.d.rx
// as a router declares its instance: preloading runs loaders and fills a cache, a transition runs its function, a view
// transition starts the document's; each answers a value
export type Preload = io (opts: { to: string }) => Promise<string[] | undefined>
export type Router = {
  preloadRoute: io (opts: { to: string }) => Promise<string[] | undefined>
  preloadAlias: Preload
  startTransition: io (fn: () => void, expected: any[]) => Promise<boolean>
  io startViewTransition(fn: () => number): any
  matchRoute: (opts: { to: string }) => string | undefined
  preloader: (base: string) => io (opts: { to: string }) => Promise<string[] | undefined>
  io: string
  label: "io (x)"
}
export pure fn useRouter(): Router instantiates
export pure fn usePreloader(): io (opts: { to: string }) => Promise<string[] | undefined> instantiates
```

```rx
-- module: ./hooks.rx
import { useRouter } from "./router.js"
// an .rx hook that hands the router on: its signature carries the commands
export fn useApp() {
  router = useRouter()
  router
}
```

What a declared function answers says what calling it is (MO-10b): one
that answers a value is a read. A method that changes something and also
answers a value (TanStack Router's `preloadRoute`, `startTransition`,
`startViewTransition`, README R-g) was therefore a read, so
`{await router.preloadRoute(…)}` ran the loaders while rendering. The
declaration says so with `io` before the function type, as a field's type
(`name: io (…) => T`), as an alias's (`type Preload = io (…) => T`), as a
fn's result, or before a member written as a method (`io name(…): T`).
The call is then a command, whatever it answers: called from a handler,
an action or an effect, never while rendering. Its promise still rejects
when awaited (R-f-6). The word travels in the value summary like a void
answer's effect: through an `.rx` hook's signature, a destructured and
renamed method, and an installed package. TypeScript reads the type
without it (TY-1); a field named `io`, and `io` inside a string literal
type, are TypeScript's.

## Program

```rx
import { useRouter } from "./router.js"
import { useApp } from "./hooks.rx"
component Page() {
  router = useRouter()
  app = useApp()
  source status := ""
  action warm() {
    try {
      let ms = await app.preloadRoute({ to: "/a" })
      status := ms ? "warm" : "cold"
    } catch (e) { status := "failed" }
  }
  effect () { router.startViewTransition(() => 1) }
  <p>{router.matchRoute({ to: "/a" })} {router.io} {router.label} {status}</p>
  <button onClick={() => { router.preloadRoute({ to: "/b" }) }}>b</button>
  <button onClick={() => { app.startTransition(() => {}, []) }}>t</button>
  <button onClick={() => warm()}>warm</button>
}
export default component App() {
  <Page />
}
```

Accepted: the method without the word (`matchRoute`) and the fields are
read while rendering; the commands are called from handlers, a caught
action and an effect.

## Rejected variants

```rx
-- reject: IO_IN_REACTIVE
import { useRouter } from "./router.js"
export default component App() {
  router = useRouter()
  <p>{await router.preloadRoute({ to: "/b" })}</p>
}
```

Preloading while rendering. Without the word, this is a read: the
checker asks only for a boundary for its failure.

```rx
-- reject: IO_IN_REACTIVE
import { useApp } from "./hooks.rx"
export default component App() {
  app = useApp()
  ms = await app.preloadRoute({ to: "/b" })
  <p>{ms}</p>
}
```

Through an `.rx` hook's signature.

```rx
-- reject: IO_IN_REACTIVE
import { useRouter } from "./router.js"
export default component App() {
  { preloadRoute } = useRouter()
  go = preloadRoute
  <p>{await go({ to: "/b" })}</p>
}
```

Taken off the record and renamed.

```rx
-- reject: IO_IN_REACTIVE
import { useRouter } from "./router.js"
export default component App() {
  router = useRouter()
  <p>{await router.preloadAlias({ to: "/b" })}</p>
}
```

Through an alias.

```rx
-- reject: IO_IN_REACTIVE
import { useRouter } from "./router.js"
export default component App() {
  router = useRouter()
  <p>{await router.startTransition(() => {}, [])}</p>
}
```

```rx
-- reject: IO_IN_REACTIVE
import { useApp } from "./hooks.rx"
export default component App() {
  app = useApp()
  <p>{app.startViewTransition(() => 1) ? "a" : "b"}</p>
}
```

A member written as a method.

```rx
-- reject: IO_IN_REACTIVE
import { usePreloader } from "./router.js"
export default component App() {
  preload = usePreloader()
  <p>{await preload({ to: "/b" })}</p>
}
```

A fn's result.

```rx
-- reject: IO_IN_REACTIVE
import { useRouter } from "./router.js"
export default component App() {
  router = useRouter()
  preload = router.preloader("/app")
  <p>{await preload({ to: "/b" })}</p>
}
```

A method's result: making the preloader is a read, calling it a command.

```rx
-- reject: UNCAUGHT_ACTION_FAILURE
import { useRouter } from "./router.js"
export default component App() {
  router = useRouter()
  action warm() { await router.preloadRoute({ to: "/b" }) }
  <button onClick={() => warm()}>warm</button>
}
```

The command's promise still rejects.

```rx
-- types: TS2353
import { useRouter } from "./router.js"
export default component App() {
  router = useRouter()
  <button onClick={() => { router.preloadRoute({ path: "/b" }) }}>b</button>
}
```

TypeScript still checks the arguments: the word is erased, not the type.
