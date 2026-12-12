# S-module-50 — explicit statement callbacks on native components

Rules SC-3, W-2, MO-3. A native prop can take an inline action under
any name. The component's reactive calls still constrain that prop.

## Modules

```rx
-- module: ./items.rx
export component List(p: { scrollToItem: (key: string) => void }) {
  action move() { p.scrollToItem("b") }
  <button onClick={move}>Next</button>
}
export component Read(p: { compare: (x: number) => void }) {
  <b>{str(p.compare(1))}</b>
}
export component Forward(p: { notify: (x: number) => void }) {
  <Read compare={p.notify} />
}
```

```rx
-- module: ./index.rx
export { List, Forward } from "./items"
```

## Program

```rx
import { List } from "./index"
export default component App() {
  source key := "a"
  <List scrollToItem={name => { key := name }} />
  <output>{key}</output>
}
```

## Frames

| instant | action | frame |
| --- | --- | --- |
| 0 | mount | `Nexta` |
| 1 | handler `move()` | `Nextb` |

## Rejected variants

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
import { Forward } from "./index"
export default component App() {
  source n := 0
  <Forward notify={v => { n := v }} />
}
```

```rx
-- reject: REACTIVE_WRITE_IN_OWNED_SCOPE
import { List } from "./index"
export default component App() {
  source key := "a"
  <List scrollToItem={["a"].map(name => { key := name })[0]} />
}
```
