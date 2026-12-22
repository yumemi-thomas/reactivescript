# S-action-14 — two components start an action after one commit: held together today

Rules: AC-1, DV-35. Different runs start these two, after the same commit.
Solid takes them as one transaction by design (a tick is one), so the failure of
"doing" shows when "todo" has ended. A write made later is not held. This
scenario pins what the runtime does. It is not a rule the text derives, and the
check says nothing here: each `Lane` is right alone. S-action-16 is the form
that keeps them apart.

## Program

```rx
component Lane(props: { name: string }) {
  source rows := "loading"
  action ask(name: string) { try { let r = await fetch(name); rows := r } catch (e) { rows := `error: ${e.message}` } }
  effect () { ask(peek(props.name)) }
  <span>{rows}</span>
}
export default component App() {
  source n := 0
  source open := false
  <p>{if open { <Lane name="todo" /> <i>/</i> <Lane name="doing" /> } else { <i>closed</i> }} / {n}</p>
}
```

## Frames

| instant | action | frame |
| ------- | ------ | ----- |
| 0 | mount | `closed / 0` |
| 1 | handler `open := true` | `loading/loading / 0` |
| 2 | reject "doing" "offline" | `loading/loading / 0` |
| 3 | handler `n := 1` | `loading/loading / 1` |
| 4 | resolve "todo" "two cards" | `two cards/error: offline / 1` |

## Accepted variants and advice

```rx
-- accept
-- advice: none
component Lane(props: { name: string }) {
  source rows := "loading"
  action ask(name: string) { try { let r = await fetch(name); rows := r } catch (e) { rows := `error: ${e.message}` } }
  effect () { ask(peek(props.name)) }
  <span>{rows}</span>
}
export default component App() {
  <p><Lane name="todo" /> / <Lane name="doing" /></p>
}
```
