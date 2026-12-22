# S-action-17 — one equation for each read: apart

Rules: R-1, H-1, AC-1n. The form for what an action would only load: nothing is
held together, and each answer shows, or fails, in its own region.

## Program

```rx
component Lane(props: { name: string }) {
  rows = await fetch(props.name)
  {errored fallback(e) { <span>error: {e.message}</span> } {
    {loading fallback { <span>loading</span> } { <span>{rows}</span> }}
  }}
}
export default component App() {
  <p><Lane name="todo" /> / <Lane name="doing" /></p>
}
```

## Frames

| instant | action | frame |
| ------- | ------ | ----- |
| 0 | mount | `loading / loading` |
| 1 | reject "doing" "offline" | `loading / error: offline` |
| 2 | resolve "todo" "two cards" | `two cards / error: offline` |
