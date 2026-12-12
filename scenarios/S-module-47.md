# S-module-47 — forward public JS types without a runtime import

Rules MO-5, MO-6c, MO-9, MO-11k. A UI package exposes its original
options type including render props. An import of that type is erased.

## Modules

```rx
-- module: ./api.d.rx
export type ItemProps = { label: string; children: (label: string) => View }
export pure fn unrelated(): number
```

```rx
-- module: ./types.rx
export type { ItemProps as Props } from "./api.js"
```

```rx
-- module: ./item.rx
import type { Props } from "./types"
export component Item(p: Props) { <span>{p.children(p.label)}</span> }
```

## Program

```rx
import { Item } from "./item"
import type { Props } from "./types"
export default component App() {
  name: Props["label"] = "ok"
  <Item label={name}>{view (label) { <b>{label.toUpperCase()}</b> }}</Item>
}
```

## Frames

| instant | action | frame |
| --- | --- | --- |
| 0 | mount | `OK` |

## Rejected variants

```rx
-- reject: NOT_EXPORTED
export type { unrelated } from "./api.js"
export default component App() { <i /> }
```

```rx
-- reject: MODULE_NOT_FOUND
export { unrelated } from "./api.js"
export default component App() { <i /> }
```

```rx
-- types: TS2322
import type { Props } from "./types"
export default component App() {
  name: Props["label"] = 123
  <p>{name}</p>
}
```
