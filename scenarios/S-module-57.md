# S-module-57 — indirect invocation and collection results

## Modules

```rx
-- module: ./host.d.rx
export pure fn controls(): { clear(): void; read(): number; request(): Promise<number> }
```

```rx
-- module: ./helpers.rx
export fn run(f) => f.call(null)
export fn bindLater(f) => f.bind(null)
export fn invoke(f) => f()
export fn take(xs) => xs.slice().at(0)
export fn pack(f) => invoke.bind(null, f)
```

```rx
-- module: ./index.rx
export { run, bindLater, invoke, take, pack } from "./helpers"
```

`Function.prototype`'s own (`f.call`, `f.apply`, `f.bind`) are refused where
they are written since 2026-12-16 (R-io-5a): `helpers.rx` is kept as it was,
for what its callers are told, and `plain.rx` says the same with closures.

```rx
-- module: ./plain.rx
export fn run(f) => f()
export fn bindLater(f) => () => f()
export fn invoke(f) => f()
export fn take(xs) => xs.slice().at(0)
export fn pack(f) => () => invoke(f)
```

## Program

```rx
import { controls } from "./host"
import { run, bindLater, pack, take } from "./plain"
api = controls()
a = run(api.read)
b = bindLater(api.read)
c = b()
d = pack(api.read)
e = d()
f = take([api.read])
g = f()
action clear() { api.clear() }
```

## Rejected variants

```rx
-- reject: FUNCTION_ADAPTER
import { controls } from "./host"
import { run, bindLater, pack, take } from "./index"
api = controls()
a = run(api.read)
b = bindLater(api.read)
c = b()
d = pack(api.read)
e = d()
f = take([api.read])
g = f()
action clear() { api.clear.call(null) }
```

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
import { run, bindLater, invoke, take, pack } from "./index"
source n := 0
action save() { n := 1 }
fn read() => 0
bad = save.call(null)
```

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
import { run, bindLater, invoke, take, pack } from "./index"
source n := 0
action save() { n := 1 }
fn read() => 0
bad = save["apply"](null, [])
```

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
import { run, bindLater, invoke, take, pack } from "./index"
source n := 0
action save() { n := 1 }
fn read() => 0
bad = run(save)
```

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
import { run, bindLater, invoke, take, pack } from "./index"
source n := 0
action save() { n := 1 }
fn read() => 0
bad = bindLater(save)()
```

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
import { run, bindLater, invoke, take, pack } from "./index"
source n := 0
action save() { n := 1 }
fn read() => 0
bad = invoke.call(null, save)
```

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
import { run, bindLater, invoke, take, pack } from "./index"
source n := 0
action save() { n := 1 }
fn read() => 0
bad = invoke.apply(null, [save])
```

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
import { run, bindLater, invoke, take, pack } from "./index"
source n := 0
action save() { n := 1 }
fn read() => 0
bad = pack(save)()
```

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
import { run, bindLater, invoke, take, pack } from "./index"
source n := 0
action save() { n := 1 }
fn read() => 0
bad = take([save])()
```

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
import { run, bindLater, invoke, take, pack } from "./index"
source n := 0
action save() { n := 1 }
fn read() => 0
bad = [save].toReversed()[0]()
```

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
import { run, bindLater, invoke, take, pack } from "./index"
source n := 0
action save() { n := 1 }
fn read() => 0
bad = [read].concat([save])[1]()
```

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
import { run, bindLater, invoke, take, pack } from "./index"
source n := 0
action save() { n := 1 }
fn read() => 0
bad = [[save]].flat()[0]()
```

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
import { run, bindLater, invoke, take, pack } from "./index"
source n := 0
action save() { n := 1 }
fn read() => 0
bad = [read].with(0, save)[0]()
```

```rx
-- reject: IO_IN_REACTIVE
import { controls } from "./host"
api = controls()
bad = api.clear.call(null)
```

```rx
-- reject: ASYNC_CALLBACK
import { controls } from "./host"
api = controls()
bad = [1].map(api.request.bind(null))
```

```rx
-- reject: IO_IN_REACTIVE
import { controls } from "./host"
api = controls.call(null)
bad = api.clear()
```

A method kept for later is called where it is needed (a closure in an
equation is reactive scope, where `clear` is io):

```rx
-- reject: FUNCTION_ADAPTER
import { controls } from "./host"
api = controls()
bound = api.clear.bind(null)
action clear() { bound() }
```

```rx
-- accept
import { controls } from "./host"
api = controls()
action clear() { api.clear() }
```

Arguments given beforehand are a closure's too:

```rx
-- reject: FUNCTION_ADAPTER
import { controls } from "./host"
api = controls()
fn useSecond(a, b) => b()
a = useSecond.apply(null, [api.clear, api.read])
b = useSecond.bind(null, api.clear)
c = b(api.read)
```

```rx
-- accept
import { controls } from "./host"
api = controls()
fn useSecond(a, b) => b()
a = useSecond(api.clear, api.read)
b = (g) => useSecond(api.clear, g)
c = b(api.read)
```

```rx
-- reject: IO_IN_REACTIVE
import { controls } from "./host"
api = controls()
fn useSecond(a, b) => b()
b = useSecond.bind(null, api.read)
bad = b(api.clear)
```

```rx
-- reject: IO_IN_REACTIVE
import { controls } from "./host"
api = controls()
fn flatten(xs) => xs.flat()
bad = flatten([[api.clear]])[0]()
```

An importer of `helpers.rx` sees its refusals (`f.call`, `f.bind`):

```rx
-- reject: FUNCTION_ADAPTER
import { take } from "./index"
source n := 0
action save() { n := 1 }
fn read() => 0
ok = take([read, save])()
```

```rx
-- accept
import { take } from "./plain"
source n := 0
action save() { n := 1 }
fn read() => 0
ok = take([read, save])()
```

```rx
-- reject: IO_IN_REACTIVE
import { controls } from "./host"
api = controls()
fn flatten(xs) => xs.flat(2)
bad = flatten([[[api.clear]]])[0]()
```
