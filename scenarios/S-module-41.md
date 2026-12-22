# S-module-41 — JS controls keep their effects when a native factory exports them

Rules MO-10b, MO-3a, MO-9, R-io-3. A JS timer is wrapped, renamed and
re-exported. A value-returning method is still a read. The void-returning
methods are commands even when passed through higher-order helpers.

## Modules

```rx
-- module: ./platform.d.rx
export pure fn timer(): { active: () => boolean; start: () => void; nested: { cancel: (id: number) => void }; stop?: VoidFunction } instantiates
export pure fn remote(): Promise<{ current: () => number; clear: () => void }>
export type Command = (id: number) => void
export interface Panel { close(id: number): void; current(): number; readonly clear: Command }
export type Options = { run: Command; next?: Options }
export pure fn runNow(options: Options): number
export pure fn generic<Command>(value: Command): Command
export type RemotePanel = Promise<Panel>
export pure fn consume(job: () => RemotePanel): number
export pure fn named(): RemotePanel
export pure fn inline(): { close(id: number): void; current(): number }
export pure fn tagged(): Promise<{ tag: "x>y" | "a,b"; clear: () => void }>
export pure fn service(): { request: () => Promise<{ clear: () => void }> }
export pure fn deferred(): PromiseLike<{ clear: VoidFunction }>
export pure fn lookup(): { reset: () => void; count: () => number }
```

```rx
-- module: ./controls.rx
import { timer, lookup, remote, service, named } from "./platform"
export fn createControls() {
  api = timer()
  api
}
export fn rename() {
  api = timer()
  { read: api.active, write: api.start, nested: api.nested, stop: api.stop }
}
export fn load() => remote()
export fn getPanel() => named()
export fn connect() => service()
export fn controls() => lookup()
export fn invoke(f: () => void) => f()
```

```rx
-- module: ./index.rx
export { createControls, rename, controls, invoke, load, connect, getPanel } from "./controls"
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
-- reject: IO_IN_REACTIVE
import { controls } from "./index"
fn run() => controls().reset()
bad = run()
```

Awaiting a foreign result removes the promise. It must keep the commands on
the resolved value, including when an exported wrapper returned the promise.

```rx
-- reject: IO_IN_REACTIVE
import { remote } from "./platform"
api = await remote()
bad = api.clear()
```

```rx
-- reject: IO_IN_REACTIVE
import { load, invoke } from "./index"
api = await load()
bad = invoke(api.clear)
```

```rx
-- reject: IO_IN_REACTIVE
import { connect } from "./index"
svc = connect()
api = await svc.request()
clear = api.clear
bad = clear()
```

```rx
-- reject: IO_IN_REACTIVE
import { deferred } from "./platform"
api = await deferred()
bad = api.clear()
```

```rx
-- accept
import { load } from "./index"
api = await load()
count = api.current()
action reset() { try { api.clear() } catch {} }
```

Punctuation inside a literal type has no effect on the shape of the result.

```rx
-- reject: IO_IN_REACTIVE
import { tagged } from "./platform"
api = await tagged()
bad = api.clear()
```

```rx
-- reject: ASYNC_CALLBACK
import { service } from "./platform"
svc = service()
bad = [1].filter(() => svc.request())
```

An explicit local type declaration and TypeScript method syntax describe the
same effects as a function-valued property written directly in the result.

```rx
-- reject: IO_IN_REACTIVE
import { getPanel } from "./index"
panel = await getPanel()
bad = panel.close(1)
```

```rx
-- reject: IO_IN_REACTIVE
import { named } from "./platform"
panel = await named()
clear = panel.clear
bad = clear(2)
```

```rx
-- reject: IO_IN_REACTIVE
import { inline } from "./platform"
panel = inline()
bad = panel.close(1)
```

```rx
-- accept
import { getPanel } from "./index"
panel = await getPanel()
count = panel.current()
action change() { try { panel.clear(1); panel.close(2) } catch {} }
```

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
import { runNow } from "./platform"
source value := 0
action change(id: number) { value := id }
bad = runNow({ run: change })
```

```rx
-- accept
import { generic } from "./platform"
fn read(n: number) => n
pick = generic(read)
answer = pick(3)
```

An asynchronous callback remains asynchronous when just its answer is named.

```rx
-- accept
import { consume, named } from "./platform"
value = consume(named)
```
