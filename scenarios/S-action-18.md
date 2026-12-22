# S-action-18 — a guess by an action that an `onFlush` starts shows at once

Rules: EF-8, AC-1, AC-3. The action has no plain write to open an instant
with, and needs none: its guess opens one. The first starts from a handler,
the second from an effect, which is the form of AC-1n's advice.

## Program

```rx
export default component App() {
  source a := "idle"
  source b := "idle"
  source open := false
  source note := "calm"
  source mark := "calm"
  action askA() { guess note := "busy"; try { let r = await fetch("a"); a := r } catch (e) { a := e.message } }
  action askB() { guess mark := "busy"; try { let r = await fetch("b"); b := r } catch (e) { b := e.message } }
  effect changes (open) { onFlush(() => { askB() }) }
  <p>{a} {note} / {b} {mark}</p>
}
```

## Frames

| instant | action | frame |
| ------- | ------ | ----- |
| 0 | mount | `idle calm / idle calm` |
| 1 | handler `onFlush(() => { askA() })` | `idle calm / idle calm` |
| 2 | (flush) | `idle busy / idle calm` |
| 3 | handler `open := true` | `idle busy / idle calm` |
| 4 | (flush) | `idle busy / idle busy` |
| 5 | resolve "a" "A" | `A calm / idle busy` |
| 6 | reject "b" "offline" | `A calm / offline calm` |
