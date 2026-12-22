# S-await-all-1 — `Promise.all`: several questions, one wait

Rules R-1, R-5, R-io-5b, R-f-4, AC-1, H-1. `await Promise.all([…])` asks every question at once and answers when each has
its first answer, or with the first refusal.

## Program

```rx
export default component App() {
  source ids: number[] := [1, 2]
  source got := "-"
  names = await Promise.all(ids.map(id => fetch("n" + id))) catch (e) => [`no ${e.message}`]
  action read() {
    try {
      let [a, b] = await Promise.all([fetch("a"), fetch("b")])
      got := `${a}+${b}`
    } catch (e) { got := `no: ${e.message}` }
  }
  <p>{loading fallback { <i>…</i> } { <b>{names.join()}</b> }} {got}</p>
}
```

## Frames

| instant | action | frame |
| --- | --- | --- |
| 0 | mount | `… -` |
| 1 | resolve "n2" "two" | `… -` |
| 2 | resolve "n1" "one" | `one,two -` |
| 3 | handler `ids := [3, 4]` | `one,two -` |
| 4 | resolve "n3" "three" | `one,two -` |
| 5 | resolve "n4" "four" | `three,four -` |
| 6 | handler `read()` | `three,four -` |
| 7 | resolve "b" "B" | `three,four -` |
| 8 | resolve "a" "A" | `three,four A+B` |

## Variant: one is refused

| instant | action | frame |
| --- | --- | --- |
| 7 | resolve "b" "B" | `three,four -` |
| 8 | reject "a" "down" | `three,four no: down` |

## Rejected variants

The promises are written there: a list of them kept, or one dropped, is refused as any promise is.

```rx
-- reject: SCOPE
export default component App() {
  source got := "-"
  action read() { let asks = [fetch("a"), fetch("b")]; try { let [a, b] = await Promise.all(asks); got := `${a}${b}` } catch (e) { got := e.message } }
  <button onClick={() => { read() }}>{got}</button>
}
```

An uncaught refusal of one is the action's.

```rx
-- reject: R-f-6
export default component App() {
  source got := "-"
  action read() { let [a, b] = await Promise.all([fetch("a"), fetch("b")]); got := `${a}${b}` }
  <button onClick={() => { read() }}>{got}</button>
}
```
