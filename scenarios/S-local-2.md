# S-local-2 — a block that computes a value: a fn's body, a closure in it, a regular expression, a module's `const`

Rules 07 §3, §5b, E-1. `const`, `if (…) { return … }` and `return` in a fn, or in a closure a computation runs, are that
value: nothing is run.

## Program

```rx
const WORD = /^[a-z]+$/
const STEPS = [1, 2, 3]
fn label(text: string): string {
  if (text == "") { return "empty" }
  const kind = WORD.test(text) ? "word" : "other"
  return `${kind}:${text}`
}
fn tally(xs: number[]): number =>
  xs.reduce((sum: number, x) => { const n = x > 2 ? x * 10 : x; return sum + n }, 0)
export default component App() {
  source text := ""
  source list := STEPS
  tag = label(text)
  <p>{tag} {tally(list)}</p>
}
```

## Frames

| instant | action | frame |
| --- | --- | --- |
| 0 | mount | `empty 33` |
| 1 | handler `text := "ab"` | `word:ab 33` |
| 2 | handler `text := "a1"` | `other:a1 33` |
| 3 | handler `list := [3, 3]` | `other:a1 60` |

## Rejected variants

A block that writes is no value, and neither is one with a way out that answers nothing.

```rx
-- reject: parse
export default component App() {
  source n := 0
  fn bump(): number { if (n > 1) { return 1 }
    n := 2
    return 2 }
  <p>{bump()}</p>
}
```

```rx
-- reject: parse
fn f(n: number): number { if (n > 1) { return 1 } }
export default component App() { <p>{f(1)}</p> }
```

A pattern with `g` or `y` remembers where it stopped, so `test` answers differently for the same text.

```rx
-- reject: parse
const WORD = /\w+/g
export default component App() {
  source t := ""
  <p>{WORD.test(t) ? "ok" : "bad"}</p>
}
```
