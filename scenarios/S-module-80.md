# S-module-80 — an action that cannot fail needs no `try`, however it is reached

Rules: R-f-6, G7, MO-3, MO-9.

An action catches what it awaits, or declares `rejects(…)`. So awaiting one
that declares nothing cannot fail. That was read only of an action's own
name: `await cart.add(id)`, with `cart` from a hook, a record or a context,
asked for a `try` around a call that never fails. A value says it now
(`safe`, in `state(…)`). For a prop, the component asks for nothing and each
application answers for the function it gives. A context promises what its own
module provides, and another module's provision has to keep to it.

## Modules

```rx
-- module: ./cart.rx
export context cart: { n: number; add: (id: string) => Promise<void> }
export component CartProvider(props) {
  source n := 0
  action add(id: string) { await fetch(id) catch (e) => ""; n := v => v + 1 }
  provide cart = { n, add }
  <div>{props.children}</div>
}
export fn useCart() { use cart }
export fn useCounter() {
  source n := 0
  action add(id: string) { await fetch(id) catch (e) => ""; n := v => v + 1 }
  action strict(id: string) rejects(Error) { await fetch(id); n := v => v + 1 }
  { n, add, strict }
}
export context open: { add: (id: string) => Promise<void> }
```

```rx
-- module: ./ui.rx
export component Add(props: { add: (id: string) => Promise<void> }) {
  source done := false
  action go() { await props.add("a"); done := true }
  <button onClick={go}>{done}</button>
}
export component Outer(props: { add: (id: string) => Promise<void> }) { <Add add={id => props.add(id)} /> }
export component Careful(props: { add: (id: string) => Promise<void> }) {
  source done := false
  action go() { try { await props.add("a"); done := true } catch (e) { done := false } }
  <button onClick={go}>{done}</button>
}
```

```rx
-- module: ./api.d.rx
export fn save(id: string): Promise<void>
```

## Program

```rx
import { useCounter } from "./cart.rx"
export default component App() {
  c = useCounter()
  source done := false
  action go() { await c.add("a"); done := true }
  <button onClick={go}>{c.n} {done ? "done" : "open"}</button>
}
```

## Frames

| instant | action             | frame |
| ------- | ------------------ | ----- |
| 0       | mount              | `0 open` |

## Accepted variants

```rx
-- accept: a record, an alias, a context and the hook that reads it
import { cart, CartProvider, useCart, useCounter } from "./cart.rx"
component A() {
  c = use cart
  source done := false
  action go() { await c.add("a"); done := true }
  <button onClick={go}>{done}</button>
}
component B() {
  c = useCart()
  source done := false
  action go() { await c.add("a"); done := true }
  <button onClick={go}>{done}</button>
}
export default component App() {
  c = useCounter()
  api = { add: c.add }
  add = c.add
  source done := false
  action one() { await api.add("a"); done := true }
  action two() { await add("a"); done := true }
  <CartProvider><A /><B /><i onClick={one} /><i onClick={two} />{done}</CartProvider>
}
```

```rx
-- accept: a prop given an action, through a component between, and one that catches given anything
import { useCounter } from "./cart.rx"
import { Add, Careful, Outer } from "./ui.rx"
import { save } from "./api"
export default component App() {
  c = useCounter()
  <div><Add add={c.add} /><Outer add={c.add} /><Careful add={save} /><Careful add={c.strict} /></div>
}
```

```rx
-- accept: a closure that waits for nothing
import { Add } from "./ui.rx"
export default component App() {
  source n := 0
  <div>{n}<Add add={id => { n := v => v + 1 }} /></div>
}
```

## Rejected variants

```rx
-- reject: UNCAUGHT_ACTION_FAILURE
import { Add } from "./ui.rx"
import { save } from "./api"
export default component App() { <Add add={save} /> }
```

```rx
-- reject: UNCAUGHT_ACTION_FAILURE
import { Outer } from "./ui.rx"
import { save } from "./api"
export default component App() { <Outer add={id => save(id)} /> }
```

```rx
-- reject: UNCAUGHT_ACTION_FAILURE
import { useCounter } from "./cart.rx"
import { Add } from "./ui.rx"
export default component App() {
  c = useCounter()
  <Add add={c.strict} />
}
```

```rx
-- reject: UNCAUGHT_ACTION_FAILURE
import { useCounter } from "./cart.rx"
export default component App() {
  c = useCounter()
  source done := false
  action go() { await c.strict("a"); done := true }
  <button onClick={go}>{done}</button>
}
```

```rx
-- reject: UNCAUGHT_ACTION_FAILURE
import { cart } from "./cart.rx"
import { save } from "./api"
export default component App() {
  provide cart = { n: 1, add: save }
  <p>a</p>
}
```

```rx
-- reject: UNCAUGHT_ACTION_FAILURE
import { open } from "./cart.rx"
export component Child() {
  c = use open
  source done := false
  action go() { await c.add("a"); done := true }
  <button onClick={go}>{done}</button>
}
```

```rx
-- reject: UNCAUGHT_ACTION_FAILURE
import { useCounter } from "./cart.rx"
import { save } from "./api"
export default component App() {
  c = useCounter()
  source on := false
  source done := false
  api = { add: on ? c.add : save }
  action go() { await api.add("a"); done := true }
  <button onClick={go}>{done}</button>
}
```
