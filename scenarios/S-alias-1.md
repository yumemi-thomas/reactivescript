# S-alias-1 — a source's list or record kept in another source is its value, not the list

Rules exercised: W-1a, ST-2a. A write is the only change of a value (W-1a): a list kept in a history is the list as it
was when it was kept, and a later write of the list — whole, functional or at a path — leaves the history as it was.
Re-check 15 (F-C) found the compiled code kept Solid's store of the list itself in the history, so the next write of
the list changed every entry, and an undo put back nothing (the guide's undo, in both builds). Present since the first
compiled form (bisected to c85e3c6f, 2026-10-27). A source is one store for its life, and a root write changes that
store in place; now a store whose root is held elsewhere — in what another source is written, in a local (instant 3,
the rollback of instant 9), in an action's argument — moves to a fresh store before its next root write, so what held
the old root keeps it. A path write changes no object another place holds either (revised 2026-12-04, round H,
re-check 18's F1: it did, and the history that keeps `pos` saw `pos.x := …` at instant 7, `1` and then `1,1`, with
ALIASED_STATE advising a copy): `pos` takes a new record in its place, and the history keeps the one it was given. Instant 10 is DV-33: Solid's root write handed another store took that store's object as it was made.

## Program

```rx
type P = { x: number }
export default component App() {
  source items: number[] := [1]
  source past: number[][] := []
  source pos: P := { x: 0 }
  source trail: P[] := []
  <p>{items.join(",")} ; {past.map(p => p.join(",")).join(" / ")} ; {pos.x} ; {trail.map(p => str(p.x)).join(",")}</p>
}
```

## Frames

| instant | action | frame | effect |
| ------- | ------ | ----- | ------ |
| 0 | mount | `1 ; ; 0 ;` | — |
| 1 | handler `past := p => [...p, items]; items := [...items, 2]` | `1,2 ; 1 ; 0 ;` | — |
| 2 | handler `past := [...past, items]; items := [...items, 3]` | `1,2,3 ; 1 / 1,2 ; 0 ;` | — |
| 3 | handler `let prev = items; items := [...items, 4]; past := [...past, prev]` | `1,2,3,4 ; 1 / 1,2 / 1,2,3 ; 0 ;` | — |
| 4 | handler `let prev = past[past.length - 1]; past := p => p.slice(0, -1); items := prev` | `1,2,3 ; 1 / 1,2 ; 0 ;` | — |
| 5 | handler `items[0] := 9` | `9,2,3 ; 1 / 1,2 ; 0 ;` | — |
| 6 | handler `items := past[0]; items[0] := 7` | `7 ; 1 / 1,2 ; 0 ;` | — |
| 7 | handler `trail := t => [...t, pos]; pos.x := pos.x + 1` | `7 ; 1 / 1,2 ; 1 ; 0` | — |
| 8 | handler `trail := t => [...t, pos]; pos := { x: 5 }` | `7 ; 1 / 1,2 ; 5 ; 0,1` | — |
| 9 | handler `let before = items; items := [...items, 8]; items := before` | `7 ; 1 / 1,2 ; 5 ; 0,1` | — |
| 10 | handler `items := past[1]` | `1,2 ; 1 / 1,2 ; 5 ; 0,1` | — |

## Divergences (DV-34)

- solid "Frames" instant 1: `1,2 ; 1,2 ; 0 ;`
- solid "Frames" instant 2: `1,2,3 ; 1,2,3 / 1,2,3 ; 0 ;`
- solid "Frames" instant 3: `1,2,3,4 ; 1,2,3,4 / 1,2,3,4 / 1,2,3,4 ; 0 ;`
- solid "Frames" instant 4: `1,2,3,4 ; 1,2,3,4 / 1,2,3,4 ; 0 ;`
- solid "Frames" instant 5: `9,2,3,4 ; 9,2,3,4 / 9,2,3,4 ; 0 ;`
- solid "Frames" instant 6: `7,2,3,4 ; 7,2,3,4 / 7,2,3,4 ; 0 ;`
- solid "Frames" instant 7: `7,2,3,4 ; 7,2,3,4 / 7,2,3,4 ; 1 ; 1`
- solid "Frames" instant 8: `7,2,3,4 ; 7,2,3,4 / 7,2,3,4 ; 5 ; 5,5`
- solid "Frames" instant 9: `7,2,3,4,8 ; 7,2,3,4,8 / 7,2,3,4,8 ; 5 ; 5,5`
- solid "Frames" instant 10: `7,2,3,4,8 ; 7,2,3,4,8 / 7,2,3,4,8 ; 5 ; 5,5`

The hand-written Solid program keeps one store per source for its life and writes a root write into it: what a
history kept is that store, and changes with it (DV-34). Not a Solid bug: a store is one object by design. The language's
runtime moves a source whose root is held before its next root write (ref/compile/leaves.ts, `held`).
