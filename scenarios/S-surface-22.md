# S-surface-22 — `.` reads a field as JavaScript does: of nothing, it fails

Rules exercised: 07 §3, 04 R-f. Found porting SolidStart's HackerNews to `.rx` (2026-11-29): a missing user came back
`null` where the types said a user, and the page showed `User : undefined` and `Karma: undefined` — every member read
was compiled as `?.` (and the interpreter answered `undefined` for a field of `null`), so the mistake looked like data.
The original fails there, into its error boundary. `.` is JavaScript's: a field of `null` or `undefined` fails, and
the nearest `errored` shows it; `?.`, written, answers `undefined`.

## Program

```rx
fn find(id: string): any => id == "" ? null : { id: id }
export default component App() {
  source id := "pg"
  user = find(id)
  <i>[{user?.id}]</i>
  errored fallback(e) { <p>missing</p> } {
    <p>{user.id}</p>
  }
}
```

## Frames

| instant | action | frame |
| ------- | ------ | ----- |
| 0 | mount | `[pg]pg` |
| 1 | handler `id := ""` | `[]missing` |
