# S-infer-9 — a held write across modules, props and parameters

Rules: AC-1h, AC-1, H-10, W-6, MO-3, MO-3a.

`LOST_UPDATE` (S-infer-8) needs to know whether a call launches an action
that awaits, because such a launch holds the writes of the run that makes it.
That knowledge travels with the action's value. An action's signature row says
`awaits`, an instance's field says `"awaits":true`, and an arrow is known by
what it calls. Some runs call a function they were given (a prop or a
parameter) while one of their writes is also written as a read-modify-write.
Such a run leaves an obligation: what is given there must not await. The
obligation is `nowait` on the component's or action's signature, and it is
checked wherever an argument is given. A value that reaches a write through
an action's parameter (`set(n + 1)` with `action set(v) { n := v }`) is
read and written by the caller.

## Modules

```rx
-- module: ./store.rx
source total := 0
export action save(x: string) {
  let r = await fetch(x) catch (e) => ""
}
export action quick(x: string) {
  let n = x.length
}
export action run(f: () => void) {
  total := total + 1
  f()
}
export fn count() { total }
```

```rx
-- module: ./index.rx
export { save, quick } from "./store.rx"
```

```rx
-- module: ./counter.rx
export component Counter(props: { onBump: () => void; label: string }) {
  source n := 0
  <button onClick={() => { n := n + 1; props.onBump() }}>{props.label}: {n}</button>
}
export component Wrap(props: { onBump: () => void }) {
  <Counter label="w" onBump={props.onBump} />
}
```

```rx
-- module: ./cart.rx
export fn cart(start: number) {
  source items := start
  action add() {
    items := v => v + 1
    let r = await fetch("add") catch (e) => ""
  }
  action touch() { items := v => v + 1 }
  { items, add, touch }
}
```

## Program

```rx
import { save } from "./index.rx"
import { cart } from "./cart.rx"
export default component App() {
  c = cart(0)
  source likes := 0
  action like(x: string) {
    likes := v => v + 1
    save(x)
  }
  <button onClick={() => { like("a") }}>likes: {likes} items: {c.items}</button>
}
```

## Frames

| instant | action              | frame               |
| ------- | ------------------- | ------------------- |
| 0       | mount               | `likes: 0 items: 0` |
| 1       | handler `like("a")` | `likes: 0 items: 0` |
| 2       | handler `like("b")` | `likes: 0 items: 0` |
| 3       | resolve "a" "ok"    | `likes: 0 items: 0` |
| 4       | resolve "b" "ok"    | `likes: 2 items: 0` |

`like` launches `save`, imported through a re-export, and `save` awaits,
so `like`'s write is held with it. The write is functional, so the second
like applies to the first one's held value. Once both have landed the
count is 2.

## Rejected variants

```rx
-- reject: LOST_UPDATE
import { save } from "./index.rx"
export default component App() {
  source likes := 0
  <button onClick={() => { likes := likes + 1; save("a") }}>likes: {likes}</button>
}
```

An imported action, through a re-export. The row says `awaits`, so the
handler's write is held until `save` ends, and a second click reads the
committed value.

```rx
-- reject: LOST_UPDATE
import { cart } from "./cart.rx"
export default component App() {
  c = cart(0)
  source n := 0
  <button onClick={() => { n := n + 1; c.add() }}>{n} {c.items}</button>
}
```

An instance's field. `cart`'s value carries `"awaits":true` on `add`.

```rx
-- reject: LOST_UPDATE
import { save } from "./index.rx"
import { Counter } from "./counter.rx"
export default component App() {
  <Counter label="x" onBump={() => { save("a") }} />
}
```

A callback prop. `Counter` writes `n` as a read-modify-write and calls
`props.onBump` in the same run, so its signature says
`nowait([["","onBump"]])`. This arrow launches `save`, which awaits, so the
arrow would hold `Counter`'s write.

```rx
-- reject: LOST_UPDATE
import { cart } from "./cart.rx"
import { Wrap } from "./counter.rx"
export default component App() {
  c = cart(0)
  <Wrap onBump={c.add} />
}
```

The obligation is forwarded. `Wrap` passes its own prop on to `Counter`,
so `Wrap` carries the same `nowait`.

```rx
-- reject: LOST_UPDATE
import { run, save } from "./store.rx"
export default component App() {
  <button onClick={() => { run(() => { save("a") }) }}>go</button>
}
```

A higher-order parameter, across a module. `run` writes `total` as a
read-modify-write and calls `f` in the same run, so its row says
`nowait([0])`.

```rx
-- reject: LOST_UPDATE
export default component App() {
  source n := 0
  action keep(f: () => void) {
    n := n + 1
    f()
  }
  action go() {
    let r = await fetch("x") catch (e) => ""
  }
  <button onClick={() => { keep(go) }}>{n}</button>
}
```

A higher-order parameter in the same module.

```rx
-- reject: LOST_UPDATE
export default component App() {
  source n := 0
  action set(v: number) {
    n := v
    let r = await fetch("x") catch (e) => ""
  }
  <button onClick={() => { set(n + 1) }}>{n}</button>
}
```

A setter through a parameter. `set` writes what it is given to `n` and
holds that write until its `fetch` lands, so `set(n + 1)` computes from the
committed `n`. Two clicks give 1.

```rx
-- reject: LOST_UPDATE
export default component App() {
  source n := 0
  action put(v: number) { n := v }
  action set(v: number) {
    put(v)
    let r = await fetch("x") catch (e) => ""
  }
  <button onClick={() => { set(n + 1) }}>{n}</button>
}
```

The same, through two actions: `set` passes its parameter on to `put`.

```rx
-- accept
import { quick } from "./index.rx"
import { cart } from "./cart.rx"
import { Counter, Wrap } from "./counter.rx"
import { run } from "./store.rx"
export default component App() {
  c = cart(0)
  source n := 0
  source m := 0
  source tags := { a: 0, b: 0 }
  action set(v: number) {
    n := v
    let r = await fetch("x") catch (e) => ""
  }
  action bump(f: (v: number) => number) {
    n := f
    let r = await fetch("x") catch (e) => ""
  }
  action later() {
    tags.a := v => v + 1
    let r = await fetch("x") catch (e) => ""
  }
  <div>
    <button onClick={() => { m := m + 1; quick("a") }}>quick</button>
    <button onClick={() => { m := m + 1; c.touch() }}>touch</button>
    <button onClick={() => { set(5) }}>set</button>
    <button onClick={() => { bump(v => v + 1) }}>bump</button>
    <button onClick={() => { later() }}>later</button>
    <button onClick={() => { tags.b := tags.b + 1 }}>{tags.a} {tags.b}</button>
    <button onClick={() => { run(() => { quick("a") }) }}>run</button>
    <Counter label="x" onBump={() => { quick("a") }} />
    <Wrap onBump={c.touch} />
  </div>
}
```

These stay legal: an action that does not await (`quick`, an instance's
`touch`), a constant passed to a setter, a function the action applies with
a functional write, a read-modify-write of another key (`tags.b` while
`tags.a` is held), and callbacks that launch nothing that awaits.
