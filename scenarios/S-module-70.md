# S-module-70 — a declared record method's callbacks are call positions

Rules: MO-10g, MO-10m, IO-2, R-f-6, R-io-5.

## Modules

```rx
-- module: ./router.d.rx
// as a router declares its instance: methods that take a callback, some called later (`handler`), some at once
export type Listener = handler () => void
export type Watch = (fn: () => void) => number
export type Cb = () => void
export type Router = {
  watch2: (fn: () => void) => number
  watchAlias: Watch
  on2(opts: { cb: () => void; label: string }): number
  onIdle: (fn: handler () => void) => number
  onIdleAlias: (fn: Listener) => number
  onOpts(opts: { cb: handler () => void; label: string }): number
  listen: (fn: handler () => void) => () => void
  map: (fn: (x: number) => number) => number
  startTransition: io (fn: () => void) => Promise<boolean>
  href: string
}
export pure fn useRouter(): Router instantiates
export fn save(): void
export fn load(): Promise<number>
// top-level fns whose callback parameter names an alias: as the methods' (2026-12-14)
export pure fn subscribe(fn: Listener): number
export pure fn subscribeCb(fn: Cb): number
// callbacks keyed by any name: an index signature, a mapped key, `Record` — every field the type does not name (2026-12-14)
export pure fn route(opts: { [k: string]: Listener }): number
export pure fn routeRec(opts: Record<string, Cb>): number
export pure fn routeRecL(opts: Record<string, Listener>): number
export pure fn routeMap(opts: { [K in string]: Cb }): number
export pure fn routeMix(opts: { loader: Cb; [k: string]: Listener }): number
// callbacks nested under a field, a list or a tuple slot (2026-12-14)
export pure fn nested(opts: { inner: { cb: Listener } }): number
export pure fn nestedList(opts: { a: Listener[] }): number
export pure fn tupled(pair: [Listener, number]): number
export pure fn nestedCb(opts: { inner: { cb: Cb } }): number
export pure fn fetchN(): Promise<number>
```

```rx
-- module: ./store.d.rx
// a store's setter, as Solid 2 declares it: its callback gets the store's draft (MO-10i)
export pure fn makeStore(...): [unknown, (update: (draft state: unknown) => void) => void]
```

```rx
-- module: ./hooks.rx
import { useRouter } from "./router.js"
// an .rx hook that hands the router on: its signature carries the methods' call positions
export fn useApp() {
  router = useRouter()
  router
}
```

A method of a declared record type that takes a callback may call it
while it runs, as a declared fn may (MO-10g): its parameters' function
types are call positions. The checker read them nowhere, so an action
given to one while rendering was accepted, `w = r.watch2(bump)`, and ran
its writes inside the computation (found porting TanStack Router, README
R-g). They are now what calling the method does, at every depth a value
summary reaches: a method reached through a type alias, a field of a
record parameter, a destructured method, an `.rx` hook's signature. A
parameter marked `handler` (on it, on a field of it, or on the alias it
names) is called later, outside any computation: an action given there is
accepted while rendering, as at a declared fn's. A method that answers a
promise itself and calls a callback (`startTransition`) is not an
`ASYNC_CALLBACK` when the callback answers none: the promise is its own.
A callback parameter that answers nothing drops what it is given's
promise, so a rejecting action there is `REJECTION_DROPPED` (R-f-6), as
at a declared fn's. A command given an action while rendering stays the
command's `IO_IN_REACTIVE`.

## Program

```rx
import { useRouter, save, subscribe } from "./router.js"
import { useApp } from "./hooks.rx"
export default component App() {
  r = useRouter()
  app = useApp()
  source n := 0
  action bump() { n := n + 1 }
  a = r.onIdle(bump)
  b = r.onIdleAlias(bump)
  c = app.onOpts({ cb: bump, label: "x" })
  d = r.watch2(() => {})
  e = r.onIdle(() => { n := n + 1 })
  f = r.onIdleAlias(() => { n := n + 1 })
  g = app.onIdleAlias(() => { n := n + 1 })
  h = subscribe(() => { n := n + 1 })
  effect () {
    let stop = r.listen(bump)
    return () => { stop() }
  }
  <p>{r.href} {r.map(x => x + 1)} {a} {b} {c} {d} {e} {f} {g} {h} {n}</p>
  <button onClick={() => { r.watch2(bump) }}>w</button>
  <button onClick={() => { app.on2({ cb: save, label: "y" }) }}>o</button>
  <button onClick={() => { r.startTransition(() => {}) }}>t</button>
}
```

