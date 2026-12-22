# S-action-27 — Two runs that overlap: what is written after the `await` waits too

Rules: AC-1, AC-1h, AC-3, W-6, MO-3.

## Modules

```rx
-- module: ./notices.rx
type Notice = { id: number; text: string }
export source notices: Notice[] key id := []
source last := 0
source seen := 0
export action notify(text: string) {
  let id = last + 1
  last := id
  notices := ns => [...ns, { id, text }]
}
export action count() { seen := v => v + 1 }
export action both(text: string) { notify(text) }
export source sending := false
export action hint() { guess sending := true }
export action clear() { onFlush(() => { seen := 0 }) }
export action mark() { affects seen }
```

## Program

```rx
import { count } from "./notices.rx"
export default component App() {
  source n := 0
  source m := 0
  source alone := 0
  source busy := false
  action go(k: string) {
    guess busy := true
    await fetch(k) catch (e) => ""
    n := v => v + 1
    m := latest m + 1
    count()
  }
  action apart(k: string) {
    await fetch(k) catch (e) => ""
    alone := alone + 1
  }
  <p>{n} {m} {alone} {busy ? "busy" : "free"}</p>
}
```

Two runs of `go` guess the same source, so they are one change, and it
lands when the later one ends. Before 2026-12-22 the checker took a write
after the last `await` to land at once, and accepted `n := n + 1` there:
both runs read the committed `n`, and two clicks counted one (plain Solid
does the same). `latest m` reads the value the change already holds, so it
counts both. `apart` shares nothing between its runs before the
`await`, so each lands by itself and its plain count is right.

## Frames

| instant | action                | frame       |
| ------- | --------------------- | ----------- |
| 0       | mount                 | `0 0 0 free`  |
| 1       | handler `go("k1")`    | `0 0 0 busy`  |
| 2       | handler `go("k2")`    | `0 0 0 busy`  |
| 3       | resolve "k1" "1"      | `0 0 0 busy`  |
| 4       | resolve "k2" "2"      | `2 2 0 free`  |
| 5       | handler `apart("a1")` | `2 2 0 free`  |
| 6       | handler `apart("a2")` | `2 2 0 free`  |
| 7       | resolve "a1" "1"      | `2 2 1 free`  |
| 8       | resolve "a2" "2"      | `2 2 2 free`  |

## Accepted variants

```rx
-- accept: called where nothing is held, the plain count is right
import { notify, both, notices } from "./notices.rx"
export default component App() {
  action later(k: string) {
    await fetch(k) catch (e) => ""
    notify("done")
  }
  <button onClick={() => { both("a") }}>{notices.length}</button>
  <button onClick={() => { later("k") }}>later</button>
}
```

```rx
-- accept: what an imported action writes in `onFlush`, or only `affects`, joins no runs
import { clear, mark } from "./notices.rx"
export default component App() {
  source n := 0
  action go(k: string) {
    clear()
    mark()
    await fetch(k) catch (e) => ""
    n := n + 1
  }
  <button onClick={() => { go("a") }}>{n}</button>
}
```

## Rejected variants

```rx
-- reject: LOST_UPDATE
-- a guess joins the two runs
export default component App() {
  source n := 0
  source busy := false
  action go(k: string) {
    guess busy := true
    await fetch(k) catch (e) => ""
    n := n + 1
  }
  <button onClick={() => { go("a") }}>{n}{busy ? "busy" : ""}</button>
}
```

```rx
-- reject: LOST_UPDATE
-- so does a write before the wait, made by an action it calls
export default component App() {
  source n := 0
  source asked := 0
  action ask() { asked := v => v + 1 }
  action go(k: string) {
    ask()
    await fetch(k) catch (e) => ""
    let next = n + 1
    n := next
  }
  <button onClick={() => { go("a") }}>{n}{asked}</button>
}
```

```rx
-- reject: LOST_UPDATE
-- computed from one source, which the same change moves on
export default component App() {
  source next := 1
  source shown := 0
  source busy := false
  action go(k: string) {
    guess busy := true
    await fetch(k) catch (e) => ""
    shown := next
    next := v => v + 1
  }
  <button onClick={() => { go("a") }}>{shown}{next}{busy ? "busy" : ""}</button>
}
```

```rx
-- reject: LOST_UPDATE
-- the same in an action of another module: its row says it `counts` what it computes from `last`
import { notify, notices } from "./notices.rx"
export default component App() {
  source busy := false
  action go(k: string) {
    guess busy := true
    await fetch(k) catch (e) => ""
    notify("done")
  }
  <button onClick={() => { go("a") }}>{notices.length}{busy ? "busy" : ""}</button>
}
```

```rx
-- reject: LOST_UPDATE
-- through a second action, held by the `await` after it
import { both, notices } from "./notices.rx"
export default component App() {
  action go(k: string) {
    both("asked")
    await fetch(k) catch (e) => ""
  }
  <button onClick={() => { go("a") }}>{notices.length}</button>
}
```

```rx
-- reject: LOST_UPDATE
-- a guess made by an action it calls joins the runs too
export default component App() {
  source n := 0
  source busy := false
  action start() { guess busy := true }
  action go(k: string) {
    start()
    await fetch(k) catch (e) => ""
    n := n + 1
  }
  <button onClick={() => { go("a") }}>{n}{busy ? "busy" : ""}</button>
}
```

```rx
-- reject: LOST_UPDATE
-- and one made by an action of another module: its row says `joins(["sending"])`
import { hint } from "./notices.rx"
export default component App() {
  source n := 0
  action go(k: string) {
    hint()
    await fetch(k) catch (e) => ""
    n := n + 1
  }
  <button onClick={() => { go("a") }}>{n}</button>
}
```

```rx
-- reject: LOST_UPDATE
-- or a plain write there: `joins(["seen"])`
import { count } from "./notices.rx"
export default component App() {
  source n := 0
  action go(k: string) {
    count()
    await fetch(k) catch (e) => ""
    n := n + 1
  }
  <button onClick={() => { go("a") }}>{n}</button>
}
```
