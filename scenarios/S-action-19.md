# S-action-19 — two actions that write rows of their own before their `await`

Rules: H-2, H-10, AC-1, AC-1n. A key of a record is held on its own, so two
clicks on two rows are two changes, and so are the turns of a loop that start
each action in an `onFlush`. Two that write the same key are one change
however they are started. Another click shows at once, also beside a held key.

## Program

```rx
export default component App() {
  source rows := [{ id: 0, saving: "calm", saved: "-" }, { id: 1, saving: "calm", saved: "-" }]
  source n := 0
  source seen := ""
  action save(i: number, k: string) {
    rows[i].saving := "saving"
    try { let r = await fetch(k); rows[i].saved := r } catch (e) { rows[i].saved := e.message }
    rows[i].saving := "calm"
  }
  <p>{rows[0].saved} {rows[0].saving}{n} / {rows[1].saved} {rows[1].saving}{n} / {`${rows[0].saving}${n}`}{seen}</p>
}
```

## Frames

| instant | action | frame |
| ------- | ------ | ----- |
| 0 | mount | `- calm0 / - calm0 / calm0` |
| 1 | handler `save(0, "a")` | `- calm0 / - calm0 / calm0` |
| 2 | handler `save(1, "b")` | `- calm0 / - calm0 / calm0` |
| 3 | handler `n := 1` | `- calm1 / - calm1 / calm1` |
| 4 | handler `seen := rows[0].saving` | `- calm1 / - calm1 / calm1calm` |
| 5 | resolve "a" "A" | `A calm1 / - calm1 / calm1calm` |
| 6 | resolve "b" "B" | `A calm1 / B calm1 / calm1calm` |

## Variant: a loop that starts each in an `onFlush`

| instant | action | frame |
| ------- | ------ | ----- |
| 1 | handler `for (const r of rows) { onFlush(() => { save(r.id, "row" + r.id) }) }` | `- calm0 / - calm0 / calm0` |
| 2 | resolve "row1" "B" | `- calm0 / B calm0 / calm0` |
| 3 | resolve "row0" "A" | `A calm0 / B calm0 / calm0` |

## Variant: a loop that starts them together

| instant | action | frame |
| ------- | ------ | ----- |
| 1 | handler `for (const r of rows) { save(r.id, "row" + r.id) }` | `- calm0 / - calm0 / calm0` |
| 2 | resolve "row1" "B" | `- calm0 / - calm0 / calm0` |
| 3 | resolve "row0" "A" | `A calm0 / B calm0 / calm0` |

## Variant: two clicks on one row

| instant | action | frame |
| ------- | ------ | ----- |
| 1 | handler `save(0, "a")` | `- calm0 / - calm0 / calm0` |
| 2 | handler `save(0, "b")` | `- calm0 / - calm0 / calm0` |
| 3 | resolve "b" "B" | `- calm0 / - calm0 / calm0` |
| 4 | resolve "a" "A" | `A calm0 / - calm0 / calm0` |

## Variant: a question's rows

```rx
export default component App() {
  source rows = await fetch("rows") -> [{ id: 0, saving: "calm", saved: "-" }, { id: 1, saving: "calm", saved: "-" }]
  action save(i: number, k: string) {
    rows[i].saving := "saving"
    try { let r = await fetch(k); rows[i].saved := r } catch (e) { rows[i].saved := e.message }
    rows[i].saving := "calm"
  }
  <p>{errored fallback(e) { <i>{e.message}</i> } { <b>{rows[0].saved} {rows[0].saving} / {rows[1].saved} {rows[1].saving}</b> }}</p>
}
```

| instant | action | frame |
| ------- | ------ | ----- |
| 0 | mount | `- calm / - calm` |
| 1 | resolve "rows" [{ id: 0, saving: "calm", saved: "x" }, { id: 1, saving: "calm", saved: "y" }] | `x calm / y calm` |
| 2 | handler `save(0, "a")` | `x calm / y calm` |
| 3 | handler `save(1, "b")` | `x calm / y calm` |
| 4 | resolve "b" "B" | `x calm / B calm` |
| 5 | resolve "a" "A" | `A calm / B calm` |
