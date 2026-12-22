# S-action-16 — each action started in an `onFlush`: apart

Rules: EF-8, AC-1, AC-1n. An `onFlush` callback is an instant of its own, so
an action it starts is a change of its own: each answer shows as it arrives,
whether one run starts them all or several components do.

## Program

```rx
component Lane(props: { name: string }) {
  source rows := "loading"
  action ask(name: string) { try { let r = await fetch(name); rows := r } catch (e) { rows := `error: ${e.message}` } }
  effect () { let name = peek(props.name); onFlush(() => { ask(name) }) }
  <span>{rows}</span>
}
export default component App() {
  source todo := "idle"
  source doing := "idle"
  source open := false
  action askTodo() { try { let r = await fetch("todo"); todo := r } catch (e) { todo := `error: ${e.message}` } }
  action askDoing() { try { let r = await fetch("doing"); doing := r } catch (e) { doing := `error: ${e.message}` } }
  <p>{todo} / {doing} / {if open { <Lane name="a" /> <i>/</i> <Lane name="b" /> } else { <i>closed</i> }}</p>
}
```

## Frames

| instant | action | frame |
| ------- | ------ | ----- |
| 0 | mount | `idle / idle / closed` |
| 1 | handler `open := true` | `idle / idle / loading/loading` |
| 2 | reject "b" "offline" | `idle / idle / loading/error: offline` |
| 3 | handler `onFlush(() => { askTodo() }); onFlush(() => { askDoing() })` | `idle / idle / loading/error: offline` |
| 4 | resolve "doing" "one card" | `idle / one card / loading/error: offline` |
| 5 | resolve "a" "A" | `idle / one card / A/error: offline` |
| 6 | reject "todo" "offline" | `error: offline / one card / A/error: offline` |
