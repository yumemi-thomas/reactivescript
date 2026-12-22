# S-action-23 — what an action started in an `onFlush` is given

Rules: EF-8, H-10, AC-1n. The callback runs in a later instant and reads what
is there then. A value bound before it is the one the handler had.

## Program

```rx
export default component App() {
  source text := "hello"
  source a := "idle"
  source b := "idle"
  action send(t: string) { try { await fetch(`send-${t}`); a := `sent ${t}` } catch (e) { a := e.message } }
  action askB() { try { let r = await fetch("b"); b := r } catch (e) { b := e.message } }
  <p>{a} / {b} / [{text}]</p>
}
```

## Frames

| instant | action | frame |
| ------- | ------ | ----- |
| 0 | mount | `idle / idle / [hello]` |
| 1 | handler `let t = text; onFlush(() => { send(t) }); onFlush(() => { askB() }); text := ""` | `idle / idle / []` |
| 2 | resolve "send-hello" 0 | `sent hello / idle / []` |
| 3 | resolve "b" "B" | `sent hello / B / []` |

## Variant: read in the callback

| instant | action | frame |
| ------- | ------ | ----- |
| 1 | handler `onFlush(() => { send(text) }); onFlush(() => { askB() }); text := ""` | `idle / idle / []` |
| 2 | resolve "send-" 0 | `sent / idle / []` |
| 3 | resolve "b" "B" | `sent / B / []` |
