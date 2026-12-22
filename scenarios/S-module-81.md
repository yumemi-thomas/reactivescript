# S-module-81 — a count at the end of an action, however it is reached

Rules: AC-1, AC-1h, W-6, MO-3.

`n := n + 1` after an action's last `await` waits when the action runs in a
change that ends later: after a guess that two runs share, or beside other
work. The next run then reads the old `n`, and two clicks count one. That
was seen where one action names the other, in its module or imported. It is
the same loss through a record, a hook, a context, a prop or a closure. A
value says it now: `late`, what a call writes after its first `await`, and
`counts`, what it computes from the value it replaces (`state(…)`). A
component that calls a prop so says `holds` in its `changes`, and each
application answers for what it gives.

## Modules

```rx
-- module: ./store.rx
export source count := 0
export source total := 0
export action add(k: string) {
  await fetch(k) catch (e) => ""
  count := count + 1
}
export action plus(k: string) {
  await fetch(k) catch (e) => ""
  total := v => v + 1
}
export fn useCounter() {
  source n := 0
  action add(k: string) { await fetch(k) catch (e) => ""; n := n + 1 }
  action plus(k: string) { await fetch(k) catch (e) => ""; n := v => v + 1 }
  { n, plus, risky: { add } }
}
```

```rx
-- module: ./ui.rx
export component Save(props: { add: (k: string) => Promise<void> }) {
  source busy := false
  action go(k: string) { guess busy := true; await props.add(k) }
  <button onClick={() => { go("a") }}>{busy ? "busy" : "add"}</button>
}
```

## Program

```rx
import { Save } from "./ui.rx"
import { total, plus } from "./store.rx"
export default component App() {
  source n := 0
  action add(k: string) { await fetch(k) catch (e) => ""; n := v => v + 1 }
  <div>{n}{total}<Save add={add} /><Save add={plus} /><Save add={k => add(k)} /></div>
}
```

## Frames

| instant | action | frame |
| ------- | ------ | ----- |
| 0       | mount  | `00addaddadd` |

## Rejected variants

```rx
-- reject: LOST_UPDATE
-- through a prop: said of the write, which is this component's
import { Save } from "./ui.rx"
export default component App() {
  source n := 0
  action add(k: string) { await fetch(k) catch (e) => ""; n := n + 1 }
  <div>{n}<Save add={add} /></div>
}
```

```rx
-- reject: LOST_UPDATE
-- … through a closure
import { Save } from "./ui.rx"
export default component App() {
  source n := 0
  action add(k: string) { await fetch(k) catch (e) => ""; n := n + 1 }
  <div>{n}<Save add={k => add(k)} /></div>
}
```

```rx
-- reject: LOST_UPDATE
-- … and an action of a third module, given on: nothing here can change it
import { Save } from "./ui.rx"
import { count, add } from "./store.rx"
export default component App() { <div>{count}<Save add={add} /></div> }
```

```rx
-- reject: LOST_UPDATE
-- through a hook and a record of it
import { useCounter } from "./store.rx"
export default component App() {
  c = useCounter()
  source busy := false
  action go(k: string) { guess busy := true; await c.risky.add(k) }
  <button onClick={() => { go("a") }}>{c.n}{busy ? "busy" : ""}</button>
}
```

```rx
-- reject: LOST_UPDATE
-- through a context
context counter: { add: (k: string) => Promise<void> }
component Child() {
  c = use counter
  source busy := false
  action go(k: string) { guess busy := true; await c.add(k) }
  <button onClick={() => { go("a") }}>{busy ? "busy" : ""}</button>
}
export default component App() {
  source n := 0
  action add(k: string) { await fetch(k) catch (e) => ""; n := n + 1 }
  provide counter = { add }
  <div>{n}<Child /></div>
}
```

```rx
-- accept
-- … each with a write that takes the value as it stands
import { useCounter } from "./store.rx"
export default component App() {
  c = useCounter()
  source busy := false
  action go(k: string) { guess busy := true; await c.plus(k) }
  <button onClick={() => { go("a") }}>{c.n}{busy ? "busy" : ""}</button>
}
```

```rx
-- accept
-- nothing outlasts it: each run counts when it ends
import { useCounter } from "./store.rx"
export default component App() {
  c = useCounter()
  <button onClick={() => { c.risky.add("a") }}>{c.n}</button>
}
```
