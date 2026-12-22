# S-store-keyed-reorder — a whole value written to a keyed source keeps each row's region

Rules exercised: ST-4a, ST-4d, E-4.

## Program

```rx
export default component App() {
  source rows key id := [{ id: 1, text: "a" }, { id: 2, text: "b" }]
  <ul>{for row in rows {
    source first := row.text
    <li>{first}/{row.text}</li>
  }}</ul>
}
```

Each row seeds a source of its own from its text (E-4: a seed is a
snapshot), so the seed shows which region the row has. A whole list
written to the keyed source is reconciled by key (ST-4a): a kept key keeps
its region wherever the new list puts it, with the new fields, and a new
key gets a new region. In the oracle, a root write to a keyed `:=` source
replaced the store whole until 2026-12-12, so every row was made again
(found while checking B3 of eval/results/pre-application-2026-12-12).

## Frames

| instant | action | frame |
| ------- | ------ | ----- |
| 0 | mount | `a/ab/b` |
| 1 | handler `rows := [{ id: 2, text: "B" }, { id: 1, text: "A" }]` | `b/Ba/A` |
| 2 | handler `rows := [{ id: 3, text: "c" }, { id: 1, text: "A" }]` | `c/ca/A` |
| 3 | handler `rows := rs => [{ id: 4, text: "d" }, ...rs]` | `d/dc/ca/A` |
| 4 | handler `rows := rs => rs.map(r => ({ ...r, text: r.text + "!" }))` | `d/d!c/c!a/A!` |
| 5 | handler `rows := rs => [{ ...rs[2], text: "m" }, rs[0]]` | `a/md/d!` |
| 6 | handler `rows := rs => [{ ...rs[0], id: 5 }, { id: 3, text: "new" }, rs[1]]` | `m/mnew/newd/d!` |
| 7 | handler `rows[2].text := "x"; rows := rs => rs.map(r => ({ ...r, text: r.text + "?" })); rows := rs => rs` | `m/m?new/new?d/x?` |

## Variant with a standing question

```rx
export default component App() {
  source rows key name = [{ name: "x", text: "a" }]
  <ul>{for row in rows {
    source first := row.text
    <li>{first}/{row.text}</li>
  }}</ul>
}
```

| instant | action | frame |
| ------- | ------ | ----- |
| 0 | mount | `a/a` |
| 1 | handler `rows := rs => rs.map(r => ({ ...r, text: "b" }))` | `a/b` |
| 2 | handler `rows := [{ name: "x", text: "c" }]` | `a/c` |
| 3 | handler `refresh rows` | `a/a` |

## Variant with optimistic writes

```rx
export default component App() {
  source rows key name := [{ name: "x", text: "a" }, { name: "y", text: "b" }]
  action edit(id: string) {
    try {
      guess rows := rs => [{ ...rs[1], text: "Y" }, { ...rs[0], text: "X" }]
      await fetch(id)
      rows := rs => rs.map(r => ({ ...r, text: r.text + "!" }))
    } catch {}
  }
  <ul>{for row in rows {
    source first := row.text
    <li>{first}/{row.text}</li>
  }}</ul>
}
```

| instant | action | frame |
| ------- | ------ | ----- |
| 0 | mount | `a/ab/b` |
| 1 | handler `edit("save")` | `b/Ya/X` |
| 2 | reject "save" "offline" | `a/ab/b` |
| 3 | handler `edit("again")` | `b/Ya/X` |
| 4 | resolve "again" 0 | `a/a!b/b!` |

## Variant with optimistic writes to a standing question

```rx
export default component App() {
  source rows key name = [{ name: "x", text: "a" }, { name: "y", text: "b" }]
  action edit(id: string) {
    try {
      guess rows := rs => [{ ...rs[1], text: "Y" }, { ...rs[0], text: "X" }]
      await fetch(id)
      rows := rs => rs.map(r => ({ ...r, text: r.text + "!" }))
    } catch {}
  }
  <ul>{for row in rows {
    source first := row.text
    <li>{first}/{row.text}</li>
  }}</ul>
}
```

| instant | action | frame |
| ------- | ------ | ----- |
| 0 | mount | `a/ab/b` |
| 1 | handler `edit("save")` | `b/Ya/X` |
| 2 | reject "save" "offline" | `a/ab/b` |
| 3 | handler `edit("again")` | `b/Ya/X` |
| 4 | resolve "again" 0 | `a/a!b/b!` |

## Variant with both path and whole writes to a standing question

```rx
export default component App() {
  source rows key name = [{ name: "x", text: "a" }, { name: "y", text: "b" }]
  action edit(id: string) {
    try {
      guess rows := rs => [{ ...rs[1], text: "Y" }, { ...rs[0], text: "X" }]
      await fetch(id)
      rows[0].text := "p"
      rows := rs => rs.map(r => ({ ...r, text: r.text + "!" }))
    } catch {}
  }
  <ul>{for row in rows {
    source first := row.text
    <li>{first}/{row.text}</li>
  }}</ul>
}
```

| instant | action | frame |
| ------- | ------ | ----- |
| 0 | mount | `a/ab/b` |
| 1 | handler `edit("save")` | `b/Ya/X` |
| 2 | reject "save" "offline" | `a/ab/b` |
| 3 | handler `edit("again")` | `b/Ya/X` |
| 4 | resolve "again" 0 | `a/p!b/b!` |

