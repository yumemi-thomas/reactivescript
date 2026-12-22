# S-action-10 — a save continues after its editor leaves

Rules AC-1, AC-1b, AC-7, CP-4g. Closing the editor ends its subscriptions.
The running action can still report to its parent. Its local write has no
remaining reader. The second suspension keeps the action's result held.

## Program

```rx
export default component App() {
  source open := true
  source result := "waiting"
  action report(s: string) { result := s }
  <div>{result}{if open {
    source local := "open"
    action save(id: string) {
      try {
        let answer = await fetch(id)
        local := "late"
        report(answer)
      } catch (e) {
        report(e.message)
      } finally {
        await fetch(id + "-release") catch (e) => ""
      }
    }
    <b>{local}</b>
  }}</div>
}
```

## Frames

| instant | action | frame |
| ------- | ------ | ----- |
| 0 | mount | `waitingopen` |
| 1 | handler `save("a")` | `waitingopen` |
| 2 | handler `open := false` | `waiting` |
| 3 | resolve "a" "saved" | `waiting` |
| 4 | resolve "a-release" "done" | `saved` |
| 5 | handler `open := true` | `savedopen` |
| 6 | handler `save("b")` | `savedopen` |
| 7 | handler `open := false` | `saved` |
| 8 | reject "b" "failed" | `saved` |
| 9 | resolve "b-release" "done" | `failed` |
