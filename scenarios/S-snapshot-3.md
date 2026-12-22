# S-snapshot-3 — a kept record is a copy: compare what names it

Rules: SC-2, SC-2d, ST-1, W-5, W-6.

## Program

```rx
type Row = { id: number; name: string }
export default component App() {
  source rows: Row[] := [{ id: 1, name: "one" }, { id: 2, name: "two" }, { id: 3, name: "three" }]
  action byId(row: Row) {
    try { await fetch("del:" + row.id); rows := rs => rs.filter(r => r.id != row.id) } catch {}
  }
  action byRecord(row: Row) {
    try { await fetch("del:" + row.id); rows := rs => rs.filter(r => r != row) } catch {}
  }
  <p>{rows.map(r => r.name).join(" ")}</p>
}
```

`row` is read after the `await`, so the action holds it as it was when it
started (SC-2d). What it holds is a copy, whether or not the row has been
edited since, and whether or not the action compares it before the `await`:
no row of `rows` is that object. An id names the row for good.

## Frames

| instant | action                          | frame |
| ------- | ------------------------------- | ----- |
| 0       | mount                           | `one two three` |
| 1       | handler `byId(rows[1])`         | `one two three` |
| 2       | handler `rows[1].name := "TWO"` | `one TWO three` |
| 3       | resolve "del:2" "ok"            | `one three` |
| 4       | handler `byId(rows[0])`         | `one three` |
| 5       | resolve "del:1" "ok"            | `three` |

## Variant: by identity, no row is found

The second row was edited and the first never was: neither is found. Both
compile with advice, `KEPT_IDENTITY`.

| instant | action                          | frame |
| ------- | ------------------------------- | ----- |
| 0       | mount                           | `one two three` |
| 1       | handler `byRecord(rows[0])`     | `one two three` |
| 2       | resolve "del:1" "ok"            | `one two three` |
| 3       | handler `rows[1].name := "TWO"` | `one TWO three` |
| 4       | handler `byRecord(rows[1])`     | `one TWO three` |
| 5       | resolve "del:2" "ok"            | `one TWO three` |

## Variant: before the `await`, edited or not

```rx
type Row = { id: number; name: string }
export default component App() {
  source rows: Row[] := [{ id: 1, name: "one" }, { id: 2, name: "two" }]
  source out := ""
  action look(row: Row, k: string) {
    let at = rows.indexOf(row)
    let has = rows.includes(row)
    let same = rows[0] == row
    let id = rows.findIndex(r => r.id == row.id)
    try { let a = await fetch("look:" + k); out := `${a} ${at} ${has} ${same} ${id} ${row.name}` } catch {}
  }
  <p>{out}</p>
}
```

| instant | action                          | frame |
| ------- | ------------------------------- | ----- |
| 0       | mount                           | `` |
| 1       | handler `look(rows[0], "a")`    | `` |
| 2       | resolve "look:a" "a"            | `a -1 false false 0 one` |
| 3       | handler `rows[0].name := "ONE"` | `a -1 false false 0 one` |
| 4       | handler `look(rows[0], "b")`    | `a -1 false false 0 one` |
| 5       | resolve "look:b" "b"            | `b -1 false false 0 ONE` |

## Variant: a kept record, written to a source

```rx
type Row = { id: number; name: string }
export default component App() {
  source rows: Row[] := [{ id: 1, name: "one" }, { id: 2, name: "two" }]
  source picked: Row | null := null
  action pick(row: Row) {
    try { await fetch("pick"); picked := row } catch {}
  }
  <p>{rows.map(r => r.name + (r == picked ? "=" : "") + (r.id == picked?.id ? "#" : "")).join(" ")}</p>
}
```

| instant | action                  | frame |
| ------- | ----------------------- | ----- |
| 0       | mount                   | `one two` |
| 1       | handler `pick(rows[1])` | `one two` |
| 2       | resolve "pick" "ok"     | `one two#` |

## Variant: held whole, compared within

Records read from one kept list are that list's own.

```rx
type Row = { id: number; name: string }
export default component App() {
  source rows: Row[] := [{ id: 1, name: "one" }, { id: 2, name: "two" }]
  source out := ""
  action look() {
    let all = rows
    let last = all[1]
    try { await fetch("look"); out := `${all.indexOf(last)} ${all.filter(r => r != last).length}` } catch {}
  }
  <p>{out}</p>
}
```

| instant | action                          | frame |
| ------- | ------------------------------- | ----- |
| 0       | mount                           | `` |
| 1       | handler `look()`                | `` |
| 2       | handler `rows[1].name := "TWO"` | `` |
| 3       | resolve "look" "ok"             | `1 1` |

## Rejected variants and advice

```rx
-- accept
-- advice: KEPT_IDENTITY
type Row = { id: number; name: string }
export default component App() {
  source rows: Row[] := [{ id: 1, name: "one" }]
  action remove(row: Row) { try { await fetch("del"); rows := rs => rs.filter(r => r != row) } catch {} }
  <ul>{for row in rows { <li onClick={() => { remove(row) }}>{row.name}</li> }}</ul>
}
```

Where the copy is compared before the `await`, as a list's argument, or in the
view once a source holds it, the answer is the same one.

```rx
-- accept
-- advice: KEPT_IDENTITY
export default component App() {
  source rows := [{ id: 1, name: "one" }]
  action remove(row) { let at = rows.indexOf(row); try { await fetch("del"); log(row.id); rows := rs => rs.toSpliced(at, 1) } catch {} }
  <ul>{for row in rows { <li onClick={() => { remove(row) }}>{row.name}</li> }}</ul>
}
```

```rx
-- accept
-- advice: KEPT_IDENTITY
type Row = { id: number; name: string }
export default component App() {
  source rows: Row[] := [{ id: 1, name: "one" }]
  source picked: Row | null := null
  action pick(row: Row) { try { await fetch("pick"); picked := row } catch {} }
  <ul>{for row in rows { <li class={row == picked ? "on" : ""} onClick={() => { pick(row) }}>{row.name}</li> }}</ul>
}
```

Ids, strings, `null`, a record nothing holds past its moment, an answer the
server gave, and records of one kept list are compared as ever.

```rx
-- accept
-- advice: none
type Row = { id: number; name: string }
export default component App() {
  source rows: Row[] := [{ id: 1, name: "one" }]
  source picked: Row | null := null
  source marked: number[] := []
  action remove(row: Row) {
    let id = row.id
    let all = rows
    let first = all[0]
    try {
      let made = await fetch("del:" + id)
      if (row != null && row.name != made && !marked.includes(id) && marked.indexOf(row.id) == -1 && all.includes(first)) { rows := rs => rs.filter(r => r.id != id) }
    } catch {}
  }
  <ul>{for row in rows { <li class={row == picked ? "on" : ""} onClick={() => { picked := row }} onDblClick={() => { remove(row) }}>{row.name}</li> }}</ul>
}
```
