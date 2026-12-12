# S-module-53 — a returned factory uses the binding's provider

Rules RG-6, RG-7b, MO-3. A factory may be shared by unrelated regions.
Each call checks and reads that region's context. The context's action
paths survive both the factory and the cross-file wrapper.

## Modules

```rx
-- module: ./scope.rx
export context Data: { name: string; save: () => void }
fn read() => use Data
export fn factory() => () => read()
```

```rx
-- module: ./index.rx
import { factory } from "./scope"
export { Data } from "./scope"
export make = factory()
```

## Program

```rx
import { make, Data } from "./index"
source name := "outer"
action save() { name := "saved" }
component Section() {
  provide Data = { name: "inner", save }
  value = make()
  <span>{value.name}</span>
}
export default component App() {
  provide Data = { name, save }
  value = make()
  <button onClick={value.save}>{value.name}</button>
  <Section />
}
```

## Frames

| instant | action | frame |
| --- | --- | --- |
| 0 | mount | `outerinner` |
| 1 | handler `save()` | `savedinner` |

## Rejected variants

```rx
-- reject: CONTEXT_NOT_FOUND
import { make } from "./index"
export default component App() {
  value = make()
  <span>{value.name}</span>
}
```

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
import { make, Data } from "./index"
action save() { log(1) }
export default component App() {
  provide Data = { name: "x", save }
  value = make()
  <span>{str(value.save())}</span>
}
```
