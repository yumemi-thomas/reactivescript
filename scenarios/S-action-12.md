# S-action-12 — an apply block that writes beside its action: one change

Rules: AC-1, EF-3, DV-35. What the run that launches the action writes is the action's, in an apply block as in a
handler: `sent` shows when the action ends. The handler's `other` is not.

## Program

```rx
export default component App() {
  source draft := "a"
  source sent := 0
  source other := 0
  action save(v: string) { try { await fetch(v) } catch {} }
  effect changes (draft) { save($0); sent := n => n + 1 }
  <p>{draft} {sent} {other}</p>
}
```

## Frames

| instant | action                  | frame     |
| ------- | ----------------------- | --------- |
| 0       | mount                   | `a 0 0`   |
| 1       | handler `draft := "ab"` | `ab 0 0`  |
| 2       | handler `other := 1`    | `ab 0 1`  |
| 3       | resolve "ab" 1          | `ab 1 1`  |
