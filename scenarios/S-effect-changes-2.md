# S-effect-changes-2 — failed reads and recovery

Rules EF-2a, EF-2b. An initial failure has no value to remember. Once
the effect has a baseline, recovery follows the ordinary effect rules.

## Program

```rx
export default component App() {
  source broken := true
  source changes := 0
  key = broken ? fail("down") : changes
  effect changes (key) {
    log("add " + str($0))
    return () => { log("drop " + str($0)) }
  }
  errored fallback(e) { <i>offline</i> } { <b>{key}</b> }
}
```

## Frames

| instant | action | frame | effect |
| --- | --- | --- | --- |
| 0 | mount | `offline` | |
| 1 | handler `broken := false` | `0` | |
| 2 | handler `changes := 1` | `1` | `log(add 1)` |
| 3 | handler `broken := true` | `offline` | |
| 4 | handler `broken := false` | `1` | `log(drop 1); log(add 1)` |

## Rejected variants

```rx
-- reject: EFFECT_RELAY_TEAR
export default component App() {
  source a := 0
  source b := 0
  effect changes (a) { b := $0 * 2 }
  <i>{b}</i>
}
```
