# S-module-30 — A reactive callback must be pure at the application

Rules: R-io-2, IO-2, MO-3, MO-9, RG-7b, SC-4.

## Modules

```rx
-- module: ./shared.rx
export context cart: { add: () => void }
export component Count() {
  c = use cart
  <p>{str(c.add())}</p>
}
export component Reader(props: { run: () => void }) {
  alias = props.run
  <p>{str(alias())}</p>
}
export component Button(props: { run: () => void }) {
  <button onClick={() => { props.run() }}>click</button>
}
```

```rx
-- module: ./wrapper.rx
import { Reader, cart } from "./shared.rx"
export component Wrapper(props: { api: { run: () => void } }) {
  <Reader run={props.api.run} />
}
export component Provider(props: { children: View }) {
  source n := 0
  action add() { n := n + 1 }
  provide cart = { add: add }
  {props.children}
}
```

## Program

```rx
import { Button, Count, cart } from "./shared.rx"
import { Wrapper } from "./wrapper.rx"
export default component App() {
  source n := 0
  action inc() { n := n + 1 }
  fn read() { n }
  provide cart = { add: read }
  <Wrapper api={{ run: read }} />
  <Count />
  <Button run={inc} />
}
```

## Rejected variants

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
import { Wrapper } from "./wrapper.rx"
export default component App() {
  source n := 0
  action inc() { n := n + 1 }
  <Wrapper api={{ run: inc }} />
}
```

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
import { Count, cart } from "./shared.rx"
export default component App() {
  source n := 0
  action inc() { n := n + 1 }
  provide cart = { add: inc }
  <Count />
}
```

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
import { Count } from "./shared.rx"
import { Provider } from "./wrapper.rx"
export default component App() {
  <Provider><Count /></Provider>
}
```

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
import { cart } from "./shared.rx"
component Badge() {
  c = use cart
  <button onClick={c.add()}>bad</button>
}
export default component App() {
  source n := 0
  action inc() { n := n + 1 }
  provide cart = { add: inc }
  <Badge />
}
```

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
component Badge(props: { onAdd: () => void }) {
  <span>{str(props.onAdd())}</span>
}
export default component App() {
  source n := 0
  <Badge onAdd={() => { n := n + 1 }} />
}
```

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
component Tree(props) {
  <span>{props.node.read()}</span>
  <Tree node={props.node.child} />
}
export default component App() {
  source n := 0
  action inc() { n := n + 1 }
  fn read() { n }
  <Tree node={{ read: read, child: { read: inc } }} />
}
```
