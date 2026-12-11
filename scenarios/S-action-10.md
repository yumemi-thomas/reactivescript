# S-action-10 — after an `await`, the click that started last writes, whatever family its run is of

Rules exercised: AC-1l, AC-1b, W-6. Since Simplify S1 (2026-12-11) a handler that awaits is a run whether it writes
itself or not (AC-1b), and what it calls after its `await` — an action, a closure of the component, a prop's function —
writes for that run. A run's write after its `await` is dropped once a writer that started after it has written an
overlapping place (AC-1l). Round D1 (2026-12-02) refused the four shapes below (TWO_ASYNC_WRITERS, AWAIT_THEN_CALL):
each ended on the older click's answer in both builds. They are accepted now, and each ends on the newer click's.

What the one rule does not do: when the older answer comes first, it lands, and shows until the newer one lands (the
rows "older first" below). The last frame is the newer click's.

## Program

```rx
export default component App() {
  source shown := "none"
  action loadA() { let r = await fetch("slow") catch (e) => ""; shown := r }
  action loadB() { let r = await fetch("fast") catch (e) => ""; shown := r }
  action put(v: string) { shown := v }
  action putLater(v: string) { let r = await fetch(v) catch (e) => ""; shown := r }
  <p>{shown}</p>
}
```

## Frames

Two declared actions, the newer answer first:

| instant | action | frame |
| ------- | ------ | ----- |
| 0 | mount | `none` |
| 1 | handler `loadA()` | `none` |
| 2 | handler `loadB()` | `none` |
| 3 | resolve "fast" "fast" | `fast` |
| 4 | resolve "slow" "slow" | `fast` |

`loadA`'s run started before `loadB`'s, and `loadB`'s wrote `shown` at instant 3: `loadA`'s write is dropped.

## Variant: two declared actions, the older answer first

| instant | action | frame |
| ------- | ------ | ----- |
| 0 | mount | `none` |
| 1 | handler `loadA()` | `none` |
| 2 | handler `loadB()` | `none` |
| 3 | resolve "slow" "slow" | `slow` |
| 4 | resolve "fast" "fast" | `fast` |

## Variant: an action and a handler

| instant | action | frame |
| ------- | ------ | ----- |
| 0 | mount | `none` |
| 1 | handler `loadA()` | `none` |
| 2 | handler `let r = await fetch("fast") catch (e) => ""; shown := r` | `none` |
| 3 | resolve "fast" "fast" | `fast` |
| 4 | resolve "slow" "slow" | `fast` |

## Variant: a handler that writes nothing itself, calling an action after its `await`

| instant | action | frame |
| ------- | ------ | ----- |
| 0 | mount | `none` |
| 1 | handler `let go = () => { let r = await fetch("slow") catch (e) => ""; put(r) }; go()` | `none` |
| 2 | handler `let go = () => { let r = await fetch("fast") catch (e) => ""; put(r) }; go()` | `none` |
| 3 | resolve "fast" "fast" | `fast` |
| 4 | resolve "slow" "slow" | `fast` |

`go` awaits, so it is a run (AC-1b) — as a button's `onClick={() => { … }}` is; `put` runs under it and its write is
the run's.

## Variant: …and a closure it was given, which writes (as a prop's function is)

| instant | action | frame |
| ------- | ------ | ----- |
| 0 | mount | `none` |
| 1 | handler `let take = (v: string) => { shown := v }; let go = (f: (v: string) => void) => { let r = await fetch("slow") catch (e) => ""; f(r) }; go(take)` | `none` |
| 2 | handler `let take = (v: string) => { shown := v }; let go = (f: (v: string) => void) => { let r = await fetch("fast") catch (e) => ""; f(r) }; go(take)` | `none` |
| 3 | resolve "fast" "fast" | `fast` |
| 4 | resolve "slow" "slow" | `fast` |

What `f` writes, called while `go`'s run steps, is that run's. The browser builds run the same with a child
component's button and its `onResult` prop (re-check 17's c05, Simplify S1's async re-run).

## Variant: both handlers call the same helper that also awaits

| instant | action | frame |
| ------- | ------ | ----- |
| 0 | mount | `none` |
| 1 | handler `let go = () => { let r = await fetch("slow") catch (e) => ""; putLater(r) }; go()` | `none` |
| 2 | handler `let go = () => { let r = await fetch("fast") catch (e) => ""; putLater(r) }; go()` | `none` |
| 3 | resolve "fast" "save-fast" | `none` |
| 4 | resolve "slow" "save-slow" | `none` |
| 5 | resolve "save-fast" "fast" | `fast` |
| 6 | resolve "save-slow" "slow" | `fast` |

The older handler reaches the helper second. The helper uses the handler's start to order the writes.

## Divergences (DV-32)

- solid "Frames" instant 4: `slow`
- solid "Variant: an action and a handler" instant 4: `slow`
- solid "Variant: a handler that writes nothing itself, calling an action after its `await`" instant 4: `slow`
- solid "Variant: …and a closure it was given, which writes (as a prop's function is)" instant 4: `slow`

- solid "Variant: both handlers call the same helper that also awaits" instant 6: `slow`

Solid's `action` lands each run's writes as its awaits settle: the hand-written Solid program shows the older click's
answer last (DV-32).
