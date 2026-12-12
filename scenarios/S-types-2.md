# S-types-2 — a guard narrows reads, and a write uses the full slot

Rules TY-2, W-1, W-6. A boolean can be reset on the first pass. Narrowing
a discriminated union still allows replacing it with the next state.

## Program

```rx
source initial := true
source status: "ready" | "done" := "ready"
source details := { open: true }
export default component App() {
  action toggle() {
    if (initial) { initial := false }
    if (status === "ready") { status := "done" }
    if (details.open) { details.open := false }
  }
  <button onClick={toggle}>{initial ? "first" : "later"}/{status}/{details.open ? "open" : "closed"}</button>
}
```

## Frames

| instant | action | frame |
| --- | --- | --- |
| 0 | mount | `first/ready/open` |
| 1 | handler `toggle()` | `later/done/closed` |

## Rejected variants

```rx
-- types: TS2345
source initial: true := true
export default component App() {
  <button onClick={() => { if (initial) { initial := false } }}>flip</button>
}
```

```rx
-- types: TS2345
source status: "ready" | "done" := "ready"
export default component App() {
  <button onClick={() => { if (status === "ready") { status := "other" } }}>next</button>
}
```

```rx
-- types: TS2345
source settings := { open: true }
export default component App() {
  <button onClick={() => { if (settings.open) { settings.open := "no" } }}>flip</button>
}
```
