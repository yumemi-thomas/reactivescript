# S-mutation-builtin — a Map, a Set or a Date changed by its methods, in a source, an equation or a prop, is MUTATION_IN_PLACE

Rules: W-1a.

The known limit kept since 2026-11-22 ("MUTATION_IN_PLACE covers Array methods only"), closed 2026-11-29. The language
has no `new`, so a Map, a Set or a Date comes from JavaScript, and the checker knows one by the type written on it or on
the fn that answers it. Solid's store wraps records and arrays and nothing else (`isWrappable`): `tags.add(x)` on a
source's Set, `d.setFullYear(…)` on a source's Date, `seen.delete(k)` on a prop's Map change what every reader holds and
tell none of them. A value the code made itself (`let mine = lookup()`) is its own to change;
a new value written (`tags := withTag(tags, x)`) or a list held instead is the way through.

## Modules

```rx
-- module: ./lib.d.rx
export pure fn emptyTags(): Set<string>
export pure fn withTag(s: Set<string>, t: string): Set<string>
export pure fn now(): Date
export pure fn lookup(): Map<string, number>
```

## Program

```rx
export default component App() {
  source tags: string[] := ["a"]
  <p>{tags.join(",")}</p>
  <button onClick={() => { tags := ts => [...ts, "b"] }}>add</button>
}
```

## Frames

| instant | action | frame  |
| ------- | ------ | ------ |
| 0       | mount  | `aadd` |

## Accepted variants

```rx
-- accept
import { emptyTags, withTag, lookup } from "./lib.js"
export default component App() {
  source tags := emptyTags()
  <button onClick={() => { tags := withTag(tags, "y"); let mine = lookup(); mine.set("a", 1) }}>{tags.size}</button>
}
```

## Rejected variants

```rx
-- reject: MUTATION_IN_PLACE
import { emptyTags } from "./lib.js"
export default component App() {
  source tags := emptyTags()
  <button onClick={() => { tags.add("x") }}>{tags.size}</button>
}
```

```rx
-- reject: MUTATION_IN_PLACE
import { now } from "./lib.js"
export default component App() {
  source d: Date := now()
  <button onClick={() => { d.setFullYear(2000) }}>{d.getFullYear()}</button>
}
```

```rx
-- reject: MUTATION_IN_PLACE
component Seen(props: { seen: Map<string, number> }) {
  <button onClick={() => { props.seen.delete("a") }}>{props.seen.size}</button>
}
export default component App() {
  <p>a</p>
}
```

```rx
-- reject: MUTATION_IN_PLACE
import { lookup } from "./lib.js"
export default component App() {
  ids = lookup()
  <button onClick={() => { ids.clear() }}>{ids.size}</button>
}
```
