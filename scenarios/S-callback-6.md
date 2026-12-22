# S-callback-6 — A callback whose declared result admits a promise

Rules: R-io-5, MO-10j. A JS row's callback typed `(…) => T | Promise<T>`
(TanStack Query's `QueryFunction`) is consumed by the host whether it answers
a value or a promise, as one typed `(…) => Promise<T>` is. A function type's
result runs to the end of its union member, as in TypeScript: `() => A | B`
is one function answering `A | B`. The union was split at its `|`, so the
row read as `() => A` and every promise-returning closure was
`ASYNC_CALLBACK` (ports/tanstack-solid-query G5, 2026-12-13). A callback
typed `(…) => any` or `(…) => unknown` promises nothing about a promise, so a
closure answering one is still refused there.

## Modules

```rx
-- module: ./api.d.rx
export pure fn fetchItem(n: number): Promise<number>
export pure fn either(f: () => number | Promise<number>): number
export pure fn loose(f: () => unknown): number
export pure fn layer(ref options: { f: tracked (...args: any[]) => unknown | Promise<unknown> }): { v: pending any } instantiates
export pure fn layerAny(ref options: { f: tracked (...args: any[]) => any }): { v: pending any } instantiates
```

## Program

```rx
export default component App() {
  source n := 1
  <p>{n}</p>
}
```

## Frames

| instant | action | frame |
| --- | --- | --- |
| 0 | mount | `1` |

## Rejected variants

```rx
-- accept
import { either, fetchItem } from "./api"
export default component App() {
  source n := 1
  x = either(() => fetchItem(n))
  y = either(() => n + 1)
  <p>{x}{y}</p>
}
```

```rx
-- accept
import { layer, fetchItem } from "./api"
component C(props: { id: number }) {
  q = layer({ f: () => fetchItem(props.id) })
  <p>{q.v}</p>
}
export default component App() {
  {loading fallback { <p>…</p> } { <C id={1} /> }}
}
```

```rx
-- reject: ASYNC_CALLBACK
import { loose, fetchItem } from "./api"
export default component App() {
  source n := 1
  x = loose(() => fetchItem(n))
  <p>{x}</p>
}
```

```rx
-- reject: ASYNC_CALLBACK
import { layerAny, fetchItem } from "./api"
component C(props: { id: number }) {
  q = layerAny({ f: () => fetchItem(props.id) })
  <p>{q.v}</p>
}
export default component App() {
  {loading fallback { <p>…</p> } { <C id={1} /> }}
}
```
