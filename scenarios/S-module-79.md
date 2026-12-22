# S-module-79 — one change across modules, hooks, records, contexts and props

Rules: AC-1d, AC-1h, MO-3, MO-9.

A call shares its caller's change (AC-1), wherever it is declared. So what it
reads after the caller wrote it is old, and so is what the caller reads after
the call. A signature says it: `state(…)` where an export stands in its
module's sources, what a call writes there before its first `await` and what
it reads; `changes(…)` what a component does in one change with what it is
given; `gives(…)` what it provides. The component's own module cannot say
whether `props.set` writes what `props.n` reads. Where it is applied, the
checker can, and the message names the component and the source.

## Modules

```rx
-- module: ./store.rx
export source items: string[] := []
export source n := 0
export source sent := 0
export action add(id: string) { items := [...items, id] }
export action addAndSave(id: string) { let next = [...items, id]; items := next; sent := next.length }
export action save() { sent := items.length }
export action set(v: number) { n := v }
export action put(v: number) { set(v) }
export action bump() { n := v => v + 1 }
export source held := 0
export action setHeld(v: number) { held := v }
export action hold() { held := 5; await fetch("hold") catch (e) => "" }
export fn count() => items.length
export total = items.length
export fn useCounter() {
  source k := 0
  action set(v: number) { k := v }
  action bump() { k := v => v + 1 }
  { k, set, bump }
}
```

```rx
-- module: ./ui.rx
export context counter: { n: number; set: (v: number) => void; bump: () => void }
export component Step(props: { n: number; set: (v: number) => void }) {
  <button onClick={() => { props.set(props.n + 1) }}>{props.n}</button>
}
export component Twice(props: { n: number; set: (v: number) => void }) {
  <button onClick={() => { props.set(props.n + 1); props.set(props.n + 1) }}>{props.n}</button>
}
export component Outer(props: { m: number; put: (v: number) => void }) {
  <Twice n={props.m} set={v => props.put(v)} />
}
export component Pick(props: { id: string; onPick: (id: string) => void; onClose: () => void }) {
  <button onClick={() => { props.onPick(props.id); props.onClose() }}>{props.id}</button>
}
export component CtxTwice() {
  c = use counter
  <button onClick={() => { c.set(c.n + 1); c.set(c.n + 1) }}>{c.n}</button>
}
export component CtxBump() {
  c = use counter
  <button onClick={() => { c.bump(); c.bump() }}>{c.n}</button>
}
export component Provider(props) {
  source n := 0
  action set(v: number) { n := v }
  action bump() { n := v => v + 1 }
  provide counter = { n, set, bump }
  <div>{props.children}</div>
}
export fn useCart() {
  c = use counter
  { count: c.n, put: c.set, more: c.bump }
}
```

```rx
-- module: ./barrel.rx
export { add as push, save, total } from "./store.rx"
```

## Program

```rx
import { items, sent, addAndSave, useCounter } from "./store.rx"
import { Provider, CtxBump } from "./ui.rx"
export default component App() {
  c = useCounter()
  <div>
    <p>{items.length} {sent} {c.k} </p>
    <button onClick={() => { addAndSave("a"); c.bump(); c.bump() }}>go</button>
    <Provider><CtxBump /></Provider>
  </div>
}
```

## Frames

| instant | action                                      | frame     |
| ------- | ------------------------------------------- | --------- |
| 0       | mount                                       | `0 0 0go0` |
| 1       | handler `addAndSave("a")` | `1 1 0go0` |

## Rejected variants

```rx
-- reject: STALE_OWN_READ
import { items, n, sent, add, save, set, put, bump, held, setHeld, hold, count, total, useCounter } from "./store.rx"
export default component App() {
  c = useCounter()
  source out := 0
  <button onClick={() => { add("a"); save() }}>{n}{sent}{items.length}{total}{count()}{c.k}{out}</button>
}
```

```rx
-- reject: STALE_OWN_READ
import { items, n, sent, add, save, set, put, bump, held, setHeld, hold, count, total, useCounter } from "./store.rx"
export default component App() {
  c = useCounter()
  source out := 0
  <button onClick={() => { set(n + 1); set(n + 1) }}>{n}{sent}{items.length}{total}{count()}{c.k}{out}</button>
}
```

```rx
-- reject: STALE_OWN_READ
-- through the action it calls
import { items, n, sent, add, save, set, put, bump, held, setHeld, hold, count, total, useCounter } from "./store.rx"
export default component App() {
  c = useCounter()
  source out := 0
  <button onClick={() => { put(n + 1); put(n + 1) }}>{n}{sent}{items.length}{total}{count()}{c.k}{out}</button>
}
```

