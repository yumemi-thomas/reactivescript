# S-callback-5 — A helper can await a callback and catch a specific failure

Rules: R-io-5, MO-3, R-f-4, R-f-8.

## Modules

```rx
-- module: ./api.d.rx
export error Offline
export error Missing
export pure fn fetchItem(n: number): Promise<number> rejects(Offline)
export pure fn other(n: number): Promise<number> rejects(Missing)
```

```rx
-- module: ./load.rx
import { Offline } from "./api"
export fn load(x, f) => await f(x) catch (e: Offline) => 0
```

## Program

```rx
import { load } from "./load"
import { fetchItem } from "./api"
export default component App() {
  source n := 1
  item = load(n, fetchItem)
  <p>{item}</p>
}
```

## Frames

| instant | action | frame |
| --- | --- | --- |
| 0 | mount | `` |
| 1 | resolve item 7 | `7` |
| 2 | handler `n := 2` | `7` |
| 3 | reject item Offline("offline") | `0` |

## Rejected variants

```rx
-- reject: UNHANDLED_FAILURE
import { load } from "./load"
import { other } from "./api"
export default component App() {
  item = load(1, other)
  <p>{item}</p>
}
```
