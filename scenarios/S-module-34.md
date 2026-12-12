# S-module-34 — A feature folder exposes one public interface

Rules: MO-1, MO-3, MO-5, MO-6, MO-9.

## Modules

```rx
-- module: ./cart/model.rx
export fn createCart<T>(initial: T) {
  source item: T := initial
  action choose(next: T) { item := next }
  { item, choose }
}
export source count := 0
export action add() { count := count + 1 }
```

```rx
-- module: ./cart/ui.rx
import { count } from "./model"
export component Badge() { <b>{count}</b> }
```

```rx
-- module: ./cart/index.rx
export { createCart, count, add as increment } from "./model"
export { Badge as CartBadge } from "./ui"
```

```rx
-- module: ./api.rx
export { createCart, count, increment, CartBadge } from "./cart"
```

## Program

```rx
import { createCart, count, increment, CartBadge } from "./api"
import { count as direct } from "./cart/model.rx"
export default component App() {
  cart = createCart<string>("tea")
  action buy() { cart.choose("coffee") increment() }
  <p>{cart.item} {count}/{direct}/<CartBadge /></p>
}
```

## Frames

| instant | action | frame |
| --- | --- | --- |
| 0 | mount | `tea 0/0/0` |
| 1 | handler `buy()` | `coffee 1/1/1` |

## Rejected variants

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
import { increment } from "./cart"
export default component App() { <p>{increment()}</p> }
```

```rx
-- reject: WRITE_TO_NON_SOURCE
import { count } from "./cart"
export default component App() { <button onClick={() => { count := 0 }}>reset</button> }
```

```rx
-- types: TS2345
import { createCart } from "./cart"
export default component App() {
  cart = createCart<string>("tea")
  <button onClick={() => { cart.choose(42) }}>choose</button>
}
```

```rx
-- reject: NOT_EXPORTED
export { unknown } from "./cart"
export default component App() { <p /> }
```

```rx
-- reject: DUPLICATE_DECLARATION
export { count, increment as count } from "./cart"
export default component App() { <p /> }
```
