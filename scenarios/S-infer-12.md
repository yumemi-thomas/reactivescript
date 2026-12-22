# S-infer-12 — a held write through callbacks a JS host calls

Rules: AC-1h, MO-10g, MO-3a, D-7.

A JS host never holds a write itself (only `.rx` actions hold, AC-1), but it
calls what it is given. Two ways that reach a hold the checker could not see
before:

- A function that runs a given function now (its value says so, MO-3a)
  launches what that function launches. `runNow(save)` in a handler holds
  the handler's writes when `save` awaits, exactly as `save()` would.
- Callbacks a JS host is given together — the `handler` props of one JS
  component's application, or the `handler` arguments and callback fields
  of one JS call — may be called by the host in one event, and so in one
  change (D-7). When one of them launches an action that awaits, the writes
  of the others are held with it: a read-modify-write of the same source
  anywhere is then `LOST_UPDATE`. The checker cannot know the host calls
  them apart, so it assumes it may not; the fix that keeps the integration
  is the functional write (W-6).

## Modules

```rx
-- module: ./host.d.rx
export fn runNow(f: () => void): void
export fn later(f: handler () => void): void
export fn listen(onChange: handler (v: number) => void, onDone: handler () => void): void
export fn watch(opts: { onChange: handler (v: number) => void; onDone: handler () => void; delay: number }): void
export component Picker(props: { onPick: handler (v: string) => void; onCommit: handler () => void; label: string })
```

```rx
-- module: ./api.rx
export action save() {
  let r = await fetch("/save") catch (e) => ""
}
export action note() { let n = 1 }
```

## Program

```rx
import { runNow, later, listen, watch, Picker } from "./host.js"
import { save, note } from "./api.rx"
export default component App() {
  source picks := 0
  source quiet := 0
  source n := 0
  source m := 0
  <div>
    <button onClick={() => { n := v => v + 1; runNow(save) }}>a {n}</button>
    <button onClick={() => { m := m + 1; runNow(note) }}>b</button>
    <button onClick={() => { m := m + 1; later(save) }}>c {m}</button>
    <button onClick={() => { listen(v => { picks := v => v + 1 }, save) }}>d</button>
    <button onClick={() => { watch({ onChange: v => { picks := v => v + 1 }, onDone: save, delay: 1 }) }}>e</button>
    <Picker label={`${picks}`} onPick={v => { picks := v => v + 1 }} onCommit={save} />
    <Picker label={`${quiet}`} onPick={v => { quiet := quiet + 1 }} onCommit={note} />
  </div>
}
```

Accepted: a functional write applies to the slot as it stands, held writes
included (a read-modify-write of `n` or `picks` anywhere would be refused,
since their writes may be held); `runNow(note)` launches nothing that awaits; `later` calls its
`handler` later, from its own event, not in the run that hands it over; a
read-modify-write in a callback whose host is given nothing that awaits.

## Rejected variants

```rx
-- reject: LOST_UPDATE
import { runNow } from "./host.js"
import { save } from "./api.rx"
export default component App() {
  source n := 0
  <button onClick={() => { n := n + 1; runNow(save) }}>{n}</button>
}
```

`runNow` calls `save` now, so the handler launches it, and its write is held.

```rx
-- reject: LOST_UPDATE
import { Picker } from "./host.js"
import { save } from "./api.rx"
export default component App() {
  source picks := 0
  <Picker label={`${picks}`} onPick={v => { picks := picks + 1 }} onCommit={save} />
}
```

`Picker` may call `onPick` and then `onCommit` in one click: `picks` is then
held until `save` lands, and a second pick reads the committed value.

```rx
-- reject: LOST_UPDATE
import { listen } from "./host.js"
import { save } from "./api.rx"
export default component App() {
  source n := 0
  <button onClick={() => { listen(v => { n := n + v }, save) }}>{n}</button>
}
```

The same for two `handler` arguments of one call.

```rx
-- reject: LOST_UPDATE
import { watch } from "./host.js"
import { save } from "./api.rx"
export default component App() {
  source n := 0
  action done() { save() }
  <button onClick={() => { watch({ onChange: v => { n := n + v }, onDone: done, delay: 1 }) }}>{n}</button>
}
```

And for two callback fields of one options record, where one is an action
that launches one that awaits.

```rx
-- reject: LOST_UPDATE
import { Picker } from "./host.js"
import { save } from "./api.rx"
export default component App() {
  source picks := 0
  action pick(v: string) { picks := 0 }
  <div>
    <Picker label="a" onPick={pick} onCommit={save} />
    <button onClick={() => { picks := picks + 1 }}>{picks}</button>
  </div>
}
```

The held write need not be a read-modify-write itself: `pick`'s plain
write is held with `save`, and the button's read-modify-write elsewhere
drops it.
