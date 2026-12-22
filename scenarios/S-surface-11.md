# S-surface-11 — Optional and rest arrow parameters

The callback takes an optional label and collects the remaining arguments.
The separator is one tab, so splitting the result recovers the original values.

## Program

```rx
export default component App() {
  join = (label?: string, ...parts: string[]) => (label ?? "none") + "\t" + parts.join("\t")
  source count := 0
  action read() {
    let measure = (prefix: string, ...values: string[]) => { count := values.length }
    measure("label", "a", "b")
  }
  <p>{join().split("\t")[0]} / {join("x", "a", "b").split("\t").length} / {typeof count} / {count}</p>
}
```

## Frames

| instant | action | frame |
| --- | --- | --- |
| 0 | mount | `none / 3 / number / 0` |
| 1 | handler `read()` | `none / 3 / number / 2` |

## Rejected variants

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
action save() { log(1) }
export default component App() {
  select = (label: string, ...callbacks: (() => void)[]) => callbacks[1]
  run = select("second", () => 1, save)
  <span>{run()}</span>
}
```

```rx
-- reject: PARSE
export default component App() {
  invalid = (first?: string, second: string) => second
  <p>bad</p>
}
```

```rx
-- reject: PARSE
export default component App() {
  invalid = (...items: string[], extra: string) => extra
  <p>bad</p>
}
```
