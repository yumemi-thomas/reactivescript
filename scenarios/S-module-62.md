# S-module-62 — overloads of a factory with `ref` parameters

Rules OV-1 (07 §2), MO-6c, E-9. An overload states types only. It takes `ref`
and rest where the implementation does, and the contract words are the
implementation's alone, so the one calling convention and the one set of
reactive requirements are the implementation's. TypeScript checks each
overload against the implementation (TS2394) and selects one at each call.
Found porting `useQuery`'s `DefinedInitialDataOptions` overload
(ports/tanstack-solid-query, G12).

## Modules

```rx
-- module: ./pick.rx
export type Def = { v: number; def: number }
export type Opt = { v: number; def: number | undefined }
export fn pick(ref o: { n: number; d: number }): Def
export fn pick(ref o: { n: number; d?: number }): Opt
export fn pick(ref o: { n: number; d?: number }): Opt {
  v = o.n * 10
  { v, def: o.d }
}
```

## Program

```rx
import { pick } from "./pick"
export default component App() {
  source n := 1
  p = pick({ n, d: 2 })
  q = pick({ n })
  action bump() { n := n + 1 }
  <p>{p.v}/{p.def + 1}/{q.v}</p>
}
```

## Frames

| instant | action | frame |
| --- | --- | --- |
| 0 | mount | `10/3/10` |
| 1 | handler `bump()` | `20/3/20` |

## Rejected variants

```rx
-- reject: PARSE
fn pick(o: { n: number }): number
fn pick(ref o: { n: number }): number {
  v = o.n
  v
}
export default component App() { <p>{pick({ n: 1 })}</p> }
```

```rx
-- reject: PARSE
fn run(ref o: { f: handler () => void }): number
fn run(ref o: { f: handler () => void }): number {
  v = 1
  v
}
export default component App() { <p>{run({ f: () => {} })}</p> }
```

An implementation's rest gathers values, so an overload may take those
positions as value parameters (solid-primitives' `update(object, keys,
setter)` over `update(object, ...args)`); a `ref` there would suggest an
accessor the call never passes:

```rx
-- accept
fn total(a: number, b: number): number
fn total(...xs: number[]): number => xs.reduce((s, x) => s + x, 0)
export default component App() { <p>{total(1, 2)}</p> }
```

```rx
-- reject: PARSE
fn total(ref a: number): number
fn total(...xs: number[]): number => xs.length
export default component App() { <p>{total(1)}</p> }
```

```rx
-- types: TS2394
fn pick(ref o: { n: string }): string
fn pick(ref o: { n: number }): number {
  v = o.n
  v
}
export default component App() {
  p = pick({ n: 1 })
  <p>{p}</p>
}
```

```rx
-- types: TS2769
import { pick } from "./pick"
export default component App() {
  p = pick({ n: "a" })
  <p>{p.v}</p>
}
```

```rx
-- types: TS18048
import { pick } from "./pick"
export default component App() {
  q = pick({ n: 1 })
  <p>{q.def + 1}</p>
}
```