## Variant confirming a guessed insertion

```rx
export default component App() {
  source rows key name := [{ name: "x", text: "a" }]
  action edit() {
    try {
      guess rows := rs => [...rs, { name: "y", text: "new" }]
      await fetch("save")
      rows := rs => [...rs, { name: "y", text: "saved" }]
    } catch {}
  }
  <ul>{for row in rows {
    source first := row.text
    <li>{first}/{row.text}</li>
  }}</ul>
}
```

| instant | action | frame |
| ------- | ------ | ----- |
| 0 | mount | `a/a` |
| 1 | handler `edit()` | `a/anew/new` |
| 2 | resolve "save" 0 | `a/anew/saved` |

## Variant with a guess over an equation

```rx
export default component App() {
  rows key name = [{ name: "x", text: "a" }]
  action edit() {
    try {
      guess rows := rs => rs.map(r => ({ ...r, text: "X" }))
      await fetch("save")
    } catch {}
  }
  <ul>{for row in rows {
    source first := row.text
    <li>{first}/{row.text}</li>
  }}</ul>
}
```

| instant | action | frame |
| ------- | ------ | ----- |
| 0 | mount | `a/a` |
| 1 | handler `edit()` | `a/X` |
| 2 | reject "save" "offline" | `a/a` |

## Variant with a nested list

```rx
export default component App() {
  source rail key name := { rows: [{ name: "x", text: "a" }, { name: "y", text: "b" }] }
  <ul>{for row in rail.rows {
    source first := row.text
    <li>{first}/{row.text}</li>
  }}</ul>
}
```

| instant | action | frame |
| ------- | ------ | ----- |
| 0 | mount | `a/ab/b` |
| 1 | handler `rail := r => ({ rows: [{ ...r.rows[1], text: "Y" }, { ...r.rows[0], text: "X" }] })` | `b/Ya/X` |
| 2 | handler `rail := { rows: [{ name: "x", text: "A" }] }` | `a/A` |

## Rejected variants

A row that owns state needs stable identity across whole replacements.
Check the writes even when the handler comes after the list.

```rx
-- reject: UNSTABLE_LIST_IDENTITY
export default component App() {
  source rows := [{ name: "x", closed: false }]
  <main>{for row in rows {
    source note := ""
    <input value={note} onInput={e => { note := e.currentTarget.value }} />
  }}</main>
  <button onClick={() => { rows := old => old.map(row => ({ ...row, closed: true })) }}>Update</button>
}
```

```rx
-- reject: UNSTABLE_LIST_IDENTITY
component Editor() {
  source note := ""
  <input value={note} onInput={e => { note := e.currentTarget.value }} />
}
export default component App() {
  source rows: { id: number }[] := []
  shown = rows.filter(r => r.id > 0)
  <main>{for row in shown { <Editor /> }}</main>
  <button onClick={() => { rows := [{ id: 1 }] }}>Replace</button>
}
```

```rx
-- reject: UNSTABLE_LIST_IDENTITY
export default component App() {
  source rows := [{ id: 1 }]
  drafts = for row in rows {
    source note := row.id
    note
  }
  <button onClick={() => { rows := [{ id: 1 }] }}>{drafts[0]}</button>
}
```

```rx
-- reject: UNSTABLE_LIST_IDENTITY
export default component App() {
  source rows = [{ id: 1 }]
  <main>{for row in rows {
    source note := row.id
    <p>{note}</p>
  }}</main>
  <button onClick={() => { refresh rows }}>Refresh</button>
}
```

A stateless row, a fixed record list, a field-only edit, a keyed selection
and a list of scalar ids each keep the existing rules.

```rx
-- accept
export default component App() {
  source rows := [{ id: 1 }]
  <main>{for row in rows { <p>{row.id}</p> }}</main>
  <button onClick={() => { rows := rs => rs.map(r => ({ ...r })) }}>Replace</button>
}
```

```rx
-- accept
export default component App() {
  source fixed := [{ id: 1 }]
  source rows := [{ id: 1, text: "" }]
  source keyed key id := [{ id: 1 }]
  shown = keyed.filter(r => r.id > 0)
  source ids := [1, 2]
  <main>{for row in fixed {
    source a := row.id
    <p>{a}</p>
  }}{for row in rows {
    source b := row.text
    <p>{b}</p>
  }}{for row in shown {
    source c := row.id
    <p>{c}</p>
  }}{for id in ids {
    source d := id
    <p>{d}</p>
  }}</main>
  <button onClick={() => { rows[0].text := "x"; keyed := [{ id: 1 }]; ids := [2, 1] }}>Edit</button>
}
```

```rx
-- accept
export default component App() {
  source rows := [{ id: 1 }, { id: 2 }]
  <main>{for row in rows {
    source note := row.id
    <p>{note}</p>
  }}</main>
  <button onClick={() => { rows := old => old.filter(r => r.id > 1) }}>Remove</button>
}
```

```rx
-- reject: UNSTABLE_LIST_IDENTITY
export default component App() {
  source rail := { rows: [{ id: 1 }] }
  <main>{for row in rail.rows {
    effect (row.id) { log($0) }
    <p>{row.id}</p>
  }}</main>
  <button onClick={() => { rail := { rows: [{ id: 1 }] } }}>Replace</button>
}
```
