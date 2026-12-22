# S-action-11 — an action launched while effects run holds what it writes, nothing else

Rules: AC-1, EF-3, EF-7, EF-8, DV-35. One action for each place that runs after a commit: an apply block, an
`onSettled` and an `onFlush` callback. (An apply block at mount is the same case; `runtime/test.mjs` has it, since a
server-rendered page asks again, after hydrating, for what such an effect starts.) None of them writes anything the page shows, so
`other` is nobody's but the handler's, and each of its writes shows at once while all four are still running.

## Program

```rx
export default component App() {
  source draft := "a"
  source other := 0
  action save(v: string) { try { await fetch(v) } catch {} }
  effect changes (draft) {
    let v = $0
    if (v == "ab") { save("apply") }
    if (v == "abc") { onSettled(() => { save("settled") }) }
    if (v == "abcd") { onFlush(() => { save("flush") }) }
  }
  <p>{draft} {other}</p>
}
```

## Frames

| instant | action                    | frame    |
| ------- | ------------------------- | -------- |
| 0       | mount                     | `a 0`    |
| 1       | handler `draft := "ab"`   | `ab 0`   |
| 2       | handler `other := 1`      | `ab 1`   |
| 3       | handler `draft := "abc"`  | `abc 1`  |
| 4       | handler `other := 2`      | `abc 2`  |
| 5       | handler `draft := "abcd"` | `abcd 2` |
| 6       | handler `other := 3`      | `abcd 3` |
| 7       | resolve "apply" 1         | `abcd 3` |

## Divergences (DV-35)

- solid "Frames" instant 2: `ab 0`
- solid "Frames" instant 3: `abc 0`
- solid "Frames" instant 4: `abc 0`
- solid "Frames" instant 5: `abcd 0`
- solid "Frames" instant 6: `abcd 0`
- solid "Frames" instant 7: `abcd 0`

The oracle is the program on plain Solid 2.0.5 (`solid`: recorded for it alone, not for the compiled runs): the action launched from the apply block holds every later write until
it ends, `other` included. The compiled program does not, since the runtime closes that transaction right after the
launch (05 DV-35); the interpreter and the compiled runs give the frames above.
