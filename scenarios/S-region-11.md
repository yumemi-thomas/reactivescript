# S-region-11 — callback lifetime at a higher-order call

Rules O-3, O-4a. A local relay calls its first argument with its second.
Only the calls that actually supply a keeper can extend a callback's lifetime.
Returning a parameter directly transfers it to that use of the result.

## Program

```rx
export default component App() {
  source handlers: (() => number)[] := []
  source open := true
  source result := 0
  action register(read: () => number) { handlers := [...handlers, read] }
  action run(read: () => number) { result := read() }
  action relay(send: (read: () => number) => void, read: () => number) { send(read) }
  fn identity(x: () => number) => x
  <div>{if open {
    source n := 42
    <button onClick={() => { relay(register, identity(() => 1)); relay(run, () => n); result := identity(() => n)() }}>run</button>
  }}</div>
  <output>{result}</output>
}
```

## Frames

| instant | action | frame |
| --- | --- | --- |
| 0 | mount | `run0` |

## Rejected variants

```rx
-- reject: REGION_ESCAPE
export default component App() {
  source handlers: (() => number)[] := []
  source open := true
  action register(read: () => number) { handlers := [...handlers, read] }
  action relay(send: (read: () => number) => void, read: () => number) { send(read) }
  <div>{if open {
    source n := 42
    <button onClick={() => { relay(register, () => n) }}>register</button>
  }}</div>
}
```

```rx
-- reject: REGION_ESCAPE
export default component App() {
  source handlers: (() => number)[] := []
  source open := true
  action register(read: () => number) { handlers := [...handlers, read] }
  <div>{if open {
    source n := 42
    action pass(send: (read: () => number) => void) { send(() => n) }
    <button onClick={() => { pass(register) }}>register</button>
  }}</div>
}
```

```rx
-- reject: REGION_ESCAPE
export default component App() {
  source handlers: (() => number)[] := []
  source open := true
  action relay(send: (read: () => number) => void, read: () => number) { send(read) }
  <div>{if open {
    source n := 42
    <button onClick={() => { relay((x) => { handlers := [...handlers, x] }, () => n) }}>register</button>
  }}</div>
}
```

```rx
-- reject: REGION_ESCAPE
export default component App() {
  source handlers: (() => number)[] := []
  source open := true
  fn identity(x: () => number) => x
  <div>{if open {
    source n := 42
    <button onClick={() => { handlers := [...handlers, identity(() => n)] }}>register</button>
  }}</div>
}
```
