# S-effect-paths — an effect that writes beside what it reads, and writes that settle

Rules: C-3, C-3b, AC-4, MO-10i.

From the second final review (N1, N4, at 2ef09512). C-3 compared a source whole: an effect that reads one field of a
record and writes another — "when the query changes, go back to page 1" — was refused as a loop, and it is none (the
program below; on Solid's store, `effect (s.query) { setS((d) => { d.page := 1 }) }` ran clean in Chromium before the
rule followed a setter). A read and a write are now of a path: they meet when one path is the other, holds it or is
inside it. And C-3b counted every write as a step of a cycle: one that every effect writes as one primitive constant
settles — the second write is equal, and an equal write tells no reader (W-3) — so it is no step (the variant).

What truly loops stays refused, and four more spellings are (N4): a closure called through a second name, one kept in a
record, a function given to an Array's method that calls it while it runs, and `refresh` of the effect's own input.

## Modules

```rx
-- module: ./store.d.rx
export pure fn createStore<T>(init: T): [T, (update: (draft state: T) => T | void) => void]
// a store whose declaration does not say which part its draft is
export pure fn createBox<T>(init: T): { get: () => T; set: (update: (draft s: T) => T | void) => void }
export fn later(f: handler () => void): void
```

## Program

```rx
export default component App() {
  source form := { q: "", page: 5 }
  action type(q: string) { form.q := q }
  action next() { form.page := p => p + 1 }
  action reset() { form.page := 1 }
  effect (form.q) { reset() }
  <p>[{form.q}] page {form.page}</p>
}
```

## Frames

| instant | action              | frame          |
| ------- | ------------------- | -------------- |
| 0       | mount               | `[] page 5`    |
| 1       | (effect)            | `[] page 1`    |
| 2       | handler `next()`    | `[] page 2`    |
| 3       | handler `type("x")` | `[x] page 2`   |
| 4       | (effect)            | `[x] page 1`   |
| 5       | handler `next()`    | `[x] page 2`   |

Instant 2: `form.page` changes and the effect, which reads `form.q`, does not run. Instant 3: `form.q` changes, the
effect runs, and its write of `form.page` is instant 4 — no run follows it.

## Variant: two effects whose constant writes settle

```rx
export default component App() {
  source open := false
  source text := ""
  action type(t: string) { text := t }
  action close() { open := false }
  effect (text) { open := true }
  effect (open) { text := "" }
  <p>{open ? "open" : "closed"} [{text}]</p>
}
```

| instant | action               | frame        |
| ------- | -------------------- | ------------ |
| 0       | mount                | `closed []`  |
| 1       | (effect)             | `open []`    |
| 2       | handler `type("ab")` | `open [ab]`  |
| 3       | handler `close()`    | `closed [ab]` |
| 4       | (effect)             | `closed []`  |
| 5       | (effect)             | `open []`    |

Instant 2: `open := true` is an equal write, so the second effect does not run and the text stays. Instant 3 changes
`open` from outside: the second effect clears the text (instant 4), the first then writes `open := true` (instant 5),
and the second writes `""` over `""`, which is no change — two runs, and it rests. Each write is one constant, so
neither can change its place twice in a row.

## Rejected variants

```rx
-- reject: EFFECT_WRITES_OWN_SOURCE
export default component App() {
  source form := { q: "", page: 5 }
  effect (form.q) { form.q := "x" }
  <p>{form.q}</p>
}
```

The path read is the path written.

```rx
-- reject: EFFECT_WRITES_OWN_SOURCE
export default component App() {
  source form := { q: { text: "" }, page: 5 }
  effect (form.q) { form.q.text := "x" }
  <p>{form.q.text}</p>
}
```

A path inside the one read…

```rx
-- reject: EFFECT_WRITES_OWN_SOURCE
export default component App() {
  source form := { q: { text: "" }, page: 5 }
  effect (form.q.text) { form.q := { text: "x" } }
  <p>{form.q.text}</p>
}
```

…and one that holds it.

```rx
-- reject: EFFECT_WRITES_OWN_SOURCE
export default component App() {
  source rows := [{ n: 0 }, { n: 0 }]
  source i := 0
  effect (rows[0].n) { rows[i].n := $0 + 1 }
  <p>{rows[0].n}</p>
}
```

A computed key ends the path: `rows[i]` may be `rows[0]`.

```rx
-- reject: EFFECT_WRITES_OWN_SOURCE
export default component App() {
  source form := { q: "", page: 5 }
  shown = form
  effect (shown) { form.page := 1 }
  <p>{form.page}</p>
}
```

Read whole (through an equation), every path of it is read.

```rx
-- reject: EFFECT_WRITES_OWN_SOURCE
import { createStore } from "./store"
export default component App() {
  [s, setS] = createStore({ query: "", page: 1 })
  effect (s.page) { setS((d) => { d.page := $0 + 1 }) }
  <p>{s.page}</p>
}
```

A store's setter writes the paths its callback writes of the draft.

