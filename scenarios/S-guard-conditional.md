# S-guard-conditional — a skipped read cannot guard a click

Rules exercised: R-8. Adapted from upstream 479074a3 (board lane guard).

## Program

```rx
component Lane(props: { column: string; lens: number }) {
  errored fallback(e) { <p>failed</p> } {
    <button disabled={props.column == "done" && props.lens > 2} onClick={() => { log(props.lens) }}>go</button>
  }
}
export default component App() {
  n = await fetch("n") -> 0
  <Lane column="done" lens={n} />
}
```

## Frames

| instant | action | frame |
| --- | --- | --- |
| 0 | mount | `go` |
| 1 | reject "n" "offline" | `failed` |

## Rejected variants

```rx
-- reject: UNGUARDED_SNAPSHOT
component Lane(props: { column: string; lens: number }) {
  errored fallback(e) { <p>failed</p> } {
    <button disabled={props.column == "done" && props.lens > 2} onClick={() => { log(props.lens) }}>go</button>
  }
}
export default component App() {
  n = await fetch("n") -> 0
  <Lane column="done" lens={n} />
  <Lane column="doing" lens={n} />
}
```

Only the first application evaluates the guard's right side. The second
button can stay live after the request fails.

```rx
-- reject: UNGUARDED_SNAPSHOT
export default component App() {
  source enabled := true
  n = await fetch("n") -> 0
  errored fallback(e) { <p>failed</p> } {
    <button disabled={enabled ? false : n > 2} onClick={() => { log(n) }}>go</button>
  }
}
```

```rx
-- accept
export default component App() {
  n = await fetch("n") -> 0
  errored fallback(e) { <p>failed</p> } {
    <button disabled={false || n > 2} onClick={() => { log(n) }}>go</button>
  }
}
```

```rx
-- reject: UNGUARDED_SNAPSHOT
export default component App() {
  n = await fetch("n") -> 0
  errored fallback(e) { <p>failed</p> } {
    <button disabled={false ?? (n > 2)} onClick={() => { log(n) }}>go</button>
  }
}
```
