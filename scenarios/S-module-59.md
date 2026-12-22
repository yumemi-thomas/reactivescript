# S-module-59 — work a declaration caches under a key reads nothing the key does not

Rules: MO-10l, MO-10g.

## Modules

```rx
-- module: ./memo.d.rx
// a declared cache: work is run once per key and answered from the cache after
export pure fn remember(id: key unknown, load: keyed () => number): number
export pure fn cache(ref options: { id: key unknown; run: keyed tracked () => number; label: string }): { value: number }
export pure fn twice(a: key unknown, b: key unknown, load: keyed () => number): number
```

A JS declaration may say which arguments identify cached work (`key T`)
and which callback is the work cached under them (`keyed`, before the
function type). Each reactive input the work reads — a source, a prop or
its field, a context, an opaque value — must be read by some key
argument, else the cache answers one input's result for another
(KEY_MISSES_INPUT). An equation, a local fn and a closure are seen
through to what they read; their own parameters are not inputs. The words
are the declaration's, not a library's name: any host can say them.

## Program

```rx
import { remember, cache, twice } from "./memo.js"
component Row(props: { id: number, scale: number }) {
  fn double(x: number) => x * 2
  doubled = props.id * 2
  pick = (k) => k + props.id
  a = remember(["row", props.id], () => doubled + 1)
  b = cache({ id: [props.id, props.scale], run: () => pick(1) * props.scale, label: "x" })
  c = twice(props.id, props.scale, () => props.id + props.scale)
  d = remember("constant", () => 1 + 2)
  e = remember(props.id, () => double(props.id))
  <p>{a} {b.value} {c} {d} {e}</p>
}
export default component App() {
  source n := 1
  <Row id={n} scale={2} />
}
```

Accepted: `a`'s work reads `doubled`, an equation of `props.id`, which the
key reads; `b`'s reads `props.id` through the local closure and
`props.scale`, both in its key; `c`'s two inputs are each read by one of
its two keys; `d`'s work reads nothing that changes. The local helper’s parameter in `e` is bound by the call. The runners that
execute have no such module to run.

## Rejected variants

```rx
-- reject: KEY_MISSES_INPUT
import { remember } from "./memo.js"
component Row(props: { id: number }) {
  a = remember("row", () => props.id * 2)
  <p>{a}</p>
}
export default component App() {
  source n := 1
  <Row id={n} />
}
```

The key is a constant; the work reads the prop's field: every row is
answered with the first row's result.

```rx
-- reject: KEY_MISSES_INPUT
import { cache } from "./memo.js"
export default component App() {
  source n := 1
  source m := 2
  doubled = m * 2
  b = cache({ id: [n], run: () => n + doubled, label: "x" })
  <p>{b.value}</p>
}
```

Seen through the equation, the work reads `m`, which the key does not.

```rx
-- reject: KEY_MISSES_INPUT
import { remember } from "./memo.js"
context Theme = "light"
component Row(props: { id: number }) {
  a = remember(props.id, () => props.id + (use Theme).length)
  <p>{a}</p>
}
export default component App() {
  source n := 1
  <Row id={n} />
}
```

A context the work reads is an input too.

```rx
-- reject: KEY_MISSES_INPUT
import { remember } from "./memo.js"
component Row(props: { id: number, scale: number }) {
  get = () => props.scale
  a = remember(props.id, () => props.id + get())
  <p>{a}</p>
}
export default component App() {
  source n := 1
  <Row id={n} scale={3} />
}
```

A closure the work calls is seen through: it reads `props.scale`.


```rx
-- reject: KEY_MISSES_INPUT
import { cache } from "./memo.js"
export default component App() {
  source n := 1
  source m := 2
  opts = { id: n, run: () => m, label: "x" }
  alias = opts
  b = cache(alias)
  <p>{b.value}</p>
}
```

Naming the options record still leaves `m` out of its key.

```rx
-- reject: KEY_MISSES_INPUT
import { remember } from "./memo.js"
export default component App() {
  source state := { a: 1, b: 2 }
  result = remember(state.a, () => state.b)
  <p>{result}</p>
}
```

The two fields of one source can vary independently.
