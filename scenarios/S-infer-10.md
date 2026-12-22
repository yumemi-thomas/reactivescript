# S-infer-10 — a held write through a context provided in another module

Rules: AC-1h, MO-3, RG-7b.

A reader that does a read-modify-write and calls a context's member in the
same run leaves an obligation on that member: what is provided there may
not be an action that awaits (S-infer-9). With no provision above the
reader in its own component, the obligation goes on the component's
signature (`nowait([["./ctx.rx#bump","go"]])`) and is checked at each
application, against the provision above it there: a `provide` in the
applying module, or a provider component from a third module, whose
signature says which provided members await (`awaits([[…]])`). Re-exports
of the context and of the provider keep the same key.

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
```

```rx
-- module: ./outer.rx
import { Counter } from "./reader.rx"
export component Outer() { <div><Counter /></div> }
```

```rx
-- module: ./again.rx
export { bump } from "./ctx.rx"
```

```rx
-- module: ./provider.rx
import { bump } from "./ctx.rx"
import { save, quick } from "./api.rx"
export component Slow(props: { children?: View }) {
  action go() { save("a") }
  provide bump = { go }
  <div>{props.children}</div>
}
export component Fast(props: { children?: View }) {
  action go() { quick("a") }
  provide bump = { go }
  <div>{props.children}</div>
}
```

```rx
-- module: ./barrel.rx
export { Slow, Fast } from "./provider.rx"
```

```rx
-- module: ./hook.rx
import { bump } from "./ctx.rx"
export fn useBump() { use bump }
export component Hooked() {
  source n := 0
  b = useBump()
  <button onClick={() => { n := n + 1; b.go() }}>{n}</button>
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
import { bump } from "./ctx.rx"
import { quick } from "./api.rx"
import { Outer } from "./outer.rx"
export default component App() {
  action go() { quick("a") }
  provide bump = { go }
  <Outer />
}
```

Every reader here calls a provided member that does not await.

## Frames

| instant | action | frame |
| ------- | ------ | ----- |
| 0 | mount | `0` |

## Rejected variants

```rx
-- reject: LOST_UPDATE
import { bump } from "./ctx.rx"
import { save } from "./api.rx"
import { Counter } from "./reader.rx"
export default component App() {
  action go() { save("a") }
  provide bump = { go }
  <Counter />
}
```

```rx
-- reject: LOST_UPDATE
import { bump } from "./again.rx"
import { save } from "./api.rx"
import { Outer } from "./outer.rx"
export default component App() {
  action go() { save("a") }
  provide bump = { go }
  <Outer />
}
```

```rx
-- reject: LOST_UPDATE
import { Slow } from "./barrel.rx"
import { Outer } from "./outer.rx"
export default component App() {
  <Slow><Outer /></Slow>
}
```

```rx
-- reject: LOST_UPDATE
import { bump } from "./ctx.rx"
import { save } from "./api.rx"
import { Hooked } from "./hook.rx"
export default component App() {
  action go() { save("a") }
  provide bump = { go }
  <Hooked />
}
```

```rx
-- reject: LOST_UPDATE
import { Slow } from "./provider.rx"
import { Hooked } from "./hook.rx"
export default component App() {
  <div><Slow><div><Hooked /></div></Slow></div>
}
```

```rx
-- accept
import { Fast, Slow } from "./barrel.rx"
import { Outer } from "./outer.rx"
import { Hooked } from "./hook.rx"
export default component App() {
  <div><Fast><Outer /><Hooked /></Fast><Slow><p>no reader</p></Slow></div>
}
```
