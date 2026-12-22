# S-region-15 — a row list: one instantiation per element

Rules RG-2d, RG-2a, RG-6, RG-6d, O-3. `x = for y in xs { Decl*; e }` gives
each element of `xs` a row region, as a view's `for` row does (RG-2a: by
identity), and `x` is the list of the rows' values. A row's declarations
(state, actions, instantiations) belong to its row: they are made when the
element appears, kept while it stays (wherever the list moves it), and
disposed when it leaves. Found porting TanStack Query's `useQueries`, whose
rows are one `useQuery` each (ports/tanstack-solid-query, G8): before, a
factory could be bound only once per region, so a list of instances needed
a JavaScript host.

## Program

```rx
export default component App() {
  source ids := [1, 2]
  rows = for id in ids {
    source n := id * 10
    action bump() { n := n + 1 }
    { id, n, bump }
  }
  <p>{rows.map((r) => r.n).join(",")}</p>
}
```

## Frames

| instant | action                    | frame        |
| ------- | ------------------------- | ------------ |
| 0       | mount                     | `10,20`      |
| 1       | handler `rows[1].bump()`  | `10,21`      |
| 2       | handler `ids := [2, 3]`   | `21,30`      |
| 3       | handler `ids := [3, 2]`   | `30,21`      |
| 4       | handler `ids := [1, 3, 2]` | `10,30,21`  |

Instant 2: row 1 leaves and is disposed; row 2 keeps its state (21); row 3
is new. Instant 3: a reorder moves the rows with their state. Instant 4:
element 1 comes back as a new row, its source initialized again.

## Variant: rows that wait — the list waits for its rows

```rx
export default component App() {
  source ids := [1, 2]
  rows = for id in ids {
    name = await fetch(`u${id}`) catch (e) => "?"
    name
  }
  {loading fallback { <p>…</p> } { <p>{rows.join(",")}</p> }}
}
```

| instant | action                  | frame     |
| ------- | ----------------------- | --------- |
| 0       | mount                   | `…`       |
| 1       | resolve "u1" "ann"      | `…`       |
| 2       | resolve "u2" "bob"      | `ann,bob` |
| 3       | handler `ids := [2, 3]` | `ann,bob` |
| 4       | resolve "u3" "cy"       | `bob,cy`  |

A row asks once, when it is made: row 2 keeps its answer through
instant 3, and only row 3 asks. While row 3 has no answer the list has
none, so the screen holds the last list (H-5: a boundary that has shown its
content keeps it) until instant 4.

## Rejected variants

```rx
-- reject: REGION_ESCAPE
export default component App() {
  source ids := [1, 2]
  source kept := null
  rows = for id in ids {
    source n := id
    { id, n }
  }
  <button onClick={() => { kept := rows }}>{rows.length}</button>
}
```

A row ends before the component does, so its instance cannot be stored
there (O-3).

```rx
-- reject: WRITE_TO_NON_SOURCE
export default component App() {
  source ids := [1, 2]
  rows = for id in ids { id * 2 }
  <button onClick={() => { guess rows := [] }}>{rows.length}</button>
}
```

A row list's rows are instances: a guess would replace them.

```rx
-- reject: INSTANTIATION_NOT_BOUND
export default component App() {
  fn counter(ref base) {
    source extra := 0
    total = base + extra
    total
  }
  source ids := [1, 2]
  rows = for id in ids { counter(id) }
  <p>{rows.length}</p>
}
```

The row's value is an expression: an instantiation is bound in the row
first (`c = counter(id); c`), as in a fn body (RG-6).

```rx
-- reject: PARSE
export default component App() {
  source ids := [1, 2]
  rows key id = for id in ids { id }
  <p>{rows.length}</p>
}
```

```rx
-- reject: PARSE
export default component App() {
  source ids := [1, 2]
  n = 1 + for id in ids { id }
  <p>{n}</p>
}
```

A row list is an equation's whole right side.

```rx
-- reject: UNSTABLE_LIST_IDENTITY
export default component App() {
  source items := [{ id: 1 }, { id: 2 }]
  rows = for it in items.map((x) => ({ ...x, seen: true })) {
    source open := false
    { it, open }
  }
  <p>{rows.length}</p>
}
```

```rx
-- accept
export default component App() {
  fn counter(ref base, step) {
    source extra := 0
    total = base + extra + step
    total
  }
  fn many(ref ids) {
    qs = for id in ids {
      c = counter(id, 1)
      c
    }
    qs
  }
  source ids := [1, 2]
  all = many(ids)
  <p>{all.join(",")}</p>
}
```
