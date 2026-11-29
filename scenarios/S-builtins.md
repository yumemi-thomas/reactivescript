# S-builtins — JavaScript's built-ins, pure where they compute and io where they read the world

Rules exercised: 10 SV-7a (revised 2026-11-29), IO-2, R-io-2, R-io-3.

## Program

```rx
fn label(n: number): string => `${Math.round(n * 10) / 10}`
export default component App() {
  source raw := "41.26"
  source stamped := "no"
  n = Number(raw)
  shown = label(Math.max(n, parseFloat("0.5")))
  keys = Object.keys({ a: 1, b: 2 }).join("")
  json = JSON.stringify({ n: Math.floor(n) })
  ok = Array.isArray([n]) && !isNaN(n) && Number.isFinite(n)
  year = new Date(Date.UTC(2026, 0, 1)).getUTCFullYear()
  <p>{shown} {keys} {json} {str(ok)} {str(year)} {String(parseInt("7", 10))} {stamped}</p>
  <button onClick={() => { console.log("stamp"); stamped := Date.now() > 0 && Math.random() < 1 && new Date() !== null ? "yes" : "no" }}>stamp</button>
}
```

`Math`, `Number`, `String`, `JSON`, `Array.isArray`, `Object.keys`,
`parseInt`, `parseFloat`, `isNaN` and `new Date(…)` given a moment compute:
they are pure, in a view, an equation and a fn alike. `Date.now()`,
`new Date()`, `Math.random()` and `console` read the clock, chance or the
console: they are io, called from a handler.

## Frames

| instant | action | frame |
| ------- | ------ | ----- |
| 0 | mount | `41.3 ab {"n":41} true 2026 7 nostamp` |
| 1 | handler `stamped := Date.now() > 0 && Math.random() < 1 && new Date() !== null ? "yes" : "no"` | `41.3 ab {"n":41} true 2026 7 yesstamp` |

## Rejected variants

```rx
-- reject: IO_IN_REACTIVE
export default component App() {
  at = Date.now()
  <p>{at}</p>
}
```

The clock read while the view computes would differ between the server and
the client and from one computation to the next: it is read in a handler,
and kept in a source.

```rx
-- reject: IO_IN_REACTIVE
export default component App() {
  pick = Math.random() < 0.5 ? "a" : "b"
  <p>{pick}</p>
}
```

```rx
-- reject: IO_IN_REACTIVE
export default component App() {
  <p>{str(new Date())}</p>
}
```

`new Date()` with no moment given is the clock; with one it is pure.

```rx
-- reject: IO_IN_FN
fn stamp(x: number): number => x + Date.now()
export default component App() {
  <p>{stamp(1)}</p>
}
```

```rx
-- reject: UNBOUND
export default component App() {
  merged = Object.assign({ a: 1 }, { b: 2 })
  <p>{merged.b}</p>
}
```

What changes the object it is given is not bound: `.rx` writes only with
`:=` (02 W-1a).

```rx
-- reject: UNBOUND
export default component App() {
  m = Math
  <p>{m.PI}</p>
}
```

A namespace is read through its members.

```rx
-- reject: UNBOUND
export default component App() {
  s = new Set([1, 2])
  <p>{s.size}</p>
}
```

`new` makes `Date` alone; another class is made in a `.js` module.

```rx
-- reject: UNBOUND
export default component App() {
  <button onClick={() => { setTimeout(() => {}, 10) }}>wait</button>
}
```

What waits or schedules is not a built-in of `.rx`: a `.js` module's, imported.
