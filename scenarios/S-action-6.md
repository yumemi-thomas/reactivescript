# S-action-6 — an exported source holds what its writes may leave there

Rules: R-f-6, MO-3, MO-9. An importer calls what an exported source holds
after any write its module makes, not only what it was declared with: the
source's printed value joins, at the path each write names, what the write
stores — a function written is an updater (W-1a), so what it answers is
stored; a key the checker cannot read is every field. `arm` below leaves
`save` in `h.click`, so `h.click()` answers a promise that rejects, and an
importer that drops it is `REJECTION_DROPPED`, through the module's body and
through its installed signature alike (the writes themselves are refused too
since 2026-12-16, R-f-6a: the modules are kept as written, for what their
importers are told and for packages built before). A sibling the writes leave alone
(`h.other`) keeps what it was declared with.

## Modules

```rx
-- module: ./lib.rx
action quiet() {}
action save() rejects(Error) { let r = await fetch("save") }
export source h := { click: quiet, other: quiet }
export action arm() { h.click := c => save }
```

```rx
-- module: ./store.rx
action quiet() {}
action save() rejects(Error) { let r = await fetch("save") }
export source h := { click: quiet, other: save }
export source g := { click: quiet, other: save }
export action armH() { h.click := c => { let next = save; return next } }
export action armG() { g := c => ({ ...c, click: c.other }) }
```

```rx
-- module: ./moves.rx
action quiet() {}
action save() rejects(Error) { let response = await fetch("save") }
export source initial := save
export source callbacks := { click: quiet, middle: quiet, other: quiet, safe: quiet }
export action moveAgain() { callbacks := c => ({ ...c, click: c.middle }) }
export action move() { callbacks := c => ({ ...c, middle: c.other }) }
export action arm() { callbacks.other := c => save }
```

```rx
-- module: ./safe.rx
action quiet() {}
export source outcome := "idle"
action save() { try { let r = await fetch("save"); outcome := "saved" } catch (e) { outcome := "failed" } }
export source h := { click: quiet, other: quiet }
export action arm() { h.click := c => save }
```

## Program

```rx
import { h, arm, outcome } from "./safe"
export default component App() {
  action go() { try { await h.click() } catch (e) {} }
  <button onClick={arm}>arm</button>
  <button onClick={go}>save</button>
  <button onClick={() => h.other()}>other</button>
  <p>{outcome}</p>
}
```

## Frames

| instant | action                 | frame    |
| ------- | ---------------------- | -------- |
| 0       | mount                  | `armsaveotheridle` |
| 1       | handler `arm()`        | `armsaveotheridle` |
| 2       | handler `go()`         | `armsaveotheridle` |
| 3       | reject "save" "down"   | `armsaveotherfailed` |

Instant 3: `arm` left `save` in `h.click`, and `save` handles its own
failure. The module that leaves one that rejects there is refused, and so is
the importer that drops its answer.

## Rejected variants

```rx
-- reject: REJECTING_FUNCTION_VALUE
import { h, arm } from "./lib"
export default component App() {
  source status := "idle"
  action go() { try { await h.click(); status := "saved" } catch (e) { status := "failed" } }
  <button onClick={arm}>arm</button>
  <button onClick={go}>save</button>
  <button onClick={() => h.other()}>other</button>
  <p>{status}</p>
}
```

```rx
-- reject: REJECTION_DROPPED
import { h, arm } from "./lib"
export default component App() {
  <button onClick={arm}>arm</button>
  <button onClick={() => h.click()}>save</button>
}
```

Both stores can end up with a rejecting action in `click`. The first
updater returns a local binding. The second copies a different field
from the previous value.

```rx
-- reject: REJECTION_DROPPED
import { h, armH } from "./store"
export default component App() {
  <button onClick={armH}>arm</button>
  <button onClick={() => h.click()}>save</button>
}
```

```rx
-- reject: REJECTION_DROPPED
import { g, armG } from "./store"
export default component App() {
  <button onClick={armG}>arm</button>
  <button onClick={() => g.click()}>save</button>
}
```

The initial callback and a callback reached after two moves can both
reject. The moves are declared in reverse order to check that the
signature accounts for events in any order.

```rx
-- reject: REJECTION_DROPPED
import { initial } from "./moves"
export default component App() {
  <button onClick={() => initial()}>save</button>
}
```

```rx
-- reject: REJECTION_DROPPED
import { h } from "./store"
export default component App() {
  <button onClick={() => h.other()}>save</button>
}
```

```rx
-- reject: REJECTION_DROPPED
import { callbacks, arm, move, moveAgain } from "./moves"
export default component App() {
  <button onClick={arm}>arm</button>
  <button onClick={move}>move</button>
  <button onClick={moveAgain}>move again</button>
  <button onClick={() => callbacks.click()}>save</button>
}
```

`moves.rx` keeps `save` in two sources, whichever field an importer calls:

```rx
-- reject: REJECTING_FUNCTION_VALUE
import { callbacks } from "./moves"
export default component App() {
  <button onClick={() => callbacks.safe()}>safe</button>
}
```

```rx
-- accept
import { h } from "./safe"
export default component App() {
  <button onClick={() => h.click()}>save</button>
}
```
