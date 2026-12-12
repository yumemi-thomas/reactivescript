# S-module-49 — value rest parameters preserve per-argument restrictions

Rules E-9, E-10, MO-3, RG-6. Every extra argument of an instantiation
is a value snapshot. A pure helper can return a specific callable from
the rest array, even through a barrel and a closure.

## Modules

```rx
-- module: ./helpers.rx
export fn join(prefix?: string, ...names: string[]): string => (prefix ?? "") + names.join("/")
export fn watch(ref label: string, ...names: string[]) {
  suffix = names.join("/")
  label + suffix
}
export fn second<T>(...items: T[]): T => items[1]
export fn later(...callbacks: (() => void)[]) => () => callbacks[1]()
export fn invoke(...callbacks: (() => void)[]) => callbacks[1]()
```

```rx
-- module: ./lib.rx
export { join, watch, second, later, invoke } from "./helpers"
```

## Program

```rx
import { join, watch, second } from "./lib"
source word := "a"
fn label() => "done"
action save() { word := "saved" }
export default component App() {
  pair = watch(word, "x", "y")
  bare = watch(word)
  <span>{join()}{join(":", word, "b")}:{pair}:{bare}:{second("no", label())}</span>
}
```

## Frames

| instant | action | frame |
| --- | --- | --- |
| 0 | mount | `:a/b:ax/y:a:done` |
| 1 | handler `word := "c"` | `:c/b:cx/y:c:done` |

## Rejected variants

```rx
-- reject: SNAPSHOT_ARGUMENT
import { watch } from "./lib"
source word := "a"
export default component App() {
  pair = watch(word, "x", word)
  <span>{pair}</span>
}
```

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
import { invoke } from "./lib"
action save() { log(1) }
export default component App() {
  x = invoke(() => 1, save)
  <span>{x}</span>
}
```

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
import { later } from "./lib"
action save() { log(1) }
export default component App() {
  x = later(() => 1, save)
  <span>{x()}</span>
}
```

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
import { second } from "./lib"
action save() { log(1) }
export default component App() {
  x = second(() => 1, save)
  <span>{x()}</span>
}
```

```rx
-- reject: PARSE
fn bad(...names: string[], other: string) => names
export default component App() { <i>bad</i> }
```

```rx
-- reject: PARSE
fn bad(ref ...names: string[]) => names
export default component App() { <i>bad</i> }
```

```rx
-- reject: PARSE
fn bad(...names?: string[]) => names
export default component App() { <i>bad</i> }
```

```rx
-- types: TS2345
import { join } from "./lib"
export default component App() { <i>{join("a", "b", 5)}</i> }
```
