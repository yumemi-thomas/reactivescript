# S-action-29 — `refresh` of a function that asks: every answer that called it

Rules: AC-4, E-5a, MO-3.

A save in one file, and answers in others. `refresh person` asks again each
live answer whose last run called `person`, wherever it is: the module that
saves does not name them, and they do not name it.

## Modules

```rx
-- module: ./api.rx
export fn person(id: string) => fetch(`p/${id}`)
export fn count() => fetch("n")
```

```rx
-- module: ./card.rx
import { person } from "./api.rx"
fn named(id: string) => person(id)
export component Card(props: { id: string }) {
  p = await named(props.id)
  <i>{errored fallback(e) { <b/> } { {loading fallback { <u>…</u> } { {p} }} }}</i>
}
export component Given(props: { ask: (id: string) => Promise<string>; id: string }) {
  p = await props.ask(props.id)
  <b>{errored fallback(e) { <b/> } { {loading fallback { <u>…</u> } { {p} }} }}</b>
}
```

```rx
-- module: ./save.rx
import { person } from "./api.rx"
export action rename(id: string) {
  await fetch(`save/${id}`) catch (e) => ""
  refresh person
}
```

## Program

```rx
import { person, count } from "./api.rx"
import { Card, Given } from "./card.rx"
import { rename } from "./save.rx"
export default component App() {
  source id := "a"
  n = await count()
  <div>{errored fallback(e) { <b/> } { {loading fallback { <u>…</u> } { {n} }}{" "}<Card id={id} />{" "}<Given ask={person} id="b" /> }}</div>
}
```

## Frames

| instant | action | frame |
| ------- | ------ | ----- |
| 0 | mount | `… … …` |
| 1 | resolve "n" "2" | `2 … …` |
| 2 | resolve "p/a" "Ann" | `2 Ann …` |
| 3 | resolve "p/b" "Bo" | `2 Ann Bo` |
| 4 | handler `rename("a")` | `2 Ann Bo` |
| 5 | resolve "save/a" "ok" | `2 Ann Bo` |
| 6 | resolve "p/a" "Anna" | `2 Ann Bo` |
| 7 | resolve "p/b" "Bob" | `2 Anna Bob` |
| 8 | handler `id := "c"` | `2 Anna Bob` |
| 9 | resolve "p/c" "Cy" | `2 Cy Bob` |

Instant 5: both answers that called `person` are asked again, quietly (the
old ones stay), and `n` is not. They land together, in the change that
asked (AC-4). `Card` calls it through a function of its own, `Given`
through a prop.

## Accepted variants and advice

```rx
-- accept
-- advice: none
-- the function written here, one that awaits, and a server function
export default component App() {
  source id := "a"
  fn load(k: string) => fetch(`p/${k}`)
  p = await load(id)
  action rename() { await fetch("save") catch (e) => ""
    refresh load }
  <div>{errored fallback(e) { <b/> } { {loading fallback { <u>…</u> } { {p} }} }}<button onClick={rename}>rename</button></div>
}
```

## Rejected variants

```rx
-- reject: INVALID_REFRESH_TARGET
-- it answers at once: no question waits for it
fn double(n: number) => n * 2
export default component App() {
  source n := 1
  d = double(n)
  action again() { refresh double }
  <button onClick={again}>{d}</button>
}
```

```rx
-- reject: INVALID_REFRESH_TARGET
-- an action is a command, and asks no question
export default component App() {
  source n := 1
  action save() { await fetch("save") catch (e) => ""; n := n + 1 }
  action again() { refresh save }
  <button onClick={again}>{n}</button>
}
```
