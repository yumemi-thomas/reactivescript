# S-module-57 — a value only the browser has: `export client const`

Rules exercised: SF-5d, SF-5c, R-io-3, SV-7f. `@reactivescript/std/platform` gives the platform's objects by their own
names (`window`, `document`, `location`, `localStorage`, …), so a handler's line stays as it is written. Each is a
value only the browser has, and what it holds changes without telling anything: a read of it is io. It is read where
the browser is and the run is one moment — a handler, an action, an effect's apply block — and anywhere else refused:
a view or an equation would keep a value nothing asks again (and the server has none), a fn is pure, and a server fn's
body runs where there is no browser.

## Modules

```rx
-- module: ./page.d.rx
export client const win: { innerWidth: number; scrollTo(x: number, y: number): void }
export client const here: { pathname: string }
```

## Program

```rx
import { win, here } from "./page"
export default component App() {
  source w := 0
  source path := ""
  effect () { w := win.innerWidth }
  <button onClick={() => { path := here.pathname; win.scrollTo(0, 0) }}>{w} {path}</button>
}
```

## Rejected variants

Read in a view:

```rx
-- reject: IO_IN_REACTIVE
import { win } from "./page"
export default component App() {
  <p>{win.innerWidth}</p>
}
```

Read as a source's first value, where the component is made (on the server too):

```rx
-- reject: IO_IN_REACTIVE
import { win } from "./page"
export default component App() {
  source w := win.innerWidth
  <p>{w}</p>
}
```

Read in a fn:

```rx
-- reject: IO_IN_FN
import { here } from "./page"
fn path(): string => here.pathname
export default component App() {
  source p := ""
  <button onClick={() => { p := path() }}>{p}</button>
}
```

Read in a server fn's body:

```rx
-- reject: CLIENT_IN_SERVER
import { here } from "./page"
server fn where(): string { return here.pathname }
export default component App() {
  source p := ""
  <button onClick={() => { let v = await where(); p := v }}>{p}</button>
}
```
