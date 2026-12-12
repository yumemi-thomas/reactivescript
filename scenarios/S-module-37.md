# S-module-37 — Reactive rows over generic and overloaded TypeScript exports

Rules MO-8m, MO-10a, TY-6f, R-io-4.

## Modules

```ts
-- module: ./lib.d.ts
export type Box<T> = { item: T }
export function box<T>(value: T): Box<T>
export function convert(value: number): string
export function convert(value: string, radix: number): number
export function read<T>(value: () => T, label: string): () => T
export function save(value: string): void
```

```rx
-- module: ./lib.d.rx
export type Box // TypeScript owns the type parameter
export pure fn box(...)
export pure fn convert(...)
export pure fn read(ref value, ...): ref unknown
export fn save(...)
```

## Program

```rx
import { Box, box, convert, read, save } from "./lib.js"
label: Box<string> = box(convert(1))
count: number = convert("12", 10)
current = read(count, "count")
action submit() { save(label.item) }
export default component App() { <p>{current.toFixed()}</p> }
```

## Rejected variants

```rx
-- reject: IO_IN_REACTIVE
import { save } from "./lib.js"
invalid = save("x")
```

```rx
-- types: TS2339
import { read, convert } from "./lib.js"
current = read(convert("12", 10), "count")
export default component App() { <p>{current.toUpperCase()}</p> }
```

```rx
-- types: TS2345
import { box, convert, save } from "./lib.js"
action submit() { save(box(convert("12", 10)).item) }
```
