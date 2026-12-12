# S-module-52 — binding a returned factory

Rules E-9, E-10, RG-6, MO-3. A native arrow that returns a setup call
keeps the accessor convention. Each binding creates an independent
instance. A setup call in a handler, a view or a callback is invalid.

## Modules

```rx
-- module: ./counter.rx
fn counter(start: number) {
  source current := start
  action increment() { current := current + 1 }
  { current, increment }
}
export fn makeCounter(offset: number) => (n: number) => counter(n + offset)
export fn maybe(enabled: boolean) => enabled ? () => counter(0) : undefined
export fn tools(start: number) {
  init = makeCounter(start)
  { init, blank: () => counter(start) }
}
```

```rx
-- module: ./index.rx
export { makeCounter, tools, maybe } from "./counter"
```

## Program

```rx
import { makeCounter, tools, maybe } from "./index"
shared = makeCounter(10)
export default component App() {
  missing = maybe(false)
  absent = missing?.()
  kit = tools(20)
  one = shared(1)
  two = shared(2)
  three = kit.init(3)
  four = kit.blank()
  action step() { one.increment() three.increment() }
  <button onClick={step}>{absent?.current ?? ""}{one.current}/{two.current}/{three.current}/{four.current}</button>
}
```

## Frames

| instant | action | frame |
| --- | --- | --- |
| 0 | mount | `11/12/23/20` |
| 1 | handler `step()` | `12/12/24/20` |
| 2 | handler `step()` | `13/12/25/20` |

## Rejected variants

```rx
-- reject: INSTANTIATION_NOT_BOUND
import { makeCounter } from "./index"
start = makeCounter(10)
export default component App() { <i>{start(1).current}</i> }
```

```rx
-- reject: INSTANTIATION_NOT_BOUND
import { tools } from "./index"
kit = tools(0)
export default component App() {
  <button onClick={() => { kit.blank() }}>start</button>
}
```

```rx
-- reject: INSTANTIATION_NOT_BOUND
import { makeCounter } from "./index"
start = makeCounter(0)
export default component App() {
  results = [1, 2].map(start)
  <p>{results.length}</p>
}
```

```rx
-- reject: SNAPSHOT_ARGUMENT
import { makeCounter } from "./index"
start = makeCounter(10)
source n := 1
export default component App() {
  x = start(n)
  <i>{x.current}</i>
}
```

```rx
-- reject: INSTANTIATION_NOT_BOUND
import { makeCounter } from "./index"
start = makeCounter(10)
export default component App() { <button onClick={start}>start</button> }
```

```rx
-- reject: INSTANTIATION_NOT_BOUND
import { makeCounter } from "./index"
component Read(p: { get: (n: number) => unknown }) { <i>{str(p.get(3))}</i> }
export default component App() {
  start = makeCounter(10)
  <Read get={start} />
}
```

```rx
-- reject: SNAPSHOT_ARGUMENT
import { makeCounter } from "./index"
source offset := 1
export default component App() {
  start = makeCounter(offset)
  x = start(0)
  <i>{x.current}</i>
}
```

```rx
-- reject: INSTANTIATION_NOT_BOUND
import { makeCounter } from "./index"
fn choose(b: boolean) => b ? makeCounter(1) : (n: number) => n
export default component App() {
  start = choose(false)
  x = start(1)
  <i>{str(x)}</i>
}
```

```rx
-- reject: INSTANTIATION_NOT_BOUND
import { maybe } from "./index"
export default component App() {
  start = maybe(false) ?? (() => 0)
  x = start()
  <i>{str(x)}</i>
}
```
