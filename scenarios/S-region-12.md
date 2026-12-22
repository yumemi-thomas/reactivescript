# S-region-12 — a declared host keeps a callback

Rules O-4a, MO-8. A host may retain a value after the call. Its declaration
names the retained parameters in `keeps`. Calling one callback immediately
does not confer the lifetime of a different callback on it.

## Modules

```rx
-- module: ./registry.d.rx
export fn register(read: () => number): void keeps(read)
export fn choose(now: () => number, later: () => number): void keeps(later)
```

## Program

```rx
import { register, choose } from "./registry.js"
export default component App() {
  source n := 42
  <button onClick={() => { register(() => 1); choose(() => n, () => 2) }}>register</button>
}
```

## Rejected variants

```rx
-- reject: REGION_ESCAPE
import { register } from "./registry.js"
export default component App() {
  source n := 42
  <button onClick={() => { register(() => n) }}>register</button>
}
```

```rx
-- reject: REGION_ESCAPE
import { choose } from "./registry.js"
export default component App() {
  source n := 42
  <button onClick={() => { choose(() => 1, () => n) }}>register</button>
}
```

```rx
-- reject: REGION_ESCAPE
import { register } from "./registry.js"
export default component App() {
  source n := 42
  action relay(read: () => number) { register(read) }
  <button onClick={() => { relay(() => n) }}>register</button>
}
```

```rx
-- reject: REGION_ESCAPE
import { register } from "./registry.js"
export default component App() {
  source n := 42
  <button onClick={() => { let send = register; send(() => n) }}>register</button>
}
```

```rx
-- reject: REGION_ESCAPE
import { register } from "./registry.js"
export default component App() {
  source n := 42
  action relay(send: (read: () => number) => void, read: () => number) { send(read) }
  <button onClick={() => { relay(register, () => n) }}>register</button>
}
```
