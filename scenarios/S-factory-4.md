# S-factory-4 — A resource's fields have separate read requirements

Rules: RG-6d, R-f-5, MO-9, SV-4.

## Modules

```rx
-- module: ./resource.rx
import pure { fetchUser } from "./api"
export fn createResource(id: number) {
  user = await fetchUser(id)
  action reload() { refresh user }
  { user, id, reload }
}
```

## Program

```rx
import { createResource } from "./resource.rx"
export default component App() {
  result = createResource(7)
  <button onClick={result.reload}>Load {result.id}</button>
  errored fallback(e) { <p>failed</p> } {
    loading fallback { <p>loading</p> } { <p>{result.user.name}</p> }
  }
}
```

## Frames

| instant | action | frame |
| --- | --- | --- |
| 0 | mount | `Load 7loading` |
| 1 | resolve "fetchUser:7" { name: "Ann" } | `Load 7Ann` |

## Server frames

| instant | action | frame |
| --- | --- | --- |
| 0 | mount | `Load 7loading` |
| 1 | resolve "fetchUser:7" { name: "Ann" } | `Load 7Ann` |

## Rejected variants

```rx
-- reject: UNHANDLED_FAILURE
import { createResource } from "./resource.rx"
export default component App() {
  result = createResource(7)
  loading fallback { <p>loading</p> } { <p>{result.user.name}</p> }
}
```

A consumer cannot bypass a field's boundary by receiving the whole resource.

```rx
-- reject: RESULT_AS_VALUE
import { createResource } from "./resource.rx"
component Card(props: { result: any }) {
  <p>{props.result.user.name}</p>
}
export default component App() {
  result = createResource(7)
  <Card result={result} />
}
```
