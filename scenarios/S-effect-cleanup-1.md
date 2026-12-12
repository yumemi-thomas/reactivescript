# S-effect-cleanup-1 — equal inputs keep their registration

Rules EF-2, EF-5, RG-3. Rebuilding a context record must leave a subscription in place when the field selected by the effect is unchanged.

## Program

```rx
export default component App() {
  source step := 0
  source open := true
  item = { id: step < 2 ? "a" : "b", step }
  <div>
    {if open {
      effect (item.id) { log("add " + $0); return () => { log("drop " + $0) } }
      <b>{item.step}</b>
    } else { <i>closed</i> }}
  </div>
}
```

## Frames

| instant | action | frame | effect |
| --- | --- | --- | --- |
| 0 | mount | `0` | `log(add a)` |
| 1 | handler `step := 1` | `1` | |
| 2 | handler `step := 2` | `2` | `log(drop a); log(add b)` |
| 3 | handler `step := 3` | `3` | |
| 4 | handler `open := false` | `closed` | `log(drop b)` |
