# S-module-42 — a generic native component through an index

Rules TY-3, MO-3, RG-4b. The value constrains the callback and the same
type is checked inside the component. No type arguments reach the renderer.

## Modules

```rx
-- module: ./pick.rx
export type Choice<T extends string> = { value: T; onChange: (value: T) => void }
export component Pick<T extends string>(props: Choice<T>) {
  <button onClick={() => { props.onChange(props.value) }}>{props.value}</button>
}
```

```rx
-- module: ./index.rx
export { Pick } from "./pick"
```

## Program

```rx
import { Pick } from "./index"
export default component App() {
  source selected: string := "one"
  <Pick value={selected} onChange={value => { selected := value.toUpperCase() }} />
}
```

## Frames

| instant | action | frame |
| --- | --- | --- |
| 0 | mount | `one` |
| 1 | handler `selected := "two"` | `two` |

## Rejected variants

```rx
-- types: TS2322
import { Pick } from "./index"
export default component App() {
  <Pick value={123} onChange={v => { log(v) }} />
}
```

```rx
-- types: TS2339
import { Pick } from "./index"
export default component App() {
  <Pick value="red" onChange={v => { log(v.getTime()) }} />
}
```
