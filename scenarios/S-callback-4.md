# S-callback-4 — Await a forwarded callback and handle its declared failures

Rules: R-io-5, R-f-8, R-f-5, MO-3.

## Modules

```rx
-- module: ./api.d.rx
export error Offline
export pure fn fetchItem(n: number): Promise<number> rejects(Offline)
```

```rx
-- module: ./apply.rx
export fn apply(x, f) => f(x)
export fn forward(x, f) => apply(x, f)
```

## Program

```rx
import { forward } from "./apply"
import { fetchItem, Offline } from "./api"
export default component App() {
  source n := 1
  item = await forward(n, fetchItem) catch (e: Offline) => 0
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
import { forward } from "./apply"
import { fetchItem } from "./api"
export default component App() {
  item = await forward(1, fetchItem)
  <p>{item}</p>
}
```

```rx
-- reject: ASYNC_CALLBACK
import { fetchItem } from "./api"
bad = [1].filter(x => fetchItem(x))
```

```rx
-- reject: ASYNC_CALLBACK
import { fetchItem } from "./api"
fn load(n) => fetchItem(n)
bad = [1].filter(load)
```

```rx
-- reject: ASYNC_CALLBACK
import { fetchItem } from "./api"
fn later(f) => x => f(x)
bad = later(fetchItem)(1)
```
