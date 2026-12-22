# S-region-14 — a relay hands a stateful instance to a receiver

Rules O-4b, RG-6. A stateful factory contributes the same lifetime each
time the checker revisits its call. A receiver can use the instance
immediately. Revisiting the call must also terminate on invalid input.

## Program

```rx
fn make() {
  source hits := 0
  return () => hits
}
fn forward(send: (read: () => number) => number) {
  read = make()
  return send(read)
}
export default component App() {
  x = forward((read) => read())
  <p>{x}</p>
}
```

## Frames

| instant | action | frame |
| --- | --- | --- |
| 0 | mount | `0` |

## Rejected variants

```rx
-- reject: INSTANTIATION_NOT_BOUND
fn make() {
  source hits := 0
  return () => hits
}
fn forward(send: (read: () => number) => number) => send(make())
export default component App() {
  x = forward((read) => read())
  <p>{x}</p>
}
```
