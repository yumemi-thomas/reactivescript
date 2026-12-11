# S-module-32 — Field reads and calls across a signature

Rules: R-f-5, MO-3, MO-9, MO-10f.

## Modules

```rx
-- module: ./query.d.rx
export table value({"fields":[["nested",{"renders":true}]]})
export old: actions([["run"]])
export pure fn get() value({"fields":[["data",{"fails":["Error"]}]]})
export query value({"fields":[["data",{"pending":true,"fails":["Error"]}]]})
```

```rx
-- module: ./lookup.rx
export error Missing(id)
fn find(id: number) { id > 0 ? id : throw Missing(id) }
export helpers = { find: find }
```

## Program

```rx
import { helpers } from "./lookup.rx"
export default component App() {
  errored fallback(e) { <p>missing</p> } {
    <p>{helpers.find(1)}</p>
  }
}
```

## Rejected variants

```rx
-- reject: UNHANDLED_FAILURE
import { helpers } from "./lookup.rx"
export default component App() {
  <p>{helpers.find(0)}</p>
}
```

```rx
-- reject: UNHANDLED_FAILURE
import { query } from "./query.rx"
export default component App() {
  <p>{query.data}</p>
}
```

```rx
-- reject: RENDERS_ESCAPES
import { table } from "./query.rx"
component Child(props) { <p>{str(props.t)}</p> }
export default component App() { <Child t={table} /> }
```

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
import { old } from "./query.rx"
export default component App() { <p>{str(old.run())}</p> }
```

```rx
-- reject: ASYNC_OUTSIDE_LOADING_BOUNDARY
-- spa
import { query } from "./query.rx"
export default component App() {
  errored fallback(e) { <p>missing</p> } {
    <p>{query.data}</p>
  }
}
```

```rx
-- reject: UNHANDLED_FAILURE
import { get } from "./query.rx"
export default component App() { <p>{get().data}</p> }
```
