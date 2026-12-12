# S-factory-3 — A factory belongs to the branch that calls it

Rules: RG-6, O-2, O-3, EF-5.

## Modules

```rx
-- module: ./dialog.rx
export fn createLabel(ref title: string) { { title } }
export fn createDialog(ref title: string) {
  source open := false
  action show() { open := true }
  action close() { open := false }
  effect () { log("mount") fn () => log("cleanup") }
  { open, show, close, title }
}
```

## Program

```rx
import { createDialog } from "./dialog.rx"
export default component App() {
  source visible := true
  source label := "A"
  if visible {
    dialog = createDialog(label)
    action launch() { dialog.show() }
    <p>{dialog.title} {dialog.open ? "open" : "closed"}</p>
  } else { <p>gone</p> }
}
```

## Frames

| instant | action | frame | effect |
| --- | --- | --- | --- |
| 0 | mount | `A closed` | `log(mount)` |
| 1 | handler `launch()` | `A open` | — |
| 2 | handler `label := "B"` | `B open` | — |
| 3 | handler `visible := false` | `gone` | `log(cleanup)` |
| 4 | handler `visible := true` | `B closed` | `log(mount)` |

## Rejected variants

```rx
-- reject: REGION_ESCAPE
import { createDialog } from "./dialog.rx"
source saved := []
export default component App() {
  if true {
    dialog = createDialog("Export")
    <button onClick={() => { saved := [dialog] }}>save</button>
  }
}
```

```rx
-- reject: REGION_ESCAPE
import { createDialog } from "./dialog.rx"
source saved := []
export default component App() {
  if true {
    dialog = createDialog("Export")
    <button onClick={() => { saved := [dialog.show] }}>save</button>
  }
}
```

Even a record with no actions retains its owner's live accessors.

```rx
-- reject: REGION_ESCAPE
import { createLabel } from "./dialog.rx"
source saved := []
export default component App() {
  if true {
    label = createLabel("Export")
    <button onClick={() => { saved := [label] }}>save</button>
  }
}
```
