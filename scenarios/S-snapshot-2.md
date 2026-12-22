# S-snapshot-2 — a callback of an array method holds what it reads later

Rules: SC-2, SC-2d, AC-1, W-6.

## Program

```rx
type Row = { id: number; name: string }
export default component App() {
  source rows: Row[] := [{ id: 1, name: "one" }, { id: 2, name: "two" }]
  source out := ""
  action each(row: Row, k: string) {
    [k].forEach(i => { try { let r = await fetch("each:" + i); out := v => v + " " + r + row.name } catch {} })
  }
  <p>{rows.map(r => r.name).join(" ")}{out}</p>
}
```

`forEach` runs its callback now, but what follows an `await` in that callback
runs later: `row` is read then, so the action holds it as it was (SC-2d).

## Frames

| instant | action                          | frame |
| ------- | ------------------------------- | ----- |
| 0       | mount                           | `one two` |
| 1       | handler `each(rows[0], "a")`    | `one two` |
| 2       | handler `rows[0].name := "ONE"` | `ONE two` |
| 3       | resolve "each:a" "a"            | `ONE two aone` |
| 4       | handler `each(rows[0], "b")`    | `ONE two aone` |
| 5       | handler `rows[0].name := "1"`   | `1 two aone` |
| 6       | resolve "each:b" "b"            | `1 two aone bONE` |

## Variant: an inline action in the callback

```rx
type Row = { id: number; name: string }
export default component App() {
  source rows: Row[] := [{ id: 1, name: "one" }, { id: 2, name: "two" }]
  source out := ""
  action each(row: Row) {
    [1].forEach(i => { action { try { let r = await fetch("in:" + i); out := v => v + " " + r + row.name } catch {} } })
  }
  <p>{rows.map(r => r.name).join(" ")}{out}</p>
}
```

| instant | action                          | frame |
| ------- | ------------------------------- | ----- |
| 0       | mount                           | `one two` |
| 1       | handler `each(rows[0])`         | `one two` |
| 2       | handler `rows[0].name := "ONE"` | `ONE two` |
| 3       | resolve "in:1" "a"              | `ONE two aone` |

## Variant: closures a callback makes

A closure `map` answers may be called at any time: what it names is held, the
callback's own parameter with it.

```rx
type Row = { id: number; name: string }
export default component App() {
  source rows: Row[] := [{ id: 1, name: "one" }, { id: 2, name: "two" }]
  source out := ""
  action later(row: Row) {
    let outer = [0].map(i => () => row.name)
    let own = rows.map(r => () => r.name)
    let body = rows.map(r => { let n = r; return () => n.name })
    try { let a = await fetch("later"); out := v => v + " " + a + outer[0]() + own.map(f => f()).join("") + body.map(f => f()).join("") } catch {}
  }
  <p>{rows.map(r => r.name).join(" ")}{out}</p>
}
```

| instant | action                          | frame |
| ------- | ------------------------------- | ----- |
| 0       | mount                           | `one two` |
| 1       | handler `later(rows[0])`        | `one two` |
| 2       | handler `rows[0].name := "ONE"` | `ONE two` |
| 3       | handler `rows[1].name := "TWO"` | `ONE TWO` |
| 4       | resolve "later" "a"             | `ONE TWO aoneonetwoonetwo` |

## Variant: closures in a functional write, and one called where it stands

```rx
type Row = { id: number; name: string }
export default component App() {
  source rows: Row[] := [{ id: 1, name: "one" }, { id: 2, name: "two" }]
  source out := ""
  action later(row: Row) {
    let say = (() => () => row.name)()
    let now = (() => row.name)()
    try { let a = await fetch("later"); out := v => [v, a, say(), now].map(x => x + ".").join("") } catch {}
  }
  <p>{rows.map(r => r.name).join(" ")} {out}</p>
}
```

| instant | action                          | frame |
| ------- | ------------------------------- | ----- |
| 0       | mount                           | `one two` |
| 1       | handler `later(rows[0])`        | `one two` |
| 2       | handler `rows[0].name := "ONE"` | `ONE two` |
| 3       | resolve "later" "a"             | `ONE two .a.one.one.` |

## Variant: a callback that reads now reads in place

Nothing here outlives the moment it runs, so nothing is copied: before the
`await` each callback sees the rows as they stand.

```rx
type Row = { id: number; name: string }
export default component App() {
  source rows: Row[] := [{ id: 1, name: "one" }, { id: 2, name: "two" }]
  source out := ""
  action now(row: Row) {
    let same = rows.filter(r => r == row).length
    let i = rows.indexOf(row)
    let names = rows.map(r => r.name + (r == row ? "*" : "")).join(",")
    try { let a = await fetch("now"); out := v => v + a + same + i + names } catch {}
  }
  <p>{rows.map(r => r.name).join(" ")} {out}</p>
}
```

| instant | action                          | frame |
| ------- | ------------------------------- | ----- |
| 0       | mount                           | `one two` |
| 1       | handler `rows[1].name := "TWO"` | `one TWO` |
| 2       | handler `now(rows[1])`          | `one TWO` |
| 3       | resolve "now" "a"               | `one TWO a11one,TWO*` |
