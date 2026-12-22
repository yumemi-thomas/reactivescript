# S-module-77 — cleanup and callback contracts through native modules

Rules include EF-5a, E-9, MO-3 and MO-10m.

## Modules

```rx
-- module: ./host.d.rx
export type Cancel = VoidFunction
export fn listen(): Cancel
export fn start(cb: handler () => void): () => void instantiates
export pure fn createOwned(): VoidFunction instantiates
export pure fn callback(): VoidFunction
export fn takesArg(): (x: number) => void
export fn read(): () => number
export pure fn dispatch(rows: [string, () => void][]): void
export type Row = [string, handler () => void]
export pure fn subscribe(rows: Row[]): void
export pure fn resolve(x: Window | undefined | (() => Window)): Window | undefined
export const browser: Window | undefined
export const getter: Window | (() => Window)
export const unknownTarget
export const callbackTarget: () => Window
```

```rx
-- module: ./lib.rx
import { listen, start, subscribe } from "./host.js"
export alias = listen
export fn supply() => listen
export fn launch(cb: handler () => void): VoidFunction {
  stop = start(cb)
  stop
}
export fn nested(cb: handler () => void): VoidFunction {
  source n := 0
  stop = launch(cb)
  stop
}
export fn register(cb: handler () => void) => subscribe([["", cb]])
```

```rx
-- module: ./barrel.rx
export { alias as watch, supply, launch, register } from "./lib"
```

## Program

```rx
import { watch, supply, launch, register } from "./barrel"
import { resolve, browser } from "./host.js"
export default component App() {
  source n := 0
  target = resolve(browser)
  owned = launch(() => { n := 1 })
  events = register(() => { n := 2 })
  effect () {
    let a = watch()
    let b = supply()()
    let c = launch(() => { n := 3 })
    return () => { a(); b(); c() }
  }
  <p>{n}</p>
}
```

## Rejected variants and controls

```rx
-- reject: DISPOSER_DROPPED
import { listen } from "./host.js"
alias = listen
export default component App() {
  effect () { let local = alias; local() }
  <p/>
}
```

```rx
-- reject: DISPOSER_DROPPED
import { watch } from "./barrel"
export default component App() {
  effect () { let stop = watch() }
  <p/>
}
```

```rx
-- reject: DISPOSER_DROPPED
import { supply } from "./barrel"
export default component App() {
  effect () { supply()() }
  <p/>
}
```

```rx
-- reject: DISPOSER_DROPPED
import { launch } from "./barrel"
export default component App() {
  <button onClick={() => { launch(() => {}) }}>go</button>
}
```

```rx
-- accept
import { callback, takesArg, read } from "./host.js"
fn ordinary(): VoidFunction => () => undefined
export default component App() {
  effect () { callback(); takesArg(); read(); ordinary() }
  <p/>
}
```

```rx
-- reject: INSTANTIATION_NOT_BOUND
import { createOwned } from "./host.js"
fn owned(): VoidFunction {
  stop = createOwned()
  stop
}
export default component App() {
  effect () { let stop = owned(); stop() }
  <p/>
}
```

```rx
-- reject: INSTANTIATION_NOT_BOUND
import { start } from "./host.js"
fn stateful(cb: handler () => void): VoidFunction {
  source n := 0
  stop = start(cb)
  stop
}
export default component App() {
  effect () { let stop = stateful(() => {}); stop() }
  <p/>
}
```

```rx
-- reject: INSTANTIATION_NOT_BOUND
import { nested } from "./lib"
export default component App() {
  effect () { let stop = nested(() => {}); stop() }
  <p/>
}
```

```rx
-- reject: HANDLER_NOT_PROVEN
import { dispatch } from "./host.js"
export fn wrong(cb: handler () => void) => dispatch([["", cb]])
```

```rx
-- accept
import { subscribe } from "./host.js"
export fn safe(cb: handler () => void) => subscribe([["", cb]])
```

```rx
-- reject: IO_IN_REACTIVE
import { resolve, callbackTarget } from "./host.js"
export result = resolve(callbackTarget)
```

```rx
-- reject: IO_IN_REACTIVE
import { resolve, getter } from "./host.js"
export result = resolve(getter)
```

```rx
-- reject: IO_IN_REACTIVE
import { resolve, unknownTarget } from "./host.js"
export result = resolve(unknownTarget)
```
