# S-alias-3 — a keyed list's rows kept in a history are the rows as they were

Rules exercised: W-1a, ST-2a, ST-4a. A keyed list written whole is reconciled by its key: a row whose key is kept keeps
its object and its region, and takes the new values where it is (ST-4a). Re-check 16 (F1) found what that did to a
history: `past := p => [...p, todos]; todos := todos.map(…)` kept the rows themselves, the keyed write changed them in
place, and undo, redo and a saved copy all showed the list as it is now — in the interpreter too, so every runner
agreed. W-1a is the rule: a write is the only change of a value, and a history is not written. So a row that is kept
somewhere else — in what another source was written, by a local that names the list, below a list so kept — is not
changed where it is: the list takes the written row in its place (a new row: its region is made again, as a list with
no key makes it), and what kept the old row keeps it as it was. A row nothing else keeps is still changed where it is
(instant 1: `made` stays `a`), and a list given back its own rows keeps them its own (instant 6). `made` is each row's
region: the text the row had when its region was made.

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
| 2 | handler `past := p => [...p, todos]; todos := todos.map(t => t.id == 2 ? { ...t, text: "y" } : t)` | `z(a)y(y) ; z,b ; ;` | — |
| 3 | handler `let prev = past[past.length - 1]; past := p => p.slice(0, -1); future := f => [todos, ...f]; todos := prev` | `z(a)b(b) ; ; z,y ;` | — |
| 4 | handler `let next = future[0]; future := f => f.slice(1); past := p => [...p, todos]; todos := next` | `z(a)y(y) ; z,b ; ;` | — |
| 5 | handler `saved := todos; todos := todos.map(t => ({ ...t, text: t.text + "!" }))` | `z!(z!)y!(y!) ; z,b ; ; z,y` | — |
| 6 | handler `todos := todos.filter(t => t.id == 2)` | `y!(y!) ; z,b ; ; z,y` | — |
| 7 | handler `todos := todos.map(t => ({ ...t, text: "q" }))` | `q(y!) ; z,b ; ; z,y` | — |
| 8 | handler `todos[0].text := "r"` | `r(y!) ; z,b ; ; z,y` | — |

## Divergences (DV-34)

- solid "Frames" instant 2: `z(a)y(b) ; z,y ; ;`
- solid "Frames" instant 3: `a(a)b(b) ; ; a,b ;`
- solid "Frames" instant 4: `a(a)b(b) ; a,b ; ;`
- solid "Frames" instant 5: `a!(a)b!(b) ; a!,b! ; ; a!,b!`
- solid "Frames" instant 6: `b!(b) ; b! ; ; a!,b!`
- solid "Frames" instant 7: `q(b) ; q ; ; a!,q`
- solid "Frames" instant 8: `r(b) ; r ; ; a!,r`

The hand-written Solid program keeps one store per source and reconciles a written list into it by the key: a row a
history kept is that store's row, and takes every later value (DV-34, as S-alias-1; here by `reconcile`, so the history
changes row by row). Not a Solid bug: a store's row is one object by design. The language's runtime leaves a row that
is held elsewhere as it was and gives the list the written one (ref/compile/leaves.ts, `apart`).
