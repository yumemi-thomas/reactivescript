# S-module-44 — typed native render props through a package barrel

Rules MO-11k, MO-3, MO-9, RG-4c, RG-7b, TY-3. The caller names a view's
locals. The callee passes the arguments and provides the context at the
point of invocation. Named slots and children may be used together.

## Modules

```rx
-- module: ./picker.rx
export context label: string
type Child<T> = (row: { value: T }) => View
type PickerProps<T> = {
  value: T
  children: Child<T>
  header: (title: string) => View
}
export component Picker<T extends string>(props: PickerProps<T>) {
  provide label = "inner"
  <section>
    {props.header("items")}
    {props.children({ value: props.value })}
  </section>
}
export component Optional(props: { children?: (value: string) => View }) {
  <p>{if props.children { {props.children("here")} } else { <i>empty</i> }}</p>
}
export component Plain(props: { children?: View }) { <i>{props.children}</i> }
```

```rx
-- module: ./index.rx
export { Picker, Optional, Plain, label } from "./picker"
```

## Program

```rx
import { Picker, Optional, label } from "./index"
source selected := "red"
export default component App() {
  prefix = "outer"
  <Picker value={selected}>
    {view header (title) { <h2>{title}:{use label}</h2> }}
    {view (row) {
      text = row.value.toUpperCase()
      <b>{prefix}-{text}-{use label}</b>
    }}
  </Picker>
  <Optional />
}
```

## Frames

| instant | action | frame |
| --- | --- | --- |
| 0 | mount | `items:innerouter-RED-innerempty` |
| 1 | handler `selected := "blue"` | `items:innerouter-BLUE-innerempty` |

## Rejected variants

```rx
-- reject: VIEW_FN_EXPECTED
import { Picker } from "./index"
export default component App() { <Picker value="a"><b>static</b></Picker> }
```

```rx
-- reject: VIEW_FN_MISPLACED
import { Plain } from "./index"
export default component App() { <Plain>{view (s) { <b>{s}</b> }}</Plain> }
```

```rx
-- reject: VIEW_FN_MISPLACED
import { Optional } from "./index"
export default component App() { <Optional>{view other (n) { <b>{n}</b> }}</Optional> }
```

```rx
-- reject: VIEW_FN_MISPLACED
import { Picker } from "./index"
export default component App() {
  <Picker value="a">
    {view header (a) { <h2>{a}</h2> }}
    {view header (b) { <h3>{b}</h3> }}
    {view (v) { <i>{v.value}</i> }}
  </Picker>
}
```

```rx
-- types: TS2339
import { Optional } from "./index"
export default component App() { <Optional>{view (value) { <b>{value.getTime()}</b> }}</Optional> }
```
