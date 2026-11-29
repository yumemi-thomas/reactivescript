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
// a callback with no word: JavaScript may call it while the call runs
export fn run(f: () => void): void
// a store JavaScript made: its record may hold a getter
export type Cart = { qty: number; price: number; total: number }
export fn makeCart(): [Cart, (update: (draft state: Cart) => void) => void] instantiates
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

*Default-deny (2026-11-30, the third review's R3-2, R3-6).*

The run was read by what it was seen to call, and each review found another way to call: the mapping function of
`Array.from`, a reviver, a replacer, a closure a closure answers, `.call`, a choice between two closures. The rule is
now the other way round (02 C-3, *Default-deny*): a function the apply mentions runs within the run unless it is where
a declaration says it runs later. Each variant below was accepted, and looped on every runner.

```rx
-- reject: EFFECT_WRITES_OWN_SOURCE
export default component App() {
  source count := 0
  effect (count) { let xs = Array.from([1], () => { count := count + 1 }) }
  <p>{count}</p>
}
```

```rx
-- reject: EFFECT_WRITES_OWN_SOURCE
export default component App() {
  source count := 0
  effect (count) { JSON.parse("1", () => { count := count + 1 }) }
  <p>{count}</p>
}
```

```rx
-- reject: EFFECT_WRITES_OWN_SOURCE
export default component App() {
  source count := 0
  effect (count) { "a".replace("a", () => { count := count + 1 }) }
  <p>{count}</p>
}
```

```rx
-- reject: EFFECT_WRITES_OWN_SOURCE
export default component App() {
  source count := 0
  effect (count) { let mk = () => () => { count := count + 1 }; mk()() }
  <p>{count}</p>
}
```

```rx
-- reject: EFFECT_WRITES_OWN_SOURCE
export default component App() {
  source count := 0
  effect (count) { let f = () => { count := count + 1 }; f.call(null) }
  <p>{count}</p>
}
```

```rx
-- reject: EFFECT_WRITES_OWN_SOURCE
export default component App() {
  source count := 0
  effect (count) { let f = () => { count := count + 1 }; let g = () => { count := count + 2 }; (count > 5 ? f : g)() }
  <p>{count}</p>
}
```

```rx
-- reject: EFFECT_WRITES_OWN_SOURCE
import { run } from "./store"
export default component App() {
  source count := 0
  effect (count) { run(() => { count := count + 1 }) }
  <p>{count}</p>
}
```

A callback given to JavaScript where its declaration does not say `handler`: nothing says it runs later.

```rx
-- reject: EFFECT_WRITES_OWN_SOURCE
export default component App() {
  source count := 0
  effect (count) { return () => { count := count + 1 } }
  <p>{count}</p>
}
```

The cleanup runs before the next run, for the same change: a value it computes from the effect's input is the loop.
(A constant it writes there rests: S-check-2's program.)

One object under two paths (R3-2). The path rule compares what is read and what is written by their paths, and two
paths can name one place:

```rx
-- reject: EFFECT_WRITES_OWN_SOURCE
export default component App() {
  source st := { cur: { n: 0 }, rows: [{ n: 0 }] }
  effect (st.cur.n) { st.rows[0].n := $0 + 1 }
  <button onClick={() => { st.cur := st.rows[0] }}>{st.rows[0].n}</button>
}
```

```rx
-- reject: EFFECT_WRITES_OWN_SOURCE
export default component App() {
  source rows := [{ id: 1, n: 0 }]
  source sel: { id: number; n: number } | null := null
  effect (sel?.n) { rows[0].n := rows[0].n + 1 }
  <button onClick={() => { sel := rows.find((r) => r.id == 1) }}>{rows[0].n}</button>
}
```

```rx
-- reject: EFFECT_WRITES_OWN_SOURCE
import { createStore } from "./store"
export default component App() {
  [s, setS] = createStore({ cur: { n: 0 }, rows: [{ n: 0 }] })
  effect (s.cur.n) { setS((d) => { d.rows[0].n := d.rows[0].n + 1 }) }
  <button onClick={() => { setS((d) => { d.cur := d.rows[0] }) }}>{s.rows[0].n}</button>
}
```

```rx
-- reject: EFFECT_WRITES_OWN_SOURCE
import { makeCart } from "./store"
export default component App() {
  [cart, setCart] = makeCart()
  effect (cart.total) { setCart((d) => { d.qty := d.qty + 1 }) }
  <p>{cart.qty} {cart.total}</p>
}
```

A store JavaScript made may hold a getter, a field that is every field it reads: its paths are compared only where the
module writes the state out (`createStore({ … })`).

```rx
-- accept
import { later, createStore } from "./store"
export default component App() {
  source count := 0
  source st := { cur: { n: 0 }, rows: [{ n: 0 }], open: false }
  [s, setS] = createStore({ query: "", page: 1 })
  effect (count) { later(() => { count := count + 1 }); let stop = later(() => { count := count + 1 }); let unused = () => { count := count + 1 } }
  effect (st.open) { return () => { st.open := false } }
  effect (st.cur.n) { st.rows[0].n := $0 + 1 }
  effect (s.query) { setS((d) => { d.page := 1 }) }
  <button onClick={() => { st.cur := { ...st.rows[0] } }}>{st.rows[0].n}</button>
  <button onClick={() => { st.rows := st.rows.filter((r) => r.n >= 0) }}>keep</button>
  <button onClick={() => { st := { ...st, open: true } }}>open</button>
}
```

What settles stays: a callback its declaration calls a `handler`, a closure that is bound and never named, a cleanup
that writes a constant, a copy of a row under the second path, a list written back with its own rows, a store whose
state the module writes out read and written at two of its paths.

