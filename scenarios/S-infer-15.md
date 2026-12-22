# S-infer-15 — an id read beside a functional write of its counter

Rules: AC-1h, AC-1, R-12, H-10, W-6.

## Program

```rx
export default component App() {
  source seq := 0
  source cards = await fetch("cards") -> ""
  action add(id: number) {
    guess cards := v => v + "/" + str(id)
    let r = await fetch("add" + str(id)) catch (e) => ""
    cards := v => v + "/" + str(id)
  }

  errored fallback(e) { <p>error</p> } {
    <button onClick={() => { let n = latest seq + 1; seq := v => v + 1; add(n) }}>{seq}:{cards}</button>
  }
}
```

The handler mints each card's id from a counter, beside the action that
adds the card. It joins `add`'s change (AC-1), so the write of `seq` waits
with it: the screen keeps `0` until the cards are answered. The functional
write counts right, held writes included (W-6). The id is another matter: it
is read by the handler, and a plain read sees the committed `seq` (H-10), so
a second click would mint `1` again. `latest seq` reads the value the held
write moves `seq` toward (R-12), and the second click mints `2`.

## Frames

| instant | action                    | frame        |
| ------- | ------------------------- | ------------ |
| 0       | mount                     | `0:`         |
| 1       | resolve "cards" "a"       | `0:a`        |
| 2       | handler `let n = latest seq + 1; seq := v => v + 1; add(n)` | `0:a/1`      |
| 3       | handler `let n = latest seq + 1; seq := v => v + 1; add(n)` | `0:a/1/2`    |
| 4       | resolve "add1" ""         | `0:a/1/2`    |
| 5       | resolve "add2" ""         | `2:a/1/2`    |

## Rejected variants

```rx
-- reject: LOST_UPDATE
export default component App() {
  source seq := 0
  source cards := ""
  action add(id: number) {
    let r = await fetch("add" + str(id)) catch (e) => ""
    cards := v => v + "/" + str(id)
  }
  <button onClick={() => { let n = seq + 1; seq := v => v + 1; add(n) }}>{seq}:{cards}</button>
}
```

Two quick clicks give two cards the id `1`.

```rx
-- reject: LOST_UPDATE
export default component App() {
  source seq := 0
  action add() {
    let n = seq
    seq := v => v + 1
    let r = await fetch("add" + str(n)) catch (e) => ""
  }
  <button onClick={add}>{seq}</button>
}
```

An action's own writes before its `await` are held the same way.

```rx
-- reject: LOST_UPDATE
component Row(props: { onAdd: (id: number) => void }) {
  source seq := 0
  <button onClick={() => { let n = seq + 1; seq := v => v + 1; props.onAdd(n) }}>{seq}</button>
}
export default component App() {
  source cards := ""
  action add(id: number) {
    let r = await fetch("add" + str(id)) catch (e) => ""
    cards := v => v + "/" + str(id)
  }
  <Row onAdd={add} /><p>{cards}</p>
}
```

`Row` cannot see what it calls: the action it is given may not await
(S-infer-9).

```rx
-- accept
export default component App() {
  source seq := 0
  source last := 0
  action add(id: number) {
    last := id
  }
  <button onClick={() => { let n = seq + 1; seq := v => v + 1; add(n) }}>{seq}:{last}</button>
}
```

Nothing holds `seq` here: the run commits as it returns, and the next click
reads what it wrote.

```rx
-- accept
export default component App() {
  source seq := 0
  source cards := ""
  action add(id: number) {
    let r = await fetch("add" + str(id)) catch (e) => ""
    cards := v => v + "/" + str(id)
  }
  <button onClick={() => { seq := v => v + 1; add(1) }}>{seq}:{cards}</button>
}
```

The functional write alone reads nothing.
