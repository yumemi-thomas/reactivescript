# S-surface-23 — a choice goes on on lines that begin with `?` and `:`

Rules exercised: 07 §3. Credit: the seventh review's b02 (a kanban board whose `fn moved` was laid out by Prettier):
both parsers ended the declaration at the break and refused the line that begins with `?` (`PARSE: expected '}'
near '? cols'`), a layout TypeScript reads as one expression.

A line that begins with `?` (not `?.`, not `??`) continues the expression before it as a choice; the line with its `:`
may begin with it, as before. In a fn's body, an expression fn and an equation; a comment may stand between.

## Program

```rx
fn pick(a: number, b: number): number {
  s = a + b
  s > 0
    ? s
    : 0
}
fn size(a: number) => a > 1
  ? "big"
  : a > 0
    ? "small"
    : "none"
export default component App() {
  source n := 1
  k = n > 0
    // doubled
    ? n * 2
    : 0
  <p>{pick(n, 2)} {size(n)} {k}</p>
}
```

## Frames

| instant | action | frame |
| ------- | ------ | ----- |
| 0 | mount | `3 small 2` |
| 1 | handler `n := 2` | `4 big 4` |

## Rejected variants

A line that begins with `??` is not a choice, and stays the start of a declaration.

```rx
-- reject: PARSE
export default component App() {
  source n: number | null := null
  k = n
    ?? 0
  <p>{k}</p>
}
```
