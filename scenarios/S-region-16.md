# S-region-16 — the rest of `props` is a live view, as stable as `props`

Rules exercised: RG-4b, RG-4a.

## Program

```rx
component Child(props: { a: number; b: number }) {
  <p>{props.a} {props.b}</p>
}
component Mid(props: { a: number; b: number; c: number }) {
  { c, ...rest } = props
  <Child {...rest} /> <i> / {rest.b + c}</i>
}
export default component App() {
  source n := 1
  action bump() { n := n + 1 }
  <Mid a={n} b={n * 10} c={0} />
}
```

`rest` is `props` without `c`: Solid's `omit` view of it. It is bound once,
as `props` is, and every read through it (a spread, a field) reads the prop
where it is read, so the application keeps updating. The compilers bind it
as a value rather than an equation's accessor: a JS component it is spread
into receives `props` as they are. Before, the spread went through a
derived value of the caller's (`merge(() => rest())`), and a JS host that
reads a prop once in its body, as TanStack Router's `RouterContextProvider`
reads `router`, logged Solid's `STRICT_READ_UNTRACKED` for a read that Solid
itself does not flag (ports/tanstack-solid-router; runtime/test.mjs checks
the warning).

## Frames

| instant | action           | frame          |
| ------- | ---------------- | -------------- |
| 0       | mount            | `1 10/ 10`     |
| 1       | handler `bump()` | `2 20/ 20`     |
