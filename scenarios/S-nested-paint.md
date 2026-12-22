# S-nested-paint — First paint belongs to the awaited value (R-7, R-9, SV-3)

## Program

```rx
export default component App() {
  source seed := "seed"
  waiting = pending? (await fetch("status") -> seed)
  label = waiting ? "busy" : "ready"
  value = "[" + (await fetch("data") -> seed) + "]"

  errored fallback(e) { <p>error</p> } {
    loading fallback { <p>loading</p> } {
      <p>{waiting} {label} {value}</p>
    }
  }
}
```

## Frames

| instant | action                  | frame                 |
| ------- | ----------------------- | --------------------- |
| 0       | mount                   | `false ready [seed]`  |
| 1       | resolve "status" "ok"     | `false ready [seed]`  |
| 2       | resolve "data" "rows"     | `false ready [rows]`  |

The first flight has a value. The probe returns a boolean and the other
consumer formats its input, including in the shell the browser takes over.
