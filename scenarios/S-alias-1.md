# S-alias-1 — a source's list or record kept in another source is kept by a copy

Rules exercised: W-1a, ST-2, ST-2d. A source's list or record is one object for its life, and every write changes it
in place (ST-2, as a Solid store): a list kept in another source as it is would be the same object under two names, and
the next write of either would change both. Re-check 15 (F-C) found the guide's undo doing that (a history that kept
`items` itself showed every entry as the list is now). The language refuses such a keep where a write would show it
(ALIASED_STATE, ST-2d, the rejected variants below) and prints the same write with a copy; the frames below are the
program written with the copies it prints. A list restored from a history (instant 6: `items := past[0]`) is a root
write, which copies the root (ST-2) — the history's list keeps its items. Instant 10 reads DV-33's case: a root write
handed another source's list takes what that list holds now.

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
| 1 | handler `past := p => [...p, [...items]]; items := [...items, 2]` | `1,2 ; 1 ; 0 ;` | — |
| 2 | handler `past := [...past, [...items]]; items := [...items, 3]` | `1,2,3 ; 1 / 1,2 ; 0 ;` | — |
| 3 | handler `let prev = [...items]; items := [...items, 4]; past := [...past, prev]` | `1,2,3,4 ; 1 / 1,2 / 1,2,3 ; 0 ;` | — |
| 4 | handler `let prev = past[past.length - 1]; past := p => p.slice(0, -1); items := prev` | `1,2,3 ; 1 / 1,2 ; 0 ;` | — |
| 5 | handler `items[0] := 9` | `9,2,3 ; 1 / 1,2 ; 0 ;` | — |
| 6 | handler `items := past[0]; items[0] := 7` | `7 ; 1 / 1,2 ; 0 ;` | — |
| 7 | handler `trail := t => [...t, { ...pos }]; pos.x := pos.x + 1` | `7 ; 1 / 1,2 ; 1 ; 0` | — |
| 8 | handler `trail := t => [...t, { ...pos }]; pos := { x: 5 }` | `7 ; 1 / 1,2 ; 5 ; 0,1` | — |
| 9 | handler `let before = [...items]; items := [...items, 8]; items := before` | `7 ; 1 / 1,2 ; 5 ; 0,1` | — |
| 10 | handler `items := past[1]` | `1,2 ; 1 / 1,2 ; 5 ; 0,1` | — |

## Rejected variants

```rx
-- reject: ALIASED_STATE
export default component App() {
  source items: number[] := [1]
  source past: number[][] := []
  action save() {
    past := p => [...p, items]
    items := [...items, 2]
  }
  <button onClick={save}>save</button>
  <p>{items.join(",")} ; {past.length}</p>
}
```

`past := p => [...p, items]` keeps `items` itself, and `items := [...items, 2]` changes that list in place: the history
would show the list as it is now. The message prints `p => [...p, [...items]]`.

```rx
-- reject: ALIASED_STATE
type P = { x: number }
export default component App() {
  source pos: P := { x: 0 }
  source trail: P[] := []
  action step() {
    trail := t => [...t, pos]
    pos.x := pos.x + 1
  }
  <button onClick={step}>step</button>
  <p>{trail.length}</p>
}
```

```rx
-- reject: ALIASED_STATE
export default component App() {
  source items: number[] := [1]
  action tryOut() {
    let before = items
    items := [...items, 8]
    items := before
  }
  <button onClick={tryOut}>try</button>
  <p>{items.join(",")}</p>
}
```

`before` names `items` itself, so after `items := [...items, 8]` it is the new list: the message prints
`let before = [...items]`.
