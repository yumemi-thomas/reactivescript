# S-action-28 — An action that awaits, called in a larger change

Rules: AC-1, AC-1h, AC-3, W-6, MO-3.

## Modules

```rx
-- module: ./store.rx
export source count := 0
source rows: string[] := []
source busy := false
export action add(k: string) {
  await fetch(k) catch (e) => ""
  count := count + 1
}
export action load(k: string) {
  let t = await fetch(k) catch (e) => ""
  rows := [t]
}
export action guarded(k: string) {
  guess busy := true
  await fetch(k) catch (e) => ""
}
export action both(k: string) { load(k) }
export action asks(k: string) { let t = await fetch(k) catch (e) => "" }
export action after(k: string) {
  await fetch(k) catch (e) => ""
  guess busy := true
}
export action inside(k: string) {
  action {
    await fetch(k) catch (e) => ""
    count := count + 1
  }
}
export shown = rows.length + (busy ? 1 : 0)
```

`await save(k)` is over when the caller goes on, so it changes nothing for
what the caller writes last: as with any other `await`, that lands when the
body returns. What `save` wrote or guessed is the caller's, as if written
in its place, and two runs of the caller that overlap share it.

The other way round, what `save` writes last is not its own: it waits until
its caller ends. That is a moment where the caller does nothing more, but
two runs may be answered at once, by one promise a cache handed to both,
and then the second reads the count before the first has landed. So a count
at the end of an action that another one awaits is a function of the old
value, `n := v => v + 1`.

## Program

```rx
export default component App() {
  source n := 0
  source m := 0
  source busy := false
  action ask(k: string) { await fetch(k) catch (e) => "" }
  action alone(k: string) {
    await ask(k)
    n := n + 1
  }
  action add(k: string) {
    await fetch(k) catch (e) => ""
    m := v => v + 1
  }
  action shared(k: string) {
    guess busy := true
    await add(k)
  }
  <p>{n} {m} {busy ? "busy" : "free"}</p>
}
```

## Frames

| instant | action                 | frame      |
| ------- | ---------------------- | ---------- |
| 0       | mount                  | `0 0 free` |
| 1       | handler `alone("a1")`  | `0 0 free` |
| 2       | handler `alone("a2")`  | `0 0 free` |
| 3       | resolve "a1" "1"       | `1 0 free` |
| 4       | resolve "a2" "2"       | `2 0 free` |
| 5       | handler `shared("s1")` | `2 0 busy` |
| 6       | handler `shared("s2")` | `2 0 busy` |
| 7       | resolve "s1" "1"       | `2 0 busy` |
| 8       | resolve "s2" "2"       | `2 2 free` |

## Accepted variants

```rx
-- accept: one after the other, sharing nothing
export default component App() {
  source n := 0
  action save(k: string) { await fetch(k) catch (e) => "" }
  action go(k: string) {
    await save(k)
    await save(`${k}2`)
    n := n + 1
  }
  <button onClick={() => { go("a") }}>{n}</button>
}
```

```rx
-- accept: both at once, and waited for
export default component App() {
  source n := 0
  action save(k: string) { await fetch(k) catch (e) => "" }
  action go(k: string) {
    await Promise.all([save(k), save(`${k}2`)])
    n := n + 1
  }
  <button onClick={() => { go("a") }}>{n}</button>
}
```

```rx
-- accept: an imported action that writes and guesses nothing
import { asks } from "./store.rx"
export default component App() {
  source n := 0
  action go(k: string) {
    await asks(k)
    n := n + 1
  }
  <button onClick={() => { go("a") }}>{n}</button>
}
```

```rx
-- accept: an action that counts, started alone
import { add, count } from "./store.rx"
export default component App() {
  source n := 0
  action save(k: string) {
    await fetch(k) catch (e) => ""
    n := n + 1
  }
  <button onClick={() => { save("a") }}>{n}</button>
  <button onClick={() => { add("a") }}>{count}</button>
}
```

## Rejected variants

In each, two quick clicks can count one, in plain Solid too.

```rx
-- reject: LOST_UPDATE
-- the caller waits for more
export default component App() {
  source n := 0
  action save(k: string) {
    await fetch(k) catch (e) => ""
    n := n + 1
  }
  action go(k: string) {
    await save(k)
    await fetch(`${k}2`) catch (e) => ""
  }
  <button onClick={() => { go("a") }}>{n}</button>
}
```

```rx
-- reject: LOST_UPDATE
-- the caller guessed first
export default component App() {
  source n := 0
  source busy := false
  action save(k: string) {
    await fetch(k) catch (e) => ""
    n := n + 1
  }
  action go(k: string) {
    guess busy := true
    await save(k)
  }
  <button onClick={() => { go("a") }}>{n}</button>
}
```

```rx
-- reject: LOST_UPDATE
-- the caller wrote first, and does not wait
export default component App() {
  source n := 0
  source busy := false
  action save(k: string) {
    await fetch(k) catch (e) => ""
    n := n + 1
  }
  action go(k: string) {
    busy := true
    save(k)
  }
  <button onClick={() => { go("a") }}>{n}</button>
}
```

```rx
-- reject: LOST_UPDATE
-- a handler is a caller too
export default component App() {
  source n := 0
  source busy := false
  action save(k: string) {
    await fetch(k) catch (e) => ""
    n := n + 1
  }
  <button onClick={() => { busy := true; save("a") }}>{n}</button>
}
```

