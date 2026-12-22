# S-snapshot-1 — an argument and a local keep the value they were given

Rules: SC-2, SC-2d, AC-1, ST-1, W-5.

## Program

```rx
type Row = { id: number; name: string; tags: string[]; at: { x: number } }
fn text(r: Row) => `${r.name}/${r.tags.join("+")}/${r.at.x}`

export default component App() {
  source rows: Row[] := [{ id: 1, name: "one", tags: ["a"], at: { x: 1 } }, { id: 2, name: "two", tags: ["b"], at: { x: 2 } }]
  source out := ""
  action save(row: Row) {
    try { let r = await fetch("save:" + row.id); out := v => v + " " + r + text(row) } catch {}
  }
  action all() {
    let before = rows
    let first = rows[0]
    try { let r = await fetch("all"); out := v => v + " " + r + before.map(text).join(",") + ";" + text(first) + ";" + before.length } catch {}
  }
  action each() {
    for (const row of rows) {
      try { let r = await fetch("each:" + row.id); out := v => v + " " + r + text(row) } catch {}
    }
  }
  <div>{for row in rows { <button onClick={() => { save(row) }}>{row.name}</button> }}{out}</div>
}
```

A value handed to an action, or kept in a local, is the value at that moment
(SC-2): a click that changes the row, a field in it or the list it came from
while the action waits does not change what the action holds.

## Frames

| instant | action                                  | frame |
| ------- | --------------------------------------- | ----- |
| 0       | mount                                   | `onetwo` |
| 1       | handler `save(rows[0])`                 | `onetwo` |
| 2       | handler `rows[0].name := "ONE"`         | `ONEtwo` |
| 3       | handler `rows[0].at.x := 9`             | `ONEtwo` |
| 4       | handler `rows[0].tags := ["z"]`         | `ONEtwo` |
| 5       | resolve "save:1" "S"                    | `ONEtwo Sone/a/1` |

## Variant: a list and a row in locals

| instant | action                                  | frame |
| ------- | --------------------------------------- | ----- |
| 0       | mount                                   | `onetwo` |
| 1       | handler `all()`                         | `onetwo` |
| 2       | handler `rows[0].name := "ONE"`         | `ONEtwo` |
| 3       | handler `rows := rs => rs.filter(r => r.id == 1)` | `ONE` |
| 4       | handler `rows[0].tags := ["z"]`         | `ONE` |
| 5       | resolve "all" "A"                       | `ONE Aone/a/1,two/b/2;one/a/1;2` |

## Variant: a loop's row

| instant | action                                  | frame |
| ------- | --------------------------------------- | ----- |
| 0       | mount                                   | `onetwo` |
| 1       | handler `each()`                        | `onetwo` |
| 2       | handler `rows[1].name := "TWO"`         | `oneTWO` |
| 3       | handler `rows[0].at.x := 5`             | `oneTWO` |
| 4       | resolve "each:1" "a"                    | `oneTWO` |
| 5       | resolve "each:2" "b"                    | `oneTWO aone/a/1 btwo/b/2` |


## Variant: closures, records and an inner action

```rx
type Row = { id: number; name: string }
export default component App() {
  source rows: Row[] := [{ id: 1, name: "one" }, { id: 2, name: "two" }]
  source out := ""
  action save(row: Row) {
    let held = { row, all: rows.filter(r => r.id > 0) }
    let say = () => held.all.map(r => r.name).join(",")
    action { try { let a = await fetch("inner"); out := v => v + " " + a + row.name } catch {} }
    try { let r = await fetch("outer"); out := v => v + " " + r + held.row.name + ";" + say() } catch {}
  }
  <p>{rows.map(r => r.name).join(" ")}{out}</p>
}
```

| instant | action                                  | frame |
| ------- | --------------------------------------- | ----- |
| 0       | mount                                   | `one two` |
| 1       | handler `save(rows[1])`                 | `one two` |
| 2       | handler `rows[1].name := "TWO"`         | `one TWO` |
| 3       | handler `rows := rs => rs.map(r => ({ ...r, name: r.name + "!" }))` | `one! TWO!` |
| 4       | resolve "inner" "i"                     | `one! TWO!` |
| 5       | resolve "outer" "o"                     | `one! TWO! itwo otwo;one,two` |

Instant 4: the inner action is part of the same change, so its write waits
for `outer` (AC-1).

## Rejected variants and later readers

A closure that runs later, and an inline action, keep the value too. A value
read before the first `await` is read in place, and costs nothing.

```rx
-- accept
-- advice: none
type Row = { id: number; name: string }
export default component App() {
  source rows: Row[] := [{ id: 1, name: "one" }]
  source out := ""
  action save(row: Row) {
    onFlush(() => { out := v => v + row.name })
    let copy = { row, at: 1 }
    try { await fetch("save"); out := v => v + copy.row.name } catch {}
  }
  <button onClick={() => { save(rows[0]) }}>{out}</button>
}
```
