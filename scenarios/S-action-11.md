# S-action-11 — a later write that does not await orders the place: the older run's answer is dropped

Rules exercised: AC-1l (c) (2026-12-02), AC-1b. Found by re-check 15 (F-B): a slow load, then a "clear" button whose
handler does not await — or a reset action that does not await — and the slow answer, landing after, overwrote the
clear, in both builds. The guide's rule zero says the run that started last writes: a writer that started after an
older run has passed its `await` and has written an overlapping place — awaiting or not, a run of any family, a handler
that is no action, an effect's apply — drops the older run's later write there. A functional write still lands.

## Program

```rx
export default component App() {
  source shown := "none"
  source seen := 0
  action reset() { shown := "reset" }
  <p>{shown}:{seen}</p>
}
```

## Frames

| instant | action | frame |
| ------- | ------ | ----- |
| 0 | mount | `none:0` |
| 1 | handler `let ann = () => { let r = await fetch("ann") catch (e) => ""; shown := r; seen := v => v + 1 }; ann()` | `none:0` |
| 2 | handler `shown := "cleared"` | `cleared:0` |
| 3 | resolve "ann" "ann" | `cleared:1` |
| 4 | handler `let bob = () => { let r = await fetch("bob") catch (e) => ""; shown := r }; bob()` | `cleared:1` |
| 5 | handler `reset()` | `reset:1` |
| 6 | resolve "bob" "bob" | `reset:1` |
| 7 | handler `let cat = () => { let r = await fetch("cat") catch (e) => ""; shown := r }; cat()` | `reset:1` |
| 8 | resolve "cat" "cat" | `cat:1` |

Instant 3: Ann's run started before the clear and has passed its `await`; the clear's write is later: `shown := r` is
dropped, `seen := v => v + 1` lands. Instant 6: the same, the later writer a declared action that does not await. Instant
8: no writer started after Cat's run, so its answer lands.

## Divergences (DV-32)

- solid "Frames" instant 3: `ann:1`
- solid "Frames" instant 4: `ann:1`
- solid "Frames" instant 6: `bob:1`
- solid "Frames" instant 7: `bob:1`

Solid's `action` lands each run's writes as its awaits settle (DV-32).
