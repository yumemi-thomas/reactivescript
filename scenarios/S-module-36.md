# S-module-36 — Aliases retain the identity of contexts and errors

Rules: MO-3, MO-9, RG-7b, R-f-5.

## Modules

```rx
-- module: ./domain.rx
export context user: string
export error Missing(id: number)
export fn find(id: number) => id > 0 ? "ok" : throw Missing(id)
export component Badge() { <b>{use user}</b> }
```

```rx
-- module: ./other.rx
export error Missing(id: number)
```

```rx
-- module: ./public/index.rx
export { user as current, Missing as Absent, find, Badge } from "../domain"
```

## Program

```rx
import { current, Absent as Gone, find } from "./public"
import { Badge } from "./domain"
export default component App() {
  provide current = "Ada"
  <p><Badge />:</p>
  errored fallback(e: Gone) { <i>missing</i> } { <b>{find(0)}</b> }
}
```

## Frames

| instant | action | frame |
| --- | --- | --- |
| 0 | mount | `Ada:missing` |

## Rejected variants

```rx
-- reject: UNHANDLED_FAILURE
import { find } from "./public"
import { Missing } from "./other"
export default component App() {
  errored fallback(e: Missing) { <i>wrong class</i> } { <b>{find(0)}</b> }
}
```
