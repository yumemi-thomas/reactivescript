# S-action-9 — a write waits for work started beside it, wherever the work starts

Rules: AC-1, AC-1c, AC-1h, EF-8. S-action-8 has a write before an `await` in the same action.
Here the work is an inline `action`, or it is on the other side of a
component: an action the parent gives, or a write the parent makes when the
component calls it.

## Program

```rx
component Form(props: { onClose: () => void }) {
  action save(k: string) { props.onClose(); try { await fetch(k) } catch {} }
  action now(k: string) { onFlush(() => { props.onClose() }); try { await fetch(k) } catch {} }
  <i>form</i>
}
export default component App() {
  source open := true
  source n := 0
  <p>{open ? "open" : "shut"} {n}<Form onClose={() => { open := false }} /></p>
}
```

## Frames

| instant | action                                                              | frame         |
| ------- | ------------------------------------------------------------------- | ------------- |
| 0       | mount                                                               | `open 0form`  |
| 1       | handler `save("a")`                                                 | `open 0form`  |
| 2       | resolve "a" "A"                                                     | `shut 0form`  |
| 3       | handler `open := true`                                              | `open 0form`  |
| 4       | handler `now("b")`                                                  | `open 0form`  |
| 5       | (flush)                                                             | `shut 0form`  |
| 6       | resolve "b" "B"                                                     | `shut 0form`  |
| 7       | handler `n := 1; action { try { await fetch("c") } catch {} }`      | `shut 0form`  |
| 8       | resolve "c" "C"                                                     | `shut 1form`  |

At instant 1 the parent's `open := false` is in the action's change, so the
form stays until the work ends. `onFlush` takes the call out of it: the form is gone at instant 5, in the same turn of
the browser as the click (S-flush-1), with `b` still out. A write beside an
inline `action` that awaits is in its change too (instant 7).

## Rejected variants and advice

An inline `action` that awaits, before or after the write:

```rx
-- accept
-- advice: WRITE_BEFORE_AWAIT
export default component App() {
  source open := true
  <button onClick={() => { open := false; action { try { await fetch("save") } catch {} } }}>{open ? "open" : "shut"}</button>
}
```

```rx
-- accept
-- advice: WRITE_BEFORE_AWAIT
export default component App() {
  source open := true
  <button onClick={() => { action { try { await fetch("save") } catch {} } open := false }}>{open ? "open" : "shut"}</button>
}
```

Not one that does not await, and not a write in `onFlush`:

```rx
-- accept
-- advice: none
export default component App() {
  source open := true
  <button onClick={() => { open := false; action { log("saved") } }}>{open ? "open" : "shut"}</button>
}
```

```rx
-- accept
-- advice: none
export default component App() {
  source open := true
  <button onClick={() => { onFlush(() => { open := false }); action { try { await fetch("save") } catch {} } }}>{open ? "open" : "shut"}</button>
}
```

An action that awaits, given as a prop: itself, or a function that starts it.

```rx
-- accept
-- advice: WRITE_BEFORE_AWAIT
component Form(props: { onSave: () => void; onClose: () => void }) {
  source open := true
  source got := ""
  action idle() {}
  <p>{open ? "open" : "shut"} {got}</p>
  <button onClick={() => { open := false; props.onSave() }}>go</button>
}
export default component App() {
  source shown := true
  source name := "a"
  action save() { try { await fetch("save"); name := "saved" } catch {} }
  action rename() { name := "b" }
  <div>{shown ? 1 : 2}{name}<Form onSave={save} onClose={() => {}} /></div>
}
```

```rx
-- accept
-- advice: WRITE_BEFORE_AWAIT
component Form(props: { onSave: () => void; onClose: () => void }) {
  source open := true
  source got := ""
  action idle() {}
  <p>{open ? "open" : "shut"} {got}</p>
  <button onClick={() => { open := false; props.onSave() }}>go</button>
}
export default component App() {
  source shown := true
  source name := "a"
  action save() { try { await fetch("save"); name := "saved" } catch {} }
  action rename() { name := "b" }
  <div>{shown ? 1 : 2}{name}<Form onSave={() => save()} onClose={() => {}} /></div>
}
```

