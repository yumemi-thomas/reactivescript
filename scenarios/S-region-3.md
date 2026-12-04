# S-region-3 — rows by identity; reorder moves, remove/add resets

Rules exercised: RG-2a, RG-2b, RG-2c, E-4.

## Program

```rx
export default component App() {
  source a := { id: "a" }
  source b := { id: "b" }
  source c := { id: "c" }
  source items := []

  <ul>
    {for item in items {
      source hits := 0
      <li>{item.id}:{hits}</li>
    }}
  </ul>
}
```

Row-local writes: `hits` is addressed through the row's region. For the
scenario, the action `handler` form `rows[i].hits := n` is not available in
phase 1; instead the row keeps `hits` at its initializer and identity is
observed through region creation (the `(new)` marker is not rendered). Row
state is exercised in S-region-5 once row-addressed writes exist.

## Frames

| instant | action                               | frame           |
| ------- | ------------------------------------ | --------------- |
| 0       | mount                                | ``              |
| 1       | handler `items := [a, b, c]`         | `a:0b:0c:0`     |
| 2       | handler `items := [c, a, b]`         | `c:0a:0b:0`     |
| 3       | handler `items := [c, b]`            | `c:0b:0`        |
| 4       | handler `items := [c, b, a]`         | `c:0b:0a:0`     |
| 5       | handler `items := [a, a]`            | `a:0a:0`        |
| 6       | handler `a.id := "A"`                | `a:0a:0`        |

Instant 6 (revised 2026-12-04, round H, re-check 18's F1): `items := [a, a]`
keeps `a`'s value in `items`, and a write of `a` along a path is a write of
`a` alone (02 W-1a, 06 ST-2a): `a` takes a new record in its place and
`items` keeps the one it was given, so the rows still show `a`. It showed
`A:0A:0` before — the path write changed the record both sources held — and
that sharing is what made a restored list's next path write change the
copy it was restored from (r18 h18). Each row is still bound to its object
(RG-2b) and keeps its region.

## Divergences (DV-34)

- solid "Frames" instant 6: `A:0A:0`

The hand-written Solid program keeps one object per record and writes `a.id` where it is, so both rows read the changed
record (DV-34). The language's path write leaves what another place holds as it was (ref/compile/leaves.ts, `pathWrite`).
