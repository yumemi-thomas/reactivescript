# S-action-8 — the run that started last writes, whatever the older one writes and however

Rules exercised: AC-1l (one rule since round C1), AC-1, W-6. Found by re-check 13 (N13-2, N13-3, 2026-12-02): round A
kept a later run's answer only where the older run wrote its own answer to a whole source, so a later run that cleared
the box, an answer written through a helper action, and an answer kept by a path still showed the older query's
answer, in both builds, with nothing said.

`find` runs for "a", then for "ap", then for "" — the box cleared, which writes `results := "none"` at once and
awaits nothing. Then both questions are answered. Each older run has passed its `await` when a later run has started,
so what it writes there is dropped: the answer it hands to the helper action `show`, which writes it whole, and the
path `state.last`, whose keys are written out (every run writes that place). The count, written functionally, lands
for each run that gets there.

## Program

```rx
export default component App() {
  source results := ""
  source state := { last: "" }
  source count := 0
  action show(r: string) { results := r }
  action find(q: string) {
    if (q == "") {
      results := "none"
      return
    }
    let r = await fetch(q) catch (e) => ""
    show(r)
    state.last := r
    count := c => c + 1
  }
  <p>{results}:{state.last}:{count}</p>
}
```

## Frames

| instant | action | frame |
| ------- | ------ | ----- |
| 0 | mount | `::0` |
| 1 | handler `find("a")` | `::0` |
| 2 | handler `find("ap")` | `::0` |
| 3 | handler `find("")` | `none::0` |
| 4 | resolve "ap" "answer to ap" | `none::1` |
| 5 | resolve "a" "answer to a" | `none::2` |

Instant 3: the third run writes `results` and ends. Instants 4 and 5: the runs for "ap" and "a" started before it and
have passed their `await`, so `show(r)` (a helper action, its write the calling run's) and `state.last := r` are
dropped; `count := c => c + 1` is functional, and lands (AC-1l).

## Divergences (DV-32)

- solid "Frames" instant 4: `answer to ap:answer to ap:1`
- solid "Frames" instant 5: `answer to a:answer to a:2`

Solid's `action` lands each run's writes as its awaits settle: the hand-written Solid program shows the oldest answer
last (DV-32).
