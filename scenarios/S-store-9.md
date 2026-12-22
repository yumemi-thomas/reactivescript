# S-store-9 — A source whose value is a function

Rules exercised: 02 ST-1, W-6.

## Program

```rx
fn double(n: number): number => n * 2
fn triple(n: number): number => n * 3
export default component App() {
  source op := double
  action swap() { op := _ => triple }
  <p>{op(5)}</p>
}
```

A `:=` source holds the value it is given, a function as much as a number:
`op` is `double` until `swap` writes `triple`. A write of a function
applies it (W-6), so a function is written as the result of one,
`_ => triple`. Solid's `createSignal(f)` is a derived signal, computed by
`f`, so the source cannot hand its initial value to it as it stands: the
first runtime did, and called `double` with no argument (a component given
as a link's `_asChild` was called with no props, ports/).

## Frames

| instant | action           | frame |
| ------- | ---------------- | ----- |
| 0       | mount            | `10`  |
| 1       | handler `swap()` | `15`  |
