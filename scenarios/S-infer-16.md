# S-infer-16 — an equation keeps its value until the change ends

Rules: AC-1d, W-4, H-10, E-1.

A write lands when its change ends (W-4), so what is computed from the source
also keeps its old value until then: an equation, and a `fn` that reads one.
Until 2026-12-23 only a read of the source itself was refused. `items :=
["a"]; sent := total` stored the total from before and said nothing.

## Modules

```rx
-- module: ./chart.d.rx
export pure fn chart(points: number[]): { redraw: () => void }
```

## Program

```rx
export default component App() {
  source items: string[] := []
  source sent := 0
  total = items.length
  action add(id: string) {
    let next = [...items, id]
    items := next
    sent := next.length
  }
  <button onClick={() => { add("a") }}>{total} {sent}</button>
}
```

## Frames

| instant | action             | frame |
| ------- | ------------------ | ----- |
| 0       | mount              | `0 0` |
| 1       | handler `add("a")` | `1 1` |
| 2       | handler `add("b")` | `2 2` |

## Rejected variants

Read before the write, or compute from what was written.

```rx
-- reject: STALE_OWN_READ
export default component App() {
  source items: string[] := []
  source sent := 0
  total = items.length
  fn count() => items.length
  <button onClick={() => { items := ["a"]; sent := total }}>{total} {sent}</button>
}
```

```rx
-- reject: STALE_OWN_READ
-- through an equation that reads an equation
export default component App() {
  source items: string[] := []
  source sent := 0
  total = items.length
  fn count() => items.length
  twice = total * 2
  <button onClick={() => { items := ["a"]; sent := twice }}>{total} {sent}</button>
}
```

```rx
-- reject: STALE_OWN_READ
-- the action called wrote it
export default component App() {
  source items: string[] := []
  source sent := 0
  total = items.length
  fn count() => items.length
  action add(id: string) { items := [...items, id] }
  <button onClick={() => { add("a"); sent := total }}>{total} {sent}</button>
}
```

```rx
-- reject: STALE_OWN_READ
export default component App() {
  source items: string[] := []
  source sent := 0
  total = items.length
  fn count() => items.length
  action add(id: string) { items := [...items, id] }
  <button onClick={() => { add("a"); sent := count() }}>{total} {sent}</button>
}
```

```rx
-- reject: STALE_OWN_READ
-- a field of a record of closures is the closure
export default component App() {
  source items: string[] := []
  source sent := 0
  total = items.length
  fn count() => items.length
  action add(id: string) { items := [...items, id] }
  action save() { sent := items.length }
  api = { add, save }
  <button onClick={() => { api.add("a"); api.save() }}>{total} {sent}</button>
}
```

```rx
-- reject: STALE_OWN_READ
-- twice in one change: both calls read the same `n`, so one is lost
export default component App() {
  source n := 0
  action set(v: number) { n := v }
  <button onClick={() => { set(n + 1); set(n + 1) }}>{n}</button>
}
```

## Rejected variants: what stands beside them (accepted)

```rx
-- accept: read first
export default component App() {
  source items: string[] := []
  source sent := 0
  total = items.length
  fn count() => items.length
  <button onClick={() => { let t = total; items := ["a"]; sent := t }}>{total} {sent}</button>
}
```

```rx
-- accept: another source
export default component App() {
  source items: string[] := []
  source sent := 0
  total = items.length
  fn count() => items.length
  <button onClick={() => { sent := 1; items := total > 0 ? [] : ["a"] }}>{total} {sent}</button>
}
```

```rx
-- accept: another field
export default component App() {
  source form := { name: "", age: 0 }
  source seen := 0
  older = form.age + 1
  <button onClick={() => { form.name := "a"; seen := older }}>{seen}</button>
}
```

```rx
-- accept: the flush ends the change before the read
export default component App() {
  source items: string[] := []
  source sent := 0
  total = items.length
  fn count() => items.length
  <button onClick={() => { onFlush(() => { items := ["a"] }); sent := total }}>{total} {sent}</button>
}
```

```rx
-- accept: a functional write is given the value as it stands
export default component App() {
  source n := 0
  action bump() { n := v => v + 1 }
  <button onClick={() => { bump(); bump() }}>{n}</button>
}
```

```rx
-- accept: a `try` that ends with an action that cannot fail is past failing
export default component App() {
  source items: string[] := []
  source note := ""
  total = items.length
  action clear() { items := [] }
  action go() { try { let r = await fetch("x"); note := r; clear() } catch (e) { note := `${total}` } }
  <button onClick={go}>{note}</button>
}
```

```rx
-- accept: a method of what a call answered may be anything
import { chart } from "./chart.js"
export default component App() {
  source points: number[] := []
  view = chart(points)
  <button onClick={() => { points := [...points, 1]; view.redraw() }}>{points.length}</button>
}
```
