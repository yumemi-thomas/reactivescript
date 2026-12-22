# S-module-66 — a returned function that answers a promise of nothing is a command

Rules: MO-10b, R-io-3, IO-2, R-f-6.

## Modules

```rx
-- module: ./nav.d.rx
// as a router declares it: the function navigates, and its promise settles when the navigation has
export pure fn useNavigate(): (to: string) => Promise<void>
export pure fn useMaybe(): (to: string) => void | Promise<void>
export pure fn useReverse(): (to: string) => Promise<void> | void
export pure fn useLookup(): (key: string) => Promise<string>
```

```rx
-- module: ./hooks.rx
import { useNavigate } from "./nav.js"
// an .rx hook that hands the router's function on
export fn useGo() {
  useNavigate()
}
```

A function in a JS result that answers `void` is called for what it does,
so it is a command, callable only in imperative scope (MO-10b). One that
answers `Promise<void>` is too: nothing is awaited from it but its
settling. One that answers a promise of a value is a read. Before, a
router's `navigate` (`(to) => Promise<void>`) was a read, and navigating
while rendering was accepted. The command keeps its promise: awaited in
an action, its rejection is the action's (R-f-6).

## Program

```rx
import { useNavigate, useLookup } from "./nav.js"
import { useGo } from "./hooks.rx"
component Page() {
  navigate = useNavigate()
  go = useGo()
  lookup = useLookup()
  label = await lookup("title") catch (e) => "untitled"
  source status := ""
  action leave() {
    try { await navigate("/away") } catch (e) { status := "stayed" }
  }
  <h1>{label}</h1>
  <button onClick={() => navigate("/home")}>home</button>
  <button onClick={() => { go("/about") }}>about</button>
  <button onClick={() => leave()}>leave {status}</button>
}
export default component App() {
  <Page />
}
```

Accepted: the two functions are called from handlers and an action, and
the read is awaited where it is bound.

## Rejected variants

```rx
-- reject: IO_IN_REACTIVE
import { useNavigate } from "./nav.js"
component Page() {
  navigate = useNavigate()
  <h1>page {navigate("/home")}</h1>
}
export default component App() {
  <Page />
}
```

Navigating while rendering.

```rx
-- reject: IO_IN_REACTIVE
import { useGo } from "./hooks.rx"
component Page() {
  go = useGo()
  <h1>page {go("/home")}</h1>
}
export default component App() {
  <Page />
}
```

The same through an `.rx` hook's signature.

```rx
-- reject: UNCAUGHT_ACTION_FAILURE
import { useNavigate } from "./nav.js"
component Page() {
  navigate = useNavigate()
  action leave() {
    await navigate("/away")
  }
  <button onClick={() => leave()}>leave</button>
}
export default component App() {
  <Page />
}
```

A command's promise still rejects.

Both union orders are commands. A synchronous return is possible, and an
asynchronous return can still reject.

```rx
-- reject: IO_IN_REACTIVE
import { useMaybe } from "./nav.js"
export default component App() {
  go = useMaybe()
  <p>{go("/home")}</p>
}
```

```rx
-- reject: IO_IN_REACTIVE
import { useReverse } from "./nav.js"
export default component App() {
  go = useReverse()
  <p>{go("/home")}</p>
}
```

```rx
-- reject: UNCAUGHT_ACTION_FAILURE
import { useMaybe } from "./nav.js"
export default component App() {
  go = useMaybe()
  action leave() { await go("/away") }
  <button onClick={() => leave()}>leave</button>
}
```

```rx
-- accept
import { useMaybe } from "./nav.js"
export default component App() {
  go = useMaybe()
  source status := ""
  action leave() {
    try { await go("/away") } catch (e) { status := "stayed" }
  }
  <button onClick={() => leave()}>leave {status}</button>
}
```
