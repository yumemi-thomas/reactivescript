# S-infer-11 — a provider that provides what it was given

Rules: AC-1h, MO-3.

A provider component may provide a prop it was given, or a member of a
context it reads, instead of an action of its own. Its signature then says
`forwards([[["./ctx.rx#bump","go"],["","onGo"]]])`: a reader's obligation
on `bump.go` under it becomes an obligation on `onGo` where the provider is
applied, or on the context it reads, above that. An action of the provider
that calls its prop is followed by what it calls. A reader that writes
functionally leaves no obligation, and a provider with no reader under it
is free to be given an action that awaits.

## Modules

```rx
-- module: ./ctx.rx
export context bump: { go: () => void }
```

```rx
-- module: ./reader.rx
import { bump } from "./ctx.rx"
export component Counter() {
  source n := 0
  b = use bump
  <button onClick={() => { n := n + 1; b.go() }}>{n}</button>
}
export component Calm() {
  source n := 0
  b = use bump
  <button onClick={() => { n := v => v + 1; b.go() }}>{n}</button>
}
```

```rx
-- module: ./provider.rx
import { bump } from "./ctx.rx"
export component Given(props: { children?: View; onGo: () => void }) {
  provide bump = { go: props.onGo }
  <div>{props.children}</div>
}
export component Wrapped(props: { children?: View; onGo: () => void }) {
  action go() { props.onGo() }
  provide bump = { go }
  <div>{props.children}</div>
}
export component Whole(props: { children?: View; handlers: { go: () => void } }) {
  provide bump = props.handlers
  <div>{props.children}</div>
}
```

```rx
-- module: ./relay.rx
import { bump } from "./ctx.rx"
export context outer: { go: () => void }
export component Relay(props: { children?: View }) {
  o = use outer
  provide bump = { go: o.go }
  <div>{props.children}</div>
}
```

```rx
-- module: ./api.rx
export action save(x: string) {
  let r = await fetch(x) catch (e) => ""
}
export action quick(x: string) { let n = x.length }
```

## Program

```rx
import { quick } from "./api.rx"
import { Given } from "./provider.rx"
import { Counter } from "./reader.rx"
export default component App() {
  action go() { quick("a") }
  <Given onGo={go}><Counter /></Given>
}
```

## Frames

| instant | action | frame |
| ------- | ------ | ----- |
| 0 | mount | `0` |

## Rejected variants

```rx
-- reject: LOST_UPDATE
import { save } from "./api.rx"
import { Given } from "./provider.rx"
import { Counter } from "./reader.rx"
export default component App() {
  action go() { save("a") }
  <Given onGo={go}><Counter /></Given>
}
```

```rx
-- reject: LOST_UPDATE
import { save } from "./api.rx"
import { Wrapped } from "./provider.rx"
import { Counter } from "./reader.rx"
export default component App() {
  action go() { save("a") }
  <Wrapped onGo={go}><div><Counter /></div></Wrapped>
}
```

```rx
-- reject: LOST_UPDATE
import { save } from "./api.rx"
import { Whole } from "./provider.rx"
import { Counter } from "./reader.rx"
export default component App() {
  action go() { save("a") }
  <Whole handlers={{ go }}><Counter /></Whole>
}
```

```rx
-- reject: LOST_UPDATE
import { save } from "./api.rx"
import { Relay, outer } from "./relay.rx"
import { Counter } from "./reader.rx"
export default component App() {
  action go() { save("a") }
  provide outer = { go }
  <Relay><Counter /></Relay>
}
```

```rx
-- accept
import { save, quick } from "./api.rx"
import { Given, Wrapped, Whole } from "./provider.rx"
import { Relay, outer } from "./relay.rx"
import { Counter, Calm } from "./reader.rx"
export default component App() {
  action slow() { save("a") }
  action fast() { quick("a") }
  provide outer = { go: fast }
  <div>
    <Given onGo={slow}><Calm /></Given>
    <Wrapped onGo={fast}><Counter /></Wrapped>
    <Whole handlers={{ go: slow }}><p>none</p></Whole>
    <Relay><Counter /></Relay>
  </div>
}
```
