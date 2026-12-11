# S-alias-3 — a keyed list kept in a history is kept by a copy of its rows

Rules exercised: W-1a, ST-2, ST-2d, ST-4a. A keyed list written whole is reconciled by its key: a row whose key is kept
keeps its object and its region, and takes the new values where it is (ST-4a). Re-check 16 (F1) found what that did to
a history that kept the list itself (`past := p => [...p, todos]; todos := todos.map(…)`): the keyed write changed the
kept rows in place, and undo, redo and a saved copy all showed the list as it is now. The language refuses that keep
(ALIASED_STATE, ST-2d, the rejected variant below) and prints it with a copy of the rows
(`todos.map((r) => ({ ...r }))`); the frames below are the program written with the copies it prints. An undo writes the
copy back by the key: each row keeps its object and its region (`made`, the text the row had when its region was
made, stays), and takes the values the history kept.

## Program

```rx
type T = { id: number; text: string }
export default component App() {
  source todos: T[] key id := [{ id: 1, text: "a" }, { id: 2, text: "b" }]
  source past: T[][] := []
  source future: T[][] := []
  source saved: T[] := []
  <ul>
    {for t in todos {
      source made := peek t.text
      <li>{t.text}({made})</li>
    }}
  </ul>
  <p> ; {past.map(p => p.map(t => t.text).join(",")).join(" / ")} ; {future.map(p => p.map(t => t.text).join(",")).join(" / ")} ; {saved.map(t => t.text).join(",")}</p>
}
```

## Frames

| instant | action | frame | effect |
| ------- | ------ | ----- | ------ |
| 0 | mount | `a(a)b(b) ; ; ;` | — |
| 1 | handler `todos := todos.map(t => t.id == 1 ? { ...t, text: "z" } : t)` | `z(a)b(b) ; ; ;` | — |
| 2 | handler `past := p => [...p, todos.map((r) => ({ ...r }))]; todos := todos.map(t => t.id == 2 ? { ...t, text: "y" } : t)` | `z(a)y(b) ; z,b ; ;` | — |
| 3 | handler `let prev = past[past.length - 1].map((r) => ({ ...r })); past := p => p.slice(0, -1); future := f => [todos.map((r) => ({ ...r })), ...f]; todos := prev` | `z(a)b(b) ; ; z,y ;` | — |
| 4 | handler `let next = future[0].map((r) => ({ ...r })); future := f => f.slice(1); past := p => [...p, todos.map((r) => ({ ...r }))]; todos := next` | `z(a)y(b) ; z,b ; ;` | — |
| 5 | handler `saved := todos.map((r) => ({ ...r })); todos := todos.map(t => ({ ...t, text: t.text + "!" }))` | `z!(a)y!(b) ; z,b ; ; z,y` | — |
| 6 | handler `todos := todos.filter(t => t.id == 2)` | `y!(b) ; z,b ; ; z,y` | — |
| 7 | handler `todos := todos.map(t => ({ ...t, text: "q" }))` | `q(b) ; z,b ; ; z,y` | — |
| 8 | handler `todos[0].text := "r"` | `r(b) ; z,b ; ; z,y` | — |

## Rejected variants

```rx
-- reject: ALIASED_STATE
type T = { id: number; text: string }
export default component App() {
  source todos: T[] key id := [{ id: 1, text: "a" }, { id: 2, text: "b" }]
  source past: T[][] := []
  action edit() {
    past := p => [...p, todos]
    todos := todos.map(t => t.id == 2 ? { ...t, text: "y" } : t)
  }
  <button onClick={edit}>edit</button>
  <p>{past.length}</p>
}
```

The keyed write reconciles the rows in place, so the history's entry would be the list as it is now; the message prints
`p => [...p, todos.map((r) => ({ ...r }))]`.
