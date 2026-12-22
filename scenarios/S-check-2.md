# S-check-2 — an effect writing its own source (C-3)

Rules: C-3, EF-5, ST-5.

A write in the apply block itself to a source the compute half reads is a
loop across instants and is refused. So is one in its cleanup, or in what it
gives `onSettled` or `onFlush`: each runs because the source changed, or after
every run. A cleanup writing another source is a later event and is legal.

## Program

```rx
export default component App() {
  source n := 0
  source left := 0
  effect (n) { log($0); return () => { left := v => v + 1 } }

  <p>{n} {left}</p>
}
```

## Frames

| instant | action          | frame | effect   |
| ------- | --------------- | ----- | -------- |
| 0       | mount           | `0 0` | log(0)   |
| 1       | handler `n := 5` | `5 0` | log(5)  |
| 2       | (effect)        | `5 1` |          |

Instant 1: the run for `0` is cleaned up before the run for `5`; its
cleanup writes `left`, which opens instant 2 (EF-5, W-3).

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
-- reject: EFFECT_RELAY_TEAR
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
-- reject: EFFECT_RELAY_TEAR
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
-- reject: EFFECT_RELAY_TEAR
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
-- reject: EFFECT_RELAY_TEAR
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

A changing value the apply block reads without naming it as an input is
refused (EF-1b, `SNAPSHOT_IN_EFFECT`; advice until 2026-12-13): the block
would not run again when it changes. The check follows reads in local
initializers and loop inputs. Watching one field does not cover its
siblings. The spelling of a static field, an explicit snapshot and a local
binding must all be respected.

```rx
-- reject: SNAPSHOT_IN_EFFECT
export default component App() {
  source qty := 1
  effect () { let cost = qty * 5; log(cost) }
  <p>{qty}</p>
}
```

```rx
-- reject: SNAPSHOT_IN_EFFECT
export default component App() {
  source items := [1, 2]
  effect () { for (const item of items) { log(item) } }
  <p>items</p>
}
```

```rx
-- reject: SNAPSHOT_IN_EFFECT
export component Panel(props: { a: number; b: number }) {
  effect (props.a) { log(props["b"]); log(props.b) }
  <p>{props.a}</p>
}
```

```rx
-- accept
-- advice: none
export component Panel(props: { a: number; b: number }) {
  effect (props.a) { log(props["a"]); let b = peek(props.b); log(b) }
  <p>{props.a}</p>
}
```

```rx
-- accept
-- advice: none
export default component App() {
  source count := 1
  effect () { let count = 4; log(count) }
  <p>{count}</p>
}
```

```rx
-- reject: SNAPSHOT_IN_EFFECT
export component Panel(props: { user: { id: number; name: string } }) {
  effect (props.user.id) { log(props.user.name) }
  <p>{props.user.id}</p>
}
```

```rx
-- accept
-- advice: none
export component Panel(props: { user: { id: number; name: string } }) {
  effect (props.user) { log(props.user.name) }
  <p>{props.user.id}</p>
}
```

What is a function is called or handed on, not depended on: a callback
prop called (`props.onPick`, its declared type a function; an `on…` prop,
SC-4), a method of what a call made, an action. A closure the block
creates reads when it is called. The written source's own value, in its
own write, is never an input (C-3). `peek` says a reading is taken once on
purpose.

```rx
-- accept
-- advice: none
export component Count(props: { n: number; pick: (n: number) => void; onShown: (n: number) => void }) {
  source visits := 0
  action note(n: number) { log(n) }
  effect (props.n) { props.pick($0); props.onShown($0); note($0); visits := visits + 1 }
  effect (props.n) { return () => { log(props.n) } }
  effect (props.n) { log(peek(visits)) }
  <p>{props.n}{visits}</p>
}
```

A built-in method of data reads its receiver, and so does a closure a
list's iteration method runs now, a functional write's closure (it runs
at the write) and a write's value.

```rx
-- reject: SNAPSHOT_IN_EFFECT
export default component App() {
  source picked := [1]
  source n := 1
  effect (n) { if (picked.includes($0)) { log($0) } }
  <p>{n}</p>
}
```

```rx
-- reject: SNAPSHOT_IN_EFFECT
export default component App() {
  source picked := [1]
  source n := 1
  effect (n) { [1, 2].forEach(x => { log(x + len(picked)) }) }
  <p>{n}</p>
}
```

```rx
-- reject: SNAPSHOT_IN_EFFECT
source total := 0
export default component App() {
  source step := 2
  source n := 1
  effect (n) { total := t => t + step }
  <p>{n}</p>
}
```

A method called on a source reads the source: the program may have put
another object there since. Called on what is constant, it reads nothing.

```rx
-- reject: SNAPSHOT_IN_EFFECT
export default component App() {
  source fmt := { say: (s: string) => s + "!" }
  source n := 1
  effect (n) { log(fmt.say(str($0))) }
  <p>{n}</p>
}
```

```rx
-- accept
-- advice: none
export default component App() {
  fmt = { say: (s: string) => s + "!" }
  source n := 1
  effect (n) { log(fmt.say(str($0))) }
  <p>{n}</p>
}
```

```rx
-- reject: SNAPSHOT_IN_EFFECT
export component Panel(props: { a: number; label: string; report: (s: string) => void }) {
  effect (props.a) { props.report(props.label) }
  <p>{props.a}</p>
}
```

```rx
-- reject: EFFECT_WRITES_OWN_SOURCE
export default component App() {
  source n := 0
  effect (n) { log($0); return () => { n := 0 } }

  <p>{n}</p>
}
```

The cleanup runs because `n` changed, so the change is undone as it is made: a
click that sets 5 shows 0. Reset it where the region ends, from an effect that
does not read it: `effect () { return () => { n := 0 } }`.

```rx
-- reject: EFFECT_WRITES_OWN_SOURCE
export default component App() {
  source n := 0
  action bump() { n := v => v + 1 }
  effect (n) { onSettled(() => bump()) }

  <p>{n}</p>
}
```

`onSettled` runs after each apply, so it makes another.
