# S-core-2 — Numeric calculations in a shared helper

A helper uses the same built-ins as its caller. A binding can take
the name of a built-in or of a boundary clause (E-9, SV-7a).

## Modules

```rx
-- module: ./prices.rx
export fn largest(prices: string[]): string =>
  String(Math.max(-Infinity, ...prices.map(Number).filter(Number.isInteger)))
```

## Program

```rx
import { largest } from "./prices.rx"

export default component App() {
  source prices := ["-8", "-3", "-9"]
  source on := true
  fallback = "empty"
  active = on && Boolean(prices.length)
  top = active
    ? largest(prices)
    : fallback
  <button onClick={() => { on := on => !on }}>{top}</button>
}
```

## Frames

| instant | action | frame |
| --- | --- | --- |
| 0 | mount | `-3` |
| 1 | handler `on := on => !on` | `empty` |
| 2 | handler `prices := ["4", "12"]; on := true` | `12` |
| 3 | handler `prices := []` | `empty` |
| 4 | handler `prices := ["2", "3.1", "oops", "Infinity"]` | `2` |

## Rejected variants

```rx
-- reject: UNBOUND
export x = Math.random()
```

```rx
-- reject: INVALID_ARGUMENT_SPREAD
export x = Math.floor(...[1])
```

```rx
-- types: TS2345
export x = Math.min(...["42"])
```

```rx
-- types: TS2345
export x = String({ label: "hello" })
```
