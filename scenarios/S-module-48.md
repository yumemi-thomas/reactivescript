# S-module-48 — invoke an optional callback without weakening its contract

Rules E-3, MO-3a, TY-1, RG-4d. An absent function skips its arguments.
Member calls keep the receiver. Checks for action and argument types apply
even when its invocation is optional.

## Modules

```rx
-- module: ./row.rx
export component Row(p: { text: string; format?: (s: string) => string; fallback?: () => string; spare?: <T>(v: T) => T }) {
  { format } = p
  // repeat(-1) would throw if evaluated. An absent spare must skip it.
  rendered = format?.(p.text) ?? p.fallback?.() ?? p.spare?.<string>(p.text.repeat(-1)) ?? p.text["slice"]?.(1)
  <span>{rendered}</span>
}
```

## Program

```rx
import { Row } from "./row"
source word := "map"
fn append(s: string) => s + "!"
export default component App() {
  <Row text={word} format={append} />
  <Row text={word} fallback={() => "-"} />
  <Row text={word} />
}
```

## Frames

| instant | action | frame |
| --- | --- | --- |
| 0 | mount | `map!-ap` |
| 1 | handler `word := "leaf"` | `leaf!-eaf` |

## Rejected variants

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
source count := 0
action run() { count := count + 1 }
export default component App() {
  value = run?.()
  <i>{value}</i>
}
```

```rx
-- types: TS2345
export default component App(p: { format?: (n: number) => string }) {
  <span>{p.format?.("wrong")}</span>
}
```
