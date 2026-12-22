# S-action-8 — a write before the `await` waits for the work

Rules: AC-1, AC-1c, AC-1h, EF-8, R-12.

## Program

```rx
export default component App() {
  source open := true
  source error := ""
  source seen := ""
  action save(k: string) {
    onFlush(() => { error := "" })
    guess open := false
    try { let r = await fetch("save:" + k); seen := v => v + r } catch (e) { onFlush(() => { error := e.message }) }
  }
  <p>{open ? "open" : "shut"} {error} {seen}</p>
}
```

`onFlush` shows a write now, and the write stays; `guess` shows one now and
takes it back when the work ends. Neither waits for a request that never
answers. A plain `open := false` in the same place would: an action is one
change (AC-1), and a write before an `await` in it lands only when the body
ends.

## Frames

| instant | action                       | frame          |
| ------- | ---------------------------- | -------------- |
| 0       | mount                        | `open`         |
| 1       | handler `save("a")`          | `shut`         |
| 2       | reject "save:a" "offline"    | `open`         |
| 3       | (flush)                      | `open offline` |
| 4       | handler `save("b")`          | `shut offline` |
| 5       | (flush)                      | `shut`         |
| 6       | resolve "save:b" "B"         | `open B`       |

Instants 2 and 3 are one turn of the browser: the guess ends with the body,
and the `onFlush` callback runs right after (S-flush-1). At instant 5 the old
error is gone while `save:b` is still out.

## Rejected variants and advice

A plain write before an `await` of a declared action gets advice
(`WRITE_BEFORE_AWAIT`), never an error: a write that must land with the rest
is what an action is for.

```rx
-- accept
-- advice: WRITE_BEFORE_AWAIT
export default component App() {
  source open := true
  source error := ""
  action save() { error := ""; try { await fetch("save"); open := false } catch (e) { onFlush(() => { error := e.message }) } }
  <p>{open ? "open" : "shut"} {error}</p>
  <button onClick={() => { save() }}>save</button>
}
```

A write after the last `await` lands with what it waited for. One beside the
`catch` that awaits is after the last `await` of its own path.

```rx
-- accept
-- advice: none
export default component App() {
  source open := true
  source error := ""
  action save() { try { await fetch("save"); open := false } catch (e) { try { await fetch("report") } catch {}; error := e.message } }
  <p>{open ? "open" : "shut"} {error}</p>
  <button onClick={() => { save() }}>save</button>
}
```

The write of an action that does not await, called before the `await`, waits
like one written there. Called after it, it does not.

```rx
-- accept
-- advice: WRITE_BEFORE_AWAIT
export default component App() {
  source open := true
  source error := ""
  action clear() { error := "" }
  action save() { clear(); try { await fetch("save"); open := false } catch {} }
  <p>{open ? "open" : "shut"} {error}</p>
  <button onClick={() => { save() }}>save</button>
}
```

```rx
-- accept
-- advice: none
export default component App() {
  source open := true
  source error := ""
  action clear() { error := "" }
  action save() { try { await fetch("save"); clear() } catch {} }
  <p>{open ? "open" : "shut"} {error}</p>
  <button onClick={() => { save() }}>save</button>
}
```

A handler that starts an action that awaits is in its change, on the path
that starts it; an action that does not await holds nothing.

```rx
-- accept
-- advice: WRITE_BEFORE_AWAIT
export default component App() {
  source open := true
  source error := ""
  action save() { try { await fetch("save"); error := "" } catch {} }
  <p>{open ? "open" : "shut"} {error}</p>
  <button onClick={() => { open := false; save() }}>save</button>
}
```

```rx
-- accept
-- advice: none
export default component App() {
  source open := true
  source error := ""
  action save() { try { await fetch("save"); error := "" } catch {} }
  <p>{open ? "open" : "shut"} {error}</p>
  <button onClick={() => { if (open) { open := false } else { save() } }}>save</button>
}
```

```rx
-- accept
-- advice: none
export default component App() {
  source open := true
  source error := ""
  action save() { error := "" }
  <p>{open ? "open" : "shut"} {error}</p>
  <button onClick={() => { open := false; save() }}>save</button>
}
```

A source the run guesses as well shows at once, and the write under the guess
is the truth it settles on. A source the page's question reads starts the
question, which is what the action waits for.

```rx
-- accept
-- advice: none
export default component App() {
  source open := true
  source error := ""
  action save() { guess open := false; open := false; try { await fetch("save") } catch {} }
  <p>{open ? "open" : "shut"} {error}</p>
  <button onClick={() => { save() }}>save</button>
}
```

```rx
-- accept
-- advice: none
export default component App() {
  source id := 1
  row = await fetch("row:" + id) catch (e) => "none"
  action next() { id := 2; try { await fetch("log") } catch {} }
  <button onClick={() => { next() }}>{row}</button>
}
```

### A value computed from a source the same change moves

`last := n + 1; n := 2` reads `n` as the page shows it. The write of `n` is
held until the work ends, so a second click computes the same `last` again
(AC-1h). `latest n` is what the held write moves it to.

```rx
-- reject: LOST_UPDATE
export default component App() {
  source n := 1
  source last := 0
  action hit() { last := n + 1; n := 2; try { await fetch("hit") } catch {} }
  <button onClick={() => { hit() }}>{n} {last}</button>
}
```

```rx
-- reject: LOST_UPDATE
export default component App() {
  source n := 1
  source last := 0
  action move() { n := 2 }
  action hit() { last := n + 1; move(); try { await fetch("hit") } catch {} }
  <button onClick={() => { hit() }}>{n} {last}</button>
}
```

```rx
-- reject: LOST_UPDATE
export default component App() {
  source n := 1
  source last := 0
  next = n + 1
  action send() { try { await fetch("hit") } catch {} }
  <button onClick={() => { last := next; n := 2; send() }}>{n} {last}</button>
}
```

Not when nothing holds the write, when the two are never in one change, or
when the read is `latest`.

```rx
-- accept
export default component App() {
  source n := 1
  source last := 0
  action hit() { last := n + 1; n := 2 }
  <button onClick={() => { hit() }}>{n} {last}</button>
}
```

```rx
-- accept
export default component App() {
  source n := 1
  source last := 0
  action hit() { try { await fetch("hit") } catch {}; last := n + 1; n := 2 }
  <button onClick={() => { hit() }}>{n} {last}</button>
}
```

```rx
-- accept
export default component App() {
  source n := 1
  source last := 0
  action send() { try { await fetch("hit") } catch {} }
  <button onClick={() => { if (n > 1) { last := n + 1 } else { n := 2 }; send() }}>{n} {last}</button>
}
```

```rx
-- accept
export default component App() {
  source n := 1
  source last := 0
  action hit() { last := latest n + 1; n := 2; try { await fetch("hit") } catch {} }
  <button onClick={() => { hit() }}>{n} {last}</button>
}
```