```rx
-- accept
-- advice: WRITE_BEFORE_AWAIT
-- advice: WRITE_BEFORE_AWAIT
component Form(props: { onSave: () => void; onClose: () => void }) {
  source open := true
  source got := ""
  action idle() {}
  <p>{open ? "open" : "shut"} {got}</p>
  <button onClick={() => { open := false; props.onSave() }}>go</button>
}
export default component App() {
  source shown := true
  source name := "a"
  action save() { try { await fetch("save"); name := "saved" } catch {} }
  action rename() { name := "b" }
  <div>{shown ? 1 : 2}{name}<Form onSave={() => { name := "c"; save() }} onClose={() => {}} /></div>
}
```

```rx
-- accept
-- advice: WRITE_BEFORE_AWAIT
component Form(props: { onSave: () => void; onClose: () => void }) {
  source open := true
  source got := ""
  action submit() { props.onSave() }
  <p>{open ? "open" : "shut"} {got}</p>
  <button onClick={() => { open := false; submit() }}>go</button>
}
export default component App() {
  source shown := true
  source name := "a"
  action save() { try { await fetch("save"); name := "saved" } catch {} }
  action rename() { name := "b" }
  <div>{shown ? 1 : 2}{name}<Form onSave={save} onClose={() => {}} /></div>
}
```

And one that does not await holds nothing:

```rx
-- accept
-- advice: none
component Form(props: { onSave: () => void; onClose: () => void }) {
  source open := true
  source got := ""
  action idle() {}
  <p>{open ? "open" : "shut"} {got}</p>
  <button onClick={() => { open := false; props.onSave() }}>go</button>
}
export default component App() {
  source shown := true
  source name := "a"
  action save() { try { await fetch("save"); name := "saved" } catch {} }
  action rename() { name := "b" }
  <div>{shown ? 1 : 2}{name}<Form onSave={rename} onClose={() => {}} /></div>
}
```

```rx
-- accept
-- advice: none
component Form(props: { onSave: () => void; onClose: () => void }) {
  source open := true
  source got := ""
  action idle() {}
  <p>{open ? "open" : "shut"} {got}</p>
  <button onClick={() => { open := false; props.onSave() }}>go</button>
}
export default component App() {
  source shown := true
  source name := "a"
  action save() { try { await fetch("save"); name := "saved" } catch {} }
  action rename() { name := "b" }
  <div>{shown ? 1 : 2}{name}<Form onSave={() => { name := "c" }} onClose={() => {}} /></div>
}
```

```rx
-- accept
-- advice: none
component Form(props: { onSave: () => void; onClose: () => void }) {
  source open := true
  source got := ""
  action idle() {}
  <p>{open ? "open" : "shut"} {got}</p>
  <button onClick={() => { if (open) { open := false } else { props.onSave() } }}>go</button>
}
export default component App() {
  source shown := true
  source name := "a"
  action save() { try { await fetch("save"); name := "saved" } catch {} }
  action rename() { name := "b" }
  <div>{shown ? 1 : 2}{name}<Form onSave={save} onClose={() => {}} /></div>
}
```

```rx
-- accept
-- advice: none
component Form(props: { onSave: () => void; onClose: () => void }) {
  source open := true
  source got := ""
  action idle() {}
  <p>{open ? "open" : "shut"} {got}</p>
  <button onClick={() => { onFlush(() => { open := false }); props.onSave() }}>go</button>
}
export default component App() {
  source shown := true
  source name := "a"
  action save() { try { await fetch("save"); name := "saved" } catch {} }
  action rename() { name := "b" }
  <div>{shown ? 1 : 2}{name}<Form onSave={save} onClose={() => {}} /></div>
}
```

The parent's own write, when the component calls it before an `await`:

```rx
-- accept
-- advice: WRITE_BEFORE_AWAIT
component Form(props: { onSave: () => void; onClose: () => void }) {
  source open := true
  source got := ""
  action go() { props.onClose(); try { await fetch("x") } catch {} }
  <p>{open ? "open" : "shut"} {got}</p>
  <button onClick={() => { go() }}>go</button>
}
export default component App() {
  source shown := true
  source name := "a"
  action save() { try { await fetch("save"); name := "saved" } catch {} }
  action rename() { name := "b" }
  <div>{shown ? 1 : 2}{name}<Form onSave={rename} onClose={() => { shown := false }} /></div>
}
```