```rx
-- reject: EFFECT_WRITES_OWN_SOURCE
import { createStore } from "./store"
export default component App() {
  [s, setS] = createStore({ query: "", rows: [{ n: 0 }] })
  effect (s.rows) { setS((d) => { for (const r of d.rows) { r.n := 1 } }) }
  <p>{s.rows[0].n}</p>
}
```

A turn of a loop over a path of the draft is a row of that path.

```rx
-- reject: EFFECT_WRITES_OWN_SOURCE
import { createStore } from "./store"
export default component App() {
  [s, setS] = createStore({ query: "", page: 1 })
  effect (s.query) { setS((d) => ({ query: d.query, page: 1 })) }
  <p>{s.page}</p>
}
```

A callback that answers a value replaces the store's: the whole of it is written.

```rx
-- reject: EFFECT_WRITES_OWN_SOURCE
import { createBox } from "./store"
export default component App() {
  box = createBox({ query: "", page: 1 })
  effect (box.get().query) { box.set((d) => { d.page := 1 }) }
  <p>{box.get().page}</p>
}
```

Where the declaration does not say which part of the result the draft is, the store is compared whole, as before.

```rx
-- reject: EFFECT_WRITES_OWN_SOURCE
export default component App() {
  source on := false
  source n := 0
  effect (n) { if ($0 > 0) { on := false } else { on := true } }
  effect (on) { n := n + 1 }
  <p>{n}</p>
}
```

Two constants written to one place by turns do not settle: the write counts.

```rx
-- reject: EFFECT_WRITES_OWN_SOURCE
export default component App() {
  source count := 0
  effect (count) { let f = () => { count := count + 1 }; let g = f; g() }
  <p>{count}</p>
}
```

N4: a closure under a second name.

```rx
-- reject: EFFECT_WRITES_OWN_SOURCE
export default component App() {
  source count := 0
  effect (count) { let o = { f: () => { count := count + 1 } }; o.f() }
  <p>{count}</p>
}
```

In a record…

```rx
-- reject: EFFECT_WRITES_OWN_SOURCE
export default component App() {
  source count := 0
  effect (count) { let fs = [() => { count := count + 1 }]; fs[0]() }
  <p>{count}</p>
}
```

…and in a list.

```rx
-- reject: EFFECT_WRITES_OWN_SOURCE
export default component App() {
  source count := 0
  effect (count) { [1].forEach(() => { count := count + 1 }) }
  <p>{count}</p>
}
```

A function given to an Array's method that calls it while it runs.

```rx
-- reject: EFFECT_WRITES_OWN_SOURCE
export default component App() {
  source count := 0
  action bump() { count := count + 1 }
  effect (count) { [1, 2].forEach(bump) }
  <p>{count}</p>
}
```

An action given by its name.

```rx
-- reject: EFFECT_WRITES_OWN_SOURCE
export default component App() {
  source count := 0
  effect (count) { let run = (g) => { g() }; run(() => { count := count + 1 }) }
  <p>{count}</p>
}
```

A closure given to a closure the block calls.

```rx
-- reject: EFFECT_WRITES_OWN_SOURCE
export default component App() {
  source n = await fetch("n")
  effect (n) { refresh n }
  {loading fallback { <p>…</p> } { <p>{n}</p> }}
}
```

`refresh` of the effect's own input: every answer asks again.

```rx
-- reject: EFFECT_WRITES_OWN_SOURCE
export default component App() {
  source n = await fetch("n")
  shown = n + 1
  action again() { refresh n }
  effect (shown) { again() }
  {loading fallback { <p>…</p> } { <p>{shown}</p> }}
}
```

Through an equation and an action.

```rx
-- accept
export default component App() {
  source form := { q: "", page: 5 }
  effect (form.q) { form.page := 1 }
  <p>{form.page}</p>
}
```

The direct form of the program.

```rx
-- accept
import { createStore, later } from "./store"
export default component App() {
  source count := 0
  effect (count) { let f = () => { count := count + 1 }; let g = f; later(g) }
  [s, setS] = createStore({ query: "", page: 1, rows: [{ n: 0 }] })
  effect (s.query) { setS((d) => { d.page := 1 }) }
  effect (s.page) { setS((d) => { d.rows.push({ n: 1 }) }) }
  <p>{s.page}</p>
}
```

Solid's store: the callback's writes of the draft are the paths written. And a closure handed on and not called is
a later event, under any name.

```rx
-- accept
export default component App() {
  source n = await fetch("n")
  source ticks := 0
  effect (ticks) { refresh n }
  {errored fallback(e) { <p>failed</p> } { {loading fallback { <p>…</p> } { <p>{n}</p> }} }}
}
```

`refresh` of what the effect does not read is how a question is asked again.

```rx
-- accept
export default component App() {
  source open := false
  source text := ""
  effect (text) { open := true }
  effect (open) { text := peek(text) + "!" }
  <p>{text}</p>
}
```

One settled step ends a cycle: `open` is written `true` and nothing else, so it changes once, the second effect runs
once, and the first writes `true` over `true`.