Accepted: actions at `handler` positions while rendering (written on the
parameter, through an alias, on a field, through an `.rx` hook), a
closure that writes at a `handler` parameter (its body is a handler's, as
at a declared fn's) — written on it or on the alias it names, on a method
of an `.rx` hook's answer, at a top-level fn's — a pure closure at a call position, a pure method, the field, and the call
positions given actions and io from a handler.

## Rejected variants

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
import { useRouter } from "./router.js"
export default component App() {
  r = useRouter()
  source n := 0
  action bump() { n := n + 1 }
  w = r.watch2(bump)
  <p>{w} {n}</p>
}
```

The finding (R-g): the method calls the action while the view computes.

```rx
-- reject: REACTIVE_WRITE_IN_OWNED_SCOPE
import { useRouter } from "./router.js"
export default component App() {
  r = useRouter()
  source n := 0
  w = r.watch2(() => { n := n + 1 })
  <p>{w} {n}</p>
}
```

A closure that writes, at a call position: pure, as before.

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
import { useRouter } from "./router.js"
export default component App() {
  r = useRouter()
  source n := 0
  action bump() { n := n + 1 }
  <p>{r.watchAlias(bump)} {n}</p>
}
```

The method's type an alias.

```rx
-- reject: IO_IN_REACTIVE
import { useRouter, save } from "./router.js"
export default component App() {
  r = useRouter()
  w = r.on2({ cb: save, label: "x" })
  <p>{w}</p>
}
```

A field of a record parameter, given an io function.

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
import { useRouter } from "./router.js"
export default component App() {
  { watch2 } = useRouter()
  source n := 0
  action bump() { n := n + 1 }
  w = watch2(bump)
  <p>{w} {n}</p>
}
```

Taken off the record.

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
import { useApp } from "./hooks.rx"
export default component App() {
  app = useApp()
  source n := 0
  action bump() { n := n + 1 }
  w = app.watch2(bump)
  <p>{w} {n}</p>
}
```

Through an `.rx` hook's signature.

```rx
-- reject: ASYNC_CALLBACK
import { useRouter, load } from "./router.js"
export default component App() {
  r = useRouter()
  <button onClick={() => { r.startTransition(() => load()) }}>t</button>
}
```

A callback that answers a promise, at a position that runs it at once and
drops what it answers, is still `ASYNC_CALLBACK`.

```rx
-- reject: REJECTION_DROPPED
import { useRouter, load } from "./router.js"
export default component App() {
  r = useRouter()
  action go() rejects(Error) { await load() }
  w = r.onIdle(go)
  <p>{w}</p>
}
```

A rejecting action at a `handler` position that answers nothing: the
method drops its promise (R-f-6, EF-7b), as a declared fn's does.

```rx
-- reject: REJECTION_DROPPED
import { useRouter, load } from "./router.js"
export default component App() {
  r = useRouter()
  action go() rejects(Error) { await load() }
  <button onClick={() => { r.watch2(go) }}>w</button>
}
```

From a handler, at a call position.

```rx
-- reject: REJECTION_DROPPED
import { useRouter, load } from "./router.js"
export default component App() {
  r = useRouter()
  action go() rejects(Error) { await load() }
  w = r.onOpts({ cb: go, label: "x" })
  <p>{w}</p>
}
```

A field of a record parameter.

```rx
-- reject: REJECTION_DROPPED
import { useRouter, load } from "./router.js"
export default component App() {
  r = useRouter()
  action go() rejects(Error) { await load() }
  w = r.onIdleAlias(go)
  <p>{w}</p>
}
```

The callback's type an alias (`fn: Listener`): the positions are read
from the method's summary, which resolves the alias, not from its text.

```rx
-- reject: REJECTION_DROPPED
import { useRouter, load } from "./router.js"
export default component App() {
  r = useRouter()
  action go() rejects(Error) { await load() }
  <button onClick={() => { r.watchAlias(go) }}>w</button>
}
```

The method's type an alias (`watchAlias: Watch`).

```rx
-- reject: REJECTION_DROPPED
import { useApp } from "./hooks.rx"
import { load } from "./router.js"
export default component App() {
  app = useApp()
  action go() rejects(Error) { await load() }
  w = app.onIdle(go)
  <p>{w}</p>
}
```

The receiver an `.rx` hook's answer: its signature carries the positions.

```rx
-- reject: REJECTION_DROPPED
import { subscribe, load } from "./router.js"
export default component App() {
  action go() rejects(Error) { await load() }
  w = subscribe(go)
  <p>{w}</p>
}
```

A top-level fn whose callback names a `handler` alias.

```rx
-- reject: REJECTION_DROPPED
import { subscribeCb, load } from "./router.js"
export default component App() {
  action go() rejects(Error) { await load() }
  <button onClick={() => { subscribeCb(go) }}>s</button>
}
```

A top-level fn whose callback names a plain alias, from a handler.

```rx
-- reject: REACTIVE_WRITE_IN_OWNED_SCOPE
import { subscribeCb } from "./router.js"
export default component App() {
  source n := 0
  w = subscribeCb(() => { n := n + 1 })
  <p>{w} {n}</p>
}
```

A writing closure at a plain alias is still a call position: only
`handler` lets it write.

```rx
-- reject: IO_IN_REACTIVE
import { useRouter } from "./router.js"
export default component App() {
  r = useRouter()
  source n := 0
  action bump() { n := n + 1 }
  <p>{r.startTransition(bump)} {n}</p>
}
```

A command given an action while rendering is the command's call
(`IO_IN_REACTIVE`), as before its callback was read.

```rx
-- reject: IO_IN_REACTIVE
import { makeStore } from "./store.js"
type Cart = { total: number }
export default component App() {
  [cart, setCart] = makeStore<Cart>({ total: 3 })
  restock = (d: Cart) => { d.total := d.total + 1 }
  <p>{setCart(restock)} {cart.total}</p>
}
```

So is a store's setter given its updater (`bench/tasks/store-updater`):
the setter's own call, not the updater's.

A record parameter whose callbacks are keyed by any name: an index
signature, a mapped key or `Record<string, …>` (Astra P1). Its field `*`
is every key the type does not name, so a rejecting action given under
any key of a `handler` index field escapes, as under a named one.

```rx
-- reject: REJECTION_DROPPED
import { route, load } from "./router.js"
export default component App() {
  action go() rejects(Error) { await load() }
  w = route({ loader: go })
  <p>{w}</p>
}
```

So does one given under a key of `Record<string, Listener>`.

```rx
-- reject: REJECTION_DROPPED
import { routeRecL, load } from "./router.js"
export default component App() {
  action go() rejects(Error) { await load() }
  w = routeRecL({ loader: go })
  <p>{w}</p>
}
```

A writing closure given under any key of a `handler` index field is a
handler's, as under a named one.

```rx
-- accept
import { route, routeRecL } from "./router.js"
export default component App() {
  source n := 0
  w = route({ loader: () => { n := n + 1 } })
  v = routeRecL({ loader: () => { n := n + 1 } })
  <p>{w} {v} {n}</p>
}
```

An action given under a key of `Record<string, Cb>` while rendering is
called there, as under `[k: string]: Cb` or `[K in string]: Cb`.

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
import { routeRec } from "./router.js"
export default component App() {
  source n := 0
  action bump() { n := n + 1 }
  w = routeRec({ x: bump })
  <p>{w} {n}</p>
}
```

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
import { routeMap } from "./router.js"
export default component App() {
  source n := 0
  action bump() { n := n + 1 }
  w = routeMap({ x: bump })
  <p>{w} {n}</p>
}
```

A key the type names keeps its own type beside the index field: a
writing closure under `loader: Cb` is still a call position.

```rx
-- reject: REACTIVE_WRITE_IN_OWNED_SCOPE
import { routeMix } from "./router.js"
export default component App() {
  source n := 0
  w = routeMix({ loader: () => { n := n + 1 } })
  <p>{w} {n}</p>
}
```

```rx
-- accept
import { routeMix } from "./router.js"
export default component App() {
  source n := 0
  w = routeMix({ loader: () => n, other: () => { n := n + 1 } })
  <p>{w} {n}</p>
}
```

A callback position nested deeper than one field — a record in a
record, a list under a field, a tuple's slot — is read through the
record and list literals given there, a step at a time (2026-12-14). It
was read at the first step only, so a rejecting action nested deeper
escaped unread.

```rx
-- reject: REJECTION_DROPPED
import { nested, load } from "./router.js"
export default component App() {
  action go() rejects(Error) { await load() }
  w = nested({ inner: { cb: go } })
  <p>{w}</p>
}
```

```rx
-- reject: REJECTION_DROPPED
import { nestedList, load } from "./router.js"
export default component App() {
  action go() rejects(Error) { await load() }
  w = nestedList({ a: [go] })
  <p>{w}</p>
}
```

```rx
-- reject: REJECTION_DROPPED
import { tupled, load } from "./router.js"
export default component App() {
  action go() rejects(Error) { await load() }
  w = tupled([go, 1])
  <p>{w}</p>
}
```

A writing closure nested at a `handler` position is a handler's there
too; one nested at a plain callback is still a call position.

```rx
-- accept
import { nested, nestedList, tupled } from "./router.js"
export default component App() {
  source n := 0
  w = nested({ inner: { cb: () => { n := n + 1 } } })
  v = nestedList({ a: [() => { n := n + 1 }] })
  u = tupled([() => { n := n + 1 }, 1])
  <p>{w} {v} {u} {n}</p>
}
```

```rx
-- reject: REACTIVE_WRITE_IN_OWNED_SCOPE
import { nestedCb } from "./router.js"
export default component App() {
  source n := 0
  w = nestedCb({ inner: { cb: () => { n := n + 1 } } })
  <p>{w} {n}</p>
}
```

A closure answering a promise, nested where the host discards the
answer, is handed as its void twin there (EF-7c); a name given there is
wrapped where it is given, and keeps its answer where it is read.

```rx
-- accept
import { nested, nestedList, fetchN } from "./router.js"
export default component App() {
  shared = () => fetchN()
  w = nested({ inner: { cb: () => fetchN() } })
  v = nestedList({ a: [() => fetchN(), shared] })
  <p>{w} {v} {shared}</p>
}
```

A name given on the way to a nested position — a field shorthand, the
whole record, a record spread — is followed to the equation it names, so
a rejecting action there escapes as one written in place. The record is
shared, so it is read for the drop only: not wrapped at its definition.

```rx
-- reject: REJECTION_DROPPED
import { nested, load } from "./router.js"
export default component App() {
  action go() rejects(Error) { await load() }
  inner = { cb: go }
  w = nested({ inner })
  <p>{w}</p>
}
```

```rx
-- reject: REJECTION_DROPPED
import { nested, load } from "./router.js"
export default component App() {
  action go() rejects(Error) { await load() }
  o = { inner: { cb: go } }
  w = nested(o)
  <p>{w}</p>
}
```

```rx
-- reject: REJECTION_DROPPED
import { nested, load } from "./router.js"
export default component App() {
  action go() rejects(Error) { await load() }
  base = { cb: go }
  w = nested({ inner: { ...base } })
  <p>{w}</p>
}
```

A field written after the spread overrides it: the action it held is not
given.

```rx
-- accept
import { nested, load } from "./router.js"
export default component App() {
  action go() rejects(Error) { await load() }
  base = { cb: go }
  w = nested({ inner: { ...base, cb: () => {} } })
  <p>{w}</p>
}
```