```rx
-- reject: STALE_OWN_READ
import { items, n, sent, add, save, set, put, bump, held, setHeld, hold, count, total, useCounter } from "./store.rx"
export default component App() {
  c = useCounter()
  source out := 0
  <button onClick={() => { add("a"); out := count() }}>{n}{sent}{items.length}{total}{count()}{c.k}{out}</button>
}
```

```rx
-- reject: STALE_OWN_READ
import { items, n, sent, add, save, set, put, bump, held, setHeld, hold, count, total, useCounter } from "./store.rx"
export default component App() {
  c = useCounter()
  source out := 0
  <button onClick={() => { add("a"); out := total }}>{n}{sent}{items.length}{total}{count()}{c.k}{out}</button>
}
```

```rx
-- reject: STALE_OWN_READ
import { items, n, sent, add, save, set, put, bump, held, setHeld, hold, count, total, useCounter } from "./store.rx"
export default component App() {
  c = useCounter()
  source out := 0
  <button onClick={() => { add("a"); out := items.length }}>{n}{sent}{items.length}{total}{count()}{c.k}{out}</button>
}
```

```rx
-- reject: STALE_OWN_READ
-- each instance of a hook has sources of its own, and this is one instance
import { items, n, sent, add, save, set, put, bump, held, setHeld, hold, count, total, useCounter } from "./store.rx"
export default component App() {
  c = useCounter()
  source out := 0
  <button onClick={() => { c.set(c.k + 1); c.set(c.k + 1) }}>{n}{sent}{items.length}{total}{count()}{c.k}{out}</button>
}
```

```rx
-- reject: STALE_OWN_READ
-- through a barrel, under another name
import { push, save, total } from "./barrel.rx"
export default component App() {
  source out := 0
  <button onClick={() => { push("a"); out := total }}>{out}</button>
}
```

```rx
-- reject: STALE_OWN_READ
import { Step, Twice, Outer, Pick, CtxTwice, CtxBump, Provider, useCart } from "./ui.rx"
export default component App() {
  source n := 0
  source m := 0
  source picked := ""
  source sent := ""
  action set(v: number) { n := v }
  <div><Twice n={n} set={set} />{n}{m}{sent}</div>
}
```

```rx
-- reject: STALE_OWN_READ
-- through a closure and a component between
import { Step, Twice, Outer, Pick, CtxTwice, CtxBump, Provider, useCart } from "./ui.rx"
export default component App() {
  source n := 0
  source m := 0
  source picked := ""
  source sent := ""
  action set(v: number) { n := v }
  <div><Outer m={n} put={v => set(v)} />{n}{m}{sent}</div>
}
```

```rx
-- reject: STALE_OWN_READ
-- `onClose` reads what `onPick` wrote
import { Step, Twice, Outer, Pick, CtxTwice, CtxBump, Provider, useCart } from "./ui.rx"
export default component App() {
  source n := 0
  source m := 0
  source picked := ""
  source sent := ""
  action set(v: number) { n := v }
  <div><Pick id="a" onPick={id => { picked := id }} onClose={() => { sent := picked }} />{n}{m}{sent}</div>
}
```

```rx
-- reject: STALE_OWN_READ
-- a context, provided by another module's component
import { Step, Twice, Outer, Pick, CtxTwice, CtxBump, Provider, useCart } from "./ui.rx"
export default component App() {
  source n := 0
  source m := 0
  source picked := ""
  source sent := ""
  action set(v: number) { n := v }
  <div><Provider><CtxTwice /></Provider>{n}{m}{sent}</div>
}
```

```rx
-- reject: STALE_OWN_READ
-- a hook of another module that reads the context
import { Step, Twice, Outer, Pick, CtxTwice, CtxBump, Provider, useCart } from "./ui.rx"
component Mine() {
  cart = useCart()
  <button onClick={() => { cart.put(cart.count + 1); cart.put(cart.count + 1) }}>{cart.count}</button>
}
export default component App() {
  source n := 0
  source m := 0
  source picked := ""
  source sent := ""
  action set(v: number) { n := v }
  <div><Provider><Mine /></Provider>{n}{m}{sent}</div>
}
```

```rx
-- reject: LOST_UPDATE
-- `work` holds its write to m, and Step's click would drop it
import { Step, Twice, Outer, Pick, CtxTwice, CtxBump, Provider, useCart } from "./ui.rx"
export default component App() {
  source n := 0
  source m := 0
  source picked := ""
  source sent := ""
  action set(v: number) { n := v }
  action work() { m := 5; await fetch("x") catch (e) => "" }
  <div><Step n={m} set={v => { m := v }} /><button onClick={work}>work</button>{n}{m}{sent}</div>
}
```

