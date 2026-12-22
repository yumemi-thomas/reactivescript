# S-action-15 — two effects answer one write with an action each: held together today

Rules: AC-1, DV-35. As S-action-14, inside one component and for a write: both
apply blocks run after the commit of `turn`, so their actions are one change.

## Program

```rx
export default component App() {
  source todo := "idle"
  source doing := "idle"
  source turn := 0
  action askTodo() { try { let r = await fetch("todo"); todo := r } catch (e) { todo := `error: ${e.message}` } }
  action askDoing() { try { let r = await fetch("doing"); doing := r } catch (e) { doing := `error: ${e.message}` } }
  effect changes (turn) { askTodo() }
  effect changes (turn) { askDoing() }
  <p>{todo} / {doing} / {turn}</p>
}
```

## Frames

| instant | action | frame |
| ------- | ------ | ----- |
| 0 | mount | `idle / idle / 0` |
| 1 | handler `turn := 1` | `idle / idle / 1` |
| 2 | reject "doing" "offline" | `idle / idle / 1` |
| 3 | resolve "todo" "two cards" | `two cards / error: offline / 1` |

## Accepted variants and advice

```rx
-- accept
-- advice: none
export default component App() {
  source todo := "idle"
  source doing := "idle"
  action askTodo() { try { let r = await fetch("todo"); todo := r } catch (e) { todo := `error: ${e.message}` } }
  action askDoing() { try { let r = await fetch("doing"); doing := r } catch (e) { doing := `error: ${e.message}` } }
  effect () { askTodo() }
  effect () { askDoing() }
  <p>{todo} / {doing}</p>
}
```
