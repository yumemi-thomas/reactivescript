# S-module-38 — Optional factory arguments across a barrel

Rules E-9, RG-6, MO-3, MO-9, TY-1c.

## Modules

```rx
-- module: ./timer.rx
export fn scale(n: number, options?: { factor?: number }) => n * (options?.factor ?? 1)
export fn createClock(ref tick: number, ref offset?: number) {
  time = tick + (offset ?? 0)
  { time }
}
```

```rx
-- module: ./index.rx
export { scale, createClock } from "./timer"
```

## Program

```rx
import { scale, createClock } from "./index"
source n := 2
a = createClock(n)
b = createClock(n, n)
export default component App() {
  <p>{scale(a.time)}:{scale(b.time, { factor: 3 })}</p>
}
```

## Frames

| instant | action | frame |
| --- | --- | --- |
| 0 | mount | `2:12` |
| 1 | handler `n := 4` | `4:24` |

## Rejected variants

```rx
-- reject: PARSE
fn bad(options?: string, label: string) => label
```

```rx
-- types: TS2345
import { createClock } from "./index"
clock = createClock(1, "late")
```

```rx
-- types: TS2554
import { scale } from "./index"
result = scale()
```
