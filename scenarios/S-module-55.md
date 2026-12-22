# S-module-55 — overloaded functions and paired type and value exports

Rules E-7, MO-6c, MO-9. A renamed export forwards both namespaces.
Every overload executes the same body.

## Modules

```rx
-- module: ./core.rx
export type Box<T> = { value: T }
export fn Box<T>(value: T): Box<T> => ({ value })
export fn unwrap(box: Box<string>): string
export fn unwrap(box: Box<number>): number
export fn unwrap(box: Box<string | number>): string | number => box.value
```

```rx
-- module: ./index.rx
export { Box as Item, unwrap } from "./core"
```

## Program

```rx
import { Item, unwrap } from "./index"
import type { Item as Wrapped } from "./index"
x: Wrapped<number> = Item(3)
export default component App() {
  <p>{unwrap(Item("a"))}{unwrap(x)}</p>
}
```

## Frames

| instant | action | frame |
| --- | --- | --- |
| 0 | mount | `a3` |

## Rejected variants

```rx
-- reject: DUPLICATE_DECLARATION
export fn twice(x: number) => x
export fn twice(x: string) => x
export default component App() { <p /> }
```
