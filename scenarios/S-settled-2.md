# S-settled-2 — an `onSettled` callback's value is ignored; only a cleanup is refused

Rules exercised: EF-7, EF-5, AC-1; Solid `onSettled` (unowned form).

## Program

```rx
export default component App() {
  source n := 0
  action ping() { log("ping", n) }
  <p>{n}</p>
}
```

An expression-bodied callback answers its expression: an action's promise,
a number. Solid's unowned `onSettled` takes any value but `undefined` for a
cleanup it has no owner to attach to, and throws `SETTLED_CLEANUP_UNOWNED`
in development (production drops it). EF-7's callback is a run whose value
is ignored, so the runtime hands Solid only a function: the written cleanup
shapes are refused by the checker, and a function a call answers is still
Solid's report. Before this, instant 1 threw in development and the later
instants never ran.

## Frames

| instant | action                                                   | frame | effect      |
| ------- | -------------------------------------------------------- | ----- | ----------- |
| 0       | mount                                                    | `0`   |                 |
| 1       | handler `n := 1; onSettled(() => ping())`                | `1`   | `log(ping, 1)`  |
| 2       | handler `n := 2; onSettled(() => n * 2)`                 | `2`   |                 |
| 3       | handler `n := 3; onSettled(() => log("after", n))`       | `3`   | `log(after, 3)` |
| 4       | handler `n := 4`                                         | `4`   |                 |

## Rejected variants

```rx
-- reject: SETTLED_CLEANUP_UNOWNED
export default component App() {
  source n := 0
  <button onClick={() => { onSettled(() => () => log(n)) }}>x</button>
}
```

A closure as the callback's value is a cleanup with no owner (EF-7).
