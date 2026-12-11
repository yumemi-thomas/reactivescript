# S-surface-18 — a member chain goes on on the next line

Rules exercised: 07 §3. Credit: solidjs/reactivescript#98 (d103f958) took a line that begins with `.` as the chain's
next step; both parsers ended the declaration at the line break and refused the next line.

A line that begins with `.name` or `?.` continues the expression before it, as a formatter breaks a long chain, in
reactive and in imperative scope; comments and blank lines may stand between.

## Program

```rx
export default component App() {
  source xs := [3, 1, 2]
  source who := { name: "ada" }
  ys = xs
    .filter((x) => x > 1)
    // doubled
    .map((x) => x * 2)
  n = who
    ?.name
    .toUpperCase()
  <p onClick={() => {
    xs := xs
      .concat([4])
  }}>{ys.join(",")}:{n}:{xs
    .length}</p>
}
```

## Frames

| instant | action | frame |
| ------- | ------ | ----- |
| 0 | mount | `6,4:ADA:3` |
| 1 | handler `xs := [5]` | `10:ADA:1` |

## Rejected variants

A line that begins with a `.` and no name is not a step.

```rx
-- reject: PARSE
export default component App() {
  a = 1
  .5
  <p>{a}</p>
}
```
