# S-first-paint-paths — a question written by path shows its first paint, and holds an answer of any shape

Rules: ST-5, R-7, AC-3. A question written or guessed by path (`rows[0].saved := …`) is held in a store. Until 2026-12-22
the runtimes seeded that store with `{}` and dropped the first paint (`-> v`), so the view had nothing to show until the
answer landed; and a list answer without a key, or `null`, did not fit the `{}` it landed in.

## Program

```rx
export default component App() {
  source rows key id = await fetch("rows") -> [{ id: 0, saved: "-" }]
  action save() { rows[0].saved := "x" }
  <p>{errored fallback(e) { <i>{e.message}</i> } { <b>{rows.length}{rows.map(r => r.saved).join("+")}</b> }}</p>
}
```

## Frames

| instant | action | frame |
| ------- | ------ | ----- |
| 0 | mount | `1-` |
| 1 | resolve "rows" [{ id: 0, saved: "a" }, { id: 1, saved: "b" }] | `2a+b` |
| 2 | handler `save()` | `2x+b` |

## Variant: a list with no first paint

```rx
export default component App() {
  source rows = await fetch("rows")
  action save() { rows[0].saved := "x" }
  <p>{errored fallback(e) { <i>{e.message}</i> } { {loading fallback { <i>l</i> } { <b>{rows.length}{rows.map(r => r.saved).join("+")}</b> }} }}</p>
}
```

| instant | action | frame |
| ------- | ------ | ----- |
| 0 | mount | `l` |
| 1 | resolve "rows" [{ id: 0, saved: "a" }, { id: 1, saved: "b" }] | `2a+b` |
| 2 | handler `save()` | `2x+b` |

## Variant: an unkeyed list

```rx
export default component App() {
  source rows = await fetch("rows") -> [{ id: 0, saved: "-" }]
  action save() { rows[0].saved := "x" }
  <p>{errored fallback(e) { <i>{e.message}</i> } { <b>{rows.length}{rows.map(r => r.saved).join("+")}</b> }}</p>
}
```

| instant | action | frame |
| ------- | ------ | ----- |
| 0 | mount | `1-` |
| 1 | resolve "rows" [{ id: 0, saved: "a" }, { id: 1, saved: "b" }] | `2a+b` |
| 2 | handler `save()` | `2x+b` |

## Variant: a record whose answer has other fields

```rx
export default component App() {
  source box = await fetch("box") -> { n: 0, more: 1 }
  action save() { box.n := 5 }
  <p>{errored fallback(e) { <i>{e.message}</i> } { <b>{box.n}{box.more ?? "-"}{pending? box ? "p" : "q"}</b> }}</p>
}
```

| instant | action | frame |
| ------- | ------ | ----- |
| 0 | mount | `01q` |
| 1 | resolve "box" { n: 2 } | `2-q` |
| 2 | handler `save()` | `5-q` |

## Variant: guessed by path

```rx
export default component App() {
  source box = await fetch("box") -> { n: 0 }
  action save() { guess box.n := 5; try { await fetch("s") } catch (e) {} refresh box }
  <p>{errored fallback(e) { <i>{e.message}</i> } { <b>{box.n}</b> }}</p>
}
```

| instant | action | frame |
| ------- | ------ | ----- |
| 0 | mount | `0` |
| 1 | resolve "box" { n: 2 } | `2` |
| 2 | handler `save()` | `5` |

## Variant: guessed and written by path

```rx
export default component App() {
  source box = await fetch("box") -> { n: 0 }
  action edit() { try { box.n := box.n + 1 } catch (e) {} }
  action save() { guess box.n := 5; try { await fetch("s") } catch (e) {} refresh box }
  <p>{errored fallback(e) { <i>{e.message}</i> } { <b>{box.n}</b> }}</p>
}
```

| instant | action | frame |
| ------- | ------ | ----- |
| 0 | mount | `0` |
| 1 | resolve "box" { n: 2 } | `2` |
| 2 | handler `edit()` | `3` |

## Variant: written before the first answer

```rx
export default component App() {
  source box = await fetch("box") -> { n: 0 }
  action edit() { try { box.n := box.n + 1 } catch (e) {} }
  <p>{errored fallback(e) { <i>{e.message}</i> } { <b>{box.n}</b> }}</p>
}
```

| instant | action | frame |
| ------- | ------ | ----- |
| 0 | mount | `0` |
| 1 | handler `edit()` | `1` |
| 2 | resolve "box" { n: 7 } | `7` |

## Variant: null where a record was expected

```rx
export default component App() {
  source user = await fetch("user")
  action edit() { user.name := "x" }
  <p>{errored fallback(e) { <i>{e.message}</i> } { {loading fallback { <i>l</i> } { <b>{user == null ? "none" : user.name}</b> }} }}</p>
}
```

| instant | action | frame |
| ------- | ------ | ----- |
| 0 | mount | `l` |
| 1 | resolve "user" null | `none` |
