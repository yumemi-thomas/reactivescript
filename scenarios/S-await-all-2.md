# S-await-all-2 — `Promise.all` over a helper that catches: one refusal is one item's

Rules R-io-5b, R-f-4, R-f-8, R-6. Each item asks through a `fn` that answers `"?"` when its own question is refused, so the wait as
a whole cannot fail and needs no `errored`.

## Program

```rx
fn load(id: number) => await fetch("n" + id) catch => "?"
fn raw(id: number) => await fetch("n" + id)
export default component App() {
  source ids: number[] := [1, 2]
  source got := "-"
  names = await Promise.all(ids.map(id => load(id)))
  action read() {
    let [a, b] = await Promise.all([load(7), load(8)])
    got := a + b
  }
  action one() {
    let a = await load(9)
    let b = await raw(9) catch (e) => e.message
    got := a + " " + b
  }
  <p>{loading fallback { <i>…</i> } { <b>{names.join()}</b> }} {got}</p>
}
```

## Frames

| instant | action | frame |
| --- | --- | --- |
| 0 | mount | `… -` |
| 1 | reject "n2" "down" | `… -` |
| 2 | resolve "n1" "one" | `one,? -` |
| 3 | handler `read()` | `one,? -` |
| 4 | reject "n7" "down" | `one,? -` |
| 5 | resolve "n8" "eight" | `one,? ?eight` |
| 6 | handler `one()` | `one,? ?eight` |
| 7 | reject "n9" "gone" | `one,? ? gone` |

## Rejected variants

What the helper does not catch is the reader's to show.

```rx
-- reject: R-f-5
fn load(id: number) => await fetch("n" + id)
export default component App() {
  source ids: number[] := [1, 2]
  names = await Promise.all(ids.map(id => load(id)))
  <p>{names.join()}</p>
}
```

```rx
-- reject: R-f-6
error Bad()
fn load(id: number) => await fetch("n" + id) catch => throw Bad()
export default component App() {
  source got := ""
  action read() { let [a, b] = await Promise.all([load(7), load(8)]); got := a + b }
  <button onClick={() => { read() }}>{got}</button>
}
```
