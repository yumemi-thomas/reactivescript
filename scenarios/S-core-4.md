# S-core-4 — Returning more than one calculation

Rules E-8, E-9, RG-6d, MO-9 and R-f-6.

Naming the number of sheets keeps the formula readable. A new order
recomputes the record. A model that gives out a closure over an equation
still owns that equation, even when the closure travels through a list.
A panic in one field belongs to the reader of that field.

## Modules

```rx
-- module: ./orders.rx
export fn estimate(count: number, fit: number) {
  sheets = Math.ceil(count / fit)
  { sheets, spare: sheets * fit - count }
}
export fn preview(count: number) {
  amount = count * 2
  { amount, detail: fail("not available") }
}
source count := 2
export action add() { count := n => n + 1 }
export fn readers() {
  total = count * 2
  [() => total]
}
```

```rx
-- module: ./public.rx
export { estimate as quote, preview, readers, add } from "./orders.rx"
```

```rx
-- module: ./index.rx
export { quote as price, preview, readers, add } from "./public.rx"
```

## Program

```rx
import { price, preview, readers, add } from "./index.rx"
export default component App() {
  source n := 7
  order = price(n, 3)
  card = preview(n)
  read = readers()
  <button onClick={add}>{order.sheets}/{order.spare}/{card.amount}/{read[0]()}/</button>
  errored fallback(e) { <i>missing</i> } { <p>{card.detail}</p> }
}
```

## Frames

| instant | action | frame |
| --- | --- | --- |
| 0 | mount | `3/2/14/4/missing` |
| 1 | handler `n := 9` | `3/0/18/4/missing` |
| 2 | handler `add()` | `3/0/18/6/missing` |
| 3 | handler `n := 10` | `4/2/20/6/missing` |

## Rejected variants

```rx
-- reject: UNHANDLED_FAILURE
error Missing(message: string)
fn details(n) {
  amount = n * 2
  { amount, detail: throw Missing("not available") }
}
export default component App() {
  card = details(2)
  <p>{card.detail}</p>
}
```
