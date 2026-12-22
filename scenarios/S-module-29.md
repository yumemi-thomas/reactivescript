# S-module-29 — Actions stay imperative through values

Rules: R-io-2, IO-2, SC-4, MO-3, MO-9.

## Modules

```rx
-- module: ./state.rx
source n := 0
export action inc() { n := n + 1 }
fn twice(x: number) { x * 2 }
export context defaults: { run: () => void } = { run: inc }
export controls = { nested: { run: inc }, compute: twice }
```

## Program

```rx
import { controls } from "./state.rx"
export default component App() {
  go = controls.nested.run
  <button onClick={go}>increment</button>
  <button onClick={() => { go() }}>{controls.compute(2)}</button>
}
```

## Rejected variants

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
import { controls } from "./state.rx"
export default component App() {
  <p>{controls.nested.run()}</p>
}
```

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
import { inc } from "./state.rx"
export default component App() {
  box = { run: inc }
  alias = box.run
  <button onClick={alias()}>bad</button>
}
```

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
import { controls } from "./state.rx"
fn bad() { controls.nested.run() }
export default component App() {
  <p>{bad()}</p>
}
```

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
import { inc } from "./state.rx"
component Reader(props: { run: () => void }) {
  <p>{props.run()}</p>
}
export default component App() {
  <Reader run={inc} />
}
```

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
import { inc } from "./state.rx"
export default component App() {
  source choose := true
  fn read() { 1 }
  callbacks = [choose ? inc : read]
  <p>{callbacks[0]()}</p>
}
```

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
import { inc } from "./state.rx"
context controls: { run: () => void } = { run: inc }
export default component App() {
  c = use controls
  <p>{str(c.run())}</p>
}
```

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
import { defaults } from "./state.rx"
export default component App() {
  c = use defaults
  <p>{str(c.run())}</p>
}
```
