# S-module-41 — JS controls keep their effects when a native factory exports them

Rules MO-10b, MO-3a, MO-9, R-io-3. A JS timer is wrapped, renamed and
re-exported. A value-returning method is still a read. The void-returning
methods are commands even when passed through higher-order helpers.

## Modules

```rx
-- module: ./platform.d.rx
export pure fn timer(): { active: () => boolean; start: () => void; nested: { cancel: (id: number) => void }; stop?: VoidFunction } instantiates
export pure fn lookup(): { reset: () => void; count: () => number }
```

```rx
-- module: ./controls.rx
import { timer, lookup } from "./platform"
export fn createControls() {
  api = timer()
  api
}
export fn rename() {
  api = timer()
  { read: api.active, write: api.start, nested: api.nested, stop: api.stop }
}
export fn controls() => lookup()
export fn invoke(f: () => void) => f()
```

```rx
-- module: ./index.rx
export { createControls, rename, controls, invoke } from "./controls"
```

## Program

```rx
import { createControls, rename, controls, invoke } from "./index"
a = createControls()
b = rename()
values = controls()
action change() {
  a.start()
  invoke(b.write)
  b.nested.cancel(2)
  values.reset()
}
export default component App() {
  <button onClick={change}>{a.active()} {b.read()} {values.count()}</button>
}
```

## Rejected variants

```rx
-- reject: IO_IN_REACTIVE
import { createControls } from "./index"
a = createControls()
bad = a.start()
```

```rx
-- reject: IO_IN_REACTIVE
import { rename } from "./index"
a = rename()
{ write } = a
bad = write()
```

```rx
-- reject: IO_IN_REACTIVE
import { rename, invoke } from "./index"
a = rename()
bad = invoke(a.write)
```

```rx
-- reject: IO_IN_REACTIVE
import { rename } from "./index"
a = rename()
bad = a.nested.cancel(3)
```

```rx
-- reject: IO_IN_REACTIVE
import { createControls } from "./index"
a = createControls()
bad = a.stop()
```

```rx
-- reject: IO_IN_FN
import { controls } from "./index"
fn bad() => controls().reset()
```
