# S-action-7 — an answer is written by the run that asked last

Rules exercised: AC-1l, AC-1, R-4. Found by re-check 12 (N12-1, 2026-12-02): a search written as an action per keystroke
showed the older query's answer when it landed last, in both builds, with nothing said.

`find` runs twice, for "a" and then for "ap". The answer to "ap" lands first, then the answer to "a": the second run
wrote `results` with what it awaited, so the first run's answer, which lands later, is an older question's and is
dropped, as an equation's older answer is (R-4). `count`, which each run writes functionally (`count := c => c + 1`,
W-6), takes both. (Round A wrote it `count := count + 1`; since round C1 that read after the `await` is STALE_NEXT_READ,
AC-1h: two runs out at once each read the same committed `count`.)

## Program

```rx
export default component App() {
  source results := ""
  source count := 0
  action find(q: string) {
    let r = await fetch(q) catch (e) => ""
    results := r
    count := c => c + 1
  }
  <p>{results}:{count}</p>
}
```

## Frames

| instant | action | frame |
| ------- | ------ | ----- |
| 0 | mount | `:0` |
| 1 | handler `find("a")` | `:0` |
| 2 | handler `find("ap")` | `:0` |
| 3 | resolve "ap" "answer to ap" | `answer to ap:1` |
| 4 | resolve "a" "answer to a" | `answer to ap:2` |

Instant 3: the second run lands its answer and its count. Instant 4: the first run's answer is an older question's —
the second run, which started after it, has written `results` — so `results := r` does not land; its `count := c => c + 1`
is functional, and lands (AC-1l).

## Divergences (DV-32)

- solid "Frames" instant 4: `answer to a:2`

Solid's `action` lands each run's writes as its awaits settle, whatever order the runs started in: the hand-written Solid
program shows the older answer last. The language's action keeps the answer of the run that asked last (DV-32, a
divergence on purpose: R-4's rule for an equation, applied to an action's answer).
