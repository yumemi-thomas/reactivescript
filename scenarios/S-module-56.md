# S-module-56 — a loader a library asks again: `reads` in the closure it is given

Rules exercised: R-io-5, R-io-6, MO-15f. TanStack Query's `queryFn: () => fetchTodo(id)` hands the library a closure
that answers a loader's promise; the library asks it again when it decides (a key that changes, an invalidation, a
refetch), as `refresh` asks an awaited equation. Until re-check 14 (F4) a loader whose row said its true word, `reads`,
was refused there, and the message printed `export pure fn fetchTodo`, which is false of a server's answer (R-io-6). A
loader's call that such a closure answers — its body, or an arm of `?:`, `??`, `||`, `&&` — is asked once now. A
`reads` call that answers no promise stays refused there (a library may keep it from a computation, as an equation
would), and so does a loader kept in an equation unawaited.

## Modules

```rx
-- module: ./api.d.rx
export reads fn fetchTodo(id: number): Promise<string>
export reads fn failAfter(id: number): Promise<string>
export reads fn now(): number
export fn useLoader(ref options: { key: number; load: () => Promise<string> }): { data: string } instantiates
export fn useClock(ref options: { read: () => number }): { value: number } instantiates
```

## Program

```rx
import { fetchTodo, failAfter, useLoader } from "./api"
export default component App() {
  source id := 1
  source bad := false
  todo = useLoader({ key: id, load: () => bad ? failAfter(id) : fetchTodo(id) })
  <p>{todo.data}</p>
}
```

## Rejected variants

A `reads` call that answers no promise, in a closure a library is given:

```rx
-- reject: IO_IN_REACTIVE
import { now, useClock } from "./api"
export default component App() {
  clock = useClock({ read: () => now() })
  <p>{clock.value}</p>
}
```

A loader kept in an equation, not awaited:

```rx
-- reject: IO_IN_REACTIVE
import { fetchTodo } from "./api"
export default component App() {
  source id := 1
  p = fetchTodo(id)
  <p>{String(p)}</p>
}
```