```rx
-- reject: LOST_UPDATE
-- beside another action
export default component App() {
  source n := 0
  action save(k: string) {
    await fetch(k) catch (e) => ""
    n := n + 1
  }
  action other(k: string) { await fetch(k) catch (e) => "" }
  action go(k: string) {
    save(k)
    other(`${k}2`)
  }
  <button onClick={() => { go("a") }}>{n}</button>
}
```

```rx
-- reject: LOST_UPDATE
-- turn after turn
export default component App() {
  source n := 0
  action save(k: string) {
    await fetch(k) catch (e) => ""
    n := n + 1
  }
  action go(k: string) {
    for (const x of [k, `${k}2`]) { await save(x) }
  }
  <button onClick={() => { go("a") }}>{n}</button>
}
```

```rx
-- reject: LOST_UPDATE
-- through an action between them
export default component App() {
  source n := 0
  source busy := false
  action save(k: string) {
    await fetch(k) catch (e) => ""
    n := n + 1
  }
  action mid(k: string) { await save(k) }
  action go(k: string) {
    guess busy := true
    await mid(k)
  }
  <button onClick={() => { go("a") }}>{n}</button>
}
```

```rx
-- reject: LOST_UPDATE
-- an inline action
export default component App() {
  source n := 0
  source busy := false
  action go(k: string) {
    busy := true
    action {
      await fetch(k) catch (e) => ""
      n := n + 1
    }
  }
  <button onClick={() => { go("a") }}>{n}</button>
}
```

```rx
-- reject: LOST_UPDATE
-- what the awaited action guesses is shared by the two runs
export default component App() {
  source n := 0
  source busy := false
  action save(k: string) {
    guess busy := true
    await fetch(k) catch (e) => ""
  }
  action go(k: string) {
    await save(k)
    n := n + 1
  }
  <button onClick={() => { go("a") }}>{n}</button>
}
```

```rx
-- reject: LOST_UPDATE
-- what it writes last waits for the caller's next `await`, and is shared
export default component App() {
  source n := 0
  source busy := false
  action save(k: string) {
    await fetch(k) catch (e) => ""
    busy := true
  }
  action go(k: string) {
    await save(k)
    await fetch(`${k}2`) catch (e) => ""
    n := n + 1
  }
  <button onClick={() => { go("a") }}>{n}</button>
}
```

```rx
-- reject: LOST_UPDATE
-- it starts work it does not wait for, which holds the change open
export default component App() {
  source n := 0
  action other(k: string) { await fetch(`${k}2`) catch (e) => "" }
  action save(k: string) {
    other(k)
    await fetch(k) catch (e) => ""
  }
  action go(k: string) {
    await save(k)
    n := n + 1
  }
  <button onClick={() => { go("a") }}>{n}</button>
}
```

```rx
-- reject: LOST_UPDATE
-- the caller only waits: one promise may answer two runs at once
export default component App() {
  source n := 0
  source busy := false
  action save(k: string) {
    await fetch(k) catch (e) => ""
    n := n + 1
  }
  action go(k: string) {
    await save(k)
  }
  <button onClick={() => { go("a") }}>{n}</button>
}
```

```rx
-- reject: LOST_UPDATE
-- what it starts after the call holds it too
export default component App() {
  source n := 0
  action save(k: string) {
    await fetch(k) catch (e) => ""
    n := n + 1
  }
  action other(k: string) { await fetch(k) catch (e) => "" }
  action go(k: string) {
    await save(k)
    other(`${k}2`)
  }
  <button onClick={() => { go("a") }}>{n}</button>
}
```

An imported action says it in its signature: `counts` in `state(…)` what it computes
from its old value, `joins([…])` what it writes or guesses, and `strays` that it starts work it does not wait for.

```rx
-- reject: LOST_UPDATE
-- an imported action that counts, after a guess
import { add, count } from "./store.rx"
export default component App() {
  source n := 0
  source busy := false
  action go(k: string) {
    guess busy := true
    await add(k)
  }
  <button onClick={() => { go("a") }}>{n} {count}</button>
}
```

```rx
-- reject: LOST_UPDATE
-- an imported action that guesses
import { guarded, shown } from "./store.rx"
export default component App() {
  source n := 0
  action go(k: string) {
    await guarded(k)
    n := n + 1
  }
  <button onClick={() => { go("a") }}>{n} {shown}</button>
}
```

```rx
-- reject: LOST_UPDATE
-- an imported action that starts what it does not wait for
import { both, shown } from "./store.rx"
export default component App() {
  source n := 0
  action go(k: string) {
    await both(k)
    n := n + 1
  }
  <button onClick={() => { go("a") }}>{n} {shown}</button>
}
```

```rx
-- reject: LOST_UPDATE
-- an imported action that guesses after its `await`
import { after, shown } from "./store.rx"
export default component App() {
  source n := 0
  action go(k: string) {
    await after(k)
    await fetch(`${k}2`) catch (e) => ""
    n := n + 1
  }
  <button onClick={() => { go("a") }}>{n} {shown}</button>
}
```

```rx
-- reject: LOST_UPDATE
-- an imported action that writes after its `await`
import { load, shown } from "./store.rx"
export default component App() {
  source n := 0
  action go(k: string) {
    await load(k)
    n := n + 1
  }
  <button onClick={() => { go("a") }}>{n} {shown}</button>
}
```

```rx
-- reject: LOST_UPDATE
-- an imported action that counts in an inline one
import { inside, count } from "./store.rx"
export default component App() {
  source busy := false
  action go(k: string) {
    busy := true
    inside(k)
  }
  <button onClick={() => { go("a") }}>{count} {busy ? "busy" : ""}</button>
}
```
