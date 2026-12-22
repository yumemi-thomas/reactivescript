# S-action-reconcile — Remove only the submitted editions of two slots

Rules: SC-2d, ST-1, R-8, W-6, AC-1.

## Program

```rx
type Slot = { text: string; revision: number }
fn edit(slot: Slot, text: string): Slot => ({ text, revision: slot.revision + 1 })
fn clear(slot: Slot, sent: number): Slot =>
  slot.revision === sent && slot.text !== "-" ? edit(slot, "-") : slot

export default component App() {
  source a: Slot := { text: "K/4", revision: 1 }
  source b: Slot := { text: "-", revision: 0 }
  source status := "idle"
  busy = pending? status
  action stageA(text: string) { a := x => edit(x, text) }
  action stageB(text: string) { b := x => edit(x, text) }
  action send(left: Slot, right: Slot) {
    affects status
    try {
      await fetch(left.text + "," + right.text)
      a := current => clear(current, left.revision)
      b := current => clear(current, right.revision)
      status := "sent"
    } catch {
      status := "failed"
    }
  }
  <button id="ship" disabled={busy || (a.text === "-" && b.text === "-")} onClick={() => { send(a, b) }}>Ship</button>
  <button id="again" onClick={() => { stageA("K/4") }}>Stage</button>
  <button id="drop" onClick={() => { stageA("-") }}>Drop</button>
  <button id="other" onClick={() => { stageB("W/1") }}>Other</button>
  <p>{a.text} {b.text} {busy ? "sending" : status}</p>
}
```

## Frames

| instant | action | frame |
| --- | --- | --- |
| 0 | mount | `ShipStageDropOtherK/4 - idle` |
| 1 | handler `send(a, b)` | `ShipStageDropOtherK/4 - sending` |
| 2 | handler `stageB("W/1")` | `ShipStageDropOtherK/4 W/1 sending` |
| 3 | resolve "K/4,-" "ok" | `ShipStageDropOther- W/1 sent` |
| 4 | handler `send(a, b)` | `ShipStageDropOther- W/1 sending` |
| 5 | resolve "-,W/1" "ok" | `ShipStageDropOther- - sent` |

## Variant: same text, new revision

| instant | action | frame |
| --- | --- | --- |
| 0 | mount | `ShipStageDropOtherK/4 - idle` |
| 1 | handler `stageB("W/1")` | `ShipStageDropOtherK/4 W/1 idle` |
| 2 | handler `send(a, b)` | `ShipStageDropOtherK/4 W/1 sending` |
| 3 | handler `stageA("K/4")` | `ShipStageDropOtherK/4 W/1 sending` |
| 4 | resolve "K/4,W/1" "ok" | `ShipStageDropOtherK/4 - sent` |
| 5 | handler `send(a, b)` | `ShipStageDropOtherK/4 - sending` |
| 6 | handler `stageA("-")` | `ShipStageDropOther- - sending` |
| 7 | handler `stageA("K/4")` | `ShipStageDropOtherK/4 - sending` |
| 8 | resolve "K/4,-" "ok" | `ShipStageDropOtherK/4 - sent` |

## Variant: failure keeps even an unedited slot

| instant | action | frame |
| --- | --- | --- |
| 0 | mount | `ShipStageDropOtherK/4 - idle` |
| 1 | handler `send(a, b)` | `ShipStageDropOtherK/4 - sending` |
| 2 | handler `stageB("W/1")` | `ShipStageDropOtherK/4 W/1 sending` |
| 3 | reject "K/4,-" "offline" | `ShipStageDropOtherK/4 W/1 failed` |
| 4 | handler `send(a, b)` | `ShipStageDropOtherK/4 W/1 sending` |
| 5 | resolve "K/4,W/1" "ok" | `ShipStageDropOther- - sent` |

## Variant: a copied slot cannot identify what to clear

Even without a change in A, the parameter is a copy. Both comparisons
miss. Take both comparisons before any possible write to A (AC-1d). The updater sees the new B value and keeps it.

```rx
type Slot = { text: string }
export default component App() {
  source a: Slot := { text: "K/4" }
  source b: Slot := { text: "-" }
  source status := "idle"
  action send(left: Slot) {
    try {
      await fetch(left.text)
      let same = a === left
      let sameLatest = (latest a) === left
      if (same || sameLatest) { a := { text: "-" } }
      b := current => ({ text: current.text + "!" })
      status := "sent"
    } catch {}
  }
  <p>{a.text} {b.text} {status}</p>
}
```

| instant | action | frame |
| --- | --- | --- |
| 0 | mount | `K/4 - idle` |
| 1 | handler `send(a)` | `K/4 - idle` |
| 2 | handler `b := { text: "W/1" }` | `K/4 W/1 idle` |
| 3 | resolve "K/4" "ok" | `K/4 W/1! sent` |
