# S-module-39 — native component refs follow their actual use

Rules SC-4, MO-3, MO-9, MO-10g, RG-4d. A wrapper can pass a ref on to the DOM. Reactive use of that ref propagates a purity requirement to callers, including through a barrel.

## Modules

```rx
-- module: ./button.rx
export component Button(props: { ref?: (el: Element) => void; children?: View }) {
  <button ref={props.ref}>{props.children}</button>
}
export component Eager(props: { ref: (el: number) => void }) {
  run = props.ref
  <p>{str(run(1))}</p>
}
```

```rx
-- module: ./index.rx
export { Button, Eager } from "./button"
```

## Program

```rx
import { Button } from "./index"
export default component App() {
  source mounted := false
  <Button ref={(el: Element) => { mounted := true }}>Save</Button>
}
```

## Frames

| instant | action | frame |
| --- | --- | --- |
| 0 | mount | `Save` |

## Rejected variants

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
import { Eager } from "./index"
export default component App() {
  source n := 0
  <Eager ref={(value: number) => { n := value }} />
}
```

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
import { Button } from "./index"
export default component App() {
  action update() {}
  <Button ref={update()} />
}
```
