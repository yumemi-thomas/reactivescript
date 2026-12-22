# S-callback-1 — A helper takes its calling effect from its argument

Rules: R-io-2, IO-2, MO-3, O-3, TY-1.

## Modules

```rx
-- module: ./apply.rx
export fn apply<T, U>(value: T, transform: (x: T) => U) => transform(value)
export fn later(f) => x => f(x)
export fn through(options, x) => options.run(x) + 1
export fn identity(x) => x
```

```rx
-- module: ./callbacks.rx
import { apply } from "./apply"
export { apply, later, through, identity } from "./apply"
export fn forward(x, f) => apply(x, f)
```

```rx
-- module: ./api.d.rx
export fn send(n: number): void
export pure fn fetchItem(n: number): Promise<number>
```

## Program

```rx
import { apply, forward, later } from "./callbacks"
export default component App() {
  source count := 2
  source saved := 0
  action save(n: number) { saved := n }
  twice = apply(count, x => x * 2)
  saveLater = later(save)
  action submit() { forward(twice, save) count := 3 }
  action submitLater() { saveLater(twice) }
  <p>{twice}/{saved}</p>
}
```

## Frames

| instant | action | frame |
| --- | --- | --- |
| 0 | mount | `4/0` |
| 1 | handler `submit()` | `6/4` |
| 2 | handler `submitLater()` | `6/6` |

## Rejected variants

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
fn apply(value, transform) { return transform(value) }
source count := 0
action save(n) { count := n }
bad = apply(1, save)
```

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
import { forward } from "./callbacks"
source count := 0
action save(n) { count := n }
bad = forward(count, save)
```

```rx
-- reject: IO_IN_REACTIVE
import { through } from "./callbacks"
import { send } from "./api.js"
bad = through({ run: send }, 1)
```

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
import { later } from "./callbacks"
source count := 0
action save(n) { count := n }
write = later(save)
bad = write(1)
```

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
import { apply, identity } from "./callbacks"
source count := 0
action save(n) { count := n }
box = apply({ write: save }, identity)
bad = box.write(1)
```

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
import { apply } from "./callbacks"
source count := 0
action save(n) { count := n }
bad = apply(save, f => f(1))
```

```rx
-- reject: ASYNC_CALLBACK
import { forward } from "./callbacks"
import { fetchItem } from "./api.js"
bad = forward(1, fetchItem)
```

```rx
-- types: TS2322
import { apply } from "./callbacks"
bad = apply<number, number>(1, (x) => "wrong")
```

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
fn createModel(transform) {
  source value := 1
  transform(value)
}
source n := 0
action save(x) { n := x }
model = createModel(save)
```

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
import { apply, identity } from "./callbacks"
fn second(first, last) => apply(last, identity)
source n := 0
action save(x) { n := x }
bad = second(0, save)(1)
```

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
import { apply } from "./callbacks"
source n := 0
action save(x) { n := x }
fn run(x) => apply(x, save)
bad = run(1)
```

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
import { apply } from "./callbacks"
component Child(props) {
  <p>{apply(1, props.run)}</p>
}
export default component App() {
  source n := 0
  action save(x) { n := x }
  <Child run={save} />
}
```
