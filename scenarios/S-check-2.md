# S-check-2 — an effect writing its own source (C-3)

Rules: C-3, C-3b, EF-5, ST-5, MO-10i.

A write in the apply block's run to a source the compute half reads is a
loop across instants and is refused: its own statements, and what they run
now — an action of the module, a closure they call, a store's setter
(2026-11-29). Two effects that feed each other are the same loop (C-3b). A
write in a closure the apply creates and does not call — here its cleanup —
is a later event and is legal.

## Modules

```rx
-- module: ./store.d.rx
// as Solid 2's createStore is declared: its setter takes a callback whose parameter is the store's draft
export pure fn createStore<T>(init: T): [T, (update: (draft state: T) => T | void) => void]
// a store whose setter is a field of what it answers
export pure fn createThing<T>(init: T): { state: T; set: (update: (draft s: T) => T | void) => void }
export fn later(f: handler () => void): void
```

## Program

```rx
export default component App() {
  source n := 0
  effect (n) { log($0); return () => { n := 0 } }

  <p>{n}</p>
}
```

## Frames

| instant | action          | frame | effect   |
| ------- | --------------- | ----- | -------- |
| 0       | mount           | `0`   | log(0)   |
| 1       | handler `n := 5` | `5`  | log(5)   |
| 2       | (effect)        | `0`   | log(0)   |

Instant 1: the run for `0` is cleaned up before the run for `5`; its
cleanup writes `n := 0`, which opens instant 2 (EF-5, W-3).

## Rejected variants

```rx
-- reject: EFFECT_WRITES_OWN_SOURCE
export default component App() {
  source count := 0
  effect (count) { if ($0 > 10) count := 10 }

  <p>{count}</p>
}
```

Clamping in the apply: write `clamped = count > 10 ? 10 : count`, or clamp at
the write.

```rx
-- reject: EFFECT_WRITES_OWN_SOURCE
export default component App() {
  source items := [1, 2]
  source selected := 1
  valid = items.includes(selected)
  effect (valid) { if (!$0) selected := null }

  <p>{selected}</p>
}
```

Through an equation: `valid` reads `selected`. Derive the shown value
instead — `shown = valid ? selected : null` — or make `selected` a source
with a question over `items` (ST-5), which re-derives when `items` changes
and stays writable otherwise.

```rx
-- reject: EFFECT_WRITES_OWN_SOURCE
export default component App() {
  source n := 0
  effect (n) { try { n := n + 1 } catch (e) { } }

  <p>{n}</p>
}
```

Nested statements are still the apply's own.

```rx
-- reject: EFFECT_WRITES_OWN_SOURCE
export default component App() {
  source count := 0
  action bump() { count := count + 1 }
  effect (count) { bump() }

  <p>{count}</p>
}
```

Through an action of the module: the call runs the action's body now, as
part of the apply's run (and an action it calls in turn).

```rx
-- reject: EFFECT_WRITES_OWN_SOURCE
export default component App() {
  source count := 0
  effect (count) { let f = () => { count := count + 1 }; f() }

  <p>{count}</p>
}
```

Through a closure the apply makes and calls: called now, it is not a later
event.

```rx
-- reject: EFFECT_WRITES_OWN_SOURCE
import { createStore } from "./store"
export default component App() {
  [s, setS] = createStore({ n: 0 })
  effect (s.n) { setS((d) => { d.n := $0 + 1 }) }

  <p>{s.n}</p>
}
```

Through a store's setter: the declaration hands its callback the store's
draft (MO-10i), so a call of it writes the store, which `s.n` reads.

```rx
-- reject: EFFECT_WRITES_OWN_SOURCE
import { createThing } from "./store"
export default component App() {
  thing = createThing({ n: 0 })
  effect (thing.state.n) { thing.set((d) => { d.n := $0 + 1 }) }

  <p>{thing.state.n}</p>
}
```

The same where the setter is a field of what the library answers.

```rx
-- reject: EFFECT_WRITES_OWN_SOURCE
export default component App() {
  source a := 0
  source b := 0
  effect (a) { b := $0 + 1 }
  effect (b) { a := $0 + 1 }

  <p>{a} {b}</p>
}
```

C-3b: two effects that feed each other — each writes what the other reads —
are one loop across instants. The error names each step, and is said once,
on the write that closes the cycle.

```rx
-- reject: EFFECT_WRITES_OWN_SOURCE
export default component App() {
  source a := 0
  source b := 0
  source c := 0
  action setA(v: number) { a := v }
  effect (a) { b := $0 + 1 }
  effect (b) { c := $0 + 1 }
  effect (c) { if ($0 < 100) { setA($0) } }

  <p>{a} {b} {c}</p>
}
```

Through three effects, and an action: what each run writes is read as in
C-3.

```rx
-- accept: advice EFFECT_RELAY_TEAR
import { later } from "./store"
export default component App() {
  source count := 0
  source log := []
  action bump() { count := count + 1 }
  action note(v) { log := xs => [...xs, v] }
  effect (count) { later(() => { bump() }); note($0); let reset = () => { count := 0 }; return () => { reset() } }

  <p>{count} {len(log)}</p>
}
```

What the run does not run stays legal: a closure given to a library that
calls it later, a cleanup that calls a closure (run before the next run,
not by it), and an action that writes what the compute half does not read.
That action, `note($0)`, appends what the effect fired for to `log`, as
`log := xs => [...xs, $0]` in the apply would: the advice C-3a gives the
direct write (since 2026-12-02, re-check 12's N12-6, it reads a call of an
action of the block as its writes).

```rx
-- accept: advice EFFECT_RELAY_TEAR
export default component App() {
  source qty := 1
  source total := 0
  effect () { total := qty * 5 }

  <p>{total}</p>
}
```

C-3a: `total` is computed from `qty`, which the effect does not take as an
input: once, when the effect is declared, and never again. It is the
equation `total = qty * 5`.

```rx
-- accept: advice EFFECT_RELAY_TEAR
export default component App() {
  source qty := 1
  source total := 0
  effect (qty) { total := $0 * 5 }

  <p>{total}</p>
}
```

The same with the input named: one frame shows the new `qty` beside the
old `total`, and the server never computes it.

```rx
-- accept: advice EFFECT_RELAY_TEAR
export default component App() {
  source n := 1
  source history := []
  effect (n) { let next = [...history, $0]; history := next }

  <p>{len(history)}</p>
}
```

Through a local, and building on its own value: `history = [...(pre
history -> []), n]`, or the write in the handler that changes `n`.

```rx
-- accept: advice EFFECT_RELAY_TEAR
export default component App() {
  source picked := 1
  source selected := {}
  effect (picked) { selected[str($0)] := true }

  <p>{selected["1"] ? "one" : "-"}</p>
}
```

A path computed from the input is derived too: the selection is a
projection of `picked` (ST-3, `selected = draft(pre selected -> {}) { … }`).

And what is not derived, accepted:

```rx
-- accept
import { measure } from "./dom"
source seen := 0
export default component App() {
  source n := 1
  source warned := false
  source visits := 0
  source width := 0
  source saved := 0
  effect (n) {
    if ($0 > 10) { warned := true }
    visits := visits + 1
    width := measure($0)
    saved := peek(n)
    seen := s => s + $0
  }

  <p>{warned ? "!" : ""}{visits} {width} {saved}</p>
}
```

What is not derived stays the apply's: a constant under a condition, the
source's own value, what an `io` call answers, a reading said to be taken
once, and a source of an outer block (`seen` is the module's: a component
that reports to it is one of its writers).