```rx
-- reject: LOST_UPDATE
-- the same where the store's own action holds it
import { items, n, sent, add, save, set, put, bump, held, setHeld, hold, count, total, useCounter } from "./store.rx"
import { Step, Twice, Outer, Pick, CtxTwice, CtxBump, Provider, useCart } from "./ui.rx"
export default component App() {
  <div><Step n={held} set={setHeld} /><button onClick={hold}>hold</button></div>
}
```

## Rejected variants: what stands beside them (accepted)

```rx
-- accept: read first
import { items, n, sent, add, save, set, put, bump, held, setHeld, hold, count, total, useCounter } from "./store.rx"
export default component App() {
  c = useCounter()
  source out := 0
  <button onClick={() => { let t = total; add("a"); out := t }}>{n}{sent}{items.length}{total}{count()}{c.k}{out}</button>
}
```

```rx
-- accept: it reads nothing of what was written
import { items, n, sent, add, save, set, put, bump, held, setHeld, hold, count, total, useCounter } from "./store.rx"
export default component App() {
  c = useCounter()
  source out := 0
  <button onClick={() => { add("a"); set(n + 1) }}>{n}{sent}{items.length}{total}{count()}{c.k}{out}</button>
}
```

```rx
-- accept: as functions of the value
import { items, n, sent, add, save, set, put, bump, held, setHeld, hold, count, total, useCounter } from "./store.rx"
export default component App() {
  c = useCounter()
  source out := 0
  <button onClick={() => { bump(); bump(); c.bump(); c.bump() }}>{n}{sent}{items.length}{total}{count()}{c.k}{out}</button>
}
```

```rx
-- accept: constants
import { items, n, sent, add, save, set, put, bump, held, setHeld, hold, count, total, useCounter } from "./store.rx"
export default component App() {
  c = useCounter()
  source out := 0
  <button onClick={() => { set(1); set(2) }}>{n}{sent}{items.length}{total}{count()}{c.k}{out}</button>
}
```

```rx
-- accept: two instances of one hook
import { items, n, sent, add, save, set, put, bump, held, setHeld, hold, count, total, useCounter } from "./store.rx"
export default component App() {
  a = useCounter()
  b = useCounter()
  <button onClick={() => { a.set(a.k + 1); b.set(b.k + 1) }}>{a.k}{b.k}</button>
}
```

```rx
-- accept: `m` is not what `set` writes
import { Step, Twice, Outer, Pick, CtxTwice, CtxBump, Provider, useCart } from "./ui.rx"
export default component App() {
  source n := 0
  source m := 0
  source picked := ""
  source sent := ""
  action set(v: number) { n := v }
  <div><Twice n={m} set={set} />{n}{m}{sent}</div>
}
```

```rx
-- accept: one increment a click, with no write held
import { Step, Twice, Outer, Pick, CtxTwice, CtxBump, Provider, useCart } from "./ui.rx"
export default component App() {
  source n := 0
  source m := 0
  source picked := ""
  source sent := ""
  action set(v: number) { n := v }
  <div><Step n={n} set={set} />{n}{m}{sent}</div>
}
```

```rx
-- accept
import { Step, Twice, Outer, Pick, CtxTwice, CtxBump, Provider, useCart } from "./ui.rx"
export default component App() {
  source n := 0
  source m := 0
  source picked := ""
  source sent := ""
  action set(v: number) { n := v }
  <div><Pick id="a" onPick={id => { picked := id }} onClose={() => { picked := "" }} />{n}{m}{sent}</div>
}
```

```rx
-- accept
import { Step, Twice, Outer, Pick, CtxTwice, CtxBump, Provider, useCart } from "./ui.rx"
export default component App() {
  source n := 0
  source m := 0
  source picked := ""
  source sent := ""
  action set(v: number) { n := v }
  <div><Provider><CtxBump /></Provider>{n}{m}{sent}</div>
}
```

```rx
-- accept: the inner provider is the one read
import { Step, Twice, Outer, Pick, CtxTwice, CtxBump, Provider, useCart } from "./ui.rx"
export default component App() {
  source n := 0
  source m := 0
  source picked := ""
  source sent := ""
  action set(v: number) { n := v }
  <div><Provider><Provider><CtxBump /></Provider></Provider>{n}{m}{sent}</div>
}
```
