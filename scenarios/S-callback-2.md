# S-callback-2 — Collection callbacks run synchronously and may return callables

Rules: R-io-5, MO-3, TY-1.

## Modules

```rx
-- module: ./list.rx
export fn project<T, U>(xs: T[], f: (x: T) => U) => xs.map(f)
export fn keep<T>(xs: T[], test: (x: T) => boolean) => xs.filter(test)
export fn fold<T, U>(xs: T[], combine: (sum: U, item: T) => U, seed: U) => xs.reduce(combine, seed)
export fn sorted<T>(xs: T[], cmp: (x: T, y: T) => number) => xs.toSorted(cmp)
```

```rx
-- module: ./api.d.rx
export pure fn fetchItem(n: number): Promise<number>
```

## Program

```rx
import { project, keep, fold, sorted } from "./list"
export default component App() {
  source items := [3, 1, 2]
  names = project(items, x => x * 2)
  positive = keep(names, x => x > 2)
  total = fold(positive, (a, b) => a + b, 0)
  ordered = sorted(positive, (a, b) => a - b)
  action add() { items := [...items, 4] }
  <p>{ordered.join(",")}/{total}</p>
}
```

## Frames

| instant | action | frame |
| --- | --- | --- |
| 0 | mount | `4,6/10` |
| 1 | handler `add()` | `4,6,8/18` |

## Rejected variants

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
import { project } from "./list"
source n := 0
action set(x) { n := x }
bad = project([1], set)
```

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
import { project } from "./list"
source n := 0
action set(x) { n := x }
commands = project([1], x => ({ run: set }))
bad = commands[0].run(1)
```

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
import { fold } from "./list"
source n := 0
action set(x, y) { n := x + y }
bad = fold([1], set, 0)
```

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
import { sorted } from "./list"
source n := 0
action compare(x, y) { n := x + y }
bad = sorted([1, 2], compare)
```

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
source n := 0
action set(x) { n := x }
bad = filter([1], set)
```

```rx
-- reject: ASYNC_CALLBACK
import { fetchItem } from "./api.js"
import { keep } from "./list"
bad = await keep([1], fetchItem)
```

```rx
-- types: TS2345
import { fold } from "./list"
bad = fold<number, number>([1], (a, b) => a + b, "zero")
```
