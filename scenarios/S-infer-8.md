# S-infer-8 — a write that reads its own source under a hold is functional

Rules: AC-1h, AC-1i, EF-3a, W-6, AC-1, H-10, R-9.

## Modules

```rx
-- module: ./api.d.rx
export fn load(id: number): Promise<string>
```

## Program

```rx
export default component App() {
  source likes := 0
  source seq := 0
  source total := 0
  action like(x: string) {
    likes := v => v + 1
    let r = await fetch(x) catch (e) => ""
  }
  action add(x: string) {
    seq := v => v + 1
    like(x)
  }
  action after(x: string) {
    let r = await fetch(x) catch (e) => ""
    total := total + 10
  }

  <button onClick={() => { like("a") }}>likes: {likes} seq: {seq} total: {total}</button>
}
```

## Frames

| instant | action                | frame               |
| ------- | --------------------- | ------------------- |
| 0       | mount                 | `likes: 0 seq: 0 total: 0`   |
| 1       | handler `like("a")`   | `likes: 0 seq: 0 total: 0`   |
| 2       | handler `like("b")`   | `likes: 0 seq: 0 total: 0`   |
| 3       | resolve "a" "ok"      | `likes: 0 seq: 0 total: 0`   |
| 4       | resolve "b" "ok"      | `likes: 2 seq: 0 total: 0`   |
| 5       | handler `add("c")`    | `likes: 2 seq: 0 total: 0`   |
| 6       | resolve "c" "ok"      | `likes: 3 seq: 1 total: 0`   |
| 7       | handler `after("d")`  | `likes: 3 seq: 1 total: 0`   |
| 8       | resolve "d" "ok"      | `likes: 3 seq: 1 total: 10`  |

Two likes are out at once. Each holds its increment until its work ends
(AC-1), and both increments are functional, so the second applies to the
first's held value: when both have landed the count is 2. `add` launches
`like`, which awaits, so `add`'s own write is held with it. `after` writes
`total` after its last `await`: the write lands when the body returns and
holds nothing, and no other action holds `total`, so it may read it.

## Rejected variants

```rx
-- reject: LOST_UPDATE
export default component App() {
  source likes := 0
  action like(x: string) {
    likes := likes + 1
    let r = await fetch(x) catch (e) => ""
  }
  <button onClick={() => { like("a") }}>likes: {likes}</button>
}
```

The increment is held until the `fetch` lands. A second click reads the
committed 0 and holds 1 too: two likes, one counted. Plain Solid 2.0.5
does the same (three quick clicks show 1).

```rx
-- reject: LOST_UPDATE
export default component App() {
  source likes := 0
  action like(x: string) {
    likes := v => v + 1
    let r = await fetch(x) catch (e) => ""
  }
  <div>
    <button onClick={() => { like("a") }}>like</button>
    <button onClick={() => { likes := likes + 10 }}>likes: {likes}</button>
  </div>
}
```

The plain handler reads `likes` as committed while a like holds its
increment, and writes over it.

```rx
-- reject: LOST_UPDATE
export default component App() {
  source seq := 0
  action persist(x: string) {
    let r = await fetch(x) catch (e) => ""
  }
  <button onClick={() => { seq := seq + 1; persist("a") }}>seq: {seq}</button>
}
```

The handler launches an action that awaits, so its own write is that
action's change, held until it ends (AC-1).

```rx
-- reject: LOST_UPDATE
export default component App() {
  source items: string[] := []
  action save(x: string) {
    let r = await fetch(x) catch (e) => ""
  }
  action add(x: string) {
    items := [...items, x]
    save(x)
  }
  <button onClick={() => { add("a") }}>{items.length}</button>
}
```

Through a called action: `add` launches `save`, which awaits.

```rx
-- reject: LOST_UPDATE
export default component App() {
  source likes := 0
  action like(x: string) {
    let r = await fetch(x) catch (e) => ""
    let n = likes + 1
    likes := n
    let s = await fetch(x + "!") catch (e) => ""
  }
  <button onClick={() => { like("a") }}>likes: {likes}</button>
}
```

Between two `await`s, through a local: the write is held by the second.

```rx
-- reject: PROMISE_CALLBACK
import { load } from "./api.js"
export default component App() {
  source text := ""
  source id := 1
  effect (id) { load($0).then(r => { text := r }) }
  <button onClick={() => { id := v => v + 1 }}>{text}</button>
}
```

The callback runs whenever its promise settles: the answer for 1 can land
after the answer for 2 and stay on screen.

```rx
-- reject: AWAIT_IN_EFFECT
import { load } from "./api.js"
export default component App() {
  source text := ""
  source id := 1
  effect (id) { try { let r = await load($0); text := r } catch (e) { log(e) } }
  <button onClick={() => { id := v => v + 1 }}>{text}</button>
}
```

An apply block does not suspend (EF-3a). Both emitters lowered this
`await` to the bare call, so `text` was written with the promise.

```rx
-- accept
import { load } from "./api.js"
export default component App() {
  source text := ""
  source id := 1
  source tags: { a: number; b: number } := { a: 0, b: 0 }
  action show(n: number) { try { let r = await load(n); text := r } catch (e) { log(e) } }
  action bumpA(x: string) {
    tags.a := v => v + 1
    let r = await fetch(x) catch (e) => ""
  }
  effect (id) { show($0) }
  <div>
    <button onClick={() => { id := v => v + 1; bumpA("a") }}>{text}</button>
    <button onClick={() => { tags.b := tags.b + 1 }}>{tags.a} {tags.b}</button>
  </div>
}
```

Accepted: the effect launches an action instead of awaiting; `tags.b` is
read and written where only `tags.a` is held (keys, as AC-1d).

A cleanup function returned by an action arrives inside a promise. The effect
cannot register it in time for disposal.

```rx
-- reject: AWAIT_IN_EFFECT
export default component App() {
  action watch() { return () => {} }
  effect () { return watch() }
  <p />
}
```

An action's value stays fixed. Probe the affected source for progress.

```rx
-- accept
-- advice: PENDING_ACTION
export default component App() {
  source status := "idle"
  action submit() {
    affects status
    try { await fetch("save"); status := "saved" } catch { status := "failed" }
  }
  <button onClick={submit} disabled={pending? submit}>{status}</button>
}
```

```rx
-- accept
-- advice: none
export default component App() {
  source status := "idle"
  action submit() {
    affects status
    try { await fetch("save"); status := "saved" } catch { status := "failed" }
  }
  <button onClick={submit} disabled={pending? status}>{status}</button>
}
```
