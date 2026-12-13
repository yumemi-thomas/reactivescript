# S-action-9 — every handler that awaits is judged with every other: the click that started last shows

Rules exercised: AC-1l (rule (a) across handlers, 2026-12-02), AC-1b. Found by re-check 14 (F1): a handler that awaits
was its own action per closure made, so a list's rows (each row's button its own closure) and two buttons written apart
showed the older click's answer when it landed last, in both builds, with nothing said.

The handler makes two closures that await and write `shown`, as two buttons' handlers are, and calls the first, then
the second; Bob's answer comes first and lands; Ann's comes after, from a run that started before Bob's, and
writes a place a later handler's run wrote already: it is dropped. `seen`, written functionally, lands for each.

## Program

```rx
export default component App() {
  source shown := "none"
  source seen := 0
  <p>{shown}:{seen}</p>
}
```

## Frames

| instant | action | frame |
| ------- | ------ | ----- |
| 0 | mount | `none:0` |
| 1 | handler `let ann = () => { let r = await fetch("ann") catch (e) => ""; shown := r; seen := v => v + 1 }; let bob = () => { let r = await fetch("bob") catch (e) => ""; shown := r; seen := v => v + 1 }; ann(); bob()` | `none:0` |
| 2 | resolve "bob" "bob" | `none:0` |
| 3 | resolve "ann" "ann" | `bob:2` |

Both runs start in one handler, so they are one change (AC-1): Bob's writes wait for Ann's run at instant 2. Instant 3:
Ann's run started before Bob's and has passed its `await`; Bob's run wrote `shown` already, so Ann's `shown := r` is
dropped (AC-1l (a)) — before re-check 14 it landed, `ann:2`; `seen := v => v + 1` is functional, and lands.

## Divergences (DV-32)

- solid "Frames" instant 3: `ann:2`

Solid's `action` lands each run's writes as its awaits settle: the hand-written Solid program shows the older click's
answer last (DV-32).
