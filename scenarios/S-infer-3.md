# S-infer-3 — a guess over an action the handler launches

Rules: AC-1b, AC-1 (D-7 adoption), AC-3, H-11.

## Program

```rx
export default component App() {
  source liked = "no"
  action like() { try { let r = await fetch("like"); liked := r } catch (e) {} }

  <button onClick={() => { guess liked := "yes"; like() }}>{liked}</button>
}
```

The handler has no `await`: the save is a named action it launches. The
guess makes the handler an action (AC-1b), and the action it launches is
the same instant's change (D-7), so the guess lives until `like` ends.

## Frames

| instant | action                                         | frame |
| ------- | ---------------------------------------------- | ----- |
| 0       | mount                                          | `no`  |
| 1       | handler `guess liked := "yes"; like()`    | `yes` |
| 2       | resolve "like" "yes"                           | `yes` |

## Variant: the server declines

| instant | action                                         | frame |
| ------- | ---------------------------------------------- | ----- |
| 0       | mount                                          | `no`  |
| 1       | handler `guess liked := "yes"; like()`    | `yes` |
| 2       | reject "like" "offline"                        | `no`  |

## Rejected variants and accepted handlers

A guess infers an action even if nothing in its body keeps the change
open. This is legal. The handler may have forgotten to start the work.

```rx
-- accept
-- advice: GUESS_WITHOUT_WORK
export default component App() {
  source liked := false
  <button onClick={() => { guess liked := true }}>like</button>
}
```

A separate action can supply the hold. A scheduled reset by itself
does not supply it.

```rx
-- accept
-- advice: none
export default component App() {
  source liked := false
  action save() { try { await fetch("save"); liked := true } catch {} }
  <button onClick={() => { guess liked := true; save() }}>like</button>
}
```

```rx
-- accept
-- advice: GUESS_WITHOUT_WORK
export default component App() {
  source liked := false
  source input := ""
  <button onClick={() => { let v = input; onFlush(() => { input := "" }); guess liked := v == "yes" }}>like</button>
}
```

```rx
-- accept
-- advice: none
export default component App() {
  source liked := false
  <button onClick={() => { guess liked := true; try { await fetch("save"); liked := true } catch {} }}>like</button>
}
```
