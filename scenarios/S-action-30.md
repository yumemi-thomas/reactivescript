# S-action-30 — What an action writes and asks again lands together

Rules: AC-4, AC-1, H-10.

## Program

```rx
export default component App() {
  source p = await fetch("p")
  q = await fetch("q")
  source n := 0
  action one() {
    await fetch("save") catch (e) => ""
    n := n + 1
    refresh p
  }
  action both() {
    await fetch("save2") catch (e) => ""
    n := n + 1
    refresh p; refresh q
  }
  <div>{n} {errored fallback(e) { <b>err</b> } { {loading fallback { <u>…</u> } { {p} }} }} {errored fallback(e) { <b>err</b> } { {loading fallback { <u>…</u> } { {q} }} }}</div>
}
```

## Frames

| instant | action | frame |
| ------- | ------ | ----- |
| 0 | mount | `0 … …` |
| 1 | resolve "p" "Ann" | `0 Ann …` |
| 2 | resolve "q" "Bo" | `0 Ann Bo` |
| 3 | handler `one()` | `0 Ann Bo` |
| 4 | resolve "save" "ok" | `0 Ann Bo` |
| 5 | resolve "p" "Anna" | `1 Anna Bo` |
| 6 | handler `both()` | `1 Anna Bo` |
| 7 | resolve "save2" "ok" | `1 Anna Bo` |
| 8 | resolve "p" "Annie" | `1 Anna Bo` |
| 9 | reject "q" "down" | `2 Annie err` |

Instant 4: `one` is over, and what it wrote waits for the answer it asked
for: the page never shows the new count beside the old name. Instant 8:
the first of two answers waits for the other. Instant 9: a failure is an
answer too, and the change lands.
