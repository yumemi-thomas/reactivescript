# S-module-46 — action arguments across a package barrel

Rules AC-1f, MO-3, MO-9, TY-2. Calls may omit trailing optional
parameters. The checker verifies the same bounds for imported actions.

## Modules

```rx
-- module: ./announce.rx
export source status := "nothing"
export action announce(message: string, mode?: "assertive" | "polite", timeout?: number) {
  status := message + "/" + (mode ?? "polite") + "/" + str(timeout ?? 100)
}
export action clear() { status := "nothing" }
```

```rx
-- module: ./index.rx
export { announce as say, status, clear } from "./announce"
```

## Program

```rx
import { say, status, clear } from "./index"
export default component App() {
  action done(message?: string) { say(message ?? "saved") }
  <button onClick={() => { done() }}>{status}</button>
}
```

## Frames

| instant | action | frame |
| --- | --- | --- |
| 0 | mount | `nothing` |
| 1 | handler `done()` | `saved/polite/100` |
| 2 | handler `say("updated", "assertive", 250)` | `updated/assertive/250` |
| 3 | handler `clear()` | `nothing` |

## Rejected variants

```rx
-- reject: ARGUMENT_COUNT
import { say } from "./index"
export default component App() { <button onClick={() => { say() }}>empty</button> }
```

```rx
-- reject: ARGUMENT_COUNT
import { say } from "./index"
export default component App() { <button onClick={() => { say("hi", "polite", 5, 10) }}>extra</button> }
```

```rx
-- reject: ARGUMENT_COUNT
import { clear } from "./index"
export default component App() { <button onClick={() => { clear(1) }}>extra</button> }
```

```rx
-- reject: ARGUMENT_COUNT
action notify(text: string, wait?: number) { log(text) }
export default component App() { <button onClick={() => { notify() }}>empty</button> }
```

```rx
-- reject: PARSE
action notify(text?: string, wait: number) { log(text) }
export default component App() { <p>invalid parameters</p> }
```

```rx
-- types: TS2345
import { say } from "./index"
export default component App() { <button onClick={() => { say("hi", "loud") }}>bad</button> }
```
