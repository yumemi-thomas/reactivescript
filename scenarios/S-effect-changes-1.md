# S-effect-changes-1 — observe changes within each owner

Rules EF-2b, EF-5, RG-3. A new branch observes a fresh baseline. An
equal selection leaves the current registration alone. Changing either
input releases it before the next registration.

## Program

```rx
export default component App() {
  source step := 0
  source open := true
  source suffix := "x"
  item = { id: step < 2 ? "a" : "b", step }
  <div>
    {if open {
      effect changes (item.id, suffix) {
        log("add " + $0 + $1)
        return () => { log("drop " + $0 + $1) }
      }
      <b>{step}{suffix}</b>
    } else { <i>closed</i> }}
  </div>
}
```

## Frames

| instant | action | frame | effect |
| --- | --- | --- | --- |
| 0 | mount | `0x` | |
| 1 | handler `step := 1` | `1x` | |
| 2 | handler `step := 2` | `2x` | `log(add bx)` |
| 3 | handler `step := 3` | `3x` | |
| 4 | handler `suffix := "y"` | `3y` | `log(drop bx); log(add by)` |
| 5 | handler `open := false` | `closed` | `log(drop by)` |
| 6 | handler `open := true` | `3y` | |
| 7 | handler `step := 0` | `0y` | `log(add ay)` |
