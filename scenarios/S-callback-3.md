# S-callback-3 — Immediate callbacks may read a shorter-lived source

Rules: O-3, R-io-5, MO-3.

## Modules

```rx
-- module: ./apply.rx
export fn apply(x, f) => f(x)
export fn defer(f) => () => f(1)
export fn both(f) => ({ now: f(1), later: f })
```

```rx
-- module: ./forward.rx
import { apply } from "./apply"
export fn forward(x, f) => apply(x, f)
```

## Program

```rx
import { forward } from "./forward"
source saved := 0
export default component App() {
  source n := 2
  action snapshot() { saved := forward(3, x => x + n) }
  <p>{saved}</p>
}
```

## Frames

| instant | action | frame |
| --- | --- | --- |
| 0 | mount | `0` |
| 1 | handler `snapshot()` | `5` |

## Rejected variants

```rx
-- reject: REGION_ESCAPE
import { defer } from "./apply"
source store := []
export default component App() {
  source n := 2
  action leak() { store := [defer(x => x + n)] }
  <p>{n}</p>
}
```

```rx
-- reject: REGION_ESCAPE
import { both } from "./apply"
source store := []
export default component App() {
  source n := 2
  action leak() { store := [both(x => x + n)] }
  <p>{n}</p>
}
```

```rx
-- reject: REGION_ESCAPE
import { forward } from "./forward"
source store := []
export default component App() {
  source n := 2
  action leak() { store := [forward(3, x => () => x + n)] }
  <p>{n}</p>
}
```

A record can define its own `map` that retains its argument.

```rx
-- reject: REGION_ESCAPE
source store := []
export default component App() {
  source n := 2
  box = { map: f => f }
  action leak() { store := [box.map(x => x + n)] }
  <p>{n}</p>
}
```
