# S-refresh-catch — `refresh` and `affects` reach an equation whose `await` has a `catch`

Rules exercised: AC-4, AC-5, R-f-4.

## Program

```rx
export default component App() {
  v = await fetch("q") catch (e) => "failed"
  action mark() {
    affects v
    let r = await fetch("save") catch (e) => ""
  }
  <div>
    <button onClick={() => { refresh v }}>again</button>
    {loading fallback { <p>loading</p> } { <i>{v}{pending? v ? "…" : ""}</i> }}
  </div>
}
```

A matching rejection is the equation's answer (R-f-4), so the equation is a memo read through a boundary that turns the
failure into `"failed"`. `refresh v` re-asks the memo, not the boundary, and `affects v` marks the memo pending.

## Frames

| instant | action | frame |
| ------- | ------ | ----- |
| 0 | mount | `againloading` |
| 1 | resolve "q" "one" | `againone` |
| 2 | handler `refresh v` | `againone` |
| 3 | resolve "q" "two" | `againtwo` |
| 4 | handler `refresh v` | `againtwo` |
| 5 | reject "q" "down" | `againfailed` |
| 6 | handler `mark()` | `againfailed…` |
| 7 | resolve "save" "ok" | `againfailed` |

Found by the 2026-12-13 audit: both emitters handed `refresh` the boundary's accessor, which Solid refuses
(`INVALID_REFRESH_TARGET`), and the uncaught error halted the app's reactivity; `affects v` marked the boundary,
so `pending? v` stayed false (instant 6 read `againfailed`). Both now pass the equation's memo to `catchMemo`, and the
runtime's `refresh` and `affects` use it.
