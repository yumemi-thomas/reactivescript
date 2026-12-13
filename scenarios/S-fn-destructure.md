# S-fn-destructure — a fn's parameter destructured, as a component's props are

Rules: RG-4b, E-1, 07 §2. A TypeScript habit (rx-remaining's B2-1, 2026-12-02): `fn len({ x, y }: P)` was a bare
`PARSE param`. A fn's parameter written as a pattern is read as `component C({ a, b })` reads its props: the parameter is
bound to a name of its own, and each name of the pattern is an equation of the fn's body over it — so a default, a
rename, an array pattern and a rest mean what they mean in a component, and an expression body is a block body with
those equations first.

## Program

```rx
type P = { x: number; y: number }
fn sum({ x, y }: P): number => x + y
fn scaled({ x: a, y = 1 }: { x: number; y?: number }, [k, ...more]: number[]): number {
  s = a + y
  s * k + more.length
}
export default component App() {
  source p: P := { x: 3, y: 4 }
  <p>{sum(p)} {scaled({ x: p.x }, [10, 0, 0])}</p>
}
```

## Frames

| instant | action          | frame   |
| ------- | --------------- | ------- |
| 0       | mount           | `7 42`  |
| 1       | handler `p := { x: 6, y: 8 }` | `14 72` |

Instant 1: `sum` reads the record it is given, and `scaled`'s `y` takes its default where the field is absent.

## Rejected variants

```rx
-- reject: PARSE
fn f(ref { a }: { a: number }): number => a
export default component App() {
  <p>{f({ a: 1 })}</p>
}
```

A `ref` parameter is an accessor, read by its name: a pattern there would read it once.