```rx
-- accept
-- advice: none
component Form(props: { onSave: () => void; onClose: () => void }) {
  source open := true
  source got := ""
  action go() { onFlush(() => { props.onClose() }); try { await fetch("x") } catch {} }
  <p>{open ? "open" : "shut"} {got}</p>
  <button onClick={() => { go() }}>go</button>
}
export default component App() {
  source shown := true
  source name := "a"
  action save() { try { await fetch("save"); name := "saved" } catch {} }
  action rename() { name := "b" }
  <div>{shown ? 1 : 2}{name}<Form onSave={rename} onClose={() => { shown := false }} /></div>
}
```

```rx
-- accept
-- advice: none
component Form(props: { onSave: () => void; onClose: () => void }) {
  source open := true
  source got := ""
  action go() { try { await fetch("x"); props.onClose() } catch {} }
  <p>{open ? "open" : "shut"} {got}</p>
  <button onClick={() => { go() }}>go</button>
}
export default component App() {
  source shown := true
  source name := "a"
  action save() { try { await fetch("save"); name := "saved" } catch {} }
  action rename() { name := "b" }
  <div>{shown ? 1 : 2}{name}<Form onSave={rename} onClose={() => { shown := false }} /></div>
}
```

```rx
-- accept
-- advice: none
component Form(props: { onSave: () => void; onClose: () => void }) {
  source open := true
  source got := ""
  action go() { props.onClose() }
  <p>{open ? "open" : "shut"} {got}</p>
  <button onClick={() => { go() }}>go</button>
}
export default component App() {
  source shown := true
  source name := "a"
  action save() { try { await fetch("save"); name := "saved" } catch {} }
  action rename() { name := "b" }
  <div>{shown ? 1 : 2}{name}<Form onSave={rename} onClose={() => { shown := false }} /></div>
}
```

### A write after the `await`, in a `catch`, a `finally` or after the `try`

`last := n + 1` waits with the action; `n := 2` after the `await` lands in
what comes next, so the two are not in one change and no second click reads an
`n` this one moved and did not show (AC-1h). It is so on every way out of the
`try`.

```rx
-- accept
export default component App() {
  source n := 1
  source last := 0
  action hit() { last := n + 1; try { await fetch("hit"); n := 2 } catch {} }
  <button onClick={() => { hit() }}>{n} {last}</button>
}
```

```rx
-- accept
export default component App() {
  source n := 1
  source last := 0
  action hit() { last := n + 1; try { await fetch("hit") } catch {}; n := 2 }
  <button onClick={() => { hit() }}>{n} {last}</button>
}
```

```rx
-- accept
export default component App() {
  source n := 1
  source last := 0
  action hit() { last := n + 1; try { await fetch("hit") } catch { n := 2 } }
  <button onClick={() => { hit() }}>{n} {last}</button>
}
```

```rx
-- accept
export default component App() {
  source n := 1
  source last := 0
  action hit() { last := n + 1; try { await fetch("hit") } catch {} finally { n := 2 } }
  <button onClick={() => { hit() }}>{n} {last}</button>
}
```

Both are held where one way through reaches the two with no `await` between
them, and a later one holds them: in the same step, where the `try` can fail
before its `await`, and where one arm skips it.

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
  action hit() { last := n + 1; try { n := 2; await fetch("hit") } catch {} }
  <button onClick={() => { hit() }}>{n} {last}</button>
}
```

```rx
-- reject: LOST_UPDATE
export default component App() {
  source n := 1
  source last := 0
  action hit() { last := n + 1; try { if (last > 3) { throw Error("no") } await fetch("hit") } catch { n := 2; try { await fetch("more") } catch {} } }
  <button onClick={() => { hit() }}>{n} {last}</button>
}
```

```rx
-- reject: LOST_UPDATE
export default component App() {
  source n := 1
  source last := 0
  action hit() { last := n + 1; if (last > 3) { try { await fetch("hit") } catch {} } n := 2; try { await fetch("more") } catch {} }
  <button onClick={() => { hit() }}>{n} {last}</button>
}
```
