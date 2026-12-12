# S-factory-1 — Independent reactive factories across modules

Rules: RG-6, E-9, O-3, R-io-3a, MO-9.

## Modules

```rx
-- module: ./counter.rx
export fn createCounter(initial: number) {
  source count := initial
  double = count * 2
  action increment() { count := count + 1 }
  { count, double, increment }
}
```

```rx
-- module: ./saved.rx
import { createCounter } from "./counter.rx"
local = createCounter(5)
export source saved := peek(local)
```

## Program

```rx
import { createCounter } from "./counter.rx"
export default component App() {
  a = createCounter(1)
  b = createCounter(10)
  source first := peek(a)
  action left() { a.increment() }
  action right() { b.increment() }
  <p>{a.count}:{a.double} {b.count}:{b.double} {first.count}</p>
}
```

## Frames

| instant | action | frame |
| --- | --- | --- |
| 0 | mount | `1:2 10:20 1` |
| 1 | handler `left()` | `2:4 10:20 2` |
| 2 | handler `right()` | `2:4 11:22 2` |

## Rejected variants

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
import { createCounter } from "./counter.rx"
export default component App() {
  a = createCounter(1)
  <p>{a.increment()}</p>
}
```

```rx
-- reject: WRITE_TO_NON_SOURCE
import { createCounter } from "./counter.rx"
export default component App() {
  a = createCounter(1)
  <button onClick={() => { a.count := 42 }}>change</button>
}
```

A snapshot of the instance retains its permissions.

```rx
-- reject: WRITE_TO_NON_SOURCE
import { createCounter } from "./counter.rx"
export default component App() {
  a = createCounter(1)
  source first := peek(a)
  <button onClick={() => { first.count := 42 }}>change</button>
}
```

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
import { createCounter } from "./counter.rx"
export default component App() {
  a = createCounter(1)
  source first := peek(a)
  <p>{first.increment()}</p>
}
```

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
import { saved } from "./saved.rx"
export default component App() {
  <p>{saved.increment()}</p>
}
```
