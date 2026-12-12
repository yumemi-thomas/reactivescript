# S-module-43 — generic equations and accessor fields in exported values

Rules TY-2, R-1, MO-10b. A JS accessor is read by the runtime before the
object is exposed to an RX consumer. TypeScript must agree about the
whole object, aliases of it, and the plain methods that accompany it.

## Modules

```rx
-- module: ./host.d.rx
export pure fn cell<T>(sample: () => T): { current: ref T; label: () => string } instantiates
export pure fn pair<T>(sample: () => T): readonly [ref T, () => string] instantiates
export pure fn derive<T>(sample: () => T): ref T instantiates
```

```rx
-- module: ./library.rx
import { cell, pair, derive } from "./host"
export fn read<T>(sample: () => T) {
  result = sample()
  result
}
export fn derived<T>(sample: () => T) {
  result = derive(sample)
  result
}
export fn observe<T>(sample: () => T) {
  result = cell(sample)
  result
}
export fn paired<T>(sample: () => T) {
  result = pair(sample)
  result
}
```

## Program

```rx
import { read, derived, observe, paired } from "./library"
value: number = read(() => 1)
other: string = derived(() => "x")
typed = observe(() => 3)
alias = typed
items = paired(() => "text")
n: number = alias.current
s: string = items[0]
label: string = items[1]() + alias.label()
export default component App() { <p>{value} {other} {n} {s} {label}</p> }
```

## Rejected variants

```rx
-- types: TS2349
import { observe } from "./library"
typed = observe(() => 3)
wrong = typed.current()
```

```rx
-- types: TS2322
import { paired } from "./library"
items = paired(() => "s")
wrong: number = items[0]
```

```rx
-- types: MISSING_AWAIT
fn wrong<T>(load: () => Promise<T>) {
  item = load()
  item
}
```

```rx
-- types: MISSING_AWAIT
fn wrong<T>(load: () => AsyncIterable<T>) {
  item = load()
  item
}
```
