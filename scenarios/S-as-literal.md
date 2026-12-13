# S-as-literal — `as` on a list, a record or a literal written out

Rules exercised: 07 §2. `e as T` is TypeScript's, read by the type projection alone: the tree holds `e`. It is written in
imperative code, where a value comes from the outside (`(e.target as HTMLInputElement).value`); in reactive scope a
value has the type it was made with — and a list, a record or a literal written out is made right there, so `as`
after one says its type where it is written (`["todo", "done"] as Col[]`, `{ … } as const`) and changes nothing that
runs. Re-check 16's app c01 wrote `{for col in ["todo", "doing", "done"] as Col[] {` and met PARSE with no line to
paste. Any other value is still refused there (`n as string`, the variant).

## Program

```rx
type Col = "todo" | "done"
fn label(c: Col): string => c == "todo" ? "To do" : "Done"
export default component App() {
  source n := 1
  sizes = { small: 1, large: 2 } as const
  <p>{for col in ["todo", "done"] as Col[] { <b>{label(col)};</b> }}{sizes.large + n}</p>
}
```

## Frames

| instant | action | frame | effect |
| ------- | ------ | ----- | ------ |
| 0 | mount | `To do;Done;3` | — |
| 1 | handler `n := 2` | `To do;Done;4` | — |

## Rejected variants

```rx
-- reject: PARSE
export default component App() {
  source n := 1
  shown = n as string
  <p>{shown}</p>
}
```

A value the program did not write out there has the type it was made with: `as` after it is refused in reactive scope,
with where to give the type.

## Accepted variants

```rx
-- accept
type Col = "todo" | "done"
export default component App() {
  source col: Col := "todo"
  <button onClick={() => { col := ["todo", "done"][1] as Col }}>{col}</button>
}
```

In imperative code `as` follows any value, as before.
