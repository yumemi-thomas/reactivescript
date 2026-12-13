# S-types-4 — after an `await`, a handler reads a source as it is then, not as the view branch narrowed it

Rules exercised: TY-2a, TY-2, AC-1. Credit: solidjs/reactivescript#98 (f4667d72) found that the projection let a view
branch narrow a handler's read.

A handler fires while its element is on the screen, so what it reads before its first `await` is read while the
branch that made the element holds: `{if detail != null { … }}` narrows `detail` there, soundly. After an `await` the
branch may be gone — the other button cleared `detail` while the handler waited — so a read there has the source's
declared type, and `detail.id` is TypeScript's `TS18047`. A value taken before the `await` (`let d = detail`) keeps
what it was, and is narrowed. A check the handler makes itself before the `await` does not hold after it either.

## Program

```rx
import { wait } from "./api"
type Item = { id: number }
export default component App() {
  source detail: Item | null := { id: 1 }
  source seen := 0
  <button onClick={() => { detail := null }}>close</button>
  {if detail != null {
    <button onClick={() => {
      let d = detail
      await wait() catch (e) => null
      seen := d.id + 1
    }}>{detail.id}:</button>
  }}
  <i>{seen}</i>
}
```

## Frames

| instant | action | frame |
| ------- | ------ | ----- |
| 0 | mount | `close1:0` |
| 1 | handler `detail := null` | `close0` |

## Rejected variants

```rx
-- types: TS18047
import { wait } from "./api"
type Item = { id: number }
export default component App() {
  source detail: Item | null := { id: 1 }
  source seen := 0
  <button onClick={() => { detail := null }}>close</button>
  {if detail != null {
    <button onClick={() => {
      await wait() catch (e) => null
      seen := detail.id
    }}>{seen}</button>
  }}
}
```

```rx
-- types: TS18047
import { wait } from "./api"
type Item = { id: number }
export default component App() {
  source detail: Item | null := { id: 1 }
  source seen := 0
  <button onClick={() => {
    if (detail == null) return
    await wait() catch (e) => null
    seen := detail.id
  }}>{seen}</button>
}
```

## Accepted variants

Before the `await` the branch holds, and the read is narrowed.

```rx
-- accept
type Item = { id: number }
export default component App() {
  source detail: Item | null := { id: 1 }
  source seen := 0
  {if detail != null {
    <button onClick={() => { seen := detail.id }}>{seen}</button>
  }}
}
```
