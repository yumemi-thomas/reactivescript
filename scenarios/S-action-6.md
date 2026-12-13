# S-action-6 — an action's arguments are what it was called with

Rules exercised: AC-1j, AC-1, W-4. Credit: solidjs/reactivescript#98 (d3033417, `ref/compile/action-input.ts`) found
that the two runtimes disagreed: the interpreter kept a replaced list but saw a path write inside a record, and the
compiled code read the store itself after the `await`.

`bulk(selected, packet)` sends what was selected when it was called. The reset at instant 2 — a replacement and a
write along a path inside a nested list — lands while the action waits, and changes neither argument; the body reads a
source's new value only by naming it (`selected.length` after the `await`).

## Program

```rx
export default component App() {
  source selected := ["a", "b"]
  source packet := { nested: [["c"]] }
  source sent := ""
  action bulk(ids: string[], payload: { nested: string[][] }) {
    await fetch("ready") catch (e) => ""
    sent := ids.join(",") + ":" + (payload.nested[0]?.join(",") ?? "") + ":" + selected.length
  }
  <p>{selected.length}:{sent}</p>
}
```

## Frames

| instant | action | frame |
| ------- | ------ | ----- |
| 0 | mount | `2:` |
| 1 | handler `bulk(selected, packet)` | `2:` |
| 2 | handler `selected := []; packet.nested[0] := []` | `0:` |
| 3 | resolve "ready" "ok" | `0:a,b:c:0` |
