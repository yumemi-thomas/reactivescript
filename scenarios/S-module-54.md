# S-module-54 — spread arguments in native rest positions

Rules E-9, E-10, MO-3. An array can be forwarded through an imported
variadic function. A single spread retains individual callback effects.
An instantiation snapshots its rest arguments and keeps fixed refs live.

## Modules

```rx
-- module: ./helpers.rx
export fn total(...xs: number[]): number => xs.reduce((a, b) => a + b, 0)
export fn second<T>(...xs: T[]): T => xs[1]
export fn watch(ref prefix: string, ...xs: number[]) {
  suffix = xs.join("/")
  prefix + suffix
}
export fn invoke(...callbacks: (() => void)[]) => callbacks[1]()
```

```rx
-- module: ./lib.rx
import { total, second, invoke } from "./helpers"
export { total, watch } from "./helpers"
export fn forward(...values: number[]) => total(...values)
export fn pick<T>(...values: T[]) => second(...values)
export fn run(...callbacks: (() => void)[]) => invoke(...callbacks)
```

## Program

```rx
import { total, watch, forward, pick } from "./lib"
source n := 2
action save() { n := 9 }
fn label() => "ok"
export default component App() {
  items = [1, n]
  callbacks = [save, label]
  selected = pick(...callbacks)
  line = watch(str(n), 0, ...peek(items), 3)
  <p>{total(...items)}:{forward(1, ...items, 4, ...[5], ...[])}:{line}:{selected()}</p>
}
```

## Frames

| instant | action | frame |
| --- | --- | --- |
| 0 | mount | `3:13:20/1/2/3:ok` |
| 1 | handler `n := 5` | `6:16:50/1/2/3:ok` |

## Rejected variants

```rx
-- reject: SNAPSHOT_ARGUMENT
import { watch } from "./lib"
source n := 1
export default component App() {
  line = watch("x", ...[n])
  <i>{line}</i>
}
```

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
import { run } from "./lib"
action save() { log(1) }
export default component App() {
  callbacks = [() => 1, save]
  <span>{str(run(...callbacks))}</span>
}
```

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
import { pick } from "./lib"
action save() { log(1) }
export default component App() {
  chosen = pick(() => 1, ...[save])
  <span>{str(chosen())}</span>
}
```

```rx
-- reject: INVALID_ARGUMENT_SPREAD
import { watch } from "./lib"
export default component App() {
  line = watch(...["x"])
  <i>{line}</i>
}
```

```rx
-- reject: INVALID_ARGUMENT_SPREAD
action save(n: number) { log(n) }
export default component App() { <button onClick={() => { save(...[1]) }}>save</button> }
```

```rx
-- types: TS2345
import { total } from "./lib"
export default component App() { <i>{total(...["wrong"])}</i> }
```
