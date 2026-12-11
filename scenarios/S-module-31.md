# S-module-31 — A function's result keeps its semantics through composition

Rules: R-io-3a, MO-3, MO-9.

## Modules

```rx
-- module: ./state.rx
export fn choose(pair, flag) { flag ? pair[0] : pair[1] }
export fn pack(x) { { nested: [x] } }
export fn counter(ref start: number) {
  source current := peek(start)
  { get: () => current, label: "ok" }
}
source n := 0
action inc() { n := n + 1 }
fn read() { n }
fn delay(x) { () => x }
export fn wrap(x) { delay(x) }
export fn produce() { () => inc }
export fn controls() { { run: inc, read: read } }
```

```rx
-- module: ./api.rx
import { controls } from "./state.rx"
export api = { current: controls() }
```

```rx
-- module: ./services.rx
import { save } from "./api.js"
export context service: { save: () => void } = { save: save }
export component Provide(props: { children: View }) {
  provide service = { save: save }
  {props.children}
}
```

## Program

```rx
import { api } from "./api.rx"
import { counter } from "./state.rx"
source labels := []
export default component App() {
  source rows := [1, 2]
  <ul>{for r in rows {
    c = counter(r)
    <li onClick={() => { labels := [...labels, c.label] }}>{c.get()}</li>
  }}</ul>
  <button onClick={() => { api.current.run() }}>{api.current.read()}</button>
}
```

## Rejected variants

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
import { api } from "./api.rx"
export default component App() {
  <p>{str(api.current.run())}</p>
}
```

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
import { controls, choose, pack } from "./state.rx"
export default component App() {
  source flag := true
  selected = choose([controls().read, controls().run], flag)
  nested = pack(selected)
  <p>{str(nested.nested[0]())}</p>
}
```

```rx
-- reject: REGION_ESCAPE
import { counter } from "./state.rx"
source handlers := []
export default component App() {
  source rows := [1, 2]
  <ul>{for r in rows {
    c = counter(r)
    <li onClick={() => { handlers := [...handlers, c.get] }}>{r}</li>
  }}</ul>
}
```

```rx
-- reject: IO_IN_REACTIVE
import { pack } from "./state.rx"
import { save } from "./api.js"
export default component App() {
  wrapper = pack(save)
  <p>{str(wrapper.nested[0]())}</p>
}
```

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
import { produce } from "./state.rx"
export default component App() {
  make = produce()
  run = make()
  <p>{str(run())}</p>
}
```

```rx
-- reject: INSTANTIATION_NOT_BOUND
import { counter } from "./state.rx"
export default component App() {
  tools = { counter: counter }
  <p>{tools.counter(1).get()}</p>
}
```

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
export default component App() {
  <p>{str(later().run())}</p>
}
fn later() { { run: bad } }
action bad() {}
```

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
import { wrap, controls } from "./state.rx"
export default component App() {
  delayed = wrap(controls().run)
  <p>{str(delayed()())}</p>
}
```

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
export default component App() {
  <button onClick={later().run()}>go</button>
}
fn later() { { run: bad } }
action bad() {}
```

```rx
-- reject: IO_IN_REACTIVE
import { service } from "./services.rx"
export default component App() {
  api = use service
  <p>{str(api.save())}</p>
}
```

```rx
-- reject: IO_IN_REACTIVE
import { Provide, service } from "./services.rx"
component Read() {
  api = use service
  <p>{str(api.save())}</p>
}
export default component App() { <Provide><Read /></Provide> }
```
