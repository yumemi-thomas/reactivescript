# S-region-19 — a component's key: a string or a number, and what shows while the next one loads

Rules RG-2e, RG-2a, RG-2c, H-2, DV-34. A keyed component that loads its own
data has its `loading` on the key, or inside it: the page that was shown
leaves when the key changes, so nobody types into a page that is about to go.

## Program

```rx
component Page(props: { id: string }) {
  row = await fetch("row:" + props.id)
  source draft := peek(props.id) + "0"
  <p>{row} {draft}</p>
}
export default component App() {
  source id := "A"
  errored fallback(e) { <p>failed</p> } { loading on(id) fallback { <p>…</p> } { <Page key={id} id={id} /> } }
}
```

## Frames

| instant | action | frame |
| --- | --- | --- |
| 0 | mount | `…` |
| 1 | resolve "row:A" "a" | `a A0` |
| 2 | handler `draft := "typed"` | `a typed` |
| 3 | handler `id := "B"` | `…` |
| 4 | resolve "row:B" "b" | `b B0` |
| 5 | handler `draft := "more"` | `b more` |
| 6 | handler `id := "C"` | `…` |

Without `on(id)`, the page for A stays at instant 3 until B has loaded (H-2),
and what is typed into it meanwhile goes with it. If `id` goes back to `"A"`
before B has loaded, A never left the screen and its row should be the one it
was (RG-2a); Solid makes a new one (DV-34), so what was typed is lost.

## Variant: a key of unknown type, refused when it is read

```rx
component Page(props: { name: string }) {
  source n := 0
  <p>{props.name} {n}</p>
}
export default component App() {
  source at := 1
  data = await fetch("user:" + at)
  errored fallback(e) { <p>bad key</p> } { loading fallback { <p>…</p> } { <Page key={data.id} name={data.name} /> } }
}
```

| instant | action | frame |
| --- | --- | --- |
| 0 | mount | `…` |
| 1 | resolve "user:1" { id: 7, name: "Ann" } | `Ann 0` |
| 2 | handler `n := 1` | `Ann 1` |
| 3 | handler `at := 2` | `Ann 1` |
| 4 | resolve "user:2" { id: { n: 8 }, name: "Bo" } | `bad key` |
| 5 | handler `at := 3` | `bad key` |
| 6 | resolve "user:3" { id: 9, name: "Cy" } | `Cy 0` |

Nothing in the program says what `data.id` is. The key's equation fails at
instant 4 as the value it reads would.

## Rejected variants

A key is compared. A record is not compared by what it holds: one that
replaces another in a source is the same object to the page, which would go on
with the component it had.

```rx
-- reject: KEY_NOT_SCALAR
component Page(props: { name: string }) { <p>{props.name}</p> }
export default component App() {
  source user := { id: 1, name: "Ann" }
  <Page key={user} name={user.name} />
}
```

```rx
-- reject: KEY_NOT_SCALAR
type User = { id: number; name: string }
component Page(props: { name: string }) { <p>{props.name}</p> }
component Panel(props: { user: User | null }) { <Page key={props.user} name="x" /> }
export default component App() {
  source user: User | null := null
  <Panel user={user} />
}
```

```rx
-- reject: KEY_NOT_SCALAR
component Page(props: { name: string }) { <p>{props.name}</p> }
export default component App() {
  source rows := [{ id: 1, name: "Ann" }]
  source at := 1
  one = rows.find(r => r.id == at)
  <Page key={one} name="x" />
}
```

```rx
-- reject: KEY_NOT_SCALAR
component Page(props: { name: string }) { <p>{props.name}</p> }
export default component App() {
  source a := 1
  source b := 2
  <Page key={[a, b]} name="x" />
}
```

The record's own id, an id that may be missing, and a string of several are
keys.

```rx
-- accept
-- advice: none
component Page(props: { name: string }) { <p>{props.name}</p> }
export default component App() {
  source user := { id: 1, name: "Ann" }
  <Page key={user.id} name={user.name} />
}
```

```rx
-- accept
-- advice: none
component Page(props: { name: string }) { <p>{props.name}</p> }
export default component App() {
  source rows := [{ id: 1, name: "Ann" }]
  source at: number | null := null
  one = rows.find(r => r.id == at)
  <Page key={one?.id} name="x" />
}
```

```rx
-- accept
-- advice: none
component Page(props: { name: string }) { <p>{props.name}</p> }
export default component App() {
  source a := 1
  source b := 2
  <Page key={`${a}-${b}`} name="x" />
}
```
