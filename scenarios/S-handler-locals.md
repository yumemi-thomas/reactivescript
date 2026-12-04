# S-handler-locals — a handler's own locals, `switch` and `as`, as JavaScript writes them

Rules exercised: 02 W-1c, 07 §2, 07 §5 (2026-11-29).

## Program

```rx
export default component App() {
  source xs := [1, 2, 3]
  source total := 0
  source kind := "a"
  source last := "-"
  action pick(n: number) {
    switch (n % 3) {
      case 0: last := "zero"; break
      case 1: { last := "one"; break }
      default: last := "many"
    }
  }
  action sum() {
    let s = 0
    let n = 0
    for (const x of xs) {
      if (x > 1) { s := s + x }
      n := n + 1
    }
    total := s * 10 + n
  }
  action next(v: unknown) {
    switch (kind) {
      case "a":
      case "b":
        kind := "c"
        break
      case "c": {
        kind := (v as string)
        break
      }
      default:
        kind := "?"
    }
  }
  <p>{total} {kind} {last}</p>
}
```

A `let` of imperative scope that holds a primitive is written again with
`:=` by its own block's statements — a loop's body, an `if`'s arm (W-1c):
it is the handler's, no state, and nothing reads it but the handler. A
`switch` is JavaScript's, with no fall-through but between empty cases: it
is read as the `if … else if …` it is, `default` the `else`, and what it
compares is read once (`n % 3` is bound to a local first; a path is read as
it is, so TypeScript narrows it in each case). `as` is
TypeScript's, written in imperative code, and read by the projection alone.

## Frames

| instant | action | frame |
| ------- | ------ | ----- |
| 0 | mount | `0 a -` |
| 1 | handler `sum()` | `53 a -` |
| 2 | handler `next("z")` | `53 c -` |
| 3 | handler `next("z")` | `53 z -` |
| 4 | handler `next("z")` | `53 ? -` |
| 5 | handler `pick(4)` | `53 ? one` |
| 6 | handler `pick(9)` | `53 ? zero` |

## Rejected variants

```rx
-- reject: WRITE_TO_NON_SOURCE
export default component App() {
  source total := 0
  action f() {
    let n = 0
    [1, 2].forEach((x) => { n := n + x })
    total := n
  }
  <p>{total}</p>
}
```

A local is written by its own block's statements, not from a closure made
there, which may run after the block has ended.

```rx
-- reject: WRITE_TO_NON_SOURCE
export default component App() {
  source xs := [1]
  action f() {
    let ys = xs
    ys := [2]
    xs := ys
  }
  <p>{xs.length}</p>
}
```

A local written again holds a primitive, as its type or its first value
says: a list a local holds may be a source's own.

```rx
-- reject: WRITE_TO_NON_SOURCE
export default component App() {
  source total := 0
  action f() {
    let n = 0
    n := v => v + 1
    total := n
  }
  <p>{total}</p>
}
```

A local is written its new value; the updater form is a source's (W-6).

```rx
-- reject: PARSE
export default component App(props: { v: unknown }) {
  s = props.v as string
  <p>{s}</p>
}
```

In reactive scope a value has the type it was made with (07 §2).

```rx
-- reject: PARSE
export default component App() {
  source k := "a"
  <button onClick={() => { switch (k) { case "a": k := "b" case "b": k := "c" } }}>{k}</button>
}
```

A case that would run on into the next, as JavaScript's does, ends with
`break`.

```rx
-- reject: PARSE
export default component App() {
  source total := 0
  <button onClick={() => { let s = 0; for (let i = 0; i < 3; i = i + 1) { s := s + i }; total := s }}>{total}</button>
}
```

.rx has no C-style `for`: a count is a loop over its steps.

```rx
-- reject: PARSE
export default component App() {
  source v := 1
  <button onClick={() => { let latest = 3; v := latest + 1 }}>{v}</button>
}
```

A word that begins a form reads as its form wherever it is mentioned, even where the module binds it (09 MO-1d): `latest
+ 1` is `latest (+1)`, and the program computed 1 in silence (2026-11-30, the fourth review's N4-8). Where the module
binds the word, a use of its form is refused — called (`latest(1)`, as before) or not — and the message gives the
binding another spelling.

```rx
-- reject: PARSE
type Row = { id: number; tags: string[] }
fn pick(s: TemplateStringsArray, r: Row): Row { r }
export default component App() {
  source todos: Row[] := [{ id: 1, tags: ["a"] }]
  <button onClick={() => { pick`${todos[0]}`.tags.push("x") }}>{len(todos)}</button>
}
```

A template right after an expression on its line is JavaScript's tagged template, which `.rx` does not write (the
fourth review's N4-7): it was read as two statements, and `.tags` was read of the template's text.
