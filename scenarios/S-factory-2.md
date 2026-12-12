# S-factory-2 — A reusable selection keeps its element type

Rules: RG-6, MO-9, TY-1.

## Modules

```rx
-- module: ./selection.rx
export fn createSelection<T>(initial: T) {
  source selected: T := initial
  action choose(item: T) { selected := item }
  action reset() { selected := initial }
  { selected, choose, reset }
}
```

## Program

```rx
import { createSelection } from "./selection.rx"
export default component App() {
  fruit = createSelection<string>("apple")
  page = createSelection(1)
  action change() { fruit.choose("pear") page.choose(2) }
  <p>{fruit.selected} {page.selected}</p>
}
```

## Frames

| instant | action | frame |
| --- | --- | --- |
| 0 | mount | `apple 1` |
| 1 | handler `change()` | `pear 2` |
| 2 | handler `fruit.reset()` | `apple 2` |

## Rejected variants

```rx
-- types: TS2345
import { createSelection } from "./selection.rx"
export default component App() {
  page = createSelection(1)
  <button onClick={() => { page.choose("two") }}>choose</button>
}
```
