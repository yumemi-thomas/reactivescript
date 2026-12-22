# S-null-1 — `== null`: an id of 0 is there, `undefined` is not, and the branch narrows

Rules 02 E-6a, RG-1c, H-12, SC-2e. `x == null` against a written `null` or `undefined` is JavaScript's: it holds for
both and for nothing else. A branch that a null test opens reads `x` as a bare `{if x { … }}` does.

## Program

```rx
export default component App() {
  source rows: { id: number; name: string }[] := [{ id: 0, name: "zero" }, { id: 2, name: "two" }]
  source at: number | null := null
  row = rows.find(r => r.id == at)
  <p>{if at != null { <b>at {at}</b> } else { <i>none</i> }} {if row == null { <i>no row</i> } else { <b>{row.name}</b> }}</p>
}
```

## Frames

| instant | action | frame |
| --- | --- | --- |
| 0 | mount | `none no row` |
| 1 | handler `at := 0` | `at 0 zero` |
| 2 | handler `at := 2` | `at 2 two` |
| 3 | handler `at := 7` | `at 7 no row` |
| 4 | handler `at := null` | `none no row` |

## Rejected variants

The test narrows its branch, so what a closure reads there after a wait may be of a branch that is gone. Reading a prop
after a wait is refused there as anywhere.

```rx
-- reject: SC-2e
component Note(props: { note: { id: number } | null }) {
  source out := 0
  action save() { try { await fetch("save") } catch (e) {}; out := props.note == null ? 0 : props.note.id }
  {if props.note != null { <button onClick={() => { save() }}>{out}</button> }}
}
export default component App() { source n: { id: number } | null := null
  <Note note={n} /> }
```
