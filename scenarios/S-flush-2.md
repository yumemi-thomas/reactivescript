# S-flush-2 — an action's failure, written once with `onFlush`

Rules exercised: EF-8, AC-1, AC-1c, AC-7, H-2. `save` clears the last message
and reports its own the same way: `onFlush(() => { error := … })`. `note` is
another action on the same page, which the server may never answer.

## Program

```rx
error Empty() => "empty"
export default component App() {
  source title := "a"
  source error := ""
  source count := 0
  source other := ""

  fn checked(t: string): string => t == "" ? throw Empty() : t
  action save(t: string) {
    onFlush(() => { error := "" })
    try {
      guess title := t
      let saved = await fetch("save" + checked(t))
      title := saved
    } catch (e) {
      onFlush(() => { error := e.message })
    }
  }
  action note() {
    try {
      let n = await fetch("note" + str(count))
      other := n
      count := count + 1
    } catch (e) {
      onFlush(() => { error := e.message })
    }
  }
  <p>{title}:{error}:{other}</p>
}
```

## Frames

A failure before the first `await` and one after it, while `note` is out.

| instant | action | frame |
| --- | --- | --- |
| 0 | mount | `a::` |
| 1 | handler `note()` | `a::` |
| 2 | handler `save("")` | `a::` |
| 3 | (flush) | `a:empty:` |
| 4 | handler `save("b")` | `b:empty:` |
| 5 | (flush) | `b::` |
| 6 | reject "saveb" "taken" | `a::` |
| 7 | (flush) | `a:taken:` |

Instants 2 and 3: `checked` fails before the `await`. The message is cleared
and written by two callbacks of one step, which run in the order they were
given (EF-8), so the message stays. Instants 4 and 5: the guess shows and the
old message goes, while the save is out. Instants 6 and 7: the guess reverts
with the action, and the message follows in the flush after it, in the same
task, before the browser paints. `note` never answers, and holds none of this.

With `error := e.message` alone in the `catch`, instant 3 is `a::`: that write
lands with the action's first instant, and the clear given before it runs
after it.
