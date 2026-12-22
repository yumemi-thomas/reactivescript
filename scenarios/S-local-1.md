# S-local-1 — a local that changes: branches, a loop, a wait and its failure

Rules 07 §5a, SC-2, SC-2d, AC-1, AC-1d. `x = e` gives a local of the same body its next value. What it holds is
JavaScript's; what it held past an `await` is the value it took (SC-2d).

## Program

```rx
export default component App() {
  source rows: { n: number }[] := [{ n: 1 }, { n: 5 }]
  source out := "-"
  action count() {
    let total = 0
    let big: number | null = null
    for (let r of rows) {
      const n = r.n * 2
      total = total + n
      if (n > 6) { big = n }
    }
    out := `${total} ${big == null ? "none" : big}`
  }
  action save() {
    let state = "sent"
    let first = rows[0]
    first = rows[1]
    let answer: string | null = null
    try { answer = await fetch("save") } catch (e) { state = `refused ${e.message}` }
    if (answer != null) { state = `kept ${answer}` }
    out := `${state} ${first.n}`
  }
  <p>{out} {rows.map(r => r.n).join("+")}</p>
}
```

## Frames

| instant | action | frame |
| --- | --- | --- |
| 0 | mount | `- 1+5` |
| 1 | handler `count()` | `12 10 1+5` |
| 2 | handler `rows[1].n := 2` | `12 10 1+2` |
| 3 | handler `count()` | `6 none 1+2` |
| 4 | handler `save()` | `6 none 1+2` |
| 5 | handler `rows[1].n := 9` | `6 none 1+9` |
| 6 | resolve "save" "yes" | `kept yes 2 1+9` |

`first` is a record of the source, taken before the wait: it is the row as it was then.

## Variant: the answer is refused

| instant | action | frame |
| --- | --- | --- |
| 5 | handler `rows[1].n := 9` | `6 none 1+9` |
| 6 | reject "save" "no" | `refused no 2 1+9` |

## Rejected variants

A `const`, a parameter, a prop, an import and a source are not reassigned; neither is a local of the function around.

```rx
-- reject: parse
export default component App() {
  source n := 0
  <button onClick={() => { const a = 1; a = 2; n := a }}>{n}</button>
}
```

```rx
-- reject: W-1
export default component App() {
  source n := 0
  <button onClick={() => { n = 1 }}>{n}</button>
}
```

```rx
-- reject: W-1
export default component App() {
  source m := 0
  <button onClick={() => { let t = 0; [1, 2].forEach(x => { t = t + x }); m := t }}>{m}</button>
}
```

A list given to a local is still the source's list.

```rx
-- reject: W-1a
export default component App() {
  source rows: number[] := []
  <button onClick={() => { let xs: number[] = []; if (rows.length > 0) { xs = rows }; xs.push(1); rows := xs }}>{rows.length}</button>
}
```

What a local was given before the wait is old after it.

```rx
-- reject: AC-1e
export default component App() {
  source n := 0
  action go() { let v = 0; v = n; try { await fetch("x") } catch (e) {}; n := v + 1 }
  <button onClick={() => { go() }}>{n}</button>
}
```

What a local is given may fail: it fails where it is given, so a `try` there catches it (R-f-6).

```rx
-- accept
export default component App() {
  source out := ""
  task = await fetch("task")
  action save() { let id = ""; try { id = task } catch (e) { id = e.message }; out := id }
  {errored fallback(e) { <p>{e.message}</p> } { <button onClick={() => { save() }}>{task}</button> }}
  <p>{out}</p>
}
```

```rx
-- reject: R-f-6
export default component App() {
  source out := ""
  task = await fetch("task")
  action save() { let id = ""; try { out := "" } catch (e) { out := e.message }; id = task; out := id }
  {errored fallback(e) { <p>{e.message}</p> } { <button onClick={() => { save() }}>{task}</button> }}
  <p>{out}</p>
}
```
