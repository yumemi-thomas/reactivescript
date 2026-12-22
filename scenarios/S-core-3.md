# S-core-3 — Intermediate calculations in a shared helper

Rules E-7, E-8, E-9, E-10 and MO-9.

A helper with ordinary intermediate equations runs at each call. The
maximum is shared by all comparisons in the call. Forward references
are allowed. On an empty list the first item is never read.

## Modules

```rx
-- module: ./prices.rx
export fn leaders(rows: number[]): string {
  top = Math.max(...rows)
  rows
    .filter(n => n === top)
    .map(n => String(n))
    .join(", ")
}
export fn first(rows: { price: number }[]): number {
  price = head.price
  head = rows[0]
  rows.length ? price : 0
}
```

```rx
-- module: ./one.rx
export { leaders as highest, first as initial } from "./prices.rx"
```

```rx
-- module: ./two.rx
export { highest as winners, initial as opening } from "./one.rx"
```

## Program

```rx
import { winners, opening } from "./two.rx"

export default component App() {
  source bids: number[] := []
  source saved := "-"
  rows = bids.map(n => ({ price: n }))
  action keep() { saved := winners(bids) }
  <button onClick={keep}>{opening(rows)}/{winners(bids)}/{saved}</button>
}
```

## Frames

| instant | action | frame |
| --- | --- | --- |
| 0 | mount | `0//-` |
| 1 | handler `bids := [2, 5, 5]` | `2/5, 5/-` |
| 2 | handler `keep()` | `2/5, 5/5, 5` |
| 3 | handler `bids := [4, 3]` | `4/4/5, 5` |
| 4 | handler `bids := []` | `0//5, 5` |

## Rejected variants

```rx
-- reject: SNAPSHOT_INITIALIZER
source tax := 1
fn price(n: number) {
  fee = tax * 2
  n + fee
}
source start := price(5)
```

```rx
-- reject: SNAPSHOT_ARGUMENT
fn field(n: number) {
  value = n * 2
  value
}
source bid := 1
answer = field(bid)
```
